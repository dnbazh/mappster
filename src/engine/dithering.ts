import {
  TONE_KEY_TO_INDEX,
  type ColorGroup,
  type DitherMethodId,
  type RenderSettings,
} from '../types/mapart';
import { getAllowedTonesForStaircase, rgb2labCached } from './colorSpace';

/**
 * All 10 MapartCraft / rebane dithering algorithms in canonical order.
 */
export const DITHER_METHOD_LIST: readonly DitherMethodId[] = [
  'None',
  'FloydSteinberg',
  'Bayer44',
  'Bayer22',
  'Ordered33',
  'MinAvgErr',
  'Burkes',
  'SierraLite',
  'Stucki',
  'Atkinson',
] as const;

interface DiffusionTap {
  readonly dx: number;
  readonly dy: number;
  readonly weight: number;
}

const ORDERED_MATRICES: Readonly<
  Partial<Record<DitherMethodId, readonly (readonly number[])[]>>
> = {
  Bayer44: [
    [1, 9, 3, 11],
    [13, 5, 15, 7],
    [4, 12, 2, 10],
    [16, 8, 14, 6],
  ],
  Bayer22: [
    [1, 3],
    [4, 2],
  ],
  Ordered33: [
    [1, 7, 4],
    [5, 8, 3],
    [6, 2, 9],
  ],
};

const ERROR_DIFFUSION_KERNELS: Readonly<Partial<Record<DitherMethodId, readonly DiffusionTap[]>>> =
  {
    FloydSteinberg: [
      { dx: 1, dy: 0, weight: 7 / 16 },
      { dx: -1, dy: 1, weight: 3 / 16 },
      { dx: 0, dy: 1, weight: 5 / 16 },
      { dx: 1, dy: 1, weight: 1 / 16 },
    ],
    MinAvgErr: [
      { dx: 1, dy: 0, weight: 7 / 48 },
      { dx: 2, dy: 0, weight: 5 / 48 },
      { dx: -2, dy: 1, weight: 3 / 48 },
      { dx: -1, dy: 1, weight: 5 / 48 },
      { dx: 0, dy: 1, weight: 7 / 48 },
      { dx: 1, dy: 1, weight: 5 / 48 },
      { dx: 2, dy: 1, weight: 3 / 48 },
      { dx: -2, dy: 2, weight: 1 / 48 },
      { dx: -1, dy: 2, weight: 3 / 48 },
      { dx: 0, dy: 2, weight: 5 / 48 },
      { dx: 1, dy: 2, weight: 3 / 48 },
      { dx: 2, dy: 2, weight: 1 / 48 },
    ],
    Burkes: [
      { dx: 1, dy: 0, weight: 8 / 32 },
      { dx: 2, dy: 0, weight: 4 / 32 },
      { dx: -2, dy: 1, weight: 2 / 32 },
      { dx: -1, dy: 1, weight: 4 / 32 },
      { dx: 0, dy: 1, weight: 8 / 32 },
      { dx: 1, dy: 1, weight: 4 / 32 },
      { dx: 2, dy: 1, weight: 2 / 32 },
    ],
    SierraLite: [
      { dx: 1, dy: 0, weight: 2 / 4 },
      { dx: -1, dy: 1, weight: 1 / 4 },
      { dx: 0, dy: 1, weight: 1 / 4 },
    ],
    Stucki: [
      { dx: 1, dy: 0, weight: 8 / 42 },
      { dx: 2, dy: 0, weight: 4 / 42 },
      { dx: -2, dy: 1, weight: 2 / 42 },
      { dx: -1, dy: 1, weight: 4 / 42 },
      { dx: 0, dy: 1, weight: 8 / 42 },
      { dx: 1, dy: 1, weight: 4 / 42 },
      { dx: 2, dy: 1, weight: 2 / 42 },
      { dx: -2, dy: 2, weight: 1 / 42 },
      { dx: -1, dy: 2, weight: 2 / 42 },
      { dx: 0, dy: 2, weight: 4 / 42 },
      { dx: 1, dy: 2, weight: 2 / 42 },
      { dx: 2, dy: 2, weight: 1 / 42 },
    ],
    Atkinson: [
      { dx: 1, dy: 0, weight: 1 / 8 },
      { dx: 2, dy: 0, weight: 1 / 8 },
      { dx: -1, dy: 1, weight: 1 / 8 },
      { dx: 0, dy: 1, weight: 1 / 8 },
      { dx: 1, dy: 1, weight: 1 / 8 },
      { dx: 0, dy: 2, weight: 1 / 8 },
    ],
  };

