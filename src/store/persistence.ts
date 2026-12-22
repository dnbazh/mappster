import {
  BLOCK_BY_ID,
  COLOR_GROUP_BY_ID,
  MC_VERSIONS,
  PALETTE_DATA,
} from '../data/paletteLoader';
import {
  SETTINGS_SECTION_IDS,
  type BackgroundBlendMode,
  type BackgroundFillConfig,
  type CollapsedSettingsSections,
  type CountDisplayMode,
  type CropMode,
  type DitherMethodId,
  type ExportFormat,
  type ExportLayout,
  type ExportPreferences,
  type FloatingToolbarLayout,
  type FloatingToolbarPos,
  type LayerKind,
  type Locale,
  type PalettePreset,
  type PaletteSortField,
  type PersistedLayerRecord,
  type PixelOverride,
  type RenderSettings,
  type RightSidebarTab,
  type SortDirection,
  type StaircaseMode,
  type SupportBlockMode,
  type TabMode,
  type ThemeMode,
  type ToneKey,
} from '../types/mapart';

export const LOCAL_STORAGE_KEY = 'mappster:v1:state';
export const LOCAL_STORAGE_KEY_V2 = 'mappster:v2:state';
export const MIGRATED_V1_TAB_ID = 'tab_migrated_1';
export const IDB_NAME = 'mappster-db';
export const IDB_VERSION = 1;
export const IDB_STORE_NAME = 'project';
export const IDB_RECORD_KEY = 'current';
export const IDB_TAB_KEY_PREFIX = 'tab:';

const MAX_PERSISTED_TABS = 50;
const MAX_PERSISTED_LAYERS = 100;
const MAX_TAB_ID_LENGTH = 64;
const MAX_TAB_TITLE_LENGTH = 64;
const MAX_LAYER_ID_LENGTH = 64;
const MAX_LAYER_NAME_LENGTH = 64;
const MAX_EXPORT_DESCRIPTION_LENGTH = 500;

export interface PersistedLocalState {
  version: 1;
  locale: Locale;
  theme: ThemeMode;
  settings: RenderSettings;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;
  customPresets: PalettePreset[];
  paletteSortField?: PaletteSortField;
  paletteSortDirection?: SortDirection;
  countDisplayMode?: CountDisplayMode;
  collapsedSettingsSections?: CollapsedSettingsSections;
  leftSidebarOpen?: boolean;
  rightSidebarOpen?: boolean;
  rightSidebarTab?: RightSidebarTab;
  exportPreferences?: ExportPreferences;
}

export interface PersistedTabMeta {
  id: string;
  title: string;
  customTitle: boolean;
  mode: TabMode;
  settings: RenderSettings;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;
  exportDescription: string;
  floatingToolbarLayout?: FloatingToolbarLayout;
}

export interface PersistedLocalStateV2 {
  version: 2;
  locale: Locale;
  theme: ThemeMode;
  activeTabId: string;
  tabs: PersistedTabMeta[];
  customPresets: PalettePreset[];
  paletteSortField?: PaletteSortField;
  paletteSortDirection?: SortDirection;
  countDisplayMode?: CountDisplayMode;
  collapsedSettingsSections?: CollapsedSettingsSections;
  leftSidebarOpen?: boolean;
  rightSidebarOpen?: boolean;
  rightSidebarTab?: RightSidebarTab;
  exportPreferences?: ExportPreferences;
}

export interface LoadedLocalStateV2 extends Partial<Omit<PersistedLocalStateV2, 'version'>> {
  migratedFromV1: boolean;
}

export interface PersistedImagePayload {
  name: string;
  width: number;
  height: number;
  blob?: Blob;
  rgba?: ArrayBuffer;
}

export interface PersistedProjectRecord {
  version: 1;
  updatedAt: number;
  image: PersistedImagePayload | null;
  overrides: Array<[number, PixelOverride]>;
  layers?: PersistedLayerRecord[];
  activeLayerId?: string;
}

