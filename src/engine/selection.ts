import type { SelectionMask, SelectionMode, SelectionRect } from '../types/mapart';

export interface ContourPoint {
  x: number;
  y: number;
}

// Directed unit-edge directions in screen space (+x right, +y down):
// 0 = RIGHT (+1, 0), 1 = DOWN (0, +1), 2 = LEFT (-1, 0), 3 = UP (0, -1)
const DIR_DX = [1, 0, -1, 0] as const;
const DIR_DY = [0, 1, 0, -1] as const;

/**
 * Clamp a rectangular selection to valid integer canvas coordinates `[0, canvasWidth) x [0, canvasHeight)`.
 * Returns `null` if the clamped rectangle is empty or inputs are non-finite/invalid.
 */
export function clampRectToCanvas(
  rect: SelectionRect,
  canvasWidth: number,
  canvasHeight: number,
): SelectionRect | null {
  if (
    !Number.isFinite(canvasWidth) ||
    !Number.isFinite(canvasHeight) ||
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    return null;
  }

  const cw = Math.floor(canvasWidth);
  const ch = Math.floor(canvasHeight);
  if (cw <= 0 || ch <= 0 || rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  const rawX1 = Math.floor(rect.x);
  const rawY1 = Math.floor(rect.y);
  const rawX2 = Math.floor(rect.x + rect.width);
  const rawY2 = Math.floor(rect.y + rect.height);

  const x1 = Math.max(0, Math.min(cw, rawX1));
  const y1 = Math.max(0, Math.min(ch, rawY1));
  const x2 = Math.max(0, Math.min(cw, rawX2));
  const y2 = Math.max(0, Math.min(ch, rawY2));

  const width = x2 - x1;
  const height = y2 - y1;
  if (width <= 0 || height <= 0) {
    return null;
  }

  return { x: x1, y: y1, width, height };
}

/**
 * Scans `[searchX1, searchX2) x [searchY1, searchY2)` inside a full-canvas `Uint8Array` mask
 * to build a `SelectionMask` with exact tight `bounds`, `pixelCount`, and `isRectangular`.
 * Returns `null` when no pixels are selected.
 */
function finalizeSelectionMask(
  mask: Uint8Array,
  canvasWidth: number,
  canvasHeight: number,
  searchX1 = 0,
  searchY1 = 0,
  searchX2 = canvasWidth,
  searchY2 = canvasHeight,
): SelectionMask | null {
  const xStart = Math.max(0, searchX1);
  const yStart = Math.max(0, searchY1);
  const xEnd = Math.min(canvasWidth, searchX2);
  const yEnd = Math.min(canvasHeight, searchY2);

  let minX = canvasWidth;
  let minY = canvasHeight;
  let maxX = -1;
  let maxY = -1;
  let pixelCount = 0;

  for (let y = yStart; y < yEnd; y++) {
    const rowOffset = y * canvasWidth;
    for (let x = xStart; x < xEnd; x++) {
      if (mask[rowOffset + x] !== 0) {
        pixelCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (pixelCount === 0) {
    return null;
  }

  const bounds: SelectionRect = {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };

  return {
    canvasWidth,
    canvasHeight,
    bounds,
    mask,
    pixelCount,
    isRectangular: pixelCount === bounds.width * bounds.height,
  };
}

/**
 * Create a rectangular `SelectionMask` backed by a full-canvas `Uint8Array(canvasWidth * canvasHeight)`.
 * Returns `null` if the clamped rectangle is empty.
 */
export function createSelectionMaskFromRect(
  rect: SelectionRect,
  canvasWidth: number,
  canvasHeight: number,
): SelectionMask | null {
  const clamped = clampRectToCanvas(rect, canvasWidth, canvasHeight);
  if (clamped === null) {
    return null;
  }

  const cw = Math.floor(canvasWidth);
  const ch = Math.floor(canvasHeight);
  const mask = new Uint8Array(cw * ch);
  const { x, y, width, height } = clamped;

  for (let row = y; row < y + height; row++) {
    const start = row * cw + x;
    mask.fill(1, start, start + width);
  }

  return {
    canvasWidth: cw,
    canvasHeight: ch,
    bounds: clamped,
    mask,
    pixelCount: width * height,
    isRectangular: true,
  };
}

/**
 * Returns `true` if integer canvas coordinate `(x, y)` is selected in `mask`.
 * Always returns `false` when `mask` is `null` or `(x, y)` is out of bounds.
 */
export function isPointInSelection(
  mask: SelectionMask | null,
  x: number,
  y: number,
): boolean {
  if (mask === null || mask.pixelCount <= 0) {
    return false;
  }
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    return false;
  }
  if (x < 0 || y < 0 || x >= mask.canvasWidth || y >= mask.canvasHeight) {
    return false;
  }
  const { bounds } = mask;
  if (
    x < bounds.x ||
    y < bounds.y ||
    x >= bounds.x + bounds.width ||
    y >= bounds.y + bounds.height
  ) {
    return false;
  }
  const idx = y * mask.canvasWidth + x;
  return idx < mask.mask.length && mask.mask[idx] !== 0;
}

/**
 * Returns `true` if linear canvas pixel index `index` (`y * width + x`) is selected in `mask`.
 * When `width` is omitted, defaults to `mask.canvasWidth`.
 */
export function isIndexInSelection(
  mask: SelectionMask | null,
  index: number,
  width?: number,
): boolean {
  if (mask === null || mask.pixelCount <= 0) {
    return false;
  }
  if (!Number.isInteger(index) || index < 0) {
    return false;
  }
  const effectiveWidth = width ?? mask.canvasWidth;
  if (!Number.isInteger(effectiveWidth) || effectiveWidth <= 0) {
    return false;
  }
  if (effectiveWidth === mask.canvasWidth) {
    const maxLen = Math.min(mask.canvasWidth * mask.canvasHeight, mask.mask.length);
    if (index >= maxLen) {
      return false;
    }
    return mask.mask[index] !== 0;
  }
  const x = index % effectiveWidth;
  const y = (index - x) / effectiveWidth;
  return isPointInSelection(mask, x, y);
}

/**
 * Clamp and remap an existing `SelectionMask` to new canvas dimensions `(canvasWidth, canvasHeight)`.
 * Returns the original mask instance unchanged if dimensions and bounds already match; returns `null` if empty.
 */
export function clampSelectionMask(
  mask: SelectionMask | null,
  canvasWidth: number,
  canvasHeight: number,
): SelectionMask | null {
  if (mask === null || mask.pixelCount <= 0) {
    return null;
  }
  if (!Number.isFinite(canvasWidth) || !Number.isFinite(canvasHeight)) {
    return null;
  }
  const cw = Math.floor(canvasWidth);
  const ch = Math.floor(canvasHeight);
  if (cw <= 0 || ch <= 0) {
    return null;
  }

  if (
    mask.canvasWidth === cw &&
    mask.canvasHeight === ch &&
    mask.mask.length === cw * ch &&
    mask.bounds.x >= 0 &&
    mask.bounds.y >= 0 &&
    mask.bounds.x + mask.bounds.width <= cw &&
    mask.bounds.y + mask.bounds.height <= ch
  ) {
    return mask;
  }

  const xStart = Math.max(0, mask.bounds.x);
  const yStart = Math.max(0, mask.bounds.y);
  const xEnd = Math.min(cw, mask.canvasWidth, mask.bounds.x + mask.bounds.width);
  const yEnd = Math.min(ch, mask.canvasHeight, mask.bounds.y + mask.bounds.height);
  if (xStart >= xEnd || yStart >= yEnd) {
    return null;
  }

  const nextMask = new Uint8Array(cw * ch);
  const srcWidth = mask.canvasWidth;
  const srcBuf = mask.mask;

  for (let y = yStart; y < yEnd; y++) {
    const srcRow = y * srcWidth;
    const dstRow = y * cw;
    for (let x = xStart; x < xEnd; x++) {
      const srcIdx = srcRow + x;
      if (srcIdx < srcBuf.length && srcBuf[srcIdx] !== 0) {
        nextMask[dstRow + x] = 1;
      }
    }
  }

  return finalizeSelectionMask(nextMask, cw, ch, xStart, yStart, xEnd, yEnd);
}

/**
 * Combine an existing `SelectionMask` with a rectangular region using `'replace'`, `'add'`, or `'subtract'`.
 * Never mutates `current`. Maintains exact tight `bounds`, `pixelCount`, and `isRectangular`.
 * Returns `null` when the resulting selection is empty.
 */
export function combineSelectionWithRect(
  current: SelectionMask | null,
  rect: SelectionRect,
  mode: SelectionMode,
  canvasWidth: number,
  canvasHeight: number,
): SelectionMask | null {
  if (!Number.isFinite(canvasWidth) || !Number.isFinite(canvasHeight)) {
    return null;
  }
  const cw = Math.floor(canvasWidth);
  const ch = Math.floor(canvasHeight);
  if (cw <= 0 || ch <= 0) {
    return null;
  }

  if (mode === 'replace') {
    return createSelectionMaskFromRect(rect, cw, ch);
  }

  const base = clampSelectionMask(current, cw, ch);
  const clampedRect = clampRectToCanvas(rect, cw, ch);

  if (mode === 'add') {
    if (base === null) {
      return clampedRect === null ? null : createSelectionMaskFromRect(clampedRect, cw, ch);
    }
    if (clampedRect === null) {
      return base;
    }

    const nextMask = new Uint8Array(cw * ch);
    nextMask.set(base.mask);
    for (let y = clampedRect.y; y < clampedRect.y + clampedRect.height; y++) {
      const start = y * cw + clampedRect.x;
      nextMask.fill(1, start, start + clampedRect.width);
    }

    const sx1 = Math.min(base.bounds.x, clampedRect.x);
    const sy1 = Math.min(base.bounds.y, clampedRect.y);
    const sx2 = Math.max(base.bounds.x + base.bounds.width, clampedRect.x + clampedRect.width);
    const sy2 = Math.max(base.bounds.y + base.bounds.height, clampedRect.y + clampedRect.height);

    return finalizeSelectionMask(nextMask, cw, ch, sx1, sy1, sx2, sy2);
  }

  // mode === 'subtract'
  if (base === null) {
    return null;
  }
  if (clampedRect === null) {
    return base;
  }

  const ix1 = Math.max(base.bounds.x, clampedRect.x);
  const iy1 = Math.max(base.bounds.y, clampedRect.y);
  const ix2 = Math.min(base.bounds.x + base.bounds.width, clampedRect.x + clampedRect.width);
  const iy2 = Math.min(base.bounds.y + base.bounds.height, clampedRect.y + clampedRect.height);

  if (ix1 >= ix2 || iy1 >= iy2) {
    return base;
  }

  const nextMask = new Uint8Array(cw * ch);
  nextMask.set(base.mask);
  for (let y = iy1; y < iy2; y++) {
    const start = y * cw + ix1;
    nextMask.fill(0, start, start + (ix2 - ix1));
  }

  return finalizeSelectionMask(
    nextMask,
    cw,
    ch,
    base.bounds.x,
    base.bounds.y,
    base.bounds.x + base.bounds.width,
    base.bounds.y + base.bounds.height,
  );
}

/**
 * Iterate over every selected pixel in row-major order within `mask.bounds`,
 * invoking `callback(x, y, canvasIndex)`.
 */
export function forEachSelectedPixel(
  mask: SelectionMask,
  callback: (x: number, y: number, canvasIndex: number) => void,
): void {
  if (mask.pixelCount <= 0) {
    return;
  }
  const { canvasWidth, canvasHeight, bounds, mask: buf } = mask;
  const xStart = Math.max(0, bounds.x);
  const yStart = Math.max(0, bounds.y);
  const xEnd = Math.min(canvasWidth, bounds.x + bounds.width);
  const yEnd = Math.min(canvasHeight, bounds.y + bounds.height);

  for (let y = yStart; y < yEnd; y++) {
    const rowOffset = y * canvasWidth;
    for (let x = xStart; x < xEnd; x++) {
      const idx = rowOffset + x;
      if (idx < buf.length && buf[idx] !== 0) {
        callback(x, y, idx);
      }
    }
  }
}

/**
 * Trace exact, non-crossing, collinear-simplified closed boundary loops around `mask`.
 *
 * Orientation convention (screen space, +x right, +y down):
 * - Selected pixels always lie on the RIGHT side of every directed edge.
 * - Outer boundaries run clockwise; interior holes run counter-clockwise.
 * - At degree-2 checkerboard kiss vertices, turning right `(inDir + 1) & 3` first defines a
 *   bijection on directed unit edges so regions separate cleanly without figure-8 crossings.
 */
export function traceSelectionLoops(mask: SelectionMask): ContourPoint[][] {
  if (mask.pixelCount <= 0 || mask.bounds.width <= 0 || mask.bounds.height <= 0) {
    return [];
  }

  const { x: bx, y: by, width: bw, height: bh } = mask.bounds;

  // Fast path for exact rectangles
  if (mask.isRectangular) {
    return [
      [
        { x: bx, y: by },
        { x: bx + bw, y: by },
        { x: bx + bw, y: by + bh },
        { x: bx, y: by + bh },
      ],
    ];
  }

  const cw = mask.canvasWidth;
  const ch = mask.canvasHeight;
  const buf = mask.mask;
  const bufLen = buf.length;

  const ox = Math.max(0, bx);
  const oy = Math.max(0, by);
  const xEnd = Math.min(cw, bx + bw);
  const yEnd = Math.min(ch, by + bh);
  const ebw = xEnd - ox;
  const ebh = yEnd - oy;

  if (cw <= 0 || ch <= 0 || ebw <= 0 || ebh <= 0 || (yEnd - 1) * cw + xEnd > bufLen) {
    return [];
  }

  // Outgoing directed unit-edge bitmask per local grid vertex (0..ebw, 0..ebh)
  const vw = ebw + 1;
  const vh = ebh + 1;
  const edges = new Uint8Array(vw * vh);
  let remainingEdges = 0;

  const lastLx = ebw - 1;
  const lastLy = ebh - 1;

  for (let ly = 0; ly < ebh; ly++) {
    const rowOffset = (oy + ly) * cw;
    const edgeRowTop = ly * vw;
    const edgeRowBot = edgeRowTop + vw;
    for (let lx = 0; lx < ebw; lx++) {
      const idx = rowOffset + ox + lx;
      if (buf[idx] === 0) {
        continue;
      }

      // Top edge: (lx, ly) -> (lx + 1, ly), dir 0 (RIGHT)
      if (ly === 0 || buf[idx - cw] === 0) {
        edges[edgeRowTop + lx] |= 1;
        remainingEdges++;
      }
      // Right edge: (lx + 1, ly) -> (lx + 1, ly + 1), dir 1 (DOWN)
      if (lx === lastLx || buf[idx + 1] === 0) {
        edges[edgeRowTop + lx + 1] |= 2;
        remainingEdges++;
      }
      // Bottom edge: (lx + 1, ly + 1) -> (lx, ly + 1), dir 2 (LEFT)
      if (ly === lastLy || buf[idx + cw] === 0) {
        edges[edgeRowBot + lx + 1] |= 4;
        remainingEdges++;
      }
      // Left edge: (lx, ly + 1) -> (lx, ly), dir 3 (UP)
      if (lx === 0 || buf[idx - 1] === 0) {
        edges[edgeRowBot + lx] |= 8;
        remainingEdges++;
      }
    }
  }

  const loops: ContourPoint[][] = [];
  const totalVertices = vw * vh;

  for (let startVid = 0; startVid < totalVertices && remainingEdges > 0; startVid++) {
    while (edges[startVid] !== 0 && remainingEdges > 0) {
      // Pick lowest set outgoing direction bit
      const bits = edges[startVid];
      let startDir = 0;
      if ((bits & 1) !== 0) startDir = 0;
      else if ((bits & 2) !== 0) startDir = 1;
      else if ((bits & 4) !== 0) startDir = 2;
      else startDir = 3;

      // Consume starting edge
      edges[startVid] &= ~(1 << startDir);
      remainingEdges--;

      const startX = startVid % vw;
      const startY = (startVid - startX) / vw;

      let curX = startX + DIR_DX[startDir];
      let curY = startY + DIR_DY[startDir];
      let inDir = startDir;

      const loop: ContourPoint[] = [];
      let closedOnStartCorner = false;
      const maxSteps = remainingEdges + 1;

      for (let step = 0; step <= maxSteps; step++) {
        const curVid = curY * vw + curX;
        const avail = edges[curVid];

        // Deterministic bijection preference: turn right, straight, turn left
        const dRight = (inDir + 1) & 3;
        const dStraight = inDir;
        const dLeft = (inDir + 3) & 3;

        let nextDir = -1;
        let closed = false;

        if (curVid === startVid && dRight === startDir) {
          nextDir = startDir;
          closed = true;
        } else if ((avail & (1 << dRight)) !== 0) {
          nextDir = dRight;
        } else if (curVid === startVid && dStraight === startDir) {
          nextDir = startDir;
          closed = true;
        } else if ((avail & (1 << dStraight)) !== 0) {
          nextDir = dStraight;
        } else if (curVid === startVid && dLeft === startDir) {
          nextDir = startDir;
          closed = true;
        } else if ((avail & (1 << dLeft)) !== 0) {
          nextDir = dLeft;
        } else {
          // Defensive termination guard (unreachable for valid closed contours)
          break;
        }

        // Emit vertex strictly at 90-degree turns (eliminates all collinear midpoints including wrap-around)
        if (nextDir !== inDir) {
          loop.push({ x: ox + curX, y: oy + curY });
          if (closed) {
            closedOnStartCorner = true;
          }
        }

        if (closed) {
          break;
        }

        edges[curVid] &= ~(1 << nextDir);
        remainingEdges--;
        curX += DIR_DX[nextDir];
        curY += DIR_DY[nextDir];
        inDir = nextDir;
      }

      // Rotate start corner to index 0 for canonical starting vertex order
      if (closedOnStartCorner && loop.length > 1) {
        const startCorner = loop.pop()!;
        loop.unshift(startCorner);
      }

      if (loop.length >= 3) {
        loops.push(loop);
      }
    }
  }

  return loops;
}

/**
 * Convert canvas-space contour loops into a screen-space SVG path (`M x y L ... Z ...`)
 * suitable for `<path d={...} fill="none" />`.
 */
export function selectionLoopsToSvgPath(
  loops: readonly (readonly ContourPoint[])[],
  zoom: number,
  panX: number,
  panY: number,
): string {
  if (
    loops.length === 0 ||
    !Number.isFinite(zoom) ||
    !Number.isFinite(panX) ||
    !Number.isFinite(panY)
  ) {
    return '';
  }

  const segments: string[] = [];
  for (let i = 0; i < loops.length; i++) {
    const loop = loops[i];
    if (loop.length < 3) {
      continue;
    }
    let d = `M ${panX + loop[0].x * zoom} ${panY + loop[0].y * zoom}`;
    for (let j = 1; j < loop.length; j++) {
      d += ` L ${panX + loop[j].x * zoom} ${panY + loop[j].y * zoom}`;
    }
    d += ' Z';
    segments.push(d);
  }

  return segments.join(' ');
}
