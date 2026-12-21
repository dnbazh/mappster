import type { CountDisplayMode, Locale, RgbTuple } from '../../types/mapart';

export const STACK_SIZE = 64;
export const SHULKER_STACKS = 27;
export const SHULKER_SIZE = STACK_SIZE * SHULKER_STACKS; // 1728 blocks per shulker box

export type CountUnitKind = 'shulker' | 'stack' | 'item';

export interface CountUnitPart {
  unit: CountUnitKind;
  value: number;
  formattedValue: string;
}

export interface DecomposedBlockCount {
  items: number;
  /** Whole stacks when decomposing into stacks + items (floor(items / 64)) */
  totalStacks: number;
  /** Remainder pieces after totalStacks (items % 64) */
  stacksRemainder: number;
  /** Whole shulker boxes (floor(items / 1728)) */
  shulkers: number;
  /** Remaining whole stacks after shulkers (floor((items % 1728) / 64)) */
  shulkerStacks: number;
  /** Remaining pieces after shulkers and stacks (items % 64) */
  shulkerItems: number;
}

function sanitizeNonNegativeInt(count: number): number {
  if (!Number.isFinite(count)) {
    return 0;
  }
  return Math.max(0, Math.floor(count));
}

const NUMBER_FORMATTERS: Record<Locale, Intl.NumberFormat> = {
  ru: new Intl.NumberFormat('ru-RU'),
  en: new Intl.NumberFormat('en-US'),
};

export function formatCountNumber(count: number, locale: Locale): string {
  const safeCount = sanitizeNonNegativeInt(count);
  return NUMBER_FORMATTERS[locale].format(safeCount);
}

export function decomposeBlockCount(count: number): DecomposedBlockCount {
  const items = sanitizeNonNegativeInt(count);
  const totalStacks = Math.floor(items / STACK_SIZE);
  const stacksRemainder = items % STACK_SIZE;
  const shulkers = Math.floor(items / SHULKER_SIZE);
  const afterShulkers = items % SHULKER_SIZE;
  const shulkerStacks = Math.floor(afterShulkers / STACK_SIZE);
  const shulkerItems = afterShulkers % STACK_SIZE;

  return {
    items,
    totalStacks,
    stacksRemainder,
    shulkers,
    shulkerStacks,
    shulkerItems,
  };
}

/**
 * Exact non-fractional unit breakdown for the chosen display mode.
 * Zero intermediate/trailing components are omitted; returns `[]` for 0 / invalid counts.
 */
export function getCountUnitParts(
  count: number,
  mode: CountDisplayMode,
  locale: Locale,
): CountUnitPart[] {
  const d = decomposeBlockCount(count);
  if (d.items === 0) {
    return [];
  }

  const parts: CountUnitPart[] = [];
  const push = (unit: CountUnitKind, value: number) => {
    if (value > 0) {
      parts.push({
        unit,
        value,
        formattedValue: formatCountNumber(value, locale),
      });
    }
  };

  switch (mode) {
    case 'items':
      push('item', d.items);
      break;
    case 'stacks':
      push('stack', d.totalStacks);
      push('item', d.stacksRemainder);
      break;
    case 'shulkers':
      push('shulker', d.shulkers);
      push('stack', d.shulkerStacks);
      push('item', d.shulkerItems);
      break;
  }

  return parts;
}

function getShortUnitLabel(unit: CountUnitKind, locale: Locale): string {
  if (locale === 'ru') {
    switch (unit) {
      case 'shulker':
        return 'шк.';
      case 'stack':
        return 'ст.';
      case 'item':
        return 'шт.';
    }
  }
  switch (unit) {
    case 'shulker':
      return 'sb';
    case 'stack':
      return 'st';
    case 'item':
      return 'pcs';
  }
}

export function formatCountPartsText(parts: readonly CountUnitPart[], locale: Locale): string {
  if (parts.length === 0) {
    return '0';
  }
  return parts.map((p) => `${p.formattedValue} ${getShortUnitLabel(p.unit, locale)}`).join(' ');
}

/**
 * Human-readable hover tooltip summarizing pieces, stacks, and shulkers without redundant entries.
 */
export function formatCountTooltip(count: number, locale: Locale): string {
  const safeCount = sanitizeNonNegativeInt(count);
  if (safeCount === 0) {
    return '0';
  }

  const segments: string[] = [
    formatCountPartsText(getCountUnitParts(safeCount, 'items', locale), locale),
  ];

  if (safeCount >= STACK_SIZE) {
    segments.push(formatCountPartsText(getCountUnitParts(safeCount, 'stacks', locale), locale));
  }

  if (safeCount >= SHULKER_SIZE) {
    segments.push(formatCountPartsText(getCountUnitParts(safeCount, 'shulkers', locale), locale));
  }

  return segments.join(' • ');
}

export function rgbToCss(rgb: RgbTuple): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

/**
 * Perceptual HSL-like hue/lightness sort key so sorting by "Color" orders palette smoothly.
 */
export function rgbToColorSortKey([r, g, b]: RgbTuple): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const lightness = (max + min) / 2;

  // Put low-saturation grays cleanly grouped at the start by lightness
  if (delta < 0.08) {
    return lightness * 100;
  }

  let hue = 0;
  if (max === rn) {
    hue = ((gn - bn) / delta) % 6;
  } else if (max === gn) {
    hue = (bn - rn) / delta + 2;
  } else {
    hue = (rn - gn) / delta + 4;
  }
  hue = (hue * 60 + 360) % 360;
  return 1000 + hue * 10 + lightness;
}
