import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { blankSong } from '@azworship/core';
import { setPrefs, THEMES, usePrefs, useLocal, type Prefs, type ThemeColors, type ThemeId } from '../prefs';
import { exportBackup, importBackup, localDate } from '../repo';
import {
  cloudEnabled, createTeam, describeSync, joinTeam, listMembers, refreshMembership, removeMember, rotateInviteCode,
  sendEmailCode, setMemberRole, signOut, signedInEmail, syncNow, verifyEmailCode, type SyncResult, type TeamMember, signInWithPassword, setAccountPassword, setMyProfile } from '../cloud';
import { disablePush, enablePush, isIos, notify, pushState, type PushState } from '../push';
import { POSITIONS } from '../components/Roster';
import { PadLibrary } from '../components/PadLibrary';
import { useSession } from '../hooks';
import { SongRenderer } from '../components/SongRenderer';
import { canVibrate } from '../metronome';

const SAMPLE = blankSong({ key: 'G', content: '{c: Chorus}\n[G]How great is our [Em]God\nSing with [C]me, how great is our [D]God' });

export function SettingsPage() {
  const [params] = useSearchParams();
  const [section, setSection] = useState<string>(params.get('tab') ?? 'team');
  const items: [string, string][] = [
    ['team', 'Team & Sync'], ['interface', 'Interface'], ['display', 'Song Display'], ['metronome', 'Metronome'], ['pads', 'Pads'],
    ['live', 'Live Buttons'], ['pedals', 'Pedals & Controllers'], ['diagrams', 'Chord Diagrams'], ['printing', 'Printing'],
    ['backup', 'Backup'], ['about', 'About'],
  ];
  return (
    <div className="page settings">
      <header className="page-head"><h1>Settings</h1></header>
      <nav className="tabs scroll">
        {items.map(([k, label]) => <button key={k} className={section === k ? 'on' : ''} onClick={() => setSection(k)}>{label}</button>)}
      </nav>
      {section === 'team' && <TeamSync />}
      {section === 'interface' && <InterfaceSettings />}
      {section === 'display' && <DisplaySettings />}
      {section === 'metronome' && <MetronomeSettings />}
      {section === 'pads' && <PadLibrary />}
      {section === 'live' && <LiveSettings />}
      {section === 'pedals' && <PedalSettings />}
      {section === 'diagrams' && <DiagramSettings />}
      {section === 'printing' && <Soon title="Printing" text="PDF export of chord charts, lyric sheets and Nashville number charts arrives in Phase 3. For now use your browser's Print from a song." />}
      {section === 'backup' && <BackupSettings />}
      {section === 'about' && <About />}
    </div>
  );
}

function LiveSettings() {
  return (
    <div className="card">
      <h3>Live Mode</h3>
      <p className="muted">During a service the Music Director's Mac runs <strong>AZWorship Host</strong>. Join it to follow along: songs, the highlighted section, cue banners and a metronome flash that is in sync on every phone. Works on the church Wi-Fi or a travel router, no internet needed.</p>
      <Link className="btn primary" to="/join">Join Live</Link>
      <p className="muted small">Your theme, text size, chord view and name come with you when you join from here. Cue buttons (REPEAT CHORUS, GO TO BRIDGE…) are sent from the Host; custom cues are added on the Host.</p>
    </div>
  );
}

function Soon({ title, text }: { title: string; text: string }) {
  return <div className="card"><h3>{title}</h3><p className="muted">{text}</p></div>;
}

