export const LITEMATIC_PREVIEW_SIZE = 140;

export interface PreviewHighlightSegment {
  mapSizeX: number;
  mapSizeY: number;
  segX: number;
  segY: number;
}

const BACKDROP_R = 18; // #12151d
const BACKDROP_G = 21;
const BACKDROP_B = 29;

const CHECKER_A_R = 38; // #262b38
const CHECKER_A_G = 43;
const CHECKER_A_B = 56;

const CHECKER_B_R = 28; // #1c202b
const CHECKER_B_G = 32;
const CHECKER_B_B = 43;

const GRID_R = 68;
const GRID_G = 78;
const GRID_B = 102;

const FRAME_R = 34; // #22d3ee vivid cyan
const FRAME_G = 211;
const FRAME_B = 238;

const CORNER_R = 251; // #fbbf24 warm amber corner accents
const CORNER_G = 191;
const CORNER_B = 36;

const SHADOW_R = 10;
const SHADOW_G = 12;
const SHADOW_B = 18;

function packArgb(a: number, r: number, g: number, b: number): number {
  return (
    ((a & 0xff) << 24) |
    ((r & 0xff) << 16) |
    ((g & 0xff) << 8) |
    (b & 0xff)
  );
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * Generates Litematica-compatible 140x140 signed 32-bit ARGB PreviewImageData.
 * When `highlightSegment` is set, dims/desaturates surrounding segments, draws
 * a subtle map grid, renders the active tile at 100% crisp brightness, and frames
 * it with a high-contrast 2px cyan/amber highlight border.
 */
export function generateLitematicPreviewData(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  highlightSegment?: PreviewHighlightSegment,
): Int32Array {
  const S = LITEMATIC_PREVIEW_SIZE;
  const out = new Int32Array(S * S);
  const backdropArgb = packArgb(255, BACKDROP_R, BACKDROP_G, BACKDROP_B);
  out.fill(backdropArgb);

  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return out;
  }

  const pad = highlightSegment ? 4 : 2;
  const avail = S - pad * 2;
  const scale = Math.min(avail / width, avail / height);
  const drawW = Math.max(1, Math.round(width * scale));
  const drawH = Math.max(1, Math.round(height * scale));
  const offsetX = Math.floor((S - drawW) / 2);
  const offsetY = Math.floor((S - drawH) / 2);

  let segX0 = offsetX;
  let segX1 = offsetX + drawW;
  let segY0 = offsetY;
  let segY1 = offsetY + drawH;

  const hasHighlight =
    highlightSegment !== undefined &&
    highlightSegment.mapSizeX > 0 &&
    highlightSegment.mapSizeY > 0;

  if (hasHighlight) {
    const { mapSizeX, mapSizeY, segX, segY } = highlightSegment;
    segX0 = offsetX + Math.round((segX * drawW) / mapSizeX);
    segX1 = Math.max(segX0 + 1, offsetX + Math.round(((segX + 1) * drawW) / mapSizeX));
    segY0 = offsetY + Math.round((segY * drawH) / mapSizeY);
    segY1 = Math.max(segY0 + 1, offsetY + Math.round(((segY + 1) * drawH) / mapSizeY));
  }

  // Render area-averaged art thumbnail onto dark slate + alpha checkerboard
  for (let dy = 0; dy < drawH; dy++) {
    const py = offsetY + dy;
    const syStart = Math.floor((dy * height) / drawH);
    const syEnd = Math.max(syStart + 1, Math.min(height, Math.ceil(((dy + 1) * height) / drawH)));

    for (let dx = 0; dx < drawW; dx++) {
      const px = offsetX + dx;
      const sxStart = Math.floor((dx * width) / drawW);
      const sxEnd = Math.max(sxStart + 1, Math.min(width, Math.ceil(((dx + 1) * width) / drawW)));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;

      for (let sy = syStart; sy < syEnd; sy++) {
        const rowOff = sy * width;
        for (let sx = sxStart; sx < sxEnd; sx++) {
          const i4 = (rowOff + sx) * 4;
          const a = rgba[i4 + 3];
          sumR += rgba[i4] * a;
          sumG += rgba[i4 + 1] * a;
          sumB += rgba[i4 + 2] * a;
          sumA += a;
          count++;
        }
      }

      const avgAlpha = count > 0 ? sumA / (count * 255) : 0;
      let srcR = 0;
      let srcG = 0;
      let srcB = 0;
      if (sumA > 0) {
        srcR = sumR / sumA;
        srcG = sumG / sumA;
        srcB = sumB / sumA;
      }

      const isLightChecker = (((px >> 2) + (py >> 2)) & 1) === 0;
      const bgR = isLightChecker ? CHECKER_A_R : CHECKER_B_R;
      const bgG = isLightChecker ? CHECKER_A_G : CHECKER_B_G;
      const bgB = isLightChecker ? CHECKER_A_B : CHECKER_B_B;

      let r = srcR * avgAlpha + bgR * (1 - avgAlpha);
      let g = srcG * avgAlpha + bgG * (1 - avgAlpha);
      let b = srcB * avgAlpha + bgB * (1 - avgAlpha);

      if (hasHighlight) {
        const inActive = px >= segX0 && px < segX1 && py >= segY0 && py < segY1;
        if (!inActive) {
          // Desaturate + dim to ~32% brightness so active tile pops crisply
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const desatR = r * 0.35 + luma * 0.65;
          const desatG = g * 0.35 + luma * 0.65;
          const desatB = b * 0.35 + luma * 0.65;
          r = desatR * 0.32 + BACKDROP_R * 0.12;
          g = desatG * 0.32 + BACKDROP_G * 0.12;
          b = desatB * 0.32 + BACKDROP_B * 0.12;
        }
      }

      out[py * S + px] = packArgb(255, clampByte(r), clampByte(g), clampByte(b));
    }
  }

  if (hasHighlight) {
    const { mapSizeX, mapSizeY } = highlightSegment;

    // Subtle tile grid lines across non-active segments
    for (let gx = 1; gx < mapSizeX; gx++) {
      const lineX = offsetX + Math.round((gx * drawW) / mapSizeX);
      if (lineX < offsetX || lineX >= offsetX + drawW) continue;
      for (let py = offsetY; py < offsetY + drawH; py++) {
        if (lineX >= segX0 && lineX < segX1 && py >= segY0 && py < segY1) continue;
        out[py * S + lineX] = blendOverArgb(out[py * S + lineX], GRID_R, GRID_G, GRID_B, 0.55);
      }
    }

    for (let gy = 1; gy < mapSizeY; gy++) {
      const lineY = offsetY + Math.round((gy * drawH) / mapSizeY);
      if (lineY < offsetY || lineY >= offsetY + drawH) continue;
      for (let px = offsetX; px < offsetX + drawW; px++) {
        if (px >= segX0 && px < segX1 && lineY >= segY0 && lineY < segY1) continue;
        out[lineY * S + px] = blendOverArgb(out[lineY * S + px], GRID_R, GRID_G, GRID_B, 0.55);
      }
    }

    // 1px dark outer halo for crisp separation on bright or dark art
    drawHollowRect(out, S, segX0 - 3, segY0 - 3, segX1 + 2, segY1 + 2, 1, packArgb(255, SHADOW_R, SHADOW_G, SHADOW_B));

    // Bright 2px high-contrast cyan frame outside active segment
    const frameArgb = packArgb(255, FRAME_R, FRAME_G, FRAME_B);
    drawHollowRect(out, S, segX0 - 2, segY0 - 2, segX1 + 1, segY1 + 1, 2, frameArgb);

    // Warm amber 2x2 corner accents on the outer corners of the 2px frame
    const cornerArgb = packArgb(255, CORNER_R, CORNER_G, CORNER_B);
    const cornerCoords: Array<[number, number]> = [
      [segX0 - 2, segY0 - 2],
      [segX1, segY0 - 2],
      [segX0 - 2, segY1],
      [segX1, segY1],
    ];
    for (let c = 0; c < cornerCoords.length; c++) {
      const [cx, cy] = cornerCoords[c];
      for (let oy = 0; oy < 2; oy++) {
        for (let ox = 0; ox < 2; ox++) {
          const px = cx + ox;
          const py = cy + oy;
          if (px >= 0 && px < S && py >= 0 && py < S) {
            out[py * S + px] = cornerArgb;
          }
        }
      }
    }
  }

  return out;
}

