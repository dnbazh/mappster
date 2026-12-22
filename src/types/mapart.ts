export type ToneKey = 'dark' | 'normal' | 'light';

export type ToneIndex = 0 | 1 | 2; // 0 = dark, 1 = normal, 2 = light

export const TONE_INDEX_TO_KEY: readonly ToneKey[] = ['dark', 'normal', 'light'] as const;
export const TONE_KEY_TO_INDEX: Record<ToneKey, ToneIndex> = {
  dark: 0,
  normal: 1,
  light: 2,
};

export type RgbTuple = [number, number, number];

export interface PaletteBlock {
  id: string;
  /** Real Minecraft block ID when distinct from unique palette `id` (e.g. horizontal logs `oak_log_horizontal` -> `oak_log`). */
  mcId?: string;
  nameEn: string;
  nameRu: string;
  supportBlockMandatory: boolean;
  flammable: boolean;
  atlas: [number, number];
  nbtProps?: Record<string, string>;
}

export interface ColorGroup {
  id: number;
  key: string;
  nameEn: string;
  nameRu: string;
  tones: {
    dark: RgbTuple;
    normal: RgbTuple;
    light: RgbTuple;
  };
  blocks: PaletteBlock[];
}

export interface PaletteAtlasMeta {
  path: string;
  tileSize: number;
  cols: number;
  rows: number;
}

export interface PaletteData {
  mcVersion: string;
  dataVersion: number;
  atlas: PaletteAtlasMeta;
  colorGroups: ColorGroup[];
}

export interface McVersionInfo {
  id: string;
  label: string;
  dataVersion: number;
  litematicVersion: number;
  litematicSubVersion: number;
}

export type StaircaseMode = 'OFF' | 'CLASSIC' | 'VALLEY' | 'FULL_DARK' | 'FULL_LIGHT';

export type SupportBlockMode = 'NONE' | 'IMPORTANT' | 'ALL_OPTIMIZED' | 'ALL_DOUBLE_OPTIMIZED';

export type DitherMethodId =
  | 'None'
  | 'FloydSteinberg'
  | 'Bayer44'
  | 'Bayer22'
  | 'Ordered33'
  | 'MinAvgErr'
  | 'Burkes'
  | 'SierraLite'
  | 'Stucki'
  | 'Atkinson';

export type BackgroundBlendMode = 'OFF' | 'DITHERED' | 'SMOOTH';

export type CropMode = 'FIT' | 'FILL' | 'STRETCH' | 'MANUAL';

export interface CropConfig {
  mode: CropMode;
  zoom: number; // 1.0 .. 5.0
  offsetX: number; // normalized pan -1..1 (0 = centered)
  offsetY: number; // normalized pan -1..1 (0 = centered)
}

export type BackgroundFillConfig =
  | { kind: 'transparent' }
  | { kind: 'palette'; colorGroupId: number; tone: ToneKey };

export interface RenderSettings {
  versionId: string;
  mapSizeX: number; // in 128x128 maps (>= 1)
  mapSizeY: number; // in 128x128 maps (>= 1)
  crop: CropConfig;
  backgroundFill: BackgroundFillConfig;
  showGridOverlay: boolean;
  showChunkGrid: boolean;
  staircaseMode: StaircaseMode;
  moreStaircaseOptions: boolean;
  whereSupportBlocks: SupportBlockMode;
  supportBlockId: string;
  includeNoobline: boolean;
  betterColour: boolean;
  ditherMethod: DitherMethodId;
  preprocessingEnabled: boolean;
  brightness: number; // 0..200, default 100
  contrast: number; // 0..200, default 100
  saturation: number; // 0..200, default 100
  red: number; // 0..200, default 100
  green: number; // 0..200, default 100
  blue: number; // 0..200, default 100
  backgroundBlendMode: BackgroundBlendMode;
}

/**
 * Manual edit layer entry for a single pixel index (y * width + x):
 * - absent from map => auto-generated pixel
 * - { kind: 'empty' } => explicitly erased / cut to empty background
 * - { kind: 'paint', colorGroupId, tone } => manually painted pixel
 */
export type PixelOverride =
  | { kind: 'empty' }
  | { kind: 'paint'; colorGroupId: number; tone: ToneKey };

export interface PixelDelta {
  index: number;
  prev: PixelOverride | undefined;
  next: PixelOverride | undefined;
}

export interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SelectionMode = 'replace' | 'add' | 'subtract';

export interface SelectionMask {
  canvasWidth: number;
  canvasHeight: number;
  bounds: SelectionRect;
  /** Full-canvas bitmask of length canvasWidth * canvasHeight (1 = selected, 0 = unselected), indexed by y * canvasWidth + x */
  mask: Uint8Array;
  pixelCount: number;
  isRectangular: boolean;
}

export interface DraftSelectionState {
  rect: SelectionRect;
  mode: SelectionMode;
}

export type LayerKind = 'auto' | 'paint';

export interface MapartLayer {
  id: string;
  name: string;
  customName?: boolean;
  defaultNameIndex?: number;
  kind: LayerKind;
  visible: boolean;
  pixels: ReadonlyMap<number, PixelOverride>;
}

export type RightSidebarTab = 'settings' | 'layers';

export interface PersistedLayerRecord {
  id: string;
  name: string;
  customName?: boolean;
  defaultNameIndex?: number;
  kind: LayerKind;
  visible: boolean;
  pixels: Array<[number, PixelOverride]>;
}

export interface LayerSnapshot {
  id: string;
  name: string;
  customName?: boolean;
  defaultNameIndex?: number;
  kind: LayerKind;
  visible: boolean;
  pixels: ReadonlyMap<number, PixelOverride>;
}

export type HistoryEntry =
  | {
      kind: 'pixels';
      layerId: string;
      deltas: PixelDelta[];
    }
  | {
      kind: 'layers';
      prevLayers: LayerSnapshot[];
      nextLayers: LayerSnapshot[];
      prevActiveLayerId: string;
      nextActiveLayerId: string;
    };

export interface ClipboardPatch {
  width: number;
  height: number;
  /** Length = width * height; null = transparent/empty pixel */
  pixels: Array<{ colorGroupId: number; tone: ToneKey } | null>;
}

export type CanvasTool = 'pencil' | 'eraser' | 'fill' | 'select' | 'eyedropper' | 'hand';

export type FillMode = 'contiguous' | 'global';

export type TabMode = 'new' | 'canvas';

export interface TabViewport {
  zoom: number;
  panX: number;
  panY: number;
}

export interface FloatingToolbarPos {
  x: number;
  y: number;
}

export interface FloatingToolbarLayout {
  main: FloatingToolbarPos | null;
  context: FloatingToolbarPos | null;
}

export type PaletteSortField = 'color' | 'block' | 'count';
export type SortDirection = 'asc' | 'desc';

export type CountDisplayMode = 'items' | 'stacks' | 'shulkers';

export const SETTINGS_SECTION_IDS = [
  'canvas',
  'grid',
  'staircase',
  'support',
  'raster',
  'preprocessing',
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export type CollapsedSettingsSections = Record<SettingsSectionId, boolean>;

export type Locale = 'ru' | 'en';
export type ThemeMode = 'dark' | 'light';

export interface ActiveBrushColor {
  colorGroupId: number;
  tone: ToneKey;
}

export interface PalettePreset {
  id: string;
  name: string;
  nameRu?: string;
  builtIn?: boolean;
  /** map of colorGroupId -> blockId (absent or null = disabled) */
  blocks: Record<number, string | null>;
}

export type ExportFormat = 'nbt' | 'litematic';
export type ExportLayout = 'single' | 'split_zip';

export interface ExportPreferences {
  format: ExportFormat;
  layout: ExportLayout;
  author: string;
}

export interface ExportOptions {
  format: ExportFormat;
  layout: ExportLayout;
  name: string;
  author: string;
  description: string;
}

/**
 * Final resolved pixel arrays for a mapart of size (width = mapSizeX*128, height = mapSizeY*128).
 * colorGroupIds[i] === -1 means empty/transparent (air in schematics).
 */
export interface ResolvedMapPixels {
  width: number;
  height: number;
  colorGroupIds: Int16Array;
  tones: Uint8Array; // ToneIndex (0=dark, 1=normal, 2=light)
  rgba: Uint8ClampedArray; // length = width * height * 4
}

export interface MaterialCounts {
  /** colorGroupId -> block count */
  byColorGroup: Record<number, number>;
  supportBlocks: number;
  totalBlocks: number;
  emptyPixels: number;
}
