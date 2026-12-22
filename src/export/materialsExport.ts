import {
  decomposeBlockCount,
  formatCountNumber,
  formatCountPartsText,
  getCountUnitParts,
  type CountUnitKind,
} from '../components/palette/formatCounts';
import {
  BLOCK_BY_ID,
  COLOR_GROUP_BY_ID,
  PALETTE_DATA,
} from '../data/paletteLoader';
import type {
  Locale,
  MaterialCounts,
  ThemeMode,
} from '../types/mapart';

export interface MaterialExportEntry {
  key: string;
  blockId: string;
  nameEn: string;
  nameRu: string;
  displayName: string;
  count: number;
  isSupport: boolean;
  colorGroupId: number | null;
  colorRgb: [number, number, number] | null;
  atlas: [number, number] | null;
}

export interface BuildMaterialEntriesParams {
  materialCounts: MaterialCounts;
  selectedBlocks: Record<number, string | null>;
  rememberedBlocks: Record<number, string>;
  supportBlockId: string;
  locale: Locale;
}

export interface FormatMaterialsMarkdownParams {
  entries: readonly MaterialExportEntry[];
  title: string;
  mapSizeX: number;
  mapSizeY: number;
  totalBlocks: number;
  locale: Locale;
}

export interface FormatMaterialsCsvParams {
  entries: readonly MaterialExportEntry[];
  locale: Locale;
}

export interface RenderMaterialsCardParams {
  entries: readonly MaterialExportEntry[];
  title: string;
  mapSizeX: number;
  mapSizeY: number;
  totalBlocks: number;
  resolvedRgba: Uint8ClampedArray;
  width: number;
  height: number;
  locale: Locale;
  theme?: ThemeMode;
}

function normalizeSupportBlockId(rawId: string): string {
  const trimmed = rawId.trim().toLowerCase();
  if (!trimmed) {
    return 'cobblestone';
  }
  return trimmed.startsWith('minecraft:') ? trimmed.slice('minecraft:'.length) : trimmed;
}

/**
 * Builds a sorted list of material entries for all active color groups (`count > 0`)
 * plus a separate row for support blocks when `materialCounts.supportBlocks > 0`.
 */
export function buildMaterialEntries(
  params: BuildMaterialEntriesParams,
): MaterialExportEntry[] {
  const {
    materialCounts,
    selectedBlocks,
    rememberedBlocks,
    supportBlockId,
    locale,
  } = params;

  const entries: MaterialExportEntry[] = [];

  for (const [rawGroupId, rawCount] of Object.entries(materialCounts.byColorGroup)) {
    const count = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
    if (count <= 0) {
      continue;
    }

    const colorGroupId = Number(rawGroupId);
    const group = COLOR_GROUP_BY_ID.get(colorGroupId);
    if (!group || group.blocks.length === 0) {
      continue;
    }

    const pickedId =
      selectedBlocks[colorGroupId] ??
      rememberedBlocks[colorGroupId] ??
      group.blocks[0].id;

    const block =
      group.blocks.find((b) => b.id === pickedId) ??
      BLOCK_BY_ID.get(pickedId)?.block ??
      group.blocks[0];

    const displayName = locale === 'ru' ? block.nameRu : block.nameEn;
    const mcBlockId = block.mcId ?? block.id;

    entries.push({
      key: `group:${colorGroupId}:${block.id}`,
      blockId: mcBlockId,
      nameEn: block.nameEn,
      nameRu: block.nameRu,
      displayName,
      count,
      isSupport: false,
      colorGroupId,
      colorRgb: [
        group.tones.normal[0],
        group.tones.normal[1],
        group.tones.normal[2],
      ],
      atlas: [block.atlas[0], block.atlas[1]],
    });
  }

  const supportCount = Number.isFinite(materialCounts.supportBlocks)
    ? Math.floor(materialCounts.supportBlocks)
    : 0;

  if (supportCount > 0) {
    const cleanSupportId = normalizeSupportBlockId(supportBlockId);
    const supportInfo = BLOCK_BY_ID.get(cleanSupportId);
    const resolvedSupportId = supportInfo?.block.mcId ?? cleanSupportId;
    const nameEn = supportInfo?.block.nameEn ?? resolvedSupportId;
    const nameRu = supportInfo?.block.nameRu ?? resolvedSupportId;
    const baseName = locale === 'ru' ? nameRu : nameEn;
    const displayName =
      locale === 'ru' ? `${baseName} (подложка)` : `${baseName} (support)`;

    entries.push({
      key: `support:${resolvedSupportId}`,
      blockId: resolvedSupportId,
      nameEn,
      nameRu,
      displayName,
      count: supportCount,
      isSupport: true,
      colorGroupId: null,
      colorRgb: supportInfo
        ? [
            supportInfo.group.tones.normal[0],
            supportInfo.group.tones.normal[1],
            supportInfo.group.tones.normal[2],
          ]
        : null,
      atlas: supportInfo
        ? [supportInfo.block.atlas[0], supportInfo.block.atlas[1]]
        : null,
    });
  }

  const sortLocale = locale === 'ru' ? 'ru' : 'en';
  entries.sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count;
    }
    if (a.isSupport !== b.isSupport) {
      return a.isSupport ? 1 : -1;
    }
    return a.displayName.localeCompare(b.displayName, sortLocale);
  });

  return entries;
}

