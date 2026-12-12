// Supabase auth + team membership + sync. Everything here is optional: with no
// VITE_SUPABASE_* env vars the app runs fully local on one device.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { db, OPTIONAL_TABLES, SYNCED_TABLES, type SyncedTable } from './db';
import { getLocal, setLocal } from './prefs';
import { getSession, type TeamSession } from './repo';
import { onSyncRequested } from './syncBus';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null =
  url && anon ? createClient(url, anon, {
    auth: { persistSession: true, autoRefreshToken: true, flowType: 'pkce' },
    global: { fetch: (...a: Parameters<typeof fetch>) => fetch(...a) }, // late-bound (lets tests stub fetch)
  }) : null;

export const cloudEnabled = !!supabase;

// ---------- column mapping ----------
const TABLE_NAME: Record<SyncedTable, string> = {
  folders: 'folders', songs: 'songs', arrangements: 'arrangements', setlists: 'setlists', setlistItems: 'setlist_items', harmonies: 'harmonies',
};

/** The server does not have this table yet (its migration has not been run). */
const isMissingTable = (msg: string) => /does not exist|could not find the table|PGRST205|42P01/i.test(msg);

/** Run one table's sync step; a table added later whose SQL is not run yet is skipped, not fatal. */
async function optional<T>(t: SyncedTable, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    const r = await fn();
    if (OPTIONAL_TABLES.has(t)) await setLocal(`missingTable:${t}`, false);
    return r;
  } catch (e) {
    if (OPTIONAL_TABLES.has(t) && isMissingTable((e as Error).message)) {
      await setLocal(`missingTable:${t}`, true);
      return fallback;
    }
    throw e;
  }
}

const toSnake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const toCamel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function toRemote(row: Record<string, unknown>, teamId: string): Record<string, unknown> {
  const out: Record<string, unknown> = { team_id: teamId };
  for (const [k, v] of Object.entries(row)) {
    if (k === 'dirty' || k === 'updatedAt') continue; // server sets updated_at
    out[toSnake(k)] = v;
  }
  return out;
}

function fromRemote(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { dirty: 0 };
  for (const [k, v] of Object.entries(row)) {
    if (k === 'team_id' || k === 'updated_by') continue;
    out[toCamel(k)] = v;
  }
  return out;
}

// ---------- auth & membership ----------
export async function sendEmailCode(email: string): Promise<void> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: window.location.origin + window.location.pathname },
  });
  if (error) throw error;
}

/** Sign in with the password set on another device (no email needed, so no email rate limit). */
export async function signInWithPassword(email: string, password: string): Promise<void> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password. Set the password first on a device where you are already signed in.' : error.message);
}

/** Add or change the password of the signed-in account. */
export async function setAccountPassword(password: string): Promise<void> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  if (password.length < 8) throw new Error('Use at least 8 characters.');
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function verifyEmailCode(email: string, token: string): Promise<void> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  // The free Supabase email only has a link. Pasting that link works too (handy in the Mac app
  // and on iPhone, where email links open Safari instead of the installed app).
  const t = token.trim();
  if (/^https?:\/\//.test(t)) {
    const u = new URL(t);
    const tokenHash = u.searchParams.get('token') ?? u.searchParams.get('token_hash');
    const type = (u.searchParams.get('type') ?? 'magiclink') as 'magiclink' | 'signup' | 'email';
    if (!tokenHash) throw new Error('That link has no sign-in token. Copy the whole "Sign in" link from the email.');
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) throw error;
    return;
  }
  const { error } = await supabase.auth.verifyOtp({ email, token: t, type: 'email' });
  if (error) throw error;
}

async function loadMembership(): Promise<TeamSession | null> {
  if (!supabase) return null;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return null;
  const { data, error } = await supabase
    .from('members')
    .select('id, role, display_name, team_id, teams(name, invite_code)')
    .eq('user_id', u.user.id)
    .order('created_at', { ascending: true })
    .limit(1);
  if (error) throw error;
  const m = data?.[0] as unknown as
    | { id: string; role: TeamSession['role']; display_name: string; team_id: string; teams: { name: string; invite_code: string } | null }
    | undefined;
  if (!m) return null;
  const s: TeamSession = {
    teamId: m.team_id,
    teamName: m.teams?.name ?? 'Team',
    memberId: m.id,
    role: m.role,
    displayName: m.display_name,
    inviteCode: m.role === 'director' || m.role === 'editor' ? m.teams?.invite_code : undefined,
  };
  await setLocal('session', s);
  return s;
}

