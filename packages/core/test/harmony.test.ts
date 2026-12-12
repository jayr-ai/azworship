import { describe, expect, it } from 'vitest';
import { chordPerNote, detectPitch, framesToNotes, harmonize, midiName, noteAt, quantizeNotes, readMidi, topLine, writeMidi, type HNote, type PitchFrame } from '../src';

const sine = (f: number, sr = 44100, n = 2048, amp = 0.4) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / sr) + 0.15 * amp * Math.sin((4 * Math.PI * f * i) / sr));

describe('pitch detection', () => {
  it('finds the pitch of a voice-like tone', () => {
    for (const f of [98, 196, 261.63, 440, 659.25]) {
      const r = detectPitch(sine(f), 44100);
      expect(Math.abs(1200 * Math.log2(r.f / f))).toBeLessThan(10); // within 10 cents
      expect(r.clarity).toBeGreaterThan(0.9);
    }
  });
  it('reports silence as no pitch', () => {
    expect(detectPitch(new Float32Array(2048), 44100).f).toBe(0);
  });
});

describe('sung pitch to notes', () => {
  const hz = (m: number, cents = 0) => 440 * 2 ** ((m - 69 + cents / 100) / 12);
  const frames = (spec: [number | null, number, number?][]): PitchFrame[] => {
    const out: PitchFrame[] = [];
    let t = 0;
    for (const [m, dur, cents] of spec) {
      for (let k = 0; k < Math.round(dur / 0.02); k++, t += 0.02) {
        const wobble = m === null ? 0 : Math.sin(k / 2) * 15; // vibrato +-15 cents
        out.push({ t, f: m === null ? 0 : hz(m, (cents ?? 0) + wobble), c: m === null ? 0 : 0.95 });
      }
    }
    return out;
  };
  it('turns a sung line into notes, splitting on pitch changes and gaps', () => {
    const notes = framesToNotes(frames([[60, 0.4], [62, 0.4], [null, 0.2], [64, 0.6], [64, 0.3]]), { key: 'C' });
    expect(notes.map((n) => n.m)).toEqual([60, 62, 64]);
    expect(notes[2].d).toBeGreaterThan(0.8); // the held E stays one note
    expect(notes[0].t).toBeCloseTo(0, 1);
  });
  it('leans slightly flat or sharp singing onto the key', () => {
    const notes = framesToNotes(frames([[64, 0.5, -45], [65, 0.5, 40]]), { key: 'C' });
    expect(notes.map((n) => n.m)).toEqual([64, 65]);
  });
  it('drops blips shorter than a real note', () => {
    expect(framesToNotes(frames([[60, 0.5], [72, 0.04], [60, 0.5]]), { key: 'C' }).map((n) => n.m)).toEqual([60]);
  });
  it('quantizes to the beat', () => {
    const q = quantizeNotes([{ t: 0.02, d: 0.47, m: 60 }, { t: 0.51, d: 0.5, m: 62 }], 120, 0.5);
    expect(q).toEqual([{ t: 0, d: 0.5, m: 60 }, { t: 0.5, d: 0.5, m: 62 }]);
  });
});

describe('harmony', () => {
  // "Amazing Grace"-like line in G over G - C - G - D.
  const mel: HNote[] = [
    { t: 0, d: 0.5, m: 62 }, { t: 0.5, d: 1, m: 67 }, { t: 1.5, d: 0.5, m: 71 }, { t: 2, d: 1, m: 72 }, { t: 3, d: 1, m: 71 }, { t: 4, d: 1, m: 69 }, { t: 5, d: 1, m: 67 },
  ];
  const chords = ['G', 'C', 'D', 'Em'];
  it('guesses the chord under each note from the song chords', () => {
    const ch = chordPerNote(mel, chords, 'G', null);
    expect(ch[3]).toBe('C'); // the C over the C chord
    expect(ch[1]).toBe('G');
  });
  it('makes high and low harmony from chord tones, in the key', () => {
    const [high, low] = harmonize(mel, { key: 'G', chords, style: 'worship' });
    const G = new Set([7, 9, 11, 0, 2, 4, 6]);
    for (const p of [high, low]) for (const n of p.notes) expect(G.has(n.m % 12)).toBe(true);
    high.notes.forEach((n) => expect(n.m).toBeGreaterThan(noteAt(mel, n.t + 0.01)!.m));
    low.notes.forEach((n) => expect(n.m).toBeLessThan(noteAt(mel, n.t + 0.01)!.m));
    // Over the C chord the melody C gets E above and G below.
    expect(midiName(noteAt(high.notes, 2.1)!.m)).toBe('E5');
    expect(midiName(noteAt(low.notes, 2.1)!.m)).toBe('G4');
    expect(high.notes.length).toBe(mel.length); // one note per sung syllable
  });
  it('makes SATB parts in their ranges, below the melody', () => {
    const [alto, tenor, bass] = harmonize(mel, { key: 'G', chords, style: 'satb' });
    for (const n of alto.notes) expect(n.m).toBeGreaterThanOrEqual(55);
    for (const n of tenor.notes) expect(n.m).toBeGreaterThanOrEqual(48);
    for (const n of bass.notes) expect(n.m).toBeGreaterThanOrEqual(40);
    expect(noteAt(bass.notes, 2.1)!.m % 12).toBe(0); // bass on C under the C chord
    alto.notes.forEach((n) => expect(n.m).toBeLessThan(noteAt(mel, n.t + 0.01)!.m));
  });
});

describe('MIDI files', () => {
  it('writes and reads back parts', () => {
    const parts = [
      { id: 'a', name: 'Melody', role: 'melody' as const, notes: [{ t: 0, d: 0.5, m: 60 }, { t: 0.5, d: 1, m: 64 }] },
      { id: 'b', name: 'High harmony', role: 'high' as const, notes: [{ t: 0, d: 0.5, m: 64 }, { t: 0.5, d: 1, m: 67 }] },
    ];
    const back = readMidi(writeMidi(parts, 90));
    expect(back.bpm).toBe(90);
    expect(back.tracks.map((t) => t.name)).toEqual(['Melody', 'High harmony']);
    expect(back.tracks[1].notes.map((n) => n.m)).toEqual([64, 67]);
    expect(back.tracks[0].notes[1].t).toBeCloseTo(0.5, 2);
    expect(back.tracks[0].notes[1].d).toBeCloseTo(1, 2);
  });
  it('keeps the top line of a chordal track', () => {
    expect(topLine([{ t: 0, d: 1, m: 60 }, { t: 0, d: 1, m: 67 }, { t: 1, d: 1, m: 65 }]).map((n) => n.m)).toEqual([67, 65]);
  });
});
