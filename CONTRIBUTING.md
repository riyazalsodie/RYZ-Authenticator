# Contributing to RYZ Authenticator

Thank you for your interest in contributing to **RYZ Authenticator** (`v1.3.0`).
Bug reports, security hardening, importer support, UI polish, localization
improvements, and documentation updates are all welcome.

## Ground Rules

1. **Preserve zero-knowledge guarantees.** Never log, cache in plaintext on
   disk, or return stored TOTP/HOTP secrets to the WebView. Keep sensitive key
   and secret buffers wrapped with `zeroize` / `ZeroizeOnDrop`.
2. **Keep it telemetry-free.** Do not add analytics, advertising, crash
   reporting, or external tracking SDKs.
3. **Preserve vault and backup compatibility.** Changes to `ryz_vault.bin` or
   `.ryzbackup` formats must stay backward compatible with existing user vaults.
4. **Never commit secrets or build artifacts.** Do not commit credentials,
   private signing keys (such as `packaging/updater/ryz-updater.key`),
   `target/`, `dist/`, or local caches.
5. **Be respectful.** Participation is governed by our
   [Code of Conduct](CODE_OF_CONDUCT.md).

## Prerequisites

- **Node.js** `22+` & **npm**
- **Rust** `1.80+` (`rustup`) with `rustfmt` and `clippy`
- **Platform Build Tools:**
  - **Windows:** Visual Studio C++ Build Tools + Windows 10/11 SDK
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)
  - **Linux:** `sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`
  - **Android:** Android SDK (`platforms;android-37.0`, `build-tools;37.0.0`) + NDK `30.0.16248370`

## Development Setup

```bash
# Install frontend dependencies
npm install

# Run desktop app in development mode
npm run tauri dev

# Build native desktop release bundle
npm run tauri build

# Run the local encrypted sync backend (127.0.0.1:8787)
npm run sync:server
```

### Android Build

```bash
npx tauri android init            # run once per checkout
node scripts/android-patch.mjs    # applies SecureStorePlugin + launcher icons
npx tauri android build --apk --target aarch64
```

## Project Layout

| Area | Location |
| :--- | :--- |
| React 18 + TypeScript UI, components, modals, i18n | `src/` (`i18n.ts`, `i18n.generated.ts`) |
| Rust core, commands, crypto, platform, vault, sync | `src-tauri/src/` (`lib.rs`, `commands/`, `crypto/`, `platform/`, `storage/vault.rs`, `sync/`, `import.rs`, `secure_store.rs`) |
| Android native Keystore/Biometric/`FLAG_SECURE` plugin & icons | `src-tauri/android/` (applied via `scripts/android-patch.mjs`) |
| Local sync server, Android patcher, Windows signing | `scripts/` (`local-sync-server.mjs`, `android-patch.mjs`, `sign-windows.ps1`) |
| Docker + Caddy HTTPS self-hosted sync preset | `deploy/` |
| WinGet, Flathub, updater public key, Windows cert | `packaging/` (`winget/`, `flathub/`, `updater/`, `windows/`) |
| Sync setup guide, Supabase schema, social preview | `docs/` (`SYNC_SETUP.md`, `supabase_schema.sql`) |

For deeper architectural details, see [ARCHITECTURE.md](ARCHITECTURE.md).

## Localization Contributions (106 Languages + RTL)

RYZ Authenticator ships with **106 localized languages** including RTL layout
support (Arabic, Hebrew, Persian, Urdu, and more). When adding or updating
translations:

- Preserve all interpolation placeholders (such as `{count}`, `{name}`, etc.).
- Check RTL alignment if editing right-to-left locales.
- Run `npm test` to verify translation completeness and placeholder validation
  across all 106 languages.

## Verification Before Opening a PR

Run the same checks enforced by CI (`.github/workflows/ci.yml`):

```bash
npm run build
npm test
npm audit --audit-level=high
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo check --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

## Submitting Pull Requests

1. Fork or create a branch from `master` with a descriptive name (e.g.,
   `fix/qr-scanner-camera` or `feat/import-proton-pass`).
2. Use concise [Conventional Commits](https://www.conventionalcommits.org/)
   prefixes (`feat:`, `fix:`, `docs:`, `chore:`, `ci:`, `refactor:`).
3. Keep PRs focused, update tests/docs when behavior changes, and fill out the
   pull request checklist.
4. For security-sensitive changes, explain the threat model and verification
   steps in your PR description.

## Security Issues

Please do **not** open a public issue for security vulnerabilities. Follow the
private reporting process in [SECURITY.md](SECURITY.md).
