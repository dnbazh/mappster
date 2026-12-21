import JSZip from 'jszip';
import type { ExportWorkerRequest } from '../types/workers';
import { encodeLitematic } from './litematic';
import { generateLitematicPreviewData } from './previewImage';
import { buildMapartRegions } from './staircasing';
import { encodeStructureNbt } from './structureNbt';

export interface ExportArtifactResult {
  filename: string;
  mimeType: string;
  data: Uint8Array;
}

export type ExportArtifactRequest = Omit<ExportWorkerRequest, 'type' | 'jobId'>;

const SEGMENT_SIZE = 128;

export function sanitizeExportFilename(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return cleaned.length > 0 ? cleaned : 'mapart';
}

/**
 * Builds and encodes the requested mapart artifact (`.nbt`, `.litematic`, or split `.zip`).
 */
export async function exportMapartArtifact(
  request: ExportArtifactRequest,
  onProgress?: (progress: number, stage: string) => void,
): Promise<ExportArtifactResult> {
  const {
    options,
    version,
    settings,
    width,
    height,
    colorGroupIds,
    tones,
    rgba,
    selectedBlocks,
    colorGroups,
  } = request;

  const mapSizeX = Math.max(1, Math.ceil(width / SEGMENT_SIZE));
  const mapSizeY = Math.max(1, Math.ceil(height / SEGMENT_SIZE));
  const totalSegments = mapSizeX * mapSizeY;
  const isMultiMap = totalSegments > 1;
  const safeName = sanitizeExportFilename(options.name);
  const author = options.author.trim() || 'Mappster';
  const displayName = options.name.trim() || safeName;
  const description = options.description ?? '';

  const report = (progress: number, stage: string): void => {
    onProgress?.(Math.max(0, Math.min(1, progress)), stage);
  };

  // 1. Structure NBT — single file (or 1x1)
  if (options.format === 'nbt' && (options.layout === 'single' || !isMultiMap)) {
    report(0.15, 'staircasing');
    const regions = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks,
      colorGroups,
      settings,
      mode: 'unified_single',
    });

    report(0.6, 'encoding');
    const region = regions[0] ?? {
      name: 'Mapart',
      posX: 0,
      posY: 0,
      posZ: 0,
      sizeX: Math.max(1, width),
      sizeY: 1,
      sizeZ: Math.max(1, height + 1),
      blocks: [],
    };
    const data = encodeStructureNbt(region, version, author);
    report(1, 'done');

    return {
      filename: `${safeName}.nbt`,
      mimeType: 'application/octet-stream',
      data,
    };
  }

  // 2. Structure NBT — split ZIP (>1x1)
  if (options.format === 'nbt' && options.layout === 'split_zip' && isMultiMap) {
    const zip = new JSZip();
    let completed = 0;

    for (let mz = 0; mz < mapSizeY; mz++) {
      for (let mx = 0; mx < mapSizeX; mx++) {
        report(0.05 + (completed / totalSegments) * 0.8, `encoding_${mx}_${mz}`);
        const regions = buildMapartRegions({
          width,
          height,
          colorGroupIds,
          tones,
          selectedBlocks,
          colorGroups,
          settings,
          mode: 'single_segment',
          segmentX: mx,
          segmentY: mz,
        });
        const region = regions[0];
        if (region) {
          const nbtBytes = encodeStructureNbt(region, version, author);
          zip.file(`${safeName}_${mx}_${mz}.nbt`, nbtBytes, {
            compression: 'STORE',
          });
        }
        completed++;
      }
    }

    report(0.9, 'packing');
    const data = await zip.generateAsync({
      type: 'uint8array',
      compression: 'STORE',
    });
    report(1, 'done');

    return {
      filename: `${safeName}_nbt.zip`,
      mimeType: 'application/zip',
      data,
    };
  }

  // 3. Litematica v7 — single file (1 region for 1x1, or mapSizeX*mapSizeY subregions for >1x1)
  if (options.format === 'litematic' && (options.layout === 'single' || !isMultiMap)) {
    report(0.15, 'staircasing');
    const regions = buildMapartRegions({
      width,
      height,
      colorGroupIds,
      tones,
      selectedBlocks,
      colorGroups,
      settings,
      mode: isMultiMap ? 'unified_subregions' : 'unified_single',
    });

    report(0.45, 'preview');
    const previewImageData = generateLitematicPreviewData(rgba, width, height);

    report(0.65, 'encoding');
    const data = encodeLitematic({
      regions,
      version,
      name: displayName,
      author,
      description,
      previewImageData,
    });
    report(1, 'done');

    return {
      filename: `${safeName}.litematic`,
      mimeType: 'application/octet-stream',
      data,
    };
  }

  // 4. Litematica v7 — split ZIP (>1x1, each autonomous segment with highlighted preview)
  const zip = new JSZip();
  let completed = 0;

  for (let mz = 0; mz < mapSizeY; mz++) {
    for (let mx = 0; mx < mapSizeX; mx++) {
      report(0.05 + (completed / totalSegments) * 0.8, `encoding_${mx}_${mz}`);
      const regions = buildMapartRegions({
        width,
        height,
        colorGroupIds,
        tones,
        selectedBlocks,
        colorGroups,
        settings,
        mode: 'single_segment',
        segmentX: mx,
        segmentY: mz,
      });

      const previewImageData = generateLitematicPreviewData(rgba, width, height, {
        mapSizeX,
        mapSizeY,
        segX: mx,
        segY: mz,
      });

      const tileBytes = encodeLitematic({
        regions,
        version,
        name: `${displayName} [${mx},${mz}]`,
        author,
        description,
        previewImageData,
      });

      zip.file(`${safeName}_${mx}_${mz}.litematic`, tileBytes, {
        compression: 'STORE',
      });
      completed++;
    }
  }

  report(0.9, 'packing');
  const data = await zip.generateAsync({
    type: 'uint8array',
    compression: 'STORE',
  });
  report(1, 'done');

  return {
    filename: `${safeName}_litematic.zip`,
    mimeType: 'application/zip',
    data,
  };
}
