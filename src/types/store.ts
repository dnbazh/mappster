import type {
  ActiveBrushColor,
  BackgroundFillConfig,
  CanvasTool,
  ClipboardPatch,
  CollapsedSettingsSections,
  CountDisplayMode,
  CropConfig,
  ExportPreferences,
  Locale,
  MaterialCounts,
  PalettePreset,
  PaletteSortField,
  PixelDelta,
  PixelOverride,
  RenderSettings,
  SelectionRect,
  SettingsSectionId,
  SortDirection,
  ThemeMode,
  ToneKey,
} from './mapart';

export interface SourceImageState {
  name: string;
  width: number;
  height: number;
  /** Data URL or object URL for display in cropper */
  previewUrl: string;
  /** Raw decoded RGBA pixels for fast worker transfer */
  rgba: Uint8ClampedArray;
}

export interface FloatingPasteState {
  patch: ClipboardPatch;
  x: number;
  y: number;
}

export interface MapartStoreState {
  // Appearance & i18n
  locale: Locale;
  theme: ThemeMode;

  // Source image
  sourceImage: SourceImageState | null;

  // Settings
  settings: RenderSettings;

  // Palette selection: colorGroupId -> selected blockId (or null when disabled)
  selectedBlocks: Record<number, string | null>;
  /** Remember last picked block per colorGroupId even when disabled so re-enabling restores it */
  rememberedBlocks: Record<number, string>;
  paletteSortField: PaletteSortField;
  paletteSortDirection: SortDirection;
  paletteSearch: string;
  countDisplayMode: CountDisplayMode;
  customPresets: PalettePreset[];

  // Persisted UI panel & export preferences
  collapsedSettingsSections: CollapsedSettingsSections;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  exportPreferences: ExportPreferences;

  // Render worker output (auto-generated base map)
  autoWidth: number;
  autoHeight: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  renderProgress: number;
  isRendering: boolean;
  lastRenderMs: number;
  renderError: string | null;

  // Manual override layer + undo/redo
  overrides: Map<number, PixelOverride>;
  undoStack: PixelDelta[][];
  redoStack: PixelDelta[][];

  // Resolved output (auto + overrides + backgroundFill)
  resolvedColorGroupIds: Int16Array;
  resolvedTones: Uint8Array;
  resolvedRgba: Uint8ClampedArray;
  materialCounts: MaterialCounts;

  // Canvas editing tools
  activeTool: CanvasTool;
  activeColor: ActiveBrushColor;
  brushSize: number; // 1, 2, 3, 5, 8
  selection: SelectionRect | null;
  clipboard: ClipboardPatch | null;
  floatingPaste: FloatingPasteState | null;

  // Modals & responsive panels
  projectHydrated: boolean;
  startupDismissed: boolean;
  replaceConfirmModalOpen: boolean;
  cropperModalOpen: boolean;
  exportModalOpen: boolean;
  mobilePanel: 'none' | 'palette' | 'settings';
}

export interface MapartStoreActions {
  // Appearance & i18n
  setLocale: (locale: Locale) => void;
  setTheme: (theme: ThemeMode) => void;

  // Source image & Cropper
  setSourceImage: (image: SourceImageState | null, openCropper?: boolean) => void;
  updateSettings: (partial: Partial<RenderSettings>) => void;
  applyCropperConfig: (payload: {
    mapSizeX: number;
    mapSizeY: number;
    crop: CropConfig;
    backgroundFill: BackgroundFillConfig;
    clearOverrides: boolean;
    versionId?: string;
  }) => void;

  // Palette & Presets
  toggleColorGroup: (colorGroupId: number) => void;
  setBlockForColorGroup: (colorGroupId: number, blockId: string) => void;
  enableAllColorGroups: () => void;
  disableAllColorGroups: () => void;
  setPaletteSort: (field: PaletteSortField, direction?: SortDirection) => void;
  setPaletteSearch: (query: string) => void;
  setCountDisplayMode: (mode: CountDisplayMode) => void;
  toggleSettingsSection: (sectionId: SettingsSectionId) => void;
  setSettingsSectionCollapsed: (sectionId: SettingsSectionId, collapsed: boolean) => void;
  setLeftSidebarOpen: (open: boolean) => void;
  setRightSidebarOpen: (open: boolean) => void;
  updateExportPreferences: (partial: Partial<ExportPreferences>) => void;
  applyPreset: (preset: PalettePreset) => void;
  saveCustomPreset: (name: string) => PalettePreset;
  deleteCustomPreset: (presetId: string) => void;
  importCustomPresetJson: (rawJson: string) => { ok: boolean; error?: string };
  exportCurrentPresetJson: (name: string) => string;

  // Render worker hooks
  setRenderStarted: () => void;
  setRenderProgress: (progress: number) => void;
  setRenderError: (error: string | null) => void;
  applyAutoRenderResult: (
    width: number,
    height: number,
    autoColorGroupIds: Int16Array,
    autoTones: Uint8Array,
    durationMs: number,
  ) => void;
  recomputeResolved: () => void;

  // Tools, Painting, Undo/Redo, Selection & Clipboard
  setActiveTool: (tool: CanvasTool) => void;
  setActiveColor: (colorGroupId: number, tone: ToneKey) => void;
  setBrushSize: (size: number) => void;
  commitPixelStroke: (changes: Array<{ index: number; next: PixelOverride | undefined }>) => void;
  undo: () => void;
  redo: () => void;
  resetManualOverrides: () => void;
  setSelection: (rect: SelectionRect | null) => void;
  /** Delete selection to empty background WITHOUT saving to clipboard */
  deleteSelection: () => void;
  /** Cut selection to internal clipboard AND clear area to empty background */
  cutSelection: () => void;
  /** Copy selection to internal clipboard */
  copySelection: () => void;
  /** Start interactive paste from clipboard */
  startPaste: () => void;
  moveFloatingPaste: (x: number, y: number) => void;
  commitFloatingPaste: () => void;
  cancelFloatingPaste: () => void;
  pickColorAtPixel: (x: number, y: number) => boolean;

  // Modals & mobile drawers
  dismissStartupModal: () => void;
  setReplaceConfirmModalOpen: (open: boolean) => void;
  setCropperModalOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setMobilePanel: (panel: 'none' | 'palette' | 'settings') => void;
}

export type MapartStore = MapartStoreState & MapartStoreActions;
