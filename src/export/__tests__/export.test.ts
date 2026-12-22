import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  MC_VERSIONS,
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
} from '../../data/paletteLoader';
import type { McVersionInfo, RenderSettings } from '../../types/mapart';
import {
  resetExportWorkerAvailability,
  runBackgroundExport,
} from '../exportManager';
import {
  computeLitematicaBitsPerEntry,
  encodeLitematic,
  packLitematicaBitArray,
  unpackLitematicaBitArray,
} from '../litematic';
import {
  TagType,
  decodeModifiedUtf8,
  encodeModifiedUtf8,
  nbtByte,
  nbtByteArray,
  nbtCompound,
  nbtDouble,
  nbtFloat,
  nbtInt,
  nbtIntArray,
  nbtList,
  nbtLong,
  nbtLongArray,
  nbtShort,
  nbtString,
  readGzippedNbt,
  writeGzippedNbt,
  writeUncompressedNbt,
  type NbtCompoundValue,
} from '../nbtWriter';
import {
  LITEMATIC_PREVIEW_SIZE,
  generateLitematicPreviewData,
  previewInt32ToRgba,
} from '../previewImage';
import { buildMapartRegions } from '../staircasing';
import { encodeStructureNbt } from '../structureNbt';
import { exportMapartArtifact, sanitizeExportFilename } from '../zipPacker';

const VERSION_26_4_1: McVersionInfo = MC_VERSIONS.find((v) => v.id === '26.4.1')!;
const VERSION_26_3: McVersionInfo = MC_VERSIONS.find((v) => v.id === '26.3')!;

function makeSettings(overrides: Partial<RenderSettings> = {}): RenderSettings {
  return {
    versionId: '26.4.1',
    mapSizeX: 1,
    mapSizeY: 1,
    crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
    backgroundFill: { kind: 'transparent' },
    showGridOverlay: true,
    showChunkGrid: false,
    staircaseMode: 'VALLEY',
    moreStaircaseOptions: false,
    whereSupportBlocks: 'ALL_OPTIMIZED',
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

function createSyntheticMap(
  width: number,
  height: number,
  groupCount = 24,
  withAirPatch = true,
): {
  colorGroupIds: Int16Array;
  tones: Uint8Array;
  rgba: Uint8ClampedArray;
} {
  const colorGroupIds = new Int16Array(width * height);
  const tones = new Uint8Array(width * height);
  const rgba = new Uint8ClampedArray(width * height * 4);

  const groups = PALETTE_DATA.colorGroups.slice(0, groupCount);
  const toneKeys = ['dark', 'normal', 'light'] as const;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (withAirPatch && x >= 10 && x < 20 && y >= 10 && y < 20) {
        colorGroupIds[idx] = -1;
        tones[idx] = 1;
        rgba[idx * 4 + 3] = 0;
        continue;
      }

      const g = groups[(x * 3 + y * 5) % groups.length];
      const tIdx = ((x + y * 2) % 3) as 0 | 1 | 2;
      colorGroupIds[idx] = g.id;
      tones[idx] = tIdx;

      const rgb = g.tones[toneKeys[tIdx]];
      rgba[idx * 4] = rgb[0];
      rgba[idx * 4 + 1] = rgb[1];
      rgba[idx * 4 + 2] = rgb[2];
      rgba[idx * 4 + 3] = 255;
    }
  }

  return { colorGroupIds, tones, rgba };
}

