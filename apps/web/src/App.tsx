import { useEffect } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { applyTheme, usePrefs } from './prefs';
import { startAutoSync } from './cloud';
import { Library } from './pages/Library';
import { SetPlayerPage, SongPage } from './pages/SongView';
import { SongEditPage } from './pages/SongEdit';
import { SetlistEditPage, SetlistsPage } from './pages/Setlists';
import { ImportPage } from './pages/Import';
import { SettingsPage } from './pages/Settings';

function Shell() {
  const loc = useLocation();
  const immersive = /^\/(song\/[^/]+$|set\/)/.test(loc.pathname);
  return (
    <div className={`app ${immersive ? 'immersive' : ''}`}>
      <main className="main">
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/song/new" element={<SongEditPage />} />
          <Route path="/song/:id" element={<SongPage />} />
          <Route path="/song/:id/edit" element={<SongEditPage />} />
          <Route path="/sets" element={<SetlistsPage />} />
          <Route path="/sets/:id" element={<SetlistEditPage />} />
          <Route path="/set/:setId/:index" element={<SetPlayerPage />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Library />} />
        </Routes>
      </main>
      {!immersive && (
        <nav className="bottom-nav">
          <NavLink to="/" end>♪<span>Songs</span></NavLink>
          <NavLink to="/sets">☰<span>Sets</span></NavLink>
          <NavLink to="/settings">⚙︎<span>Settings</span></NavLink>
        </nav>
      )}
    </div>
  );
}

export function App() {
  const prefs = usePrefs();
  useEffect(() => applyTheme(prefs), [prefs]);
  useEffect(() => startAutoSync(), []);
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  );
}
