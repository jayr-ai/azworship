import { useEffect, useRef } from 'react';
import { useLocal } from './prefs';
import type { TeamSession } from './repo';

export function useSession(): TeamSession | null {
  return useLocal<TeamSession | null>('session', null);
}

/** Local-only devices can edit everything; in a team only director/editor can. */
export function useCanEdit(): boolean {
  const s = useSession();
  return !s || s.role === 'director' || s.role === 'editor';
}

/** Keep the screen on while mounted (Screen Wake Lock API, where supported). */
export function useWakeLock(enabled = true) {
  const lock = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let active = true;
    const acquire = async () => {
      try {
        lock.current = await navigator.wakeLock.request('screen');
      } catch {
        /* not allowed right now */
      }
    };
    void acquire();
    const onVis = () => active && document.visibilityState === 'visible' && void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      void lock.current?.release().catch(() => {});
    };
  }, [enabled]);
}
