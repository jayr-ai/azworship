// Team roster per setlist (who serves, confirm / decline) and phone notifications.
// Online features: they need a Supabase team; they hide themselves otherwise.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  addToRoster, cloudEnabled, listMembers, listRoster, myRequests, removeFromRoster, respondToRoster, updateRoster,
  type MyRequest, type RosterRow, type TeamMember,
} from '../cloud';
import { notify, pushState, type NotifyResult } from '../push';
import { formatServiceDate } from '../repo';
import { useSession } from '../hooks';

export const POSITIONS = ['Worship leader', 'Vocals', 'Acoustic guitar', 'Electric guitar', 'Keys', 'Bass', 'Drums', 'Music director', 'Sound', 'Projection'];

const STATUS: Record<RosterRow['status'], { icon: string; label: string }> = {
  invited: { icon: '❔', label: 'Waiting' },
  confirmed: { icon: '✅', label: 'Confirmed' },
  declined: { icon: '❌', label: "Can't make it" },
};

function ago(iso: string | null): string {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function describeNotify(r: NotifyResult, names?: Map<string, string>): string {
  const missing = r.noDevice.length;
  const who = names ? r.noDevice.map((id) => names.get(id)).filter(Boolean).join(', ') : '';
  let s = r.sent ? `Sent to ${r.sent} device${r.sent === 1 ? '' : 's'}.` : 'Nobody has notifications turned on yet.';
  if (missing && r.sent) s += ` ${missing} ${missing === 1 ? 'person has' : 'people have'} notifications off${who ? ` (${who})` : ''}: tell them in person or by chat.`;
  else if (missing && who) s += ` (${who})`;
  return s;
}

/** Director/editor: build the roster for a setlist and send requests. */
export function RosterPanel({ setlistId, published }: { setlistId: string; published: boolean }) {
  const session = useSession();
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [adding, setAdding] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await listRoster(setlistId));
    } catch (e) {
      const m = (e as Error).message;
      setErr(/setlist_roster|schema cache|does not exist/i.test(m) ? 'The team roster is not set up in Supabase yet (run supabase/migrations/002_roster_push.sql).' : m);
      setRows([]);
    }
  }, [setlistId]);
  useEffect(() => {
    void load();
    listMembers().then(setMembers).catch(() => {});
  }, [load]);

  if (!cloudEnabled || !session) return null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const inRoster = new Set((rows ?? []).map((r) => r.member_id));
  const available = members.filter((m) => !inRoster.has(m.id));
  const waiting = (rows ?? []).filter((r) => r.status === 'invited');
  const notAsked = waiting.filter((r) => !r.notified_at);
  const names = new Map((rows ?? []).map((r) => [r.member_id, r.members?.display_name ?? '']));
  const counts = { confirmed: (rows ?? []).filter((r) => r.status === 'confirmed').length, declined: (rows ?? []).filter((r) => r.status === 'declined').length };

  const add = (memberId: string) =>
    run(async () => {
      const m = members.find((x) => x.id === memberId);
      await addToRoster(setlistId, memberId, m?.instrument ?? null);
      setAdding('');
      await load();
    });
  const ask = (targets: RosterRow[]) =>
    run(async () => {
      const r = await notify({ kind: 'roster', setlistId, rosterIds: targets.map((t) => t.id) });
      setMsg(describeNotify(r, names));
      await load();
    });

  return (
    <section className="card roster">
      <div className="row between">
        <h3>👥 Team for this service</h3>
        {rows && rows.length > 0 && <span className="muted small">✅ {counts.confirmed} · ❔ {waiting.length} · ❌ {counts.declined}</span>}
      </div>
      {rows === null ? (
        <p className="muted small">Loading…</p>
      ) : (
        <ul className="roster-list">
          {rows.map((r) => (
            <li key={r.id} className={`roster-row st-${r.status}`}>
              <span className="roster-status" title={STATUS[r.status].label}>{STATUS[r.status].icon}</span>
              <div className="grow">
                <div className="roster-name">{r.members?.display_name ?? 'Member'}</div>
                <div className="muted small">
                  {r.status === 'invited' ? (r.notified_at ? `Asked ${ago(r.notified_at)}` : 'Not asked yet') : `${STATUS[r.status].label} ${ago(r.responded_at)}`}
                  {r.note ? `: "${r.note}"` : ''}
                </div>
              </div>
              <input
                className="roster-pos"
                list="roster-positions"
                defaultValue={r.position ?? ''}
                placeholder="Role"
                aria-label={`Role for ${r.members?.display_name}`}
                onBlur={(e) => e.target.value !== (r.position ?? '') && void run(async () => { await updateRoster(r.id, { position: e.target.value || null }); await load(); })}
              />
              <select
                className="roster-set"
                aria-label="Change status"
                value={r.status}
                onChange={(e) => void run(async () => { await updateRoster(r.id, { status: e.target.value as RosterRow['status'] }); await load(); })}
              >
                <option value="invited">❔</option>
                <option value="confirmed">✅</option>
                <option value="declined">❌</option>
              </select>
              <button className="btn ghost small" aria-label={`Remove ${r.members?.display_name}`} onClick={() => void run(async () => { await removeFromRoster(r.id); await load(); })}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <datalist id="roster-positions">{POSITIONS.map((p) => <option key={p} value={p} />)}</datalist>
      <div className="row wrap">
        <select value={adding} onChange={(e) => e.target.value && void add(e.target.value)} disabled={busy || !available.length}>
          <option value="">{available.length ? '＋ Add a person…' : members.length ? 'Everyone is added' : 'No team members yet'}</option>
          {available.map((m) => <option key={m.id} value={m.id}>{m.display_name}{m.instrument ? ` (${m.instrument})` : ''}</option>)}
        </select>
        {waiting.length > 0 && (
          <button className="btn primary" disabled={busy} onClick={() => void ask(notAsked.length ? notAsked : waiting)}>
            📣 {notAsked.length ? `Ask ${notAsked.length} ${notAsked.length === 1 ? 'person' : 'people'}` : `Remind ${waiting.length} waiting`}
          </button>
        )}
      </div>
      {!published && waiting.length > 0 && <p className="muted small">People you ask can see their request even while the setlist is a draft. They see the songs once you publish.</p>}
      {busy && <p className="muted small">Working…</p>}
      {msg && <p className="small ok-text">{msg}</p>}
      {err && <p className="error small">{err}</p>}
    </section>
  );
}

/** Member: read-only list of who is serving. */
export function RosterView({ setlistId }: { setlistId: string }) {
  const session = useSession();
  const [rows, setRows] = useState<RosterRow[]>([]);
  useEffect(() => {
    if (session) listRoster(setlistId).then(setRows).catch(() => {});
  }, [setlistId, session]);
  if (!rows.length) return null;
  return (
    <section className="card roster">
      <h3>👥 Who's serving</h3>
      <ul className="roster-list">
        {rows.filter((r) => r.status !== 'declined').map((r) => (
          <li key={r.id} className="roster-row">
            <span className="roster-status">{STATUS[r.status].icon}</span>
            <div className="grow roster-name">{r.members?.display_name}</div>
            <span className="muted small">{r.position}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Tell the team" after publishing or changing a setlist. */
export function NotifyTeam({ setlistId, justPublished, onDone }: { setlistId: string; justPublished: boolean; onDone?: () => void }) {
  const session = useSession();
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [msg, setMsg] = useState('');
  if (!cloudEnabled || !session) return null;
  const send = async () => {
    setState('busy');
    try {
      const { syncNow } = await import('../cloud');
      await syncNow();
      setMsg(describeNotify(await notify({ kind: 'setlist', setlistId, change: justPublished ? 'published' : 'changed' })));
    } catch (e) {
      setMsg((e as Error).message);
    }
    setState('done');
  };
  if (state === 'done') return <p className="small ok-text notify-msg">{msg} <button className="btn ghost small" onClick={() => { setState('idle'); onDone?.(); }}>OK</button></p>;
  return justPublished ? (
    <div className="notify-banner">
      <span>Published. Tell the team?</span>
      <button className="btn primary small" disabled={state === 'busy'} onClick={() => void send()}>🔔 Notify everyone</button>
      <button className="btn ghost small" onClick={onDone}>Not now</button>
    </div>
  ) : (
    <button className="btn small" disabled={state === 'busy'} onClick={() => void send()} title="Send a notification that this setlist changed">🔔 Notify team of changes</button>
  );
}

/** Member's upcoming requests, with Confirm / Can't make it. Shown on the Setlists page. */
export function MyRequests() {
  const session = useSession();
  const [rows, setRows] = useState<MyRequest[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [push, setPush] = useState<string>('');
  const load = useCallback(() => {
    myRequests().then(setRows).catch(() => {});
  }, []);
  useEffect(() => {
    if (!session) return;
    load();
    void pushState().then(setPush);
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [session, load]);
  if (!cloudEnabled || !session || !rows.length) return null;

  const answer = async (r: MyRequest, status: 'confirmed' | 'declined') => {
    let note: string | null = null;
    if (status === 'declined') {
      const n = prompt("Sorry you can't make it. Add a short note for the MD? (optional)", '');
      if (n === null) return;
      note = n.trim() || null;
    }
    setBusy(r.id);
    setErr('');
    try {
      await respondToRoster(r.id, status, note);
      load();
      void notify({ kind: 'response', rosterId: r.id }).catch(() => {}); // tell the MD; fine if it fails
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="card my-requests">
      <h3>🙋 You're asked to serve</h3>
      <ul className="roster-list">
        {rows.map((r) => (
          <li key={r.id} className={`roster-row st-${r.status}`}>
            <div className="grow">
              <div className="roster-name">
                {r.setlists ? <Link to={`/sets/${r.setlists.id}`}>{formatServiceDate(r.setlists.service_date) || r.setlists.name}</Link> : 'Service'}
                {r.position ? <span className="muted"> · {r.position}</span> : null}
              </div>
              <div className="muted small">{r.setlists?.name}{r.status !== 'invited' ? ` · ${STATUS[r.status].icon} ${STATUS[r.status].label}` : ''}</div>
            </div>
            {r.status === 'invited' ? (
              <>
                <button className="btn primary small" disabled={busy === r.id} onClick={() => void answer(r, 'confirmed')}>✅ I'm in</button>
                <button className="btn small" disabled={busy === r.id} onClick={() => void answer(r, 'declined')}>Can't make it</button>
              </>
            ) : (
              <button className="btn ghost small" disabled={busy === r.id} onClick={() => void answer(r, r.status === 'confirmed' ? 'declined' : 'confirmed')}>
                {r.status === 'confirmed' ? "Can't make it now" : "I can make it now"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {err && <p className="error small">{err}</p>}
      {push === 'off' && <p className="muted small">Get these as phone notifications: <Link to="/settings?tab=team">Settings → Team & Sync → Notifications</Link></p>}
    </section>
  );
}
