// Follower view (every musician's phone) and Stage monitor (/stage).
// The Host decides WHAT is shown; this device's own prefs decide HOW.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  decodeJoinPrefs, nextUp, parseChordPro, resolveArrangement, transposeKey,
  type LiveSetItem, type LiveState, type Song,
} from '@azworship/core';
import { setPrefs, usePrefs, type Prefs } from '../prefs';
import { SongRenderer } from '../components/SongRenderer';
import { useLive } from '../live/useLive';
import { LiveBeat } from '../live/LiveBeat';
import { itemLabel } from '../live/liveSong';
import { startKeepAwake, useKeepAwakeOnVisible } from '../live/keepAwake';
import { LAST_SESSION_KEY, type LiveSnapshot } from '../live/connection';

/** What each musician sees, by role. Drums get a song map instead of the chart. */
const VIEWS: { id: string; label: string; chordMode: Prefs['chordMode']; map?: boolean }[] = [
  { id: 'chords', label: 'Guitar / Keys: chords', chordMode: 'normal' },
  { id: 'lyrics', label: 'Vocals: lyrics only', chordMode: 'hidden' },
  { id: 'roots', label: 'Bass: root notes', chordMode: 'roots' },
  { id: 'drums', label: 'Drums: song map', chordMode: 'hidden', map: true },
  { id: 'nashville', label: 'Numbers (Nashville)', chordMode: 'nashville' },
];

function viewOf(prefs: Prefs) {
  return VIEWS.find((v) => v.id === prefs.liveView) ?? VIEWS.find((v) => v.chordMode === prefs.chordMode) ?? VIEWS[0];
}

const JOIN_KEYS: (keyof Prefs)[] = ['theme', 'custom', 'fontFamily', 'lyricSize', 'chordSize', 'lineSpacing', 'chordsBold', 'chordMode', 'liveView', 'metronome', 'member', 'capoBySong', 'notesBySong'];

/** Turn a live song into the Song shape the renderer expects. */
function asSong(s: NonNullable<LiveState['song']>): Song {
  return {
    id: s.id, title: s.title, artist: s.artist, key: s.key, content: s.content, bpm: s.bpm, timeSignature: s.timeSignature,
    playKey: null, capo: 0, language: null, tags: [], folderIds: [], ccli: null, referenceUrl: null, copyright: null,
    notes: s.notes ?? null, padEnabled: false, sourceRef: null, importRaw: null, updatedAt: '', deletedAt: null, dirty: 0,
  };
}

function StatusDot({ snap }: { snap: LiveSnapshot | null }) {
  const st = snap?.status ?? 'connecting';
  const label = st === 'live' ? 'Live' : st === 'reconnecting' ? 'Reconnecting…' : st === 'ended' ? 'Ended' : 'Connecting…';
  return <span className={`live-status ${st}`}><span className="pulse" />{label}</span>;
}

/** Id of the cue phones are showing right now (they hide it after about 6 s), or null. */
export function useShownCue(cue: LiveState['cue'] | undefined, serverNow: () => number): [number | null, (v: number | null) => void] {
  const [visible, setVisible] = useState<number | null>(null);
  useEffect(() => {
    if (!cue) return setVisible(null);
    const age = serverNow() - cue.at;
    if (age > 8000) return setVisible(null);
    setVisible(cue.id);
    const t = setTimeout(() => setVisible(null), Math.max(1500, 6000 - Math.max(0, age)));
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cue?.id]);
  return [visible, setVisible];
}

function CueBanner({ state, serverNow }: { state: LiveState | null; serverNow: () => number }) {
  const cue = state?.cue;
  const [visible, setVisible] = useShownCue(cue, serverNow);
  if (!cue || visible !== cue.id) return null;
  return (
    <div className={`cue-banner tone-${cue.tone}`} onClick={() => setVisible(null)}>
      {cue.text}
    </div>
  );
}

