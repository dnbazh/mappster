import React, { useId } from 'react';

export interface ExportIllustrationProps {
  active?: boolean;
  className?: string;
}

/**
 * Isometric 3D holographic schematic layers with indigo/cyan blueprint grid and voxel blocks.
 */
export const LitematicaIllustration: React.FC<ExportIllustrationProps> = React.memo(
  ({ active = false, className = '' }) => {
    const uid = useId().replace(/:/g, '');
    const bgId = `litem-bg-${uid}`;
    const glowId = `litem-glow-${uid}`;
    const holoId = `litem-holo-${uid}`;

    return (
      <svg
        viewBox="0 0 96 96"
        fill="none"
        aria-hidden="true"
        className={`block overflow-hidden border transition-colors ${
          active
            ? 'border-indigo-400/70 shadow-md shadow-indigo-500/20'
            : 'border-[var(--border-subtle)]'
        } ${className}`}
      >
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0c1224" />
            <stop offset="100%" stopColor="#162244" />
          </linearGradient>
          <radialGradient id={glowId} cx="50%" cy="46%" r="52%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity={active ? '0.32' : '0.2'} />
            <stop offset="65%" stopColor="#6366f1" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#0c1224" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={holoId} x1="20" y1="16" x2="76" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0.2" />
          </linearGradient>
        </defs>

        {/* Blueprint backdrop */}
        <rect width="96" height="96" fill={`url(#${bgId})`} />
        <rect width="96" height="96" fill={`url(#${glowId})`} />

        {/* Subtle blueprint corner ticks */}
        <path
          d="M8 14V8H14M82 8H88V14M8 82V88H14M82 88H88V82"
          stroke="#38bdf8"
          strokeOpacity="0.4"
          strokeWidth="1.25"
          strokeLinecap="round"
        />

        {/* Bottom holographic blueprint base grid (isometric diamond) */}
        <path
          d="M48 48L82 65L48 82L14 65L48 48Z"
          fill="#1e293b"
          fillOpacity="0.55"
          stroke="#38bdf8"
          strokeOpacity="0.55"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        {/* Isometric grid lines on base */}
        <g stroke="#38bdf8" strokeOpacity="0.28" strokeWidth="0.9">
          <path d="M25.3 59.3L59.3 76.3" />
          <path d="M36.7 53.7L70.7 70.7" />
          <path d="M70.7 59.3L36.7 76.3" />
          <path d="M59.3 53.7L25.3 70.7" />
        </g>

        {/* Vertical hologram projection rays */}
        <g stroke="#22d3ee" strokeOpacity="0.28" strokeWidth="1" strokeDasharray="2 2.5">
          <line x1="14" y1="65" x2="14" y2="39" />
          <line x1="82" y1="65" x2="82" y2="39" />
          <line x1="48" y1="48" x2="48" y2="20" />
        </g>

        {/* Staircased Isometric Voxel Blocks (back-to-front painter's order) */}
        {/* Back-top tall voxel */}
        <g>
          <path d="M48 25L59 30.5L48 36L37 30.5L48 25Z" fill="#67e8f9" />
          <path d="M37 30.5L48 36V48L37 42.5V30.5Z" fill="#4f46e5" />
          <path d="M59 30.5L48 36V48L59 42.5V30.5Z" fill="#6366f1" />
          <path
            d="M48 25L59 30.5V42.5L48 48L37 42.5V30.5L48 25Z"
            stroke="#a5f3fc"
            strokeOpacity="0.7"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
        </g>

        {/* Mid-left stepped voxel */}
        <g>
          <path d="M36 37L47 42.5L36 48L25 42.5L36 37Z" fill="#818cf8" />
          <path d="M25 42.5L36 48V59L25 53.5V42.5Z" fill="#3730a3" />
          <path d="M47 42.5L36 48V59L47 53.5V42.5Z" fill="#4338ca" />
          <path
            d="M36 37L47 42.5V53.5L36 59L25 53.5V42.5L36 37Z"
            stroke="#c7d2fe"
            strokeOpacity="0.55"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
        </g>

        {/* Mid-right stepped voxel */}
        <g>
          <path d="M60 35L71 40.5L60 46L49 40.5L60 35Z" fill="#38bdf8" />
          <path d="M49 40.5L60 46V57.5L49 52V40.5Z" fill="#0284c7" />
          <path d="M71 40.5L60 46V57.5L71 52V40.5Z" fill="#0ea5e9" />
          <path
            d="M60 35L71 40.5V52L60 57.5L49 52V40.5L60 35Z"
            stroke="#bae6fd"
            strokeOpacity="0.65"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
        </g>

        {/* Front-center accent voxel */}
        <g>
          <path d="M48 45L59 50.5L48 56L37 50.5L48 45Z" fill="#a5b4fc" />
          <path d="M37 50.5L48 56V67.5L37 62V50.5Z" fill="#4338ca" />
          <path d="M59 50.5L48 56V67.5L59 62V50.5Z" fill="#6366f1" />
          <path
            d="M48 45L59 50.5V62L48 67.5L37 62V50.5L48 45Z"
            stroke="#e0e7ff"
            strokeOpacity="0.7"
            strokeWidth="0.95"
            strokeLinejoin="round"
          />
        </g>

        {/* Floating upper translucent holographic schematic layer */}
        <path
          d="M48 14L75 27.5L48 41L21 27.5L48 14Z"
          fill={`url(#${holoId})`}
          stroke="#22d3ee"
          strokeOpacity="0.85"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M34.5 20.75L61.5 34.25M61.5 20.75L34.5 34.25"
          stroke="#a5f3fc"
          strokeOpacity="0.55"
          strokeWidth="0.9"
        />
      </svg>
    );
  },
);
LitematicaIllustration.displayName = 'LitematicaIllustration';

