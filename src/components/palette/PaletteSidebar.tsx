import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ClipboardList,
  Eye,
  EyeOff,
  Minus,
  Scissors,
  Search,
  X,
} from 'lucide-react';
import { BLOCK_BY_ID, PALETTE_DATA } from '../../data/paletteLoader';
import { getAllowedTonesForStaircase } from '../../engine/colorSpace';
import { useTranslation } from '../../i18n/useTranslation';
import { useMapartStore } from '../../store/useMapartStore';
import type {
  ColorGroup,
  CountDisplayMode,
  PaletteSortField,
  ToneKey,
} from '../../types/mapart';
import { BlockSprite } from '../common/BlockSprite';
import { NumberStepperInput } from '../common/NumberStepperInput';
import { BlockPickerPopover } from './BlockPickerPopover';
import { CountUnitIcon } from './CountUnitIcons';
import {
  formatCountNumber,
  formatCountPartsText,
  formatCountTooltip,
  getCountUnitParts,
  rgbToColorSortKey,
  rgbToCss,
  type CountUnitKind,
} from './formatCounts';
import { PresetManager } from './PresetManager';

const RARE_TRIM_PRESETS = [5, 10, 25, 50] as const;

interface TrimPopoverCoords {
  left: number;
  top?: number;
  bottom?: number;
}

const TONE_KEYS: readonly ToneKey[] = ['dark', 'normal', 'light'];
const UNIT_MODES: readonly {
  mode: CountDisplayMode;
  iconUnit: CountUnitKind;
  labelKey: 'palette.unit.items' | 'palette.unit.stacks' | 'palette.unit.shulkers';
  tooltipKey:
    | 'palette.unit.itemsTooltip'
    | 'palette.unit.stacksTooltip'
    | 'palette.unit.shulkersTooltip';
}[] = [
  {
    mode: 'items',
    iconUnit: 'item',
    labelKey: 'palette.unit.items',
    tooltipKey: 'palette.unit.itemsTooltip',
  },
  {
    mode: 'stacks',
    iconUnit: 'stack',
    labelKey: 'palette.unit.stacks',
    tooltipKey: 'palette.unit.stacksTooltip',
  },
  {
    mode: 'shulkers',
    iconUnit: 'shulker',
    labelKey: 'palette.unit.shulkers',
    tooltipKey: 'palette.unit.shulkersTooltip',
  },
];

