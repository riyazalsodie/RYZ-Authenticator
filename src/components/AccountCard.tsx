import React, { useState, useRef, useMemo, useEffect } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faCopy,
  faCheck,
  faStar,
  faTrash,
  faPen,
  faGripVertical,
  faLock,
  faLockOpen,
} from '@fortawesome/free-solid-svg-icons';
import { ActiveAccount } from '../types';
import { CountdownRing } from './CountdownRing';
import { BrandIcon } from './BrandIcon';

interface AccountCardProps {
  account: ActiveAccount;
  availableGroups?: string[];
  onAssignGroup?: (id: string, group: string | null) => void;
  onToggleFavorite: (id: string) => void;
  onToggleCopyLock?: (id: string) => void;
  onEdit: (account: ActiveAccount) => void;
  onDelete: (id: string) => void | Promise<void>;
  onCopy: (code: string, accountId: string) => void;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onSelectionPointerDown?: (id: string, clientX: number, clientY: number) => void;
  forceDeleting?: boolean;
  onDragPointerDown?: (id: string, event: React.PointerEvent<HTMLButtonElement>) => void;
  isDragOver?: boolean;
  dragOverPosition?: 'before' | 'after' | null;
  isDragging?: boolean;
  isReordered?: boolean;
}

interface ShatterParticle {
  id: number;
  left: string;
  top: string;
  size: number;
  tx: string;
  ty: string;
  rot: string;
  delay: string;
  color: string;
}

