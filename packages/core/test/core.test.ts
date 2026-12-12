import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import SparkMD5 from 'spark-md5';
import {
  padKeyFromFilename, cueJumpKind, cueJumpTarget, parseOnSong, parseCsv, mapCsvColumns, csvCell, setSectionNote, setSingerKey, getSingerKeys, transposeChord, transposeKey, keyInterval, parseChord, nashville, sbpKeyToPc, keyName, chordIntervals,
  parseChordPro, collapseRepeatedSections, parseShorthand, resolveArrangement, arrangementToShorthand,
  smartPaste, isChordOnlyLine, stripHeaderBlock, parseSbpBackup, parseSbpDataFile, viewKeys, transformSection,
  guitarShapes, sbpLocalDate,
} from '../src';

describe('music', () => {
  it('parses chords and rejects words', () => {
    expect(parseChord('A/C#')).toEqual({ root: 9, suffix: '', bass: 1 });
    expect(parseChord('Gsus4')).not.toBeNull();
    expect(parseChord('Bm7')).not.toBeNull();
    expect(parseChord('Amazing')).toBeNull();
    expect(parseChord('Verse')).toBeNull();
  });
  it('transposes with key-aware spelling', () => {
    expect(transposeChord('D', 2, 'E')).toBe('E');
    expect(transposeChord('G', 1, 'Ab')).toBe('Ab');
    expect(transposeChord('A/C#', -2, 'G')).toBe('G/B');
    expect(transposeChord('F#m', 3, 'C')).toBe('Am');
    expect(transposeChord('C', 1, 'Db')).toBe('Db');
    expect(transposeChord('C', 1, 'D')).toBe('C#');
    expect(transposeChord('Bb', 0, 'C')).toBe('Bb');
    expect(transposeKey('Bm', 2)).toBe('C#m');
    expect(keyInterval('C', 'D')).toBe(2);
    expect(keyInterval('D', 'C')).toBe(10);
  });
  it('nashville numbers', () => {
    expect(nashville('G', 'D')).toBe('4');
    expect(nashville('Bm7', 'D')).toBe('6-7');
    expect(nashville('A/C#', 'D')).toBe('5/7');
  });
  it('chord intervals', () => {
    expect(chordIntervals('')).toEqual([0, 4, 7]);
    expect(chordIntervals('m7')).toEqual([0, 3, 7, 10]);
    expect(chordIntervals('sus4')).toEqual([0, 5, 7]);
    expect(chordIntervals('maj7')).toEqual([0, 4, 7, 11]);
  });
  it('SongbookPro key numbers are A-based', () => {
    expect(keyName({ pc: sbpKeyToPc(0), minor: false })).toBe('A');
    expect(keyName({ pc: sbpKeyToPc(3), minor: false })).toBe('C');
    expect(keyName({ pc: sbpKeyToPc(5), minor: false })).toBe('D');
    expect(keyName({ pc: sbpKeyToPc(10), minor: false })).toBe('G');
  });
  it('capo view keys', () => {
    const k = viewKeys('D', null, 2);
    expect(k.shapeKey).toBe('C');
    expect(k.semitones).toBe(10);
  });
  it('guitar shapes', () => {
    expect(guitarShapes('G')[0].frets).toEqual([3, 2, 0, 0, 0, 3]);
    expect(guitarShapes('Bm').length).toBeGreaterThan(0);
    expect(guitarShapes('F#m')[0].frets[0]).toBe(2);
  });
});

const SONG = `{c: Intro}
[D]   [G]

{c: Verse 1}
Amazing[D] Grace, how s[G]weet the so[D]und

{c: Chorus}
[G]My chains are [D]gone

{c: Chorus}
[G]My chains are [D]gone

{c: Verse 1}
[D]Amazing Grace, how sweet the sound
`;