function blendOverArgb(
  baseArgb: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): number {
  const br = (baseArgb >>> 16) & 0xff;
  const bg = (baseArgb >>> 8) & 0xff;
  const bb = baseArgb & 0xff;
  const nr = clampByte(r * alpha + br * (1 - alpha));
  const ng = clampByte(g * alpha + bg * (1 - alpha));
  const nb = clampByte(b * alpha + bb * (1 - alpha));
  return packArgb(255, nr, ng, nb);
}

function drawHollowRect(
  buf: Int32Array,
  size: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  argb: number,
): void {
  const minX = Math.max(0, x0);
  const maxX = Math.min(size - 1, x1);
  const minY = Math.max(0, y0);
  const maxY = Math.min(size - 1, y1);

  for (let py = minY; py <= maxY; py++) {
    const onHorizontalBand = py < y0 + thickness || py > y1 - thickness;
    for (let px = minX; px <= maxX; px++) {
      const onVerticalBand = px < x0 + thickness || px > x1 - thickness;
      if (onHorizontalBand || onVerticalBand) {
        buf[py * size + px] = argb;
      }
    }
  }
}

/**
 * Unpacks signed 32-bit ARGB Int32Array into Canvas-ready RGBA Uint8ClampedArray.
 */
export function previewInt32ToRgba(
  argb: Int32Array,
  size = LITEMATIC_PREVIEW_SIZE,
): Uint8ClampedArray<ArrayBuffer> {
  const pixelCount = Math.min(argb.length, size * size);
  const rgba = new Uint8ClampedArray(size * size * 4);

  for (let i = 0; i < pixelCount; i++) {
    const val = argb[i];
    const o = i * 4;
    rgba[o] = (val >>> 16) & 0xff;
    rgba[o + 1] = (val >>> 8) & 0xff;
    rgba[o + 2] = val & 0xff;
    rgba[o + 3] = (val >>> 24) & 0xff;
  }

  return rgba;
}
