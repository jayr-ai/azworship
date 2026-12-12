// Live Mode protocol, shared by the Host server, the Host console and followers.
// The server holds the full LiveState and sends a snapshot on join and after every change.
import type { ArrangementItem } from './arrangement';

export const LIVE_PORT = 7777;
export const LIVE_PROTOCOL = 1;

export interface LiveSong {
  id: string;
  title: string;
  artist: string;
  /** Written key of the chart. */
  key: string;
  bpm: number | null;
  timeSignature: string | null;
  content: string;
  /** Arrangement to follow, or null for the chart as written. */
  sequence: ArrangementItem[] | null;
  arrangementName?: string | null;
  notes?: string;
  ccli?: string | null;
  copyright?: string | null;
}

export interface LiveSetItem {
  song: LiveSong | null;
  /** Text-only item (e.g. "Prayer", "Offering"). */
  text?: string;
  /** Play key for this item, null = song's own key. */
  key: string | null;
  notes?: string;
}

export type CueTone = 'go' | 'info' | 'warn' | 'stop';

export interface LiveCue {
  id: number;
  text: string;
  tone: CueTone;
  /** Server time (ms) the cue was sent. */
  at: number;
}

export interface LiveMetro {
  running: boolean;
  bpm: number;
  timeSignature: string;
  /** Server time (ms) of beat 1 of bar 1. Beats land on startAt + n * 60000 / bpm. */
  startAt: number;
}

export interface LiveState {
  protocol: number;
  session: string;
  seq: number;
  /** Text item being shown when the current setlist item has no song. */
  text: string | null;
  song: LiveSong | null;
  /** Concert key everyone plays in (followers apply their own capo on top). */
  key: string | null;
  /** Index of the highlighted block (arrangement entry, or section when no arrangement). */
  section: number | null;
  setlist: { id?: string; name: string; items: LiveSetItem[] } | null;
  /** Position in the setlist of what is live, or null when a song was deployed outside the setlist. */
  index: number | null;
  cue: LiveCue | null;
  metro: LiveMetro;
  /** Followers show a blank screen (e.g. during prayer). */
  blank: boolean;
  /** Projector screen: lyrics, black, or the logo / welcome text. Missing on older saved state = lyrics. */
  projector?: ProjectorMode;
  /** Text on the projector's logo screen, e.g. the church name. */
  logoText?: string;
  updatedAt: number;
}

export type ProjectorMode = 'lyrics' | 'black' | 'logo';

export type HostCommand =
  | { type: 'deploy'; song: LiveSong; key?: string | null; section?: number | null }
  | { type: 'setlist'; id?: string; name: string; items: LiveSetItem[]; index?: number | null }
  | { type: 'goto'; index: number }
  | { type: 'section'; section: number | null }
  | { type: 'key'; key: string }
  | { type: 'cue'; text: string | null; tone?: CueTone }
  | { type: 'metro'; running: boolean; bpm?: number; timeSignature?: string }
  | { type: 'blank'; blank: boolean }
  | { type: 'projector'; mode: ProjectorMode; logoText?: string }
  | { type: 'clear' };

export type ClientRole = 'host' | 'follower' | 'stage';

export interface Hello {
  type: 'hello';
  protocol: number;
  role: ClientRole;
  session: string;
  clientId: string;
  name: string;
  instrument: string;
  view?: string;
}

export type ClientMessage =
  | Hello
  | { type: 'ping'; t0: number }
  | { type: 'ack'; seq: number }
  | { type: 'status'; following: boolean }
  | { type: 'cmd'; cmd: HostCommand }
  | { type: 'newSession' };

export interface PresenceInfo {
  clientId: string;
  role: ClientRole;
  name: string;
  instrument: string;
  view: string;
  ip: string;
  ackSeq: number;
  following: boolean;
  connectedAt: number;
}

export type ServerMessage =
  | { type: 'welcome'; clientId: string; host: boolean; state: LiveState; serverTime: number }
  | { type: 'state'; state: LiveState }
  | { type: 'pong'; t0: number; t1: number }
  | { type: 'presence'; clients: PresenceInfo[]; netTests: NetTestHit[] }
  | { type: 'error'; code: 'bad-session' | 'not-host' | 'bad-message' | 'protocol'; message: string };

export interface NetTestHit {
  ip: string;
  device: string;
  at: number;
}

