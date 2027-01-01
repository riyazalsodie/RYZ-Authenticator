use crate::crypto::dpapi::{clear_remembered_session, save_remembered_session};
use crate::crypto::totp::Algorithm;
use crate::import::parse_import_file;
use crate::platform::autostart::{is_autostart_enabled, set_autostart};
use crate::storage::vault::{
    ActiveCodeDTO, BackupVerifyResult, HistoryEntry, NewAccountInput, SafeVaultState, VaultSettings,
};
use tauri::State;

/// Clears the clipboard only when it still holds the last OTP code copied by the app.
pub(crate) fn clear_tracked_clipboard(app: &tauri::AppHandle, state: &SafeVaultState) {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let expected = state.lock().ok().and_then(|mut vault| {
        let code = vault.last_copied_code();
        vault.clear_copied_code();
        code
    });
    if let Some(expected) = expected {
        if app.clipboard().read_text().ok().as_deref() == Some(expected.as_str()) {
            let _ = app.clipboard().write_text("");
        }
    }
}

#[tauri::command]
pub async fn setup_master_password(
    password: String,
    remember_me: Option<bool>,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let state_arc = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let mut vault = state_arc.lock().map_err(|e| e.to_string())?;
        vault.initialize_new_vault(&password)?;
        if remember_me.unwrap_or(false) {
            let _ = save_remembered_session("local_vault", &password);
        } else {
            clear_remembered_session();
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn unlock_vault(
    password: String,
    remember_me: Option<bool>,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let state_arc = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let mut vault = state_arc.lock().map_err(|e| e.to_string())?;
        vault.unlock_with_password(&password)?;
        if remember_me.unwrap_or(false) {
            let _ = save_remembered_session("local_vault", &password);
        } else {
            clear_remembered_session();
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn lock_vault(app: tauri::AppHandle, state: State<'_, SafeVaultState>) -> Result<(), String> {
    {
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        vault.lock();
    }
    clear_tracked_clipboard(&app, state.inner());
    Ok(())
}

#[tauri::command]
pub fn set_secure_screen(enabled: bool) -> Result<(), String> {
    crate::secure_store::set_secure_flag(enabled)
}

#[tauri::command]
pub fn touch_activity(state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    if vault.is_unlocked {
        vault.touch_activity();
    }
    Ok(())
}

#[tauri::command]
pub fn note_copied_code(code: String, state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.note_copied_code(&code);
    Ok(())
}

#[tauri::command]
pub fn get_onboarding_seen(state: State<'_, SafeVaultState>) -> Result<bool, String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
    Ok(vault.vault_file.with_file_name("onboarding_seen").exists())
}

#[tauri::command]
pub fn set_onboarding_seen(state: State<'_, SafeVaultState>) -> Result<(), String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
    let path = vault.vault_file.with_file_name("onboarding_seen");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(path, b"1").map_err(|e| format!("Failed to save onboarding state: {}", e))
}

#[tauri::command]
pub fn reset_vault(state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.lock();
    if vault.vault_file.exists() {
        // Overwrite the on-disk vault before unlinking so deleted ciphertext is not left behind.
        if let Ok(meta) = std::fs::metadata(&vault.vault_file) {
            let zeroes = vec![0u8; meta.len() as usize];
            let _ = std::fs::write(&vault.vault_file, zeroes);
        }
        let _ = std::fs::remove_file(&vault.vault_file);
    }
    vault.header = None;
    vault.current_user = None;
    vault.is_unlocked = false;
    vault.reset_lockout();
    clear_remembered_session();
    crate::crypto::dpapi::clear_encrypted_config("sync_session");
    Ok(())
}

#[tauri::command]
pub fn get_active_codes(state: State<'_, SafeVaultState>) -> Result<Vec<ActiveCodeDTO>, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.compute_active_codes()
}

#[tauri::command]
pub async fn add_account(
    issuer: String,
    label: String,
    secret: String,
    algorithm: Option<Algorithm>,
    digits: Option<u32>,
    period: Option<u64>,
    is_hotp: Option<bool>,
    is_steam: Option<bool>,
    group_id: Option<String>,
    state: State<'_, SafeVaultState>,
) -> Result<String, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.add_account(
        issuer,
        label,
        &secret,
        algorithm.unwrap_or(Algorithm::SHA1),
        digits.unwrap_or(6),
        period.unwrap_or(30),
        is_hotp.unwrap_or(false),
        is_steam.unwrap_or(false),
        group_id,
        0,
    )
}

#[tauri::command]
pub fn delete_account(id: String, state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.delete_account(&id)
}

#[tauri::command]
pub fn edit_account(
    id: String,
    issuer: String,
    label: String,
    new_secret: Option<String>,
    algorithm: Option<Algorithm>,
    digits: Option<u32>,
    period: Option<u64>,
    group_id: Option<String>,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.edit_account(
        &id,
        issuer,
        label,
        new_secret,
        algorithm,
        digits,
        period,
        Some(group_id),
    )
}

#[tauri::command]
pub fn assign_account_group(
    id: String,
    group_id: Option<String>,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.assign_account_group(&id, group_id)
}

#[tauri::command]
pub fn toggle_favorite(id: String, state: State<'_, SafeVaultState>) -> Result<bool, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.toggle_favorite(&id)
}

#[tauri::command]
pub fn increment_hotp_counter(id: String, state: State<'_, SafeVaultState>) -> Result<u64, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.increment_hotp_counter(&id)
}

#[tauri::command]
pub fn toggle_copy_lock(id: String, state: State<'_, SafeVaultState>) -> Result<bool, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.toggle_copy_lock(&id)
}

#[tauri::command]
pub fn reorder_accounts(ids: Vec<String>, state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.reorder_accounts(&ids)
}

#[tauri::command]
pub fn get_account_history(
    account_id: String,
    state: State<'_, SafeVaultState>,
) -> Result<Vec<HistoryEntry>, String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
    Ok(vault.account_history(&account_id))
}

#[tauri::command]
pub fn restore_account_history(
    entry_id: String,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.restore_history_entry(&entry_id)
}

#[tauri::command]
pub async fn import_otpauth_uris(
    uris: Vec<String>,
    state: State<'_, SafeVaultState>,
) -> Result<usize, String> {
    let inputs: Vec<NewAccountInput> = uris
        .iter()
        .filter_map(|uri| crate::import::parse_otpauth_uri(uri))
        .collect();
    if inputs.is_empty() {
        return Err("No valid otpauth:// URIs found.".to_string());
    }
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.add_accounts_batch(inputs)
}

#[tauri::command]
pub async fn export_recovery_sheet_dialog(
    password: String,
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let state_arc = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let vault = state_arc.lock().map_err(|e| e.to_string())?;
        vault.verify_master_password(&password)
    })
    .await
    .map_err(|e| e.to_string())??;

    let file_path = app
        .dialog()
        .file()
        .set_title("Save Printable Recovery Sheet")
        .set_file_name("ryz_recovery_sheet.html")
        .add_filter("HTML", &["html"])
        .blocking_save_file();
    let Some(path) = file_path else {
        return Ok(None);
    };
    let dest = path.as_path().ok_or("Invalid save path")?;
    let vault = state.lock().map_err(|e| e.to_string())?;
    let html = vault.export_recovery_sheet_html()?;
    std::fs::write(dest, html.as_bytes())
        .map_err(|e| format!("Failed to write recovery sheet: {}", e))?;
    Ok(Some(dest.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn get_vault_settings(state: State<'_, SafeVaultState>) -> Result<VaultSettings, String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
    let mut settings = vault.get_settings();
    settings.autostart = is_autostart_enabled();
    Ok(settings)
}

#[tauri::command]
pub fn update_vault_settings(
    settings: VaultSettings,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    {
        let vault = state.lock().map_err(|e| e.to_string())?;
        vault.require_unlocked()?;
    }
    let current_autostart = is_autostart_enabled();
    if settings.autostart != current_autostart {
        #[cfg(windows)]
        set_autostart(settings.autostart)?;
        #[cfg(not(windows))]
        {
            if settings.autostart {
                return Err("Autostart is only implemented on Windows.".to_string());
            }
        }
    }
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.update_settings(settings)
}

#[tauri::command]
pub fn export_encrypted_backup(state: State<'_, SafeVaultState>) -> Result<String, String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
    vault.export_encrypted_vault()
}

#[tauri::command]
pub fn import_encrypted_backup(
    backup_json: String,
    password: Option<String>,
    state: State<'_, SafeVaultState>,
) -> Result<usize, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.import_encrypted_vault(&backup_json, password.as_deref())
}

#[tauri::command]
pub async fn export_vault_dialog(
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let backup_json = {
        let vault = state.lock().map_err(|e| e.to_string())?;
        vault.export_encrypted_vault()?
    };

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let default_name = format!("ryz_vault_backup_{}.ryzbackup", today);

    let file_path = app
        .dialog()
        .file()
        .set_title("Export Encrypted RYZ Vault")
        .set_file_name(&default_name)
        .add_filter("RYZ Backup (*.ryzbackup, *.json)", &["ryzbackup", "json"])
        .blocking_save_file();

    if let Some(path) = file_path {
        let dest = path.as_path().ok_or("Invalid destination path")?;
        std::fs::write(dest, backup_json.as_bytes())
            .map_err(|e| format!("Failed to save backup file: {}", e))?;
        Ok(Some(dest.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn import_vault_dialog(
    app: tauri::AppHandle,
    password: Option<String>,
    state: State<'_, SafeVaultState>,
) -> Result<Option<usize>, String> {
    use tauri_plugin_dialog::DialogExt;

    let file_path = app
        .dialog()
        .file()
        .set_title("Import Encrypted RYZ Vault")
        .add_filter(
            "RYZ Backup (*.ryzbackup, *.json, *.bin)",
            &["ryzbackup", "json", "bin"],
        )
        .blocking_pick_file();

    if let Some(path) = file_path {
        let src = path.as_path().ok_or("Invalid source path")?;
        let content = std::fs::read_to_string(src)
            .map_err(|e| format!("Failed to read backup file: {}", e))?;
        let mut vault = state.lock().map_err(|e| e.to_string())?;
        let count = vault.import_encrypted_vault(&content, password.as_deref())?;
        Ok(Some(count))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub async fn export_settings_dialog(
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let settings = {
        let vault = state.lock().map_err(|e| e.to_string())?;
        vault.get_settings()
    };
    let json = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Failed to serialize settings: {}", e))?;
    let file_path = app
        .dialog()
        .file()
        .set_title("Export RYZ Auth Preferences")
        .set_file_name("ryz_settings.json")
        .add_filter("JSON", &["json"])
        .blocking_save_file();
    let Some(path) = file_path else {
        return Ok(None);
    };
    let dest = path.as_path().ok_or("Invalid export path")?;
    std::fs::write(dest, json.as_bytes())
        .map_err(|e| format!("Failed to save settings file: {}", e))?;
    Ok(Some(dest.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn import_settings_dialog(
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<VaultSettings>, String> {
    use tauri_plugin_dialog::DialogExt;
    let file_path = app
        .dialog()
        .file()
        .set_title("Import RYZ Auth Preferences")
        .add_filter("JSON", &["json"])
        .blocking_pick_file();
    let Some(path) = file_path else {
        return Ok(None);
    };
    let src = path.as_path().ok_or("Invalid import path")?;
    let content =
        std::fs::read_to_string(src).map_err(|e| format!("Failed to read settings file: {}", e))?;
    let mut settings: VaultSettings =
        serde_json::from_str(&content).map_err(|e| format!("Invalid settings file: {}", e))?;
    if settings.auto_backup_keep == 0 || settings.auto_backup_keep > 50 {
        settings.auto_backup_keep = 7;
    }
    if settings.auto_lock_minutes > 1440 {
        settings.auto_lock_minutes = 5;
    }
    if settings.clipboard_clear_seconds < 5 || settings.clipboard_clear_seconds > 600 {
        settings.clipboard_clear_seconds = 30;
    }
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.update_settings(settings.clone())?;
    Ok(Some(settings))
}

#[tauri::command]
pub async fn verify_backup_dialog(
    app: tauri::AppHandle,
    password: Option<String>,
    state: State<'_, SafeVaultState>,
) -> Result<Option<BackupVerifyResult>, String> {
    use tauri_plugin_dialog::DialogExt;
    let file_path = app
        .dialog()
        .file()
        .set_title("Verify RYZ Encrypted Backup")
        .add_filter(
            "RYZ Backup (*.ryzbackup, *.json, *.bin)",
            &["ryzbackup", "json", "bin"],
        )
        .blocking_pick_file();
    let Some(path) = file_path else {
        return Ok(None);
    };
    let src = path.as_path().ok_or("Invalid backup path")?;
    let content =
        std::fs::read_to_string(src).map_err(|e| format!("Failed to read backup file: {}", e))?;
    let state_arc = state.inner().clone();
    let result = tokio::task::spawn_blocking(move || {
        let vault = state_arc.lock().map_err(|e| e.to_string())?;
        vault.inspect_backup(&content, password.as_deref())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Some(result))
}

#[tauri::command]
pub async fn run_auto_backup(
    force: bool,
    state: State<'_, SafeVaultState>,
) -> Result<Option<String>, String> {
    let state_arc = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let mut vault = state_arc.lock().map_err(|e| e.to_string())?;
        vault.create_auto_backup(force)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pick_auto_backup_folder(
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<String>, String> {
    let folder_path = {
        #[cfg(desktop)]
        {
            use tauri_plugin_dialog::DialogExt;
            let folder = app
                .dialog()
                .file()
                .set_title("Choose auto-backup folder")
                .blocking_pick_folder();
            let Some(path) = folder else {
                return Ok(None);
            };
            path.as_path()
                .ok_or("Invalid folder path")?
                .to_string_lossy()
                .to_string()
        }
        #[cfg(not(desktop))]
        {
            use tauri::Manager;
            let base = app
                .path()
                .app_data_dir()
                .map_err(|e| e.to_string())?
                .join("auto-backups");
            base.to_string_lossy().to_string()
        }
    };
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.require_unlocked()?;
    let mut settings = vault.get_settings();
    settings.auto_backup_dir = Some(folder_path.clone());
    vault.update_settings(settings)?;
    Ok(Some(folder_path))
}

#[tauri::command]
pub fn check_vault_integrity(state: State<'_, SafeVaultState>) -> Result<Vec<String>, String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
    if !vault.is_unlocked {
        return Err("Unlock the vault before running an integrity check.".to_string());
    }
    Ok(vault.integrity_issues())
}

#[tauri::command]
pub fn rename_group(
    old_name: String,
    new_name: String,
    state: State<'_, SafeVaultState>,
) -> Result<usize, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.rename_group(&old_name, &new_name)
}

#[tauri::command]
pub fn delete_group(name: String, state: State<'_, SafeVaultState>) -> Result<usize, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.delete_group(&name)
}

#[tauri::command]
pub async fn import_accounts_dialog(
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<usize>, String> {
    use tauri_plugin_dialog::DialogExt;
    let file_path = app
        .dialog()
        .file()
        .set_title("Import accounts from JSON or CSV")
        .add_filter(
            "Authenticator export (*.json, *.csv, *.txt)",
            &["json", "csv", "txt"],
        )
        .blocking_pick_file();
    let Some(path) = file_path else {
        return Ok(None);
    };
    let src = path.as_path().ok_or("Invalid import path")?;
    let meta = std::fs::metadata(src).map_err(|e| format!("Failed to read file info: {}", e))?;
    if meta.len() > 20 * 1024 * 1024 {
        return Err("Import file is too large (maximum 20 MB).".to_string());
    }
    let content =
        std::fs::read_to_string(src).map_err(|e| format!("Failed to read import file: {}", e))?;
    let file_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("import.json")
        .to_string();
    let accounts = parse_import_file(&file_name, &content)?;
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    let count = vault.add_accounts_batch(accounts)?;
    Ok(Some(count))
}

#[tauri::command]
pub async fn export_portable_dialog(
    password: String,
    app: tauri::AppHandle,
    state: State<'_, SafeVaultState>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let state_arc = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let vault = state_arc.lock().map_err(|e| e.to_string())?;
        vault.verify_master_password(&password)
    })
    .await
    .map_err(|e| e.to_string())??;

    let file_path = app
        .dialog()
        .file()
        .set_title("Export Portable Plaintext Accounts")
        .set_file_name("ryz_portable_export.json")
        .add_filter("JSON", &["json"])
        .blocking_save_file();
    let Some(path) = file_path else {
        return Ok(None);
    };
    let dest = path.as_path().ok_or("Invalid export path")?;
    let vault = state.lock().map_err(|e| e.to_string())?;
    let json = vault.export_portable_json()?;
    std::fs::write(dest, json.as_bytes())
        .map_err(|e| format!("Failed to write export file: {}", e))?;
    Ok(Some(dest.to_string_lossy().to_string()))
}

#[tauri::command]
pub fn clear_clipboard(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    app.clipboard().write_text("").map_err(|e| e.to_string())
}

/// Clears the clipboard only when it still contains the copied OTP code, so
/// auto-clear never wipes unrelated content copied later.
#[tauri::command]
pub fn clear_clipboard_if_matches(expected: String, app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let current = app.clipboard().read_text().unwrap_or_default();
    if current == expected {
        app.clipboard().write_text("").map_err(|e| e.to_string())?;
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
pub fn minimize_window(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.minimize().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(())
    }
}

#[tauri::command]
pub fn toggle_maximize_window(window: tauri::Window) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        if window.is_maximized().unwrap_or(false) {
            window.unmaximize().map_err(|e| e.to_string())?;
            Ok(false)
        } else {
            window.maximize().map_err(|e| e.to_string())?;
            Ok(true)
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(false)
    }
}

#[tauri::command]
pub fn close_window(window: tauri::Window, state: State<'_, SafeVaultState>) -> Result<(), String> {
    let close_to_tray = {
        let vault = state.lock().map_err(|e| e.to_string())?;
        vault.get_settings().close_to_tray
    };

    if close_to_tray {
        window.hide().map_err(|e| e.to_string())
    } else {
        window.close().map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn drag_window(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.start_dragging().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(())
    }
}

#[derive(serde::Deserialize)]
pub struct GoogleAuthImportPayload {
    pub url: String,
}

#[tauri::command]
pub async fn import_google_migration_url(
    payload: GoogleAuthImportPayload,
    state: State<'_, SafeVaultState>,
) -> Result<usize, String> {
    let raw_url = payload.url.trim();
    let data_b64 = if raw_url.contains("data=") {
        let parts: Vec<&str> = raw_url.split("data=").collect();
        let query_part = parts.get(1).ok_or("Invalid migration url")?;
        let clean = query_part.split('&').next().unwrap_or(query_part);
        urlencoding_decode(clean)?
    } else {
        raw_url.to_string()
    };

    let payload_bytes = data_encoding::BASE64
        .decode(data_b64.as_bytes())
        .map_err(|e| format!("Base64 decode failed: {}", e))?;

    let accounts = parse_google_migration_protobuf(&payload_bytes)?;
    if accounts.is_empty() {
        return Err("No accounts detected in migration payload".to_string());
    }
    let inputs: Vec<NewAccountInput> = accounts
        .into_iter()
        .map(|acc| NewAccountInput {
            issuer: acc.issuer,
            label: acc.label,
            secret: acc.secret,
            algorithm: acc.algorithm,
            digits: acc.digits,
            period: acc.period,
            is_hotp: acc.is_hotp,
            is_steam: acc.is_steam,
            group_id: None,
            counter: acc.counter,
        })
        .collect();
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.add_accounts_batch(inputs)
}

struct ParsedOtp {
    issuer: String,
    label: String,
    secret: String,
    algorithm: Algorithm,
    digits: u32,
    period: u64,
    is_hotp: bool,
    is_steam: bool,
    counter: u64,
}

fn urlencoding_decode(input: &str) -> Result<String, String> {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars();
    while let Some(c) = chars.next() {
        if c == '%' {
            let h1 = chars.next().ok_or("Incomplete percent hex")?;
            let h2 = chars.next().ok_or("Incomplete percent hex")?;
            let hex_str = format!("{}{}", h1, h2);
            let byte = u8::from_str_radix(&hex_str, 16).map_err(|_| "Invalid hex byte")?;
            out.push(byte as char);
        } else if c == '+' {
            out.push(' ');
        } else {
            out.push(c);
        }
    }
    Ok(out)
}

fn decode_varint(data: &[u8], offset: &mut usize) -> Result<u64, String> {
    let mut res: u64 = 0;
    let mut shift: u32 = 0;
    loop {
        if *offset >= data.len() {
            return Err("Unexpected EOF reading varint".into());
        }
        let b = data[*offset];
        *offset += 1;
        if shift >= 64 || (shift == 63 && (b & 0x7f) > 1) {
            return Err("Varint overflow".into());
        }
        res |= ((b & 0x7F) as u64) << shift;
        if (b & 0x80) == 0 {
            break;
        }
        shift += 7;
    }
    Ok(res)
}

fn read_length_delimited<'a>(data: &'a [u8], offset: &mut usize) -> Result<&'a [u8], String> {
    let len_u64 = decode_varint(data, offset)?;
    let len = usize::try_from(len_u64).map_err(|_| "Invalid protobuf length".to_string())?;
    let end = offset
        .checked_add(len)
        .ok_or_else(|| "Protobuf offset overflow".to_string())?;
    if end > data.len() {
        return Err("Invalid protobuf message bounds".into());
    }
    let slice = &data[*offset..end];
    *offset = end;
    Ok(slice)
}

fn skip_protobuf_field(data: &[u8], offset: &mut usize, wire_type: u64) -> Result<(), String> {
    match wire_type {
        0 => {
            decode_varint(data, offset)?;
            Ok(())
        }
        1 => {
            let end = offset
                .checked_add(8)
                .ok_or_else(|| "Protobuf offset overflow".to_string())?;
            if end > data.len() {
                return Err("Invalid protobuf fixed64 bounds".into());
            }
            *offset = end;
            Ok(())
        }
        2 => {
            let _ = read_length_delimited(data, offset)?;
            Ok(())
        }
        5 => {
            let end = offset
                .checked_add(4)
                .ok_or_else(|| "Protobuf offset overflow".to_string())?;
            if end > data.len() {
                return Err("Invalid protobuf fixed32 bounds".into());
            }
            *offset = end;
            Ok(())
        }
        _ => Err("Unsupported protobuf wire type".into()),
    }
}

fn parse_google_migration_protobuf(payload: &[u8]) -> Result<Vec<ParsedOtp>, String> {
    let mut offset = 0usize;
    let mut accounts = Vec::new();

    while offset < payload.len() {
        let tag = decode_varint(payload, &mut offset)?;
        let field_num = tag >> 3;
        let wire_type = tag & 0x07;

        if field_num == 1 && wire_type == 2 {
            let sub = read_length_delimited(payload, &mut offset)?;

            let mut sub_off = 0usize;
            let mut secret_bytes = Vec::new();
            let mut name = String::new();
            let mut issuer = String::new();
            let mut algo = 1u64;
            let mut digits = 1u64;
            let mut otype = 2u64;
            let mut counter = 0u64;

            while sub_off < sub.len() {
                let stag = decode_varint(sub, &mut sub_off)?;
                let sfield = stag >> 3;
                let swire = stag & 0x07;

                match sfield {
                    1 if swire == 2 => {
                        secret_bytes = read_length_delimited(sub, &mut sub_off)?.to_vec();
                    }
                    2 if swire == 2 => {
                        name = String::from_utf8_lossy(read_length_delimited(sub, &mut sub_off)?)
                            .to_string();
                    }
                    3 if swire == 2 => {
                        issuer = String::from_utf8_lossy(read_length_delimited(sub, &mut sub_off)?)
                            .to_string();
                    }
                    4 if swire == 0 => {
                        algo = decode_varint(sub, &mut sub_off)?;
                    }
                    5 if swire == 0 => {
                        digits = decode_varint(sub, &mut sub_off)?;
                    }
                    6 if swire == 0 => {
                        otype = decode_varint(sub, &mut sub_off)?;
                    }
                    7 if swire == 0 => {
                        counter = decode_varint(sub, &mut sub_off)?;
                    }
                    _ => skip_protobuf_field(sub, &mut sub_off, swire)?,
                }
            }

            if !secret_bytes.is_empty() {
                let secret_b32 = data_encoding::BASE32_NOPAD.encode(&secret_bytes);
                let algorithm = match algo {
                    2 => Algorithm::SHA256,
                    3 => Algorithm::SHA512,
                    _ => Algorithm::SHA1,
                };
                let is_hotp = otype == 1;

                let (final_issuer, final_label) = if !issuer.is_empty() {
                    let prefix = format!("{}:", issuer.trim());
                    let label = if name.starts_with(&prefix) {
                        name[prefix.len()..].trim().to_string()
                    } else {
                        name.clone()
                    };
                    (issuer, label)
                } else if name.contains(':') {
                    let parts: Vec<&str> = name.splitn(2, ':').collect();
                    (parts[0].trim().to_string(), parts[1].trim().to_string())
                } else if name.contains(" - ") {
                    let parts: Vec<&str> = name.splitn(2, " - ").collect();
                    (parts[0].trim().to_string(), parts[1].trim().to_string())
                } else {
                    let label = name.clone();
                    (name, label)
                };

                let looks_steam = final_issuer.to_lowercase().contains("steam")
                    || final_label.to_lowercase().contains("steam");
                let is_steam = looks_steam && !is_hotp;
                let digit_val = if is_steam {
                    5
                } else if digits == 2 {
                    8
                } else {
                    6
                };

                accounts.push(ParsedOtp {
                    issuer: final_issuer,
                    label: final_label,
                    secret: secret_b32,
                    algorithm,
                    digits: digit_val,
                    period: 30,
                    is_hotp,
                    is_steam,
                    counter,
                });
            }
        } else if wire_type == 0 || wire_type == 1 || wire_type == 2 || wire_type == 5 {
            skip_protobuf_field(payload, &mut offset, wire_type)?;
        } else {
            return Err("Unsupported protobuf wire type".into());
        }
    }

    Ok(accounts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode_varint(mut value: u64, out: &mut Vec<u8>) {
        loop {
            let mut byte = (value & 0x7f) as u8;
            value >>= 7;
            if value != 0 {
                byte |= 0x80;
            }
            out.push(byte);
            if value == 0 {
                break;
            }
        }
    }

    fn field_bytes(field: u64, data: &[u8], out: &mut Vec<u8>) {
        encode_varint((field << 3) | 2, out);
        encode_varint(data.len() as u64, out);
        out.extend_from_slice(data);
    }

    fn field_varint(field: u64, value: u64, out: &mut Vec<u8>) {
        encode_varint((field << 3) | 0, out);
        encode_varint(value, out);
    }

    #[test]
    fn migration_parser_handles_valid_and_steam() {
        let mut entry = Vec::new();
        field_bytes(1, &[1, 2, 3, 4], &mut entry);
        field_bytes(2, b"GitHub:alice", &mut entry);
        field_bytes(3, b"GitHub", &mut entry);
        field_varint(4, 1, &mut entry);
        field_varint(5, 1, &mut entry);
        field_varint(6, 2, &mut entry);
        let mut payload = Vec::new();
        field_bytes(1, &entry, &mut payload);
        let accounts = parse_google_migration_protobuf(&payload).unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].issuer, "GitHub");
        assert_eq!(accounts[0].label, "alice");
        assert_eq!(accounts[0].digits, 6);
        assert!(!accounts[0].is_steam);

        let mut steam = Vec::new();
        field_bytes(1, &[9, 9, 9], &mut steam);
        field_bytes(2, b"Steam:me", &mut steam);
        field_bytes(3, b"Steam", &mut steam);
        field_varint(4, 1, &mut steam);
        field_varint(5, 1, &mut steam);
        field_varint(6, 2, &mut steam);
        let mut poly = Vec::new();
        field_bytes(1, &steam, &mut poly);
        let accounts = parse_google_migration_protobuf(&poly).unwrap();
        assert!(accounts[0].is_steam);
        assert_eq!(accounts[0].digits, 5);
    }

    #[test]
    fn migration_parser_rejects_malformed_without_panic() {
        let cases: Vec<Vec<u8>> = vec![
            vec![0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
            vec![
                0x0a, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f,
            ],
            vec![0x0a, 0x05, 0x01],
            vec![0x08], // unexpected EOF
            vec![0x0a, 0x02, 0x12, 0x7f],
        ];
        for case in cases {
            let result = std::panic::catch_unwind(|| parse_google_migration_protobuf(&case));
            assert!(result.is_ok(), "parser panicked on malformed input");
            assert!(result.unwrap().is_err());
        }
    }
}

#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|e| e.to_string())?;
        let update = updater.check().await.map_err(|e| e.to_string())?;
        Ok(update.map(|u| u.version.to_string()))
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        use tauri_plugin_updater::UpdaterExt;
        let updater = app.updater().map_err(|e| e.to_string())?;
        let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        let version = update.version.to_string();
        update
            .download_and_install(|_chunk, _total| {}, || {})
            .await
            .map_err(|e| e.to_string())?;
        Ok(Some(version))
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("App updates are only available on desktop.".to_string())
    }
}
