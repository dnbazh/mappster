import React, { useEffect } from 'react';
import { AlertTriangle, FilePlus2, RefreshCw, Upload, X } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { formatCountNumber } from '../palette/formatCounts';
import { useBackdropClose } from './useBackdropClose';

export type PendingImageReplace = { kind: 'picker' } | { kind: 'drop'; file: File };

export interface ConfirmReplaceImageModalProps {
  pending: PendingImageReplace | null;
  hasCurrentImage: boolean;
  currentImageName: string | null;
  overridesCount: number;
  layersCount?: number;
  onOpenInNewTab: () => void;
  onReplaceCurrent: () => void;
  onCancel: () => void;
}

export const ConfirmReplaceImageModal: React.FC<ConfirmReplaceImageModalProps> = ({
  pending,
  hasCurrentImage,
  currentImageName,
  overridesCount,
  layersCount = 1,
  onOpenInNewTab,
  onReplaceCurrent,
  onCancel,
}) => {
  const { locale, t } = useTranslation();
  const backdropClose = useBackdropClose(onCancel);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pending, onCancel]);

  if (!pending) return null;

  const formattedOverrides = formatCountNumber(overridesCount, locale);
  const safeImageName = currentImageName?.trim() || 'image';
  const description = hasCurrentImage
    ? overridesCount > 0
      ? t('replaceImage.descWithImageAndEdits', {
          name: safeImageName,
          count: formattedOverrides,
        })
      : t('replaceImage.descWithImage', { name: safeImageName })
    : overridesCount === 0 && layersCount > 1
      ? t('replaceImage.descWithLayersOnly', {
          layers: formatCountNumber(layersCount, locale),
        })
      : t('replaceImage.descWithEditsOnly', { count: formattedOverrides });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-image-modal-title"
      {...backdropClose}
      className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[var(--bg-panel)] text-[var(--text-primary)] rounded-3xl border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 h-16 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="h-5 w-5 shrink-0" />
            </div>
            <h2
              id="replace-image-modal-title"
              className="text-base sm:text-lg font-semibold truncate"
            >
              {t('replaceImage.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t('common.close')}
            className="h-10 w-10 inline-flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors shrink-0 cursor-pointer"
          >
            <X className="h-5 w-5 shrink-0" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 sm:px-6 py-5 space-y-3.5">
          <p className="text-sm text-[var(--text-secondary)] leading-relaxed break-words [overflow-wrap:anywhere]">
            {description}
          </p>

          {pending.kind === 'drop' && (
            <div className="rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[var(--text-primary)]">
              <Upload className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
              <span className="truncate">
                {t('replaceImage.droppedFile', { name: pending.file.name })}
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 px-5 sm:px-6 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60">
          <button
            type="button"
            onClick={onCancel}
            className="h-11 px-4 rounded-xl text-sm font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={onReplaceCurrent}
            className="h-11 px-4 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/35 text-amber-700 dark:text-amber-300 transition-colors cursor-pointer"
          >
            <RefreshCw className="h-4 w-4 shrink-0" />
            <span>{t('replaceImage.replaceCurrent')}</span>
          </button>
          <button
            type="button"
            autoFocus
            onClick={onOpenInNewTab}
            className="h-11 px-4 inline-flex items-center gap-2 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-500/25 transition-colors cursor-pointer"
          >
            <FilePlus2 className="h-4 w-4 shrink-0" />
            <span>{t('replaceImage.openInNewTab')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
