// Browser audio for harmony: the microphone pitch stream, a click track, and the part player.
import { detectPitch, midiToHz, type HNote, type HPart } from '@azworship/core';

let shared: AudioContext | null = null;
/** One AudioContext for the harmony screens. Call from a tap the first time (browser audio rule). */
export function audioCtx(): AudioContext {
  if (!shared) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    shared = new AC({ latencyHint: 'interactive' });
  }
  void shared.resume();
  return shared;
}

// ---------------------------------------------------------------------------
// Microphone -> pitch frames
// ---------------------------------------------------------------------------
export interface MicFrame {
  /** Seconds on the AudioContext clock. */
  at: number;
  f: number;
  c: number;
  /** 0..1 loudness, for the level meter. */
  level: number;
}

export interface MicStream {
  stop: () => void;
  /** How far behind the real voice the frames are (seconds), roughly. */
  latency: number;
}

/**
 * Listen to the microphone and report a pitch about every 20 ms.
 * `clean` turns off the phone's voice processing (best for recording a melody). Keep it on when the
 * app is also playing sound through a speaker, so the playback is not heard as your voice.
 */
export async function startMic(onFrame: (f: MicFrame) => void, clean = true): Promise<MicStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the microphone. On iPhone use Safari, on a computer use Chrome or the Host app.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: !clean, noiseSuppression: !clean, autoGainControl: !clean, channelCount: 1 },
    });
  } catch (e) {
    const n = (e as DOMException).name;
    if (n === 'NotAllowedError' || n === 'SecurityError') throw new Error('Microphone access was blocked. Allow the microphone for this app in your browser or phone settings, then try again.');
    if (n === 'NotFoundError') throw new Error('No microphone was found.');
    throw e;
  }
  const ctx = audioCtx();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 2048;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const latency = an.fftSize / ctx.sampleRate / 2 + (ctx.baseLatency || 0);
  const iv = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i += 4) peak = Math.max(peak, Math.abs(buf[i]));
    const p = detectPitch(buf, ctx.sampleRate);
    onFrame({ at: ctx.currentTime - latency, f: p.f, c: p.clarity, level: Math.min(1, peak * 1.6) });
  }, 20);
  return {
    latency,
    stop: () => {
      clearInterval(iv);
      src.disconnect();
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

// ---------------------------------------------------------------------------
// Sounds
// ---------------------------------------------------------------------------
export type VoiceSound = 'piano' | 'ooh';

function playNote(ctx: AudioContext, out: AudioNode, m: number, at: number, dur: number, sound: VoiceSound, vel = 1): AudioScheduledSourceNode[] {
  const f = midiToHz(m);
  const g = ctx.createGain();
  g.connect(out);
  const end = at + dur;
  const oscs: OscillatorNode[] = [];
  if (sound === 'piano') {
    // Soft electric-piano tone: sine + a little 2nd and 3rd harmonic, quick attack, gentle decay.
    for (const [mult, lvl] of [[1, 0.6], [2, 0.18], [3, 0.06]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * mult;
      const og = ctx.createGain();
      og.gain.value = lvl;
      o.connect(og).connect(g);
      oscs.push(o);
    }
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.5 * vel, at + 0.008);
    g.gain.setTargetAtTime(0.22 * vel, at + 0.01, 0.35);
    g.gain.setTargetAtTime(0, end, 0.06);
  } else {
    // "Ooh" choir tone: a soft sawtooth through a vowel-like filter, slow attack, light vibrato.
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.2;
    const vd = ctx.createGain();
    vd.gain.value = f * 0.004;
    vib.connect(vd).connect(o.frequency);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(1400, f * 3.2);
    lp.Q.value = 1.2;
    const bp = ctx.createBiquadFilter();
    bp.type = 'peaking';
    bp.frequency.value = 450;
    bp.gain.value = 8;
    o.connect(lp).connect(bp).connect(g);
    oscs.push(o, vib);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.32 * vel, at + 0.07);
    g.gain.setTargetAtTime(0, end, 0.08);
  }
  for (const o of oscs) {
    o.start(at);
    o.stop(end + 0.5);
  }
  return oscs;
}

let noiseBuf: AudioBuffer | null = null;
/** A short unpitched click (a filtered noise tick), so the pitch detector never mistakes it for singing. */
export function click(ctx: AudioContext, out: AudioNode, at: number, accent: boolean) {
  if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.03), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = accent ? 2500 : 3500;
  const g = ctx.createGain();
  g.gain.value = accent ? 0.9 : 0.55;
  src.connect(hp).connect(g).connect(out);
  src.start(at);
}

