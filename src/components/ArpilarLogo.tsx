import React from 'react';

interface ArpilarLogoProps {
  compact?: boolean;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const BRAND_GREEN_COLOR = '#5A684C';
const BRAND_GRAY_COLOR = '#737373';

export const ArpilarLogo: React.FC<ArpilarLogoProps> = ({
  compact = false,
  size,
  className = '',
}) => {
  const resolvedSize = size ?? (compact ? 'sm' : 'md');

  const imgBoxClass =
    resolvedSize === 'lg'
      ? 'h-[36px] w-[256px] sm:h-[40px] sm:w-[284px] overflow-hidden'
      : resolvedSize === 'sm'
      ? 'h-[19px] w-[136px] overflow-hidden'
      : 'h-[23px] w-[168px] overflow-hidden';

  const subtitleClass =
    resolvedSize === 'lg'
      ? 'mt-3 pl-[4px] text-[11px] sm:text-[12px] leading-none font-medium uppercase tracking-[0.46em]'
      : resolvedSize === 'sm'
      ? 'mt-1.5 pl-[2px] text-[8px] leading-none font-medium uppercase tracking-[0.42em]'
      : 'mt-3.5 pl-[3px] text-[9.5px] leading-none font-medium uppercase tracking-[0.44em]';

  return (
    <div className={`inline-flex flex-col select-none ${className}`} aria-label="ARPILAR PLANNER">
      <div
        className={imgBoxClass}
        role="img"
        aria-label="ARPILAR"
        style={{
          backgroundImage: `linear-gradient(90deg, ${BRAND_GREEN_COLOR} 0%, ${BRAND_GREEN_COLOR} 33.5%, ${BRAND_GRAY_COLOR} 33.5%, ${BRAND_GRAY_COLOR} 100%)`,
          WebkitMaskImage: 'url(/arpilar-logo.png)',
          maskImage: 'url(/arpilar-logo.png)',
          WebkitMaskRepeat: 'no-repeat',
          maskRepeat: 'no-repeat',
          WebkitMaskPosition: '0 0',
          maskPosition: '0 0',
          WebkitMaskSize: '100% auto',
          maskSize: '100% auto',
        }}
      />
      <span className={subtitleClass} style={{ color: BRAND_GRAY_COLOR }}>
        PLANNER
      </span>
    </div>
  );
};