export async function refreshMembership(): Promise<TeamSession | null> {
  try {
    return await loadMembership();
  } catch {
    return getSession();
  }
}

export async function signedInEmail(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user?.email ?? (data.user ? '(guest device)' : null);
}

export async function createTeam(teamName: string, displayName: string): Promise<TeamSession> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  const { error } = await supabase.rpc('create_team', { p_team_name: teamName, p_display_name: displayName });
  if (error) throw error;
  const s = await loadMembership();
  if (!s) throw new Error('Team created but membership not found.');
  // A new team starts empty on the server: push everything already on this device.
  await markAllDirty();
  return s;
}

export async function joinTeam(inviteCode: string, displayName: string): Promise<TeamSession> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) {
    const { error } = await supabase.auth.signInAnonymously();
    if (error) throw new Error('Could not start a device session: ' + error.message);
  }
  const { error } = await supabase.rpc('join_team', { p_invite_code: inviteCode.trim().toUpperCase(), p_display_name: displayName });
  if (error) throw error;
  const s = await loadMembership();
  if (!s) throw new Error('Joined, but membership not found.');
  await setLocal('syncCursor', {});
  return s;
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut();
  await setLocal('session', null);
  await setLocal('syncCursor', {});
}

async function markAllDirty() {
  for (const t of SYNCED_TABLES) await db.table(t).toCollection().modify({ dirty: 1 });
  await db.songVersions.toCollection().modify({ dirty: 1 });
}

export interface TeamMember {
  id: string;
  display_name: string;
  role: TeamSession['role'];
  instrument: string | null;
  created_at: string;
}

export async function listMembers(): Promise<TeamMember[]> {
  if (!supabase) return [];
  const s = await getSession();
  if (!s) return [];
  const { data, error } = await supabase.from('members').select('id, display_name, role, instrument, created_at').eq('team_id', s.teamId).order('created_at');
  if (error) throw error;
  return data as TeamMember[];
}

export async function setMemberRole(memberId: string, role: TeamSession['role']): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('members').update({ role }).eq('id', memberId);
  if (error) throw error;
}

export async function removeMember(memberId: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('members').delete().eq('id', memberId);
  if (error) throw error;
}

export async function rotateInviteCode(): Promise<string> {
  if (!supabase) throw new Error('Cloud sync is not configured.');
  const { data, error } = await supabase.rpc('rotate_invite_code');
  if (error) throw error;
  await loadMembership();
  return data as string;
}

export async function fetchRemoteVersions(songId: string) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('song_versions')
    .select('id, song_id, content, meta, edited_by, created_at')
    .eq('song_id', songId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []).map((r) => fromRemote(r as Record<string, unknown>));
}

// ---------- sync ----------
export interface SyncResult {
  status: 'ok' | 'local' | 'offline' | 'error';
  pulled: Partial<Record<SyncedTable, number>>;
  pushed: number;
  message?: string;
  at: string;
}

let running: Promise<SyncResult> | null = null;

export function syncNow(): Promise<SyncResult> {
  if (!running) running = doSync().finally(() => (running = null));
  return running;
}

