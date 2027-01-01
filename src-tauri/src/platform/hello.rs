//! Windows Hello user-consent verification for quick unlock.
//! Other platforms must use the master password until native keychain/biometric
//! integrations are implemented.

#[cfg(windows)]
use windows::core::HSTRING;
#[cfg(windows)]
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};

/// Prompts for Windows Hello (PIN, fingerprint, or face) and returns Ok only
/// when Windows reports the user as verified.
pub fn verify_windows_hello(message: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let availability = UserConsentVerifier::CheckAvailabilityAsync()
            .map_err(|e| format!("Windows Hello availability check failed: {}", e))?
            .get()
            .map_err(|e| format!("Windows Hello availability check failed: {}", e))?;

        if availability != UserConsentVerifierAvailability::Available {
            return Err(
                "Windows Hello is not set up for this user or is disabled by policy.".to_string(),
            );
        }

        let result = UserConsentVerifier::RequestVerificationAsync(&HSTRING::from(message))
            .map_err(|e| format!("Windows Hello prompt failed: {}", e))?
            .get()
            .map_err(|e| format!("Windows Hello verification failed: {}", e))?;

        if result == UserConsentVerificationResult::Verified {
            Ok(())
        } else {
            Err("Windows Hello verification was cancelled or did not succeed.".to_string())
        }
    }

    #[cfg(not(windows))]
    {
        let _ = message;
        Err(
            "Windows Hello is only available on Windows. Unlock with your master password."
                .to_string(),
        )
    }
}