describe('nbtWriter: binary Big-Endian NBT round-trip', () => {
  it('round-trips all 12 NBT tag types including BigInt longs, signed arrays, and UTF-8 Cyrillic', () => {
    const compound: NbtCompoundValue = {
      byteVal: nbtByte(-127),
      shortVal: nbtShort(-31000),
      intVal: nbtInt(5141),
      longVal: nbtLong(-9007199254740993n),
      timeVal: nbtLong(1760000000123n),
      floatVal: nbtFloat(3.5),
      doubleVal: nbtDouble(-123456.789012),
      bytesVal: nbtByteArray(new Int8Array([-128, -1, 0, 42, 127])),
      strVal: nbtString('Mappster — Карта-арт 🎨'),
      intArr: nbtIntArray(new Int32Array([-16777216, 0, 0x7fffffff])),
      longArr: nbtLongArray(
        new BigInt64Array([0n, -1n, 0x123456789abcdef0n, -0x76543210fedcba98n]),
      ),
      emptyList: nbtList({ elementType: TagType.Compound, items: [] }),
      nestedList: nbtList({
        elementType: TagType.Compound,
        items: [{ k: nbtString('v1') }, { k: nbtString('v2') }],
      }),
      nested: nbtCompound({
        x: nbtInt(128),
        y: nbtInt(64),
        z: nbtInt(129),
      }),
    };

    const gzipped = writeGzippedNbt('RootTest', compound);
    // Verify gzip magic header 0x1f 0x8b
    expect(gzipped[0]).toBe(0x1f);
    expect(gzipped[1]).toBe(0x8b);

    const decoded = readGzippedNbt(gzipped);
    expect(decoded.name).toBe('RootTest');
    expect(decoded.value.byteVal).toEqual(nbtByte(-127));
    expect(decoded.value.shortVal).toEqual(nbtShort(-31000));
    expect(decoded.value.intVal).toEqual(nbtInt(5141));
    expect(decoded.value.longVal).toEqual(nbtLong(-9007199254740993n));
    expect(decoded.value.timeVal).toEqual(nbtLong(1760000000123n));
    expect(decoded.value.floatVal).toEqual(nbtFloat(3.5));
    expect(decoded.value.doubleVal).toEqual(nbtDouble(-123456.789012));
    expect(decoded.value.strVal).toEqual(nbtString('Mappster — Карта-арт 🎨'));

    const bytesTag = decoded.value.bytesVal;
    expect(bytesTag.type).toBe(TagType.ByteArray);
    if (bytesTag.type === TagType.ByteArray) {
      expect(Array.from(bytesTag.value)).toEqual([-128, -1, 0, 42, 127]);
    }

    const intArrTag = decoded.value.intArr;
    expect(intArrTag.type).toBe(TagType.IntArray);
    if (intArrTag.type === TagType.IntArray) {
      expect(Array.from(intArrTag.value)).toEqual([-16777216, 0, 0x7fffffff]);
    }

    const longArrTag = decoded.value.longArr;
    expect(longArrTag.type).toBe(TagType.LongArray);
    if (longArrTag.type === TagType.LongArray) {
      expect(Array.from(longArrTag.value)).toEqual([
        0n,
        -1n,
        0x123456789abcdef0n,
        -0x76543210fedcba98n,
      ]);
    }
  });

  it('encodes exact Java Modified UTF-8 for surrogate pairs (🎨 -> 6 bytes) and NUL (\\u0000 -> C0 80) and round-trips', () => {
    // Direct Modified UTF-8 byte-level checks (DataOutput.writeUTF)
    const emojiBytes = encodeModifiedUtf8('🎨');
    expect(Array.from(emojiBytes)).toEqual([0xed, 0xa0, 0xbc, 0xed, 0xbe, 0xa8]);
    expect(decodeModifiedUtf8(emojiBytes)).toBe('🎨');

    const nulBytes = encodeModifiedUtf8('\u0000');
    expect(Array.from(nulBytes)).toEqual([0xc0, 0x80]);
    expect(decodeModifiedUtf8(nulBytes)).toBe('\u0000');

    // Verify wire bytes inside uncompressed NBT compound
    const rawEmojiNbt = writeUncompressedNbt('', {
      e: nbtString('🎨'),
      z: nbtString('\u0000'),
    });
    // Root: [0x0A, 0x00, 0x00]
    // Tag 'e': [0x08, 0x00, 0x01, 0x65, 0x00, 0x06, ED, A0, BC, ED, BE, A8]
    // Tag 'z': [0x08, 0x00, 0x01, 0x7A, 0x00, 0x02, C0, 80]
    // End: [0x00]
    expect(Array.from(rawEmojiNbt)).toEqual([
      0x0a, 0x00, 0x00,
      0x08, 0x00, 0x01, 0x65, 0x00, 0x06, 0xed, 0xa0, 0xbc, 0xed, 0xbe, 0xa8,
      0x08, 0x00, 0x01, 0x7a, 0x00, 0x02, 0xc0, 0x80,
      0x00,
    ]);

    // Round-trip complex mixed strings through writeGzippedNbt / readGzippedNbt
    const complexStrings = [
      '',
      '\u0000',
      'a\u0000b',
      '🎨',
      'Mappster — Карта-арт 🎨🧱🗺️ 地図 \u0000 end',
    ];
    const compound: NbtCompoundValue = {};
    for (let i = 0; i < complexStrings.length; i++) {
      compound[`s${i}`] = nbtString(complexStrings[i]);
    }
    const decoded = readGzippedNbt(writeGzippedNbt('UTF8\u0000🎨', compound));
    expect(decoded.name).toBe('UTF8\u0000🎨');
    for (let i = 0; i < complexStrings.length; i++) {
      expect(decoded.value[`s${i}`]).toEqual(nbtString(complexStrings[i]));
    }
  });
});

