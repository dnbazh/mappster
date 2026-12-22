import { describe, expect, it } from 'vitest';
import { computeFloodFillChanges, resolveFloodFillGlobal } from '../floodFill';
import { combineSelectionWithRect, createSelectionMaskFromRect } from '../selection';

describe('computeFloodFillChanges', () => {
  it('fills a contiguous 4-connected region and does not bleed across borders', () => {
    // 4x4 grid:
    // 1 1 2 1
    // 1 2 2 1
    // 1 1 2 1
    // 2 2 2 1
    const width = 4;
    const height = 4;
    const groups = new Int16Array([
      1, 1, 2, 1,
      1, 2, 2, 1,
      1, 1, 2, 1,
      2, 2, 2, 1,
    ]);
    const tones = new Uint8Array(width * height).fill(1); // normal

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 0,
      startY: 0,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 5,
      fillTone: 'light',
    });

    const indices = changes.map((c) => c.index).sort((a, b) => a - b);
    expect(indices).toEqual([0, 1, 4, 8, 9]);
    expect(
      changes.every(
        (c) =>
          c.next.kind === 'paint' &&
          c.next.colorGroupId === 5 &&
          c.next.tone === 'light',
      ),
    ).toBe(true);
  });

  it('does NOT cross diagonal connections (strictly 4-connected)', () => {
    // 3x3 checkerboard of group 1 and group 2:
    // 1 2 1
    // 2 1 2
    // 1 2 1
    const width = 3;
    const height = 3;
    const groups = new Int16Array([
      1, 2, 1,
      2, 1, 2,
      1, 2, 1,
    ]);
    const tones = new Uint8Array(width * height).fill(1);

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 1,
      startY: 1,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 9,
      fillTone: 'dark',
    });

    // Center pixel only (index 4); diagonals 0, 2, 6, 8 must NOT be filled
    expect(changes).toEqual([
      { index: 4, next: { kind: 'paint', colorGroupId: 9, tone: 'dark' } },
    ]);
  });

  it('respects tone differences within the same colorGroupId', () => {
    // Same color group (3) everywhere, but tones differ:
    // Row 0: 0 0 1 1
    // Row 1: 0 2 1 1
    const width = 4;
    const height = 2;
    const groups = new Int16Array(width * height).fill(3);
    const tones = new Uint8Array([
      0, 0, 1, 1,
      0, 2, 1, 1,
    ]);

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 0,
      startY: 0,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 3,
      fillTone: 'light',
    });

    const indices = changes.map((c) => c.index).sort((a, b) => a - b);
    expect(indices).toEqual([0, 1, 4]);
    expect(changes[0].next).toEqual({
      kind: 'paint',
      colorGroupId: 3,
      tone: 'light',
    });
  });

  it('fills contiguous empty (-1) regions regardless of stale tone values', () => {
    // -1 -1  4 -1
    // -1  4  4 -1
    const width = 4;
    const height = 2;
    const groups = new Int16Array([
      -1, -1, 4, -1,
      -1, 4, 4, -1,
    ]);
    // Different stale tone indices in empty pixels must still match!
    const tones = new Uint8Array([
      0, 2, 1, 1,
      1, 1, 1, 0,
    ]);

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 0,
      startY: 0,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 7,
      fillTone: 'normal',
    });

    const indices = changes.map((c) => c.index).sort((a, b) => a - b);
    expect(indices).toEqual([0, 1, 4]);
  });

  it('returns [] (no-op) when target color and tone already match fill', () => {
    const width = 4;
    const height = 4;
    const groups = new Int16Array(width * height).fill(6);
    const tones = new Uint8Array(width * height).fill(2); // light

    const localNoop = computeFloodFillChanges({
      width,
      height,
      startX: 2,
      startY: 2,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 6,
      fillTone: 'light',
      globalReplace: false,
    });
    expect(localNoop).toEqual([]);

    const globalNoop = computeFloodFillChanges({
      width,
      height,
      startX: 2,
      startY: 2,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 6,
      fillTone: 'light',
      globalReplace: true,
    });
    expect(globalNoop).toEqual([]);
  });

  it('replaces all disconnected matching pixels when globalReplace is true (Shift+Click)', () => {
    // 4x2 grid with two separate islands of (group=1, tone=0) and one (group=1, tone=2):
    // (1,0) (2,1) (1,0) (1,2)
    // (2,1) (2,1) (2,1) (1,0)
    const width = 4;
    const height = 2;
    const groups = new Int16Array([
      1, 2, 1, 1,
      2, 2, 2, 1,
    ]);
    const tones = new Uint8Array([
      0, 1, 0, 2,
      1, 1, 1, 0,
    ]);

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 0,
      startY: 0,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 10,
      fillTone: 'normal',
      globalReplace: true,
    });

    expect(changes.map((c) => c.index)).toEqual([0, 2, 7]);
    expect(
      changes.every(
        (c) =>
          c.next.kind === 'paint' &&
          c.next.colorGroupId === 10 &&
          c.next.tone === 'normal',
      ),
    ).toBe(true);
  });

  it('replaces all empty (-1) pixels across entire canvas when globalReplace is true', () => {
    const width = 3;
    const height = 2;
    const groups = new Int16Array([-1, 5, -1, 5, -1, 5]);
    const tones = new Uint8Array([0, 1, 2, 1, 1, 1]);

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 0,
      startY: 0,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 2,
      fillTone: 'dark',
      globalReplace: true,
    });

    expect(changes.map((c) => c.index)).toEqual([0, 2, 4]);
  });

  it('safely returns [] for out-of-bounds coordinates and invalid dimensions', () => {
    const groups = new Int16Array(16).fill(1);
    const tones = new Uint8Array(16).fill(1);

    expect(
      computeFloodFillChanges({
        width: 4,
        height: 4,
        startX: -1,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 2,
        fillTone: 'normal',
      }),
    ).toEqual([]);

    expect(
      computeFloodFillChanges({
        width: 4,
        height: 4,
        startX: 4,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 2,
        fillTone: 'normal',
      }),
    ).toEqual([]);

    expect(
      computeFloodFillChanges({
        width: 4,
        height: 4,
        startX: 0,
        startY: -1,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 2,
        fillTone: 'normal',
      }),
    ).toEqual([]);

    expect(
      computeFloodFillChanges({
        width: 4,
        height: 4,
        startX: 0,
        startY: 4,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 2,
        fillTone: 'normal',
      }),
    ).toEqual([]);

    expect(
      computeFloodFillChanges({
        width: 0,
        height: 4,
        startX: 0,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 2,
        fillTone: 'normal',
      }),
    ).toEqual([]);

    expect(
      computeFloodFillChanges({
        width: 4,
        height: 4,
        startX: Number.NaN,
        startY: 1,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 2,
        fillTone: 'normal',
      }),
    ).toEqual([]);
  });

  it('handles a full 256x256 (65,536-pixel) region without stack overflow', () => {
    const width = 256;
    const height = 256;
    const total = width * height;
    const groups = new Int16Array(total).fill(4);
    const tones = new Uint8Array(total).fill(1);

    // Carve an impassable 1px barrier around a 2x2 corner (0..1, 0..1)
    groups[0 * width + 2] = 9;
    groups[1 * width + 2] = 9;
    groups[2 * width + 0] = 9;
    groups[2 * width + 1] = 9;
    groups[2 * width + 2] = 9;

    const changes = computeFloodFillChanges({
      width,
      height,
      startX: 128,
      startY: 128,
      resolvedColorGroupIds: groups,
      resolvedTones: tones,
      fillColorGroupId: 12,
      fillTone: 'dark',
    });

    // Total minus 5 barrier pixels and 4 enclosed corner pixels
    expect(changes).toHaveLength(total - 9);
  });

  it('resolves globalReplace from fillMode with Shift temporary inversion', () => {
    expect(resolveFloodFillGlobal('contiguous', false)).toBe(false);
    expect(resolveFloodFillGlobal('contiguous', true)).toBe(true);
    expect(resolveFloodFillGlobal('global', false)).toBe(true);
    expect(resolveFloodFillGlobal('global', true)).toBe(false);
  });

  describe('selectionMask constraints', () => {
    it('returns [] immediately when clicking outside selectionMask (contiguous and global)', () => {
      const width = 5;
      const height = 5;
      const groups = new Int16Array(width * height).fill(1);
      const tones = new Uint8Array(width * height).fill(1);
      const mask = createSelectionMaskFromRect({ x: 1, y: 1, width: 2, height: 2 }, width, height)!;

      expect(
        computeFloodFillChanges({
          width,
          height,
          startX: 0,
          startY: 0,
          resolvedColorGroupIds: groups,
          resolvedTones: tones,
          fillColorGroupId: 4,
          fillTone: 'light',
          globalReplace: false,
          selectionMask: mask,
        }),
      ).toEqual([]);

      expect(
        computeFloodFillChanges({
          width,
          height,
          startX: 4,
          startY: 4,
          resolvedColorGroupIds: groups,
          resolvedTones: tones,
          fillColorGroupId: 4,
          fillTone: 'light',
          globalReplace: true,
          selectionMask: mask,
        }),
      ).toEqual([]);
    });

    it('restricts contiguous BFS to L-shaped and holed selection masks', () => {
      // Uniform 4x4 canvas of group 1, tone 1
      const width = 4;
      const height = 4;
      const groups = new Int16Array(width * height).fill(1);
      const tones = new Uint8Array(width * height).fill(1);

      // L-shape: 4x4 minus top-right 2x2 ([2..3] x [0..1]) -> 12 selected pixels
      const full = createSelectionMaskFromRect({ x: 0, y: 0, width: 4, height: 4 }, width, height)!;
      const lMask = combineSelectionWithRect(full, { x: 2, y: 0, width: 2, height: 2 }, 'subtract', width, height)!;

      const lChanges = computeFloodFillChanges({
        width,
        height,
        startX: 0,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 8,
        fillTone: 'dark',
        selectionMask: lMask,
      });

      const lIndices = lChanges.map((c) => c.index).sort((a, b) => a - b);
      // Unselected indices are 2, 3, 6, 7
      expect(lIndices).toEqual([0, 1, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15]);

      // Selection with a 2x2 center hole ([1..2] x [1..2]) -> 12 border pixels
      const holedMask = combineSelectionWithRect(full, { x: 1, y: 1, width: 2, height: 2 }, 'subtract', width, height)!;
      const holeChanges = computeFloodFillChanges({
        width,
        height,
        startX: 0,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 8,
        fillTone: 'dark',
        selectionMask: holedMask,
      });
      const holeIndices = holeChanges.map((c) => c.index).sort((a, b) => a - b);
      // Hole indices 5, 6, 9, 10 must remain untouched
      expect(holeIndices).toEqual([0, 1, 2, 3, 4, 7, 8, 11, 12, 13, 14, 15]);
    });

    it('restricts contiguous fill to clicked island while globalReplace fills all selected islands only', () => {
      // 5x3 grid where group 1 appears everywhere except a separator column
      const width = 5;
      const height = 3;
      const groups = new Int16Array([
        1, 1, 1, 1, 1,
        1, 2, 1, 2, 1,
        1, 1, 1, 1, 1,
      ]);
      const tones = new Uint8Array(width * height).fill(1);

      // Two disjoint selection islands: left [0..1] x [0..2] and right [3..4] x [0..2]
      let mask = createSelectionMaskFromRect({ x: 0, y: 0, width: 2, height: 3 }, width, height)!;
      mask = combineSelectionWithRect(mask, { x: 3, y: 0, width: 2, height: 3 }, 'add', width, height)!;

      // Contiguous fill starting in left island MUST stay inside left island (cannot cross unselected col 2)
      const contiguous = computeFloodFillChanges({
        width,
        height,
        startX: 0,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 6,
        fillTone: 'light',
        globalReplace: false,
        selectionMask: mask,
      });
      expect(contiguous.map((c) => c.index).sort((a, b) => a - b)).toEqual([0, 1, 5, 10, 11]);

      // Global replace starting in left island fills matching group-1 pixels in BOTH selected islands,
      // skipping group-2 pixels (idx 6, 8) and skipping unselected col 2 (idx 2, 7, 12)
      const global = computeFloodFillChanges({
        width,
        height,
        startX: 0,
        startY: 0,
        resolvedColorGroupIds: groups,
        resolvedTones: tones,
        fillColorGroupId: 6,
        fillTone: 'light',
        globalReplace: true,
        selectionMask: mask,
      });
      expect(global.map((c) => c.index)).toEqual([0, 1, 3, 4, 5, 9, 10, 11, 13, 14]);
    });
  });
});
