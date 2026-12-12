// Runs melody extraction off the main thread so the screen stays smooth.
import { extractMelody } from '@azworship/core';

self.onmessage = (e: MessageEvent<{ samples: Float32Array; sr: number }>) => {
  try {
    let last = 0;
    const r = extractMelody(e.data.samples, e.data.sr, (p) => {
      if (p - last >= 0.02 || p === 1) {
        last = p;
        self.postMessage({ progress: p });
      }
    });
    self.postMessage({ result: r });
  } catch (err) {
    self.postMessage({ error: (err as Error).message });
  }
};