const VALID_LOCALES = new Set<Locale>(['ru', 'en']);
const VALID_THEMES = new Set<ThemeMode>(['dark', 'light']);
const VALID_CROP_MODES = new Set<CropMode>(['FIT', 'FILL', 'STRETCH', 'MANUAL']);
const VALID_TONES = new Set<ToneKey>(['dark', 'normal', 'light']);
const VALID_STAIRCASE_MODES = new Set<StaircaseMode>([
  'OFF',
  'CLASSIC',
  'VALLEY',
  'FULL_DARK',
  'FULL_LIGHT',
]);
const VALID_SUPPORT_MODES = new Set<SupportBlockMode>([
  'NONE',
  'IMPORTANT',
  'ALL_OPTIMIZED',
  'ALL_DOUBLE_OPTIMIZED',
]);
const VALID_DITHER_METHODS = new Set<DitherMethodId>([
  'None',
  'FloydSteinberg',
  'Bayer44',
  'Bayer22',
  'Ordered33',
  'MinAvgErr',
  'Burkes',
  'SierraLite',
  'Stucki',
  'Atkinson',
]);
const VALID_BG_BLEND_MODES = new Set<BackgroundBlendMode>(['OFF', 'DITHERED', 'SMOOTH']);
const VALID_VERSION_IDS = new Set<string>(MC_VERSIONS.map((v) => v.id));
const VALID_SORT_FIELDS = new Set<PaletteSortField>(['color', 'block', 'count']);
const VALID_SORT_DIRECTIONS = new Set<SortDirection>(['asc', 'desc']);
const VALID_COUNT_MODES = new Set<CountDisplayMode>(['items', 'stacks', 'shulkers']);
const VALID_EXPORT_FORMATS = new Set<ExportFormat>(['nbt', 'litematic']);
const VALID_EXPORT_LAYOUTS = new Set<ExportLayout>(['single', 'split_zip']);
const VALID_TAB_MODES = new Set<TabMode>(['new', 'canvas']);
const VALID_RIGHT_SIDEBAR_TABS = new Set<RightSidebarTab>(['settings', 'layers']);
const VALID_LAYER_KINDS = new Set<LayerKind>(['auto', 'paint']);

export function createDefaultCollapsedSections(): CollapsedSettingsSections {
  return {
    canvas: false,
    grid: false,
    staircase: false,
    support: false,
    raster: false,
    preprocessing: false,
  };
}

export function createDefaultExportPreferences(): ExportPreferences {
  return {
    format: 'litematic',
    layout: 'single',
    author: 'Mappster',
  };
}

export function createDefaultFloatingToolbarLayout(): FloatingToolbarLayout {
  return {
    main: null,
    context: null,
  };
}

function sanitizeFloatingToolbarPos(raw: unknown): FloatingToolbarPos | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { x, y } = raw;
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
    return null;
  }
  return {
    x: Math.round(clampFiniteNumber(x, -10000, 10000, 0)),
    y: Math.round(clampFiniteNumber(y, -10000, 10000, 0)),
  };
}

export function sanitizeFloatingToolbarLayout(raw: unknown): FloatingToolbarLayout {
  const defaults = createDefaultFloatingToolbarLayout();
  if (!isRecord(raw)) {
    return defaults;
  }
  return {
    main: sanitizeFloatingToolbarPos(raw.main),
    context: sanitizeFloatingToolbarPos(raw.context),
  };
}

function sanitizeCollapsedSections(raw: unknown): CollapsedSettingsSections {
  const out = createDefaultCollapsedSections();
  if (!isRecord(raw)) {
    return out;
  }
  for (const id of SETTINGS_SECTION_IDS) {
    if (typeof raw[id] === 'boolean') {
      out[id] = raw[id] as boolean;
    }
  }
  return out;
}

