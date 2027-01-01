mod config;
mod crypto;

pub use config::SyncConfig;
pub use crypto::{decrypt_sync_payload, derive_sync_keys, encrypt_sync_payload, SyncKeys};

use crate::crypto::dpapi::{clear_encrypted_config, load_encrypted_config, save_encrypted_config};
use crate::models::UserProfile;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::Mutex as AsyncMutex;
use zeroize::{Zeroize, Zeroizing};

pub const SYNC_CONFLICT: &str = "SYNC_CONFLICT";
const SESSION_CONFIG: &str = "sync_session";

#[derive(Clone)]
struct Session {
    access_token: String,
    refresh_token: String,
    expires_at: u64,
    profile: UserProfile,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.access_token.zeroize();
        self.refresh_token.zeroize();
    }
}

#[derive(Serialize, Deserialize)]
struct StoredSession {
    email: String,
    user_id: String,
    username: String,
    refresh_token: String,
}

impl Drop for StoredSession {
    fn drop(&mut self) {
        self.refresh_token.zeroize();
    }
}

pub struct AuthOutcome {
    pub profile: UserProfile,
    pub needs_email_confirmation: bool,
}

pub struct RemoteVault {
    pub blob: String,
    pub version: i64,
}

/// A signed-in session that has not been committed to the manager yet, so a
/// failed local-vault validation cannot clobber a previously remembered session.
pub struct PendingSession(Option<Session>);

struct RefreshFailure {
    message: String,
    auth_rejected: bool,
}

/// Owns the Supabase session and the transport for encrypted vault blobs.
/// It never receives the master password or the vault encryption key.
pub struct SyncManager {
    config: Option<SyncConfig>,
    client: reqwest::Client,
    session: Mutex<Option<Session>>,
    last_sync: Mutex<Option<u64>>,
    last_error: Mutex<Option<String>>,
    refresh_lock: AsyncMutex<()>,
}

