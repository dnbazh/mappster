import React, { useMemo } from 'react';
import type {
  BackgroundBlendMode,
  DitherMethodId,
  StaircaseMode,
  SupportBlockMode,
} from '../../types/mapart';

/**
 * Crisp side cross-section SVG illustrations for the 5 Minecraft staircasing modes.
 * Columns go left-to-right (North -> South).
 * Top color ribbon shows resulting map shade: light (brighter), normal (mid), dark (deeper).
 */
export const StaircaseDiagram: React.FC<{ mode: StaircaseMode; className?: string }> = React.memo(
  ({ mode, className = '' }) => {
    const columns: Array<{ y: number; shade: 'dark' | 'normal' | 'light' }> = useMemo(() => {
      switch (mode) {
        case 'OFF':
          return [
            { y: 1, shade: 'normal' },
            { y: 1, shade: 'normal' },
            { y: 1, shade: 'normal' },
            { y: 1, shade: 'normal' },
            { y: 1, shade: 'normal' },
            { y: 1, shade: 'normal' },
          ];
        case 'CLASSIC':
          return [
            { y: 1, shade: 'normal' },
            { y: 2, shade: 'light' },
            { y: 3, shade: 'light' },
            { y: 4, shade: 'light' },
            { y: 3, shade: 'dark' },
            { y: 4, shade: 'light' },
          ];
        case 'VALLEY':
          return [
            { y: 1, shade: 'normal' },
            { y: 2, shade: 'light' },
            { y: 0, shade: 'dark' },
            { y: 1, shade: 'light' },
            { y: 2, shade: 'light' },
            { y: 0, shade: 'dark' },
          ];
        case 'FULL_DARK':
          return [
            { y: 5, shade: 'dark' },
            { y: 4, shade: 'dark' },
            { y: 3, shade: 'dark' },
            { y: 2, shade: 'dark' },
            { y: 1, shade: 'dark' },
            { y: 0, shade: 'dark' },
          ];
        case 'FULL_LIGHT':
          return [
            { y: 0, shade: 'light' },
            { y: 1, shade: 'light' },
            { y: 2, shade: 'light' },
            { y: 3, shade: 'light' },
            { y: 4, shade: 'light' },
            { y: 5, shade: 'light' },
          ];
      }
    }, [mode]);

    const shadeFill = {
      light: '#818cf8',
      normal: '#6366f1',
      dark: '#3730a3',
    };

    const topShadeStroke = {
      light: '#38bdf8',
      normal: '#a5b4fc',
      dark: '#312e81',
    };

    return (
      <svg
        viewBox="0 0 84 44"
        className={`w-full h-14 shrink-0 ${className}`}
        aria-hidden="true"
      >
        {/* Subtle horizontal baseline grid */}
        <line x1="4" y1="39" x2="80" y2="39" stroke="currentColor" strokeOpacity="0.16" strokeWidth="1" />
        <line x1="4" y1="27" x2="80" y2="27" stroke="currentColor" strokeOpacity="0.07" strokeDasharray="2 2" strokeWidth="1" />
        <line x1="4" y1="15" x2="80" y2="15" stroke="currentColor" strokeOpacity="0.07" strokeDasharray="2 2" strokeWidth="1" />

        {/* North -> South tiny indicator */}
        <text x="5" y="9" fontSize="7" fill="currentColor" fillOpacity="0.45" fontWeight="600">
          N→S
        </text>

        {/* Noobline anchor block on far left */}
        <rect
          x="6"
          y={33 - (mode === 'FULL_DARK' ? 5 : mode === 'FULL_LIGHT' ? 0 : 1) * 4.5}
          width="8"
          height="5"
          rx="1.2"
          fill="currentColor"
          fillOpacity="0.22"
        />

        {/* Staircased map blocks */}
        {columns.map((col, idx) => {
          const x = 16 + idx * 10;
          const y = 33 - col.y * 4.5;
          return (
            <g key={idx}>
              <rect
                x={x}
                y={y}
                width="8.5"
                height="5.2"
                rx="1.2"
                fill={shadeFill[col.shade]}
              />
              <rect
                x={x + 0.5}
                y={y}
                width="7.5"
                height="1.4"
                rx="0.6"
                fill={topShadeStroke[col.shade]}
              />
            </g>
          );
        })}
      </svg>
    );
  },
);
StaircaseDiagram.displayName = 'StaircaseDiagram';

/**
 * Side cross-section SVG for the 4 Support Block placement modes.
 * Highlighted amber block = gravity/carpet block requiring support.
 * Indigo blocks = regular map blocks.
 * Slate hatched blocks = support blocks placed beneath.
 */
