# RYZ Auth - Architecture

**Version:** 1.2.0

## Stack

- **UI:** React 18 + TypeScript + Tailwind CSS, bundled by Vite 8.
- **Shell:** Tauri v2 (desktop Windows/macOS/Linux + Android mobile entry point).
- **Core:** Rust (`src-tauri/src`) with `chacha20poly1305`, `argon2`, `hkdf`, `hmac`, `sha1`, `sha2`, `zeroize`, `reqwest` + rustls, `windows` crate.
- **Sync backend:** Supabase-compatible Auth + PostgREST API. Default local implementation: `scripts/local-sync-server.mjs`.

## Rust module map

```
src-tauri/src/
  lib.rs                  Tauri builder, tray, window events, command registry
  main.rs                 entry point
  models.rs               shared DTOs (UserProfile, SyncAuthResult, status responses)
  import.rs               otpauth/JSON/CSV importers (Bitwarden, Aegis, 2FAS, Ente, Raivo, generic)
  secure_store.rs         Android Keystore / BiometricPrompt / FLAG_SECURE bridge
  commands/
    vault_commands.rs     vault/account/settings/backup/clipboard/migration commands
    sync_commands.rs      register, login, sync_now, auto-login, logout
  crypto/
    kdf.rs                Argon2id (m=64MB, t=3, p=4) -> 32-byte key, random 16-byte salt
    cipher.rs             XChaCha20-Poly1305 envelope encryption
    totp.rs               RFC 4226 HOTP / RFC 6238 TOTP
    dpapi.rs              Windows DPAPI wrappers; session/config persistence (Windows only)
  platform/
    dpapi.rs              legacy DPAPI decryption fallback
    hello.rs              Windows Hello UserConsentVerifier prompt
    autostart.rs          HKCU Run registry entry (Windows only)
  storage/
    vault.rs              vault file, accounts, settings, merge, backup import/export
  sync/
    config.rs             backend URL/key resolution and HTTPS/loopback validation
    crypto.rs             sync key derivation (HKDF) and payload AEAD
    mod.rs                auth/session lifecycle, token refresh, vault fetch/push
```

## Vault storage and encryption

- File: `ryz_vault.bin` in the app data directory (JSON header).
- Header contains: format version, Argon2id salt, optional verifier (`SHA-256("RYZ_VAULT_VERIFIER_V1" || key)`), per-account records, settings, optional sync profile.
- Each account's encrypted secret is a XChaCha20-Poly1305 envelope under the 256-bit vault key derived from the master password + salt.
- Metadata in the header (issuer, label, algorithm, digits, period, group, timestamps) is stored in plaintext JSON; TOTP secrets are encrypted.
- `VaultStorage::new` loads the header read-only at startup so settings are available before unlock. Every mutating operation requires `is_unlocked && master_key.is_some()`.
- Writes go to a `.tmp` file and are renamed into place. On Unix, directories are `0700` and files `0600`. Failed writes roll back the in-memory header.
- `lock()` zeroizes the key, clears caches, and clears `is_unlocked`; the header stays loaded only for settings/read-only state.
- Decrypted account secrets and current codes are cached in memory while unlocked (secret cache uses zeroizing buffers) and invalidated on lock or any account mutation. TOTP codes are recomputed only when the time step changes.
- Account edits stamp both a monotonic `updated_at` and a hybrid logical clock (`hlc_ms`, `hlc_counter`, `hlc_node`). Sync merge orders by HLC tuple with deterministic node-id ties and tombstone-wins exact ties. Legacy records fall back to `updated_at`.
- Accounts carry `sort_order` for drag reordering, `copy_locked` for per-account copy blocking, and the vault header keeps a bounded `history` of encrypted-account snapshots for rollback. Android customizations (native `SecureStorePlugin.kt`, padded launcher icons, biometric dependency) are tracked under `src-tauri/android/` and applied by `scripts/android-patch.mjs` after `tauri android init`.
- Localization lives in `src/i18n.ts` (EN/RU/DE/FR/ES) with a persisted language selector; desktop updates use the Tauri updater plugin with a minisign keypair under `packaging/updater/`.
- Unlock failures are counted in `ryz_lockout.json` with exponential backoff after 5 failures and enforced inside the vault storage, not just the UI.
- Auto-backups write timestamped encrypted backups into a chosen folder once per 24h, rotating to the configured keep count.
- `digits` must be 5-8 and `period` 1-3600 seconds on add/edit/import; invalid records from sync are ignored instead of panicking.

