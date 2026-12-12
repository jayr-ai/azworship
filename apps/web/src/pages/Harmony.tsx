// /song/:id/harmony - vocal parts for backup singers: make them (sing in / MIDI), fix notes, practise.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  allChords, harmonize, hzToMidi, keyInterval, midiName, newId, newPart, noteAt, parseChordPro, PART_LABELS, quantizeNotes, readMidi,
  scalePcs, sectionLyrics, topLine, transposeChord, writeMidi, type Harmony, type HarmonyStyle, type HMarker, type HNote, type HPart, type Song,
} from '@azworship/core';
import { db } from '../db';
import { useCanEdit } from '../hooks';
import { getLocal } from '../prefs';
import { deleteHarmony, saveHarmony } from '../repo';
import { audioCtx, PartPlayer, playRef, shifted, startMic, TRACK_ID, type MicStream, type VoiceSound } from '../harmony/audio';
import { fmtTime } from '../harmony/recording';
import { PART_COLORS, PianoRoll, type TracePoint } from '../harmony/PianoRoll';
import { Recorder } from '../harmony/Recorder';
import { FromRecording, type RecordingMelody } from '../harmony/FromRecording';

export function HarmonyPage() {
  const { id } = useParams();
  const song = useLiveQuery(() => (id ? db.songs.get(id) : undefined), [id]);
  const harmony = useLiveQuery(async () => (id ? (await db.harmonies.where('songId').equals(id).toArray()).find((h) => !h.deletedAt) ?? null : null), [id]);
  if (song === undefined || harmony === undefined) return <div className="page muted">Loading…</div>;
  if (!song || song.deletedAt) return <div className="page">Song not found. <Link to="/">Back to songs</Link></div>;
  return <HarmonyScreen song={song} harmony={harmony} />;
}

/** Section names in chart order (for markers) and their words. */
function useChart(song: Song) {
  return useMemo(() => {
    const parsed = parseChordPro(song.content);
    const names: string[] = [];
    const words = new Map<string, string>();
    for (const s of parsed.sections) {
      if (!s.label) continue;
      if (!names.includes(s.label)) names.push(s.label);
      if (!words.has(s.label)) words.set(s.label, sectionLyrics(s));
    }
    return { names, words };
  }, [song.content]);
}

