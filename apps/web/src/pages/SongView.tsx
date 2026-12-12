import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { arrangementToShorthand, setSectionNote, transposeKey, viewKeys, type ArrangementItem, type Section, type SetlistItem, type Song } from '@azworship/core';
import { db } from '../db';
import { setPrefs, usePrefs } from '../prefs';
import { saveSong } from '../repo';
import { useCanEdit, useWakeLock } from '../hooks';
import { SongRenderer, useRenderedSections } from '../components/SongRenderer';
import { ChordDiagram } from '../components/ChordDiagram';
import { MetronomePanel } from '../components/MetronomePanel';
import { RehearsalPanel } from '../components/Rehearsal';
import { PadControls } from '../components/PadControls';
import { usePad } from '../pads';
import { useSongLayout, ZoomControl, ZoomedChart, ZOOM_MAX, ZOOM_MIN } from '../components/ChartZoom';

/** /song/:id */
export function SongPage() {
  const { id } = useParams();
  const song = useLiveQuery(() => (id ? db.songs.get(id) : undefined), [id]);
  if (song === undefined) return <div className="page muted">Loading…</div>;
  if (!song || song.deletedAt) return <div className="page">Song not found. <Link to="/">Back to songs</Link></div>;
  return <SongScreen song={song} />;
}

/** /set/:setId/:index - swipe through a setlist. */
export function SetPlayerPage() {
  const { setId, index } = useParams();
  const nav = useNavigate();
  const i = Number(index ?? 0);
  const setlist = useLiveQuery(() => (setId ? db.setlists.get(setId) : undefined), [setId]);
  const items = useLiveQuery(
    () => (setId ? db.setlistItems.where('setlistId').equals(setId).filter((x) => !x.deletedAt).sortBy('position') : []),
    [setId],
  );
  const item = items?.[i];
  const song = useLiveQuery(() => (item?.songId ? db.songs.get(item.songId) : undefined), [item?.songId]);
  if (!setlist || !items) return <div className="page muted">Loading…</div>;
  const go = (n: number) => n >= 0 && n < items.length && nav(`/set/${setId}/${n}`, { replace: true });
  const setCtx = { name: setlist.name, index: i, total: items.length, prev: () => go(i - 1), next: () => go(i + 1), setId: setId!, items };
  if (!item) return <div className="page">Empty setlist. <Link to={`/sets/${setId}`}>Edit setlist</Link></div>;
  if (!item.songId) {
    return (
      <div className="page set-text-item">
        <SetNav ctx={setCtx} />
        <div className="text-item">{item.text}</div>
      </div>
    );
  }
  if (!song) return <div className="page muted">Loading…</div>;
  return <SongScreen song={song} item={item} setCtx={setCtx} key={item.id} />;
}

interface SetCtx {
  name: string;
  index: number;
  total: number;
  prev: () => void;
  next: () => void;
  setId: string;
  items: SetlistItem[];
}

function SetNav({ ctx }: { ctx: SetCtx }) {
  return (
    <div className="set-nav">
      <button className="btn" disabled={ctx.index === 0} onClick={ctx.prev}>‹ Prev</button>
      <Link to={`/sets/${ctx.setId}`} className="set-nav-name">{ctx.name} · {ctx.index + 1}/{ctx.total}</Link>
      <button className="btn" disabled={ctx.index >= ctx.total - 1} onClick={ctx.next}>Next ›</button>
    </div>
  );
}

