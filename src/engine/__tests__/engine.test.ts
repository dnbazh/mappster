import { describe, expect, it, vi } from 'vitest';
import { PALETTE_DATA, buildDefaultSelectedBlocks } from '../../data/paletteLoader';
import {
  TONE_KEY_TO_INDEX,
  type ColorGroup,
  type MapartLayer,
  type PixelOverride,
  type RenderSettings,
} from '../../types/mapart';
import {
  colorDistanceSq,
  getAllowedTonesForStaircase,
  resolveEffectiveTone,
  rgb2lab,
} from '../colorSpace';
import { DITHER_METHOD_LIST, ditherImageToMap } from '../dithering';
import { computeCropRect, preprocessSourceToTarget } from '../preprocessing';
import {
  applyOverridesAndResolve,
  compositeLayersAndResolve,
  computeSupportBlockCounts,
  resolveCompositePixelExcludingLayer,
  resolveEffectivePixel,
  resolveLayerBuffers,
  resolveLayerPixelAt,
} from '../renderPipeline';
import { RenderWorkerManager } from '../workerManager';

function makeBaseSettings(overrides: Partial<RenderSettings> = {}): RenderSettings {
  return {
    versionId: '26.4.1',
    mapSizeX: 1,
    mapSizeY: 1,
    crop: { mode: 'STRETCH', zoom: 1, offsetX: 0, offsetY: 0 },
    backgroundFill: { kind: 'transparent' },
    showGridOverlay: false,
    showChunkGrid: false,
    staircaseMode: 'CLASSIC',
    moreStaircaseOptions: false,
    whereSupportBlocks: 'IMPORTANT',
    supportBlockId: 'cobblestone',
    includeNoobline: true,
    betterColour: true,
    ditherMethod: 'FloydSteinberg',
    preprocessingEnabled: false,
    brightness: 100,
    contrast: 100,
    saturation: 100,
    red: 100,
    green: 100,
    blue: 100,
    backgroundBlendMode: 'SMOOTH',
    ...overrides,
  };
}

function makeSolidRgba(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

function makeGradientRgba(width: number, height: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = Math.round((x / Math.max(1, width - 1)) * 255);
      data[idx + 1] = Math.round((y / Math.max(1, height - 1)) * 255);
      data[idx + 2] = Math.round((((x + y) / Math.max(1, width + height - 2)) * 255));
      data[idx + 3] = 255;
    }
  }
  return data;
}

describe('colorSpace', () => {
  it('matches rebane D50 rgb2lab formula accurately and protects cache from mutation', () => {
    // Reference direct rebane formula
    const rebaneRgb2Lab = (r: number, g: number, b: number): [number, number, number] => {
      let r1 = r / 255.0;
      let g1 = g / 255.0;
      let b1 = b / 255.0;
      r1 = 0.04045 >= r1 ? r1 / 12.0 : Math.pow((r1 + 0.055) / 1.055, 2.4);
      g1 = 0.04045 >= g1 ? g1 / 12.0 : Math.pow((g1 + 0.055) / 1.055, 2.4);
      b1 = 0.04045 >= b1 ? b1 / 12.0 : Math.pow((b1 + 0.055) / 1.055, 2.4);
      const f = (0.43605202 * r1 + 0.3850816 * g1 + 0.14308742 * b1) / 0.964221;
      const h = 0.22249159 * r1 + 0.71688604 * g1 + 0.060621485 * b1;
      const k = (0.013929122 * r1 + 0.097097 * g1 + 0.7141855 * b1) / 0.825211;
      const l = 0.008856452 < h ? Math.pow(h, 1 / 3) : (903.2963 * h + 16.0) / 116.0;
      const m = 500.0 * ((0.008856452 < f ? Math.pow(f, 1 / 3) : (903.2963 * f + 16.0) / 116.0) - l);
      const n = 200.0 * (l - (0.008856452 < k ? Math.pow(k, 1 / 3) : (903.2963 * k + 16.0) / 116.0));
      return [2.55 * (116.0 * l - 16.0) + 0.5, m + 0.5, n + 0.5];
    };

    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [10, 10, 10], // linear branch <= 0.04045
      [127, 178, 56], // Minecraft grass light
      [213, 201, 140], // Minecraft sand normal
    ];

    for (const [r, g, b] of samples) {
      const actual = rgb2lab(r, g, b);
      const expected = rebaneRgb2Lab(r, g, b);
      expect(actual[0]).toBeCloseTo(expected[0], 10);
      expect(actual[1]).toBeCloseTo(expected[1], 10);
      expect(actual[2]).toBeCloseTo(expected[2], 10);
    }

    // Mutating returned array must not corrupt subsequent cached lookups
    const first = rgb2lab(120, 80, 200);
    const origL = first[0];
    first[0] = -9999;
    const second = rgb2lab(120, 80, 200);
    expect(second[0]).toBe(origL);
  });

  it('computes squared RGB and Lab color distances accurately', () => {
    expect(colorDistanceSq(100, 150, 200, 100, 150, 200, false)).toBe(0);
    expect(colorDistanceSq(100, 150, 200, 100, 150, 200, true)).toBe(0);
    expect(colorDistanceSq(10, 20, 30, 13, 24, 30, false)).toBe(25);
    expect(colorDistanceSq(0, 0, 0, 255, 255, 255, true)).toBeGreaterThan(60_000);
  });

  it('returns exact allowed tones and resolves effective tones for every staircase mode', () => {
    expect(getAllowedTonesForStaircase('OFF')).toEqual(['normal']);
    expect(getAllowedTonesForStaircase('CLASSIC')).toEqual(['dark', 'normal', 'light']);
    expect(getAllowedTonesForStaircase('VALLEY')).toEqual(['dark', 'normal', 'light']);
    expect(getAllowedTonesForStaircase('FULL_DARK')).toEqual(['dark']);
    expect(getAllowedTonesForStaircase('FULL_LIGHT')).toEqual(['light']);

    expect(resolveEffectiveTone('dark', 'OFF')).toBe('normal');
    expect(resolveEffectiveTone('light', 'OFF')).toBe('normal');
    expect(resolveEffectiveTone('normal', 'FULL_DARK')).toBe('dark');
    expect(resolveEffectiveTone('light', 'FULL_DARK')).toBe('dark');
    expect(resolveEffectiveTone('dark', 'FULL_LIGHT')).toBe('light');
    expect(resolveEffectiveTone('dark', 'CLASSIC')).toBe('dark');
    expect(resolveEffectiveTone('light', 'VALLEY')).toBe('light');
  });
});

