'use strict';

const { app, BrowserWindow, ipcMain, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { fetchText } = require('./apiClient.cjs');
const { createMediaProxy } = require('./mediaProxy.cjs');
const { JsonStore } = require('./store.cjs');

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const DEV_URL = process.env.VITE_DEV_SERVER_URL || '';

let mainWindow = null;
let mediaProxy = null;
let store = null;

function sendMaximizeState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('window:maximized', mainWindow.isMaximized());
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 700,
    show: false,
    frame: false,
    backgroundColor: '#070a10',
    title: '星幕 StarScreen',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('maximize', sendMaximizeState);
  mainWindow.on('unmaximize', sendMaximizeState);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_URL) : url.startsWith('file://');
    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  if (isDev) {
    mainWindow.loadURL(DEV_URL);
  } else {
    const indexFile = path.join(__dirname, '..', 'dist', 'index.html');
    if (fs.existsSync(indexFile)) {
      mainWindow.loadFile(indexFile);
    } else {
      mainWindow.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            '<body style="background:#0b0e15;color:#fff;font-family:sans-serif;padding:40px"><h2>未找到前端构建产物</h2><p>请先运行 npm run build，再执行 npm start。</p></body>'
          )
      );
    }
  }
}

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    proxyBase: mediaProxy ? mediaProxy.baseUrl : '',
    isDev,
  }));

  ipcMain.handle('api:request', async (_event, options) => {
    const url = options && typeof options.url === 'string' ? options.url : '';
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, status: 0, error: '接口地址必须以 http:// 或 https:// 开头' };
    }
    const timeout = options && options.timeout;
    return fetchText(url, { timeout });
  });

  ipcMain.handle('img:prefetch', (_event, urls) => {
    if (mediaProxy && typeof mediaProxy.prefetchImages === 'function') mediaProxy.prefetchImages(urls);
    return true;
  });

  ipcMain.handle('store:get', (_event, key) => {
    if (typeof key !== 'string') return undefined;
    return store ? store.get(key) : undefined;
  });

  ipcMain.handle('store:set', (_event, key, value) => {
    if (typeof key !== 'string' || !store) return false;
    return store.set(key, value);
  });

  ipcMain.handle('window:minimize', () => {
    if (mainWindow) mainWindow.minimize();
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });

  ipcMain.handle('window:close', () => {
    if (mainWindow) mainWindow.close();
  });

  ipcMain.handle('window:isMaximized', () => {
    return mainWindow ? mainWindow.isMaximized() : false;
  });

  ipcMain.handle('shell:openExternal', async (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:openDataFolder', async () => {
    await shell.openPath(app.getPath('userData'));
    return true;
  });
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.starscreen.player');
    Menu.setApplicationMenu(null);
    try {
      mediaProxy = await createMediaProxy({
        imageCacheDir: path.join(app.getPath('userData'), 'image-cache'),
      });
    } catch (err) {
      console.error('[StarScreen] media proxy failed to start:', err);
    }
    store = new JsonStore(path.join(app.getPath('userData'), 'starscreen-data.json'));
    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    if (mediaProxy) {
      try {
        mediaProxy.server.close();
      } catch {
        // ignore
      }
    }
  });
}