describe('chordpro', () => {
  it('parses {c:} section headers and chord lines', () => {
    const p = parseChordPro(SONG);
    expect(p.sections.map((s) => s.label)).toEqual(['Intro', 'Verse 1', 'Chorus', 'Chorus', 'Verse 1']);
    expect(p.sections[1].id).toBe('Verse 1');
    expect(p.sections[2].id).toBe('Chorus');
    expect(p.sections[3].id).toBe('Chorus#2');
    expect(p.sections[0].lines[0].type).toBe('chords');
    const l = p.sections[1].lines[0];
    expect(l.type).toBe('lyrics');
    if (l.type === 'lyrics') {
      expect(l.segments[0]).toEqual({ chord: null, text: 'Amazing' });
      expect(l.segments[1]).toEqual({ chord: 'D', text: ' Grace, how s' });
    }
  });
  it('supports soc/eoc, meta and plain headers', () => {
    const p = parseChordPro('{title: Test}\n{key: G}\n[Verse 1]\n[G]Hi\n{soc}\n[C]Yes\n{eoc}');
    expect(p.meta).toEqual({ title: 'Test', key: 'G' });
    expect(p.sections.map((s) => s.short)).toEqual(['V1', 'C']);
  });
  it('collapses identical repeats and names variants', () => {
    const r = collapseRepeatedSections(SONG);
    expect(r.order).toEqual(['Intro', 'Verse 1', 'Chorus', 'Chorus', 'Verse 1b']);
    const p = parseChordPro(r.content);
    expect(p.sections.map((s) => s.id)).toEqual(['Intro', 'Verse 1', 'Chorus', 'Verse 1b']);
    expect(p.sections[3].short).toBe('V1b');
  });
  it('names unnumbered variants as numbered sections', () => {
    const r = collapseRepeatedSections('{c: Chorus}\nA\n{c: Bridge}\nB\n{c: Chorus}\nA\n{c: Chorus}\n(key change)\nC');
    expect(r.order).toEqual(['Chorus', 'Bridge', 'Chorus', 'Chorus 2']);
    expect(parseChordPro(r.content).sections.map((s) => s.short)).toEqual(['C', 'B', 'C2']);
  });
  it('transforms sections for capo and hidden chords', () => {
    const p = parseChordPro('{c: Verse}\n[D]Hello [G]world');
    const t = transformSection(p.sections[0], viewKeys('D', 'E', 0), 'normal');
    const line = t.lines[0];
    expect(line.type === 'lyrics' && line.segments.map((s) => s.chord)).toEqual(['E', 'A']);
    const h = transformSection(p.sections[0], viewKeys('D', null, 0), 'hidden');
    expect(h.lines[0].type === 'lyrics' && h.lines[0].segments[0].text).toBe('Hello world');
  });
});

describe('arrangement shorthand', () => {
  const sections = parseChordPro(
    '{c: Verse 1}\na\n{c: Verse 2}\nb\n{c: Chorus}\nc\n{c: Bridge}\nd\n{c: Tag}\ne\n{c: Pre-Chorus}\nf',
  ).sections;
  it('parses short codes and repeats', () => {
    const r = parseShorthand('B V1 C V2 C*2 T', sections);
    expect(r.errors).toEqual([]);
    expect(r.items).toEqual([
      { section: 'Bridge' }, { section: 'Verse 1' }, { section: 'Chorus' }, { section: 'Verse 2' },
      { section: 'Chorus', repeat: 2 }, { section: 'Tag' },
    ]);
    expect(arrangementToShorthand(r.items, sections)).toBe('B V1 C V2 C*2 T');
  });
  it('parses long names with arrows and x repeats', () => {
    const r = parseShorthand('Bridge -> Verse 1 -> Chorus x2, PC', sections);
    expect(r.items).toEqual([
      { section: 'Bridge' }, { section: 'Verse 1' }, { section: 'Chorus', repeat: 2 }, { section: 'Pre-Chorus' },
    ]);
  });
  it('reports unknown tokens', () => {
    expect(parseShorthand('V1 Z9', sections).errors).toEqual(['Z9']);
  });
  it('resolves to sections', () => {
    const r = resolveArrangement([{ section: 'Chorus', repeat: 2 }], sections);
    expect(r[0].section.label).toBe('Chorus');
    expect(r[0].repeat).toBe(2);
  });
});

