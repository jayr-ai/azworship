// ChordPro parsing into sections and lines.

export type SectionKind =
  | 'intro' | 'verse' | 'prechorus' | 'chorus' | 'postchorus' | 'bridge' | 'tag' | 'interlude'
  | 'instrumental' | 'adlib' | 'outro' | 'ending' | 'refrain' | 'hook' | 'vamp' | 'turnaround'
  | 'break' | 'coda' | 'other';

const KIND_PATTERNS: [RegExp, SectionKind, string][] = [
  [/^intro/i, 'intro', 'I'],
  [/^verse/i, 'verse', 'V'],
  [/^pre[- ]?chorus/i, 'prechorus', 'PC'],
  [/^post[- ]?chorus/i, 'postchorus', 'PoC'],
  [/^chorus/i, 'chorus', 'C'],
  [/^bridge/i, 'bridge', 'B'],
  [/^tag/i, 'tag', 'T'],
  [/^interlude/i, 'interlude', 'It'],
  [/^instrumental|^inst\b/i, 'instrumental', 'Ins'],
  [/^ad[- ]?lib/i, 'adlib', 'AL'],
  [/^outro/i, 'outro', 'O'],
  [/^ending/i, 'ending', 'E'],
  [/^refrain/i, 'refrain', 'R'],
  [/^hook/i, 'hook', 'H'],
  [/^vamp/i, 'vamp', 'Vp'],
  [/^turnaround/i, 'turnaround', 'TA'],
  [/^break/i, 'break', 'Br'],
  [/^coda/i, 'coda', 'Co'],
];

const SECTION_NAME_RE =
  /^(intro|verse|pre[- ]?chorus|post[- ]?chorus|chorus|bridge|tag|interlude|instrumental|inst|ad[- ]?lib|outro|ending|refrain|hook|vamp|turnaround|break|coda)\s*(\d+[a-z]?)?\s*[:.]?$/i;

export function isSectionName(text: string): boolean {
  return SECTION_NAME_RE.test(text.trim());
}

export function sectionInfo(label: string): { kind: SectionKind; short: string } {
  const t = label.trim();
  for (const [re, kind, abbr] of KIND_PATTERNS) {
    if (re.test(t)) {
      const num = /(\d+[a-z]?)\s*[:.]?$/i.exec(t);
      return { kind, short: abbr + (num ? num[1] : '') };
    }
  }
  return { kind: 'other', short: t.slice(0, 3) };
}

/** Canonical display label: "verse 1:" -> "Verse 1". */
export function normalizeSectionLabel(label: string): string {
  const t = label.trim().replace(/[:.]$/, '').trim();
  return t.replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bPre Chorus\b/i, 'Pre-Chorus');
}

export interface Segment {
  chord: string | null;
  text: string;
}

export type Line =
  | { type: 'lyrics'; segments: Segment[] }
  | { type: 'chords'; segments: Segment[] }
  | { type: 'comment'; text: string }
  | { type: 'empty' };

export interface Section {
  /** Unique within the song: the label, with a suffix if duplicated. */
  id: string;
  label: string;
  short: string;
  kind: SectionKind;
  lines: Line[];
  /** Team notes pinned to this section ({note: ...} lines). */
  notes?: string[];
}

export interface ParsedSong {
  meta: Record<string, string>;
  sections: Section[];
}

const DIRECTIVE_RE = /^\{\s*([a-zA-Z_]+)\s*(?::\s*(.*?))?\s*\}$/;

const META_ALIASES: Record<string, string> = {
  t: 'title', title: 'title', st: 'subtitle', subtitle: 'subtitle', artist: 'artist',
  key: 'key', tempo: 'tempo', time: 'time', capo: 'capo', ccli: 'ccli', copyright: 'copyright',
  album: 'album', composer: 'composer', lyricist: 'lyricist', year: 'year', duration: 'duration',
};

const START_ENV: Record<string, string> = {
  soc: 'Chorus', start_of_chorus: 'Chorus', sov: 'Verse', start_of_verse: 'Verse',
  sob: 'Bridge', start_of_bridge: 'Bridge', sot: 'Tab', start_of_tab: 'Tab',
  start_of_grid: 'Grid', sog: 'Grid',
};
const END_ENV = new Set(['eoc', 'end_of_chorus', 'eov', 'end_of_verse', 'eob', 'end_of_bridge', 'eot', 'end_of_tab', 'end_of_grid', 'eog']);

