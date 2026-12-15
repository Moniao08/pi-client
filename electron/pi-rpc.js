const { EventEmitter } = require('events');
const { spawn, execFileSync } = require('child_process');

const TIMEOUTS = {
  compact: 900000,
  bash: 600000,
  abort: 120000,
  export_html: 180000,
  get_messages: 180000,
  get_entries: 180000,
  new_session: 180000,
  switch_session: 180000,
  prompt: 120000
};

class PiRpc extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.pending = new Map();
    this.seq = 0;
    this.dead = false;
    this.cwd = '';
    this._buffer = '';
  }

  get alive() {
    return !this.dead && this.proc !== null && this.proc.exitCode === null;
  }

  get pid() {
    return this.proc ? this.proc.pid : 0;
  }

  start(pi, cwd, sessionPath = null, name = null) {
    this.cwd = cwd;
    this.dead = false;
    this._buffer = '';

    const env = {
      ...process.env,
      NO_COLOR: '1',
      FORCE_COLOR: '0'
    };

    if (pi.isRpc) {
      const args = [pi.rpcEntry];
      if (sessionPath) args.push('--session', sessionPath);
      if (name) args.push('--name', name);
      this.proc = spawn(pi.nodeExe, args, {
        cwd,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } else {
      const extraParts = [];
      if (sessionPath) extraParts.push(`--session "${sessionPath.replace(/"/g, '\\"')}"`);
      if (name) extraParts.push(`--name "${name.replace(/"/g, '\\"')}"`);
      const extra = extraParts.length ? ' ' + extraParts.join(' ') : '';
      const cmdLine = `"${pi.piCmd}" --mode rpc${extra}`;
      this.proc = spawn('cmd.exe', ['/c', cmdLine], {
        cwd,
        env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    }

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => this._onStdoutChunk(chunk));

    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk) => {
      const lines = String(chunk).split(/\r?\n/);
      for (const line of lines) {
        if (line.trim()) this.emit('errLine', line);
      }
    });

    this.proc.on('error', (err) => {
      this.emit('errLine', err.message || String(err));
      this._markDead(1);
    });

    this.proc.on('exit', (code) => {
      this._markDead(typeof code === 'number' ? code : 0);
    });
  }

  _onStdoutChunk(chunk) {
    this._buffer += chunk;
    let idx;
    while ((idx = this._buffer.indexOf('\n')) >= 0) {
      const line = this._buffer.slice(0, idx).replace(/\r$/, '');
      this._buffer = this._buffer.slice(idx + 1);
      if (!line) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (!obj || typeof obj !== 'object') continue;

      if (obj.type === 'response' && obj.id) {
        const entry = this.pending.get(obj.id);
        if (entry) {
          this.pending.delete(obj.id);
          clearTimeout(entry.timer);
          entry.resolve(obj);
          continue;
        }
      }
      this.emit('event', obj);
    }
  }

  _markDead(code = 0) {
    if (this.dead) return;
    this.dead = true;
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('pi 进程已退出'));
    }
    this.pending.clear();
    this.emit('exited', code);
  }

  send(cmd) {
    if (this.dead || !this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      throw new Error('pi 进程不可用');
    }
    this.proc.stdin.write(JSON.stringify(cmd) + '\n', 'utf8');
  }

  request(cmd, timeoutMs = 0) {
    if (cmd.type === 'extension_ui_response') {
      return new Promise((resolve, reject) => {
        try {
          this.send(cmd);
          resolve(null);
        } catch (err) {
          reject(err);
        }
      });
    }

    if (this.dead) {
      return Promise.reject(new Error('pi 进程已退出'));
    }

    const id = `c${++this.seq}`;
    const payload = { ...cmd, id };
    const ms = timeoutMs > 0 ? timeoutMs : (TIMEOUTS[cmd.type] || 180000);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`请求超时（${cmd.type}）`));
        }
      }, ms);

      this.pending.set(id, { resolve, reject, timer });

      try {
        this.send(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  dispose() {
    if (!this.proc) return;
    const pid = this.proc.pid;
    try {
      if (this.proc.exitCode === null && pid) {
        if (process.platform === 'win32') {
          try {
            execFileSync('taskkill.exe', ['/T', '/F', '/PID', String(pid)], {
              timeout: 3000,
              windowsHide: true,
              stdio: 'ignore'
            });
          } catch {
            this.proc.kill('SIGKILL');
          }
        } else {
          this.proc.kill('SIGKILL');
        }
      }
    } catch {
      // ignore
    }
    this.proc = null;
    this._markDead(0);
  }
}

module.exports = { PiRpc };
