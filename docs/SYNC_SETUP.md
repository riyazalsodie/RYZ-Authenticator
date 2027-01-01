# RYZ Encrypted Sync — Setup Guide

RYZ Sync is an optional encrypted sync layer. Users sign in with an email and their master password. The app uploads **one encrypted vault blob**; the server never receives the master password, the vault key, or plaintext OTP secrets.

By default, builds talk to a **local loopback-only sync service** at `http://127.0.0.1:8787` (`scripts/local-sync-server.mjs`). Start it with `npm run sync:server` (or install it as a per-user startup task). It stores data only on that device (`%LOCALAPPDATA%\RYZ Auth Sync\data.json` on Windows, `~/.local/share/ryz-auth-sync/data.json` on Linux).

For real multi-device sync, configure a hosted Supabase-compatible endpoint over HTTPS. The client speaks Supabase Auth + PostgREST; no client code changes are needed beyond `RYZ_SYNC_URL` / `RYZ_SYNC_ANON_KEY` (environment, compile-time, or `sync_config.json` in the app data directory). Plain `http://` is accepted only for loopback hosts.

## How the keys work

```
salt       = SHA-256("RYZ_SYNC_SALT_V1:" + lowercase(email))
vault_key  = Argon2id(master password, salt)          // existing RYZ parameters
auth_key   = HKDF-SHA256(vault_key, "RYZ_AUTH_KEY_V1")

Supabase Auth receives: auth_key (never the master password)
Server stores:         encrypted vault blob only
```

The same email + master password derives the same keys on every device. The server cannot derive `vault_key` from `auth_key`.

## 1. Create a Supabase project

1. Create a project at <https://supabase.com>.
2. Open **Project Settings → API** and copy:
   - **Project URL**
   - **anon public** key

Never put the `service_role` key in the app.

## 2. Create the vault table and RLS policy

A ready-to-run copy is in [`supabase_schema.sql`](./supabase_schema.sql). Paste it into the Supabase SQL editor and run it:

```sql
create table if not exists public.vaults (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_blob text not null,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.vaults enable row level security;

drop policy if exists "Users can read their own vault" on public.vaults;
create policy "Users can read their own vault"
on public.vaults for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert their own vault" on public.vaults;
create policy "Users can insert their own vault"
on public.vaults for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can update their own vault" on public.vaults;
create policy "Users can update their own vault"
on public.vaults for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete their own vault" on public.vaults;
create policy "Users can delete their own vault"
on public.vaults for delete
using (auth.uid() = user_id);

revoke all on public.vaults from anon;
grant select, insert, update, delete on public.vaults to authenticated;
```

The verification queries at the bottom of the SQL file should show exactly four columns and four policies. If `pg_policies` shows any extra policies on `public.vaults`, review them — permissive policies are OR'ed together, so an old broad policy could weaken isolation.

Test the policy before shipping: create two accounts and confirm account A cannot read or write account B's row.

## 3. Configure Supabase Auth

In **Authentication → Providers → Email**:

- Enable **Email**.
- Password sign-in must be enabled.
- For the smoothest onboarding, disable **Confirm email**. If you keep it enabled, RYZ shows a “check your email” message and finishes sync after the user confirms and signs in.
- Disable password recovery emails, or replace them with a recovery-kit flow later. The vault cannot be recovered from an email reset because the server never has the vault key.

## 4. Point the app at your project

### Development

Set environment variables before starting Tauri:

```powershell
$env:RYZ_SYNC_URL = "https://YOUR-PROJECT.supabase.co"
$env:RYZ_SYNC_ANON_KEY = "YOUR-ANON-PUBLIC-KEY"
npm run tauri dev
```

### Runtime config file

Create `sync_config.json` in the app data directory:

- Windows: `%APPDATA%\com.ryz.auth\sync_config.json`
- macOS: `~/Library/Application Support/com.ryz.auth/sync_config.json`
- Linux: `~/.local/share/com.ryz.auth/sync_config.json`