function sanitizeExportPreferences(raw: unknown): ExportPreferences {
  const defaults = createDefaultExportPreferences();
  if (!isRecord(raw)) {
    return defaults;
  }
  const slicedAuthor = typeof raw.author === 'string' ? raw.author.slice(0, 64) : '';
  return {
    format:
      typeof raw.format === 'string' && VALID_EXPORT_FORMATS.has(raw.format as ExportFormat)
        ? (raw.format as ExportFormat)
        : defaults.format,
    layout:
      typeof raw.layout === 'string' && VALID_EXPORT_LAYOUTS.has(raw.layout as ExportLayout)
        ? (raw.layout as ExportLayout)
        : defaults.layout,
    author: slicedAuthor.trim().length > 0 ? slicedAuthor : defaults.author,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampFiniteInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFiniteNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isBlockValidForColorGroup(colorGroupId: number, blockId: string): boolean {
  const group = COLOR_GROUP_BY_ID.get(colorGroupId);
  if (!group) {
    return false;
  }
  return group.blocks.some((b) => b.id === blockId);
}

function sanitizeBackgroundFill(
  raw: unknown,
  fallback: BackgroundFillConfig,
): BackgroundFillConfig {
  if (!isRecord(raw)) {
    return fallback;
  }
  if (raw.kind === 'transparent') {
    return { kind: 'transparent' };
  }
  if (
    raw.kind === 'palette' &&
    typeof raw.colorGroupId === 'number' &&
    COLOR_GROUP_BY_ID.has(raw.colorGroupId) &&
    typeof raw.tone === 'string' &&
    VALID_TONES.has(raw.tone as ToneKey)
  ) {
    return {
      kind: 'palette',
      colorGroupId: raw.colorGroupId,
      tone: raw.tone as ToneKey,
    };
  }
  return fallback;
}

export function sanitizeSettings(raw: unknown, defaults: RenderSettings): RenderSettings {
  if (!isRecord(raw)) {
    return {
      ...defaults,
      crop: { ...defaults.crop },
      backgroundFill: { ...defaults.backgroundFill },
    };
  }
  const rawCrop = isRecord(raw.crop) ? raw.crop : {};
  const cropMode =
    typeof rawCrop.mode === 'string' && VALID_CROP_MODES.has(rawCrop.mode as CropMode)
      ? (rawCrop.mode as CropMode)
      : defaults.crop.mode;

  const versionId =
    typeof raw.versionId === 'string' && VALID_VERSION_IDS.has(raw.versionId)
      ? raw.versionId
      : defaults.versionId;

  const moreStaircaseOptions =
    typeof raw.moreStaircaseOptions === 'boolean'
      ? raw.moreStaircaseOptions
      : defaults.moreStaircaseOptions;

  const rawStaircaseMode =
    typeof raw.staircaseMode === 'string' &&
    VALID_STAIRCASE_MODES.has(raw.staircaseMode as StaircaseMode)
      ? (raw.staircaseMode as StaircaseMode)
      : defaults.staircaseMode;

  const staircaseMode: StaircaseMode =
    !moreStaircaseOptions && (rawStaircaseMode === 'FULL_DARK' || rawStaircaseMode === 'FULL_LIGHT')
      ? 'VALLEY'
      : rawStaircaseMode;

  const whereSupportBlocks =
    typeof raw.whereSupportBlocks === 'string' &&
    VALID_SUPPORT_MODES.has(raw.whereSupportBlocks as SupportBlockMode)
      ? (raw.whereSupportBlocks as SupportBlockMode)
      : defaults.whereSupportBlocks;

  const supportBlockId =
    typeof raw.supportBlockId === 'string' &&
    BLOCK_BY_ID.has(raw.supportBlockId) &&
    !BLOCK_BY_ID.get(raw.supportBlockId)?.block.mcId
      ? raw.supportBlockId
      : defaults.supportBlockId;

  const ditherMethod =
    typeof raw.ditherMethod === 'string' &&
    VALID_DITHER_METHODS.has(raw.ditherMethod as DitherMethodId)
      ? (raw.ditherMethod as DitherMethodId)
      : defaults.ditherMethod;

  const backgroundBlendMode =
    typeof raw.backgroundBlendMode === 'string' &&
    VALID_BG_BLEND_MODES.has(raw.backgroundBlendMode as BackgroundBlendMode)
      ? (raw.backgroundBlendMode as BackgroundBlendMode)
      : defaults.backgroundBlendMode;

  return {
    versionId,
    mapSizeX: clampFiniteInt(raw.mapSizeX, 1, 16, defaults.mapSizeX),
    mapSizeY: clampFiniteInt(raw.mapSizeY, 1, 16, defaults.mapSizeY),
    crop: {
      mode: cropMode,
      zoom: clampFiniteNumber(rawCrop.zoom, 1, 10, defaults.crop.zoom),
      offsetX: clampFiniteNumber(rawCrop.offsetX, -1, 1, defaults.crop.offsetX),
      offsetY: clampFiniteNumber(rawCrop.offsetY, -1, 1, defaults.crop.offsetY),
    },
    backgroundFill: sanitizeBackgroundFill(raw.backgroundFill, defaults.backgroundFill),
    showGridOverlay:
      typeof raw.showGridOverlay === 'boolean' ? raw.showGridOverlay : defaults.showGridOverlay,
    showChunkGrid:
      typeof raw.showChunkGrid === 'boolean' ? raw.showChunkGrid : defaults.showChunkGrid,
    staircaseMode,
    moreStaircaseOptions,
    whereSupportBlocks,
    supportBlockId,
    includeNoobline:
      typeof raw.includeNoobline === 'boolean' ? raw.includeNoobline : defaults.includeNoobline,
    betterColour: typeof raw.betterColour === 'boolean' ? raw.betterColour : defaults.betterColour,
    ditherMethod,
    preprocessingEnabled:
      typeof raw.preprocessingEnabled === 'boolean'
        ? raw.preprocessingEnabled
        : defaults.preprocessingEnabled,
    brightness: clampFiniteNumber(raw.brightness, 0, 200, defaults.brightness),
    contrast: clampFiniteNumber(raw.contrast, 0, 200, defaults.contrast),
    saturation: clampFiniteNumber(raw.saturation, 0, 200, defaults.saturation),
    red: clampFiniteNumber(raw.red, 0, 200, defaults.red),
    green: clampFiniteNumber(raw.green, 0, 200, defaults.green),
    blue: clampFiniteNumber(raw.blue, 0, 200, defaults.blue),
    backgroundBlendMode,
  };
}

export function sanitizeSelectedBlocks(
  raw: unknown,
  fallback: Record<number, string | null>,
): Record<number, string | null> {
  if (!isRecord(raw)) {
    return { ...fallback };
  }
  const out: Record<number, string | null> = {};
  for (const group of PALETTE_DATA.colorGroups) {
    const val = raw[String(group.id)];
    if (val === null) {
      out[group.id] = null;
    } else if (typeof val === 'string' && isBlockValidForColorGroup(group.id, val)) {
      out[group.id] = val;
    } else {
      out[group.id] = fallback[group.id] ?? group.blocks[0]?.id ?? null;
    }
  }
  return out;
}

export function sanitizeRememberedBlocks(
  raw: unknown,
  fallback: Record<number, string>,
): Record<number, string> {
  if (!isRecord(raw)) {
    return { ...fallback };
  }
  const out: Record<number, string> = {};
  for (const group of PALETTE_DATA.colorGroups) {
    const val = raw[String(group.id)];
    if (typeof val === 'string' && isBlockValidForColorGroup(group.id, val)) {
      out[group.id] = val;
    } else if (fallback[group.id]) {
      out[group.id] = fallback[group.id];
    } else if (group.blocks[0]) {
      out[group.id] = group.blocks[0].id;
    }
  }
  return out;
}

function sanitizeCustomPresets(raw: unknown): PalettePreset[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: PalettePreset[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    if (typeof item.id !== 'string' || !item.id.trim() || seenIds.has(item.id)) {
      continue;
    }
    if (typeof item.name !== 'string' || !item.name.trim()) {
      continue;
    }
    if (!isRecord(item.blocks)) {
      continue;
    }
    const blocks: Record<number, string | null> = {};
    for (const group of PALETTE_DATA.colorGroups) {
      const candidate = item.blocks[String(group.id)];
      if (typeof candidate === 'string' && isBlockValidForColorGroup(group.id, candidate)) {
        blocks[group.id] = candidate;
      } else {
        blocks[group.id] = null;
      }
    }
    seenIds.add(item.id);
    out.push({
      id: item.id,
      name: item.name.trim().slice(0, 100),
      builtIn: false,
      blocks,
    });
  }
  return out;
}

type GlobalLocalFields = Partial<
  Pick<
    PersistedLocalStateV2,
    | 'locale'
    | 'theme'
    | 'customPresets'
    | 'paletteSortField'
    | 'paletteSortDirection'
    | 'countDisplayMode'
    | 'collapsedSettingsSections'
    | 'leftSidebarOpen'
    | 'rightSidebarOpen'
    | 'rightSidebarTab'
    | 'exportPreferences'
  >
>;

function extractGlobalLocalFields(parsed: Record<string, unknown>): GlobalLocalFields {
  const result: GlobalLocalFields = {};
  if (typeof parsed.locale === 'string' && VALID_LOCALES.has(parsed.locale as Locale)) {
    result.locale = parsed.locale as Locale;
  }
  if (typeof parsed.theme === 'string' && VALID_THEMES.has(parsed.theme as ThemeMode)) {
    result.theme = parsed.theme as ThemeMode;
  }
  if (parsed.customPresets !== undefined) {
    result.customPresets = sanitizeCustomPresets(parsed.customPresets);
  }
  if (
    typeof parsed.paletteSortField === 'string' &&
    VALID_SORT_FIELDS.has(parsed.paletteSortField as PaletteSortField)
  ) {
    result.paletteSortField = parsed.paletteSortField as PaletteSortField;
  }
  if (
    typeof parsed.paletteSortDirection === 'string' &&
    VALID_SORT_DIRECTIONS.has(parsed.paletteSortDirection as SortDirection)
  ) {
    result.paletteSortDirection = parsed.paletteSortDirection as SortDirection;
  }
  if (typeof parsed.countDisplayMode === 'string') {
    if (VALID_COUNT_MODES.has(parsed.countDisplayMode as CountDisplayMode)) {
      result.countDisplayMode = parsed.countDisplayMode as CountDisplayMode;
    } else if (parsed.countDisplayMode === 'full') {
      result.countDisplayMode = 'items';
    }
  }
  if (parsed.collapsedSettingsSections !== undefined) {
    result.collapsedSettingsSections = sanitizeCollapsedSections(
      parsed.collapsedSettingsSections,
    );
  }
  if (typeof parsed.leftSidebarOpen === 'boolean') {
    result.leftSidebarOpen = parsed.leftSidebarOpen;
  }
  if (typeof parsed.rightSidebarOpen === 'boolean') {
    result.rightSidebarOpen = parsed.rightSidebarOpen;
  }
  if (
    typeof parsed.rightSidebarTab === 'string' &&
    VALID_RIGHT_SIDEBAR_TABS.has(parsed.rightSidebarTab as RightSidebarTab)
  ) {
    result.rightSidebarTab = parsed.rightSidebarTab as RightSidebarTab;
  }
  if (parsed.exportPreferences !== undefined) {
    result.exportPreferences = sanitizeExportPreferences(parsed.exportPreferences);
  }
  return result;
}

function sanitizePersistedTabs(
  raw: unknown,
  locale: Locale,
  defaultSettings: RenderSettings,
  defaultSelectedBlocks: Record<number, string | null>,
  defaultRememberedBlocks: Record<number, string>,
): PersistedTabMeta[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: PersistedTabMeta[] = [];
  const seenIds = new Set<string>();
  const prefix = locale === 'en' ? 'Mapart' : 'Мапарт';

  for (const item of raw) {
    if (out.length >= MAX_PERSISTED_TABS) {
      break;
    }
    if (!isRecord(item)) {
      continue;
    }
    const rawId = typeof item.id === 'string' ? item.id.trim().slice(0, MAX_TAB_ID_LENGTH) : '';
    if (!rawId || seenIds.has(rawId)) {
      continue;
    }
    seenIds.add(rawId);

    const rawTitle =
      typeof item.title === 'string' ? item.title.trim().slice(0, MAX_TAB_TITLE_LENGTH) : '';
    const hasTitle = rawTitle.length > 0;
    const title = hasTitle ? rawTitle : `${prefix} ${out.length + 1}`;
    const customTitle = hasTitle && typeof item.customTitle === 'boolean' ? item.customTitle : false;
    const mode: TabMode =
      typeof item.mode === 'string' && VALID_TAB_MODES.has(item.mode as TabMode)
        ? (item.mode as TabMode)
        : 'new';
    const exportDescription =
      typeof item.exportDescription === 'string'
        ? item.exportDescription.slice(0, MAX_EXPORT_DESCRIPTION_LENGTH)
        : '';

    out.push({
      id: rawId,
      title,
      customTitle,
      mode,
      settings: sanitizeSettings(item.settings, defaultSettings),
      selectedBlocks: sanitizeSelectedBlocks(item.selectedBlocks, defaultSelectedBlocks),
      rememberedBlocks: sanitizeRememberedBlocks(item.rememberedBlocks, defaultRememberedBlocks),
      exportDescription,
      floatingToolbarLayout: sanitizeFloatingToolbarLayout(item.floatingToolbarLayout),
    });
  }

  return out;
}

export function loadLocalState(
  defaultSettings: RenderSettings,
  defaultSelectedBlocks: Record<number, string | null>,
  defaultRememberedBlocks: Record<number, string>,
): Partial<Omit<PersistedLocalState, 'version'>> | null {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return null;
  }
  try {
    const rawText = storage.getItem(LOCAL_STORAGE_KEY);
    if (!rawText) {
      return null;
    }
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed) || parsed.version !== 1) {
      return null;
    }

    const result: Partial<Omit<PersistedLocalState, 'version'>> = extractGlobalLocalFields(parsed);
    if (parsed.settings !== undefined) {
      result.settings = sanitizeSettings(parsed.settings, defaultSettings);
    }
    if (parsed.selectedBlocks !== undefined) {
      result.selectedBlocks = sanitizeSelectedBlocks(parsed.selectedBlocks, defaultSelectedBlocks);
    }
    if (parsed.rememberedBlocks !== undefined) {
      result.rememberedBlocks = sanitizeRememberedBlocks(
        parsed.rememberedBlocks,
        defaultRememberedBlocks,
      );
    }
    return result;
  } catch {
    return null;
  }
}