function JoinForm({ onJoin, prefs }: { onJoin: () => void; prefs: Prefs }) {
  const [name, setName] = useState(prefs.member.name);
  const [instrument, setInstrument] = useState(prefs.member.instrument);
  const [view, setView] = useState(viewOf(prefs).id);
  return (
    <div className="page live-join">
      <h1>Join Live</h1>
      <p className="muted">The Music Director's screen will appear on this phone.</p>
      <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mika" autoFocus /></label>
      <label>Instrument<input value={instrument} onChange={(e) => setInstrument(e.target.value)} placeholder="e.g. Keys" /></label>
      <label>Show
        <select value={view} onChange={(e) => setView(e.target.value)}>
          {VIEWS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
        </select>
      </label>
      <button
        className="btn primary big"
        disabled={!name.trim()}
        onClick={async () => {
          await setPrefs({ member: { name: name.trim(), instrument: instrument.trim() }, chordMode: VIEWS.find((v) => v.id === view)!.chordMode, liveView: view });
          void startKeepAwake();
          onJoin();
        }}
      >Join</button>
    </div>
  );
}

export function LiveFollowPage({ stage = false }: { stage?: boolean }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const prefs = usePrefs();
  // No code in the link (e.g. a bookmark of the Mac's address): use the last session on this phone.
  const session = (params.get('s') ?? localStorage.getItem(LAST_SESSION_KEY) ?? '').trim();
  const [ready, setReady] = useState(stage);
  // Already joined once on this phone: skip the name screen, so rejoining is one tap.
  useEffect(() => {
    if (prefs.member.name && !params.get('p')) setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.member.name]);

  // Settings passed from the member's own app (Join Live): apply once, then tidy the URL.
  useEffect(() => {
    const p = params.get('p');
    if (!p) return;
    const decoded = decodeJoinPrefs<Partial<Prefs>>(p);
    if (decoded) {
      const patch: Partial<Prefs> = {};
      for (const k of JOIN_KEYS) if (k in decoded) (patch as Record<string, unknown>)[k] = decoded[k];
      // An app with no name set must not wipe the name this phone already used here.
      if (!decoded.member?.name) delete patch.member;
      void setPrefs(patch).then(() => {
        if (decoded.member?.name) setReady(true);
      });
    }
    navigate(`/${stage ? 'stage' : 'live'}?s=${session}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!session) {
    return (
      <div className="page live-join">
        <h1>No live session</h1>
        <p className="muted">Scan the QR code on the Music Director's Mac, or open AZWorship → Live → Rejoin Live.</p>
        <NoSessionCode />
      </div>
    );
  }
  if (!ready) return <JoinForm prefs={prefs} onJoin={() => setReady(true)} />;
  return <LiveView session={session} prefs={prefs} stage={stage} />;
}

function LiveView({ session, prefs, stage }: { session: string; prefs: Prefs; stage: boolean }) {
  const viewDef = viewOf(prefs);
  const view = viewDef.id;
  const { conn, snap } = useLive({
    role: stage ? 'stage' : 'follower',
    session,
    name: stage ? 'Stage display' : prefs.member.name || 'Guest',
    instrument: stage ? '' : prefs.member.instrument,
    view: stage ? 'stage' : view,
  });
  useKeepAwakeOnVisible(true);
  const live = snap?.state ?? null;
  const serverNow = () => conn?.serverNow() ?? Date.now();
  const [following, setFollowing] = useState(true);
  const [browse, setBrowse] = useState<LiveSetItem | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [sound, setSound] = useState(false);

  useEffect(() => {
    conn?.setFollowing(following);
    if (following) setBrowse(null);
  }, [following, conn]);

  if (stage) return <StageView snap={snap} serverNow={serverNow} prefs={prefs} />;

  const shownSong = !following && browse?.song ? browse.song : live?.song ?? null;
  const shownKey = !following && browse ? browse.key || browse.song?.key || null : live?.key ?? null;
  const shownText = !following && browse && !browse.song ? browse.text ?? '' : !following && browse ? null : live?.text ?? null;
  const capo = shownSong ? prefs.capoBySong[shownSong.id] ?? 0 : 0;
  const next = live ? nextUp(live) : null;

  const setCapo = (n: number) =>
    shownSong && void setPrefs((p) => ({ capoBySong: { ...p.capoBySong, [shownSong.id]: Math.max(0, Math.min(11, n)) } }));
  const setView = (id: string) => {
    const v = VIEWS.find((x) => x.id === id) ?? VIEWS[0];
    void setPrefs({ chordMode: v.chordMode, liveView: v.id });
  };

  return (
    <div className="live-page">
      {live && <LiveBeat metro={live.metro} serverNow={serverNow} prefs={prefs} sound={sound} vibrate={prefs.metronome.vibrate} />}
      <CueBanner state={live} serverNow={serverNow} />
      <header className="live-head">
        <div className="live-head-row">
          <StatusDot snap={snap} />
          <div className="live-title">
            {shownSong ? (
              <>
                <strong>{shownSong.title}</strong>
                {shownKey && <span className="pill">Key {shownKey}{capo ? ` · capo ${capo} (${transposeKey(shownKey, -capo)} shapes)` : ''}</span>}
                {live?.metro && shownSong.bpm ? <span className="muted small"> {live.metro.bpm} bpm</span> : null}
              </>
            ) : <span className="muted">{live?.blank ? 'Blank screen' : shownText ? '' : 'Waiting for the Music Director…'}</span>}
          </div>
          <button className={`btn small ${following ? 'primary' : ''}`} onClick={() => setFollowing(!following)}>
            {following ? 'Following' : 'Free'}
          </button>
          <button className="btn small ghost" onClick={() => setShowTools(!showTools)} aria-label="Display options">Aa</button>
        </div>
        {live?.setlist && (
          <div className="now-next">
            {live.setlist.items.map((it, i) => (
              <button
                key={i}
                className={`nn-item ${i === live.index ? 'now' : ''} ${!following && browse === it ? 'browsing' : ''}`}
                onClick={() => {
                  setFollowing(false);
                  setBrowse(it);
                }}
              >
                {i === live.index ? '▶ ' : ''}{itemLabel(it)}
              </button>
            ))}
          </div>
        )}
        {!live?.setlist && next && <div className="now-next"><span className="muted small">Next: {itemLabel(next)}</span></div>}
        {showTools && (
          <div className="live-tools">
            <span>Capo</span>
            <button className="btn small" onClick={() => setCapo(capo - 1)}>−</button>
            <span className="mono">{capo}</span>
            <button className="btn small" onClick={() => setCapo(capo + 1)}>+</button>
            <span>Text</span>
            <button className="btn small" onClick={() => setPrefs((p) => ({ lyricSize: Math.max(12, p.lyricSize - 2), chordSize: Math.max(11, p.chordSize - 2) }))}>A−</button>
            <button className="btn small" onClick={() => setPrefs((p) => ({ lyricSize: Math.min(48, p.lyricSize + 2), chordSize: Math.min(44, p.chordSize + 2) }))}>A+</button>
            <select value={view} onChange={(e) => setView(e.target.value)} aria-label="View">
              {VIEWS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select>
            <button className={`btn small ${sound ? 'primary' : ''}`} onClick={() => setSound(!sound)}>{sound ? '🔊 Click on' : '🔇 Click off'}</button>
            {sound && (
              <>
                <span title="If the click sounds late compared with the flash, make it earlier">Click timing</span>
                <button className="btn small" onClick={() => setPrefs((p) => ({ metronome: { ...p.metronome, audioOffset: (p.metronome.audioOffset ?? 0) - 10 } }))}>Later</button>
                <span className="mono">{(prefs.metronome.audioOffset ?? 0) > 0 ? `${prefs.metronome.audioOffset} ms earlier` : (prefs.metronome.audioOffset ?? 0) < 0 ? `${-(prefs.metronome.audioOffset ?? 0)} ms later` : 'auto'}</span>
                <button className="btn small" onClick={() => setPrefs((p) => ({ metronome: { ...p.metronome, audioOffset: (p.metronome.audioOffset ?? 0) + 10 } }))}>Earlier</button>
              </>
            )}
          </div>
        )}
      </header>

      {snap?.status === 'ended' && <EndedBanner message={snap.error} retry={() => conn?.reconnectNow()} />}
      {snap?.status === 'reconnecting' && (
        <div className="live-banner warn">
          Connection lost. Showing the last song while reconnecting… <button className="btn small" onClick={() => conn?.reconnectNow()}>⟲ Reconnect now</button>
        </div>
      )}

      <main className="live-body">
        {following && live?.blank ? (
          <div className="live-blank" />
        ) : shownSong && viewDef.map ? (
          <SongMap song={shownSong} active={following ? live?.section ?? null : null} bpm={live?.metro.bpm ?? shownSong.bpm} sig={live?.metro.timeSignature ?? shownSong.timeSignature} mine={prefs.notesBySong[shownSong.id]} />
        ) : shownSong ? (
          <FollowSong song={shownSong} playKey={shownKey} capo={capo} prefs={prefs} active={following ? live?.section ?? null : null} />
        ) : shownText ? (
          <div className="live-text-item">{shownText}</div>
        ) : (
          <div className="live-empty muted">
            <div className="big-icon">♪</div>
            {snap?.status === 'live' ? 'Connected. The song will appear here when the Music Director deploys it.' : 'Connecting to the Host…'}
          </div>
        )}
      </main>

      {!following && (
        <button className="back-to-live btn primary" onClick={() => setFollowing(true)}>⟲ Back to Live</button>
      )}
    </div>
  );
}

function NoSessionCode() {
  const [code, setCode] = useState('');
  return (
    <div className="row">
      <input className="mono code-input" value={code} placeholder="Code" inputMode="numeric" pattern="[0-9]*" maxLength={3}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 3))} />
      <button className="btn primary" disabled={code.length !== 3} onClick={() => { location.replace(`${location.pathname}#/live?s=${code}`); location.reload(); }}>Join</button>
    </div>
  );
}

/** Session over (new code on the Mac): type the new 3-digit code here, no QR needed. */
function EndedBanner({ message, retry }: { message: string | null; retry: () => void }) {
  const [code, setCode] = useState('');
  const join = () => {
    localStorage.setItem(LAST_SESSION_KEY, code);
    location.replace(`${location.pathname}#/live?s=${code}`);
    location.reload();
  };
  return (
    <div className="live-banner bad ended-banner">
      <span>{message}</span>
      <span className="row">
        <input className="mono code-input" value={code} placeholder="New code" inputMode="numeric" pattern="[0-9]*" maxLength={3}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 3))} onKeyDown={(e) => e.key === 'Enter' && code.length === 3 && join()} />
        <button className="btn small primary" disabled={code.length !== 3} onClick={join}>Join</button>
        <button className="btn small" onClick={retry}>Try again</button>
      </span>
    </div>
  );
}

