// Device-only preferences (theme, display, metronome, per-song capo). Never synced.
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';

export type ThemeId = 'dark' | 'light' | 'stage' | 'sepia' | 'midnight' | 'custom';

export interface ThemeColors {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  chord: string;
  section: string;
  accent: string;
  highlight: string;
}

/** Song screen zoom (1 = the Text size setting), columns (0 = automatic) and Fit-to-screen. */
export interface SongLayout {
  zoom: number;
  cols: number;
  fit: boolean;
  /** Last size Fit chose, so the song opens at it before re-measuring. */
  fitZoom?: number;
  fitCols?: number;
}

export interface Prefs {
  theme: ThemeId;
  custom: ThemeColors;
  fontFamily: 'system' | 'serif' | 'mono' | 'rounded';
  lyricSize: number;
  chordSize: number;
  lineSpacing: number;
  chordsBold: boolean;
  chordMode: 'normal' | 'nashville' | 'roots' | 'hidden';
  /** Live Mode view by instrument (see VIEWS in LiveFollow); unset = from chordMode. */
  liveView?: string;
  arrangementDisplay: 'follow' | 'full';
  expandRepeats: boolean;
  showDiagrams: boolean;
  diagramInstrument: 'guitar' | 'piano';
  twoColumns: boolean;
  /** Per-song personal capo, keyed by song id. */
  capoBySong: Record<string, number>;
  /** Private section notes on this device: songId -> sectionId -> text. */
  notesBySong: Record<string, Record<string, string>>;
  /** Rehearsal loops on this device: songId -> named A-B loops (seconds in the reference video). */
  loopsBySong?: Record<string, { name: string; a: number; b: number }[]>;
  /** Practice link a member added for themselves when the song has none: songId -> URL. */
  refBySong?: Record<string, string>;
  /** How each song was last laid out on this device: songId -> zoom / columns / fit. */
  layoutBySong?: Record<string, SongLayout>;
  metronome: {
    flash: 'full' | 'border' | 'off';
    accentColor: string;
    beatColor: string;
    flashMs: number;
    sound: boolean;
    vibrate: boolean;
    torch: boolean;
    volume: number;
    /** Play the click this many ms earlier, to cancel this device's speaker delay. */
    audioOffset?: number;
  };
  pedals: { next: string[]; prev: string[]; nextSong: string[]; prevSong: string[] };
  autoScrollSpeed: number;
  member: { name: string; instrument: string };
}

export const THEMES: Record<Exclude<ThemeId, 'custom'>, ThemeColors> = {
  dark: { bg: '#0f1115', surface: '#1a1d24', text: '#eceef2', muted: '#8b93a3', chord: '#4ade80', section: '#facc15', accent: '#22c55e', highlight: '#1f3a2a' },
  light: { bg: '#ffffff', surface: '#f2f4f7', text: '#16181d', muted: '#5e6675', chord: '#1d4ed8', section: '#b45309', accent: '#2563eb', highlight: '#e0ecff' },
  stage: { bg: '#000000', surface: '#111111', text: '#ffffff', muted: '#aaaaaa', chord: '#ffd400', section: '#00e5ff', accent: '#ffd400', highlight: '#332b00' },
  sepia: { bg: '#f4ecd8', surface: '#eadfc4', text: '#3b2f22', muted: '#7a6650', chord: '#a0361e', section: '#5b4a8a', accent: '#a0361e', highlight: '#e8d5a8' },
  midnight: { bg: '#0b1026', surface: '#151b3a', text: '#e6e9ff', muted: '#8e96c7', chord: '#7dd3fc', section: '#f0abfc', accent: '#818cf8', highlight: '#22295a' },
};

export const DEFAULT_PREFS: Prefs = {
  theme: 'dark',
  custom: { ...THEMES.dark },
  fontFamily: 'system',
  lyricSize: 20,
  chordSize: 18,
  lineSpacing: 1.25,
  chordsBold: true,
  chordMode: 'normal',
  arrangementDisplay: 'follow',
  expandRepeats: false,
  showDiagrams: true,
  diagramInstrument: 'guitar',
  twoColumns: false,
  capoBySong: {},
  notesBySong: {},
  metronome: { flash: 'full', accentColor: '#ffffff', beatColor: '#22c55e', flashMs: 110, sound: true, vibrate: false, torch: false, volume: 0.7 },
  pedals: { next: ['ArrowDown', 'PageDown', ' '], prev: ['ArrowUp', 'PageUp'], nextSong: ['ArrowRight'], prevSong: ['ArrowLeft'] },
  autoScrollSpeed: 30,
  member: { name: '', instrument: '' },
};

const KEY = 'prefs';

export function usePrefs(): Prefs {
  const row = useLiveQuery(() => db.prefs.get(KEY), []);
  return mergePrefs(row?.value as Partial<Prefs> | undefined);
}

function mergePrefs(v: Partial<Prefs> | undefined): Prefs {
  if (!v) return DEFAULT_PREFS;
  return {
    ...DEFAULT_PREFS,
    ...v,
    custom: { ...DEFAULT_PREFS.custom, ...(v.custom ?? {}) },
    metronome: { ...DEFAULT_PREFS.metronome, ...(v.metronome ?? {}) },
    pedals: { ...DEFAULT_PREFS.pedals, ...(v.pedals ?? {}) },
    member: { ...DEFAULT_PREFS.member, ...(v.member ?? {}) },
  };
}

export async function getPrefs(): Promise<Prefs> {
  const row = await db.prefs.get(KEY);
  return mergePrefs(row?.value as Partial<Prefs> | undefined);
}

export async function setPrefs(patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)): Promise<void> {
  const current = await getPrefs();
  const p = typeof patch === 'function' ? patch(current) : patch;
  await db.prefs.put({ key: KEY, value: { ...current, ...p } });
}

export function themeColors(p: Prefs): ThemeColors {
  return p.theme === 'custom' ? p.custom : THEMES[p.theme];
}

const FONTS: Record<Prefs['fontFamily'], string> = {
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"SF Mono", Menlo, Consolas, monospace',
  rounded: '"SF Pro Rounded", "Nunito", -apple-system, sans-serif',
};

export function applyTheme(p: Prefs): void {
  const c = themeColors(p);
  const r = document.documentElement.style;
  r.setProperty('--bg', c.bg);
  r.setProperty('--surface', c.surface);
  r.setProperty('--text', c.text);
  r.setProperty('--muted', c.muted);
  r.setProperty('--chord', c.chord);
  r.setProperty('--section', c.section);
  r.setProperty('--accent', c.accent);
  r.setProperty('--highlight', c.highlight);
  r.setProperty('--font', FONTS[p.fontFamily]);
  r.setProperty('--lyric-size', `${p.lyricSize}px`);
  r.setProperty('--chord-size', `${p.chordSize}px`);
  r.setProperty('--line-spacing', String(p.lineSpacing));
  r.setProperty('--chord-weight', p.chordsBold ? '700' : '400');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c.bg);
}

/** Simple device-local key/value used by sync and auth. */
export async function getLocal<T>(key: string, fallback: T): Promise<T> {
  const row = await db.prefs.get(key);
  return (row?.value as T) ?? fallback;
}
export async function setLocal(key: string, value: unknown): Promise<void> {
  await db.prefs.put({ key, value });
}
export function useLocal<T>(key: string, fallback: T): T {
  const row = useLiveQuery(() => db.prefs.get(key), [key]);
  return (row?.value as T) ?? fallback;
}
