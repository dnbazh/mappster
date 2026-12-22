import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileCode2,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import { saveExportedFile } from '../../export/exportManager';
import {
  buildMaterialEntries,
  canvasToPngBlob,
  canvasToPngUint8Array,
  formatMaterialsCsv,
  formatMaterialsMarkdown,
  renderMaterialsCardCanvas,
} from '../../export/materialsExport';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import { useBackdropClose } from './useBackdropClose';

type MaterialsTabId = 'png' | 'markdown' | 'csv';

function sanitizeFilenameBase(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'mappster_materials';
}

export const MaterialsExportModal: React.FC = () => {
  const { locale, t } = useTranslation();

  const open = useMapartStore((s) => s.materialsModalOpen);
  const setOpen = useMapartStore((s) => s.setMaterialsModalOpen);
  const backdropClose = useBackdropClose(() => setOpen(false));
  const materialCounts = useMapartStore((s) => s.materialCounts);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const settings = useMapartStore((s) => s.settings);
  const resolvedRgba = useMapartStore((s) => s.resolvedRgba);
  const theme = useMapartStore((s) => s.theme);
  const tabs = useMapartStore((s) => s.tabs);
  const activeTabId = useMapartStore((s) => s.activeTabId);

  const [activeTab, setActiveTab] = useState<MaterialsTabId>('png');
  const [pngPreviewUrl, setPngPreviewUrl] = useState<string | null>(null);
  const [isRenderingPng, setIsRenderingPng] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const renderedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePreviewUrlRef = useRef<string | null>(null);

  const revokeActivePreviewUrl = () => {
    if (activePreviewUrlRef.current) {
      URL.revokeObjectURL(activePreviewUrlRef.current);
      activePreviewUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (activePreviewUrlRef.current) {
        URL.revokeObjectURL(activePreviewUrlRef.current);
        activePreviewUrlRef.current = null;
      }
    };
  }, []);

  const mapSizeX = settings.mapSizeX;
  const mapSizeY = settings.mapSizeY;
  const mapWidth = mapSizeX * 128;
  const mapHeight = mapSizeY * 128;

  const title = useMemo(() => {
    const active = tabs.find((tab) => tab.id === activeTabId);
    const trimmed = active?.title?.trim() ?? '';
    return trimmed || t('export.namePlaceholder');
  }, [tabs, activeTabId, t]);

  const entries = useMemo(() => {
    if (!open) return [];
    return buildMaterialEntries({
      materialCounts,
      selectedBlocks,
      rememberedBlocks,
      supportBlockId: settings.supportBlockId,
      locale,
    });
  }, [open, materialCounts, selectedBlocks, rememberedBlocks, settings.supportBlockId, locale]);

  const isEmpty = materialCounts.totalBlocks === 0 || entries.length === 0;

  const markdownText = useMemo(() => {
    if (!open || isEmpty) return '';
    return formatMaterialsMarkdown({
      entries,
      title,
      mapSizeX,
      mapSizeY,
      totalBlocks: materialCounts.totalBlocks,
      locale,
    });
  }, [open, isEmpty, entries, title, mapSizeX, mapSizeY, materialCounts.totalBlocks, locale]);

  const csvTextRaw = useMemo(() => {
    if (!open || isEmpty) return '';
    return formatMaterialsCsv({ entries, locale });
  }, [open, isEmpty, entries, locale]);

  const csvPreviewText = useMemo(() => csvTextRaw.replace(/^\uFEFF/, ''), [csvTextRaw]);

  // Reset feedback when opening/closing or switching tabs
  useEffect(() => {
    if (!open) {
      setFeedback(null);
      renderedCanvasRef.current = null;
      return;
    }
    setFeedback(null);
  }, [open, activeTab]);

  // Auto-dismiss success feedback
  useEffect(() => {
    if (!feedback || feedback.kind !== 'ok') return;
    const timer = window.setTimeout(() => setFeedback(null), 2600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, setOpen]);

  // Render PNG card live preview with stale-async guard & leak-free blob URL lifecycle
  useEffect(() => {
    if (!open || activeTab !== 'png' || isEmpty) {
      renderedCanvasRef.current = null;
      revokeActivePreviewUrl();
      setPngPreviewUrl(null);
      setIsRenderingPng(false);
      return;
    }

    let cancelled = false;
    setIsRenderingPng(true);

    void (async () => {
      try {
        const canvas = await renderMaterialsCardCanvas({
          entries,
          title,
          mapSizeX,
          mapSizeY,
          totalBlocks: materialCounts.totalBlocks,
          resolvedRgba,
          width: mapWidth,
          height: mapHeight,
          locale,
          theme,
        });
        if (cancelled) return;
        const blob = await canvasToPngBlob(canvas);
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(blob);
        renderedCanvasRef.current = canvas;
        revokeActivePreviewUrl();
        activePreviewUrlRef.current = nextUrl;
        setPngPreviewUrl(nextUrl);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setFeedback({ kind: 'err', text: `${t('common.error')}: ${msg}` });
      } finally {
        if (!cancelled) {
          setIsRenderingPng(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    activeTab,
    isEmpty,
    entries,
    title,
    mapSizeX,
    mapSizeY,
    materialCounts.totalBlocks,
    resolvedRgba,
    mapWidth,
    mapHeight,
    locale,
    theme,
    t,
  ]);

  if (!open) return null;

  const ensureCardCanvas = async (): Promise<HTMLCanvasElement> => {
    if (renderedCanvasRef.current) {
      return renderedCanvasRef.current;
    }
    const canvas = await renderMaterialsCardCanvas({
      entries,
      title,
      mapSizeX,
      mapSizeY,
      totalBlocks: materialCounts.totalBlocks,
      resolvedRgba,
      width: mapWidth,
      height: mapHeight,
      locale,
      theme,
    });
    renderedCanvasRef.current = canvas;
    return canvas;
  };

  const handleCopyPng = async () => {
    if (isEmpty || isBusy) return;
    setIsBusy(true);
    setFeedback(null);
    try {
      const canvas = await ensureCardCanvas();
      const blob = await canvasToPngBlob(canvas);
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard?.write ||
        typeof ClipboardItem === 'undefined'
      ) {
        throw new Error('ClipboardItem API unavailable');
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setFeedback({ kind: 'ok', text: t('materials.copied') });
    } catch {
      setFeedback({ kind: 'err', text: t('materials.copyFailed') });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadPng = async () => {
    if (isEmpty || isBusy) return;
    setIsBusy(true);
    setFeedback(null);
    try {
      const canvas = await ensureCardCanvas();
      const bytes = await canvasToPngUint8Array(canvas);
      const filename = `${sanitizeFilenameBase(title)}_materials.png`;
      const res = await saveExportedFile(filename, 'image/png', bytes);
      if (res.saved) {
        setFeedback({ kind: 'ok', text: t('export.success', { filename }) });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'err', text: `${t('common.error')}: ${msg}` });
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyText = async (text: string) => {
    if (isEmpty || isBusy) return;
    setIsBusy(true);
    setFeedback(null);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard writeText unavailable');
      }
      await navigator.clipboard.writeText(text);
      setFeedback({ kind: 'ok', text: t('materials.copied') });
    } catch {
      setFeedback({ kind: 'err', text: t('materials.copyFailed') });
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadText = async (content: string, ext: 'md' | 'csv', mimeType: string) => {
    if (isEmpty || isBusy) return;
    setIsBusy(true);
    setFeedback(null);
    try {
      const bytes = new TextEncoder().encode(content);
      const filename = `${sanitizeFilenameBase(title)}_materials.${ext}`;
      const res = await saveExportedFile(filename, mimeType, bytes);
      if (res.saved) {
        setFeedback({ kind: 'ok', text: t('export.success', { filename }) });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'err', text: `${t('common.error')}: ${msg}` });
    } finally {
      setIsBusy(false);
    }
  };

  const tabItems: Array<{
    id: MaterialsTabId;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'png',
      label: t('materials.tab.png'),
      icon: <ImageIcon className="h-4 w-4 shrink-0" />,
    },
    {
      id: 'markdown',
      label: t('materials.tab.markdown'),
      icon: <FileCode2 className="h-4 w-4 shrink-0" />,
    },
    {
      id: 'csv',
      label: t('materials.tab.csv'),
      icon: <FileSpreadsheet className="h-4 w-4 shrink-0" />,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('materials.title')}
      {...backdropClose}
      className="fixed inset-0 z-50 flex items-center justify-center sm:p-4 bg-black/65 backdrop-blur-xs select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-3xl bg-[var(--bg-panel)] text-[var(--text-primary)] sm:rounded-3xl border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden pt-safe pb-safe"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 h-16 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-indigo-500/15 text-indigo-500 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <ClipboardList className="h-5 w-5 shrink-0" />
            </div>
            <h2 className="text-base sm:text-lg font-semibold truncate">{t('materials.title')}</h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t('common.close')}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            <X className="h-5 w-5 shrink-0" />
          </button>
        </div>

        {/* Format Tabs */}
        <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 shrink-0">
          <div
            role="tablist"
            aria-label={t('materials.title')}
            className="inline-flex w-full sm:w-auto rounded-xl bg-[var(--bg-subtle)] p-1 border border-[var(--border-subtle)] gap-1"
          >
            {tabItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex-1 sm:flex-none h-9 px-3.5 inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/60'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Main Content Preview */}
        <div className="flex-1 min-h-0 overflow-y-auto studio-scroll p-5 sm:p-6 space-y-4">
          {isEmpty ? (
            <div className="py-14 px-6 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex flex-col items-center justify-center text-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-[var(--bg-subtle)] text-[var(--text-muted)] flex items-center justify-center">
                <ClipboardList className="h-6 w-6 shrink-0" />
              </div>
              <p className="text-sm font-medium text-[var(--text-secondary)]">
                {t('materials.empty')}
              </p>
            </div>
          ) : activeTab === 'png' ? (
            <div className="rounded-2xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] p-4 flex items-center justify-center min-h-[280px]">
              {isRenderingPng && !pngPreviewUrl ? (
                <div className="py-16 flex flex-col items-center gap-2.5 text-[var(--text-muted)]">
                  <Loader2 className="h-7 w-7 animate-spin text-indigo-500" />
                </div>
              ) : pngPreviewUrl ? (
                <div className="relative flex items-center justify-center w-full">
                  <img
                    src={pngPreviewUrl}
                    alt={title}
                    className={`max-w-full h-auto max-h-[54vh] rounded-xl shadow-xl border border-white/10 transition-opacity ${
                      isRenderingPng ? 'opacity-65' : 'opacity-100'
                    }`}
                  />
                  {isRenderingPng && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Loader2 className="h-7 w-7 animate-spin text-white drop-shadow" />
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden">
              <pre className="p-4 text-xs sm:text-[13px] font-mono leading-relaxed text-[var(--text-primary)] overflow-x-auto max-h-[52vh] studio-scroll select-text whitespace-pre">
                {activeTab === 'markdown' ? markdownText : csvPreviewText}
              </pre>
            </div>
          )}

          {/* Feedback banner */}
          {feedback && (
            <div
              role="status"
              className={`rounded-xl px-4 py-3 text-sm font-medium flex items-center gap-2.5 ${
                feedback.kind === 'ok'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
              }`}
            >
              {feedback.kind === 'ok' ? (
                <CheckCircle2 className="h-5 w-5 shrink-0" />
              ) : (
                <AlertTriangle className="h-5 w-5 shrink-0" />
              )}
              <span className="break-words [overflow-wrap:anywhere]">{feedback.text}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 px-5 sm:px-6 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 shrink-0">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="h-11 px-4 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            {t('common.close')}
          </button>

          {activeTab === 'png' && (
            <>
              <button
                type="button"
                disabled={isEmpty || isBusy || isRenderingPng}
                onClick={() => void handleCopyPng()}
                className="h-11 px-4 inline-flex items-center gap-2 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>{t('materials.copyPng')}</span>
              </button>
              <button
                type="button"
                disabled={isEmpty || isBusy || isRenderingPng}
                onClick={() => void handleDownloadPng()}
                className="h-11 px-5 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-45 disabled:pointer-events-none text-white shadow-sm shadow-indigo-500/25 transition-all cursor-pointer"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>{t('materials.downloadPng')}</span>
              </button>
            </>
          )}

          {activeTab === 'markdown' && (
            <>
              <button
                type="button"
                disabled={isEmpty || isBusy}
                onClick={() => void handleCopyText(markdownText)}
                className="h-11 px-4 inline-flex items-center gap-2 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>{t('materials.copyText')}</span>
              </button>
              <button
                type="button"
                disabled={isEmpty || isBusy}
                onClick={() =>
                  void handleDownloadText(markdownText, 'md', 'text/markdown;charset=utf-8')
                }
                className="h-11 px-5 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-45 disabled:pointer-events-none text-white shadow-sm shadow-indigo-500/25 transition-all cursor-pointer"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>{t('materials.downloadMd')}</span>
              </button>
            </>
          )}

          {activeTab === 'csv' && (
            <>
              <button
                type="button"
                disabled={isEmpty || isBusy}
                onClick={() => void handleCopyText(csvPreviewText)}
                className="h-11 px-4 inline-flex items-center gap-2 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>{t('materials.copyText')}</span>
              </button>
              <button
                type="button"
                disabled={isEmpty || isBusy}
                onClick={() =>
                  void handleDownloadText(csvTextRaw, 'csv', 'text/csv;charset=utf-8')
                }
                className="h-11 px-5 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 disabled:opacity-45 disabled:pointer-events-none text-white shadow-sm shadow-indigo-500/25 transition-all cursor-pointer"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>{t('materials.downloadCsv')}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
