import React, { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { isMobile } from '../utils/platform';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'brand';
  icon?: IconDefinition;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  children?: React.ReactNode;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'brand',
  icon,
  onConfirm,
  onCancel,
  children,
}) => {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const isDanger = tone === 'danger';

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return;
    }
    setBusy(false);
    const focusTimer = window.setTimeout(() => cancelButtonRef.current?.focus(), 40);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  const accent = isDanger
    ? {
        line: 'from-transparent via-red-500/70 to-transparent',
        glow: 'bg-red-500/10',
        tile: 'border-red-500/30 bg-red-500/10 text-red-400 shadow-[0_0_30px_rgba(239,68,68,0.18)]',
        confirm:
          'bg-gradient-to-r from-[#FF3B5C] via-[#F43F5E] to-[#E11D48] text-white hover:from-[#FF4B68] hover:via-[#FB4D6C] hover:to-[#EE2C5C] shadow-[0_8px_28px_rgba(244,63,94,0.32)] hover:shadow-[0_10px_36px_rgba(244,63,94,0.42)]',
        ring: 'focus-visible:ring-red-400/60',
      }
    : {
        line: 'from-transparent via-[#00FF88]/70 to-transparent',
        glow: 'bg-[#00FF88]/10',
        tile: 'border-[#00FF88]/30 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_30px_rgba(0,255,136,0.16)]',
        confirm:
          'bg-gradient-to-r from-[#00FF88] to-[#10E07A] text-black hover:from-[#22FF98] hover:to-[#22E88A] shadow-[0_8px_30px_rgba(0,255,136,0.25)] hover:shadow-[0_10px_36px_rgba(0,255,136,0.35)]',
        ring: 'focus-visible:ring-[#00FF88]/60',
      };

  return (
    <div
      className={`fixed inset-x-0 bottom-0 ${isMobile() ? 'top-0' : 'top-10 rounded-b-2xl'} z-[80] flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-xl modal-backdrop-in`}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        aria-describedby="confirm-modal-description"
        className={`modal-scroll relative w-full max-w-[440px] overflow-hidden overflow-y-auto rounded-[26px] border border-[#00FF88]/15 bg-[#030604] shadow-[0_30px_90px_rgba(0,0,0,0.92),0_0_55px_rgba(0,255,136,0.07)] modal-panel-in ${
          isMobile() ? 'max-h-[calc(100vh-2rem)]' : 'max-h-[calc(100vh-5.5rem)]'
        }`}
      >
        {/* Top accent line and ambient glow */}
        <div className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r ${accent.line}`} />
        <div className={`pointer-events-none absolute -top-24 -right-20 h-52 w-52 rounded-full blur-3xl ${accent.glow}`} />
        <div className="pointer-events-none absolute -bottom-24 -left-20 h-48 w-48 rounded-full bg-[#00FF88]/[0.04] blur-3xl" />

        <div className="relative p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <div
              className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${accent.tile}`}
            >
              {icon && <FontAwesomeIcon icon={icon} className="h-[18px] w-[18px]" />}
            </div>

            <div className="min-w-0 flex-1 pr-8">
              <p className="mb-1 text-[9px] font-bold uppercase tracking-[0.22em] text-neutral-500">
                {isDanger ? 'Confirmation required' : 'RYZ Auth'}
              </p>
              <h3
                id="confirm-modal-title"
                className="text-[17px] font-bold leading-snug tracking-tight text-white"
              >
                {title}
              </h3>
              <p
                id="confirm-modal-description"
                className="mt-1.5 text-xs leading-relaxed text-neutral-400"
              >
                {description}
              </p>
            </div>

            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              aria-label="Close dialog"
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-xl border border-white/5 bg-white/[0.03] text-neutral-500 transition-all hover:border-white/15 hover:bg-white/[0.07] hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
            </button>
          </div>

          {children && <div className="mt-5">{children}</div>}

          <div className="mt-5 flex items-center gap-2.5 border-t border-white/[0.06] pt-4">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={onCancel}
              disabled={busy}
              className={`confirm-modal-action flex-1 h-10 rounded-xl border border-white/10 bg-[#050806] text-xs font-semibold text-neutral-300 transition-all hover:border-white/20 hover:bg-white/[0.06] hover:text-white disabled:cursor-wait cursor-pointer`}
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={busy}
              className={`confirm-modal-action flex-1 h-10 rounded-xl text-xs font-bold transition-all active:scale-[0.98] disabled:cursor-wait cursor-pointer ${accent.confirm}`}
            >
              {busy ? 'Working...' : confirmLabel}
            </button>
          </div>

          <p className="mt-3 text-center text-[10px] font-medium text-neutral-600">
            Press <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-0.5 font-mono text-[9px] text-neutral-400">Esc</span> to cancel
          </p>
        </div>
      </div>
    </div>
  );
};
