# SongbookPro backup format (.sbpbackup) - reverse-engineered spec

Source: a real backup from SongbookPro v25.1.12 (Android), inspected 2026-12-11. It holds 10 songs, 2 sets and 3 folders.
Sample file on the MD's Mac: the Music Director's Mac (pass it via `SBP_SAMPLE`). **Never commit this file.** It contains personal settings (see settings.hive). Build a small synthetic fixture for tests instead.

## Container
A standard **ZIP** archive with three entries:

| Entry | What it is | Import? |
|---|---|---|
| `dataFile.txt` | The library: version line + JSON | **Yes** |
| `dataFile.hash` | 32-char lowercase hex **MD5 of the raw bytes of `dataFile.txt`** (verified) | Use to verify integrity; warn but continue on mismatch |
| `settings.hive` | Binary Hive (Flutter) app-settings box. It holds the user's email addresses, sync settings and license flags | **No. Ignore completely, never read or store** |

## dataFile.txt
- UTF-8 (strip a BOM if present), **CRLF** line endings.
- Line 1 is the format version (`1.0`, followed by `\r`). Everything after the first newline is one JSON object:

```json
{ "songs": [ ... ], "sets": [ ... ], "folders": [ ... ] }
```

Reject unknown major versions with a clear message. Parse `1.x`.

### songs[]
| Field | Type / example | Meaning -> AZWorship mapping |
|---|---|---|
| `Id` | int | Local id; use only to resolve set references |
| `SyncId` | uuid string | Stable id; store as `source_ref` for re-import de-duplication |
| `name` | "Amazing Grace" | `title` |
| `author` | "John Newton" | `artist` |
| `subTitle` | string | append to notes if non-empty |
| `content` | ChordPro-ish text (see below) | `content_chordpro` after normalization |
| `key` | int 0-11 | **Original key, semitones counted from A**: 0=A, 1=Bb, 2=B, 3=C, 4=Db, 5=D, 6=Eb, 7=E, 8=F, 9=F#, 10=G, 11=Ab. Verified against the chords of all 10 songs. |
| `KeyShift` | int semitones | The transpose the user had applied. Displayed key = (key + KeyShift) mod 12. Import as the song's default **play key** (keep `original_key` = key). |
| `Capo` | int | capo |
| `TempoInt` | int, 0 = unset | `bpm` (null when 0) |
| `timeSig` | "4/4" or "" | `time_signature` (null when empty) |
| `_tags` | **JSON string** e.g. `"[]"` | `JSON.parse` -> `tags[]` |
| `_folders` | **JSON string** e.g. `"[]"` | `JSON.parse` -> folder Ids (assumed). Unconfirmed: every song in the sample was `[]` |
| `SectionOrder` | string, "" in sample | SongbookPro's arrangement. **Format unconfirmed**, see Open questions |
| `NotesText` | string | shared note on the song |
| `Copyright` | string | copyright field |
| `Url` | string | `reference_url` |
| `Deleted` | bool | **skip when true** |
| `ModifiedDateTime` | ISO UTC with `Z`, microseconds | `updated_at` |
| `importSource` | "seed", "web:ultimate-guitar.com", ... | keep as metadata only |
| `type` | 1 | 1 = normal song; skip other types with a warning |
| `DeepSearch` | search index text | ignore (rebuild our own) |
| `Zoom`, `ZoomFactor`, `_displayParams`, `Duration`, `Duration2`, `SongNumber`, `HasChildren`, `ParentId`, `vName`, `locked`, `Chords`, `midiOnLoad`, `drawingPathsBackup`, `hash` | display state, drawings, internals | ignore |
| `LinkedAudio` | JSON string or null, e.g. `{"uri":"","title":"Pad backing track","provider":"pad"}` | if provider = "pad", enable pad for the song; otherwise ignore |

