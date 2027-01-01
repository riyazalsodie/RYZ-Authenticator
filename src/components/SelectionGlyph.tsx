import React from 'react';

interface SelectBoxGlyphProps {
  active?: boolean;
  className?: string;
}

/** Crisp double-check inside a checkbox-style tile used by selection controls. */
export const SelectBoxGlyph: React.FC<SelectBoxGlyphProps> = ({ active = false, className = '' }) => (
  <span
    aria-hidden="true"
    className={`relative inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border transition-all duration-200 ${
      active
        ? 'border-[#00FF88] bg-[#00FF88] text-black shadow-[0_0_12px_rgba(0,255,136,0.4)]'
        : 'border-[#00FF88]/35 bg-[#00FF88]/10 text-[#00FF88]'
    } ${className}`}
  >
    <svg viewBox="0 0 20 20" fill="none" className="h-3.5 w-3.5 overflow-visible">
      <path
        d="M2.4 10.6L5.5 13.5L10.3 7.9"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.58"
      />
      <path
        d="M7.1 10.6L10.2 13.5L16.9 5.6"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </span>
);
