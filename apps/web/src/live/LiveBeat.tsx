// Metronome flash locked to the Host clock, so every phone flashes together.
import { useEffect, useRef, useState } from 'react';
import { nextBeat, type LiveMetro } from '@azworship/core';
import { canVibrate, parseTimeSignature } from '../metronome';
import type { Prefs } from '../prefs';

interface Props {
  metro: LiveMetro;
  serverNow: () => number;
  prefs: Prefs;
  sound: boolean;
  vibrate?: boolean;
  onBeat?: (beat: number) => void;
}

// Wake this early: room to schedule the click ahead of the beat when the speaker lags.
const AUDIO_LEAD_MS = 350;

/**
 * Audio-clock time at which a sound must start so it is HEARD `msFromNow` ms from now.
 * Phones (especially Android and Bluetooth) output audio 50-300 ms after it is scheduled;
 * getOutputTimestamp / outputLatency tell us by how much.
 */
function audioTimeFor(ctx: AudioContext, msFromNow: number, nudgeMs: number): number {
  const perfTarget = performance.now() + msFromNow - nudgeMs;
  let t: number | null = null;
  try {
    const ts = ctx.getOutputTimestamp?.();
    if (ts && ts.contextTime && ts.performanceTime) t = ts.contextTime + (perfTarget - ts.performanceTime) / 1000;
  } catch {
    /* not supported */
  }
  if (t == null) {
    const lat = (ctx as AudioContext & { outputLatency?: number }).outputLatency || ctx.baseLatency || 0;
    t = ctx.currentTime + (msFromNow - nudgeMs) / 1000 - lat;
  }
  return Math.max(ctx.currentTime, t);
}

export function LiveBeat({ metro, serverNow, prefs, sound, vibrate, onBeat }: Props) {
  const [beat, setBeat] = useState<{ n: number; accent: boolean; id: number } | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nowRef = useRef(serverNow);
  nowRef.current = serverNow;
  const onBeatRef = useRef(onBeat);
  onBeatRef.current = onBeat;
  const m = prefs.metronome;

  useEffect(() => {
    if (!metro.running) {
      setBeat(null);
      return;
    }
    if (sound && !ctxRef.current) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctxRef.current = new AC();
    }
    void ctxRef.current?.resume();
    const perBar = parseTimeSignature(metro.timeSignature).beats;
    const interval = 60000 / metro.bpm;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let n = nextBeat(metro, nowRef.current()).n;

    const schedule = () => {
      if (stopped) return;
      const at = metro.startAt + n * interval;
      const wait = at - nowRef.current();
      if (wait < -interval) {
        // Fell behind (tab was in the background): skip ahead.
        n = nextBeat(metro, nowRef.current()).n;
        return schedule();
      }
      // Wake up a little early to queue the click on the audio clock, then flash on time.
      timer = setTimeout(() => {
        if (stopped) return;
        const left = at - nowRef.current();
        const idx = n % perBar;
        const ctx = ctxRef.current;
        if (sound && ctx) {
          const t = audioTimeFor(ctx, Math.max(0, left), m.audioOffset ?? 0);
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.frequency.value = idx === 0 ? 1760 : 1100;
          gain.gain.setValueAtTime(0.0001, t);
          gain.gain.exponentialRampToValueAtTime(Math.max(0.001, m.volume), t + 0.002);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
          osc.connect(gain).connect(ctx.destination);
          osc.start(t);
          osc.stop(t + 0.06);
        }
        timer = setTimeout(() => {
          if (stopped) return;
          setBeat({ n: idx, accent: idx === 0, id: at });
          onBeatRef.current?.(idx);
          if (vibrate && canVibrate()) navigator.vibrate(idx === 0 ? 60 : 30);
          n++;
          schedule();
        }, Math.max(0, left));
      }, Math.max(0, wait - AUDIO_LEAD_MS));
    };
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [metro.running, metro.bpm, metro.timeSignature, metro.startAt, sound, vibrate, m.volume, m.audioOffset]);

  if (!metro.running || !beat || m.flash === 'off') return null;
  return (
    <div
      key={beat.id}
      className={`beat-flash ${m.flash === 'border' ? 'border' : 'full'}`}
      style={{ ['--flash' as string]: beat.accent ? m.accentColor : m.beatColor, animationDuration: `${m.flashMs}ms` }}
    />
  );
}

export function BeatDots({ metro, beat }: { metro: LiveMetro; beat: number | null }) {
  const perBar = parseTimeSignature(metro.timeSignature).beats;
  return (
    <span className="metro-dots inline">
      {Array.from({ length: perBar }, (_, i) => (
        <span key={i} className={`dot ${metro.running && beat === i ? (i === 0 ? 'on accent' : 'on') : ''}`} />
      ))}
    </span>
  );
}