export const SupportBlockDiagram: React.FC<{ mode: SupportBlockMode; className?: string }> =
  React.memo(({ mode, className = '' }) => {
    // 5 columns: indices 1 and 3 are "mandatory support" blocks (e.g. carpet / sand)
    const blocks = [
      { y: 1, mandatory: false },
      { y: 2, mandatory: true },
      { y: 1, mandatory: false },
      { y: 2, mandatory: true },
      { y: 1, mandatory: false },
    ];

    const supportBelow = (idx: number, mandatory: boolean): number => {
      if (mode === 'NONE') return 0;
      if (mode === 'IMPORTANT') return mandatory ? 1 : 0;
      if (mode === 'ALL_OPTIMIZED') return 1;
      // ALL_DOUBLE_OPTIMIZED
      return mandatory ? 2 : idx % 2 === 0 ? 1 : 1;
    };

    return (
      <svg viewBox="0 0 76 38" className={`w-full h-12 shrink-0 ${className}`} aria-hidden="true">
        <line x1="4" y1="35" x2="72" y2="35" stroke="currentColor" strokeOpacity="0.15" strokeWidth="1" />
        {blocks.map((b, idx) => {
          const x = 8 + idx * 12;
          const baseY = b.y === 2 ? 9 : 15;
          const supports = supportBelow(idx, b.mandatory);
          return (
            <g key={idx}>
              {/* Map block */}
              <rect
                x={x}
                y={baseY}
                width="9.5"
                height={b.mandatory ? 3.5 : 5.5}
                rx="1.2"
                fill={b.mandatory ? '#f59e0b' : '#6366f1'}
              />
              {/* Support blocks directly underneath */}
              {Array.from({ length: supports }).map((_, sIdx) => {
                const sy = baseY + (b.mandatory ? 4.3 : 6.3) + sIdx * 6.2;
                return (
                  <rect
                    key={sIdx}
                    x={x}
                    y={sy}
                    width="9.5"
                    height="5.2"
                    rx="1.2"
                    fill="currentColor"
                    fillOpacity={sIdx === 0 ? 0.34 : 0.2}
                    stroke="currentColor"
                    strokeOpacity="0.45"
                    strokeWidth="0.6"
                  />
                );
              })}
            </g>
          );
        })}
      </svg>
    );
  });
SupportBlockDiagram.displayName = 'SupportBlockDiagram';

/**
 * Visual comparison strip for CIE L*a*b* perceptual color matching vs Euclidean RGB.
 */
export const BetterColourDiagram: React.FC<{ enabled: boolean }> = React.memo(({ enabled }) => {
  const rgbSwatches = ['#1e3a8a', '#3730a3', '#4f46e5', '#7c3aed', '#0891b2', '#10b981'];
  const labSwatches = ['#1e3a8a', '#2552a3', '#2d6ab8', '#3383c7', '#2c9bc7', '#1cb0b5'];
  const active = enabled ? labSwatches : rgbSwatches;

  return (
    <svg viewBox="0 0 96 18" className="w-28 h-5 shrink-0 rounded overflow-hidden" aria-hidden="true">
      {active.map((hex, i) => (
        <rect key={i} x={i * 16} y="0" width="16" height="18" fill={hex} />
      ))}
      <rect
        x="0.5"
        y="0.5"
        width="95"
        height="17"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.18"
      />
    </svg>
  );
});
BetterColourDiagram.displayName = 'BetterColourDiagram';

/**
 * Real deterministic 20x12 monochrome-to-accent dithering ramp for all 10 rebane methods.
 * Renders crisp miniature pixel patterns so users immediately see each algorithm's texture!
 */
const DITHER_KERNELS: Partial<
  Record<DitherMethodId, { divisor: number; taps: Array<[number, number, number]> }>
> = {
  FloydSteinberg: {
    divisor: 16,
    taps: [
      [1, 0, 7],
      [-1, 1, 3],
      [0, 1, 5],
      [1, 1, 1],
    ],
  },
  MinAvgErr: {
    divisor: 48,
    taps: [
      [1, 0, 7],
      [2, 0, 5],
      [-2, 1, 3],
      [-1, 1, 5],
      [0, 1, 7],
      [1, 1, 5],
      [2, 1, 3],
      [-2, 2, 1],
      [-1, 2, 3],
      [0, 2, 5],
      [1, 2, 3],
      [2, 2, 1],
    ],
  },
  Burkes: {
    divisor: 32,
    taps: [
      [1, 0, 8],
      [2, 0, 4],
      [-2, 1, 2],
      [-1, 1, 4],
      [0, 1, 8],
      [1, 1, 4],
      [2, 1, 2],
    ],
  },
  SierraLite: {
    divisor: 4,
    taps: [
      [1, 0, 2],
      [-1, 1, 1],
      [0, 1, 1],
    ],
  },
  Stucki: {
    divisor: 42,
    taps: [
      [1, 0, 8],
      [2, 0, 4],
      [-2, 1, 2],
      [-1, 1, 4],
      [0, 1, 8],
      [1, 1, 4],
      [2, 1, 2],
      [-2, 2, 1],
      [-1, 2, 2],
      [0, 2, 4],
      [1, 2, 2],
      [2, 2, 1],
    ],
  },
  Atkinson: {
    divisor: 8,
    taps: [
      [1, 0, 1],
      [2, 0, 1],
      [-1, 1, 1],
      [0, 1, 1],
      [1, 1, 1],
      [0, 2, 1],
    ],
  },
};

