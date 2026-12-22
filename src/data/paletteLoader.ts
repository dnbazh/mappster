import paletteRaw from './palette.generated.json';
import versionsRaw from './versions.json';
import type {
  ColorGroup,
  McVersionInfo,
  PaletteBlock,
  PaletteData,
  PalettePreset,
} from '../types/mapart';

export const PALETTE_DATA: PaletteData = paletteRaw as unknown as PaletteData;
export const MC_VERSIONS: McVersionInfo[] = versionsRaw as McVersionInfo[];

export const COLOR_GROUP_BY_ID: ReadonlyMap<number, ColorGroup> = new Map(
  PALETTE_DATA.colorGroups.map((g) => [g.id, g]),
);

export const BLOCK_BY_ID: ReadonlyMap<string, { group: ColorGroup; block: PaletteBlock }> = new Map(
  PALETTE_DATA.colorGroups.flatMap((group) =>
    group.blocks.map((block) => [block.id, { group, block }] as const),
  ),
);

export const DEFAULT_VERSION: McVersionInfo = MC_VERSIONS[0];

/**
 * Build default selectedBlocks map (all color groups enabled with their #1 canonical block)
 */
export function buildDefaultSelectedBlocks(): Record<number, string | null> {
  const out: Record<number, string | null> = {};
  for (const group of PALETTE_DATA.colorGroups) {
    out[group.id] = group.blocks[0]?.id ?? null;
  }
  return out;
}

export function buildRememberedBlocks(): Record<number, string> {
  const out: Record<number, string> = {};
  for (const group of PALETTE_DATA.colorGroups) {
    if (group.blocks[0]) {
      out[group.id] = group.blocks[0].id;
    }
  }
  return out;
}

function buildPresetByMatcher(
  id: string,
  name: string,
  nameRu: string,
  picker: (group: ColorGroup) => PaletteBlock | undefined,
): PalettePreset {
  const blocks: Record<number, string | null> = {};
  for (const group of PALETTE_DATA.colorGroups) {
    const picked = picker(group);
    blocks[group.id] = picked ? picked.id : null;
  }
  return { id, name, nameRu, builtIn: true, blocks };
}

export const BUILTIN_PRESETS: PalettePreset[] = [
  buildPresetByMatcher('everything', 'Everything (All 60 Colors)', 'Все блоки (60 цветов)', (g) => g.blocks[0]),
  buildPresetByMatcher('carpets', 'Carpets Only', 'Только ковры', (g) =>
    g.blocks.find((b) => b.id.endsWith('_carpet') || b.id === 'moss_carpet' || b.id === 'pale_moss_carpet'),
  ),
  buildPresetByMatcher('wool_and_concrete', 'Wool & Concrete', 'Шерсть и бетон', (g) =>
    g.blocks.find((b) => b.id.endsWith('_concrete') || b.id.endsWith('_wool')),
  ),
  buildPresetByMatcher('terracotta', 'Terracotta & Stone', 'Керамика и камень', (g) =>
    g.blocks.find(
      (b) =>
        b.id.endsWith('_terracotta') && !b.id.endsWith('_glazed_terracotta') ||
        b.id === 'terracotta' ||
        b.id === 'stone' ||
        b.id === 'cobblestone' ||
        b.id === 'deepslate' ||
        b.id === 'tuff',
    ),
  ),
  buildPresetByMatcher('cheap_survival', 'Cheap Survival', 'Бюджетное выживание', (g) => {
    const cheapSet = new Set([
      'cobblestone', 'stone', 'dirt', 'grass_block', 'sand', 'oak_planks', 'spruce_planks',
      'birch_planks', 'jungle_planks', 'acacia_planks', 'dark_oak_planks', 'pale_oak_planks',
      'netherrack', 'deepslate', 'tuff', 'clay', 'snow_block', 'ice', 'packed_ice', 'terracotta',
      'mud', 'dripstone_block', 'calcite', 'sandstone', 'red_sandstone', 'basalt', 'blackstone',
    ]);
    return (
      g.blocks.find((b) => b.id.endsWith('_carpet') || b.id === 'moss_carpet' || b.id === 'pale_moss_carpet') ??
      g.blocks.find((b) => cheapSet.has(b.id) || (b.id.endsWith('_terracotta') && !b.id.endsWith('_glazed_terracotta'))) ??
      g.blocks.find((b) => b.id.endsWith('_concrete') || b.id.endsWith('_wool') || b.id.endsWith('_planks'))
    );
  }),
  buildPresetByMatcher('non_flammable', 'Fireproof (Non-Flammable)', 'Негорючие блоки', (g) =>
    g.blocks.find((b) => !b.flammable && !b.supportBlockMandatory) ?? g.blocks.find((b) => !b.flammable),
  ),
];

export function getMinecraftBlockId(block: Pick<PaletteBlock, 'id' | 'mcId'>): string {
  return block.mcId ?? block.id;
}

export const ALL_SUPPORT_BLOCK_CANDIDATES: PaletteBlock[] = PALETTE_DATA.colorGroups
  .flatMap((g) => g.blocks)
  .filter(
    (b) =>
      !b.supportBlockMandatory &&
      !b.mcId &&
      b.id !== 'sculk_shrieker' &&
      !b.id.endsWith('_slab') &&
      !b.id.endsWith('_leaves'),
  );
