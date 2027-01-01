import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';

interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconDefinition | React.ReactNode;
  variant?: 'primary' | 'neutral';
}

/**
 * Shared action button geometry: 40px tall, 24px icon tile, same padding and
 * radius as the header Select control. Colors change by action, size does not.
 */
export const ActionButton: React.FC<ActionButtonProps> = ({
  icon,
  variant = 'neutral',
  className = '',
  children,
  ...props
}) => {
  const isPrimary = variant === 'primary';

  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border px-3.5 text-xs font-semibold transition-all active:scale-[0.98] disabled:cursor-wait disabled:opacity-55 cursor-pointer ${
        isPrimary
          ? 'border-[#00FF88]/35 bg-gradient-to-r from-[#00FF88] to-[#10E07A] text-black shadow-[0_8px_26px_rgba(0,255,136,0.2)] hover:from-[#22FF98] hover:to-[#22E88A]'
          : 'border-white/10 bg-[#050806] text-neutral-300 hover:border-[#00FF88]/35 hover:bg-[#070D09] hover:text-white'
      } ${className}`}
    >
      <span
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
          isPrimary
            ? 'border-black/10 bg-black/10 text-black'
            : 'border-[#00FF88]/20 bg-[#00FF88]/[0.08] text-[#00FF88]'
        }`}
      >
        {React.isValidElement(icon) ? (
          icon
        ) : (
          <FontAwesomeIcon icon={icon as IconDefinition} className="h-3 w-3" />
        )}
      </span>
      <span className="whitespace-nowrap">{children}</span>
    </button>
  );
};
