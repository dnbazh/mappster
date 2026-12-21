import { create } from 'zustand';
import {
  COLOR_GROUP_BY_ID,
  DEFAULT_VERSION,
  MC_VERSIONS,
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../data/paletteLoader';
import { applyOverridesAndResolve } from '../engine/renderPipeline';
import {
  TONE_INDEX_TO_KEY,
  type BackgroundFillConfig,
  type ClipboardPatch,
  type MaterialCounts,
  type PalettePreset,
  type PaletteSortField,
  type PixelDelta,
  type PixelOverride,
  type RenderSettings,
  type SelectionRect,
  type SortDirection,
  type StaircaseMode,
  type ToneKey,
} from '../types/mapart';
import type { MapartStore, MapartStoreState, SourceImageState } from '../types/store';
import {
  createDefaultCollapsedSections,
  createDefaultExportPreferences,
  isBlockValidForColorGroup,
  loadLocalState,
  loadProjectFromIndexedDB,
  saveLocalState,
  saveProjectToIndexedDB,
  type PersistedImagePayload,
} from './persistence';

const MAP_TILE_SIZE = 128;
const MAX_MAP_DIMENSION = 16;
const MAX_CROP_ZOOM = 10;
const MAX_UNDO_HISTORY = 100;

/**
 * Build effective block map falling back from disabled `selectedBlocks[id]` to `rememberedBlocks[id]`.
 * Used for support-block counts and schematic export so manually edited / background pixels
 * retain the user's chosen block even when a color group is excluded from auto-dithering.
 */
export function buildEffectiveBlocks(
  selectedBlocks: Record<number, string | null>,
  rememberedBlocks: Record<number, string>,
): Record<number, string | null> {
  const out: Record<number, string | null> = {};
  for (const group of PALETTE_DATA.colorGroups) {
    out[group.id] = selectedBlocks[group.id] ?? rememberedBlocks[group.id] ?? null;
  }
  return out;
}

export function isStartupModalVisible(
  state: Pick<
    MapartStoreState,
    | 'projectHydrated'
    | 'sourceImage'
    | 'overrides'
    | 'startupDismissed'
    | 'cropperModalOpen'
    | 'exportModalOpen'
  >,
): boolean {
  return (
    state.projectHydrated &&
    state.sourceImage === null &&
    state.overrides.size === 0 &&
    !state.startupDismissed &&
    !state.cropperModalOpen &&
    !state.exportModalOpen
  );
}

/**
 * Tracks original compressed Blob/File for each decoded SourceImageState so
 * IndexedDB persistence stores compact image bytes without altering SourceImageState.
 */
const sourceImageBlobRegistry = new WeakMap<SourceImageState, Blob>();

export function createDefaultSettings(): RenderSettings {
  return {
    versionId: DEFAULT_VERSION.id,
    mapSizeX: 1,
    mapSizeY: 1,
    crop: {
      mode: 'FIT',
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
    },
    backgroundFill: { kind: 'transparent' },
    showGridOverlay: true,
    showChunkGrid: false,
    staircaseMode: 'VALLEY',
    moreStaircaseOptions: false,
    whereSupportBlocks: 'IMPORTANT',
    supportBlockId: 'cobblestone',
    betterColour: true,
    ditherMethod: 'FloydSteinberg',
    preprocessingEnabled: false,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    red: 100,
    green: 100,
    blue: 100,
    backgroundBlendMode: 'DITHERED',
  };
}

function clampToneForStaircase(tone: ToneKey, mode: StaircaseMode): ToneKey {
  switch (mode) {
    case 'OFF':
      return 'normal';
    case 'FULL_DARK':
      return 'dark';
    case 'FULL_LIGHT':
      return 'light';
    case 'CLASSIC':
    case 'VALLEY':
      return tone;
  }
}

function clampBackgroundFillTone(
  bg: BackgroundFillConfig,
  mode: StaircaseMode,
): BackgroundFillConfig {
  if (bg.kind === 'transparent') {
    return bg;
  }
  return {
    kind: 'palette',
    colorGroupId: bg.colorGroupId,
    tone: clampToneForStaircase(bg.tone, mode),
  };
}

function clampMapDim(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.max(1, Math.min(MAX_MAP_DIMENSION, Math.round(value)));
}

function clampRange(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

function createBlankAutoBuffers(mapSizeX: number, mapSizeY: number): {
  autoWidth: number;
  autoHeight: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
} {
  const autoWidth = mapSizeX * MAP_TILE_SIZE;
  const autoHeight = mapSizeY * MAP_TILE_SIZE;
  const totalPixels = autoWidth * autoHeight;
  const autoColorGroupIds = new Int16Array(totalPixels);
  autoColorGroupIds.fill(-1);
  const autoTones = new Uint8Array(totalPixels);
  autoTones.fill(1);
  return { autoWidth, autoHeight, autoColorGroupIds, autoTones };
}

function overridesEqual(
  a: PixelOverride | undefined,
  b: PixelOverride | undefined,
): boolean {
  if (a === undefined && b === undefined) {
    return true;
  }
  if (a === undefined || b === undefined) {
    return false;
  }
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'empty') {
    return true;
  }
  return b.kind === 'paint' && a.colorGroupId === b.colorGroupId && a.tone === b.tone;
}

function revokePreviewUrlIfBlob(url: string | undefined | null): void {
  if (
    url &&
    url.startsWith('blob:') &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke errors
    }
  }
}

function extractImageDataFromDrawable(
  source: CanvasImageSource,
  width: number,
  height: number,
): Uint8ClampedArray {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context');
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Failed to acquire 2D OffscreenCanvas context');
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  }
  throw new Error('Canvas API is unavailable in this environment');
}

function loadViaHtmlImage(previewUrl: string): Promise<{
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('HTMLImageElement is unavailable'));
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (width <= 0 || height <= 0) {
          reject(new Error('Decoded image has invalid dimensions'));
          return;
        }
        const rgba = extractImageDataFromDrawable(img, width, height);
        resolve({ width, height, rgba });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    img.onerror = () => reject(new Error('Failed to decode image file'));
    img.src = previewUrl;
  });
}

