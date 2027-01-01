## Summary
<!-- Briefly describe what this PR changes and why. -->

## Related Issue
<!-- Example: Closes #123 -->

## Type of Change
- [ ] Bug fix
- [ ] New feature
- [ ] Security hardening
- [ ] Localization / i18n
- [ ] Documentation / Packaging / CI
- [ ] Refactor

## Platforms Tested
- [ ] Windows 10/11
- [ ] macOS
- [ ] Linux
- [ ] Android
- [ ] Self-hosted sync server (`scripts/local-sync-server.mjs` / `deploy/`)

## Security & Privacy Checklist
- [ ] No plaintext TOTP/HOTP secrets are logged or returned to the WebView after entry
- [ ] Any cryptographic, keystore, or sync changes are documented and keep `zeroize` hygiene
- [ ] Existing `ryz_vault.bin` and `.ryzbackup` formats remain backward compatible (or migration is handled)
- [ ] No credentials, private signing keys, or build artifacts are committed

## Verification
- [ ] `npm run build`
- [ ] `npm test`
- [ ] `npm audit --audit-level=high`
- [ ] `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- [ ] `cargo check --locked --manifest-path src-tauri/Cargo.toml`
- [ ] `cargo clippy --locked --manifest-path src-tauri/Cargo.toml`
- [ ] `cargo test --locked --manifest-path src-tauri/Cargo.toml`

## Screenshots / Notes
<!-- Add screenshots (with no real 2FA codes/secrets!) or additional context. -->