function SongScreen({ song, item, setCtx }: { song: Song; item?: SetlistItem; setCtx?: SetCtx }) {
  const prefs = usePrefs();
  const canEdit = useCanEdit();
  const nav = useNavigate();
  useWakeLock(true);
  const arrangements = useLiveQuery(() => db.arrangements.where('songId').equals(song.id).filter((a) => !a.deletedAt).toArray(), [song.id]) ?? [];
  const nextSong = useLiveQuery(async () => {
    if (!setCtx) return null;
    const n = setCtx.items[setCtx.index + 1];
    return n?.songId ? db.songs.get(n.songId) : null;
  }, [setCtx?.index, setCtx?.items]);

  const baseKey = item?.keyOverride ?? song.playKey ?? song.key;
  const [viewKey, setViewKey] = useState(baseKey);
  useEffect(() => setViewKey(baseKey), [baseKey]);
  const capo = prefs.capoBySong[song.id] ?? item?.capo ?? song.capo ?? 0;

  // Arrangement choice: setlist item > song default > full song.
  const defaultArrId = item?.arrangementId ?? (item?.sequence ? 'item' : arrangements.find((a) => a.isDefault)?.id ?? 'full');
  const [arrChoice, setArrChoice] = useState<string>(defaultArrId);
  useEffect(() => setArrChoice(defaultArrId), [defaultArrId]);
  const sequence: ArrangementItem[] | null = useMemo(() => {
    if (arrChoice === 'full') return null;
    if (arrChoice === 'item') return item?.sequence ?? null;
    return arrangements.find((a) => a.id === arrChoice)?.sequence ?? null;
  }, [arrChoice, arrangements, item]);

  const { allSections } = useRenderedSections(song, viewKey, capo, sequence, prefs);
  const keys = viewKeys(song.key, viewKey, capo);
  const [diagram, setDiagram] = useState<string | null>(null);
  const [metro, setMetro] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [noteMode, setNoteMode] = useState(false);
  const [rehearse, setRehearse] = useState(false);
  const [padOpen, setPadOpen] = useState(false);
  const pad = usePad();
  const [metroBpm, setMetroBpm] = useState<number | null>(null);
  const [noteFor, setNoteFor] = useState<Section | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const zoomCtl = useSongLayout(song.id, prefs);
  const hasHarmony = useLiveQuery(async () => (await db.harmonies.where('songId').equals(song.id).toArray()).some((h) => !h.deletedAt), [song.id]) ?? false;
  const [shown, setShown] = useState({ zoom: 1, cols: 1 });
  const onShown = useCallback((zoom: number, cols: number) => setShown((s) => (s.zoom === zoom && s.cols === cols ? s : { zoom, cols })), []);
  // Pinch to zoom (phones and trackpads that send touch).
  const [pinch, setPinch] = useState<number | null>(null);
  const pinchRef = useRef<{ d: number; z: number; now: number } | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const zoomRef = useRef(zoomCtl);
  zoomRef.current = zoomCtl;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) pinchRef.current = { d: dist(e.touches), z: shownRef.current.zoom, now: shownRef.current.zoom };
    };
    const move = (e: TouchEvent) => {
      const p = pinchRef.current;
      if (!p || e.touches.length !== 2) return;
      e.preventDefault();
      p.now = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, p.z * (dist(e.touches) / p.d)));
      setPinch(p.now);
    };
    const end = (e: TouchEvent) => {
      const p = pinchRef.current;
      if (!p || e.touches.length >= 2) return;
      pinchRef.current = null;
      setPinch(null);
      if (Math.abs(p.now - p.z) > 0.02) zoomRef.current.setZoom(p.now);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);
  const layout = pinch != null ? { ...zoomCtl.layout, zoom: pinch, fit: false } : zoomCtl.layout;

  // Auto-scroll
  useEffect(() => {
    if (!scrolling) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const step = (t: number) => {
      const el = scroller.current;
      if (!el) return;
      acc += ((t - last) / 1000) * prefs.autoScrollSpeed;
      last = t;
      if (acc >= 1) {
        el.scrollTop += Math.floor(acc);
        acc -= Math.floor(acc);
      }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) setScrolling(false);
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [scrolling, prefs.autoScrollSpeed]);

  // Pedals / keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const el = scroller.current;
      if (!el) return;
      const page = el.clientHeight * 0.85;
      if (prefs.pedals.next.includes(e.key)) {
        e.preventDefault();
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && setCtx) setCtx.next();
        else el.scrollBy({ top: page, behavior: 'smooth' });
      } else if (prefs.pedals.prev.includes(e.key)) {
        e.preventDefault();
        el.scrollBy({ top: -page, behavior: 'smooth' });
      } else if (prefs.pedals.nextSong.includes(e.key) && setCtx) {
        e.preventDefault();
        setCtx.next();
      } else if (prefs.pedals.prevSong.includes(e.key) && setCtx) {
        e.preventDefault();
        setCtx.prev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prefs.pedals, setCtx]);

  // Swipe between set songs
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => (touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null);
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current || !setCtx || pinch != null) return;
    const dx = e.changedTouches[0].clientX - touch.current.x;
    const dy = e.changedTouches[0].clientY - touch.current.y;
    if (Math.abs(dx) > 80 && Math.abs(dx) > Math.abs(dy) * 2) (dx < 0 ? setCtx.next : setCtx.prev)();
    touch.current = null;
  };

  const setCapo = (c: number) => setPrefs((p) => ({ capoBySong: { ...p.capoBySong, [song.id]: Math.max(0, Math.min(11, c)) } }));
  const fontStep = (d: number) =>
    setPrefs((p) => ({ lyricSize: Math.max(12, Math.min(48, p.lyricSize + d)), chordSize: Math.max(11, Math.min(44, p.chordSize + d)) }));
  const cycleChordMode = () => {
    const order = ['normal', 'nashville', 'hidden'] as const;
    setPrefs((p) => ({ chordMode: order[(order.indexOf(p.chordMode as (typeof order)[number]) + 1) % order.length] ?? 'normal' }));
  };
  const transposed = viewKey !== baseKey;
  const saveKey = async () => {
    await saveSong({ ...song, playKey: viewKey === song.key ? null : viewKey }, { version: false });
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const strip = sequence && sequence.length ? arrangementToShorthand(sequence, allSections) : null;

  return (
    <div className="song-screen" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="song-top">
        <div className="song-top-row">
          <button className="btn ghost" onClick={() => (setCtx ? nav(`/sets/${setCtx.setId}`) : nav(-1))} aria-label="Back">‹</button>
          <div className="song-title-block">
            <div className="song-title">{song.title}</div>
            <div className="song-sub">
              {song.artist && <span>{song.artist}</span>}
              <span className="key-pill">Key {keys.playKey}</span>
              {capo > 0 && <span className="key-pill alt">Capo {capo} · {keys.shapeKey} shapes</span>}
              {song.bpm ? <span>{song.bpm} bpm</span> : null}
              {song.timeSignature ? <span>{song.timeSignature}</span> : null}
              {hasHarmony && <Link className="key-pill harmony-pill" to={`/song/${song.id}/harmony`} title="Practise your harmony part">🎶 Harmony</Link>}
            </div>
          </div>
          <button className="btn ghost" onClick={() => setToolsOpen((t) => !t)} aria-label="Tools">⚙︎</button>
        </div>
        {setCtx && <SetNav ctx={setCtx} />}
        {strip && <div className="arr-strip mono">{strip}</div>}
        {toolsOpen && (
          <div className="tools">
            <div className="tool">
              <span className="tool-label">Key</span>
              <button className="btn" onClick={() => setViewKey((k) => transposeKey(k, -1))}>−</button>
              <span className="tool-val">{viewKey}</span>
              <button className="btn" onClick={() => setViewKey((k) => transposeKey(k, 1))}>+</button>
              {transposed && canEdit && !item && <button className="btn small" onClick={saveKey}>Save as song key</button>}
              {transposed && <button className="btn ghost small" onClick={() => setViewKey(baseKey)}>Reset</button>}
            </div>
            <div className="tool">
              <span className="tool-label">My capo</span>
              <button className="btn" onClick={() => setCapo(capo - 1)}>−</button>
              <span className="tool-val">{capo}</span>
              <button className="btn" onClick={() => setCapo(capo + 1)}>+</button>
            </div>
            <div className="tool">
              <span className="tool-label">Text</span>
              <button className="btn" onClick={() => fontStep(-1)}>A−</button>
              <button className="btn" onClick={() => fontStep(1)}>A+</button>
              <button className="btn" onClick={cycleChordMode}>
                {prefs.chordMode === 'normal' ? 'Chords' : prefs.chordMode === 'nashville' ? 'Numbers' : prefs.chordMode === 'roots' ? 'Roots' : 'Lyrics only'}
              </button>
              <button className="btn" onClick={() => setPrefs((p) => ({ twoColumns: !p.twoColumns }))}>{prefs.twoColumns ? '2 col' : '1 col'}</button>
            </div>
            <div className="tool">
              <span className="tool-label">Order</span>
              <select value={arrChoice} onChange={(e) => setArrChoice(e.target.value)}>
                <option value="full">Full song (as written)</option>
                {item?.sequence && <option value="item">This setlist's order</option>}
                {arrangements.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isDefault ? ' (default)' : ''}</option>)}
              </select>
            </div>
            <div className="tool">
              <span className="tool-label">Scroll</span>
              <button className="btn" onClick={() => setScrolling((s) => !s)}>{scrolling ? 'Pause' : 'Auto-scroll'}</button>
              <input type="range" min={5} max={120} value={prefs.autoScrollSpeed} onChange={(e) => setPrefs({ autoScrollSpeed: Number(e.target.value) })} />
            </div>
            <div className="tool">
              <button className="btn" onClick={() => setMetro((m) => !m)}>Metronome</button>
              <button className="btn" onClick={fullscreen}>Full screen</button>
              <Link className="btn" to={`/print?song=${song.id}&key=${encodeURIComponent(viewKey)}`}>🖨 Print / PDF</Link>
              {(hasHarmony || canEdit) && <Link className="btn" to={`/song/${song.id}/harmony`}>🎶 {hasHarmony ? 'Harmony parts' : 'Make harmony parts'}</Link>}
              <button className={`btn ${noteMode ? 'primary' : ''}`} onClick={() => setNoteMode((m) => !m)}>📝 {noteMode ? 'Done with notes' : 'Notes'}</button>
              {canEdit && <Link className="btn" to={`/song/${song.id}/edit`}>Edit</Link>}
            </div>
          </div>
        )}
      </div>
      <div className="song-scroll" ref={scroller} onDoubleClick={() => setScrolling((s) => !s)}>
        {rehearse && <RehearsalPanel key={song.id} song={song} prefs={prefs} onMetronome={(bpm) => { setMetroBpm(bpm); setMetro(true); }} />}
        {(song.notes || item?.notes) && (
          <div className="notes">
            {item?.notes && <div><strong>Set note:</strong> {item.notes}</div>}
            {song.notes && <div>{song.notes}</div>}
          </div>
        )}
        <ZoomedChart layout={layout} prefs={prefs} scroller={scroller} onFit={zoomCtl.rememberFit} onShown={onShown}
          deps={[song.content, viewKey, capo, sequence, prefs.chordMode, prefs.lineSpacing, prefs.fontFamily, rehearse, noteMode]}>
          <SongRenderer
            song={song}
            playKey={viewKey}
            capo={capo}
            sequence={sequence}
            prefs={prefs}
            onChordTap={prefs.showDiagrams ? setDiagram : undefined}
            privateNotes={prefs.notesBySong[song.id]}
            onEditNote={noteMode ? setNoteFor : undefined}
          />
        </ZoomedChart>
        {setCtx && nextSong && (
          <button className="next-up" onClick={setCtx.next}>Next: {nextSong.title} ›</button>
        )}
        {song.copyright && <div className="copyright">{song.copyright}{song.ccli ? ` · CCLI ${song.ccli}` : ''}</div>}
      </div>
      {padOpen && (
        <div className="pad-bar">
          <div className="pad-bar-head"><strong>〰 Pad</strong><span className="muted small">Keeps playing between songs. Stop fades out.</span><button className="btn ghost small" onClick={() => setPadOpen(false)} aria-label="Close pad">✕</button></div>
          <PadControls songKey={viewKey} />
        </div>
      )}
      <div className="fab-row">
        <ZoomControl ctl={zoomCtl} shownZoom={shown.zoom} shownCols={shown.cols} />
        <button className={`fab ${padOpen ? 'on' : ''} ${pad.playing ? 'pad-on' : ''}`} onClick={() => setPadOpen((o) => !o)} aria-label="Pad" title="Ambient pad in the song's key">〰</button>
        <button className={`fab ${rehearse ? 'on' : ''}`} onClick={() => setRehearse((r) => !r)} aria-label="Rehearse" title="Rehearse: reference video, slow down, loop">🎧</button>
        <button className={`fab ${metro ? 'on' : ''}`} onClick={() => { setMetroBpm(null); setMetro((m) => !m); }} aria-label="Metronome">♩</button>
        <button className={`fab ${scrolling ? 'on' : ''}`} onClick={() => setScrolling((s) => !s)} aria-label="Auto-scroll">{scrolling ? '❚❚' : '▼'}</button>
      </div>
      {metro && <MetronomePanel key={metroBpm ?? 'song'} initialBpm={metroBpm ?? song.bpm} initialTimeSig={song.timeSignature} prefs={prefs} onClose={() => setMetro(false)} />}
      {noteFor && <NoteEditor song={song} section={noteFor} canShare={canEdit} initialMine={prefs.notesBySong[song.id]?.[noteFor.id] ?? ''} onClose={() => setNoteFor(null)} />}
      {diagram && <ChordDiagram chord={diagram} instrument={prefs.diagramInstrument} onClose={() => setDiagram(null)} />}
    </div>
  );
}

