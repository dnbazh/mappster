import { describe, expect, it } from 'vitest';
import { PALETTE_DATA, buildDefaultSelectedBlocks } from '../../data/paletteLoader';
import {
  applyOverridesAndResolve,
  computeSupportBlockCounts,
} from '../../engine/renderPipeline';
import type {
  PixelOverride,
  RenderSettings,
  StaircaseMode,
  SupportBlockMode,
} from '../../types/mapart';
import {
  buildMapartRegions,
  computeHeightmap,
  type PlacedBlock,
} from '../staircasing';

function makeSettings(overrides: Partial<RenderSettings> = {}): RenderSettings {
  return {
    versionId: '26.4.1',
    mapSizeX: 1,
    mapSizeY: 1,
    crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
    backgroundFill: { kind: 'transparent' },
    showGridOverlay: true,
    showChunkGrid: false,
    staircaseMode: 'CLASSIC',
    moreStaircaseOptions: false,
    whereSupportBlocks: 'NONE',
    supportBlockId: 'cobblestone',
    includeNoobline: true,
    betterColour: true,
    ditherMethod: 'FloydSteinberg',
    preprocessingEnabled: false,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    red: 100,
    green: 100,
    blue: 100,
    backgroundBlendMode: 'OFF',
    ...overrides,
  };
}

function assertNoDuplicatePositions(blocks: PlacedBlock[]): void {
  const seen = new Set<string>();
  for (const b of blocks) {
    const key = `${b.x},${b.y},${b.z}`;
    expect(seen.has(key), `Duplicate block at ${key}`).toBe(false);
    seen.add(key);
  }
}

function getTopBlockYByXZ(blocks: PlacedBlock[]): Map<string, PlacedBlock> {
  const top = new Map<string, PlacedBlock>();
  for (const b of blocks) {
    const key = `${b.x},${b.z}`;
    const prev = top.get(key);
    if (!prev || b.y > prev.y) {
      top.set(key, b);
    }
  }
  return top;
}

