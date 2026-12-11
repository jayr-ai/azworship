// Simulates phones joining a running AZWorship Host and measures how fast changes reach them.
// Usage: node apps/host/scripts/loadtest.mjs [--url ws://localhost:7777/ws] [--clients 30] [--rounds 20]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const WebSocket = require('ws');

const args = process.argv.slice(2);
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const url = arg('--url', 'ws://localhost:7777/ws');
const N = Number(arg('--clients', 30));
const ROUNDS = Number(arg('--rounds', 20));
const info = await fetch(url.replace(/^ws/, 'http').replace(/\/ws$/, '/api/info')).then((r) => r.json());
const session = info.session;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function open(role, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const c = { ws, name, seq: -1, waiters: [] };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', protocol: 1, role, session, clientId: `load-${name}`, name, instrument: 'sim', view: 'chords' })));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'welcome') resolve(c);
      if (m.type === 'welcome' || m.type === 'state') {
        c.seq = m.state.seq;
        ws.send(JSON.stringify({ type: 'ack', seq: m.state.seq }));
        c.waiters = c.waiters.filter((w) => (m.state.seq >= w.seq ? (w.done(performance.now()), false) : true));
      }
      if (m.type === 'error') reject(new Error(`${name}: ${m.message}`));
    });
    ws.on('error', reject);
  });
}
const waitFor = (c, seq) => new Promise((done) => (c.seq >= seq ? done(performance.now()) : c.waiters.push({ seq, done })));

const host = await open('host', 'loadtest-host');
const clients = await Promise.all(Array.from({ length: N }, (_, i) => open('follower', `sim-${i + 1}`)));
console.log(`${N} simulated phones joined session ${session}`);

const song = (i) => ({ id: `load-song-${i}`, title: `Load test ${i}`, artist: '', key: 'G', bpm: 72, timeSignature: '4/4', content: `{c: Verse 1}\n[G]Line ${i}\n{c: Chorus}\n[C]Chorus ${i}`.repeat(20), sequence: null });
const lat = [];
for (let r = 0; r < ROUNDS; r++) {
  const target = host.seq + 1;
  const t0 = performance.now();
  host.ws.send(JSON.stringify({ type: 'cmd', cmd: r % 2 ? { type: 'section', section: r % 4 } : { type: 'deploy', song: song(r), key: 'A' } }));
  const times = await Promise.all(clients.map((c) => waitFor(c, target)));
  for (const t of times) lat.push(t - t0);
  await sleep(50);
}
lat.sort((a, b) => a - b);
const pct = (p) => lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))].toFixed(1);
console.log(`${ROUNDS} changes x ${N} phones = ${lat.length} deliveries`);
console.log(`latency ms: median ${pct(50)}, p95 ${pct(95)}, max ${lat[lat.length - 1].toFixed(1)}`);
const ok = lat[lat.length - 1] < 300;
console.log(ok ? 'PASS: every phone updated in under 300 ms' : 'FAIL: some updates took 300 ms or more');
host.ws.send(JSON.stringify({ type: 'cmd', cmd: { type: 'clear' } }));
await sleep(100);
for (const c of [host, ...clients]) c.ws.close();
process.exit(ok ? 0 : 1);
