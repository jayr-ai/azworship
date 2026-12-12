// Sing the melody in: live pitch, optional click + count-in, section markers, then notes.
import { useEffect, useRef, useState } from 'react';
import { framesToNotes, hzToMidi, midiName, parseKey, quantizeNotes, scalePcs, type HMarker, type HNote, type PitchFrame } from '@azworship/core';
import { audioCtx, ClickTrack, playRef, startMic, type MicStream } from './audio';
import { PianoRoll, type TracePoint } from './PianoRoll';

export function Recorder({ songKey, bpm: songBpm, sections, onUse, onCancel }: {
  songKey: string;
  bpm: number | null;
  /** Section names of the chart, in order (buttons to mark where you are). */
  sections: string[];
  onUse: (melody: HNote[], markers: HMarker[], bpm: number | null) => void;
  onCancel?: () => void;
}) {
  const [phase, setPhase] = useState<'ready' | 'countin' | 'rec' | 'review'>('ready');
  const [err, setErr] = useState('');
  const [useClick, setUseClick] = useState(!!songBpm);
  const [bpm, setBpm] = useState(songBpm ?? 72);
  const [live, setLive] = useState<{ m: number | null; level: number }>({ m: null, level: 0 });
  const [elapsed, setElapsed] = useState(0);
  const [markers, setMarkers] = useState<HMarker[]>([]);
  const [snap, setSnap] = useState(true);
  const [quant, setQuant] = useState(false);
  const [count, setCount] = useState(0);
  const frames = useRef<PitchFrame[]>([]);
  const trace = useRef<TracePoint[]>([]);
  const t0 = useRef(0);
  const mic = useRef<MicStream | null>(null);
  const clickT = useRef<ClickTrack | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const k = parseKey(songKey);
  const tonic = k ? 60 + k.pc - (k.pc > 6 ? 12 : 0) : 60;

  const cleanup = () => {
    mic.current?.stop();
    mic.current = null;
    clickT.current?.stop();
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => cleanup, []);

  const start = async () => {
    setErr('');
    frames.current = [];
    trace.current = [];
    setMarkers([]);
    const ctx = audioCtx();
    try {
      mic.current = await startMic((f) => {
        const m = f.f > 0 && f.c > 0.8 ? hzToMidi(f.f) : null;
        setLive({ m, level: f.level });
        if (!t0.current || f.at < t0.current) return; // still counting in
        const t = f.at - t0.current;
        frames.current.push({ t, f: f.f, c: f.c });
        if (m !== null) trace.current.push({ t, m, ok: null });
        if (trace.current.length > 6000) trace.current.splice(0, 1000);
      }, true);
    } catch (e) {
      setErr((e as Error).message);
      return;
    }
    const beat = 60 / bpm;
    const countIn = useClick ? 4 : 0;
    const startAt = ctx.currentTime + 0.15 + countIn * beat;
    t0.current = 0;
    if (useClick) {
      clickT.current = new ClickTrack();
      clickT.current.start(bpm, ctx.currentTime + 0.15);
      setPhase('countin');
      for (let i = 0; i < countIn; i++) timers.current.push(setTimeout(() => setCount(countIn - i), (0.15 + i * beat) * 1000));
    }
    timers.current.push(setTimeout(() => {
      t0.current = startAt;
      setPhase('rec');
    }, (startAt - ctx.currentTime) * 1000));
    if (!useClick) {
      t0.current = startAt;
      setPhase('rec');
    }
  };

  useEffect(() => {
    if (phase !== 'rec') return;
    const iv = setInterval(() => setElapsed(Math.max(0, audioCtx().currentTime - t0.current)), 200);
    return () => clearInterval(iv);
  }, [phase]);

  const stop = () => {
    cleanup();
    setPhase('review');
  };

  const mark = (label: string) => {
    const t = Math.max(0, audioCtx().currentTime - t0.current);
    setMarkers((ms) => [...ms.filter((m) => Math.abs(m.t - t) > 0.5), { t, label }]);
  };

  let notes = framesToNotes(frames.current, { key: songKey, snap });
  if (quant && bpm) notes = quantizeNotes(notes, bpm, 0.5);
  const recording = phase === 'rec' || phase === 'countin';
  const mm = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  return (
    <div className="card rec">
      <div className="row between wrap">
        <h3>🎙 Sing the melody</h3>
        {onCancel && !recording && <button className="btn small ghost" onClick={onCancel}>Cancel</button>}
      </div>
      {phase === 'ready' && (
        <>
          <p className="muted small">
            Sing the whole melody once, clearly, in the song's key (<strong>{songKey}</strong>). Use a quiet room. "Oo" or "la" works as
            well as the words. If you use the click, wear headphones.
          </p>
          <div className="row wrap gap">
            <button className="btn" onClick={() => playRef(tonic, 1.5)}>🎵 Key note ({midiName(tonic).replace(/\d/, '')})</button>
            <label className="check"><input type="checkbox" checked={useClick} onChange={(e) => setUseClick(e.target.checked)} /> Click + count-in</label>
            {useClick && (
              <label className="row gap small">BPM <input type="number" min={40} max={220} value={bpm} onChange={(e) => setBpm(Math.max(40, Math.min(220, Number(e.target.value) || 72)))} style={{ width: 72 }} /></label>
            )}
          </div>
          <button className="btn primary big rec-btn" onClick={() => void start()}>● Start recording</button>
        </>
      )}
      {recording && (
        <>
          <div className="rec-live">
            <span className={`rec-dot ${phase === 'rec' ? 'on' : ''}`} />
            <strong className="rec-note">{phase === 'countin' ? count || '…' : live.m !== null ? midiName(Math.round(live.m), songKey) : '-'}</strong>
            <span className="muted">{phase === 'countin' ? 'Count-in' : mm(elapsed)}</span>
            <span className="rec-level"><span style={{ width: `${Math.round(live.level * 100)}%` }} /></span>
          </div>
          {sections.length > 0 && (
            <div className="rec-marks">
              <span className="muted small">Tap as each part starts:</span>
              {sections.map((s) => <button key={s} className="btn small" disabled={phase !== 'rec'} onClick={() => mark(s)}>{s}</button>)}
            </div>
          )}
          <PianoRoll parts={[]} trace={trace} playing pps={60} height={200} clock={() => (phase === 'rec' ? audioCtx().currentTime - t0.current : 0)} markers={markers} keyPcs={scalePcs(songKey)} noteKey={songKey} />
          <button className="btn danger-solid big" onClick={stop}>■ Stop</button>
        </>
      )}
      {phase === 'review' && (
        <>
          {err && <p className="error small">{err}</p>}
          <p className="small">{notes.length ? <>Heard <strong>{notes.length} notes</strong> in {mm(frames.current.at(-1)?.t ?? 0)}. Check them below; you can fix single notes after.</> : 'No clear notes were heard. Try again a bit louder, closer to the microphone.'}</p>
          <PianoRoll parts={[{ id: 'm', role: 'melody', notes, look: 'main' }]} markers={markers} playing={false} pps={50} height={220} keyPcs={scalePcs(songKey)} noteKey={songKey} />
          <div className="row wrap gap">
            <label className="check"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Keep notes in the key</label>
            {useClick && <label className="check"><input type="checkbox" checked={quant} onChange={(e) => setQuant(e.target.checked)} /> Line up with the beat</label>}
          </div>
          <div className="row wrap gap">
            <button className="btn primary" disabled={!notes.length} onClick={() => onUse(notes, markers.sort((a, b) => a.t - b.t), useClick ? bpm : songBpm)}>✓ Use this melody</button>
            <button className="btn" onClick={() => setPhase('ready')}>↺ Sing again</button>
          </div>
        </>
      )}
      {err && phase !== 'review' && <p className="error small">{err}</p>}
    </div>
  );
}
