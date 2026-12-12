import type { ArrangementItem } from './arrangement';
import type { HarmonyStyle, HMarker, HPart } from './harmony';

/** Fields every synced record has. Timestamps are UTC ISO strings set by the server. */
export interface SyncFields {
  id: string;
  updatedAt: string;
  deletedAt: string | null;
  /** 1 when changed locally and not yet pushed. */
  dirty: 0 | 1;
}

export interface Song extends SyncFields {
  title: string;
  artist: string;
  /** Key the chords are written in, e.g. "D" or "Bm". */
  key: string;
  /** Default key to play in (transposed view). Null = same as key. */
  playKey: string | null;
  capo: number;
  bpm: number | null;
  timeSignature: string | null;
  language: string | null;
  tags: string[];
  folderIds: string[];
  ccli: string | null;
  referenceUrl: string | null;
  copyright: string | null;
  notes: string | null;
  content: string;
  padEnabled: boolean;
  /** e.g. "sbp:<SyncId>" so re-imports can match. */
  sourceRef: string | null;
  importRaw: unknown | null;
}

/** Vocal parts for a song: the melody plus harmony parts, in `key` (synced to the team). */
export interface Harmony extends SyncFields {
  songId: string;
  name: string;
  /** Key the notes are in (the song's play key when made). */
  key: string;
  bpm: number | null;
  style: HarmonyStyle;
  parts: HPart[];
  markers: HMarker[];
  /** The song recording the melody came from (the file itself stays on each device). */
  recording?: { name: string; duration: number } | null;
}

export interface Arrangement extends SyncFields {
  songId: string;
  name: string;
  sequence: ArrangementItem[];
  isDefault: boolean;
}

export interface Folder extends SyncFields {
  name: string;
  position: number;
}

export interface Setlist extends SyncFields {
  name: string;
  /** Local calendar date, "YYYY-MM-DD". */
  serviceDate: string | null;
  notes: string | null;
  published: boolean;
  sourceRef: string | null;
}

export interface SetlistItem extends SyncFields {
  setlistId: string;
  position: number;
  songId: string | null;
  /** For text-only items. */
  text: string | null;
  arrangementId: string | null;
  /** Arrangement written inline (e.g. imported), used when arrangementId is null. */
  sequence: ArrangementItem[] | null;
  keyOverride: string | null;
  capo: number | null;
  notes: string | null;
}

export interface SongVersion {
  id: string;
  songId: string;
  content: string;
  meta: Record<string, unknown>;
  editedBy: string | null;
  createdAt: string;
  dirty: 0 | 1;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const EPOCH = '1970-01-01T00:00:00.000Z';

export function blankSong(partial: Partial<Song> = {}): Song {
  return {
    id: newId(),
    updatedAt: EPOCH,
    deletedAt: null,
    dirty: 1,
    title: '',
    artist: '',
    key: 'C',
    playKey: null,
    capo: 0,
    bpm: null,
    timeSignature: null,
    language: null,
    tags: [],
    folderIds: [],
    ccli: null,
    referenceUrl: null,
    copyright: null,
    notes: null,
    content: '',
    padEnabled: false,
    sourceRef: null,
    importRaw: null,
    ...partial,
  };
}
