import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  Eraser,
  GripVertical,
  Hand,
  MousePointerClick,
  Pencil,
  Pipette,
  Redo2,
  Scissors,
  SquareDashed,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { BLOCK_BY_ID, COLOR_GROUP_BY_ID } from '../../data/paletteLoader';
import { getAllowedTonesForStaircase } from '../../engine/colorSpace';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import type { CanvasTool, ToneKey } from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { rgbToCss } from '../palette/formatCounts';
import { BRUSH_SIZES } from './useCanvasGestures';

interface FloatingToolbarProps {
  workspaceRef: React.RefObject<HTMLDivElement | null>;
}

const TOOL_ITEMS: Array<{
  id: CanvasTool;
  icon: React.ComponentType<{ className?: string }>;
  tooltipKey:
    | 'tools.pencilTooltip'
    | 'tools.eraserTooltip'
    | 'tools.selectTooltip'
    | 'tools.eyedropperTooltip'
    | 'tools.handTooltip';
  labelKey:
    | 'tools.pencil'
    | 'tools.eraser'
    | 'tools.select'
    | 'tools.eyedropper'
    | 'tools.hand';
  shortcut: string;
}> = [
  { id: 'pencil', icon: Pencil, tooltipKey: 'tools.pencilTooltip', labelKey: 'tools.pencil', shortcut: 'B' },
  { id: 'eraser', icon: Eraser, tooltipKey: 'tools.eraserTooltip', labelKey: 'tools.eraser', shortcut: 'E' },
  { id: 'select', icon: SquareDashed, tooltipKey: 'tools.selectTooltip', labelKey: 'tools.select', shortcut: 'M' },
  { id: 'eyedropper', icon: Pipette, tooltipKey: 'tools.eyedropperTooltip', labelKey: 'tools.eyedropper', shortcut: 'I' },
  { id: 'hand', icon: Hand, tooltipKey: 'tools.handTooltip', labelKey: 'tools.hand', shortcut: 'H' },
];

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({ workspaceRef }) => {
  const { locale, t } = useTranslation();

  const activeTool = useMapartStore((s) => s.activeTool);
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

  const setActiveTool = useMapartStore((s) => s.setActiveTool);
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

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const brushMenuRef = useRef<HTMLDivElement | null>(null);
  const userDraggedRef = useRef(false);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const lastHeightRef = useRef(0);
  const openUpwardsRef = useRef(true);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [openUpwards, setOpenUpwards] = useState(true);
  const [brushMenuOpen, setBrushMenuOpen] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const clampPosition = useCallback(
    (x: number, y: number): { x: number; y: number } => {
      const ws = workspaceRef.current;
      const tb = toolbarRef.current;
      if (!ws || !tb) return { x, y };
      const margin = 10;
      const maxX = Math.max(margin, ws.clientWidth - tb.offsetWidth - margin);
      const maxY = Math.max(margin, ws.clientHeight - tb.offsetHeight - margin);
      return {
        x: Math.max(margin, Math.min(maxX, x)),
        y: Math.max(margin, Math.min(maxY, y)),
      };
    },
    [workspaceRef],
  );

  // Center horizontally at bottom on mount & resize until user drags; clamp thereafter
  useEffect(() => {
    const ws = workspaceRef.current;
    const tb = toolbarRef.current;
    if (!ws || !tb) return;

    const placeInitialOrClamp = () => {
      const wsEl = workspaceRef.current;
      const tbEl = toolbarRef.current;
      if (
        !wsEl ||
        !tbEl ||
        wsEl.clientWidth <= 0 ||
        wsEl.clientHeight <= 0 ||
        tbEl.offsetWidth <= 0 ||
        tbEl.offsetHeight <= 0
      ) {
        return;
      }

      const prev = posRef.current;
      const currentHeight = tbEl.offsetHeight;
      let nextPos: { x: number; y: number };
      if (!userDraggedRef.current || !prev) {
        nextPos = clampPosition(
          Math.round((wsEl.clientWidth - tbEl.offsetWidth) / 2),
          wsEl.clientHeight - currentHeight - 14,
        );
      } else {
        const baseY =
          openUpwardsRef.current &&
          lastHeightRef.current > 0 &&
          currentHeight !== lastHeightRef.current
            ? prev.y - (currentHeight - lastHeightRef.current)
            : prev.y;
        nextPos = clampPosition(prev.x, baseY);
      }

      const isLowerHalf = nextPos.y + currentHeight / 2 >= wsEl.clientHeight / 2;
      lastHeightRef.current = currentHeight;
      openUpwardsRef.current = isLowerHalf;
      setOpenUpwards(isLowerHalf);

      if (!prev || prev.x !== nextPos.x || prev.y !== nextPos.y) {
        posRef.current = nextPos;
        setPos(nextPos);
      }
    };

    placeInitialOrClamp();
    const ro = new ResizeObserver(placeInitialOrClamp);
    ro.observe(ws);
    ro.observe(tb);
    return () => ro.disconnect();
  }, [workspaceRef, clampPosition]);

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
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const ws = workspaceRef.current;
    const tb = toolbarRef.current;
    const fallbackPos =
      ws && tb
        ? clampPosition(
            Math.round((ws.clientWidth - tb.offsetWidth) / 2),
            ws.clientHeight - tb.offsetHeight - 14,
          )
        : { x: 12, y: 12 };
    const currentPos = posRef.current ?? pos ?? fallbackPos;
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: currentPos.x,
      origY: currentPos.y,
    };
  };

  const handleDragPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!userDraggedRef.current) {
      if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) return;
      userDraggedRef.current = true;
    }
    const nextPos = clampPosition(drag.origX + dx, drag.origY + dy);
    posRef.current = nextPos;
    setPos(nextPos);

    const ws = workspaceRef.current;
    const tb = toolbarRef.current;
    if (ws && tb) {
      const isLowerHalf = nextPos.y + tb.offsetHeight / 2 >= ws.clientHeight / 2;
      lastHeightRef.current = tb.offsetHeight;
      openUpwardsRef.current = isLowerHalf;
      setOpenUpwards(isLowerHalf);
    }
  };

  const handleDragPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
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

  const showContextBar = Boolean(floatingPaste || selection || clipboard);

  return (
    <div
      ref={toolbarRef}
      style={
        pos
          ? { left: `${pos.x}px`, top: `${pos.y}px` }
          : { left: '50%', bottom: '14px', transform: 'translateX(-50%)' }
      }
      onPointerDown={(e) => e.stopPropagation()}
      className={`absolute z-20 flex ${
        openUpwards ? 'flex-col-reverse' : 'flex-col'
      } items-center gap-1.5 max-w-[calc(100%-20px)] select-none`}
    >
      {/* Main Studio Floating Pill */}
      <div className="relative z-10 studio-glass rounded-2xl px-2 py-1.5 flex items-center gap-1 flex-wrap justify-center">
        {/* Drag Handle */}
        <button
          type="button"
          title={t('tools.dragHandle')}
          aria-label={t('tools.dragHandle')}
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerUp}
          onPointerCancel={handleDragPointerUp}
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

        {/* 5 Core Aseprite Tools */}
        <div className="flex items-center gap-0.5">
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTool(item.id)}
                title={t(item.tooltipKey)}
                aria-label={t(item.labelKey)}
                aria-pressed={active}
                className={`relative h-10 w-10 inline-flex items-center justify-center rounded-xl transition-all ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/30'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span
                  className={`hidden sm:block absolute bottom-0.5 right-1 text-[10px] font-semibold font-mono leading-none ${
                    active ? 'text-indigo-100/90' : 'text-[var(--text-muted)]'
                  }`}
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

      {/* Contextual Selection / Clipboard / Floating Paste Action Strip */}
      {showContextBar && (
        <div className="relative z-0 studio-glass rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 flex-wrap justify-center text-[13px]">
          {floatingPaste ? (
            <>
              <span className="hidden sm:inline-flex items-center gap-1.5 px-1.5 text-[13px] text-[var(--text-secondary)]">
                <MousePointerClick className="h-4 w-4 shrink-0 text-cyan-500" />
                {t('canvas.pasteHint')}
              </span>
              <button
                type="button"
                onClick={commitFloatingPaste}
                className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition-colors"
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
              {selection && (
                <>
                  <span className="px-1.5 text-[13px] font-mono text-indigo-500 dark:text-indigo-400 font-semibold">
                    {t('canvas.selectionSize', {
                      w: selection.width,
                      h: selection.height,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={deleteSelection}
                    title={t('tools.deleteTooltip')}
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg hover:bg-rose-500/15 text-[var(--text-secondary)] hover:text-rose-500 transition-colors"
                  >
                    <Trash2 className="h-4 w-4 shrink-0" />
                    <span>{t('tools.delete')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={cutSelection}
                    title={t('tools.cutTooltip')}
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Scissors className="h-4 w-4 shrink-0" />
                    <span>{t('tools.cut')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={copySelection}
                    title={t('tools.copyTooltip')}
                    className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Copy className="h-4 w-4 shrink-0" />
                    <span>{t('tools.copy')}</span>
                  </button>
                </>
              )}
              {clipboard && (
                <button
                  type="button"
                  onClick={startPaste}
                  title={t('tools.pasteTooltip')}
                  className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-600 dark:text-indigo-300 font-medium transition-colors"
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
    </div>
  );
};
