<div align="center">

<img src="public/logo.png" alt="RYZ Authenticator - Open Source 2FA & TOTP App for Windows, macOS, Linux & Android" width="110" height="110" />

# RYZ Authenticator

**Open-Source, Zero-Knowledge 2FA & TOTP Authenticator for Windows, macOS, Linux & Android**

[![Latest Release](https://img.shields.io/github/v/release/riyazalsodie/RYZ-Authenticator?color=%2300FF88&label=Download&style=for-the-badge&logo=github)](https://github.com/riyazalsodie/RYZ-Authenticator/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-purple?style=for-the-badge)](LICENSE)

</div>

---

## What it is

RYZ Authenticator is a native Rust + Tauri 2 authenticator for Windows, macOS, Linux and Android.

### Security and vault
- **Local-first encrypted vault** - secrets are encrypted in Rust with XChaCha20-Poly1305 under an Argon2id-derived key (64 MB, 3 iterations, 4 lanes). The webview never receives stored secrets; it only gets current 6/8-digit codes.
- **OS-backed session protection** - Windows DPAPI + Windows Hello consent, macOS Keychain, Linux Secret Service (`secret-tool`), Android Keystore AES-GCM + BiometricPrompt.
- **Change Master Password** - verifies the current password, generates a fresh salt and re-encrypts every account. For sync-linked vaults it reconciles first, updates the sync account password (`PUT /auth/v1/user`), rekeys the local vault to the new email-derived key and pushes the re-encrypted blob.
- **Persistent unlock lockout** - exponential backoff after 5 failed attempts, enforced inside Rust (`ryz_lockout.json`), not just the UI.
- **Backend auto-lock** - Rust inactivity timer plus frontend auto-lock; clears tracked copied OTPs from clipboard on lock/exit.
- **Vault integrity check** - decrypts and validates every active account on demand.
- **Android FLAG_SECURE** - blocks screenshots and screen recording (on by default, toggle in Settings).
- **Account history/rollback** - bounded encrypted snapshot history per account with restore from Edit Account.

### Authenticator features
- **TOTP, HOTP and Steam** - RFC 6238 / RFC 4226 with SHA-1, SHA-256, SHA-512, 6 or 8 digits, configurable periods, plus proper 5-character Steam Guard codes. HOTP counters advance when a code is copied.
- **QR and migration import** - live camera scanner, multi-image QR batch upload, QR image/screenshot upload, manual Base32 entry, 37 service presets, Google Authenticator `otpauth-migration://` import, and JSON/CSV importers for Bitwarden, Aegis, 2FAS, Ente Auth, Raivo, generic JSON/CSV and otpauth URIs.
- **Export and recovery** - encrypted `.ryzbackup` exports, backup verification, automatic daily encrypted backups with rotation (`Keep 3/7/14`), portable plaintext JSON with `otpauth://` URIs, printable HTML recovery sheet, and preferences export/import. Plaintext exports require re-entering the master password.
- **Organization and ordering** - groups with rename/delete, search, favorites, multi-select bulk actions, and **pointer-based drag reorder** (mouse/pen/touch) with floating drag ghost, edge auto-scroll, insertion line for gaps and empty space, and View Transition animation.
- **Per-account copy lock** - block copying an account's code until unlocked from the card.
- **Clipboard protection** - auto-clears copied codes after a configurable timeout only if the clipboard still contains that code.
- **System tray** - Open, Copy Favorite Code, Lock Vault, Exit. Tray lock sends `vault-locked` immediately to the UI.

### Localization and UI
- **106 languages** with native labels and RTL support, including English, Русский, Deutsch, Français, Español, 简体中文, 繁體中文, 日本語, 한국어, العربية, हिन्दी, বাংলা and many more (Settings → Language).
- **Get Started tour** - one-time onboarding with full logo and spring enter/exit, step transitions, progress segments, logo float/glow, keyboard arrows/Escape and reduced-motion support.
- **Toast notifications** - fast 0.22s spring entrance, 0.2s exit, icon tile, accent line and animated auto-dismiss progress bar (3.4s).
- **Compact display mode** - scales the interface for dense layouts; sidebar active state stays correctly aligned.
- **Update Available screen** - real signed desktop updates show version, notes, progress and install action. The preview/demo button was removed.

## Platform security status

| Platform | Vault encryption | Persisted quick unlock / remember-me | Autostart |
| :--- | :--- | :--- | :--- |
| Windows | XChaCha20-Poly1305 + Argon2id | Windows Hello consent + DPAPI-wrapped key | Yes |
| macOS | XChaCha20-Poly1305 + Argon2id | macOS Keychain | No |
| Linux | XChaCha20-Poly1305 + Argon2id | Linux Secret Service via `secret-tool` | No |
| Android | XChaCha20-Poly1305 + Argon2id + Android Keystore | Android Keystore-encrypted remember-me + BiometricPrompt | No |

Vault and session files use owner-only permissions (`0600` files, `0700` directory) on Unix. Fonts are bundled locally; the app makes no third-party font or analytics requests.

## Encrypted sync

- **Local default**: loopback-only sync service at `http://127.0.0.1:8787` (`npm run sync:server` / `scripts/local-sync-server.mjs`). Data lives in `%LOCALAPPDATA%\RYZ Auth Sync\data.json` on Windows or `~/.local/share/ryz-auth-sync/data.json` on Linux.
- **Hosted / multi-device**: set `RYZ_SYNC_URL` and `RYZ_SYNC_ANON_KEY` via environment, compile time, or `sync_config.json` in the app data directory. Remote URLs must be HTTPS; plain HTTP is accepted only for loopback hosts.
- **Self-host preset**: `deploy/docker-compose.yml` runs the hardened Node sync server behind Caddy with automatic HTTPS. See [`deploy/.env.example`](deploy/.env.example).
- **Hardened server**: loopback/allow-listed Host checks, browser Origin rejection, no CORS wildcard, API-key protection, async scrypt, login/refresh/password-change rate limiting, expiring/pruned sessions, server-owned vault versions, corrupt-store preservation, account deletion and password change endpoints.
- **Client hardening**: hybrid logical clock conflict ordering with tombstone tie-breaks, serialized rotating refresh token refresh, transient network failures keep the remembered session, sync errors surfaced in Settings, and in-app **Delete Sync Account**.
- The sync server never receives the master password, vault key, or plaintext secrets.

## Build from source

Prerequisites: Node.js 22+, Rust stable, and platform build tools.

- **Windows**: Visual Studio C++ Build Tools + Windows SDK
- **Linux**: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
- **macOS**: Xcode Command Line Tools
- **Android**: Android SDK (platform `android-37.0`, build-tools `37.0.0`) + NDK `30.0.16248370`

```bash
npm install
npm run dev                # Vite dev server
npm run tauri dev          # full app with HMR (devUrl http://localhost:1420)
npm run tauri build        # native installers
npm run sync:server        # local sync backend on 127.0.0.1:8787

# Android
npx tauri android init
node scripts/android-patch.mjs     # applies native SecureStorePlugin + padded launcher icons
npx tauri android build --apk --target aarch64
```

`scripts/android-patch.mjs` reapplies tracked Android customizations from `src-tauri/android/` and `src-tauri/android/res/` after `tauri android init`:
- Native Kotlin plugin for Android Keystore AES-GCM, BiometricPrompt and FLAG_SECURE.
- Safe-zone padded adaptive/legacy launcher icons.
- Biometric dependency and `USE_BIOMETRIC` permission.

### Verification

```bash
npm run build
npm test
npm audit --audit-level=high
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo check --locked --release --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --release --manifest-path src-tauri/Cargo.toml
cargo test --release --locked --manifest-path src-tauri/Cargo.toml
```

Current test suite: 23 Rust tests and 9 Vitest tests (security utilities + translation completeness/placeholder validation across 106 languages).

## Using the app

1. Create or unlock the local vault with a master password (minimum 8 characters).
2. Add accounts manually, from a QR scan/upload (multi-select supported), via Google Authenticator migration QR, or JSON/CSV import in Settings.
3. Copy codes by tapping/clicking; lock individual cards against copying with the lock button.
4. Reorder cards by dragging the grip handle; drop on cards, between cards, or in empty space above/below the list.
5. Use Settings for:
   - Encrypted sync status, Sync Now, Delete Sync Account, Change Password.
   - Language (106 languages), compact mode, Android screenshot blocking, close-to-tray, autostart, auto-lock, clipboard timeout.
   - Software Updates (desktop).
   - Encrypted backup export/restore/verify, automatic daily backups, JSON/CSV import, preferences import/export, portable plaintext JSON export and printable recovery sheet.
   - Vault integrity check.

## Release signing & updates

- **Updater signing (free)**: Tauri updater keypair lives under `packaging/updater/`. `ryz-updater.key.pub` is embedded in `tauri.conf.json`; the private `ryz-updater.key` is gitignored. Add the private key contents as GitHub secret `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if set) so release builds generate a signed `latest.json` on GitHub Releases.
- **Windows Authenticode (free, self-signed)**: `scripts/sign-windows.ps1` creates a local self-signed code-signing certificate, exports the public cert to `packaging/windows/ryz-codesign.cer`, and signs the executable with SHA-256 + timestamp. Other PCs show an untrusted-publisher prompt until the certificate is trusted; public releases should use a trusted certificate or a free OSS signing service.
- **Auto-updater**: Settings → Software Updates checks the signed GitHub release `latest.json`, verifies it with the embedded public key, downloads and installs updates on desktop. On Android, updates are installed from the latest GitHub Releases APK.
- **Android release signing** requires repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

## Project docs

- [`PRIVACY.md`](PRIVACY.md) - data handling, OS keystore usage, retention and deletion.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) - module layout, data flow and platform security matrix.
- [`docs/SYNC_SETUP.md`](docs/SYNC_SETUP.md) - local, Docker/Caddy and hosted Supabase sync setup.
- [`docs/supabase_schema.sql`](docs/supabase_schema.sql) - reference schema for a hosted Supabase backend.

## License

MIT