```json
{
  "url": "https://YOUR-PROJECT.supabase.co",
  "anon_key": "YOUR-ANON-PUBLIC-KEY"
}
```

### Production builds

Set the same variables when building:

```powershell
$env:RYZ_SYNC_URL = "https://YOUR-PROJECT.supabase.co"
$env:RYZ_SYNC_ANON_KEY = "YOUR-ANON-PUBLIC-KEY"
npm run tauri build
```

The anon key is public by design. RLS is the security boundary. Never embed a service-role key.

If the local service is not running (or no hosted configuration is present), the app runs in local-only mode and the sync tab explains that the backend is not configured.

## 5. Data model

`public.vaults` stores one row per user:

| Column | Meaning |
|---|---|
| `user_id` | Supabase Auth user UUID |
| `encrypted_blob` | Base64url XChaCha20-Poly1305 ciphertext of the account array |
| `version` | Optimistic concurrency version |
| `updated_at` | Last write time |

The account array is serialized, encrypted locally, then uploaded. Issuers, labels, algorithms, and OTP secrets are all inside the encrypted blob. The server sees only the ciphertext and its size.

## 6. Conflict handling

- Each sync fetches the current row, decrypts it, and merges by account `id` and `updated_at`.
- Deletions are tombstones (`deleted_at`), so a deleted account is not resurrected by an offline device.
- Pushes use `version` as an optimistic lock. If another device wrote first, RYZ re-fetches, merges, and retries up to three times.

## 7. Migrating from the old database URL flow

The old flow stored `vault_key` in the database and accepted raw PostgreSQL URLs. That path has been removed.

For existing users:

1. Update to this version.
2. Open the local vault on a device that already has the accounts.
3. Go to **Sync Account → Create Account** and use the same master password.
4. RYZ re-encrypts the local vault with the sync key and uploads it.
5. On other devices, sign in with the same email + master password.

If an old device has no local vault, export a `.ryzbackup` from a device that does, then restore it before creating the sync account.

Enabling sync re-keys the vault to the email-derived sync key. Backups exported before that point are encrypted with the old local key. Keep the old device until you have exported a fresh backup after enabling sync.

If you control an old database and no longer use it, remove the leaked key column and then decommission the database:

```sql
alter table users drop column if exists vault_key;
```

If that database was shared with other people, treat every TOTP seed stored in it as potentially exposed and re-enroll those accounts.

## 8. Security checklist

- [ ] RLS is enabled on `public.vaults`.
- [ ] Only the anon public key is shipped in the client.
- [ ] `service_role` is never used in the app.
- [ ] TLS is enforced by `reqwest` + rustls.
- [ ] Email confirmation behavior is intentional.
- [ ] Two-account RLS test passes.
- [ ] Backups and recovery instructions are visible to users.


## 9. Self-hosting with Docker + Caddy (HTTPS)

A ready-to-run self-host preset lives under `deploy/`:

```bash
cd deploy
cp .env.example .env   # set RYZ_DOMAIN and a long random RYZ_SYNC_API_KEY
docker compose up -d --build
```

- Caddy obtains a TLS certificate for `RYZ_DOMAIN` and proxies to the sync container.
- The sync server only accepts loopback Host headers or hosts listed in `RYZ_SYNC_ALLOWED_HOSTS` (set from `RYZ_DOMAIN`); browser cross-origin requests are rejected.
- Point the app at the server by creating `sync_config.json` in the app data directory:

```json
{ "url": "https://sync.example.com", "anon_key": "<your RYZ_SYNC_API_KEY>" }
```

- Remote URLs must be HTTPS. Data is persisted in the `ryz_sync_data` Docker volume.

## 10. Deleting a sync account in-app

While signed in, open **Settings -> Delete Sync Account**. The app deletes the encrypted vault row for your user and then calls `DELETE /auth/v1/user` on the backend. The bundled local server and the Docker preset support full account deletion. If you use a hosted Supabase backend, Supabase's anon client cannot delete the auth user; the app deletes the vault blob, reports that the login record remains, and you should contact the operator to delete the auth record.
