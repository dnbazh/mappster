import type { CropConfig, RenderSettings, RgbTuple } from '../types/mapart';

export interface CropDrawRect {
  drawX: number;
  drawY: number;
  drawWidth: number;
  drawHeight: number;
}

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Compute target-space draw rectangle for mapping a source image onto a target canvas.
 * Shared between render preprocessing and CropperModal for 1:1 visual parity.
 */
export function computeCropRect(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  crop: CropConfig,
): CropDrawRect {
  if (sourceWidth <= 0 || sourceHeight <= 0 || targetWidth <= 0 || targetHeight <= 0) {
    return { drawX: 0, drawY: 0, drawWidth: 0, drawHeight: 0 };
  }

  switch (crop.mode) {
    case 'STRETCH':
      return {
        drawX: 0,
        drawY: 0,
        drawWidth: targetWidth,
        drawHeight: targetHeight,
      };
    case 'FIT': {
      const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
      const drawWidth = sourceWidth * scale;
      const drawHeight = sourceHeight * scale;
      return {
        drawX: (targetWidth - drawWidth) / 2,
        drawY: (targetHeight - drawHeight) / 2,
        drawWidth,
        drawHeight,
      };
    }
    case 'FILL': {
      const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight);
      const drawWidth = sourceWidth * scale;
      const drawHeight = sourceHeight * scale;
      return {
        drawX: (targetWidth - drawWidth) / 2,
        drawY: (targetHeight - drawHeight) / 2,
        drawWidth,
        drawHeight,
      };
    }
    case 'MANUAL': {
      const zoom = Math.max(0.1, Math.min(10, Number.isFinite(crop.zoom) ? crop.zoom : 1));
      const offsetX = Math.max(-1, Math.min(1, Number.isFinite(crop.offsetX) ? crop.offsetX : 0));
      const offsetY = Math.max(-1, Math.min(1, Number.isFinite(crop.offsetY) ? crop.offsetY : 0));
      const baseScale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
      const drawWidth = sourceWidth * baseScale * zoom;
      const drawHeight = sourceHeight * baseScale * zoom;
      return {
        drawX: (targetWidth - drawWidth) / 2 + offsetX * (drawWidth * 0.5),
        drawY: (targetHeight - drawHeight) / 2 + offsetY * (drawHeight * 0.5),
        drawWidth,
        drawHeight,
      };
    }
  }
}

/**
 * Resample, crop, adjust brightness/contrast/saturation/RGB channels, and composite alpha/background
 * from raw source RGBA pixels onto a target mapart pixel grid.
 */