interface FlatPalette {
  readonly count: number;
  readonly groupIds: Int16Array;
  readonly toneIndices: Uint8Array;
  readonly r: Uint8Array;
  readonly g: Uint8Array;
  readonly b: Uint8Array;
  readonly c0: Float64Array;
  readonly c1: Float64Array;
  readonly c2: Float64Array;
}

interface ClosestTwoEntry {
  readonly d1: number;
  readonly d2: number;
  readonly idx1: number;
  readonly idx2: number;
}

function buildFlatPalette(
  colorGroups: ColorGroup[],
  selectedBlocks: Record<number, string | null>,
  settings: RenderSettings,
): FlatPalette {
  const allowedTones = getAllowedTonesForStaircase(settings.staircaseMode);
  const useLab = settings.betterColour;

  const enabledGroups: ColorGroup[] = [];
  for (let i = 0; i < colorGroups.length; i++) {
    const group = colorGroups[i];
    const selected = selectedBlocks[group.id];
    if (selected !== null && selected !== undefined && selected !== '') {
      enabledGroups.push(group);
    }
  }

  const count = enabledGroups.length * allowedTones.length;
  const groupIds = new Int16Array(count);
  const toneIndices = new Uint8Array(count);
  const rArr = new Uint8Array(count);
  const gArr = new Uint8Array(count);
  const bArr = new Uint8Array(count);
  const c0 = new Float64Array(count);
  const c1 = new Float64Array(count);
  const c2 = new Float64Array(count);

  let idx = 0;
  for (let g = 0; g < enabledGroups.length; g++) {
    const group = enabledGroups[g];
    for (let t = 0; t < allowedTones.length; t++) {
      const toneKey = allowedTones[t];
      const rgb = group.tones[toneKey];
      groupIds[idx] = group.id;
      toneIndices[idx] = TONE_KEY_TO_INDEX[toneKey];
      rArr[idx] = rgb[0];
      gArr[idx] = rgb[1];
      bArr[idx] = rgb[2];
      if (useLab) {
        const lab = rgb2labCached(rgb[0], rgb[1], rgb[2]);
        c0[idx] = lab[0];
        c1[idx] = lab[1];
        c2[idx] = lab[2];
      } else {
        c0[idx] = rgb[0];
        c1[idx] = rgb[1];
        c2[idx] = rgb[2];
      }
      idx++;
    }
  }

  return { count, groupIds, toneIndices, r: rArr, g: gArr, b: bArr, c0, c1, c2 };
}

function isCancelled(cancelFlag: Int32Array | undefined): boolean {
  return cancelFlag !== undefined && Atomics.load(cancelFlag, 0) !== 0;
}

