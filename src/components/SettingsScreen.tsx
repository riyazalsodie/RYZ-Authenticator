import React, { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faShieldHalved,
  faDesktop,
  faPowerOff,
  faClock,
  faClipboard,
  faDownload,
  faUpload,
  faCircleCheck,
  faCircleExclamation,
  faFingerprint,
  faUser,
  faLock,
  faRightFromBracket,
  faCloud,
  faArrowsRotate,
  faXmark,
  faFolder,
  faTrash,
  faKey,
} from '@fortawesome/free-solid-svg-icons';
import { ConfirmModal } from './ConfirmModal';
import { UpdateModal } from './UpdateModal';
import { ChangePasswordModal } from './ChangePasswordModal';
import { LANGUAGES, Language, useI18n } from '../i18n';
import { CustomDropdown } from './CustomDropdown';
import { ActionButton } from './ActionButton';
import { UserProfile, SyncStatus } from '../types';
import {
  getAutostartInfo,
  getPlatform,
  getProtectionStatus,
  isMobile,
} from '../utils/platform';

export interface VaultSettings {
  autostart: boolean;
  close_to_tray: boolean;
  auto_lock_minutes: number;
  clipboard_clear_seconds: number;
  auto_backup_enabled: boolean;
  auto_backup_dir: string | null;
  auto_backup_keep: number;
  last_auto_backup: number;
}

