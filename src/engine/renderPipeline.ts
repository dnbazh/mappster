import {
  TONE_INDEX_TO_KEY,
  TONE_KEY_TO_INDEX,
  type BackgroundFillConfig,
  type ColorGroup,
  type MapartLayer,
  type MaterialCounts,
  type PixelOverride,
  type RenderSettings,
  type StaircaseMode,
  type ToneKey,
} from '../types/mapart';
import type {
  CompositeLayersInput,
  RenderPipelineApplyInput,
  RenderPipelineApplyOutput,
} from '../types/workers';
import { resolveEffectiveTone } from './colorSpace';

const TONE_DARK = 0;
const TONE_NORMAL = 1;
const TONE_LIGHT = 2;

function clampOptionalTone(tone: ToneKey, staircaseMode?: StaircaseMode): ToneKey {
  return staircaseMode !== undefined ? resolveEffectiveTone(tone, staircaseMode) : tone;
}

function getClampedToneIndices(staircaseMode: StaircaseMode): readonly [number, number, number] {
  return [
    TONE_KEY_TO_INDEX[resolveEffectiveTone('dark', staircaseMode)],
    TONE_KEY_TO_INDEX[resolveEffectiveTone('normal', staircaseMode)],
    TONE_KEY_TO_INDEX[resolveEffectiveTone('light', staircaseMode)],
  ];
}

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
  const includeNoobline = settings.includeNoobline ?? true;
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

      // Northern noobline block when enabled and column begins at y === 0
      if (includeNoobline && runStart === 0) {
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
          const stepUpFromNorth =
            (hasNorth || (includeNoobline && runStart === 0)) && curTone === TONE_LIGHT;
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
          const stepUpFromNorth =
            (hasNorth || (includeNoobline && runStart === 0)) && curTone === TONE_LIGHT;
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

/**
 * Strict single-layer pixel lookup (NO `backgroundFill` fallback).
 * - `'paint'` layer: returns `{ colorGroupId, tone }` if painted at `index`, else `null`.
 * - `'auto'` layer: returns painted override, `null` for `{ kind: 'empty' }` holes, or the
 *   auto-rendered pixel when `autoColorGroupIds[index] >= 0`, else `null`.
 */
export function resolveLayerPixelAt(
  layer: MapartLayer,
  index: number,
  autoColorGroupIds: Int16Array,
  autoTones: Uint8Array,
  staircaseMode?: StaircaseMode,
): { colorGroupId: number; tone: ToneKey } | null {
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }

  const override = layer.pixels.get(index);
  if (layer.kind === 'paint') {
    if (override !== undefined && override.kind === 'paint') {
      return {
        colorGroupId: override.colorGroupId,
        tone: clampOptionalTone(override.tone, staircaseMode),
      };
    }
    return null;
  }

  // layer.kind === 'auto'
  if (override !== undefined) {
    if (override.kind === 'paint') {
      return {
        colorGroupId: override.colorGroupId,
        tone: clampOptionalTone(override.tone, staircaseMode),
      };
    }
    return null;
  }

  if (index >= autoColorGroupIds.length) {
    return null;
  }
  const autoGroupId = autoColorGroupIds[index];
  if (autoGroupId < 0) {
    return null;
  }

  const toneIndex = index < autoTones.length ? autoTones[index] : TONE_NORMAL;
  const rawTone: ToneKey = TONE_INDEX_TO_KEY[toneIndex] ?? 'normal';
  return {
    colorGroupId: autoGroupId,
    tone: clampOptionalTone(rawTone, staircaseMode),
  };
}

/**
 * Build single-layer resolved buffers (`colorGroupIds` where `-1` = transparent, and clamped `tones`).
 * Uses fast sparse Map iteration (`O(layer.pixels.size)`) for `'paint'` layers.
 */
