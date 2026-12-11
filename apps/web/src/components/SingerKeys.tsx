// Singer key profiles: each worship leader's key for a song (stored in the song text).
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ALL_KEYS, ALL_MINOR_KEYS, getSingerKeys, setSingerKey } from '@azworship/core';
import { db } from '../db';

/** Every singer named in any song, for suggestions and the setlist "Leader" picker. */
export function useKnownSingers(): string[] {
  return (
    useLiveQuery(async () => {
      const names = new Map<string, string>();
      await db.songs.each((s) => {
        if (s.deletedAt) return;
        for (const k of getSingerKeys(s.content)) names.set(k.singer.toLowerCase(), k.singer);
      });
      return [...names.values()].sort((a, b) => a.localeCompare(b));
    }, []) ?? []
  );
}

export function SingerKeysEditor({ content, onChange }: { content: string; onChange: (content: string) => void }) {
  const keys = getSingerKeys(content);
  const known = useKnownSingers();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const add = () => {
    if (!name.trim() || !key) return;
    onChange(setSingerKey(content, name, key));
    setName('');
    setKey('');
  };
  return (
    <div className="singer-keys">
      <div className="tool-label">Singer keys <span className="muted small">(each leader's key; pick the leader in a setlist and the key is applied)</span></div>
      {keys.map((k) => (
        <div key={k.singer} className="row singer-row">
          <span className="grow">{k.singer}</span>
          <select value={k.key} onChange={(e) => onChange(setSingerKey(content, k.singer, e.target.value))}>
            {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((x) => <option key={x}>{x}</option>)}
          </select>
          <button className="btn ghost small" onClick={() => onChange(setSingerKey(content, k.singer, null))} aria-label={`Remove ${k.singer}`}>✕</button>
        </div>
      ))}
      <div className="row singer-row">
        <input className="grow" list="known-singers" placeholder="Singer, e.g. Mika" value={name} onChange={(e) => setName(e.target.value)} />
        <datalist id="known-singers">{known.map((n) => <option key={n} value={n} />)}</datalist>
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          <option value="">Key…</option>
          {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((x) => <option key={x}>{x}</option>)}
        </select>
        <button className="btn small" disabled={!name.trim() || !key} onClick={add}>Add</button>
      </div>
    </div>
  );
}
