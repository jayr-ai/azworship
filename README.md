# AZWorship

Chord charts, arrangements, setlists, a flashing metronome and team sync for a church worship team.
It's a free installable web app (PWA): no App Store, works offline, and runs on iPhone, Android and Mac.

**Status: Phase 1** (core app + cloud sync). Phase 2 (offline Live Mode controlled from the Music Director's Mac) and
Phase 3 (premium features) are specified in [docs/AZWORSHIP_BUILD_PROMPT.md](docs/AZWORSHIP_BUILD_PROMPT.md).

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

## Project layout

```
packages/core     Pure TypeScript: chords, transposing, ChordPro parser, arrangements, smart paste, SongbookPro importer
apps/web          React + Vite PWA (IndexedDB via Dexie for offline data)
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
