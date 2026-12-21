import {
  TONE_INDEX_TO_KEY,
  TONE_KEY_TO_INDEX,
  type BackgroundFillConfig,
  type ColorGroup,
  type MaterialCounts,
  type PixelOverride,
  type RenderSettings,
  type StaircaseMode,
  type ToneKey,
} from '../types/mapart';
import type { RenderPipelineApplyInput, RenderPipelineApplyOutput } from '../types/workers';
import { resolveEffectiveTone } from './colorSpace';

const TONE_DARK = 0;
const TONE_NORMAL = 1;
const TONE_LIGHT = 2;

/**
 * Resolve the effective color group & tone for a single pixel index,
 * combining the auto-generated layer, manual override layer, and background fill.
 * Returns `null` when the pixel is transparent / air.
 */
export function resolveEffectivePixel(
  index: number,
  autoColorGroupIds: Int16Array,
  autoTones: Uint8Array,
  overrides: ReadonlyMap<number, PixelOverride>,
  backgroundFill: BackgroundFillConfig,
  staircaseMode?: StaircaseMode,
): { colorGroupId: number; tone: ToneKey } | null {
  if (index < 0 || index >= autoColorGroupIds.length) {
    return null;
  }

  const clampTone = (tone: ToneKey): ToneKey =>
    staircaseMode !== undefined ? resolveEffectiveTone(tone, staircaseMode) : tone;

  const override = overrides.get(index);
  if (override !== undefined) {
    if (override.kind === 'paint') {
      return {
        colorGroupId: override.colorGroupId,
        tone: clampTone(override.tone),
      };
    }
    // Explicitly erased / cut to empty background
    if (backgroundFill.kind === 'palette') {
      return {
        colorGroupId: backgroundFill.colorGroupId,
        tone: clampTone(backgroundFill.tone),
      };
    }
    return null;
  }

  const autoGroupId = autoColorGroupIds[index];
  if (autoGroupId < 0) {
    if (backgroundFill.kind === 'palette') {
      return {
        colorGroupId: backgroundFill.colorGroupId,
        tone: clampTone(backgroundFill.tone),
      };
    }
    return null;
  }

  const toneIndex = autoTones[index];
  const tone: ToneKey = TONE_INDEX_TO_KEY[toneIndex] ?? 'normal';
  return { colorGroupId: autoGroupId, tone: clampTone(tone) };
}

/**
 * Compute accurate support block & northern noobline counts matching rebane's 4 support modes
 * (`NONE`, `IMPORTANT`, `ALL_OPTIMIZED`, `ALL_DOUBLE_OPTIMIZED`) while skipping empty/air pixels.
 */
