// Vocal harmony: pitch detection, sung pitch -> notes, chord-aware harmony parts, MIDI in/out.
// Pure functions (no browser APIs) so they run in tests and on any device.
import { chordIntervals, mod12, namesForKey, parseChord, parseKey } from './music';

/** One note. Times in seconds from the start of the recording; m = MIDI note number (60 = middle C). */
export interface HNote {
  t: number;
  d: number;
  m: number;
}

export type PartRole = 'melody' | 'high' | 'low' | 'soprano' | 'alto' | 'tenor' | 'bass' | 'custom';

export interface HPart {
  id: string;
  name: string;
  role: PartRole;
  notes: HNote[];
  /** True once someone changed the notes by hand (regenerating then asks first). */
  edited?: boolean;
}

/** "Chorus starts here", dropped while singing the melody in; shows the words while practising. */
export interface HMarker {
  t: number;
  label: string;
}

export type HarmonyStyle = 'worship' | 'satb';

export const PART_LABELS: Record<PartRole, string> = {
  melody: 'Melody',
  high: 'High harmony',
  low: 'Low harmony',
  soprano: 'Soprano',
  alto: 'Alto',
  tenor: 'Tenor',
  bass: 'Bass',
  custom: 'Part',
};

const NOTE_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** "C4", "F#3"... (middle C = C4). */
/** Note name with octave (C4 = middle C). With a key, sharps or flats follow it (G# in A major, Ab in Eb). */
export function midiName(m: number, key?: string | null): string {
  const names = key ? namesForKey(parseKey(key)) : NOTE_NAMES;
  return names[mod12(m)] + (Math.floor(m / 12) - 1);
}
export const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const hzToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);

// ---------------------------------------------------------------------------
// Pitch detection (McLeod pitch method). Good for one voice; returns f = 0 when unsure.
// ---------------------------------------------------------------------------
export function detectPitch(buf: Float32Array, sampleRate: number, minF = 65, maxF = 1100): { f: number; clarity: number } {
  const n = buf.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.008) return { f: 0, clarity: 0 };
  const maxLag = Math.min(n - 2, Math.floor(sampleRate / minF));
  const minLag = Math.max(2, Math.floor(sampleRate / maxF));
  const nsdf = new Float32Array(maxLag + 2);
  for (let tau = 0; tau <= maxLag + 1; tau++) {
    let acf = 0;
    let m = 0;
    for (let i = 0; i < n - tau; i++) {
      const a = buf[i];
      const b = buf[i + tau];
      acf += a * b;
      m += a * a + b * b;
    }
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
  }
  // Key maxima: the highest point between each pair of positive-going and negative-going zero crossings.
  const peaks: number[] = [];
  let tau = 1;
  while (tau <= maxLag && nsdf[tau] > 0) tau++; // skip the lag-0 lobe
  let best = -1;
  for (; tau <= maxLag; tau++) {
    if (nsdf[tau] > 0 && nsdf[tau - 1] <= 0) best = tau;
    else if (best >= 0 && nsdf[tau] > 0 && nsdf[tau] > nsdf[best]) best = tau;
    else if (best >= 0 && nsdf[tau] <= 0) {
      peaks.push(best);
      best = -1;
    }
  }
  if (best >= 0) peaks.push(best);
  const usable = peaks.filter((p) => p >= minLag);
  if (!usable.length) return { f: 0, clarity: 0 };
  const top = Math.max(...usable.map((p) => nsdf[p]));
  const pick = usable.find((p) => nsdf[p] >= 0.88 * top)!;
  // Parabolic interpolation for a sub-sample lag.
  const a = nsdf[pick - 1];
  const b = nsdf[pick];
  const c = nsdf[pick + 1];
  const den = a - 2 * b + c;
  const shift = den !== 0 ? (0.5 * (a - c)) / den : 0;
  const lag = pick + Math.max(-1, Math.min(1, shift));
  return { f: sampleRate / lag, clarity: Math.min(1, b) };
}

