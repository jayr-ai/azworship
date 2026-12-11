import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ALL_KEYS, ALL_MINOR_KEYS, blankSong, parseChordPro, smartPaste, type Arrangement, type Song,
} from '@azworship/core';
import { db } from '../db';
import { usePrefs } from '../prefs';
import { deleteArrangement, deleteSong, newArrangement, saveArrangement, saveSong } from '../repo';
import { fetchRemoteVersions, cloudEnabled } from '../cloud';
import { SongRenderer } from '../components/SongRenderer';
import { ArrangementEditor } from '../components/ArrangementEditor';
import { useCanEdit } from '../hooks';
import { SingerKeysEditor } from '../components/SingerKeys';

type Tab = 'chart' | 'details' | 'arrangements' | 'history';

const SECTION_BUTTONS = ['Intro', 'Verse 1', 'Verse 2', 'Pre-Chorus', 'Chorus', 'Bridge', 'Tag', 'Instrumental', 'Outro'];

export function SongEditPage() {
  const { id } = useParams();
  const isNew = !id;
  const existing = useLiveQuery(() => (id ? db.songs.get(id) : undefined), [id]);
  const [draft, setDraft] = useState<Song | null>(isNew ? blankSong({ dirty: 1 }) : null);
  useEffect(() => {
    if (existing && !draft) setDraft(existing);
  }, [existing, draft]);
  if (!draft) return <div className="page muted">Loading…</div>;
  return <Editor initial={draft} isNew={isNew} />;
}

