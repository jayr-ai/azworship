// Melody from a song recording (MP3): decode, find the sung line, pick the key, check by ear, mark sections.
import { useEffect, useMemo, useRef, useState } from 'react';
import { detectKey, framesToNotes, hzToMidi, newPart, scalePcs, type HMarker, type HNote, type MelodyResult } from '@azworship/core';
import { PartPlayer, TRACK_ID } from './audio';
import { PianoRoll, type TracePoint } from './PianoRoll';
import { decodeRecording, findMelody, fmtTime } from './recording';

const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B', 'Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

export interface RecordingMelody {
  melody: HNote[];
  markers: HMarker[];
  key: string;
  file: File;
  duration: number;
}

export function FromRecording({ chartKey, chords, sections, onUse, onCancel }: {
  /** The chart's play key and its chords there (used to find the recording's key). */
  chartKey: string;
  chords: string[];
  sections: string[];
  onUse: (r: RecordingMelody) => void;
  onCancel: () => void;
}) {
  const [phase, setPhase] = useState<'pick' | 'work' | 'review'>('pick');
  const [step, setStep] = useState('');
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<MelodyResult | null>(null);
  const [key, setKey] = useState(chartKey);
  const [keyGuess, setKeyGuess] = useState<string[]>([]);
  const [sens, setSens] = useState(50);
  const [snap, setSnap] = useState(true);
  const [markers, setMarkers] = useState<HMarker[]>([]);
  const [playing, setPlaying] = useState(false);
  const [guide, setGuide] = useState(70);
  const [, setTick] = useState(0);
  const player = useRef<PartPlayer | null>(null);
  useEffect(() => () => player.current?.dispose(), []);

  const load = async (f: File) => {
    setErr('');
    setFile(f);
    setPhase('work');
    setProgress(0);
    try {
      setStep('Reading the recording…');
      const { samples } = await decodeRecording(f);
      setStep('Listening for the melody…');
      const r = await findMelody(samples, setProgress);
      const guesses = detectKey(r.chroma, chords.length ? { key: chartKey, chords } : null);
      setKeyGuess(guesses.slice(0, 3).map((g) => g.key));
      setKey(guesses[0]?.key ?? chartKey);
      setRes(r);
      setMarkers([]);
      setPhase('review');
    } catch (e) {
      setErr((e as Error).message);
      setPhase('pick');
    }
  };

  // Higher sensitivity keeps weaker (quieter, more mixed-in) notes.
  const minClarity = 0.75 - (sens / 100) * 0.45;
  const notes = useMemo(
    () => (res ? framesToNotes(res.frames, { key, snap, minClarity, minDur: 0.12 }) : []),
    [res, key, snap, minClarity],
  );
  const trace = useRef<TracePoint[]>([]);
  useMemo(() => {
    trace.current = res ? res.frames.filter((f, i) => i % 2 === 0 && f.f > 0 && f.c >= minClarity).map((f) => ({ t: f.t, m: hzToMidi(f.f), ok: null })) : [];
  }, [res, minClarity]);

  const parts = useMemo(() => [{ ...newPart('melody', notes), id: 'm' }], [notes]);
  useEffect(() => {
    player.current?.setParts(parts);
  }, [parts]);
  useEffect(() => {
    player.current?.setGain('m', guide / 100);
  }, [guide]);
  useEffect(() => {
    if (!playing) return;
    const iv = setInterval(() => setTick((n) => n + 1), 200);
    return () => clearInterval(iv);
  }, [playing]);

  const getPlayer = () => {
    if (!player.current && file) {
      const p = new PartPlayer();
      p.setTrack(file);
      p.setGain(TRACK_ID, 0.8);
      p.setParts(parts);
      p.setGain('m', guide / 100);
      p.onEnd = () => setPlaying(false);
      player.current = p;
    }
    return player.current;
  };
  const toggle = () => {
    const p = getPlayer();
    if (!p) return;
    if (playing) {
      p.pause();
      setPlaying(false);
    } else {
      p.play();
      setPlaying(true);
    }
  };
  const mark = (label: string) => {
    const t = player.current?.time() ?? 0;
    setMarkers((ms) => [...ms.filter((m) => Math.abs(m.t - t) > 1), { t, label }].sort((a, b) => a.t - b.t));
  };

  const now = player.current?.time() ?? 0;
  const keyChoices = [...new Set([...keyGuess, chartKey, ...KEYS])];

  return (
    <div className="card rec">
      <div className="row between wrap">
        <h3>🎧 Melody from a recording</h3>
        {phase !== 'work' && <button className="btn small ghost" onClick={onCancel}>Cancel</button>}
      </div>

      {phase === 'pick' && (
        <>
          <p className="muted small">
            Choose an MP3 (or M4A, WAV) of the song, ideally the version your team sings. The app listens for the lead vocal and turns it into
            notes. Works best when the singer is clear in the mix; you can fix notes after.
          </p>
          <label className="btn primary big rec-btn">
            📁 Choose a recording
            <input type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
          </label>
          <p className="muted small">The file stays on this device. Each singer can add their own copy to practise over it.</p>
        </>
      )}

      {phase === 'work' && (
        <div className="stack">
          <p><strong>{file?.name}</strong></p>
          <p className="small">{step}</p>
          <div className="progress"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          <p className="muted small">A 4-minute song takes a few seconds on a computer, a little longer on a phone.</p>
        </div>
      )}

      {phase === 'review' && res && (
        <>
          <p className="small">
            Found <strong>{notes.length} notes</strong> in {fmtTime(res.duration)} of <strong>{file?.name}</strong>. Play it to check: the piano
            plays the notes found, along with the recording.
          </p>
          <div className="row wrap gap">
            <label className="small">Key of the recording
              <select value={key} onChange={(e) => setKey(e.target.value)}>
                {keyChoices.map((k, i) => <option key={k} value={k}>{k}{i === 0 ? ' (best match)' : keyGuess.includes(k) ? ' (possible)' : k === chartKey ? ' (your chart)' : ''}</option>)}
              </select>
            </label>
            {key !== chartKey && <span className="muted small">Your chart is in {chartKey}. Parts are made in {key} to match the recording; turn the recording off when practising to sing them in {chartKey}.</span>}
          </div>
          <PianoRoll
            parts={[{ id: 'm', role: 'melody', notes, look: 'main' }]} trace={trace} markers={markers} playing={playing} pps={45} height={240}
            keyPcs={scalePcs(key)} noteKey={key} clock={() => player.current?.time() ?? 0}
            onSeek={(t) => { getPlayer()?.seek(t); setTick((n) => n + 1); }}
            onTapEmpty={(t) => { getPlayer()?.seek(t); setTick((n) => n + 1); }}
          />
          <div className="studio-transport">
            <button className={`btn big ${playing ? 'danger-solid' : 'primary'}`} onClick={toggle}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
            <span className="mono small">{fmtTime(now)} / {fmtTime(res.duration)}</span>
            <span className="grow" />
            <label className="small">Piano notes
              <input type="range" min={0} max={100} value={guide} onChange={(e) => setGuide(Number(e.target.value))} aria-label="Volume of the notes found" />
            </label>
          </div>
          {sections.length > 0 && (
            <div className="rec-marks">
              <span className="muted small">While it plays, tap as each part starts:</span>
              {sections.map((s) => <button key={s} className="btn small" disabled={!playing} onClick={() => mark(s)}>{s}</button>)}
              {markers.length > 0 && <button className="btn small ghost" onClick={() => setMarkers([])}>Clear marks</button>}
            </div>
          )}
          <div className="row wrap gap">
            <label className="small grow">Pick up quieter notes
              <input type="range" min={0} max={100} value={sens} onChange={(e) => setSens(Number(e.target.value))} aria-label="Sensitivity" />
            </label>
            <label className="check"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Keep notes in the key</label>
          </div>
          <p className="muted small">Too many stray notes (from guitar or keys)? Move the slider left. Missing words? Move it right. Notes in instrumental parts can be deleted in the editor.</p>
          <div className="row wrap gap">
            <button className="btn primary" disabled={!notes.length || !file} onClick={() => { player.current?.pause(); setPlaying(false); onUse({ melody: notes, markers, key, file: file!, duration: res.duration }); }}>✓ Use this melody</button>
            <label className="btn">
              ↺ Another file
              <input type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { player.current?.dispose(); player.current = null; setPlaying(false); void load(f); } }} />
            </label>
          </div>
        </>
      )}
      {err && <p className="error small">{err}</p>}
    </div>
  );
}
