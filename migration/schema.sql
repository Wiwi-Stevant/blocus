-- Blocus MVP : comptes, état privé par utilisateur et fichiers privés.
-- À exécuter dans Supabase SQL Editor.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "Profiles are readable by owner" on public.profiles;
create policy "Profiles are readable by owner"
  on public.profiles for select using (id = auth.uid());

drop policy if exists "Profiles are insertable by owner" on public.profiles;
create policy "Profiles are insertable by owner"
  on public.profiles for insert with check (id = auth.uid());

drop policy if exists "Profiles are editable by owner" on public.profiles;
create policy "Profiles are editable by owner"
  on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create table if not exists public.user_app_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_app_state enable row level security;

drop policy if exists "Users read own app state" on public.user_app_state;
create policy "Users read own app state"
  on public.user_app_state for select using (user_id = auth.uid());

drop policy if exists "Users insert own app state" on public.user_app_state;
create policy "Users insert own app state"
  on public.user_app_state for insert with check (user_id = auth.uid());

drop policy if exists "Users update own app state" on public.user_app_state;
create policy "Users update own app state"
  on public.user_app_state for update using (user_id = auth.uid()) with check (user_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit)
values ('blocus-files', 'blocus-files', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "Users read own Blocus files" on storage.objects;
create policy "Users read own Blocus files"
  on storage.objects for select to authenticated
  using (bucket_id = 'blocus-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users upload own Blocus files" on storage.objects;
create policy "Users upload own Blocus files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'blocus-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users update own Blocus files" on storage.objects;
create policy "Users update own Blocus files"
  on storage.objects for update to authenticated
  using (bucket_id = 'blocus-files' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'blocus-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users delete own Blocus files" on storage.objects;
create policy "Users delete own Blocus files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'blocus-files' and (storage.foldername(name))[1] = auth.uid()::text);

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_app_state'
  ) then
    alter publication supabase_realtime add table public.user_app_state;
  end if;
end $$;
