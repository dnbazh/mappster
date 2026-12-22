import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpDown,
  Blocks,
  Box,
  Check,
  ChevronDown,
  Crop,
  Grid2x2,
  Grid3x3,
  Layers,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ALL_SUPPORT_BLOCK_CANDIDATES,
  BLOCK_BY_ID,
  COLOR_GROUP_BY_ID,
  PALETTE_DATA,
} from '../../data/paletteLoader';
import { DITHER_METHOD_LIST } from '../../engine/dithering';
import { computeHeightmap } from '../../export/staircasing';
import { useTranslation } from '../../i18n/useTranslation';
import {
  buildEffectiveBlocks,
  createDefaultSettings,
  useMapartStore,
} from '../../store/useMapartStore';
import type {
  BackgroundBlendMode,
  SettingsSectionId,
  StaircaseMode,
  SupportBlockMode,
} from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { NumberStepperInput } from '../common/NumberStepperInput';
import { formatCountNumber, rgbToCss } from '../palette/formatCounts';
import { InfoTooltip } from './InfoTooltip';
import {
  BackgroundBlendDiagram,
  BetterColourDiagram,
  DitherPatternPreview,
  StaircaseDiagram,
  SupportBlockDiagram,
} from './SettingIllustrations';

const PRIMARY_STAIRCASE_MODES: readonly StaircaseMode[] = ['OFF', 'CLASSIC', 'VALLEY'];
const EXTRA_STAIRCASE_MODES: readonly StaircaseMode[] = ['FULL_DARK', 'FULL_LIGHT'];
const SUPPORT_MODES: readonly SupportBlockMode[] = [
  'NONE',
  'IMPORTANT',
  'ALL_OPTIMIZED',
  'ALL_DOUBLE_OPTIMIZED',
];
const BG_BLEND_MODES: readonly BackgroundBlendMode[] = ['OFF', 'DITHERED', 'SMOOTH'];

type PreprocessingSliderKey =
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'red'
  | 'green'
  | 'blue';

type SliderCssVars = React.CSSProperties & {
  '--slider-accent'?: string;
  '--slider-accent-hover'?: string;
};

interface PreprocessingSliderItem {
  key: PreprocessingSliderKey;
  label: string;
  val: number;
  dotClass?: string;
  accent?: string;
  accentHover?: string;
}

const clampChannelPercent = (raw: string): number => {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.min(200, parsed));
};

const ToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
}> = ({ checked, onChange, ariaLabel }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
      checked ? 'bg-indigo-600' : 'bg-[var(--bg-subtle)] border border-[var(--border-strong)]'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
        checked ? 'translate-x-[23px]' : 'translate-x-[4px]'
      }`}
    />
  </button>
);

interface CollapsibleIslandProps {
  sectionId: SettingsSectionId;
  title: string;
  icon?: React.ReactNode;
  tooltip?: React.ReactNode;
  collapsedSummary?: string;
  /** Decorative non-interactive badge shown when expanded (click passes through to collapse button) */
  expandedBadge?: string;
  /** Interactive sibling controls in header (e.g. ToggleSwitch, Reset) — NOT nested inside button */
  headerActions?: React.ReactNode;
  collapsed: boolean;
  toggleLabel: string;
  onToggle: (id: SettingsSectionId) => void;
  children: React.ReactNode;
}

const CollapsibleIsland: React.FC<CollapsibleIslandProps> = ({
  sectionId,
  title,
  icon,
  tooltip,
  collapsedSummary,
  expandedBadge,
  headerActions,
  collapsed,
  toggleLabel,
  onToggle,
  children,
}) => {
  return (
    <section className="rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden transition-colors">
      <div className="relative px-3.5 py-3 flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]/45 transition-colors">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={`${toggleLabel}: ${title}`}
            onClick={() => onToggle(sectionId)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer focus:outline-none focus-visible:underline after:content-[''] after:absolute after:inset-0"
          >
            {icon && <span className="shrink-0 inline-flex items-center">{icon}</span>}
            <h3 className="text-sm font-semibold tracking-tight leading-none truncate">{title}</h3>
          </button>
          {tooltip && <span className="relative z-10 inline-flex items-center shrink-0">{tooltip}</span>}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {collapsed && collapsedSummary && (
            <span className="pointer-events-none max-w-[140px] truncate text-xs font-mono leading-none px-2 py-1 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              {collapsedSummary}
            </span>
          )}
          {!collapsed && expandedBadge && (
            <span className="pointer-events-none inline-flex items-center justify-center text-xs font-mono leading-none px-2 py-1 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              {expandedBadge}
            </span>
          )}
          {headerActions && (
            <span className="relative z-10 inline-flex items-center gap-1.5 shrink-0">
              {headerActions}
            </span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`pointer-events-none h-4 w-4 text-[var(--text-muted)] transition-transform duration-200 shrink-0 ${
              collapsed ? '-rotate-90' : 'rotate-0'
            }`}
          />
        </div>
      </div>

      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          collapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
        }`}
      >
        <div className="overflow-hidden min-h-0" inert={collapsed || undefined}>
          <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-[var(--border-subtle)]/60">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
};

