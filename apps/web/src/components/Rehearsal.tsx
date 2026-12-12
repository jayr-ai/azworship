// Rehearsal mode: play the song's YouTube reference, slow it down, loop a part (A-B),
// and practise with the metronome at the same slowed-down tempo.
import { useEffect, useRef, useState } from 'react';
import type { Song } from '@azworship/core';
import { setPrefs, type Prefs } from '../prefs';

/** YouTube video id from the usual link shapes (watch, youtu.be, shorts, embed, live). */
export function youTubeId(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (u.hostname.endsWith('youtu.be')) return u.pathname.slice(1).split('/')[0] || null;
    if (!/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)) return null;
    if (u.searchParams.get('v')) return u.searchParams.get('v');
    const m = /^\/(shorts|embed|live)\/([\w-]{6,})/.exec(u.pathname);
    return m ? m[2] : null;
  } catch {
    return null;
  }
}

// ---- Minimal YouTube IFrame API typing and loader ----
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allow: boolean): void;
  getCurrentTime(): number;
  getPlayerState(): number;
  setPlaybackRate(r: number): void;
  destroy(): void;
}
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: unknown) => YTPlayer };
    onYouTubeIframeAPIReady?: () => void;
  }
}
let apiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  apiPromise ??= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      apiPromise = null;
      reject(new Error('offline'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const SPEEDS = [0.5, 0.6, 0.75, 0.9, 1];
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

interface Props {
  song: Song;
  prefs: Prefs;
  /** Open the metronome at this tempo. */
  onMetronome: (bpm: number) => void;
}

export function RehearsalPanel({ song, prefs, onMetronome }: Props) {
  const ownLink = prefs.refBySong?.[song.id] ?? '';
  const link = song.referenceUrl || ownLink;
  const id = youTubeId(link);
  const holder = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [a, setA] = useState<number | null>(null);
  const [b, setB] = useState<number | null>(null);
  const [looping, setLooping] = useState(false);
  const [now, setNow] = useState(0);
  const [paste, setPaste] = useState('');
  const loops = prefs.loopsBySong?.[song.id] ?? [];

  // Create the player for this video.
  useEffect(() => {
    if (!id || !holder.current) return;
    let gone = false;
    setReady(false);
    setFailed(false);
    const el = document.createElement('div');
    holder.current.replaceChildren(el);
    loadYouTubeApi()
      .then(() => {
        if (gone || !window.YT) return;
        player.current = new window.YT.Player(el, {
          videoId: id,
          host: 'https://www.youtube-nocookie.com',
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
          events: { onReady: () => !gone && setReady(true) },
        });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      player.current?.destroy();
      player.current = null;
    };
  }, [id]);

  // Follow the playhead: show the time and jump back to A at the end of the loop.
  useEffect(() => {
    if (!ready) return;
    const t = setInterval(() => {
      const p = player.current;
      if (!p) return;
      const cur = p.getCurrentTime();
      setNow(cur);
      if (looping && a != null && b != null && b > a && cur >= b) p.seekTo(a, true);
    }, 120);
    return () => clearInterval(t);
  }, [ready, looping, a, b]);

  const setRate = (r: number) => {
    setSpeed(r);
    player.current?.setPlaybackRate(r);
  };
  const practiceBpm = song.bpm ? Math.round(song.bpm * speed) : null;
  const saveLoops = (next: typeof loops) =>
    setPrefs((p) => ({ loopsBySong: { ...(p.loopsBySong ?? {}), [song.id]: next } }));
  const useLoop = (l: { a: number; b: number }) => {
    setA(l.a);
    setB(l.b);
    setLooping(true);
    player.current?.seekTo(l.a, true);
    player.current?.playVideo();
  };

  return (
    <div className="rehearse">
      <div className="rehearse-head">
        <strong>🎧 Rehearse</strong>
        {song.bpm ? (
          <span className="muted small">Song {song.bpm} BPM{speed < 1 ? ` · practice ${practiceBpm} BPM (${Math.round(speed * 100)}%)` : ''}</span>
        ) : <span className="muted small">No BPM set for this song</span>}
      </div>

      {id ? (
        <>
          <div className="yt-box" ref={holder} />
          {failed && <p className="muted small">The video needs internet. Practise with the metronome below, or try again when online.</p>}
          <div className="rehearse-row">
            <span className="tool-label">Speed</span>
            {SPEEDS.map((r) => (
              <button key={r} className={`btn small ${speed === r ? 'primary' : ''}`} onClick={() => setRate(r)}>{Math.round(r * 100)}%</button>
            ))}
          </div>
          <div className="rehearse-row">
            <span className="tool-label">Loop</span>
            <button className="btn small" disabled={!ready} onClick={() => player.current?.seekTo(Math.max(0, now - 5), true)}>⟲ 5s</button>
            <button className={`btn small ${a != null ? 'primary' : ''}`} disabled={!ready} onClick={() => setA(now)}>A {a != null ? fmt(a) : ''}</button>
            <button className={`btn small ${b != null ? 'primary' : ''}`} disabled={!ready} onClick={() => setB(now)}>B {b != null ? fmt(b) : ''}</button>
            <button className={`btn small ${looping ? 'primary' : ''}`} disabled={a == null || b == null || b <= a} onClick={() => setLooping((l) => !l)}>
              {looping ? '🔁 Looping' : '🔁 Loop A-B'}
            </button>
            <button className="btn small ghost" disabled={a == null || b == null || b <= a} onClick={() => {
              const name = prompt('Name this loop (e.g. Bridge)', `Loop ${loops.length + 1}`);
              if (name?.trim() && a != null && b != null) void saveLoops([...loops, { name: name.trim(), a, b }]);
            }}>Save</button>
            <span className="muted small mono">{fmt(now)}</span>
          </div>
          {loops.length > 0 && (
            <div className="rehearse-row">
              <span className="tool-label">Saved</span>
              {loops.map((l, i) => (
                <span key={i} className="loop-chip">
                  <button className="btn small" onClick={() => useLoop(l)}>{l.name} <span className="muted">{fmt(l.a)}-{fmt(l.b)}</span></button>
                  <button className="btn small ghost" aria-label={`Delete ${l.name}`} onClick={() => void saveLoops(loops.filter((_, j) => j !== i))}>✕</button>
                </span>
              ))}
            </div>
          )}
        </>
      ) : link ? (
        <p><a className="btn" href={link} target="_blank" rel="noreferrer">Open the reference ↗</a> <span className="muted small">Only YouTube links can be slowed down and looped here.</span></p>
      ) : (
        <div className="rehearse-row">
          <input className="grow" placeholder="Paste a YouTube link to practise with" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button className="btn small" disabled={!youTubeId(paste)} onClick={() => void setPrefs((p) => ({ refBySong: { ...(p.refBySong ?? {}), [song.id]: paste.trim() } }))}>Use</button>
        </div>
      )}
      {!song.referenceUrl && ownLink && (
        <p className="muted small">Your own practice link (only on this device). <button className="btn small ghost" onClick={() => void setPrefs((p) => { const r = { ...(p.refBySong ?? {}) }; delete r[song.id]; return { refBySong: r }; })}>Remove</button></p>
      )}

      <div className="rehearse-row">
        <span className="tool-label">Click</span>
        <button className="btn small" onClick={() => onMetronome(practiceBpm ?? 72)}>♩ Metronome at {practiceBpm ?? 72} BPM</button>
        {speed < 1 && <span className="muted small">Matches the slowed-down video.</span>}
      </div>
    </div>
  );
}
