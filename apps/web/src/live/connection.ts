// Live Mode WebSocket client: reconnects with backoff, keeps the last state,
// estimates the Host clock (NTP-style) and acks every state it shows.
import {
  estimateClock, LIVE_PROTOCOL, newId,
  type ClientRole, type ClockSample, type HostCommand, type LiveState, type NetTestHit, type PresenceInfo, type ServerMessage,
} from '@azworship/core';

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'ended';

export interface LiveSnapshot {
  status: LiveStatus;
  state: LiveState | null;
  /** serverTime - Date.now(), best estimate. */
  offset: number;
  rtt: number | null;
  presence: PresenceInfo[];
  netTests: NetTestHit[];
  error: string | null;
}

export interface LiveIdentity {
  role: ClientRole;
  session: string;
  name: string;
  instrument: string;
  view?: string;
}

const CLIENT_ID_KEY = 'az-live-client-id';
const LAST_STATE_KEY = 'az-live-last-state';
const TAB_ID_KEY = 'az-live-tab-id';
/** Last session this browser followed, for one-tap rejoin. */
export const LAST_SESSION_KEY = 'az-live-session';
/** No message for this long means the connection is dead even if the socket says open. */
const DEAD_AFTER_MS = 12000;

/** One id per browser tab: a reload keeps it (so the Host replaces the old connection),
 * but a second tab of the same phone gets its own id instead of kicking the first one off. */
function clientId(): string {
  let device = localStorage.getItem(CLIENT_ID_KEY);
  if (!device) {
    device = newId();
    localStorage.setItem(CLIENT_ID_KEY, device);
  }
  let tab = sessionStorage.getItem(TAB_ID_KEY);
  if (!tab) {
    tab = newId().slice(0, 8);
    sessionStorage.setItem(TAB_ID_KEY, tab);
  }
  return `${device}:${tab}`;
}

export function wsUrlFor(loc: Location = window.location): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;
}

export class LiveConnection {
  private ws: WebSocket | null = null;
  private listeners = new Set<(s: LiveSnapshot) => void>();
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private samples: ClockSample[] = [];
  private closed = false;
  private following = true;
  private lastHeard = 0;
  private watchdog: ReturnType<typeof setInterval>;
  snap: LiveSnapshot;

  constructor(private id: LiveIdentity, private url = wsUrlFor()) {
    let last: LiveState | null = null;
    try {
      const raw = localStorage.getItem(LAST_STATE_KEY);
      const parsed = raw ? (JSON.parse(raw) as LiveState) : null;
      if (parsed && parsed.session === id.session) last = parsed;
    } catch {
      /* ignore */
    }
    this.snap = { status: 'connecting', state: last, offset: 0, rtt: null, presence: [], netTests: [], error: null };
    this.connect();
    // Phones switching or dropping Wi-Fi often leave a socket that looks open but is dead.
    this.watchdog = setInterval(() => {
      if (this.closed || this.snap.status === 'ended') return;
      if (this.ws?.readyState === WebSocket.OPEN && this.lastHeard && Date.now() - this.lastHeard > DEAD_AFTER_MS) this.reconnectNow();
    }, 2000);
    window.addEventListener('online', this.kick);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  subscribe(fn: (s: LiveSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<LiveSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l(this.snap));
  }

  /** Host only. */
  command(cmd: HostCommand) {
    this.sendRaw({ type: 'cmd', cmd });
  }

  newSession() {
    this.sendRaw({ type: 'newSession' });
  }

  setFollowing(following: boolean) {
    this.following = following;
    this.sendRaw({ type: 'status', following });
  }

  /** Server time now, using the clock estimate. */
  serverNow(): number {
    return Date.now() + this.snap.offset;
  }

  close() {
    this.closed = true;
    window.removeEventListener('online', this.kick);
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    clearInterval(this.watchdog);
    this.ws?.close();
  }

  /** Drop the current socket (dead or not) and connect again right away. Also the "Reconnect" button. */
  reconnectNow = () => {
    if (this.closed) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    const old = this.ws;
    this.ws = null;
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null;
      try {
        old.close();
      } catch {
        /* ignore */
      }
    }
    this.retry = 0;
    this.set({ status: this.snap.state ? 'reconnecting' : 'connecting', error: null });
    this.connect();
  };