describe('smart paste', () => {
  it('detects chord lines', () => {
    expect(isChordOnlyLine('G    D/F#   Em   C')).toBe(true);
    expect(isChordOnlyLine('| G  | D  | x2')).toBe(true);
    expect(isChordOnlyLine('A mighty fortress')).toBe(false);
  });
  it('converts chords-over-lyrics', () => {
    const text = `Title: Test Song
Artist: Someone
Key: G

[Verse 1]
G             D/F#
Amazing grace how sweet
Em    C
The sound

Chorus:
C   G   D
`;
    const r = smartPaste(text);
    expect(r.meta).toMatchObject({ title: 'Test Song', artist: 'Someone', key: 'G' });
    expect(r.content).toContain('{c: Verse 1}');
    expect(r.content).toContain('[G]Amazing grace [D/F#]how sweet');
    expect(r.content).toContain('[Em]The so[C]und');
    expect(r.content).toContain('{c: Chorus}\n[C]   [G]   [D]');
  });
  it('strips SongbookPro web header blocks', () => {
    const r = stripHeaderBlock("Title: Won't Stop Now\nArtist: Elevation Worship\n                             2018\nAlbum: Hallelujah\n\nKey: A\n\n{c: Intro}\n[A]");
    expect(r.meta.key).toBe('A');
    expect(r.content.trim().startsWith('{c: Intro}')).toBe(true);
  });
});

function sbpFixture(): Uint8Array {
  const data = {
    songs: [
      { Id: 1, name: 'Song D', author: 'A', key: 5, KeyShift: 0, Capo: 0, TempoInt: 70, timeSig: '', type: 1, Deleted: false,
        SyncId: 's1', _tags: '["praise"]', _folders: '[3]', SectionOrder: '', LinkedAudio: '{"provider":"pad"}',
        content: 'Title: Song D\nKey: D\n\n{c: Verse 1}\n[D]Hi [A/C#]there\n\n{c: Chorus}\n[G]Yes\n\n{c: Chorus}\n[G]Yes\n' },
      { Id: 2, name: 'Song C up 2', author: 'B', key: 3, KeyShift: 2, Capo: 0, TempoInt: 0, timeSig: '4/4', type: 1, Deleted: false,
        SyncId: 's2', _tags: '[]', _folders: '[]', SectionOrder: '', LinkedAudio: null, content: '{c: Verse}\n[C]Hello\n' },
      { Id: 3, name: 'Gone', key: 0, type: 1, Deleted: true, content: '' },
    ],
    sets: [
      { details: { Id: 9, name: 'Easter', date: '2026-04-04T19:12:36.774996', Deleted: 0, SyncId: 'set1' },
        contents: [
          { Id: 2, Order: 1, SongId: 2, keyOfset: 2, ItemType: 1, Deleted: 0, SectionOrder: '' },
          { Id: 1, Order: 0, SongId: 1, keyOfset: 7, ItemType: 1, Deleted: 0, SectionOrder: '' },
        ] },
    ],
    folders: [{ Id: 3, Name: 'Hymns', Order: 0, Deleted: 0, SyncId: 'f1' }],
  };
  const txt = strToU8('1.0\r\n' + JSON.stringify(data));
  const hash = SparkMD5.ArrayBuffer.hash(txt.slice().buffer as ArrayBuffer);
  return zipSync({ 'dataFile.txt': txt, 'dataFile.hash': strToU8(hash), 'settings.hive': new Uint8Array([1, 2, 3]) });
}

