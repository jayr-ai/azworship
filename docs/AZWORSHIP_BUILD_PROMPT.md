# AZWorship - Build Prompt for Claude Code

> Paste everything below this line into a fresh Claude Code session, run from an empty folder (for example `~/Documents/ds-work/azworship`).

---

You are building **AZWorship**, a private chord-chart and live-performance app for a church worship team of about 10 musicians (it must scale to 20-30 at once). It replaces a paid single-seat app (SongbookPro) so the whole team can use it for free. The Music Director (MD) edits songs on a MacBook; the team views them on a mix of **Android phones and iPhones**.

Work in phases. **Finish Phase 1, show me, and wait for my approval before starting Phase 2.** Same between Phase 2 and Phase 3. Ask me before any decision that is not covered here. Write plain hyphens in all UI copy and docs, never em or en dashes.

## 0. Hard constraints

1. **Zero cost, no App Store.** No Apple Developer account, no Google Play listing. Everything must install for free.
2. **Works offline.** Members must be able to read their library and setlists with no internet. Live Mode must work with **no internet at all**, only a local Wi-Fi network.
3. **No branding** of any church. App name is "AZWorship" only.
4. Do **not** scrape or integrate Ultimate Guitar or any chord site. Songs come from typing, pasting, or importing files.
5. Keep all secrets out of the repo (`.env`, never committed). Create a **private** GitHub repo.

## 1. Architecture (decided - follow this)

Three pieces, one shared TypeScript/React codebase (monorepo with pnpm workspaces is fine):

### A. AZWorship app (PWA) - for every member
- React + TypeScript + Vite, installable PWA ("Add to Home Screen") on iOS Safari and Android Chrome. This is how iPhones get the app for free.
- Hosted on **GitHub Pages** (HTTPS).
- Offline-first: full library, setlists, arrangements and personal settings cached in **IndexedDB** (use Dexie). Service worker precaches the app shell.
- Optional later extra: an Android APK via Capacitor, built from the same code. Not required for v1.

### B. Cloud sync backend
- **Supabase free tier** (Postgres + Auth + Row Level Security + Edge Functions). No Cloudflare, no Railway, no paid services.
- Auth: the MD signs in with email magic link. Members join the team with a **team invite code** plus their display name (Supabase anonymous auth linked to a `members` row is fine). Roles: `director`, `editor`, `member`.
- RLS: only `director`/`editor` can write songs, arrangements and setlists. Members can read team data and write only their own private notes and settings.
- Sync model: local IndexedDB is the source of truth on each device; a **Sync** button (plus auto-sync on app open and when back online) pulls changes since the last `updated_at` and pushes the user's own writes. Show "3 songs updated" style feedback. Last-write-wins with version history is acceptable.

### C. AZWorship Host (Mac desktop app) - Live Mode server
- Electron app for macOS (unsigned build is fine, I will right-click > Open the first time). It contains the full editor app plus a local server.
- Local server: Node + `ws` WebSocket server + static file server on a fixed port (default 7777), bound to the LAN.
- **Why this design:** a browser page loaded over HTTPS (GitHub Pages) is blocked from opening `ws://192.168.x.x` (mixed content). So the Mac serves its own **Live client page over local HTTP**, and phones open that page directly from the Mac. No internet and no certificates needed.
- Join flow: the Host shows a **QR code** encoding `http://<mac-lan-ip>:7777/live?s=<session-code>` plus a 6-digit session code. In the PWA, "Join Live" opens the QR scanner (or code entry) and navigates to that URL, passing the member's name, role view and theme settings in the URL hash so the live view looks like their own app. A visiting musician with no app can simply scan the QR with the phone camera (guest mode).
- Host keeps a local copy of the whole library (synced from Supabase when online) so it can deploy any song offline.
- Advertise via Bonjour (`azworship.local`) as a nice-to-have, but always show the IP-based QR because Android browser mDNS is unreliable.

### Network guidance (put in README)
- Church routers often have **client/AP isolation**, which blocks phone-to-laptop traffic. Add a "Network test" screen in the Host that tells the MD whether phones can reach it.
- Recommended setup: a dedicated travel router (for example a GL.iNet model) that lives in the team bag, internet optional, with a **DHCP reservation** so the Mac always gets the same IP. Document both setups: church Wi-Fi and travel router.

