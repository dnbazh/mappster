import JSZip from 'jszip';
import {
  sanitizeActiveLayerId,
  sanitizeOverrideEntry,
  sanitizePersistedLayers,
  sanitizeRememberedBlocks,
  sanitizeSelectedBlocks,
  sanitizeSettings,
} from '../store/persistence';
import type {
  PersistedLayerRecord,
  PixelOverride,
  RenderSettings,
  TabMode,
} from '../types/mapart';
import type {
  ImportedTabData,
  MapartTab,
  SourceImageState,
} from '../types/store';

export const PROJECT_FILE_EXTENSION = '.mappster';
export const PROJECT_ARCHIVE_VERSION = 1;

const MAX_ARCHIVE_TABS = 50;
const MAX_RGBA_DIMENSION = 16384;
const MAX_RGBA_PIXELS = 64_000_000;
const SEGMENT_SIZE = 128;

const ALLOWED_IMAGE_MIME_TYPES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

export interface ExportProjectArchiveParams {
  tabs: readonly MapartTab[];
  getSourceBlob?: (source: SourceImageState) => Blob | undefined;
}

export interface ImportProjectArchiveParams {
  data: ArrayBuffer | Uint8Array;
  decodeImageBlob?: (blob: Blob, name: string) => Promise<SourceImageState>;
  defaultSettings: RenderSettings;
  defaultSelectedBlocks: Record<number, string | null>;
  defaultRememberedBlocks: Record<number, string>;
}

interface ProjectManifestTab {
  title: string;
  customTitle: boolean;
  mode: TabMode;
  exportDescription: string;
  settings: RenderSettings;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;
  overrides: Array<[number, PixelOverride]>;
  layers?: PersistedLayerRecord[];
  activeLayerId?: string;
  imageFile: string | null;
  imageName: string | null;
  imageEncoding: 'blob' | 'rgba' | null;
  imageMimeType?: string;
  imageWidth?: number;
  imageHeight?: number;
}

interface ProjectManifestV1 {
  version: typeof PROJECT_ARCHIVE_VERSION;
  app: 'Mappster';
  exportedAt: string;
  tabs: ProjectManifestTab[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeMimeType(mimeType: string): string {
  return mimeType.toLowerCase().split(';')[0].trim();
}

function revokeBlobPreviewUrl(url: string | undefined): void {
  if (
    typeof url === 'string' &&
    url.startsWith('blob:') &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup errors on already-revoked URLs
    }
  }
}

function extensionForMimeType(mimeType: string): string {
  const normalized = normalizeMimeType(mimeType);
  switch (normalized) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'image/bmp':
      return 'bmp';
    case 'image/avif':
      return 'avif';
    case 'image/x-icon':
    case 'image/vnd.microsoft.icon':
      return 'ico';
    case 'image/png':
    default:
      return 'png';
  }
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Failed to read image Blob as ArrayBuffer'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image Blob'));
    reader.readAsArrayBuffer(blob);
  });
}

async function tryEncodeRgbaToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<Blob | null> {
  if (
    typeof document === 'undefined' ||
    typeof ImageData === 'undefined' ||
    width <= 0 ||
    height <= 0 ||
    rgba.length < width * height * 4
  ) {
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    const copy = new Uint8ClampedArray(width * height * 4);
    copy.set(rgba.subarray(0, width * height * 4));
    ctx.putImageData(new ImageData(copy, width, height), 0, 0);

    return await new Promise<Blob | null>((resolve) => {
      if (typeof canvas.toBlob !== 'function') {
        resolve(null);
        return;
      }
      canvas.toBlob((blob) => {
        resolve(blob && blob.size > 0 ? blob : null);
      }, 'image/png');
    });
  } catch {
    return null;
  }
}

function buildRgbaPreviewUrl(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): string {
  if (
    typeof document === 'undefined' ||
    typeof ImageData === 'undefined' ||
    width <= 0 ||
    height <= 0 ||
    rgba.length < width * height * 4
  ) {
    return '';
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return '';
    }
    const copy = new Uint8ClampedArray(width * height * 4);
    copy.set(rgba.subarray(0, width * height * 4));
    ctx.putImageData(new ImageData(copy, width, height), 0, 0);
    return typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
  } catch {
    return '';
  }
}