/**
 * Isometric vanilla Minecraft Structure Block (dark obsidian/purple cube with bright magenta glyph
 * inside a glowing wireframe bounding box).
 */
export const StructureNbtIllustration: React.FC<ExportIllustrationProps> = React.memo(
  ({ active = false, className = '' }) => {
    const uid = useId().replace(/:/g, '');
    const bgId = `nbt-bg-${uid}`;
    const glowId = `nbt-glow-${uid}`;

    return (
      <svg
        viewBox="0 0 96 96"
        fill="none"
        aria-hidden="true"
        className={`block overflow-hidden border transition-colors ${
          active
            ? 'border-fuchsia-400/70 shadow-md shadow-fuchsia-500/20'
            : 'border-[var(--border-subtle)]'
        } ${className}`}
      >
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#120c1f" />
            <stop offset="100%" stopColor="#201336" />
          </linearGradient>
          <radialGradient id={glowId} cx="50%" cy="50%" r="54%">
            <stop offset="0%" stopColor="#d946ef" stopOpacity={active ? '0.32' : '0.2'} />
            <stop offset="65%" stopColor="#7c3aed" stopOpacity="0.08" />
            <stop offset="100%" stopColor="#120c1f" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="96" height="96" fill={`url(#${bgId})`} />
        <rect width="96" height="96" fill={`url(#${glowId})`} />

        {/* Outer glowing wireframe Structure Block bounding box (back edges dashed) */}
        <g stroke="#e879f9" strokeOpacity="0.35" strokeWidth="1.1" strokeDasharray="3 2.5">
          <path d="M48 11V47" />
          <path d="M48 47L16 64" />
          <path d="M48 47L80 64" />
        </g>

        {/* Outer glowing wireframe Structure Block bounding box (front edges solid) */}
        <path
          d="M48 11L80 28V64L48 83L16 64V28L48 11Z"
          stroke="#e879f9"
          strokeOpacity="0.72"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M16 28L48 46L80 28M48 46V83"
          stroke="#38bdf8"
          strokeOpacity="0.4"
          strokeWidth="1"
          strokeDasharray="2.5 2.5"
        />

        {/* Glowing corner bracket vertices of bounding box */}
        <g fill="#f0abfc">
          <circle cx="48" cy="11" r="2.2" />
          <circle cx="80" cy="28" r="2.2" />
          <circle cx="16" cy="28" r="2.2" />
          <circle cx="80" cy="64" r="2.2" />
          <circle cx="16" cy="64" r="2.2" />
          <circle cx="48" cy="83" r="2.2" />
        </g>

        {/* Center Isometric Structure Block Cube */}
        <g>
          {/* Top face */}
          <path d="M48 25L69 36.5L48 48L27 36.5L48 25Z" fill="#3a2852" />
          {/* Left face */}
          <path d="M27 36.5L48 48V71L27 59.5V36.5Z" fill="#211631" />
          {/* Right face */}
          <path d="M69 36.5L48 48V71L69 59.5V36.5Z" fill="#2c1e42" />

          {/* Cube crisp bevel outline */}
          <path
            d="M48 25L69 36.5V59.5L48 71L27 59.5V36.5L48 25Z"
            stroke="#c084fc"
            strokeOpacity="0.85"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M27 36.5L48 48L69 36.5M48 48V71"
            stroke="#a855f7"
            strokeOpacity="0.75"
            strokeWidth="1.15"
            strokeLinejoin="round"
          />

          {/* Iconic bright magenta Structure Block glyphs on all 3 faces */}
          {/* Top face diamond frame + inner square */}
          <path
            d="M48 29.5L60.5 36.5L48 43.5L35.5 36.5L48 29.5Z"
            stroke="#f0abfc"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M48 33.4L53.6 36.5L48 39.6L42.4 36.5L48 33.4Z" fill="#e879f9" />

          {/* Left face isometric square + center pixel glyph */}
          <path
            d="M31.5 43.2L43.5 49.8V63.2L31.5 56.6V43.2Z"
            stroke="#d946ef"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M35.2 49.4L39.8 51.9V57.1L35.2 54.6V49.4Z" fill="#f0abfc" />
          <path
            d="M31.5 49.9L34.2 51.4M40.8 55L43.5 56.5"
            stroke="#f5d0fe"
            strokeWidth="1.2"
            strokeLinecap="round"
          />

          {/* Right face isometric square + center pixel glyph */}
          <path
            d="M64.5 43.2L52.5 49.8V63.2L64.5 56.6V43.2Z"
            stroke="#e879f9"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M60.8 49.4L56.2 51.9V57.1L60.8 54.6V49.4Z" fill="#f5d0fe" />
          <path
            d="M52.5 56.5L55.2 55M61.8 51.4L64.5 49.9"
            stroke="#f0abfc"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </g>
      </svg>
    );
  },
);
StructureNbtIllustration.displayName = 'StructureNbtIllustration';

