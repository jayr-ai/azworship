// Pad on/off, key, volume and tone. The pad keeps playing when you leave the screen.
import { ALL_KEYS, ALL_MINOR_KEYS } from '@azworship/core';
import { pads, usePad, type PadTone } from '../pads';

export function PadControls({ songKey, compact }: { songKey: string | null; compact?: boolean }) {
  const pad = usePad();
  const key = songKey ?? pad.key ?? 'C';
  const otherKey = pad.playing && pad.key !== key;
  return (
    <div className={`pad-controls ${compact ? 'compact' : ''}`}>
      {pad.playing ? (
        <button className="btn small danger" onClick={() => pads.stop()} title="Fades out over 4 seconds">■ Stop pad ({pad.key})</button>
      ) : (
        <button className="btn small primary" onClick={() => pads.play(key)}>〰 Pad in {key}</button>
      )}
      {otherKey && songKey && <button className="btn small" onClick={() => pads.play(songKey)}>Move to {songKey}</button>}
      <select value={pad.key ?? key} onChange={(e) => (pad.playing ? pads.play(e.target.value) : pads.play(e.target.value))} aria-label="Pad key" title="Pad key">
        {[...ALL_KEYS, ...ALL_MINOR_KEYS].map((k) => <option key={k}>{k}</option>)}
      </select>
      <select value={pad.tone} onChange={(e) => pads.setTone(e.target.value as PadTone)} aria-label="Pad sound">
        <option value="warm">Warm</option>
        <option value="airy">Airy</option>
        <option value="bright">Bright</option>
      </select>
      <label className="pad-vol" title="Pad volume">
        🔈
        <input type="range" min={0} max={100} value={Math.round(pad.volume * 100)} onChange={(e) => pads.setVolume(Number(e.target.value) / 100)} />
      </label>
    </div>
  );
}
