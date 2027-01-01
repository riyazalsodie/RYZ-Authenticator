import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCheck,
  faChevronDown,
  faMagnifyingGlass,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { BrandIcon, POPULAR_PRESETS, type ServicePreset } from './BrandIcon';
import { useI18n } from '../i18n';

interface ServicePresetPickerProps {
  value: string;
  onSelect: (preset: ServicePreset) => void;
}

export const ServicePresetPicker: React.FC<ServicePresetPickerProps> = ({ value, onSelect }) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const normalizedValue = value.trim().toLowerCase();
  const current = POPULAR_PRESETS.find(
    (preset) => preset.name.toLowerCase() === normalizedValue
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return POPULAR_PRESETS;
    return POPULAR_PRESETS.filter(
      (preset) =>
        preset.name.toLowerCase().includes(q) || preset.id.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
          open
            ? 'border-[#00FF88]/45 bg-[#041008] shadow-[0_0_22px_rgba(0,255,136,0.1)]'
            : 'border-white/10 bg-[#050806] hover:border-[#00FF88]/35 hover:bg-[#070D09]'
        }`}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#00FF88]/20 bg-[#030604]">
          <BrandIcon name={current?.name || value || 'service'} size={20} className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[9px] font-bold uppercase tracking-[0.18em] text-neutral-500">
            {t('Service preset')}
          </span>
          <span className="block truncate text-xs font-semibold text-white">
            {current ? current.name : t('Choose a real service icon')}
          </span>
        </span>
        <span className="hidden shrink-0 rounded-md border border-white/[0.06] bg-white/[0.03] px-2 py-1 text-[9px] font-semibold text-neutral-500 sm:inline-flex">
          {t('{count} services', { count: POPULAR_PRESETS.length })}
        </span>
        <FontAwesomeIcon
          icon={faChevronDown}
          className={`h-3 w-3 shrink-0 text-neutral-500 transition-transform duration-200 ${
            open ? 'rotate-180 text-[#00FF88]' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-2 overflow-hidden rounded-2xl border border-[#00FF88]/20 bg-[#030604] p-2 shadow-[0_20px_60px_rgba(0,0,0,0.96),0_0_30px_rgba(0,255,136,0.07)]">
          <div className="relative">
            <FontAwesomeIcon
              icon={faMagnifyingGlass}
              className="pointer-events-none absolute left-3 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-500"
            />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('Search services...')}
              className="h-9 w-full rounded-xl border border-white/10 bg-[#050806] pl-8 pr-8 text-xs text-white placeholder-neutral-500 outline-none transition-colors focus:border-[#00FF88]/50"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('Clear service search')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-neutral-500 hover:text-white cursor-pointer"
              >
                <FontAwesomeIcon icon={faXmark} className="h-3 w-3" />
              </button>
            )}
          </div>

          <div
            role="listbox"
            aria-label={t('Service presets')}
            className="mt-2 grid max-h-60 grid-cols-2 gap-1 overflow-y-auto pr-1 sm:grid-cols-3"
          >
            {filtered.map((preset) => {
              const isSelected = current?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onSelect(preset);
                    setOpen(false);
                    setQuery('');
                  }}
                  className={`flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[#00FF88]/45 bg-[#00FF88]/12 text-white'
                      : 'border-white/[0.05] bg-white/[0.025] text-neutral-300 hover:border-[#00FF88]/25 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <BrandIcon name={preset.name} size={17} className="h-[17px] w-[17px] shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-[11px] font-semibold">
                    {preset.name}
                  </span>
                  {isSelected && (
                    <FontAwesomeIcon icon={faCheck} className="h-2.5 w-2.5 shrink-0 text-[#00FF88]" />
                  )}
                </button>
              );
            })}
            {filtered.length === 0 && (
              <p className="col-span-full px-2 py-5 text-center text-[11px] text-neutral-500">
                {t('No matching service preset. You can still type any issuer name manually.')}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
