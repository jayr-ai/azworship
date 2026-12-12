// Per-song zoom and columns for the song screen, saved on this device so the song opens the
// same way next time. "Fit" picks the biggest size and best column count that shows the
// whole song on one screen with no scrolling (and re-fits when the window or phone turns).
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { setPrefs, type Prefs, type SongLayout } from '../prefs';

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 3;
const clampZoom = (z: number) => Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)) * 100) / 100;

/** Columns when not fitting and none chosen: use the room a wide screen has. */
function autoCols(width: number, zoom: number, prefs: Prefs): number {
  const n = Math.floor(width / (prefs.lyricSize * zoom * 24));
  return Math.max(prefs.twoColumns ? 2 : 1, Math.min(4, n));
}

export function useSongLayout(songId: string, prefs: Prefs) {
  const saved: SongLayout = prefs.layoutBySong?.[songId] ?? { zoom: 1, cols: 0, fit: false };
  const save = (patch: Partial<SongLayout>) =>
    setPrefs((p) => ({ layoutBySong: { ...(p.layoutBySong ?? {}), [songId]: { ...(p.layoutBySong?.[songId] ?? { zoom: 1, cols: 0, fit: false }), ...patch } } }));
  return {
    layout: saved,
    zoomBy: (d: number) => save({ zoom: clampZoom((saved.fit ? saved.fitZoom ?? saved.zoom : saved.zoom) + d), fit: false }),
    setZoom: (z: number) => save({ zoom: clampZoom(z), fit: false }),
    setCols: (cols: number) => save({ cols, fit: false }),
    fit: () => save({ fit: true }),
    reset: () => setPrefs((p) => {
      const all = { ...(p.layoutBySong ?? {}) };
      delete all[songId];
      return { layoutBySong: all };
    }),
    rememberFit: (fitZoom: number, fitCols: number) => {
      if (saved.fitZoom !== fitZoom || saved.fitCols !== fitCols) save({ fitZoom, fitCols });
    },
  };
}

/** Wraps the rendered chart and applies the zoom / columns (or fits it to the scroller). */
export function ZoomedChart({ layout, prefs, scroller, onFit, onShown, children, deps }: {
  layout: SongLayout;
  onShown?: (zoom: number, cols: number) => void;
  prefs: Prefs;
  scroller: RefObject<HTMLDivElement | null>;
  onFit: (zoom: number, cols: number) => void;
  children: ReactNode;
  /** Anything that changes the chart's size (key, order, chord mode...). */
  deps: unknown[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [fitted, setFitted] = useState<{ zoom: number; cols: number } | null>(layout.fitZoom ? { zoom: layout.fitZoom, cols: layout.fitCols ?? 1 } : null);

  const apply = (el: HTMLElement, zoom: number, cols: number) => {
    el.style.setProperty('--lyric-size', `${prefs.lyricSize * zoom}px`);
    el.style.setProperty('--chord-size', `${prefs.chordSize * zoom}px`);
    el.style.setProperty('--cols', String(cols));
  };

  const measureFit = useCallback(() => {
    const sc = scroller.current;
    const el = box.current;
    if (!sc || !el) return;
    const fits = (zoom: number, cols: number) => {
      apply(el, zoom, cols);
      return sc.scrollHeight <= sc.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    };
    const maxCols = Math.max(1, Math.min(5, Math.floor(el.clientWidth / 200)));
    let best = { zoom: ZOOM_MIN, cols: maxCols };
    for (let cols = 1; cols <= maxCols; cols++) {
      if (!fits(ZOOM_MIN, cols)) continue;
      let lo = ZOOM_MIN;
      let hi = ZOOM_MAX;
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid, cols)) lo = mid;
        else hi = mid;
      }
      // Prefer fewer columns unless more columns let the text be clearly bigger.
      if (lo > best.zoom * 1.08 || best.zoom === ZOOM_MIN) best = { zoom: lo, cols };
    }
    const result = { zoom: Math.floor(best.zoom * 100) / 100, cols: best.cols };
    apply(el, result.zoom, result.cols);
    setFitted(result);
    onFit(result.zoom, result.cols);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.lyricSize, prefs.chordSize, scroller]);

  // Track the width (for automatic columns) and re-fit when the screen changes size.
  useLayoutEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      setWidth(sc.clientWidth);
      if (layout.fit) {
        clearTimeout(t);
        t = setTimeout(measureFit, 60);
      }
    });
    ro.observe(sc);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [layout.fit, measureFit, scroller]);

  useLayoutEffect(() => {
    if (layout.fit) measureFit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.fit, measureFit, ...deps]);

  const w = width || scroller.current?.clientWidth || 800;
  const zoom = layout.fit ? fitted?.zoom ?? 1 : layout.zoom;
  const cols = layout.fit ? fitted?.cols ?? 1 : layout.cols || autoCols(w, zoom, prefs);
  useLayoutEffect(() => onShown?.(zoom, cols), [zoom, cols, onShown]);
  const style = {
    '--lyric-size': `${prefs.lyricSize * zoom}px`,
    '--chord-size': `${prefs.chordSize * zoom}px`,
    '--cols': String(cols),
  } as CSSProperties;
  return (
    <div ref={box} className={`chart-zoom ${layout.fit ? 'fitting' : ''}`} style={style}>
      {children}
    </div>
  );
}

/** The zoom pill that sits with the floating song buttons. */
export function ZoomControl({ ctl, shownZoom, shownCols }: { ctl: ReturnType<typeof useSongLayout>; shownZoom: number; shownCols: number }) {
  const [open, setOpen] = useState(false);
  const { layout } = ctl;
  return (
    <div className="fab-zoom-wrap">
      {open && (
        <div className="zoom-pop" role="dialog" aria-label="Zoom and layout">
          <button className={`btn small ${layout.fit ? 'primary' : ''}`} onClick={() => { ctl.fit(); setOpen(false); }}>⤢ Fit whole song</button>
          <div className="zoom-cols">
            <span className="muted small">Columns</span>
            {[0, 1, 2, 3, 4].map((c) => (
              <button key={c} className={`btn small ${!layout.fit && layout.cols === c ? 'primary' : ''}`} onClick={() => ctl.setCols(c)}>{c === 0 ? 'Auto' : c}</button>
            ))}
          </div>
          <button className="btn small ghost" onClick={() => { ctl.reset(); setOpen(false); }}>Reset to 100%</button>
          <p className="muted small">Saved for this song on this device. Pinch to zoom on a phone.</p>
        </div>
      )}
      <div className={`fab-zoom ${layout.fit ? 'on' : ''}`}>
        <button onClick={() => ctl.zoomBy(-0.1)} aria-label="Zoom out" title="Zoom out">−</button>
        <button className="zoom-val" onClick={() => setOpen((o) => !o)} aria-label="Zoom and layout options" title="Fit, columns, reset">
          {layout.fit ? 'Fit' : `${Math.round(shownZoom * 100)}%`}<small>{shownCols} col</small>
        </button>
        <button onClick={() => ctl.zoomBy(0.1)} aria-label="Zoom in" title="Zoom in">+</button>
      </div>
    </div>
  );
}