/** A click track for recording (beats at `bpm`, first beat at ctx time `at`). */
export class ClickTrack {
  private ctx = audioCtx();
  private timer: ReturnType<typeof setInterval> | null = null;
  private next = 0;
  private beat = 0;
  start(bpm: number, at: number) {
    this.stop();
    const len = 60 / bpm;
    this.next = at;
    this.beat = 0;
    const run = () => {
      while (this.next < this.ctx.currentTime + 0.3) {
        click(this.ctx, this.ctx.destination, this.next, this.beat % 4 === 0);
        this.next += len;
        this.beat++;
      }
    };
    run();
    this.timer = setInterval(run, 50);
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Play a reference note now (e.g. "give me the starting note"). */
export function playRef(m: number, dur = 1.2, sound: VoiceSound = 'piano') {
  const ctx = audioCtx();
  playNote(ctx, ctx.destination, m, ctx.currentTime + 0.02, dur, sound);
}

// ---------------------------------------------------------------------------
/** Mixer channel id of the song recording in PartPlayer. */
export const TRACK_ID = '__recording';

// Part player: plays several parts together with a mixer, speed and looping.
// Speed changes the tempo only (notes keep their pitch, since they are synthesised).
// ---------------------------------------------------------------------------
export interface PlayerState {
  playing: boolean;
  /** Song time (seconds) now. */
  time: number;
}

export class PartPlayer {
  private ctx = audioCtx();
  private master = this.ctx.createGain();
  private gains = new Map<string, GainNode>();
  private parts: HPart[] = [];
  private transpose = 0;
  private sound: VoiceSound = 'piano';
  private rate = 1;
  private loop: [number, number] | null = null;
  private clickOn = false;
  private bpm: number | null = null;
  /** Song time at ctx time `anchor`. */
  private songAt = 0;
  private anchor = 0;
  private playing = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private scheduledUntil = 0;
  private bus: GainNode | null = null;
  private live: AudioScheduledSourceNode[] = [];
  private end = 0;
  private noteEnd = 0;
  /** Optional backing track (a song recording) that plays in step with the parts. */
  private track: HTMLAudioElement | null = null;
  private trackUrl = '';
  onEnd: (() => void) | null = null;

  constructor() {
    if (import.meta.env.DEV) (globalThis as { __azPlayer?: PartPlayer }).__azPlayer = this; // for checks in development
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
  }

  setParts(parts: HPart[], transpose = 0) {
    if (parts === this.parts && transpose === this.transpose) return; // same parts: keep playing
    this.parts = parts;
    this.transpose = transpose;
    this.noteEnd = Math.max(0, ...parts.flatMap((p) => p.notes.map((n) => n.t + n.d)));
    this.end = Math.max(this.noteEnd, this.track?.duration || 0);
    for (const p of parts) if (!this.gains.has(p.id)) this.makeGain(p.id, 1);
    if (this.playing) this.restart();
  }

  /** Play a recording along with the parts (its mixer channel is TRACK_ID). Pass null to remove it. */
  setTrack(blob: Blob | null) {
    if (this.track) {
      this.track.pause();
      URL.revokeObjectURL(this.trackUrl);
      this.track = null;
      this.gains.get(TRACK_ID)?.disconnect();
      this.gains.delete(TRACK_ID);
    }
    this.end = this.noteEnd;
    if (!blob) return;
    const el = new Audio();
    this.trackUrl = URL.createObjectURL(blob);
    el.src = this.trackUrl;
    el.preload = 'auto';
    el.preservesPitch = true; // slower speed keeps the key
    const g = this.gains.get(TRACK_ID) ?? this.makeGain(TRACK_ID, 0.7);
    this.ctx.createMediaElementSource(el).connect(g);
    if (this.bus) g.connect(this.bus);
    el.addEventListener('loadedmetadata', () => { this.end = Math.max(this.noteEnd, el.duration || 0); });
    this.track = el;
    if (this.playing) this.restart();
  }

  private makeGain(id: string, v: number) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    this.gains.set(id, g);
    return g;
  }

  /** 0..1 per part (0 = muted). */
  setGain(id: string, v: number) {
    const g = this.gains.get(id) ?? this.makeGain(id, v);
    g.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  setSound(s: VoiceSound) {
    if (s === this.sound) return;
    this.sound = s;
    if (this.playing) this.restart();
  }

  setRate(r: number) {
    if (r === this.rate) return;
    const t = this.time();
    this.rate = r;
    if (this.playing) this.startAt(t);
  }

  setLoop(range: [number, number] | null) {
    if (range?.[0] === this.loop?.[0] && range?.[1] === this.loop?.[1]) return;
    this.loop = range;
    if (this.playing) this.restart();
  }

  setClick(on: boolean, bpm: number | null) {
    this.clickOn = on;
    this.bpm = bpm;
    if (this.playing) this.restart();
  }

  get length() {
    return this.end;
  }

  isPlaying() {
    return this.playing;
  }

  /** Time on the unrolled clock (keeps growing through loop passes). */
  private raw(): number {
    return this.songAt + (this.ctx.currentTime - this.anchor) * this.rate;
  }

  private wrap(raw: number): number {
    if (!this.loop) return raw;
    const [a, b] = this.loop;
    return raw < b ? raw : a + ((raw - a) % (b - a));
  }

  /** Current song time in seconds. */
  time(): number {
    return this.playing ? Math.max(0, this.wrap(this.raw())) : this.songAt;
  }

  play(from?: number) {
    void this.ctx.resume();
    this.startAt(from ?? this.songAt);
  }

  pause() {
    this.songAt = this.time();
    this.stopSound();
    this.playing = false;
  }

  seek(t: number) {
    if (this.playing) this.startAt(t);
    else this.songAt = Math.max(0, t);
  }

  dispose() {
    this.pause();
    this.setTrack(null);
    this.master.disconnect();
  }

  private restart() {
    this.startAt(this.time());
  }

  private stopSound() {
    this.track?.pause();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.bus) {
      const b = this.bus;
      b.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015);
      const nodes = this.live;
      setTimeout(() => {
        nodes.forEach((n) => { try { n.stop(); } catch { /* done */ } });
        b.disconnect();
      }, 120);
    }
    this.bus = null;
    this.live = [];
  }