describe('preprocessing & crop modes', () => {
  it('FIT mode preserves aspect ratio and leaves letterbox borders at alpha = 0', () => {
    // 40x20 wide opaque red image into 20x20 square -> occupies y = 5..14, borders y = 0..4 and y = 15..19
    const src = makeSolidRgba(40, 20, 220, 40, 40, 255);
    const settings = makeBaseSettings({
      crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
      backgroundFill: { kind: 'transparent' },
    });

    const out = preprocessSourceToTarget(src, 40, 20, 20, 20, settings, null);

    // Top border pixel (10, 1) -> transparent
    const topIdx = (1 * 20 + 10) * 4;
    expect(out[topIdx + 3]).toBe(0);

    // Bottom border pixel (10, 18) -> transparent
    const botIdx = (18 * 20 + 10) * 4;
    expect(out[botIdx + 3]).toBe(0);

    // Center pixel (10, 10) -> opaque red
    const midIdx = (10 * 20 + 10) * 4;
    expect(out[midIdx]).toBe(220);
    expect(out[midIdx + 1]).toBe(40);
    expect(out[midIdx + 2]).toBe(40);
    expect(out[midIdx + 3]).toBe(255);
  });

  it('FILL mode covers entire target and STRETCH mode fills full bounds', () => {
    const src = makeSolidRgba(40, 20, 30, 180, 90, 255);

    const fillOut = preprocessSourceToTarget(
      src,
      40,
      20,
      16,
      16,
      makeBaseSettings({ crop: { mode: 'FILL', zoom: 1, offsetX: 0, offsetY: 0 } }),
      null,
    );
    const stretchOut = preprocessSourceToTarget(
      src,
      40,
      20,
      16,
      16,
      makeBaseSettings({ crop: { mode: 'STRETCH', zoom: 1, offsetX: 0, offsetY: 0 } }),
      null,
    );

    for (let i = 0; i < 16 * 16; i++) {
      expect(fillOut[i * 4 + 3]).toBe(255);
      expect(stretchOut[i * 4 + 3]).toBe(255);
      expect(fillOut[i * 4 + 1]).toBe(180);
      expect(stretchOut[i * 4 + 1]).toBe(180);
    }
  });

  it('MANUAL mode applies zoom and offset and keeps exposed areas outside source alpha = 0', () => {
    const src = makeSolidRgba(16, 16, 100, 150, 200, 255);
    const crop = { mode: 'MANUAL' as const, zoom: 1, offsetX: 1, offsetY: 0 };
    const rect = computeCropRect(16, 16, 16, 16, crop);
    // Shifted right by half width (drawX = +8)
    expect(rect.drawX).toBeCloseTo(8, 5);

    const out = preprocessSourceToTarget(
      src,
      16,
      16,
      16,
      16,
      makeBaseSettings({ crop, backgroundFill: { kind: 'transparent' } }),
      null,
    );

    // Left half (x = 0..7) is outside source -> alpha = 0
    expect(out[(8 * 16 + 2) * 4 + 3]).toBe(0);
    // Right half (x = 8..15) is inside source -> opaque blue-ish
    expect(out[(8 * 16 + 12) * 4]).toBe(100);
    expect(out[(8 * 16 + 12) * 4 + 3]).toBe(255);
  });

  it('applies brightness, contrast, and saturation only when preprocessingEnabled is true', () => {
    const src = makeSolidRgba(4, 4, 100, 60, 20, 255);

    // Disabled: identity even if sliders are non-100
    const disabled = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: false,
        brightness: 180,
        contrast: 150,
        saturation: 0,
      }),
      null,
    );
    expect([disabled[0], disabled[1], disabled[2]]).toEqual([100, 60, 20]);

    // Enabled at 100/100/100: identity
    const identity = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: true,
        brightness: 100,
        contrast: 100,
        saturation: 100,
      }),
      null,
    );
    expect([identity[0], identity[1], identity[2]]).toEqual([100, 60, 20]);

    // Saturation = 0 -> grayscale (R === G === B)
    const gray = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: true,
        brightness: 100,
        contrast: 100,
        saturation: 0,
      }),
      null,
    );
    expect(gray[0]).toBe(gray[1]);
    expect(gray[1]).toBe(gray[2]);

    // Brightness = 200 -> doubled RGB
    const bright = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: true,
        brightness: 200,
        contrast: 100,
        saturation: 100,
      }),
      null,
    );
    expect([bright[0], bright[1], bright[2]]).toEqual([200, 120, 40]);
  });

  it('applies R/G/B channel adjustments after brightness/contrast/saturation with clamping and toggle gating', () => {
    const src = makeSolidRgba(4, 4, 150, 100, 140, 255);

    // Disabled: identity even if RGB channels are modified
    const disabled = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: false,
        red: 0,
        green: 200,
        blue: 50,
      }),
      null,
    );
    expect([disabled[0], disabled[1], disabled[2]]).toEqual([150, 100, 140]);

    // Enabled at 100/100/100: identity
    const identity = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: true,
        red: 100,
        green: 100,
        blue: 100,
      }),
      null,
    );
    expect([identity[0], identity[1], identity[2]]).toEqual([150, 100, 140]);

    // 0% zeroes individual channels cleanly
    const zeroRed = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({ preprocessingEnabled: true, red: 0, green: 100, blue: 100 }),
      null,
    );
    expect([zeroRed[0], zeroRed[1], zeroRed[2]]).toEqual([0, 100, 140]);

    const zeroGreen = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({ preprocessingEnabled: true, red: 100, green: 0, blue: 100 }),
      null,
    );
    expect([zeroGreen[0], zeroGreen[1], zeroGreen[2]]).toEqual([150, 0, 140]);

    const zeroBlue = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({ preprocessingEnabled: true, red: 100, green: 100, blue: 0 }),
      null,
    );
    expect([zeroBlue[0], zeroBlue[1], zeroBlue[2]]).toEqual([150, 100, 0]);

    // 200% amplifies channels and clamps to 255
    const boosted = preprocessSourceToTarget(
      src,
      4,
      4,
      4,
      4,
      makeBaseSettings({ preprocessingEnabled: true, red: 200, green: 200, blue: 200 }),
      null,
    );
    expect([boosted[0], boosted[1], boosted[2]]).toEqual([255, 200, 255]);

    // Combination: saturation: 0 -> grayscale, then red: 150 applies tinting AFTER desaturation
    const tintSrc = makeSolidRgba(4, 4, 100, 60, 20, 255);
    const tinted = preprocessSourceToTarget(
      tintSrc,
      4,
      4,
      4,
      4,
      makeBaseSettings({
        preprocessingEnabled: true,
        saturation: 0,
        red: 150,
        green: 100,
        blue: 100,
      }),
      null,
    );
    // lum = 0.2126*100 + 0.7152*60 + 0.0722*20 = 65.616 -> R = round(98.424) = 98, G = B = round(65.616) = 66
    expect([tinted[0], tinted[1], tinted[2]]).toEqual([98, 66, 66]);
    expect(tinted[0]).toBeGreaterThan(tinted[1]);
    expect(tinted[1]).toBe(tinted[2]);
  });

  it('keeps pure transparent pixels at alpha=0 and makes OFF, DITHERED, and SMOOTH distinct on semi-transparent edges', () => {
    // 4x4 semi-transparent patch (alpha = 100) + pure transparent row (alpha = 0)
    const width = 4;
    const height = 5;
    const src = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        src[idx] = 200;
        src[idx + 1] = 0;
        src[idx + 2] = 0;
        src[idx + 3] = 100; // semi-transparent (< 128, >= 48)
      }
    }
    // Row y = 4 stays pure transparent (0, 0, 0, 0)
    const bgRgb: [number, number, number] = [0, 0, 200];
    const paletteBg = { kind: 'palette' as const, colorGroupId: 5, tone: 'normal' as const };

    // Palette background: OFF vs DITHERED vs SMOOTH
    const offPal = preprocessSourceToTarget(
      src,
      width,
      height,
      width,
      height,
      makeBaseSettings({ backgroundFill: paletteBg, backgroundBlendMode: 'OFF' }),
      bgRgb,
    );
    const ditherPal = preprocessSourceToTarget(
      src,
      width,
      height,
      width,
      height,
      makeBaseSettings({ backgroundFill: paletteBg, backgroundBlendMode: 'DITHERED' }),
      bgRgb,
    );
    const smoothPal = preprocessSourceToTarget(
      src,
      width,
      height,
      width,
      height,
      makeBaseSettings({ backgroundFill: paletteBg, backgroundBlendMode: 'SMOOTH' }),
      bgRgb,
    );

    // Pure transparent row y=4 MUST stay alpha = 0 in ALL modes even with palette backgroundFill
    for (let x = 0; x < width; x++) {
      const idx = (4 * width + x) * 4;
      expect(offPal[idx + 3]).toBe(0);
      expect(ditherPal[idx + 3]).toBe(0);
      expect(smoothPal[idx + 3]).toBe(0);
    }

    // OFF: all 16 semi-transparent pixels (a=100 < 128) become alpha=0
    let offOpaque = 0;
    let ditherOpaque = 0;
    let smoothBlended = 0;
    for (let i = 0; i < 16; i++) {
      const idx = i * 4;
      if (offPal[idx + 3] === 255) offOpaque++;
      if (ditherPal[idx + 3] === 255) {
        ditherOpaque++;
        // DITHERED retains unblended foreground RGB
        expect(ditherPal[idx]).toBe(200);
        expect(ditherPal[idx + 2]).toBe(0);
      }
      if (smoothPal[idx + 3] === 255 && smoothPal[idx] > 60 && smoothPal[idx] < 95 && smoothPal[idx + 2] > 105) {
        smoothBlended++;
      }
    }
    expect(offOpaque).toBe(0);
    // 4x4 Bayer at alpha = 100/255 ≈ 0.392 -> 6 of 16 cells opaque foreground
    expect(ditherOpaque).toBe(6);
    expect(smoothBlended).toBe(16);

    // Transparent background: OFF (<128 -> 0), DITHERED (6/16), SMOOTH (soft retention >=48 -> 16/16)
    const offTrans = preprocessSourceToTarget(
      src,
      width,
      height,
      width,
      height,
      makeBaseSettings({ backgroundFill: { kind: 'transparent' }, backgroundBlendMode: 'OFF' }),
      null,
    );
    const ditherTrans = preprocessSourceToTarget(
      src,
      width,
      height,
      width,
      height,
      makeBaseSettings({ backgroundFill: { kind: 'transparent' }, backgroundBlendMode: 'DITHERED' }),
      null,
    );
    const smoothTrans = preprocessSourceToTarget(
      src,
      width,
      height,
      width,
      height,
      makeBaseSettings({ backgroundFill: { kind: 'transparent' }, backgroundBlendMode: 'SMOOTH' }),
      null,
    );
    let offTransCount = 0;
    let ditherTransCount = 0;
    let smoothTransCount = 0;
    for (let i = 0; i < 16; i++) {
      if (offTrans[i * 4 + 3] === 255) offTransCount++;
      if (ditherTrans[i * 4 + 3] === 255) ditherTransCount++;
      if (smoothTrans[i * 4 + 3] === 255) smoothTransCount++;
    }
    expect(offTransCount).toBe(0);
    expect(ditherTransCount).toBe(6);
    expect(smoothTransCount).toBe(16);
    // And alpha < 48 in SMOOTH transparent mode becomes alpha = 0
    const faintEdge = new Uint8ClampedArray([200, 0, 0, 30]);
    const faintSmooth = preprocessSourceToTarget(
      faintEdge,
      1,
      1,
      1,
      1,
      makeBaseSettings({ backgroundFill: { kind: 'transparent' }, backgroundBlendMode: 'SMOOTH' }),
      null,
    );
    expect(faintSmooth[3]).toBe(0);
  });

  it('keeps palette backgroundFill exact even when disabled in selectedBlocks with zero error bleed into margins', () => {
    // 20x10 wide red image FIT into 16x16 -> top/bottom letterbox margins are outside source (a=0)
    const src = makeSolidRgba(20, 10, 210, 40, 40, 255);
    // Palette background uses Ice (groupId=5), while groupId=5 is DISABLED in selectedBlocks!
    const bgGroup = PALETTE_DATA.colorGroups.find((g) => g.id === 5)!;
    const paletteBg = { kind: 'palette' as const, colorGroupId: 5, tone: 'normal' as const };
    const settings = makeBaseSettings({
      crop: { mode: 'FIT', zoom: 1, offsetX: 0, offsetY: 0 },
      backgroundFill: paletteBg,
      backgroundBlendMode: 'SMOOTH',
      ditherMethod: 'FloydSteinberg',
      staircaseMode: 'CLASSIC',
    });
    const sel = buildDefaultSelectedBlocks();
    sel[5] = null; // Disable Ice in auto-dithering!

    const prepared = preprocessSourceToTarget(
      src,
      20,
      10,
      16,
      16,
      settings,
      bgGroup.tones.normal,
    );

    // Top margin rows (y=0..3) and bottom margin rows (y=12..15) stay alpha=0 in prepared
    for (let x = 0; x < 16; x++) {
      expect(prepared[(0 * 16 + x) * 4 + 3]).toBe(0);
      expect(prepared[(15 * 16 + x) * 4 + 3]).toBe(0);
    }

    const dithered = ditherImageToMap(
      prepared,
      16,
      16,
      settings,
      sel,
      PALETTE_DATA.colorGroups,
    );
    expect(dithered).not.toBeNull();
    // Dither MUST output -1 for margins (no error bleed!) even though backgroundFill is 'palette'
    for (let x = 0; x < 16; x++) {
      expect(dithered!.colorGroupIds[0 * 16 + x]).toBe(-1);
      expect(dithered!.colorGroupIds[15 * 16 + x]).toBe(-1);
    }

    // applyOverridesAndResolve fills margins with EXACT Ice (group 5, normal) despite group 5 being disabled!
    const resolved = applyOverridesAndResolve({
      width: 16,
      height: 16,
      autoColorGroupIds: dithered!.colorGroupIds,
      autoTones: dithered!.tones,
      overrides: new Map(),
      backgroundFill: paletteBg,
      selectedBlocks: sel,
      colorGroups: PALETTE_DATA.colorGroups,
      settings,
    });
    expect(resolved.counts.emptyPixels).toBe(0);
    for (let x = 0; x < 16; x++) {
      const topPx = 0 * 16 + x;
      const botPx = 15 * 16 + x;
      expect(resolved.colorGroupIds[topPx]).toBe(5);
      expect(resolved.tones[topPx]).toBe(TONE_KEY_TO_INDEX.normal);
      expect(resolved.colorGroupIds[botPx]).toBe(5);
      expect(resolved.tones[botPx]).toBe(TONE_KEY_TO_INDEX.normal);
    }
  });
});