async function doSync(): Promise<SyncResult> {
  const at = new Date().toISOString();
  const session = await getSession();
  if (!supabase || !session) return { status: 'local', pulled: {}, pushed: 0, at };
  if (!navigator.onLine) return { status: 'offline', pulled: {}, pushed: 0, at };
  try {
    const canEdit = session.role === 'director' || session.role === 'editor';
    let pushed = 0;
    if (canEdit) {
      for (const t of SYNCED_TABLES) pushed += await optional(t, () => pushTable(t, session.teamId), 0);
      pushed += await pushVersions(session.teamId);
    } else {
      // Members cannot change team data; drop any stray local edits so they don't block pulls.
      for (const t of SYNCED_TABLES) await db.table(t).where('dirty').equals(1).modify({ dirty: 0 });
      await db.songVersions.where('dirty').equals(1).delete();
    }
    const pulled: SyncResult['pulled'] = {};
    for (const t of SYNCED_TABLES) {
      const n = await optional(t, () => pullTable(t, session.teamId), 0);
      if (n) pulled[t] = n;
    }
    const result: SyncResult = { status: 'ok', pulled, pushed, at };
    await setLocal('lastSync', result);
    return result;
  } catch (e) {
    const result: SyncResult = { status: 'error', pulled: {}, pushed: 0, at, message: (e as Error).message };
    await setLocal('lastSync', result);
    return result;
  }
}

async function pushTable(t: SyncedTable, teamId: string): Promise<number> {
  const rows = (await db.table(t).where('dirty').equals(1).toArray()) as Record<string, unknown>[];
  if (!rows.length) return 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    let { error } = await supabase!.from(TABLE_NAME[t]).upsert(chunk.map((r) => toRemote(r, teamId)));
    // A column added to a migration later (e.g. harmonies.recording): upload without it until the SQL is run again.
    const col = error && /PGRST204|could not find the '(\w+)' column/i.exec(error.message);
    if (error && col && OPTIONAL_TABLES.has(t)) {
      const name = /'(\w+)' column/.exec(error.message)?.[1];
      if (name) {
        await setLocal(`missingColumn:${t}`, true);
        ({ error } = await supabase!.from(TABLE_NAME[t]).upsert(chunk.map((r) => { const o = toRemote(r, teamId); delete o[name]; return o; })));
      }
    }
    else if (!error && OPTIONAL_TABLES.has(t)) await setLocal(`missingColumn:${t}`, false);
    if (error) throw new Error(`Upload ${t} failed: ${error.message}`);
    // Clear dirty only if the row was not edited again while uploading.
    await db.transaction('rw', db.table(t), async () => {
      for (const r of chunk) {
        const cur = (await db.table(t).get(r.id as string)) as Record<string, unknown> | undefined;
        if (cur && cur.updatedAt === r.updatedAt) await db.table(t).update(r.id as string, { dirty: 0 });
      }
    });
  }
  return rows.length;
}

async function pushVersions(teamId: string): Promise<number> {
  const rows = await db.songVersions.where('dirty').equals(1).toArray();
  if (!rows.length) return 0;
  // Only upload versions whose song exists on the server (pushed above).
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { error } = await supabase!
      .from('song_versions')
      .upsert(chunk.map((r) => ({ id: r.id, team_id: teamId, song_id: r.songId, content: r.content, meta: r.meta, edited_by: r.editedBy, created_at: r.createdAt })), { ignoreDuplicates: true });
    if (error) throw new Error(`Upload history failed: ${error.message}`);
    await db.songVersions.bulkDelete(chunk.map((r) => r.id)); // history lives on the server once uploaded
  }
  return 0;
}

async function pullTable(t: SyncedTable, teamId: string): Promise<number> {
  const cursors = await getLocal<Record<string, string>>('syncCursor', {});
  let cursor = cursors[t] ?? '1970-01-01T00:00:00Z';
  let count = 0;
  for (;;) {
    const { data, error } = await supabase!
      .from(TABLE_NAME[t])
      .select('*')
      .eq('team_id', teamId)
      .gt('updated_at', cursor)
      .order('updated_at', { ascending: true })
      .limit(500);
    if (error) throw new Error(`Download ${t} failed: ${error.message}`);
    if (!data?.length) break;
    await db.transaction('rw', db.table(t), async () => {
      for (const raw of data as Record<string, unknown>[]) {
        const row = fromRemote(raw);
        const local = (await db.table(t).get(row.id as string)) as Record<string, unknown> | undefined;
        if (local && local.dirty === 1) continue; // local edit wins, it will be pushed next
        if (!local || local.updatedAt !== row.updatedAt) count++;
        await db.table(t).put(row);
      }
    });
    cursor = (data[data.length - 1] as { updated_at: string }).updated_at;
    cursors[t] = cursor;
    await setLocal('syncCursor', cursors);
    if (data.length < 500) break;
  }
  return count;
}