export function computeSupportBlockCounts(
  width: number,
  height: number,
  colorGroupIds: Int16Array,
  tones: Uint8Array,
  selectedBlocks: Record<number, string | null>,
  colorGroups: ColorGroup[],
  settings: RenderSettings,
): number {
  if (width <= 0 || height <= 0 || colorGroupIds.length < width * height) {
    return 0;
  }

  const mandatoryByGroupId = new Map<number, boolean>();
  for (let i = 0; i < colorGroups.length; i++) {
    const group = colorGroups[i];
    if (group.blocks.length === 0) continue;
    const selectedBlockId = selectedBlocks[group.id];
    let matched =
      selectedBlockId !== null && selectedBlockId !== undefined
        ? group.blocks.find((b) => b.id === selectedBlockId)
        : undefined;
    if (matched === undefined) {
      matched = group.blocks[0];
    }
    mandatoryByGroupId.set(group.id, matched.supportBlockMandatory);
  }

  const mode = settings.whereSupportBlocks;
  const staircaseMode = settings.staircaseMode;
  const effectiveToneIndex = (idx: number): number => {
    const rawTone: ToneKey = TONE_INDEX_TO_KEY[tones[idx]] ?? 'normal';
    return TONE_KEY_TO_INDEX[resolveEffectiveTone(rawTone, staircaseMode)];
  };

  let supportBlocks = 0;

  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      const startGroupId = colorGroupIds[y * width + x];
      if (startGroupId < 0 || !mandatoryByGroupId.has(startGroupId)) {
        y++;
        continue;
      }

      const runStart = y;
      while (y < height) {
        const gid = colorGroupIds[y * width + x];
        if (gid < 0 || !mandatoryByGroupId.has(gid)) {
          break;
        }
        y++;
      }
      const runEnd = y - 1;

      // Northern noobline block when column begins at y === 0
      if (runStart === 0) {
        supportBlocks += 1;
        const firstIdx = x;
        const firstTone = effectiveToneIndex(firstIdx);
        const firstMandatory = mandatoryByGroupId.get(colorGroupIds[firstIdx]) ?? false;

        if (mode === 'ALL_OPTIMIZED') {
          if (firstTone === TONE_DARK || (firstTone === TONE_NORMAL && firstMandatory)) {
            supportBlocks += 1;
          }
          if (firstTone === TONE_DARK && firstMandatory) {
            supportBlocks += 1;
          }
        } else if (mode === 'ALL_DOUBLE_OPTIMIZED') {
          supportBlocks += 1;
          if (firstTone === TONE_DARK) {
            supportBlocks += 1;
          }
        }
      }

      if (mode === 'NONE') {
        continue;
      }

      for (let cy = runStart; cy <= runEnd; cy++) {
        const curIdx = cy * width + x;
        const curTone = effectiveToneIndex(curIdx);
        const curMandatory = mandatoryByGroupId.get(colorGroupIds[curIdx]) ?? false;

        if (mode === 'IMPORTANT') {
          if (curMandatory) {
            supportBlocks += 1;
          }
        } else if (mode === 'ALL_OPTIMIZED') {
          const hasNorth = cy > runStart;
          const hasSouth = cy < runEnd;
          const stepUpFromNorth = (hasNorth || runStart === 0) && curTone === TONE_LIGHT;
          const northMandatory = hasNorth
            ? (mandatoryByGroupId.get(colorGroupIds[(cy - 1) * width + x]) ?? false)
            : false;
          const southIdx = hasSouth ? (cy + 1) * width + x : -1;
          const southTone = hasSouth ? effectiveToneIndex(southIdx) : 255;
          const southMandatory = hasSouth
            ? (mandatoryByGroupId.get(colorGroupIds[southIdx]) ?? false)
            : false;

          // First under-support block
          if (
            stepUpFromNorth ||
            curMandatory ||
            (hasSouth &&
              (southTone === TONE_DARK || (southTone === TONE_NORMAL && southMandatory))) ||
            (hasNorth && curTone === TONE_NORMAL && northMandatory)
          ) {
            supportBlocks += 1;
          }

          // Second under-support block
          if (
            (hasSouth && southTone === TONE_DARK && southMandatory) ||
            (stepUpFromNorth && hasNorth && northMandatory)
          ) {
            supportBlocks += 1;
          }
        } else if (mode === 'ALL_DOUBLE_OPTIMIZED') {
          const hasNorth = cy > runStart;
          const hasSouth = cy < runEnd;
          const stepUpFromNorth = (hasNorth || runStart === 0) && curTone === TONE_LIGHT;
          const southTone = hasSouth ? effectiveToneIndex((cy + 1) * width + x) : 255;
          // First under-support block always placed
          supportBlocks += 1;
          // Second under-support block when current steps up from north or south steps down
          if (stepUpFromNorth || (hasSouth && southTone === TONE_DARK)) {
            supportBlocks += 1;
          }
        }
      }
    }
  }

  return supportBlocks;
}

/**
 * Merge auto-rendered map arrays with manual overrides and backgroundFill config,
 * producing final resolved pixel arrays, RGBA preview buffer, and exact MaterialCounts.
 */
