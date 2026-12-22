import type {
  ColorGroup,
  PaletteBlock,
  RenderSettings,
  StaircaseMode,
  SupportBlockMode,
  ToneKey,
} from '../types/mapart';

export interface PlacedBlock {
  x: number;
  y: number;
  z: number;
  blockId: string;
  /** Original unique palette block ID when distinct from `blockId` (e.g. `oak_log_horizontal` -> `oak_log`). */
  paletteId?: string;
  nbtProps?: Record<string, string>;
}

export interface BuiltRegion {
  name: string;
  posX: number;
  posY: number;
  posZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  blocks: PlacedBlock[];
}

export type BuildRegionMode = 'unified_single' | 'unified_subregions' | 'single_segment';

export interface BuildMapartRegionsParams {
  width: number;
  height: number;
  colorGroupIds: Int16Array;
  tones: Uint8Array;
  selectedBlocks: Record<number, string | null>;
  colorGroups: ColorGroup[];
  settings: RenderSettings;
  mode: BuildRegionMode;
  segmentX?: number;
  segmentY?: number;
}

export interface MapartHeightmap {
  width: number;
  height: number;
  /** Length = width * height; -1 for empty pixels, >= 0 for visible map blocks */
  heights: Int16Array;
  /** Minimum Y among visible map blocks (0 when empty) */
  minY: number;
  /** Maximum Y across ALL schematic blocks including supports & noobline (0 when empty) */
  maxY: number;
  /** True schematic Y-height: maxY + 1 when hasBlocks, 0 when empty */
  totalHeight: number;
  hasBlocks: boolean;
}

const SEGMENT_SIZE = 128;

interface RunNode {
  z: number;
  y: number;
  isNoobline: boolean;
  mandatory: boolean;
  blockId: string;
  paletteId?: string;
  nbtProps?: Record<string, string>;
}

interface ColumnEntry {
  x: number;
  y: number;
  z: number;
  blockId: string;
  paletteId?: string;
  nbtProps?: Record<string, string>;
  isSupport: boolean;
  isNoobline: boolean;
}

function normalizeBlockId(rawId: string, fallback = 'cobblestone'): string {
  const trimmed = rawId.trim().toLowerCase();
  if (!trimmed) {
    return fallback;
  }
  return trimmed.startsWith('minecraft:') ? trimmed.slice('minecraft:'.length) : trimmed;
}

function toneIndexToKey(toneIndex: number): ToneKey {
  if (toneIndex === 0) return 'dark';
  if (toneIndex === 2) return 'light';
  return 'normal';
}

function resolveEffectiveTone(rawTone: ToneKey, staircaseMode: StaircaseMode): ToneKey {
  switch (staircaseMode) {
    case 'OFF':
      return 'normal';
    case 'FULL_DARK':
      return 'dark';
    case 'FULL_LIGHT':
      return 'light';
    case 'CLASSIC':
    case 'VALLEY':
      return rawTone;
  }
}

function buildBlockLookup(
  colorGroups: ColorGroup[],
  selectedBlocks: Record<number, string | null>,
): Map<number, PaletteBlock> {
  const lookup = new Map<number, PaletteBlock>();
  for (const group of colorGroups) {
    if (group.blocks.length === 0) continue;
    const selectedId = selectedBlocks[group.id];
    const matched = selectedId
      ? group.blocks.find((b) => b.id === selectedId)
      : undefined;
    lookup.set(group.id, matched ?? group.blocks[0]);
  }
  return lookup;
}

function resolveSupportBlockMeta(
  supportBlockId: string,
  colorGroups: ColorGroup[],
): { blockId: string; nbtProps?: Record<string, string> } {
  for (const group of colorGroups) {
    for (const block of group.blocks) {
      if (block.id === supportBlockId) {
        const mcBlockId = normalizeBlockId(block.mcId ?? block.id, block.id);
        return {
          blockId: mcBlockId,
          nbtProps:
            block.nbtProps && Object.keys(block.nbtProps).length > 0
              ? block.nbtProps
              : undefined,
        };
      }
    }
  }
  return { blockId: supportBlockId };
}

