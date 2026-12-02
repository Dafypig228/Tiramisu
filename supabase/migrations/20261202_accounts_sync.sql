-- accounts + sync: what a signed-in user's other devices read back.
--
-- NOT APPLIED. Apply it only after the Google provider and manual linking are
-- switched on (see the app notes), and not before the client code that uses it
-- is live; nothing in the old client touches these tables, so the order only
-- matters for the bucket policies at the bottom.
--
-- Two small tables, one row per thing, owner-only. The client (src/core/sync.js)
-- sends rows with client_t, the time of the change on the device that made it.
-- The later client_t wins, and the trigger below enforces that on the server so a
-- device that has been asleep for a week cannot overwrite newer work.

-- Boards: one row per key of the local board store (core/db.js). `value` is the
-- whole board record ({ objects, ...desmos, photos, widgets }) as the browser
-- keeps it, so a second device opens exactly what the first one saved.
create table if not exists public.user_kv (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  key        text not null,
  value      jsonb,
  deleted    boolean not null default false,
  client_t   bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- NUET questions: the record without its photo (the photo is a file in the
-- 'user-files' bucket, path in photo_path). A deleted question stays as a row
-- with deleted = true, otherwise another device could never learn it is gone.
create table if not exists public.user_nuet (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  id         text not null,
  data       jsonb,
  photo_path text,
  deleted    boolean not null default false,
  client_t   bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- updated_at is the server's own clock and is what devices page by ("everything
-- since the last time I looked"), so the client must not be able to set it.
-- The same trigger drops an update whose client_t is older than what is stored:
-- returning null from a BEFORE UPDATE trigger skips that row without an error,
-- so the old device's upsert "succeeds", and its next pull brings the newer copy.
create or replace function public.user_sync_touch() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then          -- nested: OLD does not exist on insert
    if new.client_t < old.client_t then
      return null;
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_kv_touch on public.user_kv;
create trigger user_kv_touch before insert or update on public.user_kv
  for each row execute function public.user_sync_touch();

drop trigger if exists user_nuet_touch on public.user_nuet;
create trigger user_nuet_touch before insert or update on public.user_nuet
  for each row execute function public.user_sync_touch();

-- Pulling "since" reads by updated_at; this keeps that cheap per user.
create index if not exists user_kv_updated_idx   on public.user_kv   (user_id, updated_at);
create index if not exists user_nuet_updated_idx on public.user_nuet (user_id, updated_at);

-- Owner-only. The app signs everyone in anonymously, so `authenticated` includes
-- every visitor; user_id = auth.uid() is what keeps each one to their own rows.
alter table public.user_kv   enable row level security;
alter table public.user_nuet enable row level security;

drop policy if exists "user_kv_select"   on public.user_kv;
drop policy if exists "user_kv_insert"   on public.user_kv;
drop policy if exists "user_kv_update"   on public.user_kv;
drop policy if exists "user_kv_delete"   on public.user_kv;
create policy "user_kv_select" on public.user_kv for select to authenticated using (user_id = auth.uid());
create policy "user_kv_insert" on public.user_kv for insert to authenticated with check (user_id = auth.uid());
create policy "user_kv_update" on public.user_kv for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "user_kv_delete" on public.user_kv for delete to authenticated using (user_id = auth.uid());

drop policy if exists "user_nuet_select" on public.user_nuet;
drop policy if exists "user_nuet_insert" on public.user_nuet;
drop policy if exists "user_nuet_update" on public.user_nuet;
drop policy if exists "user_nuet_delete" on public.user_nuet;
create policy "user_nuet_select" on public.user_nuet for select to authenticated using (user_id = auth.uid());
create policy "user_nuet_insert" on public.user_nuet for insert to authenticated with check (user_id = auth.uid());
create policy "user_nuet_update" on public.user_nuet for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "user_nuet_delete" on public.user_nuet for delete to authenticated using (user_id = auth.uid());

-- Photos: a private bucket, one folder per user (<uid>/nuet/<id>.jpg). Private
-- because these are his own photographed pages; only the owner reads them, and
-- the client downloads through the API with its session, no public URL.
insert into storage.buckets (id, name, public)
values ('user-files', 'user-files', false)
on conflict (id) do nothing;

-- The first path segment must be the caller's id. Upload with upsert needs
-- UPDATE as well as INSERT; sync removes the file when a question is deleted.
drop policy if exists "user_files_select" on storage.objects;
drop policy if exists "user_files_insert" on storage.objects;
drop policy if exists "user_files_update" on storage.objects;
drop policy if exists "user_files_delete" on storage.objects;
create policy "user_files_select" on storage.objects for select to authenticated
  using (bucket_id = 'user-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "user_files_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'user-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "user_files_update" on storage.objects for update to authenticated
  using (bucket_id = 'user-files' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'user-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "user_files_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'user-files' and (storage.foldername(name))[1] = auth.uid()::text);

-- user_profiles (name, settings, progress): NOT touched here, because I could not
-- see its current policies. app.js writes it with client_id = the Supabase user
-- id, and sync now reads it back with .eq('client_id', <user id>), so on a
-- signed-in account this is the table that carries his progress between devices.
-- Before applying anything: check client_id's type (text or uuid) and what
-- policies exist (Dashboard > Authentication > Policies). If anyone signed in can
-- read or write every row, that is the same hole question_assets had. A policy
-- that would fit, if client_id is text (drop the ::text if it is uuid):
--
--   alter table public.user_profiles enable row level security;
--   create policy "user_profiles_owner" on public.user_profiles
--     for all to authenticated
--     using (client_id = auth.uid()::text)
--     with check (client_id = auth.uid()::text);
--
-- Rows written by older anonymous visits have a client_id that is not any user
-- id (a random "u_xxxx"); those would become unreachable under this policy.