export const PaletteSidebar: React.FC = () => {
  const { locale, t } = useTranslation();

  const selectedBlocks = useMapartStore((s) => s.selectedBlocks);
  const rememberedBlocks = useMapartStore((s) => s.rememberedBlocks);
  const paletteSortField = useMapartStore((s) => s.paletteSortField);
  const paletteSortDirection = useMapartStore((s) => s.paletteSortDirection);
  const paletteSearch = useMapartStore((s) => s.paletteSearch);
  const countDisplayMode = useMapartStore((s) => s.countDisplayMode);
  const staircaseMode = useMapartStore((s) => s.settings.staircaseMode);
  const materialCounts = useMapartStore((s) => s.materialCounts);
  const activeColor = useMapartStore((s) => s.activeColor);
  const activeTool = useMapartStore((s) => s.activeTool);
  const highlightedColorGroupId = useMapartStore((s) => s.highlightedColorGroupId);
  const modalOpen = useMapartStore(
    (s) =>
      s.replaceConfirmModalOpen ||
      s.cropperModalOpen ||
      s.exportModalOpen ||
      s.materialsModalOpen ||
      s.preview3dModalOpen,
  );

  const toggleColorGroup = useMapartStore((s) => s.toggleColorGroup);
  const setBlockForColorGroup = useMapartStore((s) => s.setBlockForColorGroup);
  const enableAllColorGroups = useMapartStore((s) => s.enableAllColorGroups);
  const disableAllColorGroups = useMapartStore((s) => s.disableAllColorGroups);
  const setPaletteSort = useMapartStore((s) => s.setPaletteSort);
  const setPaletteSearch = useMapartStore((s) => s.setPaletteSearch);
  const setCountDisplayMode = useMapartStore((s) => s.setCountDisplayMode);
  const setActiveColor = useMapartStore((s) => s.setActiveColor);
  const setActiveTool = useMapartStore((s) => s.setActiveTool);
  const setMaterialsModalOpen = useMapartStore((s) => s.setMaterialsModalOpen);
  const setHighlightedColorGroup = useMapartStore((s) => s.setHighlightedColorGroup);
  const disableRareColorGroups = useMapartStore((s) => s.disableRareColorGroups);

  const [pickerState, setPickerState] = useState<{
    group: ColorGroup;
    anchorEl: HTMLElement;
  } | null>(null);

  const [trimOpen, setTrimOpen] = useState(false);
  const [trimThreshold, setTrimThreshold] = useState(10);
  const [trimInputRaw, setTrimInputRaw] = useState('10');
  const [trimCoords, setTrimCoords] = useState<TrimPopoverCoords | null>(null);

  const trimTriggerRef = useRef<HTMLButtonElement | null>(null);
  const trimPopoverRef = useRef<HTMLDivElement | null>(null);

  // Close floating palette popovers when any modal opens
  useEffect(() => {
    if (modalOpen) {
      setPickerState(null);
      setTrimOpen(false);
    }
  }, [modalOpen]);

  // Position Rare Block Trimmer popover relative to trigger
  useLayoutEffect(() => {
    if (!trimOpen) {
      setTrimCoords(null);
      return;
    }

    const updatePos = () => {
      const trigger = trimTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const gap = 8;
      const popW = Math.min(320, vw - margin * 2);
      const left = Math.max(margin, Math.min(rect.left, vw - popW - margin));
      const spaceBelow = vh - rect.bottom - margin - gap;
      const spaceAbove = rect.top - margin - gap;
      const openAbove = spaceBelow < 270 && spaceAbove > spaceBelow;

      if (openAbove) {
        setTrimCoords({
          left,
          bottom: Math.max(margin, vh - rect.top + gap),
        });
      } else {
        setTrimCoords({
          left,
          top: Math.max(margin, rect.bottom + gap),
        });
      }
    };

    updatePos();
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [trimOpen]);

  // Close Rare Block Trimmer popover on outside click / Escape (capture phase prevents leaking)
  useEffect(() => {
    if (!trimOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        trimPopoverRef.current?.contains(target) ||
        trimTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setTrimOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setTrimOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [trimOpen]);

  // Live Rare Block Trimmer preview (honoring keep-at-least-one-enabled safeguard)
  const trimPreview = useMemo(() => {
    const threshold = Math.max(1, Math.min(10000, Math.floor(trimThreshold)));
    const enabledGroups: Array<{ id: number; count: number }> = [];
    const candidates: Array<{ id: number; count: number }> = [];

    for (const g of PALETTE_DATA.colorGroups) {
      if (!selectedBlocks[g.id]) continue;
      const c = materialCounts.byColorGroup[g.id] ?? 0;
      enabledGroups.push({ id: g.id, count: c });
      if (c > 0 && c < threshold) {
        candidates.push({ id: g.id, count: c });
      }
    }

    let keepOneWarning = false;
    let toDisable = candidates;
    if (enabledGroups.length > 0 && candidates.length >= enabledGroups.length) {
      keepOneWarning = true;
      let maxIdx = 0;
      for (let i = 1; i < candidates.length; i++) {
        if (candidates[i].count > candidates[maxIdx].count) {
          maxIdx = i;
        }
      }
      toDisable = candidates.filter((_, idx) => idx !== maxIdx);
    }

    let pixelsCount = 0;
    for (const item of toDisable) {
      pixelsCount += item.count;
    }

    return {
      threshold,
      groupsCount: toDisable.length,
      pixelsCount,
      keepOneWarning,
    };
  }, [trimThreshold, selectedBlocks, materialCounts.byColorGroup]);

  const handleTrimInputChange = (raw: string) => {
    setTrimInputRaw(raw);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed)) {
      setTrimThreshold(Math.max(1, Math.min(10000, parsed)));
    }
  };

  const handleTrimInputBlur = () => {
    const clamped = Math.max(1, Math.min(10000, Math.floor(trimThreshold)));
    setTrimThreshold(clamped);
    setTrimInputRaw(String(clamped));
  };

  const handleSelectTrimPreset = (val: number) => {
    setTrimThreshold(val);
    setTrimInputRaw(String(val));
  };

  const handleApplyTrimRare = () => {
    if (trimPreview.groupsCount === 0) return;
    disableRareColorGroups(trimPreview.threshold);
    setTrimOpen(false);
  };

  const allowedTones = useMemo(
    () => new Set<ToneKey>(getAllowedTonesForStaircase(staircaseMode)),
    [staircaseMode],
  );

  const enabledGroupsCount = useMemo(() => {
    let n = 0;
    for (const g of PALETTE_DATA.colorGroups) {
      if (selectedBlocks[g.id]) n++;
    }
    return n;
  }, [selectedBlocks]);

  const sortedAndFilteredGroups = useMemo(() => {
    const q = paletteSearch.trim().toLowerCase();
    const list = q
      ? PALETTE_DATA.colorGroups.filter((g) => {
          if (g.nameEn.toLowerCase().includes(q) || g.nameRu.toLowerCase().includes(q)) {
            return true;
          }
          return g.blocks.some(
            (b) =>
              b.nameEn.toLowerCase().includes(q) ||
              b.nameRu.toLowerCase().includes(q) ||
              b.id.toLowerCase().includes(q),
          );
        })
      : [...PALETTE_DATA.colorGroups];

    const dir = paletteSortDirection === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      if (paletteSortField === 'count') {
        const ca = materialCounts.byColorGroup[a.id] ?? 0;
        const cb = materialCounts.byColorGroup[b.id] ?? 0;
        if (ca !== cb) return (ca - cb) * dir;
        return a.id - b.id;
      }

      if (paletteSortField === 'block') {
        const blockIdA = selectedBlocks[a.id] ?? rememberedBlocks[a.id] ?? a.blocks[0]?.id ?? '';
        const blockIdB = selectedBlocks[b.id] ?? rememberedBlocks[b.id] ?? b.blocks[0]?.id ?? '';
        const blkA = BLOCK_BY_ID.get(blockIdA)?.block;
        const blkB = BLOCK_BY_ID.get(blockIdB)?.block;
        const nameA = blkA ? (locale === 'ru' ? blkA.nameRu : blkA.nameEn) : a.nameEn;
        const nameB = blkB ? (locale === 'ru' ? blkB.nameRu : blkB.nameEn) : b.nameEn;
        return nameA.localeCompare(nameB, locale === 'ru' ? 'ru' : 'en') * dir;
      }

      // 'color' sort: perceptual hue/lightness ordering
      const ka = rgbToColorSortKey(a.tones.normal);
      const kb = rgbToColorSortKey(b.tones.normal);
      if (ka !== kb) return (ka - kb) * dir;
      return a.id - b.id;
    });

    return list;
  }, [
    paletteSearch,
    paletteSortField,
    paletteSortDirection,
    materialCounts.byColorGroup,
    selectedBlocks,
    rememberedBlocks,
    locale,
  ]);

  const handleSortClick = (field: PaletteSortField) => {
    if (paletteSortField === field) {
      setPaletteSort(field, paletteSortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      // Count defaults to descending so highest-used blocks surface immediately
      setPaletteSort(field, field === 'count' ? 'desc' : 'asc');
    }
  };

  const handleToneSwatchClick = (groupId: number, tone: ToneKey) => {
    if (!allowedTones.has(tone)) return;
    // Ensure color group is enabled when user explicitly picks it to paint
    if (!selectedBlocks[groupId]) {
      toggleColorGroup(groupId);
    }
    setActiveColor(groupId, tone);
    if (activeTool === 'hand' || activeTool === 'eraser') {
      setActiveTool('pencil');
    }
  };

  const pickerLabels = useMemo(
    () => ({
      searchPlaceholder: t('palette.pickerSearch'),
      needsSupport: t('palette.badgeSupport'),
      flammable: t('palette.badgeFlammable'),
      noResults: t('palette.noResults'),
      blocksCount: t('common.blocks'),
      close: t('common.close'),
    }),
    [t],
  );

  const totalGroups = PALETTE_DATA.colorGroups.length;
  const masterState: 'all' | 'partial' | 'none' =
    enabledGroupsCount === 0
      ? 'none'
      : enabledGroupsCount >= totalGroups
        ? 'all'
        : 'partial';

  const masterTooltip =
    masterState === 'all'
      ? t('palette.masterStateAll', { enabled: enabledGroupsCount, total: totalGroups })
      : masterState === 'partial'
        ? t('palette.masterStatePartial', { enabled: enabledGroupsCount, total: totalGroups })
        : t('palette.masterStateNone', { enabled: enabledGroupsCount, total: totalGroups });

  const handleMasterToggle = () => {
    if (masterState === 'all') {
      disableAllColorGroups();
    } else {
      enableAllColorGroups();
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-panel)] text-[var(--text-primary)] select-none">
      {/* Header Controls */}
      <div className="p-3 space-y-2.5 border-b border-[var(--border-subtle)] shrink-0">
        {/* Search + Presets */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={paletteSearch}
              onChange={(e) => setPaletteSearch(e.target.value)}
              placeholder={t('palette.searchPlaceholder')}
              className={`w-full h-10 pl-9 ${paletteSearch ? 'pr-8' : 'pr-3'} rounded-xl text-sm bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-indigo-500/70 transition-colors`}
            />
            {paletteSearch && (
              <button
                type="button"
                onClick={() => setPaletteSearch('')}
                aria-label={t('common.reset')}
                className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>
          <PresetManager />
        </div>

        {/* Master Checkbox (left-aligned with rows) + Sort Pills + Unit Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 pl-1">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <button
              type="button"
              role="checkbox"
              aria-checked={
                masterState === 'all' ? true : masterState === 'none' ? false : 'mixed'
              }
              aria-label={t('palette.masterToggle')}
              title={masterTooltip}
              onClick={handleMasterToggle}
              className={`h-6 w-6 shrink-0 rounded-md inline-flex items-center justify-center border transition-colors cursor-pointer ${
                masterState === 'all' || masterState === 'partial'
                  ? 'bg-indigo-600 border-indigo-500 text-white shadow-2xs'
                  : 'bg-transparent border-[var(--border-strong)] text-transparent hover:border-indigo-400'
              }`}
            >
              {masterState === 'all' && (
                <Check className="h-3.5 w-3.5 stroke-[2.8] shrink-0" />
              )}
              {masterState === 'partial' && (
                <Minus className="h-3.5 w-3.5 stroke-[2.8] shrink-0" />
              )}
            </button>

            <div className="inline-flex items-center rounded-xl bg-[var(--bg-subtle)] p-0.5 border border-[var(--border-subtle)] min-w-0">
              {(['color', 'block', 'count'] as const).map((field) => {
                const active = paletteSortField === field;
                const labelKey =
                  field === 'color'
                    ? 'palette.sortColor'
                    : field === 'block'
                      ? 'palette.sortBlock'
                      : 'palette.sortCount';
                return (
                  <button
                    key={field}
                    type="button"
                    onClick={() => handleSortClick(field)}
                    className={`h-8 px-1.5 sm:px-2 inline-flex items-center justify-center gap-1 rounded-lg text-xs font-medium leading-none whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="leading-none">{t(labelKey)}</span>
                    {active &&
                      (paletteSortDirection === 'asc' ? (
                        <ArrowUp className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                      ) : (
                        <ArrowDown className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                      ))}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            role="group"
            aria-label={t('palette.unitTooltip')}
            className="inline-flex items-center rounded-xl bg-[var(--bg-subtle)] p-0.5 border border-[var(--border-subtle)] shrink-0"
          >
            {UNIT_MODES.map(({ mode, iconUnit, labelKey, tooltipKey }) => {
              const active = countDisplayMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  aria-label={t(labelKey)}
                  title={t(tooltipKey)}
                  onClick={() => setCountDisplayMode(mode)}
                  className={`h-8 w-7 sm:w-8 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-elevated)] shadow-xs ring-1 ring-indigo-500/30'
                      : 'opacity-60 hover:opacity-100 hover:bg-[var(--bg-hover)]/60'
                  }`}
                >
                  <CountUnitIcon unit={iconUnit} size={16} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Unified Scrollable Color Group Rows */}
      <div className="flex-1 min-h-0 overflow-y-auto studio-scroll px-2 py-2 space-y-1">
        {sortedAndFilteredGroups.length === 0 ? (
          <div className="py-10 px-4 text-center text-sm text-[var(--text-muted)]">
            {t('palette.noResults')}
          </div>
        ) : (
          sortedAndFilteredGroups.map((group) => {
            const activeBlockId = selectedBlocks[group.id] ?? null;
            const isEnabled = activeBlockId !== null;
            const displayBlockId = activeBlockId ?? rememberedBlocks[group.id] ?? group.blocks[0]?.id ?? null;
            const displayBlock = displayBlockId ? BLOCK_BY_ID.get(displayBlockId)?.block ?? null : null;
            const count = materialCounts.byColorGroup[group.id] ?? 0;
            const isActiveGroup = activeColor.colorGroupId === group.id;
            const isHighlighted = highlightedColorGroupId === group.id;

            const groupName = locale === 'ru' ? group.nameRu : group.nameEn;
            const blockName = displayBlock
              ? locale === 'ru'
                ? displayBlock.nameRu
                : displayBlock.nameEn
              : groupName;

            const countParts = getCountUnitParts(count, countDisplayMode, locale);
            const countTooltip = formatCountTooltip(count, locale);
            const countAriaLabel =
              countParts.length > 0 ? formatCountPartsText(countParts, locale) : '0';

            return (
              <div
                key={group.id}
                className={`group flex items-center gap-2 px-2 py-1.5 rounded-xl transition-colors min-h-[52px] ${
                  isHighlighted
                    ? 'bg-cyan-500/15 ring-1 ring-cyan-500/60'
                    : isActiveGroup
                      ? 'bg-indigo-500/10 ring-1 ring-indigo-500/30'
                      : 'hover:bg-[var(--bg-hover)]/75'
                } ${!isEnabled && !isHighlighted ? 'opacity-50' : ''}`}
              >
                {/* Enable/Disable Check Toggle */}
                <button
                  type="button"
                  onClick={() => toggleColorGroup(group.id)}
                  title={
                    isEnabled
                      ? t('palette.toggleColorDisable')
                      : t('palette.toggleColorEnable')
                  }
                  aria-label={
                    isEnabled
                      ? `${t('palette.toggleColorDisable')}: ${groupName}`
                      : `${t('palette.toggleColorEnable')}: ${groupName}`
                  }
                  className={`h-6 w-6 shrink-0 rounded-md inline-flex items-center justify-center border transition-colors ${
                    isEnabled
                      ? 'bg-indigo-600 border-indigo-500 text-white shadow-2xs'
                      : 'bg-transparent border-[var(--border-strong)] text-transparent hover:border-indigo-400'
                  }`}
                >
                  <Check className="h-3.5 w-3.5 stroke-[2.8] shrink-0" />
                </button>

                {/* Block Texture Picker Button (edge-to-edge texture, zero gap) */}
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      const anchor = e.currentTarget;
                      setPickerState((prev) =>
                        prev?.group.id === group.id ? null : { group, anchorEl: anchor },
                      );
                    }}
                    title={`${t('palette.pickBlock', { color: groupName })} — ${blockName}`}
                    aria-label={t('palette.pickBlock', { color: groupName })}
                    className="h-9 w-9 p-0 inline-flex items-center justify-center overflow-hidden rounded-lg ring-1 ring-[var(--border-strong)] hover:ring-indigo-500 transition-all active:scale-95 bg-[var(--bg-elevated)]"
                  >
                    <BlockSprite block={displayBlock} size={36} className="block rounded-none" />
                  </button>
                  {displayBlock?.supportBlockMandatory && (
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-1 ring-[var(--bg-panel)] pointer-events-none"
                      title={t('palette.badgeSupport')}
                    />
                  )}
                </div>

                {/* 3 Tone Color Swatches */}
                <div className="flex items-center gap-1 shrink-0">
                  {TONE_KEYS.map((tone) => {
                    const allowed = allowedTones.has(tone);
                    const isSelectedTone = isActiveGroup && activeColor.tone === tone;
                    const toneLabel = t(`palette.tone.${tone}`);
                    const rgbCss = rgbToCss(group.tones[tone]);
                    return (
                      <button
                        key={tone}
                        type="button"
                        disabled={!allowed}
                        onClick={() => handleToneSwatchClick(group.id, tone)}
                        title={
                          allowed
                            ? `${blockName} • ${toneLabel}`
                            : t('palette.toneDisabledTooltip')
                        }
                        aria-label={`${groupName} ${toneLabel}`}
                        className={`relative h-7 w-7 rounded-md border transition-transform ${
                          isSelectedTone
                            ? 'ring-2 ring-indigo-500 ring-offset-1 ring-offset-[var(--bg-panel)] scale-105 border-white/60 z-10'
                            : allowed
                              ? 'border-black/20 dark:border-white/15 hover:scale-110 active:scale-95'
                              : 'opacity-20 cursor-not-allowed border-black/10'
                        }`}
                        style={{ backgroundColor: rgbCss }}
                      >
                        {!allowed && (
                          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                            <span className="w-[120%] h-[1.5px] bg-black/50 dark:bg-white/60 -rotate-45 block" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Block Count Breakdown with Unit Icons */}
                <div
                  title={`${blockName} — ${countTooltip}`}
                  aria-label={countAriaLabel}
                  className="flex-1 min-w-0 flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-xs font-mono font-semibold tabular-nums leading-tight"
                >
                  {countParts.length === 0 ? (
                    <span className="text-[var(--text-muted)]/55">0</span>
                  ) : (
                    countParts.map((part) => (
                      <span
                        key={part.unit}
                        className="inline-flex items-center gap-0.5 whitespace-nowrap text-[var(--text-primary)]"
                      >
                        <span>{part.formattedValue}</span>
                        <CountUnitIcon unit={part.unit} size={14} />
                      </span>
                    ))
                  )}
                </div>

                {/* Per-Row Canvas Highlight Toggle (shown when count > 0 or currently highlighted) */}
                {(count > 0 || isHighlighted) && (
                  <button
                    type="button"
                    aria-pressed={isHighlighted}
                    aria-label={
                      isHighlighted
                        ? `${t('palette.highlightHide')}: ${blockName}`
                        : `${t('palette.highlightShow')}: ${blockName}`
                    }
                    title={isHighlighted ? t('palette.highlightHide') : t('palette.highlightShow')}
                    onClick={(e) => {
                      e.stopPropagation();
                      setHighlightedColorGroup(isHighlighted ? null : group.id);
                    }}
                    className={`h-7 w-7 shrink-0 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                      isHighlighted
                        ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 ring-1 ring-cyan-500/45'
                        : 'text-[var(--text-muted)] opacity-70 group-hover:opacity-100 hover:text-cyan-600 dark:hover:text-cyan-300 hover:bg-cyan-500/10'
                    }`}
                  >
                    {isHighlighted ? (
                      <EyeOff className="h-4 w-4 shrink-0" />
                    ) : (
                      <Eye className="h-4 w-4 shrink-0" />
                    )}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Palette Utility Bar: Trim Rare + Materials List Export */}
      <div className="px-3 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex items-center gap-2 shrink-0">
        <button
          ref={trimTriggerRef}
          type="button"
          aria-expanded={trimOpen}
          title={t('palette.trimRareTooltip')}
          onClick={() => setTrimOpen((prev) => !prev)}
          className={`flex-1 min-w-0 h-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
            trimOpen
              ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-600 dark:text-indigo-300'
              : 'bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] border-[var(--border-subtle)] text-[var(--text-primary)]'
          }`}
        >
          <Scissors className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
          <span className="truncate">{t('palette.trimRare')}</span>
        </button>

        <button
          type="button"
          title={t('palette.exportMaterialsTooltip')}
          onClick={() => {
            setTrimOpen(false);
            setPickerState(null);
            setMaterialsModalOpen(true);
          }}
          className="flex-1 min-w-0 h-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold bg-indigo-600/12 hover:bg-indigo-600/20 border border-indigo-500/30 text-indigo-600 dark:text-indigo-300 transition-colors cursor-pointer"
        >
          <ClipboardList className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{t('palette.exportMaterials')}</span>
        </button>
      </div>

      {/* Floating Rare Block Trimmer Popover */}
      {trimOpen &&
        createPortal(
          <div
            ref={trimPopoverRef}
            role="dialog"
            aria-label={t('palette.trimRareTitle')}
            style={{
              position: 'fixed',
              left: trimCoords ? `${trimCoords.left}px` : '-9999px',
              ...(trimCoords?.top !== undefined
                ? { top: `${trimCoords.top}px` }
                : trimCoords?.bottom !== undefined
                  ? { bottom: `${trimCoords.bottom}px` }
                  : { top: '-9999px' }),
              visibility: trimCoords ? 'visible' : 'hidden',
              zIndex: 52,
            }}
            className="w-[min(320px,calc(100vw-24px))] rounded-2xl bg-[var(--bg-panel)] border border-[var(--glass-border)] shadow-[var(--shadow-float)] p-3.5 space-y-3 text-[var(--text-primary)] select-none"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Scissors className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                <span className="text-sm font-semibold truncate">
                  {t('palette.trimRareTitle')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTrimOpen(false)}
                aria-label={t('common.close')}
                className="h-7 w-7 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
              >
                <X className="h-4 w-4 shrink-0" />
              </button>
            </div>

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {t('palette.trimRareDesc')}
            </p>

            {/* Quick Presets */}
            <div className="grid grid-cols-4 gap-1.5">
              {RARE_TRIM_PRESETS.map((preset) => {
                const active = trimPreview.threshold === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleSelectTrimPreset(preset)}
                    className={`h-8 rounded-lg font-mono text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-600 border-indigo-500 text-white shadow-2xs'
                        : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    &lt; {preset}
                  </button>
                );
              })}
            </div>

            {/* Numeric Threshold Input */}
            <div className="flex items-center justify-between gap-2.5 text-xs">
              <span className="font-medium text-[var(--text-secondary)]">
                {t('palette.trimRareThreshold')}
              </span>
              <NumberStepperInput
                size="md"
                min={1}
                max={10000}
                value={trimPreview.threshold}
                rawValue={trimInputRaw}
                onRawChange={handleTrimInputChange}
                onChange={(next) => {
                  setTrimThreshold(next);
                  setTrimInputRaw(String(next));
                }}
                onBlur={handleTrimInputBlur}
                ariaLabel={t('palette.trimRareThreshold')}
              />
            </div>

            {/* Live Impact Preview */}
            <div className="rounded-xl bg-[var(--bg-subtle)]/75 border border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] leading-relaxed">
              {trimPreview.groupsCount > 0
                ? t('palette.trimRarePreview', {
                    groups: trimPreview.groupsCount,
                    pixels: formatCountNumber(trimPreview.pixelsCount, locale),
                  })
                : t('palette.trimRareNone', {
                    threshold: formatCountNumber(trimPreview.threshold, locale),
                  })}
            </div>

            {trimPreview.keepOneWarning && (
              <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3 py-2 flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t('palette.trimRareKeepOneWarning')}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setTrimOpen(false)}
                className="h-9 px-3 rounded-xl text-xs font-medium bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={trimPreview.groupsCount === 0}
                onClick={handleApplyTrimRare}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 disabled:pointer-events-none text-white shadow-xs transition-colors cursor-pointer"
              >
                <Scissors className="h-3.5 w-3.5 shrink-0" />
                <span>{t('palette.trimRareApply', { groups: trimPreview.groupsCount })}</span>
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/* Floating Block Picker Popover */}
      {pickerState && (
        <BlockPickerPopover
          group={pickerState.group}
          selectedBlockId={selectedBlocks[pickerState.group.id] ?? null}
          anchorEl={pickerState.anchorEl}
          locale={locale}
          labels={pickerLabels}
          onSelectBlock={(blockId) => setBlockForColorGroup(pickerState.group.id, blockId)}
          onClose={() => setPickerState(null)}
        />
      )}
    </div>
  );
};