describe('structureNbt: Vanilla Structure .nbt round-trip', () => {
  it('encodes valid gzipped Structure NBT for DataVersion 5141 and 5023 with palette properties', () => {
    const selectedBlocks: Record<number, string | null> = {
      ...buildDefaultSelectedBlocks(),
      2: 'birch_slab', // nbtProps: { type: 'bottom' }
    };
    const { colorGroupIds, tones } = createSyntheticMap(16, 16, 8, true);
    const [region] = buildMapartRegions({
      width: 16,
      height: 16,
      colorGroupIds,
      tones,
      selectedBlocks,
      colorGroups: PALETTE_DATA.colorGroups,
      settings: makeSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'IMPORTANT' }),
      mode: 'unified_single',
    });

    for (const version of [VERSION_26_4_1, VERSION_26_3]) {
      const nbtBytes = encodeStructureNbt(region, version, 'TestAuthor');
      const decoded = readGzippedNbt(nbtBytes);

      expect(decoded.name).toBe('');
      expect(decoded.value.DataVersion).toEqual(nbtInt(version.dataVersion));
      expect(decoded.value.author).toEqual(nbtString('TestAuthor'));

      const sizeTag = decoded.value.size;
      expect(sizeTag.type).toBe(TagType.List);
      if (sizeTag.type === TagType.List && sizeTag.value.elementType === TagType.Int) {
        expect(sizeTag.value.items).toEqual([region.sizeX, region.sizeY, region.sizeZ]);
      }

      const paletteTag = decoded.value.palette;
      const blocksTag = decoded.value.blocks;
      expect(paletteTag.type).toBe(TagType.List);
      expect(blocksTag.type).toBe(TagType.List);

      if (
        paletteTag.type === TagType.List &&
        paletteTag.value.elementType === TagType.Compound &&
        blocksTag.type === TagType.List &&
        blocksTag.value.elementType === TagType.Compound
      ) {
        const palette = paletteTag.value.items;
        const blocks = blocksTag.value.items;
        expect(blocks.length).toBe(region.blocks.length);

        // Verify slab properties exist in palette
        const slabEntry = palette.find(
          (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:birch_slab',
        );
        expect(slabEntry).toBeDefined();
        expect(slabEntry?.Properties).toEqual(
          nbtCompound({ type: nbtString('bottom') }),
        );

        // Verify every encoded block matches placed block position & palette state
        for (let i = 0; i < region.blocks.length; i++) {
          const expected = region.blocks[i];
          const encodedBlock = blocks[i];
          const posTag = encodedBlock.pos;
          const stateTag = encodedBlock.state;
          expect(posTag.type).toBe(TagType.List);
          expect(stateTag.type).toBe(TagType.Int);
          if (
            posTag.type === TagType.List &&
            posTag.value.elementType === TagType.Int &&
            stateTag.type === TagType.Int
          ) {
            expect(posTag.value.items).toEqual([expected.x, expected.y, expected.z]);
            const palEntry = palette[stateTag.value];
            expect(palEntry.Name).toEqual(nbtString(`minecraft:${expected.blockId}`));
          }
        }
      }
    }
  });
});

