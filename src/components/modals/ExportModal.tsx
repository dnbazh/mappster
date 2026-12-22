import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileBox,
  Loader2,
  X,
} from 'lucide-react';
import { DEFAULT_VERSION, MC_VERSIONS, PALETTE_DATA } from '../../data/paletteLoader';
import { runBackgroundExport, saveExportedFile } from '../../export/exportManager';
import { useTranslation } from '../../i18n/useTranslation';
import { buildEffectiveBlocks, useMapartStore } from '../../store/useMapartStore';
import type { ExportLayout } from '../../types/mapart';
import { formatCountNumber } from '../palette/formatCounts';
import {
  LitematicaIllustration,
  SingleSheetIllustration,
  SplitSheetsIllustration,
  StructureNbtIllustration,
} from './ExportCardIllustrations';
import { useBackdropClose } from './useBackdropClose';

function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').trim();
}

export const ExportModal: React.FC = () => {
  const { locale, t } = useTranslation();

  const open = useMapartStore((s) => s.exportModalOpen);
  const setExportModalOpen = useMapartStore((s) => s.setExportModalOpen);
  const settings = useMapartStore((s) => s.settings);
  const sourceImage = useMapartStore((s) => s.sourceImage);
  const tabs = useMapartStore((s) => s.tabs);
  const activeTabId = useMapartStore((s) => s.activeTabId);
  const exportDescription = useMapartStore((s) => s.exportDescription);
  const setActiveTabExportDescription = useMapartStore((s) => s.setActiveTabExportDescription);
  const resolvedColorGroupIds = useMapartStore((s) => s.resolvedColorGroupIds);
  const resolvedTones = useMapartStore((s) => s.resolvedTones);
  const resolvedRgba = useMapartStore((s) => s.resolvedRgba);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const materialCounts = useMapartStore((s) => s.materialCounts);
  const exportPreferences = useMapartStore((s) => s.exportPreferences);
  const updateExportPreferences = useMapartStore((s) => s.updateExportPreferences);

  const format = exportPreferences.format;
  const layout = exportPreferences.layout;
  const author = exportPreferences.author;
  const [name, setName] = useState('Mappster Mapart');

  const [isExporting, setIsExporting] = useState(false);
  const backdropClose = useBackdropClose(() => setExportModalOpen(false), !isExporting);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const mapSizeX = settings.mapSizeX;
  const mapSizeY = settings.mapSizeY;
  const isMultiMap = mapSizeX * mapSizeY > 1;
  const mapWidth = mapSizeX * 128;
  const mapHeight = mapSizeY * 128;

  const activeVersion = useMemo(
    () => MC_VERSIONS.find((v) => v.id === settings.versionId) ?? DEFAULT_VERSION,
    [settings.versionId],
  );

  const activeTabTitle = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId)?.title?.trim() ?? '',
    [tabs, activeTabId],
  );

  // Sync defaults when modal opens
  useEffect(() => {
    if (!open) return;
    const fallbackFromSource = sourceImage?.name ? stripExtension(sourceImage.name) : '';
    setName(activeTabTitle || fallbackFromSource || t('export.namePlaceholder'));
    setStatusMsg(null);
    setProgress(0);
    setStage('');
  }, [open, activeTabTitle, sourceImage, t]);

  // Escape to close (unless exporting)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) {
        e.preventDefault();
        e.stopPropagation();
        setExportModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, isExporting, setExportModalOpen]);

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
            description: exportDescription.trim(),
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
      className="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black/65 backdrop-blur-xs select-none"
      role="dialog"
      aria-modal="true"
      aria-label={t('export.title')}
      {...backdropClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-[820px] bg-[var(--bg-panel)] text-[var(--text-primary)] sm:rounded-3xl border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden pt-safe pb-safe"
      >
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
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer"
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

          {/* 1. Format Cards (Horizontal with Large Left Vector SVG Illustrations) */}
          <div className="space-y-2.5">
            <div className="text-sm font-semibold text-[var(--text-secondary)]">
              {t('export.formatLabel')}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Litematica Card */}
              <button
                type="button"
                aria-pressed={format === 'litematic'}
                onClick={() => updateExportPreferences({ format: 'litematic' })}
                className={`relative flex items-center gap-4 p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                  format === 'litematic'
                    ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="absolute top-2.5 right-2.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                  {t('common.recommended')}
                </span>
                <LitematicaIllustration
                  active={format === 'litematic'}
                  className="w-[86px] h-[86px] sm:w-[96px] sm:h-[96px] shrink-0 rounded-xl"
                />
                <div className="flex-1 min-w-0 space-y-1 pt-4">
                  <div className="text-[15px] sm:text-base font-semibold leading-snug text-[var(--text-primary)]">
                    {t('export.format.litematic', { version: activeVersion.litematicVersion })}
                  </div>
                  <div className="text-xs font-mono font-medium text-indigo-500 dark:text-indigo-400">
                    {t('export.format.litematicExt')}
                  </div>
                  <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    {t('export.format.litematicDesc')}
                  </p>
                </div>
              </button>

              {/* Structure NBT Card */}
              <button
                type="button"
                aria-pressed={format === 'nbt'}
                onClick={() => updateExportPreferences({ format: 'nbt' })}
                className={`relative flex items-center gap-4 p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                  format === 'nbt'
                    ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <StructureNbtIllustration
                  active={format === 'nbt'}
                  className="w-[86px] h-[86px] sm:w-[96px] sm:h-[96px] shrink-0 rounded-xl"
                />
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="text-[15px] sm:text-base font-semibold leading-snug text-[var(--text-primary)]">
                    {t('export.format.nbt')}
                  </div>
                  <div className="text-xs font-mono font-medium text-fuchsia-600 dark:text-fuchsia-400">
                    {t('export.format.nbtExt')}
                  </div>
                  <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    {t('export.format.nbtDesc')}
                  </p>
                </div>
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
                {/* Single Sheet Card */}
                <button
                  type="button"
                  aria-pressed={layout === 'single'}
                  onClick={() => updateExportPreferences({ layout: 'single' })}
                  className={`flex items-center gap-4 p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                    layout === 'single'
                      ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <SingleSheetIllustration
                    active={layout === 'single'}
                    className="w-[86px] h-[86px] sm:w-[96px] sm:h-[96px] shrink-0 rounded-xl"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="text-sm sm:text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                      {t('export.layout.single')}
                    </div>
                    <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                      {format === 'litematic'
                        ? t('export.layout.singleDescLitematic', { count: totalSegments })
                        : t('export.layout.singleDescNbt', { x: mapSizeX, y: mapSizeY })}
                    </p>
                  </div>
                </button>

                {/* Split Archive Card */}
                <button
                  type="button"
                  aria-pressed={layout === 'split_zip'}
                  onClick={() => updateExportPreferences({ layout: 'split_zip' })}
                  className={`flex items-center gap-4 p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                    layout === 'split_zip'
                      ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <SplitSheetsIllustration
                    active={layout === 'split_zip'}
                    className="w-[86px] h-[86px] sm:w-[96px] sm:h-[96px] shrink-0 rounded-xl"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="text-sm sm:text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                      {t('export.layout.splitZip')}
                    </div>
                    <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                      {format === 'litematic'
                        ? t('export.layout.splitZipDescLitematic', { count: totalSegments })
                        : t('export.layout.splitZipDescNbt', { count: totalSegments })}
                    </p>
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* 3. Metadata Inputs */}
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
                  value={exportDescription}
                  onChange={(e) => setActiveTabExportDescription(e.target.value)}
                  placeholder={t('export.descriptionPlaceholder')}
                  className="w-full h-11 px-3.5 rounded-xl text-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-indigo-500/70"
                />
              </label>
            )}
          </div>

          {/* Summary Strip */}
          <div className="rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[13px] sm:text-sm text-[var(--text-secondary)]">
            <span className="font-mono">
              {format === 'litematic'
                ? t('export.summaryLitematica', {
                    version: activeVersion.label,
                    litematicVersion: activeVersion.litematicVersion,
                    dv: activeVersion.dataVersion,
                  })
                : t('export.summaryVersion', {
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
            className="h-11 px-5 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 transition-colors cursor-pointer"
          >
            {t('common.close')}
          </button>
          <button
            type="button"
            disabled={isExporting || isEmptyCanvas}
            onClick={() => void handleExport()}
            className="h-11 px-6 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-45 disabled:pointer-events-none text-white shadow-sm shadow-indigo-500/25 transition-all cursor-pointer"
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
