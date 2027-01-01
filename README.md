<div align="center">

<img src="public/logo.png" alt="RYZ Authenticator — Open Source 2FA & TOTP App for Windows, macOS, Linux, Android & iOS" width="110" height="110" />

# RYZ Authenticator

<p align="center">
  <img src="docs/social-preview.png" alt="RYZ Authenticator Hero Banner — 100% Rust & Tauri v2 2FA / TOTP Authenticator" width="100%" style="border-radius: 12px; margin: 16px 0;" />
</p>

**Open-Source, Zero-Knowledge 2FA & TOTP Authenticator for Windows, macOS, Linux, Android & iOS**  
*The lightweight, native Rust alternative to Authy Desktop, Google Authenticator, and 2FAS.*

[![Latest Release](https://img.shields.io/github/v/release/riyazalsodie/RYZ-Authenticator?color=%2300FF88&label=Download&style=for-the-badge&logo=github)](https://github.com/riyazalsodie/RYZ-Authenticator/releases)
[![Website](https://img.shields.io/badge/Website-auth.riyazz.dev-00FF88?style=for-the-badge&logo=googlechrome&logoColor=black)](https://auth.riyazz.dev)
[![GitHub Stars](https://img.shields.io/github/stars/riyazalsodie/RYZ-Authenticator?color=%2300FF88&style=for-the-badge&logo=github)](https://github.com/riyazalsodie/RYZ-Authenticator/stargazers)
[![Downloads](https://img.shields.io/github/downloads/riyazalsodie/RYZ-Authenticator/total?color=%2300FF88&style=for-the-badge)](https://github.com/riyazalsodie/RYZ-Authenticator/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-purple?style=for-the-badge)](LICENSE)

[![Rust](https://img.shields.io/badge/Rust-1.80%2B-orange?style=flat-square&logo=rust)](https://www.rust-lang.org/)
[![Tauri 2.0](https://img.shields.io/badge/Tauri-2.0-24C8DB?style=flat-square&logo=tauri)](https://v2.tauri.app/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android%20%7C%20iOS-00FF88?style=flat-square)]()
[![CI](https://img.shields.io/github/actions/workflow/status/riyazalsodie/RYZ-Authenticator/ci.yml?branch=master&style=flat-square&label=CI&logo=github)](https://github.com/riyazalsodie/RYZ-Authenticator/actions/workflows/ci.yml)
[![106 Languages](https://img.shields.io/badge/i18n-106%20Languages%20%2B%20RTL-00FF88?style=flat-square&logo=googletranslate&logoColor=white)](#-quick-start--user-guide)

[**🌐 Official Website (auth.riyazz.dev)**](https://auth.riyazz.dev) • [**⬇ Download Latest Release**](https://github.com/riyazalsodie/RYZ-Authenticator/releases) • [**Why RYZ Auth?**](#-why-ryz-authenticator) • [**Comparison Table**](#-authenticator-comparison) • [**User Guide**](#-quick-start--user-guide) • [**Security & Performance**](#-security--engine-optimizations) • [**Build from Source**](#-building-from-source)

</div>

---

## ⚡ Why RYZ Authenticator?

Since **Twilio discontinued the Authy Desktop app**, millions of users and developers have been left without a clean, native desktop and mobile Two-Factor Authentication (2FA) app. Most alternatives either trap your TOTP seeds on a single phone, force you into heavy 300 MB Electron browsers, or lock your tokens inside proprietary cloud accounts.

**RYZ Authenticator** solves this with a native **Rust + Tauri 2.0** core:
- **Ultra-Lightweight:** Uses **~25–35 MB RAM** on desktop (`0.0%` idle CPU) and launches cold in **<400ms**.
- **True Cross-Platform:** Native builds for **Windows 10/11**, **macOS (Apple Silicon & Intel)**, **Linux**, **Android**, and **iOS**.
- **Zero-Knowledge Encryption:** Every secret is encrypted locally using **XChaCha20-Poly1305** and **Argon2id** (`m=64MB, t=3, p=4`). Stored seeds are never returned to the WebView; during account entry the Base32 seed is passed once to Rust and encrypted immediately. Sync uploads only ciphertext.
- **Hardware Anti-Theft Binding:** Sessions are cryptographically bound to your hardware (**Windows DPAPI + Motherboard `MachineGuid`**, **macOS Keychain**, **Linux Secret Service**, **Android Keystore**). Stolen vault files cannot be decrypted on another machine.
- **Privacy-First Mobile:** Android Keystore AES-GCM remember-me, **BiometricPrompt** unlock, and **`FLAG_SECURE`** screenshot/screen-recording protection (on by default, toggleable in Settings).
- **106-Language UI with RTL:** Fully localized interface in **106 languages** including Русский, Deutsch, Français, Español, 简体中文, 繁體中文, 日本語, 한국어, العربية, हिन्दी, বাংলা and more.

---

## 🆕 What's New in 1.3.0

- **Security hardening:** Change Master Password (local + sync-linked vaults, updates sync password and re-encrypts), Android native Keystore/BiometricPrompt/`FLAG_SECURE` plugin, backup verification, vault integrity check, persistent unlock lockout, bounded migration protobuf parser.
- **Sync upgrades:** Hardened local sync server (loopback/origin checks, API key auth, async scrypt, rate limiting, session expiry, server-owned vault versions, account deletion & password change endpoints), hybrid logical clock conflict ordering, serialized rotating refresh tokens, in-app Delete Sync Account, Docker + Caddy HTTPS self-host preset.
- **Import / export:** JSON & CSV importers (Bitwarden, Aegis, 2FAS, Ente Auth, Raivo, generic JSON/CSV and `otpauth://` URIs), multi-QR batch upload, automatic daily encrypted backups with rotation (keep 3/7/14), portable JSON export, printable HTML recovery sheet, preferences export/import.
- **UX upgrades:** Pointer-based drag reorder (mouse, pen, touch) with floating drag ghost, edge auto-scroll, gap/empty-space insertion line and View Transition animation; redesigned fast toast notifications; compact display mode; polished Get Started onboarding; service preset picker; account history rollback; per-account copy lock; group rename/delete; multi-select actions.
- **Localization:** 106 languages with RTL, complete Settings/Add Account/preset picker coverage, translated language search.
- **Build & release:** Tauri updater config + minisign keypair, Windows self-signed code-signing script, CI matrix (frontend, Rust on Ubuntu + Windows, Android compile, cargo audit), release workflow, Dependabot, bundled Geist fonts, fixed CSP.

---

## 📊 Authenticator Comparison

| Feature | **RYZ Authenticator** | Google Authenticator | Authy | Microsoft Authenticator | 2FAS | Ente Auth |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Native Desktop App (Win / Mac / Linux)** | ✅ **Native Rust** | ❌ No | ❌ Discontinued | ❌ No | ❌ Browser Ext Only | ⚠️ Electron |
| **Mobile App (Android & iOS)** | ✅ **Yes** | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **Desktop RAM Usage** | **~25–35 MB** | N/A | ~280 MB (EOL) | N/A | N/A | ~220 MB |
| **Zero-Knowledge E2EE Cloud Sync** | ✅ **XChaCha20-Poly1305** | ❌ Tied to Google | ⚠️ Closed-Source | ❌ Tied to Microsoft | ✅ Drive / iCloud | ✅ Yes |
| **Offline Encrypted File Backups** | ✅ **`.ryzbackup` File** | ❌ QR Export Only | ❌ No Local Export | ❌ No Local Export | ✅ Yes | ✅ Yes |
| **Live Camera + Screenshot QR Scan** | ✅ **Webcam, Phone & File** | ⚠️ Phone Camera Only | ⚠️ Phone Camera Only | ⚠️ Phone Camera Only | ⚠️ Phone Camera Only | ⚠️ Phone / File |
| **Google Authenticator Batch Import** | ✅ **`otpauth-migration://`** | ✅ Export Only | ❌ No | ❌ No | ✅ Yes | ✅ Yes |
| **Auto-Clear System Clipboard** | ✅ **Configurable (10s–60s)** | ❌ No | ❌ No | ❌ No | ⚠️ Mobile OS Only | ✅ Yes |
| **Hardware Anti-Theft Session Lock** | ✅ **DPAPI + MachineGuid** | ❌ No | ❌ No | ❌ No | ❌ No | ❌ No |
| **JSON / CSV Migration Import** | ✅ **Bitwarden, Aegis, 2FAS, Ente, Raivo, Generic** | ❌ No | ❌ No | ⚠️ Limited | ✅ Yes | ✅ Yes |
| **Steam Guard 5-Char Codes** | ✅ **Native** | ❌ No | ✅ Yes | ❌ No | ❌ No | ✅ Yes |
| **Backup Verify + Auto-Backup Rotation** | ✅ **Daily, Keep 3/7/14** | ❌ No | ❌ No | ❌ No | ⚠️ Manual | ✅ Yes |
| **Drag Reorder + Account History Rollback** | ✅ **Yes** | ❌ No | ⚠️ Limited | ❌ No | ⚠️ Limited | ⚠️ Limited |
| **106 Languages + RTL Support** | ✅ **106** | ⚠️ Limited | ⚠️ Limited | ⚠️ Limited | ⚠️ Limited | ⚠️ Limited |
| **Android Screenshot Blocking (`FLAG_SECURE`)** | ✅ **Yes** | ❌ No | ❌ No | ⚠️ Limited | ❌ No | ❌ No |
| **Change Master Password (Local + Sync)** | ✅ **Yes** | ❌ No | ❌ No | ❌ No | ❌ No | ❌ No |
| **100% Open Source (MIT)** | ✅ **Yes** | ❌ Proprietary | ❌ Proprietary | ❌ Proprietary | ✅ Yes | ✅ Yes |

---

## 🧭 Quick Start & User Guide

### 1. Adding 2FA Accounts
Click **+ Add Account** in the header:
- **Live Camera QR Scanner (Phone, iOS, Windows, Webcam):** Open the **Scan QR / Image** tab and click **Open Camera Scanner**. Scan any TOTP QR code live using your phone camera or desktop webcam, and switch between front/rear lenses or multiple webcams with one tap.
- **Upload QR Screenshot or Take Photo:** Upload any QR screenshot from your PC/phone gallery or click **Take QR Photo with System Camera**. Multi-select is supported for batch QR import.
- **1-Step Google Authenticator Migration:** Export your accounts from Google Authenticator as a single QR code, scan or upload it into RYZ Auth, and all accounts are decoded and imported automatically (`otpauth-migration://offline?data=...`).
- **JSON / CSV Importers:** Import from **Bitwarden, Aegis, 2FAS, Ente Auth, Raivo**, generic JSON/CSV formats, or packs of `otpauth://` URIs.
- **Manual Base32 Entry & 37 Service Presets:** Paste your RFC 4648 Base32 secret key or `otpauth://` URI. Includes live Base32 validation, typo detection (`0` vs `O`, `1` vs `I`), configurable algorithms (`SHA-1`, `SHA-256`, `SHA-512`), `6` or `8` digits, `30s` or `60s` periods, **Steam 5-character codes**, and **37 built-in service presets** with brand icons (Rockstar Games, GitHub, Google, Steam, Discord, Binance, AWS, Cloudflare, Microsoft, Telegram, and more).
- **Multi-QR Batch Upload:** Drop in several QR screenshots at once; every TOTP and Google Authenticator `otpauth-migration://` QR is decoded locally and imported.

### 2. Copying Codes & Auto-Clear Clipboard
- **1-Tap Copy:** Click or tap any OTP code to copy it to your clipboard with instant visual confirmation.
- **Per-Account Copy Lock:** Lock any account card against copying until you explicitly unlock it — useful for high-value accounts.
- **Automatic Clipboard Wipe:** RYZ Auth automatically clears copied 2FA codes from your system clipboard after **10, 30, or 60 seconds** (configurable in **Settings**) so background clipboard monitors cannot steal your tokens.
- **HOTP & Steam Support:** HOTP counters advance automatically when a code is copied; Steam Guard accounts show proper 5-character codes.

### 3. Organizing with Groups, Search & Favorites
- **Instant Search:** Filter accounts by service name, username/email, or group tag in real time.
- **Favorites & Groups:** Pin high-priority accounts to **Favorites**, or organize them into *Personal*, *Work*, *Crypto*, *Banking*, *Gaming*, or custom groups. Groups can be created inline, renamed, or deleted without losing accounts.
- **Drag Reorder:** Drag any card by its grip handle (mouse, pen, or touch). Drop on a card, in the gap between cards, or in empty space above/below the list — an emerald insertion line shows the exact target. Includes a floating drag ghost, edge auto-scroll, and a smooth reorder animation.
- **Multi-Select & Bulk Actions:** Enter selection mode from the header to pin, move, or delete several accounts at once.
- **Account History & Rollback:** Edit an account to restore any earlier saved snapshot from its per-account encrypted history.

### 4. Encrypted Backups & Multi-Device Cloud Sync
- **Offline Encrypted Backups (`.ryzbackup`):** Export your entire vault from **Settings → Encrypted Vault Backup & Restore**. Backup files are encrypted with **XChaCha20-Poly1305** and **Argon2id**—zero plaintext secrets ever touch your disk. Restores are validated before replacing data, and a backup-password field lets you restore a file created under a different vault key.
- **Backup Verify & Auto-Backup:** Verify an existing backup file, or choose a folder for automatic daily encrypted backups with rotation (**keep 3, 7, or 14** copies).
- **Portable Export & Recovery Sheet:** Export active accounts as plaintext JSON with Base32 secrets and `otpauth://` URIs, or a printable HTML recovery sheet. Both require re-entering your master password.
- **Preferences Export / Import:** Save and restore app preferences and settings as JSON.
- **Real-Time Zero-Knowledge Sync:** Sign in with an email and your master password — no database setup, no connection strings. The server stores one encrypted vault blob and can never read your accounts. Sync runs automatically with offline fallback, uses hybrid logical clock conflict ordering, rotates refresh tokens serially, and surfaces sync errors in Settings.
- **Change Master Password:** Change the password from **Settings → Change Password**. Local-only vaults are re-encrypted with a fresh salt; sync-linked vaults also update the sync account password and push the re-encrypted blob.
- **Delete Sync Account:** Remove the remote encrypted vault and sign out without touching the local vault on this device.

### 5. Display, Language & Platform Controls
- **106 Languages + RTL:** Change language under **Settings → Language**; the list is searchable and scrollable, and right-to-left languages (Arabic, Hebrew, Persian, Urdu) automatically flip the layout.
- **Compact Mode:** Scale the interface down for small screens or denser layouts; the setting is saved per device.
- **Android Privacy Toggle:** Block screenshots and screen recording with `FLAG_SECURE` (default on) under **Settings → Security**.
- **System Tray & Auto-Lock:** Close-to-tray, launch on startup (Windows), inactivity auto-lock, and clipboard timeout are configurable in **Settings**.
- **Software Updates:** Desktop builds check the signed GitHub release feed, verify with the embedded Tauri updater public key, download, and install. Real update screen with progress; the Android build installs from the latest GitHub Releases APK.

---

## 🛡️ Security & Engine Optimizations

- **Zero Plaintext Secrets in WebView RAM:** Base32 secrets are decrypted exclusively inside Rust's native memory enclave during RFC 6238 / RFC 4226 HMAC computation and immediately wiped via `zeroize` and `ZeroizeOnDrop`. The React UI only receives transient 6/8-digit display codes.
- **Hardware-Bound Session Encryption:**
  - **Windows:** Wraps session state with **Windows DPAPI (`CryptProtectData`)** + motherboard `MachineGuid` + Windows Hello biometric/PIN unlock.
  - **macOS:** macOS Keychain-backed quick unlock with XChaCha20-Poly1305 vault encryption.
  - **Linux:** Secret Service (`secret-tool`) quick unlock with XChaCha20-Poly1305 vault encryption and Unix `0600`/`0700` file permissions.
  - **Android:** **Android Keystore** AES-GCM remember-me persistence + **BiometricPrompt** unlock, with `FLAG_SECURE` screenshot/screen-recording protection enabled by default (toggleable in Settings).
- **Android Native Plugin:** Tracked Kotlin `SecureStorePlugin` (Keystore, BiometricPrompt, `FLAG_SECURE`) and padded adaptive/legacy launcher icons are applied by `scripts/android-patch.mjs` after `tauri android init`, so customizations survive regeneration.
- **Change Master Password & Rekeying:** Verifies the current password, generates a fresh salt, and re-encrypts every account. Sync-linked vaults reconcile first, update the sync account password (`PUT /auth/v1/user`), rekey local storage, and push the re-encrypted blob.
- **Vault Integrity & History:** On-demand integrity check decrypts and validates every active account. Per-account encrypted snapshot history enables rollback from Edit Account. Backups are verified before restore and can be restored with a backup password when vault keys differ.
- **Encrypted Blob Sync:** The sync backend stores only an XChaCha20-Poly1305 ciphertext of the account array. Issuers, labels, and OTP secrets never leave the device in plaintext, and the vault key is never uploaded. See [`docs/SYNC_SETUP.md`](docs/SYNC_SETUP.md) to configure a backend.
  - **Hardened sync server:** loopback/allow-listed Host checks, browser Origin rejection, no CORS wildcard, API-key protection, async scrypt, rate-limited login/refresh/password-change, expiring and pruned sessions, server-owned vault versions, corrupt-store preservation, and password-change + account-deletion endpoints. A Docker + Caddy HTTPS self-host preset lives under `deploy/`.
  - **Hardened client:** hybrid logical clock conflict ordering with tombstone tie-breaks, serialized refresh-token rotation, transient network failures keep the remembered session, and Delete Sync Account is available in-app.
- **Persistent Brute-Force Protection:**
  - Tracks failed authentication attempts on disk (`ryz_lockout.json`) so restarting the process cannot reset lockout timers; enforcement lives in Rust, not just the UI.
  - Enforces exponential backoff (`30s` → `60s` → `120s` → `300s`) after 5 failed attempts and a `600ms` submission debounce.
- **Debounced Search & Rate-Limited Cloud Sync:**
  - `200ms` debounced search and `900ms` debounced cloud sync with a sliding-window rate limiter (max 8 syncs/min) keep network and CPU usage near zero.
- **Inactivity Auto-Lock & System Tray:**
  - Automatically locks the vault and purges master keys from RAM after **1, 5, 15, or 30 minutes** of inactivity.
  - Full desktop system tray integration (`Open RYZ Auth`, `Copy Favorite Code`, `Lock Vault`, `Exit`, minimize-to-tray, close-to-tray, and launch on OS startup).
- **Clipboard Protection:** Copied codes are tracked and wiped from the system clipboard after the configured timeout only if the clipboard still contains that code. Per-account copy lock adds a second layer.

### Platform Security Matrix

| Platform | Vault encryption | Persisted quick unlock / remember-me | Autostart |
| :--- | :--- | :--- | :--- |
| **Windows** | XChaCha20-Poly1305 + Argon2id | Windows Hello consent + DPAPI-wrapped key | ✅ Yes |
| **macOS** | XChaCha20-Poly1305 + Argon2id | macOS Keychain | ❌ No |
| **Linux** | XChaCha20-Poly1305 + Argon2id | Linux Secret Service (`secret-tool`) | ❌ No |
| **Android** | XChaCha20-Poly1305 + Argon2id + Android Keystore | Android Keystore AES-GCM + BiometricPrompt | ❌ No |

---

## 📦 Downloads

Grab the latest pre-built installer for your platform from [**GitHub Releases**](https://github.com/riyazalsodie/RYZ-Authenticator/releases):

| Platform | Architecture | Format |
| :--- | :--- | :--- |
| **Windows 10 / 11** | `x64` | `.exe` (NSIS Installer) & `.msi` |
| **Android** | `ARM64` / `Universal` | `.apk` |
| **macOS** | `Apple Silicon` & `Intel` (`Universal`) | `.dmg` & `.app` |
| **Linux** | `x86_64` | `.deb` & `.AppImage` |

On Windows, you can also install via WinGet: `winget install RYZ.Authenticator`

---

## 🔧 Building from Source

### Prerequisites
- **Node.js** `22+` & **npm**
- **Rust** `1.80+` (`rustup`)
- **Platform Build Tools:**
  - **Windows:** Visual Studio C++ Build Tools + Windows 10/11 SDK
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Linux:** `sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
  - **Android:** Android SDK (`platforms;android-37.0`, `build-tools;37.0.0`) + NDK `30.0.16248370`

### Build Commands
```bash
# 1. Clone the repository & install dependencies
git clone https://github.com/riyazalsodie/RYZ-Authenticator.git
cd RYZ-Authenticator
npm install

# 2. Start development mode
npm run tauri dev

# 3. Build native desktop installer (Windows / macOS / Linux)
npm run tauri build

# 4. Build Android release APK
npx tauri android init            # once per checkout
node scripts/android-patch.mjs    # applies SecureStorePlugin + padded launcher icons
npx tauri android build --apk --target aarch64

# 5. Start the local encrypted sync backend (127.0.0.1:8787)
npm run sync:server

# 6. Run the test suites
npm test
cargo test --release --locked --manifest-path src-tauri/Cargo.toml
```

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

Current test suite: **23 Rust tests** and **9 Vitest tests** (security utilities + translation completeness and placeholder validation across all 106 languages). CI runs frontend build/tests/audit, Rust fmt/check/clippy/tests on Ubuntu and Windows, an Android arm64 compile job, and `cargo audit`.

### Release Signing & Updates

- **Updater signing:** Tauri updater keypair lives under `packaging/updater/`; the public key is embedded in `src-tauri/tauri.conf.json` and the private `ryz-updater.key` is gitignored. Add its contents as the GitHub secret `TAURI_SIGNING_PRIVATE_KEY` (plus password if set) so releases publish a signed `latest.json`.
- **Windows Authenticode (self-signed):** `scripts/sign-windows.ps1` creates/uses a local code-signing certificate, exports the public cert to `packaging/windows/ryz-codesign.cer`, and signs the executable with SHA-256 + timestamping.
- **Android release signing:** configure `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` repository secrets for signed release APKs.
- **In-app updates:** Settings → Software Updates checks the signed GitHub release feed, verifies with the embedded public key, downloads and installs on desktop. Android installs updates from the latest GitHub Releases APK.

---

## 📚 Documentation

- [`PRIVACY.md`](PRIVACY.md) — data handling, OS keystore usage, retention and deletion.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — module layout, data flow and platform security matrix.
- [`CHANGELOG.md`](CHANGELOG.md) — release history and upgrade notes.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — development setup, localization guide and PR checklist.
- [`SECURITY.md`](SECURITY.md) — supported versions, vulnerability reporting and signing notes.
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — community participation guidelines.
- [`SUPPORT.md`](SUPPORT.md) — FAQ, troubleshooting and where to get help.
- [`CITATION.cff`](CITATION.cff) — citation metadata for papers, docs and security research.
- [`docs/SYNC_SETUP.md`](docs/SYNC_SETUP.md) — local, Docker/Caddy and hosted Supabase sync setup.
- [`docs/supabase_schema.sql`](docs/supabase_schema.sql) — reference schema for a hosted Supabase backend.
- [`deploy/.env.example`](deploy/.env.example) — self-host environment template.

---

## 🔍 Keywords & Topics

`2fa` · `totp` · `hotp` · `authenticator` · `authy-alternative` · `google-authenticator` · `rust` · `tauri` · `zero-knowledge` · `xchacha20-poly1305` · `argon2id` · `password-manager` · `security` · `cryptography` · `windows-dpapi` · `cross-platform` · `desktop-authenticator` · `steam-guard` · `android-keystore` · `biometric-authentication` · `flag-secure` · `i18n` · `rtl` · `106-languages` · `tauri-v2` · `self-hosted-sync` · `open-source` · `privacy-first`

---

## 📄 License

Licensed under the [**MIT License**](LICENSE) © **R ! Y 4 Z**.

---

<div align="center">
Built by <b>R ! Y 4 Z</b> · If you find RYZ Authenticator useful, consider giving the repo a ⭐ on <a href="https://github.com/riyazalsodie/RYZ-Authenticator">GitHub</a>!
</div>