describe('litematic: LitematicaBitArray & Litematica v7 full round-trip', () => {
  it('packs and unpacks arbitrary entries across 64-bit word boundaries for bits 2..12', () => {
    for (const bits of [2, 3, 4, 5, 6, 7, 9, 12]) {
      const maxVal = (1 << bits) - 1;
      const volume = 257; // prime length crossing many 64-bit boundaries
      const input = new Uint32Array(volume);
      for (let i = 0; i < volume; i++) {
        // Include 0, maxVal (sets all high bits including bit 63), and pseudo-random indices
        input[i] = i % 11 === 0 ? maxVal : i % 7 === 0 ? 0 : (i * 37 + 13) & maxVal;
      }

      const packed = packLitematicaBitArray(input, bits);
      const unpacked = unpackLitematicaBitArray(packed, bits, volume);
      expect(Array.from(unpacked)).toEqual(Array.from(input));
    }
  });

  it('round-trips Litematica v7 multi-subregion schematic verifying every voxel (x,y,z)', () => {
    const selectedBlocks: Record<number, string | null> = {
      ...buildDefaultSelectedBlocks(),
      2: 'birch_slab', // slab with nbtProps
    };
    const width = 256;
    const height = 256;
    // 24 color groups -> palette > 16 => 5 bits/entry (crosses 64-bit boundaries!)
    const { colorGroupIds, tones, rgba } = createSyntheticMap(width, height, 24, true);
    const settings = makeSettings({
      mapSizeX: 2,
      mapSizeY: 2,
      staircaseMode: 'VALLEY',
      whereSupportBlocks: 'ALL_OPTIMIZED',
    });

    const regions = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks,
      colorGroups: PALETTE_DATA.colorGroups,
      settings,
      mode: 'unified_subregions',
    });

    const preview = generateLitematicPreviewData(rgba, width, height);
    const bytes = encodeLitematic({
      regions,
      version: VERSION_26_4_1,
      name: 'MultiMap V7',
      author: 'MappsterTest',
      description: '2x2 toggleable subregions',
      previewImageData: preview,
      timestampMs: 1760000000000,
    });

    const decoded = readGzippedNbt(bytes);
    expect(decoded.name).toBe('');
    expect(decoded.value.MinecraftDataVersion).toEqual(nbtInt(5141));
    expect(decoded.value.Version).toEqual(nbtInt(7));
    expect(decoded.value.SubVersion).toEqual(nbtInt(1));

    const metaTag = decoded.value.Metadata;
    expect(metaTag.type).toBe(TagType.Compound);
    if (metaTag.type !== TagType.Compound) throw new Error('Expected Metadata compound');

    const meta = metaTag.value;
    expect(meta.Name).toEqual(nbtString('MultiMap V7'));
    expect(meta.Author).toEqual(nbtString('MappsterTest'));
    expect(meta.Description).toEqual(nbtString('2x2 toggleable subregions'));
    expect(meta.RegionCount).toEqual(nbtInt(4));
    expect(meta.TimeCreated).toEqual(nbtLong(1760000000000n));
    expect(meta.TimeModified).toEqual(nbtLong(1760000000000n));

    const previewTag = meta.PreviewImageData;
    expect(previewTag.type).toBe(TagType.IntArray);
    if (previewTag.type === TagType.IntArray) {
      expect(previewTag.value.length).toBe(140 * 140);
    }

    const expectedTotalBlocks = regions.reduce((acc, r) => acc + r.blocks.length, 0);
    const expectedTotalVolume = regions.reduce(
      (acc, r) => acc + r.sizeX * r.sizeY * r.sizeZ,
      0,
    );
    expect(meta.TotalBlocks).toEqual(nbtInt(expectedTotalBlocks));
    expect(meta.TotalVolume).toEqual(nbtInt(expectedTotalVolume));

    const regionsTag = decoded.value.Regions;
    expect(regionsTag.type).toBe(TagType.Compound);
    if (regionsTag.type !== TagType.Compound) throw new Error('Expected Regions compound');

    for (const region of regions) {
      const regTag = regionsTag.value[region.name];
      expect(regTag).toBeDefined();
      expect(regTag.type).toBe(TagType.Compound);
      if (regTag.type !== TagType.Compound) continue;

      const r = regTag.value;
      expect(r.Position).toEqual(
        nbtCompound({
          x: nbtInt(region.posX),
          y: nbtInt(region.posY),
          z: nbtInt(region.posZ),
        }),
      );
      expect(r.Size).toEqual(
        nbtCompound({
          x: nbtInt(region.sizeX),
          y: nbtInt(region.sizeY),
          z: nbtInt(region.sizeZ),
        }),
      );
      expect(r.TileEntities.type).toBe(TagType.List);
      expect(r.PendingBlockTicks.type).toBe(TagType.List);
      expect(r.PendingFluidTicks.type).toBe(TagType.List);
      expect(r.Entities.type).toBe(TagType.List);

      const paletteTag = r.BlockStatePalette;
      const statesTag = r.BlockStates;
      expect(paletteTag.type).toBe(TagType.List);
      expect(statesTag.type).toBe(TagType.LongArray);
      if (
        paletteTag.type !== TagType.List ||
        paletteTag.value.elementType !== TagType.Compound ||
        statesTag.type !== TagType.LongArray
      ) {
        throw new Error('Malformed palette or BlockStates');
      }

      const palette = paletteTag.value.items;
      // Index 0 MUST ALWAYS be minecraft:air!
      expect(palette[0]).toEqual({ Name: nbtString('minecraft:air') });

      const bits = computeLitematicaBitsPerEntry(palette.length);
      expect(bits).toBeGreaterThanOrEqual(5);

      const volume = region.sizeX * region.sizeY * region.sizeZ;
      const unpacked = unpackLitematicaBitArray(
        statesTag.value as BigInt64Array,
        bits,
        volume,
      );

      const sizeLayer = region.sizeX * region.sizeZ;
      const occupiedMask = new Uint8Array(volume);

      // Verify EVERY placed block decodes to exact Name + Properties at (x, y, z)
      let blockMismatchCount = 0;
      for (let i = 0; i < region.blocks.length; i++) {
        const b = region.blocks[i];
        const linearIdx = b.y * sizeLayer + b.z * region.sizeX + b.x;
        occupiedMask[linearIdx] = 1;
        const palIdx = unpacked[linearIdx];
        if (palIdx <= 0) {
          blockMismatchCount++;
          continue;
        }
        const palEntry = palette[palIdx];
        if (
          palEntry.Name.type !== TagType.String ||
          palEntry.Name.value !== `minecraft:${b.blockId}`
        ) {
          blockMismatchCount++;
          continue;
        }
        if (b.nbtProps) {
          if (palEntry.Properties?.type !== TagType.Compound) {
            blockMismatchCount++;
            continue;
          }
          for (const [pk, pv] of Object.entries(b.nbtProps)) {
            const propTag = palEntry.Properties.value[pk];
            if (propTag?.type !== TagType.String || propTag.value !== pv) {
              blockMismatchCount++;
            }
          }
        }
      }
      expect(blockMismatchCount).toBe(0);

      // Verify all non-occupied voxels decode to 0 (minecraft:air)
      let nonAirCount = 0;
      let strayNonAirCount = 0;
      for (let i = 0; i < volume; i++) {
        if (unpacked[i] !== 0) {
          nonAirCount++;
          if (occupiedMask[i] !== 1) {
            strayNonAirCount++;
          }
        }
      }
      expect(strayNonAirCount).toBe(0);
      expect(nonAirCount).toBe(region.blocks.length);
    }
  });
});

