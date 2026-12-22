import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ClipboardPaste,
  Copy,
  Eraser,
  GripVertical,
  Hand,
  MousePointerClick,
  PaintBucket,
  Pencil,
  Pipette,
  Redo2,
  ReplaceAll,
  Scissors,
  SquareDashed,
  SquareMinus,
  SquarePlus,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { BLOCK_BY_ID, COLOR_GROUP_BY_ID } from '../../data/paletteLoader';
import { getAllowedTonesForStaircase } from '../../engine/colorSpace';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import type { CanvasTool, FillMode, SelectionMode, ToneKey } from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { rgbToCss } from '../palette/formatCounts';
import {
  BRUSH_SIZES,
  isAltEyedropperActive,
  resolveEffectiveSelectionMode,
} from './useCanvasGestures';

const FILL_DRAG_THRESHOLD_PX = 4;
const FILL_INACTIVE_DRAG_THRESHOLD_PX = 6;

/** Computes normalized [0, 1] thumb progress for the 2-position fill-mode slider. */
export function computeFillSliderProgress(
  startMode: FillMode,
  deltaX: number,
  trackWidth: number,
): number {
  const startProgress = startMode === 'global' ? 1 : 0;
  if (!Number.isFinite(deltaX) || !Number.isFinite(trackWidth) || trackWidth <= 0) {
    return startProgress;
  }
  const travel = trackWidth / 2;
  return Math.max(0, Math.min(1, startProgress + deltaX / travel));
}

/** Computes normalized [0, 1] thumb progress directly from pointer X inside the track. */
export function computeFillSliderPointerProgress(localX: number, trackWidth: number): number {
  if (!Number.isFinite(localX) || !Number.isFinite(trackWidth) || trackWidth <= 0) {
    return 0;
  }
  const half = trackWidth / 2;
  return Math.max(0, Math.min(1, (localX - half / 2) / half));
}

/** Snaps slider progress in [0, 1] to the nearest FillMode. */
export function resolveFillSliderSnap(progress: number): FillMode {
  return progress >= 0.5 ? 'global' : 'contiguous';
}

export const FLOATING_MARGIN_PX = 10;
export const CONTEXT_BAR_GAP_PX = 6;

export interface FloatingPosition {
  x: number;
  y: number;
}

export interface DockedContextPositionParams {
  mainPos: FloatingPosition;
  mainWidth: number;
  mainHeight: number;
  contextWidth: number;
  contextHeight: number;
  workspaceWidth: number;
  workspaceHeight: number;
  openUpwards: boolean;
  gap?: number;
  margin?: number;
}

/** Clamps a floating toolbar rectangle inside workspace bounds with a uniform margin. */
export function clampFloatingRectPosition(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
  workspaceWidth: number,
  workspaceHeight: number,
  margin = FLOATING_MARGIN_PX,
): FloatingPosition {
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : FLOATING_MARGIN_PX;
  const safeX = Number.isFinite(x) ? x : safeMargin;
  const safeY = Number.isFinite(y) ? y : safeMargin;

  if (
    !Number.isFinite(workspaceWidth) ||
    !Number.isFinite(workspaceHeight) ||
    workspaceWidth <= 0 ||
    workspaceHeight <= 0
  ) {
    return { x: safeX, y: safeY };
  }

  const safeBoxW = Number.isFinite(boxWidth) && boxWidth > 0 ? boxWidth : 0;
  const safeBoxH = Number.isFinite(boxHeight) && boxHeight > 0 ? boxHeight : 0;
  const maxX = Math.max(safeMargin, workspaceWidth - safeBoxW - safeMargin);
  const maxY = Math.max(safeMargin, workspaceHeight - safeBoxH - safeMargin);

  return {
    x: Math.max(safeMargin, Math.min(maxX, safeX)),
    y: Math.max(safeMargin, Math.min(maxY, safeY)),
  };
}

/** Computes the default docked position of the contextual bar centered above or below the main pill. */
export function computeDockedContextPosition(
  params: DockedContextPositionParams,
): FloatingPosition {
  const gap =
    params.gap !== undefined && Number.isFinite(params.gap) && params.gap >= 0
      ? params.gap
      : CONTEXT_BAR_GAP_PX;
  const margin =
    params.margin !== undefined && Number.isFinite(params.margin) && params.margin >= 0
      ? params.margin
      : FLOATING_MARGIN_PX;

  const mainX = Number.isFinite(params.mainPos.x) ? params.mainPos.x : margin;
  const mainY = Number.isFinite(params.mainPos.y) ? params.mainPos.y : margin;
  const mainW = Number.isFinite(params.mainWidth) && params.mainWidth > 0 ? params.mainWidth : 0;
  const mainH = Number.isFinite(params.mainHeight) && params.mainHeight > 0 ? params.mainHeight : 0;
  const ctxW =
    Number.isFinite(params.contextWidth) && params.contextWidth > 0 ? params.contextWidth : 0;
  const ctxH =
    Number.isFinite(params.contextHeight) && params.contextHeight > 0 ? params.contextHeight : 0;

  const rawX = Math.round(mainX + (mainW - ctxW) / 2);
  const rawY = params.openUpwards ? mainY - gap - ctxH : mainY + mainH + gap;

  return clampFloatingRectPosition(
    rawX,
    rawY,
    ctxW,
    ctxH,
    params.workspaceWidth,
    params.workspaceHeight,
    margin,
  );
}

interface FloatingToolbarProps {
  workspaceRef: React.RefObject<HTMLDivElement | null>;
  altHeld?: boolean;
  shiftHeld?: boolean;
}

