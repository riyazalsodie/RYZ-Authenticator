-- RYZ Auth encrypted sync schema
-- Run this once in the Supabase SQL editor.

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

-- The app never uses the anon role for vault access.
revoke all on public.vaults from anon;
grant select, insert, update, delete on public.vaults to authenticated;

-- Verification: should list user_id, encrypted_blob, version, updated_at
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'vaults'
order by ordinal_position;

-- Verification: should list the four policies above
select policyname, cmd
from pg_policies
where schemaname = 'public' and tablename = 'vaults'
order by policyname;