describe('dithering (all 10 rebane methods + transparency + cancellation)', () => {
  const selectedBlocks = buildDefaultSelectedBlocks();
  const colorGroups = PALETTE_DATA.colorGroups;

  it('exports all 10 rebane dither methods and runs every method cleanly', () => {
    expect(DITHER_METHOD_LIST).toHaveLength(10);
    const width = 32;
    const height = 32;
    const gradient = makeGradientRgba(width, height);
    const validGroupIds = new Set(colorGroups.map((g) => g.id));

    for (const method of DITHER_METHOD_LIST) {
      const settings = makeBaseSettings({
        ditherMethod: method,
        staircaseMode: 'CLASSIC',
        betterColour: true,
      });
      const result = ditherImageToMap(
        gradient,
        width,
        height,
        settings,
        selectedBlocks,
        colorGroups,
      );
      expect(result).not.toBeNull();
      if (!result) continue;

      expect(result.colorGroupIds.length).toBe(width * height);
      expect(result.tones.length).toBe(width * height);

      const usedGroups = new Set<number>();
      for (let i = 0; i < width * height; i++) {
        expect(validGroupIds.has(result.colorGroupIds[i])).toBe(true);
        expect(result.tones[i]).toBeGreaterThanOrEqual(0);
        expect(result.tones[i]).toBeLessThanOrEqual(2);
        usedGroups.add(result.colorGroupIds[i]);
      }
      // A full RGB gradient should span multiple distinct Minecraft color groups
      expect(usedGroups.size).toBeGreaterThan(5);
    }
  });

  it('respects staircase tone constraints (OFF -> normal, FULL_DARK -> dark, FULL_LIGHT -> light)', () => {
    const gradient = makeGradientRgba(16, 16);

    const flat = ditherImageToMap(
      gradient,
      16,
      16,
      makeBaseSettings({ staircaseMode: 'OFF', ditherMethod: 'FloydSteinberg' }),
      selectedBlocks,
      colorGroups,
    );
    expect(flat).not.toBeNull();
    expect(Array.from(flat!.tones).every((t) => t === TONE_KEY_TO_INDEX.normal)).toBe(true);

    const fullDark = ditherImageToMap(
      gradient,
      16,
      16,
      makeBaseSettings({ staircaseMode: 'FULL_DARK', ditherMethod: 'Bayer44' }),
      selectedBlocks,
      colorGroups,
    );
    expect(fullDark).not.toBeNull();
    expect(Array.from(fullDark!.tones).every((t) => t === TONE_KEY_TO_INDEX.dark)).toBe(true);

    const fullLight = ditherImageToMap(
      gradient,
      16,
      16,
      makeBaseSettings({ staircaseMode: 'FULL_LIGHT', ditherMethod: 'Atkinson' }),
      selectedBlocks,
      colorGroups,
    );
    expect(fullLight).not.toBeNull();
    expect(Array.from(fullLight!.tones).every((t) => t === TONE_KEY_TO_INDEX.light)).toBe(true);
  });

  it('maps transparent pixels to -1 and never diffuses error into or across transparent pixels', () => {
    // 2-color palette: black (0,0,0) and white (255,255,255)
    const twoGroups: ColorGroup[] = [
      {
        id: 1,
        key: 'BLACK',
        nameEn: 'Black',
        nameRu: 'Чёрный',
        tones: { dark: [0, 0, 0], normal: [0, 0, 0], light: [0, 0, 0] },
        blocks: [
          {
            id: 'black_concrete',
            nameEn: 'Black Concrete',
            nameRu: 'Чёрный бетон',
            supportBlockMandatory: false,
            flammable: false,
            atlas: [0, 0],
          },
        ],
      },
      {
        id: 2,
        key: 'WHITE',
        nameEn: 'White',
        nameRu: 'Белый',
        tones: { dark: [255, 255, 255], normal: [255, 255, 255], light: [255, 255, 255] },
        blocks: [
          {
            id: 'white_concrete',
            nameEn: 'White Concrete',
            nameRu: 'Белый бетон',
            supportBlockMandatory: false,
            flammable: false,
            atlas: [1, 0],
          },
        ],
      },
    ];
    const sel: Record<number, string | null> = { 1: 'black_concrete', 2: 'white_concrete' };

    // 3x1 row: [dark gray opaque (120,120,120), transparent, dark gray opaque (120,120,120)]
    const rgba = new Uint8ClampedArray([
      120, 120, 120, 255, // x=0 -> snaps to black (0), error = +120 -> tries to diffuse to x=1 (transparent!)
      0, 0, 0, 0, // x=1 -> transparent -> must stay -1 and absorb/skip error
      120, 120, 120, 255, // x=2 -> should snap to black (0) because no error diffused from x=1
    ]);

    const res = ditherImageToMap(
      rgba,
      3,
      1,
      makeBaseSettings({
        ditherMethod: 'FloydSteinberg',
        staircaseMode: 'OFF',
        betterColour: false,
        backgroundFill: { kind: 'transparent' },
      }),
      sel,
      twoGroups,
    );

    expect(res).not.toBeNull();
    expect(Array.from(res!.colorGroupIds)).toEqual([1, -1, 1]);
    expect(res!.tones[1]).toBe(1);
  });

  it('accumulates sub-integer errors in Float32Array without premature uint8 clamping loss', () => {
    const twoGroups: ColorGroup[] = [
      {
        id: 1,
        key: 'BLACK',
        nameEn: 'Black',
        nameRu: 'Чёрный',
        tones: { dark: [0, 0, 0], normal: [0, 0, 0], light: [0, 0, 0] },
        blocks: [
          {
            id: 'black_concrete',
            nameEn: 'Black Concrete',
            nameRu: 'Чёрный бетон',
            supportBlockMandatory: false,
            flammable: false,
            atlas: [0, 0],
          },
        ],
      },
      {
        id: 2,
        key: 'WHITE',
        nameEn: 'White',
        nameRu: 'Белый',
        tones: { dark: [255, 255, 255], normal: [255, 255, 255], light: [255, 255, 255] },
        blocks: [
          {
            id: 'white_concrete',
            nameEn: 'White Concrete',
            nameRu: 'Белый бетон',
            supportBlockMandatory: false,
            flammable: false,
            atlas: [1, 0],
          },
        ],
      },
    ];
    const sel: Record<number, string | null> = { 1: 'black_concrete', 2: 'white_concrete' };

    // Constant value (1, 1, 1) across 128x192: every Floyd-Steinberg tap (7/16=0.4375,
    // 5/16=0.3125, 3/16=0.1875, 1/16=0.0625) is < 0.5 and rounds to 0 in a uint8 buffer,
    // but Float32 accumulates it accurately until crossing 127.5 and emitting white pixels.
    const faint = makeSolidRgba(128, 192, 1, 1, 1, 255);
    const res = ditherImageToMap(
      faint,
      128,
      192,
      makeBaseSettings({
        ditherMethod: 'FloydSteinberg',
        staircaseMode: 'OFF',
        betterColour: false,
      }),
      sel,
      twoGroups,
    );

    expect(res).not.toBeNull();
    let whiteCount = 0;
    for (let i = 0; i < res!.colorGroupIds.length; i++) {
      if (res!.colorGroupIds[i] === 2) whiteCount++;
    }
    expect(whiteCount).toBeGreaterThan(10);
    expect(whiteCount).toBeLessThan(120);
  });

  it('returns null immediately on atomic cancellation (pre-set and mid-render)', () => {
    const gradient = makeGradientRgba(32, 32);

    // Pre-cancelled flag
    const preFlag = new Int32Array(new ArrayBuffer(4));
    Atomics.store(preFlag, 0, 1);

    for (const method of ['None', 'Bayer44', 'FloydSteinberg'] as const) {
      const res = ditherImageToMap(
        gradient,
        32,
        32,
        makeBaseSettings({ ditherMethod: method }),
        selectedBlocks,
        colorGroups,
        undefined,
        preFlag,
      );
      expect(res).toBeNull();
    }

    // Mid-render cancellation triggered on row progress
    for (const method of ['None', 'Ordered33', 'Stucki'] as const) {
      const midFlag = new Int32Array(new ArrayBuffer(4));
      let progressCalls = 0;
      const res = ditherImageToMap(
        gradient,
        32,
        32,
        makeBaseSettings({ ditherMethod: method }),
        selectedBlocks,
        colorGroups,
        () => {
          progressCalls++;
          if (progressCalls >= 3) {
            Atomics.store(midFlag, 0, 1);
          }
        },
        midFlag,
      );
      expect(res).toBeNull();
      expect(progressCalls).toBe(3);
    }
  });
});

