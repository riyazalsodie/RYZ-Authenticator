use crate::crypto::dpapi::{clear_remembered_session, load_remembered_session};
use crate::models::{
    DeleteAccountOutcome, SyncAuthResult, SyncStatusResponse, UserProfile, VaultStatusResponse,
};
use crate::storage::vault::{accounts_equal, merge_account_vectors, SafeVaultState, VaultStorage};
use crate::sync::{
    decrypt_sync_payload, derive_sync_keys, encrypt_sync_payload, SyncManager, SYNC_CONFLICT,
};
use std::sync::Arc;
use tauri::State;
use zeroize::Zeroizing;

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
        // Fast path: if this vault already uses the sync email salt, reuse the
        // key just derived from the master password instead of running Argon2id twice.
        let unlocked_with_sync_key = vault.try_unlock_with_sync_key(salt, key).map_err(|e| {
            format!(
                "Could not unlock the existing local vault ({}). Use the local vault's master password to sign in to sync, or reset the local vault first.",
                e.trim_end_matches('.')
            )
        })?;
        if !unlocked_with_sync_key {
            vault.unlock_with_password(password).map_err(|e| {
                format!(
                    "Could not unlock the existing local vault ({}). Use the local vault's master password to sign in to sync, or reset the local vault first.",
                    e.trim_end_matches('.')
                )
            })?;
        }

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
        vault.initialize_new_vault_with_key(salt.to_vec(), key)?;
    }

    if let Some(header) = vault.header.as_mut() {
        header.user = Some(profile.clone());
    }
    vault.current_user = Some(profile.clone());
    vault.is_unlocked = true;
    vault.save_to_disk()
}

/// Validates the local vault before a Supabase account is created, without
/// mutating/rekeying it. Any rekey happens only after sign-up succeeds.
fn validate_local_vault_for_registration(
    vault: &mut VaultStorage,
    password: &str,
    salt: &[u8; 32],
    key: &[u8; 32],
) -> Result<(), String> {
    if !vault.vault_exists() {
        return Ok(());
    }
    if let Some(existing) = vault
        .current_user
        .as_ref()
        .or_else(|| vault.header.as_ref().and_then(|h| h.user.as_ref()))
    {
        if !existing.id.is_empty() {
            return Err(
                "This device is already linked to a sync account. Sign in instead, or reset the local vault first."
                    .to_string(),
            );
        }
    }

    let unlocked_with_sync_key = vault.try_unlock_with_sync_key(salt, key).map_err(|e| {
        format!(
            "Could not unlock the existing local vault ({}). Use the local vault's master password to create a sync account, or reset the local vault first.",
            e.trim_end_matches('.')
        )
    })?;
    if !unlocked_with_sync_key {
        vault.unlock_with_password(password).map_err(|e| {
            format!(
                "Could not unlock the existing local vault ({}). Use the local vault's master password to create a sync account, or reset the local vault first.",
                e.trim_end_matches('.')
            )
        })?;
    }

    if let Some(existing) = vault.header.as_ref().and_then(|h| h.user.as_ref()) {
        if !existing.id.is_empty() {
            return Err(
                "This device is already linked to a sync account. Sign in instead, or reset the local vault first."
                    .to_string(),
            );
        }
    }
    Ok(())
}

async fn reconcile_vault(
    sync: &SyncManager,
    state: &State<'_, SafeVaultState>,
    vault_key: &[u8; 32],
) -> Result<(), String> {
    let result = reconcile_vault_inner(sync, state, vault_key).await;
    match &result {
        Ok(()) => sync.set_last_error(None),
        Err(error) => sync.set_last_error(Some(error.clone())),
    }
    result
}

