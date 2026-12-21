import React from 'react';
import { AlertTriangle, Paintbrush, Upload, X } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { MappsterLogo } from '../common/MappsterLogo';

interface StartupModalProps {
  open: boolean;
  isDraggingFile: boolean;
  error: string | null;
  onDismissError: () => void;
  onOpenImagePicker: () => void;
  onStartBlankCanvas: () => void;
}

export const StartupModal: React.FC<StartupModalProps> = ({
  open,
  isDraggingFile,
  error,
  onDismissError,
  onOpenImagePicker,
  onStartBlankCanvas,
}) => {
  const { t } = useTranslation();

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="startup-modal-title"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[55] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs select-none"
    >
      <div
        className={`bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded-3xl shadow-2xl p-7 sm:p-8 max-w-lg w-full text-center space-y-5 transition-opacity ${
          isDraggingFile ? 'opacity-20' : 'opacity-100'
        }`}
      >
        <div className="flex justify-center">
          <MappsterLogo size={64} />
        </div>
        <div className="space-y-2">
          <h2
            id="startup-modal-title"
            className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]"
          >
            {t('canvas.emptyTitle')}
          </h2>
          <p className="text-sm sm:text-[15px] text-[var(--text-secondary)] leading-relaxed">
            {t('canvas.emptySubtitle')}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-rose-600 dark:text-rose-300 text-sm flex items-start justify-between gap-2 text-left"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="break-words [overflow-wrap:anywhere]">
                {t('common.error')}: {error}
              </span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              aria-label={t('common.close')}
              className="h-6 w-6 inline-flex items-center justify-center rounded-md hover:bg-rose-500/20 transition-colors shrink-0 cursor-pointer"
            >
              <X className="h-3.5 w-3.5 shrink-0" />
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch gap-3 pt-1">
          <button
            type="button"
            autoFocus
            onClick={onOpenImagePicker}
            className="flex-1 min-h-[48px] px-5 py-2.5 inline-flex items-center justify-center gap-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm sm:text-[15px] font-semibold shadow-sm shadow-indigo-500/25 transition-colors cursor-pointer"
          >
            <Upload className="h-5 w-5 shrink-0" />
            <span>{t('canvas.emptyUploadBtn')}</span>
          </button>
          <button
            type="button"
            onClick={onStartBlankCanvas}
            className="flex-1 min-h-[48px] px-5 py-2.5 inline-flex items-center justify-center gap-2.5 rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-sm sm:text-[15px] font-semibold transition-colors cursor-pointer"
          >
            <Paintbrush className="h-5 w-5 shrink-0 text-indigo-500 dark:text-indigo-400" />
            <span>{t('canvas.emptyDrawBtn')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
