use crate::crypto::dpapi::{clear_remembered_session, load_remembered_session};
use crate::models::{
    SyncAuthResult, SyncStatusResponse, UserProfile, VaultStatusResponse,
};
use crate::storage::vault::{
    accounts_equal, merge_account_vectors, SafeVaultState, VaultStorage,
};
use crate::sync::{
    decrypt_sync_payload, derive_sync_keys, encrypt_sync_payload, SyncManager, SYNC_CONFLICT,
};
use std::sync::Arc;
use tauri::State;

pub type SafeSyncState = Arc<SyncManager>;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn prepare_local_vault(
    vault: &mut VaultStorage,
    password: &str,
    salt: &[u8; 32],
    key: &[u8; 32],
    profile: &UserProfile,
) -> Result<(), String> {
    if vault.vault_exists() {
        vault.unlock_with_password(password).map_err(|e| {
            format!(
                "{} This device already has a local vault. Use its master password to link sync, or reset it first.",
                e
            )
        })?;

        if let Some(existing) = vault.header.as_ref().and_then(|h| h.user.as_ref()) {
            if !existing.id.is_empty() && existing.id != profile.id {
                return Err(
                    "This device already has a vault for another sync account. Sign in with that account or reset the local vault first."
                        .to_string(),
                );
            }
        }

        let needs_rekey = vault
            .header
            .as_ref()
            .map(|h| h.salt.as_slice() != salt.as_slice() || vault.master_key.as_ref() != Some(key))
            .unwrap_or(true);
        if needs_rekey {
            vault.rekey_to(salt, key)?;
        }
    } else {
        vault.current_user = Some(profile.clone());
        vault.initialize_new_vault_with_salt(password, Some(salt.to_vec()))?;
    }

    if let Some(header) = vault.header.as_mut() {
        header.user = Some(profile.clone());
    }
    vault.current_user = Some(profile.clone());
    vault.is_unlocked = true;
    vault.save_to_disk()
}

/// Validates and re-keys the local vault before a Supabase account is created.
/// This prevents an orphan cloud account if the local master password is wrong.
fn prepare_local_vault_for_registration(
    vault: &mut VaultStorage,
    password: &str,
    salt: &[u8; 32],
    key: &[u8; 32],
) -> Result<(), String> {
    if vault.vault_exists() {
        vault.unlock_with_password(password).map_err(|e| {
            format!(
                "{} This device already has a local vault. Use its master password, or reset it first.",
                e
            )
        })?;

        if let Some(existing) = vault.header.as_ref().and_then(|h| h.user.as_ref()) {
            if !existing.id.is_empty() {
                return Err(
                    "This device is already linked to a sync account. Sign in instead, or reset the local vault first."
                        .to_string(),
                );
            }
        }

        let needs_rekey = vault
            .header
            .as_ref()
            .map(|h| h.salt.as_slice() != salt.as_slice() || vault.master_key.as_ref() != Some(key))
            .unwrap_or(true);
        if needs_rekey {
            vault.rekey_to(salt, key)?;
        }
    } else {
        vault.initialize_new_vault_with_salt(password, Some(salt.to_vec()))?;
    }

    vault.is_unlocked = true;
    vault.save_to_disk()
}

async fn reconcile_vault(
    sync: &SyncManager,
    state: &State<'_, SafeVaultState>,
    vault_key: &[u8; 32],
) -> Result<(), String> {
    for _attempt in 0..3 {
        let remote = sync.fetch_vault().await?;
        let remote_accounts = match &remote {
            Some(remote) => Some(decrypt_sync_payload(vault_key, &remote.blob)?),
            None => None,
        };

        // Re-read local state after the network await so an account added while the
        // request was in flight is not overwritten by the merged snapshot.
        let merged = {
            let mut vault = state.lock().map_err(|e| e.to_string())?;
            if !vault.is_unlocked {
                return Err("Unlock your vault before syncing.".to_string());
            }
            let current = vault
                .header
                .as_ref()
                .map(|h| h.accounts.clone())
                .unwrap_or_default();
            let merged = match &remote_accounts {
                Some(remote) => merge_account_vectors(current.clone(), remote.clone()),
                None => current.clone(),
            };
            if !accounts_equal(&current, &merged) {
                if let Some(header) = vault.header.as_mut() {
                    header.accounts = merged.clone();
                }
                vault.save_to_disk()?;
            }
            merged
        };

        let needs_push = match &remote_accounts {
            Some(remote) => !accounts_equal(&merged, remote),
            None => true,
        };
        if !needs_push {
            sync.set_last_sync(now_ms());
            return Ok(());
        }

        let blob = encrypt_sync_payload(vault_key, &merged)?;
        let expected_version = remote.as_ref().map(|r| r.version);
        match sync.put_vault(&blob, expected_version).await {
            Ok(_) => {
                sync.set_last_sync(now_ms());
                return Ok(());
            }
            Err(error) if error == SYNC_CONFLICT => continue,
            Err(error) => return Err(error),
        }
    }

    Err("Sync conflict: the vault changed on another device. Please try again.".to_string())
}

