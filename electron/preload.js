const { contextBridge, ipcRenderer, clipboard } = require('electron');

contextBridge.exposeInMainWorld('piApi', {
  // App / Window
  getBootInfo: () => ipcRenderer.invoke('app:boot-info'),
  windowAction: (action) => ipcRenderer.invoke('app:window-action', action),
  checkUpdates: (manual) => ipcRenderer.invoke('app:check-updates', manual),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  createShortcut: () => ipcRenderer.invoke('app:create-shortcut'),
  openPath: (targetPath) => ipcRenderer.invoke('app:open-path', targetPath),
  revealPath: (targetPath) => ipcRenderer.invoke('app:reveal-path', targetPath),
  pickDirectory: (startPath) => ipcRenderer.invoke('app:pick-directory', startPath),
  captureSmoke: (fileName) => ipcRenderer.invoke('app:capture-smoke', fileName),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  updatePrefs: (patch) => ipcRenderer.invoke('app:update-prefs', patch),

  // Pi Locator / Setup
  detectPi: () => ipcRenderer.invoke('pi:detect'),
  inspectPiDir: (dir) => ipcRenderer.invoke('pi:inspect-dir', dir),
  selectPi: (home) => ipcRenderer.invoke('pi:select', home),
  installPiInConsole: (cmd) => ipcRenderer.invoke('pi:install-console', cmd),
  launchLoginTerminal: (cwd) => ipcRenderer.invoke('pi:launch-login', cwd),

  // Custom Provider & Auth
  readCustomConfig: () => ipcRenderer.invoke('auth:read-custom'),
  ensureModelsFile: () => ipcRenderer.invoke('auth:ensure-models'),
  saveCustomProvider: (payload) => ipcRenderer.invoke('auth:save-custom-provider', payload),

  // Sessions & History
  listHistory: (opts) => ipcRenderer.invoke('history:list', opts),
  createSession: (cwd, sessionPath) => ipcRenderer.invoke('session:create', { cwd, sessionPath }),
  closeSession: (sessionId) => ipcRenderer.invoke('session:close', sessionId),
  restartSession: (sessionId) => ipcRenderer.invoke('session:restart', sessionId),
  getSessionState: (sessionId) => ipcRenderer.invoke('session:get-state', sessionId),
  promptSession: (sessionId, text, images, behavior) =>
    ipcRenderer.invoke('session:prompt', { sessionId, text, images, behavior }),
  bashSession: (sessionId, command) => ipcRenderer.invoke('session:bash', { sessionId, command }),
  abortSession: (sessionId) => ipcRenderer.invoke('session:abort', sessionId),
  compactSession: (sessionId) => ipcRenderer.invoke('session:compact', sessionId),
  renameSession: (sessionId, name) => ipcRenderer.invoke('session:rename', { sessionId, name }),
  exportSession: (sessionId) => ipcRenderer.invoke('session:export', sessionId),
  setModel: (sessionId, provider, modelId) =>
    ipcRenderer.invoke('session:set-model', { sessionId, provider, modelId }),
  setThinking: (sessionId, level) =>
    ipcRenderer.invoke('session:set-thinking', { sessionId, level }),
  refreshModels: (sessionId) => ipcRenderer.invoke('session:refresh-models', sessionId),
  sendExtUiResponse: (sessionId, resp) =>
    ipcRenderer.invoke('session:ext-ui-resp', { sessionId, resp }),

  // Clipboard helpers
  readClipboardImage: () => {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return null;
    const buf = img.toPNG();
    return {
      type: 'image',
      mimeType: 'image/png',
      data: buf.toString('base64')
    };
  },
  writeClipboardText: (text) => clipboard.writeText(String(text || '')),

  // Events from main
  on: (channel, handler) => {
    const allowed = new Set([
      'window:maximized',
      'sessions:open-list',
      'session:meta',
      'session:state_sync',
      'session:msg_add',
      'session:block_update',
      'session:rebuild',
      'session:toast',
      'session:ext_ui',
      'session:set_editor_text',
      'app:open-setup',
      'app:update-available',
      'smoke:run'
    ]);
    if (!allowed.has(channel)) return () => {};
    const listener = (_ev, payload) => handler(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