function HarmonyScreen({ song, harmony }: { song: Song; harmony: Harmony | null }) {
  const canEdit = useCanEdit();
  const playKey = song.playKey ?? song.key;
  const [tab, setTab] = useState<'practise' | 'edit'>(harmony ? 'practise' : 'edit');
  const [rerecord, setRerecord] = useState(false);
  const chart = useChart(song);
  const missingTable = useLiveQuery(async () => (await getLocal<boolean>('missingTable:harmonies', false)) || (await getLocal<boolean>('missingColumn:harmonies', false)), []);

  const create = async (melody: HNote[], markers: HMarker[], bpm: number | null, extra: HPart[] = [], rec?: RecordingMelody) => {
    const base: Harmony = harmony ?? {
      id: newId(), songId: song.id, name: 'Harmony', key: playKey, bpm, style: 'worship', parts: [], markers: [], updatedAt: '', deletedAt: null, dirty: 1,
    };
    // Parts are made in the recording's key when the melody came from one, else in the song's play key.
    const key = rec?.key ?? playKey;
    const mel = newPart('melody', melody);
    const chords = allChords(song.content).map((c) => transposeChord(c, keyInterval(song.key, key), key));
    const gen = extra.length ? extra : harmonize(melody, { key, chords, bpm, style: base.style });
    if (rec) {
      await db.recordings.put({ id: base.id, name: rec.file.name, blob: rec.file, size: rec.file.size, duration: rec.duration, updatedAt: new Date().toISOString() });
    } else {
      await db.recordings.delete(base.id);
    }
    await saveHarmony({
      ...base, key, bpm: bpm ?? base.bpm, parts: [mel, ...gen], markers: markers.length || rec ? markers : base.markers,
      recording: rec ? { name: rec.file.name, duration: Math.round(rec.duration * 10) / 10 } : null,
    });
    setRerecord(false);
    setTab('edit');
  };

  return (
    <div className="page harmony-page">
      <header className="page-head">
        <Link className="btn ghost" to={`/song/${song.id}`} aria-label="Back to the song">‹</Link>
        <div className="grow">
          <h1 className="h-title">🎶 Harmony</h1>
          <div className="muted small">{song.title}{song.artist ? ` · ${song.artist}` : ''}</div>
        </div>
        {harmony && canEdit && (
          <div className="seg-switch h-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'practise'} className={tab === 'practise' ? 'on' : ''} onClick={() => setTab('practise')}>Practise</button>
            <button role="tab" aria-selected={tab === 'edit'} className={tab === 'edit' ? 'on' : ''} onClick={() => setTab('edit')}>Edit parts</button>
          </div>
        )}
      </header>
      {canEdit && missingTable && (
        <p className="banner warn small">Harmony parts are saved on this device but not shared with the team yet: run <code>supabase/migrations/003_harmonies.sql</code> in Supabase (SQL Editor). If you ran it before, run it once more: it has a new column.</p>
      )}

      {!harmony && !canEdit && (
        <div className="card">
          <h3>No harmony parts yet</h3>
          <p className="muted">Your music director can make the parts for this song. They will appear here after Sync.</p>
        </div>
      )}

      {(!harmony || rerecord) && canEdit && (
        <Setup song={song} playKey={playKey} sections={chart.names} hasHarmony={!!harmony} onCancel={harmony ? () => setRerecord(false) : undefined} onMelody={create} />
      )}

      {harmony && !rerecord && tab === 'edit' && canEdit && (
        <Editor song={song} harmony={harmony} onRerecord={() => setRerecord(true)} onPractise={() => setTab('practise')} />
      )}
      {harmony && !rerecord && (tab === 'practise' || !canEdit) && <Practice song={song} harmony={harmony} words={chart.words} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Set up: where the melody comes from
// ---------------------------------------------------------------------------
function Setup({ song, playKey, sections, hasHarmony, onMelody, onCancel }: {
  song: Song;
  playKey: string;
  sections: string[];
  hasHarmony: boolean;
  onMelody: (melody: HNote[], markers: HMarker[], bpm: number | null, extra?: HPart[], rec?: RecordingMelody) => Promise<void>;
  onCancel?: () => void;
}) {
  const [src, setSrc] = useState<'sing' | 'midi' | 'recording' | null>(null);
  const chartChords = useMemo(() => [...new Set(allChords(song.content).map((c) => transposeChord(c, keyInterval(song.key, playKey), playKey)))], [song.content, song.key, playKey]);
  const [midi, setMidi] = useState<{ bpm: number | null; tracks: { name: string; notes: HNote[] }[] } | null>(null);
  const [track, setTrack] = useState(0);
  const [allAsParts, setAllAsParts] = useState(false);
  const [err, setErr] = useState('');

  const loadMidi = async (f: File) => {
    setErr('');
    try {
      const r = readMidi(new Uint8Array(await f.arrayBuffer()));
      if (!r.tracks.length) throw new Error('No notes found in this MIDI file.');
      setMidi(r);
      setTrack(0);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  if (src === 'recording') {
    return <FromRecording chartKey={playKey} chords={chartChords} sections={sections} onCancel={() => setSrc(null)} onUse={(r) => void onMelody(r.melody, r.markers, song.bpm, [], r)} />;
  }
  if (src === 'sing') return <Recorder songKey={playKey} bpm={song.bpm} sections={sections} onCancel={() => setSrc(null)} onUse={(m, mk, bpm) => void onMelody(m, mk, bpm)} />;

  return (
    <div className="card">
      <div className="row between wrap">
        <h3>{hasHarmony ? 'Replace the melody' : 'Make harmony parts'}</h3>
        {onCancel && <button className="btn small ghost" onClick={onCancel}>Cancel</button>}
      </div>
      <p className="muted small">
        First the app needs the melody. Then it writes harmony parts that fit the chords of this song, and everyone can practise their part.
        {hasHarmony && ' Hand-edited parts will be replaced.'}
      </p>
      <div className="h-sources">
        <button className="h-source" onClick={() => setSrc('recording')}>
          <span className="h-source-ic">🎧</span>
          <strong>From a recording (MP3)</strong>
          <span className="muted small">The app listens to the song and finds the melody. Fastest; check the notes after.</span>
        </button>
        <button className="h-source" onClick={() => setSrc('sing')}>
          <span className="h-source-ic">🎙</span>
          <strong>Sing it in</strong>
          <span className="muted small">Best: your lead singer sings the melody once. Most accurate.</span>
        </button>
        <label className="h-source">
          <span className="h-source-ic">🎼</span>
          <strong>Import a MIDI file</strong>
          <span className="muted small">From notation software or a MIDI you have.</span>
          <input type="file" accept=".mid,.midi,audio/midi" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setSrc('midi'); void loadMidi(f); } }} />
        </label>
      </div>
      {err && <p className="error small">{err}</p>}
      {src === 'midi' && midi && (
        <div className="stack">
          <label>Melody track
            <select value={track} onChange={(e) => setTrack(Number(e.target.value))}>
              {midi.tracks.map((t, i) => <option key={i} value={i}>{t.name} ({t.notes.length} notes)</option>)}
            </select>
          </label>
          {midi.tracks.length > 1 && (
            <label className="check"><input type="checkbox" checked={allAsParts} onChange={(e) => setAllAsParts(e.target.checked)} /> Use the other tracks as the harmony parts (instead of writing new ones)</label>
          )}
          <PianoRoll parts={[{ id: 'm', role: 'melody', notes: topLine(midi.tracks[track].notes), look: 'main' }]} playing={false} pps={40} height={180} keyPcs={scalePcs(playKey)} noteKey={playKey} />
          <button className="btn primary" onClick={() => {
            const melody = topLine(midi.tracks[track].notes);
            const extra = allAsParts ? midi.tracks.filter((_, i) => i !== track).map((t) => ({ ...newPart('custom', topLine(t.notes)), name: t.name })) : [];
            void onMelody(melody, [], midi.bpm ?? song.bpm, extra);
          }}>✓ Use this</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Edit: fix notes, regenerate, export
// ---------------------------------------------------------------------------
function Editor({ song, harmony, onRerecord, onPractise }: { song: Song; harmony: Harmony; onRerecord: () => void; onPractise: () => void }) {
  const [h, setH] = useState(harmony);
  const [partId, setPartId] = useState(harmony.parts[0]?.id ?? '');
  const [sel, setSel] = useState<{ partId: string; index: number } | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [pps, setPps] = useState(70);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsg] = useState('');
  const undo = useRef<Harmony[]>([]);
  const player = useRef<PartPlayer | null>(null);
  const recFile = useLiveQuery(async () => (await db.recordings.get(harmony.id)) ?? null, [harmony.id]);
  const [withRec, setWithRec] = useState(true);
  useEffect(() => { player.current?.setTrack(withRec && recFile ? recFile.blob : null); }, [recFile, withRec]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setH(harmony), [harmony.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => player.current?.dispose(), []);

  const part = h.parts.find((p) => p.id === partId) ?? h.parts[0];
  const melody = h.parts.find((p) => p.role === 'melody');
  const beat = h.bpm ? 60 / h.bpm : 0.5;

  const commit = (next: Harmony, mark = true) => {
    undo.current.push(h);
    if (undo.current.length > 60) undo.current.shift();
    setH(next);
    if (mark) setMsg('');
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveHarmony(next), 700);
    player.current?.setParts(next.parts);
  };
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);
  const setPartNotes = (id: string, notes: HNote[]) =>
    commit({ ...h, parts: h.parts.map((p) => (p.id === id ? { ...p, notes: notes.slice().sort((a, b) => a.t - b.t), edited: true } : p)) });

  const selNote = sel ? h.parts.find((p) => p.id === sel.partId)?.notes[sel.index] : null;
  const changeSel = (fn: (n: HNote) => HNote | null) => {
    if (!sel) return;
    const p = h.parts.find((x) => x.id === sel.partId)!;
    const notes = p.notes.slice();
    const next = fn(notes[sel.index]);
    if (next) {
      notes[sel.index] = next;
      if (next.m !== notes[sel.index].m || true) playRef(next.m, 0.35);
    } else {
      notes.splice(sel.index, 1);
      setSel(null);
    }
    setPartNotes(p.id, notes);
    if (next) setSel({ partId: p.id, index: notes.slice().sort((a, b) => a.t - b.t).indexOf(next) });
  };

  const regenerate = (style: HarmonyStyle) => {
    if (!melody) return;
    const edited = h.parts.some((p) => p.role !== 'melody' && p.edited);
    if (edited && !window.confirm('Write new harmony parts? Notes you changed by hand in the harmony parts will be replaced.')) return;
    const chords = allChords(song.content).map((c) => transposeChord(c, keyInterval(song.key, h.key), h.key));
    const gen = harmonize(melody.notes, { key: h.key, chords, bpm: h.bpm, style });
    commit({ ...h, style, parts: [melody, ...gen] });
    setPartId(melody.id);
    setMsg(style === 'satb' ? 'Wrote alto, tenor and bass.' : 'Wrote high and low harmony.');
  };

  const togglePlay = () => {
    if (!player.current) {
      player.current = new PartPlayer();
      if (withRec && recFile) player.current.setTrack(recFile.blob);
    }
    const p = player.current;
    if (playing) {
      p.pause();
      setPlaying(false);
      return;
    }
    p.setParts(h.parts);
    p.onEnd = () => setPlaying(false);
    p.play();
    setPlaying(true);
  };

  const exportMidi = () => {
    const blob = new Blob([writeMidi(h.parts, h.bpm ?? 100) as BlobPart], { type: 'audio/midi' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${song.title} - harmony.mid`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="stack">
      <div className="card h-editor">
        <div className="row wrap gap">
          <div className="h-parts">
            {h.parts.map((p) => (
              <button key={p.id} className={`h-chip ${p.id === part?.id ? 'on' : ''}`} style={{ ['--c' as string]: PART_COLORS[p.role] }} onClick={() => { setPartId(p.id); setSel(null); }}>
                <span className="h-dot" />{p.name}
              </button>
            ))}
          </div>
          <span className="grow" />
          {recFile && <label className="check small"><input type="checkbox" checked={withRec} onChange={(e) => setWithRec(e.target.checked)} /> With the recording</label>}
          <button className={`btn small ${playing ? 'danger-solid' : 'primary'}`} onClick={togglePlay}>{playing ? '■ Stop' : '▶ Play all'}</button>
        </div>
        <PianoRoll
          parts={h.parts.map((p) => ({ id: p.id, role: p.role, notes: p.notes, look: p.id === part?.id ? 'main' : 'dim' }))}
          markers={h.markers} playing={playing} pps={pps} setPps={setPps} height={320} keyPcs={scalePcs(h.key)} noteKey={h.key}
          clock={() => player.current?.time() ?? 0} selected={sel}
          onTapNote={(pid, i) => {
            if (pid !== part?.id) setPartId(pid);
            setSel({ partId: pid, index: i });
            const n = h.parts.find((x) => x.id === pid)?.notes[i];
            if (n) playRef(n.m, 0.4);
          }}
          onTapEmpty={(t, m) => {
            if (addMode && part) {
              const n = { t: h.bpm ? Math.round(t / (beat / 2)) * (beat / 2) : t, d: beat, m };
              setPartNotes(part.id, [...part.notes, n]);
              playRef(m, 0.35);
            } else {
              setSel(null);
              player.current?.seek(t);
            }
          }}
          onSeek={(t) => player.current?.seek(t)}
        />
        <div className="h-tools">
          <span className="muted small h-sel">{selNote ? `${midiName(selNote.m, h.key)} · ${selNote.d.toFixed(2)}s` : addMode ? 'Tap the grid to add a note' : 'Tap a note to change it'}</span>
          <button className="btn small" disabled={!selNote} onClick={() => changeSel((n) => ({ ...n, m: n.m + 1 }))} title="Higher">▲</button>
          <button className="btn small" disabled={!selNote} onClick={() => changeSel((n) => ({ ...n, m: n.m - 1 }))} title="Lower">▼</button>
          <button className="btn small" disabled={!selNote} onClick={() => changeSel((n) => ({ ...n, t: Math.max(0, n.t - beat / 4) }))} title="Earlier">◀</button>
          <button className="btn small" disabled={!selNote} onClick={() => changeSel((n) => ({ ...n, t: n.t + beat / 4 }))} title="Later">▶</button>
          <button className="btn small" disabled={!selNote} onClick={() => changeSel((n) => ({ ...n, d: Math.max(0.06, n.d - beat / 4) }))} title="Shorter">⇤</button>
          <button className="btn small" disabled={!selNote} onClick={() => changeSel((n) => ({ ...n, d: n.d + beat / 4 }))} title="Longer">⇥</button>
          <button className="btn small ghost danger" disabled={!selNote} onClick={() => changeSel(() => null)} title="Delete note">🗑</button>
          <button className={`btn small ${addMode ? 'primary' : ''}`} onClick={() => { setAddMode((a) => !a); setSel(null); }}>＋ Add notes</button>
          <button className="btn small" disabled={!undo.current.length} onClick={() => { const prev = undo.current.pop(); if (prev) { setH(prev); void saveHarmony(prev); player.current?.setParts(prev.parts); setSel(null); } }}>↶ Undo</button>
        </div>
      </div>

      <div className="card">
        <h3>{part?.name ?? 'Part'}</h3>
        <div className="row wrap gap">
          {part && <button className="btn small" onClick={() => setPartNotes(part.id, part.notes.map((n) => ({ ...n, m: n.m + 12 })))}>Octave up</button>}
          {part && <button className="btn small" onClick={() => setPartNotes(part.id, part.notes.map((n) => ({ ...n, m: n.m - 12 })))}>Octave down</button>}
          {part && h.bpm && <button className="btn small" onClick={() => setPartNotes(part.id, quantizeNotes(part.notes, h.bpm!, 0.5))}>Line up with the beat</button>}
          {part && part.role !== 'melody' && h.parts.length > 2 && (
            <button className="btn small ghost danger" onClick={() => { if (window.confirm(`Remove the ${part.name} part?`)) { commit({ ...h, parts: h.parts.filter((p) => p.id !== part.id) }); setPartId(h.parts[0].id); } }}>Remove part</button>
          )}
        </div>
        <h3>Harmony</h3>
        <p className="muted small">Written from the melody and this song's chords{h.key ? ` in ${h.key}` : ''}. Worship style is what most praise teams sing; SATB gives four-part choir parts.</p>
        <div className="row wrap gap">
          <button className={`btn small ${h.style === 'worship' ? 'primary' : ''}`} onClick={() => regenerate('worship')}>Worship: high + low</button>
          <button className={`btn small ${h.style === 'satb' ? 'primary' : ''}`} onClick={() => regenerate('satb')}>SATB choir</button>
        </div>
        {msg && <p className="small ok-text">{msg}</p>}
        <h3>More</h3>
        <div className="row wrap gap">
          <button className="btn small primary" onClick={onPractise}>🎧 Practise</button>
          <button className="btn small" onClick={onRerecord}>🎙 Replace the melody</button>
          <button className="btn small" onClick={exportMidi} title="For notation apps or other musicians">⬇ MIDI file</button>
          <button className="btn small ghost danger" onClick={() => { if (window.confirm('Delete all harmony parts for this song, for the whole team?')) void deleteHarmony(h.id); }}>Delete harmony</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Practise: the rehearsal studio
// ---------------------------------------------------------------------------
const MIX = {
  learn: { mine: 1, others: 0.3, label: '1 · Learn', tip: 'Your part loud, the others soft.' },
  blend: { mine: 0.45, others: 0.6, label: '2 · Blend', tip: 'Your part soft, so you lean on your own voice.' },
  solo: { mine: 0, others: 0.7, label: '3 · On your own', tip: 'Your part off. Sing it against the others.' },
} as const;

function Practice({ song, harmony, words }: { song: Song; harmony: Harmony; words: Map<string, string> }) {
  const myPartKey = `harmonyPart:${song.id}`;
  const [mine, setMine] = useState<string>(() => {
    const saved = localStorage.getItem(myPartKey);
    return harmony.parts.find((p) => p.id === saved)?.id ?? harmony.parts.find((p) => p.role !== 'melody')?.id ?? harmony.parts[0]?.id ?? '';
  });
  useEffect(() => localStorage.setItem(myPartKey, mine), [mine, myPartKey]);
  const [mix, setMix] = useState<keyof typeof MIX>('learn');
  const [vols, setVols] = useState<Record<string, number>>({});
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [loopIdx, setLoopIdx] = useState(-1);
  const [sound, setSound] = useState<VoiceSound>('piano');
  const [pps, setPps] = useState(60);
  const [checking, setChecking] = useState(false);
  const [meter, setMeter] = useState<{ target: number | null; sung: number | null; cents: number | null }>({ target: null, sung: null, cents: null });
  const [score, setScore] = useState<{ hit: number; total: number }>({ hit: 0, total: 0 });
  const [err, setErr] = useState('');
  const [, setTick] = useState(0);
  const player = useRef<PartPlayer | null>(null);
  const mic = useRef<MicStream | null>(null);
  const trace = useRef<TracePoint[]>([]);
  const recFile = useLiveQuery(async () => (await db.recordings.get(harmony.id)) ?? null, [harmony.id]);
  const [withRec, setWithRec] = useState(true);
  const useRec = withRec && !!recFile;
  const playKey = song.playKey ?? song.key;
  const nowKey = useRec ? harmony.key : playKey;

  // Play in the song's current key, even if the parts were made in another one.
  // With the recording on, parts stay in the recording's key (a recording cannot change key).
  let transpose = useRec ? 0 : keyInterval(harmony.key, playKey);
  if (transpose > 6) transpose -= 12;
  const parts = useMemo(() => harmony.parts.map((p) => ({ ...p, notes: shifted(p.notes, transpose) })), [harmony.parts, transpose]);
  const myPart = parts.find((p) => p.id === mine);
  const markers = harmony.markers;
  const loops = markers.map((m, i) => ({ label: m.label, a: m.t, b: markers[i + 1]?.t ?? Math.max(...parts.flatMap((p) => p.notes.map((n) => n.t + n.d)), m.t + 1) }));

  const getPlayer = () => {
    if (!player.current) {
      player.current = new PartPlayer();
      player.current.onEnd = () => setPlaying(false);
      if (useRec) player.current.setTrack(recFile!.blob);
    }
    return player.current;
  };
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    p.setTrack(useRec ? recFile!.blob : null);
  }, [useRec, recFile]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    player.current?.dispose();
    mic.current?.stop();
  }, []);

  // Keep the player in step with the settings.
  const volOf = (id: string) => (muted[id] ? 0 : vols[id] ?? (id === TRACK_ID ? 0.7 : id === mine ? MIX[mix].mine : MIX[mix].others));
  useEffect(() => {
    if (!player.current) return;
    const p = player.current;
    p.setParts(parts);
    for (const part of parts) p.setGain(part.id, volOf(part.id));
    if (useRec) p.setGain(TRACK_ID, volOf(TRACK_ID));
  });
  useEffect(() => { player.current?.setRate(rate); }, [rate]);
  useEffect(() => { player.current?.setSound(sound); }, [sound]);
  useEffect(() => { player.current?.setLoop(loopIdx >= 0 ? [loops[loopIdx].a, loops[loopIdx].b] : null); }, [loopIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing) return;
    const iv = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(iv);
  }, [playing]);

  const toggle = () => {
    const p = getPlayer();
    if (playing) {
      p.pause();
      setPlaying(false);
      return;
    }
    p.setParts(parts);
    for (const part of parts) p.setGain(part.id, volOf(part.id));
    if (useRec) p.setGain(TRACK_ID, volOf(TRACK_ID));
    p.setRate(rate);
    p.setSound(sound);
    p.setLoop(loopIdx >= 0 ? [loops[loopIdx].a, loops[loopIdx].b] : null);
    trace.current = [];
    setScore({ hit: 0, total: 0 });
    p.play();
    setPlaying(true);
  };

  const toggleCheck = async () => {
    if (checking) {
      mic.current?.stop();
      mic.current = null;
      setChecking(false);
      return;
    }
    setErr('');
    audioCtx();
    try {
      // Voice processing stays on so the app's own sound is not taken for your voice (headphones are still best).
      mic.current = await startMic((f) => {
        const p = player.current;
        if (!p || !p.isPlaying()) {
          setMeter((m) => (m.sung === null ? m : { ...m, sung: null, cents: null }));
          return;
        }
        const t = p.time();
        const target = myPart ? noteAt(myPart.notes, t) : null;
        const sung = f.f > 0 && f.c > 0.82 ? hzToMidi(f.f) : null;
        let ok: boolean | null = null;
        let cents: number | null = null;
        if (sung !== null && target) {
          // Any octave counts (men singing a part written for women, and the other way round).
          let d = (sung - target.m) * 100;
          d = ((((d + 600) % 1200) + 1200) % 1200) - 600;
          cents = Math.round(d);
          ok = Math.abs(d) <= 50;
          setScore((s) => ({ hit: s.hit + (ok ? 1 : 0), total: s.total + 1 }));
        }
        if (sung !== null) {
          trace.current.push({ t, m: target && cents !== null ? target.m + cents / 100 : sung, ok });
          if (trace.current.length > 4000) trace.current.splice(0, 800);
        }
        setMeter({ target: target?.m ?? null, sung, cents });
      }, false);
      setChecking(true);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const now = player.current?.time() ?? 0;
  const len = player.current?.length || Math.max(useRec ? recFile!.duration : 0, ...parts.flatMap((p) => p.notes.map((n) => n.t + n.d)));
  const curMarker = [...markers].reverse().find((m) => m.t <= now + 0.05) ?? null;
  const lyric = curMarker ? words.get(curMarker.label) : null;
  const mm = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const pct = score.total > 20 ? Math.round((score.hit / score.total) * 100) : null;

  return (
    <div className="stack studio">
      {transpose !== 0 && <p className="muted small">Parts were made in {harmony.key}; playing in {playKey} to match the song.</p>}
      {useRec && harmony.key !== playKey && <p className="muted small">Playing in {harmony.key}, the key of the recording. Turn the recording off to practise in {playKey}.</p>}
      {harmony.recording && recFile === null && <AddRecording harmony={harmony} />}
      <div className="card">
        <div className="row wrap gap">
          <span className="muted small">I sing</span>
          <div className="h-parts">
            {parts.map((p) => (
              <button key={p.id} className={`h-chip ${p.id === mine ? 'on' : ''}`} style={{ ['--c' as string]: PART_COLORS[p.role] }} onClick={() => setMine(p.id)}>
                <span className="h-dot" />{p.name}
              </button>
            ))}
          </div>
        </div>
        <PianoRoll
          parts={parts.map((p) => ({ id: p.id, role: p.role, notes: p.notes, look: p.id === mine ? 'main' : 'dim' }))}
          markers={markers} playing={playing} pps={pps} setPps={setPps} height={300} keyPcs={scalePcs(useRec ? harmony.key : playKey)} noteKey={useRec ? harmony.key : playKey}
          clock={() => player.current?.time() ?? 0} trace={checking ? trace : undefined}
          onSeek={(t) => { getPlayer().seek(t); setTick((n) => n + 1); }}
          onTapNote={(pid, i) => { const n = parts.find((p) => p.id === pid)?.notes[i]; if (n) { playRef(n.m, 0.6, sound); getPlayer().seek(n.t); } }}
        />
        {(curMarker || lyric) && (
          <div className="studio-words">
            {curMarker && <span className="sec-label">{curMarker.label}</span>}
            {lyric && <div className="studio-lyric">{lyric}</div>}
          </div>
        )}
        <div className="studio-transport">
          <button className="btn" onClick={() => { getPlayer().seek(loopIdx >= 0 ? loops[loopIdx].a : 0); setTick((n) => n + 1); }} aria-label="Back to the start">⏮</button>
          <button className={`btn big ${playing ? 'danger-solid' : 'primary'}`} onClick={toggle}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
          <span className="mono small">{mm(now)} / {mm(len)}</span>
          <span className="grow" />
          <label className="small">Speed
            <select value={rate} onChange={(e) => setRate(Number(e.target.value))}>
              {[0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1].map((r) => <option key={r} value={r}>{Math.round(r * 100)}%</option>)}
            </select>
          </label>
          <label className="small">Loop
            <select value={loopIdx} onChange={(e) => setLoopIdx(Number(e.target.value))}>
              <option value={-1}>Whole song</option>
              {loops.map((l, i) => <option key={i} value={i}>{l.label}</option>)}
            </select>
          </label>
          <label className="small">Sound
            <select value={sound} onChange={(e) => setSound(e.target.value as VoiceSound)}>
              <option value="piano">Piano</option>
              <option value="ooh">Choir "ooh"</option>
            </select>
          </label>
        </div>
        {!markers.length && <p className="muted small">Tip: section markers (Verse, Chorus…) make looping a part easy. Add them when singing the melody in.</p>}
      </div>

      <div className="studio-grid">
        <div className="card">
          <h3>Mix</h3>
          <div className="seg-switch mix-steps">
            {(Object.keys(MIX) as (keyof typeof MIX)[]).map((k) => (
              <button key={k} className={mix === k ? 'on' : ''} onClick={() => { setMix(k); setVols({}); setMuted({}); }}>{MIX[k].label}</button>
            ))}
          </div>
          <p className="muted small">{MIX[mix].tip}</p>
          {recFile && (
            <div className="mix-row">
              <span className="h-dot" style={{ ['--c' as string]: '#94a3b8' }} />
              <span className="mix-name">Recording</span>
              <button className={`btn small ${useRec ? 'ghost' : 'danger-solid'}`} onClick={() => setWithRec((w) => !w)} aria-label="Recording on or off" title={useRec ? 'Turn the recording off' : 'Turn the recording on'}>{useRec ? '🔈' : '🔇'}</button>
              <input type="range" min={0} max={100} value={useRec ? Math.round(volOf(TRACK_ID) * 100) : 0} disabled={!useRec} aria-label="Recording volume"
                onChange={(e) => setVols((v) => ({ ...v, [TRACK_ID]: Number(e.target.value) / 100 }))} />
            </div>
          )}
          {parts.map((p) => (
            <div key={p.id} className="mix-row">
              <span className="h-dot" style={{ ['--c' as string]: PART_COLORS[p.role] }} />
              <span className="mix-name">{p.name}{p.id === mine ? ' (you)' : ''}</span>
              <button className={`btn small ${muted[p.id] ? 'danger-solid' : 'ghost'}`} onClick={() => setMuted((m) => ({ ...m, [p.id]: !m[p.id] }))} aria-label={`Mute ${p.name}`}>{muted[p.id] ? '🔇' : '🔈'}</button>
              <input type="range" min={0} max={100} value={Math.round(volOf(p.id) * 100)} aria-label={`${p.name} volume`}
                onChange={(e) => { setVols((v) => ({ ...v, [p.id]: Number(e.target.value) / 100 })); setMuted((m) => ({ ...m, [p.id]: false })); }} />
            </div>
          ))}
        </div>

        <div className="card">
          <div className="row between"><h3>🎤 Check my pitch</h3>
            <button className={`btn small ${checking ? 'danger-solid' : 'primary'}`} onClick={() => void toggleCheck()}>{checking ? 'Stop listening' : 'Start listening'}</button>
          </div>
          <p className="muted small">Sing along while it plays: green dots mean you are on your note. Headphones work best, so the phone hears only you.</p>
          {err && <p className="error small">{err}</p>}
          {checking && (
            <div className="meter">
              <div className="meter-notes">
                <div><span className="muted small">Your note</span><strong>{meter.target !== null ? midiName(meter.target, nowKey) : '-'}</strong></div>
                <div><span className="muted small">You sing</span><strong className={meter.cents === null ? '' : Math.abs(meter.cents) <= 50 ? 'ok-text' : 'warn-text'}>{meter.sung !== null ? midiName(Math.round(meter.sung), nowKey) : '-'}</strong></div>
              </div>
              <div className="meter-bar" aria-label="Pitch">
                <span className="meter-zone" />
                {meter.cents !== null && <span className={`meter-needle ${Math.abs(meter.cents) <= 50 ? 'ok' : ''}`} style={{ left: `${50 + Math.max(-50, Math.min(50, meter.cents / 4))}%` }} />}
              </div>
              <div className="row between small muted"><span>Too low</span><span>{meter.cents === null ? '' : Math.abs(meter.cents) <= 50 ? 'On it' : meter.cents > 0 ? 'A bit high' : 'A bit low'}</span><span>Too high</span></div>
              {pct !== null && <p className="meter-score">On pitch <strong>{pct}%</strong> of the time this run</p>}
            </div>
          )}
          {myPart && !checking && (
            <button className="btn small" onClick={() => myPart.notes[0] && playRef(myPart.notes[0].m, 1.2, sound)}>🎵 My first note ({myPart.notes[0] ? midiName(myPart.notes[0].m, nowKey) : '-'})</button>
          )}
        </div>
      </div>
      <p className="muted small">Parts: {harmony.parts.map((p) => PART_LABELS[p.role] === p.name ? p.name : `${p.name}`).join(', ')}. Made {harmony.style === 'satb' ? 'as SATB' : 'worship style'}.</p>
    </div>
  );
}

/** A singer adds their own copy of the recording the parts were made from. */
function AddRecording({ harmony }: { harmony: Harmony }) {
  const [err, setErr] = useState('');
  const rec = harmony.recording!;
  const add = async (f: File) => {
    setErr('');
    const el = new Audio();
    const url = URL.createObjectURL(f);
    const duration = await new Promise<number>((resolve) => {
      el.onloadedmetadata = () => resolve(el.duration);
      el.onerror = () => resolve(NaN);
      el.src = url;
    });
    URL.revokeObjectURL(url);
    if (!Number.isFinite(duration)) return setErr('This file could not be read as audio.');
    if (Math.abs(duration - rec.duration) > 2 &&
      !window.confirm(`This file is ${fmtTime(duration)} long; the parts were made from one that is ${fmtTime(rec.duration)}. It may be a different version and the parts may not line up. Use it anyway?`)) return;
    await db.recordings.put({ id: harmony.id, name: f.name, blob: f, size: f.size, duration, updatedAt: new Date().toISOString() });
  };
  return (
    <div className="card row wrap gap">
      <div className="grow">
        <strong>🎧 Practise over the original recording</strong>
        <p className="muted small">The parts were made from <strong>{rec.name}</strong> ({fmtTime(rec.duration)}). Add your copy of that song on this device to sing along with it.</p>
        {err && <p className="error small">{err}</p>}
      </div>
      <label className="btn small primary">
        📁 Add the recording
        <input type="file" accept="audio/*,.mp3,.m4a,.wav,.aac" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void add(f); }} />
      </label>
    </div>
  );
}
