// Print / Save as PDF: one song or a whole setlist, as chord chart, lyrics only or numbers.
// Uses the browser's own print dialog ("Save as PDF"), so it works offline and costs nothing.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ArrangementItem, Song } from '@azworship/core';
import { db } from '../db';
import { usePrefs, type Prefs } from '../prefs';
import { SongRenderer } from '../components/SongRenderer';
import { formatServiceDate } from '../repo';

type Mode = 'normal' | 'hidden' | 'nashville';
interface Page {
  song: Song | null;
  text?: string;
  key: string | null;
  sequence: ArrangementItem[] | null;
  orderName?: string;
  note?: string | null;
}

async function sequenceFor(songId: string, arrangementId: string | null, inline: ArrangementItem[] | null) {
  if (arrangementId) {
    const a = await db.arrangements.get(arrangementId);
    if (a && !a.deletedAt) return { sequence: a.sequence, name: a.name };
  }
  if (inline?.length) return { sequence: inline, name: 'Setlist order' };
  const def = (await db.arrangements.where('songId').equals(songId).toArray()).find((a) => a.isDefault && !a.deletedAt);
  return def ? { sequence: def.sequence, name: def.name } : { sequence: null, name: undefined };
}

export function PrintPage() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const prefs = usePrefs();
  const songId = params.get('song');
  const setId = params.get('set');
  const [mode, setMode] = useState<Mode>(prefs.chordMode === 'hidden' ? 'hidden' : prefs.chordMode === 'nashville' ? 'nashville' : 'normal');
  const [cols, setCols] = useState(false);
  const [size, setSize] = useState(13);
  const [cover, setCover] = useState(true);

  const data = useLiveQuery(async () => {
    if (songId) {
      const song = await db.songs.get(songId);
      if (!song) return null;
      const { sequence, name } = await sequenceFor(song.id, null, null);
      return { title: song.title, date: null as string | null, notes: null as string | null, pages: [{ song, key: params.get('key') || song.playKey || song.key, sequence, orderName: name }] as Page[] };
    }
    if (setId) {
      const set = await db.setlists.get(setId);
      if (!set) return null;
      const items = (await db.setlistItems.where('setlistId').equals(setId).filter((i) => !i.deletedAt).sortBy('position'));
      const pages: Page[] = [];
      for (const it of items) {
        const song = it.songId ? await db.songs.get(it.songId) : null;
        if (!song || song.deletedAt) {
          pages.push({ song: null, text: it.text ?? '', key: null, sequence: null, note: it.notes });
          continue;
        }
        const { sequence, name } = await sequenceFor(song.id, it.arrangementId, it.sequence);
        pages.push({ song, key: it.keyOverride ?? song.playKey ?? song.key, sequence, orderName: name, note: it.notes });
      }
      return { title: set.name, date: set.serviceDate, notes: set.notes, pages };
    }
    return null;
  }, [songId, setId]);

  useEffect(() => {
    if (data) document.title = data.title;
    return () => {
      document.title = 'AZWorship';
    };
  }, [data]);

  if (data === undefined) return <div className="page muted">Loading…</div>;
  if (!data) return <div className="page">Nothing to print.</div>;

  const printPrefs: Prefs = { ...prefs, chordMode: mode, lyricSize: size, chordSize: size - 1, twoColumns: cols, arrangementDisplay: 'follow', expandRepeats: false };
  const songs = data.pages.filter((p) => p.song);

  return (
    <div className="print-page">
      <div className="print-bar no-print">
        <button className="btn ghost" onClick={() => nav(-1)}>‹ Back</button>
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          <option value="normal">Chord chart</option>
          <option value="hidden">Lyrics only</option>
          <option value="nashville">Numbers (Nashville)</option>
        </select>
        <label className="check"><input type="checkbox" checked={cols} onChange={(e) => setCols(e.target.checked)} /> 2 columns</label>
        <span>Text</span>
        <button className="btn small" onClick={() => setSize((s) => Math.max(9, s - 1))}>A−</button>
        <button className="btn small" onClick={() => setSize((s) => Math.min(22, s + 1))}>A+</button>
        {setId && <label className="check"><input type="checkbox" checked={cover} onChange={(e) => setCover(e.target.checked)} /> Cover page</label>}
        <button className="btn primary" onClick={() => window.print()}>🖨 Print / Save PDF</button>
        <span className="muted small">In the print window choose “Save as PDF” to make a file.</span>
      </div>

      {setId && cover && (
        <section className="print-sheet print-cover">
          <h1>{data.title}</h1>
          {data.date && <p className="print-date">{formatServiceDate(data.date)}</p>}
          {data.notes && <p className="print-notes">{data.notes}</p>}
          <ol>
            {data.pages.map((p, i) => (
              <li key={i}>
                {p.song ? <><strong>{p.song.title}</strong> <span>· {p.key}{p.song.bpm ? ` · ${p.song.bpm} BPM` : ''}{p.orderName ? ` · ${p.orderName}` : ''}</span></> : <em>{p.text}</em>}
                {p.note && <div className="print-item-note">{p.note}</div>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {songs.map((p, i) => (
        <section key={i} className="print-sheet">
          <header className="print-head">
            <h2>{p.song!.title}</h2>
            <div className="print-meta">
              {p.song!.artist && <span>{p.song!.artist}</span>}
              {mode !== 'hidden' && <span>Key {p.key}</span>}
              {p.song!.bpm ? <span>{p.song!.bpm} BPM</span> : null}
              {p.song!.timeSignature ? <span>{p.song!.timeSignature}</span> : null}
              {p.orderName && <span>Order: {p.orderName}</span>}
            </div>
            {p.note && <div className="print-item-note">{p.note}</div>}
          </header>
          <SongRenderer song={p.song!} playKey={p.key} capo={0} sequence={p.sequence} prefs={printPrefs} />
          {(p.song!.copyright || p.song!.ccli) && (
            <footer className="print-foot">{p.song!.copyright}{p.song!.ccli ? ` · CCLI Song #${p.song!.ccli}` : ''}</footer>
          )}
        </section>
      ))}
    </div>
  );
}
