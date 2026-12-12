// Ambient worship pads: synthesised in the browser (Warm / Airy / Bright), or the user's own
// recordings ("My pads", stored on the device). One shared engine, so a pad keeps sounding while
// you move between songs; changing key crossfades.
import { useEffect, useState } from 'react';
import { ALL_KEYS, parseKey } from '@azworship/core';
import { db } from './db';

export type PadTone = 'warm' | 'airy' | 'bright' | 'mine';

export interface PadState {
  playing: boolean;
  /** Key the pad is in, e.g. "G" or "Em". */
  key: string | null;
  volume: number;
  tone: PadTone;
  /** Why "My pads" fell back to the built-in sound, if it did. */
  error?: string;
}

const TONES: Record<Exclude<PadTone, 'mine'>, { cutoff: number; intervals: (minor: boolean) => number[] }> = {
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
  oscs: AudioScheduledSourceNode[];
}

/** Which pad file plays a key, and how far to shift it: minor keys use the relative major's pad. */
export function sampleFor(key: string, have: string[]): { id: string; semitones: number } | null {
  const k = parseKey(key);
  if (!k || !have.length) return null;
  const pc = k.minor ? (k.pc + 3) % 12 : k.pc;
  let best: { id: string; semitones: number } | null = null;
  for (const id of have) {
    const spc = ALL_KEYS.indexOf(id);
    if (spc < 0) continue;
    let d = pc - spc;
    if (d > 6) d -= 12;
    if (d < -6) d += 12;
    if (!best || Math.abs(d) < Math.abs(best.semitones)) best = { id, semitones: d };
  }
  return best;
}

class PadEngine {
  state: PadState = { playing: false, key: null, volume: 0.5, tone: 'warm' };
  private listeners = new Set<(s: PadState) => void>();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private voice: Voice | null = null;
  private buffers = new Map<string, AudioBuffer>();
  /** Bumped on every play/stop, so a slow file load cannot start a pad that was already replaced. */
  private gen = 0;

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
    filter.frequency.value = TONES[this.state.tone === 'mine' ? 'warm' : this.state.tone].cutoff;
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
    const notes = TONES[this.state.tone === 'mine' ? 'warm' : this.state.tone].intervals(k.minor);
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

  /** A looping voice from the user's own pad file, pitch-shifted if needed. */
  private async makeSampleVoice(key: string): Promise<Voice | null> {
    const ctx = this.ctx!;
    const have = (await db.padSamples.toCollection().primaryKeys()) as string[];
    const pick = sampleFor(key, have);
    if (!pick) return null;
    let buf = this.buffers.get(pick.id);
    if (!buf) {
      const row = await db.padSamples.get(pick.id);
      if (!row) return null;
      buf = await ctx.decodeAudioData(await row.blob.arrayBuffer());
      this.buffers.set(pick.id, buf);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = Math.pow(2, pick.semitones / 12);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.master!); // recordings already have their own tone and reverb
    // Start at a random point so a repeated key does not always begin the same way.
    src.start(0, buf.duration > 20 ? Math.random() * (buf.duration / 2) : 0);
    return { gain, oscs: [src] };
  }

  /** Forget decoded files (after the user adds or removes one). */
  samplesChanged() {
    this.buffers.clear();
    if (this.state.playing && this.state.tone === 'mine' && this.state.key) {
      const key = this.state.key;
      this.state = { ...this.state, key: null };
      void this.play(key);
    }
  }

  /** Start (or move to) a key. Must be called from a tap the first time (browser audio rule). */
  async play(key: string) {
    if (!parseKey(key)) return;
    const ctx = this.setup();
    void ctx.resume();
    if (this.state.playing && this.state.key === key && this.voice) return;
    const gen = ++this.gen;
    this.set({ playing: true, key, error: undefined });
    let next: Voice | null = null;
    if (this.state.tone === 'mine') {
      try {
        next = await this.makeSampleVoice(key);
      } catch {
        next = null;
      }
      if (gen !== this.gen) {
        next?.oscs.forEach((o) => { try { o.stop(); } catch { /* not started */ } });
        return;
      }
      if (!next) this.set({ error: 'No pad file could be played. Add pads in Settings → Pads, or pick another sound.' });
    }
    if (!next) next = this.makeVoice(key);
    if (!next) return;
    const old = this.voice;
    this.voice = next;
    this.fade(next, 1, old ? CROSSFADE : FADE_IN);
    if (old) this.fade(old, 0, CROSSFADE, true);
  }

  stop(secs = FADE_OUT) {
    this.gen++;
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
    if (this.filter && this.ctx && tone !== 'mine') this.filter.frequency.setTargetAtTime(TONES[tone].cutoff, this.ctx.currentTime, 0.5);
    // Rebuild the voicing with a crossfade.
    if (this.state.playing && this.state.key) {
      const key = this.state.key;
      this.state = { ...this.state, key: null };
      void this.play(key);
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
