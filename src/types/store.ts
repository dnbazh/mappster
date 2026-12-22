import type {
  ActiveBrushColor,
  BackgroundFillConfig,
  CanvasTool,
  ClipboardPatch,
  CollapsedSettingsSections,
  CountDisplayMode,
  CropConfig,
  ExportPreferences,
  FillMode,
  FloatingToolbarLayout,
  HistoryEntry,
  Locale,
  MapartLayer,
  MaterialCounts,
  PalettePreset,
  PaletteSortField,
  PersistedLayerRecord,
  PixelOverride,
  RenderSettings,
  RightSidebarTab,
  SelectionMask,
  SelectionMode,
  SelectionRect,
  SettingsSectionId,
  SortDirection,
  TabMode,
  TabViewport,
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

export interface ImportedTabData {
  title: string;
  customTitle?: boolean;
  mode: TabMode;
  sourceImage: SourceImageState | null;
  settings: RenderSettings;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;
  overrides?: Array<[number, PixelOverride]>;
  layers?: PersistedLayerRecord[];
  activeLayerId?: string;
  exportDescription?: string;
}

export interface MapartTab {
  id: string;
  title: string;
  customTitle: boolean;
  mode: TabMode;

  sourceImage: SourceImageState | null;
  settings: RenderSettings;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;

  autoWidth: number;
  autoHeight: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  renderProgress: number;
  isRendering: boolean;
  lastRenderMs: number;
  renderError: string | null;

  layers: MapartLayer[];
  activeLayerId: string;
  manualEditCount: number;
  overrides: ReadonlyMap<number, PixelOverride>;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];

  resolvedColorGroupIds: Int16Array;
  resolvedTones: Uint8Array;
  resolvedRgba: Uint8ClampedArray;
  materialCounts: MaterialCounts;

  activeColor: ActiveBrushColor;
  selection: SelectionMask | null;
  floatingPaste: FloatingPasteState | null;

  highlightedColorGroupId: number | null;
  exportDescription: string;
  viewport: TabViewport | null;
  floatingToolbarLayout: FloatingToolbarLayout;
}

export interface MapartStoreState {
  // Appearance & i18n
  locale: Locale;
  theme: ThemeMode;

  // Multi-tab workspace
  tabs: MapartTab[];
  activeTabId: string;
  activeTabMode: TabMode;

  // Active tab mirrored fields (for ergonomic, fast selectors)
  sourceImage: SourceImageState | null;
  settings: RenderSettings;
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
  rightSidebarTab: RightSidebarTab;
  exportPreferences: ExportPreferences;
  floatingToolbarLayout: FloatingToolbarLayout;

  // Render worker output (auto-generated base map of active tab)
  autoWidth: number;
  autoHeight: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  renderProgress: number;
  isRendering: boolean;
  lastRenderMs: number;
  renderError: string | null;

