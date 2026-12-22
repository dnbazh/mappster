import { describe, expect, it } from 'vitest';
import {
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../../data/paletteLoader';
import type { MaterialCounts } from '../../types/mapart';
import {
  buildMaterialEntries,
  formatMaterialsCsv,
  formatMaterialsMarkdown,
  formatShulkerBreakdown,
  type MaterialExportEntry,
} from '../materialsExport';

describe('materialsExport', () => {
  const defaultSelected = buildDefaultSelectedBlocks();
  const defaultRemembered = buildRememberedBlocks();

  describe('buildMaterialEntries', () => {
    it('builds sorted entries with separate support row, respecting count desc -> isSupport -> displayName', () => {
      const materialCounts: MaterialCounts = {
        byColorGroup: {
          1: 500, // grass_block
          2: 1200, // sand
          3: 0, // zero count -> excluded
          4: 500, // redstone_block / tnt (tie with group 1 and support)
        },
        supportBlocks: 500,
        totalBlocks: 2700,
        emptyPixels: 100,
      };

      const selectedWithDisabledGroup: Record<number, string | null> = {
        ...defaultSelected,
        // Disable group 2 in selectedBlocks -> must fall back to rememberedBlocks!
        2: null,
      };
      const customRemembered: Record<number, string> = {
        ...defaultRemembered,
        2: 'birch_planks',
      };

      const entriesEn = buildMaterialEntries({
        materialCounts,
        selectedBlocks: selectedWithDisabledGroup,
        rememberedBlocks: customRemembered,
        supportBlockId: 'cobblestone',
        locale: 'en',
      });

      expect(entriesEn).toHaveLength(4);
      // Highest count first (group 2 using remembered block birch_planks)
      expect(entriesEn[0].colorGroupId).toBe(2);
      expect(entriesEn[0].blockId).toBe('birch_planks');
      expect(entriesEn[0].count).toBe(1200);
      expect(entriesEn[0].isSupport).toBe(false);
      expect(entriesEn[0].atlas).not.toBeNull();
      expect(entriesEn[0].colorRgb).toHaveLength(3);

      // Tie at 500: non-support entries sorted by displayName come BEFORE support entry
      expect(entriesEn[1].isSupport).toBe(false);
      expect(entriesEn[2].isSupport).toBe(false);
      expect(
        entriesEn[1].displayName.localeCompare(entriesEn[2].displayName, 'en'),
      ).toBeLessThanOrEqual(0);

      // Support entry is separate, last among the 500-count tie, with support key & suffix
      const supportEntry = entriesEn[3];
      expect(supportEntry.isSupport).toBe(true);
      expect(supportEntry.key).toBe('support:cobblestone');
      expect(supportEntry.colorGroupId).toBeNull();
      expect(supportEntry.displayName).toMatch(/\(support\)$/);
      expect(supportEntry.atlas).not.toBeNull();

      // Russian locale uses Russian block names & (подложка)
      const entriesRu = buildMaterialEntries({
        materialCounts,
        selectedBlocks: selectedWithDisabledGroup,
        rememberedBlocks: customRemembered,
        supportBlockId: 'cobblestone',
        locale: 'ru',
      });
      const supportRu = entriesRu.find((e) => e.isSupport)!;
      expect(supportRu.displayName).toMatch(/\(подложка\)$/);
      expect(supportRu.displayName).toContain(supportRu.nameRu);
    });

    it('omits support row when supportBlocks is 0 and falls back to group.blocks[0] if missing in maps', () => {
      const group1 = PALETTE_DATA.colorGroups.find((g) => g.id === 1)!;
      const entries = buildMaterialEntries({
        materialCounts: {
          byColorGroup: { 1: 42 },
          supportBlocks: 0,
          totalBlocks: 42,
          emptyPixels: 0,
        },
        selectedBlocks: {},
        rememberedBlocks: {},
        supportBlockId: 'cobblestone',
        locale: 'en',
      });

      expect(entries).toHaveLength(1);
      expect(entries[0].isSupport).toBe(false);
      expect(entries[0].blockId).toBe(group1.blocks[0].id);
    });

    it('resolves horizontal log variants to real Minecraft mcId while keeping distinct keys and localized names', () => {
      const selected: Record<number, string | null> = {
        ...defaultSelected,
        13: 'oak_log',
        34: 'oak_log_horizontal',
      };
      const counts: MaterialCounts = {
        byColorGroup: {
          13: 200,
          34: 120,
        },
        supportBlocks: 0,
        totalBlocks: 320,
        emptyPixels: 0,
      };

      const entriesRu = buildMaterialEntries({
        materialCounts: counts,
        selectedBlocks: selected,
        rememberedBlocks: defaultRemembered,
        supportBlockId: 'cobblestone',
        locale: 'ru',
      });
      expect(entriesRu).toHaveLength(2);
      const horizRu = entriesRu.find((e) => e.colorGroupId === 34)!;
      expect(horizRu.key).toBe('group:34:oak_log_horizontal');
      expect(horizRu.blockId).toBe('oak_log');
      expect(horizRu.displayName).toContain('(гориз.)');

      const mdRu = formatMaterialsMarkdown({
        entries: entriesRu,
        title: 'Logs',
        mapSizeX: 1,
        mapSizeY: 1,
        totalBlocks: 320,
        locale: 'ru',
      });
      expect(mdRu).toContain('`minecraft:oak_log`');
      expect(mdRu).not.toContain('minecraft:oak_log_horizontal');

      const csvEn = formatMaterialsCsv({
        entries: buildMaterialEntries({
          materialCounts: counts,
          selectedBlocks: selected,
          rememberedBlocks: defaultRemembered,
          supportBlockId: 'cobblestone',
          locale: 'en',
        }),
        locale: 'en',
      });
      expect(csvEn).toContain('Oak Log (Horizontal),minecraft:oak_log,120');
      expect(csvEn).not.toContain('oak_log_horizontal');
    });
  });

  describe('formatShulkerBreakdown', () => {
    it('formats shulkers, stacks, and pieces cleanly in RU and EN', () => {
      // 2 * 1728 + 4 * 64 + 12 = 3724
      expect(formatShulkerBreakdown(3724, 'ru')).toBe('2 шк. 4 ст. 12 шт.');
      expect(formatShulkerBreakdown(3724, 'en')).toBe('2 sb 4 st 12 pcs');

      // Exact unit boundaries omit zero components
      expect(formatShulkerBreakdown(1728, 'ru')).toBe('1 шк.');
      expect(formatShulkerBreakdown(1728, 'en')).toBe('1 sb');
      expect(formatShulkerBreakdown(64, 'ru')).toBe('1 ст.');
      expect(formatShulkerBreakdown(64, 'en')).toBe('1 st');
      expect(formatShulkerBreakdown(1729, 'ru')).toBe('1 шк. 1 шт.');
      expect(formatShulkerBreakdown(1729, 'en')).toBe('1 sb 1 pcs');
      expect(formatShulkerBreakdown(15, 'ru')).toBe('15 шт.');
      expect(formatShulkerBreakdown(15, 'en')).toBe('15 pcs');

      // Zero and invalid counts
      expect(formatShulkerBreakdown(0, 'ru')).toBe('0 шт.');
      expect(formatShulkerBreakdown(0, 'en')).toBe('0 pcs');
      expect(formatShulkerBreakdown(-5, 'en')).toBe('0 pcs');
      expect(formatShulkerBreakdown(Number.NaN, 'ru')).toBe('0 шт.');
    });
  });

  describe('formatMaterialsMarkdown', () => {
    it('generates clean GFM table with escaped pipes and bold Total row', () => {
      const entries: MaterialExportEntry[] = [
        {
          key: 'group:1:oak_planks',
          blockId: 'oak_planks',
          nameEn: 'Oak | Planks',
          nameRu: 'Дуб | Доски',
          displayName: 'Oak | Planks',
          count: 3724,
          isSupport: false,
          colorGroupId: 1,
          colorRgb: [143, 119, 72],
          atlas: [0, 0],
        },
        {
          key: 'support:cobblestone',
          blockId: 'cobblestone',
          nameEn: 'Cobblestone',
          nameRu: 'Булыжник',
          displayName: 'Cobblestone (support)',
          count: 128,
          isSupport: true,
          colorGroupId: null,
          colorRgb: [112, 112, 112],
          atlas: [1, 0],
        },
      ];

      const mdEn = formatMaterialsMarkdown({
        entries,
        title: 'Sunset Landscape',
        mapSizeX: 2,
        mapSizeY: 1,
        totalBlocks: 3852,
        locale: 'en',
      });

      expect(mdEn).toContain('# Sunset Landscape');
      expect(mdEn).toContain('2×1 maps (256×128)');
      expect(mdEn).toContain('| Block | Block ID | Shulkers / Stacks | Count | Role |');
      expect(mdEn).toContain('| Oak \\| Planks | `minecraft:oak_planks` | 2 sb 4 st 12 pcs | 3,724 | Map |');
      expect(mdEn).toContain('| Cobblestone (support) | `minecraft:cobblestone` | 2 st | 128 | Support |');
      expect(mdEn).toContain('| **Total** | | **2 sb 6 st 12 pcs** | **3,852** | |');

      const mdRu = formatMaterialsMarkdown({
        entries,
        title: 'Закат',
        mapSizeX: 1,
        mapSizeY: 1,
        totalBlocks: 3852,
        locale: 'ru',
      });
      expect(mdRu).toContain('# Закат');
      expect(mdRu).toContain('| Блок | ID блока | Шалкеры / Стаки | Кол-во | Роль |');
      expect(mdRu).toContain('| **Итого** |');
      expect(mdRu).toContain('Подложка');
    });
  });

  describe('formatMaterialsCsv', () => {
    it('starts with UTF-8 BOM and applies strict RFC-4180 escaping', () => {
      const entries: MaterialExportEntry[] = [
        {
          key: 'group:1:custom_block',
          blockId: 'custom_block',
          nameEn: 'Stone, "Polished"\nSlab',
          nameRu: 'Камень, "Полированный"\nПлита',
          displayName: 'Stone, "Polished"\nSlab',
          count: 1793, // 1 sb 1 st 1 pcs
          isSupport: false,
          colorGroupId: 1,
          colorRgb: [100, 100, 100],
          atlas: [0, 0],
        },
        {
          key: 'support:netherrack',
          blockId: 'netherrack',
          nameEn: 'Netherrack',
          nameRu: 'Незерак',
          displayName: 'Netherrack (support)',
          count: 64,
          isSupport: true,
          colorGroupId: null,
          colorRgb: [112, 2, 0],
          atlas: [2, 0],
        },
      ];

      const csv = formatMaterialsCsv({ entries, locale: 'en' });

      // Must start with UTF-8 BOM
      expect(csv.startsWith('\uFEFF')).toBe(true);
      // Must use CRLF line endings
      expect(csv).toContain('\r\n');

      const withoutBom = csv.slice(1);
      // Header line
      expect(withoutBom.startsWith('Block,Block ID,Count,Shulkers,Stacks,Items,Breakdown,Role\r\n')).toBe(
        true,
      );
      // Quoted field with comma, doubled quotes, and embedded newline
      expect(withoutBom).toContain(
        '"Stone, ""Polished""\nSlab",minecraft:custom_block,1793,1,1,1,1 sb 1 st 1 pcs,Map\r\n',
      );
      // Unquoted simple row
      expect(withoutBom).toContain(
        'Netherrack (support),minecraft:netherrack,64,0,1,0,1 st,Support\r\n',
      );

      const csvRu = formatMaterialsCsv({ entries, locale: 'ru' });
      expect(csvRu.startsWith('\uFEFFБлок,ID блока,Количество,')).toBe(true);
      expect(csvRu).toContain('Подложка');
    });
  });
});