  private startAt(t: number) {
    this.stopSound();
    if (this.loop && (t < this.loop[0] || t >= this.loop[1])) t = this.loop[0];
    this.songAt = Math.max(0, t);
    this.anchor = this.ctx.currentTime + 0.06;
    this.playing = true;
    this.bus = this.ctx.createGain();
    this.bus.connect(this.master);
    for (const g of this.gains.values()) {
      g.disconnect();
      g.connect(this.bus);
    }
    this.scheduledUntil = this.songAt;
    if (this.track) {
      this.track.playbackRate = this.rate;
      this.track.currentTime = this.songAt;
      void this.track.play().catch(() => { /* not allowed yet: parts still play */ });
    }
    this.tick();
    this.timer = setInterval(() => this.tick(), 50);
  }

  /** Schedule what plays in the next ~0.4 s (looping where needed). */
  private tick() {
    if (!this.playing || !this.bus) return;
    const now = this.raw();
    if (!this.loop && now > this.end + 0.3) {
      this.pause();
      this.songAt = 0;
      this.onEnd?.();
      return;
    }
    this.followTrack();
    const horizon = now + 0.4 * this.rate;
    if (this.scheduledUntil >= horizon) return;
    const from = this.scheduledUntil;
    this.scheduledUntil = horizon;
    if (!this.loop) return this.scheduleSong(from, horizon, 0);
    const [a, b] = this.loop;
    const len = b - a;
    // Walk the loop passes this window touches; pass k plays song time [a, b) shifted by k * len.
    for (let k = Math.max(0, Math.floor((from - a) / len)); ; k++) {
      const passStart = a + k * len;
      const f = Math.max(from, passStart) - k * len;
      const t = Math.min(horizon, passStart + len) - k * len;
      if (f < t) this.scheduleSong(f, t, k * len);
      if (passStart + len >= horizon) break;
    }
  }

  /** The recording is the master clock: nudge the parts' clock to it, or move the recording after a loop jump. */
  private followTrack() {
    const el = this.track;
    if (!el || el.paused || el.seeking || el.readyState < 3) return;
    const want = this.wrap(this.raw());
    const drift = el.currentTime - want;
    if (Math.abs(drift) > 0.75) {
      el.currentTime = want; // loop back to the start of the section
    } else if (Math.abs(drift) > 0.03) {
      this.anchor -= drift / this.rate;
    }
  }

  private scheduleSong(from: number, to: number, offset: number) {
    const now = this.ctx.currentTime;
    const at = (songT: number) => Math.max(now, this.anchor + (songT + offset - this.songAt) / this.rate);
    for (const p of this.parts) {
      const out = this.gains.get(p.id)!;
      for (const n of p.notes) {
        if (n.t < from || n.t >= to) continue;
        let d = n.d / this.rate;
        if (this.loop) d = Math.min(d, (this.loop[1] - n.t) / this.rate);
        this.live.push(...playNote(this.ctx, out, n.m + this.transpose, at(n.t), d, this.sound, 0.8));
      }
    }
    if (this.clickOn && this.bpm) {
      const beat = 60 / this.bpm;
      for (let k = Math.ceil(from / beat - 1e-9); k * beat < to; k++) click(this.ctx, this.bus!, at(k * beat), k % 4 === 0);
    }
    // Forget finished nodes so the list stays short.
    if (this.live.length > 400) this.live = this.live.slice(-200);
  }
}

/** Notes of a part with a key change applied. */
export const shifted = (notes: HNote[], semis: number) => (semis ? notes.map((n) => ({ ...n, m: n.m + semis })) : notes);
