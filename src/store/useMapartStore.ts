import { create } from 'zustand';
import {
  COLOR_GROUP_BY_ID,
  DEFAULT_VERSION,
  MC_VERSIONS,
  PALETTE_DATA,
  buildDefaultSelectedBlocks,
  buildRememberedBlocks,
} from '../data/paletteLoader';
import { computeFloodFillChanges } from '../engine/floodFill';
import {
  compositeLayersAndResolve,
  resolveLayerBuffers,
  resolveLayerPixelAt,
} from '../engine/renderPipeline';
import {
  clampSelectionMask,
  combineSelectionWithRect,
  createSelectionMaskFromRect,
  forEachSelectedPixel,
  isIndexInSelection,
} from '../engine/selection';
import {
  TONE_INDEX_TO_KEY,
  type BackgroundFillConfig,
  type ClipboardPatch,
  type FloatingToolbarLayout,
  type HistoryEntry,
  type LayerKind,
  type LayerSnapshot,
  type Locale,
  type MapartLayer,
  type MaterialCounts,
  type PalettePreset,
  type PaletteSortField,
  type PersistedLayerRecord,
  type PixelDelta,
  type PixelOverride,
  type RenderSettings,
  type SelectionMask,
  type SortDirection,
  type StaircaseMode,
  type TabMode,
  type TabViewport,
  type ToneKey,
} from '../types/mapart';
import type {
  ImportedTabData,
  MapartStore,
  MapartStoreState,
  MapartTab,
  SourceImageState,
} from '../types/store';
import {
  MIGRATED_V1_TAB_ID,
  clearProjectInIndexedDB,
  createDefaultCollapsedSections,
  createDefaultExportPreferences,
  createDefaultFloatingToolbarLayout,
  deleteTabProjectInIndexedDB,
  isBlockValidForColorGroup,
  loadLocalStateV2,
  loadProjectFromIndexedDB,
  loadTabProjectFromIndexedDB,
  sanitizeActiveLayerId,
  sanitizePersistedLayers,
  saveLocalStateV2,
  saveTabProjectToIndexedDB,
  type PersistedImagePayload,
  type PersistedLocalStateV2,
  type PersistedProjectRecord,
  type PersistedTabMeta,
} from './persistence';

const MAP_TILE_SIZE = 128;
const MAX_MAP_DIMENSION = 16;
const MAX_CROP_ZOOM = 10;
const MAX_UNDO_HISTORY = 100;
const MAX_TAB_TITLE_LENGTH = 64;
const MAX_LAYER_NAME_LENGTH = 64;
const MAX_EXPORT_DESCRIPTION_LENGTH = 500;
const INITIAL_TAB_ID = 'tab_initial_1';

const DEFAULT_TAB_TITLE_RE = /^(?:Мапарт|Mapart)\s+(\d+)$/i;
const DEFAULT_PAINT_LAYER_NAME_RE = /^(?:Слой|Layer)\s+(\d+)$/i;

let tabIdSequence = 1;
let layerIdSequence = 1;

function generateTabId(): string {
  tabIdSequence += 1;
  return `tab_${Date.now().toString(36)}_${tabIdSequence.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function generateLayerId(): string {
  layerIdSequence += 1;
  return `layer_${Date.now().toString(36)}_${layerIdSequence.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function getDefaultSourceLayerName(locale: Locale): string {
  return locale === 'en' ? 'Source' : 'Исходник';
}

function getDefaultPaintLayerName(index: number, locale: Locale): string {
  return locale === 'en' ? `Layer ${index}` : `Слой ${index}`;
}

function getDuplicateLayerName(sourceName: string, locale: Locale): string {
  const suffix = locale === 'en' ? ' (copy)' : ' (копия)';
  const maxBaseLen = Math.max(0, MAX_LAYER_NAME_LENGTH - suffix.length);
  const base = sourceName.slice(0, maxBaseLen).trimEnd();
  return `${base}${suffix}`;
}

function getNextPaintLayerIndex(layers: readonly MapartLayer[]): number {
  const used = new Set<number>();
  for (const layer of layers) {
    if (
      typeof layer.defaultNameIndex === 'number' &&
      Number.isInteger(layer.defaultNameIndex) &&
      layer.defaultNameIndex > 0
    ) {
      used.add(layer.defaultNameIndex);
    }
    const match = DEFAULT_PAINT_LAYER_NAME_RE.exec(layer.name.trim());
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed > 0) {
        used.add(parsed);
      }
    }
  }
  let n = 1;
  while (used.has(n)) {
    n += 1;
  }
  return n;
}

function localizeLayerName(layer: MapartLayer, locale: Locale): string {
  if (layer.customName === true) {
    return layer.name;
  }
  if (layer.kind === 'auto') {
    if (layer.customName === false || layer.name === 'Source' || layer.name === 'Исходник') {
      return getDefaultSourceLayerName(locale);
    }
    return layer.name;
  }
  if (
    typeof layer.defaultNameIndex === 'number' &&
    Number.isInteger(layer.defaultNameIndex) &&
    layer.defaultNameIndex > 0
  ) {
    return getDefaultPaintLayerName(layer.defaultNameIndex, locale);
  }
  if (layer.customName === false) {
    const match = DEFAULT_PAINT_LAYER_NAME_RE.exec(layer.name.trim());
    if (match) {
      return getDefaultPaintLayerName(Number(match[1]), locale);
    }
  }
  return layer.name;
}

function localizeTabLayers(
  layers: readonly MapartLayer[],
  locale: Locale,
): { layers: MapartLayer[]; changed: boolean } {
  let changed = false;
  const nextLayers = layers.map((layer) => {
    const nextName = localizeLayerName(layer, locale);
    if (nextName === layer.name) {
      return layer;
    }
    changed = true;
    return { ...layer, name: nextName };
  });
  return { layers: changed ? nextLayers : (layers as MapartLayer[]), changed };
}

function createDefaultBaseLayer(
  sourceImage: SourceImageState | null,
  locale: Locale,
  pixels: ReadonlyMap<number, PixelOverride> = new Map<number, PixelOverride>(),
): MapartLayer {
  if (sourceImage !== null) {
    return {
      id: generateLayerId(),
      name: getDefaultSourceLayerName(locale),
      customName: false,
      kind: 'auto',
      visible: true,
      pixels,
    };
  }
  return {
    id: generateLayerId(),
    name: getDefaultPaintLayerName(1, locale),
    customName: false,
    defaultNameIndex: 1,
    kind: 'paint',
    visible: true,
    pixels,
  };
}

function clonePixelOverride(override: PixelOverride): PixelOverride {
  return override.kind === 'empty'
    ? { kind: 'empty' }
    : { kind: 'paint', colorGroupId: override.colorGroupId, tone: override.tone };
}

function serializeLayerToRecord(layer: MapartLayer): PersistedLayerRecord {
  const pixels: Array<[number, PixelOverride]> = [];
  for (const [idx, ov] of layer.pixels) {
    pixels.push([idx, clonePixelOverride(ov)]);
  }
  const record: PersistedLayerRecord = {
    id: layer.id,
    name: layer.name,
    kind: layer.kind,
    visible: layer.visible,
    pixels,
  };
  if (layer.customName !== undefined) {
    record.customName = layer.customName;
  }
  if (layer.defaultNameIndex !== undefined) {
    record.defaultNameIndex = layer.defaultNameIndex;
  }
  return record;
}

function snapshotLayers(layers: readonly MapartLayer[]): LayerSnapshot[] {
  return layers.map((layer) => {
    const snap: LayerSnapshot = {
      id: layer.id,
      name: layer.name,
      kind: layer.kind,
      visible: layer.visible,
      pixels: layer.pixels,
    };
    if (layer.customName !== undefined) {
      snap.customName = layer.customName;
    }
    if (layer.defaultNameIndex !== undefined) {
      snap.defaultNameIndex = layer.defaultNameIndex;
    }
    return snap;
  });
}

function restoreLayersFromSnapshot(snapshots: readonly LayerSnapshot[]): MapartLayer[] {
  return snapshots.map((snap) => {
    const layer: MapartLayer = {
      id: snap.id,
      name: snap.name,
      kind: snap.kind,
      visible: snap.visible,
      pixels: snap.pixels,
    };
    if (snap.customName !== undefined) {
      layer.customName = snap.customName;
    }
    if (snap.defaultNameIndex !== undefined) {
      layer.defaultNameIndex = snap.defaultNameIndex;
    }
    return layer;
  });
}

function buildLayersFromPersisted(
  records: readonly PersistedLayerRecord[],
  maxIndex: number,
  locale: Locale,
): MapartLayer[] {
  const sanitized = sanitizePersistedLayers(records, maxIndex);
  return sanitized.map((rec) => {
    const pixels = new Map<number, PixelOverride>();
    for (const [idx, ov] of rec.pixels) {
      if (Number.isInteger(idx) && idx >= 0 && idx < maxIndex) {
        if (rec.kind === 'paint' && ov.kind === 'empty') {
          continue;
        }
        pixels.set(idx, clonePixelOverride(ov));
      }
    }
    const layer: MapartLayer = {
      id: rec.id,
      name: rec.name,
      kind: rec.kind,
      visible: rec.visible,
      pixels,
    };
    if (rec.customName !== undefined) {
      layer.customName = rec.customName;
    }
    if (rec.defaultNameIndex !== undefined) {
      layer.defaultNameIndex = rec.defaultNameIndex;
    }
    const localizedName = localizeLayerName(layer, locale);
    if (localizedName !== layer.name) {
      layer.name = localizedName;
    }
    return layer;
  });
}

function computeManualEditCount(layers: readonly MapartLayer[]): number {
  let total = 0;
  for (let i = 0; i < layers.length; i++) {
    total += layers[i].pixels.size;
  }
  return total;
}

function getActiveLayerFromTab(tab: {
  layers: readonly MapartLayer[];
  activeLayerId: string;
}): MapartLayer | undefined {
  return tab.layers.find((l) => l.id === tab.activeLayerId) ?? tab.layers[tab.layers.length - 1];
}

function syncLayerDerivedFields(
  layers: MapartLayer[],
  activeLayerId: string,
): {
  layers: MapartLayer[];
  activeLayerId: string;
  manualEditCount: number;
  overrides: ReadonlyMap<number, PixelOverride>;
} {
  const active = layers.find((l) => l.id === activeLayerId) ?? layers[layers.length - 1];
  return {
    layers,
    activeLayerId: active ? active.id : '',
    manualEditCount: computeManualEditCount(layers),
    overrides: active ? active.pixels : new Map<number, PixelOverride>(),
  };
}

function pushHistoryEntry(stack: readonly HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const next = [...stack, entry];
  return next.length > MAX_UNDO_HISTORY ? next.slice(next.length - MAX_UNDO_HISTORY) : next;
}

function normalizeLayerPixelChange(
  layerKind: LayerKind,
  index: number,
  next: PixelOverride | undefined,
  autoColorGroupIds: Int16Array,
): PixelOverride | undefined {
  if (next === undefined) {
    return undefined;
  }
  if (next.kind === 'empty') {
    if (layerKind === 'paint') {
      return undefined;
    }
    return index >= 0 && index < autoColorGroupIds.length && autoColorGroupIds[index] >= 0
      ? { kind: 'empty' }
      : undefined;
  }
  return {
    kind: 'paint',
    colorGroupId: next.colorGroupId,
    tone: next.tone,
  };
}

function stripFileExtension(filename: string): string {
  const base = filename.trim().replace(/^.*[\\/]/, '');
  const stripped = base.replace(/\.[^/.]+$/, '').trim();
  return stripped.slice(0, MAX_TAB_TITLE_LENGTH);
}

function getNextDefaultTabTitle(existingTabs: readonly MapartTab[], locale: Locale): string {
  const prefix = locale === 'en' ? 'Mapart' : 'Мапарт';
  const usedNumbers = new Set<number>();
  for (const tab of existingTabs) {
    const match = DEFAULT_TAB_TITLE_RE.exec(tab.title.trim());
    if (match) {
      usedNumbers.add(Number(match[1]));
    }
  }
  let n = 1;
  while (usedNumbers.has(n)) {
    n += 1;
  }
  return `${prefix} ${n}`;
}