describe('previewImage: 140x140 ARGB generation & segment highlight contrast', () => {
  it('generates 140x140 ARGB data and highlights the active segment with clear brightness contrast', () => {
    const width = 256;
    const height = 256;
    // Uniform bright white art (240, 240, 240, 255) across all 4 quadrants
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = 240;
      rgba[i * 4 + 1] = 240;
      rgba[i * 4 + 2] = 240;
      rgba[i * 4 + 3] = 255;
    }

    const fullPreview = generateLitematicPreviewData(rgba, width, height);
    expect(fullPreview.length).toBe(LITEMATIC_PREVIEW_SIZE * LITEMATIC_PREVIEW_SIZE);

    const fullRgba = previewInt32ToRgba(fullPreview);
    expect(fullRgba.length).toBe(140 * 140 * 4);
    // Corner pixel (0,0) should be dark slate backdrop #12151d (18, 21, 29, 255)
    expect([fullRgba[0], fullRgba[1], fullRgba[2], fullRgba[3]]).toEqual([18, 21, 29, 255]);
    // Center pixel (70, 70) should be bright white art
    const centerOff = (70 * 140 + 70) * 4;
    expect(fullRgba[centerOff]).toBe(240);
    expect(fullRgba[centerOff + 3]).toBe(255);

    // Highlight top-right segment (segX=1, segY=0) of 2x2
    const highlighted = generateLitematicPreviewData(rgba, width, height, {
      mapSizeX: 2,
      mapSizeY: 2,
      segX: 1,
      segY: 0,
    });
    const hiRgba = previewInt32ToRgba(highlighted);

    // Sample interior of active tile (top-right: px=105, py=35) vs dimmed tile (bottom-left: px=35, py=105)
    const activeOff = (35 * 140 + 105) * 4;
    const dimmedOff = (105 * 140 + 35) * 4;

    const activeLuma = (hiRgba[activeOff] + hiRgba[activeOff + 1] + hiRgba[activeOff + 2]) / 3;
    const dimmedLuma = (hiRgba[dimmedOff] + hiRgba[dimmedOff + 1] + hiRgba[dimmedOff + 2]) / 3;

    expect(activeLuma).toBeGreaterThanOrEqual(235);
    expect(dimmedLuma).toBeLessThan(95);
    expect(activeLuma / dimmedLuma).toBeGreaterThan(2.5);

    // Verify vivid cyan highlight frame pixels (#22d3ee -> 34, 211, 238) exist
    let cyanCount = 0;
    for (let i = 0; i < 140 * 140; i++) {
      const o = i * 4;
      if (hiRgba[o] === 34 && hiRgba[o + 1] === 211 && hiRgba[o + 2] === 238) {
        cyanCount++;
      }
    }
    expect(cyanCount).toBeGreaterThan(100);
  });

  it('renders alpha-aware checkerboard for transparent map areas', () => {
    const rgba = new Uint8ClampedArray(128 * 128 * 4); // all alpha = 0
    const preview = generateLitematicPreviewData(rgba, 128, 128);
    const out = previewInt32ToRgba(preview);

    const uniqueColors = new Set<string>();
    for (let y = 20; y < 60; y++) {
      for (let x = 20; x < 60; x++) {
        const o = (y * 140 + x) * 4;
        expect(out[o + 3]).toBe(255);
        uniqueColors.add(`${out[o]},${out[o + 1]},${out[o + 2]}`);
      }
    }
    // Checkerboard uses 2 distinct slate shades
    expect(uniqueColors.size).toBe(2);
  });
});

