import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import './styles.css';

// Short join links (http://<mac>:7777/live?s=CODE) normally redirect on the Host; if a cached
// page served them directly, move the path into the app's hash route.
{
  const m = /\/(live|stage|display)\/?$/.exec(location.pathname);
  if (m && !location.hash) location.replace(`${location.pathname.slice(0, m.index + 1)}#/${m[1]}${location.search}`);
}

// The Host (port 7777) serves its own copy of the app; no offline service worker there.
if (location.port !== '7777') registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
