// Build Live payloads from the local library.
import type { LiveSetItem, LiveSong } from '@azworship/core';
import type { Song } from '@azworship/core';
import { db } from '../db';

export async function toLiveSong(song: Song, arrangementId?: string | null, inlineSequence?: LiveSong['sequence']): Promise<LiveSong> {
  let sequence: LiveSong['sequence'] = null;
  let arrangementName: string | null = null;
  if (arrangementId && arrangementId !== 'full') {
    const a = await db.arrangements.get(arrangementId);
    if (a && !a.deletedAt) {
      sequence = a.sequence;
      arrangementName = a.name;
    }
  } else if (inlineSequence) {
    sequence = inlineSequence;
    arrangementName = 'Setlist order';
  } else if (arrangementId !== 'full') {
    const def = (await db.arrangements.where('songId').equals(song.id).toArray()).find((a) => a.isDefault && !a.deletedAt);
    if (def) {
      sequence = def.sequence;
      arrangementName = def.name;
    }
  }
  return {
    id: song.id,
    title: song.title,
    artist: song.artist,
    key: song.key,
    bpm: song.bpm,
    timeSignature: song.timeSignature,
    content: song.content,
    sequence,
    arrangementName,
    notes: song.notes ?? undefined,
    ccli: song.ccli,
    copyright: song.copyright,
  };
}

export async function setlistToLive(setlistId: string): Promise<{ name: string; items: LiveSetItem[] }> {
  const set = await db.setlists.get(setlistId);
  const rows = (await db.setlistItems.where('setlistId').equals(setlistId).toArray())
    .filter((r) => !r.deletedAt)
    .sort((a, b) => a.position - b.position);
  const items: LiveSetItem[] = [];
  for (const r of rows) {
    const song = r.songId ? await db.songs.get(r.songId) : undefined;
    if (song && !song.deletedAt) {
      items.push({ song: await toLiveSong(song, r.arrangementId, r.sequence), key: r.keyOverride ?? song.playKey ?? null, notes: r.notes ?? undefined });
    } else if (r.text || !r.songId) {
      items.push({ song: null, text: r.text ?? '', key: null, notes: r.notes ?? undefined });
    }
  }
  return { name: set?.name ?? 'Setlist', items };
}

/** Pretty "Now/Next" label for a set item. */
export function itemLabel(it: LiveSetItem | null | undefined): string {
  if (!it) return '';
  if (!it.song) return it.text || 'Item';
  return `${it.song.title}${it.key || it.song.key ? ` (${it.key || it.song.key})` : ''}`;
}