impl SyncManager {
    pub fn new(app_dir: PathBuf) -> Self {
        let config = SyncConfig::load(&app_dir);
        if config.is_none() {
            eprintln!(
                "RYZ Sync is not configured. Set RYZ_SYNC_URL + RYZ_SYNC_ANON_KEY or create sync_config.json in the app data directory."
            );
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(25))
            .user_agent("RYZ-Auth/1.2")
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            config,
            client,
            session: Mutex::new(None),
            last_sync: Mutex::new(None),
            last_error: Mutex::new(None),
            refresh_lock: AsyncMutex::new(()),
        }
    }

    pub fn is_configured(&self) -> bool {
        self.config.is_some()
    }

    pub fn is_signed_in(&self) -> bool {
        self.session.lock().map(|s| s.is_some()).unwrap_or(false)
    }

    /// Clears the in-memory session without making a network request.
    pub fn clear_session(&self) {
        if let Ok(mut guard) = self.session.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = self.last_sync.lock() {
            *guard = None;
        }
    }

    pub fn profile(&self) -> Option<UserProfile> {
        self.session
            .lock()
            .ok()
            .and_then(|s| s.as_ref().map(|session| session.profile.clone()))
    }

    pub fn last_sync(&self) -> Option<u64> {
        self.last_sync.lock().ok().and_then(|v| *v)
    }

    pub fn set_last_sync(&self, timestamp_ms: u64) {
        if let Ok(mut guard) = self.last_sync.lock() {
            *guard = Some(timestamp_ms);
        }
    }

    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().ok().and_then(|v| v.clone())
    }

    pub fn set_last_error(&self, message: Option<String>) {
        if let Ok(mut guard) = self.last_error.lock() {
            *guard = message;
        }
    }

    fn config(&self) -> Result<SyncConfig, String> {
        self.config.clone().ok_or_else(|| {
            "Encrypted sync is not configured in this build. See docs/SYNC_SETUP.md.".to_string()
        })
    }

    pub async fn sign_up(
        &self,
        email: &str,
        auth_key: &str,
        username: &str,
    ) -> Result<(AuthOutcome, PendingSession), String> {
        let config = self.config()?;
        let response = self
            .client
            .post(format!("{}/auth/v1/signup", config.url))
            .header("apikey", &config.anon_key)
            .json(&json!({
                "email": email.trim(),
                "password": auth_key,
                "data": { "username": username.trim() }
            }))
            .send()
            .await
            .map_err(network_error)?;

        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(map_supabase_error(&body, status));
        }

        let value: Value = serde_json::from_str(&body)
            .map_err(|e| format!("Unexpected sync server response: {}", e))?;
        let profile = profile_from_auth(&value, email, Some(username))?;
        let session = session_from_auth(&value, profile.clone());

        let signed_in = session.is_some();

        Ok((
            AuthOutcome {
                profile,
                needs_email_confirmation: !signed_in,
            },
            PendingSession(session),
        ))
    }

    pub fn commit_pending_session(&self, pending: PendingSession) {
        if let Some(session) = pending.0 {
            if let Ok(mut guard) = self.session.lock() {
                *guard = Some(session);
            }
        }
    }

    pub async fn sign_in(
        &self,
        email: &str,
        auth_key: &str,
    ) -> Result<(AuthOutcome, PendingSession), String> {
        let config = self.config()?;
        let response = self
            .client
            .post(format!("{}/auth/v1/token?grant_type=password", config.url))
            .header("apikey", &config.anon_key)
            .json(&json!({
                "email": email.trim(),
                "password": auth_key
            }))
            .send()
            .await
            .map_err(network_error)?;

        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(map_supabase_error(&body, status));
        }

        let value: Value = serde_json::from_str(&body)
            .map_err(|e| format!("Unexpected sync server response: {}", e))?;
        let profile = profile_from_auth(&value, email, None)?;
        let session = session_from_auth(&value, profile.clone())
            .ok_or_else(|| "Sync server did not return a session.".to_string())?;

        Ok((
            AuthOutcome {
                profile,
                needs_email_confirmation: false,
            },
            PendingSession(Some(session)),
        ))
    }

    /// Restores a remembered session using the stored refresh token.
    pub async fn restore_session(&self) -> Result<Option<UserProfile>, String> {
        let Some(raw) = load_encrypted_config(SESSION_CONFIG) else {
            return Ok(None);
        };
        let raw = Zeroizing::new(raw);
        let stored: StoredSession = match serde_json::from_slice(&raw) {
            Ok(s) => s,
            Err(_) => {
                clear_encrypted_config(SESSION_CONFIG);
                return Ok(None);
            }
        };

        let fallback = UserProfile {
            id: stored.user_id.clone(),
            username: stored.username.clone(),
            email: stored.email.clone(),
        };

        match self
            .refresh_session(&stored.refresh_token, Some(fallback))
            .await
        {
            Ok(session) => {
                let profile = session.profile.clone();
                if let Ok(mut guard) = self.session.lock() {
                    *guard = Some(session.clone());
                }
                let _ = self.persist_stored(&session);
                Ok(Some(profile))
            }
            Err(failure) => {
                if failure.auth_rejected {
                    // Only a definitive auth rejection invalidates the stored token.
                    self.clear_persisted_session();
                    Ok(None)
                } else {
                    // Network/transient failure: keep the remembered session for next launch.
                    Err(failure.message)
                }
            }
        }
    }

    pub async fn sign_out(&self) -> Result<(), String> {
        let current = self
            .session
            .lock()
            .map_err(|_| "Sync session lock poisoned".to_string())?
            .clone();

        if let (Some(session), Some(config)) = (current, self.config.clone()) {
            let _ = self
                .client
                .post(format!("{}/auth/v1/logout", config.url))
                .header("apikey", &config.anon_key)
                .bearer_auth(&session.access_token)
                .timeout(Duration::from_secs(5))
                .send()
                .await;
        }

        if let Ok(mut guard) = self.session.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = self.last_sync.lock() {
            *guard = None;
        }
        self.set_last_error(None);
        self.clear_persisted_session();
        Ok(())
    }

    /// Updates the sync account password (derived auth key) using the current session.
    pub async fn change_password(&self, new_auth_key: &str) -> Result<(), String> {
        let config = self.config()?;
        let (token, _profile) = self.ensure_access_token().await?;
        let response = self
            .client
            .put(format!("{}/auth/v1/user", config.url))
            .header("apikey", &config.anon_key)
            .bearer_auth(&token)
            .json(&json!({ "password": new_auth_key }))
            .send()
            .await
            .map_err(network_error)?;
        let status = response.status();
        if status.is_success() {
            return Ok(());
        }
        let body = response.text().await.unwrap_or_default();
        Err(map_supabase_error(&body, status))
    }

    /// Deletes the user's encrypted vault row and, when the backend supports it,
    /// the authentication account itself.
    pub async fn delete_account(&self) -> Result<(bool, bool), String> {
        let config = self.config()?;
        let (token, profile) = self.ensure_access_token().await?;

        let response = self
            .client
            .delete(format!(
                "{}/rest/v1/vaults?user_id=eq.{}",
                config.url, profile.id
            ))
            .header("apikey", &config.anon_key)
            .bearer_auth(&token)
            .send()
            .await
            .map_err(network_error)?;
        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(map_supabase_error(&body, status));
        }

        let account_deleted = match self
            .client
            .delete(format!("{}/auth/v1/user", config.url))
            .header("apikey", &config.anon_key)
            .bearer_auth(&token)
            .send()
            .await
        {
            Ok(resp) => resp.status().is_success(),
            Err(_) => false,
        };
        Ok((true, account_deleted))
    }

    pub fn persist_session(&self, remember: bool) -> Result<(), String> {
        if !remember {
            self.clear_persisted_session();
            return Ok(());
        }
        let session = self
            .session
            .lock()
            .map_err(|_| "Sync session lock poisoned".to_string())?
            .clone()
            .ok_or_else(|| "No active sync session to remember.".to_string())?;
        self.persist_stored(&session)
    }

    pub fn clear_persisted_session(&self) {
        clear_encrypted_config(SESSION_CONFIG);
    }

    fn persist_stored(&self, session: &Session) -> Result<(), String> {
        let stored = StoredSession {
            email: session.profile.email.clone(),
            user_id: session.profile.id.clone(),
            username: session.profile.username.clone(),
            refresh_token: session.refresh_token.clone(),
        };
        let bytes = Zeroizing::new(
            serde_json::to_vec(&stored)
                .map_err(|e| format!("Failed to serialize sync session: {}", e))?,
        );
        save_encrypted_config(SESSION_CONFIG, &bytes)
    }

    async fn ensure_access_token(&self) -> Result<(String, UserProfile), String> {
        let initial = self
            .session
            .lock()
            .map_err(|_| "Sync session lock poisoned".to_string())?
            .clone()
            .ok_or_else(|| "Sign in to enable encrypted sync.".to_string())?;

        if initial.expires_at > now_secs() + 30 {
            return Ok((initial.access_token.clone(), initial.profile.clone()));
        }

        // Serialize rotations: refresh tokens are single-use, so concurrent
        // callers must not both spend the same token.
        let _refresh_guard = self.refresh_lock.lock().await;
        let current = self
            .session
            .lock()
            .map_err(|_| "Sync session lock poisoned".to_string())?
            .clone()
            .ok_or_else(|| "Sign in to enable encrypted sync.".to_string())?;

        if current.expires_at > now_secs() + 30 {
            return Ok((current.access_token.clone(), current.profile.clone()));
        }

        let refreshed = self
            .refresh_session(&current.refresh_token, Some(current.profile.clone()))
            .await
            .map_err(|failure| failure.message)?;
        let token = refreshed.access_token.clone();
        let profile = refreshed.profile.clone();
        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(refreshed.clone());
        }
        if load_encrypted_config(SESSION_CONFIG).is_some() {
            let _ = self.persist_stored(&refreshed);
        }
        Ok((token, profile))
    }

    async fn refresh_session(
        &self,
        refresh_token: &str,
        fallback: Option<UserProfile>,
    ) -> Result<Session, RefreshFailure> {
        let config = self.config().map_err(|message| RefreshFailure {
            message,
            auth_rejected: false,
        })?;
        let response = self
            .client
            .post(format!(
                "{}/auth/v1/token?grant_type=refresh_token",
                config.url
            ))
            .header("apikey", &config.anon_key)
            .json(&json!({ "refresh_token": refresh_token }))
            .send()
            .await
            .map_err(|e| RefreshFailure {
                message: network_error(e),
                auth_rejected: false,
            })?;

        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if !status.is_success() {
            let auth_rejected = matches!(status.as_u16(), 400 | 401 | 403);
            return Err(RefreshFailure {
                message: map_supabase_error(&body, status),
                auth_rejected,
            });
        }

        let value: Value = serde_json::from_str(&body).map_err(|e| RefreshFailure {
            message: format!("Unexpected sync server response: {}", e),
            auth_rejected: false,
        })?;

        let profile = match fallback {
            Some(profile) if value.get("user").is_none() => profile,
            Some(profile) => {
                profile_from_auth(&value, &profile.email, Some(profile.username.as_str())).map_err(
                    |message| RefreshFailure {
                        message,
                        auth_rejected: false,
                    },
                )?
            }
            None => profile_from_auth(&value, "", None).map_err(|message| RefreshFailure {
                message,
                auth_rejected: false,
            })?,
        };

        session_from_auth(&value, profile).ok_or_else(|| RefreshFailure {
            message: "Sync server did not return a refreshed session.".to_string(),
            auth_rejected: false,
        })
    }

    pub async fn fetch_vault(&self) -> Result<Option<RemoteVault>, String> {
        let config = self.config()?;
        let (token, profile) = self.ensure_access_token().await?;

        let response = self
            .client
            .get(format!(
                "{}/rest/v1/vaults?user_id=eq.{}&select=encrypted_blob,version",
                config.url, profile.id
            ))
            .header("apikey", &config.anon_key)
            .bearer_auth(token)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(network_error)?;

        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(map_supabase_error(&body, status));
        }

        let rows: Vec<Value> =
            serde_json::from_str(&body).map_err(|e| format!("Unexpected vault response: {}", e))?;
        let Some(row) = rows.first() else {
            return Ok(None);
        };

        let blob = row
            .get("encrypted_blob")
            .and_then(Value::as_str)
            .ok_or_else(|| "Sync vault is missing its encrypted payload.".to_string())?
            .to_string();
        let version = row
            .get("version")
            .and_then(Value::as_i64)
            .ok_or_else(|| "Sync vault is missing its version.".to_string())?;

        Ok(Some(RemoteVault { blob, version }))
    }

    pub async fn put_vault(
        &self,
        blob: &str,
        expected_version: Option<i64>,
    ) -> Result<i64, String> {
        let config = self.config()?;
        let (token, profile) = self.ensure_access_token().await?;
        let updated_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);

        match expected_version {
            Some(version) => {
                let response = self
                    .client
                    .patch(format!(
                        "{}/rest/v1/vaults?user_id=eq.{}&version=eq.{}",
                        config.url, profile.id, version
                    ))
                    .header("apikey", &config.anon_key)
                    .bearer_auth(token)
                    .header("Prefer", "return=representation")
                    .json(&json!({
                        "encrypted_blob": blob,
                        "version": version + 1,
                        "updated_at": updated_at
                    }))
                    .send()
                    .await
                    .map_err(network_error)?;

                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                if status.is_success() {
                    let rows: Vec<Value> = serde_json::from_str(&body).unwrap_or_default();
                    if rows.is_empty() {
                        return Err(SYNC_CONFLICT.to_string());
                    }
                    return Ok(version + 1);
                }
                if status.as_u16() == 409 {
                    return Err(SYNC_CONFLICT.to_string());
                }
                Err(map_supabase_error(&body, status))
            }
            None => {
                let response = self
                    .client
                    .post(format!("{}/rest/v1/vaults", config.url))
                    .header("apikey", &config.anon_key)
                    .bearer_auth(token)
                    .header("Prefer", "return=representation")
                    .json(&json!({
                        "user_id": profile.id,
                        "encrypted_blob": blob,
                        "version": 1,
                        "updated_at": updated_at
                    }))
                    .send()
                    .await
                    .map_err(network_error)?;

                let status = response.status();
                let body = response.text().await.unwrap_or_default();
                if status.is_success() {
                    return Ok(1);
                }
                if status.as_u16() == 409 {
                    return Err(SYNC_CONFLICT.to_string());
                }
                Err(map_supabase_error(&body, status))
            }
        }
    }
}

