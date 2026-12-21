import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveBrushColor,
  CanvasTool,
  PixelOverride,
  SelectionRect,
} from '../../types/mapart';
import type { FloatingPasteState } from '../../types/store';

export interface ViewportTransform {
  zoom: number;
  panX: number;
  panY: number;
}

export interface HoverPixelInfo {
  x: number;
  y: number;
}

export interface StrokePreviewPoint {
  x: number;
  y: number;
  override: PixelOverride;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 32;
export const BRUSH_SIZES = [1, 2, 3, 5, 8] as const;

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export function bresenhamLine(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let cx = x0;
  let cy = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    points.push([cx, cy]);
    if (cx === x1 && cy === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
  return points;
}

export function getBrushOffsets(size: number): Array<[number, number]> {
  if (size <= 1) return [[0, 0]];
  if (size === 2) {
    return [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
  }
  const offsets: Array<[number, number]> = [];
  const half = Math.floor(size / 2);
  const radius = size / 2;
  const center = (size - 1) / 2;
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      // Crisp pixel-art circle for sizes >= 4, crisp square for size 3
      if (size >= 4) {
        const dist = Math.hypot(dx - center, dy - center);
        if (dist > radius + 0.15) continue;
      }
      offsets.push([dx - half, dy - half]);
    }
  }
  return offsets;
}

interface UseCanvasGesturesParams {
  containerRef: React.RefObject<HTMLDivElement | null>;
  mapWidth: number;
  mapHeight: number;
  activeTool: CanvasTool;
  activeColor: ActiveBrushColor;
  brushSize: number;
  spaceHeld: boolean;
  altHeld: boolean;
  floatingPaste: FloatingPasteState | null;
  onCommitStroke: (changes: Array<{ index: number; next: PixelOverride | undefined }>) => void;
  onSetSelection: (rect: SelectionRect | null) => void;
  onPickColor: (x: number, y: number) => boolean;
  onMoveFloatingPaste: (x: number, y: number) => void;
  onCommitFloatingPaste: () => void;
  onStrokePreviewChange: (preview: Map<number, PixelOverride>) => void;
  onDraftSelectionChange: (rect: SelectionRect | null) => void;
}

interface ActivePointer {
  x: number;
  y: number;
}

type InteractionMode =
  | 'idle'
  | 'pan'
  | 'pinch'
  | 'draw'
  | 'select'
  | 'eyedropper'
  | 'drag_paste';

export function useCanvasGestures(params: UseCanvasGesturesParams) {
  const {
    containerRef,
    mapWidth,
    mapHeight,
    activeTool,
    activeColor,
    brushSize,
    spaceHeld,
    altHeld,
    floatingPaste,
    onCommitStroke,
    onSetSelection,
    onPickColor,
    onMoveFloatingPaste,
    onCommitFloatingPaste,
    onStrokePreviewChange,
    onDraftSelectionChange,
  } = params;

  const [viewport, setViewport] = useState<ViewportTransform>({
    zoom: 3,
    panX: 40,
    panY: 40,
  });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const [hoverPixel, setHoverPixel] = useState<HoverPixelInfo | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const modeRef = useRef<InteractionMode>('idle');
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 0,
    panY: 0,
  });
  const strokeRef = useRef<{
    map: Map<number, PixelOverride>;
    lastPx: number;
    lastPy: number;
    startedAt: number;
    overrideValue: PixelOverride;
    offsets: Array<[number, number]>;
  } | null>(null);
  const selectStartRef = useRef<{ x: number; y: number } | null>(null);
  const pasteDragRef = useRef<{
    startMapX: number;
    startMapY: number;
    origPasteX: number;
    origPasteY: number;
  } | null>(null);
  const lastTapInsidePasteRef = useRef<number>(0);

  const fitToView = useCallback(() => {
    const el = containerRef.current;
    if (!el || mapWidth <= 0 || mapHeight <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const padX = rect.width < 640 ? 28 : 96;
    const padY = rect.width < 640 ? 88 : 112;
    const availW = Math.max(64, rect.width - padX);
    const availH = Math.max(64, rect.height - padY);
    const nextZoom = clampZoom(Math.min(availW / mapWidth, availH / mapHeight));
    const panX = (rect.width - mapWidth * nextZoom) / 2;
    const panY = (rect.height - mapHeight * nextZoom) / 2;
    const next = { zoom: nextZoom, panX, panY };
    viewportRef.current = next;
    setViewport(next);
  }, [containerRef, mapWidth, mapHeight]);

  // Auto fit when map dimensions change or on initial container mount
  const hasFittedRef = useRef(false);
  const prevDimsRef = useRef({ mapWidth, mapHeight });

  useEffect(() => {
    const dimsChanged =
      prevDimsRef.current.mapWidth !== mapWidth || prevDimsRef.current.mapHeight !== mapHeight;
    if (!hasFittedRef.current || dimsChanged) {
      prevDimsRef.current = { mapWidth, mapHeight };
      const raf = requestAnimationFrame(() => {
        fitToView();
        hasFittedRef.current = true;
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [mapWidth, mapHeight, fitToView]);

  const zoomAroundLocalPoint = useCallback((targetZoom: number, localX: number, localY: number) => {
    const cur = viewportRef.current;
    const nextZoom = clampZoom(targetZoom);
    const mapX = (localX - cur.panX) / cur.zoom;
    const mapY = (localY - cur.panY) / cur.zoom;
    const nextPanX = localX - mapX * nextZoom;
    const nextPanY = localY - mapY * nextZoom;
    const next = { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
    viewportRef.current = next;
    setViewport(next);
  }, []);

  const zoomStep = useCallback(
    (factor: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      zoomAroundLocalPoint(viewportRef.current.zoom * factor, rect.width / 2, rect.height / 2);
    },
    [containerRef, zoomAroundLocalPoint],
  );

  const resetZoom100 = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    zoomAroundLocalPoint(1, rect.width / 2, rect.height / 2);
  }, [containerRef, zoomAroundLocalPoint]);

  const localToMapPixel = useCallback((localX: number, localY: number): [number, number] => {
    const cur = viewportRef.current;
    return [
      Math.floor((localX - cur.panX) / cur.zoom),
      Math.floor((localY - cur.panY) / cur.zoom),
    ];
  }, []);

  const getLocalCoords = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const el = containerRef.current;
      if (!el) return { x: 0, y: 0 };
      const rect = el.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    },
    [containerRef],
  );

  const stampBrushLine = useCallback(
    (x0: number, y0: number, x1: number, y1: number) => {
      const stroke = strokeRef.current;
      if (!stroke) return;
      const line = bresenhamLine(x0, y0, x1, y1);
      for (const [cx, cy] of line) {
        for (const [ox, oy] of stroke.offsets) {
          const px = cx + ox;
          const py = cy + oy;
          if (px >= 0 && px < mapWidth && py >= 0 && py < mapHeight) {
            stroke.map.set(py * mapWidth + px, stroke.overrideValue);
          }
        }
      }
      stroke.lastPx = x1;
      stroke.lastPy = y1;
      onStrokePreviewChange(new Map(stroke.map));
    },
    [mapWidth, mapHeight, onStrokePreviewChange],
  );

  const cancelPendingStroke = useCallback(() => {
    if (strokeRef.current) {
      strokeRef.current = null;
      onStrokePreviewChange(new Map());
    }
  }, [onStrokePreviewChange]);

  const finishStroke = useCallback(() => {
    const stroke = strokeRef.current;
    if (!stroke) return;
    strokeRef.current = null;
    onStrokePreviewChange(new Map());
    if (stroke.map.size > 0) {
      const changes: Array<{ index: number; next: PixelOverride | undefined }> = [];
      for (const [index, next] of stroke.map.entries()) {
        changes.push({ index, next });
      }
      onCommitStroke(changes);
    }
  }, [onCommitStroke, onStrokePreviewChange]);

  // Non-passive wheel listener for smooth cursor-anchored zoom
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y } = getLocalCoords(e.clientX, e.clientY);
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = Math.exp(-delta * 0.0018);
      zoomAroundLocalPoint(viewportRef.current.zoom * factor, x, y);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [containerRef, getLocalCoords, zoomAroundLocalPoint]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Ignore right-click context menu clicks
      if (e.pointerType === 'mouse' && e.button === 2) return;

      const el = containerRef.current;
      if (el) {
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Safe fallback if pointer capture fails
        }
      }

      const local = getLocalCoords(e.clientX, e.clientY);
      pointersRef.current.set(e.pointerId, local);

      // Two-finger pinch + pan gesture
      if (pointersRef.current.size === 2) {
        // Cancel accidental brief touch stroke when 2nd finger lands
        if (modeRef.current === 'draw') {
          cancelPendingStroke();
        }
        if (modeRef.current === 'select') {
          selectStartRef.current = null;
          onDraftSelectionChange(null);
        }
        modeRef.current = 'pinch';
        setIsPanning(true);
        return;
      }

      if (pointersRef.current.size > 2) {
        return;
      }

      const [mapX, mapY] = localToMapPixel(local.x, local.y);

      // Middle click OR Space-hold OR Hand tool -> Pan
      const isMiddleClick = e.pointerType === 'mouse' && e.button === 1;
      if (isMiddleClick || spaceHeld || activeTool === 'hand') {
        modeRef.current = 'pan';
        setIsPanning(true);
        panStartRef.current = {
          x: local.x,
          y: local.y,
          panX: viewportRef.current.panX,
          panY: viewportRef.current.panY,
        };
        return;
      }

      // Floating paste drag / double-tap commit
      if (floatingPaste) {
        const insidePaste =
          mapX >= floatingPaste.x &&
          mapX < floatingPaste.x + floatingPaste.patch.width &&
          mapY >= floatingPaste.y &&
          mapY < floatingPaste.y + floatingPaste.patch.height;

        if (insidePaste) {
          const now = Date.now();
          if (now - lastTapInsidePasteRef.current < 320) {
            lastTapInsidePasteRef.current = 0;
            onCommitFloatingPaste();
            modeRef.current = 'idle';
            return;
          }
          lastTapInsidePasteRef.current = now;
          modeRef.current = 'drag_paste';
          pasteDragRef.current = {
            startMapX: mapX,
            startMapY: mapY,
            origPasteX: floatingPaste.x,
            origPasteY: floatingPaste.y,
          };
          return;
        }
      }

      // Alt+click OR Eyedropper tool
      if (altHeld || activeTool === 'eyedropper') {
        modeRef.current = 'eyedropper';
        if (mapX >= 0 && mapX < mapWidth && mapY >= 0 && mapY < mapHeight) {
          onPickColor(mapX, mapY);
        }
        return;
      }

      // Area Selection tool
      if (activeTool === 'select') {
        modeRef.current = 'select';
        const clampedX = Math.max(0, Math.min(mapWidth - 1, mapX));
        const clampedY = Math.max(0, Math.min(mapHeight - 1, mapY));
        selectStartRef.current = { x: clampedX, y: clampedY };
        onDraftSelectionChange(null);
        return;
      }

      // Pencil or Eraser stroke
      if (activeTool === 'pencil' || activeTool === 'eraser') {
        modeRef.current = 'draw';
        const overrideValue: PixelOverride =
          activeTool === 'pencil'
            ? {
                kind: 'paint',
                colorGroupId: activeColor.colorGroupId,
                tone: activeColor.tone,
              }
            : { kind: 'empty' };
        strokeRef.current = {
          map: new Map(),
          lastPx: mapX,
          lastPy: mapY,
          startedAt: performance.now(),
          overrideValue,
          offsets: getBrushOffsets(brushSize),
        };
        stampBrushLine(mapX, mapY, mapX, mapY);
      }
    },
    [
      containerRef,
      getLocalCoords,
      localToMapPixel,
      spaceHeld,
      altHeld,
      activeTool,
      floatingPaste,
      activeColor,
      brushSize,
      mapWidth,
      mapHeight,
      cancelPendingStroke,
      onDraftSelectionChange,
      onCommitFloatingPaste,
      onPickColor,
      stampBrushLine,
    ],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const local = getLocalCoords(e.clientX, e.clientY);
      const [mapX, mapY] = localToMapPixel(local.x, local.y);

      if (mapX >= 0 && mapX < mapWidth && mapY >= 0 && mapY < mapHeight) {
        setHoverPixel((prev) => (prev && prev.x === mapX && prev.y === mapY ? prev : { x: mapX, y: mapY }));
      } else {
        setHoverPixel((prev) => (prev === null ? null : null));
      }

      if (!pointersRef.current.has(e.pointerId)) return;

      // Two-finger pinch + pan
      if (modeRef.current === 'pinch' && pointersRef.current.size === 2) {
        const entries = Array.from(pointersRef.current.entries());
        const [idA, prevA] = entries[0];
        const [, prevB] = entries[1];

        const nextA = e.pointerId === idA ? local : prevA;
        const nextB = e.pointerId === idA ? prevB : local;

        const prevMidX = (prevA.x + prevB.x) / 2;
        const prevMidY = (prevA.y + prevB.y) / 2;
        const nextMidX = (nextA.x + nextB.x) / 2;
        const nextMidY = (nextA.y + nextB.y) / 2;

        const prevDist = Math.hypot(prevB.x - prevA.x, prevB.y - prevA.y);
        const nextDist = Math.hypot(nextB.x - nextA.x, nextB.y - nextA.y);

        const cur = viewportRef.current;
        const scale = prevDist > 4 ? nextDist / prevDist : 1;
        const nextZoom = clampZoom(cur.zoom * scale);

        const mapMidX = (prevMidX - cur.panX) / cur.zoom;
        const mapMidY = (prevMidY - cur.panY) / cur.zoom;
        const nextPanX = nextMidX - mapMidX * nextZoom;
        const nextPanY = nextMidY - mapMidY * nextZoom;

        const next = { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
        viewportRef.current = next;
        setViewport(next);

        pointersRef.current.set(e.pointerId, local);
        return;
      }

      pointersRef.current.set(e.pointerId, local);

      if (modeRef.current === 'pan') {
        const start = panStartRef.current;
        const next: ViewportTransform = {
          zoom: viewportRef.current.zoom,
          panX: start.panX + (local.x - start.x),
          panY: start.panY + (local.y - start.y),
        };
        viewportRef.current = next;
        setViewport(next);
        return;
      }

      if (modeRef.current === 'drag_paste' && pasteDragRef.current) {
        const d = pasteDragRef.current;
        const nx = d.origPasteX + (mapX - d.startMapX);
        const ny = d.origPasteY + (mapY - d.startMapY);
        onMoveFloatingPaste(nx, ny);
        return;
      }

      if (modeRef.current === 'eyedropper') {
        if (mapX >= 0 && mapX < mapWidth && mapY >= 0 && mapY < mapHeight) {
          onPickColor(mapX, mapY);
        }
        return;
      }

      if (modeRef.current === 'select' && selectStartRef.current) {
        const s = selectStartRef.current;
        const curX = Math.max(0, Math.min(mapWidth - 1, mapX));
        const curY = Math.max(0, Math.min(mapHeight - 1, mapY));
        const x = Math.min(s.x, curX);
        const y = Math.min(s.y, curY);
        const width = Math.abs(curX - s.x) + 1;
        const height = Math.abs(curY - s.y) + 1;
        onDraftSelectionChange({
          x,
          y,
          width: Math.min(width, mapWidth - x),
          height: Math.min(height, mapHeight - y),
        });
        return;
      }

      if (modeRef.current === 'draw' && strokeRef.current) {
        stampBrushLine(strokeRef.current.lastPx, strokeRef.current.lastPy, mapX, mapY);
      }
    },
    [
      getLocalCoords,
      localToMapPixel,
      mapWidth,
      mapHeight,
      onMoveFloatingPaste,
      onPickColor,
      onDraftSelectionChange,
      stampBrushLine,
    ],
  );

  const handlePointerUpOrCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const local = getLocalCoords(e.clientX, e.clientY);
      pointersRef.current.delete(e.pointerId);

      if (modeRef.current === 'pinch') {
        if (pointersRef.current.size === 0) {
          modeRef.current = 'idle';
          setIsPanning(false);
        }
        return;
      }

      if (modeRef.current === 'draw') {
        finishStroke();
      } else if (modeRef.current === 'select' && selectStartRef.current) {
        const [mapX, mapY] = localToMapPixel(local.x, local.y);
        const s = selectStartRef.current;
        selectStartRef.current = null;
        onDraftSelectionChange(null);

        const curX = Math.max(0, Math.min(mapWidth - 1, mapX));
        const curY = Math.max(0, Math.min(mapHeight - 1, mapY));
        const dx = Math.abs(curX - s.x);
        const dy = Math.abs(curY - s.y);
        if (dx === 0 && dy === 0) {
          // Single click clears selection
          onSetSelection(null);
        } else {
          const x = Math.max(0, Math.min(s.x, curX));
          const y = Math.max(0, Math.min(s.y, curY));
          const width = Math.min(dx + 1, mapWidth - x);
          const height = Math.min(dy + 1, mapHeight - y);
          onSetSelection({ x, y, width, height });
        }
      } else if (modeRef.current === 'drag_paste') {
        pasteDragRef.current = null;
      }

      if (pointersRef.current.size === 0) {
        modeRef.current = 'idle';
        setIsPanning(false);
      }
    },
    [
      getLocalCoords,
      localToMapPixel,
      mapWidth,
      mapHeight,
      finishStroke,
      onDraftSelectionChange,
      onSetSelection,
    ],
  );

  const handlePointerLeave = useCallback(() => {
    setHoverPixel(null);
  }, []);

  return {
    viewport,
    hoverPixel,
    isPanning,
    fitToView,
    zoomStep,
    resetZoom100,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp: handlePointerUpOrCancel,
    handlePointerCancel: handlePointerUpOrCancel,
    handlePointerLeave,
  };
}
