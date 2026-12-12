// Song recordings (MP3 etc.): decode, find the melody in a background worker.
import { extractMelody, type MelodyResult } from '@azworship/core';
import { audioCtx } from './audio';

export const ANALYSIS_RATE = 22050;
export const MAX_RECORDING_MB = 60;
export const MAX_RECORDING_MIN = 10;

/** Decode an audio file to mono at the analysis rate. */
export async function decodeRecording(file: Blob): Promise<{ samples: Float32Array; duration: number }> {
  if (file.size > MAX_RECORDING_MB * 1024 * 1024) throw new Error(`That file is over ${MAX_RECORDING_MB} MB. Use an MP3 of the song.`);
  let buf: AudioBuffer;
  try {
    buf = await audioCtx().decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error('This file could not be read as audio. Try an MP3, M4A or WAV file.');
  }
  if (buf.duration > MAX_RECORDING_MIN * 60) throw new Error(`The recording is longer than ${MAX_RECORDING_MIN} minutes.`);
  if (buf.duration < 5) throw new Error('The recording is too short.');
  // Down-mix to mono and resample in one go (the lead vocal is usually in the middle of the mix).
  const off = new OfflineAudioContext(1, Math.ceil(buf.duration * ANALYSIS_RATE), ANALYSIS_RATE);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return { samples: out.getChannelData(0), duration: buf.duration };
}

/** Find the melody in the background; falls back to the main thread if workers are unavailable. */
export function findMelody(samples: Float32Array, onProgress: (p: number) => void): Promise<MelodyResult> {
  return new Promise((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL('./melodyWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      setTimeout(() => {
        try { resolve(extractMelody(samples, ANALYSIS_RATE, onProgress)); } catch (e) { reject(e); }
      }, 30);
      return;
    }
    w.onmessage = (e: MessageEvent<{ progress?: number; result?: MelodyResult; error?: string }>) => {
      if (e.data.progress !== undefined) onProgress(e.data.progress);
      if (e.data.result) { w.terminate(); resolve(e.data.result); }
      if (e.data.error) { w.terminate(); reject(new Error(e.data.error)); }
    };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'Melody search failed.')); };
    const copy = samples.slice(); // the worker takes ownership of this copy
    w.postMessage({ samples: copy, sr: ANALYSIS_RATE }, [copy.buffer]);
  });
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
