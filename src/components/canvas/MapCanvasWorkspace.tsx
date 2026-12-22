import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, Maximize2, Minus, Plus, X } from 'lucide-react';
import { BLOCK_BY_ID, COLOR_GROUP_BY_ID } from '../../data/paletteLoader';
import { resolveEffectiveTone } from '../../engine/colorSpace';
import {
  combineSelectionWithRect,
  isPointInSelection,
  selectionLoopsToSvgPath,
  traceSelectionLoops,
  type ContourPoint,
} from '../../engine/selection';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import {
  TONE_INDEX_TO_KEY,
  type DraftSelectionState,
  type PixelOverride,
  type SelectionMask,
} from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { formatCountNumber, rgbToCss } from '../palette/formatCounts';
import { FloatingToolbar } from './FloatingToolbar';
import { getBrushOffsets, isAltEyedropperActive, useCanvasGestures } from './useCanvasGestures';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';

export const MapCanvasWorkspace: React.FC = () => {
  const { locale, t } = useTranslation();

  const activeTabId = useMapartStore((s) => s.activeTabId);
  const tabs = useMapartStore((s) => s.tabs);
  const settings = useMapartStore((s) => s.settings);
  const resolvedRgba = useMapartStore((s) => s.resolvedRgba);
  const resolvedColorGroupIds = useMapartStore((s) => s.resolvedColorGroupIds);
  const resolvedTones = useMapartStore((s) => s.resolvedTones);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const materialCounts = useMapartStore((s) => s.materialCounts);
  const theme = useMapartStore((s) => s.theme);
  const activeTool = useMapartStore((s) => s.activeTool);
  const fillMode = useMapartStore((s) => s.fillMode);
  const selectionMode = useMapartStore((s) => s.selectionMode);
  const activeColor = useMapartStore((s) => s.activeColor);
  const brushSize = useMapartStore((s) => s.brushSize);
  const selection = useMapartStore((s) => s.selection);
  const floatingPaste = useMapartStore((s) => s.floatingPaste);
  const highlightedColorGroupId = useMapartStore((s) => s.highlightedColorGroupId);
  const layers = useMapartStore((s) => s.layers);
  const activeLayerId = useMapartStore((s) => s.activeLayerId);
  const autoColorGroupIds = useMapartStore((s) => s.autoColorGroupIds);
  const autoTones = useMapartStore((s) => s.autoTones);

  const commitPixelStroke = useMapartStore((s) => s.commitPixelStroke);
  const floodFillAt = useMapartStore((s) => s.floodFillAt);
  const setSelection = useMapartStore((s) => s.setSelection);
  const applySelectionRect = useMapartStore((s) => s.applySelectionRect);
  const pickColorAtPixel = useMapartStore((s) => s.pickColorAtPixel);
  const moveFloatingPaste = useMapartStore((s) => s.moveFloatingPaste);
  const commitFloatingPaste = useMapartStore((s) => s.commitFloatingPaste);
  const setActiveTabViewport = useMapartStore((s) => s.setActiveTabViewport);
  const setHighlightedColorGroup = useMapartStore((s) => s.setHighlightedColorGroup);
  const setLayerVisibility = useMapartStore((s) => s.setLayerVisibility);

  const mapWidth = settings.mapSizeX * 128;
  const mapHeight = settings.mapSizeY * 128;

  const activeLayer = useMemo(
    () => layers.find((layer) => layer.id === activeLayerId) ?? layers[0] ?? null,
    [layers, activeLayerId],
  );
  const activeLayerVisible = activeLayer ? activeLayer.visible : true;

  const savedViewport = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId)?.viewport ?? null,
    [tabs, activeTabId],
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const highlightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pasteCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const checkerTileRef = useRef<{ tile: HTMLCanvasElement; size: number; theme: string } | null>(
    null,
  );

  const [containerSize, setContainerSize] = useState({ width: 800, height: 600 });
  const [strokePreview, setStrokePreview] = useState<Map<number, PixelOverride>>(
    () => new Map(),
  );
  const [draftSelection, setDraftSelection] = useState<DraftSelectionState | null>(null);
  const [renderVersion, setRenderVersion] = useState(0);

  // Sync container size via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitCallbackRef = useRef<() => void>(() => {});
  const stableFitToView = useCallback(() => {
    fitCallbackRef.current();
  }, []);

  const { spaceHeld, altHeld, shiftHeld } = useKeyboardShortcuts({
    onFitToView: stableFitToView,
  });

  const {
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
  } = useCanvasGestures({
    containerRef,
    tabId: activeTabId,
    savedViewport,
    onViewportChange: setActiveTabViewport,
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
    backgroundFill: settings.backgroundFill,
    staircaseMode: settings.staircaseMode,
    activeColor,
    brushSize,
    spaceHeld,
    floatingPaste,
    onCommitStroke: commitPixelStroke,
    onFloodFill: floodFillAt,
    onSetSelection: setSelection,
    onApplySelectionRect: applySelectionRect,
    onPickColor: pickColorAtPixel,
    onMoveFloatingPaste: moveFloatingPaste,
    onCommitFloatingPaste: commitFloatingPaste,
    onStrokePreviewChange: setStrokePreview,
    onDraftSelectionChange: setDraftSelection,
  });

  fitCallbackRef.current = fitToView;

  // Build / update base offscreen bitmap canvas ONLY when resolvedRgba or dimensions change
  useEffect(() => {
    let off = offscreenCanvasRef.current;
    if (!off) {
      off = document.createElement('canvas');
      offscreenCanvasRef.current = off;
    }
    if (off.width !== mapWidth || off.height !== mapHeight) {
      off.width = mapWidth;
      off.height = mapHeight;
    }
    const octx = off.getContext('2d');
    if (!octx) return;

    const expectedLen = mapWidth * mapHeight * 4;
    if (resolvedRgba.length !== expectedLen) return;

    const pixels = new Uint8ClampedArray(expectedLen);
    pixels.set(resolvedRgba);

    const imageData = new ImageData(pixels, mapWidth, mapHeight);
    octx.putImageData(imageData, 0, 0);
    setRenderVersion((v) => v + 1);
  }, [resolvedRgba, mapWidth, mapHeight]);

  // Build dedicated dimmed/highlighted offscreen canvas when block highlight is active
  useEffect(() => {
    if (highlightedColorGroupId === null) {
      highlightCanvasRef.current = null;
      return;
    }

    const totalPixels = mapWidth * mapHeight;
    const expectedLen = totalPixels * 4;
    if (
      resolvedRgba.length !== expectedLen ||
      resolvedColorGroupIds.length !== totalPixels
    ) {
      return;
    }

    let hCanvas = highlightCanvasRef.current;
    if (!hCanvas) {
      hCanvas = document.createElement('canvas');
      highlightCanvasRef.current = hCanvas;
    }
    if (hCanvas.width !== mapWidth || hCanvas.height !== mapHeight) {
      hCanvas.width = mapWidth;
      hCanvas.height = mapHeight;
    }
    const hCtx = hCanvas.getContext('2d');
    if (!hCtx) return;

    // Blend non-matching pixels 72% toward dark slate while keeping matching pixels 100% crisp
    const slateR = 15;
    const slateG = 23;
    const slateB = 42;
    const keepWeight = 0.28;
    const dimWeight = 0.72;

    const buf = new Uint8ClampedArray(expectedLen);
    for (let i = 0; i < totalPixels; i++) {
      const base = i * 4;
      const alpha = resolvedRgba[base + 3];
      if (alpha === 0) {
        buf[base + 3] = 0;
        continue;
      }
      if (resolvedColorGroupIds[i] === highlightedColorGroupId) {
        buf[base] = resolvedRgba[base];
        buf[base + 1] = resolvedRgba[base + 1];
        buf[base + 2] = resolvedRgba[base + 2];
        buf[base + 3] = alpha;
      } else {
        buf[base] = Math.round(resolvedRgba[base] * keepWeight + slateR * dimWeight);
        buf[base + 1] = Math.round(resolvedRgba[base + 1] * keepWeight + slateG * dimWeight);
        buf[base + 2] = Math.round(resolvedRgba[base + 2] * keepWeight + slateB * dimWeight);
        buf[base + 3] = alpha;
      }
    }

    hCtx.putImageData(new ImageData(buf, mapWidth, mapHeight), 0, 0);
    setRenderVersion((v) => v + 1);
  }, [resolvedRgba, resolvedColorGroupIds, highlightedColorGroupId, mapWidth, mapHeight]);

  // Build offscreen bitmap for floatingPaste ONLY when patch or staircaseMode changes (not on x/y drag)
  const floatingPastePatch = floatingPaste?.patch ?? null;
  useEffect(() => {
    if (!floatingPastePatch) {
      pasteCanvasRef.current = null;
      return;
    }
    const { width, height, pixels } = floatingPastePatch;
    const pCanvas = pasteCanvasRef.current ?? document.createElement('canvas');
    pasteCanvasRef.current = pCanvas;
    pCanvas.width = width;
    pCanvas.height = height;
    const pCtx = pCanvas.getContext('2d');
    if (!pCtx) return;

    const buf = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i++) {
      const px = pixels[i];
      if (!px) continue;
      const grp = COLOR_GROUP_BY_ID.get(px.colorGroupId);
      if (!grp) continue;
      const effectiveTone = resolveEffectiveTone(px.tone, settings.staircaseMode);
      const [r, g, b] = grp.tones[effectiveTone];
      const base = i * 4;
      buf[base] = r;
      buf[base + 1] = g;
      buf[base + 2] = b;
      buf[base + 3] = 255;
    }
    pCtx.putImageData(new ImageData(buf, width, height), 0, 0);
  }, [floatingPastePatch, settings.staircaseMode]);

  // Main display canvas rendering
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = containerSize;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear workspace background
    ctx.fillStyle = theme === 'dark' ? '#0b0e15' : '#dfe4ee';
    ctx.fillRect(0, 0, width, height);

    const { zoom, panX, panY } = viewport;
    const drawW = mapWidth * zoom;
    const drawH = mapHeight * zoom;

    // Subtle elevation shadow under map frame
    ctx.save();
    ctx.shadowColor = theme === 'dark' ? 'rgba(0,0,0,0.55)' : 'rgba(15,23,42,0.18)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = theme === 'dark' ? '#161b26' : '#f8fafc';
    ctx.fillRect(panX, panY, drawW, drawH);
    ctx.restore();

    // Draw crisp checkerboard inside map frame for transparent pixels
    ctx.save();
    ctx.beginPath();
    ctx.rect(panX, panY, drawW, drawH);
    ctx.clip();

    const checkerTile = Math.max(8, Math.min(18, Math.round(zoom * 2)));
    let cachedTile = checkerTileRef.current;
    if (!cachedTile || cachedTile.size !== checkerTile || cachedTile.theme !== theme) {
      const tileCanvas = cachedTile?.tile ?? document.createElement('canvas');
      tileCanvas.width = checkerTile * 2;
      tileCanvas.height = checkerTile * 2;
      const tctx = tileCanvas.getContext('2d');
      if (tctx) {
        const colA = theme === 'dark' ? '#161b26' : '#e2e8f0';
        const colB = theme === 'dark' ? '#1f2636' : '#f8fafc';
        tctx.fillStyle = colB;
        tctx.fillRect(0, 0, checkerTile * 2, checkerTile * 2);
        tctx.fillStyle = colA;
        tctx.fillRect(0, 0, checkerTile, checkerTile);
        tctx.fillRect(checkerTile, checkerTile, checkerTile, checkerTile);
      }
      cachedTile = { tile: tileCanvas, size: checkerTile, theme };
      checkerTileRef.current = cachedTile;
    }
    const pattern = ctx.createPattern(cachedTile.tile, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(panX, panY, drawW, drawH);
    }

    // Draw rendered mapart bitmap (dimmed/highlighted when block highlight is active)
    const mapBitmap =
      highlightedColorGroupId !== null && highlightCanvasRef.current
        ? highlightCanvasRef.current
        : offscreenCanvasRef.current;
    if (mapBitmap) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(mapBitmap, panX, panY, drawW, drawH);
    }

    // Draw active Pencil/Eraser stroke preview directly in map coordinates (zero RGBA cloning)
    if (strokePreview.size > 0) {
      ctx.save();

      // Pass 1: Erased transparent pixels over screen-aligned checkerboard (seam-free clip)
      ctx.save();
      ctx.beginPath();
      ctx.save();
      ctx.translate(panX, panY);
      ctx.scale(zoom, zoom);
      let hasTransparentErase = false;
      for (const [idx, ov] of strokePreview.entries()) {
        const isTransparent =
          ov.kind === 'empty' || !COLOR_GROUP_BY_ID.has(ov.colorGroupId);
        if (!isTransparent) continue;
        hasTransparentErase = true;
        ctx.rect(idx % mapWidth, Math.floor(idx / mapWidth), 1, 1);
      }
      ctx.restore();
      if (hasTransparentErase) {
        ctx.clip();
        ctx.fillStyle = pattern ?? (theme === 'dark' ? '#161b26' : '#e2e8f0');
        ctx.fillRect(panX, panY, drawW, drawH);
      }
      ctx.restore();

      // Pass 2: Painted pixels & resolved multi-layer/background eraser underlay pixels
      ctx.save();
      ctx.translate(panX, panY);
      ctx.scale(zoom, zoom);
      let lastFill = '';
      for (const [idx, ov] of strokePreview.entries()) {
        if (ov.kind !== 'paint') continue;
        const grp = COLOR_GROUP_BY_ID.get(ov.colorGroupId);
        if (!grp) continue;
        const px = idx % mapWidth;
        const py = Math.floor(idx / mapWidth);
        const effTone = resolveEffectiveTone(ov.tone, settings.staircaseMode);
        const fill = rgbToCss(grp.tones[effTone]);
        if (fill !== lastFill) {
          ctx.fillStyle = fill;
          lastFill = fill;
        }
        ctx.fillRect(px, py, 1, 1);
      }
      ctx.restore();
      ctx.restore();
    }

    // Draw floating paste live preview
    if (floatingPaste && pasteCanvasRef.current) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        pasteCanvasRef.current,
        panX + floatingPaste.x * zoom,
        panY + floatingPaste.y * zoom,
        floatingPaste.patch.width * zoom,
        floatingPaste.patch.height * zoom,
      );
    }

    // Optional 16x16 Chunk Grid
    if (settings.showChunkGrid && zoom >= 1.2) {
      ctx.strokeStyle =
        theme === 'dark' ? 'rgba(129, 140, 248, 0.25)' : 'rgba(79, 70, 229, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 16; x < mapWidth; x += 16) {
        if (x % 128 === 0 && settings.showGridOverlay) continue;
        const sx = Math.round(panX + x * zoom) + 0.5;
        ctx.moveTo(sx, panY);
        ctx.lineTo(sx, panY + drawH);
      }
      for (let y = 16; y < mapHeight; y += 16) {
        if (y % 128 === 0 && settings.showGridOverlay) continue;
        const sy = Math.round(panY + y * zoom) + 0.5;
        ctx.moveTo(panX, sy);
        ctx.lineTo(panX + drawW, sy);
      }
      ctx.stroke();
    }

    // Pixel grid lines when zoomed very deep (>= 10x)
    if (zoom >= 10) {
      ctx.strokeStyle =
        theme === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const startX = Math.max(0, Math.floor(-panX / zoom));
      const endX = Math.min(mapWidth, Math.ceil((width - panX) / zoom));
      const startY = Math.max(0, Math.floor(-panY / zoom));
      const endY = Math.min(mapHeight, Math.ceil((height - panY) / zoom));
      for (let x = startX; x <= endX; x++) {
        const sx = Math.round(panX + x * zoom) + 0.5;
        ctx.moveTo(sx, panY);
        ctx.lineTo(sx, panY + drawH);
      }
      for (let y = startY; y <= endY; y++) {
        const sy = Math.round(panY + y * zoom) + 0.5;
        ctx.moveTo(panX, sy);
        ctx.lineTo(panX + drawW, sy);
      }
      ctx.stroke();
    }

    // 128x128 Map Boundaries + Tile Coordinate Badges
    if (settings.showGridOverlay) {
      ctx.strokeStyle =
        theme === 'dark' ? 'rgba(34, 211, 238, 0.72)' : 'rgba(8, 145, 178, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let x = 128; x < mapWidth; x += 128) {
        const sx = Math.round(panX + x * zoom) + 0.5;
        ctx.moveTo(sx, panY);
        ctx.lineTo(sx, panY + drawH);
      }
      for (let y = 128; y < mapHeight; y += 128) {
        const sy = Math.round(panY + y * zoom) + 0.5;
        ctx.moveTo(panX, sy);
        ctx.lineTo(panX + drawW, sy);
      }
      ctx.stroke();

      if (settings.mapSizeX * settings.mapSizeY > 1 && zoom * 128 >= 44) {
        ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'top';
        for (let mz = 0; mz < settings.mapSizeY; mz++) {
          for (let mx = 0; mx < settings.mapSizeX; mx++) {
            const label = `${mx},${mz}`;
            const bx = panX + mx * 128 * zoom + 6;
            const by = panY + mz * 128 * zoom + 6;
            const metrics = ctx.measureText(label);
            const pillW = metrics.width + 12;
            const pillH = 22;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.74)';
            ctx.beginPath();
            ctx.roundRect(bx, by, pillW, pillH, 6);
            ctx.fill();
            ctx.fillStyle = '#e0f2fe';
            ctx.fillText(label, bx + 6, by + 4.5);
          }
        }
      }
    }

    // Brush footprint hover preview (dims/dashes cells outside active selection; hidden on hidden layer or Alt-eyedropper)
    if (
      hoverPixel &&
      !isPanning &&
      !spaceHeld &&
      !isAltEyedropperActive(activeTool, altHeld) &&
      activeLayerVisible &&
      (activeTool === 'pencil' || activeTool === 'eraser')
    ) {
      const offsets = getBrushOffsets(brushSize);
      const activeStroke =
        activeTool === 'eraser' ? 'rgba(244, 63, 94, 0.9)' : 'rgba(255, 255, 255, 0.9)';
      const clippedStroke =
        activeTool === 'eraser' ? 'rgba(244, 63, 94, 0.28)' : 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = Math.max(1, Math.min(2, zoom * 0.14));

      const insideCells: Array<[number, number]> = [];
      const outsideCells: Array<[number, number]> = [];
      for (const [ox, oy] of offsets) {
        const px = hoverPixel.x + ox;
        const py = hoverPixel.y + oy;
        if (px < 0 || px >= mapWidth || py < 0 || py >= mapHeight) continue;
        if (selection === null || isPointInSelection(selection, px, py)) {
          insideCells.push([px, py]);
        } else {
          outsideCells.push([px, py]);
        }
      }

      if (insideCells.length > 0) {
        ctx.strokeStyle = activeStroke;
        for (const [px, py] of insideCells) {
          ctx.strokeRect(panX + px * zoom + 0.5, panY + py * zoom + 0.5, zoom - 1, zoom - 1);
        }
      }

      if (outsideCells.length > 0) {
        ctx.save();
        ctx.strokeStyle = clippedStroke;
        ctx.setLineDash([2, 2]);
        for (const [px, py] of outsideCells) {
          ctx.strokeRect(panX + px * zoom + 0.5, panY + py * zoom + 0.5, zoom - 1, zoom - 1);
        }
        ctx.restore();
      }
    }

    ctx.restore();

    // Outer crisp map border frame
    ctx.strokeStyle =
      theme === 'dark' ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.round(panX) - 0.5,
      Math.round(panY) - 0.5,
      Math.round(drawW) + 1,
      Math.round(drawH) + 1,
    );

    ctx.restore();
  }, [
    containerSize,
    viewport,
    mapWidth,
    mapHeight,
    resolvedRgba,
    strokePreview,
    floatingPaste,
    highlightedColorGroupId,
    renderVersion,
    settings.showGridOverlay,
    settings.showChunkGrid,
    settings.mapSizeX,
    settings.mapSizeY,
    settings.staircaseMode,
    theme,
    hoverPixel,
    isPanning,
    spaceHeld,
    altHeld,
    activeTool,
    brushSize,
    selection,
    activeLayerVisible,
  ]);

  // Highlighted color group banner metadata
  const highlightBannerInfo = useMemo(() => {
    if (highlightedColorGroupId === null) return null;
    const group = COLOR_GROUP_BY_ID.get(highlightedColorGroupId);
    const blockId =
      selectedBlocks[highlightedColorGroupId] ??
      rememberedBlocks[highlightedColorGroupId] ??
      group?.blocks[0]?.id ??
      null;
    const block = blockId ? BLOCK_BY_ID.get(blockId)?.block ?? null : null;
    const blockName = block
      ? locale === 'ru'
        ? block.nameRu
        : block.nameEn
      : group
        ? locale === 'ru'
          ? group.nameRu
          : group.nameEn
        : '';
    const count = materialCounts.byColorGroup[highlightedColorGroupId] ?? 0;
    const rgb = group ? rgbToCss(group.tones.normal) : '#6366f1';
    return {
      blockName,
      formattedCount: formatCountNumber(count, locale),
      rgb,
    };
  }, [highlightedColorGroupId, selectedBlocks, rememberedBlocks, materialCounts, locale]);

  // Compute hovered pixel details for bottom-left status pill
  const hoveredPixelDetails = useMemo(() => {
    if (!hoverPixel) return null;
    const idx = hoverPixel.y * mapWidth + hoverPixel.x;
    if (idx < 0 || idx >= resolvedColorGroupIds.length) return null;
    const groupId = resolvedColorGroupIds[idx];
    const toneIdx = resolvedTones[idx] ?? 1;
    const tone = TONE_INDEX_TO_KEY[toneIdx] ?? 'normal';
    const mx = Math.floor(hoverPixel.x / 128);
    const mz = Math.floor(hoverPixel.y / 128);

    if (groupId < 0) {
      return {
        x: hoverPixel.x,
        y: hoverPixel.y,
        mx,
        mz,
        empty: true as const,
      };
    }
    const group = COLOR_GROUP_BY_ID.get(groupId);
    const blockId =
      selectedBlocks[groupId] ?? rememberedBlocks[groupId] ?? group?.blocks[0]?.id ?? null;
    const block = blockId ? BLOCK_BY_ID.get(blockId)?.block ?? null : null;
    const blockName = block
      ? locale === 'ru'
        ? block.nameRu
        : block.nameEn
      : group
        ? locale === 'ru'
          ? group.nameRu
          : group.nameEn
        : '';
    const rgb = group ? rgbToCss(group.tones[tone]) : '#6366f1';

    return {
      x: hoverPixel.x,
      y: hoverPixel.y,
      mx,
      mz,
      empty: false as const,
      block,
      blockName,
      tone,
      rgb,
    };
  }, [
    hoverPixel,
    mapWidth,
    resolvedColorGroupIds,
    resolvedTones,
    selectedBlocks,
    rememberedBlocks,
    locale,
  ]);

  // Live combined selection preview & viewport-independent contour loop tracing
  // Replace drags bypass combineSelectionWithRect to avoid allocating a full-canvas Uint8Array
  const replaceDraftRect = draftSelection?.mode === 'replace' ? draftSelection.rect : null;

  const previewSelection = useMemo<SelectionMask | null>(() => {
    if (!draftSelection) return selection;
    if (draftSelection.mode === 'replace') return null;
    return combineSelectionWithRect(
      selection,
      draftSelection.rect,
      draftSelection.mode,
      mapWidth,
      mapHeight,
    );
  }, [draftSelection, selection, mapWidth, mapHeight]);

  const selectionLoops = useMemo<ContourPoint[][]>(() => {
    if (replaceDraftRect) {
      const { x, y, width, height } = replaceDraftRect;
      if (width <= 0 || height <= 0) return [];
      return [
        [
          { x, y },
          { x: x + width, y },
          { x: x + width, y: y + height },
          { x, y: y + height },
        ],
      ];
    }
    return previewSelection ? traceSelectionLoops(previewSelection) : [];
  }, [replaceDraftRect, previewSelection]);

  const selectionPathD = useMemo(
    () => selectionLoopsToSvgPath(selectionLoops, viewport.zoom, viewport.panX, viewport.panY),
    [selectionLoops, viewport.zoom, viewport.panX, viewport.panY],
  );

  const badgeBounds = replaceDraftRect ?? previewSelection?.bounds ?? draftSelection?.rect ?? null;

  // Dynamic cursor
  const cursorClass = useMemo(() => {
    if (isPanning) return 'cursor-grabbing';
    if (spaceHeld || activeTool === 'hand') return 'cursor-grab';
    if (floatingPaste) return 'cursor-move';
    if (hoverPixel === null) return 'cursor-grab';
    if (isAltEyedropperActive(activeTool, altHeld)) {
      return activeLayerVisible ? 'cursor-crosshair' : 'cursor-not-allowed';
    }
    const isEditAction =
      activeTool === 'pencil' ||
      activeTool === 'eraser' ||
      activeTool === 'fill' ||
      activeTool === 'eyedropper';
    if (!activeLayerVisible && isEditAction) return 'cursor-not-allowed';
    return 'cursor-crosshair';
  }, [isPanning, spaceHeld, altHeld, activeTool, floatingPaste, hoverPixel, activeLayerVisible]);

  const zoomPercent = Math.round(viewport.zoom * 100);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onPointerLeave={handlePointerLeave}
      onContextMenu={(e) => e.preventDefault()}
      className={`relative flex-1 min-w-0 min-h-0 overflow-hidden touch-none-canvas ${cursorClass}`}
    >
      {/* Main Hardware-Accelerated Canvas */}
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Crisp No-Fill SVG Marching-Ants Overlay for Selection & Floating Paste */}
      {(selectionPathD || draftSelection || floatingPaste) && (
        <svg
          className="pointer-events-none absolute inset-0 w-full h-full z-10"
          aria-hidden="true"
        >
          {selectionPathD && (
            <g>
              <path
                d={selectionPathD}
                fill="none"
                stroke="rgba(15, 23, 42, 0.85)"
                strokeWidth={1.5}
                shapeRendering="crispEdges"
              />
              <path
                d={selectionPathD}
                fill="none"
                stroke="#ffffff"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                shapeRendering="crispEdges"
                className="animate-marching-ants"
              />
            </g>
          )}

          {draftSelection &&
            (draftSelection.mode === 'add' || draftSelection.mode === 'subtract') && (
              <rect
                x={viewport.panX + draftSelection.rect.x * viewport.zoom}
                y={viewport.panY + draftSelection.rect.y * viewport.zoom}
                width={draftSelection.rect.width * viewport.zoom}
                height={draftSelection.rect.height * viewport.zoom}
                fill="none"
                stroke={draftSelection.mode === 'add' ? '#10b981' : '#f43f5e'}
                strokeWidth={1.5}
                strokeDasharray="4 3"
                shapeRendering="crispEdges"
              />
            )}

          {floatingPaste && (
            <g>
              <rect
                x={viewport.panX + floatingPaste.x * viewport.zoom}
                y={viewport.panY + floatingPaste.y * viewport.zoom}
                width={floatingPaste.patch.width * viewport.zoom}
                height={floatingPaste.patch.height * viewport.zoom}
                fill="rgba(34, 211, 238, 0.08)"
                stroke="#0891b2"
                strokeWidth="2"
              />
              <rect
                x={viewport.panX + floatingPaste.x * viewport.zoom}
                y={viewport.panY + floatingPaste.y * viewport.zoom}
                width={floatingPaste.patch.width * viewport.zoom}
                height={floatingPaste.patch.height * viewport.zoom}
                fill="none"
                stroke="#ffffff"
                strokeWidth="2"
                strokeDasharray="5 3"
                className="animate-marching-ants"
              />
            </g>
          )}
        </svg>
      )}

      {/* Crisp Selection Dimension Badge anchored above marching ants */}
      {badgeBounds && (
        <div
          style={{
            left: `${Math.max(8, viewport.panX + badgeBounds.x * viewport.zoom)}px`,
            top: `${Math.max(8, viewport.panY + badgeBounds.y * viewport.zoom - 26)}px`,
          }}
          className={`pointer-events-none absolute z-10 px-2 py-0.5 rounded-md text-white font-mono text-xs font-semibold shadow-sm whitespace-nowrap ${
            draftSelection?.mode === 'add'
              ? 'bg-emerald-600/95'
              : draftSelection?.mode === 'subtract'
                ? 'bg-rose-600/95'
                : 'bg-indigo-600/95'
          }`}
        >
          {replaceDraftRect
            ? `${replaceDraftRect.width}×${replaceDraftRect.height}`
            : previewSelection
              ? previewSelection.isRectangular
                ? `${previewSelection.bounds.width}×${previewSelection.bounds.height}`
                : t('canvas.selectionSizeComplex', {
                    w: previewSelection.bounds.width,
                    h: previewSelection.bounds.height,
                    pixels: previewSelection.pixelCount,
                  })
              : draftSelection
                ? `−${draftSelection.rect.width}×${draftSelection.rect.height}`
                : null}
        </div>
      )}

      {/* Top-Center Hidden Active Layer Notice Pill */}
      {activeLayer && !activeLayer.visible && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          role="status"
          className={`absolute left-1/2 -translate-x-1/2 ${
            highlightBannerInfo && containerSize.width < 960 ? 'top-14' : 'top-3'
          } z-20 max-w-[calc(100%-24px)] studio-glass rounded-xl pl-3 pr-1.5 py-1.5 flex items-center gap-2 text-xs font-medium border border-amber-500/40 text-[var(--text-primary)] select-none`}
        >
          <EyeOff className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span className="truncate">
            {t('layers.hiddenWarning', { name: activeLayer.name })}
          </span>
          <button
            type="button"
            onClick={() => setLayerVisibility(activeLayer.id, true)}
            className="h-6 px-2.5 inline-flex items-center gap-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-700 dark:text-amber-300 font-semibold transition-colors shrink-0 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5 shrink-0" />
            <span>{t('layers.unhideAction')}</span>
          </button>
        </div>
      )}

      {/* Top-Left Block Highlight Active Banner */}
      {highlightBannerInfo && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute left-3 top-3 z-20 max-w-[calc(100%-24px)] sm:max-w-[420px] min-w-[160px] studio-glass rounded-xl pl-3 pr-1.5 py-1.5 flex items-center gap-2 text-xs font-medium text-[var(--text-primary)] select-none"
        >
          <span
            className="h-3.5 w-3.5 rounded-xs border border-black/25 dark:border-white/20 shrink-0"
            style={{ backgroundColor: highlightBannerInfo.rgb }}
          />
          <span className="truncate">
            {t('palette.highlightActiveBanner', {
              block: highlightBannerInfo.blockName,
              count: highlightBannerInfo.formattedCount,
            })}
          </span>
          <button
            type="button"
            onClick={() => setHighlightedColorGroup(null)}
            title={t('palette.highlightHide')}
            aria-label={t('palette.highlightHide')}
            className="h-6 w-6 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0 cursor-pointer"
          >
            <X className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>
      )}

      {/* Draggable Floating Studio Toolbar */}
      <FloatingToolbar workspaceRef={containerRef} altHeld={altHeld} shiftHeld={shiftHeld} />

      {/* Bottom-Left Pixel Inspector Pill */}
      {hoveredPixelDetails && containerSize.width >= 320 && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`pointer-events-none hidden sm:flex absolute left-3 bottom-3 z-20 ${
            containerSize.width >= 1500 ? 'max-w-[430px]' : 'max-w-[calc(100%-220px)]'
          } overflow-hidden studio-glass rounded-xl px-3 py-2 items-center gap-2.5 text-[13px]`}
        >
          <span className="font-mono tabular-nums text-[var(--text-secondary)] shrink-0">
            {t('canvas.coords', {
              x: hoveredPixelDetails.x,
              y: hoveredPixelDetails.y,
            })}
          </span>
          {settings.mapSizeX * settings.mapSizeY > 1 && containerSize.width >= 560 && (
            <>
              <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0" />
              <span className="font-mono text-cyan-600 dark:text-cyan-400 shrink-0">
                {t('canvas.mapTile', {
                  mx: hoveredPixelDetails.mx,
                  mz: hoveredPixelDetails.mz,
                })}
              </span>
            </>
          )}
          <span className="h-4 w-px bg-[var(--border-subtle)] shrink-0" />
          {hoveredPixelDetails.empty ? (
            <span className="text-[var(--text-muted)] truncate">{t('canvas.emptyPixel')}</span>
          ) : (
            <span className="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium min-w-0 flex-1 max-w-[240px]">
              <span
                className="h-4 w-4 rounded-xs border border-black/20 shrink-0"
                style={{ backgroundColor: hoveredPixelDetails.rgb }}
              />
              <span className="inline-flex rounded overflow-hidden shrink-0">
                <BlockSprite
                  block={hoveredPixelDetails.block}
                  size={22}
                  className="block rounded-none"
                />
              </span>
              <span className="truncate">{hoveredPixelDetails.blockName}</span>
              <span className="text-xs font-mono text-[var(--text-muted)] shrink-0">
                ({t(`palette.toneShort.${hoveredPixelDetails.tone}`)})
              </span>
            </span>
          )}
        </div>
      )}

      {/* Bottom-Right Floating Zoom Controls Pill */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute right-3 bottom-3 z-20 studio-glass rounded-xl p-1 flex items-center gap-0.5 text-[13px]"
      >
        <button
          type="button"
          onClick={() => zoomStep(1 / 1.35)}
          title={t('canvas.zoomOut')}
          aria-label={t('canvas.zoomOut')}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <Minus className="h-[18px] w-[18px] shrink-0" />
        </button>
        <button
          type="button"
          onClick={resetZoom100}
          title={t('canvas.zoomReset')}
          className="h-9 min-w-[56px] px-2 rounded-lg font-mono tabular-nums text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          {zoomPercent}%
        </button>
        <button
          type="button"
          onClick={() => zoomStep(1.35)}
          title={t('canvas.zoomIn')}
          aria-label={t('canvas.zoomIn')}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <Plus className="h-[18px] w-[18px] shrink-0" />
        </button>
        <div className="h-5 w-px bg-[var(--border-subtle)] mx-0.5" />
        <button
          type="button"
          onClick={fitToView}
          title={t('canvas.zoomFit')}
          aria-label={t('canvas.zoomFit')}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
        >
          <Maximize2 className="h-[18px] w-[18px] shrink-0" />
        </button>
      </div>
    </div>
  );
};
