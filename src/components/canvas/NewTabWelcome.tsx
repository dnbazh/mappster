import React from 'react';
import { FolderOpen, Paintbrush, Upload } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { MappsterLogo } from '../common/MappsterLogo';

interface NewTabWelcomeProps {
  onOpenImagePicker: () => void;
  onStartBlankCanvas: () => void;
  onOpenProjectPicker: () => void;
}

export const NewTabWelcome: React.FC<NewTabWelcomeProps> = ({
  onOpenImagePicker,
  onStartBlankCanvas,
  onOpenProjectPicker,
}) => {
  const { t } = useTranslation();

  return (
    <div className="flex-1 min-h-0 overflow-y-auto studio-scroll flex bg-[var(--bg-canvas)] p-4 sm:p-8 select-none">
      <div className="w-full max-w-sm m-auto py-4 text-center space-y-6">
        <div className="flex flex-col items-center gap-3.5">
          <div className="relative">
            <div className="absolute -inset-2 rounded-3xl bg-gradient-to-br from-indigo-500/20 via-cyan-400/15 to-transparent blur-md pointer-events-none" />
            <MappsterLogo size={56} className="relative" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              {t('canvas.emptyTitle')}
            </h1>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              {t('canvas.emptySubtitle')}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onOpenImagePicker}
            className="w-full h-12 px-5 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white text-sm font-semibold shadow-sm shadow-indigo-500/25 transition-all cursor-pointer"
          >
            <Upload className="h-5 w-5 shrink-0" />
            <span>{t('canvas.emptyUploadBtn')}</span>
          </button>

          <button
            type="button"
            onClick={onStartBlankCanvas}
            className="w-full h-11 px-5 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] dark:bg-[var(--bg-subtle)] dark:hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] dark:border-[var(--border-subtle)] text-[var(--text-primary)] text-sm font-medium transition-colors cursor-pointer"
          >
            <Paintbrush className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
            <span>{t('canvas.emptyDrawBtn')}</span>
          </button>

          <button
            type="button"
            onClick={onOpenProjectPicker}
            className="w-full h-11 px-5 inline-flex items-center justify-center gap-2.5 rounded-2xl bg-transparent hover:bg-slate-900/[0.07] dark:hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-sm font-medium transition-colors cursor-pointer"
          >
            <FolderOpen className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
            <span>{t('canvas.emptyOpenProjectBtn')}</span>
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)] pt-1">
          {t('canvas.dropOverlayMulti')}
        </p>
      </div>
    </div>
  );
};
