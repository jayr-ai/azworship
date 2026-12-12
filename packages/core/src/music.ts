// Note, key and chord math. Pitch classes are C-based: C=0 ... B=11.

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// Spelling for neutral keys (C major / A minor): common worship-chart usage.
const NEUTRAL_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Major keys that are spelled with flats, by tonic pitch class. */
const FLAT_MAJOR_PCS = new Set([5, 10, 3, 8, 1, 6]); // F Bb Eb Ab Db Gb
/** Minor keys spelled with flats: Dm Gm Cm Fm Bbm Ebm */
const FLAT_MINOR_PCS = new Set([2, 7, 0, 5, 10, 3]);

export const mod12 = (n: number) => ((n % 12) + 12) % 12;

export function notePc(note: string): number | null {
  const m = /^([A-Ga-g])([#b♯♭]?)$/.exec(note.trim());
  if (!m) return null;
  let pc = LETTER_PC[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  return mod12(pc);
}

export interface Key {
  pc: number;
  minor: boolean;
}

export function parseKey(key: string | null | undefined): Key | null {
  if (!key) return null;
  const m = /^\s*([A-Ga-g][#b♯♭]?)\s*(m|min|minor|-)?\s*$/.exec(key);
  if (!m) return null;
  const pc = notePc(m[1]);
  if (pc === null) return null;
  return { pc, minor: !!m[2] };
}

/** Name table to use when writing chords in a given key. */
export function namesForKey(key: Key | null): string[] {
  if (!key) return NEUTRAL_NAMES;
  if (key.minor) {
    if (key.pc === 9) return NEUTRAL_NAMES; // Am
    return FLAT_MINOR_PCS.has(key.pc) ? FLAT_NAMES : SHARP_NAMES;
  }
  if (key.pc === 0) return NEUTRAL_NAMES; // C
  return FLAT_MAJOR_PCS.has(key.pc) ? FLAT_NAMES : SHARP_NAMES;
}

/** Preferred name for a key tonic (Gb vs F#: we prefer F# / Db / Eb / Ab / Bb). */
const KEY_TONIC_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_TONIC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

export function keyName(key: Key): string {
  return key.minor ? MINOR_TONIC_NAMES[key.pc] + 'm' : KEY_TONIC_NAMES[key.pc];
}

export function transposeKey(key: string, semitones: number): string {
  const k = parseKey(key);
  if (!k) return key;
  return keyName({ pc: mod12(k.pc + semitones), minor: k.minor });
}

/** Semitones to go from key a to key b (0..11). */
export function keyInterval(from: string | null | undefined, to: string | null | undefined): number {
  const a = parseKey(from);
  const b = parseKey(to);
  if (!a || !b) return 0;
  return mod12(b.pc - a.pc);
}

export const ALL_KEYS = KEY_TONIC_NAMES.slice();
export const ALL_MINOR_KEYS = MINOR_TONIC_NAMES.map((n) => n + 'm');

export interface ParsedChord {
  root: number;
  suffix: string;
  bass: number | null;
}

const CHORD_RE = /^([A-G][#b♯♭]?)([^/\s]*)(?:\/([A-G][#b♯♭]?))?$/;
// Suffix must look like a chord quality, so words like "Amazing" are rejected.
const SUFFIX_RE =
  /^(?:maj|min|m|M|dim|aug|sus|add|no|°|ø|\+|-|Δ|[0-9]|[#b♯♭]|\(|\)|,)*$/;

export function parseChord(text: string): ParsedChord | null {
  const t = text.trim();
  const m = CHORD_RE.exec(t);
  if (!m) return null;
  if (!SUFFIX_RE.test(m[2])) return null;
  const root = notePc(m[1]);
  if (root === null) return null;
  const bass = m[3] ? notePc(m[3]) : null;
  return { root, suffix: m[2], bass };
}

export function isChord(text: string): boolean {
  return parseChord(text) !== null;
}

export function chordToString(c: ParsedChord, names: string[]): string {
  return names[c.root] + c.suffix + (c.bass !== null ? '/' + names[c.bass] : '');
}

/**
 * Transpose a chord symbol. `targetKey` decides sharp/flat spelling.
 * Non-chord text (N.C., x2, etc.) is returned unchanged.
 */
export function transposeChord(chord: string, semitones: number, targetKey?: string | null): string {
  const c = parseChord(chord);
  if (!c) return chord;
  const names = namesForKey(parseKey(targetKey ?? null));
  if (semitones === 0 && !targetKey) return chord;
  return chordToString(
    { root: mod12(c.root + semitones), suffix: c.suffix, bass: c.bass === null ? null : mod12(c.bass + semitones) },
    names,
  );
}

/** Nashville number for a chord relative to a key, e.g. G in D => "4". */
export function nashville(chord: string, key: string | null | undefined): string {
  const c = parseChord(chord);
  const k = parseKey(key);
  if (!c || !k) return chord;
  const degreeNames = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];
  const tonic = k.minor ? mod12(k.pc + 3) : k.pc; // minor keys numbered from relative major
  const deg = degreeNames[mod12(c.root - tonic)];
  let suffix = c.suffix;
  if (suffix.startsWith('m') && !suffix.startsWith('maj')) suffix = '-' + suffix.slice(1);
  const bass = c.bass === null ? '' : '/' + degreeNames[mod12(c.bass - tonic)];
  return deg + suffix + bass;
}

/** Interval structure of a chord quality, in semitones above the root. */
export function chordIntervals(suffix: string): number[] {
  const s = suffix.replace(/[()]/g, '').replace('♭', 'b').replace('♯', '#');
  let third = 4;
  let fifth = 7;
  const extra: number[] = [];
  let rest = s;
  const take = (re: RegExp) => {
    const m = re.exec(rest);
    if (m) rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
    return !!m;
  };
  if (take(/^(m7b5|ø7?)/)) return [0, 3, 6, 10];
  if (take(/^(dim7|°7)/)) return [0, 3, 6, 9];
  if (take(/^(dim|°)/)) return [0, 3, 6];
  if (take(/^(aug|\+)/)) fifth = 8;
  const isMaj = take(/^(maj|M|Δ)/);
  if (!isMaj && take(/^(min|m|-)/)) third = 3;
  if (take(/^5$/)) return [0, 7];
  if (isMaj) {
    if (take(/^13/)) extra.push(11, 14, 21);
    else if (take(/^11/)) extra.push(11, 14, 17);
    else if (take(/^9/)) extra.push(11, 14);
    else {
      take(/^7/);
      extra.push(11);
    }
  } else if (take(/^13/)) extra.push(10, 14, 21);
  else if (take(/^11/)) extra.push(10, 14, 17);
  else if (take(/^9/)) extra.push(10, 14);
  else if (take(/^7/)) extra.push(10);
  else if (take(/^6\/?9/)) extra.push(9, 14);
  else if (take(/^6/)) extra.push(9);
  if (take(/sus4|sus(?!2)/)) third = 5;
  else if (take(/sus2|^2/)) third = 2;
  if (take(/add9|add2/)) extra.push(14);
  if (take(/add11|add4/)) extra.push(17);
  if (take(/b5/)) fifth = 6;
  if (take(/#5/)) fifth = 8;
  if (take(/b9/)) extra.push(13);
  if (take(/#9/)) extra.push(15);
  if (take(/#11/)) extra.push(18);
  const out = [0, third, fifth, ...extra];
  return Array.from(new Set(out)).sort((a, b) => a - b);
}

/** Convert a SongbookPro key number (A-based: A=0 ... Ab=11) to a C-based pitch class. */
export function sbpKeyToPc(k: number): number {
  return mod12(k + 9);
}

/**
 * The pad key a sample file is for, read from its name ("Warm Pad - C#.wav" -> "Db",
 * "Am Pad.mp3" -> "C": a minor pad has the notes of its relative major). Null if unclear.
 */
export function padKeyFromFilename(filename: string): string | null {
  const base = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ');
  const re = /(?:^|[^A-Za-z0-9])([A-G])(#|b|♯|♭|[\s-]?sharp|[\s-]?flat)?\s?(m(?!aj)|min(?:or)?|maj(?:or)?)?(?=$|[^A-Za-z0-9])/g;
  let found: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(base))) found = m; // the last key-looking token wins ("Pad 2 - F#")
  if (!found) return null;
  const acc = (found[2] ?? '').replace(/[\s-]?sharp/i, '#').replace(/[\s-]?flat/i, 'b').replace('♯', '#').replace('♭', 'b');
  const minor = !!found[3] && /^m(in)?/i.test(found[3]) && !/^maj/i.test(found[3]);
  const k = parseKey(found[1] + acc);
  if (!k) return null;
  const pc = minor ? (k.pc + 3) % 12 : k.pc;
  return KEY_TONIC_NAMES[pc];
}