describe('renderPipeline (overrides, backgroundFill, and rebane support block counts)', () => {
  const colorGroups = PALETTE_DATA.colorGroups;
  const selectedBlocks = buildDefaultSelectedBlocks();

  it('resolves effective pixels and preserves overrides across auto re-renders', () => {
    const width = 4;
    const height = 4;
    const autoIds1 = new Int16Array(16).fill(1); // Grass
    const autoTones1 = new Uint8Array(16).fill(1); // normal
    autoIds1[0] = -1; // empty pixel from transparent source

    const overrides = new Map<number, PixelOverride>([
      [2, { kind: 'paint', colorGroupId: 4, tone: 'light' }], // Painted Redstone light
      [5, { kind: 'empty' }], // Erased to empty background
    ]);

    // Transparent background
    expect(
      resolveEffectivePixel(0, autoIds1, autoTones1, overrides, { kind: 'transparent' }),
    ).toBeNull();
    expect(
      resolveEffectivePixel(2, autoIds1, autoTones1, overrides, { kind: 'transparent' }),
    ).toEqual({ colorGroupId: 4, tone: 'light' });
    expect(
      resolveEffectivePixel(5, autoIds1, autoTones1, overrides, { kind: 'transparent' }),
    ).toBeNull();

    const appliedTransparent = applyOverridesAndResolve({
      width,
      height,
      autoColorGroupIds: autoIds1,
      autoTones: autoTones1,
      overrides,
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ whereSupportBlocks: 'NONE' }),
    });

    expect(appliedTransparent.counts.emptyPixels).toBe(2); // indices 0 and 5
    expect(appliedTransparent.rgba[0 * 4 + 3]).toBe(0);
    expect(appliedTransparent.rgba[5 * 4 + 3]).toBe(0);
    expect(appliedTransparent.rgba[2 * 4 + 3]).toBe(255);
    expect(appliedTransparent.colorGroupIds[2]).toBe(4);
    expect(appliedTransparent.tones[2]).toBe(TONE_KEY_TO_INDEX.light);
    expect(appliedTransparent.counts.byColorGroup[4]).toBe(1);
    expect(appliedTransparent.counts.byColorGroup[1]).toBe(13);

    // Palette background fill converts both auto -1 (idx 0) and erased override (idx 5) to palette color
    const paletteBg = { kind: 'palette' as const, colorGroupId: 2, tone: 'normal' as const };
    const appliedPalette = applyOverridesAndResolve({
      width,
      height,
      autoColorGroupIds: autoIds1,
      autoTones: autoTones1,
      overrides,
      backgroundFill: paletteBg,
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ backgroundFill: paletteBg, whereSupportBlocks: 'NONE' }),
    });

    expect(appliedPalette.counts.emptyPixels).toBe(0);
    expect(appliedPalette.colorGroupIds[0]).toBe(2);
    expect(appliedPalette.colorGroupIds[5]).toBe(2);
    expect(appliedPalette.rgba[0 * 4 + 3]).toBe(255);
    expect(appliedPalette.rgba[5 * 4 + 3]).toBe(255);
    expect(appliedPalette.counts.byColorGroup[2]).toBe(2);

    // Simulate re-render (e.g. different dither / color change) with SAME overrides map
    const autoIds2 = new Int16Array(16).fill(5); // Ice everywhere
    const autoTones2 = new Uint8Array(16).fill(2); // light
    const reRendered = applyOverridesAndResolve({
      width,
      height,
      autoColorGroupIds: autoIds2,
      autoTones: autoTones2,
      overrides,
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ whereSupportBlocks: 'NONE' }),
    });

    // Overrides MUST remain intact after re-render
    expect(reRendered.colorGroupIds[2]).toBe(4);
    expect(reRendered.tones[2]).toBe(TONE_KEY_TO_INDEX.light);
    expect(reRendered.colorGroupIds[5]).toBe(-1);
    expect(reRendered.rgba[5 * 4 + 3]).toBe(0);
    // Unedited pixels reflect the new auto render
    expect(reRendered.colorGroupIds[1]).toBe(5);
    expect(reRendered.tones[1]).toBe(TONE_KEY_TO_INDEX.light);
  });

  it('matches rebane exact support block counts across all 4 modes and skips empty pixels', () => {
    const width = 128;
    const height = 128;
    const total = width * height;

    // 1. Completely empty canvas -> 0 support blocks in every mode
    const emptyIds = new Int16Array(total).fill(-1);
    const emptyTones = new Uint8Array(total).fill(1);
    for (const mode of ['NONE', 'IMPORTANT', 'ALL_OPTIMIZED', 'ALL_DOUBLE_OPTIMIZED'] as const) {
      expect(
        computeSupportBlockCounts(
          width,
          height,
          emptyIds,
          emptyTones,
          selectedBlocks,
          colorGroups,
          makeBaseSettings({ whereSupportBlocks: mode }),
        ),
      ).toBe(0);
    }

    // 2. Full 128x128 flat non-mandatory (Grass id=1, grass_block supportBlockMandatory=false)
    const grassIds = new Int16Array(total).fill(1);
    const normalTones = new Uint8Array(total).fill(1);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        grassIds,
        normalTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'NONE' }),
      ),
    ).toBe(128);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        grassIds,
        normalTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'IMPORTANT' }),
      ),
    ).toBe(128);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        grassIds,
        normalTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'ALL_OPTIMIZED' }),
      ),
    ).toBe(128);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        grassIds,
        normalTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'ALL_DOUBLE_OPTIMIZED' }),
      ),
    ).toBe(130 * 128);

    // 3. Full 128x128 flat mandatory (Sand id=2, default block 'sand' supportBlockMandatory=true)
    const sandIds = new Int16Array(total).fill(2);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        sandIds,
        normalTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'IMPORTANT' }),
      ),
    ).toBe(128 + total);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        sandIds,
        normalTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'ALL_OPTIMIZED' }),
      ),
    ).toBe(130 * 128);

    // 4. Full 128x128 FULL_DARK mandatory (Sand) in ALL_OPTIMIZED -> exact rebane count 258 * 128
    const darkTones = new Uint8Array(total).fill(0);
    expect(
      computeSupportBlockCounts(
        width,
        height,
        sandIds,
        darkTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ whereSupportBlocks: 'ALL_OPTIMIZED', staircaseMode: 'FULL_DARK' }),
      ),
    ).toBe(258 * 128);
  });

  it('clamps manual override tones in OFF / FULL_DARK / FULL_LIGHT without mutating overrides Map', () => {
    const autoIds = new Int16Array(4).fill(1);
    const autoTones = new Uint8Array([0, 1, 2, 1]); // dark, normal, light, normal
    const overrides = new Map<number, PixelOverride>([
      [0, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
      [1, { kind: 'paint', colorGroupId: 4, tone: 'dark' }],
    ]);

    // resolveEffectivePixel with staircaseMode clamps without mutating override objects
    expect(
      resolveEffectivePixel(0, autoIds, autoTones, overrides, { kind: 'transparent' }, 'OFF'),
    ).toEqual({ colorGroupId: 4, tone: 'normal' });
    expect(
      resolveEffectivePixel(0, autoIds, autoTones, overrides, { kind: 'transparent' }, 'FULL_DARK'),
    ).toEqual({ colorGroupId: 4, tone: 'dark' });
    expect(
      resolveEffectivePixel(1, autoIds, autoTones, overrides, { kind: 'transparent' }, 'FULL_LIGHT'),
    ).toEqual({ colorGroupId: 4, tone: 'light' });

    const fireGroup = colorGroups.find((g) => g.id === 4)!;

    // applyOverridesAndResolve in OFF mode -> all tones clamped to normal, RGBA uses normal RGB
    const offRes = applyOverridesAndResolve({
      width: 2,
      height: 2,
      autoColorGroupIds: autoIds,
      autoTones,
      overrides,
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ staircaseMode: 'OFF', whereSupportBlocks: 'NONE' }),
    });
    expect(Array.from(offRes.tones)).toEqual([1, 1, 1, 1]);
    expect([offRes.rgba[0], offRes.rgba[1], offRes.rgba[2]]).toEqual(fireGroup.tones.normal);

    // applyOverridesAndResolve in FULL_DARK -> all tones clamped to dark
    const darkRes = applyOverridesAndResolve({
      width: 2,
      height: 2,
      autoColorGroupIds: autoIds,
      autoTones,
      overrides,
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ staircaseMode: 'FULL_DARK', whereSupportBlocks: 'NONE' }),
    });
    expect(Array.from(darkRes.tones)).toEqual([0, 0, 0, 0]);
    expect([darkRes.rgba[0], darkRes.rgba[1], darkRes.rgba[2]]).toEqual(fireGroup.tones.dark);

    // Original overrides Map was NEVER mutated -> switching back to CLASSIC restores 'light' and 'dark'
    expect(overrides.get(0)).toEqual({ kind: 'paint', colorGroupId: 4, tone: 'light' });
    expect(overrides.get(1)).toEqual({ kind: 'paint', colorGroupId: 4, tone: 'dark' });

    const classicRes = applyOverridesAndResolve({
      width: 2,
      height: 2,
      autoColorGroupIds: autoIds,
      autoTones,
      overrides,
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'NONE' }),
    });
    expect(classicRes.tones[0]).toBe(TONE_KEY_TO_INDEX.light);
    expect(classicRes.tones[1]).toBe(TONE_KEY_TO_INDEX.dark);
    expect([classicRes.rgba[0], classicRes.rgba[1], classicRes.rgba[2]]).toEqual(
      fireGroup.tones.light,
    );
  });

  it('does not count phantom step-up support blocks on light pixels starting immediately after an air gap', () => {
    // 1x4 column: [air (-1), Grass light (1, 2), Grass normal (1, 1), air (-1)]
    // Grass is non-mandatory. Because row 1 starts after an air gap (runStart = 1 > 0, no north node):
    // - No noobline at z=0
    // - Row 1 (light): north is null -> stepUpFromNorth MUST be false! south is normal -> 0 support in ALL_OPTIMIZED, 1 support (not 2!) in ALL_DOUBLE_OPTIMIZED
    // - Row 2 (normal): north is non-mandatory, south is null -> 0 support in ALL_OPTIMIZED, 1 support in ALL_DOUBLE_OPTIMIZED
    const ids = new Int16Array([-1, 1, 1, -1]);
    const tones = new Uint8Array([1, 2, 1, 1]);

    expect(
      computeSupportBlockCounts(
        1,
        4,
        ids,
        tones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'ALL_OPTIMIZED' }),
      ),
    ).toBe(0);

    expect(
      computeSupportBlockCounts(
        1,
        4,
        ids,
        tones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'ALL_DOUBLE_OPTIMIZED' }),
      ),
    ).toBe(2);

    // By contrast, when row 0 starts at y=0 (has north noobline!) with tone=light:
    // noobline (1) + row 0 stepUpFromNorth (1) = 2 in ALL_OPTIMIZED
    const topIds = new Int16Array([1, 1, -1, -1]);
    const topTones = new Uint8Array([2, 1, 1, 1]);
    expect(
      computeSupportBlockCounts(
        1,
        4,
        topIds,
        topTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ staircaseMode: 'CLASSIC', whereSupportBlocks: 'ALL_OPTIMIZED' }),
      ),
    ).toBe(2);

    // And in OFF mode, raw light tones are clamped to normal, so top row light produces only 1 (noobline) in ALL_OPTIMIZED
    expect(
      computeSupportBlockCounts(
        1,
        4,
        topIds,
        topTones,
        selectedBlocks,
        colorGroups,
        makeBaseSettings({ staircaseMode: 'OFF', whereSupportBlocks: 'ALL_OPTIMIZED' }),
      ),
    ).toBe(1);
  });

  it('achieves bit-for-bit equivalence between compositeLayersAndResolve and applyOverridesAndResolve', () => {
    const width = 4;
    const height = 4;
    const autoIds = new Int16Array([
      -1, 1, 2, 4,
      1, 2, -1, 5,
      2, 4, 5, 1,
      -1, 1, 2, 4,
    ]);
    const autoTones = new Uint8Array([
      1, 0, 1, 2,
      2, 1, 0, 2,
      0, 1, 2, 0,
      1, 2, 0, 1,
    ]);
    const overrides = new Map<number, PixelOverride>([
      [1, { kind: 'empty' }], // erased auto pixel
      [3, { kind: 'paint', colorGroupId: 5, tone: 'dark' }], // painted over auto
      [6, { kind: 'paint', colorGroupId: 4, tone: 'light' }], // painted over transparent auto
      [14, { kind: 'paint', colorGroupId: 9999, tone: 'normal' }], // unknown groupId edge case
    ]);
    const autoLayer: MapartLayer = {
      id: 'layer-auto',
      name: 'Base',
      kind: 'auto',
      visible: true,
      pixels: overrides,
    };

    for (const backgroundFill of [
      { kind: 'transparent' as const },
      { kind: 'palette' as const, colorGroupId: 5, tone: 'light' as const },
    ]) {
      for (const staircaseMode of ['CLASSIC', 'OFF', 'FULL_DARK'] as const) {
        const settings = makeBaseSettings({
          backgroundFill,
          staircaseMode,
          whereSupportBlocks: 'ALL_OPTIMIZED',
        });

        const legacy = applyOverridesAndResolve({
          width,
          height,
          autoColorGroupIds: autoIds,
          autoTones,
          overrides,
          backgroundFill,
          selectedBlocks,
          colorGroups,
          settings,
        });

        const composited = compositeLayersAndResolve({
          width,
          height,
          autoColorGroupIds: autoIds,
          autoTones,
          layers: [autoLayer],
          backgroundFill,
          selectedBlocks,
          colorGroups,
          settings,
        });

        expect(composited.colorGroupIds).toEqual(legacy.colorGroupIds);
        expect(composited.tones).toEqual(legacy.tones);
        expect(composited.rgba).toEqual(legacy.rgba);
        expect(composited.counts).toEqual(legacy.counts);
      }
    }
  });

  it('composites multi-layer stacks bottom-to-top, excludes hidden layers, and lets lower layers show through auto holes', () => {
    const width = 4;
    const height = 2;
    const autoIds = new Int16Array([
      -1, 1, 1, 1,
      1, 1, -1, 1,
    ]);
    const autoTones = new Uint8Array([
      1, 0, 1, 2,
      1, 1, 1, 0,
    ]);

    const bottomPaint: MapartLayer = {
      id: 'bottom-paint',
      name: 'Underlay',
      kind: 'paint',
      visible: true,
      pixels: new Map<number, PixelOverride>([
        [0, { kind: 'paint', colorGroupId: 4, tone: 'light' }], // under auto -1 -> visible!
        [1, { kind: 'paint', colorGroupId: 4, tone: 'dark' }], // covered by opaque auto -> hidden!
        [2, { kind: 'paint', colorGroupId: 5, tone: 'light' }], // under auto { kind: 'empty' } hole -> visible!
        [3, { kind: 'paint', colorGroupId: 2, tone: 'normal' }], // covered by auto paint -> hidden!
      ]),
    };

    const autoLayer: MapartLayer = {
      id: 'auto',
      name: 'Auto',
      kind: 'auto',
      visible: true,
      pixels: new Map<number, PixelOverride>([
        [2, { kind: 'empty' }], // hole MUST let bottomPaint (group 5, light) show through!
        [3, { kind: 'paint', colorGroupId: 2, tone: 'dark' }], // painted on auto covers bottomPaint
        [5, { kind: 'empty' }], // hole with nothing below -> falls through to backgroundFill
      ]),
    };

    const hiddenTop: MapartLayer = {
      id: 'hidden-top',
      name: 'Hidden',
      kind: 'paint',
      visible: false,
      pixels: new Map<number, PixelOverride>([
        [0, { kind: 'paint', colorGroupId: 2, tone: 'normal' }],
        [7, { kind: 'paint', colorGroupId: 2, tone: 'normal' }],
      ]),
    };

    const topPaint: MapartLayer = {
      id: 'top-paint',
      name: 'Overlay',
      kind: 'paint',
      visible: true,
      pixels: new Map<number, PixelOverride>([
        [4, { kind: 'paint', colorGroupId: 4, tone: 'normal' }], // covers auto
        [6, { kind: 'empty' }], // stray empty entry on paint layer must not overwrite lower layers
      ]),
    };

    const settings = makeBaseSettings({
      staircaseMode: 'CLASSIC',
      whereSupportBlocks: 'NONE',
      backgroundFill: { kind: 'transparent' },
    });

    const result = compositeLayersAndResolve({
      width,
      height,
      autoColorGroupIds: autoIds,
      autoTones,
      layers: [bottomPaint, autoLayer, hiddenTop, topPaint],
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings,
    });

    // Pixel 0: bottomPaint (4, light) shows through auto -1; hiddenTop ignored
    expect(result.colorGroupIds[0]).toBe(4);
    expect(result.tones[0]).toBe(TONE_KEY_TO_INDEX.light);
    // Pixel 1: opaque auto (1, dark) covers bottomPaint
    expect(result.colorGroupIds[1]).toBe(1);
    expect(result.tones[1]).toBe(TONE_KEY_TO_INDEX.dark);
    // Pixel 2: bottomPaint (5, light) shows through auto { kind: 'empty' } hole
    expect(result.colorGroupIds[2]).toBe(5);
    expect(result.tones[2]).toBe(TONE_KEY_TO_INDEX.light);
    // Pixel 3: auto paint override (2, dark) covers bottomPaint
    expect(result.colorGroupIds[3]).toBe(2);
    expect(result.tones[3]).toBe(TONE_KEY_TO_INDEX.dark);
    // Pixel 4: topPaint (4, normal) covers auto
    expect(result.colorGroupIds[4]).toBe(4);
    expect(result.tones[4]).toBe(TONE_KEY_TO_INDEX.normal);
    // Pixel 5: auto hole with nothing below -> empty (-1, alpha 0)
    expect(result.colorGroupIds[5]).toBe(-1);
    expect(result.rgba[5 * 4 + 3]).toBe(0);
    // Pixel 6: auto -1 with nothing below -> empty (-1, alpha 0)
    expect(result.colorGroupIds[6]).toBe(-1);
    expect(result.rgba[6 * 4 + 3]).toBe(0);
    // Pixel 7: auto (1, dark); hiddenTop excluded
    expect(result.colorGroupIds[7]).toBe(1);
    expect(result.tones[7]).toBe(TONE_KEY_TO_INDEX.dark);

    // MaterialCounts reflect visible composited pixels only (hiddenTop excluded)
    expect(result.counts.emptyPixels).toBe(2);
    expect(result.counts.byColorGroup[1]).toBe(2); // idx 1, 7
    expect(result.counts.byColorGroup[2]).toBe(1); // idx 3
    expect(result.counts.byColorGroup[4]).toBe(2); // idx 0, 4
    expect(result.counts.byColorGroup[5]).toBe(1); // idx 2

    // Palette backgroundFill fills remaining transparent pixels (idx 5 and 6)
    const paletteBg = { kind: 'palette' as const, colorGroupId: 5, tone: 'dark' as const };
    const withBg = compositeLayersAndResolve({
      width,
      height,
      autoColorGroupIds: autoIds,
      autoTones,
      layers: [bottomPaint, autoLayer, hiddenTop, topPaint],
      backgroundFill: paletteBg,
      selectedBlocks,
      colorGroups,
      settings: makeBaseSettings({ backgroundFill: paletteBg, whereSupportBlocks: 'NONE' }),
    });
    expect(withBg.counts.emptyPixels).toBe(0);
    expect(withBg.colorGroupIds[5]).toBe(5);
    expect(withBg.tones[5]).toBe(TONE_KEY_TO_INDEX.dark);
    expect(withBg.colorGroupIds[6]).toBe(5);
    expect(withBg.counts.byColorGroup[5]).toBe(3);

    // All layers hidden -> only backgroundFill remains
    const allHidden = compositeLayersAndResolve({
      width,
      height,
      autoColorGroupIds: autoIds,
      autoTones,
      layers: [{ ...autoLayer, visible: false }, { ...bottomPaint, visible: false }],
      backgroundFill: { kind: 'transparent' },
      selectedBlocks,
      colorGroups,
      settings,
    });
    expect(allHidden.counts.emptyPixels).toBe(8);
    expect(allHidden.counts.totalBlocks).toBe(0);
  });

  it('supports single-layer lookups, sparse layer buffers, and excluding-layer composite preview', () => {
    const width = 2;
    const height = 2;
    const autoIds = new Int16Array([1, -1, 2, 1]);
    const autoTones = new Uint8Array([0, 1, 2, 1]);

    const autoLayer: MapartLayer = {
      id: 'auto',
      name: 'Auto',
      kind: 'auto',
      visible: true,
      pixels: new Map<number, PixelOverride>([
        [0, { kind: 'empty' }],
        [1, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
      ]),
    };

    const paintLayer: MapartLayer = {
      id: 'paint-1',
      name: 'Paint 1',
      kind: 'paint',
      visible: true,
      pixels: new Map<number, PixelOverride>([
        [0, { kind: 'paint', colorGroupId: 5, tone: 'dark' }],
        [2, { kind: 'paint', colorGroupId: 4, tone: 'light' }],
        [3, { kind: 'empty' }],
      ]),
    };

    const hiddenLayer: MapartLayer = {
      id: 'paint-hidden',
      name: 'Hidden',
      kind: 'paint',
      visible: false,
      pixels: new Map<number, PixelOverride>([
        [0, { kind: 'paint', colorGroupId: 2, tone: 'normal' }],
      ]),
    };

    // resolveLayerPixelAt: strict single-layer lookup (no backgroundFill)
    expect(resolveLayerPixelAt(autoLayer, 0, autoIds, autoTones)).toBeNull(); // erased hole
    expect(resolveLayerPixelAt(autoLayer, 1, autoIds, autoTones)).toEqual({
      colorGroupId: 4,
      tone: 'light',
    });
    expect(resolveLayerPixelAt(autoLayer, 1, autoIds, autoTones, 'OFF')).toEqual({
      colorGroupId: 4,
      tone: 'normal',
    });
    expect(resolveLayerPixelAt(autoLayer, 2, autoIds, autoTones)).toEqual({
      colorGroupId: 2,
      tone: 'light',
    });
    expect(resolveLayerPixelAt(autoLayer, -1, autoIds, autoTones)).toBeNull();
    expect(resolveLayerPixelAt(autoLayer, 4, autoIds, autoTones)).toBeNull();

    expect(resolveLayerPixelAt(paintLayer, 0, autoIds, autoTones)).toEqual({
      colorGroupId: 5,
      tone: 'dark',
    });
    expect(resolveLayerPixelAt(paintLayer, 0, autoIds, autoTones, 'FULL_LIGHT')).toEqual({
      colorGroupId: 5,
      tone: 'light',
    });
    expect(resolveLayerPixelAt(paintLayer, 1, autoIds, autoTones)).toBeNull();
    expect(resolveLayerPixelAt(paintLayer, 3, autoIds, autoTones)).toBeNull();

    // resolveLayerBuffers: sparse paint & auto layers with staircase clamping
    const paintBuf = resolveLayerBuffers(paintLayer, width, height, autoIds, autoTones, 'OFF');
    expect(Array.from(paintBuf.colorGroupIds)).toEqual([5, -1, 4, -1]);
    expect(Array.from(paintBuf.tones)).toEqual([1, 1, 1, 1]);

    const autoBuf = resolveLayerBuffers(autoLayer, width, height, autoIds, autoTones, 'CLASSIC');
    expect(Array.from(autoBuf.colorGroupIds)).toEqual([-1, 4, 2, 1]);
    expect(Array.from(autoBuf.tones)).toEqual([1, 2, 2, 1]);

    // resolveCompositePixelExcludingLayer: live eraser underlay preview
    const stack = [autoLayer, paintLayer, hiddenLayer];
    const paletteBg = { kind: 'palette' as const, colorGroupId: 5, tone: 'light' as const };

    // Excluding paintLayer at idx 2 reveals autoLayer underneath (2, light)
    expect(
      resolveCompositePixelExcludingLayer(2, stack, 'paint-1', autoIds, autoTones, {
        kind: 'transparent',
      }),
    ).toEqual({ colorGroupId: 2, tone: 'light' });

    // Excluding paintLayer at idx 0: autoLayer has hole, hiddenLayer skipped -> falls back to backgroundFill
    expect(
      resolveCompositePixelExcludingLayer(0, stack, 'paint-1', autoIds, autoTones, {
        kind: 'transparent',
      }),
    ).toBeNull();
    expect(
      resolveCompositePixelExcludingLayer(0, stack, 'paint-1', autoIds, autoTones, paletteBg, 'OFF'),
    ).toEqual({ colorGroupId: 5, tone: 'normal' });

    // Excluding autoLayer at idx 2 still sees visible paintLayer ABOVE it
    expect(
      resolveCompositePixelExcludingLayer(2, stack, 'auto', autoIds, autoTones, {
        kind: 'transparent',
      }),
    ).toEqual({ colorGroupId: 4, tone: 'light' });

    // Out-of-bounds returns null even with palette backgroundFill
    expect(
      resolveCompositePixelExcludingLayer(99, stack, 'paint-1', autoIds, autoTones, paletteBg),
    ).toBeNull();
  });
});

