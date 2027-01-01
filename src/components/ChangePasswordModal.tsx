import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faKey,
  faShieldHalved,
  faEye,
  faEyeSlash,
  faCircleExclamation,
  faArrowsRotate,
  faXmark,
  faCircleCheck,
} from '@fortawesome/free-solid-svg-icons';

interface ChangePasswordModalProps {
  open: boolean;
  syncLinked: boolean;
  onClose: () => void;
  onChanged?: (message: string) => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  open,
  syncLinked,
  onClose,
  onChanged,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setError(null);
      setBusy(false);
      setDone(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const strength = (() => {
    const p = newPassword;
    if (!p) return { score: 0, label: 'Enter new password', color: 'bg-white/10' };
    const hasLen = p.length >= 8;
    const hasUpperLower = /[a-z]/.test(p) && /[A-Z]/.test(p);
    const hasNumber = /\d/.test(p);
    const hasSymbol = /[^A-Za-z0-9]/.test(p);
    const score = [hasLen, hasUpperLower, hasNumber, hasSymbol].filter(Boolean).length;
    const labels = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'];
    const colors = ['bg-red-500', 'bg-red-500', 'bg-amber-400', 'bg-emerald-400', 'bg-[#00FF88]'];
    return { score, label: labels[score], color: colors[score] };
  })();

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!currentPassword) {
      setError('Enter your current master password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New master password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New master password must be different from the current one.');
      return;
    }
    setBusy(true);
    try {
      await invoke('change_master_password', {
        currentPassword,
        newPassword,
      });
      setDone(true);
      onChanged?.(
        syncLinked
          ? 'Master password changed. Your sync account password was updated and the encrypted cloud vault was re-encrypted.'
          : 'Master password changed. All accounts were re-encrypted with the new key.'
      );
      setTimeout(() => {
        onClose();
      }, 1400);
    } catch (err: any) {
      setError(err?.toString() || 'Could not change the master password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 top-10 z-[91] flex items-center justify-center rounded-b-2xl bg-black/80 p-4 backdrop-blur-xl modal-backdrop-in"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-password-title"
        className="relative w-full max-w-md overflow-hidden rounded-[26px] border border-[#00FF88]/20 bg-[#030604] shadow-[0_30px_90px_rgba(0,0,0,0.92),0_0_55px_rgba(0,255,136,0.08)] modal-panel-in"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#00FF88]/70 to-transparent" />

        <form onSubmit={handleSubmit} className="relative p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#00FF88]/25 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_24px_rgba(0,255,136,0.12)]">
                <FontAwesomeIcon icon={faKey} className="h-4 w-4" />
              </span>
              <div>
                <p className="text-[9px] font-bold uppercase tracking-[0.22em] text-neutral-500">
                  RYZ Auth · Security
                </p>
                <h2 id="change-password-title" className="text-base font-bold tracking-tight text-white">
                  Change Master Password
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              aria-label="Close change password dialog"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-neutral-500 hover:border-white/15 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#00FF88]/15 bg-[#040806] p-3">
            <FontAwesomeIcon icon={faShieldHalved} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00FF88]" />
            <p className="text-[10px] leading-relaxed text-neutral-400">
              {syncLinked
                ? 'This vault is linked to sync: your master password, sync account password, and cloud vault encryption key will all change together. If the network fails, nothing is changed.'
                : 'Every account will be re-encrypted with a fresh salt and key derived from the new password. Older .ryzbackup files still need the old password to restore.'}
            </p>
          </div>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-[11px] leading-relaxed text-red-200">
              <FontAwesomeIcon icon={faCircleExclamation} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {done ? (
            <div className="mt-5 flex flex-col items-center gap-2 rounded-2xl border border-[#00FF88]/25 bg-[#00FF88]/[0.07] p-5 text-center">
              <FontAwesomeIcon icon={faCircleCheck} className="h-7 w-7 text-[#00FF88]" />
              <p className="text-sm font-bold text-white">Master password changed</p>
              <p className="text-[11px] text-neutral-400">
                Re-encryption complete. Use your new password next time you unlock.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500">
                  Current master password
                </label>
                <div className="flex h-11 items-center rounded-xl border border-white/10 bg-[#050806] px-3 focus-within:border-[#00FF88]/45">
                  <input
                    type={showCurrent ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password..."
                    autoComplete="current-password"
                    autoFocus
                    disabled={busy}
                    className="w-full bg-transparent text-xs text-white placeholder-neutral-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((v) => !v)}
                    aria-label={showCurrent ? 'Hide password' : 'Show password'}
                    className="ml-2 text-neutral-500 hover:text-white cursor-pointer"
                  >
                    <FontAwesomeIcon icon={showCurrent ? faEyeSlash : faEye} className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500">
                  New master password
                </label>
                <div className="flex h-11 items-center rounded-xl border border-white/10 bg-[#050806] px-3 focus-within:border-[#00FF88]/45">
                  <input
                    type={showNew ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters..."
                    autoComplete="new-password"
                    disabled={busy}
                    className="w-full bg-transparent text-xs text-white placeholder-neutral-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? 'Hide password' : 'Show password'}
                    className="ml-2 text-neutral-500 hover:text-white cursor-pointer"
                  >
                    <FontAwesomeIcon icon={showNew ? faEyeSlash : faEye} className="h-3.5 w-3.5" />
                  </button>
                </div>
                {newPassword && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex h-1 flex-1 gap-1">
                      {[0, 1, 2, 3].map((i) => (
                        <span
                          key={i}
                          className={`h-full flex-1 rounded-full transition-colors ${
                            i < strength.score ? strength.color : 'bg-white/10'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-[10px] font-semibold text-neutral-400">{strength.label}</span>
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500">
                  Confirm new password
                </label>
                <div className="flex h-11 items-center rounded-xl border border-white/10 bg-[#050806] px-3 focus-within:border-[#00FF88]/45">
                  <input
                    type={showNew ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat new password..."
                    autoComplete="new-password"
                    disabled={busy}
                    className="w-full bg-transparent text-xs text-white placeholder-neutral-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {!done && (
            <div className="mt-5 flex items-center gap-2.5 border-t border-white/[0.06] pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="h-11 flex-1 rounded-xl border border-white/10 bg-[#050806] text-xs font-semibold text-neutral-300 hover:border-white/20 hover:text-white disabled:opacity-40 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00FF88] to-[#10E07A] text-xs font-bold text-black shadow-[0_8px_28px_rgba(0,255,136,0.22)] hover:from-[#22FF98] hover:to-[#22E88A] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
              >
                <FontAwesomeIcon icon={faArrowsRotate} className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>{busy ? 'Re-encrypting...' : 'Change Master Password'}</span>
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
