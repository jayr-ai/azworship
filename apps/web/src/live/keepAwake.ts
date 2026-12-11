// Keep the phone screen on during Live Mode. The Wake Lock API only works on HTTPS,
// and the live page is served over local HTTP, so fall back to a muted looping video
// (the same trick NoSleep.js uses), started from a tap.
import { useEffect } from 'react';

let video: HTMLVideoElement | null = null;
let lock: WakeLockSentinel | null = null;

export async function startKeepAwake(): Promise<void> {
  if ('wakeLock' in navigator && window.isSecureContext) {
    try {
      lock = await navigator.wakeLock.request('screen');
      return;
    } catch {
      /* fall through */
    }
  }
  if (video) {
    void video.play().catch(() => {});
    return;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const g = canvas.getContext('2d')!;
    let flip = false;
    setInterval(() => {
      flip = !flip;
      g.fillStyle = flip ? '#000' : '#010101';
      g.fillRect(0, 0, 2, 2);
    }, 1000);
    const stream = (canvas as HTMLCanvasElement & { captureStream(fps: number): MediaStream }).captureStream(1);
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.loop = true;
    video.srcObject = stream;
    video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none;bottom:0;left:0';
    document.body.appendChild(video);
    await video.play();
  } catch {
    /* not supported: the screen may sleep; members can raise Auto-Lock */
  }
}

export function useKeepAwakeOnVisible(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') void startKeepAwake();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => {});
      lock = null;
    };
  }, [active]);
}
