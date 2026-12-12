// Settings → Pads: upload your own pad recordings, one per key (device only).
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ALL_KEYS, padKeyFromFilename } from '@azworship/core';
import { db } from '../db';
import { pads, sampleFor, usePad } from '../pads';

const MAX_MB = 40;
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

export function PadLibrary() {
  const rows = useLiveQuery(() => db.padSamples.toArray(), []) ?? [];
  const pad = usePad();
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const byKey = new Map(rows.map((r) => [r.id, r]));
  const have = rows.map((r) => r.id);

  const save = async (key: string, f: File) => {
    if (f.size > MAX_MB * 1048576) throw new Error(`${f.name} is over ${MAX_MB} MB.`);
    // Check it really is audio this browser can play.
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    try {
      await ctx.decodeAudioData(await f.arrayBuffer());
    } catch {
      throw new Error(`${f.name} is not an audio file this device can play (use MP3, WAV or M4A).`);
    } finally {
      void ctx.close();
    }
    await db.padSamples.put({ id: key, name: f.name, blob: f, size: f.size, updatedAt: new Date().toISOString() });
  };

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      setMsg(await fn());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      pads.samplesChanged();
    }
  };

  const addMany = (files: FileList) =>
    run(async () => {
      const done: string[] = [];
      const unknown: string[] = [];
      for (const f of Array.from(files)) {
        const k = padKeyFromFilename(f.name);
        if (!k) {
          unknown.push(f.name);
          continue;
        }
        await save(k, f);
        done.push(k);
      }
      if (unknown.length && !done.length) throw new Error(`Could not tell the key from: ${unknown.join(', ')}. Use the Add button next to the key instead.`);
      return `Added ${done.length} pad${done.length === 1 ? '' : 's'} (${done.join(', ')}).${unknown.length ? ` Key not found in: ${unknown.join(', ')}; add those with the button next to their key.` : ''}`;
    });

  const total = rows.reduce((n, r) => n + r.size, 0);
  return (
    <div className="stack">
      <div className="card">
        <h3>My pads</h3>
        <p className="muted small">
          Use your own pad recordings (for example a pad pack you bought). One long file per key works best. Choose <strong>My pads</strong> as
          the pad sound on a song or on the Host. Keys you have not added are played from the nearest file you have, shifted to the right
          key. Minor keys use the relative major's pad (Am plays the C pad). Files stay on this device and work offline; add them on each
          device you play pads from (on the Mac Host: Edit library → Settings → Pads).
        </p>
        <label className="btn primary" style={{ alignSelf: 'flex-start' }}>
          ⬆ Add pad files…
          <input type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.aif,.aiff" multiple hidden disabled={busy} onChange={(e) => { const f = e.target.files; if (f?.length) void addMany(f); e.target.value = ''; }} />
        </label>
        <p className="muted small">Name files with their key, like <code>Warm Pad C#.wav</code> or <code>Pad - Eb.mp3</code>, and pick them all at once.</p>
        {busy && <p className="muted small">Checking files…</p>}
        {msg && <p className="small ok-text">{msg}</p>}
        {err && <p className="error small">{err}</p>}
      </div>
      <div className="card">
        <div className="row between"><h3>Keys</h3><span className="muted small">{rows.length}/12 · {mb(total)}</span></div>
        <ul className="pad-keys">
          {ALL_KEYS.map((k) => {
            const r = byKey.get(k);
            const from = !r ? sampleFor(k, have) : null;
            const playingThis = pad.playing && pad.tone === 'mine' && pad.key === k;
            return (
              <li key={k} className={r ? 'has' : ''}>
                <strong className="pad-key">{k}</strong>
                <span className="grow small ellipsis">
                  {r ? <>{r.name} <span className="muted">· {mb(r.size)}</span></> : from ? <span className="muted">from {from.id} ({from.semitones > 0 ? '+' : ''}{from.semitones})</span> : <span className="muted">none</span>}
                </span>
                <button className="btn small ghost" disabled={!have.length} title={`Listen in ${k}`}
                  onClick={() => { if (playingThis) pads.stop(); else { pads.setTone('mine'); void pads.play(k); } }}>{playingThis ? '■' : '▶'}</button>
                <label className="btn small">
                  {r ? 'Replace' : 'Add'}
                  <input type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.aif,.aiff" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(async () => { await save(k, f); return `${k}: ${f.name} added.`; }); }} />
                </label>
                {r && <button className="btn small ghost danger" aria-label={`Remove ${k}`} onClick={() => void run(async () => { await db.padSamples.delete(k); return `${k} removed.`; })}>✕</button>}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
