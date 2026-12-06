// Gridlock as a desktop app (Electron): the same game files in their own window, with the same browser engine on every
// computer. The files are served from inside the app at app://gridlock/ (not file://, where the game's modules, models and
// saves wouldn't work). Saves stay in the app's own storage, separate from any browser.
// F11 or Alt+Enter: full screen on/off (remembered). Ctrl+Shift+I: developer tools in an unpackaged run (npm start).
const { app, BrowserWindow, protocol, shell, Menu } = require('electron');
const path = require('path'), fs = require('fs');

const GAME = path.join(__dirname, 'game');
const TYPES = { html: 'text/html', js: 'text/javascript', json: 'application/json', webmanifest: 'application/manifest+json', jpg: 'image/jpeg', png: 'image/png', woff2: 'font/woff2', glb: 'model/gltf-binary', txt: 'text/plain' };

// the game's address: a "standard, secure" scheme, so modules, fetch() and saved games behave as on a real website
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);
// the game needs WebGL 2: don't drop to slow software drawing on graphics cards the browser engine is unsure of
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.setName('Gridlock');

// one copy at a time: starting it again brings the open window to the front
if (!app.requestSingleInstanceLock()) app.quit();

const prefsFile = () => path.join(app.getPath('userData'), 'window.json');
const readPrefs = () => { try { return JSON.parse(fs.readFileSync(prefsFile(), 'utf8')); } catch { return { fullscreen: true }; } };
const writePrefs = p => { try { fs.writeFileSync(prefsFile(), JSON.stringify(p)); } catch {} };

let win = null;
function open() {
  const prefs = readPrefs();
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 800, minHeight: 500, show: false, backgroundColor: '#101214', title: 'Gridlock',
    fullscreen: !!prefs.fullscreen, autoHideMenuBar: true, icon: path.join(GAME, 'icons/icon-512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: true },
  });
  win.removeMenu();
  if (!prefs.fullscreen && prefs.maximized !== false) win.maximize();
  win.once('ready-to-show', () => win.show());
  const save = () => writePrefs({ fullscreen: win.isFullScreen(), maximized: win.isMaximized() });
  win.on('enter-full-screen', save); win.on('leave-full-screen', save); win.on('maximize', save); win.on('unmaximize', save);
  win.webContents.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown') return;
    if (k.key === 'F11' || (k.key === 'Enter' && k.alt)) { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (!app.isPackaged && k.key === 'I' && k.control && k.shift) { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  // stay on the game: links to the outside world open in the normal browser, never inside the game window
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://gridlock/')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.loadURL('app://gridlock/index.html');
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // app://gridlock/<file> = the file in the game folder (the ?v=N on the address is only for web browsers' caches)
  protocol.handle('app', async req => {
    const u = new URL(req.url);
    const file = path.normalize(path.join(GAME, decodeURIComponent(u.pathname)));
    if (u.host !== 'gridlock' || !file.startsWith(GAME + path.sep)) return new Response('', { status: 404 });
    try {
      const body = await fs.promises.readFile(file);
      return new Response(body, { headers: { 'content-type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream' } });
    } catch { return new Response('', { status: 404 }); }
  });
  open();
});

app.on('window-all-closed', () => app.quit());
