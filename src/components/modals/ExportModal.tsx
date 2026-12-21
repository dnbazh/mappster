import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Box,
  CheckCircle2,
  Download,
  FileBox,
  Layers,
  Loader2,
  X,
} from 'lucide-react';
import { DEFAULT_VERSION, MC_VERSIONS, PALETTE_DATA } from '../../data/paletteLoader';
import { runBackgroundExport, saveExportedFile } from '../../export/exportManager';
import {
  generateLitematicPreviewData,
  LITEMATIC_PREVIEW_SIZE,
  previewInt32ToRgba,
} from '../../export/previewImage';
import { useTranslation } from '../../i18n/useTranslation';
import { buildEffectiveBlocks, useMapartStore } from '../../store/useMapartStore';
import type { ExportLayout } from '../../types/mapart';
import { formatCountNumber } from '../palette/formatCounts';
import { InfoTooltip } from '../settings/InfoTooltip';

function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').trim();
}

export const ExportModal: React.FC = () => {
  const { locale, t } = useTranslation();

  const open = useMapartStore((s) => s.exportModalOpen);
  const setExportModalOpen = useMapartStore((s) => s.setExportModalOpen);
  const settings = useMapartStore((s) => s.settings);
  const sourceImage = useMapartStore((s) => s.sourceImage);
  const resolvedColorGroupIds = useMapartStore((s) => s.resolvedColorGroupIds);
  const resolvedTones = useMapartStore((s) => s.resolvedTones);
  const resolvedRgba = useMapartStore((s) => s.resolvedRgba);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const materialCounts = useMapartStore((s) => s.materialCounts);
  const exportPreferences = useMapartStore((s) => s.exportPreferences);
  const updateExportPreferences = useMapartStore((s) => s.updateExportPreferences);
  const updateSettings = useMapartStore((s) => s.updateSettings);

  const format = exportPreferences.format;
  const layout = exportPreferences.layout;
  const author = exportPreferences.author;
  const [name, setName] = useState('Mappster Mapart');
  const [description, setDescription] = useState('Created with Mappster');

  const [previewSeg, setPreviewSeg] = useState<{ mx: number; mz: number }>({ mx: 0, mz: 0 });
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const mapSizeX = settings.mapSizeX;
  const mapSizeY = settings.mapSizeY;
  const isMultiMap = mapSizeX * mapSizeY > 1;
  const mapWidth = mapSizeX * 128;
  const mapHeight = mapSizeY * 128;

  const activeVersion = useMemo(
    () => MC_VERSIONS.find((v) => v.id === settings.versionId) ?? DEFAULT_VERSION,
    [settings.versionId],
  );

  // Sync defaults when modal opens
  useEffect(() => {
    if (!open) return;
    const baseName = sourceImage?.name ? stripExtension(sourceImage.name) : '';
    setName(baseName || t('export.namePlaceholder'));
    setPreviewSeg({ mx: 0, mz: 0 });
    setStatusMsg(null);
    setProgress(0);
    setStage('');
  }, [open, sourceImage, t]);

  // Clamp selected preview segment when map dims change
  useEffect(() => {
    setPreviewSeg((prev) => ({
      mx: Math.min(prev.mx, Math.max(0, mapSizeX - 1)),
      mz: Math.min(prev.mz, Math.max(0, mapSizeY - 1)),
    }));
  }, [mapSizeX, mapSizeY]);

  // Escape to close (unless exporting)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) {
        setExportModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isExporting, setExportModalOpen]);

  // Render live embedded 140x140 Litematica PreviewImageData onto canvas
  useEffect(() => {
    if (!open || format !== 'litematic') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const highlight =
      isMultiMap && layout === 'split_zip'
        ? {
            mapSizeX,
            mapSizeY,
            segX: previewSeg.mx,
            segY: previewSeg.mz,
          }
        : undefined;

    const argb = generateLitematicPreviewData(resolvedRgba, mapWidth, mapHeight, highlight);
    const rgba = previewInt32ToRgba(argb, LITEMATIC_PREVIEW_SIZE);
    const copy = new Uint8ClampedArray(rgba.length);
    copy.set(rgba);
    const imgData = new ImageData(copy, LITEMATIC_PREVIEW_SIZE, LITEMATIC_PREVIEW_SIZE);
    ctx.putImageData(imgData, 0, 0);
  }, [open, format, layout, isMultiMap, mapSizeX, mapSizeY, previewSeg, resolvedRgba, mapWidth, mapHeight]);

  if (!open) return null;

  const isEmptyCanvas = materialCounts.totalBlocks === 0;
  const totalSegments = mapSizeX * mapSizeY;

  const handleExport = async () => {
    if (isExporting || isEmptyCanvas) return;
    setIsExporting(true);
    setStatusMsg(null);
    setProgress(0.05);
    setStage('building');

    try {
      const effectiveLayout: ExportLayout = isMultiMap ? layout : 'single';
      const effectiveBlocks = buildEffectiveBlocks(selectedBlocks, rememberedBlocks);

      const result = await runBackgroundExport(
        {
          options: {
            format,
            layout: effectiveLayout,
            name: name.trim() || 'Mappster Mapart',
            author: author.trim() || 'Mappster',
            description: description.trim(),
          },
          version: activeVersion,
          settings,
          width: mapWidth,
          height: mapHeight,
          colorGroupIds: resolvedColorGroupIds,
          tones: resolvedTones,
          rgba: resolvedRgba,
          selectedBlocks: effectiveBlocks,
          colorGroups: PALETTE_DATA.colorGroups,
        },
        (p, st) => {
          setProgress(p);
          setStage(st);
        },
      );

      const saved = await saveExportedFile(result.filename, result.mimeType, result.data);
      if (saved.saved) {
        setStatusMsg({
          kind: 'ok',
          text: t('export.success', { filename: result.filename }),
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setStatusMsg({ kind: 'err', text: `${t('common.error')}: ${message}` });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t('export.title')}
    >
      <div className="w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-3xl bg-[var(--bg-panel)] text-[var(--text-primary)] sm:rounded-3xl border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden pt-safe pb-safe">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 h-16 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-indigo-500/15 text-indigo-500 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <FileBox className="h-5 w-5 shrink-0" />
            </div>
            <h2 className="text-base sm:text-lg font-semibold truncate">{t('export.title')}</h2>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => setExportModalOpen(false)}
            aria-label={t('common.close')}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors"
          >
            <X className="h-5 w-5 shrink-0" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto studio-scroll p-5 sm:p-6 space-y-5">
          {isEmptyCanvas && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-center gap-2.5 text-sm text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>{t('export.emptyWarning')}</span>
            </div>
          )}

          {/* 1. Format Cards */}
          <div className="space-y-2.5">
            <div className="text-sm font-semibold text-[var(--text-secondary)]">
              {t('export.formatLabel')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => updateExportPreferences({ format: 'litematic' })}
                className={`p-4 rounded-2xl border text-left transition-all space-y-2 ${
                  format === 'litematic'
                    ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-base font-semibold">
                    <Layers className="h-5 w-5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                    {t('export.format.litematic')}
                  </span>
                  <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                    {t('common.recommended')}
                  </span>
                </div>
                <div className="text-xs font-mono text-indigo-500 dark:text-indigo-400">
                  {t('export.format.litematicExt')}
                </div>
                <p className="text-[13px] sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                  {t('export.format.litematicDesc')}
                </p>
              </button>

              <button
                type="button"
                onClick={() => updateExportPreferences({ format: 'nbt' })}
                className={`p-4 rounded-2xl border text-left transition-all space-y-2 ${
                  format === 'nbt'
                    ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-base font-semibold">
                    <Box className="h-5 w-5 shrink-0 text-cyan-500 dark:text-cyan-400" />
                    {t('export.format.nbt')}
                  </span>
                </div>
                <div className="text-xs font-mono text-cyan-600 dark:text-cyan-400">
                  {t('export.format.nbtExt')}
                </div>
                <p className="text-[13px] sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                  {t('export.format.nbtDesc')}
                </p>
              </button>
            </div>
          </div>

          {/* 2. Multi-Map Layout Selector (> 1x1) */}
          {isMultiMap && (
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-[var(--text-secondary)]">
                {t('export.layoutLabel', { x: mapSizeX, y: mapSizeY })}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => updateExportPreferences({ layout: 'single' })}
                  className={`p-3.5 rounded-2xl border text-left transition-all space-y-1.5 ${
                    layout === 'single'
                      ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm sm:text-[15px] font-semibold">
                    <FileBox className="h-5 w-5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                    {t('export.layout.single')}
                  </div>
                  <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    {format === 'litematic'
                      ? t('export.layout.singleDescLitematic', { count: totalSegments })
                      : t('export.layout.singleDescNbt', { x: mapSizeX, y: mapSizeY })}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => updateExportPreferences({ layout: 'split_zip' })}
                  className={`p-3.5 rounded-2xl border text-left transition-all space-y-1.5 ${
                    layout === 'split_zip'
                      ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm sm:text-[15px] font-semibold">
                    <Archive className="h-5 w-5 shrink-0 text-amber-500 dark:text-amber-400" />
                    {t('export.layout.splitZip')}
                  </div>
                  <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    {format === 'litematic'
                      ? t('export.layout.splitZipDescLitematic', { count: totalSegments })
                      : t('export.layout.splitZipDescNbt', { count: totalSegments })}
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* 3. Live Embedded 140x140 Litematica Preview Widget */}
          {format === 'litematic' && (
            <div className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-4 flex flex-col sm:flex-row items-center sm:items-start gap-5">
              <div className="shrink-0 flex flex-col items-center gap-2">
                <canvas
                  ref={previewCanvasRef}
                  width={LITEMATIC_PREVIEW_SIZE}
                  height={LITEMATIC_PREVIEW_SIZE}
                  className="h-[156px] w-[156px] rounded-xl border border-[var(--border-strong)] pixelated shadow-md bg-[#12151d]"
                />
                <span className="text-xs font-mono text-[var(--text-muted)]">
                  {LITEMATIC_PREVIEW_SIZE}×{LITEMATIC_PREVIEW_SIZE} ARGB
                </span>
              </div>

              <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
                <div>
                  <div className="text-sm font-semibold">{t('export.previewTitle')}</div>
                  <p className="text-[13px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                    {isMultiMap && layout === 'split_zip'
                      ? t('export.previewCaptionSegment', {
                          mx: previewSeg.mx,
                          mz: previewSeg.mz,
                        })
                      : t('export.previewCaptionFull')}
                  </p>
                </div>

                {/* Interactive Segment Inspector Grid for Split ZIP Litematica */}
                {isMultiMap && layout === 'split_zip' && (
                  <div className="inline-grid gap-1 p-2 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] max-w-full overflow-x-auto">
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: `repeat(${mapSizeX}, minmax(36px, 1fr))`,
                        gap: '4px',
                      }}
                    >
                      {Array.from({ length: mapSizeY }).map((_, mz) =>
                        Array.from({ length: mapSizeX }).map((__, mx) => {
                          const selected = previewSeg.mx === mx && previewSeg.mz === mz;
                          return (
                            <button
                              key={`${mx}-${mz}`}
                              type="button"
                              onClick={() => setPreviewSeg({ mx, mz })}
                              className={`h-8 px-2 rounded-md font-mono text-xs font-semibold transition-all ${
                                selected
                                  ? 'bg-cyan-500 text-slate-950 shadow-xs'
                                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              {mx},{mz}
                            </button>
                          );
                        }),
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3.5 Minecraft Version Selector */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[var(--text-secondary)]">
                {t('export.versionLabel')}
              </span>
              <InfoTooltip
                title={t('settings.version.label')}
                content={t('settings.version.tooltip')}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {MC_VERSIONS.map((v) => {
                const active = settings.versionId === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateSettings({ versionId: v.id })}
                    className={`h-11 px-3 rounded-xl border flex items-center justify-center gap-2 text-sm leading-none transition-colors ${
                      active
                        ? 'bg-indigo-500/15 border-indigo-500/60 text-indigo-600 dark:text-indigo-300 ring-1 ring-indigo-500/25 font-semibold'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] font-medium'
                    }`}
                  >
                    <span>MC {v.label}</span>
                    <span className="text-xs font-mono opacity-75">DV {v.dataVersion}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Metadata Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="space-y-1.5 block">
              <span className="text-sm font-medium text-[var(--text-secondary)]">
                {t('export.nameLabel')}
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('export.namePlaceholder')}
                className="w-full h-11 px-3.5 rounded-xl text-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-indigo-500/70"
              />
            </label>

            <label className="space-y-1.5 block">
              <span className="text-sm font-medium text-[var(--text-secondary)]">
                {t('export.authorLabel')}
              </span>
              <input
                type="text"
                maxLength={64}
                value={author}
                onChange={(e) => updateExportPreferences({ author: e.target.value })}
                placeholder={t('export.authorPlaceholder')}
                className="w-full h-11 px-3.5 rounded-xl text-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-indigo-500/70"
              />
            </label>

            {format === 'litematic' && (
              <label className="space-y-1.5 block sm:col-span-2">
                <span className="text-sm font-medium text-[var(--text-secondary)]">
                  {t('export.descriptionLabel')}
                </span>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t('export.descriptionPlaceholder')}
                  className="w-full h-11 px-3.5 rounded-xl text-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-indigo-500/70"
                />
              </label>
            )}
          </div>

          {/* Summary Strip */}
          <div className="rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[13px] sm:text-sm text-[var(--text-secondary)]">
            <span className="font-mono">
              {t('export.summaryVersion', {
                version: activeVersion.label,
                dv: activeVersion.dataVersion,
              })}
            </span>
            <span className="font-mono tabular-nums font-medium text-[var(--text-primary)]">
              {t('export.summaryBlocks', {
                total: formatCountNumber(materialCounts.totalBlocks, locale),
                support: formatCountNumber(materialCounts.supportBlocks, locale),
              })}
            </span>
          </div>

          {/* Export Progress Bar */}
          {isExporting && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm text-[var(--text-secondary)]">
                <span>
                  {t('export.progress', {
                    percent: Math.round(progress * 100),
                    stage,
                  })}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-150"
                  style={{ width: `${Math.max(8, Math.round(progress * 100))}%` }}
                />
              </div>
            </div>
          )}

          {/* Status Feedback */}
          {statusMsg && (
            <div
              className={`rounded-xl px-4 py-3 text-sm font-medium flex items-center gap-2.5 ${
                statusMsg.kind === 'ok'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
              }`}
            >
              {statusMsg.kind === 'ok' ? (
                <CheckCircle2 className="h-5 w-5 shrink-0" />
              ) : (
                <AlertTriangle className="h-5 w-5 shrink-0" />
              )}
              <span className="truncate">{statusMsg.text}</span>
            </div>
          )}
        </div>

        {/* Footer CTA */}
        <div className="flex items-center justify-end gap-2.5 px-5 sm:px-6 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 shrink-0">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => setExportModalOpen(false)}
            className="h-11 px-5 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors"
          >
            {t('common.close')}
          </button>
          <button
            type="button"
            disabled={isExporting || isEmptyCanvas}
            onClick={handleExport}
            className="h-11 px-6 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-45 disabled:pointer-events-none text-white shadow-sm shadow-indigo-500/25 transition-all"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
                <span>{t('export.exportingBtn')}</span>
              </>
            ) : (
              <>
                <Download className="h-5 w-5 shrink-0" />
                <span>{t('export.downloadBtn')}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