/** Add or change a note pinned to one section: private (this device) or for the whole team. */
function NoteEditor({ song, section, canShare, initialMine, onClose }: { song: Song; section: Section; canShare: boolean; initialMine: string; onClose: () => void }) {
  // Start from the parent's already-loaded settings (a fresh usePrefs() is empty on its first render).
  const [mine, setMine] = useState(initialMine);
  const [team, setTeam] = useState((section.notes ?? []).join(' / '));
  const save = async () => {
    await setPrefs((p) => {
      const forSong = { ...(p.notesBySong[song.id] ?? {}) };
      if (mine.trim()) forSong[section.id] = mine.trim();
      else delete forSong[section.id];
      return { notesBySong: { ...p.notesBySong, [song.id]: forSong } };
    });
    if (canShare && team.trim() !== (section.notes ?? []).join(' / ')) {
      await saveSong({ ...song, content: setSectionNote(song.content, section.id, team) });
    }
    onClose();
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal note-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Notes for {section.label}</h3>
        <label>🔒 Only me (this device)
          <textarea value={mine} onChange={(e) => setMine(e.target.value)} placeholder="e.g. Capo 2, start soft" autoFocus />
        </label>
        {canShare ? (
          <label>📌 Whole team (everyone sees it, also in Live)
            <textarea value={team} onChange={(e) => setTeam(e.target.value)} placeholder="e.g. Guitar only on this verse" />
          </label>
        ) : (
          (section.notes ?? []).length > 0 && <p className="muted small">Team note: {section.notes!.join(' / ')}</p>
        )}
        <div className="row">
          <button className="btn primary" onClick={() => void save()}>Save</button>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