export function resolveLayerBuffers(
  layer: MapartLayer,
  width: number,
  height: number,
  autoColorGroupIds: Int16Array,
  autoTones: Uint8Array,
  staircaseMode: StaircaseMode,
): { colorGroupIds: Int16Array; tones: Uint8Array } {
  const totalPixels = Math.max(0, Math.floor(width) * Math.floor(height));
  const colorGroupIds = new Int16Array(totalPixels);
  const tones = new Uint8Array(totalPixels);
  colorGroupIds.fill(-1);
  tones.fill(TONE_NORMAL);

  if (totalPixels === 0) {
    return { colorGroupIds, tones };
  }

  const clampedToneByIdx = getClampedToneIndices(staircaseMode);

  if (layer.kind === 'paint') {
    for (const [idx, override] of layer.pixels) {
      if (idx < 0 || idx >= totalPixels || override.kind !== 'paint') {
        continue;
      }
      colorGroupIds[idx] = override.colorGroupId;
      tones[idx] = clampedToneByIdx[TONE_KEY_TO_INDEX[override.tone]];
    }
    return { colorGroupIds, tones };
  }

  // layer.kind === 'auto'
  const autoLen = Math.min(totalPixels, autoColorGroupIds.length);
  const autoTonesLen = autoTones.length;
  for (let i = 0; i < autoLen; i++) {
    const autoId = autoColorGroupIds[i];
    if (autoId >= 0) {
      colorGroupIds[i] = autoId;
      const rawToneIdx = i < autoTonesLen ? autoTones[i] : TONE_NORMAL;
      tones[i] = rawToneIdx <= 2 ? clampedToneByIdx[rawToneIdx] : clampedToneByIdx[TONE_NORMAL];
    }
  }

  if (layer.pixels.size > 0) {
    for (const [idx, override] of layer.pixels) {
      if (idx < 0 || idx >= totalPixels) {
        continue;
      }
      if (override.kind === 'paint') {
        colorGroupIds[idx] = override.colorGroupId;
        tones[idx] = clampedToneByIdx[TONE_KEY_TO_INDEX[override.tone]];
      } else {
        colorGroupIds[idx] = -1;
        tones[idx] = TONE_NORMAL;
      }
    }
  }

  return { colorGroupIds, tones };
}

/**
 * Top-to-bottom single-pixel composite lookup over visible layers, excluding `excludeLayerId`,
 * falling back to `backgroundFill`. Used for live Eraser underlay preview without allocations.
 */
export function resolveCompositePixelExcludingLayer(
  index: number,
  layers: readonly MapartLayer[],
  excludeLayerId: string,
  autoColorGroupIds: Int16Array,
  autoTones: Uint8Array,
  backgroundFill: BackgroundFillConfig,
  staircaseMode?: StaircaseMode,
): { colorGroupId: number; tone: ToneKey } | null {
  if (!Number.isInteger(index) || index < 0) {
    return null;
  }
  if (autoColorGroupIds.length > 0 && index >= autoColorGroupIds.length) {
    return null;
  }

  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer.visible || layer.id === excludeLayerId) {
      continue;
    }
    const px = resolveLayerPixelAt(layer, index, autoColorGroupIds, autoTones, staircaseMode);
    if (px !== null) {
      return px;
    }
  }

  if (backgroundFill.kind === 'palette') {
    return {
      colorGroupId: backgroundFill.colorGroupId,
      tone: clampOptionalTone(backgroundFill.tone, staircaseMode),
    };
  }
  return null;
}

/**
 * Composite a bottom-to-top stack of layers (`layers[0]` bottom -> `layers[n-1]` top)
 * with `backgroundFill`, producing final resolved arrays, RGBA preview, and exact `MaterialCounts`.
 *
 * - Hidden layers (`!layer.visible`) are skipped entirely.
 * - `'paint'` layers iterate sparsely (`O(layer.pixels.size)`), never scanning `totalPixels`.
 * - Transparent pixels on an `'auto'` layer (`{ kind: 'empty' }` holes or `autoColorGroupIds[i] < 0`)
 *   never overwrite already-composited pixels from lower layers.
 */
