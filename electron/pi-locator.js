const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const INSTALL_COMMAND_TEXT = 'npm install -g --ignore-scripts @earendil-works/pi-coding-agent';
const BASH_INSTALL_TEXT = 'curl -fsSL https://pi.dev/install.sh | sh';

function splitPath() {
  const raw = process.env.PATH || process.env.Path || '';
  return raw.split(path.delimiter).filter(Boolean);
}

function findInPath(fileName) {
  for (const dir of splitPath()) {
    try {
      const candidate = path.join(dir, fileName);
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return null;
}

function readVersion(pkgDir) {
  try {
    const pj = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pj)) return null;
    const data = JSON.parse(fs.readFileSync(pj, 'utf8'));
    return typeof data.version === 'string' ? data.version : null;
  } catch {
    return null;
  }
}

function inspectDir(dir) {
  if (!dir || typeof dir !== 'string') return null;
  let full;
  try {
    full = path.resolve(dir.trim().replace(/^"+|"+$/g, '').trim());
  } catch {
    return null;
  }
  if (!fs.existsSync(full)) return null;

  let pkg = path.join(full, 'node_modules', '@earendil-works', 'pi-coding-agent');
  let entry = path.join(pkg, 'dist', 'bundle', 'rpc-entry.js');
  if (!fs.existsSync(entry)) {
    const altEntry = path.join(full, 'dist', 'bundle', 'rpc-entry.js');
    if (fs.existsSync(altEntry)) {
      pkg = full;
      entry = altEntry;
    } else {
      entry = null;
    }
  }

  if (entry) {
    let nodeExe = path.join(full, 'node.exe');
    if (!fs.existsSync(nodeExe)) {
      nodeExe = findInPath('node.exe') || findInPath('node') || 'node';
    }
    return {
      home: full,
      nodeExe,
      rpcEntry: entry,
      cliEntry: path.join(path.dirname(entry), 'cli.js'),
      piCmd: null,
      version: readVersion(pkg),
      source: '',
      isRpc: true,
      key: full.toLowerCase()
    };
  }

  const cmd = path.join(full, process.platform === 'win32' ? 'pi.cmd' : 'pi');
  if (fs.existsSync(cmd)) {
    return {
      home: full,
      nodeExe: null,
      rpcEntry: null,
      cliEntry: null,
      piCmd: cmd,
      version: readVersion(pkg),
      source: '',
      isRpc: false,
      key: full.toLowerCase()
    };
  }

  return null;
}

function runWherePi() {
  try {
    const cmd = process.platform === 'win32' ? 'where pi' : 'which pi';
    const out = execSync(cmd, { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0 && fs.existsSync(lines[0])) {
      return path.dirname(lines[0]);
    }
  } catch {
    // ignore
  }
  return null;
}

function detectPiInstalls(configData) {
  const found = [];
  const seen = new Set();

  const add = (dir, source) => {
    const info = inspectDir(dir);
    if (!info || seen.has(info.key)) return;
    seen.add(info.key);
    info.source = source;
    found.push(info);
  };

  if (configData && configData.piHome) add(configData.piHome, '配置文件');

  const local = process.env.LOCALAPPDATA;
  const roaming = process.env.APPDATA;
  const user = process.env.USERPROFILE || process.env.HOME;

  if (local) add(path.join(local, 'pi-node', 'current'), '官方安装器');
  if (roaming) add(path.join(roaming, 'npm'), 'npm 全局');
  if (local) add(path.join(local, 'Programs', 'pi'), 'Programs');
  if (user) add(path.join(user, '.pi', 'npm'), 'pi 自更新目录');

  for (const d of splitPath()) add(d, 'PATH');

  const whereDir = runWherePi();
  if (whereDir) add(whereDir, 'where pi');

  return found;
}

function buildInstallCommand(hint) {
  let npm = null;
  if (hint && hint.home) {
    const cand = path.join(hint.home, process.platform === 'win32' ? 'npm.cmd' : 'npm');
    if (fs.existsSync(cand)) npm = cand;
  }
  if (!npm) npm = findInPath('npm.cmd') || findInPath('npm.exe') || findInPath('npm');
  if (!npm) return null;
  return `"${npm}" install -g --ignore-scripts @earendil-works/pi-coding-agent`;
}

function runInConsole(command, title = 'pi 安装', cwd = null) {
  if (!command) return false;
  try {
    if (process.platform === 'win32') {
      const child = spawn('cmd.exe', ['/c', 'start', title, 'cmd.exe', '/k', command], {
        cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
        detached: true,
        stdio: 'ignore',
        windowsVerbatimArguments: false
      });
      child.unref();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function launchLoginTerminal(pi, cwd) {
  if (!pi) return false;
  let cmd = '';
  if (pi.isRpc) {
    const cli = pi.cliEntry && fs.existsSync(pi.cliEntry)
      ? pi.cliEntry
      : path.join(path.dirname(pi.rpcEntry), '..', 'cli.js');
    cmd = `"${pi.nodeExe}" "${cli}"`;
  } else if (pi.piCmd) {
    cmd = `"${pi.piCmd}"`;
  } else {
    cmd = 'pi';
  }
  const cdPart = cwd && fs.existsSync(cwd) ? `cd /d "${cwd}" && ` : '';
  return runInConsole(`${cdPart}${cmd}`, 'pi 登录（输入 /login）', cwd);
}

module.exports = {
  INSTALL_COMMAND_TEXT,
  BASH_INSTALL_TEXT,
  inspectDir,
  detectPiInstalls,
  buildInstallCommand,
  runInConsole,
  launchLoginTerminal
};
