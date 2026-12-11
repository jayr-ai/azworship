import { keyInterval, transposeChord, transposeKey, nashville } from './music';
import type { Section, Line } from './chordpro';

export type ChordMode = 'normal' | 'nashville' | 'hidden' | 'roots';

export interface ViewKeys {
  /** Key the band plays in (concert pitch). */
  playKey: string;
  /** Key of the chord shapes shown, after capo. */
  shapeKey: string;
  /** Semitones from written chords to shown chords. */
  semitones: number;
}

export function viewKeys(writtenKey: string, playKey: string | null | undefined, capo: number): ViewKeys {
  const play = playKey || writtenKey;
  const shapeKey = capo ? transposeKey(play, -capo) : play;
  return { playKey: play, shapeKey, semitones: keyInterval(writtenKey, shapeKey) };
}

function rootOnly(chord: string): string {
  const m = /^([A-G][#b]?)/.exec(chord);
  const bass = /\/([A-G][#b]?)$/.exec(chord);
  return m ? m[1] + (bass ? '/' + bass[1] : '') : chord;
}

export function transformChord(chord: string, keys: ViewKeys, mode: ChordMode): string {
  const shown = transposeChord(chord, keys.semitones, keys.shapeKey);
  if (mode === 'nashville') return nashville(shown, keys.shapeKey);
  if (mode === 'roots') return rootOnly(shown);
  return shown;
}

export function transformSection(section: Section, keys: ViewKeys, mode: ChordMode): Section {
  const lines: Line[] = section.lines
    .map((l): Line | null => {
      if (l.type !== 'lyrics' && l.type !== 'chords') return l;
      if (mode === 'hidden') {
        if (l.type === 'chords') return null;
        return { type: 'lyrics', segments: [{ chord: null, text: l.segments.map((s) => s.text).join('') }] };
      }
      return {
        type: l.type,
        segments: l.segments.map((s) => ({ ...s, chord: s.chord === null ? null : transformChord(s.chord, keys, mode) })),
      };
    })
    .filter((l): l is Line => l !== null);
  return { ...section, lines };
}