export function compositeLayersAndResolve(
  input: CompositeLayersInput,
): RenderPipelineApplyOutput {
  const {
    width,
    height,
    autoColorGroupIds,
    autoTones,
    layers,
    backgroundFill,
    selectedBlocks,
    colorGroups,
    settings,
  } = input;

  const totalPixels = Math.max(0, width * height);
  const colorGroupIds = new Int16Array(totalPixels);
  const tones = new Uint8Array(totalPixels);
  const rgba = new Uint8ClampedArray(totalPixels * 4);
  colorGroupIds.fill(-1);
  tones.fill(TONE_NORMAL);

  const groupById = new Map<number, ColorGroup>();
  for (let i = 0; i < colorGroups.length; i++) {
    groupById.set(colorGroups[i].id, colorGroups[i]);
  }

  const staircaseMode = settings.staircaseMode;
  const clampedToneByIdx = getClampedToneIndices(staircaseMode);
  const autoLen = Math.min(totalPixels, autoColorGroupIds.length);
  const autoTonesLen = autoTones.length;

  let hasVisibleLayerBelow = false;

  for (let l = 0; l < layers.length; l++) {
    const layer = layers[l];
    if (!layer.visible) {
      continue;
    }

    if (layer.kind === 'paint') {
      for (const [idx, override] of layer.pixels) {
        if (idx < 0 || idx >= totalPixels || override.kind !== 'paint') {
          continue;
        }
        colorGroupIds[idx] = override.colorGroupId;
        tones[idx] = clampedToneByIdx[TONE_KEY_TO_INDEX[override.tone]];
      }
      if (layer.pixels.size > 0) {
        hasVisibleLayerBelow = true;
      }
    } else {
      // layer.kind === 'auto'
      const hasOverrides = layer.pixels.size > 0;

      if (!hasVisibleLayerBelow) {
        // Fast path when no visible pixels exist underneath: no per-pixel Map lookup
        for (let i = 0; i < autoLen; i++) {
          const autoId = autoColorGroupIds[i];
          if (autoId >= 0) {
            colorGroupIds[i] = autoId;
            const rawToneIdx = i < autoTonesLen ? autoTones[i] : TONE_NORMAL;
            tones[i] =
              rawToneIdx <= 2 ? clampedToneByIdx[rawToneIdx] : clampedToneByIdx[TONE_NORMAL];
          }
        }
        if (hasOverrides) {
          for (const [idx, override] of layer.pixels) {
            if (idx < 0 || idx >= totalPixels) {
              continue;
            }
            if (override.kind === 'paint') {
              colorGroupIds[idx] = override.colorGroupId;
              tones[idx] = clampedToneByIdx[TONE_KEY_TO_INDEX[override.tone]];
            } else {
              colorGroupIds[idx] = -1;
              tones[idx] = TONE_NORMAL;
            }
          }
        }
      } else if (!hasOverrides) {
        // Visible layer below, no overrides on auto layer: only write opaque auto pixels
        for (let i = 0; i < autoLen; i++) {
          const autoId = autoColorGroupIds[i];
          if (autoId >= 0) {
            colorGroupIds[i] = autoId;
            const rawToneIdx = i < autoTonesLen ? autoTones[i] : TONE_NORMAL;
            tones[i] =
              rawToneIdx <= 2 ? clampedToneByIdx[rawToneIdx] : clampedToneByIdx[TONE_NORMAL];
          }
        }
      } else {
        // Visible layer below AND overrides on auto layer: preserve lower pixels through empty holes & autoId < 0
        for (let i = 0; i < autoLen; i++) {
          const override = layer.pixels.get(i);
          if (override !== undefined) {
            if (override.kind === 'paint') {
              colorGroupIds[i] = override.colorGroupId;
              tones[i] = clampedToneByIdx[TONE_KEY_TO_INDEX[override.tone]];
            }
            continue;
          }

          const autoId = autoColorGroupIds[i];
          if (autoId >= 0) {
            colorGroupIds[i] = autoId;
            const rawToneIdx = i < autoTonesLen ? autoTones[i] : TONE_NORMAL;
            tones[i] =
              rawToneIdx <= 2 ? clampedToneByIdx[rawToneIdx] : clampedToneByIdx[TONE_NORMAL];
          }
        }

        if (autoLen < totalPixels) {
          for (const [idx, override] of layer.pixels) {
            if (idx >= autoLen && idx < totalPixels && override.kind === 'paint') {
              colorGroupIds[idx] = override.colorGroupId;
              tones[idx] = clampedToneByIdx[TONE_KEY_TO_INDEX[override.tone]];
            }
          }
        }
      }

      hasVisibleLayerBelow = true;
    }
  }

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
    const gid = colorGroupIds[i];

    if (gid < 0) {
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
        tones[i] = TONE_NORMAL;
        rgba[outIdx] = 0;
        rgba[outIdx + 1] = 0;
        rgba[outIdx + 2] = 0;
        rgba[outIdx + 3] = 0;
        emptyPixels += 1;
      }
      continue;
    }

    const group = groupById.get(gid);
    if (group === undefined) {
      colorGroupIds[i] = -1;
      tones[i] = TONE_NORMAL;
      rgba[outIdx] = 0;
      rgba[outIdx + 1] = 0;
      rgba[outIdx + 2] = 0;
      rgba[outIdx + 3] = 0;
      emptyPixels += 1;
      continue;
    }

    const toneKey: ToneKey = TONE_INDEX_TO_KEY[tones[i]] ?? 'normal';
    const rgb = group.tones[toneKey];
    rgba[outIdx] = rgb[0];
    rgba[outIdx + 1] = rgb[1];
    rgba[outIdx + 2] = rgb[2];
    rgba[outIdx + 3] = 255;
    byColorGroup[gid] = (byColorGroup[gid] ?? 0) + 1;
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
