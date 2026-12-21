import type { RgbTuple } from '../types/mapart';
import type {
  RenderWorkerCancelledMessage,
  RenderWorkerErrorMessage,
  RenderWorkerProgressMessage,
  RenderWorkerRequest,
  RenderWorkerResultMessage,
} from '../types/workers';
import { resolveEffectiveTone } from '../engine/colorSpace';
import { ditherImageToMap } from '../engine/dithering';
import { preprocessSourceToTarget } from '../engine/preprocessing';

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const PROGRESS_THROTTLE_MS = 32;

function isJobCancelled(cancelFlag: Int32Array | undefined): boolean {
  return cancelFlag !== undefined && Atomics.load(cancelFlag, 0) !== 0;
}

workerScope.onmessage = (event: MessageEvent<RenderWorkerRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'RENDER') {
    return;
  }

  const {
    jobId,
    sourceRgba,
    sourceWidth,
    sourceHeight,
    settings,
    selectedBlocks,
    colorGroups,
    cancelFlag,
  } = req;

  const startMs = performance.now();

  try {
    if (isJobCancelled(cancelFlag)) {
      const cancelledMsg: RenderWorkerCancelledMessage = { type: 'CANCELLED', jobId };
      workerScope.postMessage(cancelledMsg);
      return;
    }

    const targetWidth = Math.max(1, Math.floor(settings.mapSizeX)) * 128;
    const targetHeight = Math.max(1, Math.floor(settings.mapSizeY)) * 128;

    // Blank canvas (no uploaded source image)
    if (sourceRgba === null || sourceWidth <= 0 || sourceHeight <= 0) {
      const totalPixels = targetWidth * targetHeight;
      const autoColorGroupIds = new Int16Array(totalPixels).fill(-1);
      const autoTones = new Uint8Array(totalPixels).fill(1);
      const durationMs = Math.max(0, performance.now() - startMs);
      const resultMsg: RenderWorkerResultMessage = {
        type: 'RESULT',
        jobId,
        width: targetWidth,
        height: targetHeight,
        autoColorGroupIds,
        autoTones,
        durationMs,
      };
      workerScope.postMessage(resultMsg, [autoColorGroupIds.buffer, autoTones.buffer]);
      return;
    }

    let bgRgb: RgbTuple | null = null;
    if (settings.backgroundFill.kind === 'palette') {
      const bgGroupId = settings.backgroundFill.colorGroupId;
      const bgTone = resolveEffectiveTone(
        settings.backgroundFill.tone,
        settings.staircaseMode,
      );
      const bgGroup = colorGroups.find((g) => g.id === bgGroupId);
      if (bgGroup !== undefined) {
        bgRgb = bgGroup.tones[bgTone];
      }
    }

    const preparedRgba = preprocessSourceToTarget(
      sourceRgba,
      sourceWidth,
      sourceHeight,
      targetWidth,
      targetHeight,
      settings,
      bgRgb,
    );

    if (isJobCancelled(cancelFlag)) {
      const cancelledMsg: RenderWorkerCancelledMessage = { type: 'CANCELLED', jobId };
      workerScope.postMessage(cancelledMsg);
      return;
    }

    let lastProgressAt = 0;
    const onProgress = (progress: number): void => {
      const now = performance.now();
      if (progress >= 1 || now - lastProgressAt >= PROGRESS_THROTTLE_MS) {
        lastProgressAt = now;
        const progressMsg: RenderWorkerProgressMessage = {
          type: 'PROGRESS',
          jobId,
          progress: Math.max(0, Math.min(1, progress)),
        };
        workerScope.postMessage(progressMsg);
      }
    };

    const dithered = ditherImageToMap(
      preparedRgba,
      targetWidth,
      targetHeight,
      settings,
      selectedBlocks,
      colorGroups,
      onProgress,
      cancelFlag,
    );

    if (dithered === null) {
      const cancelledMsg: RenderWorkerCancelledMessage = { type: 'CANCELLED', jobId };
      workerScope.postMessage(cancelledMsg);
      return;
    }

    const durationMs = Math.max(0, performance.now() - startMs);
    const resultMsg: RenderWorkerResultMessage = {
      type: 'RESULT',
      jobId,
      width: targetWidth,
      height: targetHeight,
      autoColorGroupIds: dithered.colorGroupIds,
      autoTones: dithered.tones,
      durationMs,
    };

    workerScope.postMessage(resultMsg, [
      dithered.colorGroupIds.buffer,
      dithered.tones.buffer,
    ]);
  } catch (err: unknown) {
    const errorMsg: RenderWorkerErrorMessage = {
      type: 'ERROR',
      jobId,
      error: err instanceof Error ? err.message : String(err),
    };
    workerScope.postMessage(errorMsg);
  }
};
