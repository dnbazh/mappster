import React from 'react';
import type { CountUnitKind } from './formatCounts';

interface CountUnitIconProps {
  unit: CountUnitKind;
  size?: number;
  className?: string;
}

const UNIT_COLOR_CLASS: Record<CountUnitKind, string> = {
  item: 'text-slate-500 dark:text-slate-300',
  stack: 'text-sky-600 dark:text-sky-400',
  shulker: 'text-purple-600 dark:text-purple-400',
};

/**
 * Crisp Minecraft-inspired unit icons for single blocks (items), stacks (x64), and shulker boxes (x1728).
 */
export const CountUnitIcon: React.FC<CountUnitIconProps> = React.memo(
  ({ unit, size = 14, className = '' }) => {
    const colorClass = UNIT_COLOR_CLASS[unit];

    if (unit === 'shulker') {
      // Iconic Minecraft Shulker Box silhouette: top shell cap, dark center seam, latch, lower shell
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={`inline-block shrink-0 ${colorClass} ${className}`.trim()}
        >
          {/* Outer box body */}
          <rect
            x="2"
            y="2"
            width="12"
            height="12"
            rx="2"
            fill="currentColor"
            fillOpacity="0.24"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          {/* Upper shulker lid fill */}
          <path
            d="M2.7 4C2.7 3.28 3.28 2.7 4 2.7H12C12.72 2.7 13.3 3.28 13.3 4V7.5H2.7V4Z"
            fill="currentColor"
            fillOpacity="0.48"
          />
          {/* Top highlight stripe */}
          <line
            x1="4.5"
            y1="4.7"
            x2="11.5"
            y2="4.7"
            stroke="currentColor"
            strokeOpacity="0.65"
            strokeWidth="1"
            strokeLinecap="round"
          />
          {/* Signature horizontal shulker seam */}
          <line
            x1="2"
            y1="8.2"
            x2="14"
            y2="8.2"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          {/* Center clasp / recessed shulker detail */}
          <rect
            x="6.75"
            y="6.95"
            width="2.5"
            height="2.5"
            rx="0.5"
            fill="currentColor"
          />
        </svg>
      );
    }

    if (unit === 'stack') {
      // Three neatly stacked isometric block layers (clearly distinct from a single block)
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={`inline-block shrink-0 ${colorClass} ${className}`.trim()}
        >
          {/* Top isometric tile */}
          <path
            d="M8 1.8L14 4.9L8 8L2 4.9L8 1.8Z"
            fill="currentColor"
            fillOpacity="0.55"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Middle stacked layer */}
          <path
            d="M2 8L8 11.1L14 8"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Bottom stacked layer */}
          <path
            d="M2 11.1L8 14.2L14 11.1"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    }

    // Single isometric Minecraft block cube
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={`inline-block shrink-0 ${colorClass} ${className}`.trim()}
      >
        {/* Top face */}
        <path
          d="M8 2L13.5 5.1L8 8.2L2.5 5.1L8 2Z"
          fill="currentColor"
          fillOpacity="0.48"
        />
        {/* Left face */}
        <path
          d="M2.5 5.1L8 8.2V14L2.5 10.9V5.1Z"
          fill="currentColor"
          fillOpacity="0.22"
        />
        {/* Right face */}
        <path
          d="M13.5 5.1L8 8.2V14L13.5 10.9V5.1Z"
          fill="currentColor"
          fillOpacity="0.34"
        />
        {/* Crisp cube outline & inner edges */}
        <path
          d="M8 2L13.5 5.1V10.9L8 14L2.5 10.9V5.1L8 2Z"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path
          d="M2.5 5.1L8 8.2L13.5 5.1M8 8.2V14"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
      </svg>
    );
  },
);

CountUnitIcon.displayName = 'CountUnitIcon';