export function saveLocalState(state: Omit<PersistedLocalState, 'version'>): void {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return;
  }
  try {
    const payload: PersistedLocalState = {
      version: 1,
      ...state,
    };
    storage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Gracefully ignore QuotaExceededError / SecurityError in private browsing
  }
}

export function loadLocalStateV2(
  defaultSettings: RenderSettings,
  defaultSelectedBlocks: Record<number, string | null>,
  defaultRememberedBlocks: Record<number, string>,
): LoadedLocalStateV2 | null {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return null;
  }

  try {
    const rawV2 = storage.getItem(LOCAL_STORAGE_KEY_V2);
    if (rawV2) {
      const parsed: unknown = JSON.parse(rawV2);
      if (isRecord(parsed) && parsed.version === 2) {
        const globals = extractGlobalLocalFields(parsed);
        const locale = globals.locale ?? 'ru';
        const tabs = sanitizePersistedTabs(
          parsed.tabs,
          locale,
          defaultSettings,
          defaultSelectedBlocks,
          defaultRememberedBlocks,
        );
        const result: LoadedLocalStateV2 = {
          ...globals,
          migratedFromV1: false,
        };
        if (tabs.length > 0) {
          result.tabs = tabs;
          const requestedActive =
            typeof parsed.activeTabId === 'string' ? parsed.activeTabId.trim() : '';
          result.activeTabId = tabs.some((t) => t.id === requestedActive)
            ? requestedActive
            : tabs[0].id;
        }
        return result;
      }
    }
  } catch {
    // Fall through to v1 migration attempt if v2 payload is malformed
  }

  const v1 = loadLocalState(defaultSettings, defaultSelectedBlocks, defaultRememberedBlocks);
  if (!v1) {
    return null;
  }

  const locale = v1.locale ?? 'ru';
  const migratedTab: PersistedTabMeta = {
    id: MIGRATED_V1_TAB_ID,
    title: locale === 'en' ? 'Mapart 1' : 'Мапарт 1',
    customTitle: false,
    mode: 'new',
    settings: v1.settings ?? sanitizeSettings(undefined, defaultSettings),
    selectedBlocks: v1.selectedBlocks ?? { ...defaultSelectedBlocks },
    rememberedBlocks: v1.rememberedBlocks ?? { ...defaultRememberedBlocks },
    exportDescription: '',
  };

  const result: LoadedLocalStateV2 = {
    migratedFromV1: true,
    activeTabId: MIGRATED_V1_TAB_ID,
    tabs: [migratedTab],
  };
  if (v1.locale !== undefined) result.locale = v1.locale;
  if (v1.theme !== undefined) result.theme = v1.theme;
  if (v1.customPresets !== undefined) result.customPresets = v1.customPresets;
  if (v1.paletteSortField !== undefined) result.paletteSortField = v1.paletteSortField;
  if (v1.paletteSortDirection !== undefined) result.paletteSortDirection = v1.paletteSortDirection;
  if (v1.countDisplayMode !== undefined) result.countDisplayMode = v1.countDisplayMode;
  if (v1.collapsedSettingsSections !== undefined) {
    result.collapsedSettingsSections = v1.collapsedSettingsSections;
  }
  if (v1.leftSidebarOpen !== undefined) result.leftSidebarOpen = v1.leftSidebarOpen;
  if (v1.rightSidebarOpen !== undefined) result.rightSidebarOpen = v1.rightSidebarOpen;
  if (v1.rightSidebarTab !== undefined) result.rightSidebarTab = v1.rightSidebarTab;
  if (v1.exportPreferences !== undefined) result.exportPreferences = v1.exportPreferences;

  return result;
}

