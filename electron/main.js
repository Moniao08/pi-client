const fs = require('fs');
const path = require('path');
const os = require('os');
const { app, BrowserWindow, ipcMain, dialog, shell, screen } = require('electron');

const { ConfigStore } = require('./config');
const {
  INSTALL_COMMAND_TEXT,
  BASH_INSTALL_TEXT,
  inspectDir,
  detectPiInstalls,
  buildInstallCommand,
  runInConsole,
  launchLoginTerminal
} = require('./pi-locator');
const {
  getAgentDir,
  getSessionsRoot,
  listSessions,
  readSessionCwd,
  readCustomConfig,
  ensureModelsFile,
  upsertCustomProvider
} = require('./session-store');
const { ClientSession } = require('./session-manager');
const { checkLatest, isNewer } = require('./updater');

const pkg = require('../package.json');
const APP_VERSION = pkg.version || '2.0.0';

let mainWindow = null;
let configStore = null;
let currentPi = null;
const sessions = new Map();
let sessionSeq = 0;

// CLI flags
const argv = process.argv.slice(1);
function getFlagValue(flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : null;
}
const FORCE_SETUP = argv.includes('--setup');
const SMOKE_PROMPT = getFlagValue('--smoke');
const SHOT_ONLY = argv.includes('--shot');
const OPEN_SESSION_PATH = getFlagValue('--session');

if (!SMOKE_PROMPT && !SHOT_ONLY) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
}

function defaultCwd() {
  return os.homedir() || 'C:\\';
}

