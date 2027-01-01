#[cfg(target_os = "android")]
use serde_json::{json, Value};
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager,
};

#[derive(Clone)]
pub struct SecureStoreHandle {
    #[cfg(target_os = "android")]
    handle: PluginHandle<tauri::Wry>,
}

#[cfg(target_os = "android")]
static HANDLE: std::sync::OnceLock<SecureStoreHandle> = std::sync::OnceLock::new();

#[cfg(target_os = "android")]
impl SecureStoreHandle {
    fn call(&self, command: &str, payload: Value) -> Result<Value, String> {
        self.handle
            .run_mobile_plugin::<Value>(command, payload)
            .map_err(|e| e.to_string())
    }

    pub fn encrypt(&self, alias: &str, value: &str) -> Result<(), String> {
        let _: Value = self.call("encryptSecret", json!({ "alias": alias, "value": value }))?;
        Ok(())
    }

    pub fn decrypt(&self, alias: &str) -> Result<String, String> {
        let value = self.call("decryptSecret", json!({ "alias": alias }))?;
        value
            .get("value")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| "Android Keystore returned no secret".to_string())
    }

    pub fn has_secret(&self, alias: &str) -> bool {
        self.call("hasSecret", json!({ "alias": alias }))
            .ok()
            .and_then(|v| v.get("exists").and_then(Value::as_bool))
            .unwrap_or(false)
    }

    pub fn clear(&self, alias: &str) {
        let _ = self.call("clearSecret", json!({ "alias": alias }));
    }

    pub fn biometric_available(&self) -> bool {
        self.call("isBiometricAvailable", json!({}))
            .ok()
            .and_then(|v| v.get("available").and_then(Value::as_bool))
            .unwrap_or(false)
    }

    pub fn authenticate(&self, title: &str, subtitle: &str) -> Result<(), String> {
        let value = self.call(
            "authenticate",
            json!({ "title": title, "subtitle": subtitle }),
        )?;
        if value
            .get("verified")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            Ok(())
        } else {
            Err("Biometric verification was not completed.".to_string())
        }
    }

    pub fn set_secure_flag(&self, enabled: bool) -> Result<(), String> {
        let _: Value = self.call("setSecureFlag", json!({ "enabled": enabled }))?;
        Ok(())
    }
}

pub fn init() -> TauriPlugin<tauri::Wry> {
    Builder::new("ryz-secure-store")
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle = _api.register_android_plugin("com.ryz.auth", "SecureStorePlugin")?;
                let store = SecureStoreHandle { handle };
                let _ = HANDLE.set(store.clone());
                app.manage(store);
            }
            #[cfg(not(target_os = "android"))]
            {
                app.manage(SecureStoreHandle {});
            }
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
fn handle() -> Result<&'static SecureStoreHandle, String> {
    HANDLE
        .get()
        .ok_or_else(|| "Android secure store plugin is not initialized.".to_string())
}

pub fn encrypt_secret(alias: &str, value: &str) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        handle()?.encrypt(alias, value)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (alias, value);
        Err("Android secure store is only available on Android.".to_string())
    }
}

pub fn decrypt_secret(alias: &str) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        handle()?.decrypt(alias)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = alias;
        Err("Android secure store is only available on Android.".to_string())
    }
}

pub fn has_secret(alias: &str) -> bool {
    #[cfg(target_os = "android")]
    {
        handle().map(|h| h.has_secret(alias)).unwrap_or(false)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = alias;
        false
    }
}

pub fn clear_secret(alias: &str) {
    #[cfg(target_os = "android")]
    {
        if let Ok(h) = handle() {
            h.clear(alias);
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = alias;
    }
}

pub fn biometric_available() -> bool {
    #[cfg(target_os = "android")]
    {
        handle().map(|h| h.biometric_available()).unwrap_or(false)
    }
    #[cfg(not(target_os = "android"))]
    {
        false
    }
}

pub fn authenticate(title: &str, subtitle: &str) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        handle()?.authenticate(title, subtitle)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (title, subtitle);
        Err("Biometric authentication is only available on Android.".to_string())
    }
}

pub fn set_secure_flag(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        handle()?.set_secure_flag(enabled)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = enabled;
        Ok(())
    }
}
