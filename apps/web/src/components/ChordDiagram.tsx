import { chordNotes, guitarShapes, type GuitarShape } from '@azworship/core';

function Guitar({ shape }: { shape: GuitarShape }) {
  const W = 120, H = 150, left = 18, top = 26, gap = 17, fretH = 22, frets = 5;
  const base = shape.baseFret;
  const x = (s: number) => left + s * gap;
  const y = (f: number) => top + (f - base + 0.5) * fretH;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="diagram">
      {base === 1 ? <rect x={left} y={top - 3} width={gap * 5} height={4} fill="currentColor" /> : (
        <text x={left - 6} y={top + fretH * 0.65} fontSize="11" textAnchor="end" fill="currentColor">{base}</text>
      )}
      {Array.from({ length: frets + 1 }, (_, i) => (
        <line key={'f' + i} x1={left} x2={left + gap * 5} y1={top + i * fretH} y2={top + i * fretH} stroke="currentColor" strokeOpacity={0.5} />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <line key={'s' + i} x1={x(i)} x2={x(i)} y1={top} y2={top + frets * fretH} stroke="currentColor" strokeOpacity={0.7} />
      ))}
      {shape.barre && shape.barre.from >= 0 && (
        <rect x={x(shape.barre.from) - 6} y={y(shape.barre.fret) - 6} width={x(shape.barre.to) - x(shape.barre.from) + 12} height={12} rx={6} fill="var(--chord)" />
      )}
      {shape.frets.map((f, s) =>
        f < 0 ? (
          <text key={s} x={x(s)} y={top - 9} fontSize="12" textAnchor="middle" fill="currentColor">×</text>
        ) : f === 0 ? (
          <circle key={s} cx={x(s)} cy={top - 13} r={4.5} fill="none" stroke="currentColor" />
        ) : (
          <circle key={s} cx={x(s)} cy={y(f)} r={6.5} fill="var(--chord)" />
        ),
      )}
    </svg>
  );
}

function Piano({ chord }: { chord: string }) {
  const { pcs } = chordNotes(chord);
  const set = new Set(pcs);
  const whites = [0, 2, 4, 5, 7, 9, 11];
  const blacks: [number, number][] = [[1, 0], [3, 1], [6, 3], [8, 4], [10, 5]];
  const ww = 16, W = ww * 14, H = 70;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="diagram">
      {[0, 1].flatMap((oct) =>
        whites.map((pc, i) => (
          <rect key={`w${oct}${i}`} x={(oct * 7 + i) * ww} y={0} width={ww - 1} height={H} rx={2}
            fill={set.has(pc) ? 'var(--chord)' : '#f3f3f3'} stroke="#999" />
        )),
      )}
      {[0, 1].flatMap((oct) =>
        blacks.map(([pc, after]) => (
          <rect key={`b${oct}${pc}`} x={(oct * 7 + after + 1) * ww - 5} y={0} width={10} height={H * 0.6} rx={1.5}
            fill={set.has(pc) ? 'var(--chord)' : '#222'} />
        )),
      )}
    </svg>
  );
}

export function ChordDiagram({ chord, instrument, onClose }: { chord: string; instrument: 'guitar' | 'piano'; onClose: () => void }) {
  const shapes = guitarShapes(chord);
  const notes = chordNotes(chord);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet diagram-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <strong className="diagram-title">{chord}</strong>
          <span className="muted">{notes.names.join(' · ')}</span>
          <button className="btn ghost" onClick={onClose}>Close</button>
        </div>
        {instrument === 'guitar' ? (
          <div className="diagram-row">
            {shapes.length ? shapes.map((s, i) => <Guitar key={i} shape={s} />) : <p className="muted">No guitar shape for this chord yet.</p>}
          </div>
        ) : (
          <div className="diagram-row"><Piano chord={chord} /></div>
        )}
      </div>
    </div>
  );
}