export function saveLocalStateV2(state: Omit<PersistedLocalStateV2, 'version'>): void {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return;
  }
  try {
    const payload: PersistedLocalStateV2 = {
      version: 2,
      ...state,
    };
    storage.setItem(LOCAL_STORAGE_KEY_V2, JSON.stringify(payload));
  } catch {
    // Gracefully ignore QuotaExceededError / SecurityError in private browsing
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function sanitizeOverrideEntry(entry: unknown): [number, PixelOverride] | null {
  if (!Array.isArray(entry) || entry.length !== 2) {
    return null;
  }
  const [index, override] = entry as [unknown, unknown];
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
    return null;
  }
  if (!isRecord(override)) {
    return null;
  }
  if (override.kind === 'empty') {
    return [index, { kind: 'empty' }];
  }
  if (
    override.kind === 'paint' &&
    typeof override.colorGroupId === 'number' &&
    COLOR_GROUP_BY_ID.has(override.colorGroupId) &&
    typeof override.tone === 'string' &&
    VALID_TONES.has(override.tone as ToneKey)
  ) {
    return [
      index,
      {
        kind: 'paint',
        colorGroupId: override.colorGroupId,
        tone: override.tone as ToneKey,
      },
    ];
  }
  return null;
}

export function sanitizePersistedLayers(
  raw: unknown,
  maxPixelIndex?: number,
): PersistedLayerRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: PersistedLayerRecord[] = [];
  const seenIds = new Set<string>();
  let seenAuto = false;

  for (const item of raw) {
    if (out.length >= MAX_PERSISTED_LAYERS) {
      break;
    }
    if (!isRecord(item)) {
      continue;
    }
    const rawId =
      typeof item.id === 'string' ? item.id.trim().slice(0, MAX_LAYER_ID_LENGTH) : '';
    if (!rawId || seenIds.has(rawId)) {
      continue;
    }
    seenIds.add(rawId);

    let kind: LayerKind =
      typeof item.kind === 'string' && VALID_LAYER_KINDS.has(item.kind as LayerKind)
        ? (item.kind as LayerKind)
        : 'paint';
    if (kind === 'auto') {
      if (seenAuto) {
        kind = 'paint';
      } else {
        seenAuto = true;
      }
    }

    const rawName =
      typeof item.name === 'string' ? item.name.trim().slice(0, MAX_LAYER_NAME_LENGTH) : '';
    const hasName = rawName.length > 0;
    const name = hasName ? rawName : kind === 'auto' ? 'Source' : `Layer ${out.length + 1}`;
    const visible = typeof item.visible === 'boolean' ? item.visible : true;
    const customName = hasName && typeof item.customName === 'boolean' ? item.customName : undefined;
    const defaultNameIndex =
      typeof item.defaultNameIndex === 'number' &&
      Number.isInteger(item.defaultNameIndex) &&
      item.defaultNameIndex > 0
        ? item.defaultNameIndex
        : undefined;

    const pixels: Array<[number, PixelOverride]> = [];
    if (Array.isArray(item.pixels)) {
      const deduped = new Map<number, PixelOverride>();
      for (const entry of item.pixels) {
        const valid = sanitizeOverrideEntry(entry);
        if (!valid) {
          continue;
        }
        const [idx, ov] = valid;
        if (maxPixelIndex !== undefined && idx >= maxPixelIndex) {
          continue;
        }
        if (kind === 'paint' && ov.kind === 'empty') {
          continue;
        }
        deduped.set(idx, ov);
      }
      for (const pair of deduped) {
        pixels.push(pair);
      }
    }

    const record: PersistedLayerRecord = {
      id: rawId,
      name,
      kind,
      visible,
      pixels,
    };
    if (customName !== undefined) {
      record.customName = customName;
    }
    if (defaultNameIndex !== undefined && customName !== true) {
      record.defaultNameIndex = defaultNameIndex;
    }
    out.push(record);
  }

  return out;
}

