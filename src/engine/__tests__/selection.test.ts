import { describe, expect, it } from 'vitest';
import {
  clampRectToCanvas,
  clampSelectionMask,
  combineSelectionWithRect,
  createSelectionMaskFromRect,
  forEachSelectedPixel,
  isIndexInSelection,
  isPointInSelection,
  selectionLoopsToSvgPath,
  traceSelectionLoops,
  type ContourPoint,
} from '../selection';
import type { SelectionMask } from '../../types/mapart';

/**
 * Signed polygon area in screen space (+x right, +y down):
 * - Positive area => clockwise (outer boundary)
 * - Negative area => counter-clockwise (interior hole)
 */
function signedArea(loop: readonly ContourPoint[]): number {
  let sum = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** Total Manhattan perimeter (exact unit edge count) of a grid-aligned polygon loop */
function loopPerimeter(loop: readonly ContourPoint[]): number {
  let perim = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    perim += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  }
  return perim;
}

/** Count exact boundary unit edges directly from the selection mask */
function countBoundaryEdges(mask: SelectionMask): number {
  let edges = 0;
  for (let y = 0; y < mask.canvasHeight; y++) {
    for (let x = 0; x < mask.canvasWidth; x++) {
      if (!isPointInSelection(mask, x, y)) continue;
      if (!isPointInSelection(mask, x, y - 1)) edges++;
      if (!isPointInSelection(mask, x + 1, y)) edges++;
      if (!isPointInSelection(mask, x, y + 1)) edges++;
      if (!isPointInSelection(mask, x - 1, y)) edges++;
    }
  }
  return edges;
}

/** Assert every segment is axis-aligned and every corner (including wrap-around) is a strict 90-degree turn */
function expectCleanOrthogonalLoops(loops: readonly (readonly ContourPoint[])[]): void {
  for (const loop of loops) {
    expect(loop.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < loop.length; i++) {
      const prev = loop[(i - 1 + loop.length) % loop.length];
      const curr = loop[i];
      const next = loop[(i + 1) % loop.length];

      const dx1 = curr.x - prev.x;
      const dy1 = curr.y - prev.y;
      const dx2 = next.x - curr.x;
      const dy2 = next.y - curr.y;

      // Each edge must be strictly horizontal or strictly vertical with non-zero length
      expect((dx1 === 0) !== (dy1 === 0)).toBe(true);
      expect((dx2 === 0) !== (dy2 === 0)).toBe(true);

      // Adjacent edges must be perpendicular (no collinear midpoints and no 180-degree reversals)
      expect(dx1 * dx2 + dy1 * dy2 === 0).toBe(true);
    }
  }
}

