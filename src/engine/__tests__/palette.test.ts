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
  getMinecraftBlockId,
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
      expect(candidate.mcId).toBeUndefined();
      expect(candidate.id).not.toBe('sculk_shrieker');
      expect(candidate.id.endsWith('_slab')).toBe(false);
      expect(candidate.id.endsWith('_leaves')).toBe(false);
    }
  });

  it('includes all 34 audited Rebane & MC 26.4.1 block analogs with valid metadata and preserved defaults', () => {
    const expectedAddedByGroup: Record<number, string[]> = {
      3: ['mushroom_stem', 'white_candle'],
      6: ['iron_trapdoor', 'brewing_stand'],
      7: ['bamboo_block_horizontal'],
      11: ['acacia_log_horizontal', 'pale_oak_log_horizontal'],
      14: ['sea_lantern', 'birch_log_horizontal'],
      15: ['jack_o_lantern', 'copper_bulb', 'waxed_copper_bulb', 'creaking_heart'],
      26: ['spruce_log_horizontal'],
      29: ['sculk_shrieker'],
      31: ['beacon'],
      34: [
        'oak_log_horizontal',
        'jungle_log_horizontal',
        'mangrove_log_horizontal',
        'poplar_log_horizontal',
      ],
      42: ['stripped_cherry_log_horizontal'],
      43: ['cherry_log_horizontal'],
      44: ['exposed_copper_bulb', 'waxed_exposed_copper_bulb'],
      48: ['pointed_dripstone'],
      53: ['crimson_stem', 'stripped_crimson_stem'],
      55: ['oxidized_copper_bulb', 'waxed_oxidized_copper_bulb'],
      56: [
        'warped_stem',
        'stripped_warped_stem',
        'weathered_copper_bulb',
        'waxed_weathered_copper_bulb',
      ],
      61: ['glow_lichen'],
    };

    for (const [rawGroupId, expectedIds] of Object.entries(expectedAddedByGroup)) {
      const groupId = Number(rawGroupId);
      const group = COLOR_GROUP_BY_ID.get(groupId);
      expect(group).toBeDefined();
      const groupBlockIds = new Set(group!.blocks.map((b) => b.id));
      for (const id of expectedIds) {
        expect(groupBlockIds.has(id)).toBe(true);
      }
    }

    // Preserved default blocks[0] in every expanded group
    expect(COLOR_GROUP_BY_ID.get(3)?.blocks[0].id).toBe('cobweb');
    expect(COLOR_GROUP_BY_ID.get(6)?.blocks[0].id).toBe('iron_block');
    expect(COLOR_GROUP_BY_ID.get(7)?.blocks[0].id).toBe('acacia_leaves');
    expect(COLOR_GROUP_BY_ID.get(11)?.blocks[0].id).toBe('cobblestone');
    expect(COLOR_GROUP_BY_ID.get(14)?.blocks[0].id).toBe('quartz_block');
    expect(COLOR_GROUP_BY_ID.get(31)?.blocks[0].id).toBe('diamond_block');
    expect(COLOR_GROUP_BY_ID.get(34)?.blocks[0].id).toBe('spruce_planks');
    expect(COLOR_GROUP_BY_ID.get(42)?.blocks[0].id).toBe('pink_terracotta');
    expect(COLOR_GROUP_BY_ID.get(48)?.blocks[0].id).toBe('brown_terracotta');
    expect(COLOR_GROUP_BY_ID.get(53)?.blocks[0].id).toBe('crimson_planks');
    expect(COLOR_GROUP_BY_ID.get(56)?.blocks[0].id).toBe('weathered_copper');
    expect(COLOR_GROUP_BY_ID.get(61)?.blocks[0].id).toBe('verdant_froglight');

    // Rebane supportBlockMandatory & NBT props parity
    const whiteCandle = BLOCK_BY_ID.get('white_candle')!.block;
    expect(whiteCandle.supportBlockMandatory).toBe(true);
    expect(BLOCK_BY_ID.get('mushroom_stem')!.block.supportBlockMandatory).toBe(false);

    const ironTrapdoor = BLOCK_BY_ID.get('iron_trapdoor')!.block;
    expect(ironTrapdoor.supportBlockMandatory).toBe(true);
    expect(ironTrapdoor.nbtProps).toEqual({ half: 'bottom' });

    expect(BLOCK_BY_ID.get('brewing_stand')!.block.supportBlockMandatory).toBe(true);
    expect(BLOCK_BY_ID.get('beacon')!.block.supportBlockMandatory).toBe(true);
    expect(BLOCK_BY_ID.get('sculk_shrieker')!.block.supportBlockMandatory).toBe(false);

    const glowLichen = BLOCK_BY_ID.get('glow_lichen')!.block;
    expect(glowLichen.supportBlockMandatory).toBe(true);
    expect(glowLichen.nbtProps).toEqual({ down: 'true' });

    const dripstone = BLOCK_BY_ID.get('pointed_dripstone')!.block;
    expect(dripstone.supportBlockMandatory).toBe(true);
    expect(dripstone.nbtProps).toEqual({ vertical_direction: 'up', thickness: 'tip' });

    // Horizontal logs use unique palette id + base mcId + axis=x
    const oakHoriz = BLOCK_BY_ID.get('oak_log_horizontal')!.block;
    expect(oakHoriz.mcId).toBe('oak_log');
    expect(getMinecraftBlockId(oakHoriz)).toBe('oak_log');
    expect(oakHoriz.nbtProps).toEqual({ axis: 'x' });
    expect(oakHoriz.supportBlockMandatory).toBe(false);
    expect(getMinecraftBlockId(BLOCK_BY_ID.get('cobweb')!.block)).toBe('cobweb');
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
