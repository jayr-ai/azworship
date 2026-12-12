// Music Director's Live console. Runs inside AZWorship Host (Electron) at http://localhost:7777/#/host.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import QRCode from 'qrcode';
import {
  ALL_KEYS, ALL_MINOR_KEYS, DEFAULT_CUES, parseChordPro, resolveArrangement, transposeKey,
  type CueTone, type LiveSong, type Song,
} from '@azworship/core';
import { db } from '../db';
import { usePrefs, useLocal, setLocal } from '../prefs';
import { SongRenderer } from '../components/SongRenderer';
import { useLive } from '../live/useLive';
import { BeatDots, LiveBeat } from '../live/LiveBeat';
import { itemLabel, setlistToLive, toLiveSong } from '../live/liveSong';
import { createTapTempo } from '../metronome';
import { formatServiceDate } from '../repo';
import { FollowSong, useShownCue } from './LiveFollow';
import { PadControls } from '../components/PadControls';
import { pads, usePad } from '../pads';

interface HostInfo {
  session: string;
  port: number;
  addresses: { name: string; address: string; url: string }[];
}

const SIGS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'];

function Qr({ text, size = 260 }: { text: string; size?: number }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    void QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then(setSvg);
  }, [text]);
  return <div className="qr" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

function useHostInfo(): { info: HostInfo | null; error: boolean; reload: () => void } {
  const [info, setInfo] = useState<HostInfo | null>(null);
  const [error, setError] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch('/api/info', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => alive && (setInfo(j), setError(false)))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [n]);
  return { info, error, reload: () => setN((x) => x + 1) };
}

function liveBlocks(song: LiveSong | null) {
  if (!song) return [];
  const parsed = parseChordPro(song.content);
  if (song.sequence?.length) return resolveArrangement(song.sequence, parsed.sections).map((r) => ({ label: r.section.short || r.section.label, full: r.section.label, repeat: r.repeat }));
  return parsed.sections.map((s) => ({ label: s.short || s.label, full: s.label, repeat: 1 }));
}

export function HostConsolePage() {
  const { info, error, reload } = useHostInfo();
  if (error) {
    return (
      <div className="page">
        <h1>Live Mode needs AZWorship Host</h1>
        <p className="muted">This console runs inside the AZWorship Host app on the Music Director's Mac, which phones connect to over Wi-Fi.
          To join a live session from a phone, use <Link to="/join">Join Live</Link>.</p>
        <button className="btn" onClick={reload}>Try again</button>
      </div>
    );
  }
  if (!info) return <div className="page muted">Starting Live Mode…</div>;
  return <HostConsole info={info} />;
}

