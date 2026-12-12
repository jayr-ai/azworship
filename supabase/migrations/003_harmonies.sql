-- AZWorship: vocal harmony parts (melody + harmony notes per song), synced to the team.
-- Run once in Supabase: Dashboard > SQL Editor > paste > Run. Safe to run again.

create table if not exists public.harmonies (
  id uuid primary key,
  team_id uuid not null references public.teams(id) on delete cascade,
  song_id uuid not null references public.songs(id) on delete cascade,
  name text not null default 'Harmony',
  key text not null default 'C',
  bpm int,
  style text not null default 'worship',
  parts jsonb not null default '[]',
  markers jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);

-- Added later: which song recording the melody came from (name + length; the audio file stays on each device).
alter table public.harmonies add column if not exists recording jsonb;

drop trigger if exists harmonies_touch on public.harmonies;
create trigger harmonies_touch before insert or update on public.harmonies for each row execute function public.touch_updated_at();
create index if not exists harmonies_sync_idx on public.harmonies (team_id, updated_at);
create index if not exists harmonies_song_idx on public.harmonies (song_id);

-- Everyone in the team can read (so backup vocals can practise); directors and editors write.
alter table public.harmonies enable row level security;
drop policy if exists harmonies_read on public.harmonies;
create policy harmonies_read on public.harmonies for select using (public.is_team_member(team_id));
drop policy if exists harmonies_write on public.harmonies;
create policy harmonies_write on public.harmonies for all using (public.is_team_editor(team_id)) with check (public.is_team_editor(team_id));