## 2. Data model (starting point, refine as needed)

- `teams` (id, name, invite_code)
- `members` (id, team_id, user_id, display_name, role, instrument, default_view)
- `songs` (id, team_id, title, artist, original_key, bpm, time_signature, language [English/Tagalog/other], tags[], ccli_number, reference_url, content_chordpro, created_by, updated_at, deleted_at)
- `song_versions` (id, song_id, content_chordpro, metadata_json, edited_by, created_at) - every save creates one; restore supported
- `arrangements` (id, song_id, name, sequence_json e.g. `[{"section":"Bridge"},{"section":"V1"},{"section":"C","repeat":2}]`, is_default)
- `setlists` (id, team_id, name, service_date, notes, published, updated_at)
- `setlist_items` (id, setlist_id, position, song_id, arrangement_id, key_override, leader_member_id, notes)
- `singer_key_profiles` (id, member_id, song_id, key)
- `notes` (id, song_id, author_id, visibility [shared/private], anchor_section, body)
- `roster` (id, setlist_id, member_id, instrument, status [invited/confirmed/declined])
- `push_subscriptions` (id, member_id, subscription_json)

Song content is stored as **ChordPro** (`[G]Amazing [C]grace`, `{start_of_chorus}` / `{soc}`, `{comment}` etc.). Sections must be parseable into named blocks (Intro, V1, V2, Pre-Chorus, Chorus, Bridge, Tag, Instrumental, Outro, custom).

Personal settings (theme, font sizes, capo, view preset, metronome options) live **only on the device** (IndexedDB), never overwritten by sync.

## 3. Feature spec

### Baseline (parity with SongbookPro)
- Song view: title, key, artist, BPM header; lyrics with chords above the words; pinch/zoom and font size controls; auto-scroll with speed control; full-screen mode; keep the screen awake (Screen Wake Lock API).
- Transpose up/down and capo, with correct sharp/flat spelling per key; chord diagrams for guitar and piano (tap a chord to see it).
- Song editor: ChordPro text editor with live preview and a toolbar to insert sections and chords.
- Library: search, sort, filter by tags/key/language/folder; folders.
- Sets (setlists): create, reorder by drag, swipe through songs in order.
- Settings: Interface, Song Display, Live Buttons, Pedals and Controllers, Chord Diagrams, Printing, Backup and Sync (mirror these sections).
- Backup: export/import the whole library as a JSON file.

### F1. Team library sync
As in Architecture B. MD and editors edit; members get updates via Sync button and auto-sync. Version history with "restore this version".

### F2. Flashing metronome
- BPM input, tap tempo, time signatures (2/4, 3/4, 4/4, 6/8, 12/8, custom).
- Visual flash: full screen or border-only, user-chosen colors; **beat 1 accent color differs** (default white on 1, green on others). Flash strength and duration adjustable.
- Audio click on/off (Web Audio API with look-ahead scheduling, never `setInterval` timing), accent sound on beat 1.
- Vibration on each beat where supported (Android). Camera **torch** flash where supported (Android Chrome via `MediaStreamTrack` torch constraint). Detect support and hide these on iOS rather than failing.
- Song BPM and time signature prefill the metronome.
- In Live Mode, all devices flash **in sync** with the Host (see F6 clock sync).

### F3. Arrangements
- Parse song into sections; show them as chips.
- Drag-and-drop builder to create an order like `Bridge -> V1 -> C -> V2 -> C x2 -> Tag`, with repeat counts; quick text shorthand input `B V1 C V2 C*2 T` also works.
- Multiple named arrangements per song, one default.
- Setlist items can pick an arrangement and override key.
- Display modes: "follow arrangement" (sections rendered in arrangement order, repeats shown as "x2" badges, not duplicated text unless the user turns that on) or "full song with arrangement strip on top".

### F4. Shared setlists
- MD creates and **publishes** a setlist; members see it after sync. Each item shows key, arrangement, BPM, leader, notes.
- Unpublished setlists are visible only to director/editors.

