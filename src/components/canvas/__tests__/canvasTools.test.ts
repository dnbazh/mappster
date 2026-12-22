import { describe, expect, it } from 'vitest';
import type { CanvasTool } from '../../../types/mapart';
import type { FloatingPasteState } from '../../../types/store';
import {
  CONTEXT_BAR_GAP_PX,
  FLOATING_MARGIN_PX,
  clampFloatingRectPosition,
  computeDockedContextPosition,
} from '../FloatingToolbar';
import {
  isAltEyedropperActive,
  shouldPanOnBackgroundPointerDown,
} from '../useCanvasGestures';

const ALL_TOOLS: readonly CanvasTool[] = [
  'pencil',
  'eraser',
  'fill',
  'select',
  'eyedropper',
  'hand',
];

function makeFloatingPaste(x: number, y: number, width: number, height: number): FloatingPasteState {
  return {
    x,
    y,
    patch: {
      width,
      height,
      pixels: new Array(width * height).fill(null),
    },
  };
}

describe('isAltEyedropperActive', () => {
  it('activates temporary eyedropper only when Alt is held on pencil or fill', () => {
    const expectedWhenAltHeld: Record<CanvasTool, boolean> = {
      pencil: true,
      fill: true,
      eraser: false,
      select: false,
      eyedropper: false,
      hand: false,
    };

    for (const tool of ALL_TOOLS) {
      expect(isAltEyedropperActive(tool, true)).toBe(expectedWhenAltHeld[tool]);
      expect(isAltEyedropperActive(tool, false)).toBe(false);
    }
  });
});

describe('shouldPanOnBackgroundPointerDown', () => {
  it('returns false for pixels inside canvas bounds including edges', () => {
    expect(shouldPanOnBackgroundPointerDown(0, 0, 128, 128, null)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(127, 0, 128, 128, null)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(0, 127, 128, 128, null)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(127, 127, 128, 128, null)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(64, 32, 128, 128, null)).toBe(false);
  });

  it('returns true for pixels outside canvas bounds on all four sides', () => {
    expect(shouldPanOnBackgroundPointerDown(-1, 0, 128, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(0, -1, 128, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(128, 0, 128, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(0, 128, 128, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(-25, -40, 128, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(256, 300, 128, 128, null)).toBe(true);
  });

  it('handles non-rectangular and empty canvas dimensions', () => {
    expect(shouldPanOnBackgroundPointerDown(255, 127, 256, 128, null)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(256, 127, 256, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(0, 0, 0, 128, null)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(0, 0, 128, 0, null)).toBe(true);
  });

  it('returns false when clicking inside an active floatingPaste extending outside the canvas', () => {
    const paste = makeFloatingPaste(-10, -5, 20, 15);

    // Inside paste & outside canvas
    expect(shouldPanOnBackgroundPointerDown(-10, -5, 128, 128, paste)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(-1, -1, 128, 128, paste)).toBe(false);
    expect(shouldPanOnBackgroundPointerDown(9, -1, 128, 128, paste)).toBe(false);

    // Inside paste & inside canvas
    expect(shouldPanOnBackgroundPointerDown(5, 5, 128, 128, paste)).toBe(false);

    // Outside paste & inside canvas -> still false (on canvas)
    expect(shouldPanOnBackgroundPointerDown(50, 50, 128, 128, paste)).toBe(false);

    // Outside paste & outside canvas -> pans background
    expect(shouldPanOnBackgroundPointerDown(-11, -5, 128, 128, paste)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(10, -1, 128, 128, paste)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(-1, 10, 128, 128, paste)).toBe(true);
    expect(shouldPanOnBackgroundPointerDown(150, 150, 128, 128, paste)).toBe(true);
  });
});

describe('viewport floating toolbar positioning helpers', () => {
  it('clamps viewport positions inside full window bounds with uniform margin', () => {
    const vw = 1920;
    const vh = 1080;
    const boxW = 540;
    const boxH = 52;

    // Freely allows positioning over topbar / sidebars within margin
    expect(clampFloatingRectPosition(15, 12, boxW, boxH, vw, vh)).toEqual({ x: 15, y: 12 });
    expect(clampFloatingRectPosition(1350, 40, boxW, boxH, vw, vh)).toEqual({ x: 1350, y: 40 });

    // Clamps out-of-bounds negative & overflow coordinates to viewport edges
    expect(clampFloatingRectPosition(-100, -50, boxW, boxH, vw, vh)).toEqual({
      x: FLOATING_MARGIN_PX,
      y: FLOATING_MARGIN_PX,
    });
    expect(clampFloatingRectPosition(2500, 1500, boxW, boxH, vw, vh)).toEqual({
      x: vw - boxW - FLOATING_MARGIN_PX,
      y: vh - boxH - FLOATING_MARGIN_PX,
    });
  });

  it('clamps cleanly on narrow mobile viewports when toolbar is near viewport width', () => {
    expect(clampFloatingRectPosition(50, 700, 380, 52, 360, 640)).toEqual({
      x: FLOATING_MARGIN_PX,
      y: 640 - 52 - FLOATING_MARGIN_PX,
    });
  });

  it('docks context bar centered above or below main bar within viewport bounds', () => {
    const vw = 1440;
    const vh = 900;

    // Main bar in lower half -> openUpwards = true
    const above = computeDockedContextPosition({
      mainPos: { x: 450, y: 820 },
      mainWidth: 540,
      mainHeight: 52,
      contextWidth: 300,
      contextHeight: 44,
      workspaceWidth: vw,
      workspaceHeight: vh,
      openUpwards: true,
    });
    expect(above).toEqual({
      x: 450 + (540 - 300) / 2,
      y: 820 - CONTEXT_BAR_GAP_PX - 44,
    });

    // Main bar in upper half (e.g. dragged over TopBar) -> openUpwards = false
    const below = computeDockedContextPosition({
      mainPos: { x: 120, y: 12 },
      mainWidth: 540,
      mainHeight: 52,
      contextWidth: 300,
      contextHeight: 44,
      workspaceWidth: vw,
      workspaceHeight: vh,
      openUpwards: false,
    });
    expect(below).toEqual({
      x: 120 + (540 - 300) / 2,
      y: 12 + 52 + CONTEXT_BAR_GAP_PX,
    });
  });

  it('clamps docked context bar inside viewport when main bar is dragged to a corner', () => {
    const vw = 1280;
    const vh = 720;

    // Near top-right corner with wider context bar
    const clampedTopRight = computeDockedContextPosition({
      mainPos: { x: 1050, y: 10 },
      mainWidth: 220,
      mainHeight: 52,
      contextWidth: 420,
      contextHeight: 44,
      workspaceWidth: vw,
      workspaceHeight: vh,
      openUpwards: false,
    });
    expect(clampedTopRight).toEqual({
      x: vw - 420 - FLOATING_MARGIN_PX,
      y: 10 + 52 + CONTEXT_BAR_GAP_PX,
    });

    // Near top edge with openUpwards=true still clamps to top margin
    const clampedTop = computeDockedContextPosition({
      mainPos: { x: 20, y: 15 },
      mainWidth: 200,
      mainHeight: 52,
      contextWidth: 320,
      contextHeight: 44,
      workspaceWidth: vw,
      workspaceHeight: vh,
      openUpwards: true,
    });
    expect(clampedTop).toEqual({
      x: FLOATING_MARGIN_PX,
      y: FLOATING_MARGIN_PX,
    });
  });
});
