import React, { useState, useEffect, useRef, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  getRememberLabel,
  getBiometricUnlockLabel,
  getBiometricErrorMessage,
  isMobile,
  isWindows,
} from '../utils/platform';
import type { UserProfile } from '../types';
import {
  faKey,
  faFingerprint,
  faArrowRight,
  faCircleExclamation,
  faArrowsRotate,
  faEye,
  faEyeSlash,
  faUser,
  faEnvelope,
  faShieldHalved,
  faCloud,
  faTrash,
} from '@fortawesome/free-solid-svg-icons';
import { ConfirmModal } from './ConfirmModal';
import { useI18n } from '../i18n';

export interface AuthModalProps {
  onLogin: (identifier: string, pass: string, rememberMe: boolean) => Promise<void>;
  onRegister: (username: string, email: string, pass: string, rememberMe: boolean) => Promise<void>;
  onLocalUnlock: (pass: string, rememberMe: boolean) => Promise<void>;
  onLocalSetup: (pass: string, rememberMe: boolean) => Promise<void>;
  onUnlockWindowsHello: () => Promise<void>;
  onUnlockAndroidBiometric?: () => Promise<void>;
  onResetVault: () => Promise<void>;
  initialMode?: 'local-unlock' | 'local-setup' | 'cloud-login' | 'cloud-register';
  vaultExists?: boolean;
  syncConfigured?: boolean;
  linkedUser?: UserProfile | null;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  onLogin,
  onRegister,
  onLocalUnlock,
  onLocalSetup,
  onUnlockWindowsHello,
  onUnlockAndroidBiometric,
  onResetVault,
  initialMode = 'local-unlock',
  vaultExists = true,
  syncConfigured = false,
  linkedUser = null,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<'local-unlock' | 'local-setup' | 'cloud-login' | 'cloud-register'>(initialMode);

  // Keep the internal mode in sync when App changes initialMode after status checks.
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // With no vault on disk, the Local tab must always offer setup, never unlock.
  useEffect(() => {
    if (!vaultExists && (mode === 'local-unlock' || mode === 'local-setup')) {
      setMode('local-setup');
    }
  }, [vaultExists, mode]);

  // Reset lockout/error state when switching between local and cloud auth.
  useEffect(() => {
    setFailedAttempts(0);
    setLockoutSeconds(0);
    setError(null);
    lastSubmitTimeRef.current = 0;
  }, [mode]);
  const isLinkedVault = !!linkedUser?.id;

  // Local Vault fields
  const [localPassword, setLocalPassword] = useState('');
  const [localConfirmPassword, setLocalConfirmPassword] = useState('');

