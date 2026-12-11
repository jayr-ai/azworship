// Projector / TV screen (/display): lyrics only, big, follows the Music Director live.
// Open it on the Mac (second screen) or on any computer on the same Wi-Fi.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseChordPro, resolveArrangement, type LiveState } from '@azworship/core';
import { useLive } from '../live/useLive';
import { useKeepAwakeOnVisible } from '../live/keepAwake';

function lyricLines(section: ReturnType<typeof parseChordPro>['sections'][number]): string[] {
  return section.lines
    .map((l) => (l.type === 'lyrics' ? l.segments.map((s) => s.text).join('').replace(/\s+/g, ' ').trim() : ''))
    .filter(Boolean);
}

/** The block the projector should show: the live section, or a title slide when none is picked. */
function slideFor(live: LiveState | null): { lines: string[]; title: boolean } | null {
  const song = live?.song;
  if (!song) return live?.text ? { lines: [live.text], title: true } : null;
  if (live.section == null) return { lines: [song.title, song.artist].filter(Boolean), title: true };
  const parsed = parseChordPro(song.content);
  const blocks = song.sequence?.length ? resolveArrangement(song.sequence, parsed.sections).map((r) => r.section) : parsed.sections;
  const sec = blocks[live.section];
  return sec ? { lines: lyricLines(sec), title: false } : null;
}

/** Shrink the text until it fits the screen. */
function FitText({ lines, title }: { lines: string[]; title: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(10);
  const key = lines.join('\n');
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      let s = title ? 11 : 9; // vh
      el.style.fontSize = `${s}vh`;
      while (s > 2 && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) {
        s -= 0.25;
        el.style.fontSize = `${s}vh`;
      }
      setSize(s);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [key, title]);
  return (
    <div ref={box} className={`display-text ${title ? 'is-title' : ''}`} style={{ fontSize: `${size}vh` }}>
      {lines.map((l, i) => <div key={i}>{l}</div>)}
    </div>
  );
}

export function DisplayPage() {
  const [session, setSession] = useState<string | null>(null);
  // The projector is on the Host's own network: it reads the current code from the Host itself,
  // so it keeps working when the Music Director makes a new session code.
  const loadSession = () =>
    fetch('/api/info', { cache: 'no-store' })
      .then((r) => r.json())
      .then((i: { session: string }) => setSession(i.session))
      .catch(() => setTimeout(loadSession, 3000));
  useEffect(() => {
    void loadSession();
  }, []);
  const { snap } = useLive(session ? { role: 'follower', session, name: 'Projector', instrument: '', view: 'display' } : null);
  useEffect(() => {
    if (snap?.status === 'ended') void loadSession();
  }, [snap?.status]);
  useKeepAwakeOnVisible(true);
  useEffect(() => {
    document.title = 'AZWorship Projector';
  }, []);

  const live = snap?.state ?? null;
  const mode = live?.projector ?? 'lyrics';
  const slide = useMemo(() => slideFor(live), [live?.song, live?.section, live?.text]);
  const song = live?.song;
  const [hint, setHint] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setHint(false), 6000);
    return () => clearTimeout(t);
  }, []);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});

  return (
    <div className="display-page" onDoubleClick={() => void full()}>
      {mode === 'black' || live?.blank ? null : mode === 'logo' ? (
        <FitText lines={[live?.logoText || 'Welcome']} title />
      ) : slide && slide.lines.length ? (
        <>
          <FitText lines={slide.lines} title={slide.title} />
          {song && (
            <div className="display-foot">
              {song.title}
              {song.ccli ? ` · CCLI Song #${song.ccli}` : ''}
              {song.copyright ? ` · ${song.copyright}` : ''}
            </div>
          )}
        </>
      ) : null}
      {snap && snap.status !== 'live' && <div className="display-status">{snap.status === 'ended' ? 'Reconnecting to the new session…' : 'Connecting to the Host…'}</div>}
      {hint && <div className="display-hint">Double-click for full screen</div>}
    </div>
  );
}