/** Drums view: the song's road map (sections in order, repeats, notes), the live one big. */
function SongMap({ song, active, bpm, sig, mine }: { song: NonNullable<LiveState['song']>; active: number | null; bpm: number | null; sig: string | null; mine?: Record<string, string> }) {
  const blocks = useMemo(() => {
    const parsed = parseChordPro(song.content);
    const list = song.sequence?.length
      ? resolveArrangement(song.sequence, parsed.sections).map((r) => ({ section: r.section, repeat: r.repeat }))
      : parsed.sections.map((section) => ({ section, repeat: 1 }));
    return list.map(({ section, repeat }) => {
      const first = section.lines.find((l) => l.type === 'lyrics');
      return {
        label: section.label || 'Song',
        repeat,
        first: first && first.type === 'lyrics' ? first.segments.map((s) => s.text).join('').replace(/\s+/g, ' ').trim() : '',
        notes: section.notes ?? [],
        id: section.id,
      };
    });
  }, [song]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active == null) return;
    ref.current?.querySelector(`[data-block="${active}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [active, song.id]);
  return (
    <div className="song-map" ref={ref}>
      <div className="map-tempo">{bpm ? <strong>{bpm} BPM</strong> : <span className="muted">No BPM set</span>}{sig ? <span> · {sig}</span> : null}</div>
      {blocks.map((b, i) => (
        <div key={i} data-block={i} className={`map-block ${active === i ? 'active' : ''} ${active != null && i === active + 1 ? 'next' : ''}`}>
          <div className="map-label">{b.label}{b.repeat > 1 && <span className="repeat-badge">x{b.repeat}</span>}{active != null && i === active + 1 && <span className="map-next">NEXT</span>}</div>
          {b.first && <div className="map-first">{b.first}</div>}
          {b.notes.map((n, j) => <div key={j} className="note-shared">📌 {n}</div>)}
          {mine?.[b.id] && <div className="note-private">🔒 {mine[b.id]}</div>}
        </div>
      ))}
    </div>
  );
}

export function FollowSong({ song, playKey, capo, prefs, active }: { song: NonNullable<LiveState['song']>; playKey: string | null; capo: number; prefs: Prefs; active: number | null }) {
  const s = useMemo(() => asSong(song), [song]);
  // Live always follows the Host's arrangement, one block per entry, so section numbers match the Host.
  const livePrefs = useMemo(() => ({ ...prefs, arrangementDisplay: 'follow' as const, expandRepeats: false }), [prefs]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    ref.current?.closest('.host-col')?.scrollTo({ top: 0 });
  }, [song.id]);
  useEffect(() => {
    if (active == null) return;
    const el = ref.current?.querySelector(`[data-block="${active}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [active, song.id]);
  return (
    <div ref={ref}>
      <SongRenderer song={s} playKey={playKey} capo={capo} sequence={song.sequence} prefs={livePrefs} activeBlock={active} privateNotes={prefs.notesBySong[song.id]} />
    </div>
  );
}

// ---------- Stage confidence monitor ----------

function StageView({ snap, serverNow, prefs }: { snap: LiveSnapshot | null; serverNow: () => number; prefs: Prefs }) {
  const live = snap?.state ?? null;
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const blocks = useMemo(() => {
    if (!live?.song) return [];
    const parsed = parseChordPro(live.song.content);
    if (live.song.sequence?.length) return resolveArrangement(live.song.sequence, parsed.sections).map((r) => ({ section: r.section, repeat: r.repeat }));
    return parsed.sections.map((section) => ({ section, repeat: 1 }));
  }, [live?.song]);
  const idx = live?.section ?? 0;
  const cur = blocks[idx];
  const nxt = blocks[idx + 1];
  const lyrics = (b: (typeof blocks)[number] | undefined) =>
    b ? b.section.lines.filter((l) => l.type === 'lyrics').map((l) => (l.type === 'lyrics' ? l.segments.map((s) => s.text).join('').trim() : '')).filter(Boolean) : [];
  const n = live ? nextUp(live) : null;
  return (
    <div className="stage-page">
      {live && <LiveBeat metro={live.metro} serverNow={serverNow} prefs={{ ...prefs, metronome: { ...prefs.metronome, flash: 'border' } }} sound={false} />}
      <CueBanner state={live} serverNow={serverNow} />
      <div className="stage-top">
        <StatusDot snap={snap} />
        <span className="stage-song">{live?.song ? `${live.song.title} · ${live.key}` : live?.text ?? ''}</span>
        <span className="stage-clock">{clock.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
      </div>
      {live?.blank ? null : cur ? (
        <>
          <div className="stage-label">{cur.section.label}{cur.repeat > 1 ? ` x${cur.repeat}` : ''}</div>
          <div className="stage-lyrics">{lyrics(cur).map((l, i) => <div key={i}>{l}</div>)}</div>
          {nxt && <div className="stage-next">Next: {nxt.section.label} · {lyrics(nxt)[0] ?? ''}</div>}
        </>
      ) : (
        <div className="stage-lyrics muted">{live?.text ?? 'Waiting…'}</div>
      )}
      <div className="stage-foot">{n ? `Next song: ${itemLabel(n)}` : ''}{live?.metro.running ? ` · ${live.metro.bpm} bpm` : ''}</div>
    </div>
  );
}
