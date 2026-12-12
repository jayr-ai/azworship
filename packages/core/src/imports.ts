// Readers for other apps' formats: OnSong text files and CSV song lists.

export interface OnSongHeader {
  title?: string;
  artist?: string;
  key?: string;
  tempo?: string;
  time?: string;
  capo?: string;
  ccli?: string;
  copyright?: string;
  /** OnSong "Flow:" line, e.g. "V1 C V2 C B C" (the song order). */
  flow?: string;
}

const ONSONG_META_RE =
  /^\s*(title|artist|author|key|tempo|bpm|time|time signature|capo|ccli|copyright|flow|keywords|book|number|duration|album|year|order)\s*:\s*(.*)$/i;
const SECTION_LIKE_RE = /^\s*\[?(intro|verse|pre[- ]?chorus|chorus|bridge|tag|outro|ending|instrumental|interlude|vamp|refrain)\b.*[:\]]?\s*$/i;

/**
 * OnSong files start with the title and artist as plain lines (no labels), then
 * "Key: G", "Tempo: 72", "Flow: ..." lines, then the chart. Returns null if the text
 * does not look like that, so other readers can try.
 */
export function parseOnSong(text: string): { header: OnSongHeader; body: string } | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const header: OnSongHeader = {};
  const plain: string[] = [];
  let labelled = 0;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) break;
    if (/^\s*\{/.test(l) || SECTION_LIKE_RE.test(l) || /\[[^\]]+\]/.test(l)) break; // ChordPro, a section or the chart
    const m = ONSONG_META_RE.exec(l);
    if (m) {
      labelled++;
      const k = m[1].toLowerCase();
      const v = m[2].trim();
      if (!v) continue;
      if (k === 'title') header.title = v;
      else if (k === 'artist' || k === 'author') header.artist = v;
      else if (k === 'key') header.key = v;
      else if (k === 'tempo' || k === 'bpm') header.tempo = v.replace(/[^\d.]/g, '');
      else if (k === 'time' || k === 'time signature') header.time = v;
      else if (k === 'capo') header.capo = v;
      else if (k === 'ccli') header.ccli = v;
      else if (k === 'copyright') header.copyright = v;
      else if (k === 'flow' || k === 'order') header.flow = v;
      continue;
    }
    if (labelled) break; // plain lines come before the labelled ones
    plain.push(l.trim());
    if (plain.length > 2) return null;
  }
  if (!labelled && plain.length === 0) return null;
  // Plain first lines without any "Key:"-style labels are probably just lyrics.
  if (!labelled) return null;
  if (plain[0] && !header.title) header.title = plain[0];
  if (plain[1] && !header.artist) header.artist = plain[1];
  return { header, body: lines.slice(i).join('\n').replace(/^\n+/, '') };
}

// ---------- CSV ----------

/** RFC 4180 CSV (quotes, doubled quotes, newlines inside quotes). Also accepts ; or tab separated. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split('\n')[0] ?? '';
  const sep = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}

export type SongField = 'title' | 'artist' | 'key' | 'bpm' | 'timeSignature' | 'capo' | 'ccli' | 'copyright' | 'tags' | 'referenceUrl' | 'language';

const COLUMN_ALIASES: Record<SongField, string[]> = {
  title: ['title', 'song', 'song title', 'name'],
  artist: ['artist', 'author', 'authors', 'writer', 'writers', 'band'],
  key: ['key', 'song key', 'original key'],
  bpm: ['bpm', 'tempo'],
  timeSignature: ['time', 'time signature', 'meter', 'timesig'],
  capo: ['capo'],
  ccli: ['ccli', 'ccli #', 'ccli number', 'ccli song #', 'ccli song number'],
  copyright: ['copyright'],
  tags: ['tags', 'themes', 'theme', 'keywords', 'category'],
  referenceUrl: ['link', 'youtube', 'reference', 'reference link', 'url', 'video'],
  language: ['language', 'lang'],
};

/** Which song field each CSV column is (null = not used). */
export function mapCsvColumns(headerRow: string[]): (SongField | null)[] {
  return headerRow.map((h) => {
    const n = h.toLowerCase().replace(/[_.]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const [field, names] of Object.entries(COLUMN_ALIASES) as [SongField, string[]][]) if (names.includes(n)) return field;
    return null;
  });
}

export function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
