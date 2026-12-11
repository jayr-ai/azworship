// AZWorship Host: Electron shell for the Music Director's Mac.
// Starts the Live server (port 7777) and opens the Host console from it.
import { app, BrowserWindow, dialog, powerSaveBlocker, shell } from 'electron';
import path from 'node:path';
import { createLiveServer } from './server';

const PORT = 7777;
let win: BrowserWindow | null = null;
let server: ReturnType<typeof createLiveServer> | null = null;

if (!app.requestSingleInstanceLock()) app.quit();

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'AZWorship Host',
    backgroundColor: '#0f1115',
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  void win.loadURL(`http://localhost:${PORT}/#/host`);
  // Links (e.g. YouTube references) open in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => (win = null));
}

app.whenReady().then(async () => {
  const staticDir = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.resolve(__dirname, '../../web/dist-host');
  server = createLiveServer({
    port: PORT,
    staticDir,
    stateFile: path.join(app.getPath('userData'), 'live-state.json'),
    log: (m) => console.log(m),
  });
  try {
    await server.listen();
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    dialog.showErrorBox(
      'AZWorship Host could not start',
      err.code === 'EADDRINUSE'
        ? `Port ${PORT} is already in use. Is AZWorship Host already open in another window?`
        : String(err.message ?? err),
    );
    app.quit();
    return;
  }
  // Keep the Mac awake during the service.
  powerSaveBlocker.start('prevent-display-sleep');
  createWindow();
  app.on('activate', () => {
    if (!win) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  void server?.close();
});