  /** Check the connection really works: ping, and reconnect if nothing comes back quickly. */
  private probe() {
    if (this.closed || this.snap.status === 'ended') return;
    if (this.ws?.readyState !== WebSocket.OPEN) return this.reconnectNow();
    const sent = Date.now();
    this.burstPings();
    setTimeout(() => {
      if (!this.closed && this.lastHeard < sent && this.snap.status !== 'ended') this.reconnectNow();
    }, 2500);
  }

  private kick = () => this.probe();

  private onVisible = () => {
    // Phones suspend sockets while locked or in the background: check at once when shown again.
    if (document.visibilityState === 'visible') this.probe();
  };

  private sendRaw(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private connect() {
    if (this.closed) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      return this.scheduleReconnect();
    }
    this.ws = ws;
    // A connect that hangs (phone on the wrong network) should not wait for the OS timeout.
    const connectTimeout = setTimeout(() => ws.readyState === WebSocket.CONNECTING && ws.close(), 4000);
    ws.onopen = () => {
      clearTimeout(connectTimeout);
      this.retry = 0;
      ws.send(JSON.stringify({ type: 'hello', protocol: LIVE_PROTOCOL, clientId: clientId(), ...this.id }));
    };
    ws.onmessage = (ev) => {
      this.lastHeard = Date.now();
      this.onMessage(JSON.parse(String(ev.data)) as ServerMessage);
    };
    ws.onclose = () => {
      clearTimeout(connectTimeout);
      if (this.ws !== ws) return;
      if (this.pingTimer) clearInterval(this.pingTimer);
      if (this.closed || this.snap.status === 'ended') return;
      this.set({ status: 'reconnecting' });
      this.scheduleReconnect();
    };
    ws.onerror = () => {};
  }

  private scheduleReconnect() {
    const delay = Math.min(5000, 400 * 2 ** this.retry) + Math.random() * 300;
    this.retry++;
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private burstPings() {
    for (let i = 0; i < 6; i++) setTimeout(() => this.sendRaw({ type: 'ping', t0: Date.now() }), i * 150);
  }

  private onMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'welcome':
        this.samples = [];
        this.set({ status: 'live', error: null, offset: msg.serverTime - Date.now() });
        this.acceptState(msg.state);
        if (!this.following) this.sendRaw({ type: 'status', following: false });
        this.burstPings();
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => this.sendRaw({ type: 'ping', t0: Date.now() }), 4000);
        if (this.id.role !== 'host') {
          try {
            localStorage.setItem(LAST_SESSION_KEY, this.id.session);
          } catch {
            /* ignore */
          }
        }
        break;
      case 'state':
        this.acceptState(msg.state);
        break;
      case 'pong': {
        this.samples.push({ t0: msg.t0, t1: msg.t1, t3: Date.now() });
        if (this.samples.length > 20) this.samples.shift();
        const est = estimateClock(this.samples);
        if (est) this.set({ offset: est.offset, rtt: est.rtt });
        break;
      }
      case 'presence':
        this.set({ presence: msg.clients, netTests: msg.netTests });
        break;
      case 'error':
        if (msg.code === 'bad-session' || msg.code === 'not-host' || msg.code === 'protocol') {
          this.set({ status: 'ended', error: msg.message });
          this.ws?.close();
        } else this.set({ error: msg.message });
        break;
    }
  }

  private acceptState(state: LiveState) {
    // Ignore an older snapshot that arrives late.
    if (this.snap.state && this.snap.state.session === state.session && state.seq < this.snap.state.seq) return;
    this.set({ state });
    this.sendRaw({ type: 'ack', seq: state.seq });
    if (this.id.role !== 'host') {
      try {
        localStorage.setItem(LAST_STATE_KEY, JSON.stringify(state));
      } catch {
        /* storage full: not critical */
      }
    }
  }
}