interface SupportPopupCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const WORLD_HEIGHT_LIMIT = 384;

export const SettingsSidebar: React.FC = () => {
  const { locale, t } = useTranslation();

  const settings = useMapartStore((s) => s.settings);
  const sourceImage = useMapartStore((s) => s.sourceImage);
  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const resolvedColorGroupIds = useMapartStore((s) => s.resolvedColorGroupIds);
  const resolvedTones = useMapartStore((s) => s.resolvedTones);
  const collapsedSections = useMapartStore((s) => s.collapsedSettingsSections);
  const updateSettings = useMapartStore((s) => s.updateSettings);
  const setCropperModalOpen = useMapartStore((s) => s.setCropperModalOpen);
  const setPreview3dModalOpen = useMapartStore((s) => s.setPreview3dModalOpen);
  const toggleSettingsSection = useMapartStore((s) => s.toggleSettingsSection);
  const modalOpen = useMapartStore(
    (s) =>
      s.cropperModalOpen ||
      s.exportModalOpen ||
      s.materialsModalOpen ||
      s.replaceConfirmModalOpen ||
      s.preview3dModalOpen,
  );

  const [supportSearchOpen, setSupportSearchOpen] = useState(false);
  const [supportQuery, setSupportQuery] = useState('');
  const [supportPopupCoords, setSupportPopupCoords] = useState<SupportPopupCoords | null>(null);

  const supportTriggerRef = useRef<HTMLButtonElement | null>(null);
  const supportPopupRef = useRef<HTMLDivElement | null>(null);
  const supportSearchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSupportBlock = BLOCK_BY_ID.get(settings.supportBlockId)?.block ?? null;

  // Close support dropdown when any modal opens or the Support section collapses
  useEffect(() => {
    if (modalOpen || collapsedSections.support) {
      setSupportSearchOpen(false);
    }
  }, [modalOpen, collapsedSections.support]);

  // Position and reclamp floating Support Block dropdown portal on open / resize / scroll
  useLayoutEffect(() => {
    if (!supportSearchOpen) {
      setSupportPopupCoords(null);
      return;
    }

    const updatePosition = () => {
      const trigger = supportTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setSupportSearchOpen(false);
        return;
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const gap = 6;
      const width = Math.min(rect.width, vw - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
      const spaceBelow = vh - rect.bottom - margin - gap;
      const spaceAbove = rect.top - margin - gap;
      const openAbove = spaceBelow < 280 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(160, Math.min(340, openAbove ? spaceAbove : spaceBelow));

      if (openAbove) {
        setSupportPopupCoords({
          left,
          width,
          bottom: Math.max(margin, vh - rect.top + gap),
          maxHeight,
        });
      } else {
        setSupportPopupCoords({
          left,
          width,
          top: Math.max(margin, rect.bottom + gap),
          maxHeight,
        });
      }
    };

    const handleScroll = (e: Event) => {
      if (e.target instanceof Node && supportPopupRef.current?.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [supportSearchOpen]);

  // Autofocus search input when support popup opens
  useEffect(() => {
    if (!supportSearchOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      supportSearchInputRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [supportSearchOpen]);

  // Close support popup on outside click or Escape (capture phase prevents leaking to canvas/drawer)
  useEffect(() => {
    if (!supportSearchOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        supportPopupRef.current?.contains(target) ||
        supportTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setSupportSearchOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSupportSearchOpen(false);
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [supportSearchOpen]);

  // Compute 3D build height (max Y span) for the Staircase section indicator
  const mapWidth = settings.mapSizeX * 128;
  const mapHeight = settings.mapSizeY * 128;
  const staircaseMode = settings.staircaseMode;
  const whereSupportBlocks = settings.whereSupportBlocks;

  const heightmap = useMemo(() => {
    if (collapsedSections.staircase || resolvedColorGroupIds.length < mapWidth * mapHeight) {
      return {
        width: 0,
        height: 0,
        heights: new Int16Array(0),
        minY: 0,
        maxY: 0,
        totalHeight: 0,
        hasBlocks: false,
      };
    }
    const effectiveBlocks = buildEffectiveBlocks(selectedBlocks, rememberedBlocks);
    return computeHeightmap({
      width: mapWidth,
      height: mapHeight,
      colorGroupIds: resolvedColorGroupIds,
      tones: resolvedTones,
      selectedBlocks: effectiveBlocks,
      colorGroups: PALETTE_DATA.colorGroups,
      settings: {
        ...createDefaultSettings(),
        staircaseMode,
        whereSupportBlocks,
      },
    });
  }, [
    collapsedSections.staircase,
    mapWidth,
    mapHeight,
    resolvedColorGroupIds,
    resolvedTones,
    selectedBlocks,
    rememberedBlocks,
    staircaseMode,
    whereSupportBlocks,
  ]);

  const exceedsHeightLimit = heightmap.totalHeight > WORLD_HEIGHT_LIMIT;

  const filteredSupportCandidates = useMemo(() => {
    const q = supportQuery.trim().toLowerCase();
    const list = q
      ? ALL_SUPPORT_BLOCK_CANDIDATES.filter(
          (b) =>
            b.nameEn.toLowerCase().includes(q) ||
            b.nameRu.toLowerCase().includes(q) ||
            b.id.toLowerCase().includes(q),
        )
      : ALL_SUPPORT_BLOCK_CANDIDATES;
    return list.slice(0, 60);
  }, [supportQuery]);

  // Background fill display metadata
  const bgMeta = useMemo(() => {
    if (settings.backgroundFill.kind === 'transparent') {
      return { kind: 'transparent' as const };
    }
    const group = COLOR_GROUP_BY_ID.get(settings.backgroundFill.colorGroupId);
    const tone = settings.backgroundFill.tone;
    const blockId =
      selectedBlocks[settings.backgroundFill.colorGroupId] ??
      rememberedBlocks[settings.backgroundFill.colorGroupId] ??
      group?.blocks[0]?.id ??
      null;
    const block = blockId ? BLOCK_BY_ID.get(blockId)?.block ?? null : null;
    const label = block
      ? locale === 'ru'
        ? block.nameRu
        : block.nameEn
      : group
        ? locale === 'ru'
          ? group.nameRu
          : group.nameEn
        : '';
    return {
      kind: 'palette' as const,
      block,
      label,
      tone,
      rgb: group ? rgbToCss(group.tones[tone]) : '#6366f1',
    };
  }, [settings.backgroundFill, selectedBlocks, rememberedBlocks, locale]);

  const slidersDirty =
    settings.brightness !== 100 ||
    settings.contrast !== 100 ||
    settings.saturation !== 100 ||
    settings.red !== 100 ||
    settings.green !== 100 ||
    settings.blue !== 100;

  const setSliderValue = (key: PreprocessingSliderKey, value: number) => {
    switch (key) {
      case 'brightness':
        updateSettings({ brightness: value });
        break;
      case 'contrast':
        updateSettings({ contrast: value });
        break;
      case 'saturation':
        updateSettings({ saturation: value });
        break;
      case 'red':
        updateSettings({ red: value });
        break;
      case 'green':
        updateSettings({ green: value });
        break;
      case 'blue':
        updateSettings({ blue: value });
        break;
    }
  };

  const renderSliderRow = (item: PreprocessingSliderItem) => {
    const sliderStyle: SliderCssVars | undefined =
      item.accent || item.accentHover
        ? {
            ...(item.accent ? { '--slider-accent': item.accent } : {}),
            ...(item.accentHover ? { '--slider-accent-hover': item.accentHover } : {}),
          }
        : undefined;

    return (
      <div key={item.key} className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span className="inline-flex items-center gap-2 font-medium text-[var(--text-secondary)]">
            {item.dotClass && (
              <span
                className={`h-2.5 w-2.5 rounded-full shrink-0 ${item.dotClass}`}
                aria-hidden="true"
              />
            )}
            <span>{item.label}</span>
          </span>
          <NumberStepperInput
            size="sm"
            min={0}
            max={200}
            value={item.val}
            suffix="%"
            disabled={!settings.preprocessingEnabled}
            ariaLabel={item.label}
            onChange={(val) => setSliderValue(item.key, val)}
          />
        </div>
        <input
          type="range"
          min={0}
          max={200}
          value={item.val}
          disabled={!settings.preprocessingEnabled}
          aria-label={item.label}
          style={sliderStyle}
          onChange={(e) => setSliderValue(item.key, clampChannelPercent(e.target.value))}
          className="w-full studio-slider"
        />
      </div>
    );
  };

  const gridSummary = useMemo(() => {
    const parts: string[] = [];
    if (settings.showGridOverlay) parts.push('128');
    if (settings.showChunkGrid) parts.push('16');
    return parts.length > 0 ? parts.join(' + ') : t('common.disabled');
  }, [settings.showGridOverlay, settings.showChunkGrid, t]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-panel)] text-[var(--text-primary)] select-none">
      <div className="flex-1 min-h-0 overflow-y-auto studio-scroll p-3.5 space-y-3">
        {/* 1. Canvas / Source / Cropper Island */}
        <CollapsibleIsland
          sectionId="canvas"
          title={t('settings.canvasCard.title')}
          icon={<Crop className="h-[18px] w-[18px] shrink-0 text-indigo-500 dark:text-indigo-400" />}
          collapsed={collapsedSections.canvas}
          collapsedSummary={`${settings.mapSizeX}×${settings.mapSizeY} • ${t(`cropper.mode.${settings.crop.mode}`)}`}
          expandedBadge={t(`cropper.mode.${settings.crop.mode}`)}
          toggleLabel={
            collapsedSections.canvas ? t('settings.expandSection') : t('settings.collapseSection')
          }
          onToggle={toggleSettingsSection}
        >
          <div className="space-y-2 text-[13px] pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">{t('settings.canvasCard.sizeLabel')}</span>
              <span className="font-mono font-medium tabular-nums">
                {t('settings.canvasCard.sizeValue', {
                  x: settings.mapSizeX,
                  y: settings.mapSizeY,
                  w: settings.mapSizeX * 128,
                  h: settings.mapSizeY * 128,
                })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">
                {t('settings.canvasCard.backgroundLabel')}
              </span>
              {bgMeta.kind === 'transparent' ? (
                <span className="inline-flex items-center justify-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-subtle)] text-xs font-medium leading-none">
                  <span className="h-5 w-5 rounded checkerboard-sm border border-[var(--border-strong)] shrink-0" />
                  <span className="leading-none">
                    {t('settings.canvasCard.backgroundTransparent')}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center justify-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-subtle)] text-xs font-medium leading-none max-w-[205px]">
                  <span
                    className="h-5 w-5 rounded border border-black/20 shrink-0"
                    style={{ backgroundColor: bgMeta.rgb }}
                  />
                  <span className="rounded overflow-hidden shrink-0">
                    <BlockSprite block={bgMeta.block} size={20} className="block rounded-none" />
                  </span>
                  <span className="truncate leading-none">{bgMeta.label}</span>
                </span>
              )}
            </div>

            {sourceImage ? (
              <div className="text-xs text-[var(--text-muted)] truncate pt-0.5">
                {sourceImage.name} ({sourceImage.width}×{sourceImage.height})
              </div>
            ) : (
              <div className="text-xs text-[var(--text-muted)] pt-0.5">
                {t('settings.canvasCard.noImage')}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setCropperModalOpen(true)}
            className="w-full h-10 px-3.5 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600/12 hover:bg-indigo-600/20 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 text-[13px] font-semibold leading-none transition-colors"
          >
            <Crop className="h-4 w-4 shrink-0" />
            <span className="leading-none">{t('settings.canvasCard.openCropper')}</span>
          </button>
        </CollapsibleIsland>

        {/* 2. Grid Overlay Island (Version moved to Cropper & Export modals) */}
        <CollapsibleIsland
          sectionId="grid"
          title={t('settings.versionGrid.title')}
          icon={<Grid2x2 className="h-[18px] w-[18px] shrink-0 text-indigo-500 dark:text-indigo-400" />}
          collapsed={collapsedSections.grid}
          collapsedSummary={gridSummary}
          toggleLabel={
            collapsedSections.grid ? t('settings.expandSection') : t('settings.collapseSection')
          }
          onToggle={toggleSettingsSection}
        >
          <div className="space-y-2.5 pt-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Grid2x2 className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                <span className="text-[13px] leading-none truncate">
                  {t('settings.gridOverlay.label')}
                </span>
                <InfoTooltip content={t('settings.gridOverlay.tooltip')} />
              </div>
              <ToggleSwitch
                checked={settings.showGridOverlay}
                onChange={(showGridOverlay) => updateSettings({ showGridOverlay })}
                ariaLabel={t('settings.gridOverlay.label')}
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Grid3x3 className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
                <span className="text-[13px] leading-none truncate">
                  {t('settings.chunkGrid.label')}
                </span>
                <InfoTooltip content={t('settings.chunkGrid.tooltip')} />
              </div>
              <ToggleSwitch
                checked={settings.showChunkGrid}
                onChange={(showChunkGrid) => updateSettings({ showChunkGrid })}
                ariaLabel={t('settings.chunkGrid.label')}
              />
            </div>
          </div>
        </CollapsibleIsland>

        {/* 3. 3D Style (Staircasing) Island */}
        <CollapsibleIsland
          sectionId="staircase"
          title={t('settings.staircase.title')}
          icon={<Layers className="h-[18px] w-[18px] shrink-0 text-indigo-500 dark:text-indigo-400" />}
          tooltip={
            <InfoTooltip
              title={t('settings.staircase.title')}
              content={t('settings.staircase.tooltip')}
            />
          }
          collapsed={collapsedSections.staircase}
          collapsedSummary={t(`settings.staircase.${settings.staircaseMode}`)}
          toggleLabel={
            collapsedSections.staircase
              ? t('settings.expandSection')
              : t('settings.collapseSection')
          }
          onToggle={toggleSettingsSection}
        >
          <div className="grid grid-cols-3 gap-2 pt-2">
            {PRIMARY_STAIRCASE_MODES.map((mode) => {
              const active = settings.staircaseMode === mode;
              return (
                <div
                  key={mode}
                  onClick={() => updateSettings({ staircaseMode: mode })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      updateSettings({ staircaseMode: mode });
                    }
                  }}
                  className={`relative rounded-xl px-2 pt-2.5 pb-2 border cursor-pointer transition-all flex flex-col items-center justify-between text-center gap-1.5 ${
                    active
                      ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                      : 'bg-[var(--bg-subtle)]/60 border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span
                    className="absolute top-1 right-1 inline-flex"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <InfoTooltip
                      size={14}
                      title={t(`settings.staircase.${mode}`)}
                      content={t(`settings.staircase.${mode}.tooltip`)}
                    />
                  </span>
                  <span className="text-xs font-semibold leading-tight px-3.5 min-h-[30px] flex items-center justify-center">
                    {t(`settings.staircase.${mode}`)}
                  </span>
                  <StaircaseDiagram mode={mode} className="mx-auto" />
                </div>
              );
            })}
          </div>

          <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-subtle)]/55 rounded-xl px-3 py-2 leading-relaxed text-center">
            {t(`settings.staircase.${settings.staircaseMode}.desc`)}
          </div>

          {/* 3D Build Height (max Y) Indicator */}
          <div
            className={`rounded-xl border px-3 py-2 space-y-1.5 transition-colors ${
              exceedsHeightLimit
                ? 'bg-amber-500/12 border-amber-500/45 text-amber-700 dark:text-amber-300'
                : 'bg-[var(--bg-subtle)]/60 border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium min-w-0">
                {exceedsHeightLimit ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                ) : (
                  <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                )}
                <span className="truncate font-mono font-semibold tabular-nums">
                  {t('settings.staircase.maxHeight', {
                    height: formatCountNumber(heightmap.totalHeight, locale),
                  })}
                </span>
              </span>
              {heightmap.hasBlocks && (
                <span className="text-[11px] font-mono tabular-nums opacity-75 shrink-0">
                  {exceedsHeightLimit ? `> ${WORLD_HEIGHT_LIMIT}` : `≤ ${WORLD_HEIGHT_LIMIT}`}
                </span>
              )}
            </div>
            {exceedsHeightLimit && (
              <p className="text-[11px] leading-snug font-medium text-amber-700 dark:text-amber-300">
                {t('settings.staircase.heightLimitWarning')}
              </p>
            )}
          </div>

          {/* 3D Relief Preview Button */}
          <button
            type="button"
            disabled={!heightmap.hasBlocks}
            title={t('settings.staircase.open3dPreviewTooltip')}
            onClick={() => setPreview3dModalOpen(true)}
            className="w-full h-10 px-3.5 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600/12 hover:bg-indigo-600/20 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-indigo-600/12 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 text-[13px] font-semibold leading-none transition-colors"
          >
            <Box className="h-4 w-4 shrink-0" />
            <span className="leading-none">{t('settings.staircase.open3dPreview')}</span>
          </button>

          {/* More Staircasing Options toggle + Smooth Animated Extra Modes */}
          <div>
            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[13px] text-[var(--text-secondary)]">
                {t('settings.staircase.moreOptions')}
              </span>
              <ToggleSwitch
                checked={settings.moreStaircaseOptions}
                onChange={(moreStaircaseOptions) => updateSettings({ moreStaircaseOptions })}
                ariaLabel={t('settings.staircase.moreOptions')}
              />
            </div>

            <div
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                settings.moreStaircaseOptions
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div
                className="overflow-hidden min-h-0"
                inert={!settings.moreStaircaseOptions || undefined}
              >
                <div className="grid grid-cols-2 gap-2 pt-2.5">
                  {EXTRA_STAIRCASE_MODES.map((mode) => {
                    const active = settings.staircaseMode === mode;
                    return (
                      <div
                        key={mode}
                        onClick={() => updateSettings({ staircaseMode: mode })}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            updateSettings({ staircaseMode: mode });
                          }
                        }}
                        className={`relative rounded-xl px-2.5 pt-2.5 pb-2 border cursor-pointer transition-all flex flex-col items-center justify-between text-center gap-1.5 ${
                          active
                            ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                            : 'bg-[var(--bg-subtle)]/60 border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <span
                          className="absolute top-1.5 right-1.5 inline-flex"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <InfoTooltip
                            size={14}
                            title={t(`settings.staircase.${mode}`)}
                            content={t(`settings.staircase.${mode}.tooltip`)}
                          />
                        </span>
                        <span className="text-xs font-semibold leading-tight px-4 min-h-[28px] flex items-center justify-center">
                          {t(`settings.staircase.${mode}`)}
                        </span>
                        <StaircaseDiagram mode={mode} className="mx-auto" />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </CollapsibleIsland>

        {/* 4. Support Blocks Island */}
        <CollapsibleIsland
          sectionId="support"
          title={t('settings.support.title')}
          icon={<Blocks className="h-[18px] w-[18px] shrink-0 text-indigo-500 dark:text-indigo-400" />}
          tooltip={
            <InfoTooltip
              title={t('settings.support.title')}
              content={t('settings.support.tooltip')}
            />
          }
          collapsed={collapsedSections.support}
          collapsedSummary={t(`settings.support.${settings.whereSupportBlocks}`)}
          toggleLabel={
            collapsedSections.support ? t('settings.expandSection') : t('settings.collapseSection')
          }
          onToggle={toggleSettingsSection}
        >
          <div className="grid grid-cols-2 gap-2 pt-2">
            {SUPPORT_MODES.map((mode) => {
              const active = settings.whereSupportBlocks === mode;
              return (
                <div
                  key={mode}
                  onClick={() => updateSettings({ whereSupportBlocks: mode })}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      updateSettings({ whereSupportBlocks: mode });
                    }
                  }}
                  className={`relative rounded-xl px-2.5 pt-2.5 pb-2 border cursor-pointer transition-all flex flex-col items-center justify-between text-center gap-1.5 ${
                    active
                      ? 'bg-indigo-500/12 border-indigo-500/60 ring-1 ring-indigo-500/30'
                      : 'bg-[var(--bg-subtle)]/60 border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span
                    className="absolute top-1.5 right-1.5 inline-flex"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <InfoTooltip
                      size={14}
                      title={t(`settings.support.${mode}`)}
                      content={t(`settings.support.${mode}.tooltip`)}
                    />
                  </span>
                  <span className="text-xs font-semibold leading-tight px-4 min-h-[28px] flex items-center justify-center">
                    {t(`settings.support.${mode}`)}
                  </span>
                  <SupportBlockDiagram mode={mode} className="mx-auto" />
                </div>
              );
            })}
          </div>

          {/* Northern reference row (noobline) toggle */}
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--bg-subtle)]/60 border border-[var(--border-subtle)] px-3 py-2.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[13px] font-medium leading-tight">
                {t('settings.support.includeNoobline')}
              </span>
              <InfoTooltip
                size={14}
                title={t('settings.support.includeNoobline')}
                content={t('settings.support.includeNoobline.tooltip')}
              />
            </div>
            <ToggleSwitch
              checked={settings.includeNoobline ?? true}
              onChange={(includeNoobline) => updateSettings({ includeNoobline })}
              ariaLabel={t('settings.support.includeNoobline')}
            />
          </div>

          {/* Searchable Support Block Floating Portal Dropdown Picker */}
          <div className="space-y-2 pt-0.5">
            <div className="text-[13px] text-[var(--text-muted)]">
              {t('settings.support.blockLabel')}
            </div>
            <button
              ref={supportTriggerRef}
              type="button"
              aria-expanded={supportSearchOpen}
              aria-haspopup="listbox"
              onClick={() => setSupportSearchOpen((prev) => !prev)}
              className={`w-full h-10 px-3 rounded-xl border flex items-center justify-between gap-2 text-[13px] transition-colors cursor-pointer ${
                supportSearchOpen
                  ? 'bg-indigo-500/12 border-indigo-500/50 text-[var(--text-primary)]'
                  : 'bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border-[var(--border-subtle)]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="rounded overflow-hidden shrink-0">
                  <BlockSprite block={selectedSupportBlock} size={24} className="block rounded-none" />
                </span>
                <span className="font-medium leading-none truncate">
                  {selectedSupportBlock
                    ? locale === 'ru'
                      ? selectedSupportBlock.nameRu
                      : selectedSupportBlock.nameEn
                    : settings.supportBlockId}
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-[var(--text-muted)] transition-transform duration-200 shrink-0 ${
                  supportSearchOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {settings.whereSupportBlocks === 'NONE' && (settings.includeNoobline ?? true) && (
              <p className="text-xs leading-relaxed text-[var(--text-muted)] px-0.5">
                {t('settings.support.nooblineHint')}
              </p>
            )}
          </div>
        </CollapsibleIsland>

        {/* 5. Rasterization & Dithering Island */}
        <CollapsibleIsland
          sectionId="raster"
          title={t('settings.raster.title')}
          icon={<Sparkles className="h-[18px] w-[18px] shrink-0 text-indigo-500 dark:text-indigo-400" />}
          collapsed={collapsedSections.raster}
          collapsedSummary={t(`settings.dither.${settings.ditherMethod}`)}
          toggleLabel={
            collapsedSections.raster ? t('settings.expandSection') : t('settings.collapseSection')
          }
          onToggle={toggleSettingsSection}
        >
          {/* Better Colour CIE L*a*b* */}
          <div className="rounded-xl bg-[var(--bg-subtle)]/60 border border-[var(--border-subtle)] p-3 space-y-2.5 mt-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-medium leading-none truncate">
                  {t('settings.betterColour.label')}
                </span>
                <InfoTooltip
                  title={t('settings.betterColour.label')}
                  content={t('settings.betterColour.tooltip')}
                />
              </div>
              <ToggleSwitch
                checked={settings.betterColour}
                onChange={(betterColour) => updateSettings({ betterColour })}
                ariaLabel={t('settings.betterColour.label')}
              />
            </div>
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span className="leading-none">{settings.betterColour ? 'CIE L*a*b*' : 'RGB'}</span>
              <BetterColourDiagram enabled={settings.betterColour} />
            </div>
          </div>

          {/* Dithering Method Visual Grid (all 10 rebane methods, centered without truncation) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium">{t('settings.dither.label')}</span>
              <InfoTooltip
                title={t('settings.dither.label')}
                content={t('settings.dither.tooltip')}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              {DITHER_METHOD_LIST.map((method) => {
                const active = settings.ditherMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => updateSettings({ ditherMethod: method })}
                    title={t(`settings.dither.${method}.desc`)}
                    className={`rounded-xl px-2.5 py-2.5 border transition-all flex flex-col items-center justify-center text-center gap-2 min-w-0 ${
                      active
                        ? 'bg-indigo-500/15 border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'bg-[var(--bg-subtle)]/55 border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <DitherPatternPreview method={method} className="w-20 h-9" />
                    <span className="text-xs font-semibold leading-tight text-center">
                      {t(`settings.dither.${method}`)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-subtle)]/55 rounded-xl px-3 py-2 leading-relaxed text-center">
              {t(`settings.dither.${settings.ditherMethod}.desc`)}
            </div>
          </div>
        </CollapsibleIsland>

        {/* 6. Color Tuning / Pre-processing & Background Blend Island */}
        <CollapsibleIsland
          sectionId="preprocessing"
          title={t('settings.preprocessing.title')}
          icon={
            <SlidersHorizontal className="h-[18px] w-[18px] shrink-0 text-indigo-500 dark:text-indigo-400" />
          }
          tooltip={
            <InfoTooltip
              title={t('settings.preprocessing.title')}
              content={t('settings.preprocessing.tooltip')}
            />
          }
          collapsed={collapsedSections.preprocessing}
          collapsedSummary={
            settings.preprocessingEnabled ? t('common.enabled') : t('common.disabled')
          }
          headerActions={
            <>
              {slidersDirty && !collapsedSections.preprocessing && (
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({
                      brightness: 100,
                      contrast: 100,
                      saturation: 100,
                      red: 100,
                      green: 100,
                      blue: 100,
                    })
                  }
                  title={t('settings.preprocessing.reset')}
                  aria-label={t('settings.preprocessing.reset')}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <RotateCcw className="h-4 w-4 shrink-0" />
                </button>
              )}
              <ToggleSwitch
                checked={settings.preprocessingEnabled}
                onChange={(preprocessingEnabled) => updateSettings({ preprocessingEnabled })}
                ariaLabel={t('settings.preprocessing.enable')}
              />
            </>
          }
          toggleLabel={
            collapsedSections.preprocessing
              ? t('settings.expandSection')
              : t('settings.collapseSection')
          }
          onToggle={toggleSettingsSection}
        >
          <div
            className={`space-y-3 pt-2 transition-opacity ${
              settings.preprocessingEnabled ? 'opacity-100' : 'opacity-45 pointer-events-none'
            }`}
          >
            {(
              [
                {
                  key: 'brightness',
                  label: t('settings.preprocessing.brightness'),
                  val: settings.brightness,
                },
                {
                  key: 'contrast',
                  label: t('settings.preprocessing.contrast'),
                  val: settings.contrast,
                },
                {
                  key: 'saturation',
                  label: t('settings.preprocessing.saturation'),
                  val: settings.saturation,
                },
              ] satisfies PreprocessingSliderItem[]
            ).map(renderSliderRow)}

            <div className="space-y-3 border-t border-[var(--border-subtle)]/70 pt-2.5">
              {(
                [
                  {
                    key: 'red',
                    label: t('settings.preprocessing.red'),
                    val: settings.red,
                    dotClass: 'bg-rose-500',
                    accent: '#f43f5e',
                    accentHover: '#fb7185',
                  },
                  {
                    key: 'green',
                    label: t('settings.preprocessing.green'),
                    val: settings.green,
                    dotClass: 'bg-emerald-500',
                    accent: '#10b981',
                    accentHover: '#34d399',
                  },
                  {
                    key: 'blue',
                    label: t('settings.preprocessing.blue'),
                    val: settings.blue,
                    dotClass: 'bg-sky-500',
                    accent: '#3b82f6',
                    accentHover: '#60a5fa',
                  },
                ] satisfies PreprocessingSliderItem[]
              ).map(renderSliderRow)}
            </div>
          </div>

          {/* Background Blend Mode */}
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium">{t('settings.backgroundBlend.label')}</span>
              <InfoTooltip
                title={t('settings.backgroundBlend.label')}
                content={t('settings.backgroundBlend.tooltip')}
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {BG_BLEND_MODES.map((mode) => {
                const active = settings.backgroundBlendMode === mode;
                return (
                  <div
                    key={mode}
                    onClick={() => updateSettings({ backgroundBlendMode: mode })}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        updateSettings({ backgroundBlendMode: mode });
                      }
                    }}
                    className={`rounded-xl px-1.5 py-2 border cursor-pointer flex flex-col items-center justify-center text-center gap-1.5 transition-all ${
                      active
                        ? 'bg-indigo-500/15 border-indigo-500/60 ring-1 ring-indigo-500/30'
                        : 'bg-[var(--bg-subtle)]/55 border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <BackgroundBlendDiagram mode={mode} />
                    <div className="flex items-center justify-center gap-0.5 max-w-full">
                      <span className="text-xs font-semibold leading-tight truncate">
                        {t(`settings.backgroundBlend.${mode}`)}
                      </span>
                      <span
                        className="inline-flex shrink-0"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <InfoTooltip
                          size={14}
                          content={t(`settings.backgroundBlend.${mode}.tooltip`)}
                        />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </CollapsibleIsland>
      </div>
      {/* Floating Support Block Dropdown Portal */}
      {supportSearchOpen &&
        createPortal(
          <div
            ref={supportPopupRef}
            role="dialog"
            aria-label={t('settings.support.blockLabel')}
            style={{
              position: 'fixed',
              left: supportPopupCoords ? `${supportPopupCoords.left}px` : '-9999px',
              width: supportPopupCoords ? `${supportPopupCoords.width}px` : '300px',
              ...(supportPopupCoords?.top !== undefined
                ? { top: `${supportPopupCoords.top}px` }
                : supportPopupCoords?.bottom !== undefined
                  ? { bottom: `${supportPopupCoords.bottom}px` }
                  : { top: '-9999px' }),
              maxHeight: supportPopupCoords ? `${supportPopupCoords.maxHeight}px` : '320px',
              visibility: supportPopupCoords ? 'visible' : 'hidden',
              zIndex: 52,
            }}
            className="rounded-2xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] flex flex-col overflow-hidden text-[var(--text-primary)] select-none"
          >
            <div className="p-2.5 border-b border-[var(--border-subtle)] shrink-0">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                <input
                  ref={supportSearchInputRef}
                  type="text"
                  value={supportQuery}
                  onChange={(e) => setSupportQuery(e.target.value)}
                  placeholder={t('settings.support.blockSearchPlaceholder')}
                  className={`w-full h-9 pl-9 ${supportQuery ? 'pr-8' : 'pr-3'} rounded-xl text-[13px] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500/70`}
                />
                {supportQuery && (
                  <button
                    type="button"
                    onClick={() => setSupportQuery('')}
                    aria-label={t('common.reset')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 h-5 w-5 inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5 shrink-0" />
                  </button>
                )}
              </div>
            </div>

            <div
              role="listbox"
              className="flex-1 min-h-0 overflow-y-auto studio-scroll p-2 space-y-1"
            >
              {filteredSupportCandidates.length === 0 ? (
                <div className="py-5 text-center text-xs text-[var(--text-muted)]">
                  {t('palette.noResults')}
                </div>
              ) : (
                filteredSupportCandidates.map((blk) => {
                  const active = blk.id === settings.supportBlockId;
                  return (
                    <button
                      key={blk.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        updateSettings({ supportBlockId: blk.id });
                        setSupportSearchOpen(false);
                        setSupportQuery('');
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-[13px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-500/15 ring-1 ring-indigo-500/50 text-indigo-600 dark:text-indigo-300 font-medium'
                          : 'hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="rounded overflow-hidden shrink-0 ring-1 ring-black/15 dark:ring-white/10">
                        <BlockSprite block={blk} size={24} className="block rounded-none" />
                      </span>
                      <span className="flex-1 min-w-0 truncate">
                        {locale === 'ru' ? blk.nameRu : blk.nameEn}
                      </span>
                      {active && (
                        <Check className="h-4 w-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
