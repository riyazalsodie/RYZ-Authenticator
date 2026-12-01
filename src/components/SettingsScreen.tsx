import React, { useState, useEffect } from 'react';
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
} from '@fortawesome/free-solid-svg-icons';
import { CustomDropdown } from './CustomDropdown';
import { UserProfile, SyncStatus } from '../types';
import {
  getAutostartInfo,
  getProtectionStatus,
  isMobile,
} from '../utils/platform';

export interface VaultSettings {
  autostart: boolean;
  minimize_to_tray: boolean;
  close_to_tray: boolean;
  auto_lock_minutes: number;
  clipboard_clear_seconds: number;
}

interface SettingsScreenProps {
  currentUser?: UserProfile | null;
  onSync?: () => Promise<void>;
  onLock?: () => void;
  onLogout?: () => void;
  onOpenSync?: () => void;
  isSyncing?: boolean;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  currentUser,
  onSync,
  onLock,
  onLogout,
  onOpenSync,
  isSyncing = false,
}) => {
  const [settings, setSettings] = useState<VaultSettings>({
    autostart: false,
    minimize_to_tray: true,
    close_to_tray: true,
    auto_lock_minutes: 5,
    clipboard_clear_seconds: 30,
  });
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);

  useEffect(() => {
    loadSettings();
    loadSyncStatus();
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
      showNotification('Encrypted vault synced');
    } catch (e: any) {
      setErrorMessage(e?.toString() || 'Sync failed');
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
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    try {
      await invoke('update_vault_settings', { settings: newSettings });
      showNotification('Settings saved successfully');
    } catch (err: any) {
      setErrorMessage(err?.toString() || 'Failed to save settings');
    }
  };

  const showNotification = (msg: string) => {
    setSavedMessage(msg);
    setErrorMessage(null);
    setTimeout(() => setSavedMessage(null), 3000);
  };

  const handleExportBackup = async () => {
    try {
      setLoading(true);
      const savedPath = await invoke<string | null>('export_vault_dialog');
      if (savedPath) {
        showNotification(`Encrypted vault exported to: ${savedPath}`);
      }
    } catch (err: any) {
      setErrorMessage('Export failed: ' + err?.toString());
    } finally {
      setLoading(false);
    }
  };

  const handleImportBackup = async () => {
    try {
      setLoading(true);
      const importedCount = await invoke<number | null>('import_vault_dialog');
      if (importedCount !== null && importedCount !== undefined) {
        showNotification(`Successfully restored ${importedCount} accounts from backup`);
        if (onSync) {
          await onSync();
          await loadSyncStatus();
        }
      }
    } catch (err: any) {
      setErrorMessage('Import failed: ' + err?.toString());
    } finally {
      setLoading(false);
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
          <span>APPLICATION & SECURITY SETTINGS</span>
        </h2>
        <p className="text-xs text-neutral-500 mt-1">
          Configure encrypted sync, system behavior, and encrypted backup parameters.
        </p>
      </div>

      {savedMessage && (
        <div className="flex items-center space-x-2 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs">
          <FontAwesomeIcon icon={faCircleCheck} className="w-4 h-4 flex-shrink-0" />
          <span>{savedMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-center space-x-2 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
          <FontAwesomeIcon icon={faCircleExclamation} className="w-4 h-4 flex-shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Account & Cloud Synchronization Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faCloud} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>Account & Encrypted Sync</span>
        </h3>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2 border-b border-white/5">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#00FF88]/10 border border-[#00FF88]/25 flex items-center justify-center text-[#00FF88] shrink-0">
              <FontAwesomeIcon icon={faUser} className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">
                {currentUser ? currentUser.username : 'Local Vault Session'}
              </p>
              <p className="text-xs text-neutral-400 truncate">
                {currentUser ? currentUser.email : 'Local offline mode (Encrypted sync optional)'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onLock && (
              <button
                type="button"
                onClick={onLock}
                className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition-all cursor-pointer"
              >
                <FontAwesomeIcon icon={faLock} className="w-3.5 h-3.5 text-neutral-400" />
                <span>Lock</span>
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-xs font-semibold text-red-400 transition-all cursor-pointer"
              >
                <FontAwesomeIcon icon={faRightFromBracket} className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>

        {/* Encrypted Sync Status */}
        <div className="pt-2 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-white flex items-center space-x-2">
                <FontAwesomeIcon icon={faCloud} className="w-3.5 h-3.5 text-[#00FF88]" />
                <span>Encrypted Vault Sync</span>
              </div>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {syncSignedIn
                  ? `Signed in as ${syncStatus?.email}${
                      syncStatus?.last_sync
                        ? ` · Last synced ${new Date(syncStatus.last_sync).toLocaleString()}`
                        : ' · Not synced yet'
                    }`
                  : syncStatus?.configured
                  ? 'Local-only mode. Sign in to enable encrypted sync.'
                  : 'Sync backend not configured in this build.'}
              </p>
            </div>
            {syncSignedIn && onSync && (
              <button
                type="button"
                onClick={handleSyncNow}
                disabled={isSyncing}
                className="flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl bg-[#00FF88]/10 hover:bg-[#00FF88]/20 border border-[#00FF88]/25 text-xs font-semibold text-[#00FF88] transition-all cursor-pointer disabled:opacity-50 shrink-0"
              >
                <FontAwesomeIcon
                  icon={faArrowsRotate}
                  className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                />
                <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
              </button>
            )}
            {!syncSignedIn && syncStatus?.configured && onOpenSync && (
              <button
                type="button"
                onClick={onOpenSync}
                className="flex items-center justify-center space-x-1.5 px-3 py-2 rounded-xl bg-[#00FF88] hover:bg-[#00E676] text-black text-xs font-bold transition-all cursor-pointer shrink-0"
              >
                <FontAwesomeIcon icon={faCloud} className="w-3.5 h-3.5" />
                <span>Sign In to Enable Sync</span>
              </button>
            )}
          </div>

          <div className="p-3 rounded-xl bg-white/[0.02] border border-[#00FF88]/15">
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              Sync stores one encrypted vault blob. Your master password never leaves this device, and the server cannot read your accounts.
            </p>
          </div>
        </div>
      </section>

      {/* System Integration Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faDesktop} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>System & Session Behavior</span>
        </h3>

        {/* Platform-Adaptive Autostart / Launch */}
        {getAutostartInfo().supported && (
          <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
            <div>
              <div className="text-xs font-semibold text-white flex items-center space-x-2">
                <FontAwesomeIcon icon={faPowerOff} className="w-3.5 h-3.5 text-neutral-400" />
                <span>{getAutostartInfo().title}</span>
              </div>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {getAutostartInfo().description}
              </p>
            </div>
            <button
              onClick={() => updateSetting('autostart', !settings.autostart)}
              className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none ${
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
            {/* Minimize to Tray */}
            <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
              <div>
                <div className="text-xs font-semibold text-white">Minimize to System Tray</div>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Keeps RYZ Auth running in taskbar notification tray when window is minimized.
                </p>
              </div>
              <button
                onClick={() => updateSetting('minimize_to_tray', !settings.minimize_to_tray)}
                className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none ${
                  settings.minimize_to_tray ? 'bg-[#00FF88]' : 'bg-neutral-800'
                }`}
              >
                <div
                  className={`bg-black w-4 h-4 rounded-full shadow-md transform transition-transform duration-200 ${
                    settings.minimize_to_tray ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Close to Tray */}
            <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
              <div>
                <div className="text-xs font-semibold text-white">Close to System Tray</div>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Closing the window hides it to system tray instead of terminating the process.
                </p>
              </div>
              <button
                onClick={() => updateSetting('close_to_tray', !settings.close_to_tray)}
                className={`w-11 h-6 shrink-0 flex items-center rounded-full p-1 transition-colors duration-200 focus:outline-none ${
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

        {/* Auto-Lock Timer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
          <div>
            <div className="text-xs font-semibold text-white flex items-center space-x-2">
              <FontAwesomeIcon icon={faClock} className="w-3.5 h-3.5 text-neutral-400" />
              <span>Vault Auto-Lock Inactivity</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Locks the vault and purges cryptographic keys from memory after inactivity.
            </p>
          </div>
          <div className="w-full sm:w-48 shrink-0">
            <CustomDropdown
              value={settings.auto_lock_minutes}
              onChange={(val) => updateSetting('auto_lock_minutes', Number(val))}
              options={[
                { value: 1, label: '1 Minute' },
                { value: 5, label: '5 Minutes (Default)' },
                { value: 15, label: '15 Minutes' },
                { value: 30, label: '30 Minutes' },
                { value: 0, label: 'Never (Not Recommended)' },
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
          <span>Security & Clipboard Protection</span>
        </h3>

        {/* Hardware / Biometric Protection Status */}
        <div className="flex items-center justify-between gap-3 py-2 border-b border-white/5">
          <div>
            <div className="text-xs font-semibold text-white flex items-center space-x-2">
              <FontAwesomeIcon icon={faFingerprint} className="w-3.5 h-3.5 text-[#00FF88]" />
              <span>{getProtectionStatus().title}</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              {getProtectionStatus().description}
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-[#00FF88]/10 border border-[#00FF88]/30 text-[10px] font-semibold text-[#00FF88] shadow-[0_0_12px_rgba(0,255,136,0.15)] shrink-0">
            ENABLED
          </span>
        </div>

        {/* Clipboard Clear Timeout */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
          <div>
            <div className="text-xs font-semibold text-white flex items-center space-x-2">
              <FontAwesomeIcon icon={faClipboard} className="w-3.5 h-3.5 text-neutral-400" />
              <span>Auto-Clear Clipboard</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Automatically erases copied OTP codes from system clipboard.
            </p>
          </div>
          <div className="w-full sm:w-48 shrink-0">
            <CustomDropdown
              value={settings.clipboard_clear_seconds}
              onChange={(val) => updateSetting('clipboard_clear_seconds', Number(val))}
              options={[
                { value: 10, label: '10 Seconds' },
                { value: 30, label: '30 Seconds (Default)' },
                { value: 60, label: '60 Seconds' },
              ]}
              size="sm"
            />
          </div>
        </div>
      </section>

      {/* Encrypted Backup & Restore Section */}
      <section className="space-y-4 rounded-2xl bg-[#030504] p-4 sm:p-5 border border-[#00FF88]/15 shadow-[0_0_30px_rgba(0,255,136,0.05)]">
        <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center space-x-2">
          <FontAwesomeIcon icon={faDownload} className="w-3.5 h-3.5 text-[#00FF88]" />
          <span>Encrypted Vault Backup & Restore</span>
        </h3>
        <p className="text-xs text-neutral-400">
          Backups are encrypted using <strong>XChaCha20-Poly1305</strong>. Plaintext secrets are never stored unencrypted in backups.
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            onClick={handleExportBackup}
            disabled={loading}
            className="flex items-center justify-center space-x-2 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 hover:border-[#00FF88]/40 transition-all hover:text-[#00FF88] flex-1 sm:flex-initial cursor-pointer"
          >
            <FontAwesomeIcon icon={faDownload} className="w-3.5 h-3.5 text-[#00FF88]" />
            <span>Export Encrypted Vault</span>
          </button>

          <button
            onClick={handleImportBackup}
            disabled={loading}
            className="flex items-center justify-center space-x-2 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 hover:border-[#00FF88]/40 transition-all hover:text-[#00FF88] flex-1 sm:flex-initial cursor-pointer"
          >
            <FontAwesomeIcon icon={faUpload} className="w-3.5 h-3.5 text-neutral-400" />
            <span>Restore From Backup</span>
          </button>
        </div>
      </section>
    </div>
  );
};