  // Cloud fields
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  // Debounced values (300ms) for validation
  const [debouncedUsername, setDebouncedUsername] = useState('');
  const [debouncedEmail, setDebouncedEmail] = useState('');
  const [debouncedPassword, setDebouncedPassword] = useState('');

  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showConfirmReset, setShowConfirmReset] = useState(false);
  const [androidBiometricAvailable, setAndroidBiometricAvailable] = useState(false);

  // Rate limiting & lockout state
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const lastSubmitTimeRef = useRef<number>(0);
  const wasLockedOutRef = useRef(false);

  useEffect(() => {
    if (isMobile()) {
      invoke<boolean>('android_biometric_available')
        .then((available) => setAndroidBiometricAvailable(!!available))
        .catch(() => setAndroidBiometricAvailable(false));
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedUsername(regUsername.trim());
      setDebouncedEmail(regEmail.trim());
      setDebouncedPassword(mode === 'local-setup' ? localPassword : regPassword);
    }, 300);
    return () => clearTimeout(t);
  }, [regUsername, regEmail, regPassword, localPassword, mode]);

  useEffect(() => {
    if (mode === 'cloud-login' && linkedUser?.email) {
      setIdentifier((prev) => prev || linkedUser.email);
    }
  }, [mode, linkedUser]);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setTimeout(() => {
      setLockoutSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearTimeout(timer);
  }, [lockoutSeconds]);

  useEffect(() => {
    if (lockoutSeconds === 0 && wasLockedOutRef.current) {
      wasLockedOutRef.current = false;
      setError(null);
    }
  }, [lockoutSeconds]);

  const passwordAudit = useMemo(() => {
    const pwd = debouncedPassword;
    const hasMinLen = pwd.length >= 8;
    const hasUpperLower = /[a-z]/.test(pwd) && /[A-Z]/.test(pwd);
    const hasNumber = /\d/.test(pwd);
    const hasSymbol = /[^A-Za-z0-9]/.test(pwd);
    const score = [hasMinLen, hasUpperLower, hasNumber, hasSymbol].filter(Boolean).length;
    const labels = ['Too Weak', 'Weak', 'Fair', 'Good', 'Strong'];
    const colors = [
      'bg-red-500',
      'bg-red-500',
      'bg-amber-400',
      'bg-emerald-400',
      'bg-[#00FF88]',
    ];
    return {
      hasMinLen,
      hasUpperLower,
      hasNumber,
      hasSymbol,
      score,
      label: pwd.length === 0 ? 'Enter Password' : labels[score],
      color: colors[score],
    };
  }, [debouncedPassword]);

  const usernameValidationMsg = useMemo(() => {
    if (!debouncedUsername) return null;
    if (debouncedUsername.length < 3) return 'Username must be at least 3 characters';
    if (debouncedUsername.length > 32) return 'Username max 32 characters';
    if (!/^[a-zA-Z0-9_.-]+$/.test(debouncedUsername)) {
      return 'Only letters, numbers, ".", "_", and "-" allowed';
    }
    return null;
  }, [debouncedUsername]);

  const emailValidationMsg = useMemo(() => {
    if (!debouncedEmail) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(debouncedEmail)) {
      return 'Enter a valid email address';
    }
    return null;
  }, [debouncedEmail]);

  const checkSubmissionGuard = (): boolean => {
    const now = Date.now();
    if (now - lastSubmitTimeRef.current < 800) {
      setError('Please wait a moment before clicking again.');
      return false;
    }
    lastSubmitTimeRef.current = now;
    return true;
  };

  const handleAuthError = (err: any, fallback: string) => {
    const msg = err?.toString() || fallback;
    const cleanMsg = msg.replace(/^Error:\s*/i, '');
    setError(cleanMsg);

    const lockMatch = cleanMsg.match(/lockout\s*active.*?wait\s*(\d+)\s*s/i) || cleanMsg.match(/try again in\s*(\d+)\s*s/i);
    if (lockMatch && lockMatch[1]) {
      wasLockedOutRef.current = true;
      setLockoutSeconds(parseInt(lockMatch[1], 10));
      return;
    }

    // Only credential failures should count toward the local lockout. Network,
    // configuration, and email-confirmation messages must not lock the user out.
    const isCredentialError =
      /invalid|incorrect|credential|master password/i.test(cleanMsg) &&
      !/network|connect|timed out|confirm|not configured|too many|rate limit|already exists/i.test(cleanMsg);
    if (!isCredentialError) return;

    setFailedAttempts((prev) => {
      const next = prev + 1;
      if (next >= 5) {
        const lockTime = Math.min(30 * Math.pow(2, next - 5), 300);
        wasLockedOutRef.current = true;
        setLockoutSeconds(lockTime);
      }
      return next;
    });
  };

  // Local Unlock Submit
  const handleLocalUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkSubmissionGuard()) return;
    if (!localPassword) {
      setError('Please enter your master password');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await onLocalUnlock(localPassword, rememberMe);
      setFailedAttempts(0);
    } catch (err: any) {
      handleAuthError(err, 'Invalid master password. Vault remains securely locked.');
    } finally {
      setLoading(false);
    }
  };

  // Local Setup Submit
  const handleLocalSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkSubmissionGuard()) return;
    if (localPassword.length < 8) {
      setError('Master password must be at least 8 characters long');
      return;
    }
    if (localPassword !== localConfirmPassword) {
      setError('Passwords do not match');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await onLocalSetup(localPassword, rememberMe);
      setFailedAttempts(0);
    } catch (err: any) {
      handleAuthError(err, 'Failed to initialize local vault');
    } finally {
      setLoading(false);
    }
  };

  // Cloud Login Submit
  const handleCloudLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkSubmissionGuard()) return;
    const cleanId = identifier.trim();
    if (!cleanId || !loginPassword) {
      setError('Please enter both your identifier and password');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await onLogin(cleanId, loginPassword, rememberMe);
      setFailedAttempts(0);
    } catch (err: any) {
      handleAuthError(err, 'Sync sign-in failed. Check your network or credentials.');
    } finally {
      setLoading(false);
    }
  };

  // Cloud Register Submit
  const handleCloudRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLinkedVault) {
      setError('This device is already linked to a sync account. Sign in instead, or reset the local vault first.');
      return;
    }
    if (!checkSubmissionGuard()) return;
    const cleanUser = regUsername.trim();
    const cleanMail = regEmail.trim();

    if (!cleanUser || !cleanMail || !regPassword) {
      setError('All fields are required to register');
      return;
    }
    if (cleanUser.length < 3 || cleanUser.length > 32 || !/^[a-zA-Z0-9_.-]+$/.test(cleanUser)) {
      setError('Username must be 3-32 characters (letters, numbers, ., _, -)');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanMail)) {
      setError('Invalid email address format');
      return;
    }
    if (regPassword.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setError(null);
    setLoading(true);
    try {
      await onRegister(cleanUser, cleanMail, regPassword, rememberMe);
      setFailedAttempts(0);
    } catch (err: any) {
      handleAuthError(err, 'Registration failed. Check network or choose a different username/email.');
    } finally {
      setLoading(false);
    }
  };

  const handleAndroidBiometric = async () => {
    if (lockoutSeconds > 0 || !onUnlockAndroidBiometric) return;
    setError(null);
    setLoading(true);
    try {
      await onUnlockAndroidBiometric();
      setFailedAttempts(0);
    } catch (err: any) {
      handleAuthError(err, getBiometricErrorMessage());
    } finally {
      setLoading(false);
    }
  };

  const handleHello = async () => {
    if (lockoutSeconds > 0) return;
    setError(null);
    setLoading(true);
    try {
      await onUnlockWindowsHello();
    } catch (err: any) {
      handleAuthError(err, getBiometricErrorMessage());
    } finally {
      setLoading(false);
    }
  };

  const isLocal = mode === 'local-unlock' || mode === 'local-setup';

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-4 relative overflow-y-auto">
      {/* Background radial aesthetic glow */}
      <div className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden">
        <div className="w-[450px] h-[450px] bg-[#00FF88]/[0.05] rounded-full blur-[110px] animate-pulse"></div>
      </div>

      <div
        className={`w-full max-w-sm my-auto flex flex-col items-center text-center space-y-4 bg-[#030504] relative z-10 ${
          isMobile()
            ? 'border-0 rounded-none shadow-none p-2'
            : 'border border-[#00FF88]/20 rounded-2xl p-6 shadow-[0_0_60px_rgba(0,255,136,0.12)]'
        }`}
      >
        {/* Brand Icon */}
        <img
          src="/logo.png"
          alt="RYZ Auth"
          className="w-14 h-14 object-contain filter drop-shadow-[0_0_18px_rgba(0,255,136,0.55)]"
        />

        <div>
          <h2 className="text-base font-bold text-white tracking-wider uppercase">
            {isLocal
              ? mode === 'local-unlock'
                ? t('Unlock Local Vault')
                : t('Create Local Vault')
              : mode === 'cloud-login'
              ? t('Sync Account Sign In')
              : t('Create Sync Account')}
          </h2>
          <div className="flex items-center justify-center space-x-1.5 mt-1 text-[11px] text-neutral-400">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00FF88] shadow-[0_0_6px_#00FF88]" />
            <span>
              {isLocal
                ? '100% Offline · Local XChaCha20-Poly1305 Vault'
                : 'Zero-Knowledge Encrypted Sync'}
            </span>
          </div>
        </div>

        {/* Mode Selector Pill: Local (Offline) vs Cloud */}
        <div className="relative w-full h-10 bg-white/5 border border-white/10 rounded-xl flex p-1 box-border">
          <div
            className="absolute top-1 bottom-1 rounded-lg bg-[#00FF88] shadow-[0_2px_12px_rgba(0,255,136,0.35)] transition-all duration-300 ease-out pointer-events-none z-0"
            style={{
              width: 'calc(50% - 2px)',
              left: isLocal ? '2px' : 'calc(50%)',
            }}
          />

          <button
            type="button"
            onClick={() => {
              setMode(vaultExists ? 'local-unlock' : 'local-setup');
              setError(null);
            }}
            className="relative flex-1 flex items-center justify-center space-x-1.5 z-10 focus:outline-none cursor-pointer"
          >
            <FontAwesomeIcon icon={faShieldHalved} className={`w-3 h-3 ${isLocal ? 'text-black' : 'text-neutral-400'}`} />
            <span
              className={`relative z-20 text-xs transition-all duration-200 ${
                isLocal ? 'text-black font-bold scale-105' : 'text-neutral-400 font-medium hover:text-white'
              }`}
            >
              {t('Local Vault')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('cloud-login');
              setError(null);
            }}
            className="relative flex-1 flex items-center justify-center space-x-1.5 z-10 focus:outline-none cursor-pointer"
          >
            <FontAwesomeIcon icon={faCloud} className={`w-3 h-3 ${!isLocal ? 'text-black' : 'text-neutral-400'}`} />
            <span
              className={`relative z-20 text-xs transition-all duration-200 ${
                !isLocal ? 'text-black font-bold scale-105' : 'text-neutral-400 font-medium hover:text-white'
              }`}
            >
              {t('Cloud Sync')}
            </span>
          </button>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="w-full flex items-center space-x-2 p-2.5 rounded-xl bg-red-950/40 border border-red-500/30 text-red-300 text-xs text-left animate-in fade-in">
            <FontAwesomeIcon icon={faCircleExclamation} className="w-4 h-4 flex-shrink-0 text-red-400" />
            <span className="break-words">
              {error}
              {failedAttempts >= 3 && lockoutSeconds === 0 && ` (${failedAttempts} failed attempts)`}
            </span>
          </div>
        )}

        {/* ==================== 1. LOCAL UNLOCK MODE ==================== */}
        {mode === 'local-unlock' && (
          <form onSubmit={handleLocalUnlockSubmit} className="w-full space-y-3.5">
            {isMobile() && androidBiometricAvailable && onUnlockAndroidBiometric && (
              <>
                <button
                  type="button"
                  onClick={handleAndroidBiometric}
                  disabled={loading || lockoutSeconds > 0}
                  className="w-full flex items-center justify-center space-x-2 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition-all hover:border-[#00FF88]/40 cursor-pointer active:scale-98 disabled:opacity-40"
                >
                  <FontAwesomeIcon icon={faFingerprint} className="w-4 h-4 text-[#00FF88]" />
                  <span>{t(getBiometricUnlockLabel())}</span>
                </button>
                <div className="flex items-center w-full my-0.5">
                  <div className="flex-1 border-t border-white/10"></div>
                  <span className="px-2 text-[10px] text-neutral-500 font-semibold tracking-wider">{t('OR MASTER PASSWORD')}</span>
                  <div className="flex-1 border-t border-white/10"></div>
                </div>
              </>
            )}
            {isWindows() && (
              <>
                <button
                  type="button"
                  onClick={handleHello}
                  disabled={loading || lockoutSeconds > 0}
                  className="w-full flex items-center justify-center space-x-2 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition-all hover:border-[#00FF88]/40 cursor-pointer active:scale-98 disabled:opacity-40"
                >
                  <FontAwesomeIcon icon={faFingerprint} className="w-4 h-4 text-[#00FF88]" />
                  <span>{t(getBiometricUnlockLabel())}</span>
                </button>

                <div className="flex items-center w-full my-0.5">
                  <div className="flex-1 border-t border-white/10"></div>
                  <span className="px-2 text-[10px] text-neutral-500 font-semibold tracking-wider">{t('OR MASTER PASSWORD')}</span>
                  <div className="flex-1 border-t border-white/10"></div>
                </div>
              </>
            )}

            <div className="relative">
              <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={localPassword}
                  onChange={(e) => setLocalPassword(e.target.value)}
                  onKeyDown={(e) => setCapsLock(e.getModifierState('CapsLock'))}
                  onKeyUp={(e) => setCapsLock(e.getModifierState('CapsLock'))}
                  placeholder={t('Enter master password...')}
                  autoFocus
                  disabled={lockoutSeconds > 0}
                  className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-neutral-500 hover:text-white transition-colors p-1 rounded-md ml-1.5 focus:outline-none cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} className="w-4 h-4" />
                </button>
              </div>
              {capsLock && <p className="text-[10px] text-amber-400 text-left mt-1 pl-1">⚠️ Caps Lock is active</p>}
            </div>

            {/* Remember Me */}
            <div className="flex items-center justify-between px-1 py-1">
              <label className="flex items-center space-x-2.5 cursor-pointer group select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="sr-only"
                />
                <div
                  className={`w-4 h-4 rounded-md border transition-all flex items-center justify-center ${
                    rememberMe
                      ? 'bg-[#00FF88] border-[#00FF88] shadow-[0_0_8px_rgba(0,255,136,0.4)]'
                      : 'bg-[#080D0A] border-white/20 group-hover:border-[#00FF88]/50'
                  }`}
                >
                  {rememberMe && (
                    <svg className="w-2.5 h-2.5 text-black stroke-[3]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </div>
                <span className="text-xs text-neutral-300 group-hover:text-white transition-colors font-medium">
                  {t(getRememberLabel())}
                </span>
              </label>

              <button
                type="button"
                onClick={() => setShowConfirmReset(true)}
                className="text-[11px] text-neutral-500 hover:text-red-400 transition-colors cursor-pointer"
              >
                Reset Vault
              </button>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={loading || lockoutSeconds > 0 || !localPassword}
              className="w-full flex items-center justify-center space-x-2 py-3 rounded-xl bg-[#00FF88] text-black font-bold text-xs hover:bg-[#00E676] active:scale-98 transition-all shadow-[0_0_25px_rgba(0,255,136,0.3)] disabled:opacity-40 cursor-pointer"
            >
              {loading ? (
                <>
                  <FontAwesomeIcon icon={faArrowsRotate} className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('Unlocking Vault...')}</span>
                </>
              ) : lockoutSeconds > 0 ? (
                <span>Locked ({lockoutSeconds}s)</span>
              ) : (
                <>
                  <span>{t('Unlock Local Vault')}</span>
                  <FontAwesomeIcon icon={faArrowRight} className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </form>
        )}

        {/* ==================== 2. LOCAL SETUP MODE ==================== */}
        {mode === 'local-setup' && (
          <form onSubmit={handleLocalSetupSubmit} className="w-full space-y-3.5">
            <p className="text-xs text-neutral-400 text-left">
              Set a master password to encrypt your accounts locally using XChaCha20-Poly1305. No sync account required.
            </p>

            <div className="relative">
              <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={localPassword}
                  onChange={(e) => setLocalPassword(e.target.value)}
                  placeholder={t('Create master password (min 8 chars)...')}
                  autoFocus
                  className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="text-neutral-500 hover:text-white transition-colors p-1 rounded-md ml-1.5 focus:outline-none cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Password Strength Meter */}
            {localPassword && (
              <div className="space-y-1.5 text-left">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-neutral-400 font-medium">{t('Strength:')}</span>
                  <span className="text-[#00FF88] font-bold">{passwordAudit.label}</span>
                </div>
                <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden flex space-x-1">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`h-full flex-1 rounded-full transition-all duration-300 ${
                        passwordAudit.score >= step ? passwordAudit.color : 'bg-transparent'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
              <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                value={localConfirmPassword}
                onChange={(e) => setLocalConfirmPassword(e.target.value)}
                placeholder={t('Confirm master password...')}
                className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
              />
            </div>

            <div className="flex items-center justify-between px-1 py-1">
              <label className="flex items-center space-x-2.5 cursor-pointer group select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="sr-only"
                />
                <div
                  className={`w-4 h-4 rounded-md border transition-all flex items-center justify-center ${
                    rememberMe
                      ? 'bg-[#00FF88] border-[#00FF88] shadow-[0_0_8px_rgba(0,255,136,0.4)]'
                      : 'bg-[#080D0A] border-white/20 group-hover:border-[#00FF88]/50'
                  }`}
                >
                  {rememberMe && (
                    <svg className="w-2.5 h-2.5 text-black stroke-[3]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </div>
                <span className="text-xs text-neutral-300 group-hover:text-white transition-colors font-medium">
                  {t(getRememberLabel())}
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={loading || localPassword.length < 8 || localPassword !== localConfirmPassword}
              className="w-full flex items-center justify-center space-x-2 py-3 rounded-xl bg-[#00FF88] text-black font-bold text-xs hover:bg-[#00E676] active:scale-98 transition-all shadow-[0_0_25px_rgba(0,255,136,0.3)] disabled:opacity-40 cursor-pointer"
            >
              {loading ? (
                <>
                  <FontAwesomeIcon icon={faArrowsRotate} className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('Creating Vault...')}</span>
                </>
              ) : (
                <>
                  <span>{t('Create Encrypted Vault')}</span>
                  <FontAwesomeIcon icon={faArrowRight} className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </form>
        )}

        {/* ==================== 3. CLOUD SYNC SECTION ==================== */}
        {!isLocal && (
          <div className="w-full space-y-3.5">
            {!syncConfigured && (
              <div className="w-full p-3 rounded-2xl bg-amber-950/20 border border-amber-500/25 text-left">
                <p className="text-[11px] text-amber-200 leading-relaxed">
                  Encrypted sync is not configured in this build. You can keep using the local vault, or see{' '}
                  <span className="font-mono">docs/SYNC_SETUP.md</span> to connect a sync backend.
                </p>
              </div>
            )}

            <div className="w-full space-y-3.5">
                {/* Sub-toggle: Sign In vs Create Account */}
                <div className="w-full flex items-center justify-center space-x-1 bg-white/5 p-1 rounded-xl border border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('cloud-login');
                      setError(null);
                    }}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                      mode === 'cloud-login'
                        ? 'bg-[#00FF88] text-black shadow-[0_0_12px_rgba(0,255,136,0.3)]'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('cloud-register');
                      setError(null);
                    }}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                      mode === 'cloud-register'
                        ? 'bg-[#00FF88] text-black shadow-[0_0_12px_rgba(0,255,136,0.3)]'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <p className="text-[10px] text-neutral-500 text-left px-1 leading-relaxed">
                  Your master password never leaves this device. It derives the vault key and a one-way sync credential.
                  If this device already has a local vault, use that vault's master password to link it.
                </p>

                {/* ==================== CLOUD LOGIN ==================== */}
                {mode === 'cloud-login' && (
                  <form onSubmit={handleCloudLoginSubmit} className="w-full space-y-3">
                    <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                      <FontAwesomeIcon icon={faUser} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                      <input
                        type="email"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder={t('Email address...')}
                        autoFocus
                        disabled={lockoutSeconds > 0}
                        className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider disabled:opacity-50"
                      />
                    </div>

                    <div className="relative">
                      <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                        <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          placeholder={t('Password...')}
                          disabled={lockoutSeconds > 0}
                          className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider disabled:opacity-50"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="text-neutral-500 hover:text-white transition-colors p-1 rounded-md ml-1.5 focus:outline-none cursor-pointer"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          <FontAwesomeIcon icon={showPassword ? faEyeSlash : faEye} className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between px-1 py-1">
                      <label className="flex items-center space-x-2.5 cursor-pointer group select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="sr-only"
                        />
                        <div
                          className={`w-4 h-4 rounded-md border transition-all flex items-center justify-center ${
                            rememberMe
                              ? 'bg-[#00FF88] border-[#00FF88] shadow-[0_0_8px_rgba(0,255,136,0.4)]'
                              : 'bg-[#080D0A] border-white/20 group-hover:border-[#00FF88]/50'
                          }`}
                        >
                          {rememberMe && (
                            <svg className="w-2.5 h-2.5 text-black stroke-[3]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <span className="text-xs text-neutral-300 group-hover:text-white transition-colors font-medium">
                          {t(getRememberLabel())}
                        </span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={loading || lockoutSeconds > 0 || !syncConfigured || !identifier || !loginPassword}
                      className="w-full flex items-center justify-center space-x-2 py-3 rounded-xl bg-[#00FF88] text-black font-bold text-xs hover:bg-[#00E676] active:scale-98 transition-all shadow-[0_0_25px_rgba(0,255,136,0.3)] disabled:opacity-40 cursor-pointer"
                    >
                      {loading ? (
                        <>
                          <FontAwesomeIcon icon={faArrowsRotate} className="w-3.5 h-3.5 animate-spin" />
                          <span>{t('Signing In...')}</span>
                        </>
                      ) : (
                        <>
                          <span>{t('Sign In & Sync Vault')}</span>
                          <FontAwesomeIcon icon={faArrowRight} className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </form>
                )}

                {/* ==================== CLOUD REGISTER ==================== */}
                {mode === 'cloud-register' && isLinkedVault && (
                  <div className="w-full space-y-3 text-left">
                    <div className="rounded-xl border border-amber-500/25 bg-amber-950/20 p-3">
                      <p className="text-xs font-semibold text-amber-200">
                        This device is already linked to a sync account
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-amber-100/70">
                        {linkedUser?.email || linkedUser?.username} is already connected to this local vault.
                        Sign in with that account to resume sync. To use a different sync account, export a local
                        backup and reset the vault first.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setMode('cloud-login');
                      }}
                      className="w-full flex items-center justify-center space-x-2 py-3 rounded-xl bg-[#00FF88] text-black font-bold text-xs hover:bg-[#00E676] active:scale-98 transition-all shadow-[0_0_25px_rgba(0,255,136,0.3)] cursor-pointer"
                    >
                      <span>{t('Go to Sign In')}</span>
                      <FontAwesomeIcon icon={faArrowRight} className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setShowConfirmReset(true);
                      }}
                      className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-red-500/10 border border-white/10 hover:border-red-500/30 text-xs font-semibold text-neutral-300 hover:text-red-300 transition-colors cursor-pointer"
                    >
                      Reset Local Vault
                    </button>
                  </div>
                )}

                {mode === 'cloud-register' && !isLinkedVault && (
                  <form onSubmit={handleCloudRegisterSubmit} className="w-full space-y-3">
                    <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                      <FontAwesomeIcon icon={faUser} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                      <input
                        type="text"
                        value={regUsername}
                        onChange={(e) => setRegUsername(e.target.value)}
                        placeholder={t('Choose username...')}
                        autoFocus
                        className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                      />
                    </div>
                    {usernameValidationMsg && (
                      <p className="text-[11px] text-amber-400 text-left pl-1">{usernameValidationMsg}</p>
                    )}

                    <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                      <FontAwesomeIcon icon={faEnvelope} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                      <input
                        type="email"
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder={t('Enter email address...')}
                        className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                      />
                    </div>
                    {emailValidationMsg && (
                      <p className="text-[11px] text-amber-400 text-left pl-1">{emailValidationMsg}</p>
                    )}

                    <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                      <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder={t('Password (min 8 chars)...')}
                        className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                      />
                    </div>

                    {/* Password Strength Meter */}
                    {regPassword && (
                      <div className="space-y-1 text-left">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-neutral-400 font-medium">{t('Strength:')}</span>
                          <span className="text-[#00FF88] font-bold">{passwordAudit.label}</span>
                        </div>
                        <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden flex space-x-1">
                          {[1, 2, 3, 4].map((step) => (
                            <div
                              key={step}
                              className={`h-full flex-1 rounded-full transition-all duration-300 ${
                                passwordAudit.score >= step ? passwordAudit.color : 'bg-transparent'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="group flex items-center h-[46px] bg-[#050806] border border-white/10 rounded-xl px-3.5 focus-within:border-[#00FF88] focus-within:ring-2 focus-within:ring-[#00FF88]/20 focus-within:shadow-[0_0_20px_rgba(0,255,136,0.18)] transition-all">
                      <FontAwesomeIcon icon={faKey} className="w-4 h-4 text-neutral-500 group-focus-within:text-[#00FF88] transition-colors shrink-0 mr-2.5" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        placeholder={t('Confirm password...')}
                        className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none tracking-wider"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading || !syncConfigured || !regUsername || !regEmail || !regPassword || regPassword !== regConfirmPassword}
                      className="w-full flex items-center justify-center space-x-2 py-3 rounded-xl bg-[#00FF88] text-black font-bold text-xs hover:bg-[#00E676] active:scale-98 transition-all shadow-[0_0_25px_rgba(0,255,136,0.3)] disabled:opacity-40 cursor-pointer"
                    >
                      {loading ? (
                        <>
                          <FontAwesomeIcon icon={faArrowsRotate} className="w-3.5 h-3.5 animate-spin" />
                          <span>{t('Creating Account...')}</span>
                        </>
                      ) : (
                        <>
                          <span>{t('Create Sync Account ')}</span>
                          <FontAwesomeIcon icon={faArrowRight} className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </form>
                )}
              </div>
          </div>
        )}

        {/* Reset Confirmation Modal */}
        <ConfirmModal
          open={showConfirmReset}
          tone="danger"
          icon={faTrash}
          title="Reset local vault?"
          description="This securely shreds the encrypted vault stored on this device and signs out of sync. Export a backup first if you may need these accounts again."
          confirmLabel="Reset Vault"
          onCancel={() => setShowConfirmReset(false)}
          onConfirm={async () => {
            await onResetVault();
            setShowConfirmReset(false);
            setMode('local-setup');
          }}
        >
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] p-3">
            <span className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.55)]" />
            <p className="text-[11px] leading-relaxed text-amber-100/70">
              Accounts in the local vault will be permanently removed from this device. Cloud sync data is not deleted by this action.
            </p>
          </div>
        </ConfirmModal>
      </div>
    </div>
  );
};