function getExecutableTarget() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function ensureDesktopShortcut(force = false) {
  if (process.platform !== 'win32') return { ok: false, reason: 'unsupported' };
  if (!app.isPackaged && !force) return { ok: false, skipped: true };

  const targetExe = getExecutableTarget();
  if (!force && configStore.data.desktopShortcutTarget === targetExe) {
    return { ok: true, skipped: true };
  }

  try {
    const desktopDir = app.getPath('desktop');
    const shortcutPath = path.join(desktopDir, 'pi 客户端.lnk');
    const ok = shell.writeShortcutLink(shortcutPath, 'create', {
      target: targetExe,
      cwd: path.dirname(targetExe),
      icon: targetExe,
      iconIndex: 0,
      description: 'pi 编码助手桌面客户端'
    });
    if (ok) {
      configStore.data.desktopShortcutTarget = targetExe;
      configStore.save();
    }
    return { ok, shortcutPath, targetExe };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function wireSessionEvents(sess) {
  const id = sess.id;
  sess.on('meta', (summary) => sendToRenderer('session:meta', summary));
  sess.on('state_sync', (full) => sendToRenderer('session:state_sync', full));
  sess.on('msg_add', (payload) => sendToRenderer('session:msg_add', payload));
  sess.on('block_update', (payload) => sendToRenderer('session:block_update', payload));
  sess.on('rebuild', (state) => sendToRenderer('session:rebuild', state));
  sess.on('toast', (t) => sendToRenderer('session:toast', { sessionId: id, ...t }));
  sess.on('ext_ui', (req) => sendToRenderer('session:ext_ui', { sessionId: id, req }));
  sess.on('set_editor_text', (text) => sendToRenderer('session:set_editor_text', { sessionId: id, text }));
  sess.on('changed', () => broadcastOpenSessions());
}

function broadcastOpenSessions() {
  const list = [];
  for (const s of sessions.values()) {
    list.push(s.toSummary());
  }
  sendToRenderer('sessions:open-list', list);
}

function resolveInitialPi() {
  const found = detectPiInstalls(configStore.data);
  if (found.length > 0) {
    currentPi = found[0];
    configStore.data.piHome = currentPi.home;
    configStore.save();
    return currentPi;
  }
  return null;
}

function createWindow() {
  const cfg = configStore.data;
  const display = screen.getPrimaryDisplay().workArea;
  const w = Math.min(Math.max(960, cfg.winW || 1280), display.width - 20);
  const h = Math.min(Math.max(640, cfg.winH || 820), display.height - 20);

  let x = typeof cfg.winX === 'number' ? cfg.winX : Math.round(display.x + (display.width - w) / 2);
  let y = typeof cfg.winY === 'number' ? cfg.winY : Math.round(display.y + (display.height - h) / 2);

  if (x < display.x - 40 || y < display.y - 40 || x > display.x + display.width - 180 || y > display.y + display.height - 120) {
    x = Math.round(display.x + (display.width - w) / 2);
    y = Math.round(display.y + (display.height - h) / 2);
  }

  mainWindow = new BrowserWindow({
    x,
    y,
    width: w,
    height: h,
    minWidth: 920,
    minHeight: 600,
    frame: false,
    backgroundColor: '#070e0e',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    if (cfg.winMax) mainWindow.maximize();
    mainWindow.show();
    if (!SMOKE_PROMPT && !SHOT_ONLY) {
      const sc = ensureDesktopShortcut(false);
      if (sc.ok && !sc.skipped) {
        setTimeout(() => {
          sendToRenderer('session:toast', { message: '已自动创建桌面快捷方式「pi 客户端」', kind: 'info' });
        }, 1200);
      }
    }
    if (SHOT_ONLY) {
      setTimeout(async () => {
        try {
          const img = await mainWindow.webContents.capturePage();
          fs.writeFileSync(path.join(__dirname, '..', 'smoke-shot.png'), img.toPNG());
        } finally {
          app.quit();
        }
      }, 2500);
    }
  });

  mainWindow.on('maximize', () => sendToRenderer('window:maximized', true));
  mainWindow.on('unmaximize', () => sendToRenderer('window:maximized', false));

  mainWindow.on('close', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMax = mainWindow.isMaximized();
    const bounds = isMax ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    configStore.data.winX = bounds.x;
    configStore.data.winY = bounds.y;
    configStore.data.winW = bounds.width;
    configStore.data.winH = bounds.height;
    configStore.data.winMax = isMax;
    configStore.save();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url && /^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function registerIpc() {
  ipcMain.handle('app:boot-info', async () => {
    const pi = currentPi || resolveInitialPi();
    const sessionCwd = OPEN_SESSION_PATH ? readSessionCwd(OPEN_SESSION_PATH) : null;
    const savedCwd = configStore.data.lastCwd;
    const cwd = sessionCwd || (savedCwd && fs.existsSync(savedCwd) ? savedCwd : defaultCwd());
    return {
      version: APP_VERSION,
      pi,
      cwd,
      recentDirs: configStore.data.recentDirs || [],
      prefs: {
        sidebarWidth: configStore.data.sidebarWidth || 272,
        sidebarCollapsed: Boolean(configStore.data.sidebarCollapsed),
        autoCollapseThinking: Boolean(configStore.data.autoCollapseThinking)
      },
      forceSetup: FORCE_SETUP,
      openSessionPath: OPEN_SESSION_PATH,
      smokePrompt: SMOKE_PROMPT,
      sessionsRoot: getSessionsRoot(),
      agentDir: getAgentDir()
    };
  });

  ipcMain.handle('app:window-action', (_ev, action) => {
    if (!mainWindow) return false;
    if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === 'close') mainWindow.close();
    return mainWindow.isMaximized();
  });

  ipcMain.handle('app:capture-smoke', async (_ev, fileName = 'smoke.png') => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const img = await mainWindow.webContents.capturePage();
    const outPath = path.join(__dirname, '..', fileName);
    fs.writeFileSync(outPath, img.toPNG());
    return outPath;
  });

  ipcMain.handle('app:quit', () => {
    app.quit();
  });

  ipcMain.handle('app:update-prefs', (_ev, patch) => {
    if (patch && typeof patch === 'object') {
      Object.assign(configStore.data, patch);
      configStore.save();
    }
    return true;
  });

  ipcMain.handle('app:check-updates', async (_ev, manual) => {
    try {
      const rel = await checkLatest(manual ? 15000 : 8000);
      if (!rel) return { ok: false, error: '无法连接 Gitee / GitHub' };
      return {
        ok: true,
        hasUpdate: isNewer(rel.version, APP_VERSION),
        currentVersion: APP_VERSION,
        release: rel
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('app:open-external', (_ev, url) => {
    if (url) shell.openExternal(url);
  });

  ipcMain.handle('app:create-shortcut', () => {
    return ensureDesktopShortcut(true);
  });

  ipcMain.handle('app:open-path', (_ev, targetPath) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.openPath(targetPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:reveal-path', (_ev, targetPath) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:pick-directory', async (_ev, startPath) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择工作目录',
      defaultPath: startPath && fs.existsSync(startPath) ? startPath : defaultCwd(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  // Pi Locator
  ipcMain.handle('pi:detect', () => {
    const installs = detectPiInstalls(configStore.data);
    const installCmd = buildInstallCommand(installs[0] || currentPi) || INSTALL_COMMAND_TEXT;
    return {
      installs,
      installCmd,
      bashInstallCmd: BASH_INSTALL_TEXT,
      currentPi
    };
  });

  ipcMain.handle('pi:inspect-dir', (_ev, dir) => {
    return inspectDir(dir);
  });

  ipcMain.handle('pi:select', (_ev, home) => {
    const info = inspectDir(home);
    if (!info) {
      configStore.data.piHome = home;
      configStore.save();
      return { ok: false, error: '未识别到 pi' };
    }
    info.source = '已绑定';
    currentPi = info;
    configStore.data.piHome = info.home;
    configStore.save();
    return { ok: true, pi: info };
  });

  ipcMain.handle('pi:install-console', (_ev, cmd) => {
    return runInConsole(cmd || INSTALL_COMMAND_TEXT, 'pi 安装');
  });

  ipcMain.handle('pi:launch-login', (_ev, cwd) => {
    return launchLoginTerminal(currentPi, cwd || configStore.data.lastCwd || defaultCwd());
  });

  // Custom Providers & Auth
  ipcMain.handle('auth:read-custom', () => readCustomConfig());
  ipcMain.handle('auth:ensure-models', () => ensureModelsFile());
  ipcMain.handle('auth:save-custom-provider', (_ev, payload) => {
    return upsertCustomProvider(payload);
  });

  // History
  ipcMain.handle('history:list', (_ev, opts) => {
    return listSessions(opts || {});
  });

  // Sessions
  ipcMain.handle('session:create', async (_ev, { cwd, sessionPath }) => {
    if (!currentPi) resolveInitialPi();
    if (!currentPi) {
      return { ok: false, needSetup: true };
    }
    const targetCwd = cwd && fs.existsSync(cwd) ? cwd : defaultCwd();
    const id = `s${++sessionSeq}`;
    const sess = new ClientSession(id, currentPi, targetCwd, sessionPath || null);
    wireSessionEvents(sess);
    sessions.set(id, sess);
    configStore.rememberDir(targetCwd);
    broadcastOpenSessions();

    // Initialize asynchronously without blocking creation response
    sess.initialize().catch(() => {});

    return {
      ok: true,
      session: sess.toFullState(),
      recentDirs: configStore.data.recentDirs
    };
  });

  ipcMain.handle('session:close', (_ev, sessionId) => {
    const s = sessions.get(sessionId);
    if (!s) return false;
    sessions.delete(sessionId);
    s.dispose();
    broadcastOpenSessions();
    return true;
  });

  ipcMain.handle('session:restart', (_ev, sessionId) => {
    const old = sessions.get(sessionId);
    if (!old) return null;
    const cwd = old.cwd;
    const sessionPath = old.sessionPath;
    sessions.delete(sessionId);
    old.dispose();

    const id = `s${++sessionSeq}`;
    const next = new ClientSession(id, currentPi, cwd, sessionPath);
    wireSessionEvents(next);
    sessions.set(id, next);
    broadcastOpenSessions();
    next.initialize().catch(() => {});
    return next.toFullState();
  });

  ipcMain.handle('session:get-state', (_ev, sessionId) => {
    const s = sessions.get(sessionId);
    return s ? s.toFullState() : null;
  });

  ipcMain.handle('session:prompt', async (_ev, { sessionId, text, images, behavior }) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    return await s.prompt(text, images || [], behavior);
  });

  ipcMain.handle('session:bash', async (_ev, { sessionId, command }) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    return await s.runBash(command);
  });

  ipcMain.handle('session:abort', async (_ev, sessionId) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    return await s.abort();
  });

  ipcMain.handle('session:compact', async (_ev, sessionId) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    return await s.compact();
  });

  ipcMain.handle('session:rename', async (_ev, { sessionId, name }) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    return await s.rename(name);
  });

  ipcMain.handle('session:export', async (_ev, sessionId) => {
    const s = sessions.get(sessionId);
    if (!s) return { ok: false, error: '会话不存在' };
    return await s.exportHtml();
  });

  ipcMain.handle('session:set-model', async (_ev, { sessionId, provider, modelId }) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    const err = await s.setModel(provider, modelId);
    if (!err) {
      configStore.data.model = modelId;
      configStore.save();
    }
    return err;
  });

  ipcMain.handle('session:set-thinking', async (_ev, { sessionId, level }) => {
    const s = sessions.get(sessionId);
    if (!s) return '会话不存在';
    const err = await s.setThinking(level);
    if (!err) {
      configStore.data.thinking = level;
      configStore.save();
    }
    return err;
  });

  ipcMain.handle('session:refresh-models', async (_ev, sessionId) => {
    const s = sessions.get(sessionId);
    if (!s) return null;
    await s.refreshModels();
    return s.toFullState();
  });

  ipcMain.handle('session:ext-ui-resp', (_ev, { sessionId, resp }) => {
    const s = sessions.get(sessionId);
    if (s) s.sendExtUiResponse(resp);
  });
}

app.whenReady().then(() => {
  configStore = new ConfigStore();
  resolveInitialPi();
  registerIpc();
  createWindow();

  // Background silent update check
  if (!SMOKE_PROMPT && !SHOT_ONLY) {
    setTimeout(async () => {
      try {
        const rel = await checkLatest(8000);
        if (rel && isNewer(rel.version, APP_VERSION)) {
          sendToRenderer('app:update-available', rel);
        }
      } catch {
        // ignore
      }
    }, 3000);
  }
});

app.on('before-quit', () => {
  for (const s of sessions.values()) {
    try {
      s.dispose();
    } catch {
      // ignore
    }
  }
  sessions.clear();
});

app.on('window-all-closed', () => {
  app.quit();
});
