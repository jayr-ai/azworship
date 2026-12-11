// SongbookPro .sbpbackup importer. Spec: docs/SONGBOOKPRO_BACKUP_FORMAT.md
import { unzipSync, strFromU8 } from 'fflate';
import SparkMD5 from 'spark-md5';
import { keyName, mod12, sbpKeyToPc, transposeKey, parseKey } from './music';
import { collapseRepeatedSections } from './chordpro';
import { orderToArrangement, type ArrangementItem } from './arrangement';
import { stripHeaderBlock } from './smartpaste';
import { EPOCH, blankSong, newId, type Arrangement, type Folder, type Setlist, type SetlistItem, type Song } from './types';

export interface SbpImportResult {
  version: string;
  hashOk: boolean | null;
  songs: Song[];
  arrangements: Arrangement[];
  folders: Folder[];
  setlists: Setlist[];
  setlistItems: SetlistItem[];
  warnings: string[];
  skipped: { deletedSongs: number; deletedSets: number; deletedFolders: number };
}

const SUPPORTED_MAJOR = 1;

function parseJsonString<T>(v: unknown, fallback: T): T {
  if (typeof v !== 'string' || !v.trim()) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

/** Take the calendar date as written (local time, no timezone conversion). */
export function sbpLocalDate(date: unknown): string | null {
  if (typeof date !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(date);
  return m ? m[1] : null;
}

/** Best-effort SectionOrder parse (format unconfirmed): comma/space separated labels. */
function parseSectionOrder(v: unknown, warnings: string[], where: string): ArrangementItem[] | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  warnings.push(`${where}: SectionOrder "${v}" imported best-effort (format unconfirmed).`);
  return v
    .split(/[,;|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((section) => ({ section }));
}

export function parseSbpBackup(bytes: Uint8Array): SbpImportResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'dataFile.txt' || f.name === 'dataFile.hash' });
  } catch {
    throw new Error('This file is not a valid SongbookPro backup (could not unzip).');
  }
  const data = files['dataFile.txt'];
  if (!data) throw new Error('This backup has no dataFile.txt.');
  let hashOk: boolean | null = null;
  if (files['dataFile.hash']) {
    const expected = strFromU8(files['dataFile.hash']).trim().toLowerCase();
    const actual = SparkMD5.ArrayBuffer.hash(data.slice().buffer as ArrayBuffer);
    hashOk = expected === actual;
  }
  return parseSbpDataFile(strFromU8(data), hashOk);
}

