import React, { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faXmark,
  faFloppyDisk,
  faCircleExclamation,
  faArrowsRotate,
  faKey,
  faTag,
  faUser,
  faEye,
  faEyeSlash,
  faCircleCheck,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import { ActiveAccount, Algorithm, DEFAULT_GROUPS } from '../types';
import { BrandIcon } from './BrandIcon';
import { ServicePresetPicker } from './ServicePresetPicker';
import { CustomDropdown } from './CustomDropdown';
import { isMobile } from '../utils/platform';
import { validateBase32Secret } from '../utils/security';

interface EditAccountModalProps {
  isOpen: boolean;
  account: ActiveAccount | null;
  availableGroups?: string[];
  onClose: () => void;
  onUpdateAccount: (payload: {
    id: string;
    issuer: string;
    label: string;
    new_secret?: string;
    algorithm?: Algorithm;
    digits?: number;
    period?: number;
    group_id?: string | null;
  }) => Promise<void>;
  onAccountRestored?: () => Promise<void> | void;
}

export const EditAccountModal: React.FC<EditAccountModalProps> = ({
  isOpen,
  account,
  availableGroups = [],
  onClose,
  onUpdateAccount,
  onAccountRestored,
}) => {
  const [issuer, setIssuer] = useState('');
  const [label, setLabel] = useState('');
  const [newSecret, setNewSecret] = useState('');
  const [algorithm, setAlgorithm] = useState<Algorithm>('SHA1');
  const [digits, setDigits] = useState<number>(6);
  const [period, setPeriod] = useState<number>(30);
  const [selectedGroup, setSelectedGroup] = useState<string>('');
  const [isAddingNewGroup, setIsAddingNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<Array<{
    id: string;
    action: string;
    timestamp: number;
    snapshot: { issuer?: string; label?: string; digits?: number; period?: number };
  }>>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loadingRef.current) {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab' && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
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
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (account) {
      setIssuer(account.issuer);
      setLabel(account.label);
      setAlgorithm(account.algorithm);
      setDigits(account.digits);
      setPeriod(account.period);
      setNewSecret('');
      setError(null);
      setSelectedGroup(account.group_id || '');
      setIsAddingNewGroup(false);
      setNewGroupName('');
    }
  }, [account]);

  useEffect(() => {
    if (!isOpen || !account) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    invoke<Array<{ id: string; action: string; timestamp: number; snapshot: { issuer?: string; label?: string; digits?: number; period?: number } }>>(
      'get_account_history',
      { accountId: account.id }
    )
      .then((entries) => {
        if (!cancelled) setHistory(entries.slice(0, 8));
      })
      .catch(() => {
        if (!cancelled) setHistory([]);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, account]);

  const handleRestoreHistory = async (entryId: string) => {
    try {
      setRestoringId(entryId);
      await invoke('restore_account_history', { entryId });
      await onAccountRestored?.();
      onClose();
    } catch (err: any) {
      setError(err?.toString() || 'Failed to restore version');
    } finally {
      setRestoringId(null);
    }
  };

  if (!isOpen || !account) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!issuer.trim() && !label.trim()) {
      setError('Issuer or Account Label is required');
      return;
    }

    let cleanedSecret: string | undefined = undefined;
    if (newSecret.trim()) {
      const validation = validateBase32Secret(newSecret);
      if (!validation.valid) {
        setError(validation.error || 'Invalid Base32 secret key.');
        return;
      }
      cleanedSecret = validation.cleanSecret;
    }

    setLoading(true);
    try {
      const effectiveGroup = selectedGroup.trim() || null;
      await onUpdateAccount({
        id: account.id,
        issuer: issuer.trim(),
        label: label.trim(),
        new_secret: cleanedSecret,
        algorithm,
        digits,
        period,
        group_id: effectiveGroup,
      });
      onClose();
    } catch (err: any) {
      setError(err?.toString() || 'Failed to update account');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`fixed inset-x-0 bottom-0 ${isMobile() ? 'top-0' : 'top-10 rounded-b-2xl'} z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in ${
        isMobile() ? 'rounded-none' : ''
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-account-title"
        className={`relative w-full max-w-lg overflow-y-auto modal-scroll bg-[#030504] border border-[#00FF88]/20 shadow-[0_0_50px_rgba(0,255,136,0.12)] p-4 sm:p-6 rounded-2xl ${isMobile() ? 'max-h-[calc(100vh-1.5rem)]' : 'max-h-[calc(100vh-4.5rem)]'}`}>
        {/* Neon accent corner glows */}
        <div className="absolute top-0 right-0 w-32 h-32 bg-[#00FF88]/5 rounded-full blur-2xl pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-32 h-32 bg-[#10B981]/5 rounded-full blur-2xl pointer-events-none" />

        {/* Modal Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5 relative z-10">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-[#080D0A] border border-[#00FF88]/30 flex items-center justify-center p-1.5 shadow-[0_0_15px_rgba(0,255,136,0.15)]">
              <BrandIcon name={issuer || account.issuer} size={20} className="w-5 h-5" />
            </div>
            <div>
              <h3 id="edit-account-title" className="text-base font-semibold text-white tracking-wide">Edit Account</h3>
              <p className="text-xs text-neutral-400">Update security parameters and service profile</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit account dialog"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <FontAwesomeIcon icon={faXmark} className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 relative z-10">
          {error && (
            <div className="flex items-start space-x-2.5 p-3 rounded-xl bg-red-950/40 border border-red-500/30 text-red-300 text-xs">
              <FontAwesomeIcon icon={faCircleExclamation} className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Service preset picker */}
          <div>
            <label className="block text-[10px] font-semibold text-neutral-400 mb-1.5 uppercase tracking-wider">
              Service Preset
            </label>
            <ServicePresetPicker
              value={issuer}
              onSelect={(preset) => {
                setIssuer(preset.name);
                setAlgorithm(preset.algorithm);
                setDigits(preset.digits);
                setPeriod(preset.period);
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                Service / Issuer
              </label>
              <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                <FontAwesomeIcon icon={faTag} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                <input
                  type="text"
                  value={issuer}
                  onChange={(e) => setIssuer(e.target.value)}
                  placeholder="Google, GitHub, AWS..."
                  className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                Account Label
              </label>
              <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                <FontAwesomeIcon icon={faUser} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="user@domain.com"
                  className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                  required
                />
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-medium text-neutral-300">
                Rotate Secret Key (Optional Base32)
              </label>
              {newSecret.trim() ? (
                <span className={`text-[10px] font-medium flex items-center space-x-1 ${
                  validateBase32Secret(newSecret).valid ? 'text-[#00FF88]' : 'text-red-400'
                }`}>
                  <FontAwesomeIcon icon={validateBase32Secret(newSecret).valid ? faCircleCheck : faTriangleExclamation} className="w-3 h-3 mr-1" />
                  {validateBase32Secret(newSecret).valid ? `Valid (${validateBase32Secret(newSecret).charCount} chars)` : 'Invalid'}
                </span>
              ) : (
                <span className="text-[11px] text-neutral-500">Leave blank to keep current secret</span>
              )}
            </div>
            <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
              <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
              <input
                type={showSecret ? "text" : "password"}
                value={newSecret}
                onChange={(e) => setNewSecret(e.target.value)}
                placeholder="Enter new Base32 secret (e.g. JBSWY3DPEHPK3PXP)"
                className="w-full bg-transparent font-mono text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider uppercase"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowSecret(!showSecret)}
                    aria-label={showSecret ? 'Hide secret' : 'Show secret'}
                className="ml-2 text-neutral-500 hover:text-white transition-colors p-1"
                title={showSecret ? "Mask Secret" : "Reveal Secret"}
              >
                <FontAwesomeIcon icon={showSecret ? faEyeSlash : faEye} className="w-3.5 h-3.5" />
              </button>
            </div>
            {newSecret.trim() && !validateBase32Secret(newSecret).valid && (
              <p className="text-[11px] text-red-400 mt-1 flex items-start space-x-1">
                <span>{validateBase32Secret(newSecret).error}</span>
              </p>
            )}
            {newSecret.trim() && validateBase32Secret(newSecret).valid && validateBase32Secret(newSecret).warning && (
              <p className="text-[11px] text-amber-400 mt-1 flex items-start space-x-1">
                <span>{validateBase32Secret(newSecret).warning}</span>
              </p>
            )}
          </div>

          {/* Cryptographic Parameters */}
          <div className="grid grid-cols-3 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-medium text-neutral-400 mb-1.5">
                Algorithm
              </label>
              <CustomDropdown
                value={algorithm}
                onChange={(val) => setAlgorithm(val as Algorithm)}
                direction="up"
                options={[
                  { value: 'SHA1', label: 'SHA-1 (Default)' },
                  { value: 'SHA256', label: 'SHA-256' },
                  { value: 'SHA512', label: 'SHA-512' },
                ]}
                size="sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-400 mb-1.5">
                Digits
              </label>
              <CustomDropdown
                value={digits}
                onChange={(val) => setDigits(Number(val))}
                direction="up"
                options={[
                  { value: 6, label: '6 Digits' },
                  { value: 8, label: '8 Digits' },
                ]}
                size="sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-neutral-400 mb-1.5">
                Period
              </label>
              <CustomDropdown
                value={period}
                onChange={(val) => setPeriod(Number(val))}
                direction="up"
                options={[
                  { value: 30, label: '30s' },
                  { value: 60, label: '60s' },
                ]}
                size="sm"
              />
            </div>
          </div>

          {/* Simplified Group Selection */}
          <div className="pt-1">
            <div className="flex items-center justify-between mb-2">
              <label className="block text-[11px] font-semibold text-neutral-400">
                ASSIGN TO GROUP
              </label>
              {selectedGroup && (
                <button
                  type="button"
                  onClick={() => setSelectedGroup('')}
                  className="text-[10px] text-neutral-400 hover:text-red-400 transition-colors"
                >
                  Remove from Group
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 items-center">
              {Array.from(new Map([...DEFAULT_GROUPS, ...availableGroups].map((g) => [g.trim().toLowerCase(), g.trim()])).values()).map((grp) => {
                const isSelected = selectedGroup.toLowerCase() === grp.toLowerCase();
                return (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setSelectedGroup(isSelected ? '' : grp)}
                    className={`px-3 py-1.5 text-xs rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#00FF88] text-black font-bold border-[#00FF88] shadow-[0_0_12px_rgba(0,255,136,0.35)] scale-105'
                        : 'bg-[#060A07] text-neutral-400 border-white/10 hover:border-[#00FF88]/40 hover:text-white'
                    }`}
                  >
                    {isSelected ? `✓ ${grp}` : grp}
                  </button>
                );
              })}

              {isAddingNewGroup ? (
                <div className="flex items-center space-x-1.5 bg-[#080D0A] border border-[#00FF88]/50 rounded-xl px-2.5 py-1 shadow-[0_0_12px_rgba(0,255,136,0.2)]">
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (newGroupName.trim()) {
                          setSelectedGroup(newGroupName.trim());
                          setIsAddingNewGroup(false);
                          setNewGroupName('');
                        }
                      } else if (e.key === 'Escape') {
                        setIsAddingNewGroup(false);
                      }
                    }}
                    placeholder="Group name..."
                    autoFocus
                    className="w-24 bg-transparent text-xs text-white placeholder-neutral-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (newGroupName.trim()) {
                        setSelectedGroup(newGroupName.trim());
                        setIsAddingNewGroup(false);
                        setNewGroupName('');
                      }
                    }}
                    className="text-[11px] font-bold text-[#00FF88] hover:text-white px-1"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddingNewGroup(false)}
                    className="text-[11px] text-neutral-500 hover:text-white px-0.5"
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsAddingNewGroup(true)}
                  className="px-2.5 py-1.5 text-xs rounded-xl border border-dashed border-white/20 text-neutral-400 hover:text-[#00FF88] hover:border-[#00FF88]/40 hover:bg-[#00FF88]/5 transition-all cursor-pointer"
                >
                  + New Group
                </button>
              )}
            </div>
          </div>

          {/* Version History */}
          <div className="mt-4 rounded-2xl border border-white/[0.06] bg-[#050806] p-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                Version History
              </p>
              <span className="text-[10px] text-neutral-500">{history.length} saved</span>
            </div>
            {historyLoading ? (
              <p className="text-[11px] text-neutral-500">Loading history...</p>
            ) : history.length === 0 ? (
              <p className="text-[11px] text-neutral-500">No earlier versions saved yet.</p>
            ) : (
              <div className="max-h-32 space-y-1.5 overflow-y-auto pr-1 modal-scroll">
                {history.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.05] bg-[#030604] px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[11px] font-medium text-neutral-200">
                        {entry.snapshot.issuer || 'Unnamed'} ? {entry.snapshot.label || 'Account'}
                      </p>
                      <p className="text-[9px] text-neutral-500">
                        {new Date(entry.timestamp).toLocaleString()} ? {entry.action}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreHistory(entry.id)}
                      disabled={restoringId !== null}
                      className="shrink-0 rounded-lg border border-[#00FF88]/25 bg-[#00FF88]/10 px-2 py-1 text-[10px] font-semibold text-[#00FF88] hover:bg-[#00FF88]/20 disabled:opacity-50 cursor-pointer"
                    >
                      {restoringId === entry.id ? 'Restoring...' : 'Restore'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Action Buttons */}
          <div className="flex items-center justify-end space-x-3 pt-4 border-t border-white/5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-neutral-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex items-center space-x-2 px-5 py-2.5 rounded-xl bg-[#00FF88] text-black font-semibold text-xs hover:bg-[#00E676] active:scale-[0.98] transition-all shadow-[0_0_20px_rgba(0,255,136,0.3)] disabled:opacity-50"
            >
              {loading ? (
                <>
                  <FontAwesomeIcon icon={faArrowsRotate} className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <FontAwesomeIcon icon={faFloppyDisk} className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
