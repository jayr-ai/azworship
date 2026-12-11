// Manual check against a real SongbookPro backup. Runs only when SBP_SAMPLE points to a file:
//   SBP_SAMPLE="/path/to/SongbookPro Backup.sbpbackup" npx vitest run real-backup
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseSbpBackup, parseChordPro } from '../src';

const path = process.env.SBP_SAMPLE;

describe.skipIf(!path)('real SongbookPro backup', () => {
  it('imports cleanly', () => {
    const r = parseSbpBackup(new Uint8Array(readFileSync(path!)));
    console.log(JSON.stringify({
      hashOk: r.hashOk,
      counts: { songs: r.songs.length, sets: r.setlists.length, items: r.setlistItems.length, folders: r.folders.length, arrangements: r.arrangements.length },
      songs: r.songs.map((s) => `${s.title} | key ${s.key}${s.playKey ? ' -> ' + s.playKey : ''} | ${parseChordPro(s.content).sections.map((x) => x.short).join(' ')}`),
      arrangements: r.arrangements.map((a) => `${r.songs.find((s) => s.id === a.songId)?.title}: ${a.sequence.map((i) => i.section + (i.repeat ? '*' + i.repeat : '')).join(' > ')}`),
      sets: r.setlists.map((s) => `${s.name} ${s.serviceDate}: ` + r.setlistItems.filter((i) => i.setlistId === s.id).map((i) => (r.songs.find((x) => x.id === i.songId)?.title ?? '?') + (i.keyOverride ? ` [${i.keyOverride}]` : '')).join(', ')),
      warnings: r.warnings,
    }, null, 1));
    expect(r.hashOk).toBe(true);
    expect(r.songs.length).toBe(10);
  });
});