async fn reconcile_vault_inner(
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
        last_error: sync.last_error(),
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

    let keys = {
        let email_key = email.clone();
        let password_key = password.clone();
        tokio::task::spawn_blocking(move || derive_sync_keys(&email_key, &password_key))
            .await
            .map_err(|e| e.to_string())??
    };

    // Validate the local vault before creating the cloud account, without
    // mutating it: a failed sign-up must not rekey the local vault.
    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        validate_local_vault_for_registration(&mut vault, &password, &keys.salt, &keys.vault_key)?;
    }

    let (outcome, pending) = sync.sign_up(&email, &keys.auth_key, &username).await?;
    let profile = outcome.profile.clone();

    if outcome.needs_email_confirmation {
        sync.clear_session();
        sync.clear_persisted_session();
        return Ok(SyncAuthResult {
            profile,
            needs_email_confirmation: true,
            signed_in: false,
        });
    }

    // Sign-up succeeded: create/rekey/link the local vault now.
    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        prepare_local_vault(&mut vault, &password, &keys.salt, &keys.vault_key, &profile)?;
    }
    sync.commit_pending_session(pending);

    // Sync users auto-unlock through the OS credential store + a refresh token,
    // so the master password no longer needs to be stored in the legacy session file.
    clear_remembered_session();
    if let Err(error) = sync.persist_session(remember_me.unwrap_or(false)) {
        eprintln!("Sync session persistence unavailable: {}", error);
    }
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

    let keys = {
        let email_key = email.clone();
        let password_key = password.clone();
        tokio::task::spawn_blocking(move || derive_sync_keys(&email_key, &password_key))
            .await
            .map_err(|e| e.to_string())??
    };
    let (outcome, pending) = sync.sign_in(&email, &keys.auth_key).await?;
    let profile = outcome.profile.clone();

    let prepared = {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        prepare_local_vault(&mut vault, &password, &keys.salt, &keys.vault_key, &profile)
    };
    if let Err(error) = prepared {
        // The pending session was never committed, so any previously remembered
        // sync session on this device stays intact.
        return Err(error);
    }
    sync.commit_pending_session(pending);

    clear_remembered_session();
    if let Err(error) = sync.persist_session(remember_me.unwrap_or(false)) {
        eprintln!("Sync session persistence unavailable: {}", error);
    }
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
    let vault_key = Zeroizing::new(vault_key.ok_or_else(|| "Vault is locked.".to_string())?);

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
                    let vault_key = Zeroizing::new(
                        state
                            .lock()
                            .map_err(|e| e.to_string())?
                            .master_key
                            .ok_or_else(|| "Vault is locked.".to_string())?,
                    );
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

    // Legacy local-only remember-me fallback. On Android this is gated behind an
    // explicit BiometricPrompt in `unlock_with_android_biometric`.
    #[cfg(not(target_os = "android"))]
    if let Ok(Some(session)) = load_remembered_session() {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if vault.vault_exists() && vault.unlock_with_password(&session.password).is_ok() {
            return Ok(vault.current_user.clone());
        }
    }

    Ok(None)
}

/// True when Android has a stored vault unlock secret and a usable biometric prompt.
#[tauri::command]
pub fn android_biometric_available() -> bool {
    #[cfg(target_os = "android")]
    {
        crate::secure_store::has_secret("local_vault") && crate::secure_store::biometric_available()
    }
    #[cfg(not(target_os = "android"))]
    {
        false
    }
}

