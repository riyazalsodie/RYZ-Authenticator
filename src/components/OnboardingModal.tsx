import React, { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowRight,
  faArrowLeft,
  faXmark,
  faCheck,
} from '@fortawesome/free-solid-svg-icons';
import { useI18n } from '../i18n';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
}

const SLIDES = [
  {
    title: 'Your vault stays local',
    body: 'Secrets are encrypted in Rust with XChaCha20-Poly1305 under an Argon2id key. The UI only ever receives the current 6/8-digit codes, never stored seeds.',
  },
  {
    title: 'Add accounts your way',
    body: 'Scan a QR with the camera, upload a screenshot, paste an otpauth URI, import Google Authenticator migration QRs, or bring JSON/CSV exports from other authenticators.',
  },
  {
    title: 'Optional encrypted sync',
    body: 'Sync uploads one encrypted blob. Use the local loopback service for this device, or point the app at your own HTTPS backend. Delete Sync Account removes the blob and login when the backend supports it.',
  },
  {
    title: 'Backups and recovery',
    body: 'Export encrypted .ryzbackup files, verify a backup before you need it, and enable automatic daily backups to a folder you choose. Copied codes are auto-cleared and you can lock everything from the tray.',
  },
];

export const OnboardingModal: React.FC<OnboardingModalProps> = ({ open, onClose }) => {
  const { t } = useI18n();
  const [mounted, setMounted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearExitTimer = () => {
    if (exitTimerRef.current) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (open) {
      clearExitTimer();
      setStep(0);
      setDirection('next');
      setLeaving(false);
      setMounted(true);
    } else if (mounted) {
      setLeaving(true);
      clearExitTimer();
      exitTimerRef.current = setTimeout(() => {
        setMounted(false);
        setLeaving(false);
        exitTimerRef.current = null;
      }, 320);
    }
    return clearExitTimer;
  }, [open]);

  useEffect(() => {
    if (!mounted || leaving) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowRight') {
        if (step < SLIDES.length - 1) {
          setDirection('next');
          setStep((s) => Math.min(SLIDES.length - 1, s + 1));
        }
      } else if (event.key === 'ArrowLeft' && step > 0) {
        setDirection('prev');
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mounted, leaving, step, onClose]);

  if (!mounted) return null;
  const slide = SLIDES[step];
  const isLast = step === SLIDES.length - 1;

  const goNext = () => {
    if (isLast) {
      onClose();
    } else {
      setDirection('next');
      setStep((s) => Math.min(SLIDES.length - 1, s + 1));
    }
  };

  const goBack = () => {
    setDirection('prev');
    setStep((s) => Math.max(0, s - 1));
  };

  return (
    <div
      className={`fixed inset-x-0 bottom-0 top-10 z-[88] flex items-center justify-center p-4 sm:p-6 ${
        leaving ? 'onboarding-backdrop-out' : 'onboarding-backdrop-in'
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className={`relative w-full max-w-md overflow-hidden rounded-[28px] border border-[#00FF88]/20 bg-[#030604] shadow-[0_35px_100px_rgba(0,0,0,0.95),0_0_70px_rgba(0,255,136,0.12)] ${
          leaving ? 'onboarding-panel-out' : 'onboarding-panel-in'
        }`}
      >
        {/* Accent line + ambient glows */}
        <div className="onboarding-accent pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#00FF88] to-transparent" />
        <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-[#00FF88]/[0.10] blur-3xl onboarding-glow-pulse" />
        <div className="pointer-events-none absolute -bottom-24 -left-20 h-56 w-56 rounded-full bg-[#10B981]/[0.07] blur-3xl" />

        {/* Top bar */}
        <div className="relative flex items-center justify-between px-5 pt-5">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#00FF88]/25 bg-[#00FF88]/10 px-2.5 py-1 text-[9px] font-bold uppercase tracking-[0.16em] text-[#00FF88]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#00FF88] shadow-[0_0_6px_#00FF88]" />
              {t('RYZ Auth - Quick tour {step}/{total}', { step: step + 1, total: SLIDES.length })}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close onboarding"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-neutral-500 transition-all hover:border-white/15 hover:bg-white/[0.06] hover:text-white active:scale-90 cursor-pointer"
          >
            <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Logo + step progress line */}
        <div className="relative px-6 pt-4">
          <div className="flex items-center gap-4">
            <div className="onboarding-logo-float flex h-[68px] w-[68px] shrink-0 items-center justify-center rounded-[22px] border border-[#00FF88]/25 bg-[#050806] p-2.5 shadow-[0_0_34px_rgba(0,255,136,0.18)]">
              <img
                src="/logo.png"
                alt="RYZ Auth logo"
                className="h-full w-full object-contain drop-shadow-[0_0_14px_rgba(0,255,136,0.45)]"
              />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-neutral-500">
                RYZ AUTH
              </p>
              <h2
                id="onboarding-title"
                className="mt-0.5 text-[19px] font-bold leading-snug tracking-tight text-white"
              >
                {t(slide.title)}
              </h2>
            </div>
          </div>

          {/* Step progress segments */}
          <div className="mt-4 flex items-center gap-1.5">
            {SLIDES.map((_, index) => (
              <button
                key={index}
                type="button"
                aria-label={`Step ${index + 1}`}
                onClick={() => {
                  if (index !== step) {
                    setDirection(index > step ? 'next' : 'prev');
                    setStep(index);
                  }
                }}
                className="group relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08] cursor-pointer"
              >
                <span
                  className={`absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#00FF88] to-[#10E07A] transition-all duration-500 ease-out ${
                    index < step
                      ? 'w-full opacity-70'
                      : index === step
                      ? 'w-full opacity-100 shadow-[0_0_10px_rgba(0,255,136,0.45)]'
                      : 'w-0 opacity-0'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>

        {/* Animated step content */}
        <div key={`${step}-${direction}`} className={`relative px-6 pb-5 pt-4 ${direction === 'next' ? 'onboarding-step-next' : 'onboarding-step-prev'}`}>
          {isLast ? (
            <div className="space-y-2.5">
              {SLIDES.slice(0, 3).map((s) => (
                <div key={s.title} className="flex items-center gap-2.5 text-[11px] text-neutral-300">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#00FF88]/30 bg-[#00FF88]/10 text-[#00FF88]">
                    <FontAwesomeIcon icon={faCheck} className="h-2.5 w-2.5" />
                  </span>
                  <span>{t(s.title)}</span>
                </div>
              ))}
              <p className="pt-1 text-xs leading-relaxed text-neutral-400">{t(slide.body)}</p>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-neutral-400">{t(slide.body)}</p>
          )}
        </div>

        {/* Footer actions */}
        <div className="relative flex items-center justify-between gap-2 border-t border-white/[0.06] bg-[#020403]/60 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl px-3 text-xs font-semibold text-neutral-500 transition-colors hover:text-white active:scale-95 cursor-pointer"
          >
            {t('Skip')}
          </button>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={goBack}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-[#050806] px-3.5 text-xs font-semibold text-neutral-300 transition-all hover:border-white/20 hover:bg-[#070D09] hover:text-white active:scale-95 cursor-pointer"
              >
                <FontAwesomeIcon icon={faArrowLeft} className="h-3 w-3" />
                {t('Back')}
              </button>
            )}
            <button
              type="button"
              onClick={goNext}
              className="onboarding-cta group inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-[#00FF88] to-[#10E07A] px-4 text-xs font-bold text-black shadow-[0_8px_28px_rgba(0,255,136,0.25)] transition-all hover:from-[#22FF98] hover:to-[#22E88A] hover:shadow-[0_10px_34px_rgba(0,255,136,0.38)] active:scale-95 cursor-pointer"
            >
              <span>{isLast ? t('Start using RYZ') : t('Next')}</span>
              <FontAwesomeIcon
                icon={faArrowRight}
                className="h-3 w-3 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
