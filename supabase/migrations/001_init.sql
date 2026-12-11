-- AZWorship schema: teams, members, songs, arrangements, folders, setlists, history.
-- Run once in Supabase: Dashboard > SQL Editor > paste > Run.


-- ---------- teams & members ----------
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null default 'member' check (role in ('director', 'editor', 'member')),
  instrument text,
  created_at timestamptz not null default now(),
  unique (team_id, user_id)
);
create index if not exists members_user_idx on public.members(user_id);

-- Helper checks (security definer so they can read members under RLS).
create or replace function public.is_team_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where team_id = t and user_id = auth.uid());
$$;

create or replace function public.is_team_editor(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where team_id = t and user_id = auth.uid() and role in ('director', 'editor'));
$$;

create or replace function public.is_team_director(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where team_id = t and user_id = auth.uid() and role = 'director');
$$;

create or replace function public.random_invite_code() returns text
language sql volatile as $$
  -- 6 chars, no 0/O/1/I to avoid confusion.
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
  from generate_series(1, 6);
$$;

-- Create a team; caller becomes its director. Requires a non-anonymous (email) user.
create or replace function public.create_team(p_team_name text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid; code text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Sign in with email to create a team';
  end if;
  loop
    code := random_invite_code();
    exit when not exists (select 1 from teams where invite_code = code);
  end loop;
  insert into teams (name, invite_code) values (p_team_name, code) returning id into t;
  insert into members (team_id, user_id, display_name, role) values (t, auth.uid(), p_display_name, 'director');
  return t;
end $$;

-- Join with an invite code as a member (idempotent).
create or replace function public.join_team(p_invite_code text, p_display_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select id into t from teams where invite_code = upper(trim(p_invite_code));
  if t is null then raise exception 'Invite code not found'; end if;
  insert into members (team_id, user_id, display_name, role) values (t, auth.uid(), p_display_name, 'member')
  on conflict (team_id, user_id) do update set display_name = excluded.display_name;
  return t;
end $$;

create or replace function public.rotate_invite_code() returns text
language plpgsql security definer set search_path = public as $$
declare t uuid; code text;
begin
  select team_id into t from members where user_id = auth.uid() and role = 'director' limit 1;
  if t is null then raise exception 'Only the director can change the invite code'; end if;
  loop
    code := random_invite_code();
    exit when not exists (select 1 from teams where invite_code = code);
  end loop;
  update teams set invite_code = code where id = t;
  return code;
end $$;

-- ---------- content tables ----------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  new.updated_by := auth.uid();
  return new;
end $$;

create table if not exists public.folders (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null,
  position int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

create table if not exists public.songs (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  title text not null,
  artist text not null default '',
  key text not null default 'C',
  play_key text,
  capo int not null default 0,
  bpm int,
  time_signature text,
  language text,
  tags text[] not null default '{}',
  folder_ids text[] not null default '{}',
  ccli text,
  reference_url text,
  copyright text,
  notes text,
  content text not null default '',
  pad_enabled boolean not null default false,
  source_ref text,
  import_raw jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

create table if not exists public.arrangements (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  name text not null,
  sequence jsonb not null default '[]',
  is_default boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

create table if not exists public.setlists (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  name text not null,
  service_date date,
  notes text,
  published boolean not null default false,
  source_ref text,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

create table if not exists public.setlist_items (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  setlist_id uuid not null references public.setlists(id) on delete cascade,
  position int not null default 0,
  song_id uuid references public.songs(id) on delete set null,
  text text,
  arrangement_id uuid references public.arrangements(id) on delete set null,
  sequence jsonb,
  key_override text,
  capo int,
  notes text,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

create table if not exists public.song_versions (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  content text not null,
  meta jsonb not null default '{}',
  edited_by text,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['folders', 'songs', 'arrangements', 'setlists', 'setlist_items'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before insert or update on public.%I for each row execute function public.touch_updated_at()', t, t);
    execute format('create index if not exists %I_sync_idx on public.%I (team_id, updated_at)', t, t);
  end loop;
end $$;
create index if not exists song_versions_song_idx on public.song_versions (song_id, created_at desc);

-- When a setlist is published/unpublished, bump its items so members' sync picks them up.
create or replace function public.bump_items_on_publish() returns trigger
language plpgsql as $$
begin
  if new.published is distinct from old.published then
    update public.setlist_items set position = position where setlist_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists setlists_publish_bump on public.setlists;
create trigger setlists_publish_bump after update on public.setlists for each row execute function public.bump_items_on_publish();

-- ---------- row level security ----------
alter table public.teams enable row level security;
alter table public.members enable row level security;
alter table public.folders enable row level security;
alter table public.songs enable row level security;
alter table public.arrangements enable row level security;
alter table public.setlists enable row level security;
alter table public.setlist_items enable row level security;
alter table public.song_versions enable row level security;

drop policy if exists teams_read on public.teams;
create policy teams_read on public.teams for select using (public.is_team_member(id));

drop policy if exists members_read on public.members;
create policy members_read on public.members for select using (public.is_team_member(team_id));
drop policy if exists members_director_update on public.members;
create policy members_director_update on public.members for update using (public.is_team_director(team_id)) with check (public.is_team_director(team_id));
drop policy if exists members_director_delete on public.members;
create policy members_director_delete on public.members for delete using (public.is_team_director(team_id) and user_id <> auth.uid());

-- Read for any team member, write for director/editor.
do $$
declare t text;
begin
  foreach t in array array['folders', 'songs', 'arrangements', 'song_versions'] loop
    execute format('drop policy if exists %I_read on public.%I', t, t);
    execute format('create policy %I_read on public.%I for select using (public.is_team_member(team_id))', t, t);
    execute format('drop policy if exists %I_write on public.%I', t, t);
    execute format('create policy %I_write on public.%I for all using (public.is_team_editor(team_id)) with check (public.is_team_editor(team_id))', t, t);
  end loop;
end $$;

-- Setlists: members only see published ones.
drop policy if exists setlists_read on public.setlists;
create policy setlists_read on public.setlists for select
  using (public.is_team_editor(team_id) or (public.is_team_member(team_id) and published));
drop policy if exists setlists_write on public.setlists;
create policy setlists_write on public.setlists for all using (public.is_team_editor(team_id)) with check (public.is_team_editor(team_id));

drop policy if exists setlist_items_read on public.setlist_items;
create policy setlist_items_read on public.setlist_items for select using (
  public.is_team_editor(team_id)
  or (public.is_team_member(team_id) and exists (select 1 from public.setlists s where s.id = setlist_id and s.published))
);
drop policy if exists setlist_items_write on public.setlist_items;
create policy setlist_items_write on public.setlist_items for all using (public.is_team_editor(team_id)) with check (public.is_team_editor(team_id));

grant execute on function public.create_team(text, text), public.join_team(text, text), public.rotate_invite_code() to authenticated;
