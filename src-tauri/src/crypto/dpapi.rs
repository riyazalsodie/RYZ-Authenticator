use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use zeroize::Zeroize;

#[cfg(windows)]
use windows::core::PCWSTR;
#[cfg(windows)]
use windows::Win32::Foundation::{LocalFree, HLOCAL};
#[cfg(windows)]
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};
#[cfg(windows)]
use windows::Win32::System::Registry::{RegGetValueA, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};

use zeroize::Zeroizing;

#[derive(Serialize, Deserialize, Zeroize)]
#[zeroize(drop)]
pub struct RememberedSession {
    pub identifier: String,
    pub password: String,
    pub created_at: i64,
}

/// Generates machine-bound hardware entropy combining system identifiers
/// so the encrypted session cannot be decrypted on another machine.
#[cfg(windows)]
fn get_device_entropy() -> Vec<u8> {
    let mut hasher = Sha256::new();
    hasher.update(b"RYZ_AUTH_HARDWARE_ENTROPY_V2_ANTI_STEAL");

    #[cfg(windows)]
    {
        // Read MachineGuid from Windows registry
        let mut buf = [0u8; 128];
        let mut len = buf.len() as u32;
        unsafe {
            let subkey = windows::core::s!(r"SOFTWARE\Microsoft\Cryptography");
            let val_name = windows::core::s!("MachineGuid");
            let res = RegGetValueA(
                HKEY_LOCAL_MACHINE,
                subkey,
                val_name,
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr() as *mut _),
                Some(&mut len),
            );
            if res.is_ok() && len > 0 {
                hasher.update(&buf[..len as usize]);
            }
        }
        if let Ok(cname) = std::env::var("COMPUTERNAME") {
            hasher.update(cname.as_bytes());
        }
        if let Ok(uname) = std::env::var("USERNAME") {
            hasher.update(uname.as_bytes());
        }
        if let Ok(windir) = std::env::var("WINDIR") {
            hasher.update(windir.as_bytes());
        }
    }

    #[cfg(target_os = "macos")]
    {
        // On macOS: Query IOPlatformUUID or machine hostname
        if let Ok(content) =
            std::fs::read_to_string("/Library/Preferences/com.apple.windowserver.plist")
        {
            hasher.update(content.as_bytes());
        }
        if let Ok(user) = std::env::var("USER") {
            hasher.update(user.as_bytes());
        }
        if let Ok(home) = std::env::var("HOME") {
            hasher.update(home.as_bytes());
        }
    }

    #[cfg(target_os = "linux")]
    {
        // On Linux: Query system machine-id
        if let Ok(mid) = std::fs::read_to_string("/etc/machine-id") {
            hasher.update(mid.trim().as_bytes());
        } else if let Ok(mid) = std::fs::read_to_string("/var/lib/dbus/machine-id") {
            hasher.update(mid.trim().as_bytes());
        }
        if let Ok(user) = std::env::var("USER") {
            hasher.update(user.as_bytes());
        }
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        if let Ok(user) = std::env::var("USER") {
            hasher.update(user.as_bytes());
        }
        if let Ok(home) = std::env::var("HOME") {
            hasher.update(home.as_bytes());
        }
    }

    hasher.finalize().to_vec()
}

/// Encrypts data using Windows Data Protection API (DPAPI) on Windows,
/// or hardware-entropy derived XChaCha20-Poly1305 on macOS / Linux / Mobile.
#[cfg(windows)]
pub fn protect_bytes(data: &[u8]) -> Result<Vec<u8>, String> {
    let entropy = get_device_entropy();

    let data_in = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };

    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };

    let mut data_out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let desc: Vec<u16> = "RYZ_AUTH_SECURE_SESSION\0".encode_utf16().collect();

    unsafe {
        let res = CryptProtectData(
            &data_in,
            PCWSTR::from_raw(desc.as_ptr()),
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut data_out,
        );

        if res.is_err() {
            return Err("DPAPI hardware protection failed".to_string());
        }

        let slice = std::slice::from_raw_parts(data_out.pbData, data_out.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(HLOCAL(data_out.pbData as _));
        Ok(result)
    }
}

/// Non-Windows platforms have no OS-backed secret store wired up. Refuse to
/// persist secrets rather than encrypting them with public device identifiers.
#[cfg(not(windows))]
pub fn protect_bytes(_data: &[u8]) -> Result<Vec<u8>, String> {
    Err(
        "OS-backed session protection is not available on this platform. Secrets are not persisted."
            .to_string(),
    )
}

