# RYZ Authenticator Privacy Policy

**Effective date:** December 31, 2026  
**Publisher:** R ! Y 4 Z ("we", "us", or "our")  
**Covered product:** RYZ Authenticator (the "App"), including its Windows, macOS, Linux, Android, and iOS builds.

This policy explains what information the App handles, why it is handled, where it goes, how long it is kept, and how it is deleted. RYZ Authenticator is local-first: the vault, its encryption keys, and the codes it generates stay on your device unless you choose to enable encrypted sync or contact us for support.

## 1. Summary

- The App has no analytics, telemetry, advertising, crash-reporting, or usage-tracking SDKs. We do not receive records of how you use the App.
- TOTP/HOTP secrets are stored locally in encrypted form. They are never sent to us or to the sync server in plaintext.
- Encrypted sync is optional. When enabled, the sync backend stores your account email, username, user ID, a password-equivalent derived authentication key, session tokens, and one encrypted vault blob. It cannot decrypt the blob or recover your master password.
- Hardware identifiers are read locally only to bind encrypted local session data to your device. They are not transmitted to us or to the sync backend.
- We do not sell personal information, and we do not share it for advertising or cross-context behavioral profiling.

## 2. TOTP Secrets and Vault Contents

When you add an account manually, scan a QR code, import a screenshot, or import a Google Authenticator migration QR, the App handles:

- **TOTP/HOTP secrets** (the shared seeds used to generate one-time codes).
- **Account metadata:** issuer, account label (for example an email address or username you enter), algorithm, digit count, period or counter, group, favorite flag, timestamps, and a random account identifier.
- **Vault settings:** auto-lock timeout, clipboard-clear timeout, tray behavior, and autostart preference.
- **Optional sync profile:** the email address, username, and user ID associated with your sync account, if you enable sync.

TOTP/HOTP secrets are encrypted locally with XChaCha20-Poly1305 under a 256-bit key derived from your master password with Argon2id (64 MB memory, 3 iterations, 4 lanes). The encrypted vault is stored on your device as `ryz_vault.bin` in the App's data directory (on Windows, `%APPDATA%\com.ryz.auth\ryz_vault.bin`). Secrets are decrypted only inside the native Rust process when you unlock the vault and when a code is generated. They are not written to logs and are not exposed to the webview after entry.

Camera frames, uploaded QR screenshots, and photos used by the QR scanner are processed locally on your device to decode the QR payload. They are not uploaded, stored by us, or shared with third parties. Clipboard contents are written only when you copy a code, and the App clears the clipboard after your configured timeout.

Offline backups (`.ryzbackup` files) are encrypted with XChaCha20-Poly1305 before being saved to a location you choose. You control where those files are stored and who can access them.

## 3. Account and Session Information

### Local-only use

If you use the App without encrypted sync, no account is created on our systems. Your master password is used locally for Argon2id key derivation and is not stored in plaintext. If you enable "Remember me" or Windows/local unlock, the App stores the unlock material in `secure_session.dat` in a hardware-bound, encrypted form (Windows DPAPI with device entropy; Argon2id-derived encryption with device entropy on other platforms). It is cleared when you sign out, disable remember-me, or reset the vault.

### Optional encrypted sync account

To use encrypted sync, you create an account with an email address, a username, and a master password. The App sends the following to the sync backend:

- Your **email address** and **username**.
- A **derived authentication key** used as the account password with the authentication service. It is derived from your master password with Argon2id and HKDF-SHA256 and is domain-separated from the vault encryption key. Your master password and vault encryption key are never sent.
- Your **Supabase user ID** and session tokens returned by the authentication service.

On your device, the App stores the sync profile (email, username, user ID) in the vault header. If you choose to stay signed in, the refresh token and profile are stored encrypted in `sync_session.dat` using the same hardware-bound protection described above. Access tokens are kept in memory while the App is unlocked. Signing out clears the stored sync session and revokes the session with the backend where reachable.

## 4. Hardware Identifiers and Device-Bound Protection

To make copied session files unusable on another device, the App reads device and user identifiers locally and combines them with SHA-256 into device entropy. Depending on the platform, these identifiers are:

- **Windows:** the `MachineGuid` value from `HKLM\SOFTWARE\Microsoft\Cryptography`, the computer name (`COMPUTERNAME`), the Windows username (`USERNAME`), and the Windows directory (`WINDIR`).
- **macOS:** system/window-server configuration data from `/Library/Preferences/com.apple.windowserver.plist`, the current user (`USER`), and the home directory path (`HOME`).
- **Linux:** the system machine ID from `/etc/machine-id` (or `/var/lib/dbus/machine-id` fallback) and the current user (`USER`).
- **Android and iOS:** the current user and home-directory environment values.

This entropy is used locally as additional entropy for Windows DPAPI (and as input to local key derivation on non-Windows platforms) to protect remembered unlock material and stored sync session tokens. It is not sent to us, included in the encrypted sync blob, or shared with the sync backend. On Windows, DPAPI protection is also tied to your Windows user profile. Changing or spoofing these identifiers can make locally saved sessions undecryptable; in that case the App discards them and asks you to unlock again.

## 5. Encrypted Sync

Encrypted sync is optional and is disabled unless you create or sign in to a sync account. The official backend is hosted by Supabase and reached over HTTPS at `https://jlcusozjtnyfhzmsxfxs.supabase.co`.

