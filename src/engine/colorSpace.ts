import type { StaircaseMode, ToneKey } from '../types/mapart';

const MAX_LAB_CACHE_SIZE = 131_072;

/**
 * Precomputed sRGB -> linear LUT using rebane/redstonehelper's exact D50 formula
 * (threshold 0.04045, linear divisor 12.0, gamma 2.4).
 */
const SRGB_LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255.0;
  SRGB_LINEAR_LUT[i] = 0.04045 >= c ? c / 12.0 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const labCache = new Map<number, readonly [number, number, number]>();

function linearizeChannel(c: number): number {
  return 0.04045 >= c ? c / 12.0 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function computeLabUnchecked(r: number, g: number, b: number): [number, number, number] {
  const cr = r < 0 ? 0 : r > 255 ? 255 : r;
  const cg = g < 0 ? 0 : g > 255 ? 255 : g;
  const cb = b < 0 ? 0 : b > 255 ? 255 : b;

  const r1 = (cr | 0) === cr ? SRGB_LINEAR_LUT[cr] : linearizeChannel(cr / 255.0);
  const g1 = (cg | 0) === cg ? SRGB_LINEAR_LUT[cg] : linearizeChannel(cg / 255.0);
  const b1 = (cb | 0) === cb ? SRGB_LINEAR_LUT[cb] : linearizeChannel(cb / 255.0);

  const f = (0.43605202 * r1 + 0.3850816 * g1 + 0.14308742 * b1) / 0.964221;
  const h = 0.22249159 * r1 + 0.71688604 * g1 + 0.060621485 * b1;
  const k = (0.013929122 * r1 + 0.097097 * g1 + 0.7141855 * b1) / 0.825211;

  const l = 0.008856452 < h ? Math.pow(h, 1 / 3) : (903.2963 * h + 16.0) / 116.0;
  const m = 500.0 * ((0.008856452 < f ? Math.pow(f, 1 / 3) : (903.2963 * f + 16.0) / 116.0) - l);
  const n = 200.0 * (l - (0.008856452 < k ? Math.pow(k, 1 / 3) : (903.2963 * k + 16.0) / 116.0));

  return [2.55 * (116.0 * l - 16.0) + 0.5, m + 0.5, n + 0.5];
}

/**
 * Internal cached readonly CIE L*a*b* lookup avoiding per-call tuple cloning in hot loops.
 */
export function rgb2labCached(r: number, g: number, b: number): readonly [number, number, number] {
  if (
    (r | 0) === r &&
    (g | 0) === g &&
    (b | 0) === b &&
    r >= 0 &&
    r <= 255 &&
    g >= 0 &&
    g <= 255 &&
    b >= 0 &&
    b <= 255
  ) {
    const key = (r << 16) | (g << 8) | b;
    const cached = labCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const computed = computeLabUnchecked(r, g, b);
    if (labCache.size >= MAX_LAB_CACHE_SIZE) {
      labCache.clear();
    }
    labCache.set(key, computed);
    return computed;
  }
  return computeLabUnchecked(r, g, b);
}

/**
 * Convert sRGB (0..255) to rebane's D50 CIE L*a*b* representation.
 * Returns a fresh tuple so callers cannot mutate cached entries.
 */
export function rgb2lab(r: number, g: number, b: number): [number, number, number] {
  const lab = rgb2labCached(r, g, b);
  return [lab[0], lab[1], lab[2]];
}

/**
 * Squared Euclidean distance in either sRGB or rebane's D50 CIE L*a*b* space.
 */
export function colorDistanceSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
  useLab: boolean,
): number {
  if (useLab) {
    const lab1 = rgb2labCached(r1, g1, b1);
    const lab2 = rgb2labCached(r2, g2, b2);
    const dL = lab1[0] - lab2[0];
    const da = lab1[1] - lab2[1];
    const db = lab1[2] - lab2[2];
    return dL * dL + da * da + db * db;
  }
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Return the map tones enabled by a given Minecraft 3D staircasing mode.
 */
export function getAllowedTonesForStaircase(mode: StaircaseMode): ToneKey[] {
  switch (mode) {
    case 'OFF':
      return ['normal'];
    case 'CLASSIC':
    case 'VALLEY':
      return ['dark', 'normal', 'light'];
    case 'FULL_DARK':
      return ['dark'];
    case 'FULL_LIGHT':
      return ['light'];
  }
}

/**
 * Clamp a tone to the effective tone permitted by the active staircase mode.
 */
export function resolveEffectiveTone(tone: ToneKey, mode: StaircaseMode): ToneKey {
  switch (mode) {
    case 'OFF':
      return 'normal';
    case 'FULL_DARK':
      return 'dark';
    case 'FULL_LIGHT':
      return 'light';
    case 'CLASSIC':
    case 'VALLEY':
      return tone;
  }
}