function applyValleyPullDown(entries: ColumnEntry[]): void {
  if (entries.length === 0) return;

  const plateaus: Array<{ startIndex: number; endIndex: number }> = [
    { startIndex: 0, endIndex: 0 },
  ];
  let ascending = false;
  let currentPlateauStartIndex = 0;
  let visibleBlocksHeight = entries[0].y;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.isSupport || entry.isNoobline) {
      continue;
    }
    if (ascending && entry.y < visibleBlocksHeight) {
      ascending = false;
      plateaus.push({
        startIndex: currentPlateauStartIndex,
        endIndex: i,
      });
    } else if (entry.y > visibleBlocksHeight) {
      ascending = true;
      currentPlateauStartIndex = i;
    }
    visibleBlocksHeight = entry.y;
  }

  plateaus.push({ startIndex: entries.length, endIndex: entries.length });

  let prevNonPlateauPullDown = Number.MAX_SAFE_INTEGER;
  for (let p = 0; p < plateaus.length - 1; p++) {
    const curr = plateaus[p];
    const next = plateaus[p + 1];

    let pullDownHeight = Number.MAX_SAFE_INTEGER;
    for (let i = curr.endIndex; i < next.startIndex; i++) {
      if (entries[i].y < pullDownHeight) {
        pullDownHeight = entries[i].y;
      }
    }

    if (pullDownHeight !== Number.MAX_SAFE_INTEGER) {
      for (let i = curr.endIndex; i < next.startIndex; i++) {
        entries[i].y -= pullDownHeight;
      }
    } else {
      pullDownHeight = 0;
    }

    const plateauPullDown = Math.min(prevNonPlateauPullDown, pullDownHeight);
    if (curr.endIndex > curr.startIndex && plateauPullDown !== Number.MAX_SAFE_INTEGER) {
      for (let i = curr.startIndex; i < curr.endIndex; i++) {
        entries[i].y -= plateauPullDown;
      }
    }

    prevNonPlateauPullDown = pullDownHeight;
  }

  // Defensive clamp to guarantee minY >= 0 for every run
  let minY = Number.POSITIVE_INFINITY;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].y < minY) minY = entries[i].y;
  }
  if (minY < 0) {
    for (let i = 0; i < entries.length; i++) {
      entries[i].y -= minY;
    }
  }
}