### F5. Personal themes
- Light, dark, high-contrast stage mode, plus a custom theme editor (background, lyric color, chord color, section label color, highlight color), font family, lyric size, chord size, line spacing, chords bold/normal.
- A few built-in presets. Stored per device only.

### F6. Live Mode (the headline feature)
Host (Mac) controls; connected phones follow in real time over the local network.
- **Start Live Session** on Host -> QR + 6-digit code shown, large enough to scan from a few meters.
- **Presence panel:** list of connected devices with name, instrument, view preset, and a check mark when each has received the current state. Support at least 30 clients.
- **Go Live / Deploy:** whatever song the MD selects and presses "Deploy" appears on every follower immediately. MD can prepare a song privately (a "preview" pane) and deploy only when ready, which is the core use case: the pastor starts an unplanned song, the MD prepares it, then deploys.
- **Live setlist:** MD can push the whole setlist; followers see "Now" and "Next".
- **Section highlight:** MD taps the current section; it highlights and auto-scrolls on all followers.
- **Cue banners** (big, high-contrast, auto-dismiss after a few seconds or on next cue): REPEAT CHORUS, GO TO BRIDGE, LAST TIME, SOFT, BUILD, KEY UP, HOLD / VAMP, ENDING, plus custom cues the MD defines. Keyboard shortcuts on the Mac for each.
- **Follow / Free:** a member can unlock to browse ahead; a persistent "Back to Live" button returns them.
- **Per-member display is preserved:** the MD controls *what* is shown; each member's view preset, capo, transpose-for-capo and theme control *how* it is shown.
- **Live key changes:** if the MD changes key, followers update (respecting each person's capo).
- **Synced metronome:** Host broadcasts tempo, time signature and a beat-zero timestamp; clients estimate clock offset with an NTP-style ping exchange (several samples, take the lowest round trip) so flashes land together.
- **Resilience:** clients auto-reconnect with backoff, keep showing the last state while disconnected, and resync full state on reconnect. Host restart restores the session code.
- Protocol: JSON messages with a `type` and monotonically increasing `seq`; the server always holds the full current state and sends a snapshot on join. Document the message types.

### P1-P17 Premium features
1. **MD Cue buttons** - covered in F6.
2. **Live section highlight** - covered in F6.
3. **Next Up preview** - small strip showing next section and next song on followers.
4. **Projector / lyrics output** - a `/display` page served by the Host for the projection laptop or a TV: lyrics only, large text, current section, follows the MD, black-screen and logo-screen buttons. Theming for background color/image and font. Show a CCLI license number field in settings for the footer.
5. **Stage confidence monitor** - a `/stage` page: current section lyrics huge, next line preview, clock, cue banners.
6. **Role-based view presets** - Vocalist (lyrics only), Guitar (chords + capo), Keys (full chords), Bass (root notes, optional Nashville numbers), Drums (section map, BPM, time signature, cues only). Selectable per device.
7. **Personal capo / transpose** - each member can view in a capo shape without changing the song's key for others.
8. **Singer key profiles** - store each singer's key per song; when a setlist item has a leader, auto-apply their key (MD can override).
9. **Import / migration** - import ChordPro (.cho, .chordpro, .pro), OnSong, plain text with chords above lyrics, PDF text extraction, and a **SongbookPro backup (.sbpbackup)**. The SongbookPro format has already been reverse-engineered from a real backup. Follow `docs/SONGBOOKPRO_BACKUP_FORMAT.md` exactly: key numbering, `{c: ...}` section headers, set item key offsets, which files to ignore (never read `settings.hive`), and the import preview flow. Its "Open questions" are unconfirmed, so handle unknown values gracefully and do not guess. The real sample backup is at the Music Director's Mac (pass it via `SBP_SAMPLE`). Use it for a manual end-to-end check only. Never copy it into the repo or commit it.
10. **Smart paste** - paste chords-over-lyrics text from anywhere; detect chord lines vs lyric lines and section headings, convert to ChordPro, show a preview to confirm.
11. **Rich song metadata** - key, BPM, time signature, theme tags, language, CCLI number, reference link (YouTube), last used date and usage count computed from setlists; "not used in 8+ weeks" filter. CSV import for bulk metadata from a Google Sheet export.
12. **Team roster and notifications** - assign members per setlist with confirm/decline; Web Push notification when a setlist is published or changed (iOS requires the PWA to be installed to the Home Screen, iOS 16.4+; explain this in-app). Sending via a Supabase Edge Function with VAPID keys.
13. **Rehearsal mode** - per-song reference link opener, loop a section of an arrangement with the metronome, practice tempo slider.
14. **Pads** - ambient pad in the current key, synthesized with Web Audio (no licensed samples), volume and tone controls, crossfade when the song or key changes; option to upload your own pad audio files per key.
15. **Pedals and controllers** - Bluetooth page-turner pedals (they send keyboard events) mapped to next/previous page, next/previous section, next song; configurable key mapping screen. On the Host, the same mapping drives Live Mode.
16. **Shared vs private notes** - MD notes visible to all ("guitar only on V1"); members' highlights and notes private; both anchored to sections.
17. **PDF / print export** - chord chart, lyrics-only, and Nashville number chart; whole setlist as one PDF.

## 4. Phases and acceptance criteria

### Phase 1 - Core app + cloud sync
Scope: monorepo setup, PWA shell, Supabase schema + RLS + auth, library, ChordPro editor and renderer, transpose/capo, chord diagrams, arrangements (F3), setlists (F4), sync (F1), themes (F5), metronome (F2 without live sync), JSON backup, smart paste (P10), basic imports (ChordPro/plain text), and the **SongbookPro .sbpbackup importer** (moved up from P9 so the existing library comes over on day one).
Done when:
- I can install the PWA on an iPhone and an Android phone from the GitHub Pages URL.
- I edit a song on the Mac; after pressing Sync the phone shows the change; airplane mode on the phone still shows the library.
- A member account cannot edit songs (verify RLS with a test).
- Metronome flash is visibly steady at 60, 120 and 180 BPM; beat 1 accent works.
- An arrangement `B V1 C V2 C*2` renders correctly and a setlist can override it.
- Importing the real SongbookPro sample backup brings in all 10 songs, 2 sets and 3 folders. Keys are correct (Amazing Grace = D, Wont Stop Now = A original / D with shift), sections come from the `{c: ...}` headers, and the "Easter" and "Apr 12" setlists keep their order and key offsets.

### Phase 2 - Live Mode
Scope: Electron Host, local server, QR join, guest mode, presence, deploy, live setlist, section highlight, cue banners, follow/free, synced metronome, reconnect, network test screen, P1-P3, P5, P15.
Done when:
- With the Mac and phones on a Wi-Fi network with **no internet**, phones join by QR and follow song changes in under 300 ms.
- A song created on the Host while offline can be deployed and appears on all phones.
- Turning a phone's Wi-Fi off and on reconnects it to the current state automatically.
- Metronome flashes on 3 devices look in sync to the eye.
- Include a load test script that simulates 30 clients.

### Phase 3 - Premium
Scope: P4, P6, P7, P8, P9 (remaining imports: OnSong, PDF; plus SongbookPro open questions once a second sample confirms them), P11, P12, P13, P14, P16, P17, optional Android APK via Capacitor.

## 5. Engineering rules
- TypeScript strict. Shared packages for: ChordPro parser/renderer, transposition, arrangement logic, live protocol types.
- Unit tests (Vitest) for the parser, transposer (including enharmonic spelling and capo), arrangement shorthand parser, smart paste detector, and live state reducer. Playwright smoke test for the PWA.
- Dates: format local dates without `toISOString()` round-trips (avoid UTC shifting the service date).
- Mobile-first, large touch targets, usable one-handed on stage, fast in low light.
- README: setup, Supabase project creation steps, env vars, how members install the PWA on iOS and Android, how to run the Host, network setup (church Wi-Fi vs travel router), and troubleshooting client isolation.
- Commit in small logical steps. Do not push secrets. Do not deploy anything public beyond the GitHub Pages PWA without asking me.

Start by restating your understanding in a short summary, list any questions, then scaffold Phase 1.
