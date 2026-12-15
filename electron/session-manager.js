const { EventEmitter } = require('events');
const { PiRpc } = require('./pi-rpc');
const { contentText } = require('./session-store');

function oneLine(text, maxLen = 42) {
  if (!text) return '';
  const clean = String(text).replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + '…' : clean;
}

function extractImages(content) {
  const images = [];
  if (!Array.isArray(content)) return images;
  for (const c of content) {
    if (!c || c.type !== 'image') continue;
    const src = c.source && typeof c.source === 'object' ? c.source : null;
    const data = src ? src.data : c.data;
    const mime = (src ? src.mediaType : c.mimeType) || 'image/png';
    if (data) images.push(`data:${mime};base64,${data}`);
  }
  return images;
}

function resultPayload(content) {
  if (typeof content === 'string') return { text: content, images: [] };
  if (!Array.isArray(content)) return { text: '', images: [] };
  const parts = [];
  const images = [];
  for (const c of content) {
    if (!c) continue;
    if (c.type === 'text') {
      parts.push(c.text || '');
    } else if (c.type === 'image') {
      const imgs = extractImages([c]);
      if (imgs.length) images.push(...imgs);
      parts.push('[图片]');
    }
  }
  return { text: parts.join('\n'), images };
}

class ClientSession extends EventEmitter {
  constructor(id, pi, cwd, sessionPath = null) {
    super();
    this.id = id;
    this.pi = pi;
    this.cwd = cwd;
    this.sessionPath = sessionPath;
    this.name = '';
    this.dead = false;
    this.exitCode = null;
    this.streaming = false;

    this.messages = [];
    this.toolIndex = new Map();
    this.models = [];
    this.modelsLoaded = false;
    this.model = null;
    this.levels = ['off'];
    this.thinkingLevel = 'off';
    this.commands = [];

    this.hasStats = false;
    this.ctxTokens = 0;
    this.ctxWindow = 0;
    this.ctxPercent = 0;
    this.cost = 0;

    this.steering = [];
    this.followUp = [];
    this.statuses = {};
    this.widgets = {};

    this._live = null;
    this._pendingUsers = [];
    this._msgSeq = 0;
    this._blockSeq = 0;
    this._flushTimer = null;
    this._dirtyMeta = false;
    this._dirtyBlocks = new Set();

    this.rpc = new PiRpc();
    this.rpc.on('event', (ev) => this._onEvent(ev));
    this.rpc.on('errLine', (line) => {
      this.emit('stderr', line);
    });
    this.rpc.on('exited', (code) => {
      this.dead = true;
      this.exitCode = code;
      this.streaming = false;
      this._emitMetaNow();
      this.emit('changed');
    });
    this.rpc.start(pi, cwd, sessionPath, null);
  }

  get title() {
    if (this.name) return this.name;
    for (const m of this.messages) {
      if (m.role === 'user' && m.text) return oneLine(m.text, 44);
    }
    return '新对话';
  }

  toSummary() {
    return {
      id: this.id,
      cwd: this.cwd,
      sessionPath: this.sessionPath,
      name: this.name,
      title: this.title,
      dead: this.dead,
      exitCode: this.exitCode,
      streaming: this.streaming,
      model: this.model,
      thinkingLevel: this.thinkingLevel,
      hasStats: this.hasStats,
      ctxTokens: this.ctxTokens,
      ctxWindow: this.ctxWindow,
      ctxPercent: this.ctxPercent,
      cost: this.cost,
      modelsLoaded: this.modelsLoaded,
      steering: this.steering,
      followUp: this.followUp,
      statuses: this.statuses,
      widgets: this.widgets,
      messageCount: this.messages.length
    };
  }

  toFullState() {
    return {
      ...this.toSummary(),
      models: this.models,
      levels: this.levels,
      commands: this.commands,
      messages: this.messages
    };
  }

  async _cmd(cmd, timeout = 0) {
    const res = await this.rpc.request(cmd, timeout);
    if (!res) return null;
    if (res.success === false) {
      throw new Error(res.error || '命令执行失败');
    }
    return res.data || null;
  }

  async initialize() {
    try {
      const st = await this._cmd({ type: 'get_state' }, 120000);
      this._applyState(st);
    } catch (err) {
      this.emit('toast', { message: `读取状态失败：${err.message}`, kind: 'error' });
    }

    await Promise.all([
      this.refreshModels(),
      this.refreshLevels(),
      this.refreshCommands(),
      this.refreshMessages(),
      this.refreshStats()
    ]);

    this._emitMetaNow();
    this.emit('state_sync', this.toFullState());
    this.emit('changed');
  }