describe('SongbookPro import', () => {
  it('imports songs, sets and folders from a zip', () => {
    const r = parseSbpBackup(sbpFixture());
    expect(r.hashOk).toBe(true);
    expect(r.version).toBe('1.0');
    expect(r.songs).toHaveLength(2);
    expect(r.skipped.deletedSongs).toBe(1);
    const [d, c] = r.songs;
    expect(d.key).toBe('D');
    expect(d.playKey).toBeNull();
    expect(d.bpm).toBe(70);
    expect(d.tags).toEqual(['praise']);
    expect(d.folderIds).toEqual([r.folders[0].id]);
    expect(d.padEnabled).toBe(true);
    expect(d.content.startsWith('{c: Verse 1}')).toBe(true);
    expect(d.content.match(/\{c: Chorus\}/g)).toHaveLength(1);
    expect(r.arrangements).toHaveLength(1);
    expect(r.arrangements[0].sequence).toEqual([{ section: 'Verse 1' }, { section: 'Chorus', repeat: 2 }]);
    expect(c.key).toBe('C');
    expect(c.playKey).toBe('D');
    expect(c.timeSignature).toBe('4/4');
    expect(r.setlists[0].serviceDate).toBe('2026-04-04');
    const items = r.setlistItems;
    expect(items.map((i) => i.songId)).toEqual([d.id, c.id]);
    expect(items[0].keyOverride).toBe('A');
    expect(items[1].keyOverride).toBeNull();
  });
  it('flags a bad checksum but still imports', () => {
    const r = parseSbpDataFile('1.0\r\n{"songs":[],"sets":[],"folders":[]}', false);
    expect(r.warnings[0]).toMatch(/Checksum/);
  });
  it('rejects unknown major versions', () => {
    expect(() => parseSbpDataFile('2.0\n{}')).toThrow(/Unsupported/);
  });
  it('keeps local dates without timezone shifts', () => {
    expect(sbpLocalDate('2026-04-11T23:59:00.000')).toBe('2026-04-11');
  });
});

describe('section notes', () => {
  const song = '{title: X}\n{c: Verse 1}\n[G]Line one\n{c: Chorus}\n[C]Sing\n{c: Chorus}\n[C]Sing again\n';
  it('adds, replaces and removes a note under the right section', () => {
    const a = setSectionNote(song, 'Chorus#2', 'Guitar only');
    expect(parseChordPro(a).sections.find((s) => s.id === 'Chorus#2')?.notes).toEqual(['Guitar only']);
    expect(parseChordPro(a).sections.find((s) => s.id === 'Chorus')?.notes).toBeUndefined();
    const b = setSectionNote(a, 'Chorus#2', 'Build {softly}');
    expect(parseChordPro(b).sections.find((s) => s.id === 'Chorus#2')?.notes).toEqual(['Build softly']);
    const c = setSectionNote(b, 'Chorus#2', '');
    expect(c).toBe(song);
  });
  it('works with [Verse] style headers too', () => {
    const a = setSectionNote('[Verse 1]\nHello\n', 'Verse 1', 'Soft');
    expect(a).toBe('[Verse 1]\n{note: Soft}\nHello\n');
  });
});

describe('singer keys', () => {
  it('adds, changes and removes singer keys without touching the song', () => {
    const song = '{title: X}\n{c: Verse}\n[G]Hello\n';
    const a = setSingerKey(song, 'Mika', 'E');
    expect(a).toBe('{title: X}\n{singer_key: Mika = E}\n{c: Verse}\n[G]Hello\n');
    const b = setSingerKey(setSingerKey(a, 'Ate Joy', 'Bb'), 'mika', 'F#');
    expect(getSingerKeys(b)).toEqual([{ singer: 'mika', key: 'F#' }, { singer: 'Ate Joy', key: 'Bb' }]);
    expect(parseChordPro(b).sections[0].lines).toEqual(parseChordPro(song).sections[0].lines);
    expect(setSingerKey(setSingerKey(b, 'Mika', null), 'Ate Joy', null)).toBe(song);
  });
});

