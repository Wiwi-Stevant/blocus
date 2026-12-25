-- Blocus classes MVP.
-- Exécuter après schema.sql dans Supabase SQL Editor.

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  invite_code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.class_members (
  class_id uuid not null references public.classes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (class_id,user_id)
);

create table if not exists public.class_syntheses (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  title text not null,
  course text,
  notes text,
  link text,
  storage_path text,
  created_at timestamptz not null default now()
);
alter table public.class_syntheses add column if not exists source_had_file boolean not null default false;

create table if not exists public.class_quizzes (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  title text not null,
  course text,
  kind text not null default 'quiz',
  source_url text,
  html_content text,
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.class_quizzes add column if not exists html_content text;

alter table public.class_syntheses drop constraint if exists class_syntheses_http_link;
alter table public.class_syntheses add constraint class_syntheses_http_link
  check (link is null or (btrim(link)=link and link ~* '^https?://'));

alter table public.class_quizzes drop constraint if exists class_quizzes_http_source_url;
alter table public.class_quizzes add constraint class_quizzes_http_source_url
  check (source_url is null or (btrim(source_url)=source_url and source_url ~* '^https?://'));

create table if not exists public.class_timer_state (
  class_id uuid primary key references public.classes(id) on delete cascade,
  duration_seconds integer not null default 1500,
  remaining_seconds integer not null default 1500,
  running boolean not null default false,
  ends_at timestamptz,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

create or replace function public.is_class_member(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (
  select 1 from public.class_members
  where class_id=p_class_id and user_id=auth.uid()
) $$;

create or replace function public.is_class_owner(p_class_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (
  select 1 from public.classes
  where id=p_class_id and owner_id=auth.uid()
) $$;

alter table public.classes enable row level security;
alter table public.class_members enable row level security;
alter table public.class_syntheses enable row level security;
alter table public.class_quizzes enable row level security;
alter table public.class_timer_state enable row level security;

drop policy if exists "Class members read classes" on public.classes;
create policy "Class members read classes"
  on public.classes for select using (public.is_class_member(id));

drop policy if exists "Class owner updates class" on public.classes;
create policy "Class owner updates class"
  on public.classes for update using (owner_id=auth.uid()) with check (owner_id=auth.uid());

drop policy if exists "Class owner deletes class" on public.classes;
create policy "Class owner deletes class"
  on public.classes for delete using (owner_id=auth.uid());

drop policy if exists "Members read membership" on public.class_members;
create policy "Members read membership"
  on public.class_members for select using (
    user_id=auth.uid()
    or public.is_class_member(class_id)
  );

drop policy if exists "Class members read each other's profiles" on public.profiles;
create policy "Class members read each other's profiles"
  on public.profiles for select using (
    id=auth.uid()
    or exists (
      select 1
      from public.class_members cm
      where cm.user_id=profiles.id
        and public.is_class_member(cm.class_id)
    )
  );

drop policy if exists "Owner deletes membership" on public.class_members;
create policy "Owner deletes membership"
  on public.class_members for delete using (public.is_class_owner(class_id) or user_id=auth.uid());

drop policy if exists "Members read class syntheses" on public.class_syntheses;
create policy "Members read class syntheses"
  on public.class_syntheses for select using (public.is_class_member(class_id));

drop policy if exists "Members add class syntheses" on public.class_syntheses;
create policy "Members add class syntheses"
  on public.class_syntheses for insert with check (
    uploaded_by=auth.uid()
    and exists (
      select 1 from public.class_members
      where class_members.class_id=class_syntheses.class_id
        and class_members.user_id=auth.uid()
    )
  );

drop policy if exists "Owners or uploaders delete syntheses" on public.class_syntheses;
create policy "Owners or uploaders delete syntheses"
  on public.class_syntheses for delete using (public.is_class_owner(class_id) or uploaded_by=auth.uid());

drop policy if exists "Members read class quizzes" on public.class_quizzes;
create policy "Members read class quizzes"
  on public.class_quizzes for select using (public.is_class_member(class_id));

drop policy if exists "Members add class quizzes" on public.class_quizzes;
create policy "Members add class quizzes"
  on public.class_quizzes for insert with check (
    uploaded_by=auth.uid()
    and exists (
      select 1 from public.class_members
      where class_members.class_id=class_quizzes.class_id
        and class_members.user_id=auth.uid()
    )
  );

drop policy if exists "Owners or uploaders delete quizzes" on public.class_quizzes;
create policy "Owners or uploaders delete quizzes"
  on public.class_quizzes for delete using (public.is_class_owner(class_id) or uploaded_by=auth.uid());

drop policy if exists "Members read timer" on public.class_timer_state;
create policy "Members read timer"
  on public.class_timer_state for select using (public.is_class_member(class_id));

drop policy if exists "Members upsert timer" on public.class_timer_state;
create policy "Members upsert timer"
  on public.class_timer_state for insert with check (public.is_class_member(class_id));

drop policy if exists "Members update timer" on public.class_timer_state;
create policy "Members update timer"
  on public.class_timer_state for update using (public.is_class_member(class_id)) with check (public.is_class_member(class_id));

create or replace function public.create_class(p_name text)
returns table(class_id uuid, invite_code text)
language plpgsql
security definer
set search_path=public
as $$
declare v_id uuid; v_code text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if btrim(coalesce(p_name,''))='' then
    raise exception 'Name required';
  end if;
  loop
    v_code=upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
    exit when not exists(select 1 from public.classes where classes.invite_code=v_code);
  end loop;
  v_id=gen_random_uuid();
  insert into public.classes(id,owner_id,name,invite_code) values(v_id,auth.uid(),btrim(p_name),v_code);
  insert into public.class_members(class_id,user_id,role) values(v_id,auth.uid(),'owner');
  insert into public.class_timer_state(class_id) values(v_id);
  return query select v_id,v_code;
end;
$$;

create or replace function public.join_class(p_code text)
returns uuid
language plpgsql
security definer
set search_path=public
as $$
declare v_class_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  select id into v_class_id from public.classes where invite_code=upper(btrim(p_code));
  if v_class_id is null then
    raise exception 'Invalid class identifier';
  end if;
  insert into public.class_members(class_id,user_id,role)
  values(v_class_id,auth.uid(),'member')
  on conflict(class_id,user_id) do nothing;
  return v_class_id;
end;
$$;

create or replace function public.leave_class(p_class_id uuid)
returns void
language plpgsql
security definer
set search_path=public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if exists(select 1 from public.classes where id=p_class_id and owner_id=auth.uid()) then
    raise exception 'The creator must delete the class';
  end if;
  delete from public.class_members
  where class_id=p_class_id and user_id=auth.uid();
end;
$$;

create or replace function public.set_class_timer_duration(p_class_id uuid, p_duration_seconds integer)
returns void
language plpgsql
security definer
set search_path=public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_class_owner(p_class_id) then
    raise exception 'Only the class creator can change the timer duration';
  end if;
  if p_duration_seconds < 60 or p_duration_seconds > 10800 then
    raise exception 'Duration must be between 1 and 180 minutes';
  end if;
  update public.class_timer_state
  set duration_seconds=p_duration_seconds,
      remaining_seconds=p_duration_seconds,
      running=false,
      ends_at=null,
      updated_by=auth.uid(),
      updated_at=now()
  where class_id=p_class_id;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='class_timer_state'
  ) then alter publication supabase_realtime add table public.class_timer_state; end if;
end $$;

grant select, insert, update, delete on public.classes to authenticated;
grant select on public.profiles to authenticated;
grant select, insert, delete on public.class_members to authenticated;
grant select, insert, delete on public.class_syntheses to authenticated;
grant select, insert, delete on public.class_quizzes to authenticated;
grant select, insert, update on public.class_timer_state to authenticated;
grant execute on function public.create_class(text) to authenticated;
grant execute on function public.join_class(text) to authenticated;
grant execute on function public.leave_class(uuid) to authenticated;
grant execute on function public.set_class_timer_duration(uuid,integer) to authenticated;
grant execute on function public.is_class_member(uuid) to authenticated;
grant execute on function public.is_class_owner(uuid) to authenticated;

-- Diagnostic SQL (session authentifiée) :
-- select auth.uid() as my_user_id;
-- select cm.* from public.class_members cm where cm.user_id=auth.uid();
-- select public.is_class_member('COLLE_ICI_UN_CLASS_ID'::uuid);

drop policy if exists "Class members read shared Blocus files" on storage.objects;
create policy "Class members read shared Blocus files"
  on storage.objects for select to authenticated
  using (
    bucket_id='blocus-files'
    and (storage.foldername(name))[1]='classes'
    and public.is_class_member((storage.foldername(name))[2]::uuid)
  );

drop policy if exists "Class members upload shared Blocus files" on storage.objects;
create policy "Class members upload shared Blocus files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id='blocus-files'
    and (storage.foldername(name))[1]='classes'
    and (storage.foldername(name))[3]=auth.uid()::text
    and public.is_class_member((storage.foldername(name))[2]::uuid)
  );

drop policy if exists "Class owners or uploaders delete shared Blocus files" on storage.objects;
create policy "Class owners or uploaders delete shared Blocus files"
  on storage.objects for delete to authenticated
  using (
    bucket_id='blocus-files'
    and (storage.foldername(name))[1]='classes'
    and (
      (storage.foldername(name))[3]=auth.uid()::text
      or public.is_class_owner((storage.foldername(name))[2]::uuid)
    )
  );
