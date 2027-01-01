import React, { useState, useEffect, useRef, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { writeText as writeNativeClipboard } from '@tauri-apps/plugin-clipboard-manager';
import { ActiveAccount, VaultStatus, ViewMode, UserProfile, SyncAuthResult, DEFAULT_GROUPS } from './types';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { AccountCard } from './components/AccountCard';
import { AddAccountModal } from './components/AddAccountModal';
import { EditAccountModal } from './components/EditAccountModal';
import { AuthModal } from './components/AuthModal';
import { BulkActionBar } from './components/BulkActionBar';
import { ConfirmModal } from './components/ConfirmModal';
import { OnboardingModal } from './components/OnboardingModal';
import { ActionButton } from './components/ActionButton';
import { SettingsScreen, VaultSettings } from './components/SettingsScreen';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faKey,
  faFolder,
  faFolderPlus,
  faInbox,
  faLayerGroup,
  faTrash,
  faPlus,
  faMagnifyingGlass,
  faXmark,
  faLock,
  faCircleCheck,
  faCircleExclamation,
  faGripVertical,
} from '@fortawesome/free-solid-svg-icons';
import { isMobile } from './utils/platform';
import { SelectBoxGlyph } from './components/SelectionGlyph';

export const App: React.FC = () => {
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>({ exists: false, is_unlocked: false });
  const [authInitialMode, setAuthInitialMode] = useState<
    'local-unlock' | 'local-setup' | 'cloud-login' | 'cloud-register'
  >('local-unlock');
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [accounts, setAccounts] = useState<ActiveAccount[]>([]);
  const [currentView, setCurrentView] = useState<ViewMode>('all');
  const [selectedGroupTab, setSelectedGroupTab] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<ActiveAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [notice, setNotice] = useState<{
    id: number;
    tone: 'info' | 'error';
    text: string;
    leaving?: boolean;
  } | null>(null);
  const [userCreatedGroups, setUserCreatedGroups] = useState<string[]>([]);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectedIdsRef = useRef<Set<string>>(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [bulkDeletingIds, setBulkDeletingIds] = useState<Set<string>>(new Set());
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [isRenamingGroup, setIsRenamingGroup] = useState(false);
  const [renameGroupValue, setRenameGroupValue] = useState('');
  const [showDeleteGroupConfirm, setShowDeleteGroupConfirm] = useState(false);
  const [draggedAccountId, setDraggedAccountId] = useState<string | null>(null);
  const [movedAccountId, setMovedAccountId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragOverPosition, setDragOverPosition] = useState<'before' | 'after' | null>(null);
  const [dragGhostPos, setDragGhostPos] = useState<{ x: number; y: number } | null>(null);

  // Debounced & Rate-Limited Auto-Sync refs
  const syncDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncSignedInRef = useRef<boolean>(false);
  const lastSyncTimestampRef = useRef<number>(0);
  const syncTimestampsWindowRef = useRef<number[]>([]);
  const clipboardClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const lastActivityReportRef = useRef<number>(0);
  const sweepSelectRef = useRef<{ active: boolean; selectValue: boolean } | null>(null);
  const sweepLastPointRef = useRef<{ x: number; y: number } | null>(null);
  const noticeAutoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const movedClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);

  const clearSyncDebounce = () => {
    if (syncDebounceTimerRef.current) {
      clearTimeout(syncDebounceTimerRef.current);
      syncDebounceTimerRef.current = null;
    }
  };

  const clearNoticeTimers = () => {
    if (noticeAutoTimerRef.current) {
      clearTimeout(noticeAutoTimerRef.current);
      noticeAutoTimerRef.current = null;
    }
    if (noticeExitTimerRef.current) {
      clearTimeout(noticeExitTimerRef.current);
      noticeExitTimerRef.current = null;
    }
  };

  const beginNoticeExit = () => {
    if (noticeAutoTimerRef.current) {
      clearTimeout(noticeAutoTimerRef.current);
      noticeAutoTimerRef.current = null;
    }
    if (noticeExitTimerRef.current) clearTimeout(noticeExitTimerRef.current);
    setNotice((prev) => (prev ? { ...prev, leaving: true } : prev));
    noticeExitTimerRef.current = setTimeout(() => {
      setNotice(null);
      noticeExitTimerRef.current = null;
    }, 220);
  };

  const dismissNotice = () => {
    if (noticeExitTimerRef.current) return;
    beginNoticeExit();
  };

  const showNotice = (tone: 'info' | 'error', text: string) => {
    clearNoticeTimers();
    setNotice({ id: Date.now(), tone, text, leaving: false });
    noticeAutoTimerRef.current = setTimeout(() => {
      beginNoticeExit();
    }, 3400);
  };

  const runAutoBackup = async (force = false) => {
    try {
      const saved = await invoke<string | null>('run_auto_backup', { force });
      if (force && saved) showNotice('info', `Encrypted backup saved to ${saved}`);
      else if (saved) showNotice('info', 'Daily encrypted auto-backup saved.');
    } catch (err) {
      if (force) showNotice('error', err?.toString() || 'Auto-backup failed.');
    }
  };

  // Clean up clipboard clear timer when the app unmounts.
  useEffect(() => {
    return () => {
      if (clipboardClearTimerRef.current) {
        clearTimeout(clipboardClearTimerRef.current);
        clipboardClearTimerRef.current = null;
      }
      clearSyncDebounce();
      clearNoticeTimers();
      if (movedClearTimerRef.current) {
        clearTimeout(movedClearTimerRef.current);
        movedClearTimerRef.current = null;
      }
    };
  }, []);

  // Show the quick tour once when the app opens, before any login/unlock happens.
  // The seen flag is stored natively in app data (works even if WebView localStorage is blocked).
  useEffect(() => {
    if (loading) return;
    let cancelled = false;
    invoke<boolean>('get_onboarding_seen')
      .then((seen) => {
        if (!cancelled && !seen) setShowOnboarding(true);
      })
      .catch(() => {
        if (!cancelled) setShowOnboarding(true);
      });
    return () => {
      cancelled = true;
    };
  }, [loading]);

  // Tray "Lock Vault" and other backend-initiated locks notify the frontend.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen('vault-locked', () => {
      clearSyncDebounce();
      clearSelectionState();
      setIsAddModalOpen(false);
      setIsEditModalOpen(false);
      setEditingAccount(null);
      setVaultStatus((prev) => ({ ...prev, is_unlocked: false }));
      setAccounts([]);
    }).then((fn) => {
      unlisten = fn;
    }).catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Debounce search query (200ms)
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 200);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Consolidated set of all known groups (defaults + user created + accounts),
  // deduplicated case-insensitively so "Work" and "work" never create two tabs.
  const allKnownGroups = (() => {
    const byLower = new Map<string, string>();
    for (const group of [
      ...DEFAULT_GROUPS,
      ...userCreatedGroups,
      ...accounts.map((a) => a.group_id).filter((g): g is string => !!g && g.trim().length > 0),
    ]) {
      const trimmed = group.trim();
      const key = trimmed.toLowerCase();
      if (trimmed && !byLower.has(key)) byLower.set(key, trimmed);
    }
    return Array.from(byLower.values());
  })();

  // Bidirectional Cloud Synchronization (Rate-limited & Safe)
  const handleSyncCloud = useCallback(async (throwOnError = false) => {
    if (!currentUser || !syncSignedInRef.current) {
      if (throwOnError) throw new Error('Sign in to enable encrypted sync.');
      return;
    }
    const now = Date.now();
    // Sliding window rate limiter: max 8 syncs per 60s
    syncTimestampsWindowRef.current = syncTimestampsWindowRef.current.filter(
      (ts) => now - ts < 60000
    );
    if (syncTimestampsWindowRef.current.length >= 8) {
      if (throwOnError) throw new Error('Too many sync requests. Please wait a minute.');
      return;
    }
    // Minimum 1200ms gap between sync calls
    if (now - lastSyncTimestampRef.current < 1200) {
      if (throwOnError) throw new Error('Please wait a moment before syncing again.');
      return;
    }

    lastSyncTimestampRef.current = now;
    syncTimestampsWindowRef.current.push(now);
    setIsSyncing(true);
    try {
      await invoke('sync_now');
      const activeCodes = await invoke<ActiveAccount[]>('get_active_codes');
      setAccounts(activeCodes);
    } catch (err) {
      console.error('Encrypted auto-sync error:', err);
      if (throwOnError) throw err;
    } finally {
      setIsSyncing(false);
    }
  }, [currentUser]);

  // Debounced Auto-Sync triggered automatically every time the user edits/adds/deletes
  const scheduleAutoSync = useCallback(() => {
    if (syncDebounceTimerRef.current) {
      clearTimeout(syncDebounceTimerRef.current);
    }
    syncDebounceTimerRef.current = setTimeout(() => {
      syncDebounceTimerRef.current = null;
      handleSyncCloud();
    }, 900);
  }, [handleSyncCloud]);

  // Quick 1-click direct group assignment for AccountCard (Auto-Syncs on Edit)
  const handleAssignGroup = async (accountId: string, groupId: string | null) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (!acc) return;
    try {
      await invoke('edit_account', {
        id: acc.id,
        issuer: acc.issuer,
        label: acc.label,
        newSecret: null,
        algorithm: acc.algorithm,
        digits: acc.digits,
        period: acc.period,
        groupId: groupId || null,
      });
      await fetchCodes();
      scheduleAutoSync();
    } catch (err) {
      console.error('Group update failed:', err);
      showNotice('error', err?.toString() || 'Could not update the account group.');
    }
  };

  const handleCreateGroup = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!allKnownGroups.some((g) => g.toLowerCase() === trimmed.toLowerCase())) {
      setUserCreatedGroups((prev) => [...prev, trimmed]);
    }
    setSelectedGroupTab(trimmed);
    setNewGroupName('');
    setIsCreatingGroup(false);
  };

  // Poll vault status on mount (cancellation flag prevents duplicate StrictMode runs)
  const fetchCodes = async () => {
    try {
      const activeCodes = await invoke<ActiveAccount[]>('get_active_codes');
      setAccounts(activeCodes);
    } catch (err) {
      console.error('Failed to fetch active codes:', err);
    }
  };

  const checkStatus = async (isCancelled: () => boolean = () => false) => {
    try {
      const status = await invoke<VaultStatus>('check_vault_status');
      if (isCancelled()) return;
      setVaultStatus(status);
      syncSignedInRef.current = !!status.sync_signed_in;
      if (status.user) {
        setCurrentUser(status.user);
      }
      if (status.is_unlocked) {
        await fetchCodes();
        runAutoBackup();
        if (status.user && status.sync_signed_in) {
          try {
            await invoke('sync_now');
            await fetchCodes();
          } catch (syncError) {
            console.error('Initial encrypted sync failed:', syncError);
          }
        }
      } else {
        // Attempt OS-credential automatic login if a session was remembered
        try {
          const autoProfile = await invoke<UserProfile | null>('try_auto_login');
          if (autoProfile && !isCancelled()) {
            const refreshed = await invoke<VaultStatus>('check_vault_status');
            setVaultStatus(refreshed);
            syncSignedInRef.current = !!refreshed.sync_signed_in;
            setCurrentUser(autoProfile);
            await fetchCodes();
            runAutoBackup();
          }
        } catch (e) {
          console.log('No persistent session found or device signature changed');
        }
      }
    } catch (err) {
      console.error('Failed to query vault status:', err);
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  };

  useEffect(() => {
    try {
      document.documentElement.style.fontSize = localStorage.getItem('ryz_compact_v1') === '1' ? '14px' : '';
    } catch {}
    let blockScreens = true;
    try {
      blockScreens = localStorage.getItem('ryz_block_screenshots') !== '0';
    } catch {}
    invoke('set_secure_screen', { enabled: blockScreens }).catch(() => {});
    let cancelled = false;
    checkStatus(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, []);

  // Synchronized 1-second interval to refresh OTP countdown and codes + 30s background Auto-Sync + Inactivity Auto-Lock
  useEffect(() => {
    if (!vaultStatus.is_unlocked) return;

    // Unlocking starts a fresh idle window; otherwise time spent on the lock
    // screen counts against auto-lock and locks again right after unlock.
    lastActivityRef.current = Date.now();

    const updateActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - lastActivityReportRef.current > 5000) {
        lastActivityReportRef.current = now;
        invoke('touch_activity').catch(() => {});
      }
    };
    window.addEventListener('mousemove', updateActivity, { passive: true });
    window.addEventListener('keydown', updateActivity, { passive: true });
    window.addEventListener('touchstart', updateActivity, { passive: true });
    window.addEventListener('click', updateActivity, { passive: true });

    let tickCount = 0;
    let tickInFlight = false;
    const interval = setInterval(async () => {
      if (tickInFlight) return;
      if (document.hidden) return;
      tickInFlight = true;
      try {
        tickCount += 1;
        await fetchCodes();

        // Background auto-sync and daily backup check every 25 seconds
        if (tickCount % 25 === 0) {
          handleSyncCloud();
          runAutoBackup();
        }

        // Check inactivity auto-lock every 10 seconds
        if (tickCount % 10 === 0) {
          try {
            const s = await invoke<VaultSettings>('get_vault_settings');
            if (s.auto_lock_minutes > 0) {
              const idleMs = Date.now() - lastActivityRef.current;
              if (idleMs >= s.auto_lock_minutes * 60 * 1000) {
                clearSyncDebounce();
                await invoke('lock_vault');
                clearSelectionState();
                setIsAddModalOpen(false);
                setIsEditModalOpen(false);
                setEditingAccount(null);
                setVaultStatus((prev) => ({ ...prev, is_unlocked: false }));
                setAccounts([]);
              }
            }
          } catch {
            // Ignore settings poll error
          }
        }
      } finally {
        tickInFlight = false;
      }
    }, 1000);

    return () => {
      clearInterval(interval);
      window.removeEventListener('mousemove', updateActivity);
      window.removeEventListener('keydown', updateActivity);
      window.removeEventListener('touchstart', updateActivity);
      window.removeEventListener('click', updateActivity);
    };
  }, [vaultStatus.is_unlocked, handleSyncCloud]);

  // Local-First Auth Handlers: Unlock & Setup offline vault
  const handleLocalUnlock = async (pass: string, rememberMe: boolean) => {
    await invoke('unlock_vault', {
      password: pass,
      rememberMe,
    });
    const status = await invoke<VaultStatus>('check_vault_status');
    setVaultStatus(status);
    syncSignedInRef.current = !!status.sync_signed_in;
    setAuthInitialMode('local-unlock');
    if (status.user) {
      setCurrentUser(status.user);
    }
    await fetchCodes();
    runAutoBackup();
  };

  const handleLocalSetup = async (pass: string, rememberMe: boolean) => {
    await invoke('setup_master_password', {
      password: pass,
      rememberMe,
    });
    const status = await invoke<VaultStatus>('check_vault_status');
    setVaultStatus(status);
    syncSignedInRef.current = !!status.sync_signed_in;
    setAuthInitialMode('local-unlock');
    if (status.user) {
      setCurrentUser(status.user);
    }
    await fetchCodes();
    runAutoBackup();
  };

  // Encrypted Sync Auth Handlers: Login & Register (Optional)
  const handleLogin = async (email: string, pass: string, rememberMe: boolean) => {
    const result = await invoke<SyncAuthResult>('sync_login', {
      email,
      password: pass,
      rememberMe,
    });
    setCurrentUser(result.profile);
    syncSignedInRef.current = true;
    setAuthInitialMode('local-unlock');
    setVaultStatus({
      exists: true,
      is_unlocked: true,
      user: result.profile,
      sync_configured: true,
      sync_signed_in: true,
    });
    await fetchCodes();
    runAutoBackup();
  };

  const handleRegister = async (username: string, email: string, pass: string, rememberMe: boolean) => {
    const result = await invoke<SyncAuthResult>('sync_register', {
      username,
      email,
      password: pass,
      rememberMe,
    });
    setCurrentUser(result.profile);
    syncSignedInRef.current = result.signed_in;
    setAuthInitialMode('local-unlock');
    setVaultStatus({
      exists: true,
      is_unlocked: true,
      user: result.profile,
      sync_configured: true,
      sync_signed_in: result.signed_in,
    });
    await fetchCodes();
    runAutoBackup();
    if (result.needs_email_confirmation) {
      showNotice(
        'info',
        'Account created. Check your email to confirm it, then sign in to finish enabling sync. Your vault is available locally in the meantime.'
      );
    }
  };

  const handleUnlockWindowsHello = async () => {
    await invoke('unlock_with_windows_hello');
    const status = await invoke<VaultStatus>('check_vault_status');
    setVaultStatus(status);
    syncSignedInRef.current = !!status.sync_signed_in;
    setAuthInitialMode('local-unlock');
    if (status.user) {
      setCurrentUser(status.user);
    }
    await fetchCodes();
    runAutoBackup();
  };

  const handleUnlockAndroidBiometric = async () => {
    await invoke('unlock_with_android_biometric');
    const status = await invoke<VaultStatus>('check_vault_status');
    setVaultStatus(status);
    syncSignedInRef.current = !!status.sync_signed_in;
    setAuthInitialMode('local-unlock');
    if (status.user) {
      setCurrentUser(status.user);
    }
    await fetchCodes();
    runAutoBackup();
  };

  const clearSelectionState = () => {
    sweepSelectRef.current = null;
    sweepLastPointRef.current = null;
    setSelectionMode(false);
    setSelectedIds(new Set());
    setBulkDeletingIds(new Set());
    setShowBulkDeleteConfirm(false);
  };

  useEffect(() => {
    clearSelectionState();
  }, [currentView]);

  useEffect(() => {
    if (!selectionMode) return;
    const stopSweep = () => {
      sweepSelectRef.current = null;
      sweepLastPointRef.current = null;
    };
    const sweepAtPoint = (clientX: number, clientY: number) => {
      const sweep = sweepSelectRef.current;
      if (!sweep?.active) return;
      const target = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      const card = target?.closest<HTMLElement>('[data-account-id]');
      const id = card?.dataset.accountId;
      if (!id) return;
      setSelectedIds((prev) => {
        if (prev.has(id) === sweep.selectValue) return prev;
        const next = new Set(prev);
        if (sweep.selectValue) next.add(id);
        else next.delete(id);
        return next;
      });
    };
    const onPointerMove = (event: PointerEvent) => {
      const sweep = sweepSelectRef.current;
      if (!sweep?.active) return;
      // If the mouse was released outside the window, the next move has no
      // primary-button bit set; end the sweep instead of selecting on hover.
      if (event.pointerType !== 'touch' && (event.buttons & 1) === 0) {
        stopSweep();
        return;
      }
      const last = sweepLastPointRef.current;
      if (last) {
        // Sample intermediate points along the drag path so a fast mouse sweep
        // cannot skip cards between two pointer events.
        const dx = event.clientX - last.x;
        const dy = event.clientY - last.y;
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 8));
        for (let step = 1; step <= steps; step += 1) {
          sweepAtPoint(last.x + (dx * step) / steps, last.y + (dy * step) / steps);
        }
      } else {
        sweepAtPoint(event.clientX, event.clientY);
      }
      sweepLastPointRef.current = { x: event.clientX, y: event.clientY };
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !showBulkDeleteConfirm) {
        clearSelectionState();
      }
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopSweep);
    window.addEventListener('pointercancel', stopSweep);
    window.addEventListener('blur', stopSweep);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopSweep);
      window.removeEventListener('pointercancel', stopSweep);
      window.removeEventListener('blur', stopSweep);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectionMode, showBulkDeleteConfirm]);

  const handleLock = async () => {
    clearSyncDebounce();
    await invoke('lock_vault');
    clearSelectionState();
    setIsAddModalOpen(false);
    setIsEditModalOpen(false);
    setEditingAccount(null);
    setVaultStatus((prev) => ({ ...prev, is_unlocked: false }));
    setAccounts([]);
  };

  const handleOpenSync = async () => {
    setAuthInitialMode('cloud-login');
    await handleLock();
  };

  const handleLogout = async () => {
    clearSyncDebounce();
    await invoke('logout_user');
    clearSelectionState();
    const status = await invoke<VaultStatus>('check_vault_status');
    setVaultStatus(status);
    syncSignedInRef.current = !!status.sync_signed_in;
    setAuthInitialMode('local-unlock');
    setCurrentUser(null);
    setAccounts([]);
  };

  const handleResetVault = async () => {
    // Sign out of sync first so resetting the local vault cannot leave a stale session behind.
    clearSyncDebounce();
    clearSelectionState();
    setIsAddModalOpen(false);
    setIsEditModalOpen(false);
    setEditingAccount(null);
    try {
      await invoke('logout_user');
    } catch {}
    await invoke('reset_vault');
    syncSignedInRef.current = false;
    setAuthInitialMode('local-setup');
    setCurrentUser(null);
    setVaultStatus({ exists: false, is_unlocked: false, user: null });
    setAccounts([]);
  };

  const handleAddAccount = async (payload: {
    issuer: string;
    label: string;
    secret: string;
    algorithm: 'SHA1' | 'SHA256' | 'SHA512';
    digits: number;
    period: number;
    is_steam?: boolean;
    group?: string | null;
  }) => {
    await invoke('add_account', {
      issuer: payload.issuer,
      label: payload.label,
      secret: payload.secret,
      algorithm: payload.algorithm,
      digits: payload.digits,
      period: payload.period,
      isHotp: false,
      isSteam: payload.is_steam ?? false,
      groupId: payload.group || null,
    });
    await fetchCodes();
    scheduleAutoSync();
  };

  const handleDeleteAccount = async (id: string) => {
    try {
      await invoke('delete_account', { id });
    } catch (err) {
      console.error('Delete account failed:', err);
      showNotice('error', err?.toString() || 'Could not delete the account.');
      throw err;
    }
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    await fetchCodes();
    scheduleAutoSync();
  };

  const handleEditAccount = async (payload: {
    id: string;
    issuer: string;
    label: string;
    new_secret?: string;
    algorithm?: 'SHA1' | 'SHA256' | 'SHA512';
    digits?: number;
    period?: number;
    group_id?: string | null;
  }) => {
    try {
      await invoke('edit_account', {
        id: payload.id,
        issuer: payload.issuer,
        label: payload.label,
        newSecret: payload.new_secret || null,
        algorithm: payload.algorithm || null,
        digits: payload.digits || null,
        period: payload.period || null,
        groupId: payload.group_id !== undefined ? payload.group_id : null,
      });
    } catch (err) {
      console.error('Edit account failed:', err);
      showNotice('error', err?.toString() || 'Could not update the account.');
      throw err;
    }
    await fetchCodes();
    scheduleAutoSync();
  };

  const handleToggleFavorite = async (id: string) => {
    try {
      await invoke('toggle_favorite', { id });
      await fetchCodes();
      scheduleAutoSync();
    } catch (err) {
      console.error('Toggle favorite failed:', err);
      showNotice('error', err?.toString() || 'Could not update the favorite.');
    }
  };

  const handleToggleCopyLock = async (id: string) => {
    try {
      const locked = await invoke<boolean>('toggle_copy_lock', { id });
      await fetchCodes();
      scheduleAutoSync();
      showNotice('info', locked ? 'Copying locked for this account.' : 'Copying unlocked for this account.');
    } catch (err) {
      showNotice('error', err?.toString() || 'Could not update copy lock.');
    }
  };

  const animateReorder = (nextAccounts: ActiveAccount[], movedId: string) => {
    if (movedClearTimerRef.current) clearTimeout(movedClearTimerRef.current);
    setMovedAccountId(movedId);
    movedClearTimerRef.current = setTimeout(() => {
      setMovedAccountId(null);
      movedClearTimerRef.current = null;
    }, 520);

    const startViewTransition = (document as any).startViewTransition;
    if (typeof startViewTransition === 'function') {
      startViewTransition.call(document, () => {
        flushSync(() => setAccounts(nextAccounts));
      });
    } else {
      setAccounts(nextAccounts);
    }
  };

  const applyReorderIds = async (orderedIds: string[], movedId: string) => {
    const next = orderedIds
      .map((id) => accounts.find((a) => a.id === id))
      .filter((a): a is ActiveAccount => !!a);
    if (next.length !== accounts.length) {
      return;
    }
    animateReorder(next, movedId);
    try {
      await invoke('reorder_accounts', { ids: orderedIds });
      scheduleAutoSync();
    } catch (err) {
      showNotice('error', err?.toString() || 'Could not reorder accounts.');
      await fetchCodes();
    }
  };

  const startPointerReorder = (id: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (selectionMode) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!accounts.some((a) => a.id === id)) return;

    const scroller = event.currentTarget.closest('main') as HTMLElement | null;
    const orderedIdsAtStart = accounts.map((a) => a.id);
    let currentInsert: { beforeId?: string; afterId?: string } | null = null;
    let currentOverId: string | null = null;
    let currentOverPos: 'before' | 'after' | null = null;

    setDraggedAccountId(id);
    setDragOverId(null);
    setDragOverPosition(null);
    setDragGhostPos({ x: event.clientX, y: event.clientY });
    document.body.classList.add('reorder-dragging');

    const updateDropTarget = (clientY: number) => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-account-id]'))
        .filter((el) => el.dataset.accountId && el.dataset.accountId !== id)
        .map((el) => ({ id: el.dataset.accountId as string, rect: el.getBoundingClientRect() }))
        .filter((item) => item.rect.height > 0)
        .sort((a, b) => a.rect.top - b.rect.top);

      if (cards.length === 0) {
        currentInsert = null;
        if (currentOverId !== null) {
          currentOverId = null;
          currentOverPos = null;
          setDragOverId(null);
          setDragOverPosition(null);
        }
        return;
      }

      // Determine insertion boundary from pointer Y relative to card midpoints.
      // This works when the pointer is over a card, in the gap between two cards,
      // or in empty space above/below the list.
      let beforeId: string | undefined;
      for (const card of cards) {
        const mid = card.rect.top + card.rect.height / 2;
        if (clientY < mid) {
          beforeId = card.id;
          break;
        }
      }
      if (beforeId) {
        currentInsert = { beforeId };
      } else {
        currentInsert = { afterId: cards[cards.length - 1].id };
      }

      // Highlight the card whose edge the insertion line attaches to.
      const anchorId = beforeId ?? cards[cards.length - 1].id;
      const anchorPos: 'before' | 'after' = beforeId ? 'before' : 'after';
      if (anchorId !== currentOverId || anchorPos !== currentOverPos) {
        currentOverId = anchorId;
        currentOverPos = anchorPos;
        setDragOverId(anchorId);
        setDragOverPosition(anchorPos);
      }
    };

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      if (dragGhostRef.current) {
        dragGhostRef.current.style.transform = `translate3d(${ev.clientX + 14}px, ${ev.clientY + 14}px, 0)`;
      }
      updateDropTarget(ev.clientY);
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const edge = 90;
        if (ev.clientY < rect.top + edge) scroller.scrollTop -= 18;
        else if (ev.clientY > rect.bottom - edge) scroller.scrollTop += 18;
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.body.classList.remove('reorder-dragging');
      setDraggedAccountId(null);
      setDragOverId(null);
      setDragOverPosition(null);
      setDragGhostPos(null);
    };

    const onUp = async () => {
      const insert = currentInsert;
      cleanup();
      if (!insert) return;
      const base = orderedIdsAtStart.filter((item) => item !== id);
      let insertIndex = -1;
      if (insert.beforeId) {
        insertIndex = base.indexOf(insert.beforeId);
      } else if (insert.afterId) {
        const idx = base.indexOf(insert.afterId);
        insertIndex = idx >= 0 ? idx + 1 : -1;
      }
      if (insertIndex < 0) return;
      const originalIndex = orderedIdsAtStart.indexOf(id);
      // Inserting at the same position or at the boundary next to itself is a no-op.
      if (insertIndex === originalIndex) return;
      const ids = [...base];
      ids.splice(insertIndex, 0, id);
      if (ids.join('|') === orderedIdsAtStart.join('|')) return;
      await applyReorderIds(ids, id);
    };

    const onCancel = () => cleanup();

    updateDropTarget(event.clientY);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleCopyCode = async (code: string, accountId: string) => {
    const targetAccount = accounts.find((a) => a.id === accountId);
    if (targetAccount?.copy_locked) {
      showNotice('error', 'Copying is locked for this account. Unlock it from the card first.');
      return;
    }
    let copied = false;
    try {
      await writeNativeClipboard(code);
      copied = true;
    } catch {
      try {
        await navigator.clipboard.writeText(code);
        copied = true;
      } catch {
        try {
          const el = document.createElement('textarea');
          el.value = code;
          el.style.position = 'fixed';
          el.style.opacity = '0';
          document.body.appendChild(el);
          el.select();
          const ok = document.execCommand('copy');
          document.body.removeChild(el);
          copied = ok;
        } catch (e) {
          console.error('Clipboard copy failed:', e);
        }
      }
    }

    if (!copied) return;

    try {
      await invoke('note_copied_code', { code });
    } catch {}

    // HOTP accounts advance their counter on use.
    const account = accounts.find((a) => a.id === accountId);
    if (account?.is_hotp) {
      try {
        await invoke('increment_hotp_counter', { id: accountId });
        await fetchCodes();
        scheduleAutoSync();
      } catch (err) {
        console.error('HOTP counter increment failed:', err);
      }
    }

    // Security feature: auto-clear only if the clipboard still holds this code.
    if (clipboardClearTimerRef.current) {
      clearTimeout(clipboardClearTimerRef.current);
    }
    try {
      const s = await invoke<VaultSettings>('get_vault_settings');
      const clearSecs = s.clipboard_clear_seconds > 0 ? s.clipboard_clear_seconds : 30;
      clipboardClearTimerRef.current = setTimeout(async () => {
        clipboardClearTimerRef.current = null;
        try {
          await invoke('clear_clipboard_if_matches', { expected: code });
        } catch {}
      }, clearSecs * 1000);
    } catch {
      // No settings available; leave clipboard untouched rather than guessing.
    }
  };

  // Filter accounts based on debounced search query and current view
  const filteredAccounts = accounts.filter((acc) => {
    const q = debouncedSearchQuery.toLowerCase();
    const matchesSearch =
      acc.issuer.toLowerCase().includes(q) ||
      acc.label.toLowerCase().includes(q) ||
      (acc.group_id && acc.group_id.toLowerCase().includes(q));

    if (!matchesSearch) return false;

    if (currentView === 'favorites') {
      return acc.is_favorite;
    }

    return true;
  });

  const groupFilteredAccounts = accounts.filter((acc) => {
    const q = debouncedSearchQuery.toLowerCase();
    const matchesSearch =
      acc.issuer.toLowerCase().includes(q) ||
      acc.label.toLowerCase().includes(q) ||
      (acc.group_id && acc.group_id.toLowerCase().includes(q));
    if (!matchesSearch) return false;
    if (selectedGroupTab === 'ALL') return true;
    if (selectedGroupTab === 'UNTAGGED') return !acc.group_id;
    return acc.group_id?.toLowerCase() === selectedGroupTab.toLowerCase();
  });

  const visibleAccountIds =
    currentView === 'groups'
      ? groupFilteredAccounts.map((account) => account.id)
      : filteredAccounts.map((account) => account.id);
  // Keep bulk selection scoped to accounts that are currently visible after filtering.
  useEffect(() => {
    if (!selectionMode) return;
    const visible = new Set(visibleAccountIds);
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visible.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearchQuery, selectedGroupTab, currentView, accounts.length, selectionMode]);

  const selectedAccounts = accounts.filter((account) => selectedIds.has(account.id));
  const allVisibleSelected =
    visibleAccountIds.length > 0 && visibleAccountIds.every((id) => selectedIds.has(id));
  const allSelectedFavorite =
    selectedAccounts.length > 0 && selectedAccounts.every((account) => account.is_favorite);

  const handleToggleSelectionMode = () => {
    if (selectionMode) {
      clearSelectionState();
    } else {
      setSelectedIds(new Set());
      setSelectionMode(true);
    }
  };

  const handleToggleSelectAccount = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectionPointerDown = (id: string, clientX: number, clientY: number) => {
    const selectValue = !selectedIdsRef.current.has(id);
    sweepSelectRef.current = { active: true, selectValue };
    sweepLastPointRef.current = { x: clientX, y: clientY };
    setSelectedIds((prev) => {
      if (prev.has(id) === selectValue) return prev;
      const next = new Set(prev);
      if (selectValue) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleAccountIds.forEach((id) => next.delete(id));
      } else {
        visibleAccountIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleBulkAssignGroup = async (groupId: string | null) => {
    const targets = accounts.filter((account) => selectedIds.has(account.id));
    if (targets.length === 0) return;
    try {
      for (const acc of targets) {
        await invoke('edit_account', {
          id: acc.id,
          issuer: acc.issuer,
          label: acc.label,
          newSecret: null,
          algorithm: acc.algorithm,
          digits: acc.digits,
          period: acc.period,
          groupId: groupId || null,
        });
      }
      await fetchCodes();
      scheduleAutoSync();
    } catch (err) {
      console.error('Bulk group update failed:', err);
    }
  };

  const handleBulkToggleFavorite = async () => {
    const targets = accounts.filter((account) => selectedIds.has(account.id));
    if (targets.length === 0) return;
    const desired = !targets.every((account) => account.is_favorite);
    try {
      for (const acc of targets) {
        if (acc.is_favorite !== desired) {
          await invoke('toggle_favorite', { id: acc.id });
        }
      }
      await fetchCodes();
      scheduleAutoSync();
    } catch (err) {
      console.error('Bulk favorite update failed:', err);
    }
  };

  const handleBulkDelete = async () => {
    const targets = accounts.filter((account) => selectedIds.has(account.id));
    if (targets.length === 0) {
      setShowBulkDeleteConfirm(false);
      return;
    }
    setShowBulkDeleteConfirm(false);
    setBulkDeletingIds(new Set(targets.map((account) => account.id)));
    await new Promise((resolve) => setTimeout(resolve, 1040));
    for (const acc of targets) {
      try {
        await invoke('delete_account', { id: acc.id });
      } catch (err) {
        console.error('Bulk delete failed for account:', acc.id, err);
      }
    }
    setBulkDeletingIds(new Set());
    setSelectedIds(new Set());
    setSelectionMode(false);
    await fetchCodes();
    scheduleAutoSync();
  };

  const handleRenameGroup = async () => {
    const trimmed = renameGroupValue.trim();
    if (!trimmed || selectedGroupTab === 'ALL' || selectedGroupTab === 'UNTAGGED') return;
    try {
      const count = await invoke<number>('rename_group', {
        oldName: selectedGroupTab,
        newName: trimmed,
      });
      setUserCreatedGroups((prev) => {
        const next = prev.map((g) => (g.toLowerCase() === selectedGroupTab.toLowerCase() ? trimmed : g));
        if (!next.some((g) => g.toLowerCase() === trimmed.toLowerCase())) next.push(trimmed);
        return next;
      });
      setSelectedGroupTab(trimmed);
      setIsRenamingGroup(false);
      setRenameGroupValue('');
      await fetchCodes();
      scheduleAutoSync();
      showNotice('info', `Renamed group on ${count} account${count === 1 ? '' : 's'}.`);
    } catch (err) {
      showNotice('error', err?.toString() || 'Could not rename group.');
    }
  };

  const handleDeleteGroup = async () => {
    if (selectedGroupTab === 'ALL' || selectedGroupTab === 'UNTAGGED') return;
    try {
      const count = await invoke<number>('delete_group', { name: selectedGroupTab });
      setUserCreatedGroups((prev) => prev.filter((g) => g.toLowerCase() !== selectedGroupTab.toLowerCase()));
      setSelectedGroupTab('ALL');
      setShowDeleteGroupConfirm(false);
      await fetchCodes();
      scheduleAutoSync();
      showNotice('info', `Removed group from ${count} account${count === 1 ? '' : 's'}.`);
    } catch (err) {
      showNotice('error', err?.toString() || 'Could not delete group.');
    }
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div className="flex-1 flex items-center justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-[#00FF88] border-t-transparent animate-spin"></div>
        </div>
      );
    }

    // 1. Auth Screen: Local Vault (Default) or Cloud Sync
    if (!vaultStatus.is_unlocked) {
      return (
        <div className="flex-1 relative overflow-hidden flex flex-col">
          <AuthModal
            onLocalUnlock={handleLocalUnlock}
            onLocalSetup={handleLocalSetup}
            onLogin={handleLogin}
            onRegister={handleRegister}
            onUnlockWindowsHello={handleUnlockWindowsHello}
            onUnlockAndroidBiometric={handleUnlockAndroidBiometric}
            onResetVault={handleResetVault}
            initialMode={vaultStatus.exists ? authInitialMode : 'local-setup'}
            vaultExists={vaultStatus.exists}
            syncConfigured={vaultStatus.sync_configured}
            linkedUser={vaultStatus.user ?? null}
          />
        </div>
      );
    }

    // 2. Unlocked Main Dashboard
    return (
      <div className="flex flex-1 overflow-hidden relative w-full h-full">
        {/* Sidebar Navigation (Left Sidebar on Desktop, Fixed Bottom Nav on Mobile) */}
        <Sidebar
          currentView={currentView}
          onSelectView={setCurrentView}
          onLock={handleLock}
          onLogout={handleLogout}
          accountCount={accounts.length}
          favoriteCount={accounts.filter((a) => a.is_favorite).length}
          currentUser={currentUser}
        />

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col h-full w-full min-w-0 overflow-hidden">
          {currentView === 'settings' ? (
            <SettingsScreen
              currentUser={currentUser}
              onSync={() => handleSyncCloud(true)}
              onLock={handleLock}
              onLogout={handleLogout}
              onOpenSync={handleOpenSync}
              onSyncAccountDeleted={() => setCurrentUser(null)}
              isSyncing={isSyncing}
            />
          ) : currentView === 'groups' ? (
            <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#000000]">
              {/* Responsive Groups Header bar */}
              <div
                className={`px-4 sm:px-6 pb-4 border-b border-white/5 bg-[#000000] flex flex-col space-y-4 ${
                  isMobile() ? 'pt-[max(env(safe-area-inset-top),2.25rem)]' : 'pt-5 sm:pt-6'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#00FF88]/10 border border-[#00FF88]/20 flex items-center justify-center text-[#00FF88] shadow-[0_0_20px_rgba(0,255,136,0.08)] shrink-0">
                      <FontAwesomeIcon icon={faFolder} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm sm:text-base font-bold text-white tracking-wide">
                          ACCOUNT GROUPS &amp; CATEGORIES
                        </h2>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-[0.14em] text-[#00FF88] bg-[#00FF88]/10 border border-[#00FF88]/20">
                          {allKnownGroups.length} groups
                        </span>
                      </div>
                      <p className="text-xs text-neutral-400 mt-1">
                        Filter, organize and batch-manage your 2FA accounts by security domain.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleSelectionMode}
                      aria-pressed={selectionMode}
                      className={`inline-flex h-10 shrink-0 items-center justify-center gap-2.5 rounded-xl border px-3.5 text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer ${
                        selectionMode
                          ? 'border-[#00FF88]/45 bg-[#00FF88]/12 text-[#00FF88] shadow-[0_0_18px_rgba(0,255,136,0.15)]'
                          : 'border-white/10 bg-[#050806] text-neutral-300 hover:border-[#00FF88]/35 hover:bg-[#070D09] hover:text-white'
                      }`}
                    >
                      <SelectBoxGlyph active={selectionMode} className="h-6 w-6 rounded-lg" />
                      <span className="whitespace-nowrap">
                        {selectionMode
                          ? selectedAccounts.length > 0
                            ? `Selecting (${selectedAccounts.length})`
                            : 'Selecting'
                          : 'Select'}
                      </span>
                    </button>
                    <ActionButton
                      variant="neutral"
                      icon={faFolderPlus}
                      onClick={() => setIsCreatingGroup(true)}
                    >
                      Create Group
                    </ActionButton>
                    {selectedGroupTab !== 'ALL' && selectedGroupTab !== 'UNTAGGED' && (
                      <>
                        <ActionButton
                          variant="neutral"
                          icon={faFolder}
                          onClick={() => {
                            setRenameGroupValue(selectedGroupTab);
                            setIsRenamingGroup(true);
                          }}
                        >
                          Rename
                        </ActionButton>
                        <ActionButton
                          variant="neutral"
                          icon={faTrash}
                          onClick={() => setShowDeleteGroupConfirm(true)}
                        >
                          Delete
                        </ActionButton>
                      </>
                    )}
                    <ActionButton
                      variant="primary"
                      icon={faPlus}
                      onClick={() => setIsAddModalOpen(true)}
                    >
                      Add Account
                    </ActionButton>
                  </div>
                </div>

                {/* Inline Quick Group Creator */}
                {isCreatingGroup && (
                  <div className="flex items-center space-x-2 p-2 rounded-xl bg-[#050806] border border-[#00FF88]/30 animate-fade-in">
                    <input
                      type="text"
                      autoFocus
                      placeholder="Enter new group name (e.g. Crypto, Gaming, Work)..."
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCreateGroup(newGroupName);
                        if (e.key === 'Escape') setIsCreatingGroup(false);
                      }}
                      className="flex-1 min-w-0 bg-[#030604] border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-[#00FF88]"
                    />
                    <button
                      type="button"
                      onClick={() => handleCreateGroup(newGroupName)}
                      className="px-3 py-1.5 rounded-lg bg-[#00FF88] text-black text-xs font-bold hover:bg-[#00E676] active:scale-95 transition-all shrink-0 cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingGroup(false);
                        setNewGroupName('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white/5 text-neutral-400 text-xs hover:text-white transition-all shrink-0 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {isRenamingGroup && (
                  <div className="flex items-center space-x-2 p-2 rounded-xl bg-[#050806] border border-[#00FF88]/30 animate-fade-in">
                    <input
                      type="text"
                      autoFocus
                      placeholder={`New name for "${selectedGroupTab}"`}
                      value={renameGroupValue}
                      onChange={(e) => setRenameGroupValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameGroup();
                        if (e.key === 'Escape') setIsRenamingGroup(false);
                      }}
                      className="flex-1 min-w-0 bg-[#030604] border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-[#00FF88]"
                    />
                    <button
                      type="button"
                      onClick={handleRenameGroup}
                      className="px-3 py-1.5 rounded-lg bg-[#00FF88] text-black text-xs font-bold hover:bg-[#00E676] active:scale-95 transition-all shrink-0 cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRenamingGroup(false)}
                      className="px-3 py-1.5 rounded-lg bg-white/5 text-neutral-400 text-xs hover:text-white transition-all shrink-0 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {/* Group tabs selector + search - themed segmented filter bar */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="flex-1 min-w-0 rounded-2xl border border-[#00FF88]/10 bg-[#040806] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {[
                      { key: 'ALL', label: 'All', count: accounts.length, icon: faLayerGroup },
                      {
                        key: 'UNTAGGED',
                        label: 'Untagged',
                        count: accounts.filter((a) => !a.group_id).length,
                        icon: faInbox,
                      },
                      ...allKnownGroups.map((grp) => ({
                        key: grp,
                        label: grp,
                        count: accounts.filter(
                          (a) => a.group_id?.toLowerCase() === grp.toLowerCase()
                        ).length,
                        icon: faFolder,
                      })),
                    ].map((tab) => {
                      const isSelected =
                        tab.key === 'ALL' || tab.key === 'UNTAGGED'
                          ? selectedGroupTab === tab.key
                          : selectedGroupTab.toLowerCase() === tab.key.toLowerCase();
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setSelectedGroupTab(tab.key)}
                          aria-pressed={isSelected}
                          className={`group relative flex items-center gap-2 h-9 px-3.5 rounded-xl border text-xs shrink-0 transition-all duration-200 cursor-pointer ${
                            isSelected
                              ? 'bg-[#00FF88]/12 border-[#00FF88]/40 text-white font-bold shadow-[0_0_18px_rgba(0,255,136,0.16)]'
                              : 'bg-transparent border-transparent text-neutral-400 font-medium hover:text-white hover:bg-white/[0.045] hover:border-white/10'
                          }`}
                        >
                          <FontAwesomeIcon
                            icon={tab.icon}
                            className={`w-3 h-3 transition-colors ${
                              isSelected
                                ? 'text-[#00FF88]'
                                : 'text-neutral-500 group-hover:text-neutral-300'
                            }`}
                          />
                          <span className="whitespace-nowrap">{tab.label}</span>
                          <span
                            className={`min-w-[22px] text-center text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded-md border transition-colors ${
                              isSelected
                                ? 'bg-[#00FF88]/20 text-[#00FF88] border-[#00FF88]/30'
                                : 'bg-white/5 text-neutral-500 border-transparent group-hover:text-neutral-400'
                            }`}
                          >
                            {tab.count}
                          </span>
                          {isSelected && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#00FF88] shadow-[0_0_8px_#00FF88]" />
                          )}
                        </button>
                      );
                    })}
                    </div>
                  </div>
                  <div className="relative sm:w-52 shrink-0">
                    <FontAwesomeIcon
                      icon={faMagnifyingGlass}
                      className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search groups or accounts..."
                      className="w-full pl-9 pr-8 py-2 bg-[#050806] border border-[#16261C] rounded-xl text-xs text-neutral-200 placeholder-neutral-500 outline-none focus:border-[#00FF88] caret-[#00FF88] select-text transition-colors duration-150"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear group search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white p-1 cursor-pointer"
                      >
                        <FontAwesomeIcon icon={faXmark} className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Group accounts list */}
              <main className={`flex-1 overflow-y-auto p-4 sm:p-6 ${selectionMode ? 'pb-64' : 'pb-28'} md:pb-6 space-y-3`}>
                {groupFilteredAccounts.length === 0 ? (
                  <div className="min-h-[260px] flex flex-col items-center justify-center text-center p-6 sm:p-8 border border-dashed border-white/10 rounded-2xl bg-white/[0.01]">
                    <div className="w-12 h-12 rounded-xl bg-white/5 flex items-center justify-center text-neutral-500 mb-3">
                      <FontAwesomeIcon icon={faFolder} className="w-5 h-5 text-neutral-500" />
                    </div>
                    <h3 className="text-sm font-semibold text-neutral-300">
                      {selectedGroupTab === 'UNTAGGED'
                        ? 'No untagged accounts'
                        : selectedGroupTab === 'ALL'
                        ? 'No accounts found'
                        : `No accounts in "${selectedGroupTab}"`}
                    </h3>
                    <p className="text-xs text-neutral-500 max-w-sm mt-1 mb-4">
                      {selectedGroupTab === 'ALL'
                        ? 'Add an account to get started.'
                        : `Assign accounts via Edit or create a new account in "${selectedGroupTab}".`}
                    </p>
                    <ActionButton
                      variant="primary"
                      icon={faPlus}
                      onClick={() => setIsAddModalOpen(true)}
                      className="mt-1"
                    >
                      Add Account in {selectedGroupTab === 'ALL' || selectedGroupTab === 'UNTAGGED' ? 'Group' : selectedGroupTab}
                    </ActionButton>
                  </div>
                ) : (
                  groupFilteredAccounts.map((account) => (
                    <AccountCard
                      key={account.id}
                      account={account}
                      availableGroups={allKnownGroups}
                      onAssignGroup={handleAssignGroup}
                      onToggleFavorite={handleToggleFavorite}
                      onToggleCopyLock={handleToggleCopyLock}
                      onDragPointerDown={startPointerReorder}
                      isDragging={draggedAccountId === account.id}
                      isDragOver={dragOverId === account.id && draggedAccountId !== account.id}
                      dragOverPosition={dragOverPosition}
                      isReordered={movedAccountId === account.id}
                      onEdit={(acc) => {
                        setEditingAccount(acc);
                        setIsEditModalOpen(true);
                      }}
                      onDelete={handleDeleteAccount}
                      onCopy={handleCopyCode}
                      selectionMode={selectionMode}
                      selected={selectedIds.has(account.id)}
                      onToggleSelect={handleToggleSelectAccount}
                      onSelectionPointerDown={handleSelectionPointerDown}
                      forceDeleting={bulkDeletingIds.has(account.id)}
                    />
                  ))
                )}
              </main>
            </div>
          ) : (
            <>
              <Header
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                onOpenAddModal={() => setIsAddModalOpen(true)}
                onLock={handleLock}
                currentUser={currentUser}
                selectionMode={selectionMode}
                selectedCount={selectedAccounts.length}
                onToggleSelectionMode={handleToggleSelectionMode}
              />

              {/* Account Cards Container */}
              <main className={`flex-1 overflow-y-auto p-4 sm:p-6 ${selectionMode ? 'pb-64' : 'pb-28'} md:pb-6 space-y-3`}>
                {filteredAccounts.length === 0 ? (
                  <div className="min-h-[280px] flex flex-col items-center justify-center text-center p-6 sm:p-8 border border-dashed border-white/10 rounded-2xl bg-white/[0.01]">
                    <div className="w-12 h-12 rounded-xl bg-white/5 flex items-center justify-center text-neutral-500 mb-3">
                      <FontAwesomeIcon icon={faKey} className="w-5 h-5 text-neutral-500" />
                    </div>
                    <h3 className="text-sm font-semibold text-neutral-300">No authenticator accounts found</h3>
                    <p className="text-xs text-neutral-500 max-w-sm mt-1 mb-4">
                      Add an account manually, scan a QR code screenshot, or sync from your encrypted account.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <ActionButton
                        variant="primary"
                        icon={faPlus}
                        onClick={() => setIsAddModalOpen(true)}
                      >
                        Add Your First Account
                      </ActionButton>
                    </div>
                  </div>
                ) : (
                  filteredAccounts.map((account) => (
                    <AccountCard
                      key={account.id}
                      account={account}
                      availableGroups={allKnownGroups}
                      onAssignGroup={handleAssignGroup}
                      onToggleFavorite={handleToggleFavorite}
                      onToggleCopyLock={handleToggleCopyLock}
                      onDragPointerDown={startPointerReorder}
                      isDragging={draggedAccountId === account.id}
                      isDragOver={dragOverId === account.id && draggedAccountId !== account.id}
                      dragOverPosition={dragOverPosition}
                      isReordered={movedAccountId === account.id}
                      onEdit={(acc) => {
                        setEditingAccount(acc);
                        setIsEditModalOpen(true);
                      }}
                      onDelete={handleDeleteAccount}
                      onCopy={handleCopyCode}
                      selectionMode={selectionMode}
                      selected={selectedIds.has(account.id)}
                      onToggleSelect={handleToggleSelectAccount}
                      onSelectionPointerDown={handleSelectionPointerDown}
                      forceDeleting={bulkDeletingIds.has(account.id)}
                    />
                  ))
                )}
              </main>
            </>
          )}
        </div>

        {selectionMode && currentView !== 'settings' && (
          <BulkActionBar
            selectedCount={selectedAccounts.length}
            allVisibleSelected={allVisibleSelected}
            groups={allKnownGroups}
            allSelectedFavorite={allSelectedFavorite}
            busy={bulkDeletingIds.size > 0}
            onSelectAllVisible={handleSelectAllVisible}
            onAssignGroup={handleBulkAssignGroup}
            onToggleFavorite={handleBulkToggleFavorite}
            onRequestDelete={() => setShowBulkDeleteConfirm(true)}
            onExit={clearSelectionState}
          />
        )}
      </div>
    );
  };

  return (
    <div className={`h-screen w-screen select-none overflow-hidden m-0 p-0 ${isMobile() ? 'bg-[#000000]' : 'bg-transparent rounded-2xl'}`}>
      <div className={`relative w-full h-full bg-[#000000] overflow-hidden flex flex-col ${
        isMobile()
          ? 'border-0 rounded-none shadow-none'
          : 'border border-[#00FF88]/20 rounded-2xl shadow-[0_0_50px_rgba(0,255,136,0.06)]'
      }`}>
        <TitleBar />
        <div className="flex-1 relative overflow-hidden flex flex-col">
          {renderContent()}
        </div>

        {/* Add Account Modal */}
        <AddAccountModal
          isOpen={isAddModalOpen}
          onClose={() => setIsAddModalOpen(false)}
          onAddAccount={handleAddAccount}
          onAccountsImported={async () => {
            await fetchCodes();
            scheduleAutoSync();
          }}
          availableGroups={allKnownGroups}
          defaultGroup={selectedGroupTab !== 'ALL' && selectedGroupTab !== 'UNTAGGED' ? selectedGroupTab : null}
        />

        {/* Edit Account Modal */}
        <EditAccountModal
          isOpen={isEditModalOpen}
          account={editingAccount}
          availableGroups={allKnownGroups}
          onClose={() => {
            setIsEditModalOpen(false);
            setEditingAccount(null);
          }}
          onUpdateAccount={handleEditAccount}
          onAccountRestored={async () => {
            await fetchCodes();
            scheduleAutoSync();
          }}
        />

        {/* Bulk Delete Confirmation Modal */}
        <ConfirmModal
          open={showBulkDeleteConfirm && selectedAccounts.length > 0}
          tone="danger"
          icon={faTrash}
          title={`Delete ${selectedAccounts.length} selected account${selectedAccounts.length === 1 ? '' : 's'}?`}
          description="These accounts will be removed from your vault and synced as deletions. This action cannot be undone."
          confirmLabel={`Delete ${selectedAccounts.length} account${selectedAccounts.length === 1 ? '' : 's'}`}
          onConfirm={handleBulkDelete}
          onCancel={() => setShowBulkDeleteConfirm(false)}
        >
          <div className="rounded-2xl border border-white/[0.06] bg-[#050806] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-neutral-500">
                Accounts to remove
              </span>
              <span className="font-mono text-[10px] text-neutral-500">
                {selectedAccounts.length} selected
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedAccounts.slice(0, 6).map((account) => (
                <span
                  key={account.id}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-neutral-300"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-400/80 shadow-[0_0_6px_rgba(248,113,113,0.5)]" />
                  <span className="max-w-[140px] truncate">{account.issuer || account.label}</span>
                </span>
              ))}
              {selectedAccounts.length > 6 && (
                <span className="inline-flex items-center rounded-lg border border-[#00FF88]/15 bg-[#00FF88]/[0.06] px-2 py-1 text-[10px] font-semibold text-[#00FF88]">
                  +{selectedAccounts.length - 6} more
                </span>
              )}
            </div>
          </div>
        </ConfirmModal>

        {/* Delete group confirmation */}
        <ConfirmModal
          open={showDeleteGroupConfirm}
          tone="danger"
          icon={faTrash}
          title={`Delete group "${selectedGroupTab}"?`}
          description="Accounts in this group will become untagged. Accounts themselves are not deleted."
          confirmLabel="Delete group"
          onConfirm={handleDeleteGroup}
          onCancel={() => setShowDeleteGroupConfirm(false)}
        />

        <OnboardingModal
          open={showOnboarding}
          onClose={() => {
            try {
              localStorage.setItem('ryz_onboarding_v1', '1');
            } catch {}
            invoke('set_onboarding_seen').catch(() => {});
            setShowOnboarding(false);
          }}
        />

        {/* Floating drag ghost while reordering */}
        {draggedAccountId && dragGhostPos && (() => {
          const acc = accounts.find((a) => a.id === draggedAccountId);
          if (!acc) return null;
          return (
            <div
              ref={dragGhostRef}
              className="pointer-events-none fixed left-0 top-0 z-[110] flex items-center gap-2 rounded-xl border border-[#00FF88]/45 bg-[#050806]/95 px-3 py-2 text-xs font-bold text-white shadow-[0_16px_40px_rgba(0,0,0,0.75),0_0_22px_rgba(0,255,136,0.18)] backdrop-blur-xl"
              style={{ transform: `translate3d(${dragGhostPos.x + 14}px, ${dragGhostPos.y + 14}px, 0)` }}
            >
              <FontAwesomeIcon icon={faGripVertical} className="h-3.5 w-3.5 text-[#00FF88]" />
              <span className="max-w-[180px] truncate">{acc.issuer || acc.label}</span>
            </div>
          );
        })()}

        {/* App-level notice toast */}
        {notice && (
          <div className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-[96] w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 md:bottom-6">
            <div
              key={notice.id}
              role="status"
              className={`${notice.leaving ? 'notice-toast-out' : 'notice-toast-in'} pointer-events-auto relative overflow-hidden rounded-2xl border p-3.5 backdrop-blur-xl ${
                notice.tone === 'error'
                  ? 'border-red-500/30 bg-[#0A0506]/95 shadow-[0_18px_50px_rgba(0,0,0,0.92),0_0_28px_rgba(239,68,68,0.12)]'
                  : 'border-[#00FF88]/30 bg-[#050806]/95 shadow-[0_18px_50px_rgba(0,0,0,0.92),0_0_28px_rgba(0,255,136,0.14)]'
              }`}
            >
              <div
                className={`pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent to-transparent ${
                  notice.tone === 'error' ? 'via-red-500/70' : 'via-[#00FF88]/70'
                }`}
              />
              <div className="flex items-start gap-3">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                    notice.tone === 'error'
                      ? 'border-red-500/25 bg-red-500/10 text-red-300'
                      : 'border-[#00FF88]/25 bg-[#00FF88]/10 text-[#00FF88] shadow-[0_0_18px_rgba(0,255,136,0.15)]'
                  }`}
                >
                  <FontAwesomeIcon
                    icon={
                      notice.tone === 'error'
                        ? faCircleExclamation
                        : notice.text.toLowerCase().includes('copying locked')
                        ? faLock
                        : faCircleCheck
                    }
                    className="h-4 w-4"
                  />
                </span>
                <p
                  className={`min-w-0 flex-1 break-words pt-1 text-xs font-semibold leading-relaxed ${
                    notice.tone === 'error' ? 'text-red-100' : 'text-white'
                  }`}
                >
                  {notice.text}
                </p>
                <button
                  type="button"
                  onClick={dismissNotice}
                  aria-label="Dismiss notification"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.03] text-neutral-500 transition-colors hover:border-white/15 hover:text-white cursor-pointer"
                >
                  <FontAwesomeIcon icon={faXmark} className="h-3 w-3" />
                </button>
              </div>
              {!notice.leaving && (
                <span
                  className={`notice-progress pointer-events-none absolute bottom-0 left-0 h-[2px] ${
                    notice.tone === 'error' ? 'bg-red-400/70' : 'bg-[#00FF88]/70'
                  }`}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
export default App;
