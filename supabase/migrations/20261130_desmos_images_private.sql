-- desmos-images: private bucket + signed URLs, owner-only writes.
--
-- Pair this with the app.js change in the same commit: boards store the object
-- PATH and ask for a signed URL when they show it. Applying this before that
-- code is live breaks every pasted image.
--
-- Before: bucket public = true, and SELECT / INSERT / DELETE were all granted to
-- the `public` role with no auth check at all, so anyone on the internet could
-- read, upload to and delete from the bucket.

update storage.buckets set public = false where id = 'desmos-images';

drop policy if exists "desmos_bucket_read"  on storage.objects;
drop policy if exists "desmos_bucket_write" on storage.objects;
drop policy if exists "desmos_bucket_del"   on storage.objects;

-- Reading stays open to anyone signed in, because the app signs everyone in
-- anonymously (app.js initSupabase) and a friend in a room has to be able to
-- sign a URL for an image someone else pasted onto the shared board.
create policy "desmos_images_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'desmos-images');

create policy "desmos_images_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'desmos-images' and owner = auth.uid());

-- upload(..., { upsert: true }) needs UPDATE as well as INSERT.
create policy "desmos_images_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'desmos-images' and owner = auth.uid())
  with check (bucket_id = 'desmos-images' and owner = auth.uid());

create policy "desmos_images_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'desmos-images' and owner = auth.uid());

-- question_assets: nothing may touch it.
--
-- The table is empty and the client never calls it (app.js only uses
-- user_profiles, rooms and the desmos-images bucket). Its one policy,
-- assets_auth_all, let any signed-in user read and write every row -- and the
-- app signs everyone in anonymously, so that is effectively everyone.
--
-- It has no owner column to key an owner-only policy on (id, room_or_user,
-- question_id, desmos_state, desmos_photos, updated_at), so rather than invent
-- a schema for a table nobody uses, RLS stays on with no permissive policy:
-- closed to all clients. The real policy gets written when the table is wired
-- up and there is something to own a row.

drop policy if exists "assets_auth_all" on public.question_assets;
alter table public.question_assets enable row level security;