/// Decrypts data using Windows Data Protection API (DPAPI) on Windows,
/// or hardware-entropy derived XChaCha20-Poly1305 on macOS / Linux / Mobile.
#[cfg(windows)]
pub fn unprotect_bytes(encrypted: &[u8]) -> Result<Vec<u8>, String> {
    let entropy = get_device_entropy();

    let data_in = CRYPT_INTEGER_BLOB {
        cbData: encrypted.len() as u32,
        pbData: encrypted.as_ptr() as *mut u8,
    };

    let entropy_blob = CRYPT_INTEGER_BLOB {
        cbData: entropy.len() as u32,
        pbData: entropy.as_ptr() as *mut u8,
    };

    let mut data_out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    unsafe {
        let res = CryptUnprotectData(
            &data_in,
            None,
            Some(&entropy_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut data_out,
        );

        if res.is_err() {
            return Err("DPAPI decryption failed: session invalid, expired, or attempted replay from another machine".to_string());
        }

        let slice = std::slice::from_raw_parts(data_out.pbData, data_out.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(HLOCAL(data_out.pbData as _));
        Ok(result)
    }
}

#[cfg(not(windows))]
pub fn unprotect_bytes(_encrypted: &[u8]) -> Result<Vec<u8>, String> {
    Err(
        "OS-backed session protection is not available on this platform. Secrets are not persisted."
            .to_string(),
    )
}

/// Returns the Windows path used for DPAPI-protected session files.
#[cfg(windows)]
fn get_session_file_path() -> Result<PathBuf, String> {
    let local_app_data = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("APPDATA"))
        .map_err(|_| "Could not determine LOCALAPPDATA directory".to_string())?;

    let mut dir = PathBuf::from(local_app_data);
    dir.push("RYZ Authenticator");
    if !dir.exists() {
        let _ = fs::create_dir_all(&dir);
    }
    dir.push("secure_session.dat");
    Ok(dir)
}

#[cfg(windows)]
fn write_private(path: &std::path::Path, data: &[u8]) -> Result<(), String> {
    fs::write(path, data).map_err(|e| format!("Failed to write secure file: {}", e))
}

#[cfg(windows)]
fn save_named(name: &str, data: &[u8]) -> Result<(), String> {
    let base_path = get_session_file_path()?;
    let dir = base_path
        .parent()
        .ok_or_else(|| "Invalid storage path".to_string())?;
    let target = if name == "local_vault" {
        base_path
    } else {
        dir.join(format!("{}.dat", name))
    };
    let protected = Zeroizing::new(protect_bytes(data)?);
    write_private(&target, &protected)
}

#[cfg(windows)]
fn load_named(name: &str) -> Option<Vec<u8>> {
    let base_path = get_session_file_path().ok()?;
    let dir = base_path.parent()?;
    let target = if name == "local_vault" {
        base_path
    } else {
        dir.join(format!("{}.dat", name))
    };
    if !target.exists() {
        return None;
    }
    let encrypted = fs::read(&target).ok()?;
    match unprotect_bytes(&encrypted) {
        Ok(data) => Some(data),
        Err(_) => {
            // Tampered or copied from another machine: remove the unusable file.
            let _ = fs::remove_file(&target);
            None
        }
    }
}

#[cfg(windows)]
fn clear_named(name: &str) {
    if let Ok(base_path) = get_session_file_path() {
        let target = if name == "local_vault" {
            base_path
        } else {
            match base_path.parent() {
                Some(dir) => dir.join(format!("{}.dat", name)),
                None => return,
            }
        };
        if target.exists() {
            if let Ok(meta) = fs::metadata(&target) {
                let zeroes = vec![0u8; meta.len() as usize];
                let _ = fs::write(&target, zeroes);
            }
            let _ = fs::remove_file(&target);
        }
    }
}

/// macOS Keychain / Linux Secret Service backed persistence (base64 encoded).
#[cfg(target_os = "macos")]
fn keychain_save(account: &str, data: &[u8]) -> Result<(), String> {
    use std::process::Command;
    let encoded = data_encoding::BASE64.encode(data);
    let status = Command::new("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-a",
            account,
            "-s",
            "com.ryz.auth",
            "-w",
            &encoded,
        ])
        .status()
        .map_err(|e| format!("macOS Keychain is unavailable: {}", e))?;
    if status.success() {
        Ok(())
    } else {
        Err("macOS Keychain refused to store the secret.".to_string())
    }
}

#[cfg(target_os = "macos")]
fn keychain_load(account: &str) -> Option<Vec<u8>> {
    use std::process::Command;
    let output = Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-a",
            account,
            "-s",
            "com.ryz.auth",
            "-w",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let encoded = String::from_utf8(output.stdout).ok()?;
    data_encoding::BASE64.decode(encoded.trim().as_bytes()).ok()
}

#[cfg(target_os = "macos")]
fn keychain_clear(account: &str) {
    use std::process::Command;
    let _ = Command::new("/usr/bin/security")
        .args([
            "delete-generic-password",
            "-a",
            account,
            "-s",
            "com.ryz.auth",
        ])
        .output();
}