/**
 * Formats a block count into shulkers (1728), stacks (64), and pieces (1),
 * omitting zero units except when `count <= 0` (`0 шт.` / `0 pcs`).
 */
export function formatShulkerBreakdown(count: number, locale: Locale): string {
  const parts = getCountUnitParts(count, 'shulkers', locale);
  if (parts.length === 0) {
    return locale === 'ru' ? '0 шт.' : '0 pcs';
  }
  return formatCountPartsText(parts, locale);
}

function escapeMarkdownCell(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function sanitizeSingleLine(text: string, fallback: string): string {
  const cleaned = text.replace(/\r?\n/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Formats materials list as a clean GitHub-Flavored Markdown table with header,
 * map subtitle, escaped block names, and bold total row.
 */
export function formatMaterialsMarkdown(
  params: FormatMaterialsMarkdownParams,
): string {
  const { entries, title, mapSizeX, mapSizeY, totalBlocks, locale } = params;
  const safeTitle = sanitizeSingleLine(
    title,
    locale === 'ru' ? 'Список материалов' : 'Materials List',
  );
  const pixelW = mapSizeX * 128;
  const pixelH = mapSizeY * 128;
  const totalFormatted = formatCountNumber(totalBlocks, locale);
  const totalShulkers = formatShulkerBreakdown(totalBlocks, locale);

  const subtitle =
    locale === 'ru'
      ? `${mapSizeX}×${mapSizeY} карт (${pixelW}×${pixelH}) • ${entries.length} материалов • ${totalFormatted} блоков (${totalShulkers})`
      : `${mapSizeX}×${mapSizeY} maps (${pixelW}×${pixelH}) • ${entries.length} materials • ${totalFormatted} blocks (${totalShulkers})`;

  const headerRow =
    locale === 'ru'
      ? '| Блок | ID блока | Шалкеры / Стаки | Кол-во | Роль |'
      : '| Block | Block ID | Shulkers / Stacks | Count | Role |';

  const separatorRow = '| --- | --- | --- | ---: | --- |';

  const lines: string[] = [
    `# ${safeTitle}`,
    '',
    subtitle,
    '',
    headerRow,
    separatorRow,
  ];

  for (const entry of entries) {
    const blockName = escapeMarkdownCell(entry.displayName);
    const blockId = `\`minecraft:${escapeMarkdownCell(entry.blockId)}\``;
    const breakdown = formatShulkerBreakdown(entry.count, locale);
    const countText = formatCountNumber(entry.count, locale);
    const role = entry.isSupport
      ? locale === 'ru'
        ? 'Подложка'
        : 'Support'
      : locale === 'ru'
        ? 'Карта'
        : 'Map';
    lines.push(`| ${blockName} | ${blockId} | ${breakdown} | ${countText} | ${role} |`);
  }

  const totalLabel = locale === 'ru' ? 'Итого' : 'Total';
  lines.push(
    `| **${totalLabel}** | | **${totalShulkers}** | **${totalFormatted}** | |`,
  );

  return `${lines.join('\n')}\n`;
}

function escapeCsvField(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Formats materials list as strict RFC-4180 CSV prefixed with a UTF-8 BOM (`\uFEFF`)
 * for seamless Excel / LibreOffice / Google Sheets import.
 */
export function formatMaterialsCsv(params: FormatMaterialsCsvParams): string {
  const { entries, locale } = params;

  const headers =
    locale === 'ru'
      ? ['Блок', 'ID блока', 'Количество', 'Шалкеры', 'Стаки', 'Штуки', 'Разбивка', 'Роль']
      : ['Block', 'Block ID', 'Count', 'Shulkers', 'Stacks', 'Items', 'Breakdown', 'Role'];

  const rows: string[] = [headers.map(escapeCsvField).join(',')];

  for (const entry of entries) {
    const d = decomposeBlockCount(entry.count);
    const role = entry.isSupport
      ? locale === 'ru'
        ? 'Подложка'
        : 'Support'
      : locale === 'ru'
        ? 'Карта'
        : 'Map';

    rows.push(
      [
        entry.displayName,
        `minecraft:${entry.blockId}`,
        d.items,
        d.shulkers,
        d.shulkerStacks,
        d.shulkerItems,
        formatShulkerBreakdown(entry.count, locale),
        role,
      ]
        .map(escapeCsvField)
        .join(','),
    );
  }

  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

let cachedAtlasImage: HTMLImageElement | null = null;

function loadAtlasImage(): Promise<HTMLImageElement | null> {
  if (cachedAtlasImage && cachedAtlasImage.complete && cachedAtlasImage.naturalWidth > 0) {
    return Promise.resolve(cachedAtlasImage);
  }
  if (typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result) {
        cachedAtlasImage = result;
      }
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), 4000);
    img.onload = () => finish(img.naturalWidth > 0 ? img : null);
    img.onerror = () => finish(null);
    img.src = `./${PALETTE_DATA.atlas.path}`;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  const ellipsis = '…';
  const ellipsisWidth = ctx.measureText(ellipsis).width;
  if (ellipsisWidth >= maxWidth) {
    return ellipsis;
  }
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid)).width + ellipsisWidth <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, lo).trimEnd()}${ellipsis}`;
}

function drawMiniUnitIcon(
  ctx: CanvasRenderingContext2D,
  unit: CountUnitKind,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 16;
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (unit === 'shulker') {
    // Shulker box silhouette
    ctx.globalAlpha = 0.24;
    drawRoundedRectPath(ctx, 2, 2, 12, 12, 2);
    ctx.fill();

    ctx.globalAlpha = 0.48;
    drawRoundedRectPath(ctx, 2.7, 2.7, 10.6, 4.8, 1.3);
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.4;
    drawRoundedRectPath(ctx, 2, 2, 12, 12, 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(2, 8.2);
    ctx.lineTo(14, 8.2);
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawRoundedRectPath(ctx, 6.6, 6.8, 2.8, 2.8, 0.5);
    ctx.fill();
  } else if (unit === 'stack') {
    // Three isometric stacked layers
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(8, 1.8);
    ctx.lineTo(14, 4.9);
    ctx.lineTo(8, 8);
    ctx.lineTo(2, 4.9);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(2, 8);
    ctx.lineTo(8, 11.1);
    ctx.lineTo(14, 8);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(2, 11.1);
    ctx.lineTo(8, 14.2);
    ctx.lineTo(14, 11.1);
    ctx.stroke();
  } else {
    // Single isometric Minecraft block cube
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(8, 2);
    ctx.lineTo(13.5, 5.1);
    ctx.lineTo(8, 8.2);
    ctx.lineTo(2.5, 5.1);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = 0.26;
    ctx.beginPath();
    ctx.moveTo(13.5, 5.1);
    ctx.lineTo(8, 8.2);
    ctx.lineTo(8, 14);
    ctx.lineTo(13.5, 10.9);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(8, 2);
    ctx.lineTo(13.5, 5.1);
    ctx.lineTo(13.5, 10.9);
    ctx.lineTo(8, 14);
    ctx.lineTo(2.5, 10.9);
    ctx.lineTo(2.5, 5.1);
    ctx.closePath();
    ctx.stroke();

    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(2.5, 5.1);
    ctx.lineTo(8, 8.2);
    ctx.lineTo(13.5, 5.1);
    ctx.moveTo(8, 8.2);
    ctx.lineTo(8, 14);
    ctx.stroke();
  }

  ctx.restore();
}

function getCardUnitColor(unit: CountUnitKind, isLight: boolean): string {
  switch (unit) {
    case 'shulker':
      return isLight ? '#9333ea' : '#c084fc';
    case 'stack':
      return isLight ? '#0284c7' : '#38bdf8';
    case 'item':
      return isLight ? '#0891b2' : '#22d3ee';
  }
}

function getShortUnitSuffix(unit: CountUnitKind, locale: Locale): string {
  if (locale === 'ru') {
    if (unit === 'shulker') return 'шк.';
    if (unit === 'stack') return 'ст.';
    return 'шт.';
  }
  if (unit === 'shulker') return 'sb';
  if (unit === 'stack') return 'st';
  return 'pcs';
}

function buildMapartTempCanvas(
  resolvedRgba: Uint8ClampedArray,
  width: number,
  height: number,
): HTMLCanvasElement | null {
  if (
    typeof document === 'undefined' ||
    width <= 0 ||
    height <= 0 ||
    resolvedRgba.length < width * height * 4
  ) {
    return null;
  }
  const tmp = document.createElement('canvas');
  tmp.width = width;
  tmp.height = height;
  const tctx = tmp.getContext('2d');
  if (!tctx || typeof ImageData === 'undefined') {
    return null;
  }
  const rgbaCopy = new Uint8ClampedArray(width * height * 4);
  rgbaCopy.set(resolvedRgba.subarray(0, width * height * 4));
  tctx.putImageData(new ImageData(rgbaCopy, width, height), 0, 0);
  return tmp;
}

/**
 * Renders a high-resolution studio infographic card of the mapart materials list
 * over a softly blurred frosted mapart background.
 */
export async function renderMaterialsCardCanvas(
  params: RenderMaterialsCardParams,
): Promise<HTMLCanvasElement> {
  if (typeof document === 'undefined') {
    throw new Error('renderMaterialsCardCanvas requires a browser DOM environment');
  }

  const {
    entries,
    title,
    mapSizeX,
    mapSizeY,
    totalBlocks,
    resolvedRgba,
    width,
    height,
    locale,
    theme = 'dark',
  } = params;

  const isLight = theme === 'light';
  const cols = entries.length > 14 ? 2 : 1;
  const cardWidth = cols === 2 ? 1280 : 960;

  const outerPad = 32;
  const headerHeight = 148;
  const sectionGap = 20;
  const rowHeight = 42;
  const rowGap = 7;
  const colGap = 14;
  const footerHeight = 62;
  const maxCanvasHeight = 3600;

  const rawRows = entries.length === 0 ? 1 : Math.ceil(entries.length / cols);
  const maxAllowedRows = Math.max(
    1,
    Math.floor(
      (maxCanvasHeight - outerPad * 2 - headerHeight - sectionGap * 2 - footerHeight) /
        (rowHeight + rowGap),
    ),
  );
  const visibleRows = Math.min(rawRows, maxAllowedRows);
  const maxVisibleEntries = visibleRows * cols;
  const displayedEntries =
    entries.length > maxVisibleEntries
      ? entries.slice(0, maxVisibleEntries - 1)
      : entries;
  const overflowCount = Math.max(0, entries.length - displayedEntries.length);

  const listHeight =
    entries.length === 0
      ? 100
      : visibleRows * rowHeight + Math.max(0, visibleRows - 1) * rowGap;

  const cardHeight =
    outerPad * 2 +
    headerHeight +
    sectionGap +
    listHeight +
    sectionGap +
    footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = cardWidth;
  canvas.height = cardHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context');
  }

  const [atlasImg] = await Promise.all([loadAtlasImage()]);
  const mapartCanvas = buildMapartTempCanvas(resolvedRgba, width, height);

  // 1. Base solid fallback
  ctx.fillStyle = isLight ? '#e8eef8' : '#0b0e18';
  ctx.fillRect(0, 0, cardWidth, cardHeight);

  // 2. Blurred mapart cover background (expanded rect prevents blurred edge transparency bleed)
  if (mapartCanvas) {
    ctx.save();
    const bleed = 64;
    const targetW = cardWidth + bleed * 2;
    const targetH = cardHeight + bleed * 2;
    const coverScale = Math.max(targetW / width, targetH / height);
    const drawW = width * coverScale;
    const drawH = height * coverScale;
    const drawX = (cardWidth - drawW) / 2;
    const drawY = (cardHeight - drawH) / 2;
    ctx.filter = 'blur(26px)';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(mapartCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();
    ctx.filter = 'none';
  }

  // 3. Rich translucent frosted gradient backdrop for crisp contrast on any art
  const bgGrad = ctx.createLinearGradient(0, 0, cardWidth, cardHeight);
  if (isLight) {
    bgGrad.addColorStop(0, 'rgba(244, 247, 253, 0.84)');
    bgGrad.addColorStop(1, 'rgba(232, 238, 249, 0.91)');
  } else {
    bgGrad.addColorStop(0, 'rgba(11, 14, 24, 0.78)');
    bgGrad.addColorStop(1, 'rgba(15, 20, 34, 0.86)');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, cardWidth, cardHeight);

  // Subtle ambient corner vignette / accent glow
  const accentGlow = ctx.createRadialGradient(
    outerPad + 80,
    outerPad + 60,
    10,
    outerPad + 80,
    outerPad + 60,
    380,
  );
  accentGlow.addColorStop(
    0,
    isLight ? 'rgba(99, 102, 241, 0.12)' : 'rgba(99, 102, 241, 0.16)',
  );
  accentGlow.addColorStop(1, 'rgba(99, 102, 241, 0)');
  ctx.fillStyle = accentGlow;
  ctx.fillRect(0, 0, cardWidth, cardHeight);

  // Outer card frame border
  drawRoundedRectPath(ctx, 1, 1, cardWidth - 2, cardHeight - 2, 20);
  ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.10)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const contentX = outerPad;
  const contentW = cardWidth - outerPad * 2;
  const fontSans =
    'Inter, "Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  const fontMono =
    '"JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  // 4. Header card
  const headerY = outerPad;
  drawRoundedRectPath(ctx, contentX, headerY, contentW, headerHeight, 18);
  ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.10)' : 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Miniature crisp mapart preview (up to 112x112, aspect-preserved)
  const previewBoxSize = 112;
  const previewBoxX = contentX + 18;
  const previewBoxY = headerY + Math.floor((headerHeight - previewBoxSize) / 2);

  ctx.save();
  drawRoundedRectPath(
    ctx,
    previewBoxX,
    previewBoxY,
    previewBoxSize,
    previewBoxSize,
    12,
  );
  ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(9, 12, 20, 0.7)';
  ctx.fill();
  ctx.clip();

  // Subtle checkerboard inside preview frame
  const checker = 8;
  for (let cy = 0; cy < previewBoxSize; cy += checker) {
    for (let cx = 0; cx < previewBoxSize; cx += checker) {
      const darkCell = ((cx / checker + cy / checker) & 1) === 0;
      ctx.fillStyle = isLight
        ? darkCell
          ? 'rgba(148, 163, 184, 0.18)'
          : 'rgba(255, 255, 255, 0.35)'
        : darkCell
          ? 'rgba(255, 255, 255, 0.04)'
          : 'rgba(0, 0, 0, 0.12)';
      ctx.fillRect(previewBoxX + cx, previewBoxY + cy, checker, checker);
    }
  }

  if (mapartCanvas) {
    const pad = 4;
    const avail = previewBoxSize - pad * 2;
    const scale = Math.min(avail / width, avail / height);
    const thumbW = Math.max(1, Math.round(width * scale));
    const thumbH = Math.max(1, Math.round(height * scale));
    const thumbX = previewBoxX + Math.floor((previewBoxSize - thumbW) / 2);
    const thumbY = previewBoxY + Math.floor((previewBoxSize - thumbH) / 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(mapartCanvas, thumbX, thumbY, thumbW, thumbH);
  }
  ctx.restore();

  drawRoundedRectPath(
    ctx,
    previewBoxX,
    previewBoxY,
    previewBoxSize,
    previewBoxSize,
    12,
  );
  ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.15)' : 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Header text block
  const headerTextX = previewBoxX + previewBoxSize + 22;
  const headerTextMaxW = contentX + contentW - 22 - headerTextX;
  const safeTitle = sanitizeSingleLine(
    title,
    locale === 'ru' ? 'Мапарт' : 'Mapart',
  );

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
  ctx.font = `700 28px ${fontSans}`;
  ctx.fillText(truncateText(ctx, safeTitle, headerTextMaxW), headerTextX, headerY + 54);

  const pixelW = mapSizeX * 128;
  const pixelH = mapSizeY * 128;
  const totalFormatted = formatCountNumber(totalBlocks, locale);
  const shulkerSummary = formatShulkerBreakdown(totalBlocks, locale);
  const subtitleText =
    locale === 'ru'
      ? `${mapSizeX}×${mapSizeY} карт (${pixelW}×${pixelH}) • ${totalFormatted} блоков • ${shulkerSummary}`
      : `${mapSizeX}×${mapSizeY} maps (${pixelW}×${pixelH}) • ${totalFormatted} blocks • ${shulkerSummary}`;

  ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
  ctx.font = `500 15px ${fontSans}`;
  ctx.fillText(
    truncateText(ctx, subtitleText, headerTextMaxW),
    headerTextX,
    headerY + 84,
  );

  // Subtle summary pill inside header
  const pillLabel =
    locale === 'ru'
      ? `Материалов: ${entries.length}`
      : `Materials: ${entries.length}`;
  ctx.font = `600 12px ${fontSans}`;
  const pillW = ctx.measureText(pillLabel).width + 22;
  const pillY = headerY + 100;
  drawRoundedRectPath(ctx, headerTextX, pillY, pillW, 24, 12);
  ctx.fillStyle = isLight
    ? 'rgba(99, 102, 241, 0.12)'
    : 'rgba(129, 140, 248, 0.16)';
  ctx.fill();
  ctx.strokeStyle = isLight
    ? 'rgba(99, 102, 241, 0.25)'
    : 'rgba(129, 140, 248, 0.30)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = isLight ? '#4338ca' : '#c7d2fe';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillLabel, headerTextX + 11, pillY + 12.5);

  // 5. Material rows grid
  const gridTop = headerY + headerHeight + sectionGap;

  if (entries.length === 0) {
    drawRoundedRectPath(ctx, contentX, gridTop, contentW, listHeight, 14);
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.04)';
    ctx.fill();
    ctx.fillStyle = isLight ? '#64748b' : '#94a3b8';
    ctx.font = `500 16px ${fontSans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      locale === 'ru' ? 'Нет блоков для отображения' : 'No blocks to display',
      contentX + contentW / 2,
      gridTop + listHeight / 2,
    );
  } else {
    const colWidth =
      cols === 1 ? contentW : Math.floor((contentW - colGap) / 2);
    const tileSize = PALETTE_DATA.atlas.tileSize;
    const rowsPerCol = visibleRows;

    const drawMaterialRow = (
      entry: MaterialExportEntry,
      rx: number,
      ry: number,
      rw: number,
    ) => {
      drawRoundedRectPath(ctx, rx, ry, rw, rowHeight, 10);
      if (entry.isSupport) {
        ctx.fillStyle = isLight
          ? 'rgba(245, 158, 11, 0.13)'
          : 'rgba(245, 158, 11, 0.14)';
        ctx.fill();
        ctx.strokeStyle = isLight
          ? 'rgba(217, 119, 6, 0.35)'
          : 'rgba(251, 191, 36, 0.35)';
      } else {
        ctx.fillStyle = isLight
          ? 'rgba(255, 255, 255, 0.68)'
          : 'rgba(255, 255, 255, 0.055)';
        ctx.fill();
        ctx.strokeStyle = isLight
          ? 'rgba(15, 23, 42, 0.08)'
          : 'rgba(255, 255, 255, 0.08)';
      }
      ctx.lineWidth = 1;
      ctx.stroke();

      // 22x22 crisp block sprite (or color swatch fallback)
      const spriteSize = 22;
      const spriteX = rx + 11;
      const spriteY = ry + Math.floor((rowHeight - spriteSize) / 2);

      ctx.save();
      drawRoundedRectPath(ctx, spriteX, spriteY, spriteSize, spriteSize, 5);
      ctx.clip();
      if (atlasImg && entry.atlas) {
        const [col, row] = entry.atlas;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          atlasImg,
          col * tileSize,
          row * tileSize,
          tileSize,
          tileSize,
          spriteX,
          spriteY,
          spriteSize,
          spriteSize,
        );
      } else if (entry.colorRgb) {
        const [r, g, b] = entry.colorRgb;
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        ctx.fillRect(spriteX, spriteY, spriteSize, spriteSize);
      } else {
        ctx.fillStyle = isLight ? '#cbd5e1' : '#334155';
        ctx.fillRect(spriteX, spriteY, spriteSize, spriteSize);
      }
      ctx.restore();

      drawRoundedRectPath(ctx, spriteX, spriteY, spriteSize, spriteSize, 5);
      ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Right-aligned exact monospace piece count
      const midY = ry + rowHeight / 2;
      const rightPad = 12;
      const countStr = formatCountNumber(entry.count, locale);
      ctx.font = `600 13px ${fontMono}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isLight ? '#0f172a' : '#f1f5f9';
      const countColWidth = Math.max(74, Math.ceil(ctx.measureText(countStr).width) + 6);
      const countRightX = rx + rw - rightPad;
      ctx.fillText(countStr, countRightX, midY + 0.5);

      // Breakdown parts with crisp vector icons to the left of exact count
      const parts = getCountUnitParts(entry.count, 'shulkers', locale);
      let cursorRight = countRightX - countColWidth - 10;
      const iconSize = 13;

      ctx.font = `600 12px ${fontSans}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (let p = parts.length - 1; p >= 0; p--) {
        const part = parts[p];
        const unitColor = getCardUnitColor(part.unit, isLight);
        const label = `${part.formattedValue} ${getShortUnitSuffix(part.unit, locale)}`;
        const labelW = ctx.measureText(label).width;

        ctx.fillStyle = isLight ? '#334155' : '#cbd5e1';
        ctx.fillText(label, cursorRight, midY + 0.5);

        const iconX = cursorRight - labelW - 4 - iconSize;
        const iconY = midY - iconSize / 2;
        drawMiniUnitIcon(ctx, part.unit, iconX, iconY, iconSize, unitColor);

        cursorRight = iconX - 10;
      }

      // Left-aligned block name (truncated cleanly before breakdown icons)
      const nameX = spriteX + spriteSize + 10;
      const maxNameW = Math.max(40, cursorRight - nameX - 4);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `600 13.5px ${fontSans}`;
      ctx.fillStyle = entry.isSupport
        ? isLight
          ? '#92400e'
          : '#fde68a'
        : isLight
          ? '#0f172a'
          : '#f8fafc';
      ctx.fillText(truncateText(ctx, entry.displayName, maxNameW), nameX, midY + 0.5);
    };

    for (let i = 0; i < displayedEntries.length; i++) {
      const col = Math.floor(i / rowsPerCol);
      const row = i % rowsPerCol;
      const rx = contentX + col * (colWidth + colGap);
      const ry = gridTop + row * (rowHeight + rowGap);
      drawMaterialRow(displayedEntries[i], rx, ry, colWidth);
    }

    if (overflowCount > 0) {
      const idx = displayedEntries.length;
      const col = Math.floor(idx / rowsPerCol);
      const row = idx % rowsPerCol;
      const rx = contentX + col * (colWidth + colGap);
      const ry = gridTop + row * (rowHeight + rowGap);
      drawRoundedRectPath(ctx, rx, ry, colWidth, rowHeight, 10);
      ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.04)';
      ctx.fill();
      ctx.fillStyle = isLight ? '#475569' : '#94a3b8';
      ctx.font = `600 13px ${fontSans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        locale === 'ru'
          ? `+ ещё ${overflowCount} материалов`
          : `+ ${overflowCount} more materials`,
        rx + colWidth / 2,
        ry + rowHeight / 2,
      );
    }
  }

  // 6. Footer with divider, totals, and Mappster credit
  const footerTop = gridTop + listHeight + sectionGap;
  ctx.beginPath();
  ctx.moveTo(contentX, footerTop);
  ctx.lineTo(contentX + contentW, footerTop);
  ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const footerMidY = footerTop + Math.floor(footerHeight / 2) + 4;
  const footerTotalText =
    locale === 'ru'
      ? `Итого: ${totalFormatted} блоков (${shulkerSummary})`
      : `Total: ${totalFormatted} blocks (${shulkerSummary})`;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `600 15px ${fontSans}`;
  ctx.fillStyle = isLight ? '#0f172a' : '#f1f5f9';
  ctx.fillText(footerTotalText, contentX + 4, footerMidY);

  ctx.textAlign = 'right';
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillStyle = isLight ? '#4f46e5' : '#818cf8';
  ctx.fillText('Mappster', contentX + contentW - 4, footerMidY);

  return canvas;
}

/**
 * Encodes an HTMLCanvasElement to a PNG Blob.
 */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode canvas to PNG Blob'));
      }
    }, 'image/png');
  });
}

/**
 * Encodes an HTMLCanvasElement to raw PNG bytes (`Uint8Array`).
 */
export async function canvasToPngUint8Array(
  canvas: HTMLCanvasElement,
): Promise<Uint8Array> {
  const blob = await canvasToPngBlob(canvas);
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}