export function preprocessSourceToTarget(
  sourceRgba: Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  settings: RenderSettings,
  bgRgb: RgbTuple | null,
): Uint8ClampedArray {
  const tw = Math.max(0, Math.floor(targetWidth));
  const th = Math.max(0, Math.floor(targetHeight));
  const output = new Uint8ClampedArray(tw * th * 4);
  if (tw === 0 || th === 0) {
    return output;
  }

  const usePaletteBg = settings.backgroundFill.kind === 'palette' && bgRgb !== null;
  const bgR = bgRgb ? bgRgb[0] : 0;
  const bgG = bgRgb ? bgRgb[1] : 0;
  const bgB = bgRgb ? bgRgb[2] : 0;

  if (
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    sourceRgba.length < sourceWidth * sourceHeight * 4
  ) {
    // Pure transparent / empty source stays alpha = 0 so applyOverridesAndResolve applies backgroundFill
    return output;
  }

  const { drawX, drawY, drawWidth, drawHeight } = computeCropRect(
    sourceWidth,
    sourceHeight,
    tw,
    th,
    settings.crop,
  );

  if (drawWidth <= 0 || drawHeight <= 0) {
    return output;
  }

  const stepX = sourceWidth / drawWidth;
  const stepY = sourceHeight / drawHeight;
  const useBoxFilter = stepX > 1 || stepY > 1;

  const applyAdjust = settings.preprocessingEnabled;
  const brightnessFactor = settings.brightness / 100;
  const contrastFactor = settings.contrast / 100;
  const saturationFactor = settings.saturation / 100;
  const redFactor = settings.red / 100;
  const greenFactor = settings.green / 100;
  const blueFactor = settings.blue / 100;
  const hasColorAdjust =
    applyAdjust &&
    (brightnessFactor !== 1 ||
      contrastFactor !== 1 ||
      saturationFactor !== 1 ||
      redFactor !== 1 ||
      greenFactor !== 1 ||
      blueFactor !== 1);
  const blendMode = settings.backgroundBlendMode;

  for (let ty = 0; ty < th; ty++) {
    const sy0 = ((ty - drawY) / drawHeight) * sourceHeight;
    const sy1 = ((ty + 1 - drawY) / drawHeight) * sourceHeight;
    const rowOutBase = ty * tw * 4;

    const rowOutside = sy1 <= 0 || sy0 >= sourceHeight;

    for (let tx = 0; tx < tw; tx++) {
      const outIdx = rowOutBase + tx * 4;
      const sx0 = ((tx - drawX) / drawWidth) * sourceWidth;
      const sx1 = ((tx + 1 - drawX) / drawWidth) * sourceWidth;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (!rowOutside && sx1 > 0 && sx0 < sourceWidth) {
        if (useBoxFilter) {
          // Exact area-weighted box filter with premultiplied alpha
          const totalArea = (sx1 - sx0) * (sy1 - sy0);
          const cy0 = sy0 < 0 ? 0 : sy0;
          const cy1 = sy1 > sourceHeight ? sourceHeight : sy1;
          const cx0 = sx0 < 0 ? 0 : sx0;
          const cx1 = sx1 > sourceWidth ? sourceWidth : sx1;

          const yStart = Math.floor(cy0);
          const yEnd = Math.min(sourceHeight, Math.ceil(cy1));
          const xStart = Math.floor(cx0);
          const xEnd = Math.min(sourceWidth, Math.ceil(cx1));

          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let sumA = 0;

          for (let sy = yStart; sy < yEnd; sy++) {
            const wy = Math.min(cy1, sy + 1) - Math.max(cy0, sy);
            if (wy <= 0) continue;
            const srcRowOffset = sy * sourceWidth * 4;
            for (let sx = xStart; sx < xEnd; sx++) {
              const wx = Math.min(cx1, sx + 1) - Math.max(cx0, sx);
              if (wx <= 0) continue;
              const area = wx * wy;
              const sIdx = srcRowOffset + sx * 4;
              const sa = sourceRgba[sIdx + 3] / 255;
              const wa = area * sa;
              sumA += wa;
              if (wa > 0) {
                sumR += sourceRgba[sIdx] * wa;
                sumG += sourceRgba[sIdx + 1] * wa;
                sumB += sourceRgba[sIdx + 2] * wa;
              }
            }
          }

          if (totalArea > 0 && sumA > 1e-6) {
            r = sumR / sumA;
            g = sumG / sumA;
            b = sumB / sumA;
            a = clamp255((sumA / totalArea) * 255);
          }
        } else {
          // Premultiplied bilinear sampling (exact pixel copy at 1:1)
          const sxCenter = (sx0 + sx1) * 0.5;
          const syCenter = (sy0 + sy1) * 0.5;

          if (
            sxCenter >= 0 &&
            sxCenter < sourceWidth &&
            syCenter >= 0 &&
            syCenter < sourceHeight
          ) {
            const fx = sxCenter - 0.5;
            const fy = syCenter - 0.5;
            const x0 = Math.max(0, Math.min(sourceWidth - 1, Math.floor(fx)));
            const y0 = Math.max(0, Math.min(sourceHeight - 1, Math.floor(fy)));
            const x1 = Math.min(sourceWidth - 1, x0 + 1);
            const y1 = Math.min(sourceHeight - 1, y0 + 1);
            const txFrac = Math.max(0, Math.min(1, fx - x0));
            const tyFrac = Math.max(0, Math.min(1, fy - y0));

            const w00 = (1 - txFrac) * (1 - tyFrac);
            const w10 = txFrac * (1 - tyFrac);
            const w01 = (1 - txFrac) * tyFrac;
            const w11 = txFrac * tyFrac;

            const i00 = (y0 * sourceWidth + x0) * 4;
            const i10 = (y0 * sourceWidth + x1) * 4;
            const i01 = (y1 * sourceWidth + x0) * 4;
            const i11 = (y1 * sourceWidth + x1) * 4;

            const a00 = (sourceRgba[i00 + 3] / 255) * w00;
            const a10 = (sourceRgba[i10 + 3] / 255) * w10;
            const a01 = (sourceRgba[i01 + 3] / 255) * w01;
            const a11 = (sourceRgba[i11 + 3] / 255) * w11;

            const sumA = a00 + a10 + a01 + a11;
            if (sumA > 1e-6) {
              r =
                (sourceRgba[i00] * a00 +
                  sourceRgba[i10] * a10 +
                  sourceRgba[i01] * a01 +
                  sourceRgba[i11] * a11) /
                sumA;
              g =
                (sourceRgba[i00 + 1] * a00 +
                  sourceRgba[i10 + 1] * a10 +
                  sourceRgba[i01 + 1] * a01 +
                  sourceRgba[i11 + 1] * a11) /
                sumA;
              b =
                (sourceRgba[i00 + 2] * a00 +
                  sourceRgba[i10 + 2] * a10 +
                  sourceRgba[i01 + 2] * a01 +
                  sourceRgba[i11 + 2] * a11) /
                sumA;
              a = clamp255(sumA * 255);
            }
          }
        }
      }

      // Apply brightness, contrast, saturation, and RGB channels to foreground pixels (never to background fill)
      if (hasColorAdjust && a > 0) {
        if (brightnessFactor !== 1) {
          r = clamp255(r * brightnessFactor);
          g = clamp255(g * brightnessFactor);
          b = clamp255(b * brightnessFactor);
        }
        if (contrastFactor !== 1) {
          r = clamp255((r - 128) * contrastFactor + 128);
          g = clamp255((g - 128) * contrastFactor + 128);
          b = clamp255((b - 128) * contrastFactor + 128);
        }
        if (saturationFactor !== 1) {
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = clamp255(lum + (r - lum) * saturationFactor);
          g = clamp255(lum + (g - lum) * saturationFactor);
          b = clamp255(lum + (b - lum) * saturationFactor);
        }
        if (redFactor !== 1) {
          r = clamp255(r * redFactor);
        }
        if (greenFactor !== 1) {
          g = clamp255(g * greenFactor);
        }
        if (blueFactor !== 1) {
          b = clamp255(b * blueFactor);
        }
      }

      // Alpha & background blend:
      // Pure transparent / outside-crop pixels (a === 0) ALWAYS stay alpha = 0
      // so ditherImageToMap skips them (-1) and applyOverridesAndResolve fills exact backgroundFill.
      if (a <= 0) {
        output[outIdx] = 0;
        output[outIdx + 1] = 0;
        output[outIdx + 2] = 0;
        output[outIdx + 3] = 0;
      } else if (a >= 255) {
        output[outIdx] = Math.round(r);
        output[outIdx + 1] = Math.round(g);
        output[outIdx + 2] = Math.round(b);
        output[outIdx + 3] = 255;
      } else if (blendMode === 'OFF') {
        if (a < 128) {
          output[outIdx] = 0;
          output[outIdx + 1] = 0;
          output[outIdx + 2] = 0;
          output[outIdx + 3] = 0;
        } else {
          output[outIdx] = Math.round(r);
          output[outIdx + 1] = Math.round(g);
          output[outIdx + 2] = Math.round(b);
          output[outIdx + 3] = 255;
        }
      } else if (blendMode === 'DITHERED') {
        const threshold = (BAYER_4X4[ty & 3][tx & 3] + 0.5) / 16;
        if (a / 255 > threshold) {
          output[outIdx] = Math.round(r);
          output[outIdx + 1] = Math.round(g);
          output[outIdx + 2] = Math.round(b);
          output[outIdx + 3] = 255;
        } else {
          output[outIdx] = 0;
          output[outIdx + 1] = 0;
          output[outIdx + 2] = 0;
          output[outIdx + 3] = 0;
        }
      } else {
        // SMOOTH: alpha-composite onto bgRgb for palette background, soft retention threshold for transparent
        if (usePaletteBg) {
          const alphaNorm = a / 255;
          const inv = 1 - alphaNorm;
          output[outIdx] = Math.round(r * alphaNorm + bgR * inv);
          output[outIdx + 1] = Math.round(g * alphaNorm + bgG * inv);
          output[outIdx + 2] = Math.round(b * alphaNorm + bgB * inv);
          output[outIdx + 3] = 255;
        } else if (a < 48) {
          output[outIdx] = 0;
          output[outIdx + 1] = 0;
          output[outIdx + 2] = 0;
          output[outIdx + 3] = 0;
        } else {
          output[outIdx] = Math.round(r);
          output[outIdx + 1] = Math.round(g);
          output[outIdx + 2] = Math.round(b);
          output[outIdx + 3] = 255;
        }
      }
    }
  }

  return output;
}