/**
 * Single schematic sheet of paper (2x3 proportions) subdivided into 6 parts
 * by crisp dashed cutting lines.
 */
export const SingleSheetIllustration: React.FC<ExportIllustrationProps> = React.memo(
  ({ active = false, className = '' }) => {
    const uid = useId().replace(/:/g, '');
    const bgId = `single-bg-${uid}`;
    const paperId = `single-paper-${uid}`;
    const clipId = `single-clip-${uid}`;

    return (
      <svg
        viewBox="0 0 96 96"
        fill="none"
        aria-hidden="true"
        className={`block overflow-hidden border transition-colors ${
          active
            ? 'border-indigo-400/70 shadow-md shadow-indigo-500/20'
            : 'border-[var(--border-subtle)]'
        } ${className}`}
      >
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="100%" stopColor="#182542" />
          </linearGradient>
          <linearGradient id={paperId} x1="24" y1="12" x2="72" y2="84" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="100%" stopColor="#dbeafe" />
          </linearGradient>
          <clipPath id={clipId}>
            <rect x="24" y="12" width="48" height="72" rx="4" />
          </clipPath>
        </defs>

        <rect width="96" height="96" fill={`url(#${bgId})`} />

        {/* Subtle radial glow behind sheet */}
        <circle cx="48" cy="48" r="34" fill="#6366f1" fillOpacity={active ? '0.2' : '0.1'} />

        {/* Soft drop shadow for the sheet */}
        <rect x="26" y="15" width="48" height="72" rx="4" fill="#020617" fillOpacity="0.45" />

        {/* Unified 2x3 Sheet of Schematic Paper (48x72 => exact 2:3 ratio, 6 cells of 24x24) */}
        <rect
          x="24"
          y="12"
          width="48"
          height="72"
          rx="4"
          fill={`url(#${paperId})`}
          stroke="#93c5fd"
          strokeWidth="1.2"
        />

        {/* Continuous mapart blueprint illustration inside the single sheet */}
        <g clipPath={`url(#${clipId})`}>
          {/* Soft sky band */}
          <rect x="24" y="12" width="48" height="28" fill="#6366f1" fillOpacity="0.14" />
          {/* Sun / moon circle */}
          <circle cx="58" cy="24" r="6" fill="#f59e0b" fillOpacity="0.72" />
          {/* Continuous layered mountain terrain spanning across all 6 segments */}
          <path d="M24 52L39 34L54 48L64 38L72 47V84H24V52Z" fill="#6366f1" fillOpacity="0.28" />
          <path d="M24 62L36 49L49 60L62 47L72 56V84H24V62Z" fill="#4f46e5" fillOpacity="0.45" />
          <path d="M24 72L42 63L58 70L72 64V84H24V72Z" fill="#0ea5e9" fillOpacity="0.38" />
        </g>

        {/* Crisp Dashed Cutting Lines subdividing the sheet into 2x3 = 6 parts */}
        <g stroke="#1e3a8a" strokeOpacity="0.72" strokeWidth="1.3" strokeDasharray="3.2 2.4">
          {/* Vertical center divider (col 1 | col 2) */}
          <line x1="48" y1="13" x2="48" y2="83" />
          {/* Horizontal row dividers (row 1 | row 2 | row 3) */}
          <line x1="25" y1="36" x2="71" y2="36" />
          <line x1="25" y1="60" x2="71" y2="60" />
        </g>

        {/* Tiny registration crosshairs at cutting intersections */}
        <g fill="#4f46e5">
          <circle cx="48" cy="36" r="1.7" />
          <circle cx="48" cy="60" r="1.7" />
        </g>

        {/* Crisp outer paper border */}
        <rect
          x="24"
          y="12"
          width="48"
          height="72"
          rx="4"
          stroke="#60a5fa"
          strokeOpacity="0.9"
          strokeWidth="1.25"
        />
      </svg>
    );
  },
);
SingleSheetIllustration.displayName = 'SingleSheetIllustration';

