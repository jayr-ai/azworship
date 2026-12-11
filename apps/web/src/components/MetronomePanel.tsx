import { useEffect, useRef, useState } from 'react';
import { Metronome, canVibrate, createTapTempo, openTorch, parseTimeSignature } from '../metronome';
import { setPrefs, type Prefs } from '../prefs';

const SIGS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'];

interface Props {
  initialBpm: number | null;
  initialTimeSig: string | null;
  prefs: Prefs;
  onClose: () => void;
}

/** Floating metronome bar + full-screen beat flash. */
export function MetronomePanel({ initialBpm, initialTimeSig, prefs, onClose }: Props) {
  const [bpm, setBpm] = useState(initialBpm || 72);
  const [sig, setSig] = useState(initialTimeSig || '4/4');
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState<{ n: number; accent: boolean; id: number } | null>(null);
  const engine = useRef<Metronome | null>(null);
  const torch = useRef<Awaited<ReturnType<typeof openTorch>>>(null);
  const tap = useRef(createTapTempo());
  const m = prefs.metronome;
  const mRef = useRef(m);
  mRef.current = m;

  const beatsPerBar = parseTimeSignature(sig).beats;

  useEffect(() => {
    engine.current = new Metronome({
      bpm, beatsPerBar, sound: m.sound, volume: m.volume,
      onBeat: (e) => {
        setBeat({ n: e.beat, accent: e.accent, id: performance.now() });
        const cur = mRef.current;
        if (cur.vibrate && canVibrate()) navigator.vibrate(e.accent ? 60 : 30);
        if (torch.current) {
          torch.current.set(true);
          setTimeout(() => torch.current?.set(false), Math.min(cur.flashMs, 90));
        }
      },
    });
    return () => {
      engine.current?.stop();
      torch.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engine.current?.update({ bpm, beatsPerBar, sound: m.sound, volume: m.volume });
  }, [bpm, beatsPerBar, m.sound, m.volume]);

  useEffect(() => {
    let cancelled = false;
    if (running && m.torch && !torch.current) {
      void openTorch().then((t) => {
        if (cancelled) t?.close();
        else torch.current = t;
      });
    }
    if (!running && torch.current) {
      torch.current.close();
      torch.current = null;
    }
    return () => {
      cancelled = true;
    };
  }, [running, m.torch]);

  const toggle = () => {
    if (running) {
      engine.current?.stop();
      setRunning(false);
      setBeat(null);
    } else {
      engine.current?.start();
      setRunning(true);
    }
  };

  const onTap = () => {
    const v = tap.current();
    if (v) setBpm(Math.max(30, Math.min(260, v)));
  };

  const flashColor = beat?.accent ? m.accentColor : m.beatColor;

  return (
    <>
      {running && beat && m.flash !== 'off' && (
        <div
          key={beat.id}
          className={`beat-flash ${m.flash === 'border' ? 'border' : 'full'}`}
          style={{ ['--flash' as string]: flashColor, animationDuration: `${m.flashMs}ms` }}
        />
      )}
      <div className="metro-bar">
        <div className="metro-dots">
          {Array.from({ length: beatsPerBar }, (_, i) => (
            <span key={i} className={`dot ${running && beat?.n === i ? (i === 0 ? 'on accent' : 'on') : ''}`} />
          ))}
        </div>
        <div className="metro-controls">
          <button className="btn" onClick={() => setBpm((b) => Math.max(30, b - 1))} aria-label="Slower">−</button>
          <input
            className="bpm-input"
            type="number"
            inputMode="numeric"
            value={bpm}
            onChange={(e) => setBpm(Math.max(30, Math.min(260, Number(e.target.value) || 30)))}
          />
          <button className="btn" onClick={() => setBpm((b) => Math.min(260, b + 1))} aria-label="Faster">+</button>
          <select value={sig} onChange={(e) => setSig(e.target.value)}>
            {SIGS.map((s) => <option key={s}>{s}</option>)}
          </select>
          <button className="btn" onClick={onTap}>Tap</button>
          <button className={`btn ${m.sound ? '' : 'off'}`} onClick={() => setPrefs((p) => ({ metronome: { ...p.metronome, sound: !p.metronome.sound } }))} title="Click sound">
            {m.sound ? '🔊' : '🔇'}
          </button>
          <button className={`btn primary`} onClick={toggle}>{running ? 'Stop' : 'Start'}</button>
          <button className="btn ghost" onClick={() => { engine.current?.stop(); onClose(); }} aria-label="Close metronome">✕</button>
        </div>
      </div>
    </>
  );
}
