// Local data operations. Every write marks the row dirty so sync can push it.
import {
  blankSong, newId, parseChordPro, type Arrangement, type Folder, type Harmony, type Setlist, type SetlistItem, type Song,
  type SbpImportResult,
} from '@azworship/core';
import { db } from './db';
import { getLocal } from './prefs';
import { requestSync } from './syncBus';

export const nowIso = () => new Date().toISOString();

export interface TeamSession {
  teamId: string;
  teamName: string;
  memberId: string;
  role: 'director' | 'editor' | 'member';
  displayName: string;
  inviteCode?: string;
}

export async function getSession(): Promise<TeamSession | null> {
  return getLocal<TeamSession | null>('session', null);
}

export async function saveSong(song: Song, opts: { version?: boolean } = {}): Promise<Song> {
  const prev = await db.songs.get(song.id);
  const next: Song = { ...song, updatedAt: nowIso(), dirty: 1 };
  // Read the session first: inside the transaction only songs and songVersions are open.
  const s = await getSession();
  await db.transaction('rw', db.songs, db.songVersions, async () => {
    await db.songs.put(next);
    if (opts.version !== false && (!prev || prev.content !== song.content || prev.title !== song.title || prev.key !== song.key)) {
      await db.songVersions.put({
        id: newId(),
        songId: song.id,
        content: song.content,
        meta: { title: song.title, artist: song.artist, key: song.key, bpm: song.bpm },
        editedBy: s?.displayName ?? null,
        createdAt: nowIso(),
        dirty: 1,
      });
    }
  });
  requestSync();
  return next;
}

export async function createSong(partial: Partial<Song> = {}): Promise<Song> {
  return saveSong(blankSong(partial));
}

export async function deleteSong(id: string): Promise<void> {
  await db.songs.update(id, { deletedAt: nowIso(), updatedAt: nowIso(), dirty: 1 });
  requestSync();
}

export async function saveArrangement(a: Arrangement): Promise<void> {
  await db.transaction('rw', db.arrangements, async () => {
    if (a.isDefault) {
      const others = await db.arrangements.where('songId').equals(a.songId).toArray();
      for (const o of others) {
        if (o.id !== a.id && o.isDefault) await db.arrangements.put({ ...o, isDefault: false, updatedAt: nowIso(), dirty: 1 });
      }
    }
    await db.arrangements.put({ ...a, updatedAt: nowIso(), dirty: 1 });
  });
  requestSync();
}

export async function saveHarmony(h: Harmony): Promise<Harmony> {
  const next = { ...h, updatedAt: nowIso(), dirty: 1 as const };
  await db.harmonies.put(next);
  requestSync();
  return next;
}

export async function deleteHarmony(id: string): Promise<void> {
  await db.harmonies.update(id, { deletedAt: nowIso(), updatedAt: nowIso(), dirty: 1 });
  await db.recordings.delete(id);
  requestSync();
}

export async function deleteArrangement(id: string): Promise<void> {
  await db.arrangements.update(id, { deletedAt: nowIso(), updatedAt: nowIso(), dirty: 1 });
  requestSync();
}

export function newArrangement(songId: string, name = 'New arrangement'): Arrangement {
  return { id: newId(), songId, name, sequence: [], isDefault: false, updatedAt: nowIso(), deletedAt: null, dirty: 1 };
}

export async function saveSetlist(s: Setlist): Promise<void> {
  await db.setlists.put({ ...s, updatedAt: nowIso(), dirty: 1 });
  requestSync();
}

export function newSetlist(partial: Partial<Setlist> = {}): Setlist {
  return {
    id: newId(), name: 'New setlist', serviceDate: nextSunday(), notes: null, published: false, sourceRef: null,
    updatedAt: nowIso(), deletedAt: null, dirty: 1, ...partial,
  };
}

export async function deleteSetlist(id: string): Promise<void> {
  const ts = nowIso();
  await db.transaction('rw', db.setlists, db.setlistItems, async () => {
    await db.setlists.update(id, { deletedAt: ts, updatedAt: ts, dirty: 1 });
    const items = await db.setlistItems.where('setlistId').equals(id).toArray();
    for (const it of items) await db.setlistItems.update(it.id, { deletedAt: ts, updatedAt: ts, dirty: 1 });
  });
  requestSync();
}

export async function saveSetlistItems(items: SetlistItem[]): Promise<void> {
  const ts = nowIso();
  await db.setlistItems.bulkPut(items.map((it, i) => ({ ...it, position: i, updatedAt: ts, dirty: 1 as const })));
  requestSync();
}

export async function deleteSetlistItem(id: string): Promise<void> {
  await db.setlistItems.update(id, { deletedAt: nowIso(), updatedAt: nowIso(), dirty: 1 });
  requestSync();
}

export function newSetlistItem(setlistId: string, songId: string | null, position: number): SetlistItem {
  return {
    id: newId(), setlistId, position, songId, text: null, arrangementId: null, sequence: null, keyOverride: null,
    capo: null, notes: null, updatedAt: nowIso(), deletedAt: null, dirty: 1,
  };
}

export async function saveFolder(f: Folder): Promise<void> {
  await db.folders.put({ ...f, updatedAt: nowIso(), dirty: 1 });
  requestSync();
}

export function newFolder(name: string, position: number): Folder {
  return { id: newId(), name, position, updatedAt: nowIso(), deletedAt: null, dirty: 1 };
}