async function decodeBlobToSource(blob: Blob, name: string): Promise<SourceImageState> {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('URL.createObjectURL is unavailable in this environment');
  }
  const previewUrl = URL.createObjectURL(blob);
  try {
    let width = 0;
    let height = 0;
    let rgba: Uint8ClampedArray | null = null;

    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        try {
          width = bitmap.width;
          height = bitmap.height;
          if (width > 0 && height > 0) {
            rgba = extractImageDataFromDrawable(bitmap, width, height);
          }
        } finally {
          if (typeof bitmap.close === 'function') {
            bitmap.close();
          }
        }
      } catch {
        // Fallback to HTMLImageElement for SVG or unsupported bitmap cases
      }
    }

    if (!rgba) {
      const decoded = await loadViaHtmlImage(previewUrl);
      width = decoded.width;
      height = decoded.height;
      rgba = decoded.rgba;
    }

    if (width <= 0 || height <= 0 || !rgba) {
      throw new Error('Decoded image has invalid dimensions');
    }

    const result: SourceImageState = {
      name,
      width,
      height,
      previewUrl,
      rgba,
    };
    sourceImageBlobRegistry.set(result, blob);
    return result;
  } catch (err) {
    revokePreviewUrlIfBlob(previewUrl);
    throw err;
  }
}

/**
 * Decode an uploaded image File into a SourceImageState with raw RGBA pixels
 * and an object URL preview.
 */
export async function loadImageFileToSource(file: File): Promise<SourceImageState> {
  return decodeBlobToSource(file, file.name || 'image.png');
}

function rgbaBufferToSourceState(
  name: string,
  width: number,
  height: number,
  rgbaBuffer: ArrayBuffer,
): SourceImageState | null {
  const rgba = new Uint8ClampedArray(rgbaBuffer);
  if (rgba.length !== width * height * 4) {
    return null;
  }
  let previewUrl = '';
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const imageData = ctx.createImageData(width, height);
        imageData.data.set(rgba);
        ctx.putImageData(imageData, 0, 0);
        previewUrl = canvas.toDataURL('image/png');
      }
    } catch {
      previewUrl = '';
    }
  }
  return { name, width, height, previewUrl, rgba };
}

function computeResolved(params: {
  autoWidth: number;
  autoHeight: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  overrides: ReadonlyMap<number, PixelOverride>;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;
  settings: RenderSettings;
}): {
  resolvedColorGroupIds: Int16Array;
  resolvedTones: Uint8Array;
  resolvedRgba: Uint8ClampedArray;
  materialCounts: MaterialCounts;
} {
  const effectiveBlocks = buildEffectiveBlocks(
    params.selectedBlocks,
    params.rememberedBlocks,
  );
  const output = applyOverridesAndResolve({
    width: params.autoWidth,
    height: params.autoHeight,
    autoColorGroupIds: params.autoColorGroupIds,
    autoTones: params.autoTones,
    overrides: params.overrides,
    backgroundFill: params.settings.backgroundFill,
    selectedBlocks: effectiveBlocks,
    colorGroups: PALETTE_DATA.colorGroups,
    settings: params.settings,
  });

  return {
    resolvedColorGroupIds: output.colorGroupIds,
    resolvedTones: output.tones,
    resolvedRgba: output.rgba,
    materialCounts: output.counts,
  };
}

function clampSelectionToBounds(
  rect: SelectionRect | null,
  width: number,
  height: number,
): SelectionRect | null {
  if (!rect) {
    return null;
  }
  const x0 = Math.max(0, Math.min(width, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(height, Math.floor(rect.y)));
  const x1 = Math.max(0, Math.min(width, Math.floor(rect.x + rect.width)));
  const y1 = Math.max(0, Math.min(height, Math.floor(rect.y + rect.height)));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) {
    return null;
  }
  return { x: x0, y: y0, width: w, height: h };
}

function snapshotSelectionPatch(
  selection: SelectionRect,
  width: number,
  height: number,
  resolvedColorGroupIds: Int16Array,
  resolvedTones: Uint8Array,
): ClipboardPatch | null {
  const clamped = clampSelectionToBounds(selection, width, height);
  if (!clamped) {
    return null;
  }
  const pixels: Array<{ colorGroupId: number; tone: ToneKey } | null> = new Array(
    clamped.width * clamped.height,
  );
  let outIdx = 0;
  for (let dy = 0; dy < clamped.height; dy++) {
    const rowOffset = (clamped.y + dy) * width + clamped.x;
    for (let dx = 0; dx < clamped.width; dx++) {
      const idx = rowOffset + dx;
      const cg = resolvedColorGroupIds[idx];
      if (cg === -1 || !COLOR_GROUP_BY_ID.has(cg)) {
        pixels[outIdx++] = null;
      } else {
        const tone = TONE_INDEX_TO_KEY[resolvedTones[idx]] ?? 'normal';
        pixels[outIdx++] = { colorGroupId: cg, tone };
      }
    }
  }
  return {
    width: clamped.width,
    height: clamped.height,
    pixels,
  };
}

function buildClearSelectionChanges(
  selection: SelectionRect,
  width: number,
  height: number,
): Array<{ index: number; next: PixelOverride | undefined }> {
  const clamped = clampSelectionToBounds(selection, width, height);
  if (!clamped) {
    return [];
  }
  const changes: Array<{ index: number; next: PixelOverride | undefined }> = [];
  for (let dy = 0; dy < clamped.height; dy++) {
    const rowOffset = (clamped.y + dy) * width + clamped.x;
    for (let dx = 0; dx < clamped.width; dx++) {
      changes.push({ index: rowOffset + dx, next: { kind: 'empty' } });
    }
  }
  return changes;
}

