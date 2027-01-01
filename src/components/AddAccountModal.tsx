import React, { useState, useRef, useEffect, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faXmark,
  faQrcode,
  faKey,
  faUpload,
  faCamera,
  faCameraRotate,
  faStop,
  faCircleCheck,
  faCircleExclamation,
  faTag,
  faUser,
  faEye,
  faEyeSlash,
  faTriangleExclamation,
} from '@fortawesome/free-solid-svg-icons';
import jsQR from 'jsqr';
import { ServicePresetPicker } from './ServicePresetPicker';
import { CustomDropdown } from './CustomDropdown';
import { DEFAULT_GROUPS } from '../types';
import { isMobile } from '../utils/platform';
import { validateBase32Secret } from '../utils/security';
import { useI18n } from '../i18n';

function dedupeGroups(groups: readonly string[]): string[] {
  const byLower = new Map<string, string>();
  for (const group of groups) {
    const trimmed = group.trim();
    if (trimmed && !byLower.has(trimmed.toLowerCase())) byLower.set(trimmed.toLowerCase(), trimmed);
  }
  return Array.from(byLower.values());
}

const MAX_QR_FILE_BYTES = 10 * 1024 * 1024;
const MAX_QR_IMAGE_DIMENSION = 1024;

interface AddAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableGroups?: string[];
  defaultGroup?: string | null;
  onAddAccount: (payload: {
    issuer: string;
    label: string;
    secret: string;
    algorithm: 'SHA1' | 'SHA256' | 'SHA512';
    digits: number;
    period: number;
    is_steam?: boolean;
    group?: string | null;
  }) => Promise<void>;
  onAccountsImported?: () => Promise<void>;
}

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  isOpen,
  onClose,
  availableGroups = [],
  defaultGroup = null,
  onAddAccount,
  onAccountsImported,
}) => {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'qr' | 'manual'>('manual');
  const [issuer, setIssuer] = useState('');
  const [label, setLabel] = useState('');
  const [secret, setSecret] = useState('');
  const [algorithm, setAlgorithm] = useState<'SHA1' | 'SHA256' | 'SHA512'>('SHA1');
  const [digits, setDigits] = useState<number>(6);
  const [period, setPeriod] = useState<number>(30);
  const [isSteam, setIsSteam] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<string>(defaultGroup || '');
  const [isAddingNewGroup, setIsAddingNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanRafRef = useRef<number | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const cameraGenRef = useRef(0);
  const importCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearImportCloseTimer = () => {
    if (importCloseTimerRef.current) {
      clearTimeout(importCloseTimerRef.current);
      importCloseTimerRef.current = null;
    }
  };

  const stopCamera = useCallback(() => {
    cameraGenRef.current += 1;
    if (scanRafRef.current !== null) {
      cancelAnimationFrame(scanRafRef.current);
      scanRafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    if (isOpen) {
      // Reset every field on open so stale secrets/success banners never reappear.
      setActiveTab('manual');
      setIssuer('');
      setLabel('');
      setSecret('');
      setAlgorithm('SHA1');
      setDigits(6);
      setPeriod(30);
      setIsSteam(false);
      setSelectedGroup(defaultGroup || '');
      setIsAddingNewGroup(false);
      setNewGroupName('');
      setShowSecret(false);
      setError(null);
      setSuccessMsg(null);
      setLoading(false);
    } else {
      clearImportCloseTimer();
      stopCamera();
      setIssuer('');
      setLabel('');
      setSecret('');
      setError(null);
      setSuccessMsg(null);
      setShowSecret(false);
      setLoading(false);
    }
  }, [isOpen, defaultGroup, stopCamera]);

  // Close on Escape and keep keyboard focus inside the dialog.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab' && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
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
    if (activeTab !== 'qr') {
      stopCamera();
    }
  }, [activeTab, stopCamera]);

  useEffect(() => {
    return () => {
      clearImportCloseTimer();
      stopCamera();
    };
  }, [stopCamera]);

  if (!isOpen) return null;

  // Parses otpauth://totp/ or otpauth-migration:// format
  const parseOtpUri = async (uri: string) => {
    try {
      const trimmed = uri.trim();
      // Handle Google Authenticator multi-account migration QR only by its scheme.
      if (trimmed.startsWith('otpauth-migration:')) {
        setLoading(true);
        setError(null);
        const importedCount = await invoke<number>('import_google_migration_url', {
          payload: { url: trimmed }
        });
        setSuccessMsg(`Imported ${importedCount} accounts from Google Authenticator!`);
        if (onAccountsImported) {
          await onAccountsImported();
        }
        clearImportCloseTimer();
        importCloseTimerRef.current = setTimeout(() => {
          importCloseTimerRef.current = null;
          onClose();
        }, 1200);
        return;
      }

      const url = new URL(trimmed);
      if (url.protocol !== 'otpauth:') throw new Error('Not an otpauth URL');

      const pathname = decodeURIComponent(url.pathname.replace(/^\/\//, ''));
      let extractedIssuer = '';
      let extractedLabel = pathname;

      const colonIndex = pathname.indexOf(':');
      if (colonIndex > 0) {
        extractedIssuer = pathname.slice(0, colonIndex).trim();
        extractedLabel = pathname.slice(colonIndex + 1).trim();
      }

      const params = url.searchParams;
      const parsedSecret = params.get('secret');
      if (!parsedSecret) throw new Error('Missing secret in URI');

      const queryIssuer = params.get('issuer');
      if (queryIssuer) extractedIssuer = queryIssuer;

      const parsedAlgorithm = (params.get('algorithm') || 'SHA1').toUpperCase();
      let parsedDigits = parseInt(params.get('digits') || '6', 10);
      const parsedPeriod = parseInt(params.get('period') || '30', 10);
      const steamType = (params.get('type') || '').toLowerCase().includes('steam');
      const looksSteam = extractedIssuer.toLowerCase().includes('steam') || extractedLabel.toLowerCase().includes('steam') || steamType;
      const steam = looksSteam || parsedDigits === 5;
      if (steam) {
        parsedDigits = 5;
      } else if (!Number.isInteger(parsedDigits) || ![6, 8].includes(parsedDigits)) {
        throw new Error('Unsupported digits value in URI (expected 6 or 8)');
      }
      if (!Number.isInteger(parsedPeriod) || parsedPeriod < 1 || parsedPeriod > 3600) {
        throw new Error('Unsupported period value in URI');
      }
      const algorithmValue = ['SHA1', 'SHA256', 'SHA512'].includes(parsedAlgorithm)
        ? (parsedAlgorithm as 'SHA1' | 'SHA256' | 'SHA512')
        : 'SHA1';

      setIssuer(extractedIssuer);
      setLabel(extractedLabel);
      setSecret(parsedSecret);
      setAlgorithm(algorithmValue);
      setDigits(parsedDigits);
      setPeriod(parsedPeriod);
      setIsSteam(steam);
      setActiveTab('manual');
      setError(null);
    } catch (err: any) {
      setError('Invalid OTP QR code or URI format: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const startCamera = async (modeOverride?: 'environment' | 'user', deviceIdOverride?: string) => {
    setError(null);
    stopCamera();
    const requestGeneration = ++cameraGenRef.current;
    setCameraStarting(true);

    const targetMode = modeOverride || facingMode;
    const targetDeviceId = deviceIdOverride !== undefined ? deviceIdOverride : selectedDeviceId;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraStarting(false);
      // Fallback to native OS camera file capture if WebRTC getUserMedia is unavailable
      if (cameraCaptureInputRef.current) {
        cameraCaptureInputRef.current.click();
      } else {
        setError('Camera API is not supported in this environment. Please upload a QR image.');
      }
      return;
    }

    try {
      let stream: MediaStream;
      try {
        const videoConstraints: MediaTrackConstraints = targetDeviceId
          ? { deviceId: { exact: targetDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: targetMode }, width: { ideal: 1280 }, height: { ideal: 720 } };
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      } catch {
        // Fallback to any available video camera (e.g. desktop webcam without facingMode support)
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      // The modal may have closed or the tab changed while permission was pending.
      if (requestGeneration !== cameraGenRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setIsCameraActive(true);
      setCameraStarting(false);

      // Enumerate available video input devices (useful on Windows/macOS/Linux/Phones with multiple cameras)
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === 'videoinput');
        setVideoDevices(cams);
        const activeTrack = stream.getVideoTracks()[0];
        const settings = activeTrack?.getSettings();
        if (settings?.deviceId) {
          setSelectedDeviceId(settings.deviceId);
        }
      } catch {
        // Ignore device enumeration errors
      }

      // Attach stream to video element and start scanning frames
      requestAnimationFrame(() => {
        if (requestGeneration !== cameraGenRef.current) return;
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.setAttribute('playsinline', 'true');
          videoRef.current.play().catch(() => {});

          const scanFrame = () => {
            const video = videoRef.current;
            if (!video || !streamRef.current) return;

            if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
              if (!scanCanvasRef.current) {
                scanCanvasRef.current = document.createElement('canvas');
              }
              const canvas = scanCanvasRef.current;
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(imageData.data, imageData.width, imageData.height, {
                  inversionAttempts: 'attemptBoth',
                });
                if (code && code.data) {
                  stopCamera();
                  parseOtpUri(code.data);
                  return;
                }
              }
            }
            scanRafRef.current = requestAnimationFrame(scanFrame);
          };

          scanRafRef.current = requestAnimationFrame(scanFrame);
        }
      });
    } catch (err: any) {
      if (requestGeneration !== cameraGenRef.current) return;
      setCameraStarting(false);
      setIsCameraActive(false);
      if (isMobile() && cameraCaptureInputRef.current) {
        // Fallback to native OS camera intent on mobile if WebView camera stream is blocked
        cameraCaptureInputRef.current.click();
      } else {
        setError(
          'Unable to access camera (' +
            (err?.message || 'Permission denied or no camera found') +
            '). You can also capture or upload a QR image below.'
        );
      }
    }
  };

  const handleSwitchCamera = () => {
    if (videoDevices.length > 1) {
      const currentIdx = videoDevices.findIndex((d) => d.deviceId === selectedDeviceId);
      const nextDevice = videoDevices[(currentIdx + 1) % videoDevices.length];
      if (nextDevice?.deviceId) {
        setSelectedDeviceId(nextDevice.deviceId);
        startCamera(facingMode, nextDevice.deviceId);
        return;
      }
    }
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    setSelectedDeviceId('');
    startCamera(nextMode, '');
  };

  const decodeQrFile = (file: File): Promise<string | null> =>
    new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) {
        reject(new Error('not an image file'));
        return;
      }
      if (file.size > MAX_QR_FILE_BYTES) {
        reject(new Error('image is larger than 10 MB'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('file could not be read'));
      reader.onload = (event) => {
        const img = new Image();
        img.onerror = () => reject(new Error('not a valid image'));
        img.onload = () => {
          const scale = Math.min(1, MAX_QR_IMAGE_DIMENSION / Math.max(img.width, img.height));
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('could not decode image'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'attemptBoth',
          });
          resolve(code?.data || null);
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    });

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setError(null);

    if (files.length === 1) {
      setLoading(true);
      try {
        const code = await decodeQrFile(files[0]);
        setLoading(false);
        if (code) {
          await parseOtpUri(code);
        } else {
          setError('No QR code detected in the selected image');
        }
      } catch (err: any) {
        setLoading(false);
        setError('Could not decode image: ' + (err?.message || 'invalid file'));
      }
      return;
    }

    setLoading(true);
    const codes: string[] = [];
    const failures: string[] = [];
    for (const file of files) {
      try {
        const code = await decodeQrFile(file);
        if (code) codes.push(code);
        else failures.push(`${file.name}: no QR detected`);
      } catch (err: any) {
        failures.push(`${file.name}: ${err?.message || 'decode failed'}`);
      }
    }
    if (codes.length === 0) {
      setLoading(false);
      setError('No QR codes detected in the selected images.' + (failures.length ? ' ' + failures.slice(0, 2).join('; ') : ''));
      return;
    }
    try {
      const count = await invoke<number>('import_otpauth_uris', { uris: codes });
      setSuccessMsg(
        `Imported ${count} account${count === 1 ? '' : 's'} from ${files.length} QR image${files.length === 1 ? '' : 's'}${failures.length ? ` (${failures.length} skipped)` : ''}.`
      );
      await onAccountsImported?.();
      clearImportCloseTimer();
      importCloseTimerRef.current = setTimeout(() => {
        importCloseTimerRef.current = null;
        onClose();
      }, 1400);
    } catch (err: any) {
      setError('Batch QR import failed: ' + (err?.message || err?.toString() || 'unknown error'));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!secret.trim()) {
      setError('Secret key is required');
      return;
    }

    const validation = validateBase32Secret(secret);
    if (!validation.valid) {
      setError(validation.error || 'Invalid Base32 secret key.');
      return;
    }

    try {
      setLoading(true);
      const effectiveGroup = selectedGroup.trim() || null;
      await onAddAccount({
        issuer: issuer.trim() || 'Service',
        label: label.trim() || 'Account',
        secret: validation.cleanSecret,
        algorithm,
        digits: isSteam ? 5 : digits,
        period,
        is_steam: isSteam,
        group: effectiveGroup,
      });
      onClose();
      // Reset form
      setIssuer('');
      setLabel('');
      setSecret('');
      setShowSecret(false);
      setSelectedGroup(defaultGroup || '');
      setIsAddingNewGroup(false);
      setNewGroupName('');
    } catch (err: any) {
      setError(err?.toString() || 'Failed to save account');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`fixed inset-x-0 bottom-0 ${isMobile() ? 'top-0' : 'top-10 rounded-b-2xl'} z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xl modal-backdrop-in`}>
      <div
        className={`add-account-modal relative w-full max-w-lg overflow-hidden rounded-[26px] border border-[#00FF88]/15 bg-[#030604] shadow-[0_30px_90px_rgba(0,0,0,0.92),0_0_55px_rgba(0,255,136,0.07)] modal-panel-in ${
          isMobile() ? 'max-h-[calc(100vh-1.5rem)] rounded-none' : 'max-h-[calc(100vh-4.5rem)]'
        }`}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-[#00FF88]/70 to-transparent" />
        <div className="pointer-events-none absolute -right-20 -top-24 h-52 w-52 rounded-full bg-[#00FF88]/[0.07] blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-20 h-48 w-48 rounded-full bg-[#00FF88]/[0.04] blur-3xl" />

        <div className={`modal-scroll relative overflow-y-auto overflow-x-hidden p-4 sm:p-6 ${isMobile() ? 'max-h-[calc(100vh-1.5rem)]' : 'max-h-[calc(100vh-4.5rem)]'}`}>
          {/* Modal Header */}
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/[0.06]">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#00FF88]/25 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_26px_rgba(0,255,136,0.12)]">
                <FontAwesomeIcon icon={faKey} className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0">
                <p className="text-[9px] font-bold uppercase tracking-[0.22em] text-neutral-500">
                  RYZ Auth / Vault
                </p>
                <h2 id="add-account-title" className="truncate text-[17px] font-bold leading-snug tracking-tight text-white">
                  {t('Add authenticator account')}
                </h2>
                <p className="mt-0.5 text-[11px] text-neutral-400">
                  {t('Enter a setup key manually or scan a QR code.')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close add account dialog')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-neutral-500 transition-all hover:border-white/15 hover:bg-white/[0.07] hover:text-white cursor-pointer"
            >
              <FontAwesomeIcon icon={faXmark} className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Manual Entry / Scan QR segmented switch */}
          <div className="mt-4 rounded-2xl border border-[#00FF88]/10 bg-[#040806] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('manual')}
                aria-pressed={activeTab === 'manual'}
                className={`flex h-10 items-center justify-center gap-2 rounded-xl border text-xs transition-all cursor-pointer ${
                  activeTab === 'manual'
                    ? 'border-[#00FF88]/40 bg-[#00FF88]/12 font-bold text-white shadow-[0_0_18px_rgba(0,255,136,0.14)]'
                    : 'border-transparent font-medium text-neutral-400 hover:border-white/10 hover:bg-white/[0.045] hover:text-white'
                }`}
              >
                <FontAwesomeIcon
                  icon={faKey}
                  className={`h-3.5 w-3.5 ${activeTab === 'manual' ? 'text-[#00FF88]' : 'text-neutral-500'}`}
                />
                <span>{t('Manual Entry')}</span>
                {activeTab === 'manual' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00FF88] shadow-[0_0_8px_#00FF88]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('qr')}
                aria-pressed={activeTab === 'qr'}
                className={`flex h-10 items-center justify-center gap-2 rounded-xl border text-xs transition-all cursor-pointer ${
                  activeTab === 'qr'
                    ? 'border-[#00FF88]/40 bg-[#00FF88]/12 font-bold text-white shadow-[0_0_18px_rgba(0,255,136,0.14)]'
                    : 'border-transparent font-medium text-neutral-400 hover:border-white/10 hover:bg-white/[0.045] hover:text-white'
                }`}
              >
                <FontAwesomeIcon
                  icon={faQrcode}
                  className={`h-3.5 w-3.5 ${activeTab === 'qr' ? 'text-[#00FF88]' : 'text-neutral-500'}`}
                />
                <span>{t('Scan QR / Image')}</span>
                {activeTab === 'qr' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00FF88] shadow-[0_0_8px_#00FF88]" />
                )}
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-red-500/25 bg-red-500/[0.07] p-3 text-xs leading-relaxed text-red-200">
              <FontAwesomeIcon icon={faCircleExclamation} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#00FF88]/25 bg-[#00FF88]/[0.07] p-3 text-xs leading-relaxed text-[#B8FFD9]">
              <FontAwesomeIcon icon={faCircleCheck} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00FF88]" />
              <span>{successMsg}</span>
            </div>
          )}

          {activeTab === 'qr' ? (
            <div className="mt-4 space-y-4 text-center">
              {isCameraActive ? (
                <div className="relative overflow-hidden rounded-2xl border border-[#00FF88]/30 bg-black shadow-[0_0_30px_rgba(0,255,136,0.12)]">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-60 w-full bg-black object-cover sm:h-64"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative h-44 w-44 rounded-2xl border-2 border-[#00FF88]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
                      <span className="absolute -left-0.5 -top-0.5 h-5 w-5 rounded-tl-lg border-l-4 border-t-4 border-[#00FF88]" />
                      <span className="absolute -right-0.5 -top-0.5 h-5 w-5 rounded-tr-lg border-r-4 border-t-4 border-[#00FF88]" />
                      <span className="absolute -bottom-0.5 -left-0.5 h-5 w-5 rounded-bl-lg border-b-4 border-l-4 border-[#00FF88]" />
                      <span className="absolute -bottom-0.5 -right-0.5 h-5 w-5 rounded-br-lg border-b-4 border-r-4 border-[#00FF88]" />
                      <div className="absolute inset-x-2 top-1/2 h-0.5 animate-pulse bg-[#00FF88]/70 shadow-[0_0_8px_#00FF88]" />
                    </div>
                  </div>

                  <div className="absolute inset-x-3 bottom-2.5 z-10 flex items-center justify-between gap-2">
                    <span className="rounded-lg border border-white/10 bg-black/75 px-2.5 py-1 text-[10px] font-medium text-[#00FF88] backdrop-blur-md">
                      {t('Point camera at QR code...')}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSwitchCamera}
                        title={t('Switch Camera (Front / Back / Webcam)')}
                        aria-label={t('Switch camera')}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-black/75 text-white transition-colors hover:bg-black/90 cursor-pointer"
                      >
                        <FontAwesomeIcon icon={faCameraRotate} className="h-3.5 w-3.5 text-[#00FF88]" />
                      </button>
                      <button
                        type="button"
                        onClick={stopCamera}
                        title={t('Stop Camera')}
                        aria-label={t('Stop camera')}
                        className="flex h-8 items-center gap-1.5 rounded-lg border border-red-400/40 bg-red-500/80 px-2.5 text-[10px] font-bold text-white transition-colors hover:bg-red-500 cursor-pointer"
                      >
                        <FontAwesomeIcon icon={faStop} className="h-3 w-3" />
                        <span>{t('Close')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => startCamera()}
                    disabled={cameraStarting}
                    className="group flex flex-col items-start rounded-2xl border border-white/10 bg-[#050806] p-4 text-left transition-all hover:border-[#00FF88]/35 hover:bg-[#060D09] disabled:cursor-wait cursor-pointer"
                  >
                    <div className="mb-3 flex w-full items-start justify-between">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#00FF88]/20 bg-[#00FF88]/10 text-[#00FF88] transition-transform group-hover:scale-105">
                        <FontAwesomeIcon icon={faCamera} className="h-4 w-4" />
                      </span>
                      <span className="rounded-md border border-[#00FF88]/20 bg-[#00FF88]/[0.07] px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-[#00FF88]">
                        {t('Live')}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-white">
                      {cameraStarting ? t('Opening camera...') : t('Open camera scanner')}
                    </p>
                    <p className="mt-1 text-[10px] leading-relaxed text-neutral-500">
                      {t('Scan a QR code live with your webcam or device camera.')}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="group flex flex-col items-start rounded-2xl border border-white/10 bg-[#050806] p-4 text-left transition-all hover:border-[#00FF88]/35 hover:bg-[#060D09] cursor-pointer"
                  >
                    <div className="mb-3 flex w-full items-start justify-between">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-neutral-300 transition-all group-hover:border-[#00FF88]/30 group-hover:text-[#00FF88]">
                        <FontAwesomeIcon icon={faUpload} className="h-4 w-4" />
                      </span>
                      <span className="rounded-md border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-neutral-500">
                        {t('Image')}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-white">{t('Upload QR images')}</p>
                    <p className="mt-1 text-[10px] leading-relaxed text-neutral-500">
                      {t('Select one or more QR screenshots or photos to batch import.')}
                    </p>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => cameraCaptureInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-[#050806] px-3 text-[11px] font-semibold text-neutral-300 transition-all hover:border-[#00FF88]/35 hover:bg-[#060D09] hover:text-white cursor-pointer"
                >
                  <FontAwesomeIcon icon={faCamera} className="h-3 w-3 text-[#00FF88]" />
                  <span>{isMobile() ? t('Take QR photo with system camera') : t('Choose QR photo file')}</span>
                </button>
                {isCameraActive && (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-[#050806] px-3 text-[11px] font-semibold text-neutral-300 transition-all hover:border-[#00FF88]/35 hover:text-white cursor-pointer"
                  >
                    <FontAwesomeIcon icon={faUpload} className="h-3 w-3 text-neutral-400" />
                    <span>{t('Upload file')}</span>
                  </button>
                )}
              </div>

              <div className="flex items-start gap-2.5 rounded-2xl border border-white/[0.06] bg-[#050806] px-3.5 py-3 text-left">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00FF88] shadow-[0_0_8px_rgba(0,255,136,0.6)]" />
                <p className="text-[10px] leading-relaxed text-neutral-500">
                  {t('Supports standard TOTP QR codes and Google Authenticator export QRs. Everything is decoded locally on this device.')}
                </p>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleImageUpload}
              />
              <input
                ref={cameraCaptureInputRef}
                type="file"
                accept="image/*"
                {...(isMobile() ? { capture: 'environment' as const } : {})}
                className="hidden"
                onChange={handleImageUpload}
              />
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                  {t('Service Preset')}
                </label>
                <ServicePresetPicker
                  value={issuer}
                  onSelect={(preset) => {
                    setIssuer(preset.name);
                    setAlgorithm(preset.algorithm);
                    setDigits(preset.digits);
                    setPeriod(preset.period);
                    setIsSteam(!!preset.isSteam);
                    if (!label) setLabel(preset.defaultLabel);
                  }}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                    {t('Issuer / Service name')}
                  </label>
                  <div className="group flex h-11 items-center rounded-xl border border-white/10 bg-[#050806] px-3.5 transition-all focus-within:border-[#00FF88]/45 focus-within:bg-[#060D09]">
                    <FontAwesomeIcon icon={faTag} className="mr-2.5 h-3.5 w-3.5 shrink-0 text-neutral-500 transition-colors group-focus-within:text-[#00FF88]" />
                    <input
                      type="text"
                      value={issuer}
                      onChange={(e) => setIssuer(e.target.value)}
                      placeholder={t('e.g. GitHub, Google')}
                      className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                    {t('Account / Username')}
                  </label>
                  <div className="group flex h-11 items-center rounded-xl border border-white/10 bg-[#050806] px-3.5 transition-all focus-within:border-[#00FF88]/45 focus-within:bg-[#060D09]">
                    <FontAwesomeIcon icon={faUser} className="mr-2.5 h-3.5 w-3.5 shrink-0 text-neutral-500 transition-colors group-focus-within:text-[#00FF88]" />
                    <input
                      type="text"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder={t('e.g. user@domain.com')}
                      className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none"
                      required
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="block text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                    {t('Secret key (Base32 RFC 4648)')}
                  </label>
                  {secret.trim() && (
                    <span
                      className={`flex items-center gap-1 text-[10px] font-semibold ${
                        validateBase32Secret(secret).valid ? 'text-[#00FF88]' : 'text-red-400'
                      }`}
                    >
                      <FontAwesomeIcon
                        icon={validateBase32Secret(secret).valid ? faCircleCheck : faTriangleExclamation}
                        className="h-3 w-3"
                      />
                      {validateBase32Secret(secret).valid
                        ? t('Valid - {count} chars', { count: validateBase32Secret(secret).charCount })
                        : t('Invalid Base32')}
                    </span>
                  )}
                </div>
                <div className="group flex h-11 items-center rounded-xl border border-white/10 bg-[#050806] px-3.5 transition-all focus-within:border-[#00FF88]/45 focus-within:bg-[#060D09]">
                  <FontAwesomeIcon icon={faKey} className="mr-2.5 h-3.5 w-3.5 shrink-0 text-neutral-500 transition-colors group-focus-within:text-[#00FF88]" />
                  <input
                    type={showSecret ? 'text' : 'password'}
                    value={secret}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (
                        val.trim().startsWith('otpauth:') ||
                        val.trim().startsWith('otpauth-migration:')
                      ) {
                        parseOtpUri(val.trim());
                      } else {
                        setSecret(val);
                      }
                    }}
                    placeholder={t('Paste secret key or otpauth URI')}
                    className="w-full bg-transparent font-mono text-sm text-white placeholder-neutral-500 focus:outline-none"
                    required
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret(!showSecret)}
                    title={showSecret ? 'Mask secret' : 'Reveal secret'}
                    aria-label={showSecret ? 'Mask secret' : 'Reveal secret'}
                    className="ml-2 flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.03] text-neutral-500 transition-colors hover:border-white/15 hover:text-white cursor-pointer"
                  >
                    <FontAwesomeIcon icon={showSecret ? faEyeSlash : faEye} className="h-3.5 w-3.5" />
                  </button>
                </div>
                {secret.trim() && !validateBase32Secret(secret).valid && (
                  <p className="mt-1.5 text-[11px] text-red-400">
                    {validateBase32Secret(secret).error}
                  </p>
                )}
                {secret.trim() && validateBase32Secret(secret).valid && validateBase32Secret(secret).warning && (
                  <p className="mt-1.5 text-[11px] text-amber-300">
                    {validateBase32Secret(secret).warning}
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-white/[0.06] bg-[#050806] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                    {t('Token parameters')}
                  </span>
                  <span className="font-mono text-[10px] text-neutral-600">RFC 6238</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[9px] font-semibold uppercase tracking-wider text-neutral-500">
                      {t('Algorithm')}
                    </label>
                    <CustomDropdown
                      value={algorithm}
                      onChange={(val) => setAlgorithm(val as any)}
                      direction="up"
                      options={[
                        { value: 'SHA1', label: 'SHA-1' },
                        { value: 'SHA256', label: 'SHA-256' },
                        { value: 'SHA512', label: 'SHA-512' },
                      ]}
                      size="sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[9px] font-semibold uppercase tracking-wider text-neutral-500">
                      {t('Digits')}
                    </label>
                    <CustomDropdown
                      value={digits}
                      onChange={(val) => {
                        const next = Number(val);
                        setDigits(next);
                        setIsSteam(next === 5);
                      }}
                      direction="up"
                      options={[
                        { value: 5, label: t('5 (Steam)') },
                        { value: 6, label: t('6 Digits') },
                        { value: 8, label: t('8 Digits') },
                      ]}
                      size="sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[9px] font-semibold uppercase tracking-wider text-neutral-500">
                      {t('Period')}
                    </label>
                    <CustomDropdown
                      value={period}
                      onChange={(val) => setPeriod(Number(val))}
                      direction="up"
                      options={[
                        { value: 30, label: t('30s') },
                        { value: 60, label: t('60s') },
                      ]}
                      size="sm"
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <label className="block text-[10px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                    {t('Assign to group')}
                  </label>
                  {selectedGroup && (
                    <button
                      type="button"
                      onClick={() => setSelectedGroup('')}
                      className="text-[10px] font-medium text-neutral-500 transition-colors hover:text-red-300 cursor-pointer"
                    >
                      {t('Clear selection')}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {dedupeGroups([...DEFAULT_GROUPS, ...availableGroups]).map((grp) => {
                    const isSelected = selectedGroup.toLowerCase() === grp.toLowerCase();
                    return (
                      <button
                        key={grp}
                        type="button"
                        onClick={() => setSelectedGroup(isSelected ? '' : grp)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#00FF88]/40 bg-[#00FF88]/12 font-semibold text-white shadow-[0_0_14px_rgba(0,255,136,0.12)]'
                            : 'border-white/10 bg-[#050806] font-medium text-neutral-400 hover:border-[#00FF88]/30 hover:bg-[#060D09] hover:text-white'
                        }`}
                      >
                        {isSelected && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[#00FF88] shadow-[0_0_6px_#00FF88]" />
                        )}
                        {grp}
                      </button>
                    );
                  })}

                  {isAddingNewGroup ? (
                    <div className="flex items-center gap-1.5 rounded-xl border border-[#00FF88]/35 bg-[#050806] px-2.5 py-1 shadow-[0_0_14px_rgba(0,255,136,0.1)]">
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
                        placeholder={t('Group name...')}
                        autoFocus
                        className="w-24 bg-transparent text-[11px] text-white placeholder-neutral-500 focus:outline-none"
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
                        className="px-1 text-[10px] font-bold text-[#00FF88] transition-colors hover:text-white cursor-pointer"
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAddingNewGroup(false)}
                        className="px-0.5 text-[10px] text-neutral-500 transition-colors hover:text-white cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsAddingNewGroup(true)}
                      className="rounded-xl border border-dashed border-white/15 px-2.5 py-1.5 text-[11px] font-medium text-neutral-500 transition-all hover:border-[#00FF88]/35 hover:text-[#00FF88] cursor-pointer"
                    >
                      {t('+ New Group')}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2.5 border-t border-white/[0.06] pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-12 flex-1 rounded-2xl border border-white/10 bg-[#050806] text-xs font-semibold text-neutral-300 transition-all hover:border-white/20 hover:bg-[#070D09] hover:text-white cursor-pointer"
                >
                  {t('Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#00FF88] to-[#10E07A] text-xs font-bold text-black shadow-[0_8px_28px_rgba(0,255,136,0.22)] transition-all hover:from-[#22FF98] hover:to-[#22E88A] active:scale-[0.98] disabled:cursor-wait disabled:opacity-60 cursor-pointer"
                >
                  <FontAwesomeIcon icon={faCircleCheck} className="h-3.5 w-3.5" />
                  <span>{loading ? t('Encrypting...') : t('Save Account')}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
