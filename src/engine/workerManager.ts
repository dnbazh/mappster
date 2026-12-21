import type { ColorGroup, RenderSettings, RgbTuple } from '../types/mapart';
import type { RenderWorkerRequest, RenderWorkerResponse } from '../types/workers';
import { resolveEffectiveTone } from './colorSpace';
import { ditherImageToMap } from './dithering';
import { preprocessSourceToTarget } from './preprocessing';

export interface RenderJobParams {
  sourceRgba: Uint8ClampedArray | null;
  sourceWidth: number;
  sourceHeight: number;
  settings: RenderSettings;
  selectedBlocks: Record<number, string | null>;
  colorGroups: ColorGroup[];
}

export interface RenderJobResult {
  width: number;
  height: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  durationMs: number;
}

export interface RenderJobCallbacks {
  onProgress?: (progress: number) => void;
  onResult: (result: RenderJobResult) => void;
  onCancelled?: () => void;
  onError?: (error: string) => void;
}

function supportsWebWorkers(): boolean {
  return typeof Worker === 'function';
}

function tryCreateSharedCancelFlag(): Int32Array | undefined {
  if (typeof SharedArrayBuffer === 'undefined') {
    return undefined;
  }
  try {
    return new Int32Array(new SharedArrayBuffer(4));
  } catch {
    return undefined;
  }
}

/**
 * Manages background mapart rendering with instant cancellation:
 * maintains an active Web Worker plus a pre-warmed standby Worker so interrupting an
 * in-flight render sets the SharedArrayBuffer cancel flag, immediately terminates the
 * active worker, swaps in the standby worker (<5ms latency), and replenishes standby asynchronously.
 * Falls back gracefully to in-process async execution in Node/Vitest environments.
 */
export class RenderWorkerManager {
  private activeWorker: Worker | null = null;
  private standbyWorker: Worker | null = null;
  private latestJobId = 0;
  private isBusy = false;
  private activeCancelFlag: Int32Array | undefined = undefined;
  private activeCallbacks: RenderJobCallbacks | null = null;
  private standbyTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private workersUnavailable = false;
  private hasWorkerSucceeded = false;

  constructor() {
    // Pre-warm a standby worker asynchronously in real browser environments
    if (typeof window !== 'undefined' && supportsWebWorkers()) {
      this.scheduleStandbySpawn();
    }
  }

  private canUseWorkers(): boolean {
    return !this.workersUnavailable && supportsWebWorkers();
  }

  private spawnWorker(): Worker {
    return new Worker(new URL('../workers/render.worker.ts', import.meta.url), {
      type: 'module',
    });
  }

