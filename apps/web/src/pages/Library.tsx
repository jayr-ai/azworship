import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { parseChordPro, sectionLyrics } from '@azworship/core';
import { db } from '../db';
import { newFolder, saveFolder } from '../repo';
import { useCanEdit } from '../hooks';
import { useLocal } from '../prefs';
import { rejoinLive, type LastLive } from './JoinLive';

type Sort = 'title' | 'artist' | 'recent' | 'key';

export function Library() {
  const canEdit = useCanEdit();
  const nav = useNavigate();
  const lastLive = useLocal<LastLive | null>('lastLive', null);
  const songs = useLiveQuery(() => db.songs.filter((s) => !s.deletedAt).toArray(), []) ?? [];
  const folders = useLiveQuery(() => db.folders.filter((f) => !f.deletedAt).sortBy('position'), []) ?? [];
  const items = useLiveQuery(() => db.setlistItems.filter((i) => !i.deletedAt).toArray(), []) ?? [];
  const setlists = useLiveQuery(() => db.setlists.filter((s) => !s.deletedAt).toArray(), []) ?? [];
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState<string>('all');
  const [tag, setTag] = useState('all');
  const [key, setKey] = useState('all');
  const [lang, setLang] = useState('all');
  const [sort, setSort] = useState<Sort>('title');
  const [stale, setStale] = useState(false);
  const [menu, setMenu] = useState(false);

  const lastUsed = useMemo(() => {
    const dateBySet = new Map(setlists.map((s) => [s.id, s.serviceDate ?? '']));
    const m = new Map<string, { last: string; count: number }>();
    for (const it of items) {
      if (!it.songId) continue;
      const d = dateBySet.get(it.setlistId) ?? '';
      const cur = m.get(it.songId) ?? { last: '', count: 0 };
      m.set(it.songId, { last: d > cur.last ? d : cur.last, count: cur.count + 1 });
    }
    return m;
  }, [items, setlists]);

  const searchIndex = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of songs) {
      const lyrics = parseChordPro(s.content).sections.map(sectionLyrics).join(' ');
      m.set(s.id, `${s.title} ${s.artist} ${s.tags.join(' ')} ${lyrics}`.toLowerCase());
    }
    return m;
  }, [songs]);

  const allTags = useMemo(() => Array.from(new Set(songs.flatMap((s) => s.tags))).sort(), [songs]);
  const allKeys = useMemo(() => Array.from(new Set(songs.map((s) => s.playKey ?? s.key))).sort(), [songs]);
  const allLangs = useMemo(() => Array.from(new Set(songs.map((s) => s.language).filter(Boolean) as string[])).sort(), [songs]);

  const eightWeeksAgo = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 56);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }, []);

  const filtered = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    let list = songs.filter((s) => {
      if (folder !== 'all' && !s.folderIds.includes(folder)) return false;
      if (tag !== 'all' && !s.tags.includes(tag)) return false;
      if (key !== 'all' && (s.playKey ?? s.key) !== key) return false;
      if (lang !== 'all' && s.language !== lang) return false;
      if (stale && (lastUsed.get(s.id)?.last ?? '') > eightWeeksAgo) return false;
      const idx = searchIndex.get(s.id) ?? '';
      return terms.every((t) => idx.includes(t));
    });
    list = list.slice().sort((a, b) => {
      if (sort === 'artist') return a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
      if (sort === 'recent') return b.updatedAt.localeCompare(a.updatedAt);
      if (sort === 'key') return (a.playKey ?? a.key).localeCompare(b.playKey ?? b.key) || a.title.localeCompare(b.title);
      return a.title.localeCompare(b.title);
    });
    return list;
  }, [songs, q, folder, tag, key, lang, stale, sort, searchIndex, lastUsed, eightWeeksAgo]);

  const addFolder = async () => {
    const name = prompt('Folder name');
    if (name?.trim()) await saveFolder(newFolder(name.trim(), folders.length));
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>Songs</h1>
        {lastLive ? (
          <button className="btn small primary" onClick={() => rejoinLive(lastLive)} title="Back into the last live session">⟲ Rejoin Live</button>
        ) : (
          <Link className="btn small" to="/join" title="Follow the Music Director's Mac">◉ Join Live</Link>
        )}
        {canEdit && (
          <div className="menu-wrap">
            <button className="btn primary round" onClick={() => setMenu((m) => !m)} aria-label="Add">＋</button>
            {menu && (
              <div className="menu" onClick={() => setMenu(false)}>
                <button onClick={() => nav('/song/new')}>Create new song</button>
                <button onClick={() => nav('/import?tab=paste')}>Paste chords and lyrics</button>
                <button onClick={() => nav('/import')}>Import files (SongbookPro, ChordPro, text)</button>
                <button onClick={addFolder}>New folder</button>
              </div>
            )}
          </div>
        )}
      </header>
      <input className="search" type="search" placeholder={`Search ${songs.length} songs, lyrics, tags…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="filters">
        <select value={folder} onChange={(e) => setFolder(e.target.value)}>
          <option value="all">All folders</option>
          {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        {allTags.length > 0 && (
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="all">All tags</option>
            {allTags.map((t) => <option key={t}>{t}</option>)}
          </select>
        )}
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          <option value="all">Any key</option>
          {allKeys.map((k) => <option key={k}>{k}</option>)}
        </select>
        {allLangs.length > 0 && (
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            <option value="all">Any language</option>
            {allLangs.map((l) => <option key={l}>{l}</option>)}
          </select>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="title">Sort: Title</option>
          <option value="artist">Sort: Artist</option>
          <option value="key">Sort: Key</option>
          <option value="recent">Sort: Recently edited</option>
        </select>
        <label className="check"><input type="checkbox" checked={stale} onChange={(e) => setStale(e.target.checked)} /> Not used in 8+ weeks</label>
      </div>
      {songs.length === 0 ? (
        <div className="empty">
          <p>No songs yet.</p>
          {canEdit ? (
            <p>
              <Link to="/import">Import your SongbookPro backup</Link>, <Link to="/import?tab=paste">paste a song</Link>, or{' '}
              <Link to="/song/new">create one</Link>.
            </p>
          ) : (
            <p>Tap Sync in Settings to download your team's songs.</p>
          )}
        </div>
      ) : (
        <ul className="list">
          {filtered.map((s) => {
            const used = lastUsed.get(s.id);
            return (
              <li key={s.id}>
                <Link to={`/song/${s.id}`} className="list-item">
                  <div className="li-main">
                    <div className="li-title">{s.title}</div>
                    <div className="li-sub">{s.artist}{used ? ` · used ${used.count}x` : ''}</div>
                  </div>
                  <div className="li-meta">
                    <span className="key-pill">{s.playKey ?? s.key}</span>
                    {s.bpm ? <span className="muted small">{s.bpm} bpm</span> : null}
                  </div>
                </Link>
              </li>
            );
          })}
          {filtered.length === 0 && <li className="muted pad">No songs match.</li>}
        </ul>
      )}
    </div>
  );
}