describe('selection geometry & mask operations', () => {
  it('clamps rectangles to canvas bounds and rejects invalid or empty inputs', () => {
    expect(clampRectToCanvas({ x: 2, y: 3, width: 4, height: 5 }, 10, 10)).toEqual({
      x: 2,
      y: 3,
      width: 4,
      height: 5,
    });

    // Negative origin clamps and trims width/height cleanly
    expect(clampRectToCanvas({ x: -3, y: -2, width: 5, height: 4 }, 10, 10)).toEqual({
      x: 0,
      y: 0,
      width: 2,
      height: 2,
    });

    // Bottom-right overflow trims cleanly
    expect(clampRectToCanvas({ x: 8, y: 7, width: 10, height: 10 }, 10, 10)).toEqual({
      x: 8,
      y: 7,
      width: 2,
      height: 3,
    });

    // Fractional coordinates floor safely
    expect(clampRectToCanvas({ x: 1.7, y: 2.3, width: 3, height: 2 }, 10, 10)).toEqual({
      x: 1,
      y: 2,
      width: 3,
      height: 2,
    });

    // Empty / out-of-bounds / invalid inputs return null
    expect(clampRectToCanvas({ x: 10, y: 0, width: 3, height: 3 }, 10, 10)).toBeNull();
    expect(clampRectToCanvas({ x: -5, y: 0, width: 5, height: 3 }, 10, 10)).toBeNull();
    expect(clampRectToCanvas({ x: 2, y: 2, width: 0, height: 3 }, 10, 10)).toBeNull();
    expect(clampRectToCanvas({ x: 2, y: 2, width: -2, height: 3 }, 10, 10)).toBeNull();
    expect(clampRectToCanvas({ x: Number.NaN, y: 0, width: 3, height: 3 }, 10, 10)).toBeNull();
    expect(clampRectToCanvas({ x: 0, y: 0, width: 3, height: 3 }, 0, 10)).toBeNull();
  });

  it('creates rectangular SelectionMask with accurate point and index queries', () => {
    const mask = createSelectionMaskFromRect({ x: 2, y: 1, width: 3, height: 2 }, 6, 5);
    expect(mask).not.toBeNull();
    expect(mask!.canvasWidth).toBe(6);
    expect(mask!.canvasHeight).toBe(5);
    expect(mask!.bounds).toEqual({ x: 2, y: 1, width: 3, height: 2 });
    expect(mask!.pixelCount).toBe(6);
    expect(mask!.isRectangular).toBe(true);
    expect(mask!.mask.length).toBe(30);

    expect(isPointInSelection(null, 2, 1)).toBe(false);
    expect(isIndexInSelection(null, 8)).toBe(false);

    // Inside corners & interior
    expect(isPointInSelection(mask, 2, 1)).toBe(true);
    expect(isPointInSelection(mask, 4, 2)).toBe(true);
    expect(isIndexInSelection(mask, 1 * 6 + 2)).toBe(true);
    expect(isIndexInSelection(mask, 2 * 6 + 4, 6)).toBe(true);

    // Outside & invalid
    expect(isPointInSelection(mask, 1, 1)).toBe(false);
    expect(isPointInSelection(mask, 5, 1)).toBe(false);
    expect(isPointInSelection(mask, 2, 3)).toBe(false);
    expect(isPointInSelection(mask, -1, 1)).toBe(false);
    expect(isPointInSelection(mask, 2.5, 1)).toBe(false);
    expect(isIndexInSelection(mask, -1)).toBe(false);
    expect(isIndexInSelection(mask, 30)).toBe(false);

    // Explicit width differing from canvasWidth still decodes (x, y) accurately
    // Point (2, 1) with width=10 has index 1*10 + 2 = 12
    expect(isIndexInSelection(mask, 12, 10)).toBe(true);
    expect(isIndexInSelection(mask, 11, 10)).toBe(false);
  });

  it('supports add mode for overlapping rects, L-shapes, and disjoint islands without mutating input', () => {
    const base = createSelectionMaskFromRect({ x: 1, y: 1, width: 3, height: 3 }, 10, 10)!;
    const baseSnapshot = new Uint8Array(base.mask);

    // Adjacent add that merges into a larger exact rectangle
    const mergedRect = combineSelectionWithRect(base, { x: 4, y: 1, width: 2, height: 3 }, 'add', 10, 10)!;
    expect(mergedRect.bounds).toEqual({ x: 1, y: 1, width: 5, height: 3 });
    expect(mergedRect.pixelCount).toBe(15);
    expect(mergedRect.isRectangular).toBe(true);
    expect(base.mask).toEqual(baseSnapshot); // immutable

    // Overlapping add forming an L-shape
    const lShape = combineSelectionWithRect(base, { x: 3, y: 3, width: 3, height: 2 }, 'add', 10, 10)!;
    // base = 9 px, second = 6 px, overlap = (3,3) = 1 px => 14 px
    expect(lShape.bounds).toEqual({ x: 1, y: 1, width: 5, height: 4 });
    expect(lShape.pixelCount).toBe(14);
    expect(lShape.isRectangular).toBe(false);

    const lLoops = traceSelectionLoops(lShape);
    expect(lLoops).toHaveLength(1);
    expectCleanOrthogonalLoops(lLoops);
    expect(lLoops[0]).toHaveLength(8); // L-overlap with step on both sides has 8 corners
    expect(signedArea(lLoops[0])).toBe(14);
    expect(loopPerimeter(lLoops[0])).toBe(countBoundaryEdges(lShape));

    // Disjoint islands
    const disjoint = combineSelectionWithRect(base, { x: 6, y: 5, width: 2, height: 3 }, 'add', 10, 10)!;
    expect(disjoint.bounds).toEqual({ x: 1, y: 1, width: 7, height: 7 });
    expect(disjoint.pixelCount).toBe(9 + 6);
    expect(disjoint.isRectangular).toBe(false);

    const islandLoops = traceSelectionLoops(disjoint);
    expect(islandLoops).toHaveLength(2);
    expectCleanOrthogonalLoops(islandLoops);
    expect(islandLoops.reduce((acc, l) => acc + signedArea(l), 0)).toBe(15);
    expect(islandLoops.reduce((acc, l) => acc + loopPerimeter(l), 0)).toBe(countBoundaryEdges(disjoint));

    // Add onto null creates a fresh mask
    const fromNull = combineSelectionWithRect(null, { x: 2, y: 2, width: 2, height: 2 }, 'add', 10, 10)!;
    expect(fromNull.pixelCount).toBe(4);
    expect(fromNull.isRectangular).toBe(true);
  });

  it('supports subtract mode for corner bite, splitting into islands, interior holes, and full erase', () => {
    const base = createSelectionMaskFromRect({ x: 1, y: 1, width: 4, height: 4 }, 10, 10)!;

    // Corner bite -> exact 6-vertex L-shape
    const cornerBite = combineSelectionWithRect(base, { x: 3, y: 1, width: 2, height: 2 }, 'subtract', 10, 10)!;
    expect(cornerBite.bounds).toEqual({ x: 1, y: 1, width: 4, height: 4 });
    expect(cornerBite.pixelCount).toBe(12);
    expect(cornerBite.isRectangular).toBe(false);
    const biteLoops = traceSelectionLoops(cornerBite);
    expect(biteLoops).toHaveLength(1);
    expect(biteLoops[0]).toHaveLength(6);
    expectCleanOrthogonalLoops(biteLoops);
    expect(signedArea(biteLoops[0])).toBe(12);
    expect(loopPerimeter(biteLoops[0])).toBe(countBoundaryEdges(cornerBite));

    // Strip subtract tightens bounds and preserves isRectangular
    const trimmed = combineSelectionWithRect(base, { x: 1, y: 1, width: 1, height: 4 }, 'subtract', 10, 10)!;
    expect(trimmed.bounds).toEqual({ x: 2, y: 1, width: 3, height: 4 });
    expect(trimmed.pixelCount).toBe(12);
    expect(trimmed.isRectangular).toBe(true);

    // Splitting into 2 separate islands
    const split = combineSelectionWithRect(base, { x: 2, y: 1, width: 1, height: 4 }, 'subtract', 10, 10)!;
    expect(split.bounds).toEqual({ x: 1, y: 1, width: 4, height: 4 });
    expect(split.pixelCount).toBe(12);
    expect(split.isRectangular).toBe(false);
    const splitLoops = traceSelectionLoops(split);
    expect(splitLoops).toHaveLength(2);
    expectCleanOrthogonalLoops(splitLoops);
    expect(splitLoops.every((l) => signedArea(l) > 0)).toBe(true);
    expect(splitLoops.reduce((acc, l) => acc + signedArea(l), 0)).toBe(12);

    // Punching interior hole -> 2 loops (1 CW outer + 1 CCW inner)
    const holed = combineSelectionWithRect(base, { x: 2, y: 2, width: 2, height: 2 }, 'subtract', 10, 10)!;
    expect(holed.bounds).toEqual({ x: 1, y: 1, width: 4, height: 4 });
    expect(holed.pixelCount).toBe(12);
    expect(holed.isRectangular).toBe(false);
    const holeLoops = traceSelectionLoops(holed);
    expect(holeLoops).toHaveLength(2);
    expectCleanOrthogonalLoops(holeLoops);
    const areas = holeLoops.map(signedArea).sort((a, b) => a - b);
    expect(areas).toEqual([-4, 16]); // inner CCW hole (-4) + outer CW square (+16) = 12
    expect(holeLoops.reduce((acc, l) => acc + loopPerimeter(l), 0)).toBe(24);

    // Full erase returns null
    expect(combineSelectionWithRect(base, { x: 0, y: 0, width: 10, height: 10 }, 'subtract', 10, 10)).toBeNull();
    expect(combineSelectionWithRect(null, { x: 0, y: 0, width: 4, height: 4 }, 'subtract', 10, 10)).toBeNull();

    // Non-overlapping subtract keeps selection intact
    const unchanged = combineSelectionWithRect(base, { x: 7, y: 7, width: 2, height: 2 }, 'subtract', 10, 10)!;
    expect(unchanged.pixelCount).toBe(16);
    expect(unchanged.bounds).toEqual(base.bounds);
  });

  it('handles 1x1 add and subtract cleanly', () => {
    const px1 = combineSelectionWithRect(null, { x: 3, y: 4, width: 1, height: 1 }, 'add', 8, 8)!;
    expect(px1.bounds).toEqual({ x: 3, y: 4, width: 1, height: 1 });
    expect(px1.pixelCount).toBe(1);
    expect(px1.isRectangular).toBe(true);
    expect(traceSelectionLoops(px1)).toEqual([
      [
        { x: 3, y: 4 },
        { x: 4, y: 4 },
        { x: 4, y: 5 },
        { x: 3, y: 5 },
      ],
    ]);

    // Subtract the exact 1x1 pixel -> null
    expect(combineSelectionWithRect(px1, { x: 3, y: 4, width: 1, height: 1 }, 'subtract', 8, 8)).toBeNull();
  });

  it('traces checkerboard diagonal kiss vertices cleanly with zero figure-8 crossings', () => {
    // Case 1: NW (0,0) + SE (1,1) touching at vertex (1,1)
    let diag1 = createSelectionMaskFromRect({ x: 0, y: 0, width: 1, height: 1 }, 6, 6)!;
    diag1 = combineSelectionWithRect(diag1, { x: 1, y: 1, width: 1, height: 1 }, 'add', 6, 6)!;
    expect(diag1.pixelCount).toBe(2);
    expect(diag1.isRectangular).toBe(false);

    const loops1 = traceSelectionLoops(diag1);
    expect(loops1).toHaveLength(2);
    expectCleanOrthogonalLoops(loops1);
    expect(loops1.map((l) => l.length)).toEqual([4, 4]);
    expect(loops1.map(signedArea)).toEqual([1, 1]);
    expect(loops1.reduce((acc, l) => acc + loopPerimeter(l), 0)).toBe(8);

    // Case 2: NE (1,0) + SW (0,1) touching at vertex (1,1)
    let diag2 = createSelectionMaskFromRect({ x: 1, y: 0, width: 1, height: 1 }, 6, 6)!;
    diag2 = combineSelectionWithRect(diag2, { x: 0, y: 1, width: 1, height: 1 }, 'add', 6, 6)!;
    const loops2 = traceSelectionLoops(diag2);
    expect(loops2).toHaveLength(2);
    expectCleanOrthogonalLoops(loops2);
    expect(loops2.map((l) => l.length)).toEqual([4, 4]);
    expect(loops2.map(signedArea)).toEqual([1, 1]);
    expect(loops2.reduce((acc, l) => acc + loopPerimeter(l), 0)).toBe(8);

    // Case 3: 3x3 checkerboard (5 pixels, 4 kiss vertices) -> 5 separate 4-vertex CW loops
    let checker: SelectionMask | null = null;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < 3; x++) {
        if ((x + y) % 2 === 0) {
          checker = combineSelectionWithRect(checker, { x, y, width: 1, height: 1 }, 'add', 6, 6);
        }
      }
    }
    expect(checker).not.toBeNull();
    expect(checker!.pixelCount).toBe(5);
    const checkerLoops = traceSelectionLoops(checker!);
    expect(checkerLoops).toHaveLength(5);
    expectCleanOrthogonalLoops(checkerLoops);
    expect(checkerLoops.reduce((acc, l) => acc + signedArea(l), 0)).toBe(5);
    expect(checkerLoops.reduce((acc, l) => acc + loopPerimeter(l), 0)).toBe(20);

    // Case 4: 4x4 square minus two diagonally kissing interior holes at (1,1) and (2,2)
    let kissHoles = createSelectionMaskFromRect({ x: 0, y: 0, width: 4, height: 4 }, 6, 6)!;
    kissHoles = combineSelectionWithRect(kissHoles, { x: 1, y: 1, width: 1, height: 1 }, 'subtract', 6, 6)!;
    kissHoles = combineSelectionWithRect(kissHoles, { x: 2, y: 2, width: 1, height: 1 }, 'subtract', 6, 6)!;
    expect(kissHoles.pixelCount).toBe(14);
    const kissHoleLoops = traceSelectionLoops(kissHoles);
    expectCleanOrthogonalLoops(kissHoleLoops);
    expect(kissHoleLoops.reduce((acc, l) => acc + signedArea(l), 0)).toBe(14);
    expect(kissHoleLoops.reduce((acc, l) => acc + loopPerimeter(l), 0)).toBe(countBoundaryEdges(kissHoles));
  });

  it('simplifies collinear vertices including wrap-around and formats SVG paths accurately', () => {
    // 5x3 rectangle forced through general tracer (isRectangular: false) still simplifies to 4 corners
    const rect = createSelectionMaskFromRect({ x: 2, y: 3, width: 5, height: 3 }, 12, 12)!;
    const generalLoops = traceSelectionLoops({ ...rect, isRectangular: false });
    expect(generalLoops).toHaveLength(1);
    expect(generalLoops[0]).toEqual([
      { x: 2, y: 3 },
      { x: 7, y: 3 },
      { x: 7, y: 6 },
      { x: 2, y: 6 },
    ]);

    // Fast path produces exact same clockwise 4-vertex loop
    const fastLoops = traceSelectionLoops(rect);
    expect(fastLoops).toEqual(generalLoops);

    // SVG path conversion
    expect(selectionLoopsToSvgPath([], 2, 10, 20)).toBe('');
    expect(selectionLoopsToSvgPath(fastLoops, 2, 10, 20)).toBe(
      'M 14 26 L 24 26 L 24 32 L 14 32 Z',
    );

    // Multi-loop SVG path (outer + hole)
    const holed = combineSelectionWithRect(rect, { x: 3, y: 4, width: 1, height: 1 }, 'subtract', 12, 12)!;
    const svg = selectionLoopsToSvgPath(traceSelectionLoops(holed), 4, 0, 0);
    expect(svg.split('Z').length - 1).toBe(2);
    expect(svg.startsWith('M ')).toBe(true);
    expect(svg.endsWith(' Z')).toBe(true);
  });

  it('clamps and remaps SelectionMask across canvas resizes', () => {
    expect(clampSelectionMask(null, 10, 10)).toBeNull();

    // L-shape on 10x10
    let mask = createSelectionMaskFromRect({ x: 2, y: 2, width: 6, height: 6 }, 10, 10)!;
    mask = combineSelectionWithRect(mask, { x: 5, y: 5, width: 3, height: 3 }, 'subtract', 10, 10)!;

    // Same dimensions -> identity fast path
    expect(clampSelectionMask(mask, 10, 10)).toBe(mask);

    // Shrink to 5x5 -> clips to [2..4] x [2..4], which is a clean 3x3 rectangle!
    const shrunk = clampSelectionMask(mask, 5, 5)!;
    expect(shrunk.canvasWidth).toBe(5);
    expect(shrunk.canvasHeight).toBe(5);
    expect(shrunk.bounds).toEqual({ x: 2, y: 2, width: 3, height: 3 });
    expect(shrunk.pixelCount).toBe(9);
    expect(shrunk.isRectangular).toBe(true);

    // Shrink to 2x2 -> completely outside -> null
    expect(clampSelectionMask(mask, 2, 2)).toBeNull();

    // Grow to 16x16 -> preserves exact selected coordinates under new stride
    const grown = clampSelectionMask(mask, 16, 16)!;
    expect(grown.canvasWidth).toBe(16);
    expect(grown.canvasHeight).toBe(16);
    expect(grown.pixelCount).toBe(mask.pixelCount);
    expect(grown.bounds).toEqual(mask.bounds);
    expect(grown.isRectangular).toBe(false);
    expect(isPointInSelection(grown, 2, 2)).toBe(true);
    expect(isPointInSelection(grown, 6, 6)).toBe(false);
    expect(isIndexInSelection(grown, 2 * 16 + 2)).toBe(true);
  });

  it('iterates every selected pixel in row-major order via forEachSelectedPixel', () => {
    let mask = createSelectionMaskFromRect({ x: 1, y: 1, width: 3, height: 3 }, 6, 6)!;
    mask = combineSelectionWithRect(mask, { x: 2, y: 2, width: 1, height: 1 }, 'subtract', 6, 6)!;

    const visited: Array<[number, number, number]> = [];
    forEachSelectedPixel(mask, (x, y, idx) => {
      visited.push([x, y, idx]);
    });

    expect(visited).toEqual([
      [1, 1, 7],
      [2, 1, 8],
      [3, 1, 9],
      [1, 2, 13],
      [3, 2, 15],
      [1, 3, 19],
      [2, 3, 20],
      [3, 3, 21],
    ]);
  });
});