function HostConsole({ info }: { info: HostInfo }) {
  const prefs = usePrefs();
  const { conn, snap } = useLive({ role: 'host', session: info.session, name: 'Host', instrument: '' });
  const live = snap?.state ?? null;
  const session = live?.session ?? info.session;
  const [addrIdx, setAddrIdx] = useState(0);
  const addr = info.addresses[addrIdx] ?? null;
  const joinUrl = addr ? `${addr.url}/live?s=${session}` : '';
  const [modal, setModal] = useState<'qr' | 'net' | 'stage' | 'projector' | 'people' | 'keys' | null>(null);
  const [tab, setTab] = useState<'songs' | 'sets'>('songs');
  const [q, setQ] = useState('');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [previewArr, setPreviewArr] = useState<string>('default');
  const [openSet, setOpenSet] = useState<string | null>(null);
  const [beat, setBeat] = useState<number | null>(null);
  const [clickSound, setClickSound] = useState(false);
  const [customCue, setCustomCue] = useState('');
  const logoText = useLocal<string>('hostLogoText', 'Welcome');
  const padFollow = useLocal<boolean>('hostPadFollow', true);
  const padState = usePad();
  // When the live key changes (next song, or key +/-), move a playing pad there.
  const liveKey = live?.key ?? live?.song?.key ?? null;
  useEffect(() => {
    if (padFollow && padState.playing && liveKey && liveKey !== padState.key) pads.play(liveKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, padFollow]);
  /** Middle column: the live chart (follows the sections you press) or the song you are preparing. */
  const [chart, setChart] = useState<'live' | 'preview'>('live');
  const customCues = useLocal<string[]>('hostCustomCues', []);
  const tap = useRef(createTapTempo());

  const songs = useLiveQuery(() => db.songs.filter((s) => !s.deletedAt).toArray(), []) ?? [];
  const setlists = useLiveQuery(() => db.setlists.filter((s) => !s.deletedAt).toArray(), []) ?? [];
  const setItems = useLiveQuery(() => db.setlistItems.where('setlistId').equals(openSet ?? '').toArray(), [openSet]) ?? [];
  const preview = songs.find((s) => s.id === previewId) ?? null;
  const previewArrs = useLiveQuery(() => db.arrangements.where('songId').equals(previewId ?? '').toArray(), [previewId]) ?? [];

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return songs
      .filter((s) => !n || s.title.toLowerCase().includes(n) || s.artist.toLowerCase().includes(n) || s.content.toLowerCase().includes(n))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [songs, q]);

  const sortedSets = useMemo(() => setlists.slice().sort((a, b) => (b.serviceDate ?? '').localeCompare(a.serviceDate ?? '')), [setlists]);

  const pickPreview = (s: Song, key?: string | null, arr?: string) => {
    setChart('preview');
    setPreviewId(s.id);
    setPreviewKey(key ?? s.playKey ?? s.key);
    setPreviewArr(arr ?? 'default');
  };

  const previewSequence = useMemo(() => {
    const arrs = previewArrs.filter((a) => !a.deletedAt);
    if (previewArr === 'full') return null;
    const a = previewArr === 'default' ? arrs.find((x) => x.isDefault) : arrs.find((x) => x.id === previewArr);
    return a?.sequence ?? null;
  }, [previewArrs, previewArr]);

  const deploy = async () => {
    if (!preview || !conn) return;
    const ls = await toLiveSong(preview, previewArr === 'default' ? null : previewArr);
    conn.command({ type: 'deploy', song: ls, key: previewKey });
    setChart('live');
  };

  const sendSetlist = async (id: string, index: number | null = 0) => {
    if (!conn) return;
    const s = await setlistToLive(id);
    conn.command({ type: 'setlist', name: s.name, items: s.items, index });
  };

  const blocks = useMemo(() => liveBlocks(live?.song ?? null), [live?.song]);
  const cmd = conn ? conn.command.bind(conn) : () => {};
  const cue = (text: string, tone: CueTone = 'go') => cmd({ type: 'cue', text, tone });
  const serverNow = () => conn?.serverNow() ?? Date.now();
  const [shownCue, setShownCue] = useShownCue(live?.cue, serverNow);
  const cueOn = live?.cue && shownCue === live.cue.id ? live.cue : null;

  const moveBlock = (d: number) => {
    if (!blocks.length) return;
    const cur = live?.section ?? -1;
    const next = Math.max(0, Math.min(blocks.length - 1, cur + d));
    cmd({ type: 'section', section: next });
  };
  const moveSong = (d: number) => {
    if (!live?.setlist) return;
    const cur = live.index ?? (d > 0 ? -1 : live.setlist.items.length);
    const next = cur + d;
    if (next >= 0 && next < live.setlist.items.length) cmd({ type: 'goto', index: next });
  };

  // Keyboard + Bluetooth pedals drive the live session.
  const handlers = useRef({ deploy, moveBlock, moveSong, cue, cmd, live, prefs });
  handlers.current = { deploy, moveBlock, moveSong, cue, cmd, live, prefs };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const h = handlers.current;
      const p = h.prefs.pedals;
      let handled = true;
      if (e.key === 'Enter') void h.deploy();
      else if (p.next.includes(e.key)) h.moveBlock(1);
      else if (p.prev.includes(e.key)) h.moveBlock(-1);
      else if (p.nextSong.includes(e.key)) h.moveSong(1);
      else if (p.prevSong.includes(e.key)) h.moveSong(-1);
      else if (e.key === 'Escape') h.cmd({ type: 'cue', text: null });
      else if (e.key === 'b' || e.key === 'B') h.cmd({ type: 'blank', blank: !h.live?.blank });
      else if (e.key === 'm' || e.key === 'M') h.live && h.cmd({ type: 'metro', running: !h.live.metro.running });
      else if (e.key === 'p' || e.key === 'P') {
        const k = h.live?.key ?? h.live?.song?.key;
        if (pads.state.playing) pads.stop();
        else if (k) pads.play(k);
      }
      else {
        const c = DEFAULT_CUES.find((x) => x.key === e.key);
        if (c) h.cue(c.text, c.tone);
        else handled = false;
      }
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const clients = snap?.presence ?? [];
  const synced = clients.filter((c) => live && c.ackSeq >= live.seq).length;
  const keys = live?.key && /m$/.test(live.key) ? ALL_MINOR_KEYS : ALL_KEYS;
  const previewKeys = previewKey && /m$/.test(previewKey) ? ALL_MINOR_KEYS : ALL_KEYS;

  return (
    <div className="host">
      {live && <LiveBeat metro={live.metro} serverNow={() => conn?.serverNow() ?? Date.now()} prefs={{ ...prefs, metronome: { ...prefs.metronome, flash: 'border' } }} sound={clickSound} onBeat={setBeat} />}
      <header className="host-head">
        <span className="host-brand"><span className="brand-mark" aria-hidden>AZ</span><strong>AZWorship</strong><span className="brand-sub">Host</span></span>
        <span className={`live-status ${snap?.status ?? 'connecting'}`}><span className="pulse" />{snap?.status === 'live' ? 'Live server on' : 'Starting…'}</span>
        <button className="host-code" onClick={() => setModal('qr')} title="Show join QR code">
          <span className="muted small">Join code</span> <span className="mono">{session}</span> <span className="small">▦ QR</span>
        </button>
        <button className="host-presence" title="See who is connected" onClick={() => setModal('people')}>
          📱 {clients.length} connected{clients.length ? ` · ${synced} up to date` : ''}
        </button>
        <span className="spacer" />
        <button className="btn small" onClick={() => setModal('projector')} title="Lyrics for the congregation on a projector or TV">Projector</button>
        <button className="btn small" onClick={() => setModal('stage')}>Stage display</button>
        <button className="btn small" onClick={() => setModal('net')}>Network test</button>
        <Link className="btn small ghost" to="/">Edit library</Link>
      </header>

      <div className="host-grid">
        {/* Library */}
        <section className="host-col host-lib">
          <div className="tabs">
            <button className={tab === 'songs' ? 'on' : ''} onClick={() => setTab('songs')}>Songs</button>
            <button className={tab === 'sets' ? 'on' : ''} onClick={() => setTab('sets')}>Setlists</button>
          </div>
          {tab === 'songs' ? (
            <>
              <input type="search" placeholder={`Search ${songs.length} songs…`} value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="host-list">
                {filtered.map((s) => (
                  <button key={s.id} className={`host-row ${s.id === previewId ? 'on' : ''} ${s.id === live?.song?.id ? 'is-live' : ''}`} onClick={() => pickPreview(s)}>
                    <span>{s.title}<span className="muted small"> {s.artist}</span></span>
                    <span className="row-meta">{s.bpm ? <span className="bpm-tag">{s.bpm} BPM</span> : null}<span className="pill">{s.playKey ?? s.key}</span></span>
                  </button>
                ))}
                {!filtered.length && <p className="muted small">No songs. Use “Edit library” to import or add songs.</p>}
              </div>
            </>
          ) : openSet ? (
            <>
              <button className="btn small ghost" onClick={() => setOpenSet(null)}>‹ All setlists</button>
              <h3>{setlists.find((s) => s.id === openSet)?.name}</h3>
              <button className="btn primary" onClick={() => sendSetlist(openSet)}>Send setlist live ▶</button>
              <div className="host-list">
                {setItems.filter((i) => !i.deletedAt).sort((a, b) => a.position - b.position).map((it) => {
                  const s = songs.find((x) => x.id === it.songId);
                  return (
                    <button key={it.id} className={`host-row ${s && s.id === previewId ? 'on' : ''}`} onClick={() => s && pickPreview(s, it.keyOverride ?? s.playKey ?? s.key, it.arrangementId ?? 'default')}>
                      <span>{s ? s.title : <em>{it.text || 'Text item'}</em>}</span>
                      {s && <span className="row-meta">{s.bpm ? <span className="bpm-tag">{s.bpm} BPM</span> : null}<span className="pill">{it.keyOverride ?? s.playKey ?? s.key}</span></span>}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="host-list">
              {sortedSets.map((s) => (
                <button key={s.id} className="host-row" onClick={() => setOpenSet(s.id)}>
                  <span>{s.name}<span className="muted small"> {formatServiceDate(s.serviceDate)}</span></span>
                  <span>›</span>
                </button>
              ))}
              {!sortedSets.length && <p className="muted small">No setlists yet.</p>}
            </div>
          )}
        </section>

        {/* Preview */}
        <section className="host-col host-preview">
          <div className="host-col-head">
            <span className="chart-toggle">
              <button className={chart === 'live' ? 'on' : ''} onClick={() => setChart('live')}>● Live chart</button>
              <button className={chart === 'preview' ? 'on' : ''} onClick={() => setChart('preview')}>Preview</button>
            </span>
            {chart === 'live' && <span className="muted small">What the phones see, following your sections</span>}
            {chart === 'preview' && preview && (
              <>
                <select value={previewKey ?? preview.key} onChange={(e) => setPreviewKey(e.target.value)} title="Key">
                  {previewKeys.map((k) => <option key={k}>{k}</option>)}
                </select>
                <select value={previewArr} onChange={(e) => setPreviewArr(e.target.value)} title="Arrangement">
                  <option value="default">Default order</option>
                  <option value="full">As written</option>
                  {previewArrs.filter((a) => !a.deletedAt).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <button className="btn primary deploy" onClick={() => void deploy()} title="Deploy to all phones (Enter)">Deploy ▶</button>
              </>
            )}
          </div>
          {chart === 'live' ? (
            live?.song ? (
              <div className="host-chart host-live-chart">
                <h2>{live.song.title} <span className="muted small">Key {live.key ?? live.song.key}</span></h2>
                <FollowSong song={live.song} playKey={live.key} capo={0} prefs={{ ...prefs, lyricSize: 17, chordSize: 15 }} active={live.section ?? null} />
              </div>
            ) : <p className="muted">Nothing live yet. Pick a song, then press <strong>Deploy</strong>.</p>
          ) : preview ? (
            <div className="host-chart">
              <span className="muted small">PREVIEW (only you see this)</span>
              <h2>{preview.title} <span className="muted small">{preview.artist}</span></h2>
              <SongRenderer song={preview} playKey={previewKey} capo={0} sequence={previewSequence} prefs={{ ...prefs, lyricSize: 15, chordSize: 14, arrangementDisplay: 'follow', expandRepeats: false }} />
            </div>
          ) : <p className="muted">Pick a song to prepare it here, then press <strong>Deploy</strong> (or Enter) to send it to every phone.</p>}
        </section>

        {/* Live: everything on one screen, no scrolling */}
        <section className="host-col host-live lv">
          <div className="lv-now">
            <div className="lv-title-row">
              <span className="live-tag"><span className="live-dot" />LIVE</span>
              <strong className="host-live-title" title={live?.song?.title ?? live?.text ?? ''}>{live?.song ? live.song.title : live?.text || 'Nothing live'}</strong>
              {live?.blank && <span className="pill warn">PHONES BLANK</span>}
              {live?.song && (
                <span className="lv-key" aria-label="Live key">
                  <span className="lv-cap">Key</span>
                  <button className="btn small icon" onClick={() => live.key && cmd({ type: 'key', key: transposeKey(live.key, -1) })} aria-label="Key down">−</button>
                  <select value={live.key ?? ''} onChange={(e) => cmd({ type: 'key', key: e.target.value })}>
                    {keys.map((k) => <option key={k}>{k}</option>)}
                  </select>
                  <button className="btn small icon" onClick={() => live.key && cmd({ type: 'key', key: transposeKey(live.key, 1) })} aria-label="Key up">+</button>
                </span>
              )}
            </div>
            {live?.setlist ? ((idx) => (
              <div className="lv-setnav">
                <button className="btn small icon" onClick={() => moveSong(-1)} disabled={idx <= 0} aria-label="Previous song" title="Previous song (←)">‹</button>
                <select className="lv-jump" value={idx} onChange={(e) => cmd({ type: 'goto', index: Number(e.target.value) })} aria-label="Jump to song">
                  {live.setlist.items.map((it, i) => <option key={i} value={i}>{i + 1}/{live.setlist!.items.length} · {itemLabel(it)}</option>)}
                </select>
                <button className="btn small icon" onClick={() => moveSong(1)} disabled={idx >= live.setlist.items.length - 1} aria-label="Next song" title="Next song (→)">›</button>
                <span className="lv-next muted">
                  {idx < live.setlist.items.length - 1 ? <>Next: <strong>{itemLabel(live.setlist.items[idx + 1])}</strong></> : 'Last song'}
                </span>
              </div>
            ))(live.index ?? 0) : (
              live?.song && <div className="lv-setnav muted small">{live.song.arrangementName ?? 'As written'} · single song</div>
            )}
          </div>

          {blocks.length > 0 && (
            <div className="lv-block">
              <div className="lv-label">Sections <span className="muted">{live?.song?.arrangementName ?? 'As written'} · ↑↓</span></div>
              <div className="host-blocks">
                {blocks.map((b, i) => (
                  <button key={i} className={`blk ${live?.section === i ? 'on' : ''}`} onClick={() => cmd({ type: 'section', section: live?.section === i ? null : i })} title={b.full}>
                    {b.label}{b.repeat > 1 ? <small>×{b.repeat}</small> : null}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="lv-block lv-cues">
            <div className="lv-label">
              Cues <span className="muted">1-8 · Esc clears</span>
              {cueOn && (
                <span className={`lv-cue-on tone-${cueOn.tone}`}>
                  📣 On phones: <strong>{cueOn.text}</strong>
                  <button className="lv-x" onClick={() => { cmd({ type: 'cue', text: null }); setShownCue(null); }} aria-label="Clear cue">✕</button>
                </span>
              )}
            </div>
            <div className="cue-grid">
              {DEFAULT_CUES.map((c) => (
                <button key={c.text} className={`cue-btn tone-${c.tone} ${cueOn?.text === c.text ? 'sent' : ''}`} onClick={() => cue(c.text, c.tone)}>
                  <kbd>{c.key}</kbd>{c.text}
                </button>
              ))}
              {customCues.map((c) => (
                <button key={c} className={`cue-btn tone-custom ${cueOn?.text === c ? 'sent' : ''}`} onClick={() => cue(c, 'info')} onContextMenu={(e) => { e.preventDefault(); void setLocal('hostCustomCues', customCues.filter((x) => x !== c)); }} title="Right-click to remove">
                  {c}
                </button>
              ))}
            </div>
            <div className="lv-custom">
              <input placeholder="Type a cue, e.g. DRUMS ONLY, then Enter" value={customCue} onChange={(e) => setCustomCue(e.target.value.toUpperCase())}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && customCue.trim()) { cue(customCue.trim(), 'info'); setCustomCue(''); } }} />
              <button className="btn small primary" disabled={!customCue.trim()} onClick={() => { cue(customCue.trim(), 'info'); setCustomCue(''); }}>Send</button>
              <button className="btn small" disabled={!customCue.trim() || customCues.includes(customCue.trim())} onClick={() => { void setLocal('hostCustomCues', [...customCues, customCue.trim()]); setCustomCue(''); }} title="Keep it as a button">＋ Save</button>
            </div>
          </div>

          {live && (
            <div className="lv-block">
              <div className="lv-label">Metronome <span className="muted">all phones flash together · M</span></div>
              <div className="lv-metro">
                <button className="btn small icon" onClick={() => cmd({ type: 'metro', running: live.metro.running, bpm: live.metro.bpm - 1 })} aria-label="Slower">−</button>
                <input className="bpm-input" type="number" value={live.metro.bpm} aria-label="BPM" onChange={(e) => cmd({ type: 'metro', running: live.metro.running, bpm: Number(e.target.value) || live.metro.bpm })} />
                <button className="btn small icon" onClick={() => cmd({ type: 'metro', running: live.metro.running, bpm: live.metro.bpm + 1 })} aria-label="Faster">+</button>
                <select value={live.metro.timeSignature} onChange={(e) => cmd({ type: 'metro', running: live.metro.running, timeSignature: e.target.value })} aria-label="Time signature">
                  {SIGS.map((s) => <option key={s}>{s}</option>)}
                </select>
                <button className="btn small" onClick={() => { const v = tap.current(); if (v) cmd({ type: 'metro', running: live.metro.running, bpm: v }); }}>Tap</button>
                <button className={`btn small lv-start ${live.metro.running ? 'danger-solid' : 'primary'}`} onClick={() => cmd({ type: 'metro', running: !live.metro.running })} title="M">
                  {live.metro.running ? '■ Stop' : '▶ Start'}
                </button>
                <BeatDots metro={live.metro} beat={beat} />
                <button className={`btn small icon click-toggle ${clickSound ? 'on' : ''}`} onClick={() => setClickSound(!clickSound)} aria-pressed={clickSound}
                  title={clickSound ? 'Click sound on this Mac: ON (click to mute)' : 'Click sound on this Mac: OFF (click to hear it)'}>
                  {clickSound ? '🔊' : '🔇'}
                </button>
              </div>
            </div>
          )}

          <div className="lv-two">
            <div className="lv-card">
              <div className="lv-label">Pad <span className="muted">this Mac · P</span></div>
              <PadControls songKey={live?.key ?? live?.song?.key ?? null} compact />
              <label className="check small lv-check"><input type="checkbox" checked={padFollow} onChange={(e) => void setLocal('hostPadFollow', e.target.checked)} /> Follow the live key</label>
            </div>
            <div className="lv-card">
              <div className="lv-label">Screens <span className="muted">B blanks phones</span></div>
              <div className="chart-toggle lv-proj" role="group" aria-label="Projector">
                {(['lyrics', 'black', 'logo'] as const).map((m) => (
                  <button key={m} className={(live?.projector ?? 'lyrics') === m ? 'on' : ''} onClick={() => cmd({ type: 'projector', mode: m, logoText })}>
                    {m === 'lyrics' ? 'Lyrics' : m === 'black' ? 'Black' : 'Logo'}
                  </button>
                ))}
              </div>
              <input className="lv-logo" placeholder="Logo text, e.g. Welcome" value={logoText} aria-label="Logo screen text"
                onChange={(e) => void setLocal('hostLogoText', e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                onBlur={() => live?.projector === 'logo' && cmd({ type: 'projector', mode: 'logo', logoText })} />
              <div className="lv-row">
                <button className={`btn small grow ${live?.blank ? 'warn-solid' : ''}`} onClick={() => cmd({ type: 'blank', blank: !live?.blank })} title="B">{live?.blank ? 'Unblank phones' : 'Blank phones'}</button>
                <button className="btn small ghost" onClick={() => confirm('Clear the live screen on all phones?') && cmd({ type: 'clear' })}>Clear live</button>
              </div>
            </div>
          </div>

          <div className="lv-foot">
            <button className="lv-link" onClick={() => setModal('people')}>
              📱 {clients.length} connected{clients.length ? ` · ${synced} up to date` : ''}{clients.some((c) => !c.following) ? ` · ${clients.filter((c) => !c.following).length} browsing` : ''}
            </button>
            <button className="lv-link" onClick={() => setModal('keys')}>⌨ Shortcuts</button>
          </div>
        </section>
      </div>

      {modal && (
        <div className="modal-back" onClick={() => setModal(null)}>
          <div className="modal host-modal" onClick={(e) => e.stopPropagation()}>
            {modal === 'qr' && (
              <>
                <h2>Scan to join</h2>
                {addr ? (
                  <>
                    <Qr text={joinUrl} size={340} />
                    <p className="join-code mono">{session}</p>
                    <p className="mono small">{joinUrl}</p>
                    <p className="muted small">Phones must be on the same Wi-Fi as this Mac. Members can also tap <strong>Join Live</strong> in their AZWorship app and scan this code, so their own theme comes along. After that they can tap <strong>Rejoin Live</strong> any time, no scanning. If you make a new session code, read the 3-digit number out: phones can type it in.</p>
                  </>
                ) : <p className="bad">This Mac is not on a network. Connect to the church Wi-Fi or the travel router.</p>}
                {info.addresses.length > 1 && (
                  <label>Network
                    <select value={addrIdx} onChange={(e) => setAddrIdx(Number(e.target.value))}>
                      {info.addresses.map((a, i) => <option key={a.url} value={i}>{a.name} · {a.address}</option>)}
                    </select>
                  </label>
                )}
                <div className="row">
                  <button className="btn ghost small" onClick={() => confirm('Start a new session? Everyone connected will need to scan the new code.') && conn?.newSession()}>New session code</button>
                  <button className="btn" onClick={() => setModal(null)}>Done</button>
                </div>
              </>
            )}
            {modal === 'people' && (
              <div className="stack">
                <h3>Connected ({clients.length})</h3>
                <div className="presence">
                  {clients.length === 0 && <p className="muted small">No phones yet. Click the join code at the top to show the QR code.</p>}
                  {clients.slice().sort((a, b) => a.name.localeCompare(b.name)).map((c) => (
                    <div key={c.clientId} className="presence-row">
                      <span className={live && c.ackSeq >= live.seq ? 'ok' : 'pending'}>{live && c.ackSeq >= live.seq ? '✓' : '…'}</span>
                      <span>{c.name}{c.instrument && <span className="muted small"> · {c.instrument}</span>}</span>
                      <span className="muted small">{c.role === 'stage' ? 'stage' : c.view}</span>
                      {!c.following && <span className="pill warn">browsing</span>}
                    </div>
                  ))}
                </div>
                <p className="muted small">✓ = showing the latest. "Browsing" = they unlocked Follow to look ahead.</p>
                <button className="btn" onClick={() => setModal(null)}>Done</button>
              </div>
            )}
            {modal === 'keys' && (
              <div className="stack">
                <h3>Keyboard shortcuts</h3>
                <table className="keys-table"><tbody>
                  {[['Enter', 'Send the previewed song live'], ['↑ ↓', 'Previous / next section'], ['← →', 'Previous / next song in the setlist'], ['1 - 8', 'Cues'], ['Esc', 'Clear the cue'], ['M', 'Start / stop the metronome'], ['P', 'Start / stop the pad'], ['B', 'Blank / unblank phones']].map(([k, d]) => (
                    <tr key={k}><td><kbd>{k}</kbd></td><td>{d}</td></tr>
                  ))}
                </tbody></table>
                <p className="muted small">Bluetooth pedals use the keys set in Settings → Pedals & Controllers.</p>
                <button className="btn" onClick={() => setModal(null)}>Done</button>
              </div>
            )}
            {modal === 'projector' && (
              <>
                <h2>Projector screen</h2>
                <p className="muted">Big lyrics for the congregation, no chords. It follows the section you press, and shows the song title and CCLI number at the bottom.</p>
                <button className="btn primary big" onClick={() => { window.open('/#/display', '_blank'); setModal(null); }}>Open on this Mac</button>
                <p className="muted small">With a projector or TV plugged into this Mac, it opens full screen there. Otherwise drag the window to the projector and double-click it for full screen.</p>
                {addr && (
                  <>
                    <h4>Or on another computer</h4>
                    <p className="muted small">On the projection laptop (same Wi-Fi), open this in any browser:</p>
                    <p className="mono">{addr.url}/display</p>
                  </>
                )}
                <button className="btn" onClick={() => setModal(null)}>Done</button>
              </>
            )}
            {modal === 'stage' && addr && (
              <>
                <h2>Stage display</h2>
                <p className="muted">Open this on a tablet or TV browser at the front of the stage: big lyrics of the current section, next line, clock and cues.</p>
                <Qr text={`${addr.url}/stage?s=${session}`} size={240} />
                <p className="mono small">{addr.url}/stage?s={session}</p>
                <button className="btn" onClick={() => setModal(null)}>Done</button>
              </>
            )}
            {modal === 'net' && (
              <>
                <h2>Network test</h2>
                {addr ? (
                  <>
                    <p>1. Put a phone on the <strong>same Wi-Fi</strong> as this Mac. 2. Scan this code with the phone camera.</p>
                    <Qr text={`${addr.url}/nettest`} size={220} />
                    <p className="mono small">{addr.url}/nettest</p>
                    <h4>Phones that reached this Mac</h4>
                    {(snap?.netTests ?? []).length === 0 ? (
                      <p className="muted small">None yet. If the phone shows “can't connect”, the Wi-Fi is probably blocking device-to-device traffic (client or AP isolation). Use the travel router, or ask for isolation to be turned off on the church router.</p>
                    ) : (
                      <ul className="net-hits">
                        {snap!.netTests.slice().reverse().map((h, i) => (
                          <li key={i}>✅ {h.device} · {h.ip} · {new Date(h.at).toLocaleTimeString()}</li>
                        ))}
                      </ul>
                    )}
                    <p className="muted small">This Mac's addresses: {info.addresses.map((a) => `${a.address} (${a.name})`).join(', ')}. Port {info.port}. If macOS asks whether AZWorship Host may accept incoming connections, choose Allow.</p>
                  </>
                ) : <p className="bad">This Mac has no network address. Join a Wi-Fi network first.</p>}
                <button className="btn" onClick={() => setModal(null)}>Done</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
