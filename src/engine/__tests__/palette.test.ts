import { describe, expect, it } from 'vitest';
import {
  ALL_SUPPORT_BLOCK_CANDIDATES,
  BLOCK_BY_ID,
  BUILTIN_PRESETS,
  COLOR_GROUP_BY_ID,
  DEFAULT_VERSION,
  MC_VERSIONS,
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../../data/paletteLoader';

describe('Palette data & loader integrity', () => {
  it('loads Minecraft 26.4.1 palette with 60 color groups and valid atlas metadata', () => {
    expect(PALETTE_DATA.mcVersion).toBe('26.4.1');
    expect(PALETTE_DATA.dataVersion).toBe(5141);
    expect(PALETTE_DATA.colorGroups).toHaveLength(60);
    expect(PALETTE_DATA.atlas.tileSize).toBe(16);
    expect(PALETTE_DATA.atlas.cols).toBeGreaterThan(0);
    expect(PALETTE_DATA.atlas.rows).toBeGreaterThan(0);
  });

  it('has unique colorGroup IDs, unique block IDs, monotonic tone brightness, and valid atlas coords', () => {
    const seenGroupIds = new Set<number>();
    const seenGroupKeys = new Set<string>();
    const seenBlockIds = new Set<string>();

    const { cols, rows } = PALETTE_DATA.atlas;

    for (const group of PALETTE_DATA.colorGroups) {
      expect(group.id).toBeGreaterThan(0);
      expect(seenGroupIds.has(group.id)).toBe(false);
      seenGroupIds.add(group.id);

      expect(group.key.length).toBeGreaterThan(0);
      expect(seenGroupKeys.has(group.key)).toBe(false);
      seenGroupKeys.add(group.key);

      expect(group.nameEn.length).toBeGreaterThan(0);
      expect(group.nameRu.length).toBeGreaterThan(0);

      for (const ch of [0, 1, 2] as const) {
        const d = group.tones.dark[ch];
        const n = group.tones.normal[ch];
        const l = group.tones.light[ch];
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(255);
        expect(n).toBeGreaterThanOrEqual(d);
        expect(l).toBeGreaterThanOrEqual(n);
        expect(l).toBeLessThanOrEqual(255);
      }

      expect(group.blocks.length).toBeGreaterThan(0);
      for (const block of group.blocks) {
        expect(block.id.length).toBeGreaterThan(0);
        expect(block.nameEn.length).toBeGreaterThan(0);
        expect(block.nameRu.length).toBeGreaterThan(0);
        expect(seenBlockIds.has(block.id)).toBe(false);
        seenBlockIds.add(block.id);

        const [col, row] = block.atlas;
        expect(col).toBeGreaterThanOrEqual(0);
        expect(col).toBeLessThan(cols);
        expect(row).toBeGreaterThanOrEqual(0);
        expect(row).toBeLessThan(rows);
      }
    }

    expect(COLOR_GROUP_BY_ID.size).toBe(PALETTE_DATA.colorGroups.length);
    expect(BLOCK_BY_ID.size).toBe(seenBlockIds.size);
  });

  it('builds consistent default selections, remembered blocks, presets, and support candidates', () => {
    const defaults = buildDefaultSelectedBlocks();
    const remembered = buildRememberedBlocks();

    for (const group of PALETTE_DATA.colorGroups) {
      expect(defaults[group.id]).toBe(group.blocks[0].id);
      expect(remembered[group.id]).toBe(group.blocks[0].id);
    }

    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(5);
    for (const preset of BUILTIN_PRESETS) {
      expect(preset.builtIn).toBe(true);
      let enabledCount = 0;
      for (const group of PALETTE_DATA.colorGroups) {
        const picked = preset.blocks[group.id];
        if (picked !== null && picked !== undefined) {
          enabledCount++;
          expect(group.blocks.some((b) => b.id === picked)).toBe(true);
        }
      }
      expect(enabledCount).toBeGreaterThan(0);
    }

    expect(ALL_SUPPORT_BLOCK_CANDIDATES.length).toBeGreaterThan(20);
    for (const candidate of ALL_SUPPORT_BLOCK_CANDIDATES) {
      expect(candidate.supportBlockMandatory).toBe(false);
      expect(candidate.id.endsWith('_slab')).toBe(false);
      expect(candidate.id.endsWith('_leaves')).toBe(false);
    }
  });

  it('defaults all 16 wool color groups to wool blocks instead of carpets', () => {
    const defaults = buildDefaultSelectedBlocks();
    const remembered = buildRememberedBlocks();
    const woolGroups = PALETTE_DATA.colorGroups.filter((g) =>
      g.blocks.some((b) => b.id.endsWith('_wool')),
    );
    expect(woolGroups).toHaveLength(16);
    for (const group of woolGroups) {
      expect(group.blocks[0].id.endsWith('_wool')).toBe(true);
      expect(defaults[group.id]?.endsWith('_wool')).toBe(true);
      expect(remembered[group.id]?.endsWith('_wool')).toBe(true);
    }

    const everythingPreset = BUILTIN_PRESETS.find((p) => p.id === 'everything');
    expect(everythingPreset).toBeDefined();
    for (const group of woolGroups) {
      expect(everythingPreset?.blocks[group.id]?.endsWith('_wool')).toBe(true);
    }
  });

  it('provides valid Minecraft version metadata including 26.4.1 and 26.3', () => {
    expect(MC_VERSIONS.length).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_VERSION.id).toBe('26.4.1');
    expect(DEFAULT_VERSION.dataVersion).toBe(5141);
    expect(DEFAULT_VERSION.litematicVersion).toBe(7);
    expect(DEFAULT_VERSION.litematicSubVersion).toBe(1);

    const v263 = MC_VERSIONS.find((v) => v.id === '26.3');
    expect(v263).toBeDefined();
    expect(v263?.dataVersion).toBe(5023);
  });
});