describe('RenderWorkerManager', () => {
  it('gracefully runs in Node fallback environment and cancels superseded jobs cleanly', async () => {
    const manager = new RenderWorkerManager();
    const src = makeSolidRgba(16, 16, 127, 178, 56, 255);
    const settings = makeBaseSettings({ ditherMethod: 'None' });
    const selectedBlocks = buildDefaultSelectedBlocks();

    const cancelledSpy = vi.fn();
    const firstResultSpy = vi.fn();

    const result = await new Promise<{
      width: number;
      height: number;
      autoColorGroupIds: Int16Array;
    }>((resolve, reject) => {
      // First job gets superseded immediately by second job
      manager.requestRender(
        {
          sourceRgba: src,
          sourceWidth: 16,
          sourceHeight: 16,
          settings,
          selectedBlocks,
          colorGroups: PALETTE_DATA.colorGroups,
        },
        {
          onResult: firstResultSpy,
          onCancelled: cancelledSpy,
          onError: reject,
        },
      );

      manager.requestRender(
        {
          sourceRgba: src,
          sourceWidth: 16,
          sourceHeight: 16,
          settings,
          selectedBlocks,
          colorGroups: PALETTE_DATA.colorGroups,
        },
        {
          onResult: (res) => resolve(res),
          onError: reject,
        },
      );
    });

    expect(cancelledSpy).toHaveBeenCalledTimes(1);
    expect(firstResultSpy).not.toHaveBeenCalled();
    expect(result.width).toBe(128);
    expect(result.height).toBe(128);
    expect(result.autoColorGroupIds.length).toBe(128 * 128);
    // Source buffer must never be detached
    expect(src.byteLength).toBe(16 * 16 * 4);

    manager.dispose();
  });

  it('terminates active Web Worker, flips atomic cancel flag, and swaps pre-warmed standby immediately', async () => {
    const createdWorkers: Array<{
      terminated: boolean;
      postedMessages: unknown[];
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      postMessage: (msg: unknown) => void;
      terminate: () => void;
    }> = [];

    class MockWorker {
      public terminated = false;
      public postedMessages: unknown[] = [];
      public onmessage: ((e: MessageEvent) => void) | null = null;
      public onerror: ((e: ErrorEvent) => void) | null = null;

      constructor() {
        createdWorkers.push(this);
      }

      public postMessage(msg: unknown): void {
        this.postedMessages.push(msg);
      }

      public terminate(): void {
        this.terminated = true;
      }
    }

    const originalWorker = globalThis.Worker;
    Object.defineProperty(globalThis, 'Worker', {
      value: MockWorker,
      configurable: true,
      writable: true,
    });

    try {
      const manager = new RenderWorkerManager();
      const src = makeSolidRgba(8, 8, 127, 178, 56, 255);
      const settings = makeBaseSettings({ ditherMethod: 'None' });
      const selectedBlocks = buildDefaultSelectedBlocks();

      const cancelled1 = vi.fn();
      const result1 = vi.fn();
      const result2 = vi.fn();

      // Job 1 spawns active worker and schedules standby spawn
      manager.requestRender(
        {
          sourceRgba: src,
          sourceWidth: 8,
          sourceHeight: 8,
          settings,
          selectedBlocks,
          colorGroups: PALETTE_DATA.colorGroups,
        },
        { onResult: result1, onCancelled: cancelled1 },
      );

      // Let async standby spawn run
      await new Promise((r) => setTimeout(r, 10));
      expect(createdWorkers.length).toBe(2);
      const firstActive = createdWorkers[0];
      const preWarmedStandby = createdWorkers[1];

      const req1 = firstActive.postedMessages[0] as { cancelFlag?: Int32Array };

      // Job 2 interrupts in-flight Job 1: terminates firstActive & swaps in preWarmedStandby immediately
      manager.requestRender(
        {
          sourceRgba: src,
          sourceWidth: 8,
          sourceHeight: 8,
          settings,
          selectedBlocks,
          colorGroups: PALETTE_DATA.colorGroups,
        },
        { onResult: result2 },
      );

      expect(cancelled1).toHaveBeenCalledTimes(1);
      expect(firstActive.terminated).toBe(true);
      if (req1.cancelFlag !== undefined) {
        expect(Atomics.load(req1.cancelFlag, 0)).toBe(1);
      }
      // Pre-warmed standby was swapped in synchronously and already received Job 2
      expect(preWarmedStandby.postedMessages.length).toBe(1);

      // Simulate worker posting result for job 2
      const req2 = preWarmedStandby.postedMessages[0] as { jobId: number };
      preWarmedStandby.onmessage?.({
        data: {
          type: 'RESULT',
          jobId: req2.jobId,
          width: 128,
          height: 128,
          autoColorGroupIds: new Int16Array(128 * 128).fill(1),
          autoTones: new Uint8Array(128 * 128).fill(1),
          durationMs: 4.2,
        },
      } as MessageEvent);

      expect(result1).not.toHaveBeenCalled();
      expect(result2).toHaveBeenCalledTimes(1);

      // Fresh standby should be spawned asynchronously after swap
      await new Promise((r) => setTimeout(r, 10));
      expect(createdWorkers.length).toBe(3);

      manager.dispose();
      expect(preWarmedStandby.terminated).toBe(true);
      expect(createdWorkers[2].terminated).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'Worker', {
        value: originalWorker,
        configurable: true,
        writable: true,
      });
    }
  });

  it('cleans up dead standby workers and degrades seamlessly to async fallback on initial module worker error', async () => {
    const createdWorkers: Array<{
      terminated: boolean;
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      postMessage: (msg: unknown) => void;
      terminate: () => void;
    }> = [];

    class FailingMockWorker {
      public terminated = false;
      public onmessage: ((e: MessageEvent) => void) | null = null;
      public onerror: ((e: ErrorEvent) => void) | null = null;

      constructor() {
        createdWorkers.push(this);
      }

      public postMessage(): void {
        // Simulate async module-worker load failure before any result is returned
        setTimeout(() => {
          this.onerror?.({ message: 'Module load failed' } as ErrorEvent);
        }, 0);
      }

      public terminate(): void {
        this.terminated = true;
      }
    }

    const originalWorker = globalThis.Worker;
    Object.defineProperty(globalThis, 'Worker', {
      value: FailingMockWorker,
      configurable: true,
      writable: true,
    });

    try {
      const manager = new RenderWorkerManager();
      const src = makeSolidRgba(8, 8, 127, 178, 56, 255);
      const settings = makeBaseSettings({ ditherMethod: 'None' });
      const selectedBlocks = buildDefaultSelectedBlocks();
      const errorSpy = vi.fn();

      const res = await new Promise<{ width: number; height: number }>((resolve) => {
        manager.requestRender(
          {
            sourceRgba: src,
            sourceWidth: 8,
            sourceHeight: 8,
            settings,
            selectedBlocks,
            colorGroups: PALETTE_DATA.colorGroups,
          },
          {
            onResult: (r) => resolve(r),
            onError: errorSpy,
          },
        );
      });

      // Fallback succeeded seamlessly without reporting an error to caller
      expect(errorSpy).not.toHaveBeenCalled();
      expect(res.width).toBe(128);
      expect(res.height).toBe(128);
      expect(createdWorkers[0].terminated).toBe(true);

      // Subsequent renders bypass dead workers directly via fallback (no new workers spawned)
      const countAfterFail = createdWorkers.length;
      const res2 = await new Promise<{ width: number; height: number }>((resolve) => {
        manager.requestRender(
          {
            sourceRgba: src,
            sourceWidth: 8,
            sourceHeight: 8,
            settings,
            selectedBlocks,
            colorGroups: PALETTE_DATA.colorGroups,
          },
          {
            onResult: (r) => resolve(r),
            onError: errorSpy,
          },
        );
      });
      expect(res2.width).toBe(128);
      expect(createdWorkers.length).toBe(countAfterFail);

      manager.dispose();
    } finally {
      Object.defineProperty(globalThis, 'Worker', {
        value: originalWorker,
        configurable: true,
        writable: true,
      });
    }
  });

  it('terminates and discards standbyWorker on idle onerror so subsequent requestRender never hangs', async () => {
    const createdWorkers: Array<{
      terminated: boolean;
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      postMessage: (msg: unknown) => void;
      terminate: () => void;
    }> = [];

    class StandbyFailingWorker {
      public terminated = false;
      public onmessage: ((e: MessageEvent) => void) | null = null;
      public onerror: ((e: ErrorEvent) => void) | null = null;

      constructor() {
        createdWorkers.push(this);
      }

      public postMessage(msg: unknown): void {
        const req = msg as { jobId: number };
        setTimeout(() => {
          this.onmessage?.({
            data: {
              type: 'RESULT',
              jobId: req.jobId,
              width: 128,
              height: 128,
              autoColorGroupIds: new Int16Array(128 * 128).fill(1),
              autoTones: new Uint8Array(128 * 128).fill(1),
              durationMs: 1,
            },
          } as MessageEvent);
        }, 0);
      }

      public terminate(): void {
        this.terminated = true;
      }
    }

    const originalWorker = globalThis.Worker;
    Object.defineProperty(globalThis, 'Worker', {
      value: StandbyFailingWorker,
      configurable: true,
      writable: true,
    });

    try {
      const manager = new RenderWorkerManager();
      const src = makeSolidRgba(8, 8, 127, 178, 56, 255);
      const settings = makeBaseSettings({ ditherMethod: 'None' });
      const selectedBlocks = buildDefaultSelectedBlocks();

      // Job 1 runs on worker 0 and spawns standby worker 1 asynchronously
      await new Promise<void>((resolve) => {
        manager.requestRender(
          {
            sourceRgba: src,
            sourceWidth: 8,
            sourceHeight: 8,
            settings,
            selectedBlocks,
            colorGroups: PALETTE_DATA.colorGroups,
          },
          { onResult: () => resolve() },
        );
      });

      await new Promise((r) => setTimeout(r, 10));
      expect(createdWorkers.length).toBe(2);
      const standby = createdWorkers[1];
      expect(standby.onerror).not.toBeNull();

      // Simulate idle standby worker firing onerror before ever being used
      standby.onerror?.({ message: 'Standby load error' } as ErrorEvent);
      expect(standby.terminated).toBe(true);

      // Next render must complete cleanly via fallback (never hanging on dead standby)
      const res = await new Promise<{ width: number; height: number }>((resolve) => {
        manager.requestRender(
          {
            sourceRgba: src,
            sourceWidth: 8,
            sourceHeight: 8,
            settings,
            selectedBlocks,
            colorGroups: PALETTE_DATA.colorGroups,
          },
          { onResult: (r) => resolve(r) },
        );
      });
      expect(res.width).toBe(128);
      expect(res.height).toBe(128);

      manager.dispose();
    } finally {
      Object.defineProperty(globalThis, 'Worker', {
        value: originalWorker,
        configurable: true,
        writable: true,
      });
    }
  });
});
