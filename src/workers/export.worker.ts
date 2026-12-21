/// <reference lib="webworker" />

import type {
  ExportWorkerErrorMessage,
  ExportWorkerProgressMessage,
  ExportWorkerRequest,
  ExportWorkerResultMessage,
} from '../types/workers';
import { exportMapartArtifact } from '../export/zipPacker';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<ExportWorkerRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'EXPORT') {
    return;
  }

  const { jobId } = req;

  void exportMapartArtifact(
    {
      options: req.options,
      version: req.version,
      settings: req.settings,
      width: req.width,
      height: req.height,
      colorGroupIds: req.colorGroupIds,
      tones: req.tones,
      rgba: req.rgba,
      selectedBlocks: req.selectedBlocks,
      colorGroups: req.colorGroups,
    },
    (progress, stage) => {
      const progressMsg: ExportWorkerProgressMessage = {
        type: 'EXPORT_PROGRESS',
        jobId,
        progress,
        stage,
      };
      ctx.postMessage(progressMsg);
    },
  )
    .then((result) => {
      const tightData =
        result.data.byteOffset === 0 &&
        result.data.byteLength === result.data.buffer.byteLength
          ? result.data
          : result.data.slice();

      const resultMsg: ExportWorkerResultMessage = {
        type: 'EXPORT_RESULT',
        jobId,
        filename: result.filename,
        mimeType: result.mimeType,
        data: tightData,
      };
      ctx.postMessage(resultMsg, [tightData.buffer]);
    })
    .catch((err: unknown) => {
      const errorMsg: ExportWorkerErrorMessage = {
        type: 'EXPORT_ERROR',
        jobId,
        error: err instanceof Error ? err.message : String(err),
      };
      ctx.postMessage(errorMsg);
    });
};