#[tauri::command]
pub async fn check_vault_status(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<VaultStatusResponse, String> {
    let (exists, is_unlocked, user) = {
        let vault = state.lock().map_err(|e| e.to_string())?;
        (
            vault.vault_exists() || vault.current_user.is_some(),
            vault.is_unlocked,
            vault.current_user.clone(),
        )
    };

    Ok(VaultStatusResponse {
        exists,
        is_unlocked,
        user,
        sync_configured: sync.is_configured(),
        sync_signed_in: sync.is_signed_in(),
    })
}

#[tauri::command]
pub async fn get_sync_status(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<SyncStatusResponse, String> {
    let is_unlocked = state.lock().map_err(|e| e.to_string())?.is_unlocked;
    let profile = sync.profile();
    Ok(SyncStatusResponse {
        configured: sync.is_configured(),
        signed_in: sync.is_signed_in(),
        email: profile.as_ref().map(|p| p.email.clone()),
        username: profile.as_ref().map(|p| p.username.clone()),
        user_id: profile.as_ref().map(|p| p.id.clone()),
        last_sync: sync.last_sync(),
        is_unlocked,
    })
}

#[tauri::command]
pub async fn sync_register(
    username: String,
    email: String,
    password: String,
    remember_me: Option<bool>,
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<SyncAuthResult, String> {
    let username = username.trim().to_string();
    let email = email.trim().to_lowercase();
    if username.len() < 3 || username.len() > 32 {
        return Err("Username must be between 3 and 32 characters.".to_string());
    }
    if !username
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
    {
        return Err("Username may only contain letters, numbers, '.', '_', or '-'.".to_string());
    }
    if !email.contains('@') || !email.contains('.') {
        return Err("Enter a valid email address.".to_string());
    }
    if !sync.is_configured() {
        return Err(
            "Encrypted sync is not configured in this build. See docs/SYNC_SETUP.md.".to_string(),
        );
    }

    let keys = derive_sync_keys(&email, &password)?;

    // Validate the local vault before creating the cloud account, so a wrong
    // local password cannot leave an orphan Supabase user behind.
    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        prepare_local_vault_for_registration(
            &mut vault,
            &password,
            &keys.salt,
            &keys.vault_key,
        )?;
    }

    let outcome = sync
        .sign_up(&email, &keys.auth_key, &username)
        .await?;
    let profile = outcome.profile.clone();

    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if let Some(header) = vault.header.as_mut() {
            header.user = Some(profile.clone());
        }
        vault.current_user = Some(profile.clone());
        vault.is_unlocked = true;
        vault.save_to_disk()?;
    }

    if outcome.needs_email_confirmation {
        sync.clear_session();
        sync.clear_persisted_session();
        return Ok(SyncAuthResult {
            profile,
            needs_email_confirmation: true,
            signed_in: false,
        });
    }

    // Sync users auto-unlock through DPAPI + a refresh token, so the master
    // password no longer needs to be stored in the legacy remembered-session file.
    clear_remembered_session();
    sync.persist_session(remember_me.unwrap_or(false))?;
    if let Err(error) = reconcile_vault(&sync, &state, &keys.vault_key).await {
        // The account and local vault are already linked. Enter the app and let
        // background sync retry instead of trapping the user in a partial state.
        eprintln!("Initial sync after registration failed: {}", error);
    }

    Ok(SyncAuthResult {
        profile,
        needs_email_confirmation: false,
        signed_in: true,
    })
}

#[tauri::command]
pub async fn sync_login(
    email: String,
    password: String,
    remember_me: Option<bool>,
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<SyncAuthResult, String> {
    let email = email.trim().to_lowercase();
    if !email.contains('@') || !email.contains('.') {
        return Err("Enter a valid email address.".to_string());
    }
    if !sync.is_configured() {
        return Err(
            "Encrypted sync is not configured in this build. See docs/SYNC_SETUP.md.".to_string(),
        );
    }

    let keys = derive_sync_keys(&email, &password)?;
    let outcome = sync.sign_in(&email, &keys.auth_key).await?;
    let profile = outcome.profile.clone();

    let prepared = {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        prepare_local_vault(
            &mut vault,
            &password,
            &keys.salt,
            &keys.vault_key,
            &profile,
        )
    };
    if let Err(error) = prepared {
        sync.clear_session();
        sync.clear_persisted_session();
        return Err(error);
    }

    clear_remembered_session();
    sync.persist_session(remember_me.unwrap_or(false))?;
    if let Err(error) = reconcile_vault(&sync, &state, &keys.vault_key).await {
        eprintln!("Initial sync after login failed: {}", error);
    }

    Ok(SyncAuthResult {
        profile,
        needs_email_confirmation: false,
        signed_in: true,
    })
}

#[tauri::command]
pub async fn sync_now(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<SyncStatusResponse, String> {
    if !sync.is_configured() {
        return Err(
            "Encrypted sync is not configured in this build. See docs/SYNC_SETUP.md.".to_string(),
        );
    }
    if !sync.is_signed_in() {
        return Err("Sign in to enable encrypted sync.".to_string());
    }

    let profile = sync
        .profile()
        .ok_or_else(|| "Sign in to enable encrypted sync.".to_string())?;
    let (is_unlocked, vault_key) = {
        let vault = state.lock().map_err(|e| e.to_string())?;
        (vault.is_unlocked, vault.master_key)
    };
    if !is_unlocked {
        return Err("Unlock your vault before syncing.".to_string());
    }
    let vault_key = vault_key.ok_or_else(|| "Vault is locked.".to_string())?;

    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if let Some(user) = vault.current_user.as_ref() {
            if !user.id.is_empty() && user.id != profile.id {
                return Err(
                    "This local vault belongs to a different sync account. Sign in with that account or reset the local vault."
                        .to_string(),
                );
            }
        }
        if let Some(header) = vault.header.as_mut() {
            if let Some(user) = header.user.as_ref() {
                if !user.id.is_empty() && user.id != profile.id {
                    return Err(
                        "This local vault belongs to a different sync account. Sign in with that account or reset the local vault."
                            .to_string(),
                    );
                }
            }
            if header.user.is_none() {
                header.user = Some(profile.clone());
            }
        }
        if vault.current_user.is_none() {
            vault.current_user = Some(profile);
        }
    }

    reconcile_vault(&sync, &state, &vault_key).await?;
    get_sync_status(state, sync).await
}

#[tauri::command]
pub async fn try_auto_login(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<Option<UserProfile>, String> {
    // Preferred path: refresh the sync session, then unlock the local vault with DPAPI.
    if sync.is_configured() {
        if let Ok(Some(profile)) = sync.restore_session().await {
            let outcome: Option<bool> = {
                let mut vault = state.lock().map_err(|e| e.to_string())?;
                if !vault.vault_exists() || vault.unlock_with_dpapi().is_err() {
                    None
                } else {
                    let mismatch = vault
                        .header
                        .as_ref()
                        .and_then(|h| h.user.as_ref())
                        .map(|u| !u.id.is_empty() && u.id != profile.id)
                        .unwrap_or(false);
                    if mismatch {
                        vault.lock();
                        Some(false)
                    } else {
                        if let Some(header) = vault.header.as_mut() {
                            header.user = Some(profile.clone());
                        }
                        vault.current_user = Some(profile.clone());
                        let _ = vault.save_to_disk();
                        Some(true)
                    }
                }
            };

            match outcome {
                Some(true) => {
                    let vault_key = state
                        .lock()
                        .map_err(|e| e.to_string())?
                        .master_key
                        .ok_or_else(|| "Vault is locked.".to_string())?;
                    if let Err(error) = reconcile_vault(&sync, &state, &vault_key).await {
                        eprintln!("Auto-sync after auto-unlock failed: {}", error);
                    }
                    return Ok(Some(profile));
                }
                Some(false) => {
                    // The remembered session belongs to another account. Never sync
                    // one account's local vault into another account's cloud blob.
                    sync.clear_session();
                    sync.clear_persisted_session();
                    eprintln!("Sync session does not match the local vault; cleared.");
                }
                None => {}
            }
        }
    }

    // Legacy local-only remember-me fallback.
    if let Ok(Some(session)) = load_remembered_session() {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if vault.vault_exists() && vault.unlock_with_password(&session.password).is_ok() {
            return Ok(vault.current_user.clone());
        }
    }

    Ok(None)
}

#[tauri::command]
pub async fn unlock_with_windows_hello(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<(), String> {
    let (profile, vault_key) = {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if !vault.vault_exists() {
            return Err("No local vault found on this device. Create or sign in to a vault first."
                .to_string());
        }
        vault.unlock_with_dpapi()?;
        (
            vault.current_user.clone(),
            vault.master_key.ok_or_else(|| "Vault is locked.".to_string())?,
        )
    };

    if let Some(profile) = profile {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if let Some(header) = vault.header.as_mut() {
            header.user = Some(profile);
        }
    }

    if sync.is_signed_in() {
        let local_user_id = state
            .lock()
            .map_err(|e| e.to_string())?
            .current_user
            .as_ref()
            .map(|user| user.id.clone());
        let matches_session = match (local_user_id, sync.profile()) {
            (Some(local_id), Some(profile)) => !local_id.is_empty() && local_id == profile.id,
            _ => false,
        };

        if matches_session {
            if let Err(error) = reconcile_vault(&sync, &state, &vault_key).await {
                eprintln!("Sync after biometric unlock failed: {}", error);
            }
        } else {
            sync.clear_session();
            sync.clear_persisted_session();
            eprintln!("Sync session does not match the local vault; cleared.");
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn logout_user(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<(), String> {
    let _ = sync.sign_out().await;
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.lock();
    vault.current_user = None;
    if let Some(header) = vault.header.as_mut() {
        header.user = None;
    }
    let _ = vault.save_to_disk();
    clear_remembered_session();
    Ok(())
}