  _applyState(st) {
    if (!st) return;
    if (st.model) this.model = st.model;
    if (st.thinkingLevel) this.thinkingLevel = st.thinkingLevel;
    if (st.sessionFile) this.sessionPath = st.sessionFile;
    if (st.sessionName) this.name = st.sessionName;
    if (typeof st.isStreaming === 'boolean') this.streaming = st.isStreaming;
    this._scheduleMeta();
  }

  async refreshModels() {
    try {
      const d = await this._cmd({ type: 'get_available_models' }, 60000);
      this.models = d && Array.isArray(d.models) ? d.models : [];
    } catch {
      // keep existing
    }
    this.modelsLoaded = true;
    this._scheduleMeta();
    this.emit('changed');
  }

  async refreshLevels() {
    try {
      const d = await this._cmd({ type: 'get_available_thinking_levels' }, 60000);
      const list = d && Array.isArray(d.levels) ? d.levels.filter(Boolean) : [];
      this.levels = list.length ? list : ['off'];
    } catch {
      if (!this.levels.length) this.levels = ['off'];
    }
    this._scheduleMeta();
  }

  async refreshCommands() {
    try {
      const d = await this._cmd({ type: 'get_commands' }, 60000);
      this.commands = d && Array.isArray(d.commands) ? d.commands : [];
    } catch {
      // ignore
    }
    this._scheduleMeta();
  }

  async refreshStats() {
    try {
      const d = await this._cmd({ type: 'get_session_stats' }, 60000);
      if (!d) return;
      if (d.contextUsage) {
        this.hasStats = true;
        this.ctxTokens = Number(d.contextUsage.tokens || 0);
        this.ctxWindow = Number(d.contextUsage.contextWindow || 0);
        this.ctxPercent = Number(d.contextUsage.percent || 0);
      }
      if (typeof d.cost === 'number') this.cost = d.cost;
      this._scheduleMeta();
    } catch {
      // ignore
    }
  }

  async refreshMessages() {
    try {
      const d = await this._cmd({ type: 'get_messages' }, 180000);
      if (!d) return;
      const rawMsgs = Array.isArray(d.messages) ? d.messages : [];
      const built = [];
      const tools = new Map();

      for (const m of rawMsgs) {
        if (!m || !m.role || m.role === 'system') continue;
        if (m.role === 'user') {
          built.push({
            id: `m${++this._msgSeq}`,
            role: 'user',
            text: contentText(m.content),
            images: extractImages(m.content),
            blocks: []
          });
        } else if (m.role === 'assistant') {
          const cm = {
            id: `m${++this._msgSeq}`,
            role: 'assistant',
            text: '',
            images: [],
            blocks: []
          };
          const arr = Array.isArray(m.content) ? m.content : [];
          arr.forEach((c, bi) => {
            if (!c) return;
            if (c.type === 'text') {
              cm.blocks.push({
                id: `b${++this._blockSeq}`,
                kind: 'text',
                text: c.text || '',
                contentIndex: bi
              });
            } else if (c.type === 'thinking') {
              cm.blocks.push({
                id: `b${++this._blockSeq}`,
                kind: 'thinking',
                text: c.thinking || '',
                contentIndex: bi
              });
            } else if (c.type === 'toolCall') {
              const b = {
                id: `b${++this._blockSeq}`,
                kind: 'tool',
                toolCallId: c.id || null,
                toolName: c.name || '',
                args: c.arguments || null,
                argsRaw: '',
                output: '',
                resultImages: [],
                isError: false,
                running: true,
                contentIndex: bi
              };
              cm.blocks.push(b);
              if (b.toolCallId) tools.set(b.toolCallId, b);
            }
          });
          built.push(cm);
        } else if (m.role === 'toolResult') {
          const b = m.toolCallId ? tools.get(m.toolCallId) : null;
          if (b) {
            const res = resultPayload(m.content);
            b.output = res.text;
            b.resultImages = res.images;
            b.isError = Boolean(m.isError);
            b.running = false;
          }
        } else if (m.role === 'bashExecution') {
          built.push({
            id: `m${++this._msgSeq}`,
            role: 'assistant',
            text: '',
            images: [],
            blocks: [{
              id: `b${++this._blockSeq}`,
              kind: 'tool',
              toolCallId: null,
              toolName: 'bash',
              args: { command: m.command || '' },
              argsRaw: '',
              output: m.output || '',
              resultImages: [],
              isError: Number(m.exitCode || 0) !== 0,
              running: false,
              contentIndex: 0
            }]
          });
        }
      }

      this.messages = built;
      this.toolIndex = tools;
      this.emit('rebuild', this.toFullState());
      this.emit('changed');
    } catch (err) {
      this.emit('toast', { message: `刷新对话失败：${err.message}`, kind: 'error' });
    }
  }