export function sanitizeActiveLayerId(
  raw: unknown,
  layers: readonly PersistedLayerRecord[],
): string | undefined {
  if (layers.length === 0) {
    return undefined;
  }
  const trimmed = typeof raw === 'string' ? raw.trim().slice(0, MAX_LAYER_ID_LENGTH) : '';
  if (trimmed && layers.some((l) => l.id === trimmed)) {
    return trimmed;
  }
  return layers[layers.length - 1].id;
}

function sanitizePersistedImage(raw: unknown): PersistedImagePayload | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    typeof raw.name !== 'string' ||
    typeof raw.width !== 'number' ||
    !Number.isInteger(raw.width) ||
    raw.width <= 0 ||
    typeof raw.height !== 'number' ||
    !Number.isInteger(raw.height) ||
    raw.height <= 0
  ) {
    return null;
  }
  const blob = typeof Blob !== 'undefined' && raw.blob instanceof Blob ? raw.blob : undefined;
  const rgba = raw.rgba instanceof ArrayBuffer ? raw.rgba : undefined;
  if (!blob && !rgba) {
    return null;
  }
  return {
    name: raw.name,
    width: raw.width,
    height: raw.height,
    blob,
    rgba,
  };
}

export function getTabIndexedDBKey(tabId: string): string {
  return `${IDB_TAB_KEY_PREFIX}${tabId}`;
}

