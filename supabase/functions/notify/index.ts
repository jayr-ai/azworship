// AZWorship "notify" Edge Function: sends Web Push notifications to team members.
// One file, no libraries: Web Push encryption (RFC 8291) and VAPID (RFC 8292) use Web Crypto,
// and the database is read with plain REST calls.
//
// Deploy: Supabase Dashboard > Edge Functions > Deploy a new function > Via Editor,
// name it "notify", paste this file, Deploy.
// Secrets (Edge Functions > Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// POST body (JSON), sent by the app with the user's sign-in token:
//   { kind: 'test' }                                    -> your own devices
//   { kind: 'setlist', setlistId, change: 'published' | 'changed' } -> whole team (directors/editors only)
//   { kind: 'roster', setlistId, rosterIds?: string[] } -> the people asked to serve (directors/editors only)
//   { kind: 'response', rosterId }                      -> directors/editors, after a member answers

const VAPID_SUBJECT = 'https://jayr-ai.github.io/azworship/';
const enc = new TextEncoder();

// ---------- base64url ----------
export function b64u(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s: string): Uint8Array {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
}
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// ---------- VAPID (RFC 8292) ----------
export async function vapidHeader(endpoint: string, publicKey: string, privateKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const pub = unb64u(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: VAPID_SUBJECT })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

// ---------- payload encryption (RFC 8291, aes128gcm) ----------
export async function encryptPayload(p256dh: string, auth: string, plaintext: Uint8Array): Promise<Uint8Array> {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  const local = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
/** Returns the push service's HTTP status (201 = sent, 404/410 = device gone). */
export async function sendPush(sub: PushSub, payload: unknown, vapidPublic: string, vapidPrivate: string): Promise<number> {
  const body = await encryptPayload(sub.keys.p256dh, sub.keys.auth, enc.encode(JSON.stringify(payload)));
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, vapidPublic, vapidPrivate),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body,
  });
  await res.body?.cancel();
  return res.status;
}

// ---------- the function ----------
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

interface Member { id: string; team_id: string; user_id: string; role: string; display_name: string }
interface Note { title: string; body: string; url: string; tag: string }

function niceDate(d: string | null): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

