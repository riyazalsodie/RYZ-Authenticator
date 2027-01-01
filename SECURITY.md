# Security Policy

RYZ Authenticator is a security-critical, zero-knowledge authenticator app.
We take vulnerabilities seriously and appreciate responsible disclosure.

## Supported Versions

Only the latest release line receives security fixes.

| Version | Supported |
| :--- | :---: |
| `1.3.x` | Yes |
| `< 1.3.0` | No |

## Reporting a Vulnerability

Please report suspected vulnerabilities privately using **GitHub Security
Advisories**:

- **[Report a vulnerability privately](https://github.com/riyazalsodie/RYZ-Authenticator/security/advisories/new)**

Please include:

- Affected version or commit hash
- Platform / OS and installation method (Windows, macOS, Linux, Android, self-hosted sync)
- Concise description of the issue and potential impact
- Step-by-step reproduction instructions (and a proof of concept, if available)

> **Important:** Never post real TOTP/HOTP seeds, master passwords, `.ryzbackup`
> files, or sync session tokens in public issues, pull requests, or advisories.

We aim to acknowledge new reports within **72 hours** and coordinate a fix and
disclosure timeline before public release.

## Scope

### In Scope

- **Vault cryptography:** `Argon2id` (`m=64MB, t=3, p=4`), `XChaCha20-Poly1305`
  envelope encryption, `HKDF-SHA256` domain separation, keyed verifier, and
  `zeroize` memory hygiene (`src-tauri/src/crypto/`).
- **OTP engine:** RFC 6238 TOTP, RFC 4226 HOTP, and Steam Guard code generation.
- **OS credential stores & hardware binding:** Windows DPAPI + `MachineGuid` +
  Windows Hello, macOS Keychain, Linux Secret Service (`secret-tool`), and
  Android Keystore AES-GCM + `BiometricPrompt` + `FLAG_SECURE`.
- **Vault safety controls:** persistent unlock lockout (`ryz_lockout.json`),
  clipboard auto-wipe, per-account copy lock, vault integrity checks, and
  account history rollback.
- **Backups & importers:** `.ryzbackup` AEAD envelopes, auto-backup rotation,
  portable export, `otpauth-migration://` protobuf parser, and JSON/CSV
  importers (Bitwarden, Aegis, 2FAS, Ente Auth, Raivo, generic).
- **Encrypted sync & self-hosting:** client sync logic (`src-tauri/src/sync/`),
  `scripts/local-sync-server.mjs`, `deploy/` Docker + Caddy preset, and
  `docs/supabase_schema.sql`.
- **Application shell & updates:** Tauri v2 CSP/capabilities, updater signature
  verification (`packaging/updater/ryz-updater.key.pub`), CI/release workflows,
  and shipped installers.

### Out of Scope

- A compromised or rooted host OS with attacker memory/kernel access
- Weak user-chosen master passwords or lost master passwords
- Misconfigurations of third-party hosted databases or reverse proxies outside
  our `deploy/` preset
- Social engineering or phishing attacks

## Release Verification & Signing Notes

- **SHA-256 checksums:** Published with every release on
  [GitHub Releases](https://github.com/riyazalsodie/RYZ-Authenticator/releases).
  Verify your installer hash before running.
- **Desktop auto-updates:** Verified with the embedded Tauri updater minisign
  public key (`packaging/updater/ryz-updater.key.pub`).
- **CI installer signing disclosure:**
  - Windows CI installers are not EV Authenticode-signed; Microsoft Defender
    SmartScreen may show a warning. Verify the SHA-256 checksum against the
    release notes before installing.
  - Android CI APKs are signed with a debug keystore for testing unless release
    signing secrets are configured.

## Related Documentation

- [PRIVACY.md](PRIVACY.md) — data handling, keystore usage, retention, and deletion
- [ARCHITECTURE.md](ARCHITECTURE.md) — cryptographic design, module map, and platform security matrix
