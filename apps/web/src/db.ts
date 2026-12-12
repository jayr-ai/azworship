import Dexie, { type Table } from 'dexie';
import type { Arrangement, Folder, Setlist, SetlistItem, Song, SongVersion } from '@azworship/core';

export interface PrefRow {
  key: string;
  value: unknown;
}

/** The user's own pad recording for one key (device only, never synced). */
export interface PadSample {
  /** Pitch class name: C, Db, D, Eb, E, F, F#, G, Ab, A, Bb, B. */
  id: string;
  name: string;
  blob: Blob;
  size: number;
  updatedAt: string;
}

export class AZDB extends Dexie {
  songs!: Table<Song, string>;
  arrangements!: Table<Arrangement, string>;
  folders!: Table<Folder, string>;
  setlists!: Table<Setlist, string>;
  setlistItems!: Table<SetlistItem, string>;
  songVersions!: Table<SongVersion, string>;
  /** Device-only settings. Never synced. */
  prefs!: Table<PrefRow, string>;
  padSamples!: Table<PadSample, string>;

  constructor() {
    super('azworship');
    this.version(1).stores({
      songs: 'id, title, artist, key, updatedAt, dirty, sourceRef, *tags, *folderIds',
      arrangements: 'id, songId, updatedAt, dirty',
      folders: 'id, position, updatedAt, dirty',
      setlists: 'id, serviceDate, updatedAt, dirty, sourceRef',
      setlistItems: 'id, setlistId, songId, position, updatedAt, dirty',
      songVersions: 'id, songId, createdAt, dirty',
      prefs: 'key',
    });
    this.version(2).stores({ padSamples: 'id' });
  }
}

export const db = new AZDB();

export const SYNCED_TABLES = ['folders', 'songs', 'arrangements', 'setlists', 'setlistItems'] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];