/** Parse a line with inline [Chord] markers into segments. */
export function parseChordLine(raw: string): Segment[] {
  const segs: Segment[] = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0;
  let pendingChord: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const before = raw.slice(last, m.index);
    if (before.length || pendingChord !== null) segs.push({ chord: pendingChord, text: before });
    pendingChord = m[1].trim();
    last = m.index + m[0].length;
  }
  const tail = raw.slice(last);
  if (tail.length || pendingChord !== null) segs.push({ chord: pendingChord, text: tail });
  return segs.filter((s, i) => !(i === 0 && s.chord === null && s.text === '' && segs.length > 1));
}

function classifyLine(raw: string): Line {
  if (!raw.trim()) return { type: 'empty' };
  const segments = parseChordLine(raw);
  const hasChord = segments.some((s) => s.chord !== null);
  const hasWords = segments.some((s) => /[^\s|/.\-x0-9()]/i.test(s.text));
  if (hasChord && !hasWords) return { type: 'chords', segments };
  return { type: 'lyrics', segments };
}

/** Header-ish line like "[Verse 1]" or "Chorus:" on its own. */
function plainSectionHeader(line: string): string | null {
  const t = line.trim();
  const br = /^\[([^\]]+)\]$/.exec(t);
  if (br && isSectionName(br[1])) return br[1];
  if (isSectionName(t) && (/[:]$/.test(t) || /^[A-Z]/.test(t))) return t;
  return null;
}