const AccountCardComponent: React.FC<AccountCardProps> = ({
  account,
  availableGroups = [],
  onAssignGroup,
  onToggleFavorite,
  onToggleCopyLock,
  onEdit,
  onDelete,
  onCopy,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onSelectionPointerDown,
  forceDeleting = false,
  onDragPointerDown,
  isDragOver = false,
  dragOverPosition = null,
  isDragging = false,
  isReordered = false,
}) => {
  const [copyPhase, setCopyPhase] = useState<'idle' | 'in' | 'out'>('idle');
  const [copyKey, setCopyKey] = useState(0);
  const [showGroupMenu, setShowGroupMenu] = useState(false);
  const groupMenuRef = useRef<HTMLDivElement>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const deleting = isDeleting || forceDeleting;
  const [isHoldingDelete, setIsHoldingDelete] = useState(false);
  const [holdRemainingSec, setHoldRemainingSec] = useState<number>(6);
  const [showHoldHint, setShowHoldHint] = useState(false);

  const outTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdCountdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdCompletedRef = useRef<boolean>(false);

  // Close the group popover on outside click or Escape.
  useEffect(() => {
    if (!showGroupMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (groupMenuRef.current && !groupMenuRef.current.contains(event.target as Node)) {
        setShowGroupMenu(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowGroupMenu(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showGroupMenu]);

  useEffect(() => {
    return () => {
      if (outTimerRef.current) clearTimeout(outTimerRef.current);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      if (deleteHoldTimerRef.current) clearTimeout(deleteHoldTimerRef.current);
      if (deleteCommitTimerRef.current) clearTimeout(deleteCommitTimerRef.current);
      if (holdCountdownIntervalRef.current) clearInterval(holdCountdownIntervalRef.current);
      if (holdHintTimerRef.current) clearTimeout(holdHintTimerRef.current);
    };
  }, []);

  // Pre-generate Telegram-style shatter particles for when the card is deleted
  const shatterParticles = useMemo<ShatterParticle[]>(() => {
    const colors = ['#00FF88', '#34D399', '#6EE7B7', '#A7F3D0', '#F87171', '#FFFFFF'];
    return Array.from({ length: 48 }, (_, idx) => {
      const col = idx % 12;
      const row = Math.floor(idx / 12);
      const left = `${5 + col * 8 + ((idx * 7) % 4)}%`;
      const top = `${10 + row * 24 + ((idx * 13) % 8)}%`;
      const angle = ((idx * 47) % 360) * (Math.PI / 180);
      const dist = 26 + ((idx * 23) % 68);
      const tx = `${Math.round(Math.cos(angle) * dist)}px`;
      const ty = `${Math.round(Math.sin(angle) * dist - 20)}px`;
      const rot = `${((idx * 83) % 300) - 150}deg`;
      const size = 2.5 + (idx % 4) * 1.1;
      const delay = `${(idx % 8) * 0.008}s`;
      const color = colors[idx % colors.length];
      return { id: idx, left, top, size, tx, ty, rot, delay, color };
    });
  }, []);

  const handleCopy = () => {
    if (account.copy_locked) {
      onCopy('', account.id);
      return;
    }
    onCopy(account.current_code, account.id);
    if (outTimerRef.current) clearTimeout(outTimerRef.current);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);

    setCopyKey((prev) => prev + 1);
    setCopyPhase('in');

    outTimerRef.current = setTimeout(() => {
      setCopyPhase('out');
    }, 1350);

    idleTimerRef.current = setTimeout(() => {
      setCopyPhase('idle');
    }, 1600);
  };

  const DELETE_HOLD_DURATION_MS = 6000;

  const startDeleteHold = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (deleting) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may be unavailable in older WebViews.
    }
    holdCompletedRef.current = false;
    setIsHoldingDelete(true);
    setShowHoldHint(false);
    setHoldRemainingSec(6);
    if (deleteHoldTimerRef.current) clearTimeout(deleteHoldTimerRef.current);
    if (holdCountdownIntervalRef.current) clearInterval(holdCountdownIntervalRef.current);

    const startTime = Date.now();
    holdCountdownIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const rem = Math.max(1, Math.ceil((DELETE_HOLD_DURATION_MS - elapsed) / 1000));
      setHoldRemainingSec(rem);
    }, 150);

    deleteHoldTimerRef.current = setTimeout(() => {
      holdCompletedRef.current = true;
      if (holdCountdownIntervalRef.current) {
        clearInterval(holdCountdownIntervalRef.current);
        holdCountdownIntervalRef.current = null;
      }
      setIsHoldingDelete(false);
      setIsDeleting(true);
      deleteCommitTimerRef.current = setTimeout(async () => {
        try {
          await onDelete(account.id);
        } catch {
          // Delete failed: restore the card instead of leaving an invisible zombie.
          setIsDeleting(false);
          holdCompletedRef.current = false;
        }
      }, 1020);
    }, DELETE_HOLD_DURATION_MS);
  };

  const endDeleteHold = (e: React.PointerEvent<HTMLButtonElement>, showHintOnShortTap = true) => {
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release errors.
    }
    if (deleteHoldTimerRef.current) {
      clearTimeout(deleteHoldTimerRef.current);
      deleteHoldTimerRef.current = null;
    }
    if (holdCountdownIntervalRef.current) {
      clearInterval(holdCountdownIntervalRef.current);
      holdCountdownIntervalRef.current = null;
    }
    if (isHoldingDelete && !holdCompletedRef.current && showHintOnShortTap) {
      setShowHoldHint(true);
      if (holdHintTimerRef.current) clearTimeout(holdHintTimerRef.current);
      holdHintTimerRef.current = setTimeout(() => {
        setShowHoldHint(false);
      }, 2000);
    }
    setIsHoldingDelete(false);
  };

  // Format code into 3-3 or 4-4 groups; Steam shows its 5-char code as-is.
  const formattedCode = account.is_steam
    ? account.current_code
    : account.digits === 6
    ? `${account.current_code.slice(0, 3)} ${account.current_code.slice(3)}`
    : `${account.current_code.slice(0, 4)} ${account.current_code.slice(4)}`;

  const cardSurfaceClass = deleting
    ? 'bg-[#030604] border-white/10'
    : selectionMode && selected
    ? 'bg-[#041009] border-[#00FF88]/60 shadow-[0_0_25px_rgba(0,255,136,0.14)]'
    : copyPhase === 'in'
    ? 'bg-[#040D07] border-[#00FF88]/40 shadow-[0_0_25px_rgba(0,255,136,0.12)]'
    : 'bg-[#030604] border-white/10 hover:border-[#00FF88]/30 hover:shadow-[0_0_25px_rgba(0,255,136,0.08)]';

  const handleCardPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!selectionMode || event.pointerType === 'touch' || event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    onSelectionPointerDown?.(account.id, event.clientX, event.clientY);
  };

  return (
    <div
      data-account-id={account.id}
      onPointerDown={handleCardPointerDown}
      style={{ viewTransitionName: `acct-${account.id}` } as React.CSSProperties}
      className={`group relative flex flex-col sm:flex-row sm:items-center sm:justify-between p-3.5 sm:p-4 rounded-2xl border transition-all duration-200 gap-3 sm:gap-4 ${
        selectionMode ? 'cursor-pointer' : ''
      } ${isDragging ? 'opacity-45 scale-[0.99]' : ''} ${isDragOver ? `account-drag-over ${dragOverPosition === 'before' ? 'account-drag-over-before' : dragOverPosition === 'after' ? 'account-drag-over-after' : ''}` : ''} ${isReordered ? 'account-reorder-pop' : ''} ${cardSurfaceClass} ${deleting ? 'animate-telegram-vanish overflow-visible' : ''}`}
    >
      {/* Soft bloom + fragmented particle burst when deleting */}
      {deleting && (
        <div className="absolute inset-0 pointer-events-none z-50 overflow-visible">
          <span className="absolute inset-0 rounded-2xl vanish-bloom" />
          {shatterParticles.map((p) => (
            <span
              key={p.id}
              className="absolute animate-telegram-shard"
              style={
                {
                  left: p.left,
                  top: p.top,
                  width: `${p.size}px`,
                  height: `${p.size}px`,
                  borderRadius: p.id % 3 === 0 ? '9999px' : '2px',
                  backgroundColor: p.color,
                  boxShadow: `0 0 10px ${p.color}`,
                  animationDelay: p.delay,
                  '--tx': p.tx,
                  '--ty': p.ty,
                  '--rot': p.rot,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {/* Top Row on Mobile / Left Side on Desktop: Brand Icon + Account Info + Mobile Action Icons */}
      <div className="flex items-start sm:items-center justify-between sm:justify-start gap-3 min-w-0 flex-1">
        <div className="flex items-center space-x-3 sm:space-x-3.5 min-w-0 flex-1">
          {!selectionMode && !deleting && onDragPointerDown && (
            <button
              type="button"
              onPointerDown={(event) => {
                event.stopPropagation();
                onDragPointerDown(account.id, event);
              }}
              title="Drag to reorder"
              aria-label="Drag to reorder"
              className="flex h-9 w-6 shrink-0 touch-none cursor-grab active:cursor-grabbing items-center justify-center rounded-lg text-neutral-600 transition-colors hover:bg-[#00FF88]/10 hover:text-[#00FF88] active:bg-[#00FF88]/15"
            >
              <FontAwesomeIcon icon={faGripVertical} className="h-4 w-4" />
            </button>
          )}
          {selectionMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect?.(account.id);
              }}
              aria-label={selected ? `Deselect ${account.issuer || account.label}` : `Select ${account.issuer || account.label}`}
              aria-pressed={selected}
              className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all duration-200 cursor-pointer active:scale-90 ${
                selected
                  ? 'checkbox-select-pop bg-[#00FF88] border-[#00FF88] text-black shadow-[0_0_14px_rgba(0,255,136,0.45)]'
                  : 'bg-[#060A07] border-white/20 text-transparent hover:border-[#00FF88]/60 hover:bg-[#00FF88]/10'
              }`}
            >
              {selected && (
                <svg
                  key={`tick-${account.id}`}
                  viewBox="0 0 20 20"
                  fill="none"
                  aria-hidden="true"
                  className="w-3.5 h-3.5 overflow-visible"
                >
                  <path
                    d="M4.1 10.4L8 14.1L15.8 6"
                    stroke="currentColor"
                    strokeWidth="2.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pathLength={1}
                    className="tick-draw"
                  />
                </svg>
              )}
            </button>
          )}

          {/* Account Brand Icon */}
          <div className="w-10 h-10 rounded-xl bg-[#060A07] border border-[#00FF88]/20 flex items-center justify-center p-2 shadow-inner shadow-[#00FF88]/10 group-hover:scale-105 group-hover:border-[#00FF88]/40 transition-all shrink-0">
            <BrandIcon name={account.issuer || account.label} size={22} className="w-5 h-5" />
          </div>

          {/* Account Meta */}
          <div className="min-w-0 flex-1">
            <div ref={groupMenuRef} className="flex flex-wrap items-center gap-1.5 relative">
              <span className="font-bold text-sm text-neutral-100 group-hover:text-white transition-colors truncate max-w-[160px] sm:max-w-[220px]">
                {account.issuer || 'Unnamed'}
              </span>
              {account.group_id && (
                <button
                  type="button"
                  onClick={() => setShowGroupMenu(!showGroupMenu)}
                  className="text-[10px] font-medium tracking-wide px-2 py-0.5 rounded-md bg-[#00FF88]/10 text-emerald-300 border border-[#00FF88]/20 hover:border-[#00FF88]/60 hover:bg-[#00FF88]/20 transition-all cursor-pointer shrink-0"
                  title="Click to change or remove group"
                >
                  📁 {account.group_id}
                </button>
              )}

              {/* Quick Group Menu Popover */}
              {showGroupMenu && onAssignGroup && (
                <div className="absolute top-7 left-0 z-50 w-44 bg-[#080D0A] border border-[#00FF88]/30 rounded-xl shadow-[0_8px_30px_rgba(0,0,0,0.9)] p-1.5 space-y-1 animate-fade-in">
                  <p className="text-[10px] font-bold text-neutral-400 px-2 py-1 uppercase tracking-wider">
                    Move to Group:
                  </p>
                  {availableGroups.map((grp) => (
                    <button
                      key={grp}
                      type="button"
                      onClick={() => {
                        onAssignGroup(account.id, grp);
                        setShowGroupMenu(false);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-between ${
                        account.group_id?.toLowerCase() === grp.toLowerCase()
                          ? 'bg-[#00FF88]/20 text-[#00FF88] font-bold'
                          : 'text-neutral-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <span>{grp}</span>
                      {account.group_id?.toLowerCase() === grp.toLowerCase() && <span>✓</span>}
                    </button>
                  ))}
                  {account.group_id && (
                    <button
                      type="button"
                      onClick={() => {
                        onAssignGroup(account.id, null);
                        setShowGroupMenu(false);
                      }}
                      className="w-full text-left px-2 py-1.5 rounded-lg text-xs text-red-400 hover:bg-red-500/10 transition-colors border-t border-white/5 mt-1"
                    >
                      Remove from Group
                    </button>
                  )}
                </div>
              )}
            </div>
            <p className="text-xs text-neutral-400 truncate mt-0.5">{account.label}</p>
          </div>
        </div>

        {/* Mobile-Only Quick Action Buttons (Always visible on mobile touchscreens) */}
        <div className="flex sm:hidden items-center space-x-1 shrink-0">
          {onToggleCopyLock && (
            <button
              type="button"
              onClick={() => onToggleCopyLock(account.id)}
              className={`w-8 h-8 rounded-lg flex items-center justify-center border transition-all active:scale-95 ${
                account.copy_locked
                  ? 'text-red-300 bg-red-500/15 border-red-400/35'
                  : 'text-neutral-400 bg-white/[0.03] border-white/[0.06]'
              }`}
              title={account.copy_locked ? 'Unlock copying' : 'Lock copying'}
              aria-label={account.copy_locked ? 'Unlock copying' : 'Lock copying'}
            >
              <FontAwesomeIcon icon={account.copy_locked ? faLock : faLockOpen} className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleFavorite(account.id)}
            className={`w-8 h-8 rounded-lg flex items-center justify-center border transition-all active:scale-95 ${
              account.is_favorite
                ? 'text-amber-300 bg-amber-400/15 border-amber-400/35 shadow-[0_0_12px_rgba(251,191,36,0.15)]'
                : 'text-neutral-400 bg-white/[0.03] border-white/[0.06] hover:text-amber-300 hover:bg-amber-400/10 hover:border-amber-400/30'
            }`}
            title="Toggle favorite"
            aria-label="Toggle favorite"
          >
            <FontAwesomeIcon icon={faStar} className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onEdit(account)}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 bg-white/[0.03] border border-white/[0.06] hover:text-[#00FF88] hover:bg-[#00FF88]/10 hover:border-[#00FF88]/35 active:scale-95 transition-all"
            title="Edit account"
            aria-label="Edit account"
          >
            <FontAwesomeIcon icon={faPen} className="w-3.5 h-3.5" />
          </button>
          <div className="relative">
            {(showHoldHint || isHoldingDelete) && (
              <span className="absolute -top-7 right-0 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#0A0506]/95 border border-red-500/35 text-[9px] font-bold text-red-200 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur-md pointer-events-none z-50 animate-fade-in">
                {isHoldingDelete ? `Hold ${holdRemainingSec}s to delete` : 'Hold 6s to delete'}
              </span>
            )}
            <button
              type="button"
              onPointerDown={startDeleteHold}
              onPointerUp={(e) => endDeleteHold(e, true)}
              onPointerCancel={(e) => endDeleteHold(e, false)}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Hold to delete account"
              className={`relative overflow-hidden w-8 h-8 rounded-lg flex items-center justify-center border transition-all select-none ${
                isHoldingDelete
                  ? 'text-red-100 bg-red-500/25 border-red-400/60 shadow-[0_0_18px_rgba(239,68,68,0.35)]'
                  : 'text-red-300/90 bg-red-500/[0.08] border-red-500/20 hover:text-red-100 hover:bg-red-500/15 hover:border-red-400/50 hover:shadow-[0_0_16px_rgba(239,68,68,0.22)] active:scale-95'
              }`}
              title="Hold 6 seconds to delete account"
            >
              {isHoldingDelete && (
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-red-500/60 via-red-500/35 to-red-400/15 animate-[holdFill_6s_linear_forwards]" style={{ height: '100%' }} />
              )}
              <FontAwesomeIcon icon={faTrash} className="w-3.5 h-3.5 relative z-10" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Row on Mobile / Right Side on Desktop: Code Display + Countdown + Desktop Actions */}
      <div
        className={`flex items-center justify-between sm:justify-end sm:space-x-4 sm:bg-transparent border sm:border-0 rounded-xl px-3.5 py-2 sm:p-0 shrink-0 transition-all duration-200 select-none ${
          copyPhase === 'in'
            ? 'bg-[#00FF88]/15 border-[#00FF88]/45 shadow-[0_0_18px_rgba(0,255,136,0.15)] sm:shadow-none'
            : 'bg-[#060B08] border-[#16261C]'
        }`}
      >
        <button
          type="button"
          onClick={handleCopy}
          className={`flex items-center space-x-3 sm:px-3 sm:py-1.5 rounded-xl transition-all duration-200 outline-none focus:outline-none focus:ring-0 active:outline-none [-webkit-tap-highlight-color:transparent] select-none cursor-pointer flex-1 sm:flex-initial justify-between sm:justify-start ${
            copyPhase === 'in'
              ? 'sm:bg-[#00FF88]/15 sm:shadow-[0_0_15px_rgba(0,255,136,0.12)]'
              : 'sm:hover:bg-[#00FF88]/10 active:bg-[#00FF88]/20'
          }`}
          title={account.copy_locked ? "Copying is locked for this account" : "Tap to copy 2FA code"}
          aria-label={account.copy_locked ? "Copying is locked for this account" : "Copy 2FA code"}
        >
          <span className="code-font text-2xl font-extrabold tracking-[0.2em] text-[#00FF88] transition-colors select-none">
            {formattedCode}
          </span>
          <div className="flex items-center space-x-1.5 text-[#00FF88] transition-colors pr-2 sm:pr-0 min-w-[64px] justify-end select-none">
            {copyPhase !== 'idle' ? (
              <span
                key={copyKey}
                className={`inline-flex items-center space-x-1 text-[11px] font-bold text-[#00FF88] drop-shadow-[0_0_8px_rgba(0,255,136,0.45)] ${
                  copyPhase === 'in' ? 'animate-copy-in' : 'animate-copy-out'
                }`}
              >
                <FontAwesomeIcon
                  icon={faCheck}
                  className="w-3 h-3 text-[#00FF88] animate-tick-pop"
                />
                <span>Copied</span>
              </span>
            ) : (
              <FontAwesomeIcon icon={faCopy} className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100 transition-opacity" />
            )}
          </div>
        </button>

        {/* Countdown Ring Timer (not used by Steam/HOTP codes) */}
        {account.is_steam || account.is_hotp ? (
          <span className="rounded-md border border-[#00FF88]/20 bg-[#00FF88]/[0.06] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#00FF88]">
            {account.is_steam ? 'Steam' : 'HOTP'}
          </span>
        ) : (
          <CountdownRing
            remainingSeconds={account.remaining_seconds}
            period={account.period}
            size={32}
          />
        )}

        {/* Desktop Actions Menu */}
        <div className="hidden sm:flex items-center space-x-1 pl-2 border-l border-white/5">
          {onToggleCopyLock && (
            <button
              type="button"
              onClick={() => onToggleCopyLock(account.id)}
              className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                account.copy_locked
                  ? 'text-red-300 bg-red-500/15 border-red-400/35'
                  : 'text-neutral-400 border-transparent hover:text-red-300 hover:bg-red-500/10 hover:border-red-400/25'
              }`}
              title={account.copy_locked ? 'Unlock copying' : 'Lock copying'}
              aria-label={account.copy_locked ? 'Unlock copying' : 'Lock copying'}
            >
              <FontAwesomeIcon icon={account.copy_locked ? faLock : faLockOpen} className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleFavorite(account.id)}
            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
              account.is_favorite
                ? 'text-amber-300 bg-amber-400/10 border-amber-400/25'
                : 'text-neutral-400 border-transparent hover:text-amber-300 hover:bg-amber-400/10 hover:border-amber-400/25'
            }`}
            title="Toggle favorite"
            aria-label="Toggle favorite"
          >
            <FontAwesomeIcon icon={faStar} className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onEdit(account)}
            className="p-1.5 rounded-lg text-neutral-400 border border-transparent hover:text-[#00FF88] hover:bg-[#00FF88]/10 hover:border-[#00FF88]/30 transition-all opacity-0 group-hover:opacity-100 cursor-pointer"
            title="Edit account details"
            aria-label="Edit account details"
          >
            <FontAwesomeIcon icon={faPen} className="w-3.5 h-3.5" />
          </button>
          <div className="relative">
            {(showHoldHint || isHoldingDelete) && (
              <span className="absolute -top-7 right-0 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#0A0506]/95 border border-red-500/35 text-[9px] font-bold text-red-200 shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur-md pointer-events-none z-50 animate-fade-in">
                {isHoldingDelete ? `Hold ${holdRemainingSec}s to delete` : 'Hold 6s to delete'}
              </span>
            )}
            <button
              type="button"
              onPointerDown={startDeleteHold}
              onPointerUp={(e) => endDeleteHold(e, true)}
              onPointerCancel={(e) => endDeleteHold(e, false)}
              onContextMenu={(e) => e.preventDefault()}
              aria-label="Hold to delete account"
              className={`relative overflow-hidden p-1.5 rounded-lg border transition-all cursor-pointer select-none ${
                isHoldingDelete
                  ? 'text-red-100 bg-red-500/25 opacity-100 border-red-400/60 shadow-[0_0_18px_rgba(239,68,68,0.35)]'
                  : 'text-red-300/90 bg-red-500/[0.08] border-red-500/20 hover:text-red-100 hover:bg-red-500/15 hover:border-red-400/50 hover:shadow-[0_0_16px_rgba(239,68,68,0.22)] opacity-0 group-hover:opacity-100'
              }`}
              title="Hold 6 seconds to delete account"
            >
              {isHoldingDelete && (
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-red-500/60 via-red-500/35 to-red-400/15 animate-[holdFill_6s_linear_forwards]" style={{ height: '100%' }} />
              )}
              <FontAwesomeIcon icon={faTrash} className="w-3.5 h-3.5 relative z-10" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AccountCard = React.memo(AccountCardComponent);