const SELECT_MODE_ITEMS: Array<{
  id: SelectionMode;
  icon: React.ComponentType<{ className?: string }>;
  labelKey: 'tools.selectModeReplace' | 'tools.selectModeAdd' | 'tools.selectModeSubtract';
  tooltipKey:
    | 'tools.selectModeReplaceTooltip'
    | 'tools.selectModeAddTooltip'
    | 'tools.selectModeSubtractTooltip';
}> = [
  {
    id: 'replace',
    icon: SquareDashed,
    labelKey: 'tools.selectModeReplace',
    tooltipKey: 'tools.selectModeReplaceTooltip',
  },
  {
    id: 'add',
    icon: SquarePlus,
    labelKey: 'tools.selectModeAdd',
    tooltipKey: 'tools.selectModeAddTooltip',
  },
  {
    id: 'subtract',
    icon: SquareMinus,
    labelKey: 'tools.selectModeSubtract',
    tooltipKey: 'tools.selectModeSubtractTooltip',
  },
];

const TOOL_ITEMS: Array<{
  id: CanvasTool;
  icon: React.ComponentType<{ className?: string }>;
  tooltipKey:
    | 'tools.pencilTooltip'
    | 'tools.eraserTooltip'
    | 'tools.fillTooltip'
    | 'tools.selectTooltip'
    | 'tools.eyedropperTooltip'
    | 'tools.handTooltip';
  labelKey:
    | 'tools.pencil'
    | 'tools.eraser'
    | 'tools.fill'
    | 'tools.select'
    | 'tools.eyedropper'
    | 'tools.hand';
  shortcut: string;
}> = [
  { id: 'pencil', icon: Pencil, tooltipKey: 'tools.pencilTooltip', labelKey: 'tools.pencil', shortcut: 'B' },
  { id: 'eraser', icon: Eraser, tooltipKey: 'tools.eraserTooltip', labelKey: 'tools.eraser', shortcut: 'E' },
  { id: 'fill', icon: PaintBucket, tooltipKey: 'tools.fillTooltip', labelKey: 'tools.fill', shortcut: 'G' },
  { id: 'select', icon: SquareDashed, tooltipKey: 'tools.selectTooltip', labelKey: 'tools.select', shortcut: 'M' },
  { id: 'eyedropper', icon: Pipette, tooltipKey: 'tools.eyedropperTooltip', labelKey: 'tools.eyedropper', shortcut: 'I' },
  { id: 'hand', icon: Hand, tooltipKey: 'tools.handTooltip', labelKey: 'tools.hand', shortcut: 'H' },
];

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({
  workspaceRef,
  altHeld = false,
  shiftHeld = false,
}) => {
  const { locale, t } = useTranslation();

  const activeTool = useMapartStore((s) => s.activeTool);
  const fillMode = useMapartStore((s) => s.fillMode);
  const selectionMode = useMapartStore((s) => s.selectionMode);
  const activeColor = useMapartStore((s) => s.activeColor);
  const brushSize = useMapartStore((s) => s.brushSize);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const staircaseMode = useMapartStore((s) => s.settings.staircaseMode);
  const undoCount = useMapartStore((s) => s.undoStack.length);
  const redoCount = useMapartStore((s) => s.redoStack.length);
  const selection = useMapartStore((s) => s.selection);
  const clipboard = useMapartStore((s) => s.clipboard);
  const floatingPaste = useMapartStore((s) => s.floatingPaste);
  const layers = useMapartStore((s) => s.layers);
  const activeLayerId = useMapartStore((s) => s.activeLayerId);
  const activeTabId = useMapartStore((s) => s.activeTabId);
  const floatingToolbarLayout = useMapartStore((s) => s.floatingToolbarLayout);

  const activeLayerVisible = useMemo(
    () => layers.find((layer) => layer.id === activeLayerId)?.visible ?? true,
    [layers, activeLayerId],
  );

  const setActiveTool = useMapartStore((s) => s.setActiveTool);
  const setFillMode = useMapartStore((s) => s.setFillMode);
  const setSelectionMode = useMapartStore((s) => s.setSelectionMode);
  const setActiveColor = useMapartStore((s) => s.setActiveColor);
  const setBrushSize = useMapartStore((s) => s.setBrushSize);
  const undo = useMapartStore((s) => s.undo);
  const redo = useMapartStore((s) => s.redo);
  const deleteSelection = useMapartStore((s) => s.deleteSelection);
  const cutSelection = useMapartStore((s) => s.cutSelection);
  const copySelection = useMapartStore((s) => s.copySelection);
  const startPaste = useMapartStore((s) => s.startPaste);
  const setSelection = useMapartStore((s) => s.setSelection);
  const commitFloatingPaste = useMapartStore((s) => s.commitFloatingPaste);
  const cancelFloatingPaste = useMapartStore((s) => s.cancelFloatingPaste);
  const setFloatingToolbarLayout = useMapartStore((s) => s.setFloatingToolbarLayout);

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const contextBarRef = useRef<HTMLDivElement | null>(null);
  const brushMenuRef = useRef<HTMLDivElement | null>(null);
  const fillTrackRef = useRef<HTMLDivElement | null>(null);
  const fillContiguousBtnRef = useRef<HTMLButtonElement | null>(null);
  const fillGlobalBtnRef = useRef<HTMLButtonElement | null>(null);
  const selectModeBtnRefs = useRef<Record<SelectionMode, HTMLButtonElement | null>>({
    replace: null,
    add: null,
    subtract: null,
  });
  const savedMainPosRef = useRef<FloatingPosition | null>(floatingToolbarLayout.main);
  savedMainPosRef.current = floatingToolbarLayout.main;
  const posRef = useRef<FloatingPosition | null>(null);
  const openUpwardsRef = useRef(true);
  const savedContextPosRef = useRef<FloatingPosition | null>(floatingToolbarLayout.context);
  savedContextPosRef.current = floatingToolbarLayout.context;
  const contextPosRef = useRef<FloatingPosition | null>(null);
  const [pos, setPos] = useState<FloatingPosition | null>(null);
  const [openUpwards, setOpenUpwards] = useState(true);
  const [contextPos, setContextPos] = useState<FloatingPosition | null>(null);
  const [brushMenuOpen, setBrushMenuOpen] = useState(false);
  const [fillDragProgress, setFillDragProgress] = useState<number | null>(null);

  const showFillModeBar = activeTool === 'fill' && !floatingPaste;
  const showSelectModeBar = activeTool === 'select' && !floatingPaste;
  const hasFloatingPaste = Boolean(floatingPaste);
  const hasSelection = Boolean(selection);
  const hasClipboard = Boolean(clipboard);
  const showContextBar =
    hasFloatingPaste || hasSelection || hasClipboard || showFillModeBar || showSelectModeBar;

  const fillDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startMode: FillMode;
    startedOnActive: boolean;
    clickedSide: FillMode;
    didDrag: boolean;
    lastProgress: number;
  } | null>(null);
  const suppressFillClickRef = useRef(false);
  const suppressFillClickTimerRef = useRef<number | null>(null);

  const clearSuppressFillClickTimer = useCallback(() => {
    if (suppressFillClickTimerRef.current !== null) {
      window.clearTimeout(suppressFillClickTimerRef.current);
      suppressFillClickTimerRef.current = null;
    }
  }, []);

  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    didDrag: boolean;
    lastPos: FloatingPosition;
  } | null>(null);

  const contextDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    didDrag: boolean;
    lastPos: FloatingPosition;
  } | null>(null);

  const getViewportSize = useCallback(
    () => ({
      width: typeof window !== 'undefined' ? window.innerWidth : 0,
      height: typeof window !== 'undefined' ? window.innerHeight : 0,
    }),
    [],
  );

  const computeDefaultMainPos = useCallback(
    (wsEl: HTMLDivElement, tbEl: HTMLDivElement): FloatingPosition => {
      const vp = getViewportSize();
      const rect = wsEl.getBoundingClientRect();
      const sideGap = (rect.width - tbEl.offsetWidth) / 2;
      const bottomOffset = sideGap < 460 ? 64 : 14;
      const rawX = Math.round(rect.left + (rect.width - tbEl.offsetWidth) / 2);
      const rawY = Math.round(rect.bottom - tbEl.offsetHeight - bottomOffset);
      return clampFloatingRectPosition(
        rawX,
        rawY,
        tbEl.offsetWidth,
        tbEl.offsetHeight,
        vp.width,
        vp.height,
      );
    },
    [getViewportSize],
  );

  const syncContextPosition = useCallback(() => {
    const cbEl = contextBarRef.current;
    const vp = getViewportSize();
    if (
      !cbEl ||
      vp.width <= 0 ||
      vp.height <= 0 ||
      cbEl.offsetWidth <= 0 ||
      cbEl.offsetHeight <= 0
    ) {
      return;
    }

    const prev = contextPosRef.current;
    const savedContext = savedContextPosRef.current;
    const isDraggingContext = contextDragRef.current?.didDrag === true;
    let nextPos: FloatingPosition;

    if (isDraggingContext && prev) {
      nextPos = clampFloatingRectPosition(
        prev.x,
        prev.y,
        cbEl.offsetWidth,
        cbEl.offsetHeight,
        vp.width,
        vp.height,
      );
    } else if (savedContext) {
      nextPos = clampFloatingRectPosition(
        savedContext.x,
        savedContext.y,
        cbEl.offsetWidth,
        cbEl.offsetHeight,
        vp.width,
        vp.height,
      );
    } else {
      const tbEl = toolbarRef.current;
      const mainPos = posRef.current;
      if (!tbEl || !mainPos || tbEl.offsetWidth <= 0 || tbEl.offsetHeight <= 0) {
        return;
      }
      nextPos = computeDockedContextPosition({
        mainPos,
        mainWidth: tbEl.offsetWidth,
        mainHeight: tbEl.offsetHeight,
        contextWidth: cbEl.offsetWidth,
        contextHeight: cbEl.offsetHeight,
        workspaceWidth: vp.width,
        workspaceHeight: vp.height,
        openUpwards: openUpwardsRef.current,
      });
    }

    if (!prev || prev.x !== nextPos.x || prev.y !== nextPos.y) {
      contextPosRef.current = nextPos;
      setContextPos(nextPos);
    }
  }, [getViewportSize]);

  // Center main pill at bottom of workspace until user drags; clamp to full window viewport thereafter
  useLayoutEffect(() => {
    const ws = workspaceRef.current;
    const tb = toolbarRef.current;
    if (!ws || !tb) return;

    const placeInitialOrClamp = () => {
      const wsEl = workspaceRef.current;
      const tbEl = toolbarRef.current;
      const vp = getViewportSize();
      if (
        !wsEl ||
        !tbEl ||
        vp.width <= 0 ||
        vp.height <= 0 ||
        tbEl.offsetWidth <= 0 ||
        tbEl.offsetHeight <= 0
      ) {
        return;
      }

      const prev = posRef.current;
      const savedMain = savedMainPosRef.current;
      const isDraggingMain = dragRef.current?.didDrag === true;
      let nextPos: FloatingPosition;

      if (isDraggingMain && prev) {
        nextPos = clampFloatingRectPosition(
          prev.x,
          prev.y,
          tbEl.offsetWidth,
          tbEl.offsetHeight,
          vp.width,
          vp.height,
        );
      } else if (savedMain) {
        nextPos = clampFloatingRectPosition(
          savedMain.x,
          savedMain.y,
          tbEl.offsetWidth,
          tbEl.offsetHeight,
          vp.width,
          vp.height,
        );
      } else {
        const wsRect = wsEl.getBoundingClientRect();
        if (wsRect.width <= 0 || wsRect.height <= 0) {
          return;
        }
        nextPos = computeDefaultMainPos(wsEl, tbEl);
      }

      const isLowerHalf = nextPos.y + tbEl.offsetHeight / 2 >= vp.height / 2;
      if (openUpwardsRef.current !== isLowerHalf) {
        openUpwardsRef.current = isLowerHalf;
        setOpenUpwards(isLowerHalf);
      }

      if (!prev || prev.x !== nextPos.x || prev.y !== nextPos.y) {
        posRef.current = nextPos;
        setPos(nextPos);
      }

      syncContextPosition();
    };

    placeInitialOrClamp();
    const ro = new ResizeObserver(placeInitialOrClamp);
    ro.observe(ws);
    ro.observe(tb);
    window.addEventListener('resize', placeInitialOrClamp);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', placeInitialOrClamp);
      dragRef.current = null;
    };
  }, [
    workspaceRef,
    activeTabId,
    floatingToolbarLayout.main,
    getViewportSize,
    computeDefaultMainPos,
    syncContextPosition,
  ]);

  // Position contextual bar (docked near main pill until dragged independently; clamped to viewport on resize)
  useLayoutEffect(() => {
    if (!showContextBar) {
      contextDragRef.current = null;
      if (savedContextPosRef.current === null && contextPosRef.current !== null) {
        contextPosRef.current = null;
        setContextPos(null);
      }
      return;
    }

    const cb = contextBarRef.current;
    if (!cb) return;

    syncContextPosition();
    const ro = new ResizeObserver(syncContextPosition);
    ro.observe(cb);
    return () => {
      ro.disconnect();
      contextDragRef.current = null;
    };
  }, [showContextBar, activeTabId, floatingToolbarLayout.context, syncContextPosition]);

  // Synchronously re-center/clamp before paint when visible contextual sections change
  useLayoutEffect(() => {
    if (!showContextBar) return;
    syncContextPosition();
  }, [
    showContextBar,
    showFillModeBar,
    showSelectModeBar,
    hasFloatingPaste,
    hasSelection,
    hasClipboard,
    syncContextPosition,
  ]);

  // Close brush size menu on outside pointerdown or Escape
  useEffect(() => {
    if (!brushMenuOpen) return;

    const handlePointerDownOutside = (e: PointerEvent) => {
      if (brushMenuRef.current && !brushMenuRef.current.contains(e.target as Node)) {
        setBrushMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setBrushMenuOpen(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDownOutside, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDownOutside, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [brushMenuOpen]);

  const handleDragPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    if (dragRef.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if pointer capture fails
    }
    const ws = workspaceRef.current;
    const tb = toolbarRef.current;
    const fallbackPos =
      ws && tb ? computeDefaultMainPos(ws, tb) : { x: FLOATING_MARGIN_PX, y: FLOATING_MARGIN_PX };
    const currentPos = posRef.current ?? pos ?? fallbackPos;
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: currentPos.x,
      origY: currentPos.y,
      didDrag: false,
      lastPos: currentPos,
    };
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      dragRef.current = null;
      if (drag.didDrag) {
        savedMainPosRef.current = drag.lastPos;
        setFloatingToolbarLayout({ main: drag.lastPos });
      }
      return;
    }
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.didDrag) {
      if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) return;
      drag.didDrag = true;
    }
    const tb = toolbarRef.current;
    const vp = getViewportSize();
    if (!tb || vp.width <= 0 || vp.height <= 0) return;

    const nextPos = clampFloatingRectPosition(
      Math.round(drag.origX + dx),
      Math.round(drag.origY + dy),
      tb.offsetWidth,
      tb.offsetHeight,
      vp.width,
      vp.height,
    );
    drag.lastPos = nextPos;
    const prev = posRef.current;
    if (!prev || prev.x !== nextPos.x || prev.y !== nextPos.y) {
      posRef.current = nextPos;
      setPos(nextPos);
    }

    const isLowerHalf = nextPos.y + tb.offsetHeight / 2 >= vp.height / 2;
    if (openUpwardsRef.current !== isLowerHalf) {
      openUpwardsRef.current = isLowerHalf;
      setOpenUpwards(isLowerHalf);
    }

    if (savedContextPosRef.current === null) {
      syncContextPosition();
    }
  };

  const handleDragPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current = null;
    if (drag.didDrag) {
      savedMainPosRef.current = drag.lastPos;
      setFloatingToolbarLayout({ main: drag.lastPos });
    }
  };

  const handleDragDoubleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    dragRef.current = null;
    savedMainPosRef.current = null;
    setFloatingToolbarLayout({ main: null });
  };

  const handleContextDragPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    if (contextDragRef.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if pointer capture fails
    }

    const tb = toolbarRef.current;
    const cb = contextBarRef.current;
    const vp = getViewportSize();
    let fallbackPos: FloatingPosition = { x: FLOATING_MARGIN_PX, y: FLOATING_MARGIN_PX };
    if (tb && cb && posRef.current && vp.width > 0 && vp.height > 0) {
      fallbackPos = computeDockedContextPosition({
        mainPos: posRef.current,
        mainWidth: tb.offsetWidth,
        mainHeight: tb.offsetHeight,
        contextWidth: cb.offsetWidth,
        contextHeight: cb.offsetHeight,
        workspaceWidth: vp.width,
        workspaceHeight: vp.height,
        openUpwards: openUpwardsRef.current,
      });
    }
    const currentPos = contextPosRef.current ?? contextPos ?? fallbackPos;
    contextDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: currentPos.x,
      origY: currentPos.y,
      didDrag: false,
      lastPos: currentPos,
    };
  };

  const handleContextDragPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = contextDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      contextDragRef.current = null;
      if (drag.didDrag) {
        savedContextPosRef.current = drag.lastPos;
        setFloatingToolbarLayout({ context: drag.lastPos });
      }
      return;
    }
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.didDrag) {
      if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) return;
      drag.didDrag = true;
    }
    const cb = contextBarRef.current;
    const vp = getViewportSize();
    if (!cb || vp.width <= 0 || vp.height <= 0) return;

    const nextPos = clampFloatingRectPosition(
      Math.round(drag.origX + dx),
      Math.round(drag.origY + dy),
      cb.offsetWidth,
      cb.offsetHeight,
      vp.width,
      vp.height,
    );
    drag.lastPos = nextPos;
    const prev = contextPosRef.current;
    if (!prev || prev.x !== nextPos.x || prev.y !== nextPos.y) {
      contextPosRef.current = nextPos;
      setContextPos(nextPos);
    }
  };

  const handleContextDragPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = contextDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    contextDragRef.current = null;
    if (drag.didDrag) {
      savedContextPosRef.current = drag.lastPos;
      setFloatingToolbarLayout({ context: drag.lastPos });
    }
  };

  const handleContextDragDoubleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    contextDragRef.current = null;
    savedContextPosRef.current = null;
    setFloatingToolbarLayout({ context: null });
  };

  const allowedTones = useMemo(
    () => getAllowedTonesForStaircase(staircaseMode),
    [staircaseMode],
  );

  const activeGroup = COLOR_GROUP_BY_ID.get(activeColor.colorGroupId);
  const activeBlockId =
    selectedBlocks[activeColor.colorGroupId] ??
    rememberedBlocks[activeColor.colorGroupId] ??
    activeGroup?.blocks[0]?.id ??
    null;
  const activeBlock = activeBlockId ? BLOCK_BY_ID.get(activeBlockId)?.block ?? null : null;
  const activeColorName = activeBlock
    ? locale === 'ru'
      ? activeBlock.nameRu
      : activeBlock.nameEn
    : activeGroup
      ? locale === 'ru'
        ? activeGroup.nameRu
        : activeGroup.nameEn
      : '';
  const activeRgb = activeGroup ? rgbToCss(activeGroup.tones[activeColor.tone]) : '#6366f1';

  const cycleActiveTone = () => {
    if (allowedTones.length <= 1) return;
    const idx = allowedTones.indexOf(activeColor.tone);
    const nextTone: ToneKey = allowedTones[(idx + 1) % allowedTones.length];
    setActiveColor(activeColor.colorGroupId, nextTone);
  };

  useEffect(() => {
    if (!showFillModeBar) {
      fillDragRef.current = null;
      suppressFillClickRef.current = false;
      clearSuppressFillClickTimer();
      setFillDragProgress(null);
    }
  }, [showFillModeBar, clearSuppressFillClickTimer]);

  useEffect(() => {
    return () => {
      clearSuppressFillClickTimer();
    };
  }, [clearSuppressFillClickTimer]);

  const handleFillSliderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    if (fillDragRef.current) return;
    suppressFillClickRef.current = false;
    clearSuppressFillClickTimer();

    const track = fillTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const clickedSide: FillMode = localX >= rect.width / 2 ? 'global' : 'contiguous';
    const startedOnActive = clickedSide === fillMode;

    try {
      track.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if pointer capture fails
    }

    fillDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startMode: fillMode,
      startedOnActive,
      clickedSide,
      didDrag: false,
      lastProgress: fillMode === 'global' ? 1 : 0,
    };
  };

  const handleFillSliderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = fillDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      finishFillSliderDrag(e, true);
      return;
    }

    const track = fillTrackRef.current;
    if (!track) return;

    const dx = e.clientX - drag.startClientX;
    const threshold = drag.startedOnActive
      ? FILL_DRAG_THRESHOLD_PX
      : FILL_INACTIVE_DRAG_THRESHOLD_PX;
    if (!drag.didDrag) {
      if (Math.abs(dx) <= threshold) return;
      drag.didDrag = true;
    }

    const rect = track.getBoundingClientRect();
    const nextProgress = drag.startedOnActive
      ? computeFillSliderProgress(drag.startMode, dx, rect.width)
      : computeFillSliderPointerProgress(e.clientX - rect.left, rect.width);
    drag.lastProgress = nextProgress;
    setFillDragProgress(nextProgress);
  };

  const finishFillSliderDrag = (e: React.PointerEvent<HTMLDivElement>, isCancel: boolean) => {
    const drag = fillDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    fillDragRef.current = null;
    setFillDragProgress(null);

    if (isCancel) {
      suppressFillClickRef.current = false;
      clearSuppressFillClickTimer();
      return;
    }

    const nextMode: FillMode = drag.didDrag
      ? resolveFillSliderSnap(drag.lastProgress)
      : drag.clickedSide;

    if (drag.didDrag) {
      suppressFillClickRef.current = true;
      clearSuppressFillClickTimer();
      suppressFillClickTimerRef.current = window.setTimeout(() => {
        suppressFillClickRef.current = false;
        suppressFillClickTimerRef.current = null;
      }, 0);
    }

    setFillMode(nextMode);
    if (fillTrackRef.current?.contains(document.activeElement)) {
      const nextBtn =
        nextMode === 'global' ? fillGlobalBtnRef.current : fillContiguousBtnRef.current;
      nextBtn?.focus();
    }
  };

  const handleFillSliderClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressFillClickRef.current) {
      suppressFillClickRef.current = false;
      clearSuppressFillClickTimer();
      e.stopPropagation();
      e.preventDefault();
    }
  };

  const handleFillSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    fillDragRef.current = null;
    setFillDragProgress(null);
    suppressFillClickRef.current = false;
    clearSuppressFillClickTimer();
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      setFillMode('contiguous');
      fillContiguousBtnRef.current?.focus();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      setFillMode('global');
      fillGlobalBtnRef.current?.focus();
    }
  };

  const activeFillProgress = fillDragProgress ?? (fillMode === 'global' ? 1 : 0);
  const visualFillMode: FillMode =
    fillDragProgress !== null ? resolveFillSliderSnap(fillDragProgress) : fillMode;

  const effectiveSelectionMode: SelectionMode = resolveEffectiveSelectionMode(
    selectionMode,
    altHeld,
    shiftHeld,
  );
  const activeSelectModeIdx = Math.max(
    0,
    SELECT_MODE_ITEMS.findIndex((item) => item.id === effectiveSelectionMode),
  );
  const selectIndicatorBg =
    effectiveSelectionMode === 'add'
      ? 'bg-emerald-600'
      : effectiveSelectionMode === 'subtract'
        ? 'bg-rose-600'
        : 'bg-indigo-600';

  const handleSelectModeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const curIdx = SELECT_MODE_ITEMS.findIndex((item) => item.id === selectionMode);
    if (curIdx === -1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowLeft') {
      nextIdx = (curIdx + SELECT_MODE_ITEMS.length - 1) % SELECT_MODE_ITEMS.length;
    } else if (e.key === 'ArrowRight') {
      nextIdx = (curIdx + 1) % SELECT_MODE_ITEMS.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = SELECT_MODE_ITEMS.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      e.stopPropagation();
      const nextMode = SELECT_MODE_ITEMS[nextIdx].id;
      setSelectionMode(nextMode);
      selectModeBtnRefs.current[nextMode]?.focus();
    }
  };

  const altEyedropperActive = isAltEyedropperActive(activeTool, altHeld);

  const content = (
    <>
      {/* Main Studio Floating Pill */}
      <div
        ref={toolbarRef}
        style={
          pos
            ? {
                left: '0px',
                top: '0px',
                transform: `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)`,
              }
            : { left: '50%', bottom: '64px', transform: 'translateX(-50%)' }
        }
        onPointerDown={(e) => e.stopPropagation()}
        className="fixed z-[38] w-max max-w-[calc(100vw-20px)] select-none studio-glass rounded-2xl px-2 py-1.5 flex items-center gap-1 flex-wrap justify-center"
      >
        {/* Drag Handle */}
        <button
          type="button"
          title={t('tools.dragHandle')}
          aria-label={t('tools.dragHandle')}
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerEnd}
          onPointerCancel={handleDragPointerEnd}
          onLostPointerCapture={handleDragPointerEnd}
          onDoubleClick={handleDragDoubleClick}
          className="h-10 w-7 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-grab active:cursor-grabbing touch-none shrink-0"
        >
          <GripVertical className="h-5 w-5 shrink-0" />
        </button>

        {/* Undo / Redo */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={undoCount === 0}
            onClick={undo}
            title={t('tools.undoTooltip')}
            aria-label={t('tools.undoTooltip')}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Undo2 className="h-5 w-5 shrink-0" />
          </button>
          <button
            type="button"
            disabled={redoCount === 0}
            onClick={redo}
            title={t('tools.redoTooltip')}
            aria-label={t('tools.redoTooltip')}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <Redo2 className="h-5 w-5 shrink-0" />
          </button>
        </div>

        <div className="h-6 w-px bg-[var(--border-subtle)] mx-0.5" />

        {/* 6 Core Aseprite Tools */}
        <div className="flex items-center gap-0.5">
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTool === item.id;
            const isTempEyedropper = altEyedropperActive && item.id === 'eyedropper';
            const isUnderlyingTool = altEyedropperActive && active;
            const buttonStyle = isTempEyedropper
              ? 'bg-cyan-600 text-white shadow-sm shadow-cyan-500/30'
              : isUnderlyingTool
                ? 'bg-indigo-500/15 text-indigo-500 dark:text-indigo-300 ring-1 ring-indigo-500/40'
                : active
                  ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/30'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]';
            const shortcutStyle = isTempEyedropper
              ? 'text-cyan-100/90'
              : isUnderlyingTool
                ? 'text-indigo-500/80 dark:text-indigo-300/80'
                : active
                  ? 'text-indigo-100/90'
                  : 'text-[var(--text-muted)]';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTool(item.id)}
                title={t(item.tooltipKey)}
                aria-label={t(item.labelKey)}
                aria-pressed={active || isTempEyedropper}
                className={`relative h-10 w-10 inline-flex items-center justify-center rounded-xl transition-all ${buttonStyle}`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span
                  className={`hidden sm:block absolute bottom-0.5 right-1 text-[10px] font-semibold font-mono leading-none ${shortcutStyle}`}
                >
                  {item.shortcut}
                </span>
              </button>
            );
          })}
        </div>

        <div className="h-6 w-px bg-[var(--border-subtle)] mx-0.5" />

        {/* Active Color Indicator (Swatch + Sprite + Tone Badge) */}
        <button
          type="button"
          onClick={cycleActiveTone}
          title={t('tools.activeColorTooltip', {
            color: activeColorName,
            tone: t(`palette.tone.${activeColor.tone}`),
          })}
          className="h-10 px-2 inline-flex items-center gap-2 rounded-xl bg-[var(--bg-subtle)]/90 hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] transition-colors"
        >
          <span
            className="h-6 w-6 rounded-md border border-black/25 dark:border-white/20 shrink-0 shadow-2xs"
            style={{ backgroundColor: activeRgb }}
          />
          <span className="inline-flex rounded-md overflow-hidden ring-1 ring-black/20 dark:ring-white/15 shrink-0">
            <BlockSprite block={activeBlock} size={24} className="block rounded-none" />
          </span>
          <span className="text-xs font-bold font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] leading-none">
            {t(`palette.toneShort.${activeColor.tone}`)}
          </span>
        </button>

        {/* Brush Size Selector */}
        <div ref={brushMenuRef} className="relative">
          <button
            type="button"
            onClick={() => setBrushMenuOpen((prev) => !prev)}
            title={t('tools.brushSizeTooltip', { size: brushSize })}
            aria-label={t('tools.brushSize')}
            aria-expanded={brushMenuOpen}
            className={`h-10 px-2.5 inline-flex items-center gap-2 rounded-xl border text-[13px] font-mono font-medium transition-colors ${
              brushMenuOpen
                ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-500 dark:text-indigo-300'
                : 'bg-[var(--bg-subtle)]/90 border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <span
              className="rounded-full bg-current shrink-0"
              style={{
                width: Math.min(14, Math.max(5, brushSize + 3)),
                height: Math.min(14, Math.max(5, brushSize + 3)),
              }}
            />
            <span>{brushSize}px</span>
          </button>

          {brushMenuOpen && (
            <div
              className={`absolute right-0 ${
                openUpwards ? 'bottom-full mb-2' : 'top-full mt-2'
              } p-1.5 rounded-xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] flex items-center gap-1 z-30`}
            >
              {BRUSH_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => {
                    setBrushSize(sz);
                    setBrushMenuOpen(false);
                  }}
                  className={`h-9 min-w-[38px] px-2 rounded-lg text-[13px] font-mono font-medium transition-colors ${
                    brushSize === sz
                      ? 'bg-indigo-600 text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Contextual Selection / Clipboard / Floating Paste / Fill Mode Strip */}
      {showContextBar && (
        <div
          ref={contextBarRef}
          style={
            contextPos
              ? {
                  left: '0px',
                  top: '0px',
                  transform: `translate3d(${Math.round(contextPos.x)}px, ${Math.round(contextPos.y)}px, 0)`,
                }
              : { left: '0px', top: '0px', visibility: 'hidden' }
          }
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-[37] w-max max-w-[calc(100vw-20px)] select-none studio-glass rounded-xl pl-1.5 pr-2.5 py-1.5 flex items-center gap-1.5 flex-wrap justify-center text-[13px]"
        >
          {/* Context Bar 6-Dot Drag Handle */}
          <button
            type="button"
            title={t('tools.dragHandle')}
            aria-label={t('tools.dragHandle')}
            onPointerDown={handleContextDragPointerDown}
            onPointerMove={handleContextDragPointerMove}
            onPointerUp={handleContextDragPointerEnd}
            onPointerCancel={handleContextDragPointerEnd}
            onLostPointerCapture={handleContextDragPointerEnd}
            onDoubleClick={handleContextDragDoubleClick}
            className="h-8 w-6 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-grab active:cursor-grabbing touch-none shrink-0"
          >
            <GripVertical className="h-4 w-4 shrink-0" />
          </button>
          {floatingPaste ? (
            <>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-1.5 text-[13px] text-[var(--text-secondary)]">
                <MousePointerClick className="h-4 w-4 shrink-0 text-cyan-500" />
                {t('canvas.pasteHint')}
              </span>
              <button
                type="button"
                disabled={!activeLayerVisible}
                onClick={commitFloatingPaste}
                className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                <Check className="h-4 w-4 shrink-0" />
                <span>{t('canvas.pasteCommit')}</span>
              </button>
              <button
                type="button"
                onClick={cancelFloatingPaste}
                className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-medium transition-colors"
              >
                <X className="h-4 w-4 shrink-0" />
                <span>{t('canvas.pasteCancel')}</span>
              </button>
            </>
          ) : (
            <>
              {showFillModeBar && (
                <div
                  ref={fillTrackRef}
                  role="radiogroup"
                  aria-label={t('tools.fillModeLabel')}
                  onPointerDown={handleFillSliderPointerDown}
                  onPointerMove={handleFillSliderPointerMove}
                  onPointerUp={(e) => finishFillSliderDrag(e, false)}
                  onPointerCancel={(e) => finishFillSliderDrag(e, true)}
                  onLostPointerCapture={(e) => finishFillSliderDrag(e, true)}
                  onClickCapture={handleFillSliderClickCapture}
                  onKeyDown={handleFillSliderKeyDown}
                  className="relative grid grid-cols-2 items-center rounded-lg bg-[var(--bg-subtle)]/90 p-0.5 border border-[var(--border-subtle)] select-none touch-none"
                >
                  <span
                    aria-hidden="true"
                    style={{ transform: `translateX(${activeFillProgress * 100}%)` }}
                    className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-md bg-indigo-600 shadow-xs ${
                      fillDragProgress === null ? 'transition-transform duration-200 ease-out' : ''
                    }`}
                  />
                  <button
                    ref={fillContiguousBtnRef}
                    type="button"
                    role="radio"
                    aria-checked={fillMode === 'contiguous'}
                    tabIndex={fillMode === 'contiguous' ? 0 : -1}
                    onClick={() => setFillMode('contiguous')}
                    title={t('tools.fillModeContiguousTooltip')}
                    className={`relative z-10 h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      visualFillMode === 'contiguous'
                        ? 'text-white cursor-grab active:cursor-grabbing'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer'
                    }`}
                  >
                    <PaintBucket className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('tools.fillModeContiguous')}</span>
                  </button>
                  <button
                    ref={fillGlobalBtnRef}
                    type="button"
                    role="radio"
                    aria-checked={fillMode === 'global'}
                    tabIndex={fillMode === 'global' ? 0 : -1}
                    onClick={() => setFillMode('global')}
                    title={t('tools.fillModeGlobalTooltip')}
                    className={`relative z-10 h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      visualFillMode === 'global'
                        ? 'text-white cursor-grab active:cursor-grabbing'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer'
                    }`}
                  >
                    <ReplaceAll className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('tools.fillModeGlobal')}</span>
                  </button>
                </div>
              )}
              {showSelectModeBar && (
                <div
                  role="radiogroup"
                  aria-label={t('tools.selectModeLabel')}
                  onKeyDown={handleSelectModeKeyDown}
                  className="relative grid grid-cols-3 items-center rounded-lg bg-[var(--bg-subtle)]/90 p-0.5 border border-[var(--border-subtle)] select-none"
                >
                  <span
                    aria-hidden="true"
                    style={{ transform: `translateX(${activeSelectModeIdx * 100}%)` }}
                    className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-md shadow-xs transition-[transform,background-color] duration-200 ease-out ${selectIndicatorBg}`}
                  />
                  {SELECT_MODE_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const isVisualActive = effectiveSelectionMode === item.id;
                    const isStoredActive = selectionMode === item.id;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          selectModeBtnRefs.current[item.id] = el;
                        }}
                        type="button"
                        role="radio"
                        aria-checked={isStoredActive}
                        tabIndex={isStoredActive ? 0 : -1}
                        onClick={() => setSelectionMode(item.id)}
                        title={t(item.tooltipKey)}
                        className={`relative z-10 h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          isVisualActive
                            ? 'text-white'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{t(item.labelKey)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {(showFillModeBar || showSelectModeBar) && (selection || clipboard) && (
                <div
                  aria-hidden="true"
                  className="hidden sm:block h-5 w-px bg-[var(--border-subtle)] mx-0.5"
                />
              )}
              {selection && (
                <>
                  <span className="px-1.5 text-[13px] font-mono text-indigo-500 dark:text-indigo-400 font-semibold whitespace-nowrap">
                    {selection.isRectangular
                      ? t('canvas.selectionSize', {
                          w: selection.bounds.width,
                          h: selection.bounds.height,
                        })
                      : t('canvas.selectionSizeComplex', {
                          w: selection.bounds.width,
                          h: selection.bounds.height,
                          pixels: selection.pixelCount,
                        })}
                  </span>
                  <button
                    type="button"
                    disabled={!activeLayerVisible}
                    onClick={deleteSelection}
                    title={t('tools.deleteTooltip')}
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg hover:bg-rose-500/15 text-[var(--text-secondary)] hover:text-rose-500 disabled:opacity-40 disabled:pointer-events-none transition-colors"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                    <span>{t('tools.delete')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeLayerVisible}
                    onClick={cutSelection}
                    title={t('tools.cutTooltip')}
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 disabled:pointer-events-none transition-colors"
                  >
                    <Scissors className="h-4 w-4 shrink-0" />
                    <span>{t('tools.cut')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!activeLayerVisible}
                    onClick={copySelection}
                    title={t('tools.copyTooltip')}
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 disabled:pointer-events-none transition-colors"
                  >
                    <Copy className="h-4 w-4 shrink-0" />
                    <span>{t('tools.copy')}</span>
                  </button>
                </>
              )}
              {clipboard && (
                <button
                  type="button"
                  disabled={!activeLayerVisible}
                  onClick={startPaste}
                  title={t('tools.pasteTooltip')}
                  className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-600 dark:text-indigo-300 font-medium disabled:opacity-40 disabled:pointer-events-none transition-colors"
                >
                  <ClipboardPaste className="h-4 w-4 shrink-0" />
                  <span>{t('tools.paste')}</span>
                </button>
              )}
              {selection && (
                <button
                  type="button"
                  onClick={() => setSelection(null)}
                  title={t('tools.deselectTooltip')}
                  aria-label={t('tools.deselect')}
                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <X className="h-4 w-4 shrink-0" />
                </button>
              )}
            </>
          )}
        </div>
      )}
    </>
  );

  if (typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
};
