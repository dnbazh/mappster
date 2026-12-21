import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Minus,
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
import { BlockPickerPopover } from './BlockPickerPopover';
import { CountUnitIcon } from './CountUnitIcons';
import {
  formatCountPartsText,
  formatCountTooltip,
  getCountUnitParts,
  rgbToColorSortKey,
  rgbToCss,
  type CountUnitKind,
} from './formatCounts';
import { PresetManager } from './PresetManager';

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

  const toggleColorGroup = useMapartStore((s) => s.toggleColorGroup);
  const setBlockForColorGroup = useMapartStore((s) => s.setBlockForColorGroup);
  const enableAllColorGroups = useMapartStore((s) => s.enableAllColorGroups);
  const disableAllColorGroups = useMapartStore((s) => s.disableAllColorGroups);
  const setPaletteSort = useMapartStore((s) => s.setPaletteSort);
  const setPaletteSearch = useMapartStore((s) => s.setPaletteSearch);
  const setCountDisplayMode = useMapartStore((s) => s.setCountDisplayMode);
  const setActiveColor = useMapartStore((s) => s.setActiveColor);
  const setActiveTool = useMapartStore((s) => s.setActiveTool);

  const [pickerState, setPickerState] = useState<{
    group: ColorGroup;
    anchorEl: HTMLElement;
  } | null>(null);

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
                  isActiveGroup
                    ? 'bg-indigo-500/10 ring-1 ring-indigo-500/30'
                    : 'hover:bg-[var(--bg-hover)]/75'
                } ${!isEnabled ? 'opacity-50' : ''}`}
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
              </div>
            );
          })
        )}
      </div>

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
