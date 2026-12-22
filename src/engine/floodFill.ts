import {
  TONE_KEY_TO_INDEX,
  type FillMode,
  type PixelOverride,
  type SelectionMask,
  type ToneKey,
} from '../types/mapart';
import { isPointInSelection } from './selection';

/** Resolves effective globalReplace flag from active fill mode and Shift modifier (Shift temporarily inverts mode). */
export function resolveFloodFillGlobal(fillMode: FillMode, shiftKey: boolean): boolean {
  return fillMode === 'global' ? !shiftKey : shiftKey;
}

export interface FloodFillParams {
  width: number;
  height: number;
  startX: number;
  startY: number;
  resolvedColorGroupIds: Int16Array;
  resolvedTones: Uint8Array;
  fillColorGroupId: number;
  fillTone: ToneKey;
  globalReplace?: boolean;
  selectionMask?: SelectionMask | null;
}

/**
 * Computes pixel override changes for a flood-fill (contiguous 4-connected BFS)
 * or global color/tone replacement (`globalReplace: true`) starting at `(startX, startY)`.
 *
 * Pure, non-recursive, typed-array backed for safe execution on large multi-map canvases.
 */
export function computeFloodFillChanges(
  params: FloodFillParams,
): Array<{ index: number; next: PixelOverride }> {
  const {
    width,
    height,
    startX,
    startY,
    resolvedColorGroupIds,
    resolvedTones,
    fillColorGroupId,
    fillTone,
    globalReplace = false,
    selectionMask = null,
  } = params;

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(startX) ||
    !Number.isFinite(startY)
  ) {
    return [];
  }

  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= width || sy < 0 || sy >= height) {
    return [];
  }

  if (selectionMask !== null && !isPointInSelection(selectionMask, sx, sy)) {
    return [];
  }

  const total = width * height;
  if (resolvedColorGroupIds.length < total || resolvedTones.length < total) {
    return [];
  }

  const startIdx = sy * width + sx;
  const targetGroup = resolvedColorGroupIds[startIdx];
  const targetToneIdx = resolvedTones[startIdx];
  const fillToneIdx = TONE_KEY_TO_INDEX[fillTone];

  if (targetGroup === fillColorGroupId && targetToneIdx === fillToneIdx) {
    return [];
  }

  const targetIsEmpty = targetGroup === -1;
  const matches = targetIsEmpty
    ? (index: number): boolean => resolvedColorGroupIds[index] === -1
    : (index: number): boolean =>
        resolvedColorGroupIds[index] === targetGroup &&
        resolvedTones[index] === targetToneIdx;

  const changes: Array<{ index: number; next: PixelOverride }> = [];

  if (globalReplace) {
    if (selectionMask !== null) {
      const xStart = Math.max(0, selectionMask.bounds.x);
      const yStart = Math.max(0, selectionMask.bounds.y);
      const xEnd = Math.min(width, selectionMask.bounds.x + selectionMask.bounds.width);
      const yEnd = Math.min(height, selectionMask.bounds.y + selectionMask.bounds.height);
      for (let y = yStart; y < yEnd; y++) {
        const rowOffset = y * width;
        for (let x = xStart; x < xEnd; x++) {
          if (!isPointInSelection(selectionMask, x, y)) {
            continue;
          }
          const idx = rowOffset + x;
          if (matches(idx)) {
            changes.push({
              index: idx,
              next: {
                kind: 'paint',
                colorGroupId: fillColorGroupId,
                tone: fillTone,
              },
            });
          }
        }
      }
      return changes;
    }

    for (let i = 0; i < total; i++) {
      if (matches(i)) {
        changes.push({
          index: i,
          next: {
            kind: 'paint',
            colorGroupId: fillColorGroupId,
            tone: fillTone,
          },
        });
      }
    }
    return changes;
  }

  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  while (head < tail) {
    const idx = queue[head++];
    changes.push({
      index: idx,
      next: {
        kind: 'paint',
        colorGroupId: fillColorGroupId,
        tone: fillTone,
      },
    });

    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) {
      const left = idx - 1;
      if (
        visited[left] === 0 &&
        (selectionMask === null || isPointInSelection(selectionMask, x - 1, y)) &&
        matches(left)
      ) {
        visited[left] = 1;
        queue[tail++] = left;
      }
    }

    if (x + 1 < width) {
      const right = idx + 1;
      if (
        visited[right] === 0 &&
        (selectionMask === null || isPointInSelection(selectionMask, x + 1, y)) &&
        matches(right)
      ) {
        visited[right] = 1;
        queue[tail++] = right;
      }
    }

    if (y > 0) {
      const up = idx - width;
      if (
        visited[up] === 0 &&
        (selectionMask === null || isPointInSelection(selectionMask, x, y - 1)) &&
        matches(up)
      ) {
        visited[up] = 1;
        queue[tail++] = up;
      }
    }

    if (y + 1 < height) {
      const down = idx + width;
      if (
        visited[down] === 0 &&
        (selectionMask === null || isPointInSelection(selectionMask, x, y + 1)) &&
        matches(down)
      ) {
        visited[down] = 1;
        queue[tail++] = down;
      }
    }
  }

  return changes;
}
