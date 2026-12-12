// The note display: time runs left to right, higher notes are higher. Used to record, edit and practise.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { midiName, mod12, type HMarker, type HNote, type PartRole } from '@azworship/core';

export const PART_COLORS: Record<PartRole, string> = {
  melody: '#e5e7eb',
  soprano: '#e5e7eb',
  high: '#60a5fa',
  low: '#f59e0b',
  alto: '#f472b6',
  tenor: '#34d399',
  bass: '#a78bfa',
  custom: '#94a3b8',
};

export interface RollPart {
  id: string;
  role: PartRole;
  notes: HNote[];
  /** main = bright with note names, dim = faint, hidden = not drawn. */
  look: 'main' | 'dim' | 'hidden';
}

/** A point of the singer's pitch: ok = on the note (green), false = off (amber), null = nothing to match. */
export interface TracePoint {
  t: number;
  m: number;
  ok: boolean | null;
}

export function PianoRoll({
  parts, markers = [], clock, playing, pps, setPps, trace, selected, onTapNote, onTapEmpty, onSeek, height = 300, keyPcs, noteKey,
}: {
  parts: RollPart[];
  markers?: HMarker[];
  /** Playhead time (seconds), read every frame while playing. */
  clock?: () => number | null;
  playing: boolean;
  pps: number;
  setPps?: (n: number) => void;
  trace?: MutableRefObject<TracePoint[]>;
  selected?: { partId: string; index: number } | null;
  onTapNote?: (partId: string, index: number) => void;
  onTapEmpty?: (t: number, m: number) => void;
  onSeek?: (t: number) => void;
  height?: number;
  /** Notes of the key, shaded as lanes. */
  keyPcs?: Set<number> | null;
  /** Key for spelling note names (sharps or flats). */
  noteKey?: string | null;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(600);
  const view = useRef(0); // left edge, seconds
  const follow = useRef(true);
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const draw = useRef<() => void>(() => {});

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Pitch range from what is shown (and the trace), at least an octave and a half.
  const shown = parts.filter((p) => p.look !== 'hidden');
  const all = shown.flatMap((p) => p.notes.map((n) => n.m));
  let lo = all.length ? Math.min(...all) - 2 : 55;
  let hi = all.length ? Math.max(...all) + 2 : 74;
  if (hi - lo < 18) {
    const mid = (hi + lo) / 2;
    lo = Math.floor(mid - 9);
    hi = Math.ceil(mid + 9);
  }
  const GUTTER = 34;
  const RULER = 22;

  draw.current = () => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(width * dpr) || c.height !== Math.round(height * dpr)) {
      c.width = Math.round(width * dpr);
      c.height = Math.round(height * dpr);
    }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = width - GUTTER;
    const H = height - RULER;
    const rows = hi - lo + 1;
    const rh = H / rows;
    const now = clock?.() ?? null;
    if (now !== null && follow.current && playing) view.current = Math.max(0, now - (W / pps) * 0.3);
    const t0 = view.current;
    const x = (t: number) => GUTTER + (t - t0) * pps;
    const y = (m: number) => RULER + (hi - m) * rh;
    const css = getComputedStyle(c);
    const bg = css.getPropertyValue('--bg').trim() || '#0f1115';
    const border = css.getPropertyValue('--border').trim() || '#2a2f3a';
    const muted = css.getPropertyValue('--muted').trim() || '#8b93a3';
    g.fillStyle = bg;
    g.fillRect(0, 0, width, height);
    // Lanes: notes of the key a touch lighter; C lines.
    for (let m = lo; m <= hi; m++) {
      if (keyPcs?.has(mod12(m))) {
        g.fillStyle = 'rgba(255,255,255,0.035)';
        g.fillRect(GUTTER, y(m), W, rh);
      }
      if (mod12(m) === 0) {
        g.fillStyle = border;
        g.fillRect(GUTTER, y(m) + rh - 1, W, 1);
      }
    }
    // Ruler: seconds + section markers.
    g.fillStyle = 'rgba(255,255,255,0.04)';
    g.fillRect(0, 0, width, RULER);
    g.font = '600 10px system-ui, sans-serif';
    g.fillStyle = muted;
    const step = pps > 60 ? 1 : pps > 25 ? 5 : 10;
    for (let s = Math.ceil(t0 / step) * step; x(s) < width; s += step) {
      g.fillRect(x(s), RULER - 5, 1, 5);
      g.fillText(`${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, x(s) + 3, RULER - 7);
    }
    g.font = '700 11px system-ui, sans-serif';
    for (const mk of markers) {
      const mx = x(mk.t);
      if (mx < GUTTER - 100 || mx > width) continue;
      g.fillStyle = 'rgba(250,204,21,0.5)';
      g.fillRect(mx, RULER, 1.5, H);
      g.fillStyle = '#facc15';
      g.fillText(mk.label.toUpperCase(), mx + 4, RULER + 12);
    }
    // Notes: dim parts first, then the main part on top.
    const order = [...shown].sort((a, b) => (a.look === 'main' ? 1 : 0) - (b.look === 'main' ? 1 : 0));
    for (const p of order) {
      const col = PART_COLORS[p.role];
      p.notes.forEach((n, i) => {
        const nx = x(n.t);
        const nw = Math.max(3, n.d * pps - 1.5);
        if (nx + nw < GUTTER || nx > width) return;
        const sel = selected && selected.partId === p.id && selected.index === i;
        g.globalAlpha = p.look === 'main' ? 1 : 0.32;
        g.fillStyle = col;
        const ny = y(n.m) + 1;
        const nh = Math.max(4, rh - 2);
        roundRect(g, nx, ny, nw, nh, Math.min(4, nh / 2));
        g.fill();
        if (sel) {
          g.globalAlpha = 1;
          g.strokeStyle = '#fff';
          g.lineWidth = 2;
          roundRect(g, nx - 1, ny - 1, nw + 2, nh + 2, 4);
          g.stroke();
        }
        if (p.look === 'main' && nw > 22 && nh >= 11) {
          g.globalAlpha = 1;
          g.fillStyle = '#0b0d12';
          g.font = `700 ${Math.min(12, nh - 2)}px system-ui, sans-serif`;
          g.fillText(midiName(n.m, noteKey).replace(/-?\d+$/, ''), nx + 4, ny + nh / 2 + 4);
        }
      });
      g.globalAlpha = 1;
    }
    // The singer's pitch.
    if (trace?.current.length) {
      for (const pt of trace.current) {
        const px = x(pt.t);
        if (px < GUTTER || px > width) continue;
        g.fillStyle = pt.ok === true ? '#22c55e' : pt.ok === false ? '#f59e0b' : '#e5e7eb';
        g.beginPath();
        g.arc(px, y(pt.m) + rh / 2, 2.4, 0, Math.PI * 2);
        g.fill();
      }
    }
    // Playhead.
    if (now !== null) {
      const px = x(now);
      if (px >= GUTTER && px <= width) {
        g.fillStyle = '#ef4444';
        g.fillRect(px - 1, 0, 2, height);
      }
    }
    // Gutter with note names.
    g.fillStyle = bg;
    g.fillRect(0, 0, GUTTER, height);
    g.fillStyle = border;
    g.fillRect(GUTTER - 1, RULER, 1, H);
    g.font = '600 10px system-ui, sans-serif';
    for (let m = lo; m <= hi; m++) {
      if (rh < 9 && mod12(m) !== 0) continue;
      g.fillStyle = mod12(m) === 0 ? '#e5e7eb' : muted;
      g.fillText(midiName(m, noteKey), 3, y(m) + rh / 2 + 3.5);
    }
  };

  // Redraw on changes; animate while playing or a trace is live.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      draw.current();
      if (playing || trace) raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  });
  useEffect(() => {
    if (playing) follow.current = true;
  }, [playing]);

  const toTime = (px: number) => view.current + (px - GUTTER) / pps;
  const toNote = (py: number) => hi - Math.floor((py - RULER) / ((height - RULER) / (hi - lo + 1)));

  const onDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, v: view.current, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 4) d.moved = true;
    if (d.moved) {
      follow.current = false;
      view.current = Math.max(0, d.v - dx / pps);
      draw.current();
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const r = canvas.current!.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    if (px < GUTTER) return;
    const t = toTime(px);
    if (py < RULER) return onSeek?.(t);
    const m = toNote(py);
    // Hit test: the main part first, then the others.
    const order = [...shown].sort((a, b) => (a.look === 'main' ? -1 : 0) - (b.look === 'main' ? -1 : 0));
    for (const p of order) {
      const i = p.notes.findIndex((n) => t >= n.t - 0.03 && t <= n.t + n.d + 0.03 && Math.abs(n.m - m) <= (p.look === 'main' ? 1 : 0));
      if (i >= 0 && onTapNote) return onTapNote(p.id, i);
    }
    if (onTapEmpty) onTapEmpty(t, m);
    else onSeek?.(t);
  };

  return (
    <div className="roll" ref={wrap}>
      <canvas ref={canvas} style={{ width: '100%', height, touchAction: 'pan-y', display: 'block' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = null)} />
      {setPps && (
        <div className="roll-zoom">
          <button onClick={() => setPps(Math.max(12, pps / 1.4))} aria-label="Show more of the song">−</button>
          <button onClick={() => setPps(Math.min(260, pps * 1.4))} aria-label="Zoom in on the notes">+</button>
          {!playing && <button onClick={() => { follow.current = true; view.current = Math.max(0, (clock?.() ?? 0) - 1); draw.current(); }} title="Back to the playhead">⌖</button>}
        </div>
      )}
    </div>
  );
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
