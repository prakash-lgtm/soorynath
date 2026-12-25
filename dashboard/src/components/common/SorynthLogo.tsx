import React from 'react';

interface SorynthLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  showTagline?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: { box: 'w-8 h-8 rounded-xl', svg: 'w-4 h-4' },
  sm: { box: 'w-10 h-10 rounded-2xl', svg: 'w-5 h-5' },
  md: { box: 'w-11 h-11 rounded-2xl', svg: 'w-6 h-6' },
  lg: { box: 'w-16 h-16 rounded-[20px]', svg: 'w-9 h-9' },
};

/**
 * Approved SORYNTH Signal-Tower / Beacon Brand Emblem.
 * Matches the mobile SorynthLogo motif (cell-tower + radiating signal waves)
 * in the dark navy, cyan, orange, and amber emergency command palette.
 */
export const SorynthLogo: React.FC<SorynthLogoProps> = ({
  size = 'sm',
  showWordmark = false,
  showTagline = false,
  className = '',
}) => {
  const dims = SIZE_MAP[size];

  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <div
        className={`${dims.box} relative shrink-0 flex items-center justify-center bg-gradient-to-br from-[#102438] via-[#1463d9] to-[#48cae4] border border-cyan-300/35 shadow-[0_6px_20px_-4px_rgba(20,99,217,0.45)]`}
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={dims.svg}
          aria-hidden="true"
        >
          {/* Outer signal arcs */}
          <path
            d="M7.5 19.5C5.2 17.2 5.2 13.4 7.5 11.1M24.5 11.1C26.8 13.4 26.8 17.2 24.5 19.5"
            stroke="#70d7ff"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Inner signal arcs */}
          <path
            d="M10.4 17C9.1 15.7 9.1 13.6 10.4 12.3M21.6 12.3C22.9 13.6 22.9 15.7 21.6 17"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Tower mast */}
          <path
            d="M16 14.5L12.5 26.5M16 14.5L19.5 26.5M13.6 22.5H18.4"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Emergency beacon core (amber/orange) */}
          <circle cx="16" cy="13.5" r="2.6" fill="#ff9f0a" stroke="#ffffff" strokeWidth="1.2" />
        </svg>
      </div>

      {(showWordmark || showTagline) && (
        <div className="min-w-0">
          {showWordmark && (
            <div className="font-extrabold tracking-[0.14em] text-slate-900 dark:text-white leading-none">
              SORYNTH
            </div>
          )}
          {showTagline && (
            <div className="text-[10px] font-bold tracking-[0.18em] uppercase text-sky-600 dark:text-[#48cae4] mt-1 leading-none">
              SIGNAL BEYOND BOUNDARIES
            </div>
          )}
        </div>
      )}
    </div>
  );
};
