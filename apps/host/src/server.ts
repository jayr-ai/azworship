// AZWorship Live server: serves the web app over local HTTP and runs the Live Mode WebSocket.
// Works with no internet. Phones open http://<mac-ip>:7777/live?s=CODE.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  applyCommand, initialLiveState, makeSessionCode, LIVE_PORT, LIVE_PROTOCOL, SESSION_CODE_RE,
  type ClientMessage, type LiveState, type NetTestHit, type PresenceInfo, type ServerMessage,
} from '@azworship/core';

export interface LiveServerOptions {
  port?: number;
  host?: string;
  /** Built web app (apps/web/dist built with BASE_PATH=/). */
  staticDir: string;
  /** Where the session (code + last state) is saved so a restart restores it. */
  stateFile?: string;
  log?: (msg: string) => void;
}

export interface LanAddress {
  name: string;
  address: string;
  url: string;
}

export function lanAddresses(port: number): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue; // link-local, no DHCP
      out.push({ name, address: a.address, url: `http://${a.address}:${port}` });
    }
  }
  // Wi-Fi (en0) and private ranges first.
  const score = (a: LanAddress) =>
    (a.name === 'en0' ? 0 : 2) + (/^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address) ? 0 : 1);
  return out.sort((x, y) => score(x) - score(y));
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

interface Conn {
  ws: WebSocket;
  info: PresenceInfo | null;
  isHost: boolean;
  alive: boolean;
}

function isLoopback(addr: string | undefined): boolean {
  return !!addr && (addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1');
}

function cleanIp(addr: string | undefined): string {
  return (addr ?? '').replace(/^::ffff:/, '');
}

function deviceName(ua: string): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Device';
}