function buildRunEntries(
  x: number,
  rStart: number,
  rEnd: number,
  width: number,
  colorGroupIds: Int16Array,
  tones: Uint8Array,
  blockLookup: Map<number, PaletteBlock>,
  staircaseMode: StaircaseMode,
  whereSupportBlocks: SupportBlockMode,
  supportBlockId: string,
  supportBlockProps: Record<string, string> | undefined,
  includeNoobline: boolean,
): ColumnEntry[] {
  const hasNoobline = includeNoobline && rStart === 0;
  const zOffset = includeNoobline ? 1 : 0;
  const nodes: RunNode[] = [];
  let currentY = 0;

  if (hasNoobline) {
    nodes.push({
      z: 0,
      y: currentY,
      isNoobline: true,
      mandatory: false,
      blockId: supportBlockId,
      nbtProps: supportBlockProps,
    });
  }

  for (let row = rStart; row <= rEnd; row++) {
    const idx = row * width + x;
    const groupId = colorGroupIds[idx];
    const block = blockLookup.get(groupId);
    if (!block) continue;

    const rawTone = toneIndexToKey(tones[idx]);
    const effectiveTone = resolveEffectiveTone(rawTone, staircaseMode);

    if (hasNoobline || row > rStart) {
      if (effectiveTone === 'dark') {
        currentY -= 1;
      } else if (effectiveTone === 'light') {
        currentY += 1;
      }
    }

    const nbtProps =
      block.nbtProps && Object.keys(block.nbtProps).length > 0
        ? block.nbtProps
        : undefined;

    const resolvedBlockId = block.mcId ?? block.id;

    nodes.push({
      z: row + zOffset,
      y: currentY,
      isNoobline: false,
      mandatory: block.supportBlockMandatory,
      blockId: normalizeBlockId(resolvedBlockId, resolvedBlockId),
      paletteId: block.mcId ? block.id : undefined,
      nbtProps,
    });
  }

  // Entries are generated in z ASC, y DESC order (top block first, then support blocks below)
  const entries: ColumnEntry[] = [];
  const count = nodes.length;

  for (let k = 0; k < count; k++) {
    const node = nodes[k];
    const north = k > 0 ? nodes[k - 1] : null;
    const south = k + 1 < count ? nodes[k + 1] : null;

    entries.push({
      x,
      y: node.y,
      z: node.z,
      blockId: node.blockId,
      paletteId: node.paletteId,
      nbtProps: node.nbtProps,
      isSupport: false,
      isNoobline: node.isNoobline,
    });

    let needSupport1 = false;
    let needSupport2 = false;

    switch (whereSupportBlocks) {
      case 'NONE':
        break;
      case 'IMPORTANT': {
        needSupport1 = !node.isNoobline && node.mandatory;
        break;
      }
      case 'ALL_OPTIMIZED': {
        const stepUpFromNorth = north !== null && node.y > north.y;
        const southStepsDown = south !== null && south.y < node.y;
        const levelWithNorth = north !== null && node.y === north.y;
        const southLevel = south !== null && south.y === node.y;

        needSupport1 =
          stepUpFromNorth ||
          southStepsDown ||
          node.mandatory ||
          (southLevel && south.mandatory) ||
          (levelWithNorth && north.mandatory);

        needSupport2 =
          (southStepsDown && south.mandatory) ||
          (stepUpFromNorth && north.mandatory);
        break;
      }
      case 'ALL_DOUBLE_OPTIMIZED': {
        const stepUpFromNorth = north !== null && node.y > north.y;
        const southStepsDown = south !== null && south.y < node.y;
        needSupport1 = true;
        needSupport2 = stepUpFromNorth || southStepsDown;
        break;
      }
    }

    if (needSupport1) {
      entries.push({
        x,
        y: node.y - 1,
        z: node.z,
        blockId: supportBlockId,
        nbtProps: supportBlockProps,
        isSupport: true,
        isNoobline: false,
      });
    }

    if (needSupport2) {
      entries.push({
        x,
        y: node.y - 2,
        z: node.z,
        blockId: supportBlockId,
        nbtProps: supportBlockProps,
        isSupport: true,
        isNoobline: false,
      });
    }
  }

  if (staircaseMode === 'VALLEY') {
    applyValleyPullDown(entries);
  } else if (staircaseMode === 'CLASSIC') {
    let minY = Number.POSITIVE_INFINITY;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].y < minY) minY = entries[i].y;
    }
    if (minY !== Number.POSITIVE_INFINITY && minY !== 0) {
      for (let i = 0; i < entries.length; i++) {
        entries[i].y -= minY;
      }
    }
  }

  return entries;
}

