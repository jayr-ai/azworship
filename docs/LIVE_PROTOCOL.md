# AZWorship Live protocol (v1)

Transport: WebSocket at `ws://<host>:7777/ws`, JSON text frames. Source of truth: `packages/core/src/live.ts`.

The server holds the full `LiveState` and sends a complete snapshot on join and after every change
(`seq` increases by 1 per change). Snapshots are small (a song chart is a few KB), so there are no deltas
to get out of step: a phone that missed messages is correct again after the next snapshot.

## Client -> server

| type | from | fields | meaning |
|---|---|---|---|
| `hello` | all | `protocol, role ('host'/'follower'/'stage'), session, clientId, name, instrument, view` | First message. `host` is only accepted from the Mac itself (loopback). Followers must send the current session code. |
| `ping` | all | `t0` (client ms) | Clock sync. Answered with `pong`. |
| `ack` | all | `seq` | "I am showing this state". Drives the check marks in the Host presence panel. |
| `status` | follower | `following` | Follow / Free mode, shown to the Host. |
| `cmd` | host | `cmd: HostCommand` | Changes the live state (below). |
| `newSession` | host | | New session code; connected followers are told to rescan. |

`HostCommand`: `deploy {song, key?, section?}`, `setlist {name, items, index?}`, `goto {index}`, `section {section}`,
`key {key}`, `cue {text|null, tone}`, `metro {running, bpm?, timeSignature?}`, `blank {blank}`, `clear`.

## Server -> client

| type | fields | meaning |
|---|---|---|
| `welcome` | `clientId, host, state, serverTime` | Join accepted, full snapshot. |
| `state` | `state` | Full snapshot after a change. |
| `pong` | `t0, t1` (server ms) | Clock sync answer. |
| `presence` | `clients[], netTests[]` | To hosts only: connected devices and Network test hits. |
| `error` | `code ('bad-session'/'not-host'/'bad-message'/'protocol'), message` | `bad-session` ends the follower's session (scan the new code). |

## Clock and metronome

Each client sends a burst of pings on connect (and when the screen wakes), then one every 15 s.
`offset = t1 - (t0 + t3) / 2` from the sample with the lowest round trip. The metronome is
`{running, bpm, timeSignature, startAt}` where `startAt` is server time of beat 1, set 600 ms in the future when
started, so every phone flashes on `startAt + n * 60000 / bpm` in its own clock (`server time - offset`).

## Sections

`section` is the index of a block in the song's live order: one block per arrangement entry (repeats such as
`C x2` are one block), or one per chart section when there is no arrangement. Followers always render the
Host's arrangement this way in Live Mode so indexes match on every device.

## Resilience

- Session codes are 3 digits (100-999). Followers remember the last code (localStorage) for one-tap rejoin.
- Clients ping every 4 s; a connection with no message for 12 s is treated as dead and replaced, even if the
  socket still reports open (common after a phone switches or drops Wi-Fi). Coming back online or to the
  foreground triggers an immediate check.
- Followers reconnect with backoff (0.4 s up to 5 s), right away when the network comes back or the screen wakes,
  and keep showing the last state (also saved in localStorage) while disconnected.
- The server pings every 10 s and drops devices that vanished, so presence is honest.
- The session code and last state are saved to disk; restarting the Host restores them.
