// Ambient worship pads, synthesised in the browser (no audio files: works offline, costs nothing).
// One shared engine, so a pad keeps sounding while you move between songs; changing key crossfades.
import { useEffect, useState } from 'react';
import { parseKey } from '@azworship/core';

export type PadTone = 'warm' | 'airy' | 'bright';

export interface PadState {
  playing: boolean;
  /** Key the pad is in, e.g. "G" or "Em". */
  key: string | null;
  volume: number;
  tone: PadTone;
}

const TONES: Record<PadTone, { cutoff: number; intervals: (minor: boolean) => number[] }> = {
  // Semitones above the root. Root + fifth + octave fit every chord of the key; the third adds warmth.
  warm: { cutoff: 900, intervals: (minor) => [-12, 0, 7, 12, minor ? 15 : 16] },
  airy: { cutoff: 1500, intervals: () => [-12, 0, 7, 12, 14, 19] },
  bright: { cutoff: 2600, intervals: () => [0, 7, 12, 19, 24] },
};

const FADE_IN = 3;
const CROSSFADE = 2.5;
const FADE_OUT = 4;

interface Voice {
  gain: GainNode;
  oscs: OscillatorNode[];
}

class PadEngine {
  state: PadState = { playing: false, key: null, volume: 0.5, tone: 'warm' };
  private listeners = new Set<(s: PadState) => void>();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private voice: Voice | null = null;

  subscribe(fn: (s: PadState) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(patch: Partial<PadState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  private setup() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = this.state.volume;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = TONES[this.state.tone].cutoff;
    filter.Q.value = 0.7;
    // Slow movement in the brightness, so the pad breathes.
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    lfo.frequency.value = 0.07;
    lfoDepth.gain.value = 250;
    lfo.connect(lfoDepth).connect(filter.frequency);
    lfo.start();
    // Big soft reverb from a generated impulse.
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx, 5, 2.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.7;
    const dry = ctx.createGain();
    dry.gain.value = 0.45;
    filter.connect(dry).connect(master);
    filter.connect(verb).connect(wet).connect(master);
    master.connect(ctx.destination);
    Object.assign(this, { ctx, master, filter });
    return ctx;
  }

  private makeVoice(key: string): Voice | null {
    const ctx = this.ctx!;
    const k = parseKey(key);
    if (!k) return null;
    // Root between C3 and B3.
    const rootMidi = 48 + k.pc;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.filter!);
    const oscs: OscillatorNode[] = [];
    const notes = TONES[this.state.tone].intervals(k.minor);
    notes.forEach((iv, n) => {
      const freq = 440 * Math.pow(2, (rootMidi + iv - 69) / 12);
      const level = (iv < 0 ? 1 : iv > 12 ? 0.65 : 0.9) / notes.length;
      for (const [type, detune, pan] of [['sawtooth', -8, -0.5], ['sawtooth', 8, 0.5], ['triangle', 0, 0]] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = freq;
        o.detune.value = detune + (n % 2 ? 2 : -2);
        const g = ctx.createGain();
        g.gain.value = type === 'triangle' ? level * 1.4 : level;
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        o.connect(g).connect(p).connect(gain);
        o.start();
        oscs.push(o);
      }
    });
    return { gain, oscs };
  }

  private fade(v: Voice, to: number, secs: number, stopAfter = false) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(v.gain.gain.value, now);
    v.gain.gain.linearRampToValueAtTime(to, now + secs);
    if (stopAfter) setTimeout(() => v.oscs.forEach((o) => { try { o.stop(); } catch { /* already stopped */ } }), secs * 1000 + 200);
  }

  /** Start (or move to) a key. Must be called from a tap the first time (browser audio rule). */
  play(key: string) {
    if (!parseKey(key)) return;
    const ctx = this.setup();
    void ctx.resume();
    if (this.state.playing && this.state.key === key && this.voice) return;
    const next = this.makeVoice(key);
    if (!next) return;
    const old = this.voice;
    this.voice = next;
    this.fade(next, 1, old ? CROSSFADE : FADE_IN);
    if (old) this.fade(old, 0, CROSSFADE, true);
    this.set({ playing: true, key });
  }

  stop(secs = FADE_OUT) {
    if (this.voice) this.fade(this.voice, 0, secs, true);
    this.voice = null;
    this.set({ playing: false });
  }

  setVolume(v: number) {
    const volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.1);
    this.set({ volume });
  }

  setTone(tone: PadTone) {
    if (tone === this.state.tone) return;
    this.set({ tone });
    if (this.filter && this.ctx) this.filter.frequency.setTargetAtTime(TONES[tone].cutoff, this.ctx.currentTime, 0.5);
    // Rebuild the voicing with a crossfade.
    if (this.state.playing && this.state.key) {
      const key = this.state.key;
      this.state = { ...this.state, key: null };
      this.play(key);
    }
  }
}

function impulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

export const pads = new PadEngine();

export function usePad(): PadState {
  const [s, setS] = useState(pads.state);
  useEffect(() => pads.subscribe(setS), []);
  return s;
}