### Song `content` quirks the importer must handle
- Chords are inline ChordPro brackets, often placed mid-word: `Amazing[D] Grace, how s[G]weet`. Keep them as they are.
- **Sections are ChordPro comments, not `{soc}` blocks:** `{c: Verse 1}`, `{c: Chorus}`, `{c: Pre-Chorus}`, `{c: Bridge 2}`, `{c: Instrumental}`, `{c: Interlude}`, `{c: Adlib}`, `{c: Intro}`, `{c: Outro}`. Treat a `{c: X}` / `{comment: X}` line as a **section header** when X matches a section name (Intro, Verse n, Pre-Chorus, Chorus n, Bridge n, Tag, Interlude, Instrumental, Adlib, Outro, Ending, Refrain, Hook, Vamp). Otherwise keep it as a normal comment.
- The same section label can repeat (Chorus 3 appears 3 times). Collapse identical repeated blocks into one section and record the repeats as the song's **default arrangement**, in the order they appear. Keep blocks with the same name but different text as numbered variants.
- Chord-only lines with spacing: `[D]     [F#m]     [E]     [A/C#]`. Keep them; render as chord rows.
- Some songs imported from the web start with a plain-text header block before the first section:
  ```
  Title: Won't Stop Now
  Artist: Elevation Worship
                               2018
  Album: Hallelujah Here Below

  Key: A
  ```
  Strip these leading `Title:/Artist:/Album:/Key:/Capo:/Tempo:` lines (and stray year-only lines) from content. Use them only to fill empty metadata.
- Chord vocabulary seen: majors, `m`, `7`, `m7`, `sus4`, slash chords (`A/C#`, `G/B`, `D/F#`), sharps (`F#m`, `G#m`). The transposer must handle all of these.
- Newlines inside JSON are `\n`. Normalize to `\n` everywhere.

### folders[]
`{ Id, Name, Order, ModifiedDateTime, Deleted (0/1), SyncId }` -> AZWorship folders. Skip `Deleted = 1`. Sample names: "Hymns", "Joyful / Praise Song", "Worship Song".

### sets[]
Each set is `{ details, contents }`:
- `details`: `{ Id, name, date, ModifiedDateTime, Deleted (0/1), SyncId, pinned }`. `date` is **local time without a timezone** (`2026-04-11T18:14:00.689380`). Take the calendar date part as-is for `service_date`. Do NOT pass it through `new Date()` / `toISOString()`.
- `contents[]` (set items): `{ Id, Order, SetId, SongId, keyOfset, Capo, SectionOrder, NotesText, ItemType, Content, Deleted, SyncId, ... }`
  - `SongId` -> the song's `Id` in the same file. Map it to the new song.
  - `keyOfset` (sic) = semitone transpose for this set item. Set-item key = (song.key + keyOfset) mod 12 -> `key_override` when it differs from the song's play key.
  - `Order` -> `position`. `Capo` -> item capo. `NotesText` -> item notes.
  - `SectionOrder` -> item arrangement override (same unconfirmed format as songs).
  - `ItemType` 1 = song. Other types (assumed: text/notes items with `Content`) -> import as a setlist text item if supported, otherwise warn.
  - Skip `Deleted = 1`.

## Import UX
1. MD picks a `.sbpbackup` file (Host app or PWA). Unzip in the browser (use `fflate` or `JSZip`), read only `dataFile.txt` and `dataFile.hash`.
2. Verify the MD5 and parse. Show a **preview**: N songs, N sets, N folders, songs whose title already exists (matched by `SyncId` first, then normalized title + artist), and warnings.
3. Per-conflict choice: skip / overwrite / keep both. Default is skip.
4. Import in one transaction and show a summary report.
5. Unit-test with a synthetic fixture that covers: `{c:}` sections, a repeated section, a header block, slash chords, a deleted song, a set with `keyOfset`, and folders.

## Open questions (confirm with a second sample backup)
- `SectionOrder` string format (song-level and set-item-level). It was empty in every record.
- `_folders` contents when a song is in a folder (assumed: an array of folder `Id`s).
- How **minor keys** are encoded in `key` (possibly a separate range such as 12-23, or unrelated to minor). The sample has no song saved in a minor key.
- Non-song set item types (`ItemType` other than 1).

Until these are confirmed, the importer must handle unexpected values gracefully: log them, keep raw values in an `import_raw` JSON column, and never crash.