interface SettingsScreenProps {
  currentUser?: UserProfile | null;
  onSync?: () => Promise<void>;
  onLock?: () => void;
  onLogout?: () => void;
  onOpenSync?: () => void;
  onSyncAccountDeleted?: () => void;
  isSyncing?: boolean;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  currentUser,
  onSync,
  onLock,
  onLogout,
  onOpenSync,
  onSyncAccountDeleted,
  isSyncing = false,
}) => {
  const { t, lang, setLanguage } = useI18n();
  const [settings, setSettings] = useState<VaultSettings>({
    autostart: false,
    close_to_tray: true,
    auto_lock_minutes: 5,
    clipboard_clear_seconds: 30,
    auto_backup_enabled: false,
    auto_backup_dir: null,
    auto_backup_keep: 7,
    last_auto_backup: 0,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [backupPassword, setBackupPassword] = useState('');
  const [masterPasswordForExport, setMasterPasswordForExport] = useState('');
  const [showDeleteSyncConfirm, setShowDeleteSyncConfirm] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [updateModal, setUpdateModal] = useState<{ version: string } | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [blockScreenshots, setBlockScreenshots] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ryz_block_screenshots') !== '0';
    } catch {
      return true;
    }
  });
  const [compactMode, setCompactMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ryz_compact_v1') === '1';
    } catch {
      return false;
    }
  });

  const toggleBlockScreenshots = () => {
    const next = !blockScreenshots;
    setBlockScreenshots(next);
    try {
      localStorage.setItem('ryz_block_screenshots', next ? '1' : '0');
    } catch {}
    invoke('set_secure_screen', { enabled: next }).catch(() => {});
    showNotification(
      'Screenshot protection updated',
      next ? 'Screenshots and screen recording are blocked.' : 'Screenshots are allowed.'
    );
  };

  const toggleCompactMode = () => {
    const next = !compactMode;
    setCompactMode(next);
    try {
      localStorage.setItem('ryz_compact_v1', next ? '1' : '0');
    } catch {}
    try {
      document.documentElement.style.fontSize = next ? '14px' : '';
    } catch {}
    showNotification('Display mode updated', next ? 'Compact mode enabled.' : 'Compact mode disabled.');
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [toast, setToast] = useState<{
    id: number;
    tone: 'success' | 'error';
    title: string;
    detail?: string;
    leaving?: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const toastAutoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearToastTimers = () => {
    if (toastAutoTimerRef.current) {
      clearTimeout(toastAutoTimerRef.current);
      toastAutoTimerRef.current = null;
    }
    if (toastExitTimerRef.current) {
      clearTimeout(toastExitTimerRef.current);
      toastExitTimerRef.current = null;
    }
  };

  const dismissToast = () => {
    if (toastAutoTimerRef.current) {
      clearTimeout(toastAutoTimerRef.current);
      toastAutoTimerRef.current = null;
    }
    if (toastExitTimerRef.current) clearTimeout(toastExitTimerRef.current);
    setToast((prev) => (prev ? { ...prev, leaving: true } : prev));
    toastExitTimerRef.current = setTimeout(() => {
      setToast(null);
      toastExitTimerRef.current = null;
    }, 220);
  };

  const showToast = (
    tone: 'success' | 'error',
    title: string,
    detail?: string,
    autoDismissMs?: number
  ) => {
    clearToastTimers();
    setToast({ id: Date.now(), tone, title, detail, leaving: false });
    if (autoDismissMs) {
      toastAutoTimerRef.current = setTimeout(() => {
        setToast((prev) => (prev ? { ...prev, leaving: true } : prev));
        toastExitTimerRef.current = setTimeout(() => {
          setToast(null);
          toastExitTimerRef.current = null;
        }, 220);
      }, autoDismissMs);
    }
  };

  const showError = (message: string) => {
    showToast('error', 'Action could not complete', message);
  };

  useEffect(() => {
    loadSettings();
    loadSyncStatus();
    return () => {
      clearToastTimers();
    };
  }, []);

  const loadSyncStatus = async () => {
    try {
      const status = await invoke<SyncStatus>('get_sync_status');
      setSyncStatus(status);
    } catch (err) {
      console.error('Failed to query sync status:', err);
    }
  };

  const handleSyncNow = async () => {
    if (!onSync) return;
    try {
      await onSync();
      await loadSyncStatus();
      showNotification(
        'Vault synced successfully',
        `Encrypted vault reconciled with the sync server at ${new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}.`
      );
    } catch (e: any) {
      showError(e?.toString() || 'Sync failed. Check the sync service and try again.');
    }
  };

  const loadSettings = async () => {
    try {
      const s = await invoke<VaultSettings>('get_vault_settings');
      setSettings(s);
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  };

  const updateSetting = async <K extends keyof VaultSettings>(key: K, value: VaultSettings[K]) => {
    if (savingSettings) return;
    const previous = settingsRef.current;
    const newSettings = { ...previous, [key]: value };
    setSettings(newSettings);
    setSavingSettings(true);
    try {
      await invoke('update_vault_settings', { settings: newSettings });
      showNotification('Settings saved', 'Your security preferences have been updated.');
    } catch (err: any) {
      // Roll back the optimistic toggle when the backend rejects the change.
      setSettings(previous);
      showError(err?.toString() || 'Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const showNotification = (title: string, detail?: string) => {
    showToast('success', title, detail, 3400);
  };

  const handleExportBackup = async () => {
    try {
      setLoading(true);
      const savedPath = await invoke<string | null>('export_vault_dialog');
      if (savedPath) {
        showNotification('Backup exported', `Encrypted vault saved to ${savedPath}`);
      }
    } catch (err: any) {
      showError('Export failed: ' + err?.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleImportBackup = async () => {
    let importedCount: number | null = null;
    try {
      setLoading(true);
      importedCount = await invoke<number | null>('import_vault_dialog', {
        password: backupPassword || null,
      });
      if (importedCount !== null && importedCount !== undefined) {
        showNotification('Backup restored', `${importedCount} account${importedCount === 1 ? '' : 's'} imported from your encrypted backup.`);
        setBackupPassword('');
      }
    } catch (err: any) {
      showError('Import failed: ' + err?.toString());
      return;
    } finally {
      setLoading(false);
    }
    if (importedCount !== null && importedCount !== undefined && onSync) {
      try {
        await onSync();
        await loadSyncStatus();
      } catch (err: any) {
        showError('Backup restored, but sync failed: ' + err?.toString());
      }
    }
  };

  const handleVerifyBackup = async () => {
    try {
      setBackupBusy(true);
      const result = await invoke<{ accounts: number; used_backup_password: boolean } | null>(
        'verify_backup_dialog',
        { password: backupPassword || null }
      );
      if (result) {
        showNotification(
          'Backup verified',
          `${result.accounts} active account${result.accounts === 1 ? '' : 's'} decrypted successfully${
            result.used_backup_password ? ' with the backup password.' : ' with the current vault key.'
          }`
        );
      }
    } catch (err: any) {
      showError('Backup verification failed: ' + err?.toString());
    } finally {
      setBackupBusy(false);
    }
  };

  const handlePickAutoBackupFolder = async () => {
    try {
      const folder = await invoke<string | null>('pick_auto_backup_folder');
      if (folder) {
        await loadSettings();
        showNotification('Auto-backup folder set', folder);
      }
    } catch (err: any) {
      showError(err?.toString() || 'Could not set auto-backup folder');
    }
  };

  const handleAutoBackupNow = async () => {
    try {
      setBackupBusy(true);
      const saved = await invoke<string | null>('run_auto_backup', { force: true });
      if (saved) {
        await loadSettings();
        showNotification('Encrypted backup saved', saved);
      }
    } catch (err: any) {
      showError(err?.toString() || 'Auto-backup failed');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportAccounts = async () => {
    try {
      setBackupBusy(true);
      const count = await invoke<number | null>('import_accounts_dialog');
      if (count !== null && count !== undefined) {
        showNotification('Accounts imported', `${count} account${count === 1 ? '' : 's'} imported from the file.`);
        if (onSync) {
          try {
            await onSync();
            await loadSyncStatus();
          } catch (err: any) {
            showError('Imported, but sync failed: ' + err?.toString());
          }
        }
      }
    } catch (err: any) {
      showError('Import failed: ' + err?.toString());
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportPortable = async () => {
    if (!masterPasswordForExport) {
      showError('Enter your master password to export plaintext portable JSON.');
      return;
    }
    try {
      setBackupBusy(true);
      const saved = await invoke<string | null>('export_portable_dialog', {
        password: masterPasswordForExport,
      });
      setMasterPasswordForExport('');
      if (saved) {
        showNotification('Portable export saved', `Plaintext otpauth JSON written to ${saved}. Keep it secure.`);
      }
    } catch (err: any) {
      showError('Portable export failed: ' + err?.toString());
    } finally {
      setBackupBusy(false);
    }
  };

  const handleCheckUpdates = async () => {
    try {
      setUpdateBusy(true);
      const version = await invoke<string | null>('check_for_updates');
      if (version) {
        setUpdateModal({ version });
      } else {
        showNotification(
          'You are up to date',
          isMobile()
            ? 'Android updates are installed from the latest GitHub Releases APK.'
            : 'No newer signed release was found.'
        );
      }
    } catch (err: any) {
      showError('Update check failed: ' + (err?.toString() || 'unknown error'));
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleInstallUpdate = async () => {
    setUpdateBusy(true);
    try {
      const version = await invoke<string | null>('install_update');
      if (!version) {
        throw new Error('No signed update is available for this release channel.');
      }
      showNotification('Update installed', `Version ${version} installed. Restart the app to finish.`);
    } finally {
      setUpdateBusy(false);
    }
  };

  const handleExportRecoverySheet = async () => {
    if (!masterPasswordForExport) {
      showError('Enter your master password to generate the printable recovery sheet.');
      return;
    }
    try {
      setBackupBusy(true);
      const saved = await invoke<string | null>('export_recovery_sheet_dialog', {
        password: masterPasswordForExport,
      });
      setMasterPasswordForExport('');
      if (saved) {
        showNotification('Recovery sheet saved', `Printable HTML saved to ${saved}. Store it offline.`);
      }
    } catch (err: any) {
      showError('Recovery sheet export failed: ' + err?.toString());
    } finally {
      setBackupBusy(false);
    }
  };

  const handleIntegrityCheck = async () => {
    try {
      const issues = await invoke<string[]>('check_vault_integrity');
      if (issues.length === 0) {
        showNotification('Vault integrity OK', 'All active accounts decrypt and decode correctly.');
      } else {
        showError('Integrity issues: ' + issues.slice(0, 3).join('; '));
      }
    } catch (err: any) {
      showError(err?.toString() || 'Integrity check failed');
    }
  };

  const handleExportSettings = async () => {
    try {
      const saved = await invoke<string | null>('export_settings_dialog');
      if (saved) showNotification('Preferences exported', saved);
    } catch (err: any) {
      showError('Preference export failed: ' + err?.toString());
    }
  };

  const handleImportSettings = async () => {
    try {
      const imported = await invoke<VaultSettings | null>('import_settings_dialog');
      if (imported) {
        await loadSettings();
        showNotification('Preferences imported', 'Settings restored from file.');
      }
    } catch (err: any) {
      showError('Preference import failed: ' + err?.toString());
    }
  };

  const handleDeleteSyncAccount = async () => {
    try {
      setShowDeleteSyncConfirm(false);
      const result = await invoke<{ message: string }>('delete_sync_account');
      await loadSyncStatus();
      onSyncAccountDeleted?.();
      showNotification('Sync account deleted', result.message);
    } catch (err: any) {
      showError(err?.toString() || 'Could not delete sync account');
    }
  };

  const mobileMode = isMobile();
  const syncSignedIn = !!syncStatus?.signed_in;

  return (
    <div
      className={`flex-1 overflow-y-auto px-4 sm:px-8 pb-28 md:pb-8 max-w-3xl w-full mx-auto space-y-5 text-neutral-200 ${
        mobileMode ? 'pt-[max(env(safe-area-inset-top),2.25rem)]' : 'pt-6 sm:pt-8'
      }`}
    >
      <div>
        <h2 className="text-base sm:text-lg font-bold text-white tracking-wide flex items-center space-x-2">
          <span>RYZ AUTH <span className="text-neutral-600">/</span> {t('Settings').toUpperCase()}</span>
        </h2>
        <p className="text-xs text-neutral-500 mt-1">
          {t('Configure encrypted sync, system behavior, and encrypted backup parameters.')}
        </p>
      </div>

      {/* Account & Cloud Synchronization Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faCloud} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>{t('Account & Encrypted Sync')}</span>
        </h3>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2 border-b border-white/5">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#00FF88]/10 border border-[#00FF88]/25 flex items-center justify-center text-[#00FF88] shrink-0">
              <FontAwesomeIcon icon={faUser} className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">
                {currentUser ? currentUser.username : t('Local Vault Session')}
              </p>
              <p className="text-xs text-neutral-400 truncate">
                {currentUser ? currentUser.email : t('Local offline mode (Encrypted sync optional)')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowChangePassword(true)}
              className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-[#00FF88]/[0.08] hover:bg-[#00FF88]/15 border border-[#00FF88]/25 text-xs font-semibold text-[#00FF88] transition-all cursor-pointer"
            >
              <FontAwesomeIcon icon={faKey} className="w-3.5 h-3.5" />
              <span>{t('Change Password')}</span>
            </button>
            {onLock && (
              <button
                type="button"
                onClick={onLock}
                className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition-all cursor-pointer"
              >
                <FontAwesomeIcon icon={faLock} className="w-3.5 h-3.5 text-neutral-400" />
                <span>{t('Lock')}</span>
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-xs font-semibold text-red-400 transition-all cursor-pointer"
              >
                <FontAwesomeIcon icon={faRightFromBracket} className="w-3.5 h-3.5" />
                <span>{t('Sign Out')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Encrypted Sync Status */}
        <div className="pt-1 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#050806] p-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  syncSignedIn
                    ? 'border-[#00FF88]/25 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_18px_rgba(0,255,136,0.12)]'
                    : 'border-white/10 bg-white/[0.03] text-neutral-500'
                }`}
              >
                <FontAwesomeIcon icon={faCloud} className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-white">{t('Encrypted Vault Sync')}</span>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] ${
                      syncSignedIn
                        ? 'border-[#00FF88]/25 bg-[#00FF88]/10 text-[#00FF88]'
                        : 'border-white/10 bg-white/[0.04] text-neutral-400'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        syncSignedIn
                          ? 'bg-[#00FF88] shadow-[0_0_6px_#00FF88]'
                          : 'bg-neutral-600'
                      }`}
                    />
                    {syncSignedIn
                      ? t('Connected')
                      : syncStatus?.configured
                      ? t('Local only')
                      : t('Not configured')}
                  </span>
                </div>
                <p className="mt-1 truncate text-[11px] text-neutral-400">
                  {syncSignedIn
                    ? syncStatus?.email || 'Signed in'
                    : syncStatus?.configured
                    ? t('Sign in to sync your encrypted vault across devices.')
                    : t('Sync backend is not configured in this build.')}
                </p>
                {syncSignedIn && (
                  <p className="mt-0.5 text-[10px] text-neutral-500">
                    {syncStatus?.last_sync
                      ? t('Last synced {time}', { time: new Date(syncStatus.last_sync).toLocaleString() })
                      : t('Not synced yet')}
                  </p>
                )}
                {syncStatus?.last_error && (
                  <p className="mt-1 break-words text-[10px] text-red-300">
                    {t('Last sync issue:')} {syncStatus.last_error}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center">
              {syncSignedIn && onSync && (
                <button
                  type="button"
                  onClick={handleSyncNow}
                  disabled={isSyncing}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border border-[#00FF88]/25 bg-[#00FF88]/[0.08] px-3.5 text-xs font-semibold text-[#00FF88] transition-all hover:border-[#00FF88]/45 hover:bg-[#00FF88]/15 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60 cursor-pointer"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-[#00FF88]/20 bg-[#00FF88]/10">
                    <FontAwesomeIcon
                      icon={faArrowsRotate}
                      className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`}
                    />
                  </span>
                  <span>{isSyncing ? '...' : t('Sync Now')}</span>
                </button>
              )}
              {syncSignedIn && (
                <button
                  type="button"
                  onClick={() => setShowDeleteSyncConfirm(true)}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.08] px-3 text-xs font-semibold text-red-300 transition-all hover:bg-red-500/15 cursor-pointer"
                >
                  <FontAwesomeIcon icon={faTrash} className="h-3.5 w-3.5" />
                  <span>{t('Delete Sync Account')}</span>
                </button>
              )}
              {!syncSignedIn && syncStatus?.configured && onOpenSync && (
                <ActionButton variant="primary" icon={faCloud} onClick={onOpenSync}>
                  {t('Sign In to Enable Sync')}
                </ActionButton>
              )}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl border border-[#00FF88]/10 bg-[#040806] px-3.5 py-3">
            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#00FF88] shadow-[0_0_8px_rgba(0,255,136,0.6)]" />
            <p className="text-[11px] leading-relaxed text-neutral-400">
              {t('Sync stores one encrypted vault blob. Your master password never leaves this device, and the server cannot read your accounts.')}
            </p>
          </div>
        </div>
      </section>

      {/* System Integration Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faDesktop} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>{t('System & Session Behavior')}</span>
        </h3>

        <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
          <div>
            <div className="text-xs font-semibold text-white">{t('Language')}</div>
            <p className="text-[11px] text-neutral-500 mt-0.5">{t('{count} languages with RTL support', { count: LANGUAGES.length })}</p>
          </div>
          <div className="w-40 shrink-0">
            <CustomDropdown
              value={lang}
              onChange={(val) => setLanguage(val as Language)}
              options={LANGUAGES.map((item) => ({ value: item.code, label: item.label }))}
              size="sm"
            />
          </div>
        </div>

        {/* Platform-Adaptive Autostart / Launch */}
        {getAutostartInfo().supported && (
          <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
            <div>
              <div className="text-xs font-semibold text-white flex items-center space-x-2">
                <FontAwesomeIcon icon={faPowerOff} className="w-3.5 h-3.5 text-neutral-400" />
                <span>{t(getAutostartInfo().title)}</span>
              </div>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {t(getAutostartInfo().description)}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autostart}
              aria-label={t(getAutostartInfo().title)}
              disabled={savingSettings}
              onClick={() => updateSetting('autostart', !settings.autostart)}
              className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none disabled:opacity-60 ${
                settings.autostart ? 'bg-[#00FF88]' : 'bg-neutral-800'
              }`}
            >
              <div
                className={`bg-black w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                  settings.autostart ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        )}

        {/* Desktop System Tray Controls */}
        {!mobileMode && (
          <>
            {/* Close to Tray */}
            <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
              <div>
                <div className="text-xs font-semibold text-white">{t('Close to System Tray')}</div>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {t('Closing the window hides it to system tray instead of terminating the process.')}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.close_to_tray}
                aria-label={t('Close to System Tray')}
                disabled={savingSettings}
                onClick={() => updateSetting('close_to_tray', !settings.close_to_tray)}
                className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none disabled:opacity-60 ${
                  settings.close_to_tray ? 'bg-[#00FF88]' : 'bg-neutral-800'
                }`}
              >
                <div
                  className={`bg-black w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                    settings.close_to_tray ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </>
        )}

        {/* Android FLAG_SECURE */}
        {getPlatform() === 'android' && (
          <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
            <div>
              <div className="text-xs font-semibold text-white">{t('Block Screenshots & Screen Recording')}</div>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {t('Applies Android FLAG_SECURE to the app window so codes and secrets cannot be captured.')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={blockScreenshots}
              aria-label={t('Block Screenshots & Screen Recording')}
              onClick={toggleBlockScreenshots}
              className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none ${
                blockScreenshots ? 'bg-[#00FF88]' : 'bg-neutral-800'
              }`}
            >
              <div
                className={`bg-black w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                  blockScreenshots ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        )}

        {/* Compact Display Mode */}
        <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
          <div>
            <div className="text-xs font-semibold text-white">{t('Compact Display Mode')}</div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              {t('Scales the interface down for small screens or denser layouts. Saved on this device.')}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={compactMode}
            aria-label={t('Compact Display Mode')}
            onClick={toggleCompactMode}
            className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none ${
              compactMode ? 'bg-[#00FF88]' : 'bg-neutral-800'
            }`}
          >
            <div
              className={`bg-black w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                compactMode ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Auto-Lock Timer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
          <div>
            <div className="text-xs font-semibold text-white flex items-center space-x-2">
              <FontAwesomeIcon icon={faClock} className="w-3.5 h-3.5 text-neutral-400" />
              <span>{t('Vault Auto-Lock Inactivity')}</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              {t('Locks the vault and purges cryptographic keys from memory after inactivity.')}
            </p>
          </div>
          <div className="w-full sm:w-48 shrink-0">
            <CustomDropdown
              value={settings.auto_lock_minutes}
              onChange={(val) => updateSetting('auto_lock_minutes', Number(val))}
              options={[
                { value: 1, label: t('1 Minute') },
                { value: 5, label: t('5 Minutes (Default)') },
                { value: 15, label: t('15 Minutes') },
                { value: 30, label: t('30 Minutes') },
                { value: 0, label: t('Never (Not Recommended)') },
              ]}
              size="sm"
            />
          </div>
        </div>
      </section>

      {/* Security & Cryptography Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faShieldHalved} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>{t('Security & Clipboard Protection')}</span>
        </h3>

        {/* Hardware / Biometric Protection Status */}
        <div className="flex items-center justify-between gap-3 py-2 border-b border-white/5">
          <div>
            <div className="text-xs font-semibold text-white flex items-center space-x-2">
              <FontAwesomeIcon icon={faFingerprint} className="w-3.5 h-3.5 text-[#00FF88]" />
              <span>{t(getProtectionStatus().title)}</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              {t(getProtectionStatus().description)}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#00FF88]/10 border border-[#00FF88]/30 text-[10px] font-semibold text-[#00FF88] shadow-[0_0_12px_rgba(0,255,136,0.15)] shrink-0">
            {getProtectionStatus().available ? t('ENABLED') : t('PASSWORD ONLY')}
          </span>
        </div>

        {/* Clipboard Clear Timeout */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
          <div>
            <div className="text-xs font-semibold text-white flex items-center space-x-2">
              <FontAwesomeIcon icon={faClipboard} className="w-3.5 h-3.5 text-neutral-400" />
              <span>{t('Auto-Clear Clipboard')}</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              {t('Automatically erases copied OTP codes from system clipboard.')}
            </p>
          </div>
          <div className="w-full sm:w-48 shrink-0">
            <CustomDropdown
              value={settings.clipboard_clear_seconds}
              onChange={(val) => updateSetting('clipboard_clear_seconds', Number(val))}
              options={[
                { value: 10, label: t('10 Seconds') },
                { value: 30, label: t('30 Seconds (Default)') },
                { value: 60, label: t('60 Seconds') },
              ]}
              size="sm"
            />
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faArrowsRotate} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>{t('Software Updates')}</span>
        </h3>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-[11px] leading-relaxed text-neutral-400">
            {t('Checks the signed GitHub release feed for a newer version. Updates are verified with the built-in Tauri updater public key before installation.')}
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCheckUpdates}
              disabled={updateBusy}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#00FF88]/25 bg-[#00FF88]/[0.08] px-3.5 text-xs font-semibold text-[#00FF88] hover:bg-[#00FF88]/15 disabled:opacity-50 cursor-pointer"
            >
              <FontAwesomeIcon icon={faArrowsRotate} className={`h-3.5 w-3.5 ${updateBusy ? 'animate-spin' : ''}`} />
              <span>{updateBusy ? t('Checking...') : t('Check for Updates')}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Encrypted Backup & Restore Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faDownload} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>{t('Encrypted Vault Backup & Restore')}</span>
        </h3>
        <p className="text-xs text-neutral-400">
          {t('Backups are encrypted using')} <strong>XChaCha20-Poly1305</strong>{t('. Plaintext secrets are never stored unencrypted in backups.')}
        </p>

        <div className="space-y-1.5 pt-1">
          <label htmlFor="backup-password" className="block text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-500">
            {t('Backup password (restore/verify a backup from a different vault key)')}
          </label>
          <input
            id="backup-password"
            type="password"
            value={backupPassword}
            onChange={(e) => setBackupPassword(e.target.value)}
            placeholder={t("Leave blank for this vault's current key")}
            autoComplete="off"
            className="w-full h-10 rounded-xl border border-white/10 bg-[#050806] px-3 text-xs text-white placeholder-neutral-500 outline-none focus:border-[#00FF88]/45"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            onClick={handleExportBackup}
            disabled={loading || backupBusy}
            className="flex items-center justify-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 hover:border-[#00FF88]/40 transition-all hover:text-[#00FF88] cursor-pointer disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faDownload} className="w-3.5 h-3.5 text-[#00FF88]" />
            <span>{t('Export Encrypted')}</span>
          </button>
          <button
            onClick={handleImportBackup}
            disabled={loading || backupBusy}
            className="flex items-center justify-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 hover:border-[#00FF88]/40 transition-all hover:text-[#00FF88] cursor-pointer disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faUpload} className="w-3.5 h-3.5 text-neutral-400" />
            <span>{t('Restore Backup')}</span>
          </button>
          <button
            onClick={handleVerifyBackup}
            disabled={backupBusy}
            className="flex items-center justify-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 hover:border-[#00FF88]/40 transition-all hover:text-[#00FF88] cursor-pointer disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faShieldHalved} className="w-3.5 h-3.5 text-[#00FF88]" />
            <span>{t('Verify Backup')}</span>
          </button>
          <button
            onClick={handleImportAccounts}
            disabled={backupBusy}
            className="flex items-center justify-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 hover:border-[#00FF88]/40 transition-all hover:text-[#00FF88] cursor-pointer disabled:opacity-50"
          >
            <FontAwesomeIcon icon={faUpload} className="w-3.5 h-3.5 text-neutral-400" />
            <span>{t('Import JSON / CSV')}</span>
          </button>
        </div>

        {/* Automatic encrypted backups */}
        <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-[#050806] p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-white">{t('Automatic Daily Backups')}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-neutral-400">
                {t('Writes an encrypted .ryzbackup to your chosen folder at most once per day and rotates old copies.')}
              </p>
              <p className="mt-1 break-all text-[10px] text-neutral-500">
                {t('Folder:')} {settings.auto_backup_dir || t('Not selected')}
                {settings.last_auto_backup
                  ? ` - ${t('Last backup {time}', { time: new Date(settings.last_auto_backup).toLocaleString() })}`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.auto_backup_enabled}
              aria-label="Automatic Daily Backups"
              disabled={savingSettings}
              onClick={() => updateSetting('auto_backup_enabled', !settings.auto_backup_enabled)}
              className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none disabled:opacity-60 ${
                settings.auto_backup_enabled ? 'bg-[#00FF88]' : 'bg-neutral-800'
              }`}
            >
              <div
                className={`bg-black w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                  settings.auto_backup_enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePickAutoBackupFolder}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold text-neutral-200 hover:border-[#00FF88]/35 hover:text-white cursor-pointer"
            >
              <FontAwesomeIcon icon={faFolder} className="h-3.5 w-3.5 text-[#00FF88]" />
              <span>{t('Choose Folder')}</span>
            </button>
            <button
              type="button"
              onClick={handleAutoBackupNow}
              disabled={backupBusy}
              className="inline-flex items-center gap-2 rounded-xl border border-[#00FF88]/25 bg-[#00FF88]/[0.08] px-3 py-2 text-[11px] font-semibold text-[#00FF88] hover:bg-[#00FF88]/15 cursor-pointer disabled:opacity-50"
            >
              <FontAwesomeIcon icon={faDownload} className="h-3.5 w-3.5" />
              <span>{t('Back Up Now')}</span>
            </button>
            <div className="w-32">
              <CustomDropdown
                value={settings.auto_backup_keep}
                onChange={(val) => updateSetting('auto_backup_keep', Number(val))}
                options={[
                  { value: 3, label: t('Keep 3') },
                  { value: 7, label: t('Keep 7') },
                  { value: 14, label: t('Keep 14') },
                ]}
                size="sm"
              />
            </div>
          </div>
        </div>

        {/* Portable plaintext export */}
        <div className="space-y-2 rounded-2xl border border-white/[0.07] bg-[#050806] p-3.5">
          <p className="text-xs font-bold text-white">{t('Portable Plaintext Export')}</p>
          <p className="text-[11px] leading-relaxed text-neutral-400">
            {t('Exports active accounts as JSON with Base32 secrets and otpauth:// URIs, or a printable HTML recovery sheet. Both require your master password; keep the files private and store the printed sheet offline.')}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={masterPasswordForExport}
              onChange={(e) => setMasterPasswordForExport(e.target.value)}
              placeholder={t('Master password')}
              autoComplete="off"
              className="h-9 flex-1 min-w-[160px] rounded-xl border border-white/10 bg-[#030604] px-3 text-xs text-white placeholder-neutral-500 outline-none focus:border-[#00FF88]/45"
            />
            <button
              type="button"
              onClick={handleExportPortable}
              disabled={backupBusy || !masterPasswordForExport}
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/15 cursor-pointer disabled:opacity-50"
            >
              <span>{t('Export Plaintext JSON')}</span>
            </button>
            <button
              type="button"
              onClick={handleExportRecoverySheet}
              disabled={backupBusy || !masterPasswordForExport}
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 text-[11px] font-semibold text-amber-200 hover:bg-amber-400/15 cursor-pointer disabled:opacity-50"
            >
              <span>{t('Printable Recovery Sheet')}</span>
            </button>
          </div>
        </div>

        {/* Preferences & integrity */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleExportSettings}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold text-neutral-300 hover:border-white/20 hover:text-white cursor-pointer"
          >
            <span>{t('Export Preferences')}</span>
          </button>
          <button
            type="button"
            onClick={handleImportSettings}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold text-neutral-300 hover:border-white/20 hover:text-white cursor-pointer"
          >
            <span>{t('Import Preferences')}</span>
          </button>
          <button
            type="button"
            onClick={handleIntegrityCheck}
            className="inline-flex items-center gap-2 rounded-xl border border-[#00FF88]/25 bg-[#00FF88]/[0.06] px-3 py-2 text-[11px] font-semibold text-[#00FF88] hover:bg-[#00FF88]/12 cursor-pointer"
          >
            <FontAwesomeIcon icon={faCircleCheck} className="h-3.5 w-3.5" />
            <span>{t('Check Vault Integrity')}</span>
          </button>
        </div>
      </section>

      <ChangePasswordModal
        open={showChangePassword}
        syncLinked={syncSignedIn || !!currentUser?.id}
        onClose={() => setShowChangePassword(false)}
        onChanged={(message) => showNotification('Master password changed', message)}
      />

      <UpdateModal
        open={!!updateModal}
        currentVersion="1.2.0"
        newVersion={updateModal?.version ?? ''}
        onClose={() => setUpdateModal(null)}
        onInstall={handleInstallUpdate}
      />

      <ConfirmModal
        open={showDeleteSyncConfirm}
        tone="danger"
        icon={faTrash}
        title="Delete sync account?"
        description="This deletes your encrypted vault blob from the sync server and signs you out. Your local vault on this device stays intact."
        confirmLabel="Delete Sync Account"
        onConfirm={handleDeleteSyncAccount}
        onCancel={() => setShowDeleteSyncConfirm(false)}
      />

      {/* Floating toast ? fixed on screen with smooth enter/exit and a readable linger time */}
      {toast && (
        <div className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-[90] w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 md:bottom-6">
          <div
            key={toast.id}
            className={`${toast.leaving ? 'notice-toast-out' : 'notice-toast-in'} pointer-events-auto relative overflow-hidden rounded-2xl border p-3.5 backdrop-blur-xl ${
              toast.tone === 'error'
                ? 'border-red-500/25 bg-[#0A0506]/95 shadow-[0_18px_50px_rgba(0,0,0,0.92),0_0_26px_rgba(239,68,68,0.1)]'
                : 'border-[#00FF88]/25 bg-[#050806]/95 shadow-[0_18px_50px_rgba(0,0,0,0.92),0_0_26px_rgba(0,255,136,0.1)]'
            }`}
          >
            <div
              className={`pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent to-transparent ${
                toast.tone === 'error' ? 'via-red-500/70' : 'via-[#00FF88]/70'
              }`}
            />
            <div className="flex items-start gap-3">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                  toast.tone === 'error'
                    ? 'border-red-500/25 bg-red-500/10 text-red-300'
                    : 'border-[#00FF88]/25 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_18px_rgba(0,255,136,0.15)]'
                }`}
              >
                <FontAwesomeIcon
                  icon={toast.tone === 'error' ? faCircleExclamation : faCircleCheck}
                  className="h-4 w-4"
                />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-white">{toast.title}</p>
                {toast.detail && (
                  <p
                    className={`mt-0.5 break-words text-[11px] leading-relaxed ${
                      toast.tone === 'error' ? 'text-red-200/80' : 'text-neutral-400'
                    }`}
                  >
                    {toast.detail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={dismissToast}
                aria-label="Dismiss notification"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.03] text-neutral-500 transition-colors hover:border-white/15 hover:text-white cursor-pointer"
              >
                <FontAwesomeIcon icon={faXmark} className="h-3 w-3" />
              </button>
            </div>
            {toast.tone === 'success' && !toast.leaving && (
              <span className="notice-progress pointer-events-none absolute bottom-0 left-0 h-[2px] bg-[#00FF88]/70" />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