/** Local calendar date YYYY-MM-DD without a UTC round trip. */
export function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function nextSunday(from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  return localDate(d);
}

export function formatServiceDate(date: string | null): string {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export interface ImportPlan {
  result: SbpImportResult;
  /** sourceRef or title|artist of songs that already exist. */
  conflicts: { incoming: Song; existing: Song }[];
}

const titleKey = (s: Song) => `${s.title.trim().toLowerCase()}|${s.artist.trim().toLowerCase()}`;

export async function planSbpImport(result: SbpImportResult): Promise<ImportPlan> {
  const existing = (await db.songs.toArray()).filter((s) => !s.deletedAt);
  const conflicts: ImportPlan['conflicts'] = [];
  for (const s of result.songs) {
    const match =
      (s.sourceRef && existing.find((e) => e.sourceRef === s.sourceRef)) || existing.find((e) => titleKey(e) === titleKey(s));
    if (match) conflicts.push({ incoming: s, existing: match });
  }
  return { result, conflicts };
}

export type ConflictChoice = 'skip' | 'overwrite' | 'both';

export async function applySbpImport(plan: ImportPlan, choice: ConflictChoice): Promise<{ songs: number; sets: number; folders: number }> {
  const r = plan.result;
  const ts = nowIso();
  const idRemap = new Map<string, string>(); // incoming song id -> id to use
  const skipIds = new Set<string>();
  for (const c of plan.conflicts) {
    if (choice === 'skip') {
      idRemap.set(c.incoming.id, c.existing.id);
      skipIds.add(c.incoming.id);
    } else if (choice === 'overwrite') idRemap.set(c.incoming.id, c.existing.id);
  }
  // Re-use existing folders with the same name.
  const existingFolders = await db.folders.toArray();
  const folderRemap = new Map<string, string>();
  const newFolders: Folder[] = [];
  for (const f of r.folders) {
    const same = existingFolders.find((e) => !e.deletedAt && e.name.toLowerCase() === f.name.toLowerCase());
    if (same) folderRemap.set(f.id, same.id);
    else newFolders.push({ ...f, updatedAt: ts, dirty: 1 });
  }
  const songs = r.songs
    .filter((s) => !skipIds.has(s.id))
    .map((s) => ({
      ...s,
      id: idRemap.get(s.id) ?? s.id,
      folderIds: s.folderIds.map((f) => folderRemap.get(f) ?? f),
      updatedAt: ts,
      dirty: 1 as const,
    }));
  await db.transaction('rw', [db.songs, db.arrangements, db.folders, db.setlists, db.setlistItems, db.songVersions], async () => {
    await db.folders.bulkPut(newFolders);
    await db.songs.bulkPut(songs);
    for (const s of songs) {
      await db.songVersions.put({ id: newId(), songId: s.id, content: s.content, meta: { title: s.title, imported: 'songbookpro' }, editedBy: null, createdAt: ts, dirty: 1 });
    }
    const arrs = r.arrangements
      .filter((a) => !skipIds.has(a.songId))
      .map((a) => ({ ...a, songId: idRemap.get(a.songId) ?? a.songId, updatedAt: ts, dirty: 1 as const }));
    if (choice === 'overwrite') {
      for (const a of arrs) {
        const old = await db.arrangements.where('songId').equals(a.songId).toArray();
        for (const o of old) if (o.isDefault) await db.arrangements.update(o.id, { isDefault: false, updatedAt: ts, dirty: 1 });
      }
    }
    await db.arrangements.bulkPut(arrs);
    await db.setlists.bulkPut(r.setlists.map((s) => ({ ...s, updatedAt: ts, dirty: 1 as const })));
    await db.setlistItems.bulkPut(
      r.setlistItems.map((it) => ({ ...it, songId: it.songId ? idRemap.get(it.songId) ?? it.songId : null, updatedAt: ts, dirty: 1 as const })),
    );
  });
  requestSync();
  return { songs: songs.length, sets: r.setlists.length, folders: newFolders.length };
}

/** Section ids of a song, for arrangement editors. */
export function songSections(song: Song) {
  return parseChordPro(song.content).sections.filter((s) => s.label);
}

/** Full JSON backup of everything synced (device prefs excluded). */
export async function exportBackup(): Promise<string> {
  const [songs, arrangements, folders, setlists, setlistItems] = await Promise.all([
    db.songs.toArray(), db.arrangements.toArray(), db.folders.toArray(), db.setlists.toArray(), db.setlistItems.toArray(),
  ]);
  return JSON.stringify({ app: 'azworship', version: 1, exportedAt: nowIso(), songs, arrangements, folders, setlists, setlistItems }, null, 1);
}

export async function importBackup(json: string): Promise<number> {
  const data = JSON.parse(json);
  if (data.app !== 'azworship') throw new Error('Not an AZWorship backup file.');
  const ts = nowIso();
  const mark = <T extends object>(rows: T[] = []) => rows.map((r) => ({ ...r, updatedAt: ts, dirty: 1 as const }));
  await db.transaction('rw', [db.songs, db.arrangements, db.folders, db.setlists, db.setlistItems], async () => {
    await db.songs.bulkPut(mark(data.songs));
    await db.arrangements.bulkPut(mark(data.arrangements));
    await db.folders.bulkPut(mark(data.folders));
    await db.setlists.bulkPut(mark(data.setlists));
    await db.setlistItems.bulkPut(mark(data.setlistItems));
  });
  requestSync();
  return (data.songs ?? []).length;
}