async function decodeImageBlobInBrowser(
  blob: Blob,
  name: string,
): Promise<SourceImageState> {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error(
      'Cannot decode compressed image blob: decodeImageBlob callback is required outside browser DOM',
    );
  }

  const previewUrl = URL.createObjectURL(blob);
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Failed to acquire 2D canvas context while decoding archive image');
        }
        ctx.drawImage(bitmap, 0, 0);
        const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        return {
          name,
          width: bitmap.width,
          height: bitmap.height,
          previewUrl,
          rgba: new Uint8ClampedArray(imageData.data),
        };
      } finally {
        bitmap.close();
      }
    }

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to decode image "${name}"`));
      el.src = previewUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context while decoding archive image');
    }
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, width, height);
    return {
      name,
      width,
      height,
      previewUrl,
      rgba: new Uint8ClampedArray(imageData.data),
    };
  } catch (err) {
    if (typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrl);
    }
    throw err;
  }
}

function validateArchiveImagePath(rawPath: unknown): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new Error('Invalid project archive: imageFile must be a non-empty string');
  }
  if (
    rawPath.includes('\0') ||
    rawPath.includes('\\') ||
    rawPath.includes('..') ||
    !rawPath.startsWith('images/')
  ) {
    throw new Error(`Invalid project archive: unsafe imageFile path "${rawPath}"`);
  }
  const segments = rawPath.split('/');
  if (segments.length < 2) {
    throw new Error(`Invalid project archive: invalid imageFile path "${rawPath}"`);
  }
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new Error(`Invalid project archive: unsafe imageFile path "${rawPath}"`);
    }
  }
  return rawPath;
}

/**
 * Exports one or more Mappster workspace tabs into a portable `.mappster` ZIP archive.
 */
export async function exportProjectArchive(
  params: ExportProjectArchiveParams,
): Promise<Uint8Array> {
  const { tabs, getSourceBlob } = params;
  if (!Array.isArray(tabs) || tabs.length === 0) {
    throw new Error('Cannot export empty project archive: at least 1 tab is required');
  }

  const zip = new JSZip();
  const manifestTabs: ProjectManifestTab[] = [];

  for (let i = 0; i < tabs.length; i++) {
    const tab: MapartTab = tabs[i];
    let imageFile: string | null = null;
    let imageName: string | null = null;
    let imageEncoding: 'blob' | 'rgba' | null = null;
    let imageMimeType: string | undefined;
    let imageWidth: number | undefined;
    let imageHeight: number | undefined;

    if (tab.sourceImage) {
      const src = tab.sourceImage;
      imageName = src.name;
      imageWidth = src.width;
      imageHeight = src.height;

      const existingBlob = getSourceBlob?.(src);
      const normalizedBlobMime = existingBlob ? normalizeMimeType(existingBlob.type) : '';
      if (existingBlob && ALLOWED_IMAGE_MIME_TYPES.has(normalizedBlobMime)) {
        const ext = extensionForMimeType(normalizedBlobMime);
        imageFile = `images/tab_${i}.${ext}`;
        imageEncoding = 'blob';
        imageMimeType = normalizedBlobMime;
        const bytes = await blobToUint8Array(existingBlob);
        zip.file(imageFile, bytes, { compression: 'STORE' });
      } else {
        const pngBlob = await tryEncodeRgbaToPngBlob(src.rgba, src.width, src.height);
        if (pngBlob) {
          imageFile = `images/tab_${i}.png`;
          imageEncoding = 'blob';
          imageMimeType = 'image/png';
          const bytes = await blobToUint8Array(pngBlob);
          zip.file(imageFile, bytes, { compression: 'STORE' });
        } else {
          imageFile = `images/tab_${i}.rgba`;
          imageEncoding = 'rgba';
          const rgbaBytes = new Uint8Array(
            src.rgba.buffer,
            src.rgba.byteOffset,
            src.rgba.byteLength,
          );
          zip.file(imageFile, rgbaBytes, { compression: 'DEFLATE' });
        }
      }
    }

    const serializedLayers: PersistedLayerRecord[] = tab.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      ...(layer.customName !== undefined ? { customName: layer.customName } : {}),
      ...(layer.defaultNameIndex !== undefined ? { defaultNameIndex: layer.defaultNameIndex } : {}),
      kind: layer.kind,
      visible: layer.visible,
      pixels: Array.from(layer.pixels.entries()),
    }));

    const tabEntry: ProjectManifestTab = {
      title: tab.title,
      customTitle: tab.customTitle,
      mode: tab.mode,
      exportDescription: tab.exportDescription,
      settings: tab.settings,
      selectedBlocks: tab.selectedBlocks,
      rememberedBlocks: tab.rememberedBlocks,
      overrides: Array.from(tab.overrides.entries()),
      layers: serializedLayers,
      activeLayerId: tab.activeLayerId,
      imageFile,
      imageName,
      imageEncoding,
      ...(imageMimeType !== undefined ? { imageMimeType } : {}),
      ...(imageWidth !== undefined ? { imageWidth } : {}),
      ...(imageHeight !== undefined ? { imageHeight } : {}),
    };

    manifestTabs.push(tabEntry);
  }

  const manifest: ProjectManifestV1 = {
    version: PROJECT_ARCHIVE_VERSION,
    app: 'Mappster',
    exportedAt: new Date().toISOString(),
    tabs: manifestTabs,
  };

  zip.file('manifest.json', JSON.stringify(manifest), {
    compression: 'DEFLATE',
  });

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
  });
}

/**
 * Loads, validates, and sanitizes a `.mappster` project ZIP archive into `ImportedTabData[]`.
 */
export async function importProjectArchive(
  params: ImportProjectArchiveParams,
): Promise<ImportedTabData[]> {
  const {
    data,
    decodeImageBlob,
    defaultSettings,
    defaultSelectedBlocks,
    defaultRememberedBlocks,
  } = params;

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch (err) {
    throw new Error(
      `Invalid project archive: corrupted ZIP (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('Invalid project archive: missing manifest.json');
  }

  let parsedManifest: unknown;
  try {
    const manifestText = await manifestEntry.async('string');
    parsedManifest = JSON.parse(manifestText);
  } catch (err) {
    throw new Error(
      `Invalid project archive: malformed manifest.json (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  if (!isRecord(parsedManifest)) {
    throw new Error('Invalid project archive: manifest root must be an object');
  }

  if (parsedManifest.version !== PROJECT_ARCHIVE_VERSION) {
    throw new Error(
      `Unsupported project archive version: ${String(parsedManifest.version)}`,
    );
  }

  if (!Array.isArray(parsedManifest.tabs)) {
    throw new Error('Invalid project archive: manifest.tabs must be an array');
  }

  if (parsedManifest.tabs.length < 1 || parsedManifest.tabs.length > MAX_ARCHIVE_TABS) {
    throw new Error(
      `Invalid project archive: expected 1..${MAX_ARCHIVE_TABS} tabs, got ${parsedManifest.tabs.length}`,
    );
  }

  const importedTabs: ImportedTabData[] = [];

  try {
    for (let i = 0; i < parsedManifest.tabs.length; i++) {
      const rawTab = parsedManifest.tabs[i];
      if (!isRecord(rawTab)) {
        throw new Error(`Invalid project archive: tab[${i}] must be an object`);
      }

      const settings = sanitizeSettings(rawTab.settings, defaultSettings);
      const selectedBlocks = sanitizeSelectedBlocks(
        rawTab.selectedBlocks,
        defaultSelectedBlocks,
      );
      const rememberedBlocks = sanitizeRememberedBlocks(
        rawTab.rememberedBlocks,
        defaultRememberedBlocks,
      );

      const maxPixelIndex =
        settings.mapSizeX * SEGMENT_SIZE * settings.mapSizeY * SEGMENT_SIZE;
      const overrides: Array<[number, PixelOverride]> = [];
      if (Array.isArray(rawTab.overrides)) {
        for (const item of rawTab.overrides) {
          const valid = sanitizeOverrideEntry(item);
          if (valid && valid[0] >= 0 && valid[0] < maxPixelIndex) {
            overrides.push(valid);
          }
        }
      }

      let sourceImage: SourceImageState | null = null;
      if (rawTab.imageFile !== null && rawTab.imageFile !== undefined) {
        const safePath = validateArchiveImagePath(rawTab.imageFile);
        const imgEntry = zip.file(safePath);
        if (!imgEntry) {
          throw new Error(
            `Invalid project archive: missing image file "${safePath}"`,
          );
        }

        const imageName =
          typeof rawTab.imageName === 'string' && rawTab.imageName.trim().length > 0
            ? rawTab.imageName.trim().slice(0, 255)
            : `tab_${i + 1}.png`;

        if (rawTab.imageEncoding === 'blob') {
          const bytes = await imgEntry.async('uint8array');
          if (bytes.byteLength === 0) {
            throw new Error(
              `Invalid project archive: empty image file "${safePath}"`,
            );
          }

          let mimeType = 'image/png';
          if (rawTab.imageMimeType !== undefined && rawTab.imageMimeType !== null) {
            if (typeof rawTab.imageMimeType !== 'string') {
              throw new Error(
                `Invalid project archive: imageMimeType must be a string for "${safePath}"`,
              );
            }
            const trimmedMime = rawTab.imageMimeType.trim();
            if (trimmedMime.length > 0) {
              const normalizedMime = normalizeMimeType(trimmedMime);
              if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
                throw new Error(
                  `Invalid project archive: unsupported imageMimeType "${trimmedMime}" for "${safePath}"`,
                );
              }
              mimeType = normalizedMime;
            }
          }

          const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
          sourceImage = decodeImageBlob
            ? await decodeImageBlob(blob, imageName)
            : await decodeImageBlobInBrowser(blob, imageName);
        } else if (rawTab.imageEncoding === 'rgba') {
          const imageWidth = rawTab.imageWidth;
          const imageHeight = rawTab.imageHeight;
          if (
            typeof imageWidth !== 'number' ||
            !Number.isInteger(imageWidth) ||
            imageWidth <= 0 ||
            imageWidth > MAX_RGBA_DIMENSION ||
            typeof imageHeight !== 'number' ||
            !Number.isInteger(imageHeight) ||
            imageHeight <= 0 ||
            imageHeight > MAX_RGBA_DIMENSION ||
            imageWidth * imageHeight > MAX_RGBA_PIXELS
          ) {
            throw new Error(
              `Invalid project archive: invalid RGBA image dimensions (${String(imageWidth)}x${String(imageHeight)}) for "${safePath}"`,
            );
          }
          const bytes = await imgEntry.async('uint8array');
          const expectedBytes = imageWidth * imageHeight * 4;
          if (bytes.byteLength !== expectedBytes) {
            throw new Error(
              `Invalid project archive: corrupted RGBA payload for "${safePath}" (expected ${expectedBytes} bytes, got ${bytes.byteLength})`,
            );
          }
          const rgba = new Uint8ClampedArray(bytes);
          sourceImage = {
            name: imageName,
            width: imageWidth,
            height: imageHeight,
            previewUrl: buildRgbaPreviewUrl(rgba, imageWidth, imageHeight),
            rgba,
          };
        } else {
          throw new Error(
            `Invalid project archive: unsupported imageEncoding "${String(rawTab.imageEncoding)}" for "${safePath}"`,
          );
        }
      }

      const title =
        typeof rawTab.title === 'string' && rawTab.title.trim().length > 0
          ? rawTab.title.trim().slice(0, 120)
          : `Mapart ${i + 1}`;

      const customTitle =
        typeof rawTab.customTitle === 'boolean' ? rawTab.customTitle : false;

      const sanitizedLayers =
        rawTab.layers !== undefined
          ? sanitizePersistedLayers(rawTab.layers, maxPixelIndex)
          : [];

      let layers: PersistedLayerRecord[];
      let activeLayerId: string;
      let effectiveOverrides = overrides;
      if (sanitizedLayers.length > 0) {
        layers = sanitizedLayers;
        activeLayerId =
          sanitizeActiveLayerId(rawTab.activeLayerId, sanitizedLayers) ??
          sanitizedLayers[sanitizedLayers.length - 1].id;
        if (rawTab.overrides === undefined) {
          const active = layers.find((l) => l.id === activeLayerId) ?? layers[layers.length - 1];
          effectiveOverrides = active ? active.pixels : [];
        }
      } else {
        const isAutoBase = sourceImage !== null;
        const migratedLayerId = `layer_migrated_${i + 1}`;
        const basePixels = isAutoBase
          ? overrides
          : overrides.filter(([, ov]) => ov.kind === 'paint');
        layers = [
          {
            id: migratedLayerId,
            name: isAutoBase ? 'Source' : 'Layer 1',
            customName: false,
            ...(isAutoBase ? {} : { defaultNameIndex: 1 }),
            kind: isAutoBase ? 'auto' : 'paint',
            visible: true,
            pixels: basePixels,
          },
        ];
        activeLayerId = migratedLayerId;
      }

      const hasLayerContent =
        layers.length > 1 || layers.some((layer) => layer.pixels.length > 0);
      const mode: TabMode =
        rawTab.mode === 'new' || rawTab.mode === 'canvas'
          ? rawTab.mode
          : sourceImage !== null || effectiveOverrides.length > 0 || hasLayerContent
            ? 'canvas'
            : 'new';

      const exportDescription =
        typeof rawTab.exportDescription === 'string'
          ? rawTab.exportDescription.slice(0, 1000)
          : '';

      importedTabs.push({
        title,
        customTitle,
        mode,
        sourceImage,
        settings,
        selectedBlocks,
        rememberedBlocks,
        overrides: effectiveOverrides,
        layers,
        activeLayerId,
        exportDescription,
      });
    }
  } catch (err) {
    for (const tab of importedTabs) {
      revokeBlobPreviewUrl(tab.sourceImage?.previewUrl);
    }
    throw err;
  }

  return importedTabs;
}
