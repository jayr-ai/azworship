-- AZWorship 002: team roster per setlist (confirm / decline) and Web Push subscriptions.
-- Run once in Supabase: Dashboard > SQL Editor > paste > Run. Safe to run again.

-- ---------- roster ----------
create table if not exists public.setlist_roster (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  setlist_id uuid not null references public.setlists(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  position text,                       -- "Keys", "Lead vocal", ...
  status text not null default 'invited' check (status in ('invited', 'confirmed', 'declined')),
  note text,                           -- the member's reply ("away that week")
  notified_at timestamptz,             -- when the request was last sent
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (setlist_id, member_id)
);
create index if not exists setlist_roster_member_idx on public.setlist_roster(member_id);

alter table public.setlist_roster enable row level security;

-- Directors/editors see everything; members see the roster of published setlists, plus their own rows.
drop policy if exists roster_read on public.setlist_roster;
create policy roster_read on public.setlist_roster for select using (
  public.is_team_editor(team_id)
  or (public.is_team_member(team_id) and (
    exists (select 1 from public.setlists s where s.id = setlist_id and s.published)
    or member_id in (select id from public.members where user_id = auth.uid())
  ))
);
drop policy if exists roster_write on public.setlist_roster;
create policy roster_write on public.setlist_roster for all
  using (public.is_team_editor(team_id)) with check (public.is_team_editor(team_id));

-- A member answers their own request (and only the status/note of it).
create or replace function public.respond_roster(p_id uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('confirmed', 'declined') then raise exception 'Answer must be confirmed or declined'; end if;
  update setlist_roster r set status = p_status, note = nullif(trim(coalesce(p_note, '')), ''), responded_at = now()
  where r.id = p_id and r.member_id in (select id from members where user_id = auth.uid());
  if not found then raise exception 'Not your request'; end if;
end $$;

-- Members set their own instrument / name (shown when the MD builds the roster).
create or replace function public.set_my_profile(p_display_name text, p_instrument text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update members set
    display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
    instrument = nullif(trim(coalesce(p_instrument, '')), '')
  where user_id = auth.uid();
end $$;

-- ---------- push subscriptions ----------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  device text,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_member_idx on public.push_subscriptions(member_id);

alter table public.push_subscriptions enable row level security;
-- Only your own devices. The notify function reads the rest with the server key.
drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and member_id in (select id from public.members where user_id = auth.uid()));

grant execute on function public.respond_roster(uuid, text, text), public.set_my_profile(text, text) to authenticated;
