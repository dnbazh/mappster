import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Image as ImageIcon,
  Paintbrush,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { COLOR_GROUP_BY_ID } from '../../data/paletteLoader';
import { resolveLayerPixelAt } from '../../engine/renderPipeline';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import type { MapartLayer, StaircaseMode } from '../../types/mapart';
import { formatCountNumber } from '../palette/formatCounts';

const THUMB_SIZE = 32;
const SPARSE_PAINT_SPLAT_LIMIT = 4096;
const LAYER_DRAG_MIME = 'application/x-mappster-layer';
const EMPTY_INT16 = new Int16Array(0);
const EMPTY_UINT8 = new Uint8Array(0);

type DropPlacement = 'before' | 'after';

interface DropIndicatorState {
  visualIndex: number;
  placement: DropPlacement;
}

/**
 * Convert visual top-to-bottom drop intent (`0` = top, `n - 1` = bottom)
 * into bottom-to-top store `reorderLayer(fromIndex, toIndex)` arguments.
 * Returns `null` when dropping at the target slot produces no movement.
 */
function computeReorderIndices(
  layerCount: number,
  draggedVisualIdx: number,
  targetVisualIdx: number,
  placement: DropPlacement,
): { fromStoreIndex: number; toStoreIndex: number } | null {
  if (
    draggedVisualIdx < 0 ||
    targetVisualIdx < 0 ||
    draggedVisualIdx >= layerCount ||
    targetVisualIdx >= layerCount
  ) {
    return null;
  }

  const insertVisualSlot = placement === 'before' ? targetVisualIdx : targetVisualIdx + 1;
  const finalVisualIdx =
    insertVisualSlot > draggedVisualIdx ? insertVisualSlot - 1 : insertVisualSlot;

  if (finalVisualIdx === draggedVisualIdx) {
    return null;
  }

  return {
    fromStoreIndex: layerCount - 1 - draggedVisualIdx,
    toStoreIndex: layerCount - 1 - finalVisualIdx,
  };
}

interface LayerThumbnailProps {
  layer: MapartLayer;
  mapWidth: number;
  mapHeight: number;
  autoColorGroupIds: Int16Array;
  autoTones: Uint8Array;
  staircaseMode: StaircaseMode;
}

const LayerThumbnail: React.FC<LayerThumbnailProps> = memo(
  ({ layer, mapWidth, mapHeight, autoColorGroupIds, autoTones, staircaseMode }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, THUMB_SIZE, THUMB_SIZE);
      if (mapWidth <= 0 || mapHeight <= 0) return;

      if (layer.kind === 'paint' && layer.pixels.size === 0) {
        return;
      }

      const scale = Math.min(THUMB_SIZE / mapWidth, THUMB_SIZE / mapHeight);
      const drawW = Math.max(1, Math.round(mapWidth * scale));
      const drawH = Math.max(1, Math.round(mapHeight * scale));
      const offsetX = Math.floor((THUMB_SIZE - drawW) / 2);
      const offsetY = Math.floor((THUMB_SIZE - drawH) / 2);

      const imageData = ctx.createImageData(THUMB_SIZE, THUMB_SIZE);
      const data = imageData.data;
      const totalPixels = mapWidth * mapHeight;

      if (layer.kind === 'paint' && layer.pixels.size <= SPARSE_PAINT_SPLAT_LIMIT) {
        // Splat sparse strokes directly so even single-pixel edits remain visible in 32x32 preview
        for (const [idx] of layer.pixels) {
          if (idx < 0 || idx >= totalPixels) continue;
          const px = resolveLayerPixelAt(layer, idx, autoColorGroupIds, autoTones, staircaseMode);
          if (!px) continue;
          const group = COLOR_GROUP_BY_ID.get(px.colorGroupId);
          if (!group) continue;
          const rgb = group.tones[px.tone];
          const mx = idx % mapWidth;
          const my = (idx - mx) / mapWidth;
          const tx = offsetX + Math.min(drawW - 1, Math.floor((mx * drawW) / mapWidth));
          const ty = offsetY + Math.min(drawH - 1, Math.floor((my * drawH) / mapHeight));
          const out = (ty * THUMB_SIZE + tx) * 4;
          data[out] = rgb[0];
          data[out + 1] = rgb[1];
          data[out + 2] = rgb[2];
          data[out + 3] = 255;
        }
      } else {
        // Constant-time <= 1024-sample grid for source layers and dense paint layers
        for (let ty = 0; ty < drawH; ty++) {
          const my = Math.min(mapHeight - 1, Math.floor(((ty + 0.5) * mapHeight) / drawH));
          const rowOffset = my * mapWidth;
          for (let tx = 0; tx < drawW; tx++) {
            const mx = Math.min(mapWidth - 1, Math.floor(((tx + 0.5) * mapWidth) / drawW));
            const px = resolveLayerPixelAt(
              layer,
              rowOffset + mx,
              autoColorGroupIds,
              autoTones,
              staircaseMode,
            );
            if (!px) continue;
            const group = COLOR_GROUP_BY_ID.get(px.colorGroupId);
            if (!group) continue;
            const rgb = group.tones[px.tone];
            const out = ((offsetY + ty) * THUMB_SIZE + (offsetX + tx)) * 4;
            data[out] = rgb[0];
            data[out + 1] = rgb[1];
            data[out + 2] = rgb[2];
            data[out + 3] = 255;
          }
        }
      }

      ctx.putImageData(imageData, 0, 0);
    }, [
      layer,
      layer.pixels,
      layer.pixels.size,
      mapWidth,
      mapHeight,
      autoColorGroupIds,
      autoTones,
      staircaseMode,
    ]);

    return (
      <div className="h-9 w-9 rounded-lg checkerboard-sm border border-[var(--border-strong)] overflow-hidden shrink-0 flex items-center justify-center">
        <canvas
          ref={canvasRef}
          width={THUMB_SIZE}
          height={THUMB_SIZE}
          aria-hidden="true"
          className="h-8 w-8 pixelated block"
        />
      </div>
    );
  },
);

