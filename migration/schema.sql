-- Blocus : état partagé unique + fichiers dans Supabase Storage.
-- À exécuter dans Supabase > SQL Editor.

create table if not exists public.app_state (
  id integer primary key check (id = 1),
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;
grant select, insert, update on public.app_state to authenticated;

drop policy if exists "Blocus users can read shared state" on public.app_state;
create policy "Blocus users can read shared state"
  on public.app_state for select to authenticated using (true);

drop policy if exists "Blocus users can create shared state" on public.app_state;
create policy "Blocus users can create shared state"
  on public.app_state for insert to authenticated with check (id = 1);

drop policy if exists "Blocus users can update shared state" on public.app_state;
create policy "Blocus users can update shared state"
  on public.app_state for update to authenticated using (id = 1) with check (id = 1);

insert into storage.buckets (id, name, public, file_size_limit)
values ('blocus-files', 'blocus-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "Blocus users can read shared files" on storage.objects;
create policy "Blocus users can read shared files"
  on storage.objects for select to authenticated
  using (bucket_id = 'blocus-files');

drop policy if exists "Blocus users can upload shared files" on storage.objects;
create policy "Blocus users can upload shared files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'blocus-files');

drop policy if exists "Blocus users can update shared files" on storage.objects;
create policy "Blocus users can update shared files"
  on storage.objects for update to authenticated
  using (bucket_id = 'blocus-files') with check (bucket_id = 'blocus-files');

drop policy if exists "Blocus users can delete shared files" on storage.objects;
create policy "Blocus users can delete shared files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'blocus-files');

-- Active aussi Realtime pour recevoir les changements effectués par les autres utilisateurs.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'app_state'
  ) then
    alter publication supabase_realtime add table public.app_state;
  end if;
end $$;