/**
 * Schematic sheet cut apart into 6 separate rectangular tiles (2x3 grid)
 * with clear gaps between them.
 */
export const SplitSheetsIllustration: React.FC<ExportIllustrationProps> = React.memo(
  ({ active = false, className = '' }) => {
    const uid = useId().replace(/:/g, '');
    const bgId = `split-bg-${uid}`;
    const tileGradId = `split-tile-${uid}`;
    const accentGradId = `split-accent-${uid}`;

    // 2 columns x 3 rows of separate rectangular tiles with generous gaps (gapX=8, gapY=6)
    const cols = [19, 51]; // width 26 each -> 19..45, gap 6px, 51..77
    const rows = [11, 38, 65]; // height 21 each -> 11..32, gap 6px, 38..59, gap 6px, 65..86
    const tileW = 26;
    const tileH = 21;

    return (
      <svg
        viewBox="0 0 96 96"
        fill="none"
        aria-hidden="true"
        className={`block overflow-hidden border transition-colors ${
          active
            ? 'border-amber-400/70 shadow-md shadow-amber-500/20'
            : 'border-[var(--border-subtle)]'
        } ${className}`}
      >
        <defs>
          <linearGradient id={bgId} x1="0" y1="0" x2="96" y2="96" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="100%" stopColor="#1b2438" />
          </linearGradient>
          <linearGradient id={tileGradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="100%" stopColor="#dbeafe" />
          </linearGradient>
          <linearGradient id={accentGradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fef3c7" />
            <stop offset="100%" stopColor="#fde68a" />
          </linearGradient>
        </defs>

        <rect width="96" height="96" fill={`url(#${bgId})`} />

        {/* Soft ambient glow */}
        <circle cx="48" cy="48" r="35" fill="#f59e0b" fillOpacity={active ? '0.18' : '0.09'} />

        {/* 6 Separate Cut Rectangular Tiles (2x3 Grid) */}
        {rows.map((ty, rIdx) =>
          cols.map((tx, cIdx) => {
            const isHighlightedTile = rIdx === 0 && cIdx === 1;
            const tileClipId = `split-c-${uid}-${rIdx}-${cIdx}`;
            return (
              <g key={`${rIdx}-${cIdx}`}>
                <defs>
                  <clipPath id={tileClipId}>
                    <rect x={tx} y={ty} width={tileW} height={tileH} rx="3" />
                  </clipPath>
                </defs>

                {/* Tile shadow */}
                <rect
                  x={tx + 1.5}
                  y={ty + 2}
                  width={tileW}
                  height={tileH}
                  rx="3"
                  fill="#020617"
                  fillOpacity="0.48"
                />

                {/* Tile body */}
                <rect
                  x={tx}
                  y={ty}
                  width={tileW}
                  height={tileH}
                  rx="3"
                  fill={isHighlightedTile ? `url(#${accentGradId})` : `url(#${tileGradId})`}
                />

                {/* Mapart artwork slice clipped cleanly inside each individual tile */}
                <g clipPath={`url(#${tileClipId})`}>
                  {rIdx === 0 && (
                    <>
                      <rect x={tx} y={ty} width={tileW} height={tileH} fill="#6366f1" fillOpacity="0.12" />
                      {cIdx === 1 && (
                        <circle cx={tx + 16} cy={ty + 10} r="5" fill="#f59e0b" fillOpacity="0.82" />
                      )}
                      {cIdx === 0 && (
                        <path
                          d={`M${tx} ${ty + 21}L${tx + 14} ${ty + 9}L${tx + 26} ${ty + 18}V${ty + 21}H${tx}Z`}
                          fill="#6366f1"
                          fillOpacity="0.3"
                        />
                      )}
                    </>
                  )}
                  {rIdx === 1 && (
                    <>
                      <path
                        d={
                          cIdx === 0
                            ? `M${tx} ${ty + 9}L${tx + 12} ${ty + 2}L${tx + 26} ${ty + 13}V${ty + 21}H${tx}Z`
                            : `M${tx} ${ty + 13}L${tx + 14} ${ty + 4}L${tx + 26} ${ty + 12}V${ty + 21}H${tx}Z`
                        }
                        fill="#4f46e5"
                        fillOpacity="0.42"
                      />
                    </>
                  )}
                  {rIdx === 2 && (
                    <>
                      <path
                        d={
                          cIdx === 0
                            ? `M${tx} ${ty + 10}L${tx + 16} ${ty + 5}L${tx + 26} ${ty + 11}V${ty + 21}H${tx}Z`
                            : `M${tx} ${ty + 11}L${tx + 12} ${ty + 7}L${tx + 26} ${ty + 4}V${ty + 21}H${tx}Z`
                        }
                        fill="#0ea5e9"
                        fillOpacity="0.42"
                      />
                    </>
                  )}
                </g>

                {/* Crisp tile outline */}
                <rect
                  x={tx}
                  y={ty}
                  width={tileW}
                  height={tileH}
                  rx="3"
                  stroke={isHighlightedTile ? '#f59e0b' : '#93c5fd'}
                  strokeWidth={isHighlightedTile ? '1.5' : '1.15'}
                />

                {/* Small corner index dot */}
                <rect
                  x={tx + 3}
                  y={ty + 3}
                  width="4.5"
                  height="2.2"
                  rx="1"
                  fill={isHighlightedTile ? '#d97706' : '#4f46e5'}
                  fillOpacity="0.65"
                />
              </g>
            );
          }),
        )}
      </svg>
    );
  },
);
SplitSheetsIllustration.displayName = 'SplitSheetsIllustration';
