import { useEffect } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { applyTheme, usePrefs } from './prefs';
import { startAutoSync } from './cloud';
import { Library } from './pages/Library';
import { SetPlayerPage, SongPage } from './pages/SongView';
import { SongEditPage } from './pages/SongEdit';
import { HarmonyPage } from './pages/Harmony';
import { SetlistEditPage, SetlistsPage } from './pages/Setlists';
import { ImportPage } from './pages/Import';
import { SettingsPage } from './pages/Settings';
import { LiveFollowPage } from './pages/LiveFollow';
import { DisplayPage } from './pages/Display';
import { PrintPage } from './pages/Print';
import { HostConsolePage } from './pages/HostConsole';
import { JoinLivePage } from './pages/JoinLive';

/** True inside AZWorship Host (the Mac app serves the web app on port 7777). */
const isLivePageOrigin = typeof location !== 'undefined' && location.port === '7777' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export const isHostApp = typeof location !== 'undefined' && location.port === '7777' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

function Shell() {
  const loc = useLocation();
  const immersive = /^\/(song\/[^/]+$|set\/|live|stage|host|display|print)/.test(loc.pathname);
  return (
    <div className={`app ${immersive ? 'immersive' : ''}`}>
      <main className="main">
        <Routes>
          {/* On a phone that opened the Mac's address, the home page is the live view (rejoin with one tap). */}
          <Route path="/" element={isLivePageOrigin ? <LiveFollowPage /> : <Library />} />
          <Route path="/song/new" element={<SongEditPage />} />
          <Route path="/song/:id" element={<SongPage />} />
          <Route path="/song/:id/edit" element={<SongEditPage />} />
          <Route path="/song/:id/harmony" element={<HarmonyPage />} />
          <Route path="/sets" element={<SetlistsPage />} />
          <Route path="/sets/:id" element={<SetlistEditPage />} />
          <Route path="/set/:setId/:index" element={<SetPlayerPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/join" element={<JoinLivePage />} />
          <Route path="/live" element={<LiveFollowPage />} />
          <Route path="/stage" element={<LiveFollowPage stage />} />
          <Route path="/host" element={<HostConsolePage />} />
          <Route path="/display" element={<DisplayPage />} />
          <Route path="/print" element={<PrintPage />} />
          <Route path="*" element={<Library />} />
        </Routes>
      </main>
      {!immersive && (
        <nav className="bottom-nav">
          <span className="nav-brand" aria-hidden><span className="brand-mark">AZ</span></span>
          <NavLink to="/" end>♪<span>Songs</span></NavLink>
          <NavLink to="/sets">☰<span>Sets</span></NavLink>
          <NavLink to={isHostApp ? '/host' : '/join'}>◉<span>Live</span></NavLink>
          <NavLink to="/settings">⚙︎<span>Settings</span></NavLink>
        </nav>
      )}
    </div>
  );
}

export function App() {
  const prefs = usePrefs();
  useEffect(() => applyTheme(prefs), [prefs]);
  // Phones on the live page (served by the Host over Wi-Fi) are guests: no cloud sync there.
  useEffect(() => (isLivePageOrigin ? undefined : startAutoSync()), []);
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  );
}
