import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ALL_KEYS, ALL_MINOR_KEYS, blankSong, keyName, parseChordPro, parseKey, parseSbpBackup, smartPaste, stripHeaderBlock,
} from '@azworship/core';
import { applySbpImport, createSong, importBackup, planSbpImport, type ConflictChoice, type ImportPlan } from '../repo';
import { useCanEdit } from '../hooks';
import { SongRenderer } from '../components/SongRenderer';
import { usePrefs } from '../prefs';

export function ImportPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'paste' ? 'paste' : 'files';
  const canEdit = useCanEdit();
  if (!canEdit) return <div className="page">Only the music director or editors can import songs.</div>;
  return (
    <div className="page">
      <header className="page-head"><h1>Add songs</h1></header>
      <nav className="tabs">
        <button className={tab === 'files' ? 'on' : ''} onClick={() => setParams({})}>Import files</button>
        <button className={tab === 'paste' ? 'on' : ''} onClick={() => setParams({ tab: 'paste' })}>Paste</button>
      </nav>
      {tab === 'files' ? <FileImport /> : <PasteImport />}
    </div>
  );
}

function FileImport() {
  const nav = useNavigate();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [choice, setChoice] = useState<ConflictChoice>('skip');
  const [msg, setMsg] = useState<string>('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setErr('');
    setMsg('');
    setPlan(null);
    setBusy(true);
    try {
      let made = 0;
      for (const f of Array.from(files)) {
        const name = f.name.toLowerCase();
        if (name.endsWith('.sbpbackup') || name.endsWith('.sbp')) {
          const result = parseSbpBackup(new Uint8Array(await f.arrayBuffer()));
          setPlan(await planSbpImport(result));
        } else if (name.endsWith('.json')) {
          const n = await importBackup(await f.text());
          setMsg(`Restored ${n} songs from AZWorship backup.`);
        } else if (/\.(cho|chordpro|chopro|pro|crd|txt|onsong)$/.test(name)) {
          await importTextSong(await f.text(), f.name);
          made++;
        } else {
          setErr(`Unsupported file: ${f.name}`);
        }
      }
      if (made) setMsg(`Imported ${made} song${made > 1 ? 's' : ''}.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await applySbpImport(plan, choice);
      setMsg(`Imported ${r.songs} songs, ${r.sets} setlists and ${r.folders} new folders from SongbookPro.`);
      setPlan(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const r = plan?.result;
  return (
    <div className="import">
      <label className="drop">
        <input type="file" multiple accept=".sbpbackup,.sbp,.cho,.chordpro,.chopro,.pro,.crd,.txt,.onsong,.json" onChange={(e) => onFiles(e.target.files)} hidden />
        <strong>Choose files</strong>
        <span className="muted small">SongbookPro backup (.sbpbackup), ChordPro (.cho, .chordpro, .pro), plain text with chords, or an AZWorship backup (.json)</span>
      </label>
      {busy && <p className="muted">Working…</p>}
      {err && <p className="error">{err}</p>}
      {msg && (
        <div className="card ok">
          <p>{msg}</p>
          <button className="btn primary" onClick={() => nav('/')}>Go to songs</button>
        </div>
      )}
      {r && plan && (
        <div className="card">
          <h3>SongbookPro backup preview</h3>
          <p>
            <strong>{r.songs.length}</strong> songs · <strong>{r.setlists.length}</strong> setlists · <strong>{r.folders.length}</strong> folders
            {r.arrangements.length ? <> · <strong>{r.arrangements.length}</strong> arrangements from repeated sections</> : null}
          </p>
          <p className="small muted">
            Checksum: {r.hashOk === null ? 'not present' : r.hashOk ? 'OK' : 'MISMATCH'} · format {r.version}
            {r.skipped.deletedSongs ? ` · ${r.skipped.deletedSongs} deleted songs skipped` : ''}
          </p>
          <details>
            <summary>Songs</summary>
            <ul className="small">
              {r.songs.map((s) => (
                <li key={s.id}>{s.title} <span className="muted">· {s.artist} · key {s.key}{s.playKey ? ` → ${s.playKey}` : ''}{s.bpm ? ` · ${s.bpm} bpm` : ''}</span></li>
              ))}
            </ul>
          </details>
          {plan.conflicts.length > 0 && (
            <div className="conflicts">
              <p><strong>{plan.conflicts.length}</strong> songs already exist: {plan.conflicts.map((c) => c.incoming.title).join(', ')}</p>
              <div className="row wrap">
                {(['skip', 'overwrite', 'both'] as ConflictChoice[]).map((c) => (
                  <label key={c} className="check">
                    <input type="radio" name="conflict" checked={choice === c} onChange={() => setChoice(c)} />
                    {c === 'skip' ? 'Skip them' : c === 'overwrite' ? 'Overwrite mine' : 'Keep both'}
                  </label>
                ))}
              </div>
            </div>
          )}
          {r.warnings.length > 0 && (
            <details open>
              <summary>{r.warnings.length} warnings</summary>
              <ul className="small">{r.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
          <div className="row">
            <button className="btn primary" onClick={apply} disabled={busy}>Import</button>
            <button className="btn ghost" onClick={() => setPlan(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

async function importTextSong(text: string, filename: string) {
  const pasted = smartPaste(text);
  const parsed = parseChordPro(pasted.content);
  const head = stripHeaderBlock(text).meta;
  const k = parseKey(parsed.meta.key ?? pasted.meta.key ?? head.key ?? '');
  await createSong(
    blankSong({
      title: parsed.meta.title || pasted.meta.title || filename.replace(/\.[^.]+$/, ''),
      artist: parsed.meta.artist || pasted.meta.artist || '',
      key: k ? keyName(k) : 'C',
      bpm: Number(parsed.meta.tempo ?? pasted.meta.tempo) || null,
      timeSignature: parsed.meta.time ?? pasted.meta.time ?? null,
      capo: Number(parsed.meta.capo ?? pasted.meta.capo) || 0,
      ccli: parsed.meta.ccli ?? null,
      copyright: parsed.meta.copyright ?? null,
      content: stripMetaDirectives(pasted.content),
    }),
  );
}

function stripMetaDirectives(content: string): string {
  return content
    .split('\n')
    .filter((l) => !/^\{\s*(t|title|st|subtitle|artist|key|tempo|time|capo|ccli|copyright|album|year)\s*:/i.test(l.trim()))
    .join('\n')
    .trim() + '\n';
}

function PasteImport() {
  const nav = useNavigate();
  const prefs = usePrefs();
  const [raw, setRaw] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [key, setKey] = useState('');
  const result = raw.trim() ? smartPaste(raw) : null;
  const detectedKey = result?.meta.key && parseKey(result.meta.key) ? keyName(parseKey(result.meta.key)!) : '';
  const finalKey = key || detectedKey || 'C';

  const save = async () => {
    if (!result) return;
    const s = await createSong(
      blankSong({
        title: title || result.meta.title || 'Untitled',
        artist: artist || result.meta.artist || '',
        key: finalKey,
        bpm: Number(result.meta.tempo) || null,
        content: stripMetaDirectives(result.content),
      }),
    );
    nav(`/song/${s.id}`);
  };

  return (
    <div className="paste">
      <p className="muted small">Paste a song from anywhere: chords above lyrics, or ChordPro. Section names like "Verse 1" or "[Chorus]" become sections.</p>
      <div className="row wrap">
        <input className="grow" placeholder={result?.meta.title || 'Title'} value={title} onChange={(e) => setTitle(e.target.value)} />
        <input className="grow" placeholder={result?.meta.artist || 'Artist'} value={artist} onChange={(e) => setArtist(e.target.value)} />
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          <option value="">{detectedKey ? `Key ${detectedKey} (detected)` : 'Key…'}</option>
          {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
        </select>
      </div>
      <div className="chart-edit with-preview">
        <textarea className="chordpro mono" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={'Verse 1\nG          D/F#\nAmazing grace how sweet the sound'} />
        <div className="chart-preview">
          {result ? (
            <>
              <p className="small muted">Found {result.stats.sections} sections, {result.stats.chordLines} chord lines.</p>
              <SongRenderer song={blankSong({ content: result.content, key: finalKey })} playKey={null} capo={0} sequence={null} prefs={{ ...prefs, chordMode: 'normal' }} />
            </>
          ) : (
            <p className="muted">Preview appears here.</p>
          )}
        </div>
      </div>
      <button className="btn primary" disabled={!result} onClick={save}>Save song</button>
    </div>
  );
}
