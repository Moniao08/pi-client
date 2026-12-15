const fs = require('fs');
const path = require('path');
const os = require('os');

function getAgentDir() {
  return path.join(os.homedir(), '.pi', 'agent');
}

function getSessionsRoot() {
  return path.join(getAgentDir(), 'sessions');
}

function normCwd(p) {
  if (!p) return '';
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function oneLine(text, maxLen = 120) {
  if (!text) return '';
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + '…' : clean;
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const item of content) {
    if (item && item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    }
  }
  return parts.join('\n');
}

function formatRelTime(mtimeMs) {
  const diffSec = Math.max(0, (Date.now() - mtimeMs) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  const d = new Date(mtimeMs);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function readRange(filePath, position, length) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(length);
      const bytesRead = fs.readSync(fd, buf, 0, length, position);
      return buf.toString('utf8', 0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function readSessionInfo(filePath, stat, wantCwd) {
  try {
    const HEAD = 200000;
    const complete = stat.size <= HEAD;
    const head = readRange(filePath, 0, Math.min(HEAD, stat.size));
    const lines = head.split('\n');

    let cwd = null;
    let id = null;
    let name = null;
    let preview = null;
    let userMsgs = 0;

    for (const line of lines) {
      if (line.length < 5) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (!o || typeof o !== 'object') continue;
      if (o.type === 'session') {
        id = o.id || null;
        cwd = o.cwd || null;
        if (o.name) name = o.name;
      } else if (o.type === 'session_info') {
        if (o.name) name = o.name;
      } else if (o.type === 'message') {
        const m = o.message;
        if (m && m.role === 'user') {
          userMsgs++;
          if (preview === null) {
            preview = oneLine(contentText(m.content), 150);
          }
        }
      }
    }

    if (!cwd) return null;
    if (wantCwd && normCwd(cwd) !== wantCwd) return null;

    if (!name && !complete) {
      const tailPos = Math.max(0, stat.size - 32768);
      const tail = readRange(filePath, tailPos, Math.min(32768, stat.size));
      for (const tl of tail.split('\n')) {
        if (!tl.includes('session_info')) continue;
        try {
          const o = JSON.parse(tl);
          if (o && o.name) name = o.name;
        } catch {
          // ignore
        }
      }
    }

    const baseName = path.basename(filePath, '.jsonl');
    const title = name || (preview ? oneLine(preview, 54) : baseName);

    return {
      path: filePath,
      id,
      cwd,
      name: name || '',
      title,
      preview: preview || '',
      mtime: stat.mtimeMs,
      timeText: formatRelTime(stat.mtimeMs),
      messageCount: complete ? userMsgs : -1
    };
  } catch {
    return null;
  }
}

function listSessions({ cwd = null, limit = 80, search = '' } = {}) {
  const root = getSessionsRoot();
  if (!fs.existsSync(root)) return [];

  const files = [];
  try {
    const dirs = fs.readdirSync(root, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dirPath = path.join(root, d.name);
      let entries;
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of entries) {
        if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
        const full = path.join(dirPath, f.name);
        try {
          const stat = fs.statSync(full);
          files.push({ full, stat });
        } catch {
          // ignore
        }
      }
    }
  } catch {
    return [];
  }

  files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);

  const want = cwd ? normCwd(cwd) : null;
  const q = search ? search.trim().toLowerCase() : '';
  const result = [];

  for (const item of files) {
    if (result.length >= limit) break;
    const info = readSessionInfo(item.full, item.stat, want);
    if (!info) continue;
    if (q) {
      const hay = `${info.title} ${info.preview} ${info.cwd}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    result.push(info);
  }

  return result;
}

function readCustomConfig() {
  const dir = getAgentDir();
  const modelsPath = path.join(dir, 'models.json');
  const authPath = path.join(dir, 'auth.json');

  let models = { providers: {} };
  let auth = {};
  try {
    if (fs.existsSync(modelsPath)) {
      models = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
    }
  } catch {
    // ignore
  }
  try {
    if (fs.existsSync(authPath)) {
      auth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    }
  } catch {
    // ignore
  }

  return { dir, modelsPath, authPath, models, auth };
}

function ensureModelsFile() {
  const dir = getAgentDir();
  const modelsPath = path.join(dir, 'models.json');
  fs.mkdirSync(dir, { recursive: true });
  let created = false;
  if (!fs.existsSync(modelsPath)) {
    fs.writeFileSync(modelsPath, JSON.stringify({ providers: {} }, null, 2) + '\n', 'utf8');
    created = true;
  }
  return { dir, modelsPath, created };
}

function upsertCustomProvider({ id, name, baseUrl, apiKey, modelId, modelName, contextWindow = 128000, maxTokens = 16384, supportsDeveloperRole = false }) {
  const dir = getAgentDir();
  const modelsPath = path.join(dir, 'models.json');
  const authPath = path.join(dir, 'auth.json');
  fs.mkdirSync(dir, { recursive: true });

  let modelsObj = { providers: {} };
  if (fs.existsSync(modelsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(modelsPath, 'utf8'));
      if (parsed && typeof parsed === 'object') modelsObj = parsed;
    } catch {
      // keep default
    }
  }
  if (!modelsObj.providers || typeof modelsObj.providers !== 'object') {
    modelsObj.providers = {};
  }

  const existing = modelsObj.providers[id] || {};
  const existingModels = Array.isArray(existing.models) ? existing.models : [];
  const nextModels = [...existingModels];
  if (modelId && !nextModels.some((m) => m && m.id === modelId)) {
    nextModels.push({
      id: modelId,
      name: modelName || modelId,
      contextWindow: Number(contextWindow) || 128000,
      maxTokens: Number(maxTokens) || 16384
    });
  }

  modelsObj.providers[id] = {
    name: name || existing.name || id,
    baseUrl: baseUrl || existing.baseUrl,
    api: existing.api || 'openai-completions',
    compat: { ...(existing.compat || {}), supportsDeveloperRole: Boolean(supportsDeveloperRole) },
    models: nextModels
  };

  fs.writeFileSync(modelsPath, JSON.stringify(modelsObj, null, 2) + '\n', 'utf8');

  if (apiKey && apiKey.trim()) {
    let authObj = {};
    if (fs.existsSync(authPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(authPath, 'utf8'));
        if (parsed && typeof parsed === 'object') authObj = parsed;
      } catch {
        // keep default
      }
    }
    authObj[id] = { type: 'api_key', key: apiKey.trim() };
    fs.writeFileSync(authPath, JSON.stringify(authObj, null, 2) + '\n', 'utf8');
  }

  return { modelsPath, authPath };
}

function readSessionCwd(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const head = readRange(filePath, 0, 8192);
    for (const line of head.split('\n')) {
      if (!line.trim()) continue;
      const obj = JSON.parse(line);
      if (obj && obj.type === 'session' && obj.cwd && fs.existsSync(obj.cwd)) {
        return obj.cwd;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

module.exports = {
  getAgentDir,
  getSessionsRoot,
  contentText,
  listSessions,
  readSessionCwd,
  readCustomConfig,
  ensureModelsFile,
  upsertCustomProvider
};
