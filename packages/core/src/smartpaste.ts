// Convert "chords over lyrics" text (from anywhere) to ChordPro.
import { isChord } from './music';
import { isSectionName, normalizeSectionLabel } from './chordpro';

const FILLER_RE = /^(\||\|\||-+|x\d+|\(x?\d+x?\)|\d+x|N\.?C\.?|\/|%|\.+|:\|\|?|\|\|?:)$/i;

/** A line made only of chord symbols (and bar lines / repeat marks). */
export function isChordOnlyLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  let chords = 0;
  for (const raw of tokens) {
    const t = raw.replace(/^[(|]+|[)|]+$/g, '');
    if (!t || FILLER_RE.test(raw) || FILLER_RE.test(t)) continue;
    if (isChord(t)) chords++;
    else return false;
  }
  return chords > 0;
}

export interface HeaderMeta {
  title?: string;
  artist?: string;
  key?: string;
  capo?: string;
  tempo?: string;
  time?: string;
  album?: string;
}

const HEADER_RE = /^\s*(title|artist|album|key|capo|tempo|bpm|time|time signature|author)\s*:\s*(.*)$/i;

/**
 * Remove a plain-text metadata header ("Title: ...", "Artist: ...", "Key: A", stray years)
 * from the top of a song, before the first section/chord.
 */
export function stripHeaderBlock(content: string): { content: string; meta: HeaderMeta } {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const meta: HeaderMeta = {};
  let i = 0;
  let sawHeader = false;
  for (; i < lines.length; i++) {
    const l = lines[i];
    const m = HEADER_RE.exec(l);
    if (m) {
      sawHeader = true;
      const k = m[1].toLowerCase();
      const v = m[2].trim();
      if (k === 'title') meta.title = v;
      else if (k === 'artist' || k === 'author') meta.artist = v;
      else if (k === 'album') meta.album = v;
      else if (k === 'key') meta.key = v;
      else if (k === 'capo') meta.capo = v;
      else if (k === 'tempo' || k === 'bpm') meta.tempo = v;
      else meta.time = v;
      continue;
    }
    if (!l.trim()) continue;
    if (sawHeader && /^\s*(\d{4}|\(\d{4}\))\s*$/.test(l)) continue;
    break;
  }
  if (!sawHeader) return { content, meta };
  return { content: lines.slice(i).join('\n'), meta };
}

/** Merge a chord line onto a lyric line by column position. */
export function mergeChordsIntoLyric(chordLine: string, lyric: string): string {
  const positions: { col: number; chord: string }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(chordLine))) positions.push({ col: m.index, chord: m[0] });
  let out = lyric;
  // Insert from right to left so earlier columns stay valid.
  for (let i = positions.length - 1; i >= 0; i--) {
    const { col, chord } = positions[i];
    if (out.length < col) out = out + ' '.repeat(col - out.length);
    out = out.slice(0, col) + `[${chord}]` + out.slice(col);
  }
  return out.replace(/\s+$/, '');
}

function chordOnlyToChordPro(line: string): string {
  return line.replace(/\S+/g, (tok) => {
    const t = tok.replace(/^[(|]+|[)|]+$/g, '');
    return isChord(t) ? tok.replace(t, `[${t}]`) : tok;
  }).replace(/\s+$/, '');
}

function sectionHeader(line: string): string | null {
  const t = line.trim();
  const bracket = /^[[(]([^\])]+)[\])]:?$/.exec(t);
  const inner = bracket ? bracket[1] : t;
  if (isSectionName(inner)) return normalizeSectionLabel(inner);
  return null;
}

export function looksLikeChordPro(text: string): boolean {
  const inline = (text.match(/\[[A-G][^\]\s]{0,8}\]/g) ?? []).length;
  return inline >= 2 || /\{\s*(title|t|c|comment|soc|start_of_chorus)\s*[:}]/i.test(text);
}

export interface SmartPasteResult {
  content: string;
  meta: HeaderMeta;
  stats: { chordLines: number; lyricLines: number; sections: number };
}

export function smartPaste(text: string): SmartPasteResult {
  const stripped = stripHeaderBlock(text);
  const meta = stripped.meta;
  if (looksLikeChordPro(stripped.content)) {
    return { content: stripped.content.trim() + '\n', meta, stats: { chordLines: 0, lyricLines: 0, sections: 0 } };
  }
  const lines = stripped.content.replace(/\t/g, '    ').split('\n').map((l) => l.replace(/\s+$/, ''));
  const out: string[] = [];
  const stats = { chordLines: 0, lyricLines: 0, sections: 0 };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const header = sectionHeader(line);
    if (header) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(`{c: ${header}}`);
      stats.sections++;
      continue;
    }
    if (isChordOnlyLine(line)) {
      stats.chordLines++;
      const next = lines[i + 1];
      if (next !== undefined && next.trim() && !isChordOnlyLine(next) && !sectionHeader(next)) {
        out.push(mergeChordsIntoLyric(line, next));
        stats.lyricLines++;
        i++;
      } else {
        out.push(chordOnlyToChordPro(line));
      }
      continue;
    }
    if (line.trim()) stats.lyricLines++;
    out.push(line);
  }
  const content = out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return { content, meta, stats };
}
