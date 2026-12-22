import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  Crop,
  Download,
  FolderArchive,
  FolderOpen,
  Moon,
  RotateCcw,
  Save,
  Sun,
  Upload,
} from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import { MappsterLogo } from '../common/MappsterLogo';
import { LanguageMenu } from './LanguageMenu';

interface SidebarToggleIconProps {
  side: 'left' | 'right';
  filled: boolean;
  className?: string;
}

const SidebarToggleIcon: React.FC<SidebarToggleIconProps> = ({
  side,
  filled,
  className = 'h-5 w-5 shrink-0',
}) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    {filled &&
      (side === 'left' ? (
        <path
          d="M5.5 3H9V21H5.5A2.5 2.5 0 0 1 3 18.5V5.5A2.5 2.5 0 0 1 5.5 3Z"
          fill="currentColor"
        />
      ) : (
        <path
          d="M15 3H18.5A2.5 2.5 0 0 1 21 5.5V18.5A2.5 2.5 0 0 1 18.5 21H15V3Z"
          fill="currentColor"
        />
      ))}
    <rect
      x="3"
      y="3"
      width="18"
      height="18"
      rx="2.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
    />
    <line
      x1={side === 'left' ? 9 : 15}
      y1="3"
      x2={side === 'left' ? 9 : 15}
      y2="21"
      stroke="currentColor"
      strokeWidth="1.9"
    />
  </svg>
);