The App serializes the active account records, encrypts the complete payload locally with XChaCha20-Poly1305 using your vault key, and uploads only the resulting ciphertext. The sync server stores:

- Your authentication/account record (email, username, hashed authentication credential, user ID, and session metadata maintained by Supabase Auth).
- One row per user containing the encrypted vault blob, an optimistic-concurrency version number, and the last-updated timestamp.
- Ordinary network request metadata (such as IP address, user agent, and timestamps) generated when your device contacts the backend.

The server does not receive your master password, your vault encryption key, plaintext TOTP secrets, account issuers or labels, or the generated one-time codes. The server can see the ciphertext and its approximate size. Because the vault key is derived from your master password and email, losing your master password means the encrypted cloud blob cannot be recovered by us.

You may point the App at a different compatible sync endpoint using the `RYZ_SYNC_URL` and `RYZ_SYNC_ANON_KEY` environment variables or a `sync_config.json` file in the App data directory. If you use a self-hosted or third-party endpoint, the operator of that endpoint processes the data described in this section under its own privacy practices.

## 6. Retention and Deletion

| Data | Where it is stored | How long it is kept | How to delete it |
|---|---|---|---|
| Vault, TOTP secrets, account metadata, settings | Locally in `ryz_vault.bin` | Until you reset the vault, delete the App data directory, or uninstall the App | Use **Reset vault** in the App, or delete the App data files. Uninstalling may leave app data behind; remove `%APPDATA%\com.ryz.auth` and `%LOCALAPPDATA%\RYZ Authenticator` on Windows (or the equivalent directories on other platforms). |
| Remembered unlock material / stored sync session | Locally in `secure_session.dat` and `sync_session.dat` | Until you sign out, disable remember-me, reset the vault, or delete the files | Sign out, disable remember-me, reset the vault, or delete the files. |
| Sync account and encrypted vault blob | Supabase backend | Until you request deletion of the sync account or the backend deletes it | Signing out or resetting the local vault does **not** delete the cloud account or cloud blob. Contact us through [GitHub Issues](https://github.com/riyazalsodie/RYZ-Authenticator/issues) to request deletion of your sync account and cloud blob; do not include your master password, TOTP secrets, or session tokens. We will process verified requests within 30 days. |
| Backups you exported | Location you chose | Until you delete the backup file | Delete the `.ryzbackup` file. We do not have access to it. |

Deleting an individual account inside the App writes a deletion tombstone so that an offline device cannot resurrect it during the next sync. The tombstone removes the account from the active list, but the encrypted record remains in the vault and sync blob while the tombstone is needed for conflict-free merging. To remove all local data, reset the vault and delete any exported backups. To remove cloud data, request sync-account deletion as described above.

We may retain server logs and backup copies for a limited period where required for security, fraud prevention, or legal compliance, and then delete or anonymize them in the ordinary course.

## 7. Processors and Third-Party Services

We use the following service providers to operate the App and its optional sync feature. They process data on our behalf or as independent controllers for their own service operation:

- **Supabase Inc.** — authentication, PostgREST API, and database hosting for encrypted sync at `https://jlcusozjtnyfhzmsxfxs.supabase.co`. It processes the sync account data and encrypted blob described in Sections 3 and 5, plus ordinary request metadata. See the [Supabase Privacy Policy](https://supabase.com/privacy).
- **Google LLC (Google Fonts)** — the App's interface loads the Geist and Geist Mono font stylesheets from `fonts.googleapis.com` and `fonts.gstatic.com`. When those fonts load, Google receives ordinary web-request data such as your IP address, user agent, and request timestamp. The App does not send vault contents, account data, or identifiers to Google. See the [Google Privacy Policy](https://policies.google.com/privacy).
- **GitHub, Inc. (Microsoft)** — hosts the source repository, release downloads, issue tracker, and this policy. GitHub processes data when you visit the repository, download a release, or open a support request. See the [GitHub Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

If you configure a different sync endpoint, that endpoint's operator is an additional processor for your sync data. We do not sell personal information and do not disclose it to advertisers, data brokers, or analytics providers.

## 8. Security

The App uses modern cryptography and platform protections, including XChaCha20-Poly1305 authenticated encryption, Argon2id key derivation, HKDF domain separation, Windows DPAPI and device-bound session protection, TLS for sync traffic, and Supabase Row Level Security so an authenticated user can access only their own vault row. No method of storage or transmission is completely secure, so you should use a strong unique master password and protect access to your devices and backups.

## 9. Children's Privacy

The App is not directed to children under 13 (or the minimum age required in your jurisdiction). We do not knowingly collect personal information from children. If you believe a child has created a sync account, contact us through the support link below so we can delete it.

## 10. International Processing

The service providers listed above may process data in countries other than your own, including the United States. Where required, they rely on appropriate safeguards for cross-border transfers as described in their privacy policies.

## 11. Changes to This Policy

We may update this policy when the App's features or data practices change. The effective date at the top will be revised, and material changes will be published in this repository before they take effect. Continued use of the App after an update means you accept the revised policy.

## 12. Contact

Questions or requests about this policy or your data can be sent through the project's public issue tracker:

https://github.com/riyazalsodie/RYZ-Authenticator/issues

Please do not post your master password, TOTP secrets, backup files, or session tokens in a public issue.
