// Song details from a spreadsheet (CSV): update BPM, keys, CCLI, links... for many songs at once.
// "Download CSV" gives the current list to edit in Google Sheets or Excel and bring back.
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { blankSong, csvCell, keyName, mapCsvColumns, parseCsv, parseKey, type Song, type SongField } from '@azworship/core';
import { db } from '../db';
import { createSong, saveSong } from '../repo';

export const CSV_HANDOFF = 'az-csv-handoff';
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const FIELD_LABEL: Record<SongField, string> = {
  title: 'Title', artist: 'Artist', key: 'Key', bpm: 'BPM', timeSignature: 'Time', capo: 'Capo', ccli: 'CCLI #',
  copyright: 'Copyright', tags: 'Tags', referenceUrl: 'Link', language: 'Language',
};
const EXPORT_FIELDS: SongField[] = ['title', 'artist', 'key', 'bpm', 'timeSignature', 'capo', 'ccli', 'copyright', 'tags', 'referenceUrl', 'language'];

function fieldValue(s: Song, f: SongField): string {
  const v = s[f as keyof Song];
  if (Array.isArray(v)) return v.join(', ');
  return v == null ? '' : String(v);
}

/** Turn a CSV cell into the song's value; undefined = leave unchanged (empty or invalid). */
function cellToValue(f: SongField, v: string): unknown {
  if (!v) return undefined;
  if (f === 'bpm' || f === 'capo') {
    const n = Math.round(Number(v.replace(/[^\d.]/g, '')));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  if (f === 'key') {
    const k = parseKey(v);
    return k ? keyName(k) : undefined;
  }
  if (f === 'tags') return v.split(/[,;]/).map((t) => t.trim()).filter(Boolean);
  return v;
}

interface Change {
  song: Song | null;
  row: Partial<Song>;
  diffs: { field: SongField; from: string; to: string }[];
}

export function CsvImport() {
  const songs = useLiveQuery(() => db.songs.filter((s) => !s.deletedAt).toArray(), []) ?? [];
  const [text, setText] = useState(() => {
    const t = sessionStorage.getItem(CSV_HANDOFF) ?? '';
    sessionStorage.removeItem(CSV_HANDOFF);
    return t;
  });
  const [createMissing, setCreateMissing] = useState(false);
  const [msg, setMsg] = useState('');

  type Plan = { error: string } | { cols: (SongField | null)[]; rows: number; changes: Change[]; unknown: string[] };
  const plan = useMemo((): Plan | null => {
    if (!text.trim()) return null;
    const rows = parseCsv(text);
    if (rows.length < 2) return { error: 'The file needs a header row and at least one song.' } ;
    const cols = mapCsvColumns(rows[0]);
    if (!cols.includes('title')) return { error: 'No "Title" column found. The first row must name the columns (Title, Artist, Key, BPM, ...).' } ;
    const byTitle = new Map<string, Song[]>();
    for (const s of songs) byTitle.set(norm(s.title), [...(byTitle.get(norm(s.title)) ?? []), s]);
    const changes: Change[] = [];
    for (const r of rows.slice(1)) {
      const row: Partial<Song> = {};
      cols.forEach((f, i) => {
        if (!f) return;
        const v = cellToValue(f, r[i] ?? '');
        if (v !== undefined) (row as Record<string, unknown>)[f] = v;
      });
      if (!row.title) continue;
      const same = byTitle.get(norm(row.title)) ?? [];
      const song = same.length > 1 && row.artist ? same.find((s) => norm(s.artist) === norm(row.artist!)) ?? same[0] : same[0] ?? null;
      const diffs = (Object.keys(row) as SongField[])
        .filter((f) => f !== 'title' || !song)
        .map((f) => ({ field: f, from: song ? fieldValue(song, f) : '', to: Array.isArray(row[f as keyof Song]) ? (row[f as keyof Song] as string[]).join(', ') : String(row[f as keyof Song]) }))
        .filter((d) => d.from !== d.to);
      changes.push({ song, row, diffs });
    }
    return { cols, rows: rows.length - 1, changes, unknown: rows[0].filter((_, i) => !cols[i]) };
  }, [text, songs]);

  const updates = plan && 'changes' in plan ? plan.changes.filter((c) => c.song && c.diffs.length) : [];
  const missing = plan && 'changes' in plan ? plan.changes.filter((c) => !c.song) : [];
  const same = plan && 'changes' in plan ? plan.changes.filter((c) => c.song && !c.diffs.length).length : 0;

  const apply = async () => {
    for (const c of updates) await saveSong({ ...c.song!, ...c.row, title: c.song!.title }, { version: false });
    let made = 0;
    if (createMissing) {
      for (const c of missing) {
        await createSong(blankSong({ ...c.row, key: c.row.key ?? 'C', content: '' }));
        made++;
      }
    }
    setMsg(`Updated ${updates.length} song${updates.length === 1 ? '' : 's'}${made ? ` and added ${made} new` : ''}.`);
    setText('');
  };

  const download = () => {
    const lines = [EXPORT_FIELDS.map((f) => FIELD_LABEL[f]).join(',')];
    for (const s of songs.slice().sort((a, b) => a.title.localeCompare(b.title))) lines.push(EXPORT_FIELDS.map((f) => csvCell(fieldValue(s, f))).join(','));
    const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'azworship-songs.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="csv-import">
      <p className="muted small">
        Fill in BPM, keys, CCLI numbers, links and tags for many songs at once. Tap <strong>Download CSV</strong>, edit it in Google Sheets or Excel,
        then bring it back here. Songs are matched by title; empty cells are left as they are. Lyrics are never changed.
      </p>
      <div className="row wrap">
        <button className="btn" onClick={download} disabled={!songs.length}>⬇ Download CSV ({songs.length} songs)</button>
        <label className="btn">
          ⬆ Choose a CSV file
          <input type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setMsg(''); setText(await f.text()); } }} />
        </label>
      </div>
      {msg && <div className="card ok"><p>{msg}</p></div>}
      {plan && 'error' in plan && <p className="error">{plan.error}</p>}
      {plan && 'changes' in plan && (
        <div className="card">
          <p>
            <strong>{plan.rows}</strong> rows · <strong>{updates.length}</strong> songs to update · {same} already up to date · <strong>{missing.length}</strong> not in your library
          </p>
          <p className="small muted">Columns used: {plan.cols.filter(Boolean).map((f) => FIELD_LABEL[f!]).join(', ')}{plan.unknown.length ? ` · ignored: ${plan.unknown.join(', ')}` : ''}</p>
          {updates.length > 0 && (
            <details open>
              <summary>Changes</summary>
              <ul className="small csv-changes">
                {updates.slice(0, 200).map((c, i) => (
                  <li key={i}><strong>{c.song!.title}</strong>: {c.diffs.map((d) => `${FIELD_LABEL[d.field]} ${d.from || '(empty)'} → ${d.to}`).join(' · ')}</li>
                ))}
              </ul>
            </details>
          )}
          {missing.length > 0 && (
            <>
              <details>
                <summary>Not found ({missing.length})</summary>
                <ul className="small">{missing.map((c, i) => <li key={i}>{c.row.title}{c.row.artist ? ` · ${c.row.artist}` : ''}</li>)}</ul>
              </details>
              <label className="check"><input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} /> Add these as new songs (details only, no lyrics yet)</label>
            </>
          )}
          <div className="row">
            <button className="btn primary" disabled={!updates.length && !(createMissing && missing.length)} onClick={() => void apply()}>Apply</button>
            <button className="btn ghost" onClick={() => setText('')}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