fn profile_from_auth(
    value: &Value,
    fallback_email: &str,
    fallback_username: Option<&str>,
) -> Result<UserProfile, String> {
    let user = value.get("user").unwrap_or(value);
    let id = user
        .get("id")
        .and_then(Value::as_str)
        .or_else(|| value.get("id").and_then(Value::as_str))
        .ok_or_else(|| "Sync server did not return a user id.".to_string())?;
    let email = user
        .get("email")
        .and_then(Value::as_str)
        .or_else(|| value.get("email").and_then(Value::as_str))
        .unwrap_or(fallback_email);
    let username = user
        .pointer("/user_metadata/username")
        .and_then(Value::as_str)
        .or_else(|| {
            value
                .pointer("/user_metadata/username")
                .and_then(Value::as_str)
        })
        .or(fallback_username)
        .map(str::to_string)
        .unwrap_or_else(|| {
            email
                .split('@')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or("user")
                .to_string()
        });

    Ok(UserProfile {
        id: id.to_string(),
        username,
        email: email.to_string(),
    })
}

fn session_from_auth(value: &Value, profile: UserProfile) -> Option<Session> {
    let access_token = value.get("access_token")?.as_str()?.to_string();
    let refresh_token = value.get("refresh_token")?.as_str()?.to_string();
    let expires_in = value
        .get("expires_in")
        .and_then(Value::as_u64)
        .unwrap_or(3600);
    Some(Session {
        access_token,
        refresh_token,
        expires_at: now_secs() + expires_in.saturating_sub(60),
        profile,
    })
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "The sync server timed out. Check your connection and try again.".to_string()
    } else if error.is_connect() {
        "Could not reach the sync server. Check your connection or make sure the sync service is running.".to_string()
    } else {
        format!("Sync network error: {}", error)
    }
}

