pub mod commands;
pub mod crypto;
pub mod import;
pub mod models;
pub mod platform;
pub mod secure_store;
pub mod storage;
pub mod sync;

use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::vault::{SafeVaultState, VaultStorage};
#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri::{Emitter, Manager};

#[cfg(desktop)]
fn lock_vault_internal(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<SafeVaultState>() {
        if let Ok(mut vault) = state.lock() {
            vault.lock();
        }
        commands::vault_commands::clear_tracked_clipboard(app, state.inner());
    }
    let _ = app.emit("vault-locked", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(secure_store::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .setup(|app| {
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve app data directory");

            let vault = VaultStorage::new(app_dir.clone());
            let state: SafeVaultState = Arc::new(Mutex::new(vault));
            app.manage(state);

            let sync = Arc::new(sync::SyncManager::new(app_dir));
            app.manage(sync);

            // Backend-enforced inactivity auto-lock (defence in depth if the UI stalls).
            let auto_lock_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(5));
                let Some(state) = auto_lock_handle.try_state::<SafeVaultState>() else {
                    break;
                };
                let should_lock = {
                    let Ok(vault) = state.lock() else { continue };
                    if !vault.is_unlocked {
                        false
                    } else {
                        let minutes = vault.get_settings().auto_lock_minutes;
                        minutes > 0 && vault.idle_ms() >= u64::from(minutes) * 60_000
                    }
                };
                if should_lock {
                    #[cfg(desktop)]
                    lock_vault_internal(&auto_lock_handle);
                    #[cfg(not(desktop))]
                    {
                        if let Ok(mut vault) = state.lock() {
                            vault.lock();
                        }
                        let _ = auto_lock_handle.emit("vault-locked", ());
                    }
                }
            });

            // Configure Native System Tray Menu on desktop platforms (Windows, macOS, Linux)
            #[cfg(desktop)]
            {
                let show_item =
                    MenuItem::with_id(app, "show", "Open RYZ Auth", true, None::<&str>)?;
                let copy_favorite_item = MenuItem::with_id(
                    app,
                    "copy_favorite",
                    "Copy Favorite Code",
                    true,
                    None::<&str>,
                )?;
                let lock_item = MenuItem::with_id(app, "lock", "Lock Vault", true, None::<&str>)?;
                let quit_item = MenuItem::with_id(app, "quit", "Exit", true, None::<&str>)?;

                let tray_menu = Menu::with_items(
                    app,
                    &[&show_item, &copy_favorite_item, &lock_item, &quit_item],
                )?;

                let _tray = TrayIconBuilder::new()
                    .icon(app.default_window_icon().unwrap().clone())
                    .tooltip("RYZ Authenticator")
                    .menu(&tray_menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "copy_favorite" => {
                            use tauri_plugin_clipboard_manager::ClipboardExt;
                            if let Some(state) = app.try_state::<SafeVaultState>() {
                                let code = {
                                    let Ok(mut vault) = state.lock() else { return };
                                    if !vault.is_unlocked {
                                        return;
                                    }
                                    let Ok(codes) = vault.compute_active_codes() else {
                                        return;
                                    };
                                    codes
                                        .iter()
                                        .find(|c| c.is_favorite)
                                        .or_else(|| codes.first())
                                        .map(|c| c.current_code.clone())
                                };
                                if let Some(code) = code {
                                    if app.clipboard().write_text(code.clone()).is_ok() {
                                        if let Ok(mut vault) = state.lock() {
                                            vault.note_copied_code(&code);
                                        }
                                    }
                                }
                            }
                        }
                        "lock" => {
                            lock_vault_internal(app);
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "quit" => {
                            if let Some(state) = app.try_state::<SafeVaultState>() {
                                commands::vault_commands::clear_tracked_clipboard(
                                    app,
                                    state.inner(),
                                );
                            }
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                if window.is_visible().unwrap_or(false) {
                                    let _ = window.hide();
                                } else {
                                    let _ = window.show();
                                    let _ = window.unminimize();
                                    let _ = window.set_focus();
                                }
                            }
                        }
                    })
                    .build(app)?;
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let close_to_tray = app
                    .try_state::<SafeVaultState>()
                    .and_then(|state| {
                        state
                            .lock()
                            .ok()
                            .map(|vault| vault.get_settings().close_to_tray)
                    })
                    .unwrap_or(true);
                if close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else if let Some(state) = app.try_state::<SafeVaultState>() {
                    commands::vault_commands::clear_tracked_clipboard(app, state.inner());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::check_vault_status,
            commands::get_sync_status,
            commands::sync_register,
            commands::sync_login,
            commands::sync_now,
            commands::change_master_password,
            commands::delete_sync_account,
            commands::try_auto_login,
            commands::logout_user,
            commands::unlock_with_windows_hello,
            commands::android_biometric_available,
            commands::unlock_with_android_biometric,
            commands::set_secure_screen,
            commands::check_for_updates,
            commands::install_update,
            commands::setup_master_password,
            commands::unlock_vault,
            commands::lock_vault,
            commands::reset_vault,
            commands::get_onboarding_seen,
            commands::set_onboarding_seen,
            commands::touch_activity,
            commands::note_copied_code,
            commands::get_active_codes,
            commands::add_account,
            commands::edit_account,
            commands::delete_account,
            commands::toggle_favorite,
            commands::toggle_copy_lock,
            commands::reorder_accounts,
            commands::get_account_history,
            commands::restore_account_history,
            commands::import_otpauth_uris,
            commands::export_recovery_sheet_dialog,
            commands::assign_account_group,
            commands::increment_hotp_counter,
            commands::get_vault_settings,
            commands::update_vault_settings,
            commands::export_encrypted_backup,
            commands::import_encrypted_backup,
            commands::export_vault_dialog,
            commands::import_vault_dialog,
            commands::verify_backup_dialog,
            commands::export_settings_dialog,
            commands::import_settings_dialog,
            commands::run_auto_backup,
            commands::pick_auto_backup_folder,
            commands::check_vault_integrity,
            commands::rename_group,
            commands::delete_group,
            commands::import_accounts_dialog,
            commands::export_portable_dialog,
            commands::import_google_migration_url,
            commands::clear_clipboard,
            commands::clear_clipboard_if_matches,
            commands::minimize_window,
            commands::toggle_maximize_window,
            commands::close_window,
            commands::drag_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
