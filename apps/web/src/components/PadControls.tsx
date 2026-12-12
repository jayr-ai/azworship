// Pad on/off, key, sound and volume. The pad keeps playing when you leave the screen.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ALL_KEYS, ALL_MINOR_KEYS } from '@azworship/core';
import { db } from '../db';
import { pads, usePad, type PadTone } from '../pads';

export function PadControls({ songKey, compact }: { songKey: string | null; compact?: boolean }) {
  const pad = usePad();
  const mineCount = useLiveQuery(() => db.padSamples.count(), []) ?? 0;
  // The key the button will start: the song's key unless you pick another one here.
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => setChosen(null), [songKey]);
  const startKey = chosen ?? songKey ?? pad.key ?? 'C';
  const shownKey = pad.playing ? (pad.key ?? startKey) : startKey;
  const otherKey = pad.playing && songKey && pad.key !== songKey;
  return (
    <div className={`pad-controls ${compact ? 'compact' : ''}`}>
      {pad.playing ? (
        <button className="btn small danger-solid" onClick={() => pads.stop()} title="Fades out over 4 seconds">■ Stop pad ({pad.key})</button>
      ) : (
        <button className="btn small primary" onClick={() => void pads.play(startKey)}>〰 Play pad in {startKey}</button>
      )}
      {otherKey && <button className="btn small" onClick={() => void pads.play(songKey!)}>Move to {songKey}</button>}
      <select value={shownKey} onChange={(e) => (pad.playing ? void pads.play(e.target.value) : setChosen(e.target.value))} aria-label="Pad key" title="Pad key">
        {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
      </select>
      <select value={pad.tone} onChange={(e) => pads.setTone(e.target.value as PadTone)} aria-label="Pad sound" title="Pad sound">
        <option value="warm">Warm</option>
        <option value="airy">Airy</option>
        <option value="bright">Bright</option>
        <option value="mine">My pads{mineCount ? ` (${mineCount})` : ' (none yet)'}</option>
      </select>
      <label className="pad-vol" title="Pad volume">
        <span aria-hidden>🔈</span>
        <input type="range" min={0} max={100} value={Math.round(pad.volume * 100)} onChange={(e) => pads.setVolume(Number(e.target.value) / 100)} aria-label="Pad volume" />
      </label>
      {pad.tone === 'mine' && !mineCount && <p className="small muted pad-hint">No pad files yet: <Link to="/settings?tab=pads">add them in Settings → Pads</Link>. Until then the Warm sound plays.</p>}
      {pad.error && mineCount > 0 && <p className="small error pad-hint">{pad.error}</p>}
    </div>
  );
}