#[cfg(target_os = "linux")]
fn keychain_save(account: &str, data: &[u8]) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let encoded = data_encoding::BASE64.encode(data);
    let mut child = Command::new("secret-tool")
        .args([
            "store",
            "--label=RYZ Auth",
            "application",
            "ryz-auth",
            "account",
            account,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| {
            "Linux Secret Service is unavailable (install libsecret-tools / secret-tool)."
                .to_string()
        })?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(encoded.as_bytes())
            .map_err(|e| format!("Failed to pass secret to Secret Service: {}", e))?;
    }
    let status = child
        .wait()
        .map_err(|e| format!("Secret Service operation failed: {}", e))?;
    if status.success() {
        Ok(())
    } else {
        Err("Secret Service refused to store the secret.".to_string())
    }
}

#[cfg(target_os = "linux")]
fn keychain_load(account: &str) -> Option<Vec<u8>> {
    use std::process::Command;
    let output = Command::new("secret-tool")
        .args(["lookup", "application", "ryz-auth", "account", account])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let encoded = String::from_utf8(output.stdout).ok()?;
    data_encoding::BASE64.decode(encoded.trim().as_bytes()).ok()
}

#[cfg(target_os = "linux")]
fn keychain_clear(account: &str) {
    use std::process::Command;
    let _ = Command::new("secret-tool")
        .args(["clear", "application", "ryz-auth", "account", account])
        .output();
}

#[cfg(target_os = "android")]
fn keychain_save(account: &str, data: &[u8]) -> Result<(), String> {
    let encoded = data_encoding::BASE64.encode(data);
    crate::secure_store::encrypt_secret(account, &encoded)
}

#[cfg(target_os = "android")]
fn keychain_load(account: &str) -> Option<Vec<u8>> {
    let encoded = crate::secure_store::decrypt_secret(account).ok()?;
    data_encoding::BASE64.decode(encoded.trim().as_bytes()).ok()
}

#[cfg(target_os = "android")]
fn keychain_clear(account: &str) {
    crate::secure_store::clear_secret(account);
}

#[cfg(not(any(
    windows,
    target_os = "macos",
    target_os = "linux",
    target_os = "android"
)))]
fn keychain_save(_account: &str, _data: &[u8]) -> Result<(), String> {
    Err(
        "OS keychain persistence is not available on this platform. Secrets are not persisted."
            .to_string(),
    )
}

#[cfg(not(any(
    windows,
    target_os = "macos",
    target_os = "linux",
    target_os = "android"
)))]
fn keychain_load(_account: &str) -> Option<Vec<u8>> {
    None
}

#[cfg(not(any(
    windows,
    target_os = "macos",
    target_os = "linux",
    target_os = "android"
)))]
fn keychain_clear(_account: &str) {}

#[cfg(not(windows))]
fn save_named(name: &str, data: &[u8]) -> Result<(), String> {
    keychain_save(name, data)
}

#[cfg(not(windows))]
fn load_named(name: &str) -> Option<Vec<u8>> {
    keychain_load(name)
}

#[cfg(not(windows))]
fn clear_named(name: &str) {
    keychain_clear(name);
}

/// Saves the remembered session using the OS credential store.
pub fn save_remembered_session(identifier: &str, password: &str) -> Result<(), String> {
    let session = RememberedSession {
        identifier: identifier.to_string(),
        password: password.to_string(),
        created_at: chrono::Utc::now().timestamp(),
    };

    let json_bytes = Zeroizing::new(
        serde_json::to_vec(&session).map_err(|e| format!("Failed to serialize session: {}", e))?,
    );
    save_named("local_vault", &json_bytes)
}

/// Loads and decrypts the remembered session if it exists.
pub fn load_remembered_session() -> Result<Option<RememberedSession>, String> {
    let Some(bytes) = load_named("local_vault") else {
        return Ok(None);
    };
    let decrypted = Zeroizing::new(bytes);
    let session: RememberedSession = match serde_json::from_slice(&decrypted) {
        Ok(s) => s,
        Err(_) => {
            clear_named("local_vault");
            return Ok(None);
        }
    };
    Ok(Some(session))
}

/// Clears the remembered session on logout, remember-me off, or vault reset.
pub fn clear_remembered_session() {
    clear_named("local_vault");
}

/// Securely persists arbitrary configuration (for example a sync session refresh token)
/// using the OS credential store.
pub fn save_encrypted_config(name: &str, data: &[u8]) -> Result<(), String> {
    save_named(name, data)
}

/// Loads and decrypts previously saved configuration.
pub fn load_encrypted_config(name: &str) -> Option<Vec<u8>> {
    load_named(name)
}

/// Securely removes previously saved configuration.
pub fn clear_encrypted_config(name: &str) {
    clear_named(name);
}
