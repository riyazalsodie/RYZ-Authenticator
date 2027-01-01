# Support

Need help with **RYZ Authenticator** (`v1.3.0`)? Start with the documentation
and troubleshooting guide below before opening an issue.

## Documentation

- [README.md](README.md) — overview, downloads, quick start, and build instructions
- [ARCHITECTURE.md](ARCHITECTURE.md) — module layout, crypto design, and platform matrix
- [PRIVACY.md](PRIVACY.md) — data handling, OS keystore usage, retention, and deletion
- [docs/SYNC_SETUP.md](docs/SYNC_SETUP.md) — local, Docker/Caddy, and Supabase sync setup
- [CHANGELOG.md](CHANGELOG.md) — release history and upgrade notes
- Official Website: [https://auth.riyazz.dev](https://auth.riyazz.dev)

## Frequently Asked Questions & Troubleshooting

### I forgot my master password. Can you reset it?
No. RYZ Authenticator is **zero-knowledge**: your master password and vault
encryption key are never sent to or stored on any server. If you lose your
master password, you must either restore an encrypted `.ryzbackup` file using
the password it was created with, or reset the vault and re-add your accounts.

### Windows SmartScreen shows a warning when installing
CI-built Windows installers are not EV Authenticode-signed, so Microsoft
Defender SmartScreen may display an unrecognized-app warning. Always verify the
file's SHA-256 checksum against the
[GitHub Releases](https://github.com/riyazalsodie/RYZ-Authenticator/releases)
page before installing.

### My "Remember me" session stopped working after a Windows update or hardware change
On Windows, saved session tokens are bound with DPAPI plus local device
identifiers (`MachineGuid`, computer name, username, and Windows directory). If
those change, the app discards the old session file and asks you to unlock with
your master password again. Your encrypted vault (`ryz_vault.bin`) is unaffected.

### How do I install or update with WinGet?
On Windows, run:

```powershell
winget install RYZ.Authenticator
```

### How do I self-host encrypted sync?
See [docs/SYNC_SETUP.md](docs/SYNC_SETUP.md) for local (`npm run sync:server`),
Docker + Caddy HTTPS (`deploy/`), and hosted Supabase (`docs/supabase_schema.sql`)
setup instructions.

## Asking for Help

If your question isn't answered above, open an issue using the structured
templates on [GitHub Issues](https://github.com/riyazalsodie/RYZ-Authenticator/issues/new/choose).

- Include your **app version**, **OS / platform**, and **install method**.
- **Never** post real TOTP secrets, master passwords, `.ryzbackup` files, or
  sync session tokens in a public issue.

## Security Vulnerabilities

Do **not** report security issues in public GitHub Issues. Use private
reporting as described in [SECURITY.md](SECURITY.md).