  // Multi-layer stack + active layer mirror + undo/redo (active tab)
  layers: MapartLayer[];
  activeLayerId: string;
  manualEditCount: number;
  overrides: ReadonlyMap<number, PixelOverride>;
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];

  // Resolved output (auto + layers + backgroundFill of active tab)
  resolvedColorGroupIds: Int16Array;
  resolvedTones: Uint8Array;
  resolvedRgba: Uint8ClampedArray;
  materialCounts: MaterialCounts;

  // Canvas editing tools (activeTool, fillMode, selectionMode, brushSize, clipboard are global across tabs)
  activeTool: CanvasTool;
  fillMode: FillMode;
  selectionMode: SelectionMode;
  activeColor: ActiveBrushColor;
  brushSize: number; // 1, 2, 3, 5, 8
  selection: SelectionMask | null;
  clipboard: ClipboardPatch | null;
  floatingPaste: FloatingPasteState | null;

  // Per-tab highlight & export state (mirrored)
  highlightedColorGroupId: number | null;
  exportDescription: string;

  // Modals & responsive panels
  projectHydrated: boolean;
  replaceConfirmModalOpen: boolean;
  cropperModalOpen: boolean;
  exportModalOpen: boolean;
  materialsModalOpen: boolean;
  preview3dModalOpen: boolean;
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
  setRightSidebarTab: (tab: RightSidebarTab) => void;
  updateExportPreferences: (partial: Partial<ExportPreferences>) => void;
  setFloatingToolbarLayout: (partial: Partial<FloatingToolbarLayout>) => void;
  applyPreset: (preset: PalettePreset) => void;
  saveCustomPreset: (name: string) => PalettePreset;
  deleteCustomPreset: (presetId: string) => void;
  importCustomPresetJson: (rawJson: string) => { ok: boolean; error?: string };
  exportCurrentPresetJson: (name: string) => string;

  // Multi-tab actions
  createTab: (options?: { mode?: TabMode; title?: string; activate?: boolean }) => string;
  switchTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  renameTab: (tabId: string, title: string) => void;
  startBlankInActiveTab: () => void;
  openSourceInNewTab: (image: SourceImageState, openCropper?: boolean) => string;
  openMultipleSources: (images: SourceImageState[]) => void;
  setActiveTabViewport: (viewport: TabViewport | null) => void;
  setActiveTabExportDescription: (description: string) => void;
  importProjectTabs: (
    tabs: ImportedTabData[],
    options?: { replaceWorkspace?: boolean },
  ) => void;

  // Render worker hooks (tab-scoped to prevent cross-tab races)
  setRenderStarted: (tabId?: string) => void;
  setRenderProgress: (progress: number, tabId?: string) => void;
  setRenderError: (error: string | null, tabId?: string) => void;
  applyAutoRenderResult: (
    width: number,
    height: number,
    autoColorGroupIds: Int16Array,
    autoTones: Uint8Array,
    durationMs: number,
    tabId?: string,
  ) => void;
  recomputeResolved: () => void;

  // Tools, Painting, Flood Fill, Undo/Redo, Selection & Clipboard
  setActiveTool: (tool: CanvasTool) => void;
  setFillMode: (mode: FillMode) => void;
  setSelectionMode: (mode: SelectionMode) => void;
  setActiveColor: (colorGroupId: number, tone: ToneKey) => void;
  setBrushSize: (size: number) => void;
  commitPixelStroke: (
    changes: Array<{ index: number; next: PixelOverride | undefined }>,
    options?: { respectSelection?: boolean },
  ) => void;
  floodFillAt: (x: number, y: number, globalReplace?: boolean) => boolean;
  undo: () => void;
  redo: () => void;
  resetManualOverrides: () => void;
  setSelection: (selection: SelectionMask | SelectionRect | null) => void;
  applySelectionRect: (rect: SelectionRect, mode?: SelectionMode) => void;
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

  // Multi-layer stack actions (layers[0] = bottom, layers[n-1] = top)
  setActiveLayer: (layerId: string) => void;
  createLayer: (options?: { name?: string }) => string;
  deleteLayer: (layerId: string) => boolean;
  toggleLayerVisibility: (layerId: string) => void;
  setLayerVisibility: (layerId: string, visible: boolean) => void;
  renameLayer: (layerId: string, name: string) => void;
  reorderLayer: (fromIndex: number, toIndex: number) => void;
  moveLayerUp: (layerId: string) => void;
  moveLayerDown: (layerId: string) => void;
  duplicateLayer: (layerId: string) => string | null;
  mergeLayerDown: (layerId: string) => boolean;

  // Palette highlight & rare-block trim
  disableRareColorGroups: (
    maxCountExclusive: number,
  ) => { disabledCount: number; skippedLast: boolean };
  setHighlightedColorGroup: (colorGroupId: number | null) => void;

  // Modals & mobile drawers
  setReplaceConfirmModalOpen: (open: boolean) => void;
  setCropperModalOpen: (open: boolean) => void;
  setExportModalOpen: (open: boolean) => void;
  setMaterialsModalOpen: (open: boolean) => void;
  setPreview3dModalOpen: (open: boolean) => void;
  setMobilePanel: (panel: 'none' | 'palette' | 'settings') => void;
}

export type MapartStore = MapartStoreState & MapartStoreActions;
