import React, { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faChevronDown,
  faFolder,
  faStar,
  faTrash,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { SelectBoxGlyph } from './SelectionGlyph';

interface BulkActionBarProps {
  selectedCount: number;
  allVisibleSelected: boolean;
  groups: string[];
  allSelectedFavorite: boolean;
  busy?: boolean;
  onSelectAllVisible: () => void;
  onAssignGroup: (group: string | null) => void;
  onToggleFavorite: () => void;
  onRequestDelete: () => void;
  onExit: () => void;
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  selectedCount,
  allVisibleSelected,
  groups,
  allSelectedFavorite,
  busy = false,
  onSelectAllVisible,
  onAssignGroup,
  onToggleFavorite,
  onRequestDelete,
  onExit,
}) => {
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const groupMenuRef = useRef<HTMLDivElement>(null);
  const hasSelection = selectedCount > 0;

  useEffect(() => {
    if (!groupMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(event.target as Node)) {
        setGroupMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setGroupMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [groupMenuOpen]);

  useEffect(() => {
    if (!hasSelection) setGroupMenuOpen(false);
  }, [hasSelection]);

  return (
    <div className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-3xl -translate-x-1/2 md:bottom-6">
      <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl border border-[#00FF88]/30 bg-[#040806]/95 p-2.5 shadow-[0_18px_60px_rgba(0,0,0,0.9),0_0_35px_rgba(0,255,136,0.12)] backdrop-blur-xl animate-fade-in">
        <div className="flex items-center gap-2 px-1.5 py-1">
          <span
            className={`flex h-7 min-w-7 items-center justify-center rounded-lg px-1.5 text-xs font-bold tabular-nums ${
              hasSelection
                ? 'bg-[#00FF88] text-black shadow-[0_0_14px_rgba(0,255,136,0.45)]'
                : 'bg-white/10 text-neutral-400'
            }`}
          >
            {selectedCount}
          </span>
          <div className="leading-tight">
            <p className="text-[11px] font-bold text-white">Selected</p>
            <p className="text-[9px] font-medium text-neutral-500">
              {hasSelection ? 'Choose an action' : 'Click + drag across cards to sweep-select'}
            </p>
          </div>
        </div>

        <div className="hidden h-7 w-px bg-white/10 sm:block" />

        <button
          type="button"
          onClick={onSelectAllVisible}
          disabled={busy}
          className="flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 text-[11px] font-semibold text-neutral-300 transition-all hover:border-[#00FF88]/35 hover:bg-[#00FF88]/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
        >
          <SelectBoxGlyph active={allVisibleSelected} className="h-[18px] w-[18px]" />
          <span>{allVisibleSelected ? 'Unselect visible' : 'Select all'}</span>
        </button>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          <div ref={groupMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setGroupMenuOpen((open) => !open)}
              disabled={!hasSelection || busy}
              className={`flex h-9 items-center gap-2 rounded-xl border px-3 text-[11px] font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer ${
                groupMenuOpen
                  ? 'border-[#00FF88]/50 bg-[#00FF88]/12 text-[#00FF88]'
                  : 'border-white/10 bg-white/[0.03] text-neutral-300 hover:border-[#00FF88]/35 hover:bg-[#00FF88]/10 hover:text-white'
              }`}
            >
              <FontAwesomeIcon icon={faFolder} className="h-3 w-3 text-[#00FF88]" />
              <span>Move to Group</span>
              <FontAwesomeIcon
                icon={faChevronDown}
                className={`h-2.5 w-2.5 text-neutral-500 transition-transform duration-200 ${
                  groupMenuOpen ? 'rotate-180 text-[#00FF88]' : ''
                }`}
              />
            </button>

            {groupMenuOpen && hasSelection && (
              <div className="absolute bottom-full right-0 z-50 mb-2 w-56 overflow-hidden rounded-xl border border-[#00FF88]/25 bg-[#030604] p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.98)] animate-fade-in">
                <p className="px-2.5 py-1.5 text-[9px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                  Assign to group
                </p>
                <div className="max-h-52 space-y-0.5 overflow-y-auto pr-0.5">
                  {groups.map((group) => (
                    <button
                      key={group}
                      type="button"
                      onClick={() => {
                        onAssignGroup(group);
                        setGroupMenuOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[11px] font-medium text-neutral-300 transition-colors hover:bg-[#00FF88]/10 hover:text-white cursor-pointer"
                    >
                      <span className="truncate">{group}</span>
                      <span className="ml-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00FF88]/40" />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onAssignGroup(null);
                    setGroupMenuOpen(false);
                  }}
                  className="mt-1 flex w-full items-center rounded-lg border-t border-white/5 px-2.5 py-2 text-left text-[11px] font-semibold text-red-400 transition-colors hover:bg-red-500/10 hover:text-red-300 cursor-pointer"
                >
                  Remove from Group
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleFavorite}
            disabled={!hasSelection || busy}
            className="flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 text-[11px] font-semibold text-neutral-300 transition-all hover:border-amber-400/40 hover:bg-amber-400/10 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <FontAwesomeIcon icon={faStar} className="h-3 w-3 text-amber-400" />
            <span>{allSelectedFavorite ? 'Unfavorite' : 'Favorite'}</span>
          </button>

          <button
            type="button"
            onClick={onRequestDelete}
            disabled={!hasSelection || busy}
            className="flex h-9 items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/[0.10] px-3 text-[11px] font-semibold text-red-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-all hover:border-red-400/60 hover:bg-red-500/20 hover:text-red-100 hover:shadow-[0_0_18px_rgba(239,68,68,0.18)] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <FontAwesomeIcon icon={faTrash} className="h-3 w-3" />
            <span>Delete</span>
          </button>

          <button
            type="button"
            onClick={onExit}
            disabled={busy}
            title="Exit selection mode"
            aria-label="Exit selection mode"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-neutral-400 transition-all hover:border-white/20 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
