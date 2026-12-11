// Guitar chord shapes (open-position dictionary + movable barre shapes) and piano notes.
import { chordIntervals, mod12, parseChord, parseKey, namesForKey } from './music';

/** Frets per string, low E to high e. -1 = muted, 0 = open. */
export interface GuitarShape {
  frets: number[];
  /** Lowest fretted position shown (1 = nut). */
  baseFret: number;
  barre?: { fret: number; from: number; to: number };
}

// Open shapes keyed by "<root><quality>" with sharps.
const OPEN: Record<string, number[]> = {
  C: [-1, 3, 2, 0, 1, 0], Cmaj7: [-1, 3, 2, 0, 0, 0], C7: [-1, 3, 2, 3, 1, 0], Cadd9: [-1, 3, 2, 0, 3, 0],
  Csus2: [-1, 3, 0, 0, 1, 3], Csus4: [-1, 3, 3, 0, 1, 1],
  D: [-1, -1, 0, 2, 3, 2], Dm: [-1, -1, 0, 2, 3, 1], D7: [-1, -1, 0, 2, 1, 2], Dmaj7: [-1, -1, 0, 2, 2, 2],
  Dm7: [-1, -1, 0, 2, 1, 1], Dsus4: [-1, -1, 0, 2, 3, 3], Dsus2: [-1, -1, 0, 2, 3, 0],
  E: [0, 2, 2, 1, 0, 0], Em: [0, 2, 2, 0, 0, 0], E7: [0, 2, 0, 1, 0, 0], Em7: [0, 2, 2, 0, 3, 0],
  Esus4: [0, 2, 2, 2, 0, 0], Emaj7: [0, 2, 1, 1, 0, 0],
  F: [1, 3, 3, 2, 1, 1], Fmaj7: [-1, -1, 3, 2, 1, 0],
  G: [3, 2, 0, 0, 0, 3], G7: [3, 2, 0, 0, 0, 1], Gmaj7: [3, 2, 0, 0, 0, 2], Gsus4: [3, 3, 0, 0, 1, 3],
  Gadd9: [3, 2, 0, 2, 0, 3], Gsus2: [3, 0, 0, 0, 3, 3],
  A: [-1, 0, 2, 2, 2, 0], Am: [-1, 0, 2, 2, 1, 0], A7: [-1, 0, 2, 0, 2, 0], Am7: [-1, 0, 2, 0, 1, 0],
  Amaj7: [-1, 0, 2, 1, 2, 0], Asus4: [-1, 0, 2, 2, 3, 0], Asus2: [-1, 0, 2, 2, 0, 0],
  B7: [-1, 2, 1, 2, 0, 2],
};

// Movable shapes as fret offsets from the barre fret (root on E string or A string).
const E_SHAPES: Record<string, number[]> = {
  '': [0, 2, 2, 1, 0, 0], m: [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0], m7: [0, 2, 0, 0, 0, 0],
  maj7: [0, -1, 1, 1, 0, -1], sus4: [0, 2, 2, 2, 0, 0], sus2: [0, 2, 4, 4, 0, 0],
};
const A_SHAPES: Record<string, number[]> = {
  '': [-1, 0, 2, 2, 2, 0], m: [-1, 0, 2, 2, 1, 0], '7': [-1, 0, 2, 0, 2, 0], m7: [-1, 0, 2, 0, 1, 0],
  maj7: [-1, 0, 2, 1, 2, 0], sus4: [-1, 0, 2, 2, 3, 0], sus2: [-1, 0, 2, 2, 0, 0], add9: [-1, 0, 2, 4, 2, 0],
};

const STRING_PCS = [4, 9, 2, 7, 11, 4]; // E A D G B E

function qualityKey(intervals: number[]): string | null {
  const s = intervals.join(',');
  const map: Record<string, string> = {
    '0,4,7': '', '0,3,7': 'm', '0,4,7,10': '7', '0,3,7,10': 'm7', '0,4,7,11': 'maj7',
    '0,5,7': 'sus4', '0,2,7': 'sus2', '0,4,7,14': 'add9',
  };
  return map[s] ?? null;
}

function fromShape(offsets: number[], fret: number): GuitarShape {
  const frets = offsets.map((o) => (o < 0 ? -1 : o + fret));
  const fretted = frets.filter((f) => f > 0);
  const baseFret = fret <= 1 ? 1 : fret;
  return {
    frets,
    baseFret: Math.min(baseFret, ...(fretted.length ? fretted : [baseFret])),
    barre: fret > 0 ? { fret, from: offsets.findIndex((o) => o === 0), to: 5 - [...offsets].reverse().findIndex((o) => o === 0) } : undefined,
  };
}

const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Up to 2 guitar voicings for a chord symbol (slash bass ignored). */
export function guitarShapes(chord: string): GuitarShape[] {
  const c = parseChord(chord);
  if (!c) return [];
  const intervals = chordIntervals(c.suffix);
  const q = qualityKey(intervals);
  const out: GuitarShape[] = [];
  const openKey = SHARP[c.root] + (q ?? c.suffix);
  const open = OPEN[openKey];
  if (open) out.push({ frets: open, baseFret: 1, barre: openKey === 'F' ? { fret: 1, from: 0, to: 5 } : undefined });
  if (q !== null) {
    const eFret = mod12(c.root - STRING_PCS[0]);
    const aFret = mod12(c.root - STRING_PCS[1]);
    const cands: GuitarShape[] = [];
    if (E_SHAPES[q] && eFret > 0) cands.push(fromShape(E_SHAPES[q], eFret));
    if (A_SHAPES[q] && aFret > 0) cands.push(fromShape(A_SHAPES[q], aFret));
    cands.sort((a, b) => a.baseFret - b.baseFret);
    for (const s of cands) if (out.length < 2 && !out.some((o) => o.frets.join() === s.frets.join())) out.push(s);
  }
  return out;
}

/** Pitch classes for a chord, root first (bass prepended if a slash chord). */
export function chordNotes(chord: string): { pcs: number[]; names: string[]; bass: number | null } {
  const c = parseChord(chord);
  if (!c) return { pcs: [], names: [], bass: null };
  const pcs = chordIntervals(c.suffix).map((i) => mod12(c.root + i));
  const names = namesForKey(parseKey(SHARP[c.root] + (c.suffix.startsWith('m') && !c.suffix.startsWith('maj') ? 'm' : '')));
  return { pcs, names: pcs.map((p) => names[p]), bass: c.bass };
}