describe('staircasing: all 5 modes & 4 support modes', () => {
  const colorGroups = PALETTE_DATA.colorGroups;
  const defaultSelected = buildDefaultSelectedBlocks();

  // Group 1 -> grass_block (mandatory: false); Group 2 -> sand (mandatory: true)
  const solidGroupId = 1;
  const sandGroupId = 2;

  it('OFF mode places all map blocks on a single flat Y plane', () => {
    const width = 4;
    const height = 8;
    const colorGroupIds = new Int16Array(width * height).fill(solidGroupId);
    const tones = new Uint8Array(width * height).fill(1); // normal

    const [regionNone] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'OFF', whereSupportBlocks: 'NONE' }),
      mode: 'unified_single',
    });

    expect(regionNone.sizeX).toBe(width);
    expect(regionNone.sizeY).toBe(1);
    expect(regionNone.sizeZ).toBe(height + 1);
    expect(regionNone.blocks.length).toBe(width * (height + 1));
    expect(regionNone.blocks.every((b) => b.y === 0)).toBe(true);
    assertNoDuplicatePositions(regionNone.blocks);

    // With mandatory sand + IMPORTANT support, all map blocks stay flat at y = 1, support at y = 0
    colorGroupIds[0] = sandGroupId;
    const [regionImportant] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'OFF', whereSupportBlocks: 'IMPORTANT' }),
      mode: 'unified_single',
    });

    expect(regionImportant.sizeY).toBe(2);
    const topByXZ = getTopBlockYByXZ(regionImportant.blocks);
    for (const topBlock of topByXZ.values()) {
      expect(topBlock.y).toBe(1);
    }
    const supports = regionImportant.blocks.filter((b) => b.y === 0);
    expect(supports).toHaveLength(1);
    expect(supports[0]).toMatchObject({ x: 0, y: 0, z: 1, blockId: 'cobblestone' });
  });

  it('CLASSIC mode maintains exact continuous 3D steps and minY = 0 per column', () => {
    const width = 2;
    const height = 10;
    const colorGroupIds = new Int16Array(width * height).fill(solidGroupId);
    const tones = new Uint8Array(width * height);
    // Column 0: dark, dark, normal, light, light, light, dark, normal, light, dark
    const col0Pattern = [0, 0, 1, 2, 2, 2, 0, 1, 2, 0];
    // Column 1: all light
    const col1Pattern = [2, 2, 2, 2, 2, 2, 2, 2, 2, 2];

    for (let r = 0; r < height; r++) {
      tones[r * width + 0] = col0Pattern[r];
      tones[r * width + 1] = col1Pattern[r];
    }

    const [region] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'NONE' }),
      mode: 'unified_single',
    });

    assertNoDuplicatePositions(region.blocks);
    const top = getTopBlockYByXZ(region.blocks);

    for (let x = 0; x < width; x++) {
      let colMinY = Infinity;
      for (let z = 0; z <= height; z++) {
        const b = top.get(`${x},${z}`);
        expect(b).toBeDefined();
        if (b && b.y < colMinY) colMinY = b.y;
      }
      expect(colMinY).toBe(0);

      for (let r = 0; r < height; r++) {
        const prev = top.get(`${x},${r}`)!;
        const curr = top.get(`${x},${r + 1}`)!;
        const expectedDelta = tones[r * width + x] === 0 ? -1 : tones[r * width + x] === 2 ? 1 : 0;
        expect(curr.y - prev.y).toBe(expectedDelta);
      }
    }
  });

  it('VALLEY mode preserves all shades while pulling valleys down to y = 0 for smaller height than CLASSIC', () => {
    const width = 1;
    const height = 24;
    const colorGroupIds = new Int16Array(width * height).fill(solidGroupId);
    const tones = new Uint8Array(width * height);
    // Sawtooth waves that drift upward in CLASSIC: 3 lights, 1 dark repeated 6 times
    for (let r = 0; r < height; r++) {
      tones[r] = r % 4 === 3 ? 0 : 2;
    }

    const [classicRegion] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'ALL_OPTIMIZED' }),
      mode: 'unified_single',
    });

    const [valleyRegion] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'VALLEY', whereSupportBlocks: 'ALL_OPTIMIZED' }),
      mode: 'unified_single',
    });

    expect(valleyRegion.sizeY).toBeLessThan(classicRegion.sizeY);
    assertNoDuplicatePositions(valleyRegion.blocks);
    expect(valleyRegion.blocks.every((b) => b.y >= 0 && b.y < valleyRegion.sizeY)).toBe(true);

    const top = getTopBlockYByXZ(valleyRegion.blocks);
    for (let r = 0; r < height; r++) {
      const prev = top.get(`0,${r}`)!;
      const curr = top.get(`0,${r + 1}`)!;
      const tone = tones[r];
      if (tone === 0) expect(curr.y).toBeLessThan(prev.y);
      else if (tone === 2) expect(curr.y).toBeGreaterThan(prev.y);
      else expect(curr.y).toBe(prev.y);
    }
  });

  it('FULL_DARK descends and FULL_LIGHT ascends strictly with minY = 0', () => {
    const width = 2;
    const height = 12;
    const colorGroupIds = new Int16Array(width * height).fill(solidGroupId);
    const tones = new Uint8Array(width * height).fill(1);

    const [darkRegion] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'FULL_DARK', whereSupportBlocks: 'NONE' }),
      mode: 'unified_single',
    });
    expect(darkRegion.sizeY).toBe(height + 1);
    const darkTop = getTopBlockYByXZ(darkRegion.blocks);
    expect(darkTop.get('0,0')!.y).toBe(height);
    expect(darkTop.get(`0,${height}`)!.y).toBe(0);

    const [lightRegion] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'FULL_LIGHT', whereSupportBlocks: 'NONE' }),
      mode: 'unified_single',
    });
    expect(lightRegion.sizeY).toBe(height + 1);
    const lightTop = getTopBlockYByXZ(lightRegion.blocks);
    expect(lightTop.get('0,0')!.y).toBe(0);
    expect(lightTop.get(`0,${height}`)!.y).toBe(height);
  });

  it('ALL_OPTIMIZED & ALL_DOUBLE_OPTIMIZED place exact support blocks (including 2nd under-support)', () => {
    const width = 1;
    const height = 5;
    // Row 0: solid (normal), Row 1: sand (dark -> mandatory!), Row 2: solid (light after mandatory!), Row 3: solid (normal), Row 4: solid (normal)
    const colorGroupIds = new Int16Array([
      solidGroupId,
      sandGroupId,
      solidGroupId,
      solidGroupId,
      solidGroupId,
    ]);
    const tones = new Uint8Array([1, 0, 2, 1, 1]);

    const [optRegion] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({
        staircaseMode: 'CLASSIC',
        whereSupportBlocks: 'ALL_OPTIMIZED',
        supportBlockId: 'netherrack',
      }),
      mode: 'unified_single',
    });

    assertNoDuplicatePositions(optRegion.blocks);
    // Count support blocks per z (excluding noobline top at z=0)
    const countAtZ = (z: number): number =>
      optRegion.blocks.filter((b) => b.z === z).length;

    // z=0 (noobline, south=solid normal): 1 block (noobline only)
    expect(countAtZ(0)).toBe(1);
    // z=1 (row 0 solid normal, south=sand dark mandatory): map + support1 + support2 = 3 blocks! (criteria 2 & 6)
    expect(countAtZ(1)).toBe(3);
    // z=2 (row 1 sand dark mandatory, south=solid light): map + support1 = 2 blocks (criterion 3)
    expect(countAtZ(2)).toBe(2);
    // z=3 (row 2 solid light, north=sand mandatory): map + support1 + support2 = 3 blocks! (criteria 1 & 7)
    expect(countAtZ(3)).toBe(3);
    // z=4 (row 3 solid normal, north=solid, south=solid normal): map only = 1 block
    expect(countAtZ(4)).toBe(1);
    // z=5 (row 4 solid normal): map only = 1 block
    expect(countAtZ(5)).toBe(1);

    const [doubleRegion] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({
        staircaseMode: 'CLASSIC',
        whereSupportBlocks: 'ALL_DOUBLE_OPTIMIZED',
        supportBlockId: 'netherrack',
      }),
      mode: 'unified_single',
    });
    assertNoDuplicatePositions(doubleRegion.blocks);
    // In ALL_DOUBLE_OPTIMIZED every z (0..5) has at least 2 blocks (top + 1st support),
    // and z=1 (south dark) and z=3 (light step) have 3 blocks!
    const doubleCountAtZ = (z: number): number =>
      doubleRegion.blocks.filter((b) => b.z === z).length;
    expect(doubleCountAtZ(0)).toBe(2);
    expect(doubleCountAtZ(1)).toBe(3);
    expect(doubleCountAtZ(2)).toBe(2);
    expect(doubleCountAtZ(3)).toBe(3);
    expect(doubleCountAtZ(4)).toBe(2);
    expect(doubleCountAtZ(5)).toBe(2);
  });

  it('places ZERO blocks on empty/air pixels across all 20 staircase × support combinations', () => {
    const width = 4;
    const height = 10;
    const colorGroupIds = new Int16Array(width * height).fill(-1);
    const tones = new Uint8Array(width * height).fill(1);

    // Col 0: non-empty rows 0..2, air 3..5, non-empty 6..8, air 9
    for (const r of [0, 1, 2, 6, 7, 8]) {
      colorGroupIds[r * width + 0] = r % 2 === 0 ? sandGroupId : solidGroupId;
      tones[r * width + 0] = (r % 3) as 0 | 1 | 2;
    }
    // Col 1: starts with air (rows 0..3), isolated single pixel at row 4, air 5..6, run 7..9
    colorGroupIds[4 * width + 1] = sandGroupId;
    tones[4 * width + 1] = 0;
    for (const r of [7, 8, 9]) {
      colorGroupIds[r * width + 1] = solidGroupId;
      tones[r * width + 1] = r === 8 ? 2 : 0;
    }
    // Col 2: completely empty!
    // Col 3: full column
    for (let r = 0; r < height; r++) {
      colorGroupIds[r * width + 3] = solidGroupId;
      tones[r * width + 3] = (r % 3) as 0 | 1 | 2;
    }

    const staircaseModes: StaircaseMode[] = [
      'OFF',
      'CLASSIC',
      'VALLEY',
      'FULL_DARK',
      'FULL_LIGHT',
    ];
    const supportModes: SupportBlockMode[] = [
      'NONE',
      'IMPORTANT',
      'ALL_OPTIMIZED',
      'ALL_DOUBLE_OPTIMIZED',
    ];

    for (const staircaseMode of staircaseModes) {
      for (const whereSupportBlocks of supportModes) {
        const [region] = buildMapartRegions({
          width,
          height,
          colorGroupIds,
          tones,
          selectedBlocks: defaultSelected,
          colorGroups,
          settings: makeSettings({ staircaseMode, whereSupportBlocks }),
          mode: 'unified_single',
        });

        assertNoDuplicatePositions(region.blocks);

        for (const b of region.blocks) {
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x).toBeLessThan(region.sizeX);
          expect(b.y).toBeGreaterThanOrEqual(0);
          expect(b.y).toBeLessThan(region.sizeY);
          expect(b.z).toBeGreaterThanOrEqual(0);
          expect(b.z).toBeLessThan(region.sizeZ);

          if (b.z === 0) {
            // Noobline only exists when row 0 is non-empty!
            expect(colorGroupIds[0 * width + b.x]).toBeGreaterThanOrEqual(0);
          } else {
            const row = b.z - 1;
            expect(colorGroupIds[row * width + b.x]).toBeGreaterThanOrEqual(0);
          }
        }

        // Column 2 must have zero blocks total
        expect(region.blocks.filter((b) => b.x === 2)).toHaveLength(0);
        // Column 1 row 0 is air -> no noobline at (1, *, 0)
        expect(region.blocks.filter((b) => b.x === 1 && b.z === 0)).toHaveLength(0);
      }
    }
  });

  it('handles completely empty map gracefully', () => {
    const width = 8;
    const height = 8;
    const [region] = buildMapartRegions({
      width,
      height,
      colorGroupIds: new Int16Array(width * height).fill(-1),
      tones: new Uint8Array(width * height),
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'VALLEY', whereSupportBlocks: 'ALL_OPTIMIZED' }),
      mode: 'unified_single',
    });

    expect(region.blocks).toHaveLength(0);
    expect(region.sizeX).toBe(8);
    expect(region.sizeY).toBe(1);
    expect(region.sizeZ).toBe(9);
  });

  it('unified_subregions produces seamless 2x2 regions whose global coordinates match unified_single 1:1', () => {
    const width = 256;
    const height = 256;
    const colorGroupIds = new Int16Array(width * height);
    const tones = new Uint8Array(width * height);

    // Populate a rich non-trivial 2x2 pattern including slabs (with nbtProps) and sand
    const customSelected: Record<number, string | null> = {
      ...defaultSelected,
      2: 'birch_slab', // has nbtProps: { type: 'bottom' }
    };

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        // Leave a small transparent patch in Map_1_1
        if (x >= 180 && x < 200 && y >= 180 && y < 200) {
          colorGroupIds[idx] = -1;
          tones[idx] = 1;
          continue;
        }
        colorGroupIds[idx] = ((x + y) % 5) + 1;
        tones[idx] = ((x * 7 + y * 3) % 3) as 0 | 1 | 2;
      }
    }

    const settings = makeSettings({
      mapSizeX: 2,
      mapSizeY: 2,
      staircaseMode: 'VALLEY',
      whereSupportBlocks: 'ALL_OPTIMIZED',
    });

    const [unified] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: customSelected,
      colorGroups,
      settings,
      mode: 'unified_single',
    });

    const subregions = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: customSelected,
      colorGroups,
      settings,
      mode: 'unified_subregions',
    });

    expect(subregions).toHaveLength(4);
    expect(subregions.map((r) => r.name)).toEqual([
      'Map_0_0',
      'Map_1_0',
      'Map_0_1',
      'Map_1_1',
    ]);

    // Check top row vs bottom row positions and Z sizes
    expect(subregions[0]).toMatchObject({ posX: 0, posZ: 0, sizeX: 128, sizeZ: 129 });
    expect(subregions[1]).toMatchObject({ posX: 128, posZ: 0, sizeX: 128, sizeZ: 129 });
    expect(subregions[2]).toMatchObject({ posX: 0, posZ: 129, sizeX: 128, sizeZ: 128 });
    expect(subregions[3]).toMatchObject({ posX: 128, posZ: 129, sizeX: 128, sizeZ: 128 });

    // Reconstruct global blocks from all 4 subregions and compare 1:1 with unified_single
    const encodeCoord = (x: number, y: number, z: number): number =>
      (y * (height + 1) + z) * width + x;
    const encodeBlockSig = (b: PlacedBlock): string =>
      b.nbtProps?.type ? `${b.blockId}|${b.nbtProps.type}` : b.blockId;

    const unifiedMap = new Map<number, string>();
    for (let i = 0; i < unified.blocks.length; i++) {
      const b = unified.blocks[i];
      unifiedMap.set(encodeCoord(b.x, b.y, b.z), encodeBlockSig(b));
    }

    const combinedMap = new Map<number, string>();
    let outOfBoundsCount = 0;
    let duplicateCount = 0;
    for (const reg of subregions) {
      let minLocalY = Infinity;
      for (let i = 0; i < reg.blocks.length; i++) {
        const b = reg.blocks[i];
        if (
          b.x < 0 || b.x >= reg.sizeX ||
          b.y < 0 || b.y >= reg.sizeY ||
          b.z < 0 || b.z >= reg.sizeZ
        ) {
          outOfBoundsCount++;
        }
        if (b.y < minLocalY) minLocalY = b.y;

        const key = encodeCoord(reg.posX + b.x, reg.posY + b.y, reg.posZ + b.z);
        if (combinedMap.has(key)) {
          duplicateCount++;
        }
        combinedMap.set(key, encodeBlockSig(b));
      }
      // Compact vertical bounding box: posY = minYInRegion => minLocalY === 0
      expect(minLocalY).toBe(0);
    }

    expect(outOfBoundsCount).toBe(0);
    expect(duplicateCount).toBe(0);
    expect(combinedMap.size).toBe(unifiedMap.size);

    let mismatchCount = 0;
    for (const [k, v] of unifiedMap) {
      if (combinedMap.get(k) !== v) {
        mismatchCount++;
      }
    }
    expect(mismatchCount).toBe(0);

    // Verify birch_slab kept nbtProps: { type: 'bottom' }
    const slabBlock = unified.blocks.find((b) => b.blockId === 'birch_slab');
    expect(slabBlock).toBeDefined();
    expect(slabBlock?.nbtProps).toEqual({ type: 'bottom' });
  });

  it('single_segment builds an autonomous 128x129 tile with its own north noobline and local minY = 0', () => {
    const width = 256;
    const height = 256;
    const colorGroupIds = new Int16Array(width * height).fill(solidGroupId);
    const tones = new Uint8Array(width * height).fill(2); // light

    const [seg] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({
        mapSizeX: 2,
        mapSizeY: 2,
        staircaseMode: 'CLASSIC',
        whereSupportBlocks: 'NONE',
      }),
      mode: 'single_segment',
      segmentX: 1,
      segmentY: 1,
    });

    expect(seg.name).toBe('Map_1_1');
    expect(seg.posX).toBe(0);
    expect(seg.posY).toBe(0);
    expect(seg.posZ).toBe(0);
    expect(seg.sizeX).toBe(128);
    expect(seg.sizeZ).toBe(129);
    expect(seg.sizeY).toBe(129);
    // Has its own noobline row at z = 0
    expect(seg.blocks.filter((b) => b.z === 0)).toHaveLength(128);
    expect(Math.min(...seg.blocks.map((b) => b.y))).toBe(0);
  });

  it('cross-module invariant: computeSupportBlockCounts matches actual support + noobline blocks across all 20 modes with air gaps & manual overrides', () => {
    const width = 6;
    const height = 14;
    const autoColorGroupIds = new Int16Array(width * height).fill(-1);
    const autoTones = new Uint8Array(width * height).fill(1);

    // Col 0: starts at row 0 with mandatory sand + dark/light transitions + mid-column air gap + light-starting second run
    for (const r of [0, 1, 2, 3, 6, 7, 8, 9, 12, 13]) {
      autoColorGroupIds[r * width + 0] = r % 3 === 0 ? sandGroupId : solidGroupId;
      autoTones[r * width + 0] = r === 6 ? 2 : ((r * 2) % 3);
    }
    // Col 1: starts after air gap (rows 0..2 empty), isolated single mandatory pixel at row 3 with light tone, gap, then run
    autoColorGroupIds[3 * width + 1] = sandGroupId;
    autoTones[3 * width + 1] = 2; // light tone right after air gap!
    for (const r of [5, 6, 7, 8]) {
      autoColorGroupIds[r * width + 1] = r === 6 ? sandGroupId : solidGroupId;
      autoTones[r * width + 1] = r === 5 ? 2 : r === 6 ? 0 : r === 7 ? 2 : 1;
    }
    // Col 2: completely empty
    // Col 3: full column alternating sand & solid across all 3 tones
    for (let r = 0; r < height; r++) {
      autoColorGroupIds[r * width + 3] = r % 2 === 0 ? sandGroupId : solidGroupId;
      autoTones[r * width + 3] = (r % 3) as 0 | 1 | 2;
    }
    // Col 4: starts at row 0 with light tone, air gap at row 1, then light run at rows 2..5
    autoColorGroupIds[0 * width + 4] = solidGroupId;
    autoTones[0 * width + 4] = 2;
    for (const r of [2, 3, 4, 5]) {
      autoColorGroupIds[r * width + 4] = r === 3 ? sandGroupId : solidGroupId;
      autoTones[r * width + 4] = 2;
    }
    // Col 5: starts at row 0 with dark tone and mandatory sand
    for (let r = 0; r < 6; r++) {
      autoColorGroupIds[r * width + 5] = sandGroupId;
      autoTones[r * width + 5] = 0;
    }

    // Manual overrides including erasing a row-0 pixel, painting dark/light overrides (which clamp in OFF/FULL_DARK/FULL_LIGHT), and painting inside an air gap
    const overrides = new Map<number, PixelOverride>([
      [0 * width + 3, { kind: 'empty' }],
      [4 * width + 2, { kind: 'paint', colorGroupId: sandGroupId, tone: 'light' }],
      [5 * width + 2, { kind: 'paint', colorGroupId: solidGroupId, tone: 'dark' }],
      [7 * width + 4, { kind: 'paint', colorGroupId: sandGroupId, tone: 'dark' }],
      [10 * width + 0, { kind: 'paint', colorGroupId: solidGroupId, tone: 'light' }],
    ]);

    const staircaseModes: StaircaseMode[] = [
      'OFF',
      'CLASSIC',
      'VALLEY',
      'FULL_DARK',
      'FULL_LIGHT',
    ];
    const supportModes: SupportBlockMode[] = [
      'NONE',
      'IMPORTANT',
      'ALL_OPTIMIZED',
      'ALL_DOUBLE_OPTIMIZED',
    ];

    for (const staircaseMode of staircaseModes) {
      for (const whereSupportBlocks of supportModes) {
        const settings = makeSettings({
          staircaseMode,
          whereSupportBlocks,
          supportBlockId: 'netherrack',
        });

        const resolved = applyOverridesAndResolve({
          width,
          height,
          autoColorGroupIds,
          autoTones,
          overrides,
          backgroundFill: { kind: 'transparent' },
          selectedBlocks: defaultSelected,
          colorGroups,
          settings,
        });

        const [region] = buildMapartRegions({
          width,
          height,
          colorGroupIds: resolved.colorGroupIds,
          tones: resolved.tones,
          selectedBlocks: defaultSelected,
          colorGroups,
          settings,
          mode: 'unified_single',
        });

        let filledMapPixels = 0;
        for (let i = 0; i < resolved.colorGroupIds.length; i++) {
          if (resolved.colorGroupIds[i] >= 0) filledMapPixels++;
        }

        const actualSupportAndNoobline = region.blocks.length - filledMapPixels;
        const computedSupport = computeSupportBlockCounts(
          width,
          height,
          resolved.colorGroupIds,
          resolved.tones,
          defaultSelected,
          colorGroups,
          settings,
        );

        expect(
          computedSupport,
          `Mismatch for ${staircaseMode} × ${whereSupportBlocks}`,
        ).toBe(actualSupportAndNoobline);
        expect(
          resolved.counts.supportBlocks,
          `Resolved supportBlocks mismatch for ${staircaseMode} × ${whereSupportBlocks}`,
        ).toBe(actualSupportAndNoobline);
        expect(
          resolved.counts.totalBlocks,
          `Resolved totalBlocks mismatch for ${staircaseMode} × ${whereSupportBlocks}`,
        ).toBe(region.blocks.length);
      }
    }
  });

  it('computeHeightmap matches buildMapartRegions(unified_single).sizeY and visible block Y across all 20 staircase × support modes', () => {
    const width = 5;
    const height = 12;
    const colorGroupIds = new Int16Array(width * height).fill(-1);
    const tones = new Uint8Array(width * height).fill(1);

    // Col 0: full column alternating solid & sand with varied tones
    for (let r = 0; r < height; r++) {
      colorGroupIds[r * width + 0] = r % 3 === 0 ? sandGroupId : solidGroupId;
      tones[r * width + 0] = ((r * 2 + 1) % 3) as 0 | 1 | 2;
    }
    // Col 1: starts at row 0, air gap in middle, second run below
    for (const r of [0, 1, 2, 6, 7, 8, 9]) {
      colorGroupIds[r * width + 1] = r === 7 ? sandGroupId : solidGroupId;
      tones[r * width + 1] = (r % 3) as 0 | 1 | 2;
    }
    // Col 2: starts after air gap (no noobline)
    for (const r of [3, 4, 5]) {
      colorGroupIds[r * width + 2] = sandGroupId;
      tones[r * width + 2] = r === 4 ? 2 : 0;
    }
    // Col 3: completely empty
    // Col 4: continuous upward light staircase
    for (let r = 0; r < height; r++) {
      colorGroupIds[r * width + 4] = solidGroupId;
      tones[r * width + 4] = 2;
    }

    const staircaseModes: StaircaseMode[] = [
      'OFF',
      'CLASSIC',
      'VALLEY',
      'FULL_DARK',
      'FULL_LIGHT',
    ];
    const supportModes: SupportBlockMode[] = [
      'NONE',
      'IMPORTANT',
      'ALL_OPTIMIZED',
      'ALL_DOUBLE_OPTIMIZED',
    ];

    for (const staircaseMode of staircaseModes) {
      for (const whereSupportBlocks of supportModes) {
        const settings = makeSettings({
          staircaseMode,
          whereSupportBlocks,
          supportBlockId: 'cobblestone',
        });

        const [region] = buildMapartRegions({
          width,
          height,
          colorGroupIds,
          tones,
          selectedBlocks: defaultSelected,
          colorGroups,
          settings,
          mode: 'unified_single',
        });

        const hm = computeHeightmap({
          width,
          height,
          colorGroupIds,
          tones,
          selectedBlocks: defaultSelected,
          colorGroups,
          settings,
        });

        expect(hm.width).toBe(width);
        expect(hm.height).toBe(height);
        expect(hm.hasBlocks).toBe(true);
        expect(
          hm.totalHeight,
          `totalHeight mismatch for ${staircaseMode} × ${whereSupportBlocks}`,
        ).toBe(region.sizeY);
        expect(hm.maxY + 1).toBe(hm.totalHeight);
        expect(hm.minY).toBeGreaterThanOrEqual(0);
        expect(hm.minY).toBeLessThanOrEqual(hm.maxY);

        // Verify every pixel's height equals the top block at (x, z = row + 1) or -1 for empty
        const topByXZ = getTopBlockYByXZ(region.blocks);
        for (let r = 0; r < height; r++) {
          for (let x = 0; x < width; x++) {
            const idx = r * width + x;
            const topBlock = topByXZ.get(`${x},${r + 1}`);
            if (colorGroupIds[idx] < 0) {
              expect(hm.heights[idx]).toBe(-1);
              expect(topBlock).toBeUndefined();
            } else {
              expect(topBlock).toBeDefined();
              expect(
                hm.heights[idx],
                `Pixel (${x},${r}) Y mismatch for ${staircaseMode} × ${whereSupportBlocks}`,
              ).toBe(topBlock!.y);
            }
          }
        }
      }
    }
  });

  it('computeHeightmap handles empty canvases and zero dimensions cleanly', () => {
    const empty = computeHeightmap({
      width: 6,
      height: 6,
      colorGroupIds: new Int16Array(36).fill(-1),
      tones: new Uint8Array(36),
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings({ staircaseMode: 'VALLEY', whereSupportBlocks: 'ALL_OPTIMIZED' }),
    });

    expect(empty.hasBlocks).toBe(false);
    expect(empty.totalHeight).toBe(0);
    expect(empty.minY).toBe(0);
    expect(empty.maxY).toBe(0);
    expect(empty.heights).toHaveLength(36);
    expect(Array.from(empty.heights).every((h) => h === -1)).toBe(true);

    const zero = computeHeightmap({
      width: 0,
      height: 8,
      colorGroupIds: new Int16Array(0),
      tones: new Uint8Array(0),
      selectedBlocks: defaultSelected,
      colorGroups,
      settings: makeSettings(),
    });
    expect(zero.hasBlocks).toBe(false);
    expect(zero.totalHeight).toBe(0);
    expect(zero.heights).toHaveLength(0);
  });

  it('includeNoobline=false removes northern row, shifts z to 0..height-1, and matches counts and heightmap', () => {
    const width = 4;
    const height = 4;
    const colorGroupIds = new Int16Array(width * height).fill(1);
    const tones = new Uint8Array(width * height).fill(1);
    // Give row 0 light tone in col 0 and dark tone in col 1 to verify no artificial noobline step
    tones[0] = 2;
    tones[1] = 0;

    const settings = makeSettings({
      staircaseMode: 'CLASSIC',
      whereSupportBlocks: 'ALL_OPTIMIZED',
      supportBlockId: 'netherrack',
      includeNoobline: false,
    });

    const regions = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings,
      mode: 'unified_single',
    });
    expect(regions).toHaveLength(1);
    const region = regions[0];
    expect(region.sizeX).toBe(width);
    expect(region.sizeZ).toBe(height);
    expect(region.blocks.every((b) => b.z >= 0 && b.z < height)).toBe(true);
    expect(region.blocks.filter((b) => b.z === 0 && b.blockId === 'netherrack')).toHaveLength(0);

    const expectedSupports = computeSupportBlockCounts(
      width,
      height,
      colorGroupIds,
      tones,
      defaultSelected,
      colorGroups,
      settings,
    );
    expect(region.blocks.length - width * height).toBe(expectedSupports);

    const hm = computeHeightmap({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings,
    });
    for (let x = 0; x < width; x++) {
      for (let r = 0; r < height; r++) {
        const colBlocks = region.blocks.filter((b) => b.x === x && b.z === r);
        const topY = Math.max(...colBlocks.map((b) => b.y));
        expect(hm.heights[r * width + x]).toBe(topY);
      }
    }
  });

  it('includeNoobline=false works across unified_subregions and single_segment modes', () => {
    const width = 128;
    const height = 256;
    const colorGroupIds = new Int16Array(width * height).fill(1);
    const tones = new Uint8Array(width * height).fill(1);
    const settings = makeSettings({
      staircaseMode: 'VALLEY',
      whereSupportBlocks: 'NONE',
      includeNoobline: false,
    });

    const subregions = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings,
      mode: 'unified_subregions',
    });
    expect(subregions).toHaveLength(2);
    expect(subregions[0].posZ).toBe(0);
    expect(subregions[0].sizeZ).toBe(128);
    expect(subregions[0].blocks).toHaveLength(128 * 128);
    expect(subregions[1].posZ).toBe(128);
    expect(subregions[1].sizeZ).toBe(128);
    expect(subregions[1].blocks).toHaveLength(128 * 128);

    const singleSeg = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: defaultSelected,
      colorGroups,
      settings,
      mode: 'single_segment',
      segmentX: 0,
      segmentY: 1,
    });
    expect(singleSeg).toHaveLength(1);
    expect(singleSeg[0].sizeX).toBe(128);
    expect(singleSeg[0].sizeZ).toBe(128);
    expect(singleSeg[0].blocks).toHaveLength(128 * 128);
  });
});