export function createLiveServer(opts: LiveServerOptions) {
  const port = opts.port ?? LIVE_PORT;
  const log = opts.log ?? (() => {});
  const staticRoot = path.resolve(opts.staticDir);

  let state: LiveState = loadState() ?? initialLiveState(makeSessionCode(), Date.now());
  const conns = new Set<Conn>();
  const netTests: NetTestHit[] = [];
  let saveTimer: NodeJS.Timeout | null = null;

  function loadState(): LiveState | null {
    if (!opts.stateFile) return null;
    try {
      const s = JSON.parse(fs.readFileSync(opts.stateFile, 'utf8')) as LiveState;
      if (s.protocol !== LIVE_PROTOCOL || !s.session) return null;
      // Older builds used 6-letter codes; switch to the 3-digit kind.
      if (!SESSION_CODE_RE.test(s.session)) s.session = makeSessionCode();
      // A restart keeps the code and what was on screen, but not a running metronome or old cue.
      return { ...s, cue: null, metro: { ...s.metro, running: false } };
    } catch {
      return null;
    }
  }

  function saveState() {
    if (!opts.stateFile) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(opts.stateFile!), { recursive: true });
        fs.writeFileSync(opts.stateFile!, JSON.stringify(state));
      } catch (e) {
        log(`could not save state: ${(e as Error).message}`);
      }
    }, 300);
  }

  function send(c: Conn, msg: ServerMessage) {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(msg));
  }

  function broadcastState() {
    const data = JSON.stringify({ type: 'state', state } satisfies ServerMessage);
    for (const c of conns) if (c.info && c.ws.readyState === WebSocket.OPEN) c.ws.send(data);
  }

  let presenceTimer: NodeJS.Timeout | null = null;
  function presenceChanged() {
    // Coalesce bursts (30 phones acking the same change) into one update for the Host.
    if (presenceTimer) return;
    presenceTimer = setTimeout(() => {
      presenceTimer = null;
      const clients = [...conns].filter((c) => c.info && !c.isHost).map((c) => c.info!);
      const msg: ServerMessage = { type: 'presence', clients, netTests: netTests.slice(-20) };
      for (const c of conns) if (c.isHost) send(c, msg);
    }, 120);
  }

  // ---------- HTTP ----------
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const p = decodeURIComponent(url.pathname);

    if (p === '/live' || p === '/stage' || p === '/display') {
      // Short QR URL -> app route.
      const q = url.searchParams.toString();
      res.writeHead(302, { Location: `/#${p}${q ? '?' + q : ''}` });
      return res.end();
    }
    if (p === '/api/info') {
      const body = JSON.stringify({ session: state.session, port, addresses: lanAddresses(port), clients: [...conns].filter((c) => c.info && !c.isHost).length, protocol: LIVE_PROTOCOL });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(body);
    }
    if (p === '/nettest') {
      const hit = { ip: cleanIp(req.socket.remoteAddress), device: deviceName(req.headers['user-agent'] ?? ''), at: Date.now() };
      if (!isLoopback(req.socket.remoteAddress)) {
        netTests.push(hit);
        if (netTests.length > 50) netTests.shift();
        presenceChanged();
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:20px -apple-system,sans-serif;background:#0f1115;color:#eceef2;display:grid;place-items:center;min-height:90vh;text-align:center"><div><div style="font-size:64px">✅</div><h1>This phone can reach the Host</h1><p>Your ${hit.device} (${hit.ip}) is connected to AZWorship Host.<br>Live Mode will work on this network.</p></div>`);
    }

    // Static files with SPA fallback.
    let file = path.join(staticRoot, p);
    if (!file.startsWith(staticRoot)) {
      res.writeHead(403);
      return res.end();
    }
    if (p.endsWith('/')) file = path.join(file, 'index.html');
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) file = path.join(staticRoot, 'index.html');
      const ext = path.extname(file);
      const isHtml = ext === '.html';
      fs.readFile(file, (err2, data) => {
        if (err2) {
          res.writeHead(404, { 'Content-Type': 'text/plain' });
          return res.end('AZWorship Host: web app files not found. Build apps/web first.');
        }
        res.writeHead(200, {
          'Content-Type': MIME[ext] ?? 'application/octet-stream',
          // Hashed assets can be cached; HTML must not be, so updates show.
          'Cache-Control': isHtml || p === '/sw.js' ? 'no-cache' : 'public, max-age=31536000, immutable',
        });
        res.end(data);
      });
    });
  });

  // ---------- WebSocket ----------
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 * 1024 });

  wss.on('connection', (ws, req) => {
    const c: Conn = { ws, info: null, isHost: false, alive: true };
    const ip = cleanIp(req.socket.remoteAddress);
    const loopback = isLoopback(req.socket.remoteAddress);
    conns.add(c);
    ws.on('pong', () => (c.alive = true));

    ws.on('message', (raw) => {
      c.alive = true;
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return send(c, { type: 'error', code: 'bad-message', message: 'Not JSON' });
      }
      switch (msg.type) {
        case 'ping':
          return send(c, { type: 'pong', t0: msg.t0, t1: Date.now() });
        case 'hello': {
          if (msg.protocol !== LIVE_PROTOCOL) {
            return send(c, { type: 'error', code: 'protocol', message: 'Please reload the page to update AZWorship.' });
          }
          const wantsHost = msg.role === 'host';
          if (wantsHost && !loopback) return send(c, { type: 'error', code: 'not-host', message: 'Only the Host Mac can control Live Mode.' });
          if (!wantsHost && msg.session !== state.session) {
            return send(c, { type: 'error', code: 'bad-session', message: 'This live session has ended. Scan the new QR code.' });
          }
          c.isHost = wantsHost;
          c.info = {
            clientId: msg.clientId || randomUUID(),
            role: msg.role,
            name: String(msg.name || 'Guest').slice(0, 40),
            instrument: String(msg.instrument || '').slice(0, 30),
            view: String(msg.view || '').slice(0, 20),
            ip,
            ackSeq: 0,
            following: true,
            connectedAt: Date.now(),
          };
          // Same device reconnecting: drop its old socket.
          for (const o of conns) {
            if (o !== c && o.info?.clientId === c.info.clientId) {
              conns.delete(o);
              o.ws.terminate();
            }
          }
          send(c, { type: 'welcome', clientId: c.info.clientId, host: c.isHost, state, serverTime: Date.now() });
          log(`${c.isHost ? 'host' : msg.role} joined: ${c.info.name} (${ip})`);
          presenceChanged();
          return;
        }
        case 'ack':
          if (c.info) {
            c.info.ackSeq = msg.seq;
            presenceChanged();
          }
          return;
        case 'status':
          if (c.info) {
            c.info.following = !!msg.following;
            presenceChanged();
          }
          return;
        case 'cmd': {
          if (!c.isHost) return send(c, { type: 'error', code: 'not-host', message: 'Only the Host can control Live Mode.' });
          const next = applyCommand(state, msg.cmd, Date.now());
          if (next === state) return;
          state = next;
          broadcastState();
          saveState();
          presenceChanged();
          return;
        }
        case 'newSession': {
          if (!c.isHost) return;
          state = { ...state, session: makeSessionCode(Math.random, state.session), seq: state.seq + 1, updatedAt: Date.now() };
          saveState();
          // Followers of the old session are told to rescan; hosts get the new state.
          for (const o of conns) {
            if (o.isHost) send(o, { type: 'state', state });
            else if (o.info) {
              send(o, { type: 'error', code: 'bad-session', message: 'The Music Director started a new session. Scan the new QR code.' });
              o.info = null;
            }
          }
          presenceChanged();
          return;
        }
      }
    });

    ws.on('close', () => {
      conns.delete(c);
      if (c.info) log(`left: ${c.info.name}`);
      presenceChanged();
    });
    ws.on('error', () => {});
  });

  // Drop phones that vanished without closing (Wi-Fi off), so presence is honest.
  const heartbeat = setInterval(() => {
    for (const c of conns) {
      if (!c.alive) {
        conns.delete(c);
        c.ws.terminate();
        presenceChanged();
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, 10000);

  return {
    listen(): Promise<void> {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, opts.host ?? '0.0.0.0', () => {
          server.off('error', reject);
          log(`AZWorship Host listening on port ${port}, session ${state.session}`);
          resolve();
        });
      });
    },
    close(): Promise<void> {
      clearInterval(heartbeat);
      for (const c of conns) c.ws.terminate();
      if (saveTimer) {
        clearTimeout(saveTimer);
        if (opts.stateFile) fs.writeFileSync(opts.stateFile, JSON.stringify(state));
      }
      return new Promise((resolve) => wss.close(() => server.close(() => resolve())));
    },
    get state() {
      return state;
    },
    port,
  };
}
