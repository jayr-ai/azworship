// Melody from a full song recording (no vocal separation): harmonic-sum pitch salience per frame,
// then the smoothest strong path through it (Viterbi), then voiced/unvoiced from how strong it is.
// Works best when the lead vocal is clear; instrumental solos come out as notes too.
import { chordIntervals, mod12, parseChord, parseKey, transposeKey } from './music';
import type { PitchFrame } from './harmony';

export interface MelodyResult {
  frames: PitchFrame[];
  /** Energy per pitch class (C..B) across the song, for key detection. */
  chroma: number[];
  duration: number;
}

const F_MIN = 80; // ~E2
const F_MAX = 1050; // ~C6
const STEP = 20; // cents per state
const REF = 55; // Hz at cents 0

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

const cents = (f: number) => 1200 * Math.log2(f / REF);

/**
 * Find the melody in a mono recording. `onProgress` gets 0..1.
 * Frames come every ~12 ms with f = 0 where nothing melodic is found, and c = how strong (0..1).
 */
export function extractMelody(x: Float32Array, sr: number, onProgress?: (p: number) => void): MelodyResult {
  const N = 1 << Math.round(Math.log2(sr * 0.093)); // ~93 ms window
  const hop = Math.round(sr * 0.0116);
  const nFrames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
  const cMin = cents(F_MIN);
  const S = Math.ceil((cents(F_MAX) - cMin) / STEP) + 1;
  const sal = new Float32Array(nFrames * S);
  const energy = new Float32Array(nFrames);
  const chroma = new Array(12).fill(0);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(N / 2);
  const binHz = sr / N;
  const kLo = Math.max(2, Math.floor(55 / binHz));
  const kHi = Math.min(N / 2 - 2, Math.ceil(5000 / binHz));
  const hw = [1, 0.8, 0.64, 0.51, 0.41, 0.33, 0.26, 0.21];

  for (let t = 0; t < nFrames; t++) {
    const off = t * hop;
    let e = 0;
    for (let i = 0; i < N; i++) {
      const v = x[off + i] * win[i];
      re[i] = v;
      im[i] = 0;
      e += v * v;
    }
    energy[t] = e;
    if (e < 1e-9) continue;
    fft(re, im);
    let mx = 0;
    for (let k = 0; k < N / 2; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      if (k >= kLo && k <= kHi && mag[k] > mx) mx = mag[k];
    }
    if (mx <= 0) continue;
    const floorDb = 20 * Math.log10(mx) - 40;
    const row = t * S;
    for (let k = kLo; k <= kHi; k++) {
      const a = mag[k];
      if (a <= mag[k - 1] || a < mag[k + 1]) continue;
      const db = 20 * Math.log10(a);
      if (db < floorDb) continue;
      // Parabolic interpolation on the log spectrum for the true peak frequency.
      const l = Math.log(mag[k - 1] + 1e-12);
      const c = Math.log(a);
      const r = Math.log(mag[k + 1] + 1e-12);
      const den = l - 2 * c + r;
      const d = den !== 0 ? (0.5 * (l - r)) / den : 0;
      const f = (k + Math.max(-0.5, Math.min(0.5, d))) * binHz;
      const w = (db - floorDb) / 40; // 0..1
      if (f >= 100 && f <= 2000) {
        const pc = mod12(Math.round(12 * Math.log2(f / 440)) + 9);
        chroma[pc] += w * w;
      }
      for (let h = 1; h <= 8; h++) {
        const f0 = f / h;
        if (f0 < F_MIN) break;
        if (f0 > F_MAX) continue;
        const s = (cents(f0) - cMin) / STEP;
        const s0 = Math.round(s);
        for (let j = s0 - 2; j <= s0 + 2; j++) {
          if (j < 0 || j >= S) continue;
          const dist = Math.abs(j - s) / 2.5; // 0..1 across +-50 cents
          if (dist >= 1) continue;
          const cw = Math.cos((Math.PI / 2) * dist);
          sal[row + j] += w * hw[h - 1] * cw * cw;
        }
      }
    }
    if (onProgress && t % 500 === 0) onProgress((0.8 * t) / nFrames);
  }

  // ---- Viterbi: reward = salience (per-frame normalised), cost = distance moved (L1). ----
  const lambda = 0.035;
  const score = new Float64Array(S);
  const next = new Float64Array(S);
  const back = new Int16Array(nFrames * S);
  const tmp = new Float64Array(S);
  const arg = new Int16Array(S);
  for (let t = 0; t < nFrames; t++) {
    const row = t * S;
    let fm = 0;
    for (let j = 0; j < S; j++) fm = Math.max(fm, sal[row + j]);
    const inv = fm > 0 ? 1 / fm : 0;
    if (t === 0) {
      for (let j = 0; j < S; j++) score[j] = sal[row + j] * inv;
      continue;
    }
    // max_i score[i] - lambda*|i-j| via two passes (distance transform), keeping the argmax.
    for (let j = 0; j < S; j++) {
      tmp[j] = score[j];
      arg[j] = j;
    }
    for (let j = 1; j < S; j++) {
      if (tmp[j - 1] - lambda > tmp[j]) {
        tmp[j] = tmp[j - 1] - lambda;
        arg[j] = arg[j - 1];
      }
    }
    for (let j = S - 2; j >= 0; j--) {
      if (tmp[j + 1] - lambda > tmp[j]) {
        tmp[j] = tmp[j + 1] - lambda;
        arg[j] = arg[j + 1];
      }
    }
    let best = -Infinity;
    for (let j = 0; j < S; j++) {
      next[j] = tmp[j] + sal[row + j] * inv;
      back[row + j] = arg[j];
      if (next[j] > best) best = next[j];
    }
    for (let j = 0; j < S; j++) score[j] = next[j] - best; // keep numbers small
    if (onProgress && t % 2000 === 0) onProgress(0.8 + (0.15 * t) / nFrames);
  }
  const path = new Int16Array(nFrames);
  if (nFrames) {
    let bj = 0;
    for (let j = 1; j < S; j++) if (score[j] > score[bj]) bj = j;
    path[nFrames - 1] = bj;
    for (let t = nFrames - 1; t > 0; t--) path[t - 1] = back[t * S + path[t]];
  }

  // ---- Voicing: how strong the path is compared with the song's typical melody strength. ----
  const raw = new Float64Array(nFrames);
  let maxE = 0;
  for (let t = 0; t < nFrames; t++) {
    raw[t] = sal[t * S + path[t]];
    maxE = Math.max(maxE, energy[t]);
  }
  const loud = Array.from(raw).filter((_, t) => energy[t] > maxE * 1e-4).sort((a, b) => a - b);
  const ref = loud.length ? loud[Math.floor(loud.length * 0.6)] : 1;
  const frames: PitchFrame[] = [];
  for (let t = 0; t < nFrames; t++) {
    const quiet = energy[t] <= maxE * 1e-4;
    const c = quiet || ref <= 0 ? 0 : Math.min(1, raw[t] / (ref * 1.25));
    // Refine the pitch inside the chosen state with the neighbouring salience (sub-step accuracy).
    const j = path[t];
    const a = j > 0 ? sal[t * S + j - 1] : 0;
    const b = sal[t * S + j];
    const cc = j < S - 1 ? sal[t * S + j + 1] : 0;
    const den = a - 2 * b + cc;
    const d = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
    const f = REF * Math.pow(2, (cMin + (j + d) * STEP) / 1200);
    frames.push({ t: (t * hop + N / 2) / sr, f: c > 0 ? f : 0, c });
  }
  // Keep to the singer's range: where nobody sings, the strongest line is often the bass (or a high lick).
  // The melody's centre is the median of its strong frames; a lead line rarely strays more than ~an octave from it.
  const strong = frames.filter((f) => f.c >= 0.6).map((f) => 1200 * Math.log2(f.f / REF)).sort((a, b) => a - b);
  if (strong.length > 20) {
    const mid = strong[Math.floor(strong.length / 2)];
    for (const f of frames) {
      if (!f.f) continue;
      const c = 1200 * Math.log2(f.f / REF);
      if (c < mid - 1250 || c > mid + 1450) {
        f.f = 0;
        f.c = 0;
      }
    }
  }
  onProgress?.(1);
  return { frames, chroma, duration: x.length / sr };
}

