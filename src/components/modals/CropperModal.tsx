import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crop as CropIcon,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { BLOCK_BY_ID, COLOR_GROUP_BY_ID, MC_VERSIONS, PALETTE_DATA } from '../../data/paletteLoader';
import { getAllowedTonesForStaircase } from '../../engine/colorSpace';
import { computeCropRect } from '../../engine/preprocessing';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import type {
  BackgroundFillConfig,
  CropConfig,
  CropMode,
  ToneKey,
} from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { NumberStepperInput } from '../common/NumberStepperInput';
import { formatCountNumber, rgbToCss } from '../palette/formatCounts';
import { InfoTooltip } from '../settings/InfoTooltip';
import { useBackdropClose } from './useBackdropClose';

const CROP_MODES: readonly CropMode[] = ['FIT', 'FILL', 'STRETCH', 'MANUAL'];
const TONE_KEYS: readonly ToneKey[] = ['dark', 'normal', 'light'];

function clampFloat(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const CropperModal: React.FC = () => {
  const { locale, t } = useTranslation();

  const open = useMapartStore((s) => s.cropperModalOpen);
  const settings = useMapartStore((s) => s.settings);
  const sourceImage = useMapartStore((s) => s.sourceImage);
  const manualEditCount = useMapartStore((s) => s.manualEditCount);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const setCropperModalOpen = useMapartStore((s) => s.setCropperModalOpen);
  const applyCropperConfig = useMapartStore((s) => s.applyCropperConfig);

  const [mapSizeX, setMapSizeX] = useState(settings.mapSizeX);
  const [mapSizeY, setMapSizeY] = useState(settings.mapSizeY);
  const [versionId, setVersionId] = useState(settings.versionId);
  const [crop, setCrop] = useState<CropConfig>(settings.crop);
  const [bgFill, setBgFill] = useState<BackgroundFillConfig>(settings.backgroundFill);
  const [clearOverrides, setClearOverrides] = useState(false);
  const [bgSearch, setBgSearch] = useState('');
  const [resizeConfirmOpen, setResizeConfirmOpen] = useState(false);
  const resizeConfirmBackdropClose = useBackdropClose(() => setResizeConfirmOpen(false));

  // Re-initialize draft when modal opens
  useEffect(() => {
    if (!open) {
      setResizeConfirmOpen(false);
      return;
    }
    setMapSizeX(settings.mapSizeX);
    setMapSizeY(settings.mapSizeY);
    setVersionId(settings.versionId);
    setCrop({ ...settings.crop });
    setBgFill(
      settings.backgroundFill.kind === 'palette'
        ? { ...settings.backgroundFill }
        : { kind: 'transparent' },
    );
    setClearOverrides(false);
    setBgSearch('');
    setResizeConfirmOpen(false);
  }, [
    open,
    settings.mapSizeX,
    settings.mapSizeY,
    settings.versionId,
    settings.crop,
    settings.backgroundFill,
  ]);

  // Close nested confirmation overlay first on Escape, otherwise close CropperModal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (resizeConfirmOpen) {
          setResizeConfirmOpen(false);
        } else {
          setCropperModalOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, resizeConfirmOpen, setCropperModalOpen]);

  // Measure preview stage container for exact aspect-locked crop box
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ width: 320, height: 320 });

  useEffect(() => {
    if (!open) return;
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const frameSize = useMemo(() => {
    const pad = 28;
    const availW = Math.max(120, stageSize.width - pad * 2);
    const availH = Math.max(120, stageSize.height - pad * 2);
    const aspect = mapSizeX / mapSizeY;
    let w = availW;
    let h = w / aspect;
    if (h > availH) {
      h = availH;
      w = h * aspect;
    }
    return { width: Math.round(w), height: Math.round(h) };
  }, [stageSize, mapSizeX, mapSizeY]);

  const fillZoom = useMemo(() => {
    if (!sourceImage || sourceImage.width <= 0 || sourceImage.height <= 0) return 1;
    const scaleX = frameSize.width / sourceImage.width;
    const scaleY = frameSize.height / sourceImage.height;
    const minScale = Math.min(scaleX, scaleY);
    const maxScale = Math.max(scaleX, scaleY);
    if (minScale <= 0) return 1;
    return clampFloat(maxScale / minScale, 1, 10);
  }, [sourceImage, frameSize.width, frameSize.height]);

  const maxSliderZoom = useMemo(
    () => Math.min(10, Math.max(5, Math.ceil(fillZoom * 1.5), Math.ceil(crop.zoom))),
    [fillZoom, crop.zoom],
  );

  const effectiveZoom =
    crop.mode === 'MANUAL' ? crop.zoom : crop.mode === 'FILL' ? fillZoom : 1;

  const drawRect = useMemo(() => {
    if (!sourceImage) return null;
    return computeCropRect(
      sourceImage.width,
      sourceImage.height,
      frameSize.width,
      frameSize.height,
      crop,
    );
  }, [sourceImage, frameSize.width, frameSize.height, crop]);

  // Pointer pan & two-finger touch pinch zoom inside cropper stage
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panOriginRef = useRef<{
    x: number;
    y: number;
    zoom: number;
    offsetX: number;
    offsetY: number;
    drawWidth: number;
    drawHeight: number;
  } | null>(null);
  const pinchOriginRef = useRef<{ dist: number; zoom: number } | null>(null);

  // Non-passive wheel zoom inside cropper stage (prevents passive event warning)
  useEffect(() => {
    if (!open) return;
    const el = stageRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!sourceImage) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      setCrop((prev) => {
        const baseZoom =
          prev.mode === 'MANUAL' ? prev.zoom : prev.mode === 'FILL' ? fillZoom : 1;
        return {
          mode: 'MANUAL',
          zoom: clampFloat(baseZoom * Math.exp(-delta * 0.0018), 1, maxSliderZoom),
          offsetX: prev.mode === 'MANUAL' ? prev.offsetX : 0,
          offsetY: prev.mode === 'MANUAL' ? prev.offsetY : 0,
        };
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [open, sourceImage, fillZoom, maxSliderZoom]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sourceImage) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const startZoom =
      crop.mode === 'MANUAL' ? crop.zoom : crop.mode === 'FILL' ? fillZoom : 1;

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      pinchOriginRef.current = {
        dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        zoom: startZoom,
      };
      panOriginRef.current = null;
      return;
    }

    if (pointersRef.current.size === 1 && drawRect) {
      panOriginRef.current = {
        x: e.clientX,
        y: e.clientY,
        zoom: startZoom,
        offsetX: crop.mode === 'MANUAL' ? crop.offsetX : 0,
        offsetY: crop.mode === 'MANUAL' ? crop.offsetY : 0,
        drawWidth: Math.max(1, drawRect.drawWidth),
        drawHeight: Math.max(1, drawRect.drawHeight),
      };
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sourceImage || !pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchOriginRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const curDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const scale = pinchOriginRef.current.dist > 4 ? curDist / pinchOriginRef.current.dist : 1;
      const nextZoom = clampFloat(pinchOriginRef.current.zoom * scale, 1, maxSliderZoom);
      setCrop((prev) => ({
        mode: 'MANUAL',
        zoom: nextZoom,
        offsetX: prev.mode === 'MANUAL' ? prev.offsetX : 0,
        offsetY: prev.mode === 'MANUAL' ? prev.offsetY : 0,
      }));
      return;
    }

    if (pointersRef.current.size === 1 && panOriginRef.current) {
      const orig = panOriginRef.current;
      const dx = e.clientX - orig.x;
      const dy = e.clientY - orig.y;
      const nextOffsetX = clampFloat(orig.offsetX + dx / (orig.drawWidth * 0.5), -1, 1);
      const nextOffsetY = clampFloat(orig.offsetY + dy / (orig.drawHeight * 0.5), -1, 1);
      setCrop({
        mode: 'MANUAL',
        zoom: orig.zoom,
        offsetX: nextOffsetX,
        offsetY: nextOffsetY,
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchOriginRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      panOriginRef.current = null;
    }
  };

  const allowedTones = useMemo(
    () => new Set<ToneKey>(getAllowedTonesForStaircase(settings.staircaseMode)),
    [settings.staircaseMode],
  );
  const defaultAllowedTone: ToneKey = useMemo(
    () => getAllowedTonesForStaircase(settings.staircaseMode)[0] ?? 'normal',
    [settings.staircaseMode],
  );

  const filteredBgGroups = useMemo(() => {
    const q = bgSearch.trim().toLowerCase();
    if (!q) return PALETTE_DATA.colorGroups;
    return PALETTE_DATA.colorGroups.filter(
      (g) =>
        g.nameEn.toLowerCase().includes(q) ||
        g.nameRu.toLowerCase().includes(q) ||
        g.blocks.some(
          (b) =>
            b.nameEn.toLowerCase().includes(q) ||
            b.nameRu.toLowerCase().includes(q) ||
            b.id.toLowerCase().includes(q),
        ),
    );
  }, [bgSearch]);

  const bgPreviewCss = useMemo(() => {
    if (bgFill.kind === 'transparent') return null;
    const grp = COLOR_GROUP_BY_ID.get(bgFill.colorGroupId);
    return grp ? rgbToCss(grp.tones[bgFill.tone]) : null;
  }, [bgFill]);

  if (!open) return null;

  const dimsChanged = mapSizeX !== settings.mapSizeX || mapSizeY !== settings.mapSizeY;
  const totalW = mapSizeX * 128;
  const totalH = mapSizeY * 128;
  const maxBlocks = totalW * totalH;
  const isPaletteBg = bgFill.kind === 'palette';
  const activeBgColorGroupId = isPaletteBg ? bgFill.colorGroupId : null;
  const activeBgTone = isPaletteBg ? bgFill.tone : null;

  const commitCropperConfig = () => {
    setResizeConfirmOpen(false);
    applyCropperConfig({
      mapSizeX,
      mapSizeY,
      crop,
      backgroundFill: bgFill,
      clearOverrides: dimsChanged || clearOverrides,
      versionId,
    });
    setCropperModalOpen(false);
  };

  const handleApply = () => {
    if (dimsChanged && manualEditCount > 0) {
      setResizeConfirmOpen(true);
      return;
    }
    commitCropperConfig();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t('cropper.title')}
    >
      <div className="w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-5xl bg-[var(--bg-panel)] text-[var(--text-primary)] sm:rounded-3xl border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden pt-safe pb-safe">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 h-16 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-indigo-500/15 text-indigo-500 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <CropIcon className="h-5 w-5 shrink-0" />
            </div>
            <h2 className="text-base sm:text-lg font-semibold truncate">{t('cropper.title')}</h2>
          </div>
          <button
            type="button"
            onClick={() => setCropperModalOpen(false)}
            aria-label={t('common.close')}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="h-5 w-5 shrink-0" />
          </button>
        </div>

        {/* Body: Responsive Split (Viewport Left, Controls Right) */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Interactive Crop Viewport */}
          <div className="flex flex-col md:flex-1 min-h-[260px] h-[42vh] md:h-auto bg-[var(--bg-canvas)] border-b md:border-b-0 md:border-r border-[var(--border-subtle)] shrink-0 md:shrink">
            <div
              ref={stageRef}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden touch-none-canvas cursor-grab active:cursor-grabbing"
            >
              {/* Aspect-Locked Target Map Frame */}
              <div
                style={{
                  width: frameSize.width,
                  height: frameSize.height,
                  backgroundColor: bgPreviewCss ?? undefined,
                }}
                className={`relative overflow-hidden shadow-xl ring-2 ring-indigo-500/75 ${
                  bgPreviewCss ? '' : 'checkerboard-bg'
                }`}
              >
                {sourceImage && drawRect ? (
                  <img
                    src={sourceImage.previewUrl}
                    alt={sourceImage.name}
                    draggable={false}
                    style={{
                      position: 'absolute',
                      left: `${drawRect.drawX}px`,
                      top: `${drawRect.drawY}px`,
                      width: `${drawRect.drawWidth}px`,
                      height: `${drawRect.drawHeight}px`,
                      maxWidth: 'none',
                    }}
                    className="pointer-events-none select-none"
                  />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center p-4 text-center">
                    <span className="text-sm text-[var(--text-muted)] bg-[var(--bg-elevated)]/85 px-4 py-2 rounded-xl border border-[var(--border-subtle)]">
                      {t('cropper.noImageHint')}
                    </span>
                  </div>
                )}

                {/* Tile Grid Subdivision Overlay */}
                {(mapSizeX > 1 || mapSizeY > 1) && (
                  <div className="pointer-events-none absolute inset-0">
                    {Array.from({ length: mapSizeX - 1 }).map((_, i) => (
                      <div
                        key={`vx-${i}`}
                        style={{ left: `${((i + 1) / mapSizeX) * 100}%` }}
                        className="absolute top-0 bottom-0 w-px bg-cyan-400/70"
                      />
                    ))}
                    {Array.from({ length: mapSizeY - 1 }).map((_, i) => (
                      <div
                        key={`hy-${i}`}
                        style={{ top: `${((i + 1) / mapSizeY) * 100}%` }}
                        className="absolute left-0 right-0 h-px bg-cyan-400/70"
                      />
                    ))}
                  </div>
                )}
              </div>

              {sourceImage && (
                <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-black/60 text-white/90 text-xs backdrop-blur-xs whitespace-nowrap">
                  {t('cropper.instructions')}
                </div>
              )}
            </div>

            {/* Mode Tabs + Zoom Slider Bar */}
            <div className="p-3.5 sm:p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] space-y-3 shrink-0">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex rounded-xl bg-[var(--bg-subtle)] p-1 border border-[var(--border-subtle)]">
                  {CROP_MODES.map((m) => {
                    const active = crop.mode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() =>
                          setCrop((prev) => {
                            if (m === 'MANUAL') {
                              const startZoom =
                                prev.mode === 'MANUAL'
                                  ? prev.zoom
                                  : prev.mode === 'FILL'
                                    ? fillZoom
                                    : 1;
                              return {
                                mode: 'MANUAL',
                                zoom: startZoom,
                                offsetX: prev.mode === 'MANUAL' ? prev.offsetX : 0,
                                offsetY: prev.mode === 'MANUAL' ? prev.offsetY : 0,
                              };
                            }
                            return { mode: m, zoom: 1, offsetX: 0, offsetY: 0 };
                          })
                        }
                        className={`h-10 px-3 rounded-lg text-sm font-medium transition-colors ${
                          active
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t(`cropper.mode.${m}`)}
                      </button>
                    );
                  })}
                </div>

                {sourceImage && (
                  <button
                    type="button"
                    onClick={() => setCrop({ mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 })}
                    className="h-10 px-3 inline-flex items-center gap-1.5 rounded-lg text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <RotateCcw className="h-4 w-4 shrink-0" />
                    <span>{t('cropper.resetView')}</span>
                  </button>
                )}
              </div>

              {sourceImage && (
                <div className="flex items-center gap-3">
                  <span className="text-sm text-[var(--text-secondary)] shrink-0">
                    {t('cropper.zoom')}
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={maxSliderZoom}
                    step={0.05}
                    value={effectiveZoom}
                    onChange={(e) => {
                      const z = Number.parseFloat(e.target.value);
                      setCrop((prev) => ({
                        mode: 'MANUAL',
                        zoom: z,
                        offsetX: prev.mode === 'MANUAL' ? prev.offsetX : 0,
                        offsetY: prev.mode === 'MANUAL' ? prev.offsetY : 0,
                      }));
                    }}
                    className="flex-1 studio-slider"
                  />
                  <span className="text-sm font-mono tabular-nums w-14 text-right">
                    {effectiveZoom.toFixed(2)}×
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right Scrollable Settings Panel (MC Version + Map Size + Background Fill + Overrides Notice) */}
          <div className="flex-1 md:w-[370px] md:flex-none min-h-0 overflow-y-auto studio-scroll p-4 sm:p-5 space-y-5">
            {/* Minecraft Version Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{t('cropper.versionTitle')}</span>
                <InfoTooltip
                  title={t('settings.version.label')}
                  content={t('settings.version.tooltip')}
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {MC_VERSIONS.map((v) => {
                  const active = versionId === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setVersionId(v.id)}
                      className={`h-12 px-3 rounded-xl border flex flex-col items-center justify-center text-center leading-none gap-1 transition-colors ${
                        active
                          ? 'bg-indigo-500/15 border-indigo-500/60 text-indigo-600 dark:text-indigo-300 ring-1 ring-indigo-500/25'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className="text-sm font-semibold leading-none">MC {v.label}</span>
                      <span className="text-xs font-mono opacity-75 leading-none">
                        DV {v.dataVersion}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Map Size Selector */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold">{t('cropper.mapSize')}</div>
              <div className="grid grid-cols-2 gap-2.5">
                {/* Width X */}
                <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-2.5 space-y-2">
                  <div className="text-xs text-[var(--text-muted)]">
                    {t('cropper.widthMaps')}
                  </div>
                  <NumberStepperInput
                    size="lg"
                    min={1}
                    max={16}
                    value={mapSizeX}
                    onChange={setMapSizeX}
                    ariaLabel={t('cropper.widthMaps')}
                    className="w-full"
                  />
                </div>

                {/* Height Y */}
                <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-2.5 space-y-2">
                  <div className="text-xs text-[var(--text-muted)]">
                    {t('cropper.heightMaps')}
                  </div>
                  <NumberStepperInput
                    size="lg"
                    min={1}
                    max={16}
                    value={mapSizeY}
                    onChange={setMapSizeY}
                    ariaLabel={t('cropper.heightMaps')}
                    className="w-full"
                  />
                </div>
              </div>
              <div className="text-xs font-mono text-[var(--text-secondary)] text-center py-1.5 rounded-lg bg-[var(--bg-subtle)]/60">
                {t('cropper.totalDimensions', {
                  w: totalW,
                  h: totalH,
                  blocks: formatCountNumber(maxBlocks, locale),
                })}
              </div>
            </div>

            {/* Background Fill Selector */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold">{t('cropper.bgFillTitle')}</div>
              <div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setBgFill({ kind: 'transparent' })}
                    className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                      bgFill.kind === 'transparent'
                        ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-5 w-5 rounded checkerboard-sm border border-[var(--border-strong)] shrink-0" />
                      <span className="text-sm font-semibold truncate">
                        {t('cropper.bgTransparent')}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] leading-snug">
                      {t('cropper.bgTransparentDesc')}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (bgFill.kind !== 'palette') {
                        const defaultGroupId = PALETTE_DATA.colorGroups[0]?.id ?? 1;
                        setBgFill({
                          kind: 'palette',
                          colorGroupId: defaultGroupId,
                          tone: defaultAllowedTone,
                        });
                      }
                    }}
                    className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                      bgFill.kind === 'palette'
                        ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-5 w-5 rounded border border-black/20 shrink-0"
                        style={{ backgroundColor: bgPreviewCss ?? '#6366f1' }}
                      />
                      <span className="text-sm font-semibold truncate">
                        {t('cropper.bgPalette')}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] leading-snug">
                      {t('cropper.bgPaletteDesc')}
                    </p>
                  </button>
                </div>

                {/* Smooth Animated Searchable Mini Palette Picker */}
                <div
                  className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                    isPaletteBg
                      ? 'grid-rows-[1fr] opacity-100'
                      : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div
                    className="overflow-hidden min-h-0"
                    inert={!isPaletteBg || undefined}
                  >
                    <div className="pt-2.5">
                      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2.5">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                          <input
                            type="text"
                            value={bgSearch}
                            onChange={(e) => setBgSearch(e.target.value)}
                            placeholder={t('cropper.bgSearchPlaceholder')}
                            className="w-full h-11 pl-9 pr-3 rounded-xl text-sm bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500/70"
                          />
                        </div>
                        <div className="max-h-52 overflow-y-auto studio-scroll space-y-1 pr-0.5">
                          {filteredBgGroups.map((group) => {
                            const blkId =
                              selectedBlocks[group.id] ??
                              rememberedBlocks[group.id] ??
                              group.blocks[0]?.id ??
                              null;
                            const blk = blkId ? BLOCK_BY_ID.get(blkId)?.block ?? null : null;
                            const name = blk
                              ? locale === 'ru'
                                ? blk.nameRu
                                : blk.nameEn
                              : locale === 'ru'
                                ? group.nameRu
                                : group.nameEn;
                            const isGroupSelected = activeBgColorGroupId === group.id;

                            return (
                              <div
                                key={group.id}
                                className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg ${
                                  isGroupSelected ? 'bg-indigo-500/12' : 'hover:bg-[var(--bg-hover)]'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="inline-flex rounded-md overflow-hidden shrink-0">
                                    <BlockSprite block={blk} size={26} className="block rounded-none" />
                                  </span>
                                  <span className="text-sm truncate">{name}</span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {TONE_KEYS.map((tone) => {
                                    const allowed = allowedTones.has(tone);
                                    const selected = isGroupSelected && activeBgTone === tone;
                                    return (
                                      <button
                                        key={tone}
                                        type="button"
                                        disabled={!allowed}
                                        onClick={() =>
                                          setBgFill({
                                            kind: 'palette',
                                            colorGroupId: group.id,
                                            tone,
                                          })
                                        }
                                        title={`${name} • ${t(`palette.tone.${tone}`)}`}
                                        className={`h-6 w-6 rounded-md border transition-transform ${
                                          selected
                                            ? 'ring-2 ring-indigo-500 scale-110 border-white/60'
                                            : allowed
                                              ? 'border-black/20 hover:scale-110'
                                              : 'opacity-20 cursor-not-allowed'
                                        }`}
                                        style={{ backgroundColor: rgbToCss(group.tones[tone]) }}
                                      />
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Pinned Manual Overrides Banner directly above Footer */}
        {manualEditCount > 0 && (
          <div className="px-5 sm:px-6 py-2.5 border-t border-amber-500/30 bg-amber-500/10 shrink-0">
            {dimsChanged ? (
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
                <span>
                  {t('cropper.clearOverridesForced', {
                    count: formatCountNumber(manualEditCount, locale),
                  })}
                </span>
              </div>
            ) : (
              <label className="flex items-center gap-2.5 cursor-pointer text-xs sm:text-sm text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={clearOverrides}
                  onChange={(e) => setClearOverrides(e.target.checked)}
                  className="h-4 w-4 rounded accent-indigo-600 shrink-0"
                />
                <span>
                  {t('cropper.clearOverridesLabel', {
                    count: formatCountNumber(manualEditCount, locale),
                  })}
                </span>
              </label>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 px-5 sm:px-6 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 shrink-0">
          <button
            type="button"
            onClick={() => setCropperModalOpen(false)}
            className="h-11 px-5 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="h-11 px-6 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-500/25 transition-colors cursor-pointer"
          >
            <Check className="h-5 w-5 shrink-0" />
            <span>{t('cropper.apply')}</span>
          </button>
        </div>
      </div>

      {/* Nested Confirmation Overlay when resizing with existing manual pixel overrides */}
      {resizeConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cropper-resize-confirm-title"
          {...resizeConfirmBackdropClose}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs select-none"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[var(--bg-panel)] text-[var(--text-primary)] rounded-3xl border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-5 sm:px-6 h-16 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-5 w-5 shrink-0" />
                </div>
                <h3
                  id="cropper-resize-confirm-title"
                  className="text-base sm:text-lg font-semibold truncate"
                >
                  {t('cropper.resizeConfirmTitle')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setResizeConfirmOpen(false)}
                aria-label={t('common.close')}
                className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0 cursor-pointer"
              >
                <X className="h-5 w-5 shrink-0" />
              </button>
            </div>

            <div className="px-5 sm:px-6 py-5">
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed break-words [overflow-wrap:anywhere]">
                {t('cropper.resizeConfirmDesc', {
                  oldX: settings.mapSizeX,
                  oldY: settings.mapSizeY,
                  newX: mapSizeX,
                  newY: mapSizeY,
                  count: formatCountNumber(manualEditCount, locale),
                })}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 px-5 sm:px-6 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60">
              <button
                type="button"
                onClick={() => setResizeConfirmOpen(false)}
                className="h-11 px-5 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                autoFocus
                onClick={commitCropperConfig}
                className="h-11 px-5 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-amber-600 hover:bg-amber-500 text-white shadow-sm shadow-amber-500/25 transition-colors cursor-pointer"
              >
                <span>{t('cropper.resizeConfirmApply')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