function Editor({ initial, isNew }: { initial: Song; isNew: boolean }) {
  const nav = useNavigate();
  const prefs = usePrefs();
  const canEdit = useCanEdit();
  const [song, setSong] = useState<Song>(initial);
  const [tab, setTab] = useState<Tab>('chart');
  const [saved, setSaved] = useState(!isNew);
  const [preview, setPreview] = useState(true);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const sections = useMemo(() => parseChordPro(song.content).sections.filter((s) => s.label), [song.content]);
  const folders = useLiveQuery(() => db.folders.filter((f) => !f.deletedAt).sortBy('position'), []) ?? [];

  const set = <K extends keyof Song>(k: K, v: Song[K]) => {
    setSong((s) => ({ ...s, [k]: v }));
    setSaved(false);
  };

  const insert = (text: string) => {
    const el = textRef.current;
    if (!el) return set('content', song.content + text);
    const { selectionStart: a, selectionEnd: b } = el;
    const next = song.content.slice(0, a) + text + song.content.slice(b);
    set('content', next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = a + text.length;
    });
  };

  const insertSection = (label: string) => {
    const el = textRef.current;
    const pos = el?.selectionStart ?? song.content.length;
    const before = song.content.slice(0, pos);
    const prefix = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    insert(`${prefix}{c: ${label}}\n`);
  };

  const insertChord = () => {
    const c = prompt('Chord (e.g. G, Em7, D/F#)');
    if (c?.trim()) insert(`[${c.trim()}]`);
  };

  const cleanUpPaste = () => {
    const r = smartPaste(song.content);
    setSong((s) => ({
      ...s,
      content: r.content,
      title: s.title || r.meta.title || '',
      artist: s.artist || r.meta.artist || '',
      key: r.meta.key && !s.title ? r.meta.key : s.key,
    }));
    setSaved(false);
  };

  const save = async () => {
    if (!song.title.trim()) {
      alert('Please enter a title.');
      setTab('details');
      return;
    }
    const s = await saveSong(song);
    setSaved(true);
    if (isNew) nav(`/song/${s.id}/edit`, { replace: true });
  };

  const remove = async () => {
    if (!confirm(`Delete "${song.title}"? It can be restored from a backup.`)) return;
    await deleteSong(song.id);
    nav('/');
  };

  if (!canEdit) return <div className="page">Only the music director or editors can edit songs. <Link to={`/song/${song.id}`}>Back</Link></div>;

  return (
    <div className="page editor">
      <header className="page-head">
        <button className="btn ghost" onClick={() => nav(isNew ? '/' : `/song/${song.id}`)}>‹ {isNew ? 'Cancel' : 'Done'}</button>
        <h1 className="grow ellipsis">{song.title || 'New song'}</h1>
        <button className="btn primary" onClick={save} disabled={saved}>{saved ? 'Saved' : 'Save'}</button>
      </header>
      <nav className="tabs">
        {(['chart', 'details', 'arrangements', 'history'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)} disabled={isNew && (t === 'arrangements' || t === 'history')}>
            {t === 'chart' ? 'Chart' : t === 'details' ? 'Details' : t === 'arrangements' ? 'Arrangements' : 'History'}
          </button>
        ))}
      </nav>

      {tab === 'chart' && (
        <div className={`chart-edit ${preview ? 'with-preview' : ''}`}>
          <div className="chart-input">
            {isNew && !song.title && (
              <div className="row small-gap">
                <input className="grow" placeholder="Title" value={song.title} onChange={(e) => set('title', e.target.value)} />
                <select value={song.key} onChange={(e) => set('key', e.target.value)}>
                  {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
                </select>
              </div>
            )}
            <div className="toolbar">
              {SECTION_BUTTONS.map((s) => <button key={s} className="chip" onClick={() => insertSection(s)}>{s}</button>)}
              <button className="chip" onClick={insertChord}>[Chord]</button>
              <button className="chip" onClick={cleanUpPaste} title="Convert chords-over-lyrics text to ChordPro">Fix pasted text</button>
              <button className="chip" onClick={() => setPreview((p) => !p)}>{preview ? 'Hide preview' : 'Show preview'}</button>
            </div>
            <textarea
              ref={textRef}
              className="chordpro mono"
              value={song.content}
              spellCheck={false}
              onChange={(e) => set('content', e.target.value)}
              placeholder={'{c: Verse 1}\nAmazing [D]grace, how [G]sweet the [D]sound\n\n{c: Chorus}\n[G]My chains are [D]gone'}
            />
            <p className="muted small">
              Put chords in brackets before the syllable: <code>[G]Amazing</code>. Start sections with <code>{'{c: Chorus}'}</code>.
              Pasted chords-above-lyrics text? Tap "Fix pasted text".
            </p>
          </div>
          {preview && (
            <div className="chart-preview">
              <SongRenderer song={song} playKey={song.playKey} capo={0} sequence={null} prefs={{ ...prefs, chordMode: 'normal' }} />
            </div>
          )}
        </div>
      )}

      {tab === 'details' && (
        <div className="form">
          <label>Title<input value={song.title} onChange={(e) => set('title', e.target.value)} /></label>
          <label>Artist<input value={song.artist} onChange={(e) => set('artist', e.target.value)} /></label>
          <div className="row">
            <label>Written key
              <select value={song.key} onChange={(e) => set('key', e.target.value)}>
                {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label>Default play key
              <select value={song.playKey ?? ''} onChange={(e) => set('playKey', e.target.value || null)}>
                <option value="">Same as written</option>
                {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label>Capo<input type="number" min={0} max={11} value={song.capo} onChange={(e) => set('capo', Number(e.target.value) || 0)} /></label>
          </div>
          <SingerKeysEditor content={song.content} onChange={(c) => set('content', c)} />
          <div className="row">
            <label>BPM<input type="number" min={0} max={300} value={song.bpm ?? ''} onChange={(e) => set('bpm', e.target.value ? Number(e.target.value) : null)} /></label>
            <label>Time signature
              <select value={song.timeSignature ?? ''} onChange={(e) => set('timeSignature', e.target.value || null)}>
                <option value="">—</option>
                {['2/4', '3/4', '4/4', '5/4', '6/8', '7/8', '12/8'].map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label>Language
              <select value={song.language ?? ''} onChange={(e) => set('language', e.target.value || null)}>
                <option value="">—</option>
                <option>English</option>
                <option>Tagalog</option>
                <option>Taglish</option>
                <option>Other</option>
              </select>
            </label>
          </div>
          <label>Tags (comma separated)
            <input value={song.tags.join(', ')} onChange={(e) => set('tags', e.target.value.split(',').map((t) => t.trim()).filter(Boolean))} placeholder="praise, fast, communion" />
          </label>
          <div className="field">
            <span>Folders</span>
            <div className="chips">
              {folders.map((f) => (
                <label key={f.id} className={`chip ${song.folderIds.includes(f.id) ? 'on' : ''}`}>
                  <input
                    type="checkbox"
                    hidden
                    checked={song.folderIds.includes(f.id)}
                    onChange={(e) => set('folderIds', e.target.checked ? [...song.folderIds, f.id] : song.folderIds.filter((x) => x !== f.id))}
                  />
                  {f.name}
                </label>
              ))}
              {folders.length === 0 && <span className="muted small">No folders yet (create them from the Songs + menu).</span>}
            </div>
          </div>
          <label>Reference link (YouTube etc.)<input value={song.referenceUrl ?? ''} onChange={(e) => set('referenceUrl', e.target.value || null)} /></label>
          <div className="row">
            <label>CCLI song #<input value={song.ccli ?? ''} onChange={(e) => set('ccli', e.target.value || null)} /></label>
            <label className="grow">Copyright<input value={song.copyright ?? ''} onChange={(e) => set('copyright', e.target.value || null)} /></label>
          </div>
          <label>Notes for the team<textarea rows={3} value={song.notes ?? ''} onChange={(e) => set('notes', e.target.value || null)} /></label>
          {!isNew && <button className="btn danger" onClick={remove}>Delete song</button>}
        </div>
      )}

      {tab === 'arrangements' && <ArrangementsTab song={song} sections={sections} />}
      {tab === 'history' && <HistoryTab song={song} onRestore={(content) => { set('content', content); setTab('chart'); }} />}
    </div>
  );
}

function ArrangementsTab({ song, sections }: { song: Song; sections: ReturnType<typeof parseChordPro>['sections'] }) {
  const arrangements = useLiveQuery(() => db.arrangements.where('songId').equals(song.id).filter((a) => !a.deletedAt).toArray(), [song.id]) ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const current = arrangements.find((a) => a.id === selected) ?? arrangements[0] ?? null;

  const add = async () => {
    const a = newArrangement(song.id, arrangements.length ? `Arrangement ${arrangements.length + 1}` : 'Sunday');
    a.isDefault = arrangements.length === 0;
    await saveArrangement(a);
    setSelected(a.id);
  };
  const update = (a: Arrangement, patch: Partial<Arrangement>) => saveArrangement({ ...a, ...patch });

  if (!sections.length) return <p className="pad muted">Add sections to the chart first (Verse, Chorus, Bridge…), then build arrangements here.</p>;

  return (
    <div className="arrangements">
      <div className="row wrap">
        {arrangements.map((a) => (
          <button key={a.id} className={`chip ${current?.id === a.id ? 'on' : ''}`} onClick={() => setSelected(a.id)}>
            {a.name}{a.isDefault ? ' ★' : ''}
          </button>
        ))}
        <button className="chip add" onClick={add}>＋ New arrangement</button>
      </div>
      {current && (
        <div className="card">
          <div className="row">
            <input className="grow" value={current.name} onChange={(e) => update(current, { name: e.target.value })} />
            <label className="check"><input type="checkbox" checked={current.isDefault} onChange={(e) => update(current, { isDefault: e.target.checked })} /> Default</label>
            <button className="btn danger ghost" onClick={() => { if (confirm('Delete this arrangement?')) void deleteArrangement(current.id); }}>Delete</button>
          </div>
          <ArrangementEditor sections={sections} value={current.sequence} onChange={(sequence) => update(current, { sequence })} />
        </div>
      )}
      <p className="muted small">Arrangements are saved instantly. The default one is used when the song opens; setlists can pick a different one.</p>
    </div>
  );
}

function HistoryTab({ song, onRestore }: { song: Song; onRestore: (content: string) => void }) {
  const local = useLiveQuery(() => db.songVersions.where('songId').equals(song.id).reverse().sortBy('createdAt'), [song.id]) ?? [];
  const [remote, setRemote] = useState<Record<string, unknown>[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (cloudEnabled) fetchRemoteVersions(song.id).then(setRemote).catch((e) => setErr(e.message));
  }, [song.id]);
  const all = [
    ...local.map((v) => ({ id: v.id, content: v.content, by: v.editedBy, at: v.createdAt, pending: true })),
    ...remote.map((v) => ({ id: String(v.id), content: String(v.content), by: (v.editedBy as string) ?? null, at: String(v.createdAt), pending: false })),
  ]
    .filter((v, i, arr) => arr.findIndex((x) => x.id === v.id) === i)
    .sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="history">
      {err && <p className="error small">{err}</p>}
      {all.length === 0 && <p className="muted pad">No saved versions yet.</p>}
      <ul className="list">
        {all.map((v) => (
          <li key={v.id} className="list-item static">
            <div className="li-main">
              <div className="li-title">{new Date(v.at).toLocaleString()}</div>
              <div className="li-sub">{v.by ?? 'Unknown'}{v.pending ? ' · not uploaded yet' : ''} · {v.content.length} chars</div>
            </div>
            <button className="btn small" onClick={() => { if (confirm('Load this version into the editor? Press Save to keep it.')) onRestore(v.content); }}>Restore</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