// ---------------------------------------------------------------------------
// Key of a recording
// ---------------------------------------------------------------------------
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function corr(a: number[], b: number[]): number {
  const ma = a.reduce((s, v) => s + v, 0) / a.length;
  const mb = b.reduce((s, v) => s + v, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/**
 * The recording's key. With the song's chart (its key and chords) the answer is the chart key
 * moved by whatever shift best matches the recording's notes; without chords, a standard key profile.
 * Returns the best few, best first.
 */
export function detectKey(chroma: number[], chart?: { key: string; chords: string[] } | null): { key: string; score: number }[] {
  const out: { key: string; score: number }[] = [];
  const k = parseKey(chart?.key);
  if (k && chart && chart.chords.length) {
    const prof = new Array(12).fill(0);
    for (const name of chart.chords) {
      const c = parseChord(name);
      if (!c) continue;
      for (const i of chordIntervals(c.suffix).filter((v) => v < 12)) prof[mod12(c.root + i)] += i === 0 ? 1.5 : 1;
    }
    for (let shift = 0; shift < 12; shift++) {
      const rot = prof.map((_, i) => prof[mod12(i - shift)]);
      out.push({ key: transposeKey(chart.key, shift), score: corr(chroma, rot) });
    }
  } else {
    const names = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    for (let pc = 0; pc < 12; pc++) {
      out.push({ key: names[pc], score: corr(chroma, MAJOR.map((_, i) => MAJOR[mod12(i - pc)])) });
      out.push({ key: names[pc] + 'm', score: corr(chroma, MINOR.map((_, i) => MINOR[mod12(i - pc)])) });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