function generateCustomPresetId(): string {
  return `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const initialSettings = createDefaultSettings();
const initialSelectedBlocks = buildDefaultSelectedBlocks();
const initialRememberedBlocks = buildRememberedBlocks();
const initialBuffers = createBlankAutoBuffers(initialSettings.mapSizeX, initialSettings.mapSizeY);
const initialOverrides = new Map<number, PixelOverride>();
const initialResolved = computeResolved({
  autoWidth: initialBuffers.autoWidth,
  autoHeight: initialBuffers.autoHeight,
  autoColorGroupIds: initialBuffers.autoColorGroupIds,
  autoTones: initialBuffers.autoTones,
  overrides: initialOverrides,
  selectedBlocks: initialSelectedBlocks,
  rememberedBlocks: initialRememberedBlocks,
  settings: initialSettings,
});
const firstColorGroupId = PALETTE_DATA.colorGroups[0]?.id ?? 1;

export const useMapartStore = create<MapartStore>((set, get) => ({
  // Appearance & i18n
  locale: 'ru',
  theme: 'dark',

  // Source image
  sourceImage: null,

  // Settings
  settings: initialSettings,

  // Palette selection
  selectedBlocks: initialSelectedBlocks,
  rememberedBlocks: initialRememberedBlocks,
  paletteSortField: 'color',
  paletteSortDirection: 'asc',
  paletteSearch: '',
  countDisplayMode: 'items',
  customPresets: [],

  // Persisted UI panel & export preferences
  collapsedSettingsSections: createDefaultCollapsedSections(),
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  exportPreferences: createDefaultExportPreferences(),

  // Render worker output
  autoWidth: initialBuffers.autoWidth,
  autoHeight: initialBuffers.autoHeight,
  autoColorGroupIds: initialBuffers.autoColorGroupIds,
  autoTones: initialBuffers.autoTones,
  renderProgress: 0,
  isRendering: false,
  lastRenderMs: 0,
  renderError: null,

  // Manual override layer + undo/redo
  overrides: initialOverrides,
  undoStack: [],
  redoStack: [],

  // Resolved output
  resolvedColorGroupIds: initialResolved.resolvedColorGroupIds,
  resolvedTones: initialResolved.resolvedTones,
  resolvedRgba: initialResolved.resolvedRgba,
  materialCounts: initialResolved.materialCounts,

  // Canvas editing tools
  activeTool: 'pencil',
  activeColor: {
    colorGroupId: firstColorGroupId,
    tone: clampToneForStaircase('normal', initialSettings.staircaseMode),
  },
  brushSize: 1,
  selection: null,
  clipboard: null,
  floatingPaste: null,

  // Modals & responsive panels
  projectHydrated: false,
  startupDismissed: false,
  replaceConfirmModalOpen: false,
  cropperModalOpen: false,
  exportModalOpen: false,
  mobilePanel: 'none',

  // === Actions ===

  setLocale: (locale) => set({ locale }),

  setTheme: (theme) => set({ theme }),

  setSourceImage: (image, openCropper = false) =>
    set((state) => {
      if (state.sourceImage && state.sourceImage.previewUrl !== image?.previewUrl) {
        revokePreviewUrlIfBlob(state.sourceImage.previewUrl);
      }
      if (image === null) {
        const blank = createBlankAutoBuffers(state.settings.mapSizeX, state.settings.mapSizeY);
        const resolved = computeResolved({
          ...blank,
          overrides: state.overrides,
          selectedBlocks: state.selectedBlocks,
          rememberedBlocks: state.rememberedBlocks,
          settings: state.settings,
        });
        return {
          sourceImage: null,
          ...blank,
          isRendering: false,
          renderProgress: 0,
          renderError: null,
          ...resolved,
          cropperModalOpen: openCropper ? true : state.cropperModalOpen,
        };
      }
      const emptyOverrides = new Map<number, PixelOverride>();
      const resolved =
        state.overrides.size > 0
          ? computeResolved({
              autoWidth: state.autoWidth,
              autoHeight: state.autoHeight,
              autoColorGroupIds: state.autoColorGroupIds,
              autoTones: state.autoTones,
              overrides: emptyOverrides,
              selectedBlocks: state.selectedBlocks,
              rememberedBlocks: state.rememberedBlocks,
              settings: state.settings,
            })
          : null;
      return {
        sourceImage: image,
        startupDismissed: true,
        renderError: null,
        overrides: emptyOverrides,
        undoStack: [],
        redoStack: [],
        selection: null,
        floatingPaste: null,
        ...(resolved ?? {}),
        cropperModalOpen: openCropper ? true : state.cropperModalOpen,
      };
    }),

  updateSettings: (partial) =>
    set((state) => {
      const nextMapSizeX =
        partial.mapSizeX !== undefined ? clampMapDim(partial.mapSizeX) : state.settings.mapSizeX;
      const nextMapSizeY =
        partial.mapSizeY !== undefined ? clampMapDim(partial.mapSizeY) : state.settings.mapSizeY;
      const rawStaircaseMode = partial.staircaseMode ?? state.settings.staircaseMode;
      const isExtraStaircaseMode =
        rawStaircaseMode === 'FULL_DARK' || rawStaircaseMode === 'FULL_LIGHT';
      const nextStaircaseMode: StaircaseMode =
        partial.moreStaircaseOptions === false && isExtraStaircaseMode
          ? 'VALLEY'
          : rawStaircaseMode;

      const rawBg = partial.backgroundFill ?? state.settings.backgroundFill;
      const nextBg = clampBackgroundFillTone(rawBg, nextStaircaseMode);

      const nextCrop = partial.crop
        ? {
            mode: partial.crop.mode,
            zoom: clampRange(partial.crop.zoom, 1, MAX_CROP_ZOOM),
            offsetX: clampRange(partial.crop.offsetX, -1, 1),
            offsetY: clampRange(partial.crop.offsetY, -1, 1),
          }
        : state.settings.crop;

      const nextSettings: RenderSettings = {
        ...state.settings,
        ...partial,
        mapSizeX: nextMapSizeX,
        mapSizeY: nextMapSizeY,
        crop: nextCrop,
        backgroundFill: nextBg,
        staircaseMode: nextStaircaseMode,
        brightness:
          partial.brightness !== undefined
            ? clampRange(partial.brightness, 0, 200)
            : state.settings.brightness,
        contrast:
          partial.contrast !== undefined
            ? clampRange(partial.contrast, 0, 200)
            : state.settings.contrast,
        saturation:
          partial.saturation !== undefined
            ? clampRange(partial.saturation, 0, 200)
            : state.settings.saturation,
        red:
          partial.red !== undefined
            ? clampRange(partial.red, 0, 200)
            : state.settings.red,
        green:
          partial.green !== undefined
            ? clampRange(partial.green, 0, 200)
            : state.settings.green,
        blue:
          partial.blue !== undefined
            ? clampRange(partial.blue, 0, 200)
            : state.settings.blue,
      };

      const nextActiveColor =
        nextStaircaseMode !== state.settings.staircaseMode
          ? {
              colorGroupId: state.activeColor.colorGroupId,
              tone: clampToneForStaircase(state.activeColor.tone, nextStaircaseMode),
            }
          : state.activeColor;

      const dimensionsChanged =
        nextMapSizeX !== state.settings.mapSizeX || nextMapSizeY !== state.settings.mapSizeY;

      const autoBuffers = dimensionsChanged
        ? createBlankAutoBuffers(nextMapSizeX, nextMapSizeY)
        : {
            autoWidth: state.autoWidth,
            autoHeight: state.autoHeight,
            autoColorGroupIds: state.autoColorGroupIds,
            autoTones: state.autoTones,
          };

      const nextOverrides = dimensionsChanged ? new Map<number, PixelOverride>() : state.overrides;

      const needsRecompute =
        dimensionsChanged ||
        partial.backgroundFill !== undefined ||
        partial.staircaseMode !== undefined ||
        nextStaircaseMode !== state.settings.staircaseMode ||
        partial.whereSupportBlocks !== undefined ||
        partial.supportBlockId !== undefined;

      const resolved = needsRecompute
        ? computeResolved({
            ...autoBuffers,
            overrides: nextOverrides,
            selectedBlocks: state.selectedBlocks,
            rememberedBlocks: state.rememberedBlocks,
            settings: nextSettings,
          })
        : {
            resolvedColorGroupIds: state.resolvedColorGroupIds,
            resolvedTones: state.resolvedTones,
            resolvedRgba: state.resolvedRgba,
            materialCounts: state.materialCounts,
          };

      return {
        settings: nextSettings,
        activeColor: nextActiveColor,
        ...autoBuffers,
        overrides: nextOverrides,
        undoStack: dimensionsChanged ? [] : state.undoStack,
        redoStack: dimensionsChanged ? [] : state.redoStack,
        selection: dimensionsChanged ? null : state.selection,
        floatingPaste: dimensionsChanged ? null : state.floatingPaste,
        ...resolved,
      };
    }),

  applyCropperConfig: ({ mapSizeX, mapSizeY, crop, backgroundFill, clearOverrides, versionId }) =>
    set((state) => {
      const nextMapSizeX = clampMapDim(mapSizeX);
      const nextMapSizeY = clampMapDim(mapSizeY);
      const dimensionsChanged =
        nextMapSizeX !== state.settings.mapSizeX || nextMapSizeY !== state.settings.mapSizeY;
      const shouldClearOverrides = dimensionsChanged || clearOverrides;
      const validVersionId =
        versionId && MC_VERSIONS.some((v) => v.id === versionId)
          ? versionId
          : state.settings.versionId;

      const nextSettings: RenderSettings = {
        ...state.settings,
        versionId: validVersionId,
        mapSizeX: nextMapSizeX,
        mapSizeY: nextMapSizeY,
        crop: {
          mode: crop.mode,
          zoom: clampRange(crop.zoom, 1, MAX_CROP_ZOOM),
          offsetX: clampRange(crop.offsetX, -1, 1),
          offsetY: clampRange(crop.offsetY, -1, 1),
        },
        backgroundFill: clampBackgroundFillTone(backgroundFill, state.settings.staircaseMode),
      };

      const autoBuffers = dimensionsChanged
        ? createBlankAutoBuffers(nextMapSizeX, nextMapSizeY)
        : {
            autoWidth: state.autoWidth,
            autoHeight: state.autoHeight,
            autoColorGroupIds: state.autoColorGroupIds,
            autoTones: state.autoTones,
          };

      const nextOverrides = shouldClearOverrides
        ? new Map<number, PixelOverride>()
        : state.overrides;

      const resolved = computeResolved({
        ...autoBuffers,
        overrides: nextOverrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: nextSettings,
      });

      return {
        settings: nextSettings,
        ...autoBuffers,
        overrides: nextOverrides,
        undoStack: shouldClearOverrides ? [] : state.undoStack,
        redoStack: shouldClearOverrides ? [] : state.redoStack,
        selection: shouldClearOverrides ? null : state.selection,
        floatingPaste: shouldClearOverrides ? null : state.floatingPaste,
        cropperModalOpen: false,
        ...resolved,
      };
    }),

  toggleColorGroup: (colorGroupId) =>
    set((state) => {
      const group = COLOR_GROUP_BY_ID.get(colorGroupId);
      if (!group) {
        return state;
      }
      const current = state.selectedBlocks[colorGroupId];
      const nextSelected = { ...state.selectedBlocks };
      const nextRemembered = { ...state.rememberedBlocks };

      if (current) {
        nextRemembered[colorGroupId] = current;
        nextSelected[colorGroupId] = null;
      } else {
        const restored = nextRemembered[colorGroupId] ?? group.blocks[0]?.id ?? null;
        nextSelected[colorGroupId] = restored;
        if (restored) {
          nextRemembered[colorGroupId] = restored;
        }
      }

      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: state.overrides,
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        settings: state.settings,
      });

      return {
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        ...resolved,
      };
    }),

  setBlockForColorGroup: (colorGroupId, blockId) =>
    set((state) => {
      if (!isBlockValidForColorGroup(colorGroupId, blockId)) {
        return state;
      }
      const nextSelected = {
        ...state.selectedBlocks,
        [colorGroupId]: blockId,
      };
      const nextRemembered = {
        ...state.rememberedBlocks,
        [colorGroupId]: blockId,
      };
      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: state.overrides,
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        settings: state.settings,
      });
      return {
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        ...resolved,
      };
    }),

  enableAllColorGroups: () =>
    set((state) => {
      const nextSelected: Record<number, string | null> = {};
      const nextRemembered = { ...state.rememberedBlocks };
      for (const group of PALETTE_DATA.colorGroups) {
        const blockId = nextRemembered[group.id] ?? group.blocks[0]?.id ?? null;
        nextSelected[group.id] = blockId;
        if (blockId) {
          nextRemembered[group.id] = blockId;
        }
      }
      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: state.overrides,
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        settings: state.settings,
      });
      return {
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        ...resolved,
      };
    }),

  disableAllColorGroups: () =>
    set((state) => {
      const nextSelected: Record<number, string | null> = {};
      const nextRemembered = { ...state.rememberedBlocks };
      for (const group of PALETTE_DATA.colorGroups) {
        const current = state.selectedBlocks[group.id];
        if (current) {
          nextRemembered[group.id] = current;
        }
        nextSelected[group.id] = null;
      }
      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: state.overrides,
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        settings: state.settings,
      });
      return {
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        ...resolved,
      };
    }),

  setPaletteSort: (field: PaletteSortField, direction?: SortDirection) =>
    set((state) => {
      let nextDirection: SortDirection;
      if (direction !== undefined) {
        nextDirection = direction;
      } else if (state.paletteSortField === field) {
        nextDirection = state.paletteSortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        nextDirection = field === 'count' ? 'desc' : 'asc';
      }
      return {
        paletteSortField: field,
        paletteSortDirection: nextDirection,
      };
    }),

  setPaletteSearch: (query) => set({ paletteSearch: query }),

  setCountDisplayMode: (mode) => set({ countDisplayMode: mode }),

  toggleSettingsSection: (sectionId) =>
    set((state) => ({
      collapsedSettingsSections: {
        ...state.collapsedSettingsSections,
        [sectionId]: !state.collapsedSettingsSections[sectionId],
      },
    })),

  setSettingsSectionCollapsed: (sectionId, collapsed) =>
    set((state) => ({
      collapsedSettingsSections: {
        ...state.collapsedSettingsSections,
        [sectionId]: collapsed,
      },
    })),

  setLeftSidebarOpen: (open) => set({ leftSidebarOpen: open }),

  setRightSidebarOpen: (open) => set({ rightSidebarOpen: open }),

  updateExportPreferences: (partial) =>
    set((state) => ({
      exportPreferences: {
        ...state.exportPreferences,
        ...partial,
        author:
          partial.author !== undefined
            ? partial.author.slice(0, 64)
            : state.exportPreferences.author,
      },
    })),

  applyPreset: (preset) =>
    set((state) => {
      const nextSelected: Record<number, string | null> = {};
      const nextRemembered = { ...state.rememberedBlocks };
      for (const group of PALETTE_DATA.colorGroups) {
        const candidate = preset.blocks[group.id];
        if (typeof candidate === 'string' && isBlockValidForColorGroup(group.id, candidate)) {
          nextSelected[group.id] = candidate;
          nextRemembered[group.id] = candidate;
        } else {
          nextSelected[group.id] = null;
        }
      }
      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: state.overrides,
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        settings: state.settings,
      });
      return {
        selectedBlocks: nextSelected,
        rememberedBlocks: nextRemembered,
        ...resolved,
      };
    }),

  saveCustomPreset: (name) => {
    const trimmed = name.trim().slice(0, 100) || 'Custom Preset';
    const state = get();
    const blocks: Record<number, string | null> = {};
    for (const group of PALETTE_DATA.colorGroups) {
      blocks[group.id] = state.selectedBlocks[group.id] ?? null;
    }
    const preset: PalettePreset = {
      id: generateCustomPresetId(),
      name: trimmed,
      builtIn: false,
      blocks,
    };
    set((prev) => ({ customPresets: [...prev.customPresets, preset] }));
    return preset;
  },

  deleteCustomPreset: (presetId) =>
    set((state) => ({
      customPresets: state.customPresets.filter((p) => p.id !== presetId),
    })),

  importCustomPresetJson: (rawJson) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { ok: false, error: 'Invalid JSON syntax' };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: 'Preset JSON must be an object' };
    }
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.name !== 'string' || !obj.name.trim()) {
      return { ok: false, error: 'Preset must include a non-empty "name" string' };
    }
    if (typeof obj.blocks !== 'object' || obj.blocks === null || Array.isArray(obj.blocks)) {
      return { ok: false, error: 'Preset must include a "blocks" map' };
    }

    const rawBlocks = obj.blocks as Record<string, unknown>;
    const entries = Object.entries(rawBlocks);
    if (entries.length === 0) {
      return { ok: false, error: 'Preset "blocks" map cannot be empty' };
    }

    const validatedBlocks: Record<number, string | null> = {};
    for (const group of PALETTE_DATA.colorGroups) {
      validatedBlocks[group.id] = null;
    }

    for (const [rawKey, rawVal] of entries) {
      const groupId = Number(rawKey);
      if (!Number.isInteger(groupId) || !COLOR_GROUP_BY_ID.has(groupId)) {
        return { ok: false, error: `Unknown color group ID: ${rawKey}` };
      }
      if (rawVal === null) {
        validatedBlocks[groupId] = null;
      } else if (typeof rawVal === 'string') {
        if (!isBlockValidForColorGroup(groupId, rawVal)) {
          return {
            ok: false,
            error: `Invalid block "${rawVal}" for color group ${groupId}`,
          };
        }
        validatedBlocks[groupId] = rawVal;
      } else {
        return {
          ok: false,
          error: `Block value for color group ${groupId} must be a string or null`,
        };
      }
    }

    const preset: PalettePreset = {
      id: generateCustomPresetId(),
      name: obj.name.trim().slice(0, 100),
      builtIn: false,
      blocks: validatedBlocks,
    };

    set((state) => ({ customPresets: [...state.customPresets, preset] }));
    return { ok: true };
  },

  exportCurrentPresetJson: (name) => {
    const state = get();
    const blocks: Record<number, string | null> = {};
    for (const group of PALETTE_DATA.colorGroups) {
      blocks[group.id] = state.selectedBlocks[group.id] ?? null;
    }
    return JSON.stringify(
      {
        version: 1,
        name: name.trim().slice(0, 100) || 'Custom Preset',
        blocks,
      },
      null,
      2,
    );
  },

  // Render worker hooks
  setRenderStarted: () => set({ isRendering: true, renderProgress: 0, renderError: null }),

  setRenderProgress: (progress) =>
    set({ renderProgress: clampRange(progress, 0, 1) }),

  setRenderError: (error) => set({ renderError: error, isRendering: false }),

  applyAutoRenderResult: (width, height, autoColorGroupIds, autoTones, durationMs) =>
    set((state) => {
      const expectedWidth = state.settings.mapSizeX * MAP_TILE_SIZE;
      const expectedHeight = state.settings.mapSizeY * MAP_TILE_SIZE;
      const expectedLen = expectedWidth * expectedHeight;
      if (
        width !== expectedWidth ||
        height !== expectedHeight ||
        autoColorGroupIds.length !== expectedLen ||
        autoTones.length !== expectedLen
      ) {
        return state;
      }
      const resolved = computeResolved({
        autoWidth: width,
        autoHeight: height,
        autoColorGroupIds,
        autoTones,
        overrides: state.overrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: state.settings,
      });
      return {
        autoWidth: width,
        autoHeight: height,
        autoColorGroupIds,
        autoTones,
        isRendering: false,
        renderProgress: 1,
        lastRenderMs: durationMs,
        renderError: null,
        ...resolved,
      };
    }),

  recomputeResolved: () =>
    set((state) =>
      computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: state.overrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: state.settings,
      }),
    ),

  // Tools, Painting, Undo/Redo, Selection & Clipboard
  setActiveTool: (tool) => set({ activeTool: tool }),

  setActiveColor: (colorGroupId, tone) =>
    set((state) => {
      if (!COLOR_GROUP_BY_ID.has(colorGroupId)) {
        return state;
      }
      return {
        activeColor: {
          colorGroupId,
          tone: clampToneForStaircase(tone, state.settings.staircaseMode),
        },
      };
    }),

  setBrushSize: (size) =>
    set({ brushSize: Math.max(1, Math.min(32, Math.round(size))) }),

  commitPixelStroke: (changes) =>
    set((state) => {
      if (changes.length === 0) {
        return state;
      }
      const maxIndex = state.autoWidth * state.autoHeight;
      const collapsed = new Map<number, PixelOverride | undefined>();
      for (const change of changes) {
        if (
          Number.isInteger(change.index) &&
          change.index >= 0 &&
          change.index < maxIndex
        ) {
          collapsed.set(change.index, change.next);
        }
      }

      const deltas: PixelDelta[] = [];
      for (const [index, next] of collapsed) {
        const prev = state.overrides.get(index);
        if (!overridesEqual(prev, next)) {
          deltas.push({ index, prev, next });
        }
      }

      if (deltas.length === 0) {
        return state;
      }

      const nextOverrides = new Map(state.overrides);
      for (const delta of deltas) {
        if (delta.next === undefined) {
          nextOverrides.delete(delta.index);
        } else {
          nextOverrides.set(delta.index, delta.next);
        }
      }

      const nextUndoStack = [...state.undoStack, deltas];
      const trimmedUndoStack =
        nextUndoStack.length > MAX_UNDO_HISTORY
          ? nextUndoStack.slice(nextUndoStack.length - MAX_UNDO_HISTORY)
          : nextUndoStack;

      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: nextOverrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: state.settings,
      });

      return {
        overrides: nextOverrides,
        startupDismissed: true,
        undoStack: trimmedUndoStack,
        redoStack: [],
        ...resolved,
      };
    }),

  undo: () =>
    set((state) => {
      if (state.undoStack.length === 0) {
        return state;
      }
      const deltas = state.undoStack[state.undoStack.length - 1];
      const nextUndoStack = state.undoStack.slice(0, -1);
      const nextOverrides = new Map(state.overrides);

      for (const delta of deltas) {
        if (delta.prev === undefined) {
          nextOverrides.delete(delta.index);
        } else {
          nextOverrides.set(delta.index, delta.prev);
        }
      }

      const nextRedoStack = [...state.redoStack, deltas];
      const trimmedRedoStack =
        nextRedoStack.length > MAX_UNDO_HISTORY
          ? nextRedoStack.slice(nextRedoStack.length - MAX_UNDO_HISTORY)
          : nextRedoStack;

      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: nextOverrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: state.settings,
      });

      return {
        overrides: nextOverrides,
        undoStack: nextUndoStack,
        redoStack: trimmedRedoStack,
        ...resolved,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.redoStack.length === 0) {
        return state;
      }
      const deltas = state.redoStack[state.redoStack.length - 1];
      const nextRedoStack = state.redoStack.slice(0, -1);
      const nextOverrides = new Map(state.overrides);

      for (const delta of deltas) {
        if (delta.next === undefined) {
          nextOverrides.delete(delta.index);
        } else {
          nextOverrides.set(delta.index, delta.next);
        }
      }

      const nextUndoStack = [...state.undoStack, deltas];
      const trimmedUndoStack =
        nextUndoStack.length > MAX_UNDO_HISTORY
          ? nextUndoStack.slice(nextUndoStack.length - MAX_UNDO_HISTORY)
          : nextUndoStack;

      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: nextOverrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: state.settings,
      });

      return {
        overrides: nextOverrides,
        undoStack: trimmedUndoStack,
        redoStack: nextRedoStack,
        ...resolved,
      };
    }),

  resetManualOverrides: () =>
    set((state) => {
      if (
        state.overrides.size === 0 &&
        state.undoStack.length === 0 &&
        state.redoStack.length === 0 &&
        state.floatingPaste === null
      ) {
        return state;
      }
      const emptyOverrides = new Map<number, PixelOverride>();
      const resolved = computeResolved({
        autoWidth: state.autoWidth,
        autoHeight: state.autoHeight,
        autoColorGroupIds: state.autoColorGroupIds,
        autoTones: state.autoTones,
        overrides: emptyOverrides,
        selectedBlocks: state.selectedBlocks,
        rememberedBlocks: state.rememberedBlocks,
        settings: state.settings,
      });
      return {
        overrides: emptyOverrides,
        undoStack: [],
        redoStack: [],
        floatingPaste: null,
        ...resolved,
      };
    }),

  setSelection: (rect) =>
    set((state) => ({
      selection: clampSelectionToBounds(rect, state.autoWidth, state.autoHeight),
    })),

  deleteSelection: () => {
    const state = get();
    if (!state.selection) {
      return;
    }
    const changes = buildClearSelectionChanges(
      state.selection,
      state.autoWidth,
      state.autoHeight,
    );
    if (changes.length > 0) {
      state.commitPixelStroke(changes);
    }
  },

  cutSelection: () => {
    const state = get();
    if (!state.selection) {
      return;
    }
    const patch = snapshotSelectionPatch(
      state.selection,
      state.autoWidth,
      state.autoHeight,
      state.resolvedColorGroupIds,
      state.resolvedTones,
    );
    if (patch) {
      set({ clipboard: patch });
    }
    const changes = buildClearSelectionChanges(
      state.selection,
      state.autoWidth,
      state.autoHeight,
    );
    if (changes.length > 0) {
      get().commitPixelStroke(changes);
    }
  },

  copySelection: () => {
    const state = get();
    if (!state.selection) {
      return;
    }
    const patch = snapshotSelectionPatch(
      state.selection,
      state.autoWidth,
      state.autoHeight,
      state.resolvedColorGroupIds,
      state.resolvedTones,
    );
    if (patch) {
      set({ clipboard: patch });
    }
  },

  startPaste: () =>
    set((state) => {
      if (!state.clipboard) {
        return state;
      }
      const x = state.selection
        ? state.selection.x
        : Math.max(0, Math.floor((state.autoWidth - state.clipboard.width) / 2));
      const y = state.selection
        ? state.selection.y
        : Math.max(0, Math.floor((state.autoHeight - state.clipboard.height) / 2));
      return {
        floatingPaste: {
          patch: state.clipboard,
          x,
          y,
        },
      };
    }),

  moveFloatingPaste: (x, y) =>
    set((state) => {
      if (!state.floatingPaste) {
        return state;
      }
      return {
        floatingPaste: {
          ...state.floatingPaste,
          x: Math.round(x),
          y: Math.round(y),
        },
      };
    }),

  commitFloatingPaste: () => {
    const state = get();
    if (!state.floatingPaste) {
      return;
    }
    const { patch, x, y } = state.floatingPaste;
    const changes: Array<{ index: number; next: PixelOverride | undefined }> = [];
    for (let dy = 0; dy < patch.height; dy++) {
      const ty = y + dy;
      if (ty < 0 || ty >= state.autoHeight) {
        continue;
      }
      for (let dx = 0; dx < patch.width; dx++) {
        const tx = x + dx;
        if (tx < 0 || tx >= state.autoWidth) {
          continue;
        }
        const pixel = patch.pixels[dy * patch.width + dx];
        if (pixel === null) {
          continue;
        }
        if (!COLOR_GROUP_BY_ID.has(pixel.colorGroupId)) {
          continue;
        }
        changes.push({
          index: ty * state.autoWidth + tx,
          next: {
            kind: 'paint',
            colorGroupId: pixel.colorGroupId,
            tone: clampToneForStaircase(pixel.tone, state.settings.staircaseMode),
          },
        });
      }
    }
    if (changes.length > 0) {
      state.commitPixelStroke(changes);
    }
    set({ floatingPaste: null });
  },

  cancelFloatingPaste: () => set({ floatingPaste: null }),

  pickColorAtPixel: (x, y) => {
    const state = get();
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= state.autoWidth || iy < 0 || iy >= state.autoHeight) {
      return false;
    }
    const idx = iy * state.autoWidth + ix;
    const colorGroupId = state.resolvedColorGroupIds[idx];
    if (colorGroupId === -1 || !COLOR_GROUP_BY_ID.has(colorGroupId)) {
      return false;
    }
    const rawTone = TONE_INDEX_TO_KEY[state.resolvedTones[idx]] ?? 'normal';
    const tone = clampToneForStaircase(rawTone, state.settings.staircaseMode);
    set({ activeColor: { colorGroupId, tone } });
    return true;
  },

  // Modals & mobile drawers
  dismissStartupModal: () => set({ startupDismissed: true }),
  setReplaceConfirmModalOpen: (open) => set({ replaceConfirmModalOpen: open }),
  setCropperModalOpen: (open) => set({ cropperModalOpen: open }),
  setExportModalOpen: (open) => set({ exportModalOpen: open }),
  setMobilePanel: (panel) => set({ mobilePanel: panel }),
}));

let persistenceInitialized = false;

function buildPersistedImagePayload(sourceImage: SourceImageState | null): PersistedImagePayload | null {
  if (!sourceImage) {
    return null;
  }
  const blob = sourceImageBlobRegistry.get(sourceImage);
  if (blob) {
    return {
      name: sourceImage.name,
      width: sourceImage.width,
      height: sourceImage.height,
      blob,
    };
  }
  const copy = new Uint8ClampedArray(sourceImage.rgba);
  return {
    name: sourceImage.name,
    width: sourceImage.width,
    height: sourceImage.height,
    rgba: copy.buffer,
  };
}

let persistenceCleanup: (() => void) | null = null;

/**
 * Resets persistence subscription and timers (primarily for isolated unit tests).
 */
export function resetStorePersistenceForTests(): void {
  if (persistenceCleanup) {
    persistenceCleanup();
    persistenceCleanup = null;
  }
  persistenceInitialized = false;
}

/**
 * Hydrate persisted settings (localStorage) and last project/image/overrides (IndexedDB),
 * then attach debounced auto-save subscriptions. Idempotent across React StrictMode mounts.
 */
export async function initializeStorePersistence(): Promise<void> {
  if (persistenceInitialized) {
    return;
  }
  persistenceInitialized = true;

  const defaults = createDefaultSettings();
  const defaultSelected = buildDefaultSelectedBlocks();
  const defaultRemembered = buildRememberedBlocks();
  const savedLocal = loadLocalState(defaults, defaultSelected, defaultRemembered);

  useMapartStore.setState((state) => {
    const nextLocale = savedLocal?.locale ?? state.locale;
    const nextTheme = savedLocal?.theme ?? state.theme;
    const rawSettings = savedLocal?.settings ?? state.settings;
    const nextSettings: RenderSettings = {
      ...rawSettings,
      backgroundFill: clampBackgroundFillTone(rawSettings.backgroundFill, rawSettings.staircaseMode),
    };
    const nextSelected = savedLocal?.selectedBlocks ?? state.selectedBlocks;
    const nextRemembered = savedLocal?.rememberedBlocks ?? state.rememberedBlocks;
    const nextCustomPresets = savedLocal?.customPresets ?? state.customPresets;
    const nextSortField = savedLocal?.paletteSortField ?? state.paletteSortField;
    const nextSortDir = savedLocal?.paletteSortDirection ?? state.paletteSortDirection;
    const nextCountMode = savedLocal?.countDisplayMode ?? state.countDisplayMode;
    const nextCollapsedSections =
      savedLocal?.collapsedSettingsSections ?? state.collapsedSettingsSections;
    const nextLeftOpen = savedLocal?.leftSidebarOpen ?? state.leftSidebarOpen;
    const nextRightOpen = savedLocal?.rightSidebarOpen ?? state.rightSidebarOpen;
    const nextExportPrefs = savedLocal?.exportPreferences ?? state.exportPreferences;
    const nextActiveColor = {
      colorGroupId: state.activeColor.colorGroupId,
      tone: clampToneForStaircase(state.activeColor.tone, nextSettings.staircaseMode),
    };

    const dimsChanged =
      nextSettings.mapSizeX * MAP_TILE_SIZE !== state.autoWidth ||
      nextSettings.mapSizeY * MAP_TILE_SIZE !== state.autoHeight;
    const buffers = dimsChanged
      ? createBlankAutoBuffers(nextSettings.mapSizeX, nextSettings.mapSizeY)
      : {
          autoWidth: state.autoWidth,
          autoHeight: state.autoHeight,
          autoColorGroupIds: state.autoColorGroupIds,
          autoTones: state.autoTones,
        };

    const resolved = computeResolved({
      ...buffers,
      overrides: state.overrides,
      selectedBlocks: nextSelected,
      rememberedBlocks: nextRemembered,
      settings: nextSettings,
    });

    return {
      locale: nextLocale,
      theme: nextTheme,
      settings: nextSettings,
      selectedBlocks: nextSelected,
      rememberedBlocks: nextRemembered,
      customPresets: nextCustomPresets,
      paletteSortField: nextSortField,
      paletteSortDirection: nextSortDir,
      countDisplayMode: nextCountMode,
      collapsedSettingsSections: nextCollapsedSections,
      leftSidebarOpen: nextLeftOpen,
      rightSidebarOpen: nextRightOpen,
      exportPreferences: nextExportPrefs,
      activeColor: nextActiveColor,
      ...buffers,
      ...resolved,
    };
  });

  // Register subscription + lifecycle flush BEFORE async IndexedDB load so early user
  // interactions during IDB read / image decode are never lost.
  let localTimer: ReturnType<typeof setTimeout> | null = null;
  let idbTimer: ReturnType<typeof setTimeout> | null = null;
  let isApplyingIdbHydration = false;

  const flushLocalState = () => {
    if (localTimer !== null) {
      clearTimeout(localTimer);
      localTimer = null;
    }
    const current = useMapartStore.getState();
    saveLocalState({
      locale: current.locale,
      theme: current.theme,
      settings: current.settings,
      selectedBlocks: current.selectedBlocks,
      rememberedBlocks: current.rememberedBlocks,
      customPresets: current.customPresets,
      paletteSortField: current.paletteSortField,
      paletteSortDirection: current.paletteSortDirection,
      countDisplayMode: current.countDisplayMode,
      collapsedSettingsSections: current.collapsedSettingsSections,
      leftSidebarOpen: current.leftSidebarOpen,
      rightSidebarOpen: current.rightSidebarOpen,
      exportPreferences: current.exportPreferences,
    });
  };

  const handlePageHide = () => {
    if (localTimer !== null) {
      flushLocalState();
    }
  };

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && localTimer !== null) {
      flushLocalState();
    }
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', handlePageHide);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  const unsubscribe = useMapartStore.subscribe((state, prev) => {
    const localChanged =
      state.locale !== prev.locale ||
      state.theme !== prev.theme ||
      state.settings !== prev.settings ||
      state.selectedBlocks !== prev.selectedBlocks ||
      state.rememberedBlocks !== prev.rememberedBlocks ||
      state.customPresets !== prev.customPresets ||
      state.paletteSortField !== prev.paletteSortField ||
      state.paletteSortDirection !== prev.paletteSortDirection ||
      state.countDisplayMode !== prev.countDisplayMode ||
      state.collapsedSettingsSections !== prev.collapsedSettingsSections ||
      state.leftSidebarOpen !== prev.leftSidebarOpen ||
      state.rightSidebarOpen !== prev.rightSidebarOpen ||
      state.exportPreferences !== prev.exportPreferences;

    if (localChanged) {
      if (localTimer !== null) {
        clearTimeout(localTimer);
      }
      localTimer = setTimeout(flushLocalState, 120);
    }

    const projectChanged =
      !isApplyingIdbHydration &&
      (state.sourceImage !== prev.sourceImage || state.overrides !== prev.overrides);

    if (projectChanged) {
      if (idbTimer !== null) {
        clearTimeout(idbTimer);
      }
      idbTimer = setTimeout(() => {
        idbTimer = null;
        const current = useMapartStore.getState();
        void saveProjectToIndexedDB({
          image: buildPersistedImagePayload(current.sourceImage),
          overrides: Array.from(current.overrides.entries()),
        });
      }, 500);
    }
  });

  persistenceCleanup = () => {
    unsubscribe();
    if (localTimer !== null) {
      clearTimeout(localTimer);
      localTimer = null;
    }
    if (idbTimer !== null) {
      clearTimeout(idbTimer);
      idbTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', handlePageHide);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };

  // Track references before async IndexedDB read so user actions win over stale hydration
  const sourceBeforeIdb = useMapartStore.getState().sourceImage;
  const overridesBeforeIdb = useMapartStore.getState().overrides;

  try {
    const savedProject = await loadProjectFromIndexedDB();
    if (savedProject) {
      let restoredImage: SourceImageState | null = null;
      if (savedProject.image) {
        try {
          if (savedProject.image.blob) {
            restoredImage = await decodeBlobToSource(
              savedProject.image.blob,
              savedProject.image.name,
            );
          } else if (savedProject.image.rgba) {
            restoredImage = rgbaBufferToSourceState(
              savedProject.image.name,
              savedProject.image.width,
              savedProject.image.height,
              savedProject.image.rgba,
            );
          }
        } catch {
          restoredImage = null;
        }
      }

      isApplyingIdbHydration = true;
      try {
        useMapartStore.setState((state) => {
          const canRestoreImage = state.sourceImage === sourceBeforeIdb && restoredImage !== null;
          const canRestoreOverrides =
            state.overrides === overridesBeforeIdb && savedProject.overrides.length > 0;

          if (!canRestoreImage && !canRestoreOverrides) {
            if (restoredImage) {
              revokePreviewUrlIfBlob(restoredImage.previewUrl);
            }
            return state;
          }

          const maxIndex = state.autoWidth * state.autoHeight;
          let nextOverrides = state.overrides;
          if (canRestoreOverrides) {
            nextOverrides = new Map<number, PixelOverride>();
            for (const [idx, ov] of savedProject.overrides) {
              if (idx >= 0 && idx < maxIndex) {
                nextOverrides.set(idx, ov);
              }
            }
          }

          const resolved = computeResolved({
            autoWidth: state.autoWidth,
            autoHeight: state.autoHeight,
            autoColorGroupIds: state.autoColorGroupIds,
            autoTones: state.autoTones,
            overrides: nextOverrides,
            selectedBlocks: state.selectedBlocks,
            rememberedBlocks: state.rememberedBlocks,
            settings: state.settings,
          });

          return {
            sourceImage: canRestoreImage ? restoredImage : state.sourceImage,
            overrides: nextOverrides,
            startupDismissed: true,
            ...resolved,
          };
        });
      } finally {
        isApplyingIdbHydration = false;
      }
    }
  } finally {
    useMapartStore.setState({ projectHydrated: true });
  }
}