// ---------------------------------------------------------------------------
// Sung pitch trace -> notes
// ---------------------------------------------------------------------------
export interface PitchFrame {
  /** Seconds. */
  t: number;
  /** Hz, 0 = no pitch. */
  f: number;
  /** 0..1, how sure the detector was. */
  c: number;
}

function median(xs: number[]): number {
  const s = xs.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Scale steps of a key (minor keys also allow the raised 7th). */
export function scalePcs(key: string | null | undefined): Set<number> | null {
  const k = parseKey(key);
  if (!k) return null;
  const steps = k.minor ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11];
  return new Set(steps.map((s) => mod12(k.pc + s)));
}

/** Round a sung pitch to a note, leaning towards notes of the key when the singer was in between. */
export function snapToKey(p: number, scale: Set<number> | null): number {
  const r = Math.round(p);
  if (!scale || scale.has(mod12(r))) return r;
  const cands = [r - 1, r + 1].filter((x) => scale.has(mod12(x)));
  const best = cands.sort((a, b) => Math.abs(a - p) - Math.abs(b - p))[0];
  return best !== undefined && Math.abs(best - p) < 0.8 ? best : r;
}

export function framesToNotes(
  frames: PitchFrame[],
  opts: { minClarity?: number; minDur?: number; key?: string | null; snap?: boolean } = {},
): HNote[] {
  const minClarity = opts.minClarity ?? 0.8;
  const minDur = opts.minDur ?? 0.09;
  const scale = opts.snap === false ? null : scalePcs(opts.key);
  if (frames.length < 2) return [];
  const dt = median(frames.slice(1).map((f, i) => f.t - frames[i].t)) || 0.02;
  const raw = frames.map((f) => (f.f > 0 && f.c >= minClarity ? hzToMidi(f.f) : NaN));
  // Median filter (5) to remove single-frame octave slips.
  const vals = raw.map((v, i) => {
    if (Number.isNaN(v)) return v;
    const win = raw.slice(Math.max(0, i - 2), i + 3).filter((x) => !Number.isNaN(x));
    return median(win);
  });

  const out: HNote[] = [];
  let cur: { start: number; last: number; vals: number[] } | null = null;
  let pend: { t: number; v: number }[] = [];
  const close = () => {
    if (!cur) return;
    const end = cur.last + dt;
    if (end - cur.start >= minDur) out.push({ t: cur.start, d: end - cur.start, m: snapToKey(median(cur.vals), scale) });
    cur = null;
  };
  for (let i = 0; i < frames.length; i++) {
    const t = frames[i].t;
    const v = vals[i];
    if (Number.isNaN(v)) {
      if (cur && t - cur.last > 0.08) {
        close();
        pend = [];
      }
      continue;
    }
    if (!cur) {
      cur = { start: t, last: t, vals: [v] };
      continue;
    }
    const ref = median(cur.vals.slice(-7));
    if (Math.abs(v - ref) <= 0.75) {
      for (const p of pend) cur.vals.push(p.v);
      pend = [];
      cur.vals.push(v);
      cur.last = t;
    } else {
      pend.push({ t, v });
      // Three frames in a row away from the note (and close to each other): a new note starts.
      if (pend.length >= 3 && Math.abs(pend[pend.length - 1].v - pend[0].v) <= 0.9) {
        const next = pend;
        close();
        cur = { start: next[0].t, last: next[next.length - 1].t, vals: next.map((p) => p.v) };
        pend = [];
      } else if (pend.length >= 3) pend.shift();
    }
  }
  close();
  return mergeNotes(out, 0.07);
}

