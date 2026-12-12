# AZWorship

Chord charts, arrangements, setlists, a flashing metronome and team sync for a church worship team.
It's a free installable web app (PWA): no App Store, works offline, and runs on iPhone, Android and Mac.

**Status: Phase 2** (core app + cloud sync + offline Live Mode from the Music Director's Mac). Phase 3 (premium features)
is specified in [docs/AZWORSHIP_BUILD_PROMPT.md](docs/AZWORSHIP_BUILD_PROMPT.md).

## What's in Phase 1

- Song library: search (titles, artists, lyrics, tags), folders, tags, key/language filters, "not used in 8+ weeks"
- Chord charts in ChordPro, rendered with chords above the lyrics; tap a chord for a guitar or piano diagram
- Transpose, personal capo (per device), Nashville numbers, lyrics-only mode, font sizes, two columns, auto-scroll
- Song editor with live preview, section buttons, "Fix pasted text", and version history with restore
- **Arrangements**: drag-and-drop chips or shorthand (`B V1 C V2 C*2 T`), several per song, one default
- **Setlists**: date, notes, drag to reorder, per-song key, arrangement and notes, publish to the team, swipe/pedal through songs
- **Metronome**: full-screen or border flash on every beat (beat 1 in a different color), click sound, tap tempo, time signatures,
  vibration and camera-flashlight blink on Android
- **Personal themes**: dark, light, stage, sepia, midnight or fully custom colors, fonts and sizes (each device keeps its own)
- **Imports**: SongbookPro backup (`.sbpbackup`), ChordPro, plain text with chords, paste from anywhere, AZWorship JSON backup
- **Team sync** (Supabase, free tier): the director and editors edit; members get updates with the Sync button or automatically
- Bluetooth page-turner pedals (learn any key), screen stays awake on song pages

## Live Mode (Phase 2)

The Music Director's Mac runs **AZWorship Host**. Phones follow it over the local Wi-Fi, **no internet needed**:

- **Deploy**: prepare any song privately in the Preview pane (key, arrangement), press **Deploy** (or Enter) and it appears on every phone.
  This is how an unplanned song is handled: the pastor starts it, you find it, deploy.
- **Live setlist** with Now/Next on every phone; ←/→ (or a pedal) moves through it.
- **Section highlight**: tap V1, C, B… on the Mac; the section lights up and scrolls into view on every phone.
- **Cue banners**: REPEAT CHORUS, GO TO BRIDGE, LAST TIME, SOFT, BUILD, KEY UP, HOLD / VAMP, ENDING (keys 1-8), plus your own.
- **Synced metronome**: every phone flashes on the same beat (clocks are matched NTP-style). Click sound optional per phone.
- **Key changes** go live; each member's own capo, theme, text size and chord view still apply.
- **Follow / Free**: a member can browse ahead; **Back to Live** returns them.
- **Stage display** (`/stage`): huge lyrics of the current section, next line, clock and cues for a tablet or TV.
- **Presence**: who is connected, their instrument, and a ✓ when their screen shows the latest change.
- Phones reconnect by themselves (Wi-Fi off/on, screen lock, a connection that silently died) and the Host restores
  its session after a restart. The session code is a **3-digit number**.
- **Projector**: the Host's 📽 Projector button opens a lyrics-only screen for the congregation (full screen on a
  second display), or open `http://<mac-ip>:7777/display` on the projection laptop. Lyrics / Black / Logo from the Host.
- **Views by instrument** (phone ▸ Aa): Guitar/Keys chords, Vocals lyrics, Bass root notes, Drums song map, Numbers.
- **Section notes**: on a song, ⚙︎ ▸ 📝 Notes ▸ + Note. Private notes (🔒) stay on that device and come along when
  you join Live; team notes (📌, editors) are saved in the song and everyone sees them, in Live too.
- **Singer keys**: in a song's Details, add each leader's key (e.g. Mika = A). In a setlist, choose the **Worship
  leader** and tap **Use their keys**, or pick "Sung by" per song.
- **Print / PDF**: 🖨 on a song (⚙︎ menu) or a setlist: chord chart, lyrics only or numbers, 1 or 2 columns, with a
  cover page for setlists. Choose "Save as PDF" in the print window.
- **Rehearse** (🎧 on a song): plays the song's YouTube reference, slows it to 50-90%, loops any part (A / B, save
  named loops on this device) and opens the metronome at the matching practice tempo. Members can paste their own
  practice link if the song has none.
- **More imports** (Add songs): OnSong files (title, artist, Key, Tempo, CCLI, and the Flow line becomes the
  song order), ChordPro and text files, PDF charts (Paste / PDF: chords are placed over the right words even in
  proportional fonts; scanned PDFs have no text and cannot be read), and Song details (CSV): download your list,
  fill in BPM, keys, CCLI, links and tags in a spreadsheet, bring it back. Songs match by title; lyrics are never
  changed; missing songs can be added.
