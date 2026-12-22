import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveFloodFillGlobal } from '../../engine/floodFill';
import {
  resolveCompositePixelExcludingLayer,
  resolveLayerPixelAt,
} from '../../engine/renderPipeline';
import { isPointInSelection } from '../../engine/selection';
import type {
  ActiveBrushColor,
  BackgroundFillConfig,
  CanvasTool,
  DraftSelectionState,
  FillMode,
  MapartLayer,
  PixelOverride,
  SelectionMask,
  SelectionMode,
  SelectionRect,
  StaircaseMode,
  TabViewport,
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

export function isAltEyedropperActive(activeTool: CanvasTool, altKey: boolean): boolean {
  return altKey && (activeTool === 'pencil' || activeTool === 'fill');
}

export function shouldPanOnBackgroundPointerDown(
  mapX: number,
  mapY: number,
  mapWidth: number,
  mapHeight: number,
  floatingPaste: FloatingPasteState | null,
): boolean {
  if (
    mapWidth > 0 &&
    mapHeight > 0 &&
    mapX >= 0 &&
    mapX < mapWidth &&
    mapY >= 0 &&
    mapY < mapHeight
  ) {
    return false;
  }
  if (floatingPaste) {
    const insidePaste =
      mapX >= floatingPaste.x &&
      mapX < floatingPaste.x + floatingPaste.patch.width &&
      mapY >= floatingPaste.y &&
      mapY < floatingPaste.y + floatingPaste.patch.height;
    if (insidePaste) {
      return false;
    }
  }
  return true;
}

export function resolveEffectiveSelectionMode(
  baseMode: SelectionMode,
  altKey: boolean,
  shiftKey: boolean,
): SelectionMode {
  if (altKey && shiftKey) return 'subtract';
  if (shiftKey) return 'add';
  return baseMode;
}

function computeClampedSelectionRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  mapWidth: number,
  mapHeight: number,
): SelectionRect | null {
  if (mapWidth <= 0 || mapHeight <= 0) return null;
  const x1 = Math.max(0, Math.min(startX, endX));
  const y1 = Math.max(0, Math.min(startY, endY));
  const x2 = Math.min(mapWidth - 1, Math.max(startX, endX));
  const y2 = Math.min(mapHeight - 1, Math.max(startY, endY));
  if (x1 > x2 || y1 > y2) return null;
  return {
    x: x1,
    y: y1,
    width: x2 - x1 + 1,
    height: y2 - y1 + 1,
  };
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
  tabId: string;
  savedViewport: TabViewport | null;
  onViewportChange: (vp: TabViewport) => void;
  mapWidth: number;
  mapHeight: number;
  activeTool: CanvasTool;
  fillMode: FillMode;
  selection: SelectionMask | null;
  selectionMode: SelectionMode;
  activeLayerVisible: boolean;
  activeLayerId: string;
  layers: readonly MapartLayer[];
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  backgroundFill: BackgroundFillConfig;
  staircaseMode: StaircaseMode;
  activeColor: ActiveBrushColor;
  brushSize: number;
  spaceHeld: boolean;
  floatingPaste: FloatingPasteState | null;
  onCommitStroke: (
    changes: Array<{ index: number; next: PixelOverride | undefined }>,
    options?: { respectSelection?: boolean },
  ) => void;
  onFloodFill: (x: number, y: number, globalReplace: boolean) => void;
  onSetSelection: (sel: SelectionMask | SelectionRect | null) => void;
  onApplySelectionRect: (rect: SelectionRect, mode?: SelectionMode) => void;
  onPickColor: (x: number, y: number) => boolean;
  onMoveFloatingPaste: (x: number, y: number) => void;
  onCommitFloatingPaste: () => void;
  onStrokePreviewChange: (preview: Map<number, PixelOverride>) => void;
  onDraftSelectionChange: (draft: DraftSelectionState | null) => void;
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
  | 'fill'
  | 'select'
  | 'eyedropper'
  | 'drag_paste';

export function useCanvasGestures(params: UseCanvasGesturesParams) {
  const {
    containerRef,
    tabId,
    savedViewport,
    onViewportChange,
    mapWidth,
    mapHeight,
    activeTool,
    fillMode,
    selection,
    selectionMode,
    activeLayerVisible,
    activeLayerId,
    layers,
    autoColorGroupIds,
    autoTones,
    backgroundFill,
    staircaseMode,
    activeColor,
    brushSize,
    spaceHeld,
    floatingPaste,
    onCommitStroke,
    onFloodFill,
    onSetSelection,
    onApplySelectionRect,
    onPickColor,
    onMoveFloatingPaste,
    onCommitFloatingPaste,
    onStrokePreviewChange,
    onDraftSelectionChange,
  } = params;

  const [viewport, setViewport] = useState<ViewportTransform>(
    () =>
      savedViewport ?? {
        zoom: 3,
        panX: 40,
        panY: 40,
      },
  );
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const savedViewportRef = useRef<TabViewport | null>(savedViewport);
  savedViewportRef.current = savedViewport;

  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  const viewportSaveTimerRef = useRef<number | null>(null);

  const flushViewportChange = useCallback((vp: ViewportTransform) => {
    if (viewportSaveTimerRef.current !== null) {
      window.clearTimeout(viewportSaveTimerRef.current);
      viewportSaveTimerRef.current = null;
    }
    onViewportChangeRef.current(vp);
  }, []);

  const scheduleViewportChange = useCallback((vp: ViewportTransform) => {
    if (viewportSaveTimerRef.current !== null) {
      window.clearTimeout(viewportSaveTimerRef.current);
    }
    viewportSaveTimerRef.current = window.setTimeout(() => {
      viewportSaveTimerRef.current = null;
      onViewportChangeRef.current(vp);
    }, 60);
  }, []);

  useEffect(() => {
    return () => {
      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = null;
      }
    };
  }, []);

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
    previewMap: Map<number, PixelOverride>;
    lastPx: number;
    lastPy: number;
    startedAt: number;
    overrideValue: PixelOverride;
    offsets: Array<[number, number]>;
  } | null>(null);
  const selectStartRef = useRef<{ x: number; y: number } | null>(null);
  const dragSelectionModeRef = useRef<SelectionMode>('replace');
  const lastEmittedDraftRef = useRef<DraftSelectionState | null>(null);
  const pendingFillRef = useRef<{
    pointerId: number;
    mapX: number;
    mapY: number;
    globalReplace: boolean;
    startLocalX: number;
    startLocalY: number;
  } | null>(null);
  const pasteDragRef = useRef<{
    startMapX: number;
    startMapY: number;
    origPasteX: number;
    origPasteY: number;
  } | null>(null);
  const lastTapInsidePasteRef = useRef<number>(0);

  const emitDraftSelection = useCallback(
    (next: DraftSelectionState | null) => {
      const prev = lastEmittedDraftRef.current;
      if (prev === null && next === null) return;
      if (
        prev !== null &&
        next !== null &&
        prev.mode === next.mode &&
        prev.rect.x === next.rect.x &&
        prev.rect.y === next.rect.y &&
        prev.rect.width === next.rect.width &&
        prev.rect.height === next.rect.height
      ) {
        return;
      }
      lastEmittedDraftRef.current = next
        ? { mode: next.mode, rect: { ...next.rect } }
        : null;
      onDraftSelectionChange(next);
    },
    [onDraftSelectionChange],
  );

  const cancelPendingStroke = useCallback(() => {
    if (strokeRef.current) {
      strokeRef.current = null;
      onStrokePreviewChange(new Map());
    }
  }, [onStrokePreviewChange]);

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
    flushViewportChange(next);
  }, [containerRef, mapWidth, mapHeight, flushViewportChange]);

  // Restore saved viewport on tab switch, or fit cleanly on initial mount / dimension change
  const prevTabIdRef = useRef(tabId);
  const hasFittedRef = useRef(false);
  const prevDimsRef = useRef({ mapWidth, mapHeight });

  useEffect(() => {
    const tabChanged = prevTabIdRef.current !== tabId;
    const dimsChanged =
      prevDimsRef.current.mapWidth !== mapWidth || prevDimsRef.current.mapHeight !== mapHeight;

    if (tabChanged) {
      prevTabIdRef.current = tabId;
      prevDimsRef.current = { mapWidth, mapHeight };

      if (viewportSaveTimerRef.current !== null) {
        window.clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = null;
      }

      pointersRef.current.clear();
      modeRef.current = 'idle';
      setIsPanning(false);
      setHoverPixel(null);
      selectStartRef.current = null;
      pendingFillRef.current = null;
      pasteDragRef.current = null;
      emitDraftSelection(null);
      cancelPendingStroke();

      const restored = savedViewportRef.current;
      if (restored) {
        viewportRef.current = restored;
        setViewport(restored);
        hasFittedRef.current = true;
        return undefined;
      }

      const raf = requestAnimationFrame(() => {
        fitToView();
        hasFittedRef.current = true;
      });
      return () => cancelAnimationFrame(raf);
    }

    if (!hasFittedRef.current) {
      prevDimsRef.current = { mapWidth, mapHeight };
      const restored = savedViewportRef.current;
      if (restored) {
        viewportRef.current = restored;
        setViewport(restored);
        hasFittedRef.current = true;
        return undefined;
      }
      const raf = requestAnimationFrame(() => {
        fitToView();
        hasFittedRef.current = true;
      });
      return () => cancelAnimationFrame(raf);
    }

    if (dimsChanged) {
      prevDimsRef.current = { mapWidth, mapHeight };
      const raf = requestAnimationFrame(() => {
        fitToView();
      });
      return () => cancelAnimationFrame(raf);
    }

    return undefined;
  }, [tabId, mapWidth, mapHeight, fitToView, cancelPendingStroke, emitDraftSelection]);

  // Clear any active tool-specific gesture if the active tool changes mid-gesture
  useEffect(() => {
    if (activeTool !== 'fill') {
      pendingFillRef.current = null;
      if (modeRef.current === 'fill') {
        modeRef.current = 'idle';
      }
    }
    if (activeTool !== 'select' && modeRef.current === 'select') {
      selectStartRef.current = null;
      emitDraftSelection(null);
      modeRef.current = 'idle';
    }
    if (activeTool !== 'pencil' && activeTool !== 'eraser' && modeRef.current === 'draw') {
      cancelPendingStroke();
      modeRef.current = 'idle';
    }
  }, [activeTool, cancelPendingStroke, emitDraftSelection]);

  // Abort active pixel-editing gestures immediately if the active layer is hidden
  useEffect(() => {
    if (!activeLayerVisible) {
      cancelPendingStroke();
      pendingFillRef.current = null;
      if (
        modeRef.current === 'draw' ||
        modeRef.current === 'fill' ||
        modeRef.current === 'eyedropper'
      ) {
        modeRef.current = 'idle';
      }
    }
  }, [activeLayerVisible, cancelPendingStroke]);

  const zoomAroundLocalPoint = useCallback(
    (targetZoom: number, localX: number, localY: number, immediate = false) => {
      const cur = viewportRef.current;
      const nextZoom = clampZoom(targetZoom);
      const mapX = (localX - cur.panX) / cur.zoom;
      const mapY = (localY - cur.panY) / cur.zoom;
      const nextPanX = localX - mapX * nextZoom;
      const nextPanY = localY - mapY * nextZoom;
      const next = { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
      viewportRef.current = next;
      setViewport(next);
      if (immediate) {
        flushViewportChange(next);
      } else {
        scheduleViewportChange(next);
      }
    },
    [flushViewportChange, scheduleViewportChange],
  );

  const zoomStep = useCallback(
    (factor: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      zoomAroundLocalPoint(viewportRef.current.zoom * factor, rect.width / 2, rect.height / 2, true);
    },
    [containerRef, zoomAroundLocalPoint],
  );

  const resetZoom100 = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    zoomAroundLocalPoint(1, rect.width / 2, rect.height / 2, true);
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
      let addedAny = false;
      const activeLayerIdx = layers.findIndex((layer) => layer.id === activeLayerId);

      for (const [cx, cy] of line) {
        for (const [ox, oy] of stroke.offsets) {
          const px = cx + ox;
          const py = cy + oy;
          if (px < 0 || px >= mapWidth || py < 0 || py >= mapHeight) continue;
          if (selection !== null && !isPointInSelection(selection, px, py)) continue;
          const idx = py * mapWidth + px;
          if (stroke.map.has(idx)) continue;

          stroke.map.set(idx, stroke.overrideValue);
          addedAny = true;

          if (stroke.overrideValue.kind === 'empty') {
            const underlay = resolveCompositePixelExcludingLayer(
              idx,
              layers,
              activeLayerId,
              autoColorGroupIds,
              autoTones,
              backgroundFill,
              staircaseMode,
            );
            stroke.previewMap.set(
              idx,
              underlay
                ? { kind: 'paint', colorGroupId: underlay.colorGroupId, tone: underlay.tone }
                : { kind: 'empty' },
            );
          } else {
            let occluded = false;
            if (activeLayerIdx >= 0) {
              for (let li = layers.length - 1; li > activeLayerIdx; li--) {
                const upperLayer = layers[li];
                if (!upperLayer.visible) continue;
                if (
                  resolveLayerPixelAt(
                    upperLayer,
                    idx,
                    autoColorGroupIds,
                    autoTones,
                    staircaseMode,
                  ) !== null
                ) {
                  occluded = true;
                  break;
                }
              }
            }
            if (!occluded) {
              stroke.previewMap.set(idx, stroke.overrideValue);
            }
          }
        }
      }
      stroke.lastPx = x1;
      stroke.lastPy = y1;
      if (addedAny) {
        onStrokePreviewChange(new Map(stroke.previewMap));
      }
    },
    [
      mapWidth,
      mapHeight,
      selection,
      layers,
      activeLayerId,
      autoColorGroupIds,
      autoTones,
      backgroundFill,
      staircaseMode,
      onStrokePreviewChange,
    ],
  );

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
      onCommitStroke(changes, { respectSelection: true });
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
        if (modeRef.current === 'fill') {
          pendingFillRef.current = null;
        }
        if (modeRef.current === 'select') {
          selectStartRef.current = null;
          emitDraftSelection(null);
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

      // Clicking/dragging on empty background outside the canvas (and outside floating paste) pans for all tools
      if (shouldPanOnBackgroundPointerDown(mapX, mapY, mapWidth, mapHeight, floatingPaste)) {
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

      // Prevent clicks inside canvas but outside active floating paste from falling through to edit tools
      if (floatingPaste) {
        modeRef.current = 'idle';
        return;
      }

      // Read live modifier flags directly from PointerEvent to avoid stuck OS key states (e.g. Windows Alt+Shift)
      const isAltActive = e.altKey;
      const isShiftActive = e.shiftKey;

      // Eyedropper tool OR temporary Alt+click while Pencil or Fill is active
      if (activeTool === 'eyedropper' || isAltEyedropperActive(activeTool, isAltActive)) {
        if (!activeLayerVisible) {
          modeRef.current = 'idle';
          return;
        }
        modeRef.current = 'eyedropper';
        if (mapX >= 0 && mapX < mapWidth && mapY >= 0 && mapY < mapHeight) {
          onPickColor(mapX, mapY);
        }
        return;
      }

      // Flood Fill tool (committed on pointerup to avoid false fills on touch pinch/cancel; Shift+Click inverts mode)
      if (activeTool === 'fill') {
        if (!activeLayerVisible) {
          modeRef.current = 'idle';
          pendingFillRef.current = null;
          return;
        }
        if (mapX >= 0 && mapX < mapWidth && mapY >= 0 && mapY < mapHeight) {
          modeRef.current = 'fill';
          pendingFillRef.current = {
            pointerId: e.pointerId,
            mapX,
            mapY,
            globalReplace: resolveFloodFillGlobal(fillMode, e.shiftKey),
            startLocalX: local.x,
            startLocalY: local.y,
          };
        } else {
          modeRef.current = 'idle';
          pendingFillRef.current = null;
        }
        return;
      }

      // Area Selection tool (mode locked at pointerDown so modifier release mid-drag never flips mode)
      if (activeTool === 'select') {
        if (mapWidth <= 0 || mapHeight <= 0) {
          modeRef.current = 'idle';
          return;
        }
        const effectiveMode = resolveEffectiveSelectionMode(
          selectionMode,
          isAltActive,
          isShiftActive,
        );
        dragSelectionModeRef.current = effectiveMode;
        modeRef.current = 'select';
        selectStartRef.current = { x: mapX, y: mapY };
        const initialRect = computeClampedSelectionRect(mapX, mapY, mapX, mapY, mapWidth, mapHeight);
        emitDraftSelection(
          initialRect ? { rect: initialRect, mode: effectiveMode } : null,
        );
        return;
      }

      // Pencil or Eraser stroke
      if (activeTool === 'pencil' || activeTool === 'eraser') {
        if (!activeLayerVisible) {
          modeRef.current = 'idle';
          return;
        }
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
          previewMap: new Map(),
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
      activeTool,
      fillMode,
      selectionMode,
      activeLayerVisible,
      floatingPaste,
      activeColor,
      brushSize,
      mapWidth,
      mapHeight,
      cancelPendingStroke,
      emitDraftSelection,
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
        if (activeLayerVisible && mapX >= 0 && mapX < mapWidth && mapY >= 0 && mapY < mapHeight) {
          onPickColor(mapX, mapY);
        }
        return;
      }

      if (modeRef.current === 'select' && selectStartRef.current) {
        const s = selectStartRef.current;
        const rect = computeClampedSelectionRect(s.x, s.y, mapX, mapY, mapWidth, mapHeight);
        emitDraftSelection(
          rect ? { rect, mode: dragSelectionModeRef.current } : null,
        );
        return;
      }

      if (modeRef.current === 'fill' && pendingFillRef.current) {
        if (
          e.pointerType === 'touch' &&
          pendingFillRef.current.pointerId === e.pointerId &&
          Math.hypot(
            local.x - pendingFillRef.current.startLocalX,
            local.y - pendingFillRef.current.startLocalY,
          ) > 12
        ) {
          pendingFillRef.current = null;
          modeRef.current = 'idle';
        }
        return;
      }

      if (modeRef.current === 'draw' && strokeRef.current && activeLayerVisible) {
        stampBrushLine(strokeRef.current.lastPx, strokeRef.current.lastPy, mapX, mapY);
      }
    },
    [
      getLocalCoords,
      localToMapPixel,
      mapWidth,
      mapHeight,
      activeLayerVisible,
      onMoveFloatingPaste,
      onPickColor,
      emitDraftSelection,
      stampBrushLine,
    ],
  );

  const finishPointerInteraction = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, isCancel: boolean) => {
      const local = getLocalCoords(e.clientX, e.clientY);
      pointersRef.current.delete(e.pointerId);

      if (modeRef.current === 'pinch') {
        if (pointersRef.current.size === 0) {
          modeRef.current = 'idle';
          setIsPanning(false);
          flushViewportChange(viewportRef.current);
        }
        return;
      }

      if (modeRef.current === 'pan') {
        flushViewportChange(viewportRef.current);
      } else if (modeRef.current === 'fill') {
        const pending = pendingFillRef.current;
        pendingFillRef.current = null;
        if (!isCancel && activeLayerVisible && pending && pending.pointerId === e.pointerId) {
          onFloodFill(pending.mapX, pending.mapY, pending.globalReplace);
        }
      } else if (modeRef.current === 'draw') {
        if (isCancel) {
          cancelPendingStroke();
        } else {
          finishStroke();
        }
      } else if (modeRef.current === 'select' && selectStartRef.current) {
        const [mapX, mapY] = localToMapPixel(local.x, local.y);
        const s = selectStartRef.current;
        const mode = dragSelectionModeRef.current;
        selectStartRef.current = null;
        emitDraftSelection(null);

        if (!isCancel) {
          const rect = computeClampedSelectionRect(s.x, s.y, mapX, mapY, mapWidth, mapHeight);
          const isSingleClick =
            rect !== null &&
            rect.width === 1 &&
            rect.height === 1 &&
            s.x === mapX &&
            s.y === mapY;

          if (rect === null) {
            if (mode === 'replace') {
              onSetSelection(null);
            }
          } else if (mode === 'replace' && isSingleClick) {
            // Single click without dragging clears selection in replace mode
            onSetSelection(null);
          } else {
            onApplySelectionRect(rect, mode);
          }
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
      activeLayerVisible,
      cancelPendingStroke,
      emitDraftSelection,
      finishStroke,
      flushViewportChange,
      onApplySelectionRect,
      onFloodFill,
      onSetSelection,
    ],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => finishPointerInteraction(e, false),
    [finishPointerInteraction],
  );

  const handlePointerCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => finishPointerInteraction(e, true),
    [finishPointerInteraction],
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
    handlePointerUp,
    handlePointerCancel,
    handlePointerLeave,
  };
}