fn map_supabase_error(body: &str, status: reqwest::StatusCode) -> String {
    let trimmed = body.trim();
    let message = serde_json::from_str::<Value>(trimmed)
        .ok()
        .and_then(|value| {
            for key in ["error_description", "msg", "message", "error"] {
                if let Some(text) = value.get(key).and_then(Value::as_str) {
                    return Some(text.to_string());
                }
            }
            None
        })
        .unwrap_or_else(|| trimmed.chars().take(200).collect());

    let lower = message.to_lowercase();
    if lower.contains("invalid login credentials") {
        return "Incorrect email or master password.".to_string();
    }
    if lower.contains("email not confirmed") {
        return "Please confirm your email address, then sign in.".to_string();
    }
    if lower.contains("user already registered") {
        return "An account with this email already exists. Sign in instead.".to_string();
    }
    if lower.contains("rate limit") || lower.contains("too many") {
        return "Too many attempts. Please wait and try again.".to_string();
    }
    if lower.contains("jwt") && lower.contains("expired") {
        return "Your sync session expired. Please sign in again.".to_string();
    }
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return format!("Sync server rejected the request: {}", message);
    }
    if message.is_empty() {
        format!("Sync server error (HTTP {})", status.as_u16())
    } else {
        format!("Sync server error: {}", message)
    }
}