const BAYER_22 = [
  [0, 2],
  [3, 1],
];

const ORDERED_33 = [
  [0, 7, 3],
  [6, 5, 2],
  [4, 1, 8],
];

const BAYER_44 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function computeDitherSampleGrid(method: DitherMethodId, w = 20, h = 10): Uint8Array {
  const buf = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Smooth 2D ramp with slight vertical modulation so diffusion trails are obvious
      buf[y * w + x] = (x + 0.5) / w * 0.88 + (y / h) * 0.12;
    }
  }

  const out = new Uint8Array(w * h);
  const kernel = DITHER_KERNELS[method];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      let val = buf[idx];

      if (method === 'Bayer22') {
        const thresh = (BAYER_22[y % 2][x % 2] + 0.5) / 4;
        out[idx] = val >= thresh ? 1 : 0;
        continue;
      }
      if (method === 'Ordered33') {
        const thresh = (ORDERED_33[y % 3][x % 3] + 0.5) / 9;
        out[idx] = val >= thresh ? 1 : 0;
        continue;
      }
      if (method === 'Bayer44') {
        const thresh = (BAYER_44[y % 4][x % 4] + 0.5) / 16;
        out[idx] = val >= thresh ? 1 : 0;
        continue;
      }

      const quant = val >= 0.5 ? 1 : 0;
      out[idx] = quant;

      if (kernel) {
        const err = val - quant;
        for (const [dx, dy, weight] of kernel.taps) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
            buf[ny * w + nx] += (err * weight) / kernel.divisor;
          }
        }
      }
    }
  }

  return out;
}

const DITHER_CACHE = new Map<DitherMethodId, Uint8Array>();

export const DitherPatternPreview: React.FC<{ method: DitherMethodId; className?: string }> =
  React.memo(({ method, className = '' }) => {
    const w = 20;
    const h = 10;

    const rects = useMemo(() => {
      let grid = DITHER_CACHE.get(method);
      if (!grid) {
        grid = computeDitherSampleGrid(method, w, h);
        DITHER_CACHE.set(method, grid);
      }
      const list: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (grid[y * w + x] === 1) {
            list.push({ x, y });
          }
        }
      }
      return list;
    }, [method]);

    return (
      <svg
        viewBox={`0 0 ${w} ${h}`}
        shapeRendering="crispEdges"
        className={`w-20 h-9 shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-slate-900 dark:bg-slate-950 ${className}`}
        aria-hidden="true"
      >
        {rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width="1" height="1" fill="#818cf8" />
        ))}
      </svg>
    );
  });
DitherPatternPreview.displayName = 'DitherPatternPreview';

/**
 * Visual alpha edge illustration for Background Blend Mode (OFF / DITHERED / SMOOTH).
 */
export const BackgroundBlendDiagram: React.FC<{ mode: BackgroundBlendMode }> = React.memo(
  ({ mode }) => {
    return (
      <svg
        viewBox="0 0 48 22"
        shapeRendering="crispEdges"
        className="w-16 h-7 shrink-0 rounded border border-[var(--border-subtle)]"
        aria-hidden="true"
      >
        <rect x="0" y="0" width="48" height="22" fill="#1e293b" />
        <rect x="0" y="0" width="22" height="22" fill="#6366f1" />
        {mode === 'DITHERED' && (
          <g fill="#6366f1">
            {[0, 4, 8, 12, 16, 20].map((y) => (
              <React.Fragment key={y}>
                <rect x="22" y={y} width="2" height="2" />
                <rect x="24" y={y + 2} width="2" height="2" />
                <rect x="26" y={y} width="2" height="2" opacity="0.7" />
              </React.Fragment>
            ))}
          </g>
        )}
        {mode === 'SMOOTH' && (
          <g>
            <rect x="22" y="0" width="3" height="22" fill="#5256cb" />
            <rect x="25" y="0" width="3" height="22" fill="#4148a3" />
            <rect x="28" y="0" width="3" height="22" fill="#303a7a" />
            <rect x="31" y="0" width="3" height="22" fill="#253158" />
          </g>
        )}
      </svg>
    );
  },
);
BackgroundBlendDiagram.displayName = 'BackgroundBlendDiagram';
