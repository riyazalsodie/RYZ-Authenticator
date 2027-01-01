# Changelog

All notable changes to **RYZ Authenticator** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.0] - 2027-01-01

Major security, sync, localization, import/export, and Android release.

### Added
- **Change Master Password** for local and sync-linked vaults (rekeys the vault,
  updates the sync credential, and re-encrypts sync storage).
- **Android native plugin (`SecureStorePlugin`):** Android Keystore AES-GCM
  remember-me persistence, `BiometricPrompt` unlock, and toggleable
  `FLAG_SECURE` screenshot/screen-recording blocking (enabled by default).
- Backup verification, on-demand vault integrity check, persistent unlock
  lockout (`ryz_lockout.json`), and bounded migration protobuf parser.
- Hardware anti-theft session binding across Windows DPAPI + `MachineGuid`,
  macOS Keychain, Linux Secret Service (`secret-tool`), and Android Keystore.
- **Sync server & client upgrades:** hardened self-hosted sync server
  (loopback/origin checks, API key auth, async scrypt, rate limiting, session
  expiry, server-owned vault versions, account deletion and password change
  endpoints), hybrid logical clock conflict ordering, rotating refresh tokens,
  in-app **Delete Sync Account**, and Docker + Caddy HTTPS preset under `deploy/`.
- **Import / export:** JSON & CSV importers for Bitwarden, Aegis, 2FAS, Ente
  Auth, Raivo, generic JSON/CSV, and `otpauth://` URIs; multi-QR batch upload;
  30+ service presets; Steam Guard 5-character codes; automatic daily encrypted
  backups with rotation (keep 3 / 7 / 14); portable JSON export; printable HTML
  recovery sheet; preferences export/import.
- **UX improvements:** pointer-based drag reorder (mouse, pen, touch) with
  floating drag ghost, edge auto-scroll, insertion line, and View Transition
  animation; redesigned toast notifications; compact display mode; onboarding
  tour; service preset picker; per-account history rollback; copy lock; group
  rename/delete; multi-select bulk actions.
- **Localization:** 106 languages with RTL support, localized Settings, Add
  Account, preset picker, and translated language search.
- **Build & release:** CI matrix (frontend, Rust on Ubuntu + Windows, Android
  compile, `cargo audit`), Tauri updater signing with `latest.json`, Windows
  self-signed code-signing script, bundled Geist fonts, and Dependabot.

### Security
- Tightened Content Security Policy (CSP) and removed external font requests.
- Enforced persistent exponential unlock backoff inside Rust vault storage.

## [1.2.0] - 2026-12-01

### Added
- **Encrypted account sync:** replaced raw database-URL flow with a sync
  account (`email + master password`) uploading a single XChaCha20-Poly1305
  encrypted vault blob to Supabase or a compatible backend.
- Client-side `Argon2id` vault key + `HKDF-SHA256` one-way sync credential.
- Supabase Row Level Security isolation, deletion tombstones, `updated_at`
  merge handling, and optimistic version conflict retries.
- Keyed verifier to reject wrong master passwords, atomic vault writes, and
  sync account mismatch blocking.
- New **Sync Account** sign-in / registration UI and Settings sync controls.
- Flathub and WinGet packaging manifests updated to `1.2.0`.

### Removed
- Removed the legacy direct PostgreSQL client and server-side `vault_key`
  storage.

## [1.1.0] - 2026-11-03

### Added
- **Offline local-first vault** enabled by default (no account required) with
  Windows Hello biometric/PIN unlock and hardware-bound session encryption.
- Optional in-app cloud database configuration with live connection testing and
  masked connection strings.
- Multi-platform live WebRTC camera QR scanner with lens switcher and native
  camera fallback (`capture="environment"`).
- Strict RFC 4648 Base32 validation with typo hints (`0`→`O`, `1`→`I`/`L`).
- Extended 6-second hold-to-delete safety guard and configurable 30-second
  clipboard auto-clear.

## [1.0.0] - 2026-11-01

### Added
- Initial multi-platform release for Windows, macOS, Linux, and Android built
  with Rust, Tauri 2.0, and React.
- Sub-millisecond RFC 6238 TOTP / RFC 4226 HOTP engine (`SHA-1`, `SHA-256`,
  `SHA-512`), `Argon2id` + `XChaCha20-Poly1305` encryption, and `zeroize`
  memory hygiene.
- Hardware anti-theft session isolation (Windows DPAPI + `MachineGuid`).
- Google Authenticator batch QR migration (`otpauth-migration://`).
- Group organization, sliding tab mechanics, and platform-adaptive window
  chrome.

[Unreleased]: https://github.com/riyazalsodie/RYZ-Authenticator/compare/v1.3.0...master
[1.3.0]: https://github.com/riyazalsodie/RYZ-Authenticator/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/riyazalsodie/RYZ-Authenticator/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/riyazalsodie/RYZ-Authenticator/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/riyazalsodie/RYZ-Authenticator/releases/tag/v1.0.0