function buildUnifiedBlocks(
  width: number,
  height: number,
  colorGroupIds: Int16Array,
  tones: Uint8Array,
  selectedBlocks: Record<number, string | null>,
  colorGroups: ColorGroup[],
  settings: RenderSettings,
): PlacedBlock[] {
  const blockLookup = buildBlockLookup(colorGroups, selectedBlocks);
  const rawSupportBlockId = normalizeBlockId(settings.supportBlockId, 'cobblestone');
  const resolvedSupport = resolveSupportBlockMeta(rawSupportBlockId, colorGroups);
  const supportBlockId = resolvedSupport.blockId;
  const supportBlockProps = resolvedSupport.nbtProps;
  const staircaseMode = settings.staircaseMode;
  const whereSupportBlocks = settings.whereSupportBlocks;
  const includeNoobline = settings.includeNoobline ?? true;

  const allBlocks: PlacedBlock[] = [];

  for (let x = 0; x < width; x++) {
    let row = 0;
    while (row < height) {
      const idx = row * width + x;
      const groupId = colorGroupIds[idx];
      if (groupId < 0 || !blockLookup.has(groupId)) {
        row++;
        continue;
      }

      const rStart = row;
      while (row < height) {
        const curGroupId = colorGroupIds[row * width + x];
        if (curGroupId < 0 || !blockLookup.has(curGroupId)) {
          break;
        }
        row++;
      }
      const rEnd = row - 1;

      const runEntries = buildRunEntries(
        x,
        rStart,
        rEnd,
        width,
        colorGroupIds,
        tones,
        blockLookup,
        staircaseMode,
        whereSupportBlocks,
        supportBlockId,
        supportBlockProps,
        includeNoobline,
      );

      for (let i = 0; i < runEntries.length; i++) {
        const entry = runEntries[i];
        const placed: PlacedBlock = {
          x: entry.x,
          y: entry.y,
          z: entry.z,
          blockId: entry.blockId,
        };
        if (entry.paletteId) {
          placed.paletteId = entry.paletteId;
        }
        if (entry.nbtProps) {
          placed.nbtProps = entry.nbtProps;
        }
        allBlocks.push(placed);
      }
    }
  }

  // For global-plane modes (OFF, FULL_DARK, FULL_LIGHT), shift all blocks together
  // so global minY === 0 while keeping uniform horizontal/diagonal alignment across columns.
  if (
    allBlocks.length > 0 &&
    (staircaseMode === 'OFF' ||
      staircaseMode === 'FULL_DARK' ||
      staircaseMode === 'FULL_LIGHT')
  ) {
    let globalMinY = Number.POSITIVE_INFINITY;
    for (let i = 0; i < allBlocks.length; i++) {
      if (allBlocks[i].y < globalMinY) {
        globalMinY = allBlocks[i].y;
      }
    }
    if (globalMinY !== 0 && globalMinY !== Number.POSITIVE_INFINITY) {
      for (let i = 0; i < allBlocks.length; i++) {
        allBlocks[i].y -= globalMinY;
      }
    }
  }

  return allBlocks;
}

