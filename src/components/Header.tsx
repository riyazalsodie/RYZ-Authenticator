import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faMagnifyingGlass,
  faPlus,
  faLock,
  faXmark,
  faUser,
} from '@fortawesome/free-solid-svg-icons';
import { UserProfile } from '../types';
import { isMobile } from '../utils/platform';
import { useI18n } from '../i18n';
import { SelectBoxGlyph } from './SelectionGlyph';
import { ActionButton } from './ActionButton';

interface HeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenAddModal: () => void;
  onLock?: () => void;
  currentUser?: UserProfile | null;
  selectionMode?: boolean;
  selectedCount?: number;
  onToggleSelectionMode?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  searchQuery,
  onSearchChange,
  onOpenAddModal,
  onLock,
  currentUser,
  selectionMode = false,
  selectedCount = 0,
  onToggleSelectionMode,
}) => {
  const { t } = useI18n();
  const mobileMode = isMobile();

  return (
    <header className="border-b border-white/5 bg-[#000000] select-none shrink-0">
      {/* Mobile / Narrow Top Bar (shown on mobile or < md screens) */}
      <div
        className={`${
          mobileMode ? 'flex' : 'flex md:hidden'
        } flex-col px-4 pt-[max(env(safe-area-inset-top),2.25rem)] pb-3 space-y-3`}
      >
        <div className="flex items-center justify-between">
          {/* Brand + Active User Pill */}
          <div className="flex items-center space-x-2.5 min-w-0">
            <img
              src="/logo.png"
              alt="RYZ Auth"
              className="w-7 h-7 object-contain filter drop-shadow-[0_0_10px_rgba(0,255,136,0.5)] shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center space-x-1.5">
                <span className="text-sm font-nasalization text-white tracking-wider">RYZ AUTH</span>
                <span className="w-1.5 h-1.5 rounded-full bg-[#00FF88] shadow-[0_0_8px_#00FF88]" />
              </div>
              {currentUser ? (
                <div className="flex items-center space-x-1 text-[10px] text-neutral-400 truncate">
                  <FontAwesomeIcon icon={faUser} className="w-2.5 h-2.5 text-[#00FF88]" />
                  <span className="truncate font-medium text-neutral-300">{currentUser.username}</span>
                </div>
              ) : (
                <p className="text-[10px] text-neutral-400">Encrypted 2FA Vault</p>
              )}
            </div>
          </div>

          {/* Mobile Quick Actions */}
          <div className="flex items-center space-x-2 shrink-0">
            {onToggleSelectionMode && (
              <button
                type="button"
                onClick={onToggleSelectionMode}
                title={selectionMode ? t('Exit selection mode') : t('Select multiple accounts')}
                aria-label={selectionMode ? t('Exit selection mode') : t('Select multiple accounts')}
                aria-pressed={selectionMode}
                className={`relative w-10 h-10 rounded-xl border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                  selectionMode
                    ? 'bg-[#00FF88]/15 border-[#00FF88]/50 text-[#00FF88] shadow-[0_0_16px_rgba(0,255,136,0.2)]'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-neutral-300'
                }`}
              >
                <SelectBoxGlyph active={selectionMode} className="h-6 w-6 rounded-lg" />
                {selectedCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-[#00FF88] text-black text-[9px] font-bold flex items-center justify-center shadow-[0_0_8px_rgba(0,255,136,0.5)]">
                    {selectedCount}
                  </span>
                )}
              </button>
            )}
            {onLock && (
              <button
                type="button"
                onClick={onLock}
                title={t('Lock Vault')}
                aria-label={t('Lock Vault')}
                className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-300 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
              >
                <FontAwesomeIcon icon={faLock} className="w-3.5 h-3.5" />
              </button>
            )}
            <ActionButton
              variant="primary"
              icon={faPlus}
              onClick={onOpenAddModal}
              className="px-3"
            >
              {t('Add')}
            </ActionButton>
          </div>
        </div>

        {/* Full-Width Mobile Search Bar */}
        <div className="relative w-full">
          <FontAwesomeIcon
            icon={faMagnifyingGlass}
            className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('Search accounts, tags, issuers...')}
            className="w-full pl-9 pr-8 py-2.5 bg-[#050806] border border-[#16261C] rounded-xl text-xs text-neutral-200 placeholder-neutral-500 outline-none focus:outline-none focus-visible:outline-none focus:border-[#00FF88] focus:ring-0 focus:bg-[#050806] active:bg-[#050806] caret-[#00FF88] select-text transition-colors duration-150 [-webkit-tap-highlight-color:transparent] selection:bg-[#00FF88]/30 selection:text-white"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label={t('Clear search')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white p-1"
            >
              <FontAwesomeIcon icon={faXmark} className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Desktop Header Bar */}
      {!mobileMode && (
        <div className="hidden md:flex h-16 px-6 items-center justify-between">
          {/* Search Input */}
          <div
            className="relative flex-1 max-w-md"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <FontAwesomeIcon
              icon={faMagnifyingGlass}
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('Search accounts, tags, issuers...')}
              className="w-full pl-9 pr-8 py-2 bg-[#050806] border border-[#16261C] rounded-xl text-xs text-neutral-200 placeholder-neutral-500 outline-none focus:outline-none focus-visible:outline-none focus:border-[#00FF88] focus:ring-0 focus:bg-[#050806] active:bg-[#050806] caret-[#00FF88] select-text transition-colors duration-150 [-webkit-tap-highlight-color:transparent] selection:bg-[#00FF88]/30 selection:text-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white p-1"
              >
                <FontAwesomeIcon icon={faXmark} className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Action Buttons */}
          <div
            className="flex items-center space-x-2.5 ml-4"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {onToggleSelectionMode && (
              <button
                type="button"
                onClick={onToggleSelectionMode}
                aria-pressed={selectionMode}
                className={`inline-flex h-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border px-3.5 text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer ${
                  selectionMode
                    ? 'border-[#00FF88]/45 bg-[#00FF88]/12 text-[#00FF88] shadow-[0_0_18px_rgba(0,255,136,0.15)]'
                    : 'border-white/10 bg-[#050806] text-neutral-300 hover:border-[#00FF88]/35 hover:bg-[#070D09] hover:text-white'
                }`}
              >
                <SelectBoxGlyph active={selectionMode} className="h-6 w-6 rounded-lg" />
                <span className="whitespace-nowrap">
                  {selectionMode
                    ? selectedCount > 0
                      ? `${t('Selecting')} (${selectedCount})`
                      : t('Selecting')
                    : t('Select')}
                </span>
              </button>
            )}
            <ActionButton variant="primary" icon={faPlus} onClick={onOpenAddModal}>
              {t('Add Account')}
            </ActionButton>
          </div>
        </div>
      )}
    </header>
  );
};
