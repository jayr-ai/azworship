import { describe, expect, it } from 'vitest';
import { detectKey, extractMelody, framesToNotes } from '../src';

const SR = 22050;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** A small "band": voice-like melody over chord pads and bass, with an instrumental intro. */
function band(shift = 0) {
  const intro = 1;
  // [melody midi, beats] at 90 bpm, over [chord root midi, minor?]
  const mel: [number, number][] = [[62, 1], [67, 2], [71, 1], [72, 2], [71, 1], [69, 1], [67, 2], [64, 1], [62, 1]];
  const chords: [number, boolean, number][] = [[55, false, 3], [48, false, 3], [55, false, 2], [52, true, 2], [50, false, 2]]; // G C G Em D (beats)
  const beat = 60 / 90;
  const total = intro + mel.reduce((s, [, b]) => s + b, 0) * beat + 0.5;
  const x = new Float32Array(Math.floor(total * SR));
  const add = (m: number, t0: number, dur: number, amp: number, harmonics: number, vib = 0) => {
    const f = hz(m + shift);
    const i0 = Math.floor(t0 * SR);
    const n = Math.floor(dur * SR);
    let ph = 0;
    for (let i = 0; i < n && i0 + i < x.length; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.04) * Math.min(1, (dur - t) / 0.05);
      const fi = f * (1 + vib * Math.sin(2 * Math.PI * 5.5 * t));
      ph += (2 * Math.PI * fi) / SR;
      let v = 0;
      for (let h = 1; h <= harmonics; h++) v += Math.sin(h * ph) / h;
      x[i0 + i] += amp * env * v;
    }
  };
  // Accompaniment from the start (intro included).
  let t = 0;
  const chordLen = (beats: number) => beats * beat;
  add(55, 0, intro, 0.07, 3);
  add(59, 0, intro, 0.07, 3);
  add(62, 0, intro, 0.07, 3);
  add(43, 0, intro, 0.12, 2);
  t = intro;
  for (const [root, minor, beats] of chords) {
    for (const iv of [0, minor ? 3 : 4, 7]) add(root + iv, t, chordLen(beats), 0.06, 3);
    add(root - 12, t, chordLen(beats), 0.12, 2);
    t += chordLen(beats);
  }
  t = intro;
  for (const [m, beats] of mel) {
    add(m, t, beats * beat - 0.03, 0.3, 8, 0.004);
    t += beats * beat;
  }
  return { x, intro, mel, beat };
}

describe('melody from a recording', () => {
  it('follows the sung line over the band', () => {
    const { x, mel } = band();
    const r = extractMelody(x, SR);
    const notes = framesToNotes(r.frames, { key: 'G', minClarity: 0.5, minDur: 0.12 });
    const got = notes.map((n) => n.m);
    const want = mel.map(([m]) => m);
    // Every sung note found, in order, and not much else.
    let j = 0;
    for (const m of got) if (m === want[j]) j++;
    expect(j).toBe(want.length);
    expect(got.length).toBeLessThanOrEqual(want.length + 2);
  });
  it('ignores the bass where nobody sings, at any sensitivity', () => {
    const { x, intro } = band();
    const r = extractMelody(x, SR);
    for (const minClarity of [0.3, 0.5, 0.75]) {
      const notes = framesToNotes(r.frames, { key: 'G', minClarity, minDur: 0.12 });
      expect(notes.filter((n) => n.m < 55).length).toBe(0);
      expect(notes.filter((n) => n.t + n.d < intro - 0.1).length).toBe(0);
    }
  });
  it('does not turn the instrumental intro into melody', () => {
    const { x, intro } = band();
    const notes = framesToNotes(extractMelody(x, SR).frames, { key: 'G', minClarity: 0.5, minDur: 0.12 });
    expect(notes.filter((n) => n.t + n.d < intro - 0.1).length).toBeLessThanOrEqual(1);
  });
  it('finds the key of a recording from the chart chords, even when transposed', () => {
    const { x } = band(2); // the band plays in A, the chart is in G
    const r = extractMelody(x, SR);
    expect(detectKey(r.chroma, { key: 'G', chords: ['G', 'C', 'D', 'Em'] })[0].key).toBe('A');
    expect(detectKey(extractMelody(band().x, SR).chroma, null)[0].key).toBe('G');
  });
});
