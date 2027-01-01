import { useState, useRef, useEffect, useCallback } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faCheck } from '@fortawesome/free-solid-svg-icons';

export interface DropdownOption<T extends string | number> {
  value: T;
  label: string;
  sublabel?: string;
}

interface CustomDropdownProps<T extends string | number> {
  value: T;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  size?: 'sm' | 'md';
  direction?: 'up' | 'down';
}

export function CustomDropdown<T extends string | number>({
  value,
  options,
  onChange,
  className = '',
  size = 'md',
  direction = 'down',
}: CustomDropdownProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const listboxIdRef = useRef(`dropdown-${Math.random().toString(36).slice(2, 10)}`);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const close = useCallback(() => {
    setIsOpen(false);
    setHighlightedIndex(-1);
  }, []);

  const open = useCallback(() => {
    setIsOpen(true);
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [selectedIndex]);

  const choose = useCallback((option: DropdownOption<T>) => {
    onChange(option.value);
    close();
  }, [onChange, close]);

  useEffect(() => {
    const handlePointerDown = (e: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        close();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [close]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isOpen) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
      return;
    }
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case 'ArrowDown':
        event.preventDefault();
        setHighlightedIndex((prev) => (prev + 1) % options.length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        setHighlightedIndex((prev) => (prev - 1 + options.length) % options.length);
        break;
      case 'Home':
        event.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        event.preventDefault();
        setHighlightedIndex(options.length - 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (highlightedIndex >= 0 && options[highlightedIndex]) {
          choose(options[highlightedIndex]);
        }
        break;
      case 'Tab':
        close();
        break;
    }
  };

  return (
    <div ref={dropdownRef} onKeyDown={onKeyDown} className={`relative select-none ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxIdRef.current}
        aria-activedescendant={isOpen && highlightedIndex >= 0 ? `${listboxIdRef.current}-${highlightedIndex}` : undefined}
        onClick={() => (isOpen ? close() : open())}
        className={`w-full flex items-center justify-between bg-[#060907] border rounded-xl text-neutral-200 transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#00FF88] ${
          isOpen
            ? 'border-[#00FF88] shadow-[0_0_15px_rgba(255,255,255,0.12)]'
            : 'border-white/10 hover:border-[#00FF88]/40 hover:bg-[#0A0F0C]'
        } ${size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'}`}
      >
        <span className="font-medium truncate">{selectedOption?.label}</span>
        <FontAwesomeIcon
          icon={faChevronDown}
          className={`text-[10px] text-neutral-400 transition-transform duration-200 shrink-0 ml-1.5 ${
            isOpen ? 'rotate-180 text-[#00FF88]' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          id={listboxIdRef.current}
          role="listbox"
          tabIndex={-1}
          className={`absolute left-0 right-0 z-50 py-1.5 max-h-64 overflow-y-auto modal-scroll bg-[#030604] border border-[#00FF88]/25 rounded-xl shadow-[0_12px_40px_rgba(0,0,0,0.98)] backdrop-blur-xl animate-fade-in ${
            direction === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          {options.map((opt, index) => {
            const isSelected = opt.value === value;
            const isHighlighted = index === highlightedIndex;
            return (
              <button
                key={String(opt.value)}
                id={`${listboxIdRef.current}-${index}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => choose(opt)}
                className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left transition-colors ${
                  isSelected
                    ? 'bg-[#00FF88]/15 text-[#00FF88] font-semibold'
                    : isHighlighted
                    ? 'bg-[#00FF88]/10 text-white'
                    : 'text-neutral-300'
                }`}
              >
                <div>
                  <div>{opt.label}</div>
                  {opt.sublabel && (
                    <div className="text-[10px] text-neutral-500">{opt.sublabel}</div>
                  )}
                </div>
                {isSelected && (
                  <FontAwesomeIcon icon={faCheck} className="text-xs text-[#00FF88] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