  private terminateStandbyWorker(): void {
    if (this.standbyTimer !== null) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = null;
    }
    if (this.standbyWorker !== null) {
      this.standbyWorker.onmessage = null;
      this.standbyWorker.onerror = null;
      this.standbyWorker.terminate();
      this.standbyWorker = null;
    }
  }

  private scheduleStandbySpawn(): void {
    if (this.disposed || !this.canUseWorkers() || this.standbyWorker !== null) {
      return;
    }
    if (this.standbyTimer !== null) {
      return;
    }
    this.standbyTimer = setTimeout(() => {
      this.standbyTimer = null;
      if (this.disposed || !this.canUseWorkers() || this.standbyWorker !== null) {
        return;
      }
      try {
        const worker = this.spawnWorker();
        worker.onerror = () => {
          if (this.standbyWorker === worker) {
            worker.onmessage = null;
            worker.onerror = null;
            worker.terminate();
            this.standbyWorker = null;
          }
          this.workersUnavailable = true;
        };
        this.standbyWorker = worker;
      } catch {
        // Ignore in restricted/test environments where module URL workers aren't available
        this.standbyWorker = null;
        this.workersUnavailable = true;
      }
    }, 0);
  }

  private terminateActiveWorker(): void {
    if (this.activeWorker !== null) {
      this.activeWorker.onmessage = null;
      this.activeWorker.onerror = null;
      this.activeWorker.terminate();
      this.activeWorker = null;
    }
  }

  private cancelInFlight(notifyCallback: boolean): void {
    if (this.fallbackTimer !== null) {
      clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }

    if (this.activeCancelFlag !== undefined) {
      Atomics.store(this.activeCancelFlag, 0, 1);
      this.activeCancelFlag = undefined;
    }

    const prevCallbacks = this.activeCallbacks;
    this.activeCallbacks = null;

    if (this.isBusy) {
      this.isBusy = false;
      this.terminateActiveWorker();
      if (notifyCallback) {
        prevCallbacks?.onCancelled?.();
      }
    }
  }

  /**
   * Request a new render job. Any in-flight render is cancelled immediately.
   * Note: `params.sourceRgba` is never detached and may be safely reused across renders.
   */
  public requestRender(params: RenderJobParams, callbacks: RenderJobCallbacks): number {
    this.disposed = false;
    const jobId = ++this.latestJobId;

    // Immediately cancel any active render
    if (this.isBusy || this.fallbackTimer !== null) {
      this.cancelInFlight(true);
    }

    if (!this.canUseWorkers()) {
      this.runFallback(jobId, params, callbacks);
      return jobId;
    }

    let worker: Worker | null = this.activeWorker;
    if (worker === null) {
      if (this.standbyWorker !== null) {
        worker = this.standbyWorker;
        this.standbyWorker = null;
      } else {
        try {
          worker = this.spawnWorker();
        } catch {
          this.workersUnavailable = true;
          this.terminateStandbyWorker();
          this.runFallback(jobId, params, callbacks);
          return jobId;
        }
      }
      this.activeWorker = worker;
    }

    // Ensure a pre-warmed standby worker is ready for the next instant swap
    this.scheduleStandbySpawn();

    const cancelFlag = tryCreateSharedCancelFlag();
    this.activeCancelFlag = cancelFlag;
    this.activeCallbacks = callbacks;
    this.isBusy = true;

    worker.onmessage = (event: MessageEvent<RenderWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.jobId !== this.latestJobId) {
        return;
      }

      switch (msg.type) {
        case 'PROGRESS':
          callbacks.onProgress?.(msg.progress);
          break;
        case 'RESULT':
          this.hasWorkerSucceeded = true;
          this.isBusy = false;
          this.activeCancelFlag = undefined;
          this.activeCallbacks = null;
          callbacks.onResult({
            width: msg.width,
            height: msg.height,
            autoColorGroupIds: msg.autoColorGroupIds,
            autoTones: msg.autoTones,
            durationMs: msg.durationMs,
          });
          break;
        case 'CANCELLED':
          this.isBusy = false;
          this.activeCancelFlag = undefined;
          this.activeCallbacks = null;
          callbacks.onCancelled?.();
          break;
        case 'ERROR':
          this.isBusy = false;
          this.activeCancelFlag = undefined;
          this.activeCallbacks = null;
          callbacks.onError?.(msg.error);
          break;
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      if (jobId !== this.latestJobId) {
        return;
      }
      this.isBusy = false;
      this.activeCancelFlag = undefined;
      this.activeCallbacks = null;
      this.terminateActiveWorker();

      if (!this.hasWorkerSucceeded) {
        // Module worker failed before ever succeeding: degrade seamlessly to async fallback
        this.workersUnavailable = true;
        this.terminateStandbyWorker();
        this.runFallback(jobId, params, callbacks);
        return;
      }

      this.scheduleStandbySpawn();
      callbacks.onError?.(event.message || 'Render worker error');
    };

    const request: RenderWorkerRequest = {
      type: 'RENDER',
      jobId,
      sourceRgba: params.sourceRgba,
      sourceWidth: params.sourceWidth,
      sourceHeight: params.sourceHeight,
      settings: params.settings,
      selectedBlocks: params.selectedBlocks,
      colorGroups: params.colorGroups,
      cancelFlag,
    };

    // Structured-clone request (do NOT transfer sourceRgba.buffer so caller retains ownership)
    worker.postMessage(request);
    return jobId;
  }

  private runFallback(
    jobId: number,
    params: RenderJobParams,
    callbacks: RenderJobCallbacks,
  ): void {
    const cancelFlag = new Int32Array(new ArrayBuffer(4));
    this.activeCancelFlag = cancelFlag;
    this.activeCallbacks = callbacks;
    this.isBusy = true;

    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = null;
      if (jobId !== this.latestJobId || Atomics.load(cancelFlag, 0) !== 0) {
        return;
      }

      const startMs = performance.now();
      try {
        const targetWidth = Math.max(1, Math.floor(params.settings.mapSizeX)) * 128;
        const targetHeight = Math.max(1, Math.floor(params.settings.mapSizeY)) * 128;

        if (params.sourceRgba === null || params.sourceWidth <= 0 || params.sourceHeight <= 0) {
          const total = targetWidth * targetHeight;
          const autoColorGroupIds = new Int16Array(total).fill(-1);
          const autoTones = new Uint8Array(total).fill(1);
          this.isBusy = false;
          this.activeCancelFlag = undefined;
          this.activeCallbacks = null;
          callbacks.onResult({
            width: targetWidth,
            height: targetHeight,
            autoColorGroupIds,
            autoTones,
            durationMs: Math.max(0, performance.now() - startMs),
          });
          return;
        }

        let bgRgb: RgbTuple | null = null;
        if (params.settings.backgroundFill.kind === 'palette') {
          const bgGroupId = params.settings.backgroundFill.colorGroupId;
          const bgTone = resolveEffectiveTone(
            params.settings.backgroundFill.tone,
            params.settings.staircaseMode,
          );
          const bgGroup = params.colorGroups.find((g) => g.id === bgGroupId);
          if (bgGroup !== undefined) {
            bgRgb = bgGroup.tones[bgTone];
          }
        }

        const prepared = preprocessSourceToTarget(
          params.sourceRgba,
          params.sourceWidth,
          params.sourceHeight,
          targetWidth,
          targetHeight,
          params.settings,
          bgRgb,
        );

        const dithered = ditherImageToMap(
          prepared,
          targetWidth,
          targetHeight,
          params.settings,
          params.selectedBlocks,
          params.colorGroups,
          callbacks.onProgress,
          cancelFlag,
        );

        if (jobId !== this.latestJobId) {
          return;
        }

        this.isBusy = false;
        this.activeCancelFlag = undefined;
        this.activeCallbacks = null;

        if (dithered === null) {
          callbacks.onCancelled?.();
          return;
        }

        callbacks.onResult({
          width: targetWidth,
          height: targetHeight,
          autoColorGroupIds: dithered.colorGroupIds,
          autoTones: dithered.tones,
          durationMs: Math.max(0, performance.now() - startMs),
        });
      } catch (err: unknown) {
        if (jobId !== this.latestJobId) {
          return;
        }
        this.isBusy = false;
        this.activeCancelFlag = undefined;
        this.activeCallbacks = null;
        callbacks.onError?.(err instanceof Error ? err.message : String(err));
      }
    }, 0);
  }

  /**
   * Cancel any active render job immediately.
   */
  public cancelCurrent(): void {
    this.latestJobId++;
    this.cancelInFlight(true);
    this.scheduleStandbySpawn();
  }

  /**
   * Terminate all active and standby workers and clear scheduled timers.
   */
  public dispose(): void {
    this.disposed = true;
    this.latestJobId++;
    this.cancelInFlight(false);
    this.terminateActiveWorker();
    this.terminateStandbyWorker();
  }
}

export const renderWorkerManager = new RenderWorkerManager();
