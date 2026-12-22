import type { ExportWorkerRequest, ExportWorkerResponse } from '../types/workers';
import {
  exportMapartArtifact,
  type ExportArtifactRequest,
  type ExportArtifactResult,
} from './zipPacker';

export type ExportJobPayload = ExportArtifactRequest;
export type ExportJobResult = ExportArtifactResult;

let nextExportJobId = 1;
let exportWorkerUnavailable = false;

export function resetExportWorkerAvailability(): void {
  exportWorkerUnavailable = false;
}

/**
 * Runs mapart schematic/ZIP export inside a dedicated Web Worker with progress reporting
 * and transferable result buffer. Gracefully falls back to direct execution in Node/Vitest
 * or when module workers fail to load asynchronously.
 */
export function runBackgroundExport(
  payload: ExportJobPayload,
  onProgress?: (progress: number, stage: string) => void,
): Promise<ExportJobResult> {
  if (typeof Worker === 'undefined' || exportWorkerUnavailable) {
    return exportMapartArtifact(payload, onProgress);
  }

  let worker: Worker;
  try {
    worker = new Worker(new URL('../workers/export.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    exportWorkerUnavailable = true;
    return exportMapartArtifact(payload, onProgress);
  }

  const jobId = nextExportJobId++;

  return new Promise<ExportJobResult>((resolve, reject) => {
    let settled = false;

    const cleanup = (): void => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    };

    const fallbackDirect = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      exportWorkerUnavailable = true;
      void exportMapartArtifact(payload, onProgress).then(resolve, reject);
    };

    worker.onmessage = (event: MessageEvent<ExportWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.jobId !== jobId || settled) return;

      switch (msg.type) {
        case 'EXPORT_PROGRESS':
          onProgress?.(msg.progress, msg.stage);
          break;
        case 'EXPORT_RESULT':
          settled = true;
          cleanup();
          resolve({
            filename: msg.filename,
            mimeType: msg.mimeType,
            data: msg.data,
          });
          break;
        case 'EXPORT_ERROR':
          settled = true;
          cleanup();
          reject(new Error(msg.error));
          break;
      }
    };

    worker.onerror = () => {
      fallbackDirect();
    };

    worker.onmessageerror = () => {
      fallbackDirect();
    };

    const request: ExportWorkerRequest = {
      type: 'EXPORT',
      jobId,
      options: payload.options,
      version: payload.version,
      settings: payload.settings,
      width: payload.width,
      height: payload.height,
      colorGroupIds: payload.colorGroupIds,
      tones: payload.tones,
      rgba: payload.rgba,
      selectedBlocks: payload.selectedBlocks,
      colorGroups: payload.colorGroups,
    };

    // Note: Do not transfer caller's typed arrays so the live canvas state stays intact.
    try {
      worker.postMessage(request);
    } catch {
      fallbackDirect();
    }
  });
}

function buildElectronFileFilters(
  filename: string,
): Array<{ name: string; extensions: string[] }> | undefined {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.litematic')) {
    return [{ name: 'Litematica Schematic', extensions: ['litematic'] }];
  }
  if (lower.endsWith('.nbt')) {
    return [{ name: 'Minecraft Structure NBT', extensions: ['nbt'] }];
  }
  if (lower.endsWith('.zip')) {
    return [{ name: 'ZIP Archive', extensions: ['zip'] }];
  }
  if (lower.endsWith('.png')) {
    return [{ name: 'PNG Image', extensions: ['png'] }];
  }
  if (lower.endsWith('.md')) {
    return [{ name: 'Markdown Table', extensions: ['md'] }];
  }
  if (lower.endsWith('.csv')) {
    return [{ name: 'CSV Table', extensions: ['csv'] }];
  }
  if (lower.endsWith('.mappster')) {
    return [{ name: 'Mappster Project', extensions: ['mappster'] }];
  }
  return undefined;
}

/**
 * Saves an exported binary file via Electron native dialog when available,
 * otherwise triggers a browser file download.
 */
export async function saveExportedFile(
  filename: string,
  mimeType: string,
  data: Uint8Array,
): Promise<{ saved: boolean; filePath?: string }> {
  if (typeof window !== 'undefined' && window.mappsterElectron?.saveFile) {
    return window.mappsterElectron.saveFile({
      defaultName: filename,
      data,
      filters: buildElectronFileFilters(filename),
    });
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return { saved: false };
  }

  const blob = new Blob([data.slice()], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);

  return { saved: true };
}