describe('zipPacker & exportManager: all 4 export combinations', () => {
  const selectedBlocks = buildDefaultSelectedBlocks();

  it('sanitizes filenames cleanly across OS-restricted characters', () => {
    expect(sanitizeExportFilename('  My: Art/2026*?.litematic  ')).toBe('My_Art_2026_.litematic');
    expect(sanitizeExportFilename('   ...   ')).toBe('mapart');
    expect(sanitizeExportFilename('Котик 2x2')).toBe('Котик_2x2');
  });

  it('exports all 4 format × layout combinations cleanly and verifies archive contents', async () => {
    const width = 256;
    const height = 256;
    const { colorGroupIds, tones, rgba } = createSyntheticMap(width, height, 10, true);
    const settings = makeSettings({
      mapSizeX: 2,
      mapSizeY: 2,
      staircaseMode: 'VALLEY',
      whereSupportBlocks: 'IMPORTANT',
    });

    const baseReq = {
      version: VERSION_26_4_1,
      settings,
      width,
      height,
      colorGroupIds,
      tones,
      rgba,
      selectedBlocks,
      colorGroups: PALETTE_DATA.colorGroups,
    };

    // 1. NBT single
    const nbtSingle = await runBackgroundExport({
      ...baseReq,
      options: {
        format: 'nbt',
        layout: 'single',
        name: 'Test Art',
        author: 'Mappster',
        description: '',
      },
    });
    expect(nbtSingle.filename).toBe('Test_Art.nbt');
    const decodedNbtSingle = readGzippedNbt(nbtSingle.data);
    expect(decodedNbtSingle.value.DataVersion).toEqual(nbtInt(5141));

    // 2. NBT split_zip (>1x1)
    const nbtZip = await exportMapartArtifact({
      ...baseReq,
      options: {
        format: 'nbt',
        layout: 'split_zip',
        name: 'Test Art',
        author: 'Mappster',
        description: '',
      },
    });
    expect(nbtZip.filename).toBe('Test_Art_nbt.zip');
    expect(nbtZip.mimeType).toBe('application/zip');
    const parsedNbtZip = await JSZip.loadAsync(nbtZip.data);
    const nbtZipNames = Object.keys(parsedNbtZip.files).sort();
    expect(nbtZipNames).toEqual([
      'Test_Art_0_0.nbt',
      'Test_Art_0_1.nbt',
      'Test_Art_1_0.nbt',
      'Test_Art_1_1.nbt',
    ]);
    const tile01Bytes = await parsedNbtZip.files['Test_Art_0_1.nbt'].async('uint8array');
    const tile01Decoded = readGzippedNbt(tile01Bytes);
    expect(tile01Decoded.value.DataVersion).toEqual(nbtInt(5141));

    // 3. Litematic single (>1x1 => 4 toggleable subregions)
    const progressLog: number[] = [];
    const litematicSingle = await runBackgroundExport(
      {
        ...baseReq,
        options: {
          format: 'litematic',
          layout: 'single',
          name: 'Test Art',
          author: 'Builder',
          description: 'Unified 2x2',
        },
      },
      (p) => progressLog.push(p),
    );
    expect(litematicSingle.filename).toBe('Test_Art.litematic');
    expect(progressLog.length).toBeGreaterThan(0);
    expect(progressLog[progressLog.length - 1]).toBe(1);
    const decodedLitSingle = readGzippedNbt(litematicSingle.data);
    expect(decodedLitSingle.value.Version).toEqual(nbtInt(7));
    expect(decodedLitSingle.value.SubVersion).toEqual(nbtInt(1));
    if (decodedLitSingle.value.Regions.type === TagType.Compound) {
      expect(Object.keys(decodedLitSingle.value.Regions.value).sort()).toEqual([
        'Map_0_0',
        'Map_0_1',
        'Map_1_0',
        'Map_1_1',
      ]);
    }

    // 4. Litematic split_zip (>1x1 => 4 autonomous .litematic files with unique highlighted previews!)
    const litZip = await exportMapartArtifact({
      ...baseReq,
      version: VERSION_26_3,
      options: {
        format: 'litematic',
        layout: 'split_zip',
        name: 'Test Art',
        author: 'Builder',
        description: 'Split 2x2',
      },
    });
    expect(litZip.filename).toBe('Test_Art_litematic.zip');
    const parsedLitZip = await JSZip.loadAsync(litZip.data);
    const litZipNames = Object.keys(parsedLitZip.files).sort();
    expect(litZipNames).toEqual([
      'Test_Art_0_0.litematic',
      'Test_Art_0_1.litematic',
      'Test_Art_1_0.litematic',
      'Test_Art_1_1.litematic',
    ]);

    const previewHashes = new Set<string>();
    for (const fileName of litZipNames) {
      const tileBytes = await parsedLitZip.files[fileName].async('uint8array');
      const tileNbt = readGzippedNbt(tileBytes);
      expect(tileNbt.value.MinecraftDataVersion).toEqual(nbtInt(5023));
      expect(tileNbt.value.Version).toEqual(nbtInt(7));
      expect(tileNbt.value.Metadata.type).toBe(TagType.Compound);
      if (tileNbt.value.Metadata.type === TagType.Compound) {
        expect(tileNbt.value.Metadata.value.RegionCount).toEqual(nbtInt(1));
        const prevTag = tileNbt.value.Metadata.value.PreviewImageData;
        expect(prevTag.type).toBe(TagType.IntArray);
        if (prevTag.type === TagType.IntArray) {
          expect(prevTag.value.length).toBe(19600);
          // Fingerprint sample across quadrants to confirm each tile highlights a DIFFERENT quadrant
          const fp = [
            prevTag.value[35 * 140 + 35],
            prevTag.value[35 * 140 + 105],
            prevTag.value[105 * 140 + 35],
            prevTag.value[105 * 140 + 105],
          ].join(',');
          previewHashes.add(fp);
        }
      }
    }
    // Every one of the 4 tiles must have a distinct highlighted preview!
    expect(previewHashes.size).toBe(4);
  });

  it('falls back seamlessly to direct export when Web Worker fires async onerror', async () => {
    const originalWorker = globalThis.Worker;
    let spawnCount = 0;
    let terminateCount = 0;

    class FailingMockWorker {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      onmessageerror: ((ev: MessageEvent) => void) | null = null;

      constructor() {
        spawnCount++;
      }

      postMessage(): void {
        setTimeout(() => {
          this.onerror?.({ message: 'Module script load failed' } as ErrorEvent);
        }, 0);
      }

      terminate(): void {
        terminateCount++;
      }
    }

    resetExportWorkerAvailability();
    (globalThis as unknown as { Worker: unknown }).Worker = FailingMockWorker;

    try {
      const { colorGroupIds, tones, rgba } = createSyntheticMap(16, 16, 4, false);
      const req = {
        options: {
          format: 'litematic' as const,
          layout: 'single' as const,
          name: 'Fallback Test',
          author: 'Mappster',
          description: '',
        },
        version: VERSION_26_4_1,
        settings: makeSettings({ staircaseMode: 'OFF', whereSupportBlocks: 'NONE' }),
        width: 16,
        height: 16,
        colorGroupIds,
        tones,
        rgba,
        selectedBlocks,
        colorGroups: PALETTE_DATA.colorGroups,
      };

      const first = await runBackgroundExport(req);
      expect(first.filename).toBe('Fallback_Test.litematic');
      expect(spawnCount).toBe(1);
      expect(terminateCount).toBe(1);
      const decoded = readGzippedNbt(first.data);
      expect(decoded.value.Version).toEqual(nbtInt(7));

      // Second call skips spawning broken Worker immediately
      const second = await runBackgroundExport(req);
      expect(second.filename).toBe('Fallback_Test.litematic');
      expect(spawnCount).toBe(1);
    } finally {
      (globalThis as unknown as { Worker: unknown }).Worker = originalWorker;
      resetExportWorkerAvailability();
    }
  });

  it('exports horizontal logs with base mcId + axis=x and special Rebane blocks with NBT props and mandatory support', () => {
    const customSelected: Record<number, string | null> = {
      ...buildDefaultSelectedBlocks(),
      3: 'white_candle', // supportBlockMandatory: true
      6: 'iron_trapdoor', // supportBlockMandatory: true, half=bottom
      34: 'oak_log_horizontal', // mcId: oak_log, axis=x, supportBlockMandatory: false
      48: 'pointed_dripstone', // supportBlockMandatory: true, vertical_direction=up, thickness=tip
      61: 'glow_lichen', // supportBlockMandatory: true, down=true
    };

    const width = 5;
    const height = 1;
    const colorGroupIds = new Int16Array([3, 6, 34, 48, 61]);
    const tones = new Uint8Array([1, 1, 1, 1, 1]);
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);

    const [region] = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks: customSelected,
      colorGroups: PALETTE_DATA.colorGroups,
      settings: makeSettings({
        staircaseMode: 'OFF',
        whereSupportBlocks: 'IMPORTANT',
        supportBlockId: 'cobblestone',
      }),
      mode: 'unified_single',
    });

    // Horizontal log must use real Minecraft block ID 'oak_log', never 'oak_log_horizontal'
    const oakHorizPlaced = region.blocks.find((b) => b.x === 2 && b.z === 1 && b.y === 1);
    expect(oakHorizPlaced).toBeDefined();
    expect(oakHorizPlaced?.blockId).toBe('oak_log');
    expect(oakHorizPlaced?.nbtProps).toEqual({ axis: 'x' });
    // Horizontal oak log does not require mandatory support beneath it in IMPORTANT mode
    expect(region.blocks.find((b) => b.x === 2 && b.z === 1 && b.y === 0)).toBeUndefined();

    // white_candle, iron_trapdoor, pointed_dripstone, glow_lichen must each get mandatory cobblestone support at y=0
    for (const x of [0, 1, 3, 4]) {
      const support = region.blocks.find((b) => b.x === x && b.z === 1 && b.y === 0);
      expect(support?.blockId).toBe('cobblestone');
    }

    // Verify Structure .nbt palette entries
    const nbtDecoded = readGzippedNbt(encodeStructureNbt(region, VERSION_26_4_1, 'Tester'));
    const nbtPaletteTag = nbtDecoded.value.palette;
    expect(nbtPaletteTag.type).toBe(TagType.List);
    if (nbtPaletteTag.type === TagType.List && nbtPaletteTag.value.elementType === TagType.Compound) {
      const pal = nbtPaletteTag.value.items;
      expect(
        pal.some((p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:oak_log_horizontal'),
      ).toBe(false);
      const oakEntry = pal.find(
        (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:oak_log',
      );
      expect(oakEntry?.Properties).toEqual(nbtCompound({ axis: nbtString('x') }));

      const trapdoorEntry = pal.find(
        (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:iron_trapdoor',
      );
      expect(trapdoorEntry?.Properties).toEqual(nbtCompound({ half: nbtString('bottom') }));

      const lichenEntry = pal.find(
        (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:glow_lichen',
      );
      expect(lichenEntry?.Properties).toEqual(nbtCompound({ down: nbtString('true') }));

      const dripEntry = pal.find(
        (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:pointed_dripstone',
      );
      expect(dripEntry?.Properties).toEqual(
        nbtCompound({ vertical_direction: nbtString('up'), thickness: nbtString('tip') }),
      );
    }

    // Verify Litematica v7 .litematic palette entries
    const litematicDecoded = readGzippedNbt(
      encodeLitematic({
        regions: [region],
        version: VERSION_26_4_1,
        name: 'Analogs Test',
        author: 'Tester',
        description: '',
        previewImageData: generateLitematicPreviewData(rgba, width, height),
      }),
    );
    const regionsTag = litematicDecoded.value.Regions;
    expect(regionsTag.type).toBe(TagType.Compound);
    if (regionsTag.type === TagType.Compound) {
      const mapartRegion = regionsTag.value.Mapart;
      expect(mapartRegion.type).toBe(TagType.Compound);
      if (mapartRegion.type === TagType.Compound) {
        const palTag = mapartRegion.value.BlockStatePalette;
        expect(palTag.type).toBe(TagType.List);
        if (palTag.type === TagType.List && palTag.value.elementType === TagType.Compound) {
          const pal = palTag.value.items;
          expect(
            pal.some(
              (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:oak_log_horizontal',
            ),
          ).toBe(false);
          const oakEntry = pal.find(
            (p) => p.Name.type === TagType.String && p.Name.value === 'minecraft:oak_log',
          );
          expect(oakEntry?.Properties).toEqual(nbtCompound({ axis: nbtString('x') }));
        }
      }
    }
  });
});
