import React from 'react';

interface MappsterLogoProps {
  size?: number;
  className?: string;
}

export const MappsterLogo: React.FC<MappsterLogoProps> = React.memo(({ size = 28, className = '' }) => (
  <svg
    viewBox="0 0 512 512"
    width={size}
    height={size}
    className={`shrink-0 rounded-lg shadow-sm ${className}`}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="mappster-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#171b26" />
        <stop offset="100%" stopColor="#0b0e14" />
      </linearGradient>
      <linearGradient id="mappster-accent" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#6366f1" />
        <stop offset="100%" stopColor="#22d3ee" />
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="112" fill="url(#mappster-bg)" />
    <g transform="translate(88, 88)">
      <rect x="0" y="0" width="104" height="104" rx="14" fill="#6d9930" />
      <rect x="116" y="0" width="104" height="104" rx="14" fill="#d5c98c" />
      <rect x="232" y="0" width="104" height="104" rx="14" fill="#3777c4" />
      <rect x="0" y="116" width="104" height="104" rx="14" fill="#597d27" />
      <rect x="116" y="116" width="104" height="104" rx="14" fill="url(#mappster-accent)" />
      <rect x="232" y="116" width="104" height="104" rx="14" fill="#e54d42" />
      <rect x="0" y="232" width="104" height="104" rx="14" fill="#8f7748" />
      <rect x="116" y="232" width="104" height="104" rx="14" fill="#a7a7a7" />
      <rect x="232" y="232" width="104" height="104" rx="14" fill="#f7e9a3" />
    </g>
  </svg>
));

MappsterLogo.displayName = 'MappsterLogo';