/// Android Keystore + BiometricPrompt quick unlock.
#[tauri::command]
pub async fn unlock_with_android_biometric(state: State<'_, SafeVaultState>) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let state_arc = state.inner().clone();
        tokio::task::spawn_blocking(move || {
            if !crate::secure_store::has_secret("local_vault") {
                return Err("No saved unlock secret. Unlock with your master password and enable Remember me first.".to_string());
            }
            crate::secure_store::authenticate(
                "Unlock RYZ Auth",
                "Confirm biometrics to release your encrypted vault key",
            )?;
            let session = crate::crypto::dpapi::load_remembered_session()?
                .ok_or_else(|| "No saved unlock secret found.".to_string())?;
            let mut vault = state_arc.lock().map_err(|e| e.to_string())?;
            vault.unlock_with_password(&session.password)?;
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = state;
        Err("Biometric unlock is only available on Android.".to_string())
    }
}

#[tauri::command]
pub async fn unlock_with_windows_hello(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<(), String> {
    // Require a real OS user-consent prompt before unwrapping the DPAPI key.
    crate::platform::hello::verify_windows_hello("Unlock your RYZ Auth vault")?;

    let (profile, vault_key) = {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if !vault.vault_exists() {
            return Err(
                "No local vault found on this device. Create or sign in to a vault first."
                    .to_string(),
            );
        }
        vault.unlock_with_dpapi()?;
        (
            vault.current_user.clone(),
            Zeroizing::new(
                vault
                    .master_key
                    .ok_or_else(|| "Vault is locked.".to_string())?,
            ),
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
pub async fn change_master_password(
    current_password: String,
    new_password: String,
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<(), String> {
    if current_password.is_empty() {
        return Err("Enter your current master password.".to_string());
    }
    if new_password.len() < 8 {
        return Err("New master password must be at least 8 characters long.".to_string());
    }
    if new_password == current_password {
        return Err("New master password must be different from the current one.".to_string());
    }

    let old_remembered = load_remembered_session().ok().flatten().is_some();
    let had_sync_session = crate::crypto::dpapi::load_encrypted_config("sync_session").is_some();

    // Determine whether this vault is linked to a sync account.
    let (linked_profile, is_unlocked) = {
        let vault = state.lock().map_err(|e| e.to_string())?;
        let profile = vault
            .header
            .as_ref()
            .and_then(|h| h.user.clone())
            .filter(|u| !u.id.is_empty());
        (profile, vault.is_unlocked)
    };
    if !is_unlocked {
        return Err("Unlock your vault before changing the master password.".to_string());
    }

    if let Some(profile) = linked_profile {
        if !sync.is_configured() {
            return Err(
                "This vault is linked to a sync account but sync is not configured in this build."
                    .to_string(),
            );
        }
        if !sync.is_signed_in() {
            // Try a stored refresh session; otherwise ask the user to sign in first.
            let _ = sync.restore_session().await;
        }
        if !sync.is_signed_in() {
            return Err(
                "Sign in to sync before changing the master password of a sync-linked vault."
                    .to_string(),
            );
        }

        let email = profile.email.trim().to_lowercase();
        if email.is_empty() || !email.contains('@') {
            return Err("The linked sync profile has no valid email address.".to_string());
        }

        // Verify current local password and derive old/new sync keys off the command thread.
        let state_for_verify = state.inner().clone();
        let current_for_verify = current_password.clone();
        tokio::task::spawn_blocking(move || {
            let vault = state_for_verify.lock().map_err(|e| e.to_string())?;
            vault.verify_master_password(&current_for_verify)
        })
        .await
        .map_err(|e| e.to_string())??;

        let email_for_old = email.clone();
        let current_for_old = current_password.clone();
        let old_keys =
            tokio::task::spawn_blocking(move || derive_sync_keys(&email_for_old, &current_for_old))
                .await
                .map_err(|e| e.to_string())??;
        let email_for_new = email.clone();
        let new_for_keys = new_password.clone();
        let new_keys =
            tokio::task::spawn_blocking(move || derive_sync_keys(&email_for_new, &new_for_keys))
                .await
                .map_err(|e| e.to_string())??;

        // 1. Reconcile with the old key first so no remote changes are lost.
        reconcile_vault(&sync, &state, &old_keys.vault_key).await?;

        // 2. Change the sync account password on the backend.
        sync.change_password(&new_keys.auth_key).await?;

        // 3. Rekey the local vault to the new email-derived key/salt.
        let state_for_rekey = state.inner().clone();
        let new_salt = new_keys.salt;
        let new_key = new_keys.vault_key;
        tokio::task::spawn_blocking(move || {
            let mut vault = state_for_rekey.lock().map_err(|e| e.to_string())?;
            vault.rekey_to(&new_salt, &new_key)
        })
        .await
        .map_err(|e| e.to_string())??;

        // 4. Push the re-encrypted blob under the new vault key.
        let mut pushed = false;
        let mut last_error = String::new();
        for _attempt in 0..3 {
            let remote = sync.fetch_vault().await?;
            let expected_version = remote.as_ref().map(|r| r.version);
            let accounts = {
                let vault = state.lock().map_err(|e| e.to_string())?;
                vault
                    .header
                    .as_ref()
                    .map(|h| h.accounts.clone())
                    .unwrap_or_default()
            };
            let blob = encrypt_sync_payload(&new_keys.vault_key, &accounts)?;
            match sync.put_vault(&blob, expected_version).await {
                Ok(_) => {
                    pushed = true;
                    break;
                }
                Err(error) if error == SYNC_CONFLICT => {
                    last_error = error;
                    continue;
                }
                Err(error) => {
                    last_error = error;
                    break;
                }
            }
        }
        if !pushed {
            return Err(format!(
                "Password changed on the sync server and locally, but pushing the re-encrypted vault failed: {}. Run Sync Now to retry.",
                last_error
            ));
        }
        sync.set_last_error(None);
        sync.set_last_sync(now_ms());

        if had_sync_session {
            let _ = sync.persist_session(true);
        }
    } else {
        // Local-only vault: verify current password, derive new key with a fresh salt, rekey.
        let state_arc = state.inner().clone();
        let current = current_password.clone();
        let new_pw = new_password.clone();
        tokio::task::spawn_blocking(move || {
            let mut vault = state_arc.lock().map_err(|e| e.to_string())?;
            vault.require_unlocked()?;
            vault.verify_master_password(&current)?;
            let salt = crate::crypto::kdf::generate_salt().to_vec();
            let derived = crate::crypto::kdf::derive_master_key(&new_pw, &salt)?;
            vault.rekey_to(&salt, &derived.0)
        })
        .await
        .map_err(|e| e.to_string())??;
    }

    if old_remembered {
        let _ = crate::crypto::dpapi::save_remembered_session("local_vault", &new_password);
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_sync_account(
    state: State<'_, SafeVaultState>,
    sync: State<'_, SafeSyncState>,
) -> Result<DeleteAccountOutcome, String> {
    if !sync.is_configured() {
        return Err("Encrypted sync is not configured in this build.".to_string());
    }
    if !sync.is_signed_in() {
        return Err("Sign in to sync before deleting the sync account.".to_string());
    }
    let (vault_deleted, account_deleted) = sync.delete_account().await?;
    sync.clear_session();
    sync.clear_persisted_session();
    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        if let Some(header) = vault.header.as_mut() {
            header.user = None;
        }
        vault.current_user = None;
        if vault.is_unlocked {
            let _ = vault.save_to_disk();
        }
    }
    let message = if account_deleted {
        "Sync account and encrypted vault deleted.".to_string()
    } else {
        "Encrypted vault deleted. The backend did not allow deleting the login record; contact the sync operator if needed.".to_string()
    };
    Ok(DeleteAccountOutcome {
        vault_deleted,
        account_deleted,
        message,
    })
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