export function parseChordPro(content: string): ParsedSong {
  const meta: Record<string, string> = {};
  const sections: Section[] = [];
  const seen = new Map<string, number>();
  let current: Section | null = null;

  const startSection = (label: string) => {
    const norm = normalizeSectionLabel(label);
    const info = sectionInfo(norm);
    const count = (seen.get(norm) ?? 0) + 1;
    seen.set(norm, count);
    current = { id: count === 1 ? norm : `${norm}#${count}`, label: norm, short: info.short, kind: info.kind, lines: [] };
    sections.push(current);
  };
  const push = (line: Line) => {
    if (!current) {
      if (line.type === 'empty') return;
      current = { id: '_', label: '', short: '', kind: 'other', lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  };

  for (const rawLine of content.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/\s+$/, '');
    const d = DIRECTIVE_RE.exec(line.trim());
    if (d) {
      const name = d[1].toLowerCase();
      const value = (d[2] ?? '').trim();
      if (META_ALIASES[name]) {
        meta[META_ALIASES[name]] = value;
        continue;
      }
      if (name === 'c' || name === 'comment' || name === 'ci' || name === 'comment_italic' || name === 'cb' || name === 'comment_box') {
        if (isSectionName(value)) startSection(value);
        else push({ type: 'comment', text: value });
        continue;
      }
      if (START_ENV[name]) {
        startSection(value || START_ENV[name]);
        continue;
      }
      if (END_ENV.has(name)) continue;
      if (name === 'note' && value) {
        const cur = current as Section | null; // set inside startSection()
        if (cur) (cur.notes ??= []).push(value);
        continue;
      }
      continue; // unknown directive: ignore
    }
    const header = plainSectionHeader(line);
    if (header) {
      startSection(header);
      continue;
    }
    push(classifyLine(line));
  }
  // Trim trailing empty lines of each section.
  for (const s of sections) {
    while (s.lines.length && s.lines[s.lines.length - 1].type === 'empty') s.lines.pop();
    while (s.lines.length && s.lines[0].type === 'empty') s.lines.shift();
  }
  return { meta, sections: sections.filter((s) => s.lines.length || s.label) };
}

/**
 * Set (or with empty text, remove) the team note pinned to a section, stored as a
 * "{note: ...}" line right under the section's header so it syncs with the song.
 */
export function setSectionNote(content: string, sectionId: string, text: string): string {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const seen = new Map<string, number>();
  const out: string[] = [];
  let inTarget = false;
  let done = false;
  const note = text.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  for (const line of lines) {
    const t = line.trim();
    const d = DIRECTIVE_RE.exec(t);
    let header: string | null = null;
    if (d) {
      const name = d[1].toLowerCase();
      const value = (d[2] ?? '').trim();
      if (['c', 'comment', 'ci', 'comment_italic', 'cb', 'comment_box'].includes(name) && isSectionName(value)) header = value;
      else if (START_ENV[name]) header = value || START_ENV[name];
    } else header = plainSectionHeader(line);
    if (header !== null) {
      const norm = normalizeSectionLabel(header);
      const count = (seen.get(norm) ?? 0) + 1;
      seen.set(norm, count);
      inTarget = (count === 1 ? norm : `${norm}#${count}`) === sectionId;
      out.push(line);
      if (inTarget && note && !done) {
        out.push(`{note: ${note}}`);
        done = true;
      }
      continue;
    }
    if (inTarget && d && d[1].toLowerCase() === 'note') continue; // replaced above
    out.push(line);
  }
  return out.join('\n');
}

/** Plain lyrics of a section (no chords), used for search and lyric-only views. */
export function sectionLyrics(section: Section): string {
  return section.lines
    .filter((l) => l.type === 'lyrics')
    .map((l) => (l as { segments: Segment[] }).segments.map((s) => s.text).join('').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function allChords(content: string): string[] {
  return Array.from(content.matchAll(/\[([^\]]+)\]/g), (m) => m[1].trim());
}

/** Replace every [Chord] in a ChordPro text using a mapping function. */
export function mapChords(content: string, fn: (chord: string) => string): string {
  return content.replace(/\[([^\]]+)\]/g, (_, c: string) => `[${fn(c.trim())}]`);
}

/**
 * Collapse identical repeated section blocks into one and return the order they
 * appeared in (useful as a default arrangement). Blocks with the same label but
 * different text are renamed "Label b", "Label c" ...
 */
export function collapseRepeatedSections(content: string): { content: string; order: string[] } {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  type Block = { header: string | null; label: string | null; body: string[] };
  const blocks: Block[] = [{ header: null, label: null, body: [] }];
  for (const line of lines) {
    const d = DIRECTIVE_RE.exec(line.trim());
    const isHeader =
      d && ['c', 'comment', 'ci', 'cb'].includes(d[1].toLowerCase()) && isSectionName(d[2] ?? '');
    if (isHeader) blocks.push({ header: line, label: normalizeSectionLabel(d![2] ?? ''), body: [] });
    else blocks[blocks.length - 1].body.push(line);
  }
  const norm = (b: string[]) => b.join('\n').replace(/\s+/g, ' ').trim().toLowerCase();
  const kept: Block[] = [];
  const byLabel = new Map<string, { text: string; label: string }[]>();
  const order: string[] = [];
  const usedLabels = new Set(blocks.map((b) => b.label).filter((l): l is string => !!l));
  for (const b of blocks) {
    if (b.label === null) {
      kept.push(b);
      continue;
    }
    const text = norm(b.body);
    const variants = byLabel.get(b.label) ?? [];
    const found = variants.find((v) => v.text === text);
    if (found) {
      order.push(found.label);
      continue;
    }
    let label = b.label;
    if (variants.length > 0) {
      // "Chorus 3" -> "Chorus 3b"; "Chorus" -> "Chorus 2" (unless that name is already used).
      label = /\d$/.test(b.label)
        ? `${b.label}${String.fromCharCode(97 + variants.length)}`
        : `${b.label} ${variants.length + 1}`;
      while (usedLabels.has(label)) label += 'b';
    }
    usedLabels.add(label);
    variants.push({ text, label });
    byLabel.set(b.label, variants);
    order.push(label);
    kept.push({ header: `{c: ${label}}`, label, body: b.body });
  }
  const out = kept
    .flatMap((b) => (b.header ? [b.header, ...b.body] : b.body))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { content: out + '\n', order };
}

// ---------- Singer key profiles ----------
// Stored in the song as "{singer_key: Mika = E}" lines, so they sync with the song.

export interface SingerKey {
  singer: string;
  key: string;
}

const SINGER_KEY_RE = /^\{\s*singer_key\s*:\s*(.+?)\s*=\s*([A-G][#b]?m?)\s*\}\s*$/i;

export function getSingerKeys(content: string): SingerKey[] {
  const out: SingerKey[] = [];
  for (const line of content.split(/\r?\n/)) {
    const m = SINGER_KEY_RE.exec(line.trim());
    if (m) out.push({ singer: m[1].trim(), key: m[2] });
  }
  return out;
}

/** Add, change or (key null) remove one singer's key. Lines go at the top of the song. */
export function setSingerKey(content: string, singer: string, key: string | null): string {
  const name = singer.replace(/[{}=]/g, '').replace(/\s+/g, ' ').trim();
  if (!name) return content;
  const lines = content.split('\n');
  const same = (l: string) => {
    const m = SINGER_KEY_RE.exec(l.trim());
    return !!m && m[1].trim().toLowerCase() === name.toLowerCase();
  };
  const at = lines.findIndex(same);
  const kept = lines.filter((l) => !same(l));
  if (!key) return kept.join('\n');
  const line = `{singer_key: ${name} = ${key}}`;
  if (at >= 0) {
    kept.splice(at, 0, line);
    return kept.join('\n');
  }
  // After the title/meta lines and other singer keys.
  let i = 0;
  while (i < kept.length && /^\{\s*(title|t|subtitle|st|artist|key|tempo|time|capo|ccli|copyright|singer_key)\s*:/i.test(kept[i].trim())) i++;
  kept.splice(i, 0, line);
  return kept.join('\n');
}
