const { app, BrowserWindow, screen, globalShortcut, ipcMain } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const dgram = require('dgram');

app.setPath('userData', path.join(os.tmpdir(), 'sprite-avatar-data'));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-gpu-compositing');

let win;
let udpSocket = null;
const VTS_TOKEN_PATH = path.join(app.getPath('userData'), 'vts-token.json');

// ============================================================
// Filtro de logs del renderer → terminal
// ============================================================
function shouldIgnoreRendererLog(message) {
  if (message.includes('clamped:')) return true;
  if (message.includes('looks like it points into the shape')) return true;
  if (message.includes('Vertices follow')) return true;
  if (message.includes('are ordered CCW')) return true;
  if (message.includes('Hotkey execution failed')) return true;
  return false;
}

function startVTSDiscovery() {
  if (udpSocket) return;
  udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udpSocket.on('message', (msg) => {
    try {
      const data = JSON.parse(msg.toString());
      if (data.messageType === 'VTubeStudioAPIStateBroadcast' && data.data) {
        if (win && !win.isDestroyed()) win.webContents.send('vts-discovered', data.data);
      }
    } catch (_) {}
  });
  udpSocket.on('error', (err) => console.warn('[VTS-UDP]', err.message));
  try {
    udpSocket.bind(47779, '0.0.0.0', () => {
      try { udpSocket.setBroadcast(true); } catch (_) {}
      console.log('[VTS-UDP] Escuchando broadcasts en :47779');
    });
  } catch (e) {
    console.warn('[VTS-UDP] No se pudo abrir :47779 →', e.message);
  }
}

app.whenReady().then(() => {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  win = new BrowserWindow({
    width,
    height,
    x: 0,
    y: 0,
    transparent: true,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    icon: path.join(__dirname, 'iconArti.ico'),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false,
      backgroundThrottling: false,
    }
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile('index.html');
  win.setIgnoreMouseEvents(true, { forward: true });

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (shouldIgnoreRendererLog(message)) return;
    const lvl = ['LOG', 'WARN', 'ERROR', 'DEBUG'][level] || 'LOG';
    const src = sourceId ? sourceId.split(/[\\/]/).pop() : '';
    console.log(`[RENDER][${lvl}] ${message}  (${src}:${line})`);
  });

  // ============================================================
  // HOTKEYS (globalShortcut) — la ventana no recibe teclado directo
  // ============================================================
  globalShortcut.register('Shift+T', () => {
    if (win && !win.isDestroyed() && !win.isFocused()) win.webContents.send('launch-companion');
  });
  globalShortcut.register('Shift+L', () => {
    if (win && !win.isDestroyed() && !win.isFocused()) win.webContents.send('toggle-star-mode');
  });
  globalShortcut.register('Shift+P', () => {
    if (win && !win.isDestroyed() && !win.isFocused()) win.webContents.send('drop-star-corner');
  });
  globalShortcut.register('Shift+K', () => {
    if (win && !win.isDestroyed() && !win.isFocused()) win.webContents.send('debug-death');
  });

  ipcMain.on('set-ignore-mouse', (_e, ignore) => {
    if (win && !win.isDestroyed()) {
      if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
      else win.setIgnoreMouseEvents(false);
    }
  });

  ipcMain.handle('vts-load-token', () => {
    try { return JSON.parse(fs.readFileSync(VTS_TOKEN_PATH, 'utf8')); }
    catch (_) { return null; }
  });
  ipcMain.handle('vts-save-token', (_e, tokenData) => {
    try { fs.writeFileSync(VTS_TOKEN_PATH, JSON.stringify(tokenData, null, 2)); return true; }
    catch (e) { console.warn('[VTS] No se pudo guardar token:', e.message); return false; }
  });
  ipcMain.handle('vts-clear-token', () => {
    try { fs.unlinkSync(VTS_TOKEN_PATH); } catch (_) {}
    return true;
  });

  startVTSDiscovery();

  win.on('closed', () => { win = null; });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (udpSocket) { try { udpSocket.close(); } catch (_) {} }
});