describe('imports', () => {
  it('reads an OnSong file: plain title and artist lines, labels, flow', () => {
    const r = parseOnSong('Way Maker\nSinach\nKey: E\nTempo: 68 bpm\nFlow: V1 C V2 C B\nCCLI: 7115744\n\nVerse 1:\nE        B\nYou are here\n');
    expect(r?.header).toEqual({ title: 'Way Maker', artist: 'Sinach', key: 'E', tempo: '68', flow: 'V1 C V2 C B', ccli: '7115744' });
    expect(r?.body.startsWith('Verse 1:')).toBe(true);
  });
  it('leaves plain lyrics and ChordPro alone', () => {
    expect(parseOnSong('Amazing grace\nhow sweet the sound\n')).toBeNull();
    expect(parseOnSong('{title: X}\n[G]Hi\n')).toBeNull();
  });
  it('parses CSV with quotes and maps columns', () => {
    const rows = parseCsv('Title,Author,BPM,CCLI #,Link\n"Holy, Holy",Heber,72,1156,https://youtu.be/x\nNew "Song",,,,\n');
    expect(rows[1]).toEqual(['Holy, Holy', 'Heber', '72', '1156', 'https://youtu.be/x']);
    expect(mapCsvColumns(rows[0])).toEqual(['title', 'artist', 'bpm', 'ccli', 'referenceUrl']);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(csvCell('He said "hi", ok')).toBe('"He said ""hi"", ok"');
  });
});

describe('cue jumps', () => {
  const names = ['Intro', 'Verse 1', 'Pre-Chorus', 'Chorus', 'Verse 2', 'Chorus', 'Bridge', 'Chorus', 'Outro'];
  it('knows which cues move the section', () => {
    expect(cueJumpKind('REPEAT CHORUS')).toBe('chorus');
    expect(cueJumpKind('GO TO BRIDGE')).toBe('bridge');
    expect(cueJumpKind('ENDING')).toBe('ending');
    expect(cueJumpKind('LAST TIME')).toBeNull();
    expect(cueJumpKind('SOFT')).toBeNull();
    expect(cueJumpKind('PRE-CHORUS AGAIN')).toBeNull();
  });
  it('finds the right section', () => {
    expect(cueJumpTarget('REPEAT CHORUS', names, 1)).toBe(3); // verse 1 -> first chorus (not the pre-chorus)
    expect(cueJumpTarget('REPEAT CHORUS', names, 5)).toBe(5); // already in a chorus: stay
    expect(cueJumpTarget('REPEAT CHORUS', names, 8)).toBe(7); // after the last chorus: back to it
    expect(cueJumpTarget('GO TO BRIDGE', names, 5)).toBe(6);
    expect(cueJumpTarget('GO TO BRIDGE', names, 7)).toBe(6); // none ahead: the first bridge
    expect(cueJumpTarget('ENDING', names, 2)).toBe(8);
    expect(cueJumpTarget('GO TO BRIDGE', ['Verse', 'Chorus'], 0)).toBeNull();
    expect(cueJumpTarget('REPEAT CHORUS', ['V1', 'PC', 'C', 'V2', 'C'], null)).toBe(2); // short names
    expect(cueJumpTarget('GO TO BRIDGE', ['Koro', 'Tulay'], 0)).toBe(1); // Tagalog names
  });
});

describe('pad sample file names', () => {
  it('reads the key', () => {
    expect(padKeyFromFilename('Warm Pad - C#.wav')).toBe('Db');
    expect(padKeyFromFilename('Pad_D.mp3')).toBe('D');
    expect(padKeyFromFilename('Foundations Pad Eb.m4a')).toBe('Eb');
    expect(padKeyFromFilename('Am Pad.mp3')).toBe('C');
    expect(padKeyFromFilename('Ambient Pad 2 - F sharp.wav')).toBe('F#');
    expect(padKeyFromFilename('G Major Pad.wav')).toBe('G');
    expect(padKeyFromFilename('Bb.wav')).toBe('Bb');
    expect(padKeyFromFilename('Ambient Pad.wav')).toBeNull();
  });
});