/** Join back-to-back notes of the same pitch (a held note the detector split). */
export function mergeNotes(notes: HNote[], gap = 0.07): HNote[] {
  const out: HNote[] = [];
  for (const n of notes.slice().sort((a, b) => a.t - b.t)) {
    const last = out[out.length - 1];
    if (last && last.m === n.m && n.t - (last.t + last.d) <= gap) last.d = Math.max(last.d, n.t + n.d - last.t);
    else out.push({ ...n });
  }
  return out;
}

/** Move note starts and lengths onto a beat grid (e.g. 1/4 = sixteenth notes). */
export function quantizeNotes(notes: HNote[], bpm: number, grid = 0.25): HNote[] {
  const step = (60 / bpm) * grid;
  const q = (x: number) => Math.round(x / step) * step;
  const out: HNote[] = [];
  for (const n of notes) {
    const t = q(n.t);
    const d = Math.max(step, q(n.t + n.d) - t);
    const last = out[out.length - 1];
    if (last && last.t + last.d > t) last.d = Math.max(step, t - last.t);
    out.push({ t, d, m: n.m });
  }
  return out.filter((n) => n.d > 0);
}

// ---------------------------------------------------------------------------
// Harmony
// ---------------------------------------------------------------------------
interface ChordTones {
  name: string;
  tones: Set<number>;
  root: number;
  bass: number;
}

function chordTones(name: string): ChordTones | null {
  const c = parseChord(name);
  if (!c) return null;
  // Triad plus a 7th; 9ths/11ths/13ths are colour notes and not good harmony targets.
  const iv = chordIntervals(c.suffix).filter((i) => i < 12);
  return { name, tones: new Set(iv.map((i) => mod12(c.root + i))), root: c.root, bass: c.bass ?? c.root };
}

/** Chords of the key (I ii iii IV V vi), used when the chart has no chords. */
function diatonicChords(key: string): string[] {
  const k = parseKey(key);
  if (!k) return [];
  const N = NOTE_NAMES;
  if (k.minor) return [`${N[k.pc]}m`, `${N[mod12(k.pc + 3)]}`, `${N[mod12(k.pc + 5)]}m`, `${N[mod12(k.pc + 7)]}`, `${N[mod12(k.pc + 8)]}`, `${N[mod12(k.pc + 10)]}`];
  return [N[k.pc], `${N[mod12(k.pc + 2)]}m`, `${N[mod12(k.pc + 4)]}m`, N[mod12(k.pc + 5)], N[mod12(k.pc + 7)], `${N[mod12(k.pc + 9)]}m`];
}

