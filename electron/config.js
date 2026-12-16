const fs = require('fs');
const path = require('path');
const { app } = require('electron');

class ConfigStore {
  constructor() {
    this.data = {
      piHome: '',
      lastCwd: '',
      recentDirs: [],
      winX: null,
      winY: null,
      winW: 1280,
      winH: 820,
      winMax: false,
      sidebarWidth: 272,
      sidebarCollapsed: false,
      model: '',
      thinking: '',
      autoCollapseThinking: false,
      desktopShortcutTarget: ''
    };
    this.filePath = this._resolvePath();
    this.load();
  }

  _resolvePath() {
    // 便携优先：打包后优先写 exe 同目录，不可写再退回 userData (%APPDATA%\pi-client)
    const candidates = [];
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
      candidates.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'config.json'));
    }
    if (app && app.isPackaged) {
      candidates.push(path.join(path.dirname(process.execPath), 'config.json'));
    } else {
      candidates.push(path.join(__dirname, '..', 'config.json'));
    }
    if (app) {
      candidates.push(path.join(app.getPath('userData'), 'config.json'));
    }

    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    for (const p of candidates) {
      try {
        const dir = path.dirname(p);
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
        return p;
      } catch {
        // try next
      }
    }
    return candidates[candidates.length - 1];
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          Object.assign(this.data, parsed);
          if (!Array.isArray(this.data.recentDirs)) {
            this.data.recentDirs = [];
          }
        }
      }
    } catch {
      // Ignore corrupt config, fall back to defaults
    }
    return this.data;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2) + '\n', 'utf8');
    } catch {
      // Silent fail on read-only media
    }
  }

  rememberDir(dir) {
    if (!dir) return;
    this.data.lastCwd = dir;
    const norm = dir.toLowerCase();
    this.data.recentDirs = this.data.recentDirs.filter((d) => String(d).toLowerCase() !== norm);
    this.data.recentDirs.unshift(dir);
    if (this.data.recentDirs.length > 12) {
      this.data.recentDirs = this.data.recentDirs.slice(0, 12);
    }
    this.save();
  }
}

module.exports = { ConfigStore };