- **Pads** (〰 on a song, or the Pad row on the Host): an ambient pad in the song's key, made in the app (works
  offline). Warm / Airy / Bright, volume, keeps playing between songs, crossfades to a new key, fades out on Stop.
  On the Host it follows the live key; press P to start or stop.
- **Rejoin Live** (one tap): after joining once, the app's Songs screen and Live tab show **Rejoin Live**, which goes
  straight back in, no code or scan. It works until the Music Director makes a new session code; then members type the
  new 3-digit number on the live page (or scan the new QR).

### Install the Host on the Mac

```bash
npm install
npm run host:dist     # builds apps/host/release/AZWorship Host-<version>-arm64.dmg (Apple Silicon)
```

Open the .dmg and drag **AZWorship Host** to Applications. The app is not signed (no paid Apple account), so the
first time: right-click the app → **Open** → **Open**. If macOS asks whether it may accept incoming network
connections, choose **Allow** (phones cannot connect otherwise).

The Host has its own copy of the library. In the Host: **Edit library** → Settings → Team & Sync → Music Director sign in.
Supabase emails a link; right-click **Sign in** in the email → **Copy Link** → paste it into the box. Then Sync.
Songs can also be added on the Host while offline and deployed straight away.

For testing without Electron: `npm run host:serve` (console at http://localhost:7777/#/host).
Load test: `npm run host:loadtest -- --clients 30` with the Host running.

### Joining from a phone

- **Members**: AZWorship → **Live** tab (or Join Live) → scan the QR code on the Mac. Their theme, text size and
  chord view come along.
- **Guests** (visiting musicians, no app): scan the QR with the phone camera, type a name, done. To rejoin they reopen
  that page (or the Mac's address) and it reconnects to the last session.

The live page is served by the Mac over plain HTTP (`http://<mac-ip>:7777/live?s=CODE`). That is deliberate: the
installed app is on HTTPS and browsers block HTTPS pages from talking to a local `ws://` address.

### Network setup

Phones and the Mac must be on the **same Wi-Fi**. Use **Network test** in the Host: scan its QR with a phone;
if the phone shows ✅ the network is fine.

- **Church Wi-Fi**: works if the router does not use *client / AP isolation* (common on guest networks). If the
  Network test fails, ask for isolation to be turned off for that network, or use a travel router.
- **Travel router (recommended)**: a small router that lives in the team bag (for example a GL.iNet model),
  no internet needed. In its admin page add a **DHCP reservation** for the Mac so it always gets the same address
  (the QR code then never changes between Sundays). Everyone joins that Wi-Fi during the service.
- Screen sleep: on the live page the screen is kept awake with a silent video where the browser allows it.
  If a phone still dims, raise its Auto-Lock time for the service.

Protocol details: [docs/LIVE_PROTOCOL.md](docs/LIVE_PROTOCOL.md).

## Project layout

```
packages/core     Pure TypeScript: chords, transposing, ChordPro parser, arrangements, smart paste, SongbookPro importer
apps/web          React + Vite PWA (IndexedDB via Dexie for offline data), incl. Live follower, stage and Host console
apps/host         AZWorship Host: Live server (Node + ws) and the Electron Mac app
supabase/         Database schema with row-level security, plus a local check of the security rules
docs/             Build prompt (all phases) and the SongbookPro backup format spec
```

## Run it locally

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit tests for packages/core
npm run test:db      # runs the Supabase schema in PGlite and checks the security rules
npm run build        # production build in apps/web/dist
```

To check the importer against a real SongbookPro backup (never commit backups; `*.sbpbackup` is git-ignored):

```bash
SBP_SAMPLE="/path/to/SongbookPro Backup.sbpbackup" npx vitest run real-backup
```

Without Supabase settings the app runs fully on one device ("Local only").

## Cloud sync setup (one time, about 10 minutes)

1. Create a free project at [supabase.com](https://supabase.com) (any region close to you; Singapore for the Philippines).
2. **SQL Editor** → paste all of [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql) → **Run**.
3. **Authentication → Sign In / Providers**: make sure **Email** is on, and turn on **Allow anonymous sign-ins**
   (team members join with an invite code, no email needed).
4. **Authentication → URL Configuration**: set **Site URL** to the app address (e.g. `https://jayr-ai.github.io/azworship/`).
   The director signs in with the link in Supabase's standard email; open it on the same device and browser.
   (The free built-in email can't be customised. With custom SMTP you can add `{{ .Token }}` to the Magic Link template
   and use the optional 6-digit code box instead, handy on iPhone where email links open Safari.)
5. **Project Settings → API Keys**: copy the Project URL (`https://<project-ref>.supabase.co`, the ref is in the dashboard address) and the Publishable key (or legacy `anon` key) into `apps/web/.env`
   (copy `apps/web/.env.example`). For the hosted app, add them as GitHub repository secrets
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. The anon key is meant to be public; the row-level security rules protect the data.
6. In the app: **Settings → Team & Sync → Music Director sign in** → open the emailed link → **Create team**.
   Your songs upload, and an invite code appears.
7. Team members: open the app → **Settings → Team & Sync → Join a team** → name + invite code.

Roles: **Director** (you: everything, manage members, change the invite code), **Editor** (edit songs and setlists),
**Member** (read only; sees published setlists only). Change roles in Settings → Team & Sync.

## Team roster and notifications setup (one time, about 5 minutes)

Needs the cloud sync setup above. Three steps in the Supabase dashboard:

1. **Tables.** SQL Editor > New query > paste all of `supabase/migrations/002_roster_push.sql` > Run.
2. **Secrets.** Edge Functions > Secrets > add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` with the values from
   `supabase/.secrets/vapid-keys.txt` (made on the MD's Mac; never committed). The public key is also in
   `apps/web/src/push.ts`; if you ever make a new pair, change both.
3. **Function.** Edge Functions > Deploy a new function > Via Editor > name it `notify` > replace the sample code
   with all of `supabase/functions/notify/index.ts` > Deploy. Leave "Verify JWT" on.

Then on each phone: Settings > Team & Sync > Turn on notifications > Send a test. On iPhone/iPad (iOS 16.4+)
AZWorship must be added to the Home Screen first; the app explains how.

How it is used:
- **MD, on a setlist:** "Team for this service" > add people (their instrument is filled in) > **Ask N people**.
  The tally shows ✅ confirmed, ❔ waiting, ❌ can't make it (with their note). **Remind** re-sends to whoever
  has not answered. Ticking Published offers **Notify everyone**; later **Notify team of changes**.
- **Members:** the request card on the Sets page: **I'm in** or **Can't make it** (optional note). The MD gets a
  notification either way.
- Free tier: notifications are sent by the Edge Function (500,000 free calls a month); no other services.

## Harmony parts for backup vocals

Open a song, then **🎶 Harmony** (or ⚙ → Make harmony parts).

1. **Melody in:** choose an MP3 of the song (the app finds the lead vocal's notes and the recording's key; play it back to check, tap Verse / Chorus as it plays), or the lead singer sings the melody once into the app (best: quiet room, optional click + count-in, tap Verse / Chorus as each part starts), or import a MIDI file.
2. **Harmony out:** the app writes parts that fit the song's chords: worship style (high + low harmony) or SATB (alto, tenor, bass). Fix any note on the note grid (tap a note: ▲▼ pitch, ◀▶ timing, ⇤⇥ length), export a MIDI file.
3. **Practise:** each singer picks their part. Mix steps: 1 Learn (your part loud), 2 Blend, 3 On your own (your part off). Speed 50-100% without changing the key, loop a section, piano or choir "ooh" sound, and **Check my pitch** (green dots = on your note; headphones recommended).

Parts follow the song's current key. If they came from a recording, practise over that recording too (at any speed, the key stays); each singer adds their own copy of the file on their device. Turn the recording off to sing the parts in your chart's key. Directors and editors make parts; everyone can practise.

**One-time setup to share parts with the team:** Supabase → SQL Editor → paste `supabase/migrations/003_harmonies.sql` → Run (if you ran it before, run it again: it gained a column). Until then parts stay on the device that made them.

## Hosting (GitHub Pages)

`.github/workflows/deploy.yml` tests, builds and deploys on every push to `main`.
Repository settings → Pages → Source: **GitHub Actions**. Set the `BASE_PATH` variable to `/` if you use a custom domain.
Note: GitHub Pages on a **private** repository needs a paid GitHub plan; a public repository is free (song data lives in
Supabase, not in the repo).

## Installing on phones (free)

- **iPhone**: open the app link in **Safari** → Share → **Add to Home Screen**.
- **Android**: open in **Chrome** → ⋮ → **Install app** (or Add to Home screen).
- **Mac**: Chrome/Edge → install icon in the address bar, or Safari → File → Add to Dock.

After the first open, the app and the downloaded songs work with no internet.

## Known limits (Phase 1)

- Vibration and the flashlight blink work on Android only (iOS does not allow web apps to use them). The screen flash works everywhere.
- If a setlist is unpublished after members synced it, they keep their copy until they sign out.
- SongbookPro import: section order, folder membership and minor-key numbers are not confirmed yet (none in the sample backup).
  The importer keeps the raw values and warns instead of guessing. See [docs/SONGBOOKPRO_BACKUP_FORMAT.md](docs/SONGBOOKPRO_BACKUP_FORMAT.md).