  _scheduleMeta() {
    this._dirtyMeta = true;
    this._scheduleFlush();
  }

  _scheduleBlock(msgId, block) {
    this._dirtyBlocks.add({ msgId, block });
    this._scheduleFlush();
  }

  _scheduleFlush() {
    if (this._flushTimer) return;
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null;
      if (this._dirtyBlocks.size > 0) {
        // Deduplicate by block id, keeping latest ref
        const byBlock = new Map();
        for (const item of this._dirtyBlocks) {
          byBlock.set(item.block.id, item);
        }
        this._dirtyBlocks.clear();
        for (const item of byBlock.values()) {
          this.emit('block_update', {
            sessionId: this.id,
            messageId: item.msgId,
            block: { ...item.block }
          });
        }
      }
      if (this._dirtyMeta) {
        this._dirtyMeta = false;
        this.emit('meta', this.toSummary());
      }
    }, 32);
  }

  _emitMetaNow() {
    this._dirtyMeta = false;
    this.emit('meta', this.toSummary());
  }

  _onEvent(ev) {
    const t = ev.type;
    try {
      if (t === 'message_start') this._onMessageStart(ev.message);
      else if (t === 'message_update') this._onMessageUpdate(ev);
      else if (t === 'message_end') this._onMessageEnd(ev.message);
      else if (t === 'tool_execution_start') this._onToolStart(ev);
      else if (t === 'tool_execution_update') this._onToolUpdate(ev);
      else if (t === 'tool_execution_end') this._onToolEnd(ev);
      else if (t === 'agent_start') {
        this.streaming = true;
        this._emitMetaNow();
        this.emit('changed');
      } else if (t === 'agent_settled' || t === 'agent_end') {
        this.streaming = false;
        this._emitMetaNow();
        this.emit('changed');
        Promise.all([this.refreshMessages(), this.refreshStats()]).catch(() => {});
      } else if (t === 'queue_update') {
        this.steering = Array.isArray(ev.steering) ? ev.steering.filter(Boolean) : [];
        this.followUp = Array.isArray(ev.followUp) ? ev.followUp.filter(Boolean) : [];
        this._scheduleMeta();
      } else if (t === 'session_info_changed') {
        this.name = ev.name || '';
        this._scheduleMeta();
        this.emit('changed');
      } else if (t === 'compaction_start') {
        this.emit('toast', {
          message: ev.reason === 'manual' ? '正在压缩上下文…' : '上下文接近上限，自动压缩中…',
          kind: 'info'
        });
      } else if (t === 'compaction_end') {
        if (ev.errorMessage) {
          this.emit('toast', { message: `压缩失败：${ev.errorMessage}`, kind: 'error' });
        } else if (!ev.aborted) {
          this.emit('toast', { message: '上下文已压缩', kind: 'info' });
        }
        this.refreshStats().catch(() => {});
      } else if (t === 'auto_retry_start') {
        this.emit('toast', { message: '请求失败，正在自动重试…', kind: 'warn' });
      } else if (t === 'auto_retry_end') {
        if (ev.success === false) {
          this.emit('toast', { message: '自动重试最终失败', kind: 'error' });
        }
      } else if (t === 'extension_error') {
        this.emit('toast', { message: `扩展出错：${ev.error || ''}`, kind: 'error' });
      } else if (t === 'extension_ui_request') {
        this._onExtUi(ev);
      }
    } catch {
      // ignore malformed event
    }
  }

  _onExtUi(ev) {
    const method = ev.method;
    if (method === 'notify') {
      const kind = ev.notifyType === 'error' ? 'error' : ev.notifyType === 'warning' ? 'warn' : 'info';
      this.emit('toast', { message: ev.message || '', kind });
      return;
    }
    if (method === 'setStatus') {
      const key = ev.statusKey || '';
      if (ev.statusText) this.statuses[key] = ev.statusText;
      else delete this.statuses[key];
      this._scheduleMeta();
      return;
    }
    if (method === 'setWidget') {
      const key = ev.widgetKey || '';
      if (Array.isArray(ev.widgetLines) && ev.widgetLines.length > 0) {
        this.widgets[key] = { lines: ev.widgetLines, placement: ev.widgetPlacement || 'aboveEditor' };
      } else {
        delete this.widgets[key];
      }
      this._scheduleMeta();
      return;
    }
    if (method === 'setTitle') {
      if (ev.title) {
        this.name = ev.title;
        this._scheduleMeta();
      }
      return;
    }
    if (method === 'set_editor_text') {
      this.emit('set_editor_text', ev.text || '');
      return;
    }
    if (method === 'select' || method === 'confirm' || method === 'input' || method === 'editor') {
      this.emit('ext_ui', ev);
    }
  }

  _onMessageStart(m) {
    if (!m) return;
    if (m.role === 'user') {
      if (this._pendingUsers.length > 0) {
        this._pendingUsers.shift();
        return;
      }
      const cm = {
        id: `m${++this._msgSeq}`,
        role: 'user',
        text: contentText(m.content),
        images: extractImages(m.content),
        blocks: []
      };
      this.messages.push(cm);
      this.emit('msg_add', { sessionId: this.id, message: cm });
      this._scheduleMeta();
    } else if (m.role === 'assistant') {
      const cm = {
        id: `m${++this._msgSeq}`,
        role: 'assistant',
        text: '',
        images: [],
        blocks: [],
        isLive: true
      };
      this.messages.push(cm);
      this._live = cm;
      this.streaming = true;
      this.emit('msg_add', { sessionId: this.id, message: cm });
      this._emitMetaNow();
      this.emit('changed');
    }
  }

  _ensureLive() {
    if (this._live) return this._live;
    const cm = {
      id: `m${++this._msgSeq}`,
      role: 'assistant',
      text: '',
      images: [],
      blocks: [],
      isLive: true
    };
    this.messages.push(cm);
    this._live = cm;
    this.emit('msg_add', { sessionId: this.id, message: cm });
    return cm;
  }

  _ensureBlock(kind, idx) {
    const live = this._ensureLive();
    let b = live.blocks.find((x) => x.kind === kind && x.contentIndex === idx);
    if (b) return { msg: live, block: b, created: false };
    b = {
      id: `b${++this._blockSeq}`,
      kind,
      text: '',
      contentIndex: idx
    };
    live.blocks.push(b);
    return { msg: live, block: b, created: true };
  }

  _ensureTool(id, name) {
    if (id && this.toolIndex.has(id)) {
      const block = this.toolIndex.get(id);
      const msg = this.messages.find((m) => m.blocks.includes(block)) || this._live;
      return { msg, block, created: false };
    }
    const live = this._ensureLive();
    const block = {
      id: `b${++this._blockSeq}`,
      kind: 'tool',
      toolCallId: id || null,
      toolName: name || '',
      args: null,
      argsRaw: '',
      output: '',
      resultImages: [],
      isError: false,
      running: true,
      contentIndex: 1000 + live.blocks.length
    };
    live.blocks.push(block);
    if (id) this.toolIndex.set(id, block);
    return { msg: live, block, created: true };
  }

  _onMessageUpdate(ev) {
    const a = ev.assistantMessageEvent;
    if (!a) return;
    const t = a.type;
    const idx = Number(a.contentIndex || 0);

    if (t === 'text_start' || t === 'text_delta' || t === 'text_end') {
      const { msg, block } = this._ensureBlock('text', idx);
      if (t === 'text_delta') block.text += a.delta || '';
      else if (t === 'text_end' && typeof a.content === 'string') block.text = a.content;
      this._scheduleBlock(msg.id, block);
    } else if (t === 'thinking_start' || t === 'thinking_delta' || t === 'thinking_end') {
      const { msg, block } = this._ensureBlock('thinking', idx);
      if (t === 'thinking_delta') block.text += a.delta || '';
      else if (t === 'thinking_end' && typeof a.content === 'string') block.text = a.content;
      this._scheduleBlock(msg.id, block);
    } else if (t === 'toolcall_start') {
      const { msg, block } = this._ensureTool(a.id, a.toolName);
      block.running = true;
      this._scheduleBlock(msg.id, block);
    } else if (t === 'toolcall_delta') {
      const { msg, block } = this._ensureTool(a.id, a.toolName);
      block.argsRaw += a.delta || '';
      this._scheduleBlock(msg.id, block);
    } else if (t === 'toolcall_end') {
      const tc = a.toolCall;
      if (tc) {
        const { msg, block } = this._ensureTool(tc.id, tc.name);
        if (tc.arguments) block.args = tc.arguments;
        if (tc.name) block.toolName = tc.name;
        this._scheduleBlock(msg.id, block);
      }
    }
  }

  _onMessageEnd(m) {
    if (m && m.role === 'assistant') {
      if (this._live) this._live.isLive = false;
      this._live = null;
      if (m.errorMessage) {
        this.emit('toast', { message: m.errorMessage, kind: 'error' });
      }
      this._scheduleMeta();
      this.emit('changed');
    }
  }

  _onToolStart(ev) {
    const { msg, block } = this._ensureTool(ev.toolCallId, ev.toolName);
    if (ev.args) block.args = ev.args;
    if (ev.toolName) block.toolName = ev.toolName;
    block.running = true;
    this._scheduleBlock(msg.id, block);
  }

  _onToolUpdate(ev) {
    const { msg, block } = this._ensureTool(ev.toolCallId, ev.toolName);
    const pr = ev.partialResult;
    if (pr) {
      const res = resultPayload(pr.content);
      block.output = res.text;
      block.resultImages = res.images;
    }
    block.running = true;
    this._scheduleBlock(msg.id, block);
  }

  _onToolEnd(ev) {
    const { msg, block } = this._ensureTool(ev.toolCallId, ev.toolName);
    const r = ev.result;
    if (r) {
      const res = resultPayload(r.content);
      block.output = res.text;
      block.resultImages = res.images;
    }
    block.isError = Boolean(ev.isError);
    block.running = false;
    this._scheduleBlock(msg.id, block);
  }

  async prompt(text, images = [], behavior = null) {
    const cmd = { type: 'prompt', message: text };
    if (images && images.length > 0) cmd.images = images;
    if (this.streaming) cmd.streamingBehavior = behavior || 'steer';

    const cm = {
      id: `m${++this._msgSeq}`,
      role: 'user',
      text,
      images: (images || []).map((img) => `data:${img.mimeType || 'image/png'};base64,${img.data}`),
      blocks: []
    };

    this.messages.push(cm);
    this._pendingUsers.push(text);
    this.emit('msg_add', { sessionId: this.id, message: cm });
    this._scheduleMeta();
    this.emit('changed');

    try {
      await this._cmd(cmd, 120000);
      return null;
    } catch (err) {
      const idx = this.messages.indexOf(cm);
      if (idx >= 0) this.messages.splice(idx, 1);
      if (this._pendingUsers.length > 0) this._pendingUsers.pop();
      this.emit('rebuild', this.toFullState());
      this._scheduleMeta();
      return err.message || '发送失败';
    }
  }

  async runBash(command) {
    try {
      await this._cmd({ type: 'bash', command }, 600000);
      await this.refreshMessages();
      await this.refreshStats();
      return null;
    } catch (err) {
      return err.message || '执行失败';
    }
  }

  async setModel(provider, modelId) {
    try {
      const m = await this._cmd({ type: 'set_model', provider, modelId }, 60000);
      if (m) this.model = m;
      await this.refreshLevels();
      this._emitMetaNow();
      return null;
    } catch (err) {
      return err.message || '切换模型失败';
    }
  }

  async setThinking(level) {
    try {
      await this._cmd({ type: 'set_thinking_level', level }, 60000);
      this.thinkingLevel = level;
      this._emitMetaNow();
      return null;
    } catch (err) {
      return err.message || '设置思考等级失败';
    }
  }

  async abort() {
    try {
      await this._cmd({ type: 'clear_queue' }, 30000);
    } catch {
      // ignore
    }
    try {
      await this._cmd({ type: 'abort' }, 120000);
      return null;
    } catch (err) {
      return err.message || '中止失败';
    }
  }

  async compact() {
    try {
      await this._cmd({ type: 'compact' }, 900000);
      await this.refreshMessages();
      await this.refreshStats();
      return null;
    } catch (err) {
      return err.message || '压缩失败';
    }
  }

  async rename(name) {
    try {
      await this._cmd({ type: 'set_session_name', name }, 30000);
      this.name = name;
      this._emitMetaNow();
      this.emit('changed');
      return null;
    } catch (err) {
      return err.message || '重命名失败';
    }
  }

  async exportHtml() {
    try {
      const d = await this._cmd({ type: 'export_html' }, 180000);
      return { ok: true, path: d ? d.path : '' };
    } catch (err) {
      return { ok: false, error: err.message || '导出失败' };
    }
  }

  sendExtUiResponse(resp) {
    try {
      this.rpc.send({ type: 'extension_ui_response', ...resp });
    } catch {
      // ignore
    }
  }

  dispose() {
    if (this._flushTimer) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
    if (this.rpc) {
      this.rpc.dispose();
      this.rpc = null;
    }
  }
}

module.exports = { ClientSession };
