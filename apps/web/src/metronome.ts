// Metronome engine: Web Audio look-ahead scheduler. Visual beats fire from the
// audio clock so flashes line up with the click even if the main thread hiccups.

export interface BeatEvent {
  beat: number; // 0-based within the bar
  accent: boolean;
}

export interface MetronomeOptions {
  bpm: number;
  beatsPerBar: number;
  /** Subdivision of the click: 1 = quarter (x/4), 2 = eighths grouped (6/8 counts in 2 or 6). */
  sound: boolean;
  volume: number;
  onBeat: (e: BeatEvent) => void;
}

export function parseTimeSignature(ts: string | null | undefined): { beats: number; unit: number } {
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(ts ?? '');
  if (!m) return { beats: 4, unit: 4 };
  return { beats: Math.max(1, Math.min(16, parseInt(m[1], 10))), unit: parseInt(m[2], 10) };
}

export class Metronome {
  private ctx: AudioContext | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private beat = 0;
  private pendingVisuals: ReturnType<typeof setTimeout>[] = [];
  opts: MetronomeOptions;
  running = false;

  constructor(opts: MetronomeOptions) {
    this.opts = opts;
  }

  update(patch: Partial<MetronomeOptions>) {
    this.opts = { ...this.opts, ...patch };
    if (this.beat >= this.opts.beatsPerBar) this.beat = 0;
  }

  start() {
    if (this.running) return;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = this.ctx ?? new AC();
    void this.ctx.resume();
    this.running = true;
    this.beat = 0;
    this.nextTime = this.ctx.currentTime + 0.08;
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.pendingVisuals.forEach(clearTimeout);
    this.pendingVisuals = [];
  }

  private schedule() {
    const ctx = this.ctx!;
    const lookahead = 0.12;
    while (this.nextTime < ctx.currentTime + lookahead) {
      const accent = this.beat === 0;
      if (this.opts.sound) this.click(this.nextTime, accent);
      const delayMs = Math.max(0, (this.nextTime - ctx.currentTime) * 1000);
      const ev = { beat: this.beat, accent };
      const h = setTimeout(() => {
        this.pendingVisuals = this.pendingVisuals.filter((x) => x !== h);
        if (this.running) this.opts.onBeat(ev);
      }, delayMs);
      this.pendingVisuals.push(h);
      this.nextTime += 60 / Math.max(20, Math.min(300, this.opts.bpm));
      this.beat = (this.beat + 1) % this.opts.beatsPerBar;
    }
  }

  private click(time: number, accent: boolean) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = accent ? 1760 : 1100;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, this.opts.volume), time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }
}

/** Tap tempo helper: returns BPM after 2+ taps within 2 seconds of each other. */
export function createTapTempo() {
  let taps: number[] = [];
  return () => {
    const now = performance.now();
    taps = taps.filter((t) => now - t < 2000);
    taps.push(now);
    if (taps.length < 2) return null;
    const recent = taps.slice(-6);
    const avg = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
    return Math.round(60000 / avg);
  };
}

/** Camera torch control (Android Chrome only). Returns null if unsupported. */
export async function openTorch(): Promise<{ set: (on: boolean) => void; close: () => void } | null> {
  try {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const track = stream.getVideoTracks()[0];
    const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
    if (!caps.torch) {
      track.stop();
      return null;
    }
    return {
      set: (on: boolean) => void track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => {}),
      close: () => track.stop(),
    };
  } catch {
    return null;
  }
}

export const canVibrate = () => typeof navigator !== 'undefined' && 'vibrate' in navigator;
