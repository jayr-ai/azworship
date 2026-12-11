import { describe, expect, it } from 'vitest';
import {
  applyCommand, decodeJoinPrefs, encodeJoinPrefs, estimateClock, initialLiveState, makeSessionCode, nextBeat, nextUp,
  METRO_LEAD_MS, type LiveSong,
} from '../src/live';

const song = (id: string, key = 'G', bpm: number | null = 70): LiveSong => ({
  id, title: id, artist: '', key, bpm, timeSignature: '4/4', content: '{c: Verse 1}\n[G]Hello', sequence: null,
});

describe('live protocol', () => {
  it('deploys a song and bumps seq', () => {
    const s0 = initialLiveState('ABC234', 0);
    const s1 = applyCommand(s0, { type: 'deploy', song: song('a', 'G', 90), key: 'A' }, 10);
    expect(s1.seq).toBe(1);
    expect(s1.song?.id).toBe('a');
    expect(s1.key).toBe('A');
    expect(s1.metro.bpm).toBe(90);
    expect(s1.index).toBeNull();
  });

  it('tracks Now/Next through a setlist and deploys outside it', () => {
    let s = initialLiveState('ABC234', 0);
    s = applyCommand(s, { type: 'setlist', name: 'Sunday', items: [
      { song: song('a'), key: 'A' }, { song: null, text: 'Prayer', key: null }, { song: song('b', 'D'), key: null },
    ], index: 0 }, 1);
    expect(s.song?.id).toBe('a');
    expect(s.key).toBe('A');
    expect(nextUp(s)?.text).toBe('Prayer');
    s = applyCommand(s, { type: 'goto', index: 1 }, 2);
    expect(s.song).toBeNull();
    expect(s.text).toBe('Prayer');
    s = applyCommand(s, { type: 'goto', index: 2 }, 3);
    expect(s.key).toBe('D');
    expect(nextUp(s)).toBeNull();
    // unplanned song: index cleared, setlist kept
    s = applyCommand(s, { type: 'deploy', song: song('z') }, 4);
    expect(s.index).toBeNull();
    expect(s.setlist?.items).toHaveLength(3);
    // deploying a song that is in the setlist snaps back to that item
    s = applyCommand(s, { type: 'deploy', song: song('a') }, 5);
    expect(s.index).toBe(0);
  });

  it('ignores no-op commands and out of range goto', () => {
    const s0 = applyCommand(initialLiveState('X', 0), { type: 'deploy', song: song('a') }, 1);
    expect(applyCommand(s0, { type: 'section', section: null }, 2)).toBe(s0);
    expect(applyCommand(s0, { type: 'goto', index: 3 }, 2)).toBe(s0);
    expect(applyCommand(s0, { type: 'key', key: 'G' }, 2)).toBe(s0);
  });

  it('metronome start schedules beat 1 in the future and keeps phase on stop/start of same tempo', () => {
    let s = applyCommand(initialLiveState('X', 0), { type: 'metro', running: true, bpm: 120 }, 1000);
    expect(s.metro.startAt).toBe(1000 + METRO_LEAD_MS);
    const b = nextBeat(s.metro, 1000 + METRO_LEAD_MS + 1);
    expect(b.n).toBe(1);
    expect(b.at).toBe(1000 + METRO_LEAD_MS + 500);
    s = applyCommand(s, { type: 'metro', running: true, bpm: 130 }, 5000);
    expect(s.metro.startAt).toBe(5000 + METRO_LEAD_MS);
  });

  it('clock estimate uses the fastest round trip', () => {
    const est = estimateClock([
      { t0: 0, t1: 1080, t3: 100 },
      { t0: 200, t1: 1210, t3: 220 },
    ])!;
    expect(est.rtt).toBe(20);
    expect(est.offset).toBe(1000);
  });

  it('session codes and join prefs round-trip', () => {
    expect(makeSessionCode()).toMatch(/^[1-9]\d{2}$/);
    expect(makeSessionCode(() => 0, '100')).not.toBe('100');
    for (let i = 0; i < 200; i++) expect(Number(makeSessionCode())).toBeGreaterThanOrEqual(100);
    const p = { name: 'Mika (keys) ñ', theme: 'stage' };
    expect(decodeJoinPrefs(encodeJoinPrefs(p))).toEqual(p);
    expect(decodeJoinPrefs('%%%')).toBeNull();
  });
});