function clamp255Float(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Quantize and dither a preprocessed RGBA image into Minecraft map color group IDs and tones.
 * Returns `null` immediately if cancelled via `cancelFlag`.
 */
export function ditherImageToMap(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  settings: RenderSettings,
  selectedBlocks: Record<number, string | null>,
  colorGroups: ColorGroup[],
  onProgress?: (p: number) => void,
  cancelFlag?: Int32Array,
): { colorGroupIds: Int16Array; tones: Uint8Array } | null {
  if (isCancelled(cancelFlag)) {
    return null;
  }

  const totalPixels = Math.max(0, width * height);
  const colorGroupIds = new Int16Array(totalPixels);
  const tones = new Uint8Array(totalPixels);

  if (totalPixels === 0) {
    onProgress?.(1);
    return { colorGroupIds, tones };
  }

  const palette = buildFlatPalette(colorGroups, selectedBlocks, settings);
  if (palette.count === 0) {
    colorGroupIds.fill(-1);
    tones.fill(1);
    onProgress?.(1);
    return { colorGroupIds, tones };
  }

  const useLab = settings.betterColour;
  const method = settings.ditherMethod;
  const orderedMatrix = ORDERED_MATRICES[method];
  const diffusionKernel = ERROR_DIFFUSION_KERNELS[method];

  const palCount = palette.count;
  const palC0 = palette.c0;
  const palC1 = palette.c1;
  const palC2 = palette.c2;
  const palGroupIds = palette.groupIds;
  const palToneIndices = palette.toneIndices;
  const palR = palette.r;
  const palG = palette.g;
  const palB = palette.b;

  const closest1Cache = new Map<number, number>();
  const findClosest1 = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b;
    const cached = closest1Cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    let q0: number;
    let q1: number;
    let q2: number;
    if (useLab) {
      const lab = rgb2labCached(r, g, b);
      q0 = lab[0];
      q1 = lab[1];
      q2 = lab[2];
    } else {
      q0 = r;
      q1 = g;
      q2 = b;
    }

    let bestDist = Infinity;
    let bestIdx = 0;
    for (let k = 0; k < palCount; k++) {
      const d0 = palC0[k] - q0;
      const d1 = palC1[k] - q1;
      const d2 = palC2[k] - q2;
      const dist = d0 * d0 + d1 * d1 + d2 * d2;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = k;
        if (dist === 0) break;
      }
    }

    closest1Cache.set(key, bestIdx);
    return bestIdx;
  };

  if (orderedMatrix !== undefined) {
    // Ordered / Bayer dithering (Bayer44, Bayer22, Ordered33)
    const matrixCols = orderedMatrix[0].length;
    const matrixRows = orderedMatrix.length;
    const matrixScale = matrixCols * matrixRows + 1;
    const closest2Cache = new Map<number, ClosestTwoEntry>();

    const findClosest2 = (r: number, g: number, b: number): ClosestTwoEntry => {
      const key = (r << 16) | (g << 8) | b;
      const cached = closest2Cache.get(key);
      if (cached !== undefined) {
        return cached;
      }

      let q0: number;
      let q1: number;
      let q2: number;
      if (useLab) {
        const lab = rgb2labCached(r, g, b);
        q0 = lab[0];
        q1 = lab[1];
        q2 = lab[2];
      } else {
        q0 = r;
        q1 = g;
        q2 = b;
      }

      let d1 = Infinity;
      let d2 = Infinity;
      let idx1 = -1;
      let idx2 = -1;

      for (let k = 0; k < palCount; k++) {
        const e0 = palC0[k] - q0;
        const e1 = palC1[k] - q1;
        const e2 = palC2[k] - q2;
        const dist = e0 * e0 + e1 * e1 + e2 * e2;
        if (dist < d1) {
          d2 = d1;
          idx2 = idx1;
          d1 = dist;
          idx1 = k;
        } else if (dist < d2) {
          d2 = dist;
          idx2 = k;
        }
      }

      if (idx1 === -1) {
        idx1 = 0;
      }
      if (idx2 === -1) {
        idx2 = idx1;
      } else {
        // Rebane's check: only mix idx2 if it is closer to the pixel than idx1 is to idx2
        const p0 = palC0[idx1] - palC0[idx2];
        const p1 = palC1[idx1] - palC1[idx2];
        const p2 = palC2[idx1] - palC2[idx2];
        const betweenDist = p0 * p0 + p1 * p1 + p2 * p2;
        if (betweenDist <= d2) {
          idx2 = idx1;
        }
      }

      const entry: ClosestTwoEntry = { d1, d2, idx1, idx2 };
      closest2Cache.set(key, entry);
      return entry;
    };

    for (let y = 0; y < height; y++) {
      if (isCancelled(cancelFlag)) {
        return null;
      }
      onProgress?.(y / height);

      const rowPx = y * width;
      const my = y % matrixRows;

      for (let x = 0; x < width; x++) {
        const px = rowPx + x;
        const rgbaIdx = px * 4;
        if (rgba[rgbaIdx + 3] < 128) {
          colorGroupIds[px] = -1;
          tones[px] = 1;
          continue;
        }

        const c2 = findClosest2(rgba[rgbaIdx], rgba[rgbaIdx + 1], rgba[rgbaIdx + 2]);
        let chosenIdx = c2.idx1;
        if (
          c2.idx2 !== c2.idx1 &&
          c2.d2 > 0 &&
          (c2.d1 * matrixScale) / c2.d2 > orderedMatrix[x % matrixCols][my]
        ) {
          chosenIdx = c2.idx2;
        }

        colorGroupIds[px] = palGroupIds[chosenIdx];
        tones[px] = palToneIndices[chosenIdx];
      }
    }

    onProgress?.(1);
    return { colorGroupIds, tones };
  }

  if (diffusionKernel !== undefined) {
    // Error diffusion using Float32Array working RGB buffer to avoid premature uint8 clamping
    const workRgb = new Float32Array(totalPixels * 3);
    const opaqueMask = new Uint8Array(totalPixels);

    for (let px = 0; px < totalPixels; px++) {
      const src = px * 4;
      const dst = px * 3;
      workRgb[dst] = rgba[src];
      workRgb[dst + 1] = rgba[src + 1];
      workRgb[dst + 2] = rgba[src + 2];
      opaqueMask[px] = rgba[src + 3] >= 128 ? 1 : 0;
    }

    const tapCount = diffusionKernel.length;

    for (let y = 0; y < height; y++) {
      if (isCancelled(cancelFlag)) {
        return null;
      }
      onProgress?.(y / height);

      const rowPx = y * width;

      for (let x = 0; x < width; x++) {
        const px = rowPx + x;
        if (opaqueMask[px] === 0) {
          colorGroupIds[px] = -1;
          tones[px] = 1;
          continue;
        }

        const wIdx = px * 3;
        const oldR = clamp255Float(workRgb[wIdx]);
        const oldG = clamp255Float(workRgb[wIdx + 1]);
        const oldB = clamp255Float(workRgb[wIdx + 2]);

        const lookupR = Math.round(oldR);
        const lookupG = Math.round(oldG);
        const lookupB = Math.round(oldB);

        const chosenIdx = findClosest1(lookupR, lookupG, lookupB);
        colorGroupIds[px] = palGroupIds[chosenIdx];
        tones[px] = palToneIndices[chosenIdx];

        const errR = oldR - palR[chosenIdx];
        const errG = oldG - palG[chosenIdx];
        const errB = oldB - palB[chosenIdx];

        if (errR === 0 && errG === 0 && errB === 0) {
          continue;
        }

        for (let t = 0; t < tapCount; t++) {
          const tap = diffusionKernel[t];
          const nx = x + tap.dx;
          const ny = y + tap.dy;
          if (nx < 0 || nx >= width || ny >= height) {
            continue;
          }
          const nPx = ny * width + nx;
          if (opaqueMask[nPx] === 0) {
            // Never diffuse error into transparent pixels
            continue;
          }
          const nIdx = nPx * 3;
          const w = tap.weight;
          workRgb[nIdx] += errR * w;
          workRgb[nIdx + 1] += errG * w;
          workRgb[nIdx + 2] += errB * w;
        }
      }
    }

    onProgress?.(1);
    return { colorGroupIds, tones };
  }

  // No dithering ('None'): direct nearest-color quantization
  for (let y = 0; y < height; y++) {
    if (isCancelled(cancelFlag)) {
      return null;
    }
    onProgress?.(y / height);

    const rowPx = y * width;
    for (let x = 0; x < width; x++) {
      const px = rowPx + x;
      const rgbaIdx = px * 4;
      if (rgba[rgbaIdx + 3] < 128) {
        colorGroupIds[px] = -1;
        tones[px] = 1;
        continue;
      }

      const chosenIdx = findClosest1(rgba[rgbaIdx], rgba[rgbaIdx + 1], rgba[rgbaIdx + 2]);
      colorGroupIds[px] = palGroupIds[chosenIdx];
      tones[px] = palToneIndices[chosenIdx];
    }
  }

  onProgress?.(1);
  return { colorGroupIds, tones };
}