/** Guess which chord is under each melody note, from the chords the song uses. */
export function chordPerNote(melody: HNote[], chords: string[], key: string, bpm?: number | null): (string | null)[] {
  const vocab: ChordTones[] = [];
  const seen = new Set<string>();
  for (const name of chords.length ? chords : diatonicChords(key)) {
    const c = chordTones(name);
    if (!c) continue;
    const sig = [...c.tones].sort().join(',') + '/' + c.bass;
    if (seen.has(sig)) continue;
    seen.add(sig);
    vocab.push(c);
  }
  if (!vocab.length) return melody.map(() => null);
  const k = parseKey(key);
  const tonic = k?.pc ?? 0;
  // Group notes into windows (half a bar when the tempo is known, else every note on its own).
  const win = bpm ? 120 / bpm : 0;
  const groups: number[][] = [];
  melody.forEach((n, i) => {
    const g = groups[groups.length - 1];
    if (g && win && Math.floor(n.t / win) === Math.floor(melody[g[0]].t / win)) g.push(i);
    else groups.push([i]);
  });
  const out: (string | null)[] = melody.map(() => null);
  let prev: ChordTones | null = null;
  for (const g of groups) {
    let best: ChordTones | null = null;
    let bestScore = -Infinity;
    const total = g.reduce((s, i) => s + melody[i].d, 0);
    for (const c of vocab) {
      let s = 0;
      g.forEach((i, j) => {
        const w = melody[i].d * (j === 0 ? 1.5 : 1);
        s += c.tones.has(mod12(melody[i].m)) ? w : -0.6 * w;
      });
      if (c === prev) s += 0.2 * total;
      if (c.root === tonic) s += 0.05 * total;
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    if (best && bestScore > 0) prev = best;
    for (const i of g) out[i] = best && bestScore > 0 ? best.name : null;
  }
  return out;
}

/** The note `steps` scale steps above (+) or below (-) m, staying in the key. */
function scaleStep(m: number, steps: number, scale: Set<number> | null): number {
  if (!scale) return m + Math.round(steps * 1.75);
  let x = m;
  let left = Math.abs(steps);
  const dir = Math.sign(steps);
  while (left > 0) {
    x += dir;
    if (scale.has(mod12(x))) left--;
  }
  return x;
}

/** Best chord tone `dir` of m, between lo and hi semitones away; near `ideal` and the part's previous note. */
function pickTone(m: number, dir: 1 | -1, lo: number, hi: number, ideal: number, tones: Set<number> | null, prev: number | null): number | null {
  if (!tones) return null;
  let best: number | null = null;
  let bestScore = Infinity;
  for (let k = lo; k <= hi; k++) {
    const c = m + dir * k;
    if (!tones.has(mod12(c))) continue;
    const s = Math.abs(k - ideal) * 0.5 + (prev !== null ? Math.abs(c - prev) * 0.25 : 0);
    if (s < bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return best;
}

function intoRange(m: number, lo: number, hi: number): number {
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
}

let idSeq = 0;
const partId = (role: PartRole) => `${role}-${Date.now().toString(36)}-${(idSeq++).toString(36)}`;

/**
 * Harmony parts for a melody. Worship style: a high and a low harmony that move with the melody
 * (thirds and other chord tones, the usual praise-team sound). SATB: alto, tenor and bass under the
 * melody as soprano. `chords` are the song's chord names in the harmony's key.
 */
export function harmonize(
  melody: HNote[],
  opts: { key: string; chords: string[]; bpm?: number | null; style: HarmonyStyle },
): HPart[] {
  const scale = scalePcs(opts.key);
  const names = chordPerNote(melody, opts.chords, opts.key, opts.bpm);
  const toneSets = names.map((n) => (n ? chordTones(n) : null));
  // One harmony note per melody note: each syllable is sung, even when the pitch repeats.
  const mk = (role: PartRole, notes: HNote[]): HPart => ({ id: partId(role), name: PART_LABELS[role], role, notes });

  if (opts.style === 'worship') {
    const high: HNote[] = [];
    const low: HNote[] = [];
    let ph: number | null = null;
    let pl: number | null = null;
    melody.forEach((n, i) => {
      const ch = toneSets[i];
      const onChord = ch && ch.tones.has(mod12(n.m));
      const h = pickTone(n.m, 1, 3, 5, 4, onChord ? ch!.tones : null, ph) ?? scaleStep(n.m, 2, scale);
      const l = pickTone(n.m, -1, 3, 5, 4, onChord ? ch!.tones : null, pl) ?? pickTone(n.m, -1, 5, 9, 5, onChord ? ch!.tones : null, pl) ?? scaleStep(n.m, -2, scale);
      high.push({ t: n.t, d: n.d, m: h });
      low.push({ t: n.t, d: n.d, m: l });
      ph = h;
      pl = l;
    });
    return [mk('high', high), mk('low', low)];
  }

  const alto: HNote[] = [];
  const tenor: HNote[] = [];
  const bass: HNote[] = [];
  let pa: number | null = null;
  let pt: number | null = null;
  let pb: number | null = null;
  melody.forEach((n, i) => {
    const ch = toneSets[i];
    const onChord = ch && ch.tones.has(mod12(n.m));
    let a = pickTone(n.m, -1, 3, 9, 4, onChord ? ch!.tones : null, pa) ?? scaleStep(n.m, -2, scale);
    a = intoRange(a, 55, 74);
    if (a >= n.m) a = scaleStep(n.m, -2, scale);
    let t = pickTone(a, -1, 3, 9, 5, onChord ? ch!.tones : null, pt) ?? scaleStep(a, -2, scale);
    t = intoRange(t, 48, 67);
    if (t >= a) t = scaleStep(a, -2, scale);
    let b: number;
    if (ch) {
      const target = pb ?? 48;
      b = intoRange(ch.bass + 36, 40, 60);
      // Closest octave of the bass note to the previous bass note.
      for (const cand of [b - 12, b + 12]) if (cand >= 40 && cand <= 60 && Math.abs(cand - target) < Math.abs(b - target)) b = cand;
    } else b = pb ?? intoRange(scaleStep(t, -4, scale), 40, 60);
    alto.push({ t: n.t, d: n.d, m: a });
    tenor.push({ t: n.t, d: n.d, m: t });
    bass.push({ t: n.t, d: n.d, m: b });
    pa = a;
    pt = t;
    pb = b;
  });
  return [mk('alto', alto), mk('tenor', tenor), mk('bass', bass)];
}

export function newPart(role: PartRole, notes: HNote[] = []): HPart {
  return { id: partId(role), name: PART_LABELS[role], role, notes };
}

/** The note a part has at time t (for the sing-along meter). */
export function noteAt(notes: HNote[], t: number): HNote | null {
  let lo = 0;
  let hi = notes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const n = notes[mid];
    if (t < n.t) hi = mid - 1;
    else if (t >= n.t + n.d) lo = mid + 1;
    else return n;
  }
  return null;
}

// ---------------------------------------------------------------------------
// MIDI files (Standard MIDI File, format 1)
// ---------------------------------------------------------------------------
const PPQ = 480;

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const ascii = (s: string) => Array.from(s).map((c) => c.charCodeAt(0) & 0x7f);

/** One track per part; tempo from the song (notes keep their real timing). */
export function writeMidi(parts: HPart[], bpm = 120): Uint8Array {
  const tempo = Math.round(60_000_000 / bpm);
  const secToTick = (s: number) => Math.max(0, Math.round((s * bpm * PPQ) / 60));
  const track = (events: number[]) => [...ascii('MTrk'), ...u32(events.length), ...events];
  const conductor = [0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x2f, 0];
  const tracks = parts.map((p, i) => {
    const ch = i % 16;
    const ev: { tick: number; bytes: number[] }[] = [];
    for (const n of p.notes) {
      ev.push({ tick: secToTick(n.t), bytes: [0x90 | ch, n.m & 127, 90] });
      ev.push({ tick: secToTick(n.t + n.d), bytes: [0x80 | ch, n.m & 127, 0] });
    }
    // Note-offs before note-ons at the same tick.
    ev.sort((a, b) => a.tick - b.tick || (a.bytes[0] & 0xf0) - (b.bytes[0] & 0xf0));
    const name = ascii(p.name);
    const out: number[] = [0, 0xff, 0x03, ...vlq(name.length), ...name, 0, 0xc0 | ch, 52];
    let last = 0;
    for (const e of ev) {
      out.push(...vlq(e.tick - last), ...e.bytes);
      last = e.tick;
    }
    out.push(0, 0xff, 0x2f, 0);
    return track(out);
  });
  const header = [...ascii('MThd'), ...u32(6), ...u16(1), ...u16(parts.length + 1), ...u16(PPQ)];
  return new Uint8Array([...header, ...track(conductor), ...tracks.flat()]);
}

export interface MidiTrack {
  name: string;
  notes: HNote[];
}

/** Read a .mid file: tracks with names and notes in seconds (tempo changes honoured). */
export function readMidi(bytes: Uint8Array): { bpm: number | null; tracks: MidiTrack[] } {
  let p = 0;
  const str = (n: number) => String.fromCharCode(...bytes.slice(p, (p += n)));
  const r32 = () => ((bytes[p++] << 24) | (bytes[p++] << 16) | (bytes[p++] << 8) | bytes[p++]) >>> 0;
  const r16 = () => (bytes[p++] << 8) | bytes[p++];
  const rv = () => {
    let v = 0;
    let b: number;
    do {
      b = bytes[p++];
      v = (v << 7) | (b & 0x7f);
    } while (b & 0x80 && p < bytes.length);
    return v;
  };
  if (str(4) !== 'MThd') throw new Error('Not a MIDI file.');
  const hlen = r32();
  const start = p;
  r16(); // format
  const ntr = r16();
  const div = r16();
  p = start + hlen;
  if (div & 0x8000) throw new Error('This MIDI file uses SMPTE timing, which is not supported.');
  const tempos: { tick: number; us: number }[] = [];
  const raw: { name: string; notes: { on: number; off: number; m: number }[] }[] = [];
  for (let tr = 0; tr < ntr && p < bytes.length; tr++) {
    if (str(4) !== 'MTrk') break;
    const len = r32();
    const end = p + len;
    let tick = 0;
    let status = 0;
    let name = '';
    const open = new Map<number, number[]>();
    const notes: { on: number; off: number; m: number }[] = [];
    while (p < end) {
      tick += rv();
      let b = bytes[p];
      if (b & 0x80) {
        status = b;
        p++;
      } else b = status;
      const type = status & 0xf0;
      if (status === 0xff) {
        const mt = bytes[p++];
        const ml = rv();
        if (mt === 0x51) tempos.push({ tick, us: (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2] });
        if (mt === 0x03) name = String.fromCharCode(...bytes.slice(p, p + ml));
        p += ml;
      } else if (status === 0xf0 || status === 0xf7) {
        p += rv();
      } else if (type === 0x90 || type === 0x80) {
        const m = bytes[p++];
        const vel = bytes[p++];
        const key = ((status & 15) << 8) | m;
        if (type === 0x90 && vel > 0) {
          const q = open.get(key) ?? [];
          q.push(tick);
          open.set(key, q);
        } else {
          const q = open.get(key);
          const on = q?.shift();
          if (on !== undefined) notes.push({ on, off: tick, m });
        }
      } else if (type === 0xc0 || type === 0xd0) p += 1;
      else p += 2;
    }
    p = end;
    raw.push({ name, notes });
  }
  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
  const toSec = (tick: number) => {
    let s = 0;
    for (let i = 0; i < tempos.length; i++) {
      const t0 = tempos[i].tick;
      const t1 = i + 1 < tempos.length ? Math.min(tick, tempos[i + 1].tick) : tick;
      if (t1 <= t0) break;
      s += ((t1 - t0) / div) * (tempos[i].us / 1e6);
    }
    return s;
  };
  const tracks = raw
    .filter((t) => t.notes.length)
    .map((t, i) => ({
      name: t.name || `Track ${i + 1}`,
      notes: t.notes.sort((a, b) => a.on - b.on).map((n) => ({ t: toSec(n.on), d: Math.max(0.03, toSec(n.off) - toSec(n.on)), m: n.m })),
    }));
  const bpm = tempos.length ? Math.round(60_000_000 / tempos[tempos.length > 1 && tempos[0].us === 500000 && tempos[1].tick === 0 ? 1 : 0].us) : null;
  return { bpm, tracks };
}

/** For a MIDI track with chords, keep only the top note at each moment (the tune). */
export function topLine(notes: HNote[]): HNote[] {
  const out: HNote[] = [];
  for (const n of notes.slice().sort((a, b) => a.t - b.t || b.m - a.m)) {
    const last = out[out.length - 1];
    if (last && Math.abs(n.t - last.t) < 0.03) continue; // same onset, lower note
    if (last && last.t + last.d > n.t) last.d = n.t - last.t;
    out.push({ ...n });
  }
  return out.filter((n) => n.d > 0.02);
}