async function loadProjectRecordByKey(key: string): Promise<PersistedProjectRecord | null> {
  const db = await openDatabase();
  if (!db) {
    return null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const raw: unknown = req.result;
        if (!isRecord(raw) || raw.version !== 1) {
          resolve(null);
          return;
        }
        const overrides: Array<[number, PixelOverride]> = [];
        if (Array.isArray(raw.overrides)) {
          for (const item of raw.overrides) {
            const valid = sanitizeOverrideEntry(item);
            if (valid) {
              overrides.push(valid);
            }
          }
        }
        const layers =
          raw.layers !== undefined ? sanitizePersistedLayers(raw.layers) : [];
        const activeLayerId =
          layers.length > 0 ? sanitizeActiveLayerId(raw.activeLayerId, layers) : undefined;
        resolve({
          version: 1,
          updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
          image: sanitizePersistedImage(raw.image),
          overrides,
          ...(layers.length > 0 ? { layers, activeLayerId } : {}),
        });
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function saveProjectRecordByKey(
  key: string,
  payload: Omit<PersistedProjectRecord, 'version' | 'updatedAt'>,
): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      const record: PersistedProjectRecord = {
        version: 1,
        updatedAt: Date.now(),
        image: payload.image,
        overrides: payload.overrides,
        ...(payload.layers !== undefined ? { layers: payload.layers } : {}),
        ...(payload.activeLayerId !== undefined ? { activeLayerId: payload.activeLayerId } : {}),
      };
      store.put(record, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function deleteProjectRecordByKey(key: string): Promise<void> {
  const db = await openDatabase();
  if (!db) {
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadTabProjectFromIndexedDB(
  tabId: string,
): Promise<PersistedProjectRecord | null> {
  return loadProjectRecordByKey(getTabIndexedDBKey(tabId));
}

export async function saveTabProjectToIndexedDB(
  tabId: string,
  payload: Omit<PersistedProjectRecord, 'version' | 'updatedAt'>,
): Promise<void> {
  return saveProjectRecordByKey(getTabIndexedDBKey(tabId), payload);
}

export async function deleteTabProjectInIndexedDB(tabId: string): Promise<void> {
  return deleteProjectRecordByKey(getTabIndexedDBKey(tabId));
}

export async function loadProjectFromIndexedDB(): Promise<PersistedProjectRecord | null> {
  return loadProjectRecordByKey(IDB_RECORD_KEY);
}

export async function saveProjectToIndexedDB(
  payload: Omit<PersistedProjectRecord, 'version' | 'updatedAt'>,
): Promise<void> {
  return saveProjectRecordByKey(IDB_RECORD_KEY, payload);
}

export async function clearProjectInIndexedDB(): Promise<void> {
  return deleteProjectRecordByKey(IDB_RECORD_KEY);
}