export function buildMapartRegions(params: BuildMapartRegionsParams): BuiltRegion[] {
  const {
    width,
    height,
    colorGroupIds,
    tones,
    selectedBlocks,
    colorGroups,
    settings,
    mode,
  } = params;

  if (width <= 0 || height <= 0) {
    return [];
  }

  if (mode === 'single_segment') {
    const segX = Math.max(0, params.segmentX ?? 0);
    const segY = Math.max(0, params.segmentY ?? 0);
    const startX = segX * SEGMENT_SIZE;
    const startY = segY * SEGMENT_SIZE;
    const segW = Math.min(SEGMENT_SIZE, Math.max(0, width - startX));
    const segH = Math.min(SEGMENT_SIZE, Math.max(0, height - startY));

    if (segW <= 0 || segH <= 0) {
      return [];
    }

    const subGroups = new Int16Array(segW * segH);
    const subTones = new Uint8Array(segW * segH);
    for (let sy = 0; sy < segH; sy++) {
      const srcRowOffset = (startY + sy) * width + startX;
      const dstRowOffset = sy * segW;
      for (let sx = 0; sx < segW; sx++) {
        subGroups[dstRowOffset + sx] = colorGroupIds[srcRowOffset + sx];
        subTones[dstRowOffset + sx] = tones[srcRowOffset + sx];
      }
    }

    const includeNoobline = settings.includeNoobline ?? true;
    const zOffset = includeNoobline ? 1 : 0;
    const blocks = buildUnifiedBlocks(
      segW,
      segH,
      subGroups,
      subTones,
      selectedBlocks,
      colorGroups,
      settings,
    );

    let maxY = 0;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].y > maxY) maxY = blocks[i].y;
    }

    return [
      {
        name: `Map_${segX}_${segY}`,
        posX: 0,
        posY: 0,
        posZ: 0,
        sizeX: segW,
        sizeY: blocks.length > 0 ? maxY + 1 : 1,
        sizeZ: segH + zOffset,
        blocks,
      },
    ];
  }

  const includeNoobline = settings.includeNoobline ?? true;
  const zOffset = includeNoobline ? 1 : 0;
  const globalBlocks = buildUnifiedBlocks(
    width,
    height,
    colorGroupIds,
    tones,
    selectedBlocks,
    colorGroups,
    settings,
  );

  if (mode === 'unified_single') {
    let maxY = 0;
    for (let i = 0; i < globalBlocks.length; i++) {
      if (globalBlocks[i].y > maxY) maxY = globalBlocks[i].y;
    }
    return [
      {
        name: 'Mapart',
        posX: 0,
        posY: 0,
        posZ: 0,
        sizeX: width,
        sizeY: globalBlocks.length > 0 ? maxY + 1 : 1,
        sizeZ: height + zOffset,
        blocks: globalBlocks,
      },
    ];
  }

  // unified_subregions: slice one unified continuous 3D relief into Map_${mx}_${mz} regions
  const mapSizeX = Math.max(1, Math.ceil(width / SEGMENT_SIZE));
  const mapSizeY = Math.max(1, Math.ceil(height / SEGMENT_SIZE));

  const buckets: PlacedBlock[][][] = [];
  for (let mz = 0; mz < mapSizeY; mz++) {
    const rowBuckets: PlacedBlock[][] = [];
    for (let mx = 0; mx < mapSizeX; mx++) {
      rowBuckets.push([]);
    }
    buckets.push(rowBuckets);
  }

  for (let i = 0; i < globalBlocks.length; i++) {
    const block = globalBlocks[i];
    const mx = Math.min(mapSizeX - 1, Math.floor(block.x / SEGMENT_SIZE));
    const mz =
      block.z < zOffset
        ? 0
        : Math.min(mapSizeY - 1, Math.floor((block.z - zOffset) / SEGMENT_SIZE));
    buckets[mz][mx].push(block);
  }

  const regions: BuiltRegion[] = [];
  for (let mz = 0; mz < mapSizeY; mz++) {
    const posZ = mz === 0 ? 0 : mz * SEGMENT_SIZE + zOffset;
    const segH = Math.min(SEGMENT_SIZE, height - mz * SEGMENT_SIZE);
    const sizeZ = mz === 0 ? segH + zOffset : segH;

    for (let mx = 0; mx < mapSizeX; mx++) {
      const posX = mx * SEGMENT_SIZE;
      const sizeX = Math.min(SEGMENT_SIZE, width - posX);
      const bucket = buckets[mz][mx];

      if (bucket.length === 0) {
        regions.push({
          name: `Map_${mx}_${mz}`,
          posX,
          posY: 0,
          posZ,
          sizeX,
          sizeY: 1,
          sizeZ,
          blocks: [],
        });
        continue;
      }

      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < bucket.length; i++) {
        const y = bucket[i].y;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }

      const posY = minY;
      const sizeY = maxY - minY + 1;
      const localBlocks: PlacedBlock[] = new Array<PlacedBlock>(bucket.length);

      for (let i = 0; i < bucket.length; i++) {
        const b = bucket[i];
        const local: PlacedBlock = {
          x: b.x - posX,
          y: b.y - posY,
          z: b.z - posZ,
          blockId: b.blockId,
        };
        if (b.paletteId) {
          local.paletteId = b.paletteId;
        }
        if (b.nbtProps) {
          local.nbtProps = b.nbtProps;
        }
        localBlocks[i] = local;
      }

      regions.push({
        name: `Map_${mx}_${mz}`,
        posX,
        posY,
        posZ,
        sizeX,
        sizeY,
        sizeZ,
        blocks: localBlocks,
      });
    }
  }

  return regions;
}

/**
 * Computes the exact 3D heightmap for a mapart canvas using the identical staircasing
 * and support-block placement logic as `buildMapartRegions(..., mode: 'unified_single')`.
 *
 * Guarantees `totalHeight === buildMapartRegions(..., mode: 'unified_single')[0].sizeY`
 * whenever at least one map block exists, and `totalHeight === 0` on an empty canvas.
 */