function TeamSync() {
  const session = useSession();
  const last = useLocal<SyncResult | null>('lastSync', null);
  const prefs = usePrefs();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [who, setWho] = useState<string | null>(null);
  const [teamName, setTeamName] = useState('Worship Team');
  const [displayName, setDisplayName] = useState(prefs.member.name);
  const [invite, setInvite] = useState('');
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [password, setPassword] = useState('');
  const [usePassword, setUsePassword] = useState(true);

  useEffect(() => {
    void signedInEmail().then(setWho);
  }, [session]);
  useEffect(() => {
    if (session && (session.role === 'director' || session.role === 'editor')) listMembers().then(setMembers).catch(() => {});
  }, [session]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await fn();
      if (ok) setMsg(ok);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const doSync = () => run(async () => {
    const r = await syncNow();
    setMsg(describeSync(r));
  });

  if (!cloudEnabled) {
    return (
      <div className="card">
        <h3>Team sync is not set up yet</h3>
        <p className="muted">
          This copy of AZWorship runs on this device only. To share songs and setlists with the team, the Music Director creates a free
          Supabase project and adds its URL and key to the app (see README, "Cloud sync setup").
        </p>
      </div>
    );
  }

  if (session) {
    const isDirector = session.role === 'director';
    return (
      <div className="stack">
        <div className="card">
          <h3>{session.teamName}</h3>
          <p>You are <strong>{session.displayName}</strong> · {session.role}{who ? ` · ${who}` : ''}</p>
          <div className="row">
            <button className="btn primary big" onClick={doSync} disabled={busy}>⟳ Sync now</button>
            <span className="muted small">{describeSync(last)}{last?.at ? ` · ${new Date(last.at).toLocaleTimeString()}` : ''}</span>
          </div>
          {msg && <p className="ok">{msg}</p>}
          {err && <p className="error">{err}</p>}
        </div>
        {session.inviteCode && (
          <div className="card">
            <h3>Invite your team</h3>
            <p>Team members open AZWorship, go to Settings → Team & Sync → Join a team, and enter this code:</p>
            <div className="invite-code">{session.inviteCode}</div>
            {isDirector && <button className="btn small" onClick={() => run(async () => { await rotateInviteCode(); }, 'New code created. The old code no longer works.')}>Make a new code</button>}
          </div>
        )}
        {members.length > 0 && (
          <div className="card">
            <h3>Members ({members.length})</h3>
            <ul className="list">
              {members.map((m) => (
                <li key={m.id} className="list-item static">
                  <div className="li-main"><div className="li-title">{m.display_name}</div><div className="li-sub">{m.instrument ?? ''}</div></div>
                  {isDirector && m.id !== session.memberId ? (
                    <>
                      <select value={m.role} onChange={(e) => run(async () => { await setMemberRole(m.id, e.target.value as TeamMember['role']); setMembers(await listMembers()); })}>
                        <option value="member">Member</option>
                        <option value="editor">Editor</option>
                        <option value="director">Director</option>
                      </select>
                      <button className="btn ghost small danger" onClick={() => confirm(`Remove ${m.display_name}?`) && run(async () => { await removeMember(m.id); setMembers(await listMembers()); })}>Remove</button>
                    </>
                  ) : (
                    <span className="pill">{m.role}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        <PushCard />
        {who && who !== '(guest device)' && (
          <div className="card">
            <h3>Password for your other devices</h3>
            <p className="muted small">Set a password once, then sign in on the Mac Host app (or a new phone) with your email and this password. No email link needed.</p>
            <label>New password<input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <button className="btn" disabled={busy || password.length < 8} onClick={() => run(async () => { await setAccountPassword(password); setPassword(''); }, 'Password saved. Use it with your email on your other devices.')}>Save password</button>
          </div>
        )}
        <button className="btn ghost danger" onClick={() => confirm('Sign out of the team on this device? Songs stay on the device.') && run(signOut)}>Sign out</button>
      </div>
    );
  }

  return (
    <div className="stack">
      {err && <p className="error">{err}</p>}
      {msg && <p className="ok">{msg}</p>}
      <div className="card">
        <h3>Join a team</h3>
        <p className="muted small">For worship team members. Ask the Music Director for the invite code.</p>
        <label>Your name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Mika (keys)" /></label>
        <label>Invite code<input value={invite} onChange={(e) => setInvite(e.target.value.toUpperCase())} placeholder="ABC123" className="mono" /></label>
        <button className="btn primary" disabled={busy || !invite || !displayName} onClick={() => run(async () => {
          await setPrefs((p) => ({ member: { ...p.member, name: displayName } }));
          await joinTeam(invite, displayName);
          await syncNow();
        }, 'Joined! Your songs are downloading.')}>Join team</button>
      </div>
      <div className="card">
        <h3>Music Director sign in</h3>
        <p className="muted small">{usePassword ? 'Sign in with your email and the password you set in Team & Sync on a device where you are already signed in.' : 'We email you a sign-in link: open it on this same computer or phone, in the same browser.'}</p>
        {!who || who === '(guest device)' ? (
          usePassword ? (
            <>
              <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && email && password && document.getElementById('pw-signin')?.click()} /></label>
              <button id="pw-signin" className="btn primary" disabled={busy || !email || !password} onClick={() => run(async () => {
                await signInWithPassword(email, password);
                setPassword('');
                setWho(await signedInEmail());
                const s = await refreshMembership();
                if (s) await syncNow();
              }, 'Signed in.')}>Sign in</button>
              <button className="btn ghost small" onClick={() => setUsePassword(false)}>No password yet? Email me a sign-in link</button>
            </>
          ) : !sentTo ? (
            <>
              <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              <button className="btn" disabled={busy || !email} onClick={() => run(async () => { await sendEmailCode(email); setSentTo(email); }, 'Sign-in link sent. Check your email (and spam).')}>Email me a sign-in link</button>
              <p className="muted small">The free email service allows only a few sign-in emails per hour.</p>
              <button className="btn ghost small" onClick={() => setUsePassword(true)}>Sign in with a password instead</button>
            </>
          ) : (
            <>
              <p className="small">We sent a link to <strong>{sentTo}</strong>. Open it on this device; AZWorship opens signed in. In the Mac Host app (or if the link opens the wrong browser), right-click the email's “Sign in” link, choose Copy Link, and paste it below.</p>
              <label>Paste the sign-in link (or a 6-digit code)<input value={code} onChange={(e) => setCode(e.target.value.trim())} className="mono" /></label>
              <button className="btn primary" disabled={busy || code.length < 6} onClick={() => run(async () => {
                await verifyEmailCode(sentTo, code);
                setWho(await signedInEmail());
                const s = await refreshMembership();
                if (s) await syncNow();
              })}>Verify</button>
              <button className="btn ghost small" onClick={() => setSentTo('')}>Use a different email</button>
            </>
          )
        ) : (
          <>
            <p>Signed in as <strong>{who}</strong>. No team yet.</p>
            <label>Team name<input value={teamName} onChange={(e) => setTeamName(e.target.value)} /></label>
            <label>Your name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
            <button className="btn primary" disabled={busy || !teamName || !displayName} onClick={() => run(async () => {
              await createTeam(teamName, displayName);
              await syncNow();
            }, 'Team created and your songs uploaded.')}>Create team</button>
          </>
        )}
      </div>
    </div>
  );
}

function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="color-row">
      <span>{label}</span>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function InterfaceSettings() {
  const p = usePrefs();
  const presets: [ThemeId, string][] = [['dark', 'Dark'], ['light', 'Light'], ['stage', 'Stage (high contrast)'], ['sepia', 'Sepia'], ['midnight', 'Midnight'], ['custom', 'Custom']];
  const setCustom = (k: keyof ThemeColors, v: string) => setPrefs((x) => ({ theme: 'custom', custom: { ...x.custom, [k]: v } }));
  return (
    <div className="stack">
      <div className="card">
        <h3>Theme</h3>
        <p className="muted small">Only changes this device. Your teammates keep their own look.</p>
        <div className="theme-grid">
          {presets.map(([id, label]) => {
            const c = id === 'custom' ? p.custom : THEMES[id];
            return (
              <button key={id} className={`theme-swatch ${p.theme === id ? 'on' : ''}`} style={{ background: c.bg, color: c.text, borderColor: c.accent }} onClick={() => setPrefs({ theme: id })}>
                <span style={{ color: c.chord, fontWeight: 700 }}>G</span> {label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="card">
        <h3>Custom colors</h3>
        <div className="color-grid">
          <ColorRow label="Background" value={p.custom.bg} onChange={(v) => setCustom('bg', v)} />
          <ColorRow label="Panels" value={p.custom.surface} onChange={(v) => setCustom('surface', v)} />
          <ColorRow label="Lyrics" value={p.custom.text} onChange={(v) => setCustom('text', v)} />
          <ColorRow label="Chords" value={p.custom.chord} onChange={(v) => setCustom('chord', v)} />
          <ColorRow label="Section labels" value={p.custom.section} onChange={(v) => setCustom('section', v)} />
          <ColorRow label="Accent" value={p.custom.accent} onChange={(v) => setCustom('accent', v)} />
          <ColorRow label="Highlight" value={p.custom.highlight} onChange={(v) => setCustom('highlight', v)} />
          <ColorRow label="Secondary text" value={p.custom.muted} onChange={(v) => setCustom('muted', v)} />
        </div>
        <button className="btn small" onClick={() => setPrefs((x) => ({ custom: { ...(x.theme === 'custom' ? THEMES.dark : THEMES[x.theme]) } }))}>Copy current preset into custom</button>
      </div>
      <div className="card">
        <h3>Your name and instrument</h3>
        <ProfileSync name={p.member.name} instrument={p.member.instrument} />
        <div className="row">
          <label className="grow">Name<input value={p.member.name} onChange={(e) => setPrefs({ member: { ...p.member, name: e.target.value } })} /></label>
          <label className="grow">Instrument
            <select value={p.member.instrument} onChange={(e) => setPrefs({ member: { ...p.member, instrument: e.target.value } })}>
              <option value="">-</option>
              {POSITIONS.filter((i) => !['Sound', 'Projection'].includes(i)).map((i) => <option key={i}>{i}</option>)}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
}

function DisplaySettings() {
  const p = usePrefs();
  const num = (k: keyof Prefs, min: number, max: number, step = 1) => (
    <input type="range" min={min} max={max} step={step} value={p[k] as number} onChange={(e) => setPrefs({ [k]: Number(e.target.value) } as Partial<Prefs>)} />
  );
  return (
    <div className="stack">
      <div className="card">
        <div className="form">
          <label>Font
            <select value={p.fontFamily} onChange={(e) => setPrefs({ fontFamily: e.target.value as Prefs['fontFamily'] })}>
              <option value="system">System</option><option value="rounded">Rounded</option><option value="serif">Serif</option><option value="mono">Monospace</option>
            </select>
          </label>
          <label>Lyric size: {p.lyricSize}px {num('lyricSize', 12, 48)}</label>
          <label>Chord size: {p.chordSize}px {num('chordSize', 11, 44)}</label>
          <label>Line spacing: {p.lineSpacing.toFixed(2)} {num('lineSpacing', 1, 2.2, 0.05)}</label>
          <label className="check"><input type="checkbox" checked={p.chordsBold} onChange={(e) => setPrefs({ chordsBold: e.target.checked })} /> Bold chords</label>
          <label>Chords
            <select value={p.chordMode} onChange={(e) => setPrefs({ chordMode: e.target.value as Prefs['chordMode'] })}>
              <option value="normal">Chord names</option>
              <option value="nashville">Nashville numbers</option>
              <option value="roots">Root notes only (bass)</option>
              <option value="hidden">Lyrics only (vocalists)</option>
            </select>
          </label>
          <label>Arrangement display
            <select value={p.arrangementDisplay} onChange={(e) => setPrefs({ arrangementDisplay: e.target.value as Prefs['arrangementDisplay'] })}>
              <option value="follow">Follow the arrangement order</option>
              <option value="full">Full song as written, order shown on top</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={p.expandRepeats} onChange={(e) => setPrefs({ expandRepeats: e.target.checked })} /> Write out repeated sections instead of showing "x2"</label>
          <label className="check"><input type="checkbox" checked={p.twoColumns} onChange={(e) => setPrefs({ twoColumns: e.target.checked })} /> Two columns (tablets and laptops)</label>
        </div>
      </div>
      <div className="card preview-card">
        <SongRenderer song={SAMPLE} playKey={null} capo={0} sequence={null} prefs={p} />
      </div>
    </div>
  );
}

function MetronomeSettings() {
  const p = usePrefs();
  const m = p.metronome;
  const set = (patch: Partial<Prefs['metronome']>) => setPrefs((x) => ({ metronome: { ...x.metronome, ...patch } }));
  return (
    <div className="card form">
      <label>Screen flash
        <select value={m.flash} onChange={(e) => set({ flash: e.target.value as Prefs['metronome']['flash'] })}>
          <option value="full">Full screen</option>
          <option value="border">Border only</option>
          <option value="off">Off</option>
        </select>
      </label>
      <div className="row">
        <label className="color-row"><span>Beat 1 color</span><input type="color" value={m.accentColor} onChange={(e) => set({ accentColor: e.target.value })} /></label>
        <label className="color-row"><span>Other beats</span><input type="color" value={m.beatColor} onChange={(e) => set({ beatColor: e.target.value })} /></label>
      </div>
      <label>Flash length: {m.flashMs} ms<input type="range" min={50} max={300} value={m.flashMs} onChange={(e) => set({ flashMs: Number(e.target.value) })} /></label>
      <label className="check"><input type="checkbox" checked={m.sound} onChange={(e) => set({ sound: e.target.checked })} /> Click sound</label>
      <label>Click volume<input type="range" min={0.05} max={1} step={0.05} value={m.volume} onChange={(e) => set({ volume: Number(e.target.value) })} /></label>
      <label className="check">
        <input type="checkbox" checked={m.vibrate} disabled={!canVibrate()} onChange={(e) => set({ vibrate: e.target.checked })} /> Vibrate on each beat
        {!canVibrate() && <span className="muted small"> (not supported on this device, e.g. iPhone)</span>}
      </label>
      <label className="check">
        <input type="checkbox" checked={m.torch} onChange={(e) => set({ torch: e.target.checked })} /> Blink the camera flashlight
        <span className="muted small"> (Android only; asks for camera permission)</span>
      </label>
    </div>
  );
}

function KeyCapture({ label, keys, onChange }: { label: string; keys: string[]; onChange: (k: string[]) => void }) {
  const [listening, setListening] = useState(false);
  useEffect(() => {
    if (!listening) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      if (!keys.includes(e.key)) onChange([...keys, e.key]);
      setListening(false);
    };
    window.addEventListener('keydown', h, { once: true });
    return () => window.removeEventListener('keydown', h);
  }, [listening, keys, onChange]);
  return (
    <div className="pedal-row">
      <span className="grow">{label}</span>
      {keys.map((k) => <button key={k} className="chip on" onClick={() => onChange(keys.filter((x) => x !== k))} title="Remove">{k === ' ' ? 'Space' : k} ✕</button>)}
      <button className="chip add" onClick={() => setListening(true)}>{listening ? 'Press pedal…' : '＋ Learn'}</button>
    </div>
  );
}

function PedalSettings() {
  const p = usePrefs();
  const set = (k: keyof Prefs['pedals']) => (keys: string[]) => setPrefs((x) => ({ pedals: { ...x.pedals, [k]: keys } }));
  return (
    <div className="card">
      <p className="muted small">Bluetooth page-turner pedals act like a keyboard. Tap "Learn", then press the pedal.</p>
      <KeyCapture label="Next page" keys={p.pedals.next} onChange={set('next')} />
      <KeyCapture label="Previous page" keys={p.pedals.prev} onChange={set('prev')} />
      <KeyCapture label="Next song (in a setlist)" keys={p.pedals.nextSong} onChange={set('nextSong')} />
      <KeyCapture label="Previous song" keys={p.pedals.prevSong} onChange={set('prevSong')} />
    </div>
  );
}

function DiagramSettings() {
  const p = usePrefs();
  return (
    <div className="card form">
      <label className="check"><input type="checkbox" checked={p.showDiagrams} onChange={(e) => setPrefs({ showDiagrams: e.target.checked })} /> Tap a chord to see its diagram</label>
      <label>Instrument
        <select value={p.diagramInstrument} onChange={(e) => setPrefs({ diagramInstrument: e.target.value as Prefs['diagramInstrument'] })}>
          <option value="guitar">Guitar</option>
          <option value="piano">Piano</option>
        </select>
      </label>
    </div>
  );
}

function BackupSettings() {
  const [msg, setMsg] = useState('');
  const download = async () => {
    const blob = new Blob([await exportBackup()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `azworship-backup-${localDate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="card">
      <h3>Backup</h3>
      <p className="muted small">Download every song, arrangement, folder and setlist as one file. Restoring merges it back in.</p>
      <div className="row">
        <button className="btn" onClick={download}>Download backup</button>
        <label className="btn">
          Restore from file
          <input type="file" accept=".json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try { setMsg(`Restored ${await importBackup(await f.text())} songs.`); } catch (err) { setMsg((err as Error).message); }
          }} />
        </label>
      </div>
      {msg && <p>{msg}</p>}
    </div>
  );
}

function About() {
  return (
    <div className="card">
      <h3>AZWorship</h3>
      <p className="muted">Version 0.1 (Phase 1). Chord charts, arrangements, setlists, themes, metronome and team sync.</p>
      <p className="muted small">Install on your phone: iPhone: Safari → Share → Add to Home Screen. Android: Chrome → ⋮ → Install app.</p>
    </div>
  );
}

/** Keep my team membership's name/instrument in step with this device's (debounced). */
function ProfileSync({ name, instrument }: { name: string; instrument: string }) {
  const session = useSession();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!session) return;
    const t = setTimeout(() => void setMyProfile(name, instrument).then(() => refreshMembership()), 900);
    return () => clearTimeout(t);
  }, [name, instrument, session]);
  return session ? <p className="muted small">Your team sees this name and instrument when the MD plans who serves.</p> : null;
}

function PushCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    void pushState().then(setState);
  }, []);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      setMsg(await fn());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setState(await pushState());
    }
  };
  const ios = isIos();
  return (
    <div className="card push-card">
      <h3>🔔 Notifications on this device</h3>
      <p className="muted small">Get a notification when you are asked to serve, when a setlist is published, and (for the MD) when someone answers.</p>
      {state === 'on' && (
        <div className="row wrap">
          <span className="pill ok">On</span>
          <button className="btn small" disabled={busy} onClick={() => run(async () => { const r = await notify({ kind: 'test' }); return r.sent ? 'Test sent. It should appear in a few seconds.' : 'Nothing was delivered. Try turning notifications off and on again.'; })}>Send a test</button>
          <button className="btn ghost small" disabled={busy} onClick={() => run(async () => { await disablePush(); return 'Notifications turned off on this device.'; })}>Turn off</button>
        </div>
      )}
      {state === 'off' && <button className="btn primary" disabled={busy} onClick={() => run(async () => { await enablePush(); return 'Notifications are on. Tap "Send a test" to check.'; })}>Turn on notifications</button>}
      {state === 'denied' && <p className="small">Notifications are blocked for AZWorship. Allow them in {ios ? 'Settings → Notifications → AZWorship' : 'your browser or phone settings for this site'}, then come back.</p>}
      {state === 'ios-needs-install' && (
        <div className="small">
          <p><strong>On iPhone and iPad, add AZWorship to your Home Screen first</strong> (iOS 16.4 or newer):</p>
          <ol className="steps">
            <li>In Safari, tap the Share button (square with an arrow).</li>
            <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open AZWorship from the new Home Screen icon and come back here.</li>
          </ol>
        </div>
      )}
      {state === 'unsupported' && <p className="small muted">This browser cannot receive notifications. {ios ? 'Update to iOS 16.4 or newer and add AZWorship to your Home Screen.' : 'Try Chrome or Safari.'}</p>}
      {msg && <p className="small ok-text">{msg}</p>}
      {err && <p className="error small">{err}</p>}
    </div>
  );
}