## Backup format

- Export: `BankLevelBackupEnvelope` with `magic = "RYZ_VAULT_AEAD_V2"`, `kdf`, `cipher`, `salt`, and an XChaCha20-Poly1305 envelope of the full account array encrypted with the current vault key.
- Import: validates magic/KDF/cipher/salt, decrypts with the current key or derives a key from the supplied backup password + backup salt, validates every account, re-encrypts under the current vault key, and merges. Legacy V1 headers are only accepted for records that decrypt under the current key and pass validation.

## Sync design

- Keys: `salt = SHA-256("RYZ_SYNC_SALT_V1:" + lowercase(email))`, `vault_key = Argon2id(master_password, salt)`, `auth_key = HKDF-SHA256(vault_key, "RYZ_AUTH_KEY_V1")`.
- The sync service receives `auth_key` as the account password (never the master password or vault key) and one encrypted blob per user.
- State: `SyncManager` keeps the session in memory behind a `Mutex`; token refresh is serialized with an async mutex so single-use rotating refresh tokens cannot race.
- Persistence: on Windows, the refresh token is saved via DPAPI + device entropy (`sync_session.dat`). On other platforms persistence is unavailable and login state is memory-only.
- Startup restore only clears the stored session on a definitive auth rejection (HTTP 400/401/403); transient network failures keep it.
- Sign-in/registration commit the pending session and mutate the local vault only after local validation succeeds.
- Sync push uses optimistic concurrency (`version`), retries merge conflicts up to 3 times.
- The local Node server binds `127.0.0.1`, rejects non-loopback `Host` and any request with an `Origin` header, has no CORS headers, rate-limits auth endpoints, uses async scrypt, expires/prunes sessions, and computes vault versions server-side.

## Platform security matrix

| Capability | Windows | macOS | Linux | Android |
| :--- | :---: | :---: | :---: | :---: |
| Vault encryption | Yes | Yes | Yes | Yes |
| Remember-me / quick unlock persistence | DPAPI + Windows Hello consent | macOS Keychain | Linux Secret Service (`secret-tool`) | Android Keystore + BiometricPrompt |
| Screenshot blocking | N/A | N/A | N/A | Android FLAG_SECURE toggle |
| Autostart | Yes | No | No | N/A |
| File permissions 0600/0700 | AppData ACLs | Yes | Yes | App sandbox |

## UI notes

- `App.tsx` owns vault status, accounts polling (1s while unlocked and visible), auto-lock (activity tracked from unlock and reported to the Rust auto-lock thread), selection, and sync scheduling.
- `OnboardingModal.tsx` shows a one-time quick tour on first unlock; `SettingsScreen.tsx` exposes auto-backup, backup verify, portable export, JSON/CSV import, preferences import/export, vault integrity check, compact mode, and Delete Sync Account.
- Local sync self-hosting files live under `deploy/` (Dockerfile, docker-compose with Caddy TLS, Caddyfile, .env.example).
- `AuthModal.tsx` handles local setup/unlock and cloud login/register; the Local tab always chooses setup when no vault exists.
- `AddAccountModal.tsx` handles manual entry, file upload (10 MB limit, downscaled to 1024px), camera scanning (generation-guarded against close-during-permission races), and migration import.
- `EditAccountModal.tsx` and `ConfirmModal.tsx` provide dialog semantics, Escape handling, focus traps, and focus-visible outlines.
- `AccountCard.tsx` is memoized; delete-hold uses pointer capture.
- Dead code and unused dependencies were removed in the 1.2.0 audit pass; fonts are self-hosted under `public/fonts`.
