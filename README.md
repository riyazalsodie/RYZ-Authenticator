<div align="center">

<img src="public/logo.png" alt="RYZ Authenticator - Open Source 2FA & TOTP App for Windows, macOS, Linux & Android" width="110" height="110" />

# RYZ Authenticator

**Open-Source, Zero-Knowledge 2FA & TOTP Authenticator for Windows, macOS, Linux & Android**

[![Latest Release](https://img.shields.io/github/v/release/riyazalsodie/RYZ-Authenticator?color=%2300FF88&label=Download&style=for-the-badge&logo=github)](https://github.com/riyazalsodie/RYZ-Authenticator/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-purple?style=for-the-badge)](LICENSE)

</div>

---

## What it is

RYZ Authenticator is a native Rust + Tauri 2 desktop and Android authenticator:

- **Local-first encrypted vault** - secrets are encrypted in Rust with XChaCha20-Poly1305 under an Argon2id-derived key (64 MB, 3 iterations, 4 lanes). The webview never receives stored secrets; it only gets current 6/8-digit codes.
- **TOTP, HOTP and Steam** - RFC 6238 / RFC 4226 with SHA-1, SHA-256, SHA-512, 6 or 8 digits, configurable periods, plus proper 5-character Steam Guard codes. HOTP counters advance when a code is copied.
- **QR and migration import** - live camera scanner, multi-image QR batch upload, screenshot, manual Base32 entry, service presets, Google Authenticator `otpauth-migration://`, plus JSON/CSV importers for Bitwarden, Aegis, 2FAS, Ente Auth, Raivo and generic CSV. Portable JSON export with `otpauth://` URIs and printable recovery sheet are available behind master-password re-entry.
- **Organization** - groups, rename/delete group, search, favorites, drag-to-reorder, multi-select with bulk group/favorite/delete.
- **Safety controls** - change master password (rekeys local vault; for sync-linked vaults also updates the sync account password and re-encrypts/pushes the synced blob), per-account copy lock, account version history with rollback, persistent unlock lockout, vault integrity check.
- **Localization** - 106 languages including English, ???????, Deutsch, Fran?ais, Espa?ol, ????, ????, ???, ???, ???????, ?????? and many more (Settings ? Language, RTL languages supported); compact display mode.
- **Printable recovery sheet** - optional printable HTML table of account setup keys behind master-password verification.
- **Clipboard protection** - auto-clears copied codes after a configurable timeout only if the clipboard still contains that code; lock/exit clears a still-copied OTP.
- **Auto-lock and tray** - frontend inactivity lock plus backend Rust auto-lock enforcement, system tray lock/show/copy favorite/exit. Tray lock is pushed to the UI immediately.
- **Encrypted backups** - XChaCha20-Poly1305 `.ryzbackup` exports, backup verification, automatic daily encrypted backups with rotation, and preferences import/export.
- **Optional encrypted sync** - client-encrypts the account array and syncs the ciphertext through a Supabase-compatible backend with hybrid logical clock conflict ordering, serialized token refresh, sync error status, in-app Delete Sync Account, and a Docker + Caddy HTTPS self-host preset under `deploy/`. See [`docs/SYNC_SETUP.md`](docs/SYNC_SETUP.md).

## Platform security status

| Platform | Vault encryption | Persisted quick unlock / remember-me | Autostart |
| :--- | :--- | :--- | :--- |
| Windows | XChaCha20-Poly1305 + Argon2id | Windows Hello consent + DPAPI-wrapped key | Yes |
| macOS | XChaCha20-Poly1305 + Argon2id | macOS Keychain (remember-me) | No |
| Linux | XChaCha20-Poly1305 + Argon2id | Linux Secret Service via `secret-tool` when installed | No |
| Android | XChaCha20-Poly1305 + Argon2id + Android Keystore | Android Keystore-encrypted remember-me + BiometricPrompt quick unlock; FLAG_SECURE screenshot blocking (on by default) | No |

Vault and session files are written with owner-only permissions (`0600` files, `0700` directory) on Unix. Unlock lockout with exponential backoff is persisted and enforced in Rust. Fonts are bundled locally; the app makes no third-party font or analytics requests.

## Encrypted sync

- Default build: loopback-only local sync service at `http://127.0.0.1:8787` (`scripts/local-sync-server.mjs`, started with `npm run sync:server`). It stores only scrypt password hashes, SHA-256 token hashes, and the encrypted vault blob in `%LOCALAPPDATA%\RYZ Auth Sync\data.json` (Windows) or `~/.local/share/ryz-auth-sync/data.json` (Linux).
- Hosted / multi-device: set `RYZ_SYNC_URL` + `RYZ_SYNC_ANON_KEY` (environment, compile time, or `sync_config.json`). Remote URLs must be HTTPS.
- The sync server never receives the master password, vault key, or plaintext secrets.

## Build from source

Prerequisites: Node.js 22+, Rust stable, and platform build tools.

- Windows: Visual Studio C++ Build Tools + Windows SDK
- Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
- macOS: Xcode Command Line Tools
- Android: Android SDK + NDK (the repo targets x86_64/ARM via Tauri CLI)

```bash
npm install
npm run dev                # Vite dev server
npm run tauri dev          # full app with HMR (uses devUrl localhost:1420)
npm run tauri build        # native installers
node scripts/android-patch.mjs     # apply icons + native Keystore/Biometric plugin after tauri android init
npm run tauri android build --apk   # Android APK
npm run sync:server        # local sync backend on 127.0.0.1:8787
```

Verification commands:

```bash
npm run build
cargo check --release --manifest-path src-tauri/Cargo.toml
cargo clippy --release --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

## Changing the master password

Settings ? Account & Encrypted Sync ? **Change Password**. Current password is verified, a fresh salt is generated, and every account is re-encrypted with the new Argon2id-derived key. If the vault is linked and signed in to sync, the app first reconciles with the server, updates the sync auth password (`PUT /auth/v1/user`), rekeys the local vault to the new email-derived sync key, and pushes the re-encrypted blob. Old `.ryzbackup` files still require the old password unless you create new backups.

## Release signing & updates

- **Updater signing (free):** Tauri updater keypair is generated under `packaging/updater/` (`ryz-updater.key.pub` is embedded in `tauri.conf.json`; the private `ryz-updater.key` is gitignored). Add the private key contents as GitHub secret `TAURI_SIGNING_PRIVATE_KEY` (leave password empty or set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) so release builds produce a signed `latest.json` for GitHub Releases.
- **Windows Authenticode (free, self-signed):** `scripts/sign-windows.ps1` creates a local self-signed code-signing certificate, exports the public cert to `packaging/windows/ryz-codesign.cer`, and signs the built exe with SHA-256 + timestamp. Self-signed signatures show an untrusted-publisher prompt on other PCs until the certificate is trusted; for public distribution use a trusted certificate or an OSS signing service.
- **Auto-updater:** Settings ? Software Updates checks the signed GitHub release `latest.json`, verifies it with the embedded public key, downloads and installs updates on desktop.

## Project docs

- [`PRIVACY.md`](PRIVACY.md) - data handling, retention, and deletion.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) - actual module layout, data flow, and platform limits.
- [`docs/SYNC_SETUP.md`](docs/SYNC_SETUP.md) - local and hosted sync configuration.
- [`docs/supabase_schema.sql`](docs/supabase_schema.sql) - reference schema for a hosted Supabase backend.

## License

MIT
