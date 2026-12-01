use serde::Deserialize;
use std::path::Path;

/// Official RYZ Sync project. The publishable key is safe to ship in a client;
/// Row Level Security is the security boundary. Never replace this with a
/// `service_role` or `sb_secret_` key.
const OFFICIAL_SYNC_URL: &str = "https://jlcusozjtnyfhzmsxfxs.supabase.co";
const OFFICIAL_SYNC_ANON_KEY: &str = "sb_publishable_HTcdfNiC5XebegjcrYMPcg_XTP-iCg2";

/// Connection details for the RYZ Sync backend (Supabase Auth + PostgREST).
///
/// The anon key is public by design. Security comes from Row Level Security:
/// an authenticated user can only read/write their own row in `public.vaults`.
/// Never ship a Supabase `service_role` key in the client.
#[derive(Clone, Debug)]
pub struct SyncConfig {
    pub url: String,
    pub anon_key: String,
}

#[derive(Deserialize)]
struct FileConfig {
    url: String,
    anon_key: String,
}

impl SyncConfig {
    /// Resolution order:
    /// 1. `RYZ_SYNC_URL` / `RYZ_SYNC_ANON_KEY` runtime environment variables
    /// 2. `<app data>/sync_config.json` (useful for development / self-hosting)
    /// 3. compile-time `RYZ_SYNC_URL` / `RYZ_SYNC_ANON_KEY` build variables
    pub fn load(app_dir: &Path) -> Option<Self> {
        let runtime_url = std::env::var("RYZ_SYNC_URL").ok();
        let runtime_key = std::env::var("RYZ_SYNC_ANON_KEY").ok();
        if let (Some(url), Some(key)) = (runtime_url, runtime_key) {
            if let Some(config) = Self::build(url, key) {
                return Some(config);
            }
        }

        let file = app_dir.join("sync_config.json");
        if let Ok(raw) = std::fs::read_to_string(file) {
            if let Ok(parsed) = serde_json::from_str::<FileConfig>(&raw) {
                if let Some(config) = Self::build(parsed.url, parsed.anon_key) {
                    return Some(config);
                }
            }
        }

        let built_url = option_env!("RYZ_SYNC_URL").unwrap_or(OFFICIAL_SYNC_URL);
        let built_key = option_env!("RYZ_SYNC_ANON_KEY").unwrap_or(OFFICIAL_SYNC_ANON_KEY);
        Self::build(built_url.to_string(), built_key.to_string())
    }

    fn build(url: String, anon_key: String) -> Option<Self> {
        let url = url.trim().trim_end_matches('/').to_string();
        let anon_key = anon_key.trim().to_string();
        if url.is_empty() || anon_key.is_empty() {
            return None;
        }
        if !url.starts_with("https://") && !url.starts_with("http://") {
            eprintln!("RYZ sync configuration ignored: URL must start with https:// or http://");
            return None;
        }
        // A service-role key bypasses Row Level Security. It must never ship in a client.
        if anon_key.starts_with("sb_secret_") || anon_key.contains("service_role") {
            eprintln!(
                "RYZ sync configuration ignored: a Supabase secret/service_role key was supplied. Use the anon/publishable key."
            );
            return None;
        }
        Some(Self { url, anon_key })
    }
}