/** Session codes are 3 digits (100-999): quick to read out and type on a phone. */
export const SESSION_CODE_RE = /^\d{3}$/;

export function makeSessionCode(rand: () => number = Math.random, avoid?: string): string {
  let n = 100 + Math.floor(rand() * 900);
  if (String(n) === avoid) n = n === 999 ? 100 : n + 1;
  return String(n);
}

export function initialLiveState(session: string, now: number): LiveState {
  return {
    protocol: LIVE_PROTOCOL,
    session,
    seq: 0,
    text: null,
    song: null,
    key: null,
    section: null,
    setlist: null,
    index: null,
    cue: null,
    metro: { running: false, bpm: 72, timeSignature: '4/4', startAt: 0 },
    blank: false,
    updatedAt: now,
  };
}

/** Lead time so every follower receives a metronome start before beat 1. */
export const METRO_LEAD_MS = 600;

function showItem(s: LiveState, index: number, now: number): LiveState {
  const item = s.setlist?.items[index];
  if (!item) return s;
  const song = item.song;
  return {
    ...s,
    index,
    song,
    text: song ? null : item.text ?? null,
    key: song ? item.key || song.key : null,
    section: null,
    cue: null,
    blank: false,
    metro: { ...s.metro, running: false, bpm: song?.bpm || s.metro.bpm, timeSignature: song?.timeSignature || s.metro.timeSignature, startAt: now },
  };
}

/** Pure state transition. Returns the same object when the command changes nothing. */
export function applyCommand(s: LiveState, cmd: HostCommand, now: number): LiveState {
  let next: LiveState;
  switch (cmd.type) {
    case 'deploy': {
      const song = cmd.song;
      // A song that is in the live setlist becomes "that item", so Now/Next stay right.
      const idx = s.setlist ? s.setlist.items.findIndex((it) => it.song?.id === song.id) : -1;
      next = {
        ...s,
        song,
        text: null,
        index: idx >= 0 ? idx : null,
        key: cmd.key || song.key,
        section: cmd.section ?? null,
        cue: null,
        blank: false,
        metro: { ...s.metro, running: false, bpm: song.bpm || s.metro.bpm, timeSignature: song.timeSignature || s.metro.timeSignature, startAt: now },
      };
      if (idx >= 0 && s.setlist) {
        const items = s.setlist.items.slice();
        items[idx] = { ...items[idx], song, key: cmd.key ?? items[idx].key };
        next.setlist = { ...s.setlist, items };
      }
      break;
    }
    case 'setlist': {
      next = { ...s, setlist: { id: cmd.id, name: cmd.name, items: cmd.items } };
      if (cmd.index != null && cmd.items[cmd.index]) next = showItem(next, cmd.index, now);
      else next.index = s.song ? cmd.items.findIndex((it) => it.song?.id === s.song!.id) : null;
      if (next.index === -1) next.index = null;
      break;
    }
    case 'goto':
      if (!s.setlist || cmd.index < 0 || cmd.index >= s.setlist.items.length) return s;
      next = showItem(s, cmd.index, now);
      break;
    case 'section':
      if (s.section === cmd.section) return s;
      next = { ...s, section: cmd.section };
      break;
    case 'key':
      if (!s.song || s.key === cmd.key) return s;
      next = { ...s, key: cmd.key };
      break;
    case 'cue':
      next = { ...s, cue: cmd.text ? { id: (s.cue?.id ?? 0) + 1, text: cmd.text, tone: cmd.tone ?? 'go', at: now } : null };
      break;
    case 'metro': {
      const bpm = Math.max(20, Math.min(300, Math.round(cmd.bpm ?? s.metro.bpm)));
      const timeSignature = cmd.timeSignature ?? s.metro.timeSignature;
      // Starting, or changing tempo while running, sets a fresh beat 1 slightly in the future.
      const restart = cmd.running && (!s.metro.running || bpm !== s.metro.bpm || timeSignature !== s.metro.timeSignature);
      next = { ...s, metro: { running: cmd.running, bpm, timeSignature, startAt: restart ? now + METRO_LEAD_MS : s.metro.startAt } };
      break;
    }
    case 'blank':
      if (s.blank === cmd.blank) return s;
      next = { ...s, blank: cmd.blank };
      break;
    case 'projector':
      next = { ...s, projector: cmd.mode, logoText: cmd.logoText ?? s.logoText };
      break;
    case 'clear':
      next = { ...initialLiveState(s.session, now), seq: s.seq, setlist: s.setlist, metro: { ...s.metro, running: false }, projector: s.projector, logoText: s.logoText };
      break;
    default:
      return s;
  }
  return { ...next, seq: s.seq + 1, updatedAt: now };
}