export function applyOverridesAndResolve(
  input: RenderPipelineApplyInput,
): RenderPipelineApplyOutput {
  const {
    width,
    height,
    autoColorGroupIds,
    autoTones,
    overrides,
    backgroundFill,
    selectedBlocks,
    colorGroups,
    settings,
  } = input;

  const totalPixels = Math.max(0, width * height);
  const colorGroupIds = new Int16Array(totalPixels);
  const tones = new Uint8Array(totalPixels);
  const rgba = new Uint8ClampedArray(totalPixels * 4);

  const groupById = new Map<number, ColorGroup>();
  for (let i = 0; i < colorGroups.length; i++) {
    groupById.set(colorGroups[i].id, colorGroups[i]);
  }

  const staircaseMode = settings.staircaseMode;
  const hasOverrides = overrides.size > 0;
  const paletteBgGroup =
    backgroundFill.kind === 'palette' ? groupById.get(backgroundFill.colorGroupId) : undefined;
  const paletteBgGroupId =
    paletteBgGroup !== undefined && backgroundFill.kind === 'palette'
      ? backgroundFill.colorGroupId
      : -1;
  const paletteBgToneKey: ToneKey =
    backgroundFill.kind === 'palette'
      ? resolveEffectiveTone(backgroundFill.tone, staircaseMode)
      : 'normal';
  const paletteBgToneIdx = TONE_KEY_TO_INDEX[paletteBgToneKey];
  const paletteBgRgb = paletteBgGroup ? paletteBgGroup.tones[paletteBgToneKey] : null;

  const byColorGroup: Record<number, number> = {};
  let filledBlocks = 0;
  let emptyPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const outIdx = i * 4;
    let resolvedGroupId = -1;
    let resolvedToneKey: ToneKey = 'normal';
    let resolvedToneIdx = 1;
    let isEmpty = false;

    const override = hasOverrides ? overrides.get(i) : undefined;
    if (override !== undefined) {
      if (override.kind === 'paint') {
        resolvedGroupId = override.colorGroupId;
        resolvedToneKey = resolveEffectiveTone(override.tone, staircaseMode);
        resolvedToneIdx = TONE_KEY_TO_INDEX[resolvedToneKey];
      } else {
        isEmpty = true;
      }
    } else {
      const autoId = i < autoColorGroupIds.length ? autoColorGroupIds[i] : -1;
      if (autoId < 0) {
        isEmpty = true;
      } else {
        resolvedGroupId = autoId;
        const tIdx = i < autoTones.length ? autoTones[i] : 1;
        const rawTone: ToneKey = TONE_INDEX_TO_KEY[tIdx] ?? 'normal';
        resolvedToneKey = resolveEffectiveTone(rawTone, staircaseMode);
        resolvedToneIdx = TONE_KEY_TO_INDEX[resolvedToneKey];
      }
    }

    if (isEmpty) {
      if (paletteBgGroup !== undefined && paletteBgRgb !== null) {
        colorGroupIds[i] = paletteBgGroupId;
        tones[i] = paletteBgToneIdx;
        rgba[outIdx] = paletteBgRgb[0];
        rgba[outIdx + 1] = paletteBgRgb[1];
        rgba[outIdx + 2] = paletteBgRgb[2];
        rgba[outIdx + 3] = 255;
        byColorGroup[paletteBgGroupId] = (byColorGroup[paletteBgGroupId] ?? 0) + 1;
        filledBlocks += 1;
      } else {
        colorGroupIds[i] = -1;
        tones[i] = 1;
        rgba[outIdx] = 0;
        rgba[outIdx + 1] = 0;
        rgba[outIdx + 2] = 0;
        rgba[outIdx + 3] = 0;
        emptyPixels += 1;
      }
      continue;
    }

    const group = groupById.get(resolvedGroupId);
    if (group === undefined) {
      colorGroupIds[i] = -1;
      tones[i] = 1;
      rgba[outIdx] = 0;
      rgba[outIdx + 1] = 0;
      rgba[outIdx + 2] = 0;
      rgba[outIdx + 3] = 0;
      emptyPixels += 1;
      continue;
    }

    const rgb = group.tones[resolvedToneKey];
    colorGroupIds[i] = resolvedGroupId;
    tones[i] = resolvedToneIdx;
    rgba[outIdx] = rgb[0];
    rgba[outIdx + 1] = rgb[1];
    rgba[outIdx + 2] = rgb[2];
    rgba[outIdx + 3] = 255;
    byColorGroup[resolvedGroupId] = (byColorGroup[resolvedGroupId] ?? 0) + 1;
    filledBlocks += 1;
  }

  const supportBlocks = computeSupportBlockCounts(
    width,
    height,
    colorGroupIds,
    tones,
    selectedBlocks,
    colorGroups,
    settings,
  );

  const counts: MaterialCounts = {
    byColorGroup,
    supportBlocks,
    totalBlocks: filledBlocks + supportBlocks,
    emptyPixels,
  };

  return { colorGroupIds, tones, rgba, counts };
}