LayerThumbnail.displayName = 'LayerThumbnail';

export const LayersPanel: React.FC = () => {
  const { locale, t } = useTranslation();

  const layers = useMapartStore((s) => s.layers);
  const activeLayerId = useMapartStore((s) => s.activeLayerId);
  const autoWidth = useMapartStore((s) => s.autoWidth);
  const autoHeight = useMapartStore((s) => s.autoHeight);
  const autoColorGroupIds = useMapartStore((s) => s.autoColorGroupIds);
  const autoTones = useMapartStore((s) => s.autoTones);
  const mapSizeX = useMapartStore((s) => s.settings.mapSizeX);
  const mapSizeY = useMapartStore((s) => s.settings.mapSizeY);
  const staircaseMode = useMapartStore((s) => s.settings.staircaseMode);
  const hasSourceImage = useMapartStore((s) => s.sourceImage !== null);

  const setActiveLayer = useMapartStore((s) => s.setActiveLayer);
  const createLayer = useMapartStore((s) => s.createLayer);
  const deleteLayer = useMapartStore((s) => s.deleteLayer);
  const toggleLayerVisibility = useMapartStore((s) => s.toggleLayerVisibility);
  const renameLayer = useMapartStore((s) => s.renameLayer);
  const reorderLayer = useMapartStore((s) => s.reorderLayer);
  const moveLayerUp = useMapartStore((s) => s.moveLayerUp);
  const moveLayerDown = useMapartStore((s) => s.moveLayerDown);
  const duplicateLayer = useMapartStore((s) => s.duplicateLayer);
  const mergeLayerDown = useMapartStore((s) => s.mergeLayerDown);

  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draggedLayerId, setDraggedLayerId] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicatorState | null>(null);

  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const editCommittedRef = useRef(false);
  const draggedLayerIdRef = useRef<string | null>(null);

  const mapWidth = mapSizeX * 128;
  const mapHeight = mapSizeY * 128;
  const autoBuffersMatchDimensions =
    autoWidth === mapWidth &&
    autoHeight === mapHeight &&
    autoColorGroupIds.length >= mapWidth * mapHeight;
  const safeAutoColorGroupIds = autoBuffersMatchDimensions ? autoColorGroupIds : EMPTY_INT16;
  const safeAutoTones = autoBuffersMatchDimensions ? autoTones : EMPTY_UINT8;

  // Render top-to-bottom (`layers[layers.length - 1]` on top, `layers[0]` at bottom)
  const visualLayers = useMemo(() => [...layers].reverse(), [layers]);

  const activeStoreIndex = useMemo(
    () => layers.findIndex((layer) => layer.id === activeLayerId),
    [layers, activeLayerId],
  );
  const activeLayer = activeStoreIndex >= 0 ? layers[activeStoreIndex] : null;
  const visibleCount = useMemo(
    () => layers.reduce((acc, layer) => acc + (layer.visible ? 1 : 0), 0),
    [layers],
  );

  // Focus & select inline rename input when entering rename mode
  useEffect(() => {
    if (!editingLayerId) return;
    const input = renameInputRef.current;
    if (input) {
      input.scrollIntoView({ block: 'nearest' });
      input.focus();
      input.select();
    }
  }, [editingLayerId]);

  // Cancel rename cleanly if edited layer disappears (e.g. tab switch or undo)
  useEffect(() => {
    if (editingLayerId && !layers.some((layer) => layer.id === editingLayerId)) {
      setEditingLayerId(null);
    }
  }, [editingLayerId, layers]);

  const beginRename = (layerId: string, currentName: string) => {
    editCommittedRef.current = false;
    setEditingLayerId(layerId);
    setDraftName(currentName);
  };

  const commitRename = (layerId: string) => {
    if (editCommittedRef.current) return;
    editCommittedRef.current = true;
    const nextName = draftName.trim();
    setEditingLayerId(null);
    if (nextName.length > 0) {
      renameLayer(layerId, nextName);
    }
  };

  const cancelRename = () => {
    editCommittedRef.current = true;
    setEditingLayerId(null);
  };

  const resetDragState = () => {
    draggedLayerIdRef.current = null;
    setDraggedLayerId(null);
    setDropIndicator(null);
  };

  const handleRowDragStart = (e: React.DragEvent<HTMLDivElement>, layerId: string) => {
    if (editingLayerId !== null || layers.length <= 1) {
      e.preventDefault();
      return;
    }
    draggedLayerIdRef.current = layerId;
    setDraggedLayerId(layerId);
    setDropIndicator(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(LAYER_DRAG_MIME, layerId);
  };

  const handleRowDragOver = (e: React.DragEvent<HTMLDivElement>, targetVisualIdx: number) => {
    const activeDragId = draggedLayerIdRef.current;
    if (!activeDragId) return;

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    const rect = e.currentTarget.getBoundingClientRect();
    const placement: DropPlacement =
      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';

    const draggedVisualIdx = visualLayers.findIndex((layer) => layer.id === activeDragId);
    const reorder = computeReorderIndices(
      visualLayers.length,
      draggedVisualIdx,
      targetVisualIdx,
      placement,
    );

    if (!reorder) {
      setDropIndicator((prev) => (prev === null ? null : null));
      return;
    }

    setDropIndicator((prev) =>
      prev && prev.visualIndex === targetVisualIdx && prev.placement === placement
        ? prev
        : { visualIndex: targetVisualIdx, placement },
    );
  };

  const handleListDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const activeDragId = draggedLayerIdRef.current;
    if (!activeDragId || visualLayers.length <= 1) return;

    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    const lastVisualIdx = visualLayers.length - 1;
    const draggedVisualIdx = visualLayers.findIndex((layer) => layer.id === activeDragId);
    const reorder = computeReorderIndices(
      visualLayers.length,
      draggedVisualIdx,
      lastVisualIdx,
      'after',
    );

    if (!reorder) {
      setDropIndicator((prev) => (prev === null ? null : null));
      return;
    }

    setDropIndicator((prev) =>
      prev && prev.visualIndex === lastVisualIdx && prev.placement === 'after'
        ? prev
        : { visualIndex: lastVisualIdx, placement: 'after' },
    );
  };

  const handleListDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const activeDragId = draggedLayerIdRef.current;
    if (!activeDragId || visualLayers.length <= 1) return;

    e.preventDefault();
    e.stopPropagation();

    const lastVisualIdx = visualLayers.length - 1;
    const draggedVisualIdx = visualLayers.findIndex((layer) => layer.id === activeDragId);
    const reorder = computeReorderIndices(
      visualLayers.length,
      draggedVisualIdx,
      lastVisualIdx,
      'after',
    );

    resetDragState();

    if (reorder) {
      reorderLayer(reorder.fromStoreIndex, reorder.toStoreIndex);
    }
  };

  const handleRowDrop = (e: React.DragEvent<HTMLDivElement>, targetVisualIdx: number) => {
    const activeDragId = draggedLayerIdRef.current;
    if (!activeDragId) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const placement: DropPlacement =
      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';

    const draggedVisualIdx = visualLayers.findIndex((layer) => layer.id === activeDragId);
    const reorder = computeReorderIndices(
      visualLayers.length,
      draggedVisualIdx,
      targetVisualIdx,
      placement,
    );

    resetDragState();

    if (reorder) {
      reorderLayer(reorder.fromStoreIndex, reorder.toStoreIndex);
    }
  };

  const canMoveUp = activeLayer !== null && activeStoreIndex >= 0 && activeStoreIndex < layers.length - 1;
  const canMoveDown = activeLayer !== null && activeStoreIndex > 0;
  const canMergeDown = activeLayer !== null && activeStoreIndex > 0;
  const canDuplicate = activeLayer !== null;
  const canRename = activeLayer !== null;
  const canDelete = activeLayer !== null && layers.length > 1;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-panel)] text-[var(--text-primary)] select-none">
      {/* Header Bar: Visible Summary + New Layer Button */}
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-medium text-[var(--text-secondary)] tabular-nums truncate">
          {t('layers.countLabel', { visible: visibleCount, total: layers.length })}
        </span>
        <button
          type="button"
          onClick={() => createLayer()}
          className="h-8 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold leading-none shadow-xs shadow-indigo-500/20 transition-colors shrink-0"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span className="leading-none">{t('layers.add')}</span>
        </button>
      </div>

      {/* Scrollable Top-to-Bottom Flat Layer Stack */}
      <div
        role="listbox"
        aria-label={t('layers.title')}
        onDragOver={handleListDragOver}
        onDrop={handleListDrop}
        onDragLeave={(e) => {
          if (e.relatedTarget === null || !e.currentTarget.contains(e.relatedTarget as Node)) {
            setDropIndicator(null);
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto studio-scroll p-3 space-y-1.5"
      >
        {visualLayers.map((layer, visualIdx) => {
          const isActive = layer.id === activeLayerId;
          const isEditing = editingLayerId === layer.id;
          const isDragging = draggedLayerId === layer.id;
          const showTopDropLine =
            dropIndicator?.visualIndex === visualIdx && dropIndicator.placement === 'before';
          const showBottomDropLine =
            dropIndicator?.visualIndex === visualIdx && dropIndicator.placement === 'after';

          const pixelCount = layer.pixels.size;
          const metadataText =
            layer.kind === 'paint'
              ? pixelCount === 0
                ? t('layers.emptyLayer')
                : t('layers.pixelsCount', { count: formatCountNumber(pixelCount, locale) })
              : pixelCount > 0
                ? t('layers.pixelsCount', { count: formatCountNumber(pixelCount, locale) })
                : hasSourceImage
                  ? `${mapWidth}×${mapHeight}`
                  : t('layers.emptyLayer');

          return (
            <div
              key={layer.id}
              role="option"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              draggable={!isEditing && layers.length > 1}
              onDragStart={(e) => handleRowDragStart(e, layer.id)}
              onDragOver={(e) => handleRowDragOver(e, visualIdx)}
              onDrop={(e) => handleRowDrop(e, visualIdx)}
              onDragEnd={resetDragState}
              onClick={() => {
                if (!isEditing && !isActive) {
                  setActiveLayer(layer.id);
                }
              }}
              onKeyDown={(e) => {
                if (isEditing) return;
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveLayer(layer.id);
                } else if (e.key === 'ArrowUp' && visualIdx > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  setActiveLayer(visualLayers[visualIdx - 1].id);
                } else if (e.key === 'ArrowDown' && visualIdx < visualLayers.length - 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  setActiveLayer(visualLayers[visualIdx + 1].id);
                } else if (e.key === 'F2') {
                  e.preventDefault();
                  beginRename(layer.id, layer.name);
                }
              }}
              className={`group relative flex items-center gap-2 px-2 py-2 rounded-xl border transition-all cursor-pointer ${
                isActive
                  ? 'bg-indigo-500/12 border-indigo-500/55 ring-1 ring-indigo-500/20'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]/65'
              } ${isDragging ? 'opacity-45' : ''}`}
            >
              {/* Crisp Drag-and-Drop Insertion Indicator */}
              {showTopDropLine && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-[4px] left-2 right-2 h-[2px] rounded-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.7)]"
                />
              )}
              {showBottomDropLine && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-[4px] left-2 right-2 h-[2px] rounded-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.7)]"
                />
              )}

              {/* Drag Handle */}
              <span
                title={layers.length > 1 ? t('layers.dragHint') : undefined}
                aria-hidden="true"
                className={`inline-flex items-center justify-center shrink-0 transition-colors ${
                  layers.length > 1
                    ? 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)] cursor-grab active:cursor-grabbing'
                    : 'text-[var(--text-muted)]/35 cursor-default'
                }`}
              >
                <GripVertical className="h-4 w-4 shrink-0" />
              </span>

              {/* Visibility Toggle */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLayerVisibility(layer.id);
                }}
                aria-label={layer.visible ? t('layers.hide') : t('layers.show')}
                aria-pressed={layer.visible}
                title={layer.visible ? t('layers.hide') : t('layers.show')}
                className={`h-7 w-7 rounded-lg inline-flex items-center justify-center transition-colors shrink-0 ${
                  layer.visible
                    ? 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                    : 'text-amber-600 dark:text-amber-400 bg-amber-500/12 hover:bg-amber-500/20'
                }`}
              >
                {layer.visible ? (
                  <Eye className="h-4 w-4 shrink-0" />
                ) : (
                  <EyeOff className="h-4 w-4 shrink-0" />
                )}
              </button>

              {/* Live 32x32 Thumbnail + Name/Meta (dimmed when hidden) */}
              <div
                className={`flex items-center gap-2.5 flex-1 min-w-0 transition-opacity ${
                  layer.visible ? '' : 'opacity-55'
                }`}
              >
                <LayerThumbnail
                  layer={layer}
                  mapWidth={mapWidth}
                  mapHeight={mapHeight}
                  autoColorGroupIds={layer.kind === 'auto' ? safeAutoColorGroupIds : EMPTY_INT16}
                  autoTones={layer.kind === 'auto' ? safeAutoTones : EMPTY_UINT8}
                  staircaseMode={staircaseMode}
                />

                <div className="flex-1 min-w-0">
                  {isEditing ? (
                    <input
                      ref={renameInputRef}
                      type="text"
                      value={draftName}
                      maxLength={60}
                      aria-label={t('layers.rename')}
                      onChange={(e) => setDraftName(e.target.value)}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onBlur={() => commitRename(layer.id)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitRename(layer.id);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelRename();
                        }
                      }}
                      className="w-full h-6 px-1.5 rounded-md bg-[var(--bg-subtle)] border border-indigo-500/70 text-[13px] font-medium text-[var(--text-primary)] focus:outline-none"
                    />
                  ) : (
                    <div
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        beginRename(layer.id, layer.name);
                      }}
                      title={`${layer.name} — ${t('layers.renameHint')}`}
                      className="text-[13px] font-medium leading-tight truncate text-[var(--text-primary)]"
                    >
                      {layer.name}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 mt-1 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none shrink-0 ${
                        layer.kind === 'auto'
                          ? 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300'
                          : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      {layer.kind === 'auto' ? (
                        <ImageIcon className="h-2.5 w-2.5 shrink-0" />
                      ) : (
                        <Paintbrush className="h-2.5 w-2.5 shrink-0" />
                      )}
                      <span>
                        {layer.kind === 'auto' ? t('layers.badgeAuto') : t('layers.badgePaint')}
                      </span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] leading-none truncate">
                      {metadataText}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer Action Toolbar for the Active Layer */}
      <div className="shrink-0 px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canMoveUp}
            onClick={() => {
              if (activeLayer) moveLayerUp(activeLayer.id);
            }}
            title={t('layers.moveUp')}
            aria-label={t('layers.moveUp')}
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <ArrowUp className="h-4 w-4 shrink-0" />
          </button>

          <button
            type="button"
            disabled={!canMoveDown}
            onClick={() => {
              if (activeLayer) moveLayerDown(activeLayer.id);
            }}
            title={t('layers.moveDown')}
            aria-label={t('layers.moveDown')}
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <ArrowDown className="h-4 w-4 shrink-0" />
          </button>

          <button
            type="button"
            disabled={!canDuplicate}
            onClick={() => {
              if (activeLayer) duplicateLayer(activeLayer.id);
            }}
            title={t('layers.duplicate')}
            aria-label={t('layers.duplicate')}
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Copy className="h-4 w-4 shrink-0" />
          </button>

          <span
            title={canMergeDown ? t('layers.mergeDown') : t('layers.mergeDownDisabled')}
            className="inline-flex"
          >
            <button
              type="button"
              disabled={!canMergeDown}
              onClick={() => {
                if (activeLayer) mergeLayerDown(activeLayer.id);
              }}
              aria-label={t('layers.mergeDown')}
              className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
            >
              <ArrowDownToLine className="h-4 w-4 shrink-0" />
            </button>
          </span>

          <button
            type="button"
            disabled={!canRename}
            onClick={() => {
              if (activeLayer) beginRename(activeLayer.id, activeLayer.name);
            }}
            title={t('layers.rename')}
            aria-label={t('layers.rename')}
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Pencil className="h-4 w-4 shrink-0" />
          </button>
        </div>

        <span
          title={canDelete ? t('layers.delete') : t('layers.deleteDisabledLast')}
          className="inline-flex"
        >
          <button
            type="button"
            disabled={!canDelete}
            onClick={() => {
              if (activeLayer) deleteLayer(activeLayer.id);
            }}
            aria-label={t('layers.delete')}
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-rose-500/15 border border-[var(--border-subtle)] hover:border-rose-500/35 text-[var(--text-secondary)] hover:text-rose-600 dark:hover:text-rose-400 disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
          </button>
        </span>
      </div>
    </div>
  );
};
