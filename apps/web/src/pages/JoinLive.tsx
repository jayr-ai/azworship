// "Join Live" inside the installed app: scan the Host QR (or type its address) and open the
// live page served by the Music Director's Mac, carrying this member's display settings along.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import jsQR from 'jsqr';
import { encodeJoinPrefs, LIVE_PORT } from '@azworship/core';
import { getPrefs, getLocal, setLocal, useLocal, usePrefs } from '../prefs';

/** Accepts a full join URL, "192.168.8.10", "192.168.8.10:7777" or "http://…". */
export function parseHostInput(text: string, code: string): string | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const u = new URL(/^https?:\/\//.test(t) ? t : `http://${t}`);
    const s = u.searchParams.get('s') || new URLSearchParams(u.hash.split('?')[1] ?? '').get('s') || code.trim();
    if (!s) return null;
    const port = u.port || String(LIVE_PORT);
    return `http://${u.hostname}:${port}/#/live?s=${encodeURIComponent(s)}`;
  } catch {
    return null;
  }
}

export interface LastLive {
  /** e.g. http://192.168.1.21:7777 */
  host: string;
  code: string;
  at: number;
}

export function liveTarget(last: LastLive): string {
  return `${last.host}/#/live?s=${encodeURIComponent(last.code)}`;
}

/** One tap: back into the last live session with the saved address and code. */
export function rejoinLive(last: LastLive) {
  void go(liveTarget(last));
}

async function go(target: string) {
  const p = await getPrefs();
  const payload = encodeJoinPrefs({
    member: p.member, theme: p.theme, custom: p.custom, fontFamily: p.fontFamily, lyricSize: p.lyricSize, chordSize: p.chordSize,
    lineSpacing: p.lineSpacing, chordsBold: p.chordsBold, chordMode: p.chordMode, liveView: p.liveView, metronome: p.metronome,
    // Personal capo and private notes come along, so they show in Live too.
    capoBySong: p.capoBySong, notesBySong: p.notesBySong,
  });
  const host = target.split('/#')[0];
  const code = new URLSearchParams(target.split('?')[1] ?? '').get('s') ?? '';
  await setLocal('lastLiveHost', host);
  await setLocal('lastLive', { host, code, at: Date.now() } satisfies LastLive);
  window.location.href = `${target}&p=${payload}`;
}

function Scanner({ onResult }: { onResult: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let done = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const tick = () => {
      const v = video.current;
      if (done || !v) return;
      if (v.readyState >= 2 && v.videoWidth) {
        const w = 480;
        const h = Math.round((v.videoHeight / v.videoWidth) * w);
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(v, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
        if (code?.data) {
          done = true;
          onResult(code.data);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play();
        }
        raf = requestAnimationFrame(tick);
      })
      .catch(() => setErr('Camera not available. Allow camera access, or type the address below.'));
    if (!navigator.mediaDevices) setErr('Camera not available here. Type the address below.');
    return () => {
      done = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult]);
  return (
    <div className="scanner">
      {err ? <p className="bad small">{err}</p> : <video ref={video} playsInline muted />}
    </div>
  );
}

export function JoinLivePage() {
  const prefs = usePrefs();
  const [scan, setScan] = useState(false);
  const [addr, setAddr] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const last = useLocal<LastLive | null>('lastLive', null);

  useEffect(() => {
    void getLocal<string>('lastLiveHost', '').then((h) => h && setAddr(h.replace(/^http:\/\//, '')));
  }, []);

  const submit = (text: string, c = code) => {
    const target = parseHostInput(text, c);
    if (!target) return setMsg('Enter the address shown on the Mac (like 192.168.8.10) and the 3-digit code.');
    void go(target);
  };

  return (
    <div className="page join-live">
      <header className="page-head"><Link to="/" className="btn ghost small">‹</Link><h1>Join Live</h1></header>
      <p className="muted">Follow the Music Director's Mac in real time. Your phone must be on the <strong>same Wi-Fi</strong> as the Mac (no internet needed).</p>
      {!prefs.member.name && <p className="small">Tip: set your name and instrument in <Link to="/settings">Settings → Interface</Link> so the Music Director sees who joined.</p>}

      {last && !scan && (
        <div className="card rejoin-card">
          <button className="btn primary big" onClick={() => rejoinLive(last)}>⟲ Rejoin Live</button>
          <p className="muted small">Code <strong className="mono">{last.code}</strong> on {last.host.replace(/^http:\/\//, '')}. Works until the Music Director starts a new session; then scan the new code.</p>
        </div>
      )}

      {scan ? (
        <>
          <Scanner onResult={(t) => { setScan(false); submit(t, ''); }} />
          <button className="btn" onClick={() => setScan(false)}>Cancel</button>
        </>
      ) : (
        <button className={`btn big ${last ? '' : 'primary'}`} onClick={() => setScan(true)}>📷 Scan the QR code</button>
      )}

      <div className="card">
        <h3>Or type it</h3>
        <label>Mac address<input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="192.168.8.10" inputMode="url" autoCapitalize="off" /></label>
        <label>Session code<input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="123" className="mono" maxLength={3} inputMode="numeric" pattern="[0-9]*" /></label>
        <button className="btn" onClick={() => submit(addr)}>Join</button>
        {msg && <p className="bad small">{msg}</p>}
      </div>
      <p className="muted small">On iPhone you can also scan the QR with the Camera app. The live page opens in Safari with your default look.</p>
    </div>
  );
}
