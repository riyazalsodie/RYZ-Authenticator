use crate::crypto::cipher::{decrypt_envelope, encrypt_envelope};
use crate::crypto::kdf::derive_master_key;
use crate::storage::vault::AccountRecord;
use data_encoding::BASE64URL_NOPAD;
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroize;

/// Keys derived locally from the user's master password and sync email.
///
/// The server only receives `auth_key`. It never receives the master password
/// or `vault_key`, so it cannot decrypt the vault blob.
pub struct SyncKeys {
    /// Deterministic 32-byte salt derived from the normalized email.
    /// A salt does not need to be secret, only unique to the account.
    pub salt: [u8; 32],
    /// Key used for local account encryption and the encrypted sync blob.
    pub vault_key: [u8; 32],
    /// Base64url credential sent to Supabase Auth. Domain-separated from the vault key.
    pub auth_key: String,
}

impl Drop for SyncKeys {
    fn drop(&mut self) {
        self.vault_key.zeroize();
        self.auth_key.zeroize();
    }
}

pub fn derive_sync_keys(email: &str, password: &str) -> Result<SyncKeys, String> {
    let normalized_email = email.trim().to_lowercase();
    if normalized_email.is_empty() || !normalized_email.contains('@') {
        return Err("A valid email address is required for sync.".to_string());
    }
    if password.len() < 8 {
        return Err("Master password must be at least 8 characters long.".to_string());
    }

    // Deterministic salt: same email + password always derive the same keys on every device.
    // This avoids a pre-authentication salt lookup while still giving every account a unique salt.
    let mut hasher = Sha256::new();
    hasher.update(b"RYZ_SYNC_SALT_V1:");
    hasher.update(normalized_email.as_bytes());
    let salt_bytes = hasher.finalize();
    let mut salt = [0u8; 32];
    salt.copy_from_slice(&salt_bytes);

    let derived = derive_master_key(password, &salt)?;
    let vault_key = derived.0;

    // Domain separation: Supabase sees auth_key only. HKDF is one-way, so it cannot
    // derive vault_key from auth_key.
    let hkdf = Hkdf::<Sha256>::new(Some(&salt), &vault_key);
    let mut auth_bytes = [0u8; 32];
    hkdf.expand(b"RYZ_AUTH_KEY_V1", &mut auth_bytes)
        .map_err(|_| "Failed to derive sync authentication key".to_string())?;
    let auth_key = BASE64URL_NOPAD.encode(&auth_bytes);
    auth_bytes.zeroize();

    Ok(SyncKeys {
        salt,
        vault_key,
        auth_key,
    })
}

#[derive(Serialize, Deserialize)]
pub struct SyncPayload {
    pub version: u32,
    pub accounts: Vec<AccountRecord>,
}

pub fn encrypt_sync_payload(
    vault_key: &[u8; 32],
    accounts: &[AccountRecord],
) -> Result<String, String> {
    let payload = SyncPayload {
        version: 1,
        accounts: accounts.to_vec(),
    };
    let plaintext = serde_json::to_vec(&payload)
        .map_err(|e| format!("Failed to serialize sync payload: {}", e))?;
    let envelope = encrypt_envelope(vault_key, &plaintext)?;
    Ok(BASE64URL_NOPAD.encode(&envelope))
}

pub fn decrypt_sync_payload(
    vault_key: &[u8; 32],
    blob: &str,
) -> Result<Vec<AccountRecord>, String> {
    let envelope = BASE64URL_NOPAD
        .decode(blob.trim().as_bytes())
        .map_err(|e| format!("Invalid sync payload encoding: {}", e))?;
    let plaintext = decrypt_envelope(vault_key, &envelope).map_err(|_| {
        "This sync vault could not be decrypted with the current master password.".to_string()
    })?;
    let payload: SyncPayload = serde_json::from_slice(&plaintext.0)
        .map_err(|e| format!("Invalid sync payload format: {}", e))?;
    if payload.version != 1 {
        return Err(format!(
            "Unsupported sync payload version: {}",
            payload.version
        ));
    }
    Ok(payload.accounts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::totp::Algorithm;

    fn account(id: &str) -> AccountRecord {
        AccountRecord {
            id: id.to_string(),
            issuer: "Example".to_string(),
            label: "user@example.com".to_string(),
            encrypted_secret: vec![1, 2, 3, 4],
            algorithm: Algorithm::SHA1,
            digits: 6,
            period: 30,
            counter: 0,
            is_hotp: false,
            is_steam: false,
            is_favorite: false,
            group_id: None,
            created_at: 1,
            updated_at: 1,
            deleted_at: None,
            hlc_ms: 0,
            hlc_counter: 0,
            hlc_node: String::new(),
            sort_order: None,
            copy_locked: false,
        }
    }

    #[test]
    fn sync_keys_are_deterministic_and_domain_separated() {
        let first = derive_sync_keys("User@Example.com", "correct horse battery staple").unwrap();
        let second = derive_sync_keys("user@example.com", "correct horse battery staple").unwrap();
        let different_password =
            derive_sync_keys("user@example.com", "a completely different password").unwrap();

        assert_eq!(first.salt, second.salt);
        assert_eq!(first.vault_key, second.vault_key);
        assert_eq!(first.auth_key, second.auth_key);
        assert_ne!(first.vault_key, different_password.vault_key);
        assert_ne!(first.auth_key, different_password.auth_key);
        assert_ne!(first.auth_key, BASE64URL_NOPAD.encode(&first.vault_key));
    }

    #[test]
    fn encrypted_payload_roundtrip() {
        let keys = derive_sync_keys("user@example.com", "correct horse battery staple").unwrap();
        let accounts = vec![account("one"), account("two")];

        let blob = encrypt_sync_payload(&keys.vault_key, &accounts).unwrap();
        let decoded = decrypt_sync_payload(&keys.vault_key, &blob).unwrap();

        assert_eq!(
            serde_json::to_vec(&accounts).unwrap(),
            serde_json::to_vec(&decoded).unwrap()
        );
    }

    #[test]
    fn payload_rejects_wrong_key() {
        let keys = derive_sync_keys("user@example.com", "correct horse battery staple").unwrap();
        let other = derive_sync_keys("user@example.com", "different password").unwrap();
        let blob = encrypt_sync_payload(&keys.vault_key, &[account("one")]).unwrap();

        assert!(decrypt_sync_payload(&other.vault_key, &blob).is_err());
    }
}