interface TopBarProps {
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onOpenImagePicker: () => void;
  onOpenProject: () => void;
  onSaveActiveProject: () => void;
  onSaveAllProjects: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  leftOpen,
  rightOpen,
  onToggleLeft,
  onToggleRight,
  onOpenImagePicker,
  onOpenProject,
  onSaveActiveProject,
  onSaveAllProjects,
}) => {
  const { t } = useTranslation();

  const mapSizeX = useMapartStore((s) => s.settings.mapSizeX);
  const mapSizeY = useMapartStore((s) => s.settings.mapSizeY);
  const isRendering = useMapartStore((s) => s.isRendering);
  const renderProgress = useMapartStore((s) => s.renderProgress);
  const lastRenderMs = useMapartStore((s) => s.lastRenderMs);
  const manualEditCount = useMapartStore((s) => s.manualEditCount);
  const tabsCount = useMapartStore((s) => s.tabs.length);
  const theme = useMapartStore((s) => s.theme);

  const setTheme = useMapartStore((s) => s.setTheme);
  const resetManualOverrides = useMapartStore((s) => s.resetManualOverrides);
  const setCropperModalOpen = useMapartStore((s) => s.setCropperModalOpen);
  const setExportModalOpen = useMapartStore((s) => s.setExportModalOpen);

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const projectMenuRef = useRef<HTMLDivElement | null>(null);
  const projectTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!projectMenuOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (projectMenuRef.current?.contains(target)) {
        return;
      }
      setProjectMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setProjectMenuOpen(false);
        projectTriggerRef.current?.focus();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [projectMenuOpen]);

  const mapW = mapSizeX * 128;
  const mapH = mapSizeY * 128;
  const percent = Math.max(0, Math.min(100, Math.round(renderProgress * 100)));

  return (
    <header className="relative z-30 min-h-[60px] pt-safe shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border-subtle)] px-3 sm:px-4 py-2 flex items-center justify-between gap-2 select-none">
      {/* Subtle full-width top progress hairline while rendering */}
      {isRendering && (
        <div className="pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] bg-indigo-500/15 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-indigo-500 transition-all duration-150"
            style={{ width: `${Math.max(10, percent)}%` }}
          />
        </div>
      )}

      {/* Left Cluster: Collapse Palette + Brand + Project Menu + Upload + Crop Badge */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleLeft}
          title={t('topBar.togglePalette')}
          aria-label={t('topBar.togglePalette')}
          aria-pressed={leftOpen}
          className={`hidden lg:inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors shrink-0 ${
            leftOpen
              ? 'text-[var(--text-primary)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <SidebarToggleIcon side="left" filled={leftOpen} />
        </button>

        {/* Logo & Name */}
        <div className="inline-flex items-center gap-2.5 pr-1 shrink-0">
          <MappsterLogo size={32} />
          <span className="text-base font-bold tracking-tight leading-none text-[var(--text-primary)]">
            {t('app.name')}
          </span>
        </div>

        <div className="hidden sm:block h-6 w-px bg-[var(--border-subtle)] shrink-0" />

        {/* Project Archive Dropdown Menu */}
        <div ref={projectMenuRef} className="relative shrink-0">
          <button
            ref={projectTriggerRef}
            type="button"
            onClick={() => setProjectMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={projectMenuOpen}
            aria-label={t('project.menu')}
            title={t('project.menuTooltip')}
            className={`h-10 px-3 inline-flex items-center justify-center gap-2 rounded-xl border text-sm font-medium leading-none transition-colors shrink-0 ${
              projectMenuOpen
                ? 'bg-[var(--bg-hover)] border-indigo-500/50 text-[var(--text-primary)]'
                : 'bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FolderArchive className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
            <span className="hidden md:inline leading-none">{t('project.menu')}</span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${projectMenuOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {projectMenuOpen && (
            <div
              role="menu"
              aria-label={t('project.menu')}
              className="absolute left-0 top-full mt-1.5 z-50 min-w-[256px] p-1.5 rounded-xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] flex flex-col gap-0.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProjectMenuOpen(false);
                  onOpenProject();
                }}
                className="w-full h-10 px-3 rounded-lg inline-flex items-center gap-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors text-left"
              >
                <FolderOpen className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
                <span className="truncate">{t('project.open')}</span>
              </button>

              <div className="my-1 h-px bg-[var(--border-subtle)]" />

              <button
                type="button"
                role="menuitem"
                disabled={tabsCount < 1}
                onClick={() => {
                  setProjectMenuOpen(false);
                  onSaveActiveProject();
                }}
                className="w-full h-10 px-3 rounded-lg inline-flex items-center gap-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:pointer-events-none transition-colors text-left"
              >
                <Save className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
                <span className="truncate">{t('project.saveActive')}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={tabsCount < 1}
                onClick={() => {
                  setProjectMenuOpen(false);
                  onSaveAllProjects();
                }}
                className="w-full h-10 px-3 rounded-lg inline-flex items-center gap-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:pointer-events-none transition-colors text-left"
              >
                <Archive className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                <span className="truncate">{t('project.saveAll', { count: tabsCount })}</span>
              </button>
            </div>
          )}
        </div>

        {/* Upload Image Button */}
        <button
          type="button"
          onClick={onOpenImagePicker}
          title={t('topBar.uploadImageTooltip')}
          className="h-10 px-3 sm:px-3.5 inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-sm font-medium leading-none text-[var(--text-primary)] transition-colors shrink-0"
        >
          <Upload className="h-5 w-5 shrink-0 text-indigo-500 dark:text-indigo-400" />
          <span className="hidden sm:inline leading-none">{t('topBar.uploadImage')}</span>
        </button>

        {/* Crop / Size Quick Badge */}
        <button
          type="button"
          onClick={() => setCropperModalOpen(true)}
          title={t('topBar.cropSizeTooltip')}
          className="hidden lg:inline-flex h-10 px-3 items-center justify-center gap-2 rounded-xl bg-[var(--bg-subtle)]/75 hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-mono font-medium leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
        >
          <Crop className="h-5 w-5 shrink-0 text-cyan-600 dark:text-cyan-400" />
          <span className="leading-none tabular-nums">
            {t('topBar.cropSizeBadge', { x: mapSizeX, y: mapSizeY, w: mapW, h: mapH })}
          </span>
        </button>

        {/* Inline Render Status Indicator */}
        {isRendering ? (
          <div className="hidden xl:inline-flex items-center justify-center gap-2 px-3 h-10 rounded-xl bg-indigo-500/12 border border-indigo-500/25 text-xs font-medium leading-none text-indigo-600 dark:text-indigo-300">
            <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse shrink-0" />
            <span className="tabular-nums leading-none">{t('topBar.rendering', { percent })}</span>
          </div>
        ) : (
          lastRenderMs > 0 && (
            <span className="hidden xl:inline-flex items-center h-10 text-xs font-mono leading-none text-[var(--text-muted)] pl-1">
              {t('topBar.renderedIn', { ms: Math.round(lastRenderMs) })}
            </span>
          )
        )}
      </div>

      {/* Right Cluster: Reset Manual Edits + Language + Theme + Export + Collapse Settings */}
      <div className="flex items-center gap-2 shrink-0">
        {manualEditCount > 0 && (
          <button
            type="button"
            onClick={resetManualOverrides}
            title={t('topBar.resetOverridesTooltip', { count: manualEditCount })}
            className="h-10 px-3 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-sm font-medium leading-none transition-colors shrink-0"
          >
            <RotateCcw className="h-5 w-5 shrink-0" />
            <span className="hidden 2xl:inline leading-none">{t('topBar.resetOverrides')}</span>
            <span className="inline-flex items-center justify-center text-xs font-mono tabular-nums leading-none px-1.5 py-0.5 rounded-md bg-amber-500/20">
              {manualEditCount}
            </span>
          </button>
        )}

        {/* Language Dropdown Menu (RU / EN with SVG flags) */}
        <LanguageMenu />

        {/* Theme Toggle (Dark / Light) */}
        <button
          type="button"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          title={theme === 'dark' ? t('topBar.themeLight') : t('topBar.themeDark')}
          aria-label={theme === 'dark' ? t('topBar.themeLight') : t('topBar.themeDark')}
          className="h-10 w-10 inline-flex items-center justify-center rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
        >
          {theme === 'dark' ? (
            <Sun className="h-5 w-5 shrink-0" />
          ) : (
            <Moon className="h-5 w-5 shrink-0" />
          )}
        </button>

        {/* Primary Export Button */}
        <button
          type="button"
          onClick={() => setExportModalOpen(true)}
          title={t('topBar.exportTooltip')}
          className="hidden sm:inline-flex h-10 px-3.5 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white text-sm font-semibold leading-none shadow-sm shadow-indigo-500/25 transition-all shrink-0"
        >
          <Download className="h-5 w-5 shrink-0" />
          <span className="leading-none">{t('topBar.export')}</span>
        </button>

        <button
          type="button"
          onClick={onToggleRight}
          title={t('topBar.toggleSettings')}
          aria-label={t('topBar.toggleSettings')}
          aria-pressed={rightOpen}
          className={`hidden lg:inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors shrink-0 ${
            rightOpen
              ? 'text-[var(--text-primary)] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <SidebarToggleIcon side="right" filled={rightOpen} />
        </button>
      </div>
    </header>
  );
};