/** Now/Next for followers. */
export function nextUp(s: LiveState): LiveSetItem | null {
  if (!s.setlist || s.index == null) return null;
  return s.setlist.items[s.index + 1] ?? null;
}

export interface ClockSample {
  /** Client send time. */
  t0: number;
  /** Server time when it answered. */
  t1: number;
  /** Client receive time. */
  t3: number;
}

/** NTP-style estimate: trust the sample with the lowest round trip. offset = serverTime - clientTime. */
export function estimateClock(samples: ClockSample[]): { offset: number; rtt: number } | null {
  if (!samples.length) return null;
  let best = samples[0];
  for (const s of samples) if (s.t3 - s.t0 < best.t3 - best.t0) best = s;
  const rtt = best.t3 - best.t0;
  return { offset: best.t1 - (best.t0 + best.t3) / 2, rtt };
}

/** Beat number (0-based since startAt) of the next beat at or after serverNow, and its server time. */
export function nextBeat(metro: LiveMetro, serverNow: number): { n: number; at: number } {
  const interval = 60000 / metro.bpm;
  const n = Math.max(0, Math.ceil((serverNow - metro.startAt) / interval - 1e-6));
  return { n, at: metro.startAt + n * interval };
}

export const DEFAULT_CUES: { text: string; tone: CueTone; key: string }[] = [
  { text: 'REPEAT CHORUS', tone: 'go', key: '1' },
  { text: 'GO TO BRIDGE', tone: 'go', key: '2' },
  { text: 'LAST TIME', tone: 'warn', key: '3' },
  { text: 'SOFT', tone: 'info', key: '4' },
  { text: 'BUILD', tone: 'go', key: '5' },
  { text: 'KEY UP', tone: 'warn', key: '6' },
  { text: 'HOLD / VAMP', tone: 'info', key: '7' },
  { text: 'ENDING', tone: 'stop', key: '8' },
];

/** Encode member display settings for the join URL (base64url JSON). */
export function encodeJoinPrefs(p: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(p));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeJoinPrefs<T>(s: string): T | null {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

// ---------- cues that move the section ----------
export type CueJumpKind = 'chorus' | 'bridge' | 'ending';

/** Which kind of section a cue sends the team to, if any. */
export function cueJumpKind(cueText: string): CueJumpKind | null {
  const t = cueText.toUpperCase();
  if (/\b(REPEAT|GO TO|BACK TO|TO THE)?\s*(CHORUS|KORO|REFRAIN)\b/.test(t) && !/PRE[- ]?CHORUS/.test(t)) return 'chorus';
  if (/\bBRIDGE\b|\bTULAY\b/.test(t)) return 'bridge';
  if (/\b(ENDING|OUTRO|TAG|END)\b/.test(t)) return 'ending';
  return null;
}

function sectionKind(name: string): CueJumpKind | null {
  const n = name.toLowerCase();
  if (/pre[- ]?chorus|^pc\d*$/.test(n)) return null;
  if (/chorus|koro|refrain|^c\d*$/.test(n)) return 'chorus';
  if (/bridge|tulay|^b\d*$/.test(n)) return 'bridge';
  if (/outro|ending|^tag|^end|^o\d*$/.test(n)) return 'ending';
  return null;
}

/**
 * The section a cue should jump to, given the song's section names in order and where the
 * team is now. Chorus: the next chorus (or stay, if already in one; or the last chorus if
 * there is none ahead). Bridge / ending: the next one ahead, else the first in the song.
 * Returns null when the song has no such section.
 */
export function cueJumpTarget(cueText: string, sectionNames: string[], current: number | null): number | null {
  const kind = cueJumpKind(cueText);
  if (!kind) return null;
  const idx = sectionNames.map((n, i) => (sectionKind(n) === kind ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return null;
  const cur = current ?? -1;
  if (kind === 'chorus') {
    if (idx.includes(cur)) return cur;
    return idx.find((i) => i > cur) ?? idx[idx.length - 1];
  }
  return idx.find((i) => i > cur) ?? idx[0];
}