/** Background sync: on start, when back online, after local edits, and every 5 minutes. */
export function startAutoSync(): () => void {
  if (!supabase) return () => {};
  const run = () => void syncNow();
  const off = onSyncRequested(run);
  window.addEventListener('online', run);
  const iv = setInterval(run, 5 * 60 * 1000);
  const onVis = () => document.visibilityState === 'visible' && run();
  document.addEventListener('visibilitychange', onVis);
  void refreshMembership().then(run);
  return () => {
    off();
    window.removeEventListener('online', run);
    document.removeEventListener('visibilitychange', onVis);
    clearInterval(iv);
  };
}

export function describeSync(r: SyncResult | null): string {
  if (!r) return 'Never synced';
  if (r.status === 'local') return 'Local only (not connected to a team)';
  if (r.status === 'offline') return 'Offline, will sync when back online';
  if (r.status === 'error') return 'Sync failed: ' + (r.message ?? 'unknown error');
  const parts = Object.entries(r.pulled).map(([t, n]) => `${n} ${t === 'setlistItems' ? 'setlist items' : t}`);
  return parts.length ? `${parts.join(', ')} updated` : 'Up to date';
}

// ---------- roster (who serves on each setlist) ----------
export type RosterStatus = 'invited' | 'confirmed' | 'declined';
export interface RosterRow {
  id: string;
  setlist_id: string;
  member_id: string;
  position: string | null;
  status: RosterStatus;
  note: string | null;
  notified_at: string | null;
  responded_at: string | null;
  members?: { display_name: string; instrument: string | null } | null;
}
const ROSTER_COLS = 'id, setlist_id, member_id, position, status, note, notified_at, responded_at, members(display_name, instrument)';

export async function listRoster(setlistId: string): Promise<RosterRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('setlist_roster').select(ROSTER_COLS).eq('setlist_id', setlistId).order('created_at');
  if (error) throw error;
  return (data ?? []) as unknown as RosterRow[];
}

export async function addToRoster(setlistId: string, memberId: string, position: string | null): Promise<void> {
  const s = await getSession();
  if (!supabase || !s) throw new Error('Not in a team');
  await syncNow(); // the setlist must exist online first
  const { error } = await supabase.from('setlist_roster').insert({ team_id: s.teamId, setlist_id: setlistId, member_id: memberId, position });
  if (error) throw new Error(/foreign key/i.test(error.message) ? 'Could not save: sync the setlist first (are you online?).' : error.message);
}

export async function updateRoster(id: string, patch: Partial<Pick<RosterRow, 'position' | 'status'>>): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('setlist_roster').update(patch).eq('id', id);
  if (error) throw error;
}

export async function removeFromRoster(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('setlist_roster').delete().eq('id', id);
  if (error) throw error;
}

export interface MyRequest extends RosterRow {
  setlists: { id: string; name: string; service_date: string | null } | null;
}
/** My roster rows for services from today on. */
export async function myRequests(): Promise<MyRequest[]> {
  const s = await getSession();
  if (!supabase || !s) return [];
  const { data, error } = await supabase
    .from('setlist_roster')
    .select('id, setlist_id, member_id, position, status, note, notified_at, responded_at, setlists(id, name, service_date)')
    .eq('member_id', s.memberId);
  if (error) throw error;
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return ((data ?? []) as unknown as MyRequest[])
    .filter((r) => !r.setlists?.service_date || r.setlists.service_date >= today)
    .sort((a, b) => (a.setlists?.service_date ?? '9').localeCompare(b.setlists?.service_date ?? '9'));
}

export async function respondToRoster(id: string, status: 'confirmed' | 'declined', note: string | null): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('respond_roster', { p_id: id, p_status: status, p_note: note });
  if (error) throw error;
}

/** Save my name/instrument on my team membership (shown to the MD when building the roster). */
export async function setMyProfile(name: string, instrument: string): Promise<void> {
  if (!supabase || !(await getSession())) return;
  await supabase.rpc('set_my_profile', { p_display_name: name, p_instrument: instrument });
}
