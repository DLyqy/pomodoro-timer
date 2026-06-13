const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, Notification } = require('electron');
const path = require('path');
const zlib = require('zlib');

// --- Globals ---
let mainWindow = null;
let tray = null;
let isQuitting = false;

// --- Tray Icon Generator ---
// Creates a simple tomato-colored circle PNG programmatically (no external assets needed)

function crc32(buf) {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c;
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createPNGChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeB = Buffer.from(type);
  const crcVal = crc32(Buffer.concat([typeB, data]));
  const crcB = Buffer.alloc(4);
  crcB.writeUInt32BE(crcVal);
  return Buffer.concat([len, typeB, data, crcB]);
}

function createTrayIcon(size) {
  // Build RGBA pixel data: tomato-red circle on transparent background
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size / 2 - 1;       // outer radius
  const innerR = size / 2 - 3;       // slightly smaller for anti-aliased edge

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      const i = (y * size + x) * 4;

      if (dist <= innerR) {
        // Solid tomato color
        rgba[i] = 229;     // R
        rgba[i + 1] = 57;  // G
        rgba[i + 2] = 53;  // B
        rgba[i + 3] = 255; // A
      } else if (dist <= outerR) {
        // Anti-aliased edge (1px feather)
        const alpha = Math.round(255 * (outerR - dist));
        rgba[i] = 229;
        rgba[i + 1] = 57;
        rgba[i + 2] = 53;
        rgba[i + 3] = Math.max(0, Math.min(255, alpha));
      } else {
        // Transparent
        rgba[i] = 0;
        rgba[i + 1] = 0;
        rgba[i + 2] = 0;
        rgba[i + 3] = 0;
      }
    }
  }

  // Build raw scanlines with filter byte 0 (None) before each row
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 4)] = 0; // filter: None
    rgba.copy(raw, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }

  const deflated = zlib.deflateSync(raw);

  // IHDR
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);  // width
  ihdr.writeUInt32BE(size, 4);  // height
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // color type: RGBA
  ihdr[10] = 0;  // compression: deflate
  ihdr[11] = 0;  // filter: adaptive
  ihdr[12] = 0;  // interlace: none

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), // PNG signature
    createPNGChunk('IHDR', ihdr),
    createPNGChunk('IDAT', deflated),
    createPNGChunk('IEND', Buffer.alloc(0)),
  ]);

  // Use nativeImage.createFromBuffer for the raw PNG data
  return nativeImage.createFromBuffer(png, { width: size, height: size, scaleFactor: 1.0 });
}

// --- Window ---
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 400,
    height: 535,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: '番茄钟 - Pomodoro Timer',
    backgroundColor: '#1a1a2e',
    icon: createTrayIcon(64),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Close → hide to tray instead of quitting
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('show', () => {
    updateTrayMenuState();
  });
}

// --- Tray ---
function createTray() {
  const icon = createTrayIcon(32);
  // Scale down for 16x16 tray (Windows typically uses 16x16)
  const iconSmall = icon.resize({ width: 16, height: 16 });
  tray = new Tray(iconSmall);
  tray.setToolTip('番茄钟 - 准备开始');
  updateTrayMenuState();

  tray.on('double-click', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.focus();
      } else {
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });
}

let trayMenuIsRunning = false;

function updateTrayMenuState() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    {
      label: '显示窗口',
      click: () => {
        mainWindow.show();
        mainWindow.focus();
      },
    },
    { type: 'separator' },
    ...(trayMenuIsRunning
      ? [{
          label: '⏸  暂停',
          click: () => mainWindow.webContents.send('tray-pause'),
        }]
      : [{
          label: '▶  开始',
          click: () => mainWindow.webContents.send('tray-start'),
        }]
    ),
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

// --- IPC Handlers ---
ipcMain.handle('set-title', (_, title) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setTitle(title);
  }
});

ipcMain.handle('set-tray-tooltip', (_, tooltip) => {
  if (tray) {
    tray.setToolTip(tooltip);
  }
});

ipcMain.handle('set-always-on-top', (_, flag) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(flag);
  }
});

ipcMain.handle('update-tray-menu', (_, isRunning) => {
  trayMenuIsRunning = isRunning;
  updateTrayMenuState();
});

ipcMain.handle('show-notification', (_, title, body) => {
  if (Notification.isSupported()) {
    const n = new Notification({ title, body, icon: createTrayIcon(32) });
    n.show();
  }
});

// --- App Lifecycle ---
app.whenReady().then(() => {
  createWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
  }
});
