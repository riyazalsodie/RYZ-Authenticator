use crate::crypto::dpapi::{clear_remembered_session, save_remembered_session};
use crate::crypto::totp::Algorithm;
use crate::platform::autostart::{is_autostart_enabled, set_autostart};
use crate::storage::vault::{ActiveCodeDTO, SafeVaultState, VaultSettings};
use tauri::State;

#[tauri::command]
pub fn setup_master_password(
    password: String,
    remember_me: Option<bool>,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.initialize_new_vault(&password)?;
    if remember_me.unwrap_or(false) {
        let _ = save_remembered_session("local_vault", &password);
    } else {
        clear_remembered_session();
    }
    Ok(())
}

#[tauri::command]
pub fn unlock_vault(
    password: String,
    remember_me: Option<bool>,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.unlock_with_password(&password)?;
    if remember_me.unwrap_or(false) {
        let _ = save_remembered_session("local_vault", &password);
    } else {
        clear_remembered_session();
    }
    Ok(())
}

#[tauri::command]
pub fn lock_vault(state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.lock();
    Ok(())
}

#[tauri::command]
pub fn reset_vault(state: State<'_, SafeVaultState>) -> Result<(), String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    if vault.vault_file.exists() {
        let _ = std::fs::remove_file(&vault.vault_file);
    }
    vault.header = None;
    vault.master_key = None;
    vault.is_unlocked = false;
    vault.current_user = None;
    clear_remembered_session();
    Ok(())
}

#[tauri::command]
pub fn get_active_codes(state: State<'_, SafeVaultState>) -> Result<Vec<ActiveCodeDTO>, String> {
    let vault = state.lock().map_err(|e| e.to_string())?;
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
        group_id,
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
    let _ = set_autostart(settings.autostart);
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
    state: State<'_, SafeVaultState>,
) -> Result<usize, String> {
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    vault.import_encrypted_vault(&backup_json)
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
        let count = vault.import_encrypted_vault(&content)?;
        Ok(Some(count))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn clear_clipboard(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    app.clipboard().write_text("").map_err(|e| e.to_string())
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
pub fn close_window(
    window: tauri::Window,
    state: State<'_, SafeVaultState>,
) -> Result<(), String> {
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

    let mut added_count = 0;
    let mut vault = state.lock().map_err(|e| e.to_string())?;
    for acc in accounts {
        match vault.add_account(
            acc.issuer,
            acc.label,
            &acc.secret,
            acc.algorithm,
            acc.digits,
            acc.period,
            acc.is_hotp,
            None,
        ) {
            Ok(_) => added_count += 1,
            Err(e) => eprintln!("Skipped account import error: {}", e),
        }
    }

    Ok(added_count)
}

struct ParsedOtp {
    issuer: String,
    label: String,
    secret: String,
    algorithm: Algorithm,
    digits: u32,
    period: u64,
    is_hotp: bool,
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
        res |= ((b & 0x7F) as u64) << shift;
        if (b & 0x80) == 0 {
            break;
        }
        shift += 7;
        if shift > 64 {
            return Err("Varint overflow".into());
        }
    }
    Ok(res)
}

fn parse_google_migration_protobuf(payload: &[u8]) -> Result<Vec<ParsedOtp>, String> {
    let mut offset = 0;
    let mut accounts = Vec::new();

    while offset < payload.len() {
        let tag = decode_varint(payload, &mut offset)?;
        let field_num = tag >> 3;
        let wire_type = tag & 0x07;

        if field_num == 1 && wire_type == 2 {
            let length = decode_varint(payload, &mut offset)? as usize;
            if offset + length > payload.len() {
                return Err("Invalid protobuf message bounds".into());
            }
            let sub = &payload[offset..offset + length];
            offset += length;

            let mut sub_off = 0;
            let mut secret_bytes = Vec::new();
            let mut name = String::new();
            let mut issuer = String::new();
            let mut algo = 1u64;
            let mut digits = 1u64;
            let mut otype = 2u64;

            while sub_off < sub.len() {
                let stag = decode_varint(sub, &mut sub_off)?;
                let sfield = stag >> 3;
                let swire = stag & 0x07;

                match sfield {
                    1 => {
                        let slen = decode_varint(sub, &mut sub_off)? as usize;
                        if sub_off + slen > sub.len() {
                            break;
                        }
                        secret_bytes = sub[sub_off..sub_off + slen].to_vec();
                        sub_off += slen;
                    }
                    2 => {
                        let slen = decode_varint(sub, &mut sub_off)? as usize;
                        if sub_off + slen > sub.len() {
                            break;
                        }
                        name = String::from_utf8_lossy(&sub[sub_off..sub_off + slen]).to_string();
                        sub_off += slen;
                    }
                    3 => {
                        let slen = decode_varint(sub, &mut sub_off)? as usize;
                        if sub_off + slen > sub.len() {
                            break;
                        }
                        issuer = String::from_utf8_lossy(&sub[sub_off..sub_off + slen]).to_string();
                        sub_off += slen;
                    }
                    4 => {
                        algo = decode_varint(sub, &mut sub_off)?;
                    }
                    5 => {
                        digits = decode_varint(sub, &mut sub_off)?;
                    }
                    6 => {
                        otype = decode_varint(sub, &mut sub_off)?;
                    }
                    _ => {
                        if swire == 0 {
                            let _ = decode_varint(sub, &mut sub_off)?;
                        } else if swire == 2 {
                            let skip = decode_varint(sub, &mut sub_off)? as usize;
                            sub_off += skip;
                        }
                    }
                }
            }

            if !secret_bytes.is_empty() {
                let secret_b32 = data_encoding::BASE32_NOPAD.encode(&secret_bytes);
                let algorithm = match algo {
                    2 => Algorithm::SHA256,
                    3 => Algorithm::SHA512,
                    _ => Algorithm::SHA1,
                };
                let digit_val = if digits == 2 { 8 } else { 6 };
                let is_hotp = otype == 1;

                let (final_issuer, final_label) = if !issuer.is_empty() {
                    (issuer, name)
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

                accounts.push(ParsedOtp {
                    issuer: final_issuer,
                    label: final_label,
                    secret: secret_b32,
                    algorithm,
                    digits: digit_val,
                    period: 30,
                    is_hotp,
                });
            }
        } else if wire_type == 0 {
            let _ = decode_varint(payload, &mut offset)?;
        } else if wire_type == 2 {
            let skip = decode_varint(payload, &mut offset)? as usize;
            offset += skip;
        } else {
            break;
        }
    }

    Ok(accounts)
}