export async function handle(req: Request, env: (k: string) => string | undefined): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const url = env('SUPABASE_URL')!;
  const service = env('SUPABASE_SERVICE_ROLE_KEY')!;
  const anon = env('SUPABASE_ANON_KEY')!;
  const vPub = env('VAPID_PUBLIC_KEY');
  const vPriv = env('VAPID_PRIVATE_KEY');
  if (!vPub || !vPriv) return json(500, { error: 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY secrets are not set' });

  const db = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
    if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  };

  // Who is calling?
  const who = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: req.headers.get('Authorization') ?? '' } });
  if (!who.ok) return json(401, { error: 'Not signed in' });
  const userId = (await who.json()).id as string;
  const me = ((await db(`members?user_id=eq.${userId}&select=id,team_id,user_id,role,display_name&order=created_at&limit=1`)) as Member[])[0];
  if (!me) return json(403, { error: 'Not in a team' });
  const isEditor = me.role === 'director' || me.role === 'editor';

  let input: Record<string, unknown>;
  try {
    input = await req.json();
  } catch {
    return json(400, { error: 'Bad JSON' });
  }
  const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const base = VAPID_SUBJECT;
  /** member id -> notification */
  const out = new Map<string, Note>();

  if (input.kind === 'test') {
    out.set(me.id, { title: 'AZWorship', body: 'Notifications are working on this device.', url: base, tag: 'test' });
  } else if (input.kind === 'setlist' || input.kind === 'roster') {
    if (!isEditor) return json(403, { error: 'Only directors and editors can notify the team' });
    const setlistId = uuid(input.setlistId);
    const set = setlistId && ((await db(`setlists?id=eq.${setlistId}&team_id=eq.${me.team_id}&select=id,name,service_date,published`)) as { id: string; name: string; service_date: string | null; published: boolean }[])[0];
    if (!set) return json(404, { error: 'Setlist not found. Sync first.' });
    const when = niceDate(set.service_date);
    const link = `${base}#/sets/${set.id}`;
    if (input.kind === 'setlist') {
      if (!set.published) return json(400, { error: 'Publish the setlist first' });
      const all = (await db(`members?team_id=eq.${me.team_id}&id=neq.${me.id}&select=id`)) as { id: string }[];
      const title = input.change === 'changed' ? `Setlist updated: ${set.name}` : `New setlist: ${set.name}`;
      for (const m of all) out.set(m.id, { title, body: when ? `${when}. Tap to open.` : 'Tap to open.', url: link, tag: `set-${set.id}` });
    } else {
      const ids = Array.isArray(input.rosterIds) ? input.rosterIds.map(uuid).filter(Boolean) : null;
      let rows = (await db(`setlist_roster?setlist_id=eq.${set.id}&select=id,member_id,position,status`)) as { id: string; member_id: string; position: string | null; status: string }[];
      if (ids) rows = rows.filter((r) => ids.includes(r.id));
      for (const r of rows) {
        out.set(r.member_id, {
          title: `${when || set.name}: can you serve?`,
          body: `You're on ${r.position || 'the team'} for ${set.name}${when ? ` (${when})` : ''}. Tap to confirm or decline.`,
          url: `${base}#/sets`,
          tag: `roster-${set.id}`,
        });
      }
      if (rows.length) await db(`setlist_roster?id=in.(${rows.map((r) => r.id).join(',')})`, { method: 'PATCH', body: JSON.stringify({ notified_at: new Date().toISOString() }), headers: { Prefer: 'return=minimal' } });
    }
  } else if (input.kind === 'response') {
    const rosterId = uuid(input.rosterId);
    const r = rosterId && ((await db(`setlist_roster?id=eq.${rosterId}&member_id=eq.${me.id}&select=status,note,position,setlists(id,name,service_date)`)) as { status: string; note: string | null; position: string | null; setlists: { id: string; name: string; service_date: string | null } }[])[0];
    if (!r) return json(404, { error: 'Request not found' });
    const leads = (await db(`members?team_id=eq.${me.team_id}&role=in.(director,editor)&id=neq.${me.id}&select=id`)) as { id: string }[];
    const when = niceDate(r.setlists.service_date) || r.setlists.name;
    const yes = r.status === 'confirmed';
    for (const m of leads) {
      out.set(m.id, {
        title: yes ? `✅ ${me.display_name} confirmed` : `❌ ${me.display_name} can't make it`,
        body: `${when}${r.position ? ` (${r.position})` : ''}${r.note ? `: ${r.note}` : ''}`,
        url: `${base}#/sets/${r.setlists.id}`,
        tag: `resp-${rosterId}`,
      });
    }
  } else return json(400, { error: 'Unknown kind' });

  if (!out.size) return json(200, { sent: 0, devices: 0, noDevice: [] });
  const subs = (await db(`push_subscriptions?member_id=in.(${[...out.keys()].join(',')})&select=id,member_id,subscription`)) as { id: string; member_id: string; subscription: PushSub }[];
  let sent = 0;
  const gone: string[] = [];
  const failed: number[] = [];
  await Promise.all(
    subs.map(async (s) => {
      try {
        const status = await sendPush(s.subscription, out.get(s.member_id), vPub, vPriv);
        if (status >= 200 && status < 300) sent++;
        else if (status === 404 || status === 410) gone.push(s.id);
        else failed.push(status);
      } catch {
        failed.push(0);
      }
    }),
  );
  if (gone.length) await db(`push_subscriptions?id=in.(${gone.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  const withDevice = new Set(subs.filter((s) => !gone.includes(s.id)).map((s) => s.member_id));
  return json(200, { sent, devices: subs.length - gone.length, failed, people: out.size, noDevice: [...out.keys()].filter((id) => !withDevice.has(id)) });
}

declare const Deno: { serve: (h: (r: Request) => Promise<Response>) => void; env: { get: (k: string) => string | undefined } } | undefined;
if (typeof Deno !== 'undefined') Deno.serve((req) => handle(req, (k) => Deno!.env.get(k)).catch((e) => json(500, { error: String(e?.message ?? e) })));
