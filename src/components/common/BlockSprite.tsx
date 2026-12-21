import React from 'react';
import { BLOCK_BY_ID, PALETTE_DATA } from '../../data/paletteLoader';
import type { PaletteBlock } from '../../types/mapart';

interface BlockSpriteProps {
  block?: PaletteBlock | null;
  blockId?: string | null;
  size?: number;
  className?: string;
  title?: string;
}

const ATLAS_URL = `./${PALETTE_DATA.atlas.path}`;
const ATLAS_COLS = PALETTE_DATA.atlas.cols;
const ATLAS_ROWS = PALETTE_DATA.atlas.rows;

export const BlockSprite: React.FC<BlockSpriteProps> = React.memo(
  ({ block, blockId, size = 24, className = '', title }) => {
    const resolvedBlock = block ?? (blockId ? BLOCK_BY_ID.get(blockId)?.block ?? null : null);
    const hasRadiusClass = /(?:^|\s)rounded(?:-|$|\s)/.test(className);
    const radiusClass = hasRadiusClass ? '' : 'rounded-[4px]';

    if (!resolvedBlock) {
      return (
        <span
          title={title}
          style={{ width: size, height: size }}
          className={`block shrink-0 ${radiusClass} checkerboard-sm border border-[var(--border-subtle)] ${className}`.trim()}
        />
      );
    }

    const [col, row] = resolvedBlock.atlas;
    const bgWidth = ATLAS_COLS * size;
    const bgHeight = ATLAS_ROWS * size;
    const bgPosX = -col * size;
    const bgPosY = -row * size;

    return (
      <span
        role="img"
        aria-label={title ?? resolvedBlock.nameEn}
        title={title}
        className={`block shrink-0 pixelated ${radiusClass} bg-no-repeat ${className}`.trim()}
        style={{
          width: size,
          height: size,
          backgroundImage: `url("${ATLAS_URL}")`,
          backgroundSize: `${bgWidth}px ${bgHeight}px`,
          backgroundPosition: `${bgPosX}px ${bgPosY}px`,
        }}
      />
    );
  },
);

BlockSprite.displayName = 'BlockSprite';
