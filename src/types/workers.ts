import type {
  BackgroundFillConfig,
  ColorGroup,
  ExportOptions,
  MapartLayer,
  MaterialCounts,
  McVersionInfo,
  PixelOverride,
  RenderSettings,
} from './mapart';

/**
 * Serialized override list transferred to render/export workers.
 * compact arrays keep structuredClone fast and zero-overhead.
 */
export interface SerializedOverrides {
  indices: Uint32Array;
  /** -1 = empty/erased, >= 0 = colorGroupId */
  colorGroupIds: Int16Array;
  /** 0 = dark, 1 = normal, 2 = light */
  tones: Uint8Array;
}

export interface RenderWorkerRequest {
  type: 'RENDER';
  jobId: number;
  /** Source image RGBA pixels (cropped & resized OR raw source dimensions with crop config) */
  sourceRgba: Uint8ClampedArray | null;
  sourceWidth: number;
  sourceHeight: number;
  settings: RenderSettings;
  /** Map of enabled colorGroupId -> selected blockId */
  selectedBlocks: Record<number, string | null>;
  colorGroups: ColorGroup[];
  /** Optional SharedArrayBuffer Int32 cancel flag (0 = active, 1 = cancelled) */
  cancelFlag?: Int32Array;
}

export interface RenderWorkerProgressMessage {
  type: 'PROGRESS';
  jobId: number;
  progress: number; // 0..1
}

export interface RenderWorkerResultMessage {
  type: 'RESULT';
  jobId: number;
  width: number;
  height: number;
  /** Auto-generated map before manual overrides (-1 = empty/transparent) */
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  durationMs: number;
}

export interface RenderWorkerCancelledMessage {
  type: 'CANCELLED';
  jobId: number;
}

export interface RenderWorkerErrorMessage {
  type: 'ERROR';
  jobId: number;
  error: string;
}

export type RenderWorkerResponse =
  | RenderWorkerProgressMessage
  | RenderWorkerResultMessage
  | RenderWorkerCancelledMessage
  | RenderWorkerErrorMessage;

export interface ExportWorkerRequest {
  type: 'EXPORT';
  jobId: number;
  options: ExportOptions;
  version: McVersionInfo;
  settings: RenderSettings;
  width: number;
  height: number;
  /** Final resolved pixels (after combining autoMap + overrides + backgroundFill) */
  colorGroupIds: Int16Array;
  tones: Uint8Array;
  rgba: Uint8ClampedArray;
  selectedBlocks: Record<number, string | null>;
  colorGroups: ColorGroup[];
}

export interface ExportWorkerProgressMessage {
  type: 'EXPORT_PROGRESS';
  jobId: number;
  progress: number; // 0..1
  stage: string;
}

export interface ExportWorkerResultMessage {
  type: 'EXPORT_RESULT';
  jobId: number;
  filename: string;
  mimeType: string;
  data: Uint8Array;
}

export interface ExportWorkerErrorMessage {
  type: 'EXPORT_ERROR';
  jobId: number;
  error: string;
}

export type ExportWorkerResponse =
  | ExportWorkerProgressMessage
  | ExportWorkerResultMessage
  | ExportWorkerErrorMessage;

export interface RenderPipelineApplyInput {
  width: number;
  height: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  overrides: ReadonlyMap<number, PixelOverride>;
  backgroundFill: BackgroundFillConfig;
  selectedBlocks: Record<number, string | null>;
  colorGroups: ColorGroup[];
  settings: RenderSettings;
}

export interface CompositeLayersInput {
  width: number;
  height: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  layers: readonly MapartLayer[];
  backgroundFill: BackgroundFillConfig;
  selectedBlocks: Record<number, string | null>;
  colorGroups: ColorGroup[];
  settings: RenderSettings;
}

export interface RenderPipelineApplyOutput {
  colorGroupIds: Int16Array;
  tones: Uint8Array;
  rgba: Uint8ClampedArray;
  counts: MaterialCounts;
}
