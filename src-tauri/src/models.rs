use serde::{Deserialize, Serialize};

/// Public identity of the signed-in sync account.
/// This is safe to store inside the local vault header; it contains no secrets.
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct UserProfile {
    pub id: String,
    pub username: String,
    pub email: String,
}

/// Status returned by `check_vault_status`.
#[derive(Serialize)]
pub struct VaultStatusResponse {
    pub exists: bool,
    pub is_unlocked: bool,
    pub user: Option<UserProfile>,
    pub sync_configured: bool,
    pub sync_signed_in: bool,
}

/// Result of a sync account sign-up / sign-in.
#[derive(Serialize)]
pub struct SyncAuthResult {
    pub profile: UserProfile,
    /// True when Supabase requires the user to confirm their email before a session is issued.
    pub needs_email_confirmation: bool,
    pub signed_in: bool,
}

/// Detailed sync state for the settings screen.
#[derive(Serialize)]
pub struct SyncStatusResponse {
    pub configured: bool,
    pub signed_in: bool,
    pub email: Option<String>,
    pub username: Option<String>,
    pub user_id: Option<String>,
    pub last_sync: Option<u64>,
    pub is_unlocked: bool,
    pub last_error: Option<String>,
}

/// Outcome of deleting the sync account and its encrypted vault blob.
#[derive(Serialize)]
pub struct DeleteAccountOutcome {
    pub vault_deleted: bool,
    pub account_deleted: bool,
    pub message: String,
}