function localizeDefaultTabTitle(title: string, locale: Locale): string {
  const match = DEFAULT_TAB_TITLE_RE.exec(title.trim());
  if (!match) {
    return title;
  }
  const prefix = locale === 'en' ? 'Mapart' : 'Мапарт';
  return `${prefix} ${match[1]}`;
}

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

/**
 * Tracks original compressed Blob/File for each decoded SourceImageState so
 * IndexedDB persistence and project archives store compact image bytes without altering SourceImageState.
 */
const sourceImageBlobRegistry = new WeakMap<SourceImageState, Blob>();

export function getSourceImageBlob(source: SourceImageState): Blob | undefined {
  return sourceImageBlobRegistry.get(source);
}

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

function revokePreviewUrlIfUnused(
  url: string | undefined | null,
  remainingTabs: readonly MapartTab[],
  ignoreUrl?: string | null,
): void {
  if (!url || !url.startsWith('blob:')) {
    return;
  }
  if (ignoreUrl && url === ignoreUrl) {
    return;
  }
  for (const tab of remainingTabs) {
    if (tab.sourceImage?.previewUrl === url) {
      return;
    }
  }
  revokePreviewUrlIfBlob(url);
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

export async function decodeBlobToSource(blob: Blob, name: string): Promise<SourceImageState> {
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
  layers: readonly MapartLayer[];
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
  const output = compositeLayersAndResolve({
    width: params.autoWidth,
    height: params.autoHeight,
    autoColorGroupIds: params.autoColorGroupIds,
    autoTones: params.autoTones,
    layers: params.layers,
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

function applyLayerMutation(
  tab: MapartTab,
  nextLayers: MapartLayer[],
  nextActiveLayerId: string,
  options?: { recomposite?: boolean },
): MapartTab {
  const synced = syncLayerDerivedFields(nextLayers, nextActiveLayerId);
  const historyEntry: HistoryEntry = {
    kind: 'layers',
    prevLayers: snapshotLayers(tab.layers),
    nextLayers: snapshotLayers(synced.layers),
    prevActiveLayerId: tab.activeLayerId,
    nextActiveLayerId: synced.activeLayerId,
  };

  const resolved =
    options?.recomposite === false
      ? {
          resolvedColorGroupIds: tab.resolvedColorGroupIds,
          resolvedTones: tab.resolvedTones,
          resolvedRgba: tab.resolvedRgba,
          materialCounts: tab.materialCounts,
        }
      : computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: synced.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        });

  return {
    ...tab,
    ...synced,
    undoStack: pushHistoryEntry(tab.undoStack, historyEntry),
    redoStack: [],
    ...resolved,
  };
}

function snapshotSelectionPatchFromLayer(
  selection: SelectionMask,
  width: number,
  height: number,
  layer: MapartLayer,
  autoColorGroupIds: Int16Array,
  autoTones: Uint8Array,
  staircaseMode: StaircaseMode,
): ClipboardPatch | null {
  const clamped = clampSelectionMask(selection, width, height);
  if (!clamped) {
    return null;
  }
  const { x: bx, y: by, width: bw, height: bh } = clamped.bounds;
  const pixels: Array<{ colorGroupId: number; tone: ToneKey } | null> = new Array(bw * bh).fill(
    null,
  );
  forEachSelectedPixel(clamped, (x, y, canvasIdx) => {
    const px = resolveLayerPixelAt(
      layer,
      canvasIdx,
      autoColorGroupIds,
      autoTones,
      staircaseMode,
    );
    if (px && COLOR_GROUP_BY_ID.has(px.colorGroupId)) {
      pixels[(y - by) * bw + (x - bx)] = {
        colorGroupId: px.colorGroupId,
        tone: px.tone,
      };
    }
  });
  return {
    width: bw,
    height: bh,
    pixels,
  };
}

function buildClearSelectionChanges(
  selection: SelectionMask,
  width: number,
  height: number,
): Array<{ index: number; next: PixelOverride | undefined }> {
  const clamped = clampSelectionMask(selection, width, height);
  if (!clamped) {
    return [];
  }
  const changes: Array<{ index: number; next: PixelOverride | undefined }> = [];
  forEachSelectedPixel(clamped, (_x, _y, canvasIdx) => {
    changes.push({ index: canvasIdx, next: { kind: 'empty' } });
  });
  return changes;
}

function generateCustomPresetId(): string {
  return `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const firstColorGroupId = PALETTE_DATA.colorGroups[0]?.id ?? 1;

function createMapartTab(params: {
  id?: string;
  title: string;
  customTitle?: boolean;
  mode?: TabMode;
  locale?: Locale;
  sourceImage?: SourceImageState | null;
  settings?: RenderSettings;
  selectedBlocks?: Record<number, string | null>;
  rememberedBlocks?: Record<number, string>;
  overrides?: ReadonlyMap<number, PixelOverride> | Array<[number, PixelOverride]>;
  layers?: readonly PersistedLayerRecord[];
  activeLayerId?: string;
  exportDescription?: string;
  floatingToolbarLayout?: FloatingToolbarLayout;
}): MapartTab {
  const locale = params.locale ?? 'ru';
  const sourceImage = params.sourceImage ?? null;
  const baseSettings = params.settings ?? createDefaultSettings();
  const settings: RenderSettings = {
    ...baseSettings,
    crop: { ...baseSettings.crop },
    backgroundFill: clampBackgroundFillTone(baseSettings.backgroundFill, baseSettings.staircaseMode),
  };
  const selectedBlocks = params.selectedBlocks
    ? { ...params.selectedBlocks }
    : buildDefaultSelectedBlocks();
  const rememberedBlocks = params.rememberedBlocks
    ? { ...params.rememberedBlocks }
    : buildRememberedBlocks();
  const buffers = createBlankAutoBuffers(settings.mapSizeX, settings.mapSizeY);
  const maxIndex = buffers.autoWidth * buffers.autoHeight;

  let layers: MapartLayer[] = [];
  let activeLayerId = '';

  if (params.layers && params.layers.length > 0) {
    layers = buildLayersFromPersisted(params.layers, maxIndex, locale);
    if (layers.length > 0) {
      const requested = params.activeLayerId;
      activeLayerId =
        requested && layers.some((l) => l.id === requested)
          ? requested
          : layers[layers.length - 1].id;
    }
  }

  if (layers.length === 0) {
    const isAutoBase = sourceImage !== null;
    const pixels = new Map<number, PixelOverride>();
    if (params.overrides) {
      const entries =
        params.overrides instanceof Map ? params.overrides.entries() : params.overrides;
      for (const [idx, ov] of entries) {
        if (Number.isInteger(idx) && idx >= 0 && idx < maxIndex) {
          if (!isAutoBase && ov.kind === 'empty') {
            continue;
          }
          pixels.set(idx, clonePixelOverride(ov));
        }
      }
    }
    const baseLayer = createDefaultBaseLayer(sourceImage, locale, pixels);
    layers = [baseLayer];
    activeLayerId = baseLayer.id;
  }

  const synced = syncLayerDerivedFields(layers, activeLayerId);
  const resolved = computeResolved({
    ...buffers,
    layers: synced.layers,
    selectedBlocks,
    rememberedBlocks,
    settings,
  });

  return {
    id: params.id ?? generateTabId(),
    title: params.title,
    customTitle: Boolean(params.customTitle),
    mode: params.mode ?? 'new',
    sourceImage,
    settings,
    selectedBlocks,
    rememberedBlocks,
    ...buffers,
    renderProgress: 0,
    isRendering: false,
    lastRenderMs: 0,
    renderError: null,
    ...synced,
    undoStack: [],
    redoStack: [],
    ...resolved,
    activeColor: {
      colorGroupId: firstColorGroupId,
      tone: clampToneForStaircase('normal', settings.staircaseMode),
    },
    selection: null,
    floatingPaste: null,
    highlightedColorGroupId: null,
    exportDescription: (params.exportDescription ?? '').slice(0, MAX_EXPORT_DESCRIPTION_LENGTH),
    viewport: null,
    floatingToolbarLayout: params.floatingToolbarLayout
      ? {
          main: params.floatingToolbarLayout.main ? { ...params.floatingToolbarLayout.main } : null,
          context: params.floatingToolbarLayout.context
            ? { ...params.floatingToolbarLayout.context }
            : null,
        }
      : createDefaultFloatingToolbarLayout(),
  };
}

type MirroredTabFields = Pick<
  MapartStoreState,
  | 'activeTabId'
  | 'activeTabMode'
  | 'sourceImage'
  | 'settings'
  | 'selectedBlocks'
  | 'rememberedBlocks'
  | 'autoWidth'
  | 'autoHeight'
  | 'autoColorGroupIds'
  | 'autoTones'
  | 'renderProgress'
  | 'isRendering'
  | 'lastRenderMs'
  | 'renderError'
  | 'layers'
  | 'activeLayerId'
  | 'manualEditCount'
  | 'overrides'
  | 'undoStack'
  | 'redoStack'
  | 'resolvedColorGroupIds'
  | 'resolvedTones'
  | 'resolvedRgba'
  | 'materialCounts'
  | 'activeColor'
  | 'selection'
  | 'floatingPaste'
  | 'highlightedColorGroupId'
  | 'exportDescription'
  | 'floatingToolbarLayout'
>;

function mirrorTabToRoot(tab: MapartTab): MirroredTabFields {
  return {
    activeTabId: tab.id,
    activeTabMode: tab.mode,
    sourceImage: tab.sourceImage,
    settings: tab.settings,
    selectedBlocks: tab.selectedBlocks,
    rememberedBlocks: tab.rememberedBlocks,
    autoWidth: tab.autoWidth,
    autoHeight: tab.autoHeight,
    autoColorGroupIds: tab.autoColorGroupIds,
    autoTones: tab.autoTones,
    renderProgress: tab.renderProgress,
    isRendering: tab.isRendering,
    lastRenderMs: tab.lastRenderMs,
    renderError: tab.renderError,
    layers: tab.layers,
    activeLayerId: tab.activeLayerId,
    manualEditCount: tab.manualEditCount,
    overrides: tab.overrides,
    undoStack: tab.undoStack,
    redoStack: tab.redoStack,
    resolvedColorGroupIds: tab.resolvedColorGroupIds,
    resolvedTones: tab.resolvedTones,
    resolvedRgba: tab.resolvedRgba,
    materialCounts: tab.materialCounts,
    activeColor: tab.activeColor,
    selection: tab.selection,
    floatingPaste: tab.floatingPaste,
    highlightedColorGroupId: tab.highlightedColorGroupId,
    exportDescription: tab.exportDescription,
    floatingToolbarLayout: tab.floatingToolbarLayout,
  };
}

function patchTabById(
  state: MapartStoreState,
  tabId: string,
  updater: (tab: MapartTab) => MapartTab | null,
  extraRootPatch?: Partial<MapartStoreState>,
): Partial<MapartStoreState> | MapartStoreState {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) {
    return state;
  }
  const prevTab = state.tabs[idx];
  const nextTab = updater(prevTab);
  if (!nextTab || nextTab === prevTab) {
    return extraRootPatch ? { ...extraRootPatch } : state;
  }
  const nextTabs = state.tabs.slice();
  nextTabs[idx] = nextTab;
  if (tabId === state.activeTabId) {
    return {
      tabs: nextTabs,
      ...mirrorTabToRoot(nextTab),
      ...(extraRootPatch ?? {}),
    };
  }
  return {
    tabs: nextTabs,
    ...(extraRootPatch ?? {}),
  };
}

function patchActiveTab(
  state: MapartStoreState,
  updater: (tab: MapartTab) => MapartTab | null,
  extraRootPatch?: Partial<MapartStoreState>,
): Partial<MapartStoreState> | MapartStoreState {
  return patchTabById(state, state.activeTabId, updater, extraRootPatch);
}

/**
 * Module-scoped per-tab IndexedDB debounce timers so closing/replacing tabs
 * immediately cancels pending writes and never resurrects deleted IDB records.
 */
const pendingTabIdbTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cancelPendingTabIdbTimer(tabId: string): void {
  const timer = pendingTabIdbTimers.get(tabId);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingTabIdbTimers.delete(tabId);
  }
}

function cancelAllPendingTabIdbTimers(): void {
  for (const timer of pendingTabIdbTimers.values()) {
    clearTimeout(timer);
  }
  pendingTabIdbTimers.clear();
}

const initialLocale: Locale = 'ru';
const initialTab = createMapartTab({
  id: INITIAL_TAB_ID,
  title: 'Мапарт 1',
  customTitle: false,
  mode: 'new',
  locale: initialLocale,
});

export const useMapartStore = create<MapartStore>((set, get) => ({
  // Appearance & i18n
  locale: initialLocale,
  theme: 'dark',

  // Multi-tab workspace
  tabs: [initialTab],
  ...mirrorTabToRoot(initialTab),

  // Global palette UI & custom presets
  paletteSortField: 'color',
  paletteSortDirection: 'asc',
  paletteSearch: '',
  countDisplayMode: 'items',
  customPresets: [],

  // Persisted UI panel & export preferences
  collapsedSettingsSections: createDefaultCollapsedSections(),
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  rightSidebarTab: 'settings',
  exportPreferences: createDefaultExportPreferences(),

  // Global canvas editing tools
  activeTool: 'pencil',
  fillMode: 'contiguous',
  selectionMode: 'replace',
  brushSize: 1,
  clipboard: null,

  // Modals & responsive panels
  projectHydrated: false,
  replaceConfirmModalOpen: false,
  cropperModalOpen: false,
  exportModalOpen: false,
  materialsModalOpen: false,
  preview3dModalOpen: false,
  mobilePanel: 'none',

  // === Appearance & i18n ===

  setLocale: (locale) =>
    set((state) => {
      if (state.locale === locale) {
        return state;
      }
      let tabsChanged = false;
      let activeTabLayersChanged = false;
      const nextTabs = state.tabs.map((tab) => {
        const nextTitle = tab.customTitle
          ? tab.title
          : localizeDefaultTabTitle(tab.title, locale);
        const titleChanged = nextTitle !== tab.title;
        const { layers: nextLayers, changed: layersChanged } = localizeTabLayers(
          tab.layers,
          locale,
        );
        if (!titleChanged && !layersChanged) {
          return tab;
        }
        tabsChanged = true;
        if (layersChanged && tab.id === state.activeTabId) {
          activeTabLayersChanged = true;
        }
        return {
          ...tab,
          title: nextTitle,
          layers: nextLayers,
        };
      });
      if (!tabsChanged) {
        return { locale };
      }
      if (activeTabLayersChanged) {
        const activeTab = nextTabs.find((t) => t.id === state.activeTabId) ?? nextTabs[0];
        return {
          locale,
          tabs: nextTabs,
          ...mirrorTabToRoot(activeTab),
        };
      }
      return { locale, tabs: nextTabs };
    }),

  setTheme: (theme) => set({ theme }),

  // === Source image & Cropper ===

  setSourceImage: (image, openCropper = false) =>
    set((state) =>
      patchActiveTab(
        state,
        (tab) => {
          const otherTabs = state.tabs.filter((t) => t.id !== tab.id);
          if (tab.sourceImage && tab.sourceImage.previewUrl !== image?.previewUrl) {
            revokePreviewUrlIfUnused(tab.sourceImage.previewUrl, otherTabs, image?.previewUrl);
          }

          if (image === null) {
            const blank = createBlankAutoBuffers(tab.settings.mapSizeX, tab.settings.mapSizeY);
            const baseLayer = createDefaultBaseLayer(null, state.locale);
            const synced = syncLayerDerivedFields([baseLayer], baseLayer.id);
            const resolved = computeResolved({
              ...blank,
              layers: synced.layers,
              selectedBlocks: tab.selectedBlocks,
              rememberedBlocks: tab.rememberedBlocks,
              settings: tab.settings,
            });
            return {
              ...tab,
              sourceImage: null,
              ...blank,
              isRendering: false,
              renderProgress: 0,
              renderError: null,
              ...synced,
              undoStack: [],
              redoStack: [],
              selection: null,
              floatingPaste: null,
              ...resolved,
            };
          }

          const baseLayer = createDefaultBaseLayer(image, state.locale);
          const synced = syncLayerDerivedFields([baseLayer], baseLayer.id);
          const resolved = computeResolved({
            autoWidth: tab.autoWidth,
            autoHeight: tab.autoHeight,
            autoColorGroupIds: tab.autoColorGroupIds,
            autoTones: tab.autoTones,
            layers: synced.layers,
            selectedBlocks: tab.selectedBlocks,
            rememberedBlocks: tab.rememberedBlocks,
            settings: tab.settings,
          });

          const extractedTitle = stripFileExtension(image.name);
          const nextTitle = !tab.customTitle && extractedTitle ? extractedTitle : tab.title;

          return {
            ...tab,
            mode: 'canvas',
            title: nextTitle,
            sourceImage: image,
            renderError: null,
            ...synced,
            undoStack: [],
            redoStack: [],
            selection: null,
            floatingPaste: null,
            highlightedColorGroupId: null,
            ...resolved,
          };
        },
        openCropper ? { cropperModalOpen: true } : undefined,
      ),
    ),

  updateSettings: (partial) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const nextMapSizeX =
          partial.mapSizeX !== undefined ? clampMapDim(partial.mapSizeX) : tab.settings.mapSizeX;
        const nextMapSizeY =
          partial.mapSizeY !== undefined ? clampMapDim(partial.mapSizeY) : tab.settings.mapSizeY;
        const rawStaircaseMode = partial.staircaseMode ?? tab.settings.staircaseMode;
        const isExtraStaircaseMode =
          rawStaircaseMode === 'FULL_DARK' || rawStaircaseMode === 'FULL_LIGHT';
        const nextStaircaseMode: StaircaseMode =
          partial.moreStaircaseOptions === false && isExtraStaircaseMode
            ? 'VALLEY'
            : rawStaircaseMode;

        const rawBg = partial.backgroundFill ?? tab.settings.backgroundFill;
        const nextBg = clampBackgroundFillTone(rawBg, nextStaircaseMode);

        const nextCrop = partial.crop
          ? {
              mode: partial.crop.mode,
              zoom: clampRange(partial.crop.zoom, 1, MAX_CROP_ZOOM),
              offsetX: clampRange(partial.crop.offsetX, -1, 1),
              offsetY: clampRange(partial.crop.offsetY, -1, 1),
            }
          : tab.settings.crop;

        const nextSettings: RenderSettings = {
          ...tab.settings,
          ...partial,
          mapSizeX: nextMapSizeX,
          mapSizeY: nextMapSizeY,
          crop: nextCrop,
          backgroundFill: nextBg,
          staircaseMode: nextStaircaseMode,
          brightness:
            partial.brightness !== undefined
              ? clampRange(partial.brightness, 0, 200)
              : tab.settings.brightness,
          contrast:
            partial.contrast !== undefined
              ? clampRange(partial.contrast, 0, 200)
              : tab.settings.contrast,
          saturation:
            partial.saturation !== undefined
              ? clampRange(partial.saturation, 0, 200)
              : tab.settings.saturation,
          red:
            partial.red !== undefined
              ? clampRange(partial.red, 0, 200)
              : tab.settings.red,
          green:
            partial.green !== undefined
              ? clampRange(partial.green, 0, 200)
              : tab.settings.green,
          blue:
            partial.blue !== undefined
              ? clampRange(partial.blue, 0, 200)
              : tab.settings.blue,
        };

        const nextActiveColor =
          nextStaircaseMode !== tab.settings.staircaseMode
            ? {
                colorGroupId: tab.activeColor.colorGroupId,
                tone: clampToneForStaircase(tab.activeColor.tone, nextStaircaseMode),
              }
            : tab.activeColor;

        const dimensionsChanged =
          nextMapSizeX !== tab.settings.mapSizeX || nextMapSizeY !== tab.settings.mapSizeY;

        const autoBuffers = dimensionsChanged
          ? createBlankAutoBuffers(nextMapSizeX, nextMapSizeY)
          : {
              autoWidth: tab.autoWidth,
              autoHeight: tab.autoHeight,
              autoColorGroupIds: tab.autoColorGroupIds,
              autoTones: tab.autoTones,
            };

        const nextLayers = dimensionsChanged
          ? tab.layers.map((layer) => ({
              ...layer,
              pixels: new Map<number, PixelOverride>(),
            }))
          : tab.layers;
        const syncedLayers = dimensionsChanged
          ? syncLayerDerivedFields(nextLayers, tab.activeLayerId)
          : {
              layers: tab.layers,
              activeLayerId: tab.activeLayerId,
              manualEditCount: tab.manualEditCount,
              overrides: tab.overrides,
            };

        const needsRecompute =
          dimensionsChanged ||
          partial.backgroundFill !== undefined ||
          partial.staircaseMode !== undefined ||
          nextStaircaseMode !== tab.settings.staircaseMode ||
          partial.whereSupportBlocks !== undefined ||
          partial.supportBlockId !== undefined ||
          partial.includeNoobline !== undefined;

        const resolved = needsRecompute
          ? computeResolved({
              ...autoBuffers,
              layers: syncedLayers.layers,
              selectedBlocks: tab.selectedBlocks,
              rememberedBlocks: tab.rememberedBlocks,
              settings: nextSettings,
            })
          : {
              resolvedColorGroupIds: tab.resolvedColorGroupIds,
              resolvedTones: tab.resolvedTones,
              resolvedRgba: tab.resolvedRgba,
              materialCounts: tab.materialCounts,
            };

        return {
          ...tab,
          settings: nextSettings,
          activeColor: nextActiveColor,
          ...autoBuffers,
          ...syncedLayers,
          undoStack: dimensionsChanged ? [] : tab.undoStack,
          redoStack: dimensionsChanged ? [] : tab.redoStack,
          selection: dimensionsChanged ? null : tab.selection,
          floatingPaste: dimensionsChanged ? null : tab.floatingPaste,
          ...resolved,
        };
      }),
    ),

  applyCropperConfig: ({ mapSizeX, mapSizeY, crop, backgroundFill, clearOverrides, versionId }) =>
    set((state) =>
      patchActiveTab(
        state,
        (tab) => {
          const nextMapSizeX = clampMapDim(mapSizeX);
          const nextMapSizeY = clampMapDim(mapSizeY);
          const dimensionsChanged =
            nextMapSizeX !== tab.settings.mapSizeX || nextMapSizeY !== tab.settings.mapSizeY;
          const shouldClearOverrides = dimensionsChanged || clearOverrides;
          const validVersionId =
            versionId && MC_VERSIONS.some((v) => v.id === versionId)
              ? versionId
              : tab.settings.versionId;

          const nextSettings: RenderSettings = {
            ...tab.settings,
            versionId: validVersionId,
            mapSizeX: nextMapSizeX,
            mapSizeY: nextMapSizeY,
            crop: {
              mode: crop.mode,
              zoom: clampRange(crop.zoom, 1, MAX_CROP_ZOOM),
              offsetX: clampRange(crop.offsetX, -1, 1),
              offsetY: clampRange(crop.offsetY, -1, 1),
            },
            backgroundFill: clampBackgroundFillTone(backgroundFill, tab.settings.staircaseMode),
          };

          const autoBuffers = dimensionsChanged
            ? createBlankAutoBuffers(nextMapSizeX, nextMapSizeY)
            : {
                autoWidth: tab.autoWidth,
                autoHeight: tab.autoHeight,
                autoColorGroupIds: tab.autoColorGroupIds,
                autoTones: tab.autoTones,
              };

          const nextLayers = shouldClearOverrides
            ? tab.layers.map((layer) => ({
                ...layer,
                pixels: new Map<number, PixelOverride>(),
              }))
            : tab.layers;
          const syncedLayers = shouldClearOverrides
            ? syncLayerDerivedFields(nextLayers, tab.activeLayerId)
            : {
                layers: tab.layers,
                activeLayerId: tab.activeLayerId,
                manualEditCount: tab.manualEditCount,
                overrides: tab.overrides,
              };

          const resolved = computeResolved({
            ...autoBuffers,
            layers: syncedLayers.layers,
            selectedBlocks: tab.selectedBlocks,
            rememberedBlocks: tab.rememberedBlocks,
            settings: nextSettings,
          });

          return {
            ...tab,
            settings: nextSettings,
            ...autoBuffers,
            ...syncedLayers,
            undoStack: shouldClearOverrides ? [] : tab.undoStack,
            redoStack: shouldClearOverrides ? [] : tab.redoStack,
            selection: dimensionsChanged ? null : tab.selection,
            floatingPaste: dimensionsChanged ? null : tab.floatingPaste,
            ...resolved,
          };
        },
        { cropperModalOpen: false },
      ),
    ),

  // === Palette & Presets ===

  toggleColorGroup: (colorGroupId) =>
    set((state) => {
      const group = COLOR_GROUP_BY_ID.get(colorGroupId);
      if (!group) {
        return state;
      }
      return patchActiveTab(state, (tab) => {
        const current = tab.selectedBlocks[colorGroupId];
        const nextSelected = { ...tab.selectedBlocks };
        const nextRemembered = { ...tab.rememberedBlocks };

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
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          settings: tab.settings,
        });

        return {
          ...tab,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          ...resolved,
        };
      });
    }),

  setBlockForColorGroup: (colorGroupId, blockId) =>
    set((state) => {
      if (!isBlockValidForColorGroup(colorGroupId, blockId)) {
        return state;
      }
      return patchActiveTab(state, (tab) => {
        const nextSelected = {
          ...tab.selectedBlocks,
          [colorGroupId]: blockId,
        };
        const nextRemembered = {
          ...tab.rememberedBlocks,
          [colorGroupId]: blockId,
        };
        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          settings: tab.settings,
        });
        return {
          ...tab,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          ...resolved,
        };
      });
    }),

  enableAllColorGroups: () =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const nextSelected: Record<number, string | null> = {};
        const nextRemembered = { ...tab.rememberedBlocks };
        for (const group of PALETTE_DATA.colorGroups) {
          const blockId = nextRemembered[group.id] ?? group.blocks[0]?.id ?? null;
          nextSelected[group.id] = blockId;
          if (blockId) {
            nextRemembered[group.id] = blockId;
          }
        }
        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          settings: tab.settings,
        });
        return {
          ...tab,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          ...resolved,
        };
      }),
    ),

  disableAllColorGroups: () =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const nextSelected: Record<number, string | null> = {};
        const nextRemembered = { ...tab.rememberedBlocks };
        for (const group of PALETTE_DATA.colorGroups) {
          const current = tab.selectedBlocks[group.id];
          if (current) {
            nextRemembered[group.id] = current;
          }
          nextSelected[group.id] = null;
        }
        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          settings: tab.settings,
        });
        return {
          ...tab,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          ...resolved,
        };
      }),
    ),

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

  setRightSidebarTab: (tab) => set({ rightSidebarTab: tab }),

  setFloatingToolbarLayout: (partial) =>
    set((state) =>
      patchActiveTab(state, (tab) => ({
        ...tab,
        floatingToolbarLayout: {
          ...tab.floatingToolbarLayout,
          ...partial,
        },
      })),
    ),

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
    set((state) =>
      patchActiveTab(state, (tab) => {
        const nextSelected: Record<number, string | null> = {};
        const nextRemembered = { ...tab.rememberedBlocks };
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
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          settings: tab.settings,
        });
        return {
          ...tab,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          ...resolved,
        };
      }),
    ),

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

  // === Multi-tab actions ===

  createTab: (options) => {
    const id = generateTabId();
    const shouldActivate = options?.activate !== false;
    set((state) => {
      const rawTitle = options?.title?.trim().slice(0, MAX_TAB_TITLE_LENGTH) ?? '';
      const hasCustomTitle = rawTitle.length > 0;
      const title = hasCustomTitle
        ? rawTitle
        : getNextDefaultTabTitle(state.tabs, state.locale);
      const settings = createDefaultSettings();
      settings.versionId = state.settings.versionId;

      const newTab = createMapartTab({
        id,
        title,
        customTitle: hasCustomTitle,
        mode: options?.mode ?? 'new',
        locale: state.locale,
        settings,
      });

      const nextTabs = [...state.tabs, newTab];
      if (!shouldActivate) {
        return { tabs: nextTabs };
      }
      return {
        tabs: nextTabs,
        ...mirrorTabToRoot(newTab),
      };
    });
    return id;
  },

  switchTab: (tabId) =>
    set((state) => {
      if (tabId === state.activeTabId) {
        return state;
      }
      const idx = state.tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) {
        return state;
      }
      const target = state.tabs[idx];
      return {
        tabs: state.tabs,
        ...mirrorTabToRoot(target),
      };
    }),

  closeTab: (tabId) =>
    set((state) => {
      const idx = state.tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) {
        return state;
      }
      const closedTab = state.tabs[idx];
      const remaining = state.tabs.filter((_, i) => i !== idx);

      cancelPendingTabIdbTimer(tabId);
      revokePreviewUrlIfUnused(closedTab.sourceImage?.previewUrl, remaining);
      void deleteTabProjectInIndexedDB(tabId);

      if (remaining.length === 0) {
        const settings = createDefaultSettings();
        settings.versionId = closedTab.settings.versionId;
        const freshTab = createMapartTab({
          title: getNextDefaultTabTitle([], state.locale),
          customTitle: false,
          mode: 'new',
          locale: state.locale,
          settings,
        });
        return {
          tabs: [freshTab],
          ...mirrorTabToRoot(freshTab),
          cropperModalOpen: false,
          replaceConfirmModalOpen: false,
        };
      }

      if (tabId !== state.activeTabId) {
        return { tabs: remaining };
      }

      const nextIdx = Math.min(idx, remaining.length - 1);
      const nextActive = remaining[nextIdx];
      return {
        tabs: remaining,
        ...mirrorTabToRoot(nextActive),
        cropperModalOpen: false,
        replaceConfirmModalOpen: false,
      };
    }),

  renameTab: (tabId, title) =>
    set((state) => {
      const trimmed = title.trim().slice(0, MAX_TAB_TITLE_LENGTH);
      if (!trimmed) {
        return state;
      }
      return patchTabById(state, tabId, (tab) => {
        if (tab.title === trimmed && tab.customTitle) {
          return tab;
        }
        return {
          ...tab,
          title: trimmed,
          customTitle: true,
        };
      });
    }),

  startBlankInActiveTab: () =>
    set((state) =>
      patchActiveTab(state, (tab) => (tab.mode === 'canvas' ? tab : { ...tab, mode: 'canvas' })),
    ),

  openSourceInNewTab: (image, openCropper = false) => {
    const id = generateTabId();
    set((state) => {
      const extractedTitle = stripFileExtension(image.name);
      const title = extractedTitle || getNextDefaultTabTitle(state.tabs, state.locale);
      const settings = createDefaultSettings();
      settings.versionId = state.settings.versionId;

      const newTab = createMapartTab({
        id,
        title,
        customTitle: false,
        mode: 'canvas',
        locale: state.locale,
        sourceImage: image,
        settings,
      });

      return {
        tabs: [...state.tabs, newTab],
        ...mirrorTabToRoot(newTab),
        cropperModalOpen: Boolean(openCropper),
      };
    });
    return id;
  },

  openMultipleSources: (images) => {
    if (images.length === 0) {
      return;
    }
    set((state) => {
      const activeIdx = state.tabs.findIndex((t) => t.id === state.activeTabId);
      const activeTab = activeIdx !== -1 ? state.tabs[activeIdx] : state.tabs[0];
      const versionId = activeTab ? activeTab.settings.versionId : DEFAULT_VERSION.id;
      const shouldOpenCropper = images.length === 1;
      const isEmptyActiveTab =
        activeTab !== undefined &&
        activeTab.mode === 'new' &&
        activeTab.sourceImage === null &&
        activeTab.manualEditCount === 0 &&
        activeTab.layers.length === 1;

      const nextTabs = state.tabs.slice();

      if (isEmptyActiveTab && activeIdx !== -1) {
        const firstImage = images[0];
        const firstTitle = stripFileExtension(firstImage.name);
        const autoBaseLayer = createDefaultBaseLayer(firstImage, state.locale);
        const synced = syncLayerDerivedFields([autoBaseLayer], autoBaseLayer.id);
        const resolved = computeResolved({
          autoWidth: activeTab.autoWidth,
          autoHeight: activeTab.autoHeight,
          autoColorGroupIds: activeTab.autoColorGroupIds,
          autoTones: activeTab.autoTones,
          layers: synced.layers,
          selectedBlocks: activeTab.selectedBlocks,
          rememberedBlocks: activeTab.rememberedBlocks,
          settings: activeTab.settings,
        });
        const updatedActive: MapartTab = {
          ...activeTab,
          mode: 'canvas',
          title: !activeTab.customTitle && firstTitle ? firstTitle : activeTab.title,
          sourceImage: firstImage,
          renderError: null,
          ...synced,
          undoStack: [],
          redoStack: [],
          selection: null,
          floatingPaste: null,
          highlightedColorGroupId: null,
          ...resolved,
        };
        nextTabs[activeIdx] = updatedActive;

        for (let i = 1; i < images.length; i++) {
          const img = images[i];
          const settings = createDefaultSettings();
          settings.versionId = versionId;
          const title = stripFileExtension(img.name) || getNextDefaultTabTitle(nextTabs, state.locale);
          nextTabs.push(
            createMapartTab({
              title,
              customTitle: false,
              mode: 'canvas',
              locale: state.locale,
              sourceImage: img,
              settings,
            }),
          );
        }

        return {
          tabs: nextTabs,
          ...mirrorTabToRoot(updatedActive),
          cropperModalOpen: shouldOpenCropper,
        };
      }

      let firstCreated: MapartTab | null = null;
      for (const img of images) {
        const settings = createDefaultSettings();
        settings.versionId = versionId;
        const title = stripFileExtension(img.name) || getNextDefaultTabTitle(nextTabs, state.locale);
        const created = createMapartTab({
          title,
          customTitle: false,
          mode: 'canvas',
          locale: state.locale,
          sourceImage: img,
          settings,
        });
        if (!firstCreated) {
          firstCreated = created;
        }
        nextTabs.push(created);
      }

      if (!firstCreated) {
        return state;
      }
      return {
        tabs: nextTabs,
        ...mirrorTabToRoot(firstCreated),
        cropperModalOpen: shouldOpenCropper,
      };
    });
  },

  setActiveTabViewport: (viewport: TabViewport | null) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (
          tab.viewport === viewport ||
          (tab.viewport !== null &&
            viewport !== null &&
            tab.viewport.zoom === viewport.zoom &&
            tab.viewport.panX === viewport.panX &&
            tab.viewport.panY === viewport.panY)
        ) {
          return tab;
        }
        return {
          ...tab,
          viewport: viewport ? { ...viewport } : null,
        };
      }),
    ),

  setActiveTabExportDescription: (description) =>
    set((state) => {
      const clamped = description.slice(0, MAX_EXPORT_DESCRIPTION_LENGTH);
      return patchActiveTab(state, (tab) =>
        tab.exportDescription === clamped ? tab : { ...tab, exportDescription: clamped },
      );
    }),

  importProjectTabs: (importedTabs: ImportedTabData[], options) => {
    if (importedTabs.length === 0) {
      return;
    }
    set((state) => {
      const replaceWorkspace = Boolean(options?.replaceWorkspace);
      const isSingleUntouchedNewTab =
        state.tabs.length === 1 &&
        state.tabs[0].mode === 'new' &&
        state.tabs[0].sourceImage === null &&
        state.tabs[0].manualEditCount === 0 &&
        state.tabs[0].layers.length === 1;
      const shouldReplace = replaceWorkspace || isSingleUntouchedNewTab;

      const titlePool: MapartTab[] = shouldReplace ? [] : state.tabs.slice();
      const createdTabs: MapartTab[] = [];

      for (const item of importedTabs) {
        const rawTitle = item.title.trim().slice(0, MAX_TAB_TITLE_LENGTH);
        const hasTitle = rawTitle.length > 0;
        const title = hasTitle
          ? rawTitle
          : getNextDefaultTabTitle(titlePool, state.locale);
        const customTitle = hasTitle ? Boolean(item.customTitle) : false;
        const hasLayerContent =
          item.layers !== undefined &&
          (item.layers.length > 1 || item.layers.some((layer) => layer.pixels.length > 0));
        const hasContent =
          item.sourceImage !== null ||
          (item.overrides !== undefined && item.overrides.length > 0) ||
          hasLayerContent;
        const mode: TabMode = item.mode === 'canvas' || hasContent ? 'canvas' : 'new';

        const tab = createMapartTab({
          title,
          customTitle,
          mode,
          locale: state.locale,
          sourceImage: item.sourceImage,
          settings: item.settings,
          selectedBlocks: item.selectedBlocks,
          rememberedBlocks: item.rememberedBlocks,
          overrides: item.overrides,
          layers: item.layers,
          activeLayerId: item.activeLayerId,
          exportDescription: item.exportDescription ?? '',
        });
        createdTabs.push(tab);
        titlePool.push(tab);
      }

      if (createdTabs.length === 0) {
        return state;
      }

      if (shouldReplace) {
        for (const oldTab of state.tabs) {
          cancelPendingTabIdbTimer(oldTab.id);
          revokePreviewUrlIfUnused(oldTab.sourceImage?.previewUrl, createdTabs);
          void deleteTabProjectInIndexedDB(oldTab.id);
        }
      }

      const nextTabs = shouldReplace ? createdTabs : [...state.tabs, ...createdTabs];
      const nextActive = createdTabs[0];

      return {
        tabs: nextTabs,
        ...mirrorTabToRoot(nextActive),
        cropperModalOpen: false,
        replaceConfirmModalOpen: false,
      };
    });
  },

  // === Render worker hooks (tab-scoped) ===

  setRenderStarted: (tabId) =>
    set((state) =>
      patchTabById(state, tabId ?? state.activeTabId, (tab) => ({
        ...tab,
        isRendering: true,
        renderProgress: 0,
        renderError: null,
      })),
    ),

  setRenderProgress: (progress, tabId) =>
    set((state) =>
      patchTabById(state, tabId ?? state.activeTabId, (tab) => ({
        ...tab,
        renderProgress: clampRange(progress, 0, 1),
      })),
    ),

  setRenderError: (error, tabId) =>
    set((state) =>
      patchTabById(state, tabId ?? state.activeTabId, (tab) => ({
        ...tab,
        renderError: error,
        isRendering: false,
      })),
    ),

  applyAutoRenderResult: (width, height, autoColorGroupIds, autoTones, durationMs, tabId) =>
    set((state) =>
      patchTabById(state, tabId ?? state.activeTabId, (tab) => {
        const expectedWidth = tab.settings.mapSizeX * MAP_TILE_SIZE;
        const expectedHeight = tab.settings.mapSizeY * MAP_TILE_SIZE;
        const expectedLen = expectedWidth * expectedHeight;
        if (
          width !== expectedWidth ||
          height !== expectedHeight ||
          autoColorGroupIds.length !== expectedLen ||
          autoTones.length !== expectedLen
        ) {
          return tab;
        }
        const resolved = computeResolved({
          autoWidth: width,
          autoHeight: height,
          autoColorGroupIds,
          autoTones,
          layers: tab.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        });
        return {
          ...tab,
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
    ),

  recomputeResolved: () =>
    set((state) =>
      patchActiveTab(state, (tab) => ({
        ...tab,
        ...computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        }),
      })),
    ),

  // === Tools, Painting, Flood Fill, Undo/Redo, Selection & Clipboard ===

  setActiveTool: (tool) => set({ activeTool: tool }),

  setFillMode: (mode) => set({ fillMode: mode }),

  setSelectionMode: (mode) => set({ selectionMode: mode }),

  setActiveColor: (colorGroupId, tone) =>
    set((state) => {
      if (!COLOR_GROUP_BY_ID.has(colorGroupId)) {
        return state;
      }
      return patchActiveTab(state, (tab) => ({
        ...tab,
        activeColor: {
          colorGroupId,
          tone: clampToneForStaircase(tone, tab.settings.staircaseMode),
        },
      }));
    }),

  setBrushSize: (size) =>
    set({ brushSize: Math.max(1, Math.min(32, Math.round(size))) }),

  commitPixelStroke: (changes, options) =>
    set((state) => {
      if (changes.length === 0) {
        return state;
      }
      return patchActiveTab(state, (tab) => {
        const activeLayerIndex = tab.layers.findIndex((l) => l.id === tab.activeLayerId);
        if (activeLayerIndex === -1) {
          return tab;
        }
        const activeLayer = tab.layers[activeLayerIndex];
        if (!activeLayer.visible) {
          return tab;
        }

        const maxIndex = tab.autoWidth * tab.autoHeight;
        const respectSelection = Boolean(options?.respectSelection) && tab.selection !== null;
        const collapsed = new Map<number, PixelOverride | undefined>();
        for (const change of changes) {
          const idx = change.index;
          if (!Number.isInteger(idx) || idx < 0 || idx >= maxIndex) {
            continue;
          }
          if (respectSelection && !isIndexInSelection(tab.selection, idx, tab.autoWidth)) {
            continue;
          }
          collapsed.set(idx, change.next);
        }

        const deltas: PixelDelta[] = [];
        for (const [index, rawNext] of collapsed) {
          const prev = activeLayer.pixels.get(index);
          const next = normalizeLayerPixelChange(
            activeLayer.kind,
            index,
            rawNext,
            tab.autoColorGroupIds,
          );
          if (!overridesEqual(prev, next)) {
            deltas.push({ index, prev, next });
          }
        }

        if (deltas.length === 0) {
          return tab;
        }

        const nextPixels = new Map(activeLayer.pixels);
        for (const delta of deltas) {
          if (delta.next === undefined) {
            nextPixels.delete(delta.index);
          } else {
            nextPixels.set(delta.index, clonePixelOverride(delta.next));
          }
        }

        const nextLayers = tab.layers.slice();
        nextLayers[activeLayerIndex] = {
          ...activeLayer,
          pixels: nextPixels,
        };
        const synced = syncLayerDerivedFields(nextLayers, tab.activeLayerId);

        const historyEntry: HistoryEntry = {
          kind: 'pixels',
          layerId: activeLayer.id,
          deltas,
        };

        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: synced.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        });

        return {
          ...tab,
          mode: 'canvas',
          ...synced,
          undoStack: pushHistoryEntry(tab.undoStack, historyEntry),
          redoStack: [],
          ...resolved,
        };
      });
    }),

  floodFillAt: (x, y, globalReplace) => {
    const state = get();
    const activeLayer = getActiveLayerFromTab(state);
    if (!activeLayer || !activeLayer.visible) {
      return false;
    }
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= state.autoWidth || iy < 0 || iy >= state.autoHeight) {
      return false;
    }
    const fillColorGroupId = state.activeColor.colorGroupId;
    if (!COLOR_GROUP_BY_ID.has(fillColorGroupId)) {
      return false;
    }
    const fillTone = clampToneForStaircase(
      state.activeColor.tone,
      state.settings.staircaseMode,
    );
    const layerBuf = resolveLayerBuffers(
      activeLayer,
      state.autoWidth,
      state.autoHeight,
      state.autoColorGroupIds,
      state.autoTones,
      state.settings.staircaseMode,
    );
    const effectiveGlobalReplace = globalReplace ?? (state.fillMode === 'global');
    const changes = computeFloodFillChanges({
      width: state.autoWidth,
      height: state.autoHeight,
      startX: ix,
      startY: iy,
      resolvedColorGroupIds: layerBuf.colorGroupIds,
      resolvedTones: layerBuf.tones,
      fillColorGroupId,
      fillTone,
      globalReplace: effectiveGlobalReplace,
      selectionMask: state.selection,
    });
    if (changes.length === 0) {
      return false;
    }
    const prevOverrides = state.overrides;
    state.commitPixelStroke(changes, { respectSelection: true });
    return get().overrides !== prevOverrides;
  },

  undo: () =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (tab.undoStack.length === 0) {
          return tab;
        }
        const entry = tab.undoStack[tab.undoStack.length - 1];
        const nextUndoStack = tab.undoStack.slice(0, -1);
        const nextRedoStack = pushHistoryEntry(tab.redoStack, entry);

        if (entry.kind === 'layers') {
          const restoredLayers = localizeTabLayers(
            restoreLayersFromSnapshot(entry.prevLayers),
            state.locale,
          ).layers;
          const synced = syncLayerDerivedFields(restoredLayers, entry.prevActiveLayerId);
          const resolved = computeResolved({
            autoWidth: tab.autoWidth,
            autoHeight: tab.autoHeight,
            autoColorGroupIds: tab.autoColorGroupIds,
            autoTones: tab.autoTones,
            layers: synced.layers,
            selectedBlocks: tab.selectedBlocks,
            rememberedBlocks: tab.rememberedBlocks,
            settings: tab.settings,
          });
          return {
            ...tab,
            ...synced,
            undoStack: nextUndoStack,
            redoStack: nextRedoStack,
            ...resolved,
          };
        }

        const layerIdx = tab.layers.findIndex((l) => l.id === entry.layerId);
        if (layerIdx === -1) {
          return {
            ...tab,
            undoStack: nextUndoStack,
            redoStack: nextRedoStack,
          };
        }

        const targetLayer = tab.layers[layerIdx];
        const nextPixels = new Map(targetLayer.pixels);
        for (const delta of entry.deltas) {
          if (delta.prev === undefined) {
            nextPixels.delete(delta.index);
          } else {
            nextPixels.set(delta.index, clonePixelOverride(delta.prev));
          }
        }

        const nextLayers = tab.layers.slice();
        nextLayers[layerIdx] = {
          ...targetLayer,
          pixels: nextPixels,
        };
        const synced = syncLayerDerivedFields(nextLayers, tab.activeLayerId);

        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: synced.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        });

        return {
          ...tab,
          ...synced,
          undoStack: nextUndoStack,
          redoStack: nextRedoStack,
          ...resolved,
        };
      }),
    ),

  redo: () =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (tab.redoStack.length === 0) {
          return tab;
        }
        const entry = tab.redoStack[tab.redoStack.length - 1];
        const nextRedoStack = tab.redoStack.slice(0, -1);
        const nextUndoStack = pushHistoryEntry(tab.undoStack, entry);

        if (entry.kind === 'layers') {
          const restoredLayers = localizeTabLayers(
            restoreLayersFromSnapshot(entry.nextLayers),
            state.locale,
          ).layers;
          const synced = syncLayerDerivedFields(restoredLayers, entry.nextActiveLayerId);
          const resolved = computeResolved({
            autoWidth: tab.autoWidth,
            autoHeight: tab.autoHeight,
            autoColorGroupIds: tab.autoColorGroupIds,
            autoTones: tab.autoTones,
            layers: synced.layers,
            selectedBlocks: tab.selectedBlocks,
            rememberedBlocks: tab.rememberedBlocks,
            settings: tab.settings,
          });
          return {
            ...tab,
            ...synced,
            undoStack: nextUndoStack,
            redoStack: nextRedoStack,
            ...resolved,
          };
        }

        const layerIdx = tab.layers.findIndex((l) => l.id === entry.layerId);
        if (layerIdx === -1) {
          return {
            ...tab,
            undoStack: nextUndoStack,
            redoStack: nextRedoStack,
          };
        }

        const targetLayer = tab.layers[layerIdx];
        const nextPixels = new Map(targetLayer.pixels);
        for (const delta of entry.deltas) {
          if (delta.next === undefined) {
            nextPixels.delete(delta.index);
          } else {
            nextPixels.set(delta.index, clonePixelOverride(delta.next));
          }
        }

        const nextLayers = tab.layers.slice();
        nextLayers[layerIdx] = {
          ...targetLayer,
          pixels: nextPixels,
        };
        const synced = syncLayerDerivedFields(nextLayers, tab.activeLayerId);

        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: synced.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        });

        return {
          ...tab,
          ...synced,
          undoStack: nextUndoStack,
          redoStack: nextRedoStack,
          ...resolved,
        };
      }),
    ),

  resetManualOverrides: () =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (
          tab.manualEditCount === 0 &&
          tab.undoStack.length === 0 &&
          tab.redoStack.length === 0 &&
          tab.floatingPaste === null
        ) {
          return tab;
        }
        const clearedLayers = tab.layers.map((layer) => ({
          ...layer,
          pixels: new Map<number, PixelOverride>(),
        }));
        const synced = syncLayerDerivedFields(clearedLayers, tab.activeLayerId);
        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: synced.layers,
          selectedBlocks: tab.selectedBlocks,
          rememberedBlocks: tab.rememberedBlocks,
          settings: tab.settings,
        });
        return {
          ...tab,
          ...synced,
          undoStack: [],
          redoStack: [],
          floatingPaste: null,
          ...resolved,
        };
      }),
    ),

  setSelection: (selection) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (selection === null) {
          return tab.selection === null ? tab : { ...tab, selection: null };
        }
        const nextSelection =
          'mask' in selection
            ? clampSelectionMask(selection, tab.autoWidth, tab.autoHeight)
            : createSelectionMaskFromRect(selection, tab.autoWidth, tab.autoHeight);
        return {
          ...tab,
          selection: nextSelection,
        };
      }),
    ),

  applySelectionRect: (rect, mode) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const effectiveMode = mode ?? state.selectionMode;
        const nextSelection = combineSelectionWithRect(
          tab.selection,
          rect,
          effectiveMode,
          tab.autoWidth,
          tab.autoHeight,
        );
        return {
          ...tab,
          selection: nextSelection,
        };
      }),
    ),

  deleteSelection: () => {
    const state = get();
    if (!state.selection) {
      return;
    }
    const activeLayer = getActiveLayerFromTab(state);
    if (!activeLayer || !activeLayer.visible) {
      return;
    }
    const changes = buildClearSelectionChanges(
      state.selection,
      state.autoWidth,
      state.autoHeight,
    );
    if (changes.length > 0) {
      state.commitPixelStroke(changes, { respectSelection: true });
    }
  },

  cutSelection: () => {
    const state = get();
    if (!state.selection) {
      return;
    }
    const activeLayer = getActiveLayerFromTab(state);
    if (!activeLayer || !activeLayer.visible) {
      return;
    }
    const patch = snapshotSelectionPatchFromLayer(
      state.selection,
      state.autoWidth,
      state.autoHeight,
      activeLayer,
      state.autoColorGroupIds,
      state.autoTones,
      state.settings.staircaseMode,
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
      get().commitPixelStroke(changes, { respectSelection: true });
    }
  },

  copySelection: () => {
    const state = get();
    if (!state.selection) {
      return;
    }
    const activeLayer = getActiveLayerFromTab(state);
    if (!activeLayer || !activeLayer.visible) {
      return;
    }
    const patch = snapshotSelectionPatchFromLayer(
      state.selection,
      state.autoWidth,
      state.autoHeight,
      activeLayer,
      state.autoColorGroupIds,
      state.autoTones,
      state.settings.staircaseMode,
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
      const clipboard = state.clipboard;
      return patchActiveTab(state, (tab) => {
        const activeLayer = getActiveLayerFromTab(tab);
        if (!activeLayer || !activeLayer.visible) {
          return tab;
        }
        const x = tab.selection
          ? tab.selection.bounds.x
          : Math.max(0, Math.floor((tab.autoWidth - clipboard.width) / 2));
        const y = tab.selection
          ? tab.selection.bounds.y
          : Math.max(0, Math.floor((tab.autoHeight - clipboard.height) / 2));
        return {
          ...tab,
          floatingPaste: {
            patch: clipboard,
            x,
            y,
          },
        };
      });
    }),

  moveFloatingPaste: (x, y) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (!tab.floatingPaste) {
          return tab;
        }
        return {
          ...tab,
          floatingPaste: {
            ...tab.floatingPaste,
            x: Math.round(x),
            y: Math.round(y),
          },
        };
      }),
    ),

  commitFloatingPaste: () => {
    const state = get();
    if (!state.floatingPaste) {
      return;
    }
    const activeLayer = getActiveLayerFromTab(state);
    if (!activeLayer || !activeLayer.visible) {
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
      state.commitPixelStroke(changes, { respectSelection: false });
    }
    set((curr) =>
      patchActiveTab(curr, (tab) =>
        tab.floatingPaste === null ? tab : { ...tab, floatingPaste: null },
      ),
    );
  },

  cancelFloatingPaste: () =>
    set((state) =>
      patchActiveTab(state, (tab) =>
        tab.floatingPaste === null ? tab : { ...tab, floatingPaste: null },
      ),
    ),

  pickColorAtPixel: (x, y) => {
    const state = get();
    const activeLayer = getActiveLayerFromTab(state);
    if (!activeLayer || !activeLayer.visible) {
      return false;
    }
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || ix >= state.autoWidth || iy < 0 || iy >= state.autoHeight) {
      return false;
    }
    const idx = iy * state.autoWidth + ix;
    const picked = resolveLayerPixelAt(
      activeLayer,
      idx,
      state.autoColorGroupIds,
      state.autoTones,
      state.settings.staircaseMode,
    );
    if (!picked || !COLOR_GROUP_BY_ID.has(picked.colorGroupId)) {
      return false;
    }
    const tone = clampToneForStaircase(picked.tone, state.settings.staircaseMode);
    set((curr) =>
      patchActiveTab(curr, (tab) => ({
        ...tab,
        activeColor: { colorGroupId: picked.colorGroupId, tone },
      })),
    );
    return true;
  },

  // === Multi-layer stack actions ===

  setActiveLayer: (layerId) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (tab.activeLayerId === layerId) {
          return tab;
        }
        const target = tab.layers.find((l) => l.id === layerId);
        if (!target) {
          return tab;
        }
        return {
          ...tab,
          activeLayerId: target.id,
          overrides: target.pixels,
        };
      }),
    ),

  createLayer: (options) => {
    const newId = generateLayerId();
    set((state) =>
      patchActiveTab(state, (tab) => {
        const customTrimmed = options?.name?.trim().slice(0, MAX_LAYER_NAME_LENGTH) ?? '';
        const hasCustomName = customTrimmed.length > 0;
        const nextIndex = hasCustomName ? undefined : getNextPaintLayerIndex(tab.layers);
        const newLayer: MapartLayer = {
          id: newId,
          name: hasCustomName
            ? customTrimmed
            : getDefaultPaintLayerName(nextIndex!, state.locale),
          customName: hasCustomName,
          ...(nextIndex !== undefined ? { defaultNameIndex: nextIndex } : {}),
          kind: 'paint',
          visible: true,
          pixels: new Map<number, PixelOverride>(),
        };

        const activeIdx = tab.layers.findIndex((l) => l.id === tab.activeLayerId);
        const insertIdx = activeIdx === -1 ? tab.layers.length : activeIdx + 1;
        const nextLayers = tab.layers.slice();
        nextLayers.splice(insertIdx, 0, newLayer);

        return applyLayerMutation(tab, nextLayers, newId);
      }),
    );
    return newId;
  },

  deleteLayer: (layerId) => {
    let deleted = false;
    set((state) =>
      patchActiveTab(state, (tab) => {
        if (tab.layers.length <= 1) {
          return tab;
        }
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx === -1) {
          return tab;
        }
        deleted = true;
        const nextLayers = tab.layers.filter((_, i) => i !== idx);
        const nextActiveLayerId =
          tab.activeLayerId === layerId
            ? nextLayers[Math.min(idx, nextLayers.length - 1)].id
            : tab.activeLayerId;
        return applyLayerMutation(tab, nextLayers, nextActiveLayerId);
      }),
    );
    return deleted;
  },

  toggleLayerVisibility: (layerId) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx === -1) {
          return tab;
        }
        const target = tab.layers[idx];
        const nextLayers = tab.layers.slice();
        nextLayers[idx] = { ...target, visible: !target.visible };
        return applyLayerMutation(tab, nextLayers, tab.activeLayerId);
      }),
    ),

  setLayerVisibility: (layerId, visible) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx === -1) {
          return tab;
        }
        const target = tab.layers[idx];
        if (target.visible === visible) {
          return tab;
        }
        const nextLayers = tab.layers.slice();
        nextLayers[idx] = { ...target, visible };
        return applyLayerMutation(tab, nextLayers, tab.activeLayerId);
      }),
    ),

  renameLayer: (layerId, name) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const trimmed = name.trim().slice(0, MAX_LAYER_NAME_LENGTH);
        if (!trimmed) {
          return tab;
        }
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx === -1) {
          return tab;
        }
        const target = tab.layers[idx];
        if (target.name === trimmed) {
          return tab;
        }
        const updatedLayer: MapartLayer = {
          id: target.id,
          name: trimmed,
          customName: true,
          kind: target.kind,
          visible: target.visible,
          pixels: target.pixels,
        };
        const nextLayers = tab.layers.slice();
        nextLayers[idx] = updatedLayer;
        return applyLayerMutation(tab, nextLayers, tab.activeLayerId, { recomposite: false });
      }),
    ),

  reorderLayer: (fromIndex, toIndex) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const len = tab.layers.length;
        if (
          !Number.isInteger(fromIndex) ||
          !Number.isInteger(toIndex) ||
          fromIndex < 0 ||
          fromIndex >= len ||
          toIndex < 0 ||
          toIndex >= len ||
          fromIndex === toIndex
        ) {
          return tab;
        }
        const nextLayers = tab.layers.slice();
        const [moved] = nextLayers.splice(fromIndex, 1);
        nextLayers.splice(toIndex, 0, moved);
        return applyLayerMutation(tab, nextLayers, tab.activeLayerId);
      }),
    ),

  moveLayerUp: (layerId) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx === -1 || idx >= tab.layers.length - 1) {
          return tab;
        }
        const nextLayers = tab.layers.slice();
        const [moved] = nextLayers.splice(idx, 1);
        nextLayers.splice(idx + 1, 0, moved);
        return applyLayerMutation(tab, nextLayers, tab.activeLayerId);
      }),
    ),

  moveLayerDown: (layerId) =>
    set((state) =>
      patchActiveTab(state, (tab) => {
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx <= 0) {
          return tab;
        }
        const nextLayers = tab.layers.slice();
        const [moved] = nextLayers.splice(idx, 1);
        nextLayers.splice(idx - 1, 0, moved);
        return applyLayerMutation(tab, nextLayers, tab.activeLayerId);
      }),
    ),

  duplicateLayer: (layerId) => {
    let duplicatedId: string | null = null;
    set((state) =>
      patchActiveTab(state, (tab) => {
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx === -1) {
          return tab;
        }
        const src = tab.layers[idx];
        const newId = generateLayerId();
        duplicatedId = newId;

        const clonedPixels = new Map<number, PixelOverride>();
        if (src.kind === 'paint') {
          for (const [pixelIdx, ov] of src.pixels) {
            if (ov.kind === 'paint') {
              clonedPixels.set(pixelIdx, clonePixelOverride(ov));
            }
          }
        } else {
          // Bake 'auto' layer into a 'paint' layer (max 1 live 'auto' layer per tab)
          const baked = resolveLayerBuffers(
            src,
            tab.autoWidth,
            tab.autoHeight,
            tab.autoColorGroupIds,
            tab.autoTones,
            tab.settings.staircaseMode,
          );
          for (let i = 0; i < baked.colorGroupIds.length; i++) {
            const cg = baked.colorGroupIds[i];
            if (cg >= 0) {
              clonedPixels.set(i, {
                kind: 'paint',
                colorGroupId: cg,
                tone: TONE_INDEX_TO_KEY[baked.tones[i]] ?? 'normal',
              });
            }
          }
        }

        const copyLayer: MapartLayer = {
          id: newId,
          name: getDuplicateLayerName(src.name, state.locale),
          customName: true,
          kind: 'paint',
          visible: src.visible,
          pixels: clonedPixels,
        };

        const nextLayers = tab.layers.slice();
        nextLayers.splice(idx + 1, 0, copyLayer);
        return applyLayerMutation(tab, nextLayers, newId);
      }),
    );
    return duplicatedId;
  },

  mergeLayerDown: (layerId) => {
    let merged = false;
    set((state) =>
      patchActiveTab(state, (tab) => {
        const idx = tab.layers.findIndex((l) => l.id === layerId);
        if (idx <= 0) {
          return tab;
        }
        const top = tab.layers[idx];
        const bottom = tab.layers[idx - 1];
        merged = true;

        const mergedPixels = new Map<number, PixelOverride>();
        for (const [pixelIdx, ov] of bottom.pixels) {
          mergedPixels.set(pixelIdx, clonePixelOverride(ov));
        }

        if (top.kind === 'paint') {
          for (const [pixelIdx, ov] of top.pixels) {
            if (ov.kind === 'paint') {
              mergedPixels.set(pixelIdx, clonePixelOverride(ov));
            }
          }
        } else {
          // top.kind === 'auto' over bottom ('paint' or defensive 'auto')
          const topBuf = resolveLayerBuffers(
            top,
            tab.autoWidth,
            tab.autoHeight,
            tab.autoColorGroupIds,
            tab.autoTones,
            tab.settings.staircaseMode,
          );
          for (let i = 0; i < topBuf.colorGroupIds.length; i++) {
            const cg = topBuf.colorGroupIds[i];
            if (cg >= 0) {
              mergedPixels.set(i, {
                kind: 'paint',
                colorGroupId: cg,
                tone: TONE_INDEX_TO_KEY[topBuf.tones[i]] ?? 'normal',
              });
            }
          }
        }

        const mergedBottom: MapartLayer = {
          ...bottom,
          pixels: mergedPixels,
        };
        const nextLayers = tab.layers.slice();
        nextLayers.splice(idx - 1, 2, mergedBottom);

        return applyLayerMutation(tab, nextLayers, mergedBottom.id);
      }),
    );
    return merged;
  },

  // === Palette highlight & rare-block trim ===

  disableRareColorGroups: (maxCountExclusive) => {
    if (!Number.isFinite(maxCountExclusive) || maxCountExclusive <= 1) {
      return { disabledCount: 0, skippedLast: false };
    }
    const state = get();
    const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
    if (!activeTab) {
      return { disabledCount: 0, skippedLast: false };
    }

    const enabledIds: number[] = [];
    const candidates: Array<{ id: number; count: number }> = [];

    for (const group of PALETTE_DATA.colorGroups) {
      const currentBlock = activeTab.selectedBlocks[group.id];
      if (currentBlock !== null && currentBlock !== undefined) {
        enabledIds.push(group.id);
        const count = activeTab.materialCounts.byColorGroup[group.id] ?? 0;
        if (count > 0 && count < maxCountExclusive) {
          candidates.push({ id: group.id, count });
        }
      }
    }

    if (candidates.length === 0) {
      return { disabledCount: 0, skippedLast: false };
    }

    let skippedLast = false;
    let toDisable = candidates;

    if (candidates.length >= enabledIds.length) {
      skippedLast = true;
      let keepIndex = 0;
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].count > candidates[keepIndex].count) {
          keepIndex = i;
        }
      }
      toDisable = candidates.filter((_, i) => i !== keepIndex);
    }

    if (toDisable.length === 0) {
      return { disabledCount: 0, skippedLast };
    }

    const disableSet = new Set(toDisable.map((c) => c.id));
    set((curr) =>
      patchActiveTab(curr, (tab) => {
        const nextSelected = { ...tab.selectedBlocks };
        const nextRemembered = { ...tab.rememberedBlocks };
        for (const groupId of disableSet) {
          const current = tab.selectedBlocks[groupId];
          if (current) {
            nextRemembered[groupId] = current;
          }
          nextSelected[groupId] = null;
        }
        const resolved = computeResolved({
          autoWidth: tab.autoWidth,
          autoHeight: tab.autoHeight,
          autoColorGroupIds: tab.autoColorGroupIds,
          autoTones: tab.autoTones,
          layers: tab.layers,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          settings: tab.settings,
        });
        return {
          ...tab,
          selectedBlocks: nextSelected,
          rememberedBlocks: nextRemembered,
          ...resolved,
        };
      }),
    );

    return { disabledCount: toDisable.length, skippedLast };
  },

  setHighlightedColorGroup: (colorGroupId) =>
    set((state) => {
      if (colorGroupId !== null && !COLOR_GROUP_BY_ID.has(colorGroupId)) {
        return state;
      }
      return patchActiveTab(state, (tab) =>
        tab.highlightedColorGroupId === colorGroupId
          ? tab
          : { ...tab, highlightedColorGroupId: colorGroupId },
      );
    }),

  // === Modals & mobile drawers ===

  setReplaceConfirmModalOpen: (open) => set({ replaceConfirmModalOpen: open }),
  setCropperModalOpen: (open) => set({ cropperModalOpen: open }),
  setExportModalOpen: (open) => set({ exportModalOpen: open }),
  setMaterialsModalOpen: (open) => set({ materialsModalOpen: open }),
  setPreview3dModalOpen: (open) => set({ preview3dModalOpen: open }),
  setMobilePanel: (panel) => set({ mobilePanel: panel }),
}));

// === Persistence & Hydration ===

let persistenceInitialized = false;
let persistenceGeneration = 0;
let persistenceCleanup: (() => void) | null = null;

function buildPersistedImagePayload(
  sourceImage: SourceImageState | null,
): PersistedImagePayload | null {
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

function serializeTabMeta(tab: MapartTab): PersistedTabMeta {
  return {
    id: tab.id,
    title: tab.title,
    customTitle: tab.customTitle,
    mode: tab.mode,
    settings: tab.settings,
    selectedBlocks: tab.selectedBlocks,
    rememberedBlocks: tab.rememberedBlocks,
    exportDescription: tab.exportDescription,
    floatingToolbarLayout: tab.floatingToolbarLayout,
  };
}

function buildPersistedLocalStateV2(
  state: MapartStoreState,
): Omit<PersistedLocalStateV2, 'version'> {
  return {
    locale: state.locale,
    theme: state.theme,
    activeTabId: state.activeTabId,
    tabs: state.tabs.map(serializeTabMeta),
    customPresets: state.customPresets,
    paletteSortField: state.paletteSortField,
    paletteSortDirection: state.paletteSortDirection,
    countDisplayMode: state.countDisplayMode,
    collapsedSettingsSections: state.collapsedSettingsSections,
    leftSidebarOpen: state.leftSidebarOpen,
    rightSidebarOpen: state.rightSidebarOpen,
    rightSidebarTab: state.rightSidebarTab,
    exportPreferences: state.exportPreferences,
  };
}

function didPersistedTabsMetaChange(
  nextTabs: readonly MapartTab[],
  prevTabs: readonly MapartTab[],
): boolean {
  if (nextTabs === prevTabs) {
    return false;
  }
  if (nextTabs.length !== prevTabs.length) {
    return true;
  }
  for (let i = 0; i < nextTabs.length; i++) {
    const a = nextTabs[i];
    const b = prevTabs[i];
    if (
      a.id !== b.id ||
      a.title !== b.title ||
      a.customTitle !== b.customTitle ||
      a.mode !== b.mode ||
      a.settings !== b.settings ||
      a.selectedBlocks !== b.selectedBlocks ||
      a.rememberedBlocks !== b.rememberedBlocks ||
      a.exportDescription !== b.exportDescription ||
      a.floatingToolbarLayout !== b.floatingToolbarLayout
    ) {
      return true;
    }
  }
  return false;
}

function didTabsFloatingToolbarLayoutChange(
  nextTabs: readonly MapartTab[],
  prevTabs: readonly MapartTab[],
): boolean {
  if (nextTabs === prevTabs) {
    return false;
  }
  const prevById = new Map<string, FloatingToolbarLayout>();
  for (const t of prevTabs) {
    prevById.set(t.id, t.floatingToolbarLayout);
  }
  for (const t of nextTabs) {
    const prevLayout = prevById.get(t.id);
    if (prevLayout !== undefined && prevLayout !== t.floatingToolbarLayout) {
      return true;
    }
  }
  return false;
}

async function decodePersistedImage(
  image: PersistedImagePayload | null,
): Promise<SourceImageState | null> {
  if (!image) {
    return null;
  }
  try {
    if (image.blob) {
      return await decodeBlobToSource(image.blob, image.name);
    }
    if (image.rgba) {
      return rgbaBufferToSourceState(image.name, image.width, image.height, image.rgba);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resets persistence subscription and timers (primarily for isolated unit tests).
 */
export function resetStorePersistenceForTests(): void {
  persistenceGeneration += 1;
  if (persistenceCleanup) {
    persistenceCleanup();
    persistenceCleanup = null;
  }
  cancelAllPendingTabIdbTimers();
  persistenceInitialized = false;
}

/**
 * Hydrate persisted settings/tabs (localStorage v2 with v1 migration) and per-tab images/overrides
 * (IndexedDB), then attach debounced auto-save subscriptions. Idempotent across React StrictMode mounts.
 */
export async function initializeStorePersistence(): Promise<void> {
  if (persistenceInitialized) {
    return;
  }
  persistenceInitialized = true;
  const generation = ++persistenceGeneration;

  const defaults = createDefaultSettings();
  const defaultSelected = buildDefaultSelectedBlocks();
  const defaultRemembered = buildRememberedBlocks();
  const savedLocal = loadLocalStateV2(defaults, defaultSelected, defaultRemembered);

  useMapartStore.setState((state) => {
    const nextLocale = savedLocal?.locale ?? state.locale;
    const nextTheme = savedLocal?.theme ?? state.theme;
    const nextCustomPresets = savedLocal?.customPresets ?? state.customPresets;
    const nextSortField = savedLocal?.paletteSortField ?? state.paletteSortField;
    const nextSortDir = savedLocal?.paletteSortDirection ?? state.paletteSortDirection;
    const nextCountMode = savedLocal?.countDisplayMode ?? state.countDisplayMode;
    const nextCollapsedSections =
      savedLocal?.collapsedSettingsSections ?? state.collapsedSettingsSections;
    const nextLeftOpen = savedLocal?.leftSidebarOpen ?? state.leftSidebarOpen;
    const nextRightOpen = savedLocal?.rightSidebarOpen ?? state.rightSidebarOpen;
    const nextRightSidebarTab = savedLocal?.rightSidebarTab ?? state.rightSidebarTab;
    const nextExportPrefs = savedLocal?.exportPreferences ?? state.exportPreferences;

    const globalPatch: Partial<MapartStoreState> = {
      locale: nextLocale,
      theme: nextTheme,
      customPresets: nextCustomPresets,
      paletteSortField: nextSortField,
      paletteSortDirection: nextSortDir,
      countDisplayMode: nextCountMode,
      collapsedSettingsSections: nextCollapsedSections,
      leftSidebarOpen: nextLeftOpen,
      rightSidebarOpen: nextRightOpen,
      rightSidebarTab: nextRightSidebarTab,
      exportPreferences: nextExportPrefs,
    };

    if (savedLocal?.tabs && savedLocal.tabs.length > 0) {
      const hydratedTabs = savedLocal.tabs.map((meta) =>
        createMapartTab({
          id: meta.id,
          title: meta.title,
          customTitle: meta.customTitle,
          mode: meta.mode,
          locale: nextLocale,
          settings: meta.settings,
          selectedBlocks: meta.selectedBlocks,
          rememberedBlocks: meta.rememberedBlocks,
          exportDescription: meta.exportDescription,
          floatingToolbarLayout: meta.floatingToolbarLayout,
        }),
      );
      const activeTab =
        hydratedTabs.find((t) => t.id === savedLocal.activeTabId) ?? hydratedTabs[0];

      return {
        ...globalPatch,
        tabs: hydratedTabs,
        ...mirrorTabToRoot(activeTab),
      };
    }

    if (nextLocale !== state.locale) {
      const nextTabs = state.tabs.map((tab) => {
        const nextTitle = tab.customTitle
          ? tab.title
          : localizeDefaultTabTitle(tab.title, nextLocale);
        const { layers: nextLayers } = localizeTabLayers(tab.layers, nextLocale);
        return {
          ...tab,
          title: nextTitle,
          layers: nextLayers,
        };
      });
      const activeTab = nextTabs.find((t) => t.id === state.activeTabId) ?? nextTabs[0];
      return {
        ...globalPatch,
        tabs: nextTabs,
        ...mirrorTabToRoot(activeTab),
      };
    }

    return globalPatch;
  });

  // Register subscription + lifecycle flush BEFORE async IndexedDB load so early user
  // interactions during IDB read / image decode are never lost.
  let localTimer: ReturnType<typeof setTimeout> | null = null;
  let isApplyingIdbHydration = false;

  const flushLocalState = () => {
    if (localTimer !== null) {
      clearTimeout(localTimer);
      localTimer = null;
    }
    saveLocalStateV2(buildPersistedLocalStateV2(useMapartStore.getState()));
  };

  const scheduleTabIdbSave = (tabId: string) => {
    cancelPendingTabIdbTimer(tabId);
    const timer = setTimeout(() => {
      pendingTabIdbTimers.delete(tabId);
      const liveTab = useMapartStore.getState().tabs.find((t) => t.id === tabId);
      if (!liveTab) {
        return;
      }
      void saveTabProjectToIndexedDB(tabId, {
        image: buildPersistedImagePayload(liveTab.sourceImage),
        overrides: Array.from(liveTab.overrides.entries()),
        layers: liveTab.layers.map(serializeLayerToRecord),
        activeLayerId: liveTab.activeLayerId,
      });
    }, 500);
    pendingTabIdbTimers.set(tabId, timer);
  };

  const handlePageHide = () => {
    if (localTimer !== null) {
      flushLocalState();
    }
  };

  const handleVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden' &&
      localTimer !== null
    ) {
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
    const toolbarLayoutChanged = didTabsFloatingToolbarLayoutChange(state.tabs, prev.tabs);
    const localChanged =
      toolbarLayoutChanged ||
      state.locale !== prev.locale ||
      state.theme !== prev.theme ||
      state.activeTabId !== prev.activeTabId ||
      state.customPresets !== prev.customPresets ||
      state.paletteSortField !== prev.paletteSortField ||
      state.paletteSortDirection !== prev.paletteSortDirection ||
      state.countDisplayMode !== prev.countDisplayMode ||
      state.collapsedSettingsSections !== prev.collapsedSettingsSections ||
      state.leftSidebarOpen !== prev.leftSidebarOpen ||
      state.rightSidebarOpen !== prev.rightSidebarOpen ||
      state.rightSidebarTab !== prev.rightSidebarTab ||
      state.exportPreferences !== prev.exportPreferences ||
      didPersistedTabsMetaChange(state.tabs, prev.tabs);

    if (toolbarLayoutChanged) {
      flushLocalState();
    } else if (localChanged) {
      if (localTimer !== null) {
        clearTimeout(localTimer);
      }
      localTimer = setTimeout(flushLocalState, 120);
    }

    if (!isApplyingIdbHydration && state.tabs !== prev.tabs) {
      const prevById = new Map<string, MapartTab>();
      for (const t of prev.tabs) {
        prevById.set(t.id, t);
      }
      for (const tab of state.tabs) {
        const prevTab = prevById.get(tab.id);
        if (!prevTab) {
          if (tab.sourceImage !== null || tab.manualEditCount > 0 || tab.layers.length > 1) {
            scheduleTabIdbSave(tab.id);
          }
        } else if (
          tab.sourceImage !== prevTab.sourceImage ||
          tab.layers !== prevTab.layers ||
          tab.activeLayerId !== prevTab.activeLayerId
        ) {
          scheduleTabIdbSave(tab.id);
        }
      }
    }
  });

  persistenceCleanup = () => {
    unsubscribe();
    if (localTimer !== null) {
      clearTimeout(localTimer);
      localTimer = null;
    }
    cancelAllPendingTabIdbTimers();
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', handlePageHide);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };

  // Track references before async IndexedDB read so user actions win over stale hydration
  const initialSnapshot = useMapartStore.getState().tabs;
  const preIdbTabRefs = new Map<
    string,
    { sourceImage: SourceImageState | null; layers: MapartLayer[]; activeLayerId: string }
  >();
  for (const tab of initialSnapshot) {
    preIdbTabRefs.set(tab.id, {
      sourceImage: tab.sourceImage,
      layers: tab.layers,
      activeLayerId: tab.activeLayerId,
    });
  }
  const tabIdsToHydrate = initialSnapshot.map((t) => t.id);

  try {
    const recordsByTabId = new Map<string, PersistedProjectRecord>();

    if (savedLocal?.migratedFromV1) {
      const legacyRecord = await loadProjectFromIndexedDB();
      if (generation !== persistenceGeneration) {
        return;
      }
      if (legacyRecord) {
        await saveTabProjectToIndexedDB(MIGRATED_V1_TAB_ID, {
          image: legacyRecord.image,
          overrides: legacyRecord.overrides,
          ...(legacyRecord.layers ? { layers: legacyRecord.layers } : {}),
          ...(legacyRecord.activeLayerId ? { activeLayerId: legacyRecord.activeLayerId } : {}),
        });
        await clearProjectInIndexedDB();
        recordsByTabId.set(MIGRATED_V1_TAB_ID, legacyRecord);
      } else {
        const existingTabRecord = await loadTabProjectFromIndexedDB(MIGRATED_V1_TAB_ID);
        if (existingTabRecord) {
          recordsByTabId.set(MIGRATED_V1_TAB_ID, existingTabRecord);
        }
      }
    } else {
      const loaded = await Promise.all(
        tabIdsToHydrate.map(async (tabId) => ({
          tabId,
          record: await loadTabProjectFromIndexedDB(tabId),
        })),
      );
      if (generation !== persistenceGeneration) {
        return;
      }
      for (const entry of loaded) {
        if (entry.record) {
          recordsByTabId.set(entry.tabId, entry.record);
        }
      }

      // Fallback migration if localStorage was absent/cleared while a legacy 'current' IDB record exists
      if (savedLocal === null && recordsByTabId.size === 0 && tabIdsToHydrate.length === 1) {
        const legacyRecord = await loadProjectFromIndexedDB();
        if (generation !== persistenceGeneration) {
          return;
        }
        if (legacyRecord) {
          const targetTabId = tabIdsToHydrate[0];
          await saveTabProjectToIndexedDB(targetTabId, {
            image: legacyRecord.image,
            overrides: legacyRecord.overrides,
            ...(legacyRecord.layers ? { layers: legacyRecord.layers } : {}),
            ...(legacyRecord.activeLayerId ? { activeLayerId: legacyRecord.activeLayerId } : {}),
          });
          await clearProjectInIndexedDB();
          recordsByTabId.set(targetTabId, legacyRecord);
        }
      }
    }

    if (recordsByTabId.size > 0) {
      const decodedEntries = await Promise.all(
        Array.from(recordsByTabId.entries()).map(async ([tabId, record]) => ({
          tabId,
          record,
          restoredImage: await decodePersistedImage(record.image),
        })),
      );

      if (generation !== persistenceGeneration) {
        for (const entry of decodedEntries) {
          revokePreviewUrlIfBlob(entry.restoredImage?.previewUrl);
        }
        return;
      }

      const decodedByTabId = new Map(decodedEntries.map((e) => [e.tabId, e]));

      isApplyingIdbHydration = true;
      try {
        useMapartStore.setState((state) => {
          const usedTabIds = new Set<string>();
          let anyChanged = false;

          const nextTabs = state.tabs.map((tab): MapartTab => {
            const hydrated = decodedByTabId.get(tab.id);
            if (!hydrated) {
              return tab;
            }
            usedTabIds.add(tab.id);
            const preRef = preIdbTabRefs.get(tab.id);
            const canRestoreImage =
              preRef !== undefined &&
              tab.sourceImage === preRef.sourceImage &&
              hydrated.restoredImage !== null;
            const tabLayersUntouched =
              preRef !== undefined &&
              tab.layers === preRef.layers &&
              tab.activeLayerId === preRef.activeLayerId;
            const hasPersistedLayers =
              hydrated.record.layers !== undefined && hydrated.record.layers.length > 0;
            const hasLegacyOverrides =
              !hasPersistedLayers && hydrated.record.overrides.length > 0;
            const canRestoreLayers =
              tabLayersUntouched && (hasPersistedLayers || hasLegacyOverrides || canRestoreImage);

            if (!canRestoreImage && !canRestoreLayers) {
              revokePreviewUrlIfBlob(hydrated.restoredImage?.previewUrl);
              return tab;
            }
            if (!canRestoreImage && hydrated.restoredImage) {
              revokePreviewUrlIfBlob(hydrated.restoredImage.previewUrl);
            }

            const maxIndex = tab.autoWidth * tab.autoHeight;
            const nextSourceImage = canRestoreImage ? hydrated.restoredImage : tab.sourceImage;

            let nextLayers = tab.layers;
            let nextActiveLayerId = tab.activeLayerId;

            if (canRestoreLayers) {
              if (hasPersistedLayers && hydrated.record.layers) {
                const built = buildLayersFromPersisted(
                  hydrated.record.layers,
                  maxIndex,
                  state.locale,
                );
                if (built.length > 0) {
                  nextLayers = built;
                  nextActiveLayerId =
                    sanitizeActiveLayerId(hydrated.record.activeLayerId, hydrated.record.layers) ??
                    built[built.length - 1].id;
                }
              } else {
                // Legacy IDB migration: wrap overrides into 1 base layer
                const isAutoBase = nextSourceImage !== null;
                const pixels = new Map<number, PixelOverride>();
                for (const [idx, ov] of hydrated.record.overrides) {
                  if (idx >= 0 && idx < maxIndex) {
                    if (!isAutoBase && ov.kind === 'empty') {
                      continue;
                    }
                    pixels.set(idx, clonePixelOverride(ov));
                  }
                }
                const baseLayer = createDefaultBaseLayer(nextSourceImage, state.locale, pixels);
                nextLayers = [baseLayer];
                nextActiveLayerId = baseLayer.id;
              }
            }

            const synced = syncLayerDerivedFields(nextLayers, nextActiveLayerId);
            const resolved = computeResolved({
              autoWidth: tab.autoWidth,
              autoHeight: tab.autoHeight,
              autoColorGroupIds: tab.autoColorGroupIds,
              autoTones: tab.autoTones,
              layers: synced.layers,
              selectedBlocks: tab.selectedBlocks,
              rememberedBlocks: tab.rememberedBlocks,
              settings: tab.settings,
            });

            let nextTitle = tab.title;
            if (
              savedLocal?.migratedFromV1 &&
              canRestoreImage &&
              hydrated.restoredImage &&
              !tab.customTitle
            ) {
              const extracted = stripFileExtension(hydrated.restoredImage.name);
              if (extracted) {
                nextTitle = extracted;
              }
            }

            anyChanged = true;
            return {
              ...tab,
              title: nextTitle,
              mode:
                nextSourceImage !== null ||
                synced.manualEditCount > 0 ||
                synced.layers.length > 1 ||
                tab.mode === 'canvas'
                  ? 'canvas'
                  : 'new',
              sourceImage: nextSourceImage,
              ...synced,
              ...resolved,
            };
          });

          // Revoke decoded images for any tabs that were closed while IDB was loading
          for (const entry of decodedEntries) {
            if (!usedTabIds.has(entry.tabId)) {
              revokePreviewUrlIfBlob(entry.restoredImage?.previewUrl);
            }
          }

          if (!anyChanged) {
            return state;
          }

          const activeTab =
            nextTabs.find((t) => t.id === state.activeTabId) ?? nextTabs[0];
          return {
            tabs: nextTabs,
            ...mirrorTabToRoot(activeTab),
          };
        });
      } finally {
        isApplyingIdbHydration = false;
      }
    }

    if (savedLocal?.migratedFromV1 && generation === persistenceGeneration) {
      flushLocalState();
    }
  } finally {
    if (generation === persistenceGeneration) {
      useMapartStore.setState({ projectHydrated: true });
    }
  }
}