export function parseSbpDataFile(text: string, hashOk: boolean | null = null): SbpImportResult {
  const warnings: string[] = [];
  if (hashOk === false) warnings.push('Checksum mismatch: the backup may be damaged. Imported anyway, please check the songs.');
  const clean = text.replace(/^﻿/, '');
  const nl = clean.indexOf('\n');
  const version = clean.slice(0, nl).trim();
  const major = parseInt(version.split('.')[0], 10);
  if (!Number.isFinite(major) || major > SUPPORTED_MAJOR) {
    throw new Error(`Unsupported SongbookPro backup version "${version}".`);
  }
  const json = JSON.parse(clean.slice(nl + 1)) as {
    songs?: Record<string, unknown>[];
    sets?: { details: Record<string, unknown>; contents: Record<string, unknown>[] }[];
    folders?: Record<string, unknown>[];
  };

  const skipped = { deletedSongs: 0, deletedSets: 0, deletedFolders: 0 };
  const isDeleted = (v: unknown) => v === true || v === 1 || v === '1';

  // Folders
  const folderIdMap = new Map<number, string>();
  const folders: Folder[] = [];
  for (const f of json.folders ?? []) {
    if (isDeleted(f.Deleted)) {
      skipped.deletedFolders++;
      continue;
    }
    const id = newId();
    folderIdMap.set(Number(f.Id), id);
    folders.push({
      id,
      name: String(f.Name ?? 'Folder'),
      position: Number(f.Order ?? folders.length),
      updatedAt: EPOCH,
      deletedAt: null,
      dirty: 1,
    });
  }

  // Songs
  const songIdMap = new Map<number, Song>();
  const songs: Song[] = [];
  const arrangements: Arrangement[] = [];
  for (const s of json.songs ?? []) {
    const name = String(s.name ?? '').trim() || 'Untitled';
    if (isDeleted(s.Deleted)) {
      skipped.deletedSongs++;
      continue;
    }
    if (s.type !== undefined && Number(s.type) !== 1) {
      warnings.push(`Skipped "${name}": unsupported item type ${String(s.type)}.`);
      continue;
    }
    const raw = String(s.content ?? '').replace(/\r\n?/g, '\n');
    const { content: noHeader, meta } = stripHeaderBlock(raw);
    const collapsed = collapseRepeatedSections(noHeader);

    const keyNum = Number(s.key);
    let key: string;
    if (Number.isInteger(keyNum) && keyNum >= 0 && keyNum <= 11) {
      key = keyName({ pc: sbpKeyToPc(keyNum), minor: false });
    } else {
      key = parseKey(meta.key ?? '') ? keyName(parseKey(meta.key!)!) : 'C';
      warnings.push(`"${name}": unknown key value ${String(s.key)}; used ${key}. Check this song.`);
    }
    const shift = mod12(Number(s.KeyShift ?? 0) || 0);
    const playKey = shift ? transposeKey(key, shift) : null;

    const folderRefs = parseJsonString<unknown[]>(s._folders, []);
    const folderIds = folderRefs
      .map((r) => folderIdMap.get(Number(r)))
      .filter((x): x is string => !!x);
    if (folderRefs.length && folderIds.length !== folderRefs.length) {
      warnings.push(`"${name}": some folder links could not be matched (${JSON.stringify(folderRefs)}).`);
    }
    const linked = parseJsonString<{ provider?: string } | null>(s.LinkedAudio, null);
    const tempo = Number(s.TempoInt ?? 0);
    const song = blankSong({
      title: name,
      artist: String(s.author ?? '') || meta.artist || '',
      key,
      playKey,
      capo: Number(s.Capo ?? 0) || 0,
      bpm: tempo > 0 ? tempo : meta.tempo ? parseInt(meta.tempo, 10) || null : null,
      timeSignature: (typeof s.timeSig === 'string' && s.timeSig) || meta.time || null,
      tags: parseJsonString<string[]>(s._tags, []).map(String),
      folderIds,
      referenceUrl: (s.Url as string) || null,
      copyright: (s.Copyright as string) || null,
      notes: [s.subTitle, s.NotesText].filter((x) => typeof x === 'string' && x.trim()).join('\n') || null,
      content: collapsed.content,
      padEnabled: linked?.provider === 'pad',
      sourceRef: s.SyncId ? `sbp:${String(s.SyncId)}` : null,
      importRaw: {
        source: 'songbookpro',
        sbpId: s.Id,
        key: s.key,
        KeyShift: s.KeyShift,
        SectionOrder: s.SectionOrder,
        importSource: s.importSource,
        modified: s.ModifiedDateTime,
      },
    });
    songs.push(song);
    songIdMap.set(Number(s.Id), song);

    const fromOrder = parseSectionOrder(s.SectionOrder, warnings, `"${name}"`);
    const seq = fromOrder ?? orderToArrangement(collapsed.order);
    const hasRepeats = collapsed.order.length > new Set(collapsed.order).size;
    if (fromOrder || hasRepeats) {
      arrangements.push({
        id: newId(),
        songId: song.id,
        name: fromOrder ? 'SongbookPro order' : 'Original order',
        sequence: seq,
        isDefault: true,
        updatedAt: EPOCH,
        deletedAt: null,
        dirty: 1,
      });
    }
  }

  // Sets
  const setlists: Setlist[] = [];
  const setlistItems: SetlistItem[] = [];
  for (const set of json.sets ?? []) {
    const d = set.details ?? {};
    const setName = String(d.name ?? 'Set');
    if (isDeleted(d.Deleted)) {
      skipped.deletedSets++;
      continue;
    }
    const setlist: Setlist = {
      id: newId(),
      name: setName,
      serviceDate: sbpLocalDate(d.date),
      notes: null,
      published: false,
      sourceRef: d.SyncId ? `sbp:${String(d.SyncId)}` : null,
      updatedAt: EPOCH,
      deletedAt: null,
      dirty: 1,
    };
    setlists.push(setlist);
    const contents = (set.contents ?? []).filter((c) => !isDeleted(c.Deleted));
    contents.sort((a, b) => Number(a.Order ?? 0) - Number(b.Order ?? 0));
    contents.forEach((c, idx) => {
      const type = Number(c.ItemType ?? 1);
      const base = {
        id: newId(),
        setlistId: setlist.id,
        position: idx,
        arrangementId: null,
        capo: Number(c.Capo ?? 0) || null,
        notes: (c.NotesText as string) || null,
        updatedAt: EPOCH,
        deletedAt: null,
        dirty: 1 as const,
      };
      if (type !== 1) {
        const text = typeof c.Content === 'string' ? c.Content : '';
        warnings.push(`Set "${setName}": item type ${type} imported as a text item.`);
        setlistItems.push({ ...base, songId: null, text: text || `(item type ${type})`, sequence: null, keyOverride: null });
        return;
      }
      const song = songIdMap.get(Number(c.SongId));
      if (!song) {
        warnings.push(`Set "${setName}": song id ${String(c.SongId)} not found, item skipped.`);
        return;
      }
      const offset = mod12(Number(c.keyOfset ?? 0) || 0);
      const itemKey = offset ? transposeKey(song.key, offset) : song.key;
      const songPlayKey = song.playKey ?? song.key;
      setlistItems.push({
        ...base,
        songId: song.id,
        text: null,
        sequence: parseSectionOrder(c.SectionOrder, warnings, `Set "${setName}" / "${song.title}"`),
        keyOverride: itemKey !== songPlayKey ? itemKey : null,
      });
    });
  }

  return { version, hashOk, songs, arrangements, folders, setlists, setlistItems, warnings, skipped };
}
