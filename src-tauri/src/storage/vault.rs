use crate::crypto::cipher::{decrypt_envelope, encrypt_envelope};
use crate::crypto::kdf::{derive_master_key, generate_salt};
use crate::crypto::totp::{Algorithm, OtpEngine, TotpConfig};
use crate::models::UserProfile;

use crate::platform::dpapi::{dpapi_protect, dpapi_unprotect};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use subtle::ConstantTimeEq;
use zeroize::Zeroize;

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
    pub is_favorite: bool,
    pub group_id: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    /// Tombstone used to propagate deletions across devices.
    #[serde(default)]
    pub deleted_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSettings {
    pub autostart: bool,
    pub minimize_to_tray: bool,
    pub close_to_tray: bool,
    pub auto_lock_minutes: u32,
    pub clipboard_clear_seconds: u32,
}

impl Default for VaultSettings {
    fn default() -> Self {
        Self {
            autostart: false,
            minimize_to_tray: true,
            close_to_tray: true,
            auto_lock_minutes: 5,
            clipboard_clear_seconds: 30,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BankLevelBackupEnvelope {
    pub magic: String,
    pub kdf: String,
    pub cipher: String,
    pub salt: Vec<u8>,
    pub envelope: Vec<u8>,
}

#[derive(Default)]
pub struct VaultStorage {
    pub vault_file: PathBuf,
    pub master_key: Option<[u8; 32]>,
    pub header: Option<VaultHeader>,
    pub is_unlocked: bool,
    pub current_user: Option<UserProfile>,
}

impl VaultStorage {
    pub fn new(app_dir: PathBuf) -> Self {
        let vault_file = app_dir.join("ryz_vault.bin");
        let cached_user = fs::read(&vault_file)
            .ok()
            .and_then(|raw| serde_json::from_slice::<VaultHeader>(&raw).ok())
            .and_then(|h| h.user);
        Self {
            vault_file,
            master_key: None,
            header: None,
            is_unlocked: false,
            current_user: cached_user,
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

    /// Initializes a vault with master password and optional pre-existing cloud salt
    pub fn initialize_new_vault_with_salt(
        &mut self,
        password: &str,
        custom_salt: Option<Vec<u8>>,
    ) -> Result<(), String> {
        let salt_vec = custom_salt.unwrap_or_else(|| generate_salt().to_vec());
        let derived = derive_master_key(password, &salt_vec)?;

        // Wrap master verification token with DPAPI for fast biometric/local unlocking
        let dpapi_wrapped = dpapi_protect(&derived.0).ok();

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
            if old_key != derived.0 {
                for acc in existing_accounts.iter_mut() {
                    let plain = decrypt_envelope(&old_key, &acc.encrypted_secret).map_err(|_| {
                        "Could not re-encrypt the existing vault. Unlock it first.".to_string()
                    })?;
                    acc.encrypted_secret = encrypt_envelope(&derived.0, &plain.0)?;
                }
            }
        }

        let existing_settings = self
            .header
            .as_ref()
            .and_then(|h| h.settings.clone())
            .or_else(|| Some(VaultSettings::default()));

        let header = VaultHeader {
            version: 1,
            salt: salt_vec,
            dpapi_wrapped_verifier: dpapi_wrapped,
            verifier: Some(compute_verifier(&derived.0)),
            accounts: existing_accounts,
            settings: existing_settings,
            user: self
                .current_user
                .clone()
                .or_else(|| self.header.as_ref().and_then(|h| h.user.clone())),
        };

        self.replace_master_key(derived.0);
        self.header = Some(header);
        self.is_unlocked = true;

        self.save_to_disk()
    }

    /// Unlocks vault via master password
    pub fn unlock_with_password(&mut self, password: &str) -> Result<(), String> {
        if !self.vault_exists() {
            return Err("Vault file does not exist".to_string());
        }

        let raw = fs::read(&self.vault_file)
            .map_err(|e| format!("Failed to read vault: {}", e))?;

        let mut header: VaultHeader = serde_json::from_slice(&raw)
            .map_err(|e| format!("Failed to parse vault format: {}", e))?;

        let derived = derive_master_key(password, &header.salt)?;
        if !header_key_matches(&header, &derived.0) {
            return Err("Invalid master password".to_string());
        }

        // Migrate legacy vaults that predate the verifier field.
        let mut should_save = false;
        if header.verifier.is_none() {
            header.verifier = Some(compute_verifier(&derived.0));
            should_save = true;
        }

        if self.current_user.is_none() {
            self.current_user = header.user.clone();
        }
        self.replace_master_key(derived.0);
        self.header = Some(header);
        self.is_unlocked = true;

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
        header.dpapi_wrapped_verifier = dpapi_protect(new_key).ok();
        self.replace_master_key(*new_key);
        self.is_unlocked = true;
        self.save_to_disk()
    }

    /// Unlocks vault automatically via Windows DPAPI local credentials
    pub fn unlock_with_dpapi(&mut self) -> Result<(), String> {
        if !self.vault_exists() {
            return Err("Vault file does not exist".to_string());
        }

        let raw = fs::read(&self.vault_file)
            .map_err(|e| format!("Failed to read vault: {}", e))?;

        let mut header: VaultHeader = serde_json::from_slice(&raw)
            .map_err(|e| format!("Failed to parse vault format: {}", e))?;

        if let Some(wrapped) = &header.dpapi_wrapped_verifier {
            let unwrapped = dpapi_unprotect(wrapped)?;
            if unwrapped.len() == 32 {
                let mut key = [0u8; 32];
                key.copy_from_slice(&unwrapped);
                if !header_key_matches(&header, &key) {
                    return Err("DPAPI credential does not match this vault".to_string());
                }
                let mut should_save = false;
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
                if should_save {
                    let _ = self.save_to_disk();
                }
                return Ok(());
            }
        }

        Err("DPAPI credential unlock not configured or unavailable".to_string())
    }

    /// Locks vault and wipes cryptographic keys from memory
    pub fn lock(&mut self) {
        if let Some(mut key) = self.master_key.take() {
            key.zeroize();
        }
        self.is_unlocked = false;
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
        group_id: Option<String>,
    ) -> Result<String, String> {
        let key = self.master_key.as_ref().ok_or("Vault is locked")?;

        // Validate that secret can be decoded
        let _ = OtpEngine::decode_secret(raw_base32_secret)?;

        let encrypted_secret = encrypt_envelope(key, raw_base32_secret.as_bytes())?;
        let id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();

        let record = AccountRecord {
            id: id.clone(),
            issuer,
            label,
            encrypted_secret,
            algorithm,
            digits,
            period,
            counter: 0,
            is_hotp,
            is_favorite: false,
            group_id,
            created_at: now,
            updated_at: now,
            deleted_at: None,
        };

        if let Some(header) = self.header.as_mut() {
            header.accounts.push(record);
        }

        self.save_to_disk()?;
        Ok(id)
    }

    /// Deletes an account by writing a tombstone, so the deletion can sync to other devices.
    pub fn delete_account(&mut self, id: &str) -> Result<(), String> {
        let now = now_ms();
        if let Some(header) = self.header.as_mut() {
            let acc = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id)
                .ok_or_else(|| "Account not found".to_string())?;
            acc.deleted_at = Some(now);
            acc.updated_at = now;
            self.save_to_disk()?;
            Ok(())
        } else {
            Err("Vault not loaded".to_string())
        }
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
        let key = self.master_key.as_ref().ok_or("Vault is locked")?;
        let header = self.header.as_mut().ok_or("Vault not loaded")?;

        let acc = header
            .accounts
            .iter_mut()
            .find(|a| a.id == id && a.deleted_at.is_none())
            .ok_or_else(|| "Account not found".to_string())?;

        acc.issuer = issuer;
        acc.label = label;
        if let Some(alg) = algorithm {
            acc.algorithm = alg;
        }
        if let Some(d) = digits {
            acc.digits = d;
        }
        if let Some(p) = period {
            acc.period = p;
        }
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

        acc.updated_at = now_ms();

        self.save_to_disk()
    }

    /// Assigns an account to a group or clears it
    pub fn assign_account_group(&mut self, id: &str, group_id: Option<String>) -> Result<(), String> {
        let header = self.header.as_mut().ok_or("Vault not loaded")?;
        let acc = header
            .accounts
            .iter_mut()
            .find(|a| a.id == id && a.deleted_at.is_none())
            .ok_or_else(|| "Account not found".to_string())?;

        acc.group_id = group_id;
        acc.updated_at = now_ms();

        self.save_to_disk()
    }

    /// Toggles account favorite status
    pub fn toggle_favorite(&mut self, id: &str) -> Result<bool, String> {
        if let Some(header) = self.header.as_mut() {
            if let Some(acc) = header
                .accounts
                .iter_mut()
                .find(|a| a.id == id && a.deleted_at.is_none())
            {
                acc.is_favorite = !acc.is_favorite;
                acc.updated_at = now_ms();
                let new_val = acc.is_favorite;
                self.save_to_disk()?;
                return Ok(new_val);
            }
        }
        Err("Account not found".to_string())
    }

    /// Computes transient OTP codes for all active accounts without leaking secrets
    pub fn compute_active_codes(&self) -> Result<Vec<ActiveCodeDTO>, String> {
        let key = self.master_key.as_ref().ok_or("Vault is locked")?;
        let header = self.header.as_ref().ok_or("Vault not initialized")?;

        let mut results = Vec::new();

        for acc in &header.accounts {
            if acc.deleted_at.is_some() {
                continue;
            }
            let Ok(decrypted) = decrypt_envelope(key, &acc.encrypted_secret) else {
                continue;
            };
            let Ok(secret_str) = std::str::from_utf8(&decrypted.0) else {
                continue;
            };

            let Ok(secret_buf) = OtpEngine::decode_secret(secret_str) else {
                continue;
            };
            let config = TotpConfig {
                algorithm: acc.algorithm,
                digits: acc.digits,
                period: acc.period,
            };

            let (code, remaining) = if acc.is_hotp {
                let Ok(c) = OtpEngine::compute_hotp(&secret_buf, acc.counter, &config) else {
                    continue;
                };
                (c, 0)
            } else {
                let Ok(res) = OtpEngine::compute_current_totp(&secret_buf, &config) else {
                    continue;
                };
                res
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
                group_id: acc.group_id.clone(),
            });
        }

        Ok(results)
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
        if let Some(header) = self.header.as_mut() {
            header.settings = Some(settings);
            self.save_to_disk()
        } else {
            Err("Vault not loaded".to_string())
        }
    }

    /// Exports vault as an encrypted JSON backup bundle
    pub fn export_encrypted_vault(&self) -> Result<String, String> {
        let key = self.master_key.as_ref().ok_or("Vault is locked. Unlock before exporting.")?;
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

        serde_json::to_string_pretty(&backup)
            .map_err(|e| format!("Export encoding failure: {}", e))
    }

    /// Imports accounts from an encrypted backup bundle matching current key
    pub fn import_encrypted_vault(&mut self, backup_json: &str) -> Result<usize, String> {
        let key = self.master_key.as_ref().ok_or("Vault is locked. Unlock before importing.")?;

        // Detect format: V2 Bank-Level Zero-Knowledge vs Legacy V1
        let imported_accounts: Vec<AccountRecord> = if let Ok(v2_pkg) = serde_json::from_str::<BankLevelBackupEnvelope>(backup_json) {
            if v2_pkg.magic != "RYZ_VAULT_AEAD_V2" {
                return Err("Unrecognized or tampered backup signature".to_string());
            }
            let decrypted = decrypt_envelope(key, &v2_pkg.envelope)
                .map_err(|_| "Decryption failed: incorrect master password or corrupted backup file.".to_string())?;
            serde_json::from_slice(&decrypted.0)
                .map_err(|e| format!("Corrupted accounts payload: {}", e))?
        } else if let Ok(v1_pkg) = serde_json::from_str::<VaultHeader>(backup_json) {
            // Legacy V1 fallback compatibility
            v1_pkg.accounts
        } else {
            return Err("Invalid or unparseable backup file format".to_string());
        };

        if let Some(header) = self.header.as_mut() {
            let mut count = 0;
            for acc in imported_accounts {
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
            self.save_to_disk()?;
            Ok(count)
        } else {
            Err("Vault not loaded".to_string())
        }
    }

    pub fn save_to_disk(&self) -> Result<(), String> {
        if let Some(header) = &self.header {
            if let Some(parent) = self.vault_file.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let serialized = serde_json::to_vec_pretty(header)
                .map_err(|e| format!("Serialization failure: {}", e))?;

            // Write to a temporary file and rename so an interrupted sync/write cannot
            // leave the vault half-written.
            let temp_file = self.vault_file.with_extension("tmp");
            fs::write(&temp_file, serialized)
                .map_err(|e| format!("Disk write failure: {}", e))?;
            fs::rename(&temp_file, &self.vault_file)
                .map_err(|e| format!("Disk replace failure: {}", e))?;
            Ok(())
        } else {
            Err("No active vault header to save".to_string())
        }
    }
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

/// Merge cloud records into local records. Newer `updated_at` wins; on a tie,
/// a tombstone wins so a deletion cannot be resurrected by a stale device.
pub fn merge_account_vectors(
    mut local: Vec<AccountRecord>,
    remote: Vec<AccountRecord>,
) -> Vec<AccountRecord> {
    for incoming in remote {
        if let Some(existing) = local.iter_mut().find(|a| a.id == incoming.id) {
            let newer = incoming.updated_at > existing.updated_at;
            let tombstone_tie = incoming.updated_at == existing.updated_at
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
            is_favorite: false,
            group_id: None,
            created_at: 1,
            updated_at,
            deleted_at,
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
