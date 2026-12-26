import React from 'react';

interface SorynthLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'symbol' | 'wordmark';
  showWordmark?: boolean;
  showTagline?: boolean;
  className?: string;
}

const SYMBOL_SIZE_MAP = {
  xs: 'w-9 h-9',
  sm: 'w-12 h-12',
  md: 'w-14 h-14',
  lg: 'w-16 h-16',
  xl: 'w-20 h-20',
};

const WORDMARK_SIZE_MAP = {
  xs: 'w-28 h-auto',
  sm: 'w-40 h-auto',
  md: 'w-52 h-auto',
  lg: 'w-full max-w-[270px] h-auto',
  xl: 'w-full max-w-[320px] h-auto',
};

/**
 * Official SORYNTH branding assets (derived with transparent margins trimmed):
 * - variant="symbol" (default): circular orange/cyan/blue symbol (/sorynth-symbol-trimmed.png)
 * - variant="wordmark": full SORYNTH wordmark – SOS & EMERGENCY RESPONSE (/sorynth-wordmark-trimmed.png)
 */
export const SorynthLogo: React.FC<SorynthLogoProps> = ({
  size = 'sm',
  variant = 'symbol',
  showWordmark = false,
  showTagline = false,
  className = '',
}) => {
  if (variant === 'wordmark') {
    return (
      <div className={`inline-flex items-center justify-center ${className}`}>
        <img
          src="/sorynth-wordmark-trimmed.png"
          alt="SORYNTH — SOS & Emergency Response"
          className={`${WORDMARK_SIZE_MAP[size]} object-contain`}
        />
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center gap-3 ${className}`}>
      <img
        src="/sorynth-symbol-trimmed.png"
        alt="SORYNTH"
        className={`${SYMBOL_SIZE_MAP[size]} shrink-0 object-contain`}
      />

      {(showWordmark || showTagline) && (
        <div className="min-w-0">
          {showWordmark && (
            <div className="font-extrabold tracking-[0.16em] text-slate-900 dark:text-white leading-none">
              SORYNTH
            </div>
          )}
          {showTagline && (
            <div className="text-[10px] font-bold tracking-[0.2em] uppercase text-[#FF5500] dark:text-[#22D3EE] mt-1 leading-none">
              SIGNAL BEYOND BOUNDARIES
            </div>
          )}
        </div>
      )}
    </div>
  );
};
