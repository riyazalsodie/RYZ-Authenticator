use crate::crypto::cipher::{decrypt_envelope, encrypt_envelope};
use crate::crypto::kdf::{derive_master_key, generate_salt};
use crate::crypto::totp::{Algorithm, OtpEngine, SecretBuffer, TotpConfig};
use crate::models::UserProfile;
use std::collections::HashMap;

#[cfg(windows)]
use crate::crypto::dpapi::{protect_bytes, unprotect_bytes};
#[cfg(windows)]
use crate::platform::dpapi::dpapi_unprotect as legacy_dpapi_unprotect;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use subtle::ConstantTimeEq;
use zeroize::Zeroize;

/// Protects the verifier key at rest. Only Windows currently has an OS-backed
/// credential protector; other platforms never persist a wrapped verifier and
/// always require the master password to unlock.
fn protect_verifier(key: &[u8; 32]) -> Option<Vec<u8>> {
    #[cfg(windows)]
    {
        return protect_bytes(key).ok();
    }
    #[cfg(not(windows))]
    {
        let _ = key;
        None
    }
}

#[cfg(windows)]
fn unprotect_verifier(wrapped: &[u8]) -> Result<(Vec<u8>, bool), String> {
    if let Ok(data) = unprotect_bytes(wrapped) {
        return Ok((data, false));
    }
    // Older Windows builds used DPAPI without additional device entropy.
    legacy_dpapi_unprotect(wrapped)
        .map(|data| (data, true))
        .map_err(|_| {
            "DPAPI decryption failed: session invalid, expired, or attempted replay from another machine"
                .to_string()
        })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountRecord {
    pub id: String,
    pub issuer: String,
    pub label: String,
    pub encrypted_secret: Vec<u8>,
    pub algorithm: Algorithm,
    pub digits: u32,
    pub period: u64,
    pub counter: u64,
    pub is_hotp: bool,
    #[serde(default)]
    pub is_steam: bool,
    pub is_favorite: bool,
    pub group_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    /// Tombstone used to propagate deletions across devices.
    #[serde(default)]
    pub deleted_at: Option<u64>,
    /// Hybrid logical clock components for conflict-free ordering across devices.
    #[serde(default)]
    pub hlc_ms: u64,
    #[serde(default)]
    pub hlc_counter: u32,
    #[serde(default)]
    pub hlc_node: String,
    /// User-defined drag order (lower first). None means default insertion order.
    #[serde(default)]
    pub sort_order: Option<u64>,
    /// When true, copying this account's code from the UI is blocked.
    #[serde(default)]
    pub copy_locked: bool,
}

/// One saved version of an account for history/rollback.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: String,
    pub account_id: String,
    /// "created", "before-edit", "deleted", "before-restore"
    pub action: String,
    pub timestamp: u64,
    pub snapshot: AccountRecord,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSettings {
    pub autostart: bool,
    pub close_to_tray: bool,
    pub auto_lock_minutes: u32,
    pub clipboard_clear_seconds: u32,
    #[serde(default)]
    pub auto_backup_enabled: bool,
    #[serde(default)]
    pub auto_backup_dir: Option<String>,
    #[serde(default = "default_auto_backup_keep")]
    pub auto_backup_keep: u32,
    #[serde(default)]
    pub last_auto_backup: u64,
}

fn default_auto_backup_keep() -> u32 {
    7
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            autostart: false,
            close_to_tray: true,
            auto_lock_minutes: 5,
            clipboard_clear_seconds: 30,
            auto_backup_enabled: false,
            auto_backup_dir: None,
            auto_backup_keep: 7,
            last_auto_backup: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultHeader {
    pub version: u32,
    pub salt: Vec<u8>,
    pub dpapi_wrapped_verifier: Option<Vec<u8>>,
    /// Keyed verifier used to reject an incorrect master password without touching account data.
    #[serde(default)]
    pub verifier: Option<Vec<u8>>,
    pub accounts: Vec<AccountRecord>,
    pub settings: Option<VaultSettings>,
    #[serde(default)]
    pub user: Option<UserProfile>,
    #[serde(default)]
    pub device_id: String,
    /// Account version history for rollback (bounded).
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BankLevelBackupEnvelope {
    pub magic: String,
    pub kdf: String,
    pub cipher: String,
    pub salt: Vec<u8>,
    pub envelope: Vec<u8>,
}

pub struct VaultStorage {
    pub vault_file: PathBuf,
    pub master_key: Option<[u8; 32]>,
    pub header: Option<VaultHeader>,
    pub is_unlocked: bool,
    pub current_user: Option<UserProfile>,
    lockout_file: PathBuf,
    failed_attempts: u32,
    locked_until: u64,
    secret_cache: HashMap<String, SecretBuffer>,
    code_cache: HashMap<String, (u64, String)>,
    last_activity_ms: u64,
    last_copied_code: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct LockoutState {
    failed_attempts: u32,
    locked_until: u64,
}

/// Input record used when bulk importing accounts from external files.
#[derive(Debug, Clone)]
pub struct NewAccountInput {
    pub issuer: String,
    pub label: String,
    pub secret: String,
    pub algorithm: Algorithm,
    pub digits: u32,
    pub period: u64,
    pub is_hotp: bool,
    pub is_steam: bool,
    pub group_id: Option<String>,
    pub counter: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupVerifyResult {
    pub accounts: usize,
    pub used_backup_password: bool,
}

impl VaultStorage {
    pub fn new(app_dir: PathBuf) -> Self {
        let vault_file = app_dir.join("ryz_vault.bin");
        let lockout_file = app_dir.join("ryz_lockout.json");
        let lockout: LockoutState = fs::read(&lockout_file)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        // Load the header read-only at startup so settings (close-to-tray, etc.)
        // and cached user info are available before the first unlock. The vault
        // stays locked until a password/key check succeeds.
        let loaded_header = fs::read(&vault_file)
            .ok()
            .and_then(|raw| serde_json::from_slice::<VaultHeader>(&raw).ok());
        let cached_user = loaded_header.as_ref().and_then(|h| h.user.clone());
        Self {
            vault_file,
            master_key: None,
            header: loaded_header,
            is_unlocked: false,
            current_user: cached_user,
            lockout_file,
            failed_attempts: lockout.failed_attempts,
            locked_until: lockout.locked_until,
            secret_cache: HashMap::new(),
            code_cache: HashMap::new(),
            last_activity_ms: 0,
            last_copied_code: None,
        }
    }

    pub fn last_copied_code(&self) -> Option<String> {
        self.last_copied_code.clone()
    }

    pub fn note_copied_code(&mut self, code: &str) {
        self.last_copied_code = Some(code.to_string());
    }

    pub fn clear_copied_code(&mut self) {
        self.last_copied_code = None;
    }

    pub fn touch_activity(&mut self) {
        self.last_activity_ms = now_ms();
    }

    pub fn idle_ms(&self) -> u64 {
        if self.last_activity_ms == 0 {
            return 0;
        }
        now_ms().saturating_sub(self.last_activity_ms)
    }

    fn invalidate_caches(&mut self) {
        self.secret_cache.clear();
        self.code_cache.clear();
    }

    fn save_lockout(&self) {
        let state = LockoutState {
            failed_attempts: self.failed_attempts,
            locked_until: self.locked_until,
        };
        if let Ok(json) = serde_json::to_vec(&state) {
            let temp = self.lockout_file.with_extension("tmp");
            if fs::write(&temp, json).is_ok() {
                let _ = fs::rename(&temp, &self.lockout_file);
            }
        }
    }

    pub fn lockout_message(&self) -> Option<String> {
        let now = now_ms();
        if self.locked_until > now {
            let secs = (self.locked_until - now + 999) / 1000;
            Some(format!(
                "Too many failed attempts. Lockout active, try again in {} s.",
                secs
            ))
        } else {
            None
        }
    }

    fn record_unlock_failure(&mut self) -> String {
        let now = now_ms();
        if self.locked_until > 0 && self.locked_until <= now {
            self.failed_attempts = 0;
            self.locked_until = 0;
        }
        self.failed_attempts = self.failed_attempts.saturating_add(1);
        if self.failed_attempts >= 5 {
            let exponent = self.failed_attempts.saturating_sub(5).min(4);
            let delay = (30u64 << exponent).min(300);
            self.locked_until = now + delay * 1000;
            self.failed_attempts = 4;
            self.save_lockout();
            return format!(
                "Invalid master password. Lockout active, try again in {} s.",
                delay
            );
        }
        self.save_lockout();
        "Invalid master password".to_string()
    }

    pub fn reset_lockout(&mut self) {
        self.failed_attempts = 0;
        self.locked_until = 0;
        self.save_lockout();
    }

    fn clear_unlock_failures(&mut self) {
        if self.failed_attempts != 0 || self.locked_until != 0 {
            self.failed_attempts = 0;
            self.locked_until = 0;
            self.save_lockout();
        }
    }

    fn ensure_device_id(header: &mut VaultHeader) {
        if header.device_id.trim().is_empty() {
            header.device_id = uuid::Uuid::new_v4().to_string();
        }
    }

    /// Checks if a vault file exists on disk
    pub fn vault_exists(&self) -> bool {
        self.vault_file.exists()
    }

    fn replace_master_key(&mut self, key: [u8; 32]) {
        if let Some(mut old) = self.master_key.take() {
            old.zeroize();
        }
        self.master_key = Some(key);
    }

    /// Initializes a brand new vault with master password
    pub fn initialize_new_vault(&mut self, password: &str) -> Result<(), String> {
        self.initialize_new_vault_with_salt(password, None)
    }

    /// Initializes a vault from a salt and an already-derived key. Used by sync
    /// login/registration so the same Argon2id derivation is never performed twice.
    pub fn initialize_new_vault_with_key(
        &mut self,
        salt_vec: Vec<u8>,
        key: &[u8; 32],
    ) -> Result<(), String> {
        if salt_vec.len() < 16 {
            return Err(
                "Salt must be at least 16 bytes for cryptographically secure KDF".to_string(),
            );
        }
        if self.vault_exists() && self.master_key.is_none() {
            return Err(
                "A vault already exists on this device. Unlock it first or reset the vault."
                    .to_string(),
            );
        }

        // Wrap master verification token with DPAPI for fast local unlocking on Windows.
        let dpapi_wrapped = protect_verifier(key);

        let mut existing_accounts = self
            .header
            .as_ref()
            .map(|h| h.accounts.clone())
            .unwrap_or_default();

        // If an unlocked vault is being re-initialized, carry its accounts forward under the new key.
        if !existing_accounts.is_empty() {
            let old_key = self.master_key.ok_or_else(|| {
                "Unlock the existing vault before initializing a new one.".to_string()
            })?;
            if &old_key != key {
                for acc in existing_accounts.iter_mut() {
                    let plain =
                        decrypt_envelope(&old_key, &acc.encrypted_secret).map_err(|_| {
                            "Could not re-encrypt the existing vault. Unlock it first.".to_string()
                        })?;
                    acc.encrypted_secret = encrypt_envelope(key, &plain.0)?;
                }
            }
        }

        let existing_settings = self
            .header
            .as_ref()
            .and_then(|h| h.settings.clone())
            .or_else(|| Some(VaultSettings::default()));

        let mut header = VaultHeader {
            version: 1,
            salt: salt_vec,
            dpapi_wrapped_verifier: dpapi_wrapped,
            verifier: Some(compute_verifier(key)),
            accounts: existing_accounts,
            settings: existing_settings,
            user: self
                .current_user
                .clone()
                .or_else(|| self.header.as_ref().and_then(|h| h.user.clone())),
            device_id: self
                .header
                .as_ref()
                .map(|h| h.device_id.clone())
                .unwrap_or_default(),
            history: self
                .header
                .as_ref()
                .map(|h| h.history.clone())
                .unwrap_or_default(),
        };
        Self::ensure_device_id(&mut header);

        self.replace_master_key(*key);
        self.header = Some(header);
        self.is_unlocked = true;
        self.invalidate_caches();
        self.clear_unlock_failures();
        self.touch_activity();

        self.save_to_disk()
    }

    /// Initializes a vault with master password and optional pre-existing cloud salt
    pub fn initialize_new_vault_with_salt(
        &mut self,
        password: &str,
        custom_salt: Option<Vec<u8>>,
    ) -> Result<(), String> {
        if password.len() < 8 {
            return Err("Master password must be at least 8 characters long".to_string());
        }
        let salt_vec = custom_salt.unwrap_or_else(|| generate_salt().to_vec());
        let derived = derive_master_key(password, &salt_vec)?;
        self.initialize_new_vault_with_key(salt_vec, &derived.0)
    }

    /// Fast path for sync login: when the on-disk vault already uses the sync
    /// email salt, verify the already-derived key directly instead of running
    /// Argon2id a second time. Returns Ok(false) when the salt differs.
    pub fn try_unlock_with_sync_key(
        &mut self,
        expected_salt: &[u8],
        key: &[u8; 32],
    ) -> Result<bool, String> {
        if !self.vault_exists() {
            return Ok(false);
        }

        let raw = fs::read(&self.vault_file).map_err(|e| format!("Failed to read vault: {}", e))?;
        let mut header: VaultHeader = serde_json::from_slice(&raw)
            .map_err(|e| format!("Failed to parse vault format: {}", e))?;

        if let Some(message) = self.lockout_message() {
            return Err(message);
        }
        if header.salt.as_slice() != expected_salt {
            return Ok(false);
        }
        if !header_key_matches(&header, key) {
            return Err(self.record_unlock_failure());
        }
        Self::ensure_device_id(&mut header);

        let mut should_save = false;
        if header.verifier.is_none() {
            header.verifier = Some(compute_verifier(key));
            should_save = true;
        }
        #[cfg(not(windows))]
        if header.dpapi_wrapped_verifier.is_some() {
            header.dpapi_wrapped_verifier = None;
            should_save = true;
        }
        if self.current_user.is_none() {
            self.current_user = header.user.clone();
        }
        self.replace_master_key(*key);
        self.header = Some(header);
        self.is_unlocked = true;
        self.invalidate_caches();
        self.clear_unlock_failures();
        self.touch_activity();
        if should_save {
            let _ = self.save_to_disk();
        }
        Ok(true)
    }

    /// Unlocks vault via master password
    pub fn unlock_with_password(&mut self, password: &str) -> Result<(), String> {
        if let Some(message) = self.lockout_message() {
            return Err(message);
        }
        if !self.vault_exists() {
            return Err("Vault file does not exist".to_string());
        }

        let raw = fs::read(&self.vault_file).map_err(|e| format!("Failed to read vault: {}", e))?;

        let mut header: VaultHeader = serde_json::from_slice(&raw)
            .map_err(|e| format!("Failed to parse vault format: {}", e))?;

        let derived = derive_master_key(password, &header.salt)?;
        if !header_key_matches(&header, &derived.0) {
            return Err(self.record_unlock_failure());
        }
        Self::ensure_device_id(&mut header);

        // Migrate legacy vaults that predate the verifier field.
        let mut should_save = false;
        if header.verifier.is_none() {
            header.verifier = Some(compute_verifier(&derived.0));
            should_save = true;
        }

        // Legacy non-Windows builds stored the raw vault key in this field. Remove it
        // as soon as the vault is unlocked with the master password.
        #[cfg(not(windows))]
        if header.dpapi_wrapped_verifier.is_some() {
            header.dpapi_wrapped_verifier = None;
            should_save = true;
        }

        if self.current_user.is_none() {
            self.current_user = header.user.clone();
        }
        self.replace_master_key(derived.0);
        self.header = Some(header);
        self.is_unlocked = true;
        self.invalidate_caches();
        self.clear_unlock_failures();
        self.touch_activity();

        if should_save {
            let _ = self.save_to_disk();
        }

        Ok(())
    }

    /// Re-encrypts every account with a new salt/key pair.
    /// Used when a local-only vault is first linked to a sync account.
    pub fn rekey_to(&mut self, new_salt: &[u8], new_key: &[u8; 32]) -> Result<(), String> {
        let old_key = self
            .master_key
            .as_ref()
            .ok_or("Vault is locked; unlock it before changing the key")?;
        let header = self.header.as_mut().ok_or("Vault not loaded")?;

        let mut rekeyed = Vec::with_capacity(header.accounts.len());
        for acc in header.accounts.iter() {
            let mut updated = acc.clone();
            match decrypt_envelope(old_key, &acc.encrypted_secret) {
                Ok(plain) => {
                    updated.encrypted_secret = encrypt_envelope(new_key, &plain.0)?;
                }
                Err(_) => {
                    // Already encrypted with the target key (for example, a retry after a partial migration).
                    if decrypt_envelope(new_key, &acc.encrypted_secret).is_err() {
                        return Err(format!(
                            "Could not re-encrypt account '{}'. Export a backup and retry.",
                            acc.label
                        ));
                    }
                }
            }
            rekeyed.push(updated);
        }

        header.accounts = rekeyed;
        header.salt = new_salt.to_vec();
        header.verifier = Some(compute_verifier(new_key));
        header.dpapi_wrapped_verifier = protect_verifier(new_key);
        self.replace_master_key(*new_key);
        self.is_unlocked = true;
        self.invalidate_caches();
        self.save_to_disk()
    }

    /// Unlocks vault automatically via Windows DPAPI local credentials.
    /// Non-Windows builds have no OS credential protector wired up, so this
    /// always fails there and the master password remains mandatory.
    pub fn unlock_with_dpapi(&mut self) -> Result<(), String> {
        #[cfg(not(windows))]
        {
            return Err(
                "System credential unlock is not available on this platform. Unlock with your master password."
                    .to_string(),
            );
        }

        #[cfg(windows)]
        {
            if !self.vault_exists() {
                return Err("Vault file does not exist".to_string());
            }

            let raw =
                fs::read(&self.vault_file).map_err(|e| format!("Failed to read vault: {}", e))?;

            let mut header: VaultHeader = serde_json::from_slice(&raw)
                .map_err(|e| format!("Failed to parse vault format: {}", e))?;

            if let Some(wrapped) = &header.dpapi_wrapped_verifier {
                let (mut unwrapped, migrated_from_legacy) = unprotect_verifier(wrapped)?;
                let result = if unwrapped.len() == 32 {
                    let mut key = [0u8; 32];
                    key.copy_from_slice(&unwrapped);
                    unwrapped.zeroize();
                    if !header_key_matches(&header, &key) {
                        return Err("DPAPI credential does not match this vault".to_string());
                    }
                    let mut should_save = migrated_from_legacy;
                    if migrated_from_legacy {
                        header.dpapi_wrapped_verifier = protect_verifier(&key);
                    }
                    if header.verifier.is_none() {
                        header.verifier = Some(compute_verifier(&key));
                        should_save = true;
                    }
                    if self.current_user.is_none() {
                        self.current_user = header.user.clone();
                    }
                    self.replace_master_key(key);
                    self.header = Some(header);
                    self.is_unlocked = true;
                    self.invalidate_caches();
                    self.touch_activity();
                    if should_save {
                        let _ = self.save_to_disk();
                    }
                    true
                } else {
                    false
                };
                unwrapped.zeroize();
                if result {
                    return Ok(());
                }
            }

            Err("DPAPI credential unlock not configured or unavailable".to_string())
        }
    }

    /// Locks vault and wipes cryptographic keys from memory
    pub fn lock(&mut self) {
        if let Some(mut key) = self.master_key.take() {
            key.zeroize();
        }
        self.secret_cache.clear();
        self.code_cache.clear();
        self.last_activity_ms = 0;
        self.is_unlocked = false;
    }

    pub fn require_unlocked(&self) -> Result<(), String> {
        if !self.is_unlocked || self.master_key.is_none() {
            return Err("Vault is locked. Unlock with your master password first.".to_string());
        }
        if self.header.is_none() {
            return Err("Vault not loaded".to_string());
        }
        Ok(())
    }

    /// Monotonic wall-clock timestamp for display and legacy merge compatibility.
    fn next_timestamp(&self) -> u64 {
        let max_existing = self
            .header
            .as_ref()
            .map(|h| {
                h.accounts
                    .iter()
                    .map(|a| a.updated_at.max(a.deleted_at.unwrap_or(0)))
                    .max()
                    .unwrap_or(0)
            })
            .unwrap_or(0);
        now_ms().max(max_existing.saturating_add(1))
    }

    /// Hybrid logical clock stamp: physical time with a logical counter that
    /// advances past every known record, plus the node id for deterministic ties.
    fn next_hlc(&self) -> (u64, u32, String) {
        let now = now_ms();
        let (max_ms, max_counter) = self
            .header
            .as_ref()
            .map(|h| {
                let mut ms = 0u64;
                let mut counter = 0u32;
                for acc in &h.accounts {
                    let a_ms = if acc.hlc_ms > 0 {
                        acc.hlc_ms
                    } else {
                        acc.updated_at
                    };
                    if a_ms > ms || (a_ms == ms && acc.hlc_counter > counter) {
                        ms = a_ms;
                        counter = acc.hlc_counter;
                    }
                }
                (ms, counter)
            })
            .unwrap_or((0, 0));
        let node = self
            .header
            .as_ref()
            .map(|h| h.device_id.clone())
            .unwrap_or_default();
        if now > max_ms {
            (now, 0, node)
        } else {
            (max_ms, max_counter.saturating_add(1), node)
        }
    }

    /// Adds an account and encrypts its raw secret using XChaCha20-Poly1305
    pub fn add_account(
        &mut self,
        issuer: String,
        label: String,
        raw_base32_secret: &str,
        algorithm: Algorithm,
        digits: u32,
        period: u64,
        is_hotp: bool,
        is_steam: bool,
        group_id: Option<String>,
        counter: u64,
    ) -> Result<String, String> {
        self.require_unlocked()?;
        validate_otp_config(digits, period)?;
        let key = self.master_key.as_ref().ok_or("Vault is locked")?;

        // Validate that secret can be decoded
        let _ = OtpEngine::decode_secret(raw_base32_secret)?;

        let encrypted_secret = encrypt_envelope(key, raw_base32_secret.as_bytes())?;
        let id = uuid::Uuid::new_v4().to_string();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();

        let record = AccountRecord {
            id: id.clone(),
            issuer,
            label,
            encrypted_secret,
            algorithm,
            digits,
            period,
            counter: if is_hotp { counter } else { 0 },
            is_hotp,
            is_steam,
            is_favorite: false,
            group_id,
            created_at: now,
            updated_at: now,
            deleted_at: None,
            hlc_ms,
            hlc_counter,
            hlc_node,
            sort_order: None,
            copy_locked: false,
        };

        let previous = self.header.clone();
        if let Some(header) = self.header.as_mut() {
            header.accounts.push(record.clone());
        }
        self.push_history("created", &record);
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        self.invalidate_caches();
        Ok(id)
    }

    /// Adds many accounts with a single disk write. Invalid entries are skipped.
    pub fn add_accounts_batch(&mut self, inputs: Vec<NewAccountInput>) -> Result<usize, String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let mut added = 0usize;
        let key = *self.master_key.as_ref().ok_or("Vault is locked")?;
        for input in inputs {
            if validate_otp_config(input.digits, input.period).is_err() {
                continue;
            }
            if input.is_steam && input.digits != 5 {
                continue;
            }
            let trimmed = input.secret.trim();
            if OtpEngine::decode_secret(trimmed).is_err() {
                continue;
            }
            let Ok(encrypted_secret) = encrypt_envelope(&key, trimmed.as_bytes()) else {
                continue;
            };
            let now = self.next_timestamp();
            let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
            let record = AccountRecord {
                id: uuid::Uuid::new_v4().to_string(),
                issuer: if input.issuer.trim().is_empty() {
                    "Service".to_string()
                } else {
                    input.issuer.trim().to_string()
                },
                label: if input.label.trim().is_empty() {
                    "Account".to_string()
                } else {
                    input.label.trim().to_string()
                },
                encrypted_secret,
                algorithm: input.algorithm,
                digits: input.digits,
                period: input.period,
                counter: if input.is_hotp { input.counter } else { 0 },
                is_hotp: input.is_hotp,
                is_steam: input.is_steam,
                is_favorite: false,
                group_id: input.group_id,
                created_at: now,
                updated_at: now,
                deleted_at: None,
                hlc_ms,
                hlc_counter,
                hlc_node,
                sort_order: None,
                copy_locked: false,
            };
            if let Some(header) = self.header.as_mut() {
                header.accounts.push(record.clone());
            } else {
                self.header = previous;
                return Err("Vault not loaded".to_string());
            }
            self.push_history("created", &record);
            added += 1;
        }
        if added == 0 {
            self.header = previous;
            return Err("No valid accounts found to import.".to_string());
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        self.invalidate_caches();
        Ok(added)
    }

    /// Advances the HOTP counter for a counter-based account and persists it.
    pub fn increment_hotp_counter(&mut self, id: &str) -> Result<u64, String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let result = {
            let header = self.header.as_mut().ok_or("Vault not loaded")?;
            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id && a.deleted_at.is_none())
                .ok_or_else(|| "Account not found".to_string())?;
            if !acc.is_hotp {
                return Err("Account is not counter-based (HOTP).".to_string());
            }
            acc.counter = acc.counter.saturating_add(1);
            acc.updated_at = now;
            acc.hlc_ms = hlc_ms;
            acc.hlc_counter = hlc_counter;
            acc.hlc_node = hlc_node;
            acc.counter
        };
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        self.invalidate_caches();
        Ok(result)
    }

    /// Deletes an account by writing a tombstone, so the deletion can sync to other devices.
    pub fn delete_account(&mut self, id: &str) -> Result<(), String> {
        self.require_unlocked()?;
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let previous = self.header.clone();
        let snapshot = {
            let header = self.header.as_ref().ok_or("Vault not loaded")?;
            header
                .accounts
                .iter()
                .find(|a| a.id == id)
                .cloned()
                .ok_or_else(|| "Account not found".to_string())?
        };
        if let Some(header) = self.header.as_mut() {
            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id)
                .ok_or_else(|| "Account not found".to_string())?;
            acc.deleted_at = Some(now);
            acc.updated_at = now;
            acc.hlc_ms = hlc_ms;
            acc.hlc_counter = hlc_counter;
            acc.hlc_node = hlc_node;
        } else {
            return Err("Vault not loaded".to_string());
        }
        self.push_history("deleted", &snapshot);
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        self.invalidate_caches();
        Ok(())
    }

    /// Edits an existing account's details and optionally rotates its secret
    pub fn edit_account(
        &mut self,
        id: &str,
        issuer: String,
        label: String,
        new_secret: Option<String>,
        algorithm: Option<Algorithm>,
        digits: Option<u32>,
        period: Option<u64>,
        group_id: Option<Option<String>>,
    ) -> Result<(), String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let result = (|| -> Result<(), String> {
            let key = self.master_key.as_ref().ok_or("Vault is locked")?;
            let header = self.header.as_mut().ok_or("Vault not loaded")?;

            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id && a.deleted_at.is_none())
                .ok_or_else(|| "Account not found".to_string())?;

            let next_digits = digits.unwrap_or(acc.digits);
            let next_period = period.unwrap_or(acc.period);
            validate_otp_config(next_digits, next_period)?;

            acc.issuer = issuer;
            acc.label = label;
            if let Some(alg) = algorithm {
                acc.algorithm = alg;
            }
            acc.digits = next_digits;
            acc.period = next_period;
            if let Some(grp) = group_id {
                acc.group_id = grp;
            }

            if let Some(secret) = new_secret {
                let trimmed = secret.trim();
                if !trimmed.is_empty() {
                    let _ = OtpEngine::decode_secret(trimmed)?;
                    acc.encrypted_secret = encrypt_envelope(key, trimmed.as_bytes())?;
                }
            }

            acc.updated_at = now;
            acc.hlc_ms = hlc_ms;
            acc.hlc_counter = hlc_counter;
            acc.hlc_node = hlc_node;
            Ok(())
        })();
        if let Err(error) = result {
            self.header = previous;
            return Err(error);
        }
        if let Some(before) = previous
            .as_ref()
            .and_then(|h| h.accounts.iter().find(|a| a.id == id).cloned())
        {
            self.push_history("before-edit", &before);
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        self.invalidate_caches();
        Ok(())
    }

    /// Assigns an account to a group or clears it
    pub fn assign_account_group(
        &mut self,
        id: &str,
        group_id: Option<String>,
    ) -> Result<(), String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        {
            let header = self.header.as_mut().ok_or("Vault not loaded")?;
            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id && a.deleted_at.is_none())
                .ok_or_else(|| "Account not found".to_string())?;

            acc.group_id = group_id;
            acc.updated_at = now;
            acc.hlc_ms = hlc_ms;
            acc.hlc_counter = hlc_counter;
            acc.hlc_node = hlc_node;
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(())
    }

    /// Toggles account favorite status
    pub fn toggle_favorite(&mut self, id: &str) -> Result<bool, String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let new_val = {
            let header = self.header.as_mut().ok_or("Vault not loaded")?;
            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id && a.deleted_at.is_none())
                .ok_or_else(|| "Account not found".to_string())?;
            acc.is_favorite = !acc.is_favorite;
            acc.updated_at = now;
            acc.hlc_ms = hlc_ms;
            acc.hlc_counter = hlc_counter;
            acc.hlc_node = hlc_node;
            acc.is_favorite
        };
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(new_val)
    }

    /// Computes transient OTP codes for all active accounts without leaking secrets.
    /// Decrypted secrets are cached (zeroized on lock/invalidation) and TOTP codes are
    /// reused while the time step is unchanged.
    pub fn compute_active_codes(&mut self) -> Result<Vec<ActiveCodeDTO>, String> {
        let key = *self.master_key.as_ref().ok_or("Vault is locked")?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        // Ensure the cache has an entry for every active, valid account.
        let to_load: Vec<(String, Vec<u8>, bool)> = {
            let header = self.header.as_ref().ok_or("Vault not initialized")?;
            header
                .accounts
                .iter()
                .filter(|acc| {
                    acc.deleted_at.is_none()
                        && validate_otp_config(acc.digits, acc.period).is_ok()
                        && !self.secret_cache.contains_key(&acc.id)
                })
                .filter_map(|acc| {
                    let plain = decrypt_envelope(&key, &acc.encrypted_secret).ok()?;
                    Some((acc.id.clone(), plain.0.clone(), true))
                })
                .collect()
        };
        for (id, plain, is_plain_bytes) in to_load {
            let decoded = if is_plain_bytes {
                let Ok(secret_str) = std::str::from_utf8(&plain) else {
                    continue;
                };
                OtpEngine::decode_secret(secret_str).ok()
            } else {
                None
            };
            if let Some(secret) = decoded {
                self.secret_cache.insert(id, secret);
            }
        }

        let header = self.header.as_ref().ok_or("Vault not initialized")?;
        let mut results = Vec::new();
        let mut new_cache_entries: Vec<(String, u64, String)> = Vec::new();

        let mut ordered_accounts: Vec<&AccountRecord> = header.accounts.iter().collect();
        ordered_accounts.sort_by_key(|acc| {
            (
                acc.sort_order.unwrap_or(u64::MAX),
                acc.created_at,
                acc.id.clone(),
            )
        });

        for acc in ordered_accounts {
            if acc.deleted_at.is_some() {
                continue;
            }
            if validate_otp_config(acc.digits, acc.period).is_err() {
                continue;
            }
            let Some(secret) = self.secret_cache.get(&acc.id) else {
                continue;
            };

            let cache_key = if acc.is_hotp {
                acc.counter
            } else {
                now / acc.period
            };
            let code = match self.code_cache.get(&acc.id) {
                Some((step, code)) if *step == cache_key => code.clone(),
                _ => {
                    let config = TotpConfig {
                        algorithm: acc.algorithm,
                        digits: acc.digits,
                        period: acc.period,
                    };
                    let computed = if acc.is_steam {
                        OtpEngine::compute_steam(secret, now / acc.period).ok()
                    } else if acc.is_hotp {
                        OtpEngine::compute_hotp(secret, acc.counter, &config).ok()
                    } else {
                        OtpEngine::compute_hotp(secret, now / acc.period, &config).ok()
                    };
                    let Some(code) = computed else {
                        continue;
                    };
                    new_cache_entries.push((acc.id.clone(), cache_key, code.clone()));
                    code
                }
            };
            let remaining = if acc.is_hotp || acc.is_steam {
                0
            } else {
                acc.period - (now % acc.period)
            };

            results.push(ActiveCodeDTO {
                id: acc.id.clone(),
                issuer: acc.issuer.clone(),
                label: acc.label.clone(),
                current_code: code,
                remaining_seconds: remaining,
                period: acc.period,
                digits: acc.digits,
                algorithm: acc.algorithm,
                is_favorite: acc.is_favorite,
                is_hotp: acc.is_hotp,
                is_steam: acc.is_steam,
                copy_locked: acc.copy_locked,
                group_id: acc.group_id.clone(),
            });
        }
        for (id, step, code) in new_cache_entries {
            self.code_cache.insert(id, (step, code));
        }

        Ok(results)
    }

    fn push_history(&mut self, action: &str, snapshot: &AccountRecord) {
        if let Some(header) = self.header.as_mut() {
            header.history.push(HistoryEntry {
                id: uuid::Uuid::new_v4().to_string(),
                account_id: snapshot.id.clone(),
                action: action.to_string(),
                timestamp: now_ms(),
                snapshot: snapshot.clone(),
            });
            if header.history.len() > 200 {
                let excess = header.history.len() - 200;
                header.history.drain(0..excess);
            }
        }
    }

    /// Toggles whether copying this account's code is locked in the UI.
    pub fn toggle_copy_lock(&mut self, id: &str) -> Result<bool, String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let new_val = {
            let header = self.header.as_mut().ok_or("Vault not loaded")?;
            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id && a.deleted_at.is_none())
                .ok_or_else(|| "Account not found".to_string())?;
            acc.copy_locked = !acc.copy_locked;
            acc.updated_at = now;
            acc.hlc_ms = hlc_ms;
            acc.hlc_counter = hlc_counter;
            acc.hlc_node = hlc_node;
            acc.copy_locked
        };
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(new_val)
    }

    /// Reorders accounts according to `ids`; any active accounts not listed keep their
    /// relative order after the listed ones.
    pub fn reorder_accounts(&mut self, ids: &[String]) -> Result<(), String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        {
            let header = self.header.as_mut().ok_or("Vault not loaded")?;
            let rank: HashMap<&str, usize> = ids
                .iter()
                .enumerate()
                .map(|(index, id)| (id.as_str(), index))
                .collect();
            let mut order: Vec<usize> = (0..header.accounts.len()).collect();
            order.sort_by_key(|&index| {
                let acc = &header.accounts[index];
                let is_listed = rank.get(acc.id.as_str()).copied();
                (
                    acc.deleted_at.is_some(),
                    is_listed.is_none(),
                    is_listed.unwrap_or(usize::MAX),
                    acc.sort_order.unwrap_or(u64::MAX),
                    acc.created_at,
                )
            });
            for (position, index) in order.into_iter().enumerate() {
                let acc = &mut header.accounts[index];
                if acc.deleted_at.is_some() {
                    continue;
                }
                acc.sort_order = Some(position as u64);
                acc.updated_at = now;
                acc.hlc_ms = hlc_ms;
                acc.hlc_counter = hlc_counter;
                acc.hlc_node = hlc_node.clone();
            }
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(())
    }

    /// Returns saved versions for an account, newest first.
    pub fn account_history(&self, account_id: &str) -> Vec<HistoryEntry> {
        let mut entries: Vec<HistoryEntry> = self
            .header
            .as_ref()
            .map(|h| {
                h.history
                    .iter()
                    .filter(|entry| entry.account_id == account_id)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        entries.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        entries
    }

    /// Restores an account from a saved history entry.
    pub fn restore_history_entry(&mut self, entry_id: &str) -> Result<(), String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let snapshot = self
            .header
            .as_ref()
            .ok_or("Vault not loaded")?
            .history
            .iter()
            .find(|entry| entry.id == entry_id)
            .map(|entry| entry.snapshot.clone())
            .ok_or_else(|| "History entry not found".to_string())?;
        let current = self
            .header
            .as_ref()
            .and_then(|h| h.accounts.iter().find(|a| a.id == snapshot.id).cloned());
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        {
            let header = self.header.as_mut().ok_or("Vault not loaded")?;
            if let Some(acc) = header.accounts.iter_mut().find(|a| a.id == snapshot.id) {
                let id = acc.id.clone();
                let created_at = acc.created_at;
                *acc = snapshot.clone();
                acc.id = id;
                acc.created_at = created_at;
                acc.deleted_at = None;
                acc.updated_at = now;
                acc.hlc_ms = hlc_ms;
                acc.hlc_counter = hlc_counter;
                acc.hlc_node = hlc_node;
            } else {
                let mut restored = snapshot.clone();
                restored.deleted_at = None;
                restored.updated_at = now;
                restored.hlc_ms = hlc_ms;
                restored.hlc_counter = hlc_counter;
                restored.hlc_node = hlc_node;
                header.accounts.push(restored);
            }
        }
        if let Some(before) = current {
            self.push_history("before-restore", &before);
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        self.invalidate_caches();
        Ok(())
    }

    /// Builds a printable HTML recovery sheet (contains plaintext secrets).
    pub fn export_recovery_sheet_html(&self) -> Result<String, String> {
        let portable: serde_json::Value =
            serde_json::from_str(&self.export_portable_json()?).map_err(|e| e.to_string())?;
        let accounts = portable
            .get("accounts")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let esc = |value: &str| -> String {
            value
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('"', "&quot;")
        };
        let mut rows = String::new();
        for (index, acc) in accounts.iter().enumerate() {
            let issuer = esc(acc.get("issuer").and_then(|v| v.as_str()).unwrap_or(""));
            let label = esc(acc.get("label").and_then(|v| v.as_str()).unwrap_or(""));
            let secret = esc(acc.get("secret").and_then(|v| v.as_str()).unwrap_or(""));
            let algorithm = esc(acc.get("algorithm").and_then(|v| v.as_str()).unwrap_or(""));
            let digits = acc.get("digits").and_then(|v| v.as_u64()).unwrap_or(6);
            let period = acc.get("period").and_then(|v| v.as_u64()).unwrap_or(30);
            let kind = if acc
                .get("is_hotp")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                "HOTP"
            } else if acc
                .get("is_steam")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                "Steam"
            } else {
                "TOTP"
            };
            let uri = esc(acc.get("uri").and_then(|v| v.as_str()).unwrap_or(""));
            rows.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td>{}</td><td class=\"mono\">{}</td><td>{} / {}</td><td>{} / {}s</td><td class=\"uri\">{}</td></tr>",
                index + 1, issuer, label, secret, kind, algorithm, digits, period, uri
            ));
        }
        let generated = chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string();
        Ok(format!(
            r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>RYZ Auth Recovery Sheet</title>
<style>
body{{font-family:Segoe UI,Arial,sans-serif;margin:28px;color:#111;}}
h1{{font-size:20px;margin:0 0 4px;}}
.meta{{color:#444;font-size:12px;margin-bottom:16px;}}
.warn{{border:2px solid #b91c1c;background:#fef2f2;color:#7f1d1d;padding:10px 12px;border-radius:8px;font-size:12px;margin-bottom:18px;}}
table{{width:100%;border-collapse:collapse;font-size:11px;}}
th,td{{border:1px solid #cbd5e1;padding:6px 7px;text-align:left;vertical-align:top;}}
th{{background:#f1f5f9;font-size:10px;text-transform:uppercase;letter-spacing:.06em;}}
.mono{{font-family:Consolas,monospace;font-weight:700;letter-spacing:.04em;white-space:nowrap;}}
.uri{{font-family:Consolas,monospace;font-size:9px;word-break:break-all;}}
@media print{{.warn{{border-color:#000;background:#fff;color:#000;}} body{{margin:12mm;}}}}
</style></head><body>
<h1>RYZ Auth - Offline Recovery Sheet</h1>
<div class="meta">Generated {generated} - {count} active account(s)</div>
<div class="warn"><strong>CONFIDENTIAL:</strong> This sheet contains plaintext TOTP setup keys. Print it, store it offline in a safe place, and destroy any temporary copies. Anyone with these keys can generate your one-time codes.</div>
<table><thead><tr><th>#</th><th>Service</th><th>Account</th><th>Secret (Base32)</th><th>Type / Algo</th><th>Params</th><th>otpauth URI</th></tr></thead><tbody>{rows}</tbody></table>
</body></html>"#,
            generated = generated,
            count = accounts.len(),
            rows = rows
        ))
    }

    /// Retrieves current vault settings or default
    pub fn get_settings(&self) -> VaultSettings {
        self.header
            .as_ref()
            .and_then(|h| h.settings.clone())
            .unwrap_or_default()
    }

    /// Updates vault settings and persists to disk
    pub fn update_settings(&mut self, settings: VaultSettings) -> Result<(), String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        if let Some(header) = self.header.as_mut() {
            header.settings = Some(settings);
        } else {
            return Err("Vault not loaded".to_string());
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(())
    }

    /// Re-derives the vault key from a candidate master password and compares the verifier.
    pub fn verify_master_password(&self, password: &str) -> Result<(), String> {
        let header = self.header.as_ref().ok_or("Vault not loaded")?;
        let derived = derive_master_key(password, &header.salt)?;
        if header_key_matches(header, &derived.0) {
            Ok(())
        } else {
            Err("Incorrect master password".to_string())
        }
    }

    /// Inspects an encrypted backup without modifying the vault.
    pub fn inspect_backup(
        &self,
        backup_json: &str,
        password: Option<&str>,
    ) -> Result<BackupVerifyResult, String> {
        if let Ok(v2_pkg) = serde_json::from_str::<BankLevelBackupEnvelope>(backup_json) {
            if v2_pkg.magic != "RYZ_VAULT_AEAD_V2" {
                return Err("Unrecognized or tampered backup signature".to_string());
            }
            if v2_pkg.kdf != "Argon2id-v13-m64MB-t3-p4"
                || v2_pkg.cipher != "XChaCha20-Poly1305-256bit-AEAD"
            {
                return Err("Unsupported backup encryption parameters".to_string());
            }
            if v2_pkg.salt.len() < 16 {
                return Err("Backup salt is missing or too short".to_string());
            }
            let current_key = self.master_key.ok_or("Vault is locked")?;
            let mut used_backup_password = false;
            let decrypted = match decrypt_envelope(&current_key, &v2_pkg.envelope) {
                Ok(plain) => plain.0.clone(),
                Err(_) => {
                    let Some(pw) = password.filter(|p| !p.is_empty()) else {
                        return Err(
                            "Backup uses a different vault key. Enter the backup password to verify it."
                                .to_string(),
                        );
                    };
                    let derived = derive_master_key(pw, &v2_pkg.salt)?;
                    let plain = decrypt_envelope(&derived.0, &v2_pkg.envelope).map_err(|_| {
                        "Decryption failed: incorrect backup password or corrupted backup file."
                            .to_string()
                    })?;
                    used_backup_password = true;
                    plain.0.clone()
                }
            };
            let accounts: Vec<AccountRecord> = serde_json::from_slice(&decrypted)
                .map_err(|e| format!("Corrupted accounts payload: {}", e))?;
            for acc in &accounts {
                validate_otp_config(acc.digits, acc.period)?;
            }
            Ok(BackupVerifyResult {
                accounts: accounts.iter().filter(|a| a.deleted_at.is_none()).count(),
                used_backup_password,
            })
        } else if let Ok(v1_pkg) = serde_json::from_str::<VaultHeader>(backup_json) {
            let key = self.master_key.ok_or("Vault is locked")?;
            let count = v1_pkg
                .accounts
                .iter()
                .filter(|acc| {
                    validate_otp_config(acc.digits, acc.period).is_ok()
                        && decrypt_envelope(&key, &acc.encrypted_secret).is_ok()
                })
                .count();
            if count == 0 && !v1_pkg.accounts.is_empty() {
                return Err("Legacy backup has no accounts encrypted for this vault.".to_string());
            }
            Ok(BackupVerifyResult {
                accounts: count,
                used_backup_password: false,
            })
        } else {
            Err("Invalid or unparseable backup file format".to_string())
        }
    }

    /// Writes an automatic encrypted backup when due (or immediately when `force`).
    pub fn create_auto_backup(&mut self, force: bool) -> Result<Option<String>, String> {
        self.require_unlocked()?;
        let settings = self.get_settings();
        let Some(dir) = settings
            .auto_backup_dir
            .clone()
            .filter(|d| !d.trim().is_empty())
        else {
            if force {
                return Err("Choose an auto-backup folder first.".to_string());
            }
            return Ok(None);
        };
        if !force {
            if !settings.auto_backup_enabled {
                return Ok(None);
            }
            let now = now_ms();
            if settings.last_auto_backup > 0
                && now.saturating_sub(settings.last_auto_backup) < 24 * 60 * 60 * 1000
            {
                return Ok(None);
            }
        }
        let backup_json = self.export_encrypted_vault()?;
        let dir_path = PathBuf::from(&dir);
        fs::create_dir_all(&dir_path)
            .map_err(|e| format!("Could not create backup folder: {}", e))?;
        let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
        let filename = format!("ryz_auto_backup_{}.ryzbackup", stamp);
        let target = dir_path.join(&filename);
        let tmp = target.with_extension("tmp");
        fs::write(&tmp, backup_json.as_bytes())
            .map_err(|e| format!("Auto-backup write failed: {}", e))?;
        fs::rename(&tmp, &target).map_err(|e| format!("Auto-backup finalize failed: {}", e))?;

        // Rotate old automatic backups, keeping the newest N files.
        let keep = settings.auto_backup_keep.max(1) as usize;
        if let Ok(entries) = fs::read_dir(&dir_path) {
            let mut backups: Vec<PathBuf> = entries
                .filter_map(|entry| entry.ok().map(|e| e.path()))
                .filter(|path| {
                    path.file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.starts_with("ryz_auto_backup_") && n.ends_with(".ryzbackup"))
                        .unwrap_or(false)
                })
                .collect();
            backups.sort();
            backups.reverse();
            for stale in backups.into_iter().skip(keep) {
                let _ = fs::remove_file(stale);
            }
        }

        let previous = self.header.clone();
        if let Some(header) = self.header.as_mut() {
            let mut updated = header.settings.clone().unwrap_or_default();
            updated.last_auto_backup = now_ms();
            header.settings = Some(updated);
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(Some(target.to_string_lossy().to_string()))
    }

    /// Exports active accounts as portable JSON including otpauth:// URIs (plaintext).
    pub fn export_portable_json(&self) -> Result<String, String> {
        let key = *self.master_key.as_ref().ok_or("Vault is locked")?;
        let header = self.header.as_ref().ok_or("Vault not loaded")?;
        let mut accounts = Vec::new();
        for acc in &header.accounts {
            if acc.deleted_at.is_some() {
                continue;
            }
            let plain = decrypt_envelope(&key, &acc.encrypted_secret)
                .map_err(|_| format!("Could not decrypt account '{}'", acc.label))?;
            let secret = String::from_utf8(plain.0.clone())
                .map_err(|_| format!("Invalid secret encoding for '{}'", acc.label))?;
            let alg = match acc.algorithm {
                Algorithm::SHA1 => "SHA1",
                Algorithm::SHA256 => "SHA256",
                Algorithm::SHA512 => "SHA512",
            };
            let otp_type = if acc.is_hotp { "hotp" } else { "totp" };
            let label_enc =
                urlencoding_encode(&format!("{}:{}", acc.issuer.trim(), acc.label.trim()));
            let issuer_enc = urlencoding_encode(&acc.issuer);
            let mut uri = format!(
                "otpauth://{} /{}?secret={}&issuer={}&algorithm={}&digits={}&period={}",
                otp_type,
                label_enc,
                urlencoding_encode(&secret),
                issuer_enc,
                alg,
                acc.digits,
                acc.period
            )
            .replace("otpauth://totp /", "otpauth://totp/")
            .replace("otpauth://hotp /", "otpauth://hotp/");
            if acc.is_hotp {
                uri.push_str(&format!("&counter={}", acc.counter));
            }
            if acc.is_steam {
                uri.push_str("&type=steam");
            }
            accounts.push(serde_json::json!({
                "issuer": acc.issuer,
                "label": acc.label,
                "secret": secret,
                "algorithm": alg,
                "digits": acc.digits,
                "period": acc.period,
                "is_hotp": acc.is_hotp,
                "is_steam": acc.is_steam,
                "counter": acc.counter,
                "group_id": acc.group_id,
                "favorite": acc.is_favorite,
                "uri": uri,
            }));
        }
        serde_json::to_string_pretty(&serde_json::json!({
            "format": "ryz-portable-v1",
            "exported_at": chrono::Utc::now().to_rfc3339(),
            "accounts": accounts,
        }))
        .map_err(|e| format!("Portable export serialization failed: {}", e))
    }

    /// Returns a list of integrity problems (empty means healthy).
    pub fn integrity_issues(&self) -> Vec<String> {
        let mut issues = Vec::new();
        let Some(header) = self.header.as_ref() else {
            issues.push("Vault header is not loaded.".to_string());
            return issues;
        };
        if header.salt.len() < 16 {
            issues.push("Vault salt is missing or too short.".to_string());
        }
        if header.verifier.is_none() {
            issues.push("Vault has no password verifier (legacy format).".to_string());
        }
        if header.device_id.trim().is_empty() {
            issues.push("Vault is missing its device identifier.".to_string());
        }
        if let Some(key) = self.master_key.as_ref() {
            for acc in &header.accounts {
                if acc.deleted_at.is_some() {
                    continue;
                }
                let name = if acc.issuer.trim().is_empty() {
                    acc.label.clone()
                } else {
                    format!("{} ({})", acc.issuer, acc.label)
                };
                if let Err(error) = validate_otp_config(acc.digits, acc.period) {
                    issues.push(format!("{}: {}", name, error));
                    continue;
                }
                match decrypt_envelope(key, &acc.encrypted_secret) {
                    Ok(plain) => match std::str::from_utf8(&plain.0) {
                        Ok(secret) => {
                            if let Err(error) = OtpEngine::decode_secret(secret) {
                                issues.push(format!("{}: secret decode failed ({})", name, error));
                            }
                        }
                        Err(_) => issues.push(format!("{}: secret is not valid UTF-8", name)),
                    },
                    Err(_) => {
                        issues.push(format!("{}: encrypted secret cannot be decrypted", name))
                    }
                }
            }
        }
        issues
    }

    /// Renames a group across all active accounts.
    pub fn rename_group(&mut self, old_name: &str, new_name: &str) -> Result<usize, String> {
        self.require_unlocked()?;
        let new_name = new_name.trim();
        if new_name.is_empty() {
            return Err("New group name cannot be empty.".to_string());
        }
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let mut count = 0usize;
        let header = self.header.as_mut().ok_or("Vault not loaded")?;
        for acc in header.accounts.iter_mut() {
            if acc.deleted_at.is_some() {
                continue;
            }
            if acc
                .group_id
                .as_deref()
                .map(|g| g.eq_ignore_ascii_case(old_name.trim()))
                .unwrap_or(false)
            {
                acc.group_id = Some(new_name.to_string());
                acc.updated_at = now;
                acc.hlc_ms = hlc_ms;
                acc.hlc_counter = hlc_counter;
                acc.hlc_node = hlc_node.clone();
                count += 1;
            }
        }
        if count == 0 {
            return Ok(0);
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(count)
    }

    /// Removes a group from all active accounts.
    pub fn delete_group(&mut self, name: &str) -> Result<usize, String> {
        self.require_unlocked()?;
        let previous = self.header.clone();
        let now = self.next_timestamp();
        let (hlc_ms, hlc_counter, hlc_node) = self.next_hlc();
        let mut count = 0usize;
        let header = self.header.as_mut().ok_or("Vault not loaded")?;
        for acc in header.accounts.iter_mut() {
            if acc.deleted_at.is_some() {
                continue;
            }
            if acc
                .group_id
                .as_deref()
                .map(|g| g.eq_ignore_ascii_case(name.trim()))
                .unwrap_or(false)
            {
                acc.group_id = None;
                acc.updated_at = now;
                acc.hlc_ms = hlc_ms;
                acc.hlc_counter = hlc_counter;
                acc.hlc_node = hlc_node.clone();
                count += 1;
            }
        }
        if count == 0 {
            return Ok(0);
        }
        if let Err(error) = self.save_to_disk() {
            self.header = previous;
            return Err(error);
        }
        Ok(count)
    }

    /// Exports vault as an encrypted JSON backup bundle
    pub fn export_encrypted_vault(&self) -> Result<String, String> {
        let key = self
            .master_key
            .as_ref()
            .ok_or("Vault is locked. Unlock before exporting.")?;
        let header = self.header.as_ref().ok_or("Vault not loaded")?;

        // Bank-Level Zero-Knowledge Architecture:
        // Encrypt the entire account array (including all issuers, labels, algorithms, and secrets)
        // so NO plaintext metadata is visible to any forensic analyst or file sniffer.
        let plaintext_bytes = serde_json::to_vec(&header.accounts)
            .map_err(|e| format!("Serialization failure: {}", e))?;

        let envelope = encrypt_envelope(key, &plaintext_bytes)?;

        let backup = BankLevelBackupEnvelope {
            magic: "RYZ_VAULT_AEAD_V2".to_string(),
            kdf: "Argon2id-v13-m64MB-t3-p4".to_string(),
            cipher: "XChaCha20-Poly1305-256bit-AEAD".to_string(),
            salt: header.salt.clone(),
            envelope,
        };

        serde_json::to_string_pretty(&backup).map_err(|e| format!("Export encoding failure: {}", e))
    }

    /// Imports accounts from an encrypted backup bundle. V2 backups are encrypted
    /// with a key derived from the backup's own salt and the master password that
    /// was active when the export was created; pass that password as `password`
    /// when importing into a vault with a different salt/key.
    pub fn import_encrypted_vault(
        &mut self,
        backup_json: &str,
        password: Option<&str>,
    ) -> Result<usize, String> {
        self.require_unlocked()?;
        let current_key = *self
            .master_key
            .as_ref()
            .ok_or("Vault is locked. Unlock before importing.")?;
        let previous = self.header.clone();

        // Detect format: V2 Bank-Level Zero-Knowledge vs Legacy V1
        let mut payload_key = current_key;
        let imported_accounts: Vec<AccountRecord> = if let Ok(v2_pkg) =
            serde_json::from_str::<BankLevelBackupEnvelope>(backup_json)
        {
            if v2_pkg.magic != "RYZ_VAULT_AEAD_V2" {
                return Err("Unrecognized or tampered backup signature".to_string());
            }
            if v2_pkg.kdf != "Argon2id-v13-m64MB-t3-p4"
                || v2_pkg.cipher != "XChaCha20-Poly1305-256bit-AEAD"
            {
                return Err("Unsupported backup encryption parameters".to_string());
            }
            if v2_pkg.salt.len() < 16 {
                return Err("Backup salt is missing or too short".to_string());
            }
            let decrypted = match decrypt_envelope(&current_key, &v2_pkg.envelope) {
                Ok(plain) => plain.0.clone(),
                Err(_) => {
                    let Some(pw) = password.filter(|p| !p.is_empty()) else {
                        return Err(
                            "Decryption failed: this backup was created with a different vault key. Enter the backup password.".to_string(),
                        );
                    };
                    let derived = derive_master_key(pw, &v2_pkg.salt)?;
                    let plain = decrypt_envelope(&derived.0, &v2_pkg.envelope).map_err(|_| {
                        "Decryption failed: incorrect backup password or corrupted backup file."
                            .to_string()
                    })?;
                    payload_key.copy_from_slice(&derived.0);
                    plain.0.clone()
                }
            };
            serde_json::from_slice(&decrypted)
                .map_err(|e| format!("Corrupted accounts payload: {}", e))?
        } else if let Ok(v1_pkg) = serde_json::from_str::<VaultHeader>(backup_json) {
            // Legacy V1 fallback only accepts records that decrypt under this vault's key.
            v1_pkg
                .accounts
                .into_iter()
                .filter(|acc| {
                    validate_otp_config(acc.digits, acc.period).is_ok()
                        && decrypt_envelope(&current_key, &acc.encrypted_secret).is_ok()
                })
                .collect()
        } else {
            return Err("Invalid or unparseable backup file format".to_string());
        };

        // Validate every imported record before touching the vault.
        for acc in &imported_accounts {
            validate_otp_config(acc.digits, acc.period)?;
            if acc.is_hotp && !(1..=8).contains(&acc.digits) {
                return Err("Backup contains an account with unsupported digits.".to_string());
            }
        }

        if imported_accounts.is_empty() && serde_json::from_str::<VaultHeader>(backup_json).is_ok()
        {
            return Err("Legacy backup has no accounts encrypted for this vault.".to_string());
        }

        if let Some(header) = self.header.as_mut() {
            let mut count = 0;
            for mut acc in imported_accounts {
                // Re-encrypt with the current vault key so imported records always decrypt here.
                let plain =
                    decrypt_envelope(&payload_key, &acc.encrypted_secret).map_err(|_| {
                        "Backup contains an account that cannot be decrypted with this vault key."
                            .to_string()
                    })?;
                acc.encrypted_secret = encrypt_envelope(&current_key, &plain.0)?;
                if let Some(existing) = header.accounts.iter_mut().find(|a| a.id == acc.id) {
                    if acc.updated_at > existing.updated_at {
                        *existing = acc;
                        count += 1;
                    }
                } else {
                    header.accounts.push(acc);
                    count += 1;
                }
            }
            if let Err(error) = self.save_to_disk() {
                self.header = previous;
                return Err(error);
            }
            self.invalidate_caches();
            Ok(count)
        } else {
            self.header = previous;
            Err("Vault not loaded".to_string())
        }
    }

    pub fn save_to_disk(&self) -> Result<(), String> {
        if let Some(header) = &self.header {
            if let Some(parent) = self.vault_file.parent() {
                let _ = fs::create_dir_all(parent);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
                }
            }
            let serialized = serde_json::to_vec_pretty(header)
                .map_err(|e| format!("Serialization failure: {}", e))?;

            // Write to a temporary file and rename so an interrupted sync/write cannot
            // leave the vault half-written.
            let temp_file = self.vault_file.with_extension("tmp");
            #[cfg(unix)]
            {
                use std::io::Write;
                use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
                let mut options = fs::OpenOptions::new();
                options.write(true).create(true).truncate(true).mode(0o600);
                let mut file = options
                    .open(&temp_file)
                    .map_err(|e| format!("Disk write failure: {}", e))?;
                file.write_all(&serialized)
                    .map_err(|e| format!("Disk write failure: {}", e))?;
                let _ = fs::set_permissions(&temp_file, fs::Permissions::from_mode(0o600));
            }
            #[cfg(not(unix))]
            {
                fs::write(&temp_file, serialized)
                    .map_err(|e| format!("Disk write failure: {}", e))?;
            }
            fs::rename(&temp_file, &self.vault_file)
                .map_err(|e| format!("Disk replace failure: {}", e))?;
            Ok(())
        } else {
            Err("No active vault header to save".to_string())
        }
    }
}

fn urlencoding_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        match *byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            b' ' => out.push_str("%20"),
            other => out.push_str(&format!("%{:02X}", other)),
        }
    }
    out
}

pub fn validate_otp_config(digits: u32, period: u64) -> Result<(), String> {
    if !(5..=8).contains(&digits) {
        return Err("Invalid OTP digits: must be between 5 and 8.".to_string());
    }
    if period == 0 || period > 3600 {
        return Err("Invalid OTP period: must be between 1 and 3600 seconds.".to_string());
    }
    Ok(())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn compute_verifier(key: &[u8; 32]) -> Vec<u8> {
    let mut hasher = Sha256::new();
    hasher.update(b"RYZ_VAULT_VERIFIER_V1");
    hasher.update(key);
    hasher.finalize().to_vec()
}

fn header_key_matches(header: &VaultHeader, key: &[u8; 32]) -> bool {
    if let Some(expected) = &header.verifier {
        let actual = compute_verifier(key);
        return expected.as_slice().ct_eq(actual.as_slice()).into();
    }

    // Legacy vaults had no verifier. Verify by attempting to decrypt an existing secret.
    // Tombstones still contain a valid encrypted secret, so include them here. Trying
    // every record avoids a single corrupted item locking the user out.
    if header.accounts.is_empty() {
        return true;
    }
    header
        .accounts
        .iter()
        .any(|acc| decrypt_envelope(key, &acc.encrypted_secret).is_ok())
}

fn record_order_key(record: &AccountRecord) -> (u64, u32, String) {
    if record.hlc_ms > 0 {
        (record.hlc_ms, record.hlc_counter, record.hlc_node.clone())
    } else {
        (record.updated_at, 0, String::new())
    }
}

/// Merge cloud records into local records using hybrid logical clock ordering
/// (with updated_at fallback for legacy records). Tombstones win exact ties.
pub fn merge_account_vectors(
    mut local: Vec<AccountRecord>,
    remote: Vec<AccountRecord>,
) -> Vec<AccountRecord> {
    for incoming in remote {
        if validate_otp_config(incoming.digits, incoming.period).is_err() {
            continue;
        }
        if let Some(existing) = local.iter_mut().find(|a| a.id == incoming.id) {
            let incoming_key = record_order_key(&incoming);
            let existing_key = record_order_key(existing);
            let newer = incoming_key > existing_key;
            let tombstone_tie = incoming_key == existing_key
                && incoming.deleted_at.is_some()
                && existing.deleted_at.is_none();
            if newer || tombstone_tie {
                *existing = incoming;
            }
        } else {
            local.push(incoming);
        }
    }
    local
}

/// Canonical comparison used to avoid uploading an unchanged vault.
pub fn accounts_equal(left: &[AccountRecord], right: &[AccountRecord]) -> bool {
    let mut left = left.to_vec();
    let mut right = right.to_vec();
    left.sort_by(|a, b| a.id.cmp(&b.id));
    right.sort_by(|a, b| a.id.cmp(&b.id));
    serde_json::to_vec(&left).ok() == serde_json::to_vec(&right).ok()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActiveCodeDTO {
    pub id: String,
    pub issuer: String,
    pub label: String,
    pub current_code: String,
    pub remaining_seconds: u64,
    pub period: u64,
    pub digits: u32,
    pub algorithm: Algorithm,
    pub is_favorite: bool,
    pub is_hotp: bool,
    pub is_steam: bool,
    pub copy_locked: bool,
    pub group_id: Option<String>,
}

pub type SafeVaultState = Arc<Mutex<VaultStorage>>;

#[cfg(test)]
mod tests {
    use super::*;

    fn record(id: &str, updated_at: u64, deleted_at: Option<u64>) -> AccountRecord {
        AccountRecord {
            id: id.to_string(),
            issuer: "Example".to_string(),
            label: format!("{}@example.com", id),
            encrypted_secret: vec![1, 2, 3],
            algorithm: Algorithm::SHA1,
            digits: 6,
            period: 30,
            counter: 0,
            is_hotp: false,
            is_steam: false,
            is_favorite: false,
            group_id: None,
            created_at: 1,
            updated_at,
            deleted_at,
            hlc_ms: 0,
            hlc_counter: 0,
            hlc_node: String::new(),
            sort_order: None,
            copy_locked: false,
        }
    }

    #[test]
    fn merge_prefers_newer_record() {
        let local = vec![record("a", 10, None)];
        let remote = vec![record("b", 5, None), record("a", 20, None)];
        let merged = merge_account_vectors(local, remote);

        assert_eq!(merged.len(), 2);
        assert_eq!(merged.iter().find(|a| a.id == "a").unwrap().updated_at, 20);
    }

    #[test]
    fn merge_tombstone_wins_tie() {
        let local = vec![record("a", 10, None)];
        let remote = vec![record("a", 10, Some(10))];
        let merged = merge_account_vectors(local, remote);

        assert_eq!(merged.len(), 1);
        assert!(merged[0].deleted_at.is_some());
    }

    #[test]
    fn account_comparison_is_order_insensitive() {
        let left = vec![record("a", 1, None), record("b", 2, None)];
        let right = vec![record("b", 2, None), record("a", 1, None)];
        assert!(accounts_equal(&left, &right));
    }
}

#[cfg(test)]
mod extended_tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ryz-vault-test-{}", uuid::Uuid::new_v4()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn backup_restore_across_salts_requires_password() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", Some(vec![7u8; 16]))
            .unwrap();
        vault
            .add_account(
                "GitHub".into(),
                "alice".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                None,
                0,
            )
            .unwrap();
        let backup = vault.export_encrypted_vault().unwrap();

        let mut fresh = VaultStorage::new(temp_dir());
        fresh
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        assert!(fresh.import_encrypted_vault(&backup, None).is_err());
        assert!(fresh
            .import_encrypted_vault(&backup, Some("wrongpass"))
            .is_err());
        let count = fresh
            .import_encrypted_vault(&backup, Some("password123"))
            .unwrap();
        assert_eq!(count, 1);
        let inspected = fresh.inspect_backup(&backup, Some("password123")).unwrap();
        assert_eq!(inspected.accounts, 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn unlock_lockout_persists_and_counts_down() {
        let dir = temp_dir();
        {
            let mut vault = VaultStorage::new(dir.clone());
            vault
                .initialize_new_vault_with_salt("password123", None)
                .unwrap();
            vault.lock();
        }
        let mut vault = VaultStorage::new(dir.clone());
        for attempt in 1..=5 {
            let err = vault.unlock_with_password("badpassword").unwrap_err();
            if attempt < 5 {
                assert!(err.contains("Invalid master password"), "{}", err);
            } else {
                assert!(err.contains("Lockout active"), "{}", err);
            }
        }
        assert!(vault.lockout_message().is_some());
        let err = vault.unlock_with_password("password123").unwrap_err();
        assert!(err.contains("Lockout active"));
        vault.reset_lockout();
        vault.unlock_with_password("password123").unwrap();
        assert!(vault.is_unlocked);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn hlc_merge_prefers_logical_order_and_tombstones() {
        let a = AccountRecord {
            id: "a".into(),
            issuer: "X".into(),
            label: "y".into(),
            encrypted_secret: vec![1],
            algorithm: Algorithm::SHA1,
            digits: 6,
            period: 30,
            counter: 0,
            is_hotp: false,
            is_steam: false,
            is_favorite: false,
            group_id: None,
            created_at: 1,
            updated_at: 100,
            deleted_at: None,
            hlc_ms: 100,
            hlc_counter: 0,
            hlc_node: "node-a".into(),
            sort_order: None,
            copy_locked: false,
        };
        let mut b = a.clone();
        b.hlc_ms = 100;
        b.hlc_counter = 1;
        b.hlc_node = "node-b".into();
        b.label = "newer".into();
        let merged = merge_account_vectors(vec![a.clone()], vec![b]);
        assert_eq!(merged[0].label, "newer");

        let mut tomb = a.clone();
        tomb.hlc_ms = 100;
        tomb.hlc_counter = 1;
        tomb.hlc_node = "node-b".into();
        tomb.deleted_at = Some(1);
        let merged = merge_account_vectors(vec![a], vec![tomb]);
        assert!(merged[0].deleted_at.is_some());
    }

    #[test]
    fn group_rename_and_delete_update_accounts() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        let id = vault
            .add_account(
                "Work".into(),
                "a".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                Some("Old".into()),
                0,
            )
            .unwrap();
        assert_eq!(vault.rename_group("old", "New").unwrap(), 1);
        assert_eq!(
            vault.header.as_ref().unwrap().accounts[0]
                .group_id
                .as_deref(),
            Some("New")
        );
        assert_eq!(vault.delete_group("NEW").unwrap(), 1);
        let _ = id;
        assert!(vault.header.as_ref().unwrap().accounts[0]
            .group_id
            .is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn integrity_check_reports_healthy_vault() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        vault
            .add_account(
                "Demo".into(),
                "demo".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                None,
                0,
            )
            .unwrap();
        assert!(vault.integrity_issues().is_empty());
        let codes = vault.compute_active_codes().unwrap();
        assert_eq!(codes.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod feature_tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ryz-feature-test-{}", uuid::Uuid::new_v4()));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn copy_lock_blocks_and_unlocks() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        let id = vault
            .add_account(
                "GitHub".into(),
                "alice".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                None,
                0,
            )
            .unwrap();
        assert!(vault.toggle_copy_lock(&id).unwrap());
        assert!(vault.compute_active_codes().unwrap()[0].copy_locked);
        assert!(!vault.toggle_copy_lock(&id).unwrap());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn reorder_changes_code_order() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        let mut ids = Vec::new();
        for name in ["A", "B", "C"] {
            ids.push(
                vault
                    .add_account(
                        name.into(),
                        "u".into(),
                        "JBSWY3DPEHPK3PXP",
                        Algorithm::SHA1,
                        6,
                        30,
                        false,
                        false,
                        None,
                        0,
                    )
                    .unwrap(),
            );
        }
        let ordered = vec![ids[2].clone(), ids[0].clone(), ids[1].clone()];
        vault.reorder_accounts(&ordered).unwrap();
        let codes = vault.compute_active_codes().unwrap();
        let issuers: Vec<&str> = codes.iter().map(|c| c.issuer.as_str()).collect();
        assert_eq!(issuers, vec!["C", "A", "B"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn history_records_edit_and_restores() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        let id = vault
            .add_account(
                "GitHub".into(),
                "alice".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                None,
                0,
            )
            .unwrap();
        vault
            .edit_account(
                &id,
                "GitHub".into(),
                "new-label".into(),
                None,
                None,
                None,
                None,
                None,
            )
            .unwrap();
        let history = vault.account_history(&id);
        let entry = history
            .iter()
            .find(|e| e.action == "before-edit")
            .expect("before-edit history entry");
        assert_eq!(entry.snapshot.label, "alice");
        vault.restore_history_entry(&entry.id).unwrap();
        let acc = vault
            .header
            .as_ref()
            .unwrap()
            .accounts
            .iter()
            .find(|a| a.id == id)
            .unwrap();
        assert_eq!(acc.label, "alice");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn recovery_sheet_contains_escaped_accounts() {
        let dir = temp_dir();
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("password123", None)
            .unwrap();
        vault
            .add_account(
                "A&B <Service>".into(),
                "alice".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                None,
                0,
            )
            .unwrap();
        let html = vault.export_recovery_sheet_html().unwrap();
        assert!(html.contains("A&amp;B &lt;Service&gt;"));
        assert!(html.contains("JBSWY3DPEHPK3PXP"));
        assert!(html.contains("otpauth://totp/"));
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod password_change_tests {
    use super::*;

    #[test]
    fn rekey_with_new_password_invalidates_old_password() {
        let dir = std::env::temp_dir().join(format!("ryz-pw-test-{}", uuid::Uuid::new_v4()));
        let _ = fs::create_dir_all(&dir);
        let mut vault = VaultStorage::new(dir.clone());
        vault
            .initialize_new_vault_with_salt("oldpassword1", None)
            .unwrap();
        vault
            .add_account(
                "GitHub".into(),
                "alice".into(),
                "JBSWY3DPEHPK3PXP",
                Algorithm::SHA1,
                6,
                30,
                false,
                false,
                None,
                0,
            )
            .unwrap();
        vault.verify_master_password("oldpassword1").unwrap();
        let new_salt = generate_salt().to_vec();
        let derived = derive_master_key("newpassword2", &new_salt).unwrap();
        vault.rekey_to(&new_salt, &derived.0).unwrap();
        assert!(vault.verify_master_password("oldpassword1").is_err());
        vault.verify_master_password("newpassword2").unwrap();
        assert_eq!(vault.compute_active_codes().unwrap().len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}