export function computeHeightmap(
  params: Omit<BuildMapartRegionsParams, 'mode' | 'segmentX' | 'segmentY'>,
): MapartHeightmap {
  const {
    width,
    height,
    colorGroupIds,
    tones,
    selectedBlocks,
    colorGroups,
    settings,
  } = params;

  if (width <= 0 || height <= 0) {
    return {
      width: Math.max(0, width),
      height: Math.max(0, height),
      heights: new Int16Array(0),
      minY: 0,
      maxY: 0,
      totalHeight: 0,
      hasBlocks: false,
    };
  }

  const totalPixels = width * height;
  const heights = new Int16Array(totalPixels).fill(-1);
  const hasVisible = new Uint8Array(totalPixels);

  const blockLookup = buildBlockLookup(colorGroups, selectedBlocks);
  const rawSupportBlockId = normalizeBlockId(settings.supportBlockId, 'cobblestone');
  const resolvedSupport = resolveSupportBlockMeta(rawSupportBlockId, colorGroups);
  const supportBlockId = resolvedSupport.blockId;
  const supportBlockProps = resolvedSupport.nbtProps;
  const staircaseMode = settings.staircaseMode;
  const whereSupportBlocks = settings.whereSupportBlocks;
  const includeNoobline = settings.includeNoobline ?? true;
  const zOffset = includeNoobline ? 1 : 0;

  let hasBlocks = false;
  let rawAllMinY = Number.POSITIVE_INFINITY;
  let rawAllMaxY = Number.NEGATIVE_INFINITY;
  let rawVisibleMinY = Number.POSITIVE_INFINITY;

  for (let x = 0; x < width; x++) {
    let row = 0;
    while (row < height) {
      const idx = row * width + x;
      const groupId = colorGroupIds[idx];
      if (groupId < 0 || !blockLookup.has(groupId)) {
        row++;
        continue;
      }

      const rStart = row;
      while (row < height) {
        const curGroupId = colorGroupIds[row * width + x];
        if (curGroupId < 0 || !blockLookup.has(curGroupId)) {
          break;
        }
        row++;
      }
      const rEnd = row - 1;

      const runEntries = buildRunEntries(
        x,
        rStart,
        rEnd,
        width,
        colorGroupIds,
        tones,
        blockLookup,
        staircaseMode,
        whereSupportBlocks,
        supportBlockId,
        supportBlockProps,
        includeNoobline,
      );

      for (let i = 0; i < runEntries.length; i++) {
        const entry = runEntries[i];
        hasBlocks = true;
        if (entry.y < rawAllMinY) rawAllMinY = entry.y;
        if (entry.y > rawAllMaxY) rawAllMaxY = entry.y;

        if (!entry.isSupport && !entry.isNoobline) {
          const pixelIdx = (entry.z - zOffset) * width + entry.x;
          heights[pixelIdx] = entry.y;
          hasVisible[pixelIdx] = 1;
          if (entry.y < rawVisibleMinY) rawVisibleMinY = entry.y;
        }
      }
    }
  }

  if (!hasBlocks) {
    return {
      width,
      height,
      heights,
      minY: 0,
      maxY: 0,
      totalHeight: 0,
      hasBlocks: false,
    };
  }

  const isGlobalPlane =
    staircaseMode === 'OFF' ||
    staircaseMode === 'FULL_DARK' ||
    staircaseMode === 'FULL_LIGHT';
  const shift =
    isGlobalPlane && rawAllMinY !== 0 && rawAllMinY !== Number.POSITIVE_INFINITY
      ? -rawAllMinY
      : 0;

  if (shift !== 0) {
    for (let i = 0; i < totalPixels; i++) {
      if (hasVisible[i] === 1) {
        heights[i] += shift;
      }
    }
  }

  const maxY = Math.max(0, rawAllMaxY + shift);
  const minY =
    rawVisibleMinY !== Number.POSITIVE_INFINITY
      ? Math.max(0, rawVisibleMinY + shift)
      : 0;

  return {
    width,
    height,
    heights,
    minY,
    maxY,
    totalHeight: maxY + 1,
    hasBlocks: true,
  };
}
