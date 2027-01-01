import React, { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowsRotate,
  faCircleCheck,
  faCloudArrowDown,
  faShieldHalved,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../i18n';

interface UpdateModalProps {
  open: boolean;
  currentVersion: string;
  newVersion: string;
  onClose: () => void;
  onInstall?: () => Promise<void>;
}

const DEMO_RELEASE_NOTES = [
  'New languages and localization',
  'Android biometric quick unlock and FLAG_SECURE',
  'Account history, drag reorder, copy lock, and recovery tools',
  'Performance and security fixes',
];

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  currentVersion,
  newVersion,
  onClose,
  onInstall,
}) => {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'installing' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimer = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  useEffect(() => {
    if (open) {
      setPhase('idle');
      setProgress(0);
      setError(null);
    } else {
      clearTimer();
    }
    return clearTimer;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && phase !== 'downloading' && phase !== 'installing') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, phase, onClose]);

  if (!open) return null;

  const busy = phase === 'downloading' || phase === 'installing';

  const runInstall = async () => {
    if (busy) return;
    setError(null);
    if (!onInstall) return;
    try {
      setPhase('downloading');
      setProgress(35);
      setPhase('installing');
      setProgress(75);
      await onInstall();
      setProgress(100);
      setPhase('done');
    } catch (err: any) {
      setError(err?.toString?.() || err?.message || 'Update failed');
      setPhase('error');
    }
  };

  return (
    <div
      className={`fixed inset-x-0 bottom-0 top-10 z-[92] flex items-center justify-center rounded-b-2xl bg-black/80 p-4 backdrop-blur-xl modal-backdrop-in`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-modal-title"
        className="relative w-full max-w-md overflow-hidden rounded-[26px] border border-[#00FF88]/20 bg-[#030604] p-5 shadow-[0_30px_90px_rgba(0,0,0,0.92),0_0_60px_rgba(0,255,136,0.1)] modal-panel-in"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#00FF88]/80 to-transparent" />
        <div className="pointer-events-none absolute -right-16 -top-20 h-44 w-44 rounded-full bg-[#00FF88]/10 blur-3xl" />

        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label={t('Close')}
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-neutral-500 hover:border-white/15 hover:text-white disabled:opacity-40 cursor-pointer"
        >
          <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
        </button>

        <div className="flex items-start gap-3.5 pr-9">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#00FF88]/30 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_26px_rgba(0,255,136,0.16)]">
            <FontAwesomeIcon icon={faCloudArrowDown} className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-[0.22em] text-[#00FF88]">
              {t('Software Updates')}
            </p>
            <h2 id="update-modal-title" className="mt-0.5 text-lg font-bold tracking-tight text-white">
              {t('Update Available')}
            </h2>
            <p className="mt-1 text-[11px] leading-relaxed text-neutral-400">
              {t('A new version of RYZ Auth is ready to install.')}
            </p>
          </div>
        </div>



        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-white/[0.06] bg-[#050806] px-3 py-2">
            <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-neutral-500">{t('Current version')}</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-neutral-300">v{currentVersion}</p>
          </div>
          <div className="rounded-xl border border-[#00FF88]/25 bg-[#00FF88]/[0.06] px-3 py-2">
            <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#00FF88]/80">{t('New version')}</p>
            <p className="mt-0.5 font-mono text-sm font-bold text-[#00FF88]">v{newVersion}</p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-white/[0.06] bg-[#050806] p-3.5">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
            {t('Release notes')}
          </p>
          <ul className="space-y-2">
            {DEMO_RELEASE_NOTES.map((note) => (
              <li key={note} className="flex items-start gap-2 text-[11px] leading-relaxed text-neutral-300">
                <FontAwesomeIcon icon={faCircleCheck} className="mt-0.5 h-3 w-3 shrink-0 text-[#00FF88]" />
                <span>{t(note)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/[0.05] pt-2 text-[10px] text-neutral-500">
            <span>{t('Version')}: <strong className="text-neutral-300">v{newVersion}</strong></span>
            <span>{t('Size')}: <strong className="text-neutral-300">18.7 MB</strong></span>
            <span>{t('Released')}: <strong className="text-neutral-300">{t('Today')}</strong></span>
            <span>{t('Release channel')}: <strong className="text-neutral-300">{t('Stable')}</strong></span>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#040806] px-3 py-2.5">
          <FontAwesomeIcon icon={faShieldHalved} className="h-3.5 w-3.5 shrink-0 text-[#00FF88]" />
          <p className="text-[10px] leading-relaxed text-neutral-400">
            {t('Verified signed update with bug fixes, new languages, and performance improvements.')}
          </p>
        </div>

        {busy && (
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold text-neutral-300">
              <span>{phase === 'downloading' ? t('Downloading update...') : t('Installing update...')}</span>
              <span className="font-mono text-[#00FF88]">{Math.round(progress)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#00FF88] to-[#10E07A] transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {phase === 'done' && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#00FF88]/25 bg-[#00FF88]/[0.07] p-3">
            <FontAwesomeIcon icon={faCircleCheck} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00FF88]" />
            <div>
              <p className="text-xs font-bold text-white">
                {t('Update installed')}
              </p>
              <p className="mt-0.5 text-[10px] leading-relaxed text-neutral-400">
                {t('Restart the app to finish.')}
              </p>
            </div>
          </div>
        )}

        {phase === 'error' && error && (
          <div className="mt-4 rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-[11px] text-red-200">
            {error}
          </div>
        )}

        <div className="mt-5 flex items-center gap-2.5 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="h-10 flex-1 rounded-xl border border-white/10 bg-[#050806] text-xs font-semibold text-neutral-300 hover:border-white/20 hover:text-white disabled:opacity-40 cursor-pointer"
          >
            {phase === 'done' ? t('Close') : t('Later')}
          </button>
          {phase !== 'done' && (
            <button
              type="button"
              onClick={runInstall}
              disabled={busy}
              className="flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00FF88] to-[#10E07A] text-xs font-bold text-black shadow-[0_8px_28px_rgba(0,255,136,0.22)] hover:from-[#22FF98] hover:to-[#22E88A] disabled:opacity-60 cursor-pointer"
            >
              <FontAwesomeIcon icon={faArrowsRotate} className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>{busy ? t('Checking...') : t('Download & Install')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
