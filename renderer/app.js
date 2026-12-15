(function () {
  const { renderMarkdown, escapeHtml } = window.PiMarkdown;
  const Modals = window.PiModals;

  const state = {
    boot: null,
    pi: null,
    cwd: '',
    recentDirs: [],
    openSessions: [],
    activeId: null,
    activeSession: null, // full state of active session
    history: [],
    historyScope: 'cwd', // 'cwd' | 'all'
    historyQuery: '',
    attachments: [],
    pendingUpdate: null,
    lastAuthError: '',
    sidebarCollapsed: false,
    nearBottom: true,
    paletteItems: [],
    paletteIndex: 0
  };

  // DOM Elements
  const el = {
    sidebar: document.getElementById('sidebar'),
    sidebarResizer: document.getElementById('sidebarResizer'),
    btnToggleSidebar: document.getElementById('btnToggleSidebar'),
    sessionTitle: document.getElementById('sessionTitle'),
    cwdPill: document.getElementById('cwdPill'),
    btnAuthWarn: document.getElementById('btnAuthWarn'),
    btnModelPicker: document.getElementById('btnModelPicker'),
    modelLabel: document.getElementById('modelLabel'),
    btnThinkPicker: document.getElementById('btnThinkPicker'),
    thinkLabel: document.getElementById('thinkLabel'),
    ctxMeter: document.getElementById('ctxMeter'),
    ctxBarFill: document.getElementById('ctxBarFill'),
    ctxPct: document.getElementById('ctxPct'),
    btnCopyAll: document.getElementById('btnCopyAll'),
    btnCompact: document.getElementById('btnCompact'),
    btnExport: document.getElementById('btnExport'),
    btnRename: document.getElementById('btnRename'),
    btnRestart: document.getElementById('btnRestart'),
    btnSetup: document.getElementById('btnSetup'),
    winMin: document.getElementById('winMin'),
    winMax: document.getElementById('winMax'),
    winClose: document.getElementById('winClose'),

    btnNewSession: document.getElementById('btnNewSession'),
    btnRecentDirs: document.getElementById('btnRecentDirs'),
    dirPath: document.getElementById('dirPath'),
    btnPickDir: document.getElementById('btnPickDir'),
    btnRevealDir: document.getElementById('btnRevealDir'),
    openCount: document.getElementById('openCount'),
    openList: document.getElementById('openList'),
    scopeCwd: document.getElementById('scopeCwd'),
    scopeAll: document.getElementById('scopeAll'),
    historySearch: document.getElementById('historySearch'),
    historyList: document.getElementById('historyList'),
    btnOpenDataDir: document.getElementById('btnOpenDataDir'),
    btnFooterPi: document.getElementById('btnFooterPi'),

    chatScroll: document.getElementById('chatScroll'),
    chatColumn: document.getElementById('chatColumn'),
    btnJumpBottom: document.getElementById('btnJumpBottom'),

    slashPalette: document.getElementById('slashPalette'),
    widgetStrip: document.getElementById('widgetStrip'),
    queueBanner: document.getElementById('queueBanner'),
    attachStrip: document.getElementById('attachStrip'),
    composerBox: document.getElementById('composerBox'),
    composerInput: document.getElementById('composerInput'),
    btnStop: document.getElementById('btnStop'),
    btnSend: document.getElementById('btnSend'),

    statusText: document.getElementById('statusText'),
    btnUpdateChip: document.getElementById('btnUpdateChip'),
    btnVersionCheck: document.getElementById('btnVersionCheck'),

    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightboxImg'),
    toastStack: document.getElementById('toastStack')
  };

  /* ---------------- Utilities ---------------- */
  function showToast(message, kind = 'info') {
    if (!message) return;
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = message;
    el.toastStack.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity 0.2s';
      setTimeout(() => t.remove(), 220);
    }, 3600);
  }

  function fmtTokens(n) {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
    if (n >= 1000) return `${Math.round(n / 1000)}k`;
    return String(n || 0);
  }

  function shortFolder(p) {
    if (!p) return '—';
    const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
    return parts[parts.length - 1] || p;
  }

  function looksLikeAuthError(msg) {
    if (!msg) return false;
    const m = String(msg).toLowerCase();
    const keys = [
      '401', '403', 'unauthorized', 'api key', 'apikey', 'api_key',
      'auth', 'credential', 'no model', 'not configured', 'quota',
      '未配置', '鉴权', '密钥', '登录', '认证', '余额'
    ];
    return keys.some((k) => m.includes(k));
  }

  function scrollToBottom(force = false) {
    if (force || state.nearBottom) {
      requestAnimationFrame(() => {
        el.chatScroll.scrollTop = el.chatScroll.scrollHeight;
        state.nearBottom = true;
        el.btnJumpBottom.classList.add('hidden');
      });
    }
  }

  /* ---------------- Sidebar & Layout ---------------- */
  function applySidebarState() {
    if (state.sidebarCollapsed) {
      el.sidebar.classList.add('collapsed');
      el.sidebarResizer.classList.add('hidden');
    } else {
      el.sidebar.classList.remove('collapsed');
      el.sidebarResizer.classList.remove('hidden');
    }
  }

  function setupSidebarResizer() {
    let dragging = false;
    el.sidebarResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      el.sidebarResizer.classList.add('dragging');
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const w = Math.max(210, Math.min(420, e.clientX));
      el.sidebar.style.width = `${w}px`;
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      el.sidebarResizer.classList.remove('dragging');
      const w = parseInt(el.sidebar.style.width, 10);
      if (w) window.piApi.updatePrefs({ sidebarWidth: w });
    });
  }

  /* ---------------- Render Header / Status / Sidebar ---------------- */
  function renderTopBar() {
    const s = state.activeSession;
    el.sessionTitle.textContent = s ? s.title : 'pi 客户端';
    el.sessionTitle.classList.toggle('dead', Boolean(s && s.dead));

    const cwd = s ? s.cwd : state.cwd;
    if (cwd) {
      el.cwdPill.textContent = shortFolder(cwd);
      el.cwdPill.title = `${cwd}\n点击在资源管理器中打开`;
      el.cwdPill.classList.remove('hidden');
    } else {
      el.cwdPill.classList.add('hidden');
    }

    el.dirPath.textContent = cwd || '—';
    el.dirPath.title = cwd || '';

    const hasSession = Boolean(s);
    const alive = Boolean(s && !s.dead);
    const streaming = Boolean(s && s.streaming);

    el.btnModelPicker.disabled = !alive;
    el.btnThinkPicker.disabled = !alive;
    el.btnSend.disabled = !alive;
    el.btnCompact.disabled = !alive || streaming;
    el.btnExport.disabled = !hasSession;
    el.btnRename.disabled = !alive;
    el.btnRestart.disabled = !hasSession;
    el.btnCopyAll.disabled = !s || !s.messages || s.messages.length === 0;

    el.btnStop.classList.toggle('hidden', !streaming);
    el.btnSend.textContent = streaming ? '插队发送' : '发送 ↵';

    if (s) {
      const noModels = Boolean(s.modelsLoaded) && (!s.models || s.models.length === 0);
      el.btnAuthWarn.classList.toggle('hidden', !noModels || s.dead);
      el.btnModelPicker.classList.toggle('hidden', noModels);
      el.modelLabel.textContent = s.model ? (s.model.name || s.model.id || '—') : (s.modelsLoaded ? '未选择' : '加载中…');
      el.thinkLabel.textContent = s.thinkingLevel || 'off';

      if (s.hasStats) {
        const pct = Number(s.ctxPercent || 0);
        el.ctxPct.textContent = pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
        el.ctxBarFill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
        el.ctxBarFill.classList.toggle('high', pct >= 70 && pct < 90);
        el.ctxBarFill.classList.toggle('crit', pct >= 90);
        const costStr = s.cost > 0 ? ` · $${s.cost.toFixed(4)}` : '';
        el.ctxMeter.title = `上下文：${fmtTokens(s.ctxTokens)} / ${fmtTokens(s.ctxWindow)}${costStr}`;
      } else {
        el.ctxPct.textContent = '—';
        el.ctxBarFill.style.width = '0%';
        el.ctxBarFill.classList.remove('high', 'crit');
      }
    } else {
      el.btnAuthWarn.classList.add('hidden');
      el.btnModelPicker.classList.remove('hidden');
      el.modelLabel.textContent = '—';
      el.thinkLabel.textContent = 'off';
      el.ctxPct.textContent = '—';
      el.ctxBarFill.style.width = '0%';
    }

    el.btnFooterPi.textContent = state.pi ? `pi ${state.pi.version || '?'}` : '未绑定 pi';
  }

  function renderStatusBar() {
    const s = state.activeSession;
    if (!s) {
      el.statusText.textContent = '就绪';
      el.statusText.className = 'status-text';
    } else {
      const parts = [];
      if (state.pi) parts.push(`pi ${state.pi.version || '?'}`);
      parts.push(s.streaming ? '生成中…' : (s.dead ? '会话已退出' : '就绪'));
      if (s.hasStats && s.ctxWindow > 0) {
        parts.push(`上下文 ${fmtTokens(s.ctxTokens)} / ${fmtTokens(s.ctxWindow)}`);
        if (s.cost > 0) parts.push(`$${s.cost.toFixed(4)}`);
      }
      const qCount = (s.steering?.length || 0) + (s.followUp?.length || 0);
      if (qCount > 0) parts.push(`排队 ${qCount} 条`);
      if (s.statuses) {
        for (const val of Object.values(s.statuses)) {
          if (val) parts.push(val);
        }
      }
      el.statusText.textContent = parts.join('   ·   ');
      el.statusText.className = `status-text${s.dead ? ' dead' : s.streaming ? ' streaming' : ''}`;
    }

    // Queue & Widget banners
    const qAll = [...(s?.steering || []), ...(s?.followUp || [])];
    if (qAll.length > 0) {
      el.queueBanner.classList.remove('hidden');
      el.queueBanner.innerHTML = `
        <span>排队中的补充指令 (${qAll.length})：${escapeHtml(qAll[0])}</span>
        <button class="link-btn" id="btnClearQueueBanner" style="color:var(--err);">清空/中止</button>
      `;
      el.queueBanner.querySelector('#btnClearQueueBanner').addEventListener('click', () => abortCurrent());
    } else {
      el.queueBanner.classList.add('hidden');
      el.queueBanner.innerHTML = '';
    }

    const widgetEntries = s && s.widgets ? Object.values(s.widgets) : [];
    if (widgetEntries.length > 0) {
      el.widgetStrip.classList.remove('hidden');
      el.widgetStrip.innerHTML = widgetEntries
        .map((w) => `<div class="widget-box">${escapeHtml((w.lines || []).join('\n'))}</div>`)
        .join('');
    } else {
      el.widgetStrip.classList.add('hidden');
      el.widgetStrip.innerHTML = '';
    }
  }

  function renderOpenSessions() {
    el.openCount.textContent = String(state.openSessions.length);
    el.openList.innerHTML = '';
    if (!state.openSessions.length) {
      el.openList.innerHTML = '<div class="empty-list-hint">暂无打开的会话</div>';
      return;
    }

    for (const s of state.openSessions) {
      const item = document.createElement('div');
      item.className = `session-item${s.id === state.activeId ? ' active' : ''}`;
      const dotCls = s.streaming ? 'streaming' : (s.dead ? 'dead' : 'ready');
      item.innerHTML = `
        <span class="status-dot ${dotCls}"></span>
        <div class="session-item-body">
          <div class="session-item-title">${escapeHtml(s.title)}</div>
          <div class="session-item-sub">${escapeHtml(shortFolder(s.cwd))}${s.dead ? ' · 已退出' : ''}</div>
        </div>
        <button class="session-close-btn" title="关闭会话">✕</button>
      `;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.session-close-btn')) return;
        if (s.id !== state.activeId) activateSession(s.id);
      });
      item.querySelector('.session-close-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        closeSession(s.id);
      });
      el.openList.appendChild(item);
    }
  }

  async function refreshHistory() {
    const cwd = state.historyScope === 'cwd'
      ? (state.activeSession ? state.activeSession.cwd : state.cwd)
      : null;
    const list = await window.piApi.listHistory({
      cwd,
      limit: 80,
      search: state.historyQuery
    });
    state.history = list || [];
    renderHistory();
  }

  function renderHistory() {
    el.historyList.innerHTML = '';
    if (!state.history.length) {
      el.historyList.innerHTML = `<div class="empty-list-hint">${state.historyQuery ? '无匹配的历史会话' : '暂无历史会话'}</div>`;
      return;
    }

    for (const h of state.history) {
      const item = document.createElement('div');
      const isOpened = state.activeSession && state.activeSession.sessionPath === h.path;
      item.className = `session-item${isOpened ? ' active' : ''}`;
      const metaParts = [];
      if (state.historyScope === 'all') metaParts.push(shortFolder(h.cwd));
      if (h.messageCount > 0) metaParts.push(`${h.messageCount} 条`);
      metaParts.push(h.timeText);

      item.innerHTML = `
        <div class="session-item-body">
          <div class="session-item-title">${escapeHtml(h.title)}</div>
          <div class="session-item-sub">${escapeHtml(metaParts.join(' · '))}</div>
        </div>
      `;
      item.addEventListener('click', () => openSession(h.cwd, h.path));
      el.historyList.appendChild(item);
    }
  }

  /* ---------------- Chat DOM Rendering (Incremental) ---------------- */
  function toolPrimarySummary(toolName, args) {
    if (!args || typeof args !== 'object') return '';
    if (args.command) return String(args.command);
    if (args.path) return String(args.path);
    if (args.file_path) return String(args.file_path);
    if (args.pattern) return String(args.pattern);
    if (args.query) return String(args.query);
    if (args.url) return String(args.url);
    const keys = Object.keys(args);
    if (!keys.length) return '';
    const v = args[keys[0]];
    return typeof v === 'string' ? v : JSON.stringify(v);
  }

  function buildWelcomeCard() {
    const s = state.activeSession;
    const cwd = s ? s.cwd : state.cwd;
    const modelName = s && s.model ? (s.model.name || s.model.id) : '未配置模型';

    const card = document.createElement('div');
    card.className = 'welcome-card';
    card.innerHTML = `
      <div class="welcome-hero">
        <div class="welcome-logo">π</div>
        <div>
          <h2>准备就绪，开始和 pi 协作</h2>
          <p>工作区：<code>${escapeHtml(cwd || '—')}</code> · 模型：<strong>${escapeHtml(modelName)}</strong></p>
        </div>
      </div>
      <div class="quick-prompts">
        <button class="quick-chip" data-prompt="请先梳理一下当前项目目录的结构、主要模块和技术栈。">
          <div class="quick-chip-title">探索项目结构</div>
          <div class="quick-chip-desc">快速理解目录布局与核心模块</div>
        </button>
        <button class="quick-chip" data-prompt="检查当前 git 状态和最近提交记录，总结待办事项。">
          <div class="quick-chip-title">查看 Git 状态</div>
          <div class="quick-chip-desc">了解当前分支改动与最近提交</div>
        </button>
        <button class="quick-chip" data-prompt="帮我审查当前核心代码，找出潜在 Bug 或可优化点。">
          <div class="quick-chip-title">代码质量审查</div>
          <div class="quick-chip-desc">排查边界问题并给出重构建议</div>
        </button>
        <button class="quick-chip" data-prompt="运行项目的测试或构建命令，如果有报错请定位原因。">
          <div class="quick-chip-title">运行构建与测试</div>
          <div class="quick-chip-desc">自动执行并分析构建输出</div>
        </button>
      </div>
      <div class="shortcut-strip">
        <span><kbd>Enter</kbd> 发送</span>
        <span><kbd>Shift+Enter</kbd> 换行</span>
        <span><kbd>/</kbd> 命令面板</span>
        <span><kbd>!cmd</kbd> 执行 Shell</span>
        <span><kbd>Ctrl+V</kbd> 贴图</span>
        <span><kbd>Ctrl+M</kbd> 切模型</span>
        <span><kbd>Ctrl+B</kbd> 侧栏</span>
      </div>
    `;
    card.querySelectorAll('.quick-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        el.composerInput.value = btn.getAttribute('data-prompt');
        autoGrowComposer();
        sendCurrentInput();
      });
    });
    return card;
  }

  function createBlockElement(block) {
    if (block.kind === 'text') {
      const div = document.createElement('div');
      div.className = 'md-block';
      div.dataset.blockId = block.id;
      div.innerHTML = renderMarkdown(block.text || '');
      return div;
    }

    if (block.kind === 'thinking') {
      const card = document.createElement('div');
      card.className = `thinking-card${state.boot?.prefs?.autoCollapseThinking ? ' collapsed' : ''}`;
      card.dataset.blockId = block.id;
      const len = (block.text || '').length;
      card.innerHTML = `
        <div class="thinking-head">
          <div class="thinking-head-left">
            <span>💭 思考过程</span>
            <span class="thinking-count" style="color:var(--text-dim);font-size:11px;">${len} 字</span>
          </div>
          <span class="thinking-chevron">▾</span>
        </div>
        <div class="thinking-body">${escapeHtml(block.text || '')}</div>
      `;
      card.querySelector('.thinking-head').addEventListener('click', () => {
        card.classList.toggle('collapsed');
      });
      return card;
    }

    // Tool card
    const card = document.createElement('div');
    const statusCls = block.running ? 'running' : (block.isError ? 'error' : 'ok');
    card.className = `tool-card collapsed ${statusCls}`;
    card.dataset.blockId = block.id;

    const summary = toolPrimarySummary(block.toolName, block.args);
    const statusText = block.running
      ? '<span class="spinner"></span><span>执行中…</span>'
      : (block.isError ? '✕ 失败' : '✓ 完成');

    const argsText = block.args ? JSON.stringify(block.args, null, 2) : (block.argsRaw || '');
    const imgsHtml = (block.resultImages || [])
      .map((src) => `<img class="chat-thumb" src="${src}" alt="tool output" />`)
      .join('');

    card.innerHTML = `
      <div class="tool-head">
        <div class="tool-head-left">
          <span class="tool-badge">${escapeHtml(block.toolName || 'tool')}</span>
          <span class="tool-summary">${escapeHtml(summary)}</span>
        </div>
        <span class="tool-status ${statusCls}">${statusText}</span>
      </div>
      <div class="tool-body">
        <div class="tool-args-wrap ${argsText ? '' : 'hidden'}">
          <div class="tool-section-label"><span>参数</span></div>
          <pre class="tool-pre args">${escapeHtml(argsText)}</pre>
        </div>
        <div class="tool-out-wrap ${(block.output || imgsHtml) ? '' : 'hidden'}">
          <div class="tool-section-label">
            <span>输出</span>
            <button type="button" class="link-btn tool-copy-out">复制输出</button>
          </div>
          <pre class="tool-pre output ${block.output ? '' : 'hidden'}">${escapeHtml(block.output || '')}</pre>
          <div class="tool-imgs">${imgsHtml}</div>
        </div>
      </div>
    `;

    card.querySelector('.tool-head').addEventListener('click', () => {
      card.classList.toggle('collapsed');
    });
    card.querySelector('.tool-copy-out').addEventListener('click', (e) => {
      e.stopPropagation();
      const out = card.querySelector('.tool-pre.output').textContent;
      window.piApi.writeClipboardText(out);
      showToast('工具输出已复制', 'info');
    });
    return card;
  }

  function updateBlockElement(elBlock, block) {
    if (block.kind === 'text') {
      elBlock.innerHTML = renderMarkdown(block.text || '');
      return;
    }

    if (block.kind === 'thinking') {
      const body = elBlock.querySelector('.thinking-body');
      const count = elBlock.querySelector('.thinking-count');
      if (body) body.textContent = block.text || '';
      if (count) count.textContent = `${(block.text || '').length} 字`;
      return;
    }

    // Tool update
    const statusCls = block.running ? 'running' : (block.isError ? 'error' : 'ok');
    elBlock.classList.remove('running', 'error', 'ok');
    elBlock.classList.add(statusCls);

    const badge = elBlock.querySelector('.tool-badge');
    const summaryEl = elBlock.querySelector('.tool-summary');
    const statusEl = elBlock.querySelector('.tool-status');
    if (badge) badge.textContent = block.toolName || 'tool';
    if (summaryEl) summaryEl.textContent = toolPrimarySummary(block.toolName, block.args);
    if (statusEl) {
      statusEl.className = `tool-status ${statusCls}`;
      statusEl.innerHTML = block.running
        ? '<span class="spinner"></span><span>执行中…</span>'
        : (block.isError ? '✕ 失败' : '✓ 完成');
    }

    const argsText = block.args ? JSON.stringify(block.args, null, 2) : (block.argsRaw || '');
    const argsWrap = elBlock.querySelector('.tool-args-wrap');
    const argsPre = elBlock.querySelector('.tool-pre.args');
    if (argsWrap && argsPre) {
      argsWrap.classList.toggle('hidden', !argsText);
      argsPre.textContent = argsText;
    }

    const outWrap = elBlock.querySelector('.tool-out-wrap');
    const outPre = elBlock.querySelector('.tool-pre.output');
    const imgsWrap = elBlock.querySelector('.tool-imgs');
    const hasImgs = block.resultImages && block.resultImages.length > 0;
    if (outWrap && outPre) {
      outWrap.classList.toggle('hidden', !block.output && !hasImgs);
      outPre.classList.toggle('hidden', !block.output);
      outPre.textContent = block.output || '';
    }
    if (imgsWrap && hasImgs) {
      imgsWrap.innerHTML = block.resultImages
        .map((src) => `<img class="chat-thumb" src="${src}" alt="tool output" />`)
        .join('');
    }
  }

  function createMessageElement(msg) {
    const row = document.createElement('div');
    row.dataset.msgId = msg.id;

    if (msg.role === 'user') {
      row.className = 'msg-row msg-user';
      const imgsHtml = (msg.images || [])
        .map((src) => `<img class="chat-thumb" src="${src}" alt="attachment" />`)
        .join('');
      row.innerHTML = `
        <div class="user-bubble">
          ${imgsHtml ? `<div class="user-images">${imgsHtml}</div>` : ''}
          ${msg.text ? `<div class="user-bubble-text">${escapeHtml(msg.text)}</div>` : ''}
        </div>
      `;
      return row;
    }

    row.className = 'msg-row msg-assistant';
    row.innerHTML = `
      <div class="assistant-avatar${msg.isLive ? ' live' : ''}">π</div>
      <div class="assistant-blocks"></div>
    `;
    const stack = row.querySelector('.assistant-blocks');
    for (const b of msg.blocks || []) {
      stack.appendChild(createBlockElement(b));
    }
    return row;
  }

  function rebuildChat() {
    const s = state.activeSession;
    el.chatColumn.innerHTML = '';
    if (!s || !s.messages || s.messages.length === 0) {
      el.chatColumn.appendChild(buildWelcomeCard());
      return;
    }
    for (const m of s.messages) {
      el.chatColumn.appendChild(createMessageElement(m));
    }
    scrollToBottom(true);
  }

  function applyMessageAdded(msg) {
    const welcome = el.chatColumn.querySelector('.welcome-card');
    if (welcome) welcome.remove();
    el.chatColumn.appendChild(createMessageElement(msg));
    scrollToBottom(false);
  }

  function applyBlockUpdate(messageId, block) {
    let msgRow = el.chatColumn.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
    if (!msgRow) {
      // Fallback if msg row didn't exist yet
      if (state.activeSession) {
        const msg = state.activeSession.messages.find((m) => m.id === messageId);
        if (msg) {
          applyMessageAdded(msg);
          msgRow = el.chatColumn.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
        }
      }
      if (!msgRow) return;
    }
    const stack = msgRow.querySelector('.assistant-blocks');
    if (!stack) return;

    let blockEl = stack.querySelector(`[data-block-id="${CSS.escape(block.id)}"]`);
    if (!blockEl) {
      blockEl = createBlockElement(block);
      stack.appendChild(blockEl);
    } else {
      updateBlockElement(blockEl, block);
    }
    scrollToBottom(false);
  }

  /* ---------------- Session Operations ---------------- */
  async function openSession(cwd, sessionPath = null) {
    const targetCwd = cwd || state.cwd;
    const res = await window.piApi.createSession(targetCwd, sessionPath);
    if (!res.ok) {
      if (res.needSetup) {
        await Modals.showPiSetupModal({
          firstRun: true,
          showToast,
          onSelected: async (pi) => {
            state.pi = pi;
            await openSession(targetCwd, sessionPath);
          }
        });
      }
      return;
    }
    if (res.recentDirs) state.recentDirs = res.recentDirs;
    state.cwd = res.session.cwd;
    state.activeId = res.session.id;
    state.activeSession = res.session;
    renderTopBar();
    renderStatusBar();
    rebuildChat();
    refreshHistory();
    el.composerInput.focus();
  }

  async function activateSession(sessionId) {
    const full = await window.piApi.getSessionState(sessionId);
    if (!full) return;
    state.activeId = full.id;
    state.activeSession = full;
    state.cwd = full.cwd;
    renderOpenSessions();
    renderTopBar();
    renderStatusBar();
    rebuildChat();
    refreshHistory();
    el.composerInput.focus();
  }

  async function closeSession(sessionId) {
    await window.piApi.closeSession(sessionId);
    if (state.activeId === sessionId) {
      const remaining = state.openSessions.filter((s) => s.id !== sessionId);
      if (remaining.length > 0) {
        await activateSession(remaining[0].id);
      } else {
        state.activeId = null;
        state.activeSession = null;
        renderTopBar();
        renderStatusBar();
        rebuildChat();
      }
    }
  }

  async function restartActiveSession() {
    if (!state.activeSession) return;
    const ok = await Modals.showConfirmModal({
      title: '重启会话进程',
      message: '确认重启当前会话的 pi 子进程？正在生成的回答会被中断。'
    });
    if (!ok) return;
    const next = await window.piApi.restartSession(state.activeSession.id);
    if (next) {
      state.activeId = next.id;
      state.activeSession = next;
      renderTopBar();
      renderStatusBar();
      rebuildChat();
    }
  }

  /* ---------------- Composer, Attachments, Commands ---------------- */
  function autoGrowComposer() {
    el.composerInput.style.height = 'auto';
    const next = Math.min(180, Math.max(24, el.composerInput.scrollHeight));
    el.composerInput.style.height = `${next}px`;
  }

  function renderAttachments() {
    if (!state.attachments.length) {
      el.attachStrip.classList.add('hidden');
      el.attachStrip.innerHTML = '';
      return;
    }
    el.attachStrip.classList.remove('hidden');
    el.attachStrip.innerHTML = '';
    state.attachments.forEach((att, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'attach-thumb-wrap';
      wrap.innerHTML = `
        <img src="data:${att.mimeType};base64,${att.data}" alt="attach" />
        <button type="button" class="attach-remove" title="移除">✕</button>
      `;
      wrap.querySelector('.attach-remove').addEventListener('click', () => {
        state.attachments.splice(idx, 1);
        renderAttachments();
      });
      el.attachStrip.appendChild(wrap);
    });
  }

  const LOCAL_COMMANDS = [
    { name: 'new', description: '新建对话', source: '客户端' },
    { name: 'compact', description: '压缩当前会话上下文', source: '客户端' },
    { name: 'export', description: '导出会话为 HTML 文件', source: '客户端' },
    { name: 'stop', description: '停止当前生成并清空排队', source: '客户端' },
    { name: 'dir', description: '切换工作目录', source: '客户端' },
    { name: 'rename', description: '重命名当前会话', source: '客户端' },
    { name: 'setup', description: '绑定 / 管理本机 pi', source: '客户端' }
  ];

  function updateSlashPalette() {
    const val = el.composerInput.value;
    if (!val.startsWith('/') || val.includes('\n') || val.includes(' ')) {
      hideSlashPalette();
      return;
    }
    const q = val.slice(1).toLowerCase();
    const list = [];
    for (const c of LOCAL_COMMANDS) {
      if (c.name.startsWith(q)) list.push(c);
    }
    if (state.activeSession && Array.isArray(state.activeSession.commands)) {
      for (const c of state.activeSession.commands) {
        if (!c || !c.name) continue;
        if (String(c.name).toLowerCase().startsWith(q)) {
          list.push({
            name: c.name,
            description: c.description || '',
            source: c.source || 'pi'
          });
        }
        if (list.length >= 14) break;
      }
    }

    if (!list.length) {
      hideSlashPalette();
      return;
    }

    state.paletteItems = list;
    state.paletteIndex = 0;
    renderSlashPalette();
  }

  function renderSlashPalette() {
    el.slashPalette.classList.remove('hidden');
    el.slashPalette.innerHTML = '';
    state.paletteItems.forEach((item, i) => {
      const row = document.createElement('div');
      row.className = `slash-item${i === state.paletteIndex ? ' active' : ''}`;
      row.innerHTML = `
        <span class="slash-name">/${escapeHtml(item.name)}</span>
        <span class="slash-desc">${escapeHtml(item.description || '')}</span>
        <span class="slash-badge">${escapeHtml(item.source || '')}</span>
      `;
      row.addEventListener('click', () => applySlashItem(i));
      el.slashPalette.appendChild(row);
    });
  }

  function hideSlashPalette() {
    state.paletteItems = [];
    el.slashPalette.classList.add('hidden');
    el.slashPalette.innerHTML = '';
  }

  function applySlashItem(idx) {
    const item = state.paletteItems[idx];
    if (!item) return;
    el.composerInput.value = `/${item.name} `;
    hideSlashPalette();
    autoGrowComposer();
    el.composerInput.focus();
  }

  async function runLocalCommand(text) {
    const parts = text.slice(1).trim().split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const rest = text.slice(1).trim().slice(cmd.length).trim();

    if (cmd === 'new') {
      el.composerInput.value = '';
      autoGrowComposer();
      await openSession(state.activeSession ? state.activeSession.cwd : state.cwd, null);
      return true;
    }
    if (cmd === 'compact') {
      el.composerInput.value = '';
      autoGrowComposer();
      await compactCurrent();
      return true;
    }
    if (cmd === 'export') {
      el.composerInput.value = '';
      autoGrowComposer();
      await exportCurrent();
      return true;
    }
    if (cmd === 'stop') {
      el.composerInput.value = '';
      autoGrowComposer();
      await abortCurrent();
      return true;
    }
    if (cmd === 'dir') {
      el.composerInput.value = '';
      autoGrowComposer();
      await pickWorkspaceDir();
      return true;
    }
    if (cmd === 'rename') {
      el.composerInput.value = '';
      autoGrowComposer();
      await renameCurrent(rest);
      return true;
    }
    if (cmd === 'setup') {
      el.composerInput.value = '';
      autoGrowComposer();
      await openPiSetup(false);
      return true;
    }
    return false;
  }

  async function sendCurrentInput() {
    const s = state.activeSession;
    if (!s || s.dead) return;

    const raw = el.composerInput.value;
    const text = raw.trim();
    if (!text && state.attachments.length === 0) return;

    hideSlashPalette();

    if (text.startsWith('/')) {
      const handled = await runLocalCommand(text);
      if (handled) return;
    }

    if (text.startsWith('!') && text.length > 1 && state.attachments.length === 0) {
      const bashCmd = text.slice(1).trim();
      el.composerInput.value = '';
      autoGrowComposer();
      showToast(`正在执行：${bashCmd}`, 'info');
      const err = await window.piApi.bashSession(s.id, bashCmd);
      if (err) showToast(`Bash 执行失败：${err}`, 'error');
      return;
    }

    const images = state.attachments.length ? [...state.attachments] : [];
    state.attachments = [];
    renderAttachments();
    el.composerInput.value = '';
    autoGrowComposer();

    const err = await window.piApi.promptSession(s.id, text, images, s.streaming ? 'steer' : null);
    if (err) {
      showToast(`发送失败：${err}`, 'error');
      if (looksLikeAuthError(err)) {
        state.lastAuthError = err;
        openAuthGuide(err);
      }
    }
    scrollToBottom(true);
  }

  async function abortCurrent() {
    if (!state.activeSession) return;
    const err = await window.piApi.abortSession(state.activeSession.id);
    if (err) showToast(`中止失败：${err}`, 'error');
  }

  async function compactCurrent() {
    if (!state.activeSession || state.activeSession.streaming) return;
    showToast('正在压缩上下文…', 'info');
    const err = await window.piApi.compactSession(state.activeSession.id);
    if (err) showToast(`压缩失败：${err}`, 'error');
  }

  async function exportCurrent() {
    if (!state.activeSession) return;
    const res = await window.piApi.exportSession(state.activeSession.id);
    if (!res.ok) {
      showToast(`导出失败：${res.error}`, 'error');
    } else {
      showToast(`已导出：${res.path}`, 'info');
      if (res.path) window.piApi.revealPath(res.path);
    }
  }

  async function renameCurrent(prefill = '') {
    if (!state.activeSession) return;
    const name = prefill || await Modals.showInputModal({
      title: '重命名会话',
      label: '输入新的会话名称：',
      value: state.activeSession.name || state.activeSession.title
    });
    if (name === null) return;
    const err = await window.piApi.renameSession(state.activeSession.id, name);
    if (err) showToast(`重命名失败：${err}`, 'error');
    else {
      showToast('已重命名', 'info');
      refreshHistory();
    }
  }

  async function copyEntireConversation() {
    const s = state.activeSession;
    if (!s || !s.messages || !s.messages.length) return;
    const lines = [];
    for (const m of s.messages) {
      if (m.role === 'user') {
        lines.push(`## 用户\n\n${m.text || '[图片]'}`);
      } else {
        const parts = [];
        for (const b of m.blocks || []) {
          if (b.kind === 'text' && b.text) parts.push(b.text);
          else if (b.kind === 'tool') parts.push(`> [Tool: ${b.toolName}]\n${b.output || ''}`);
        }
        if (parts.length) lines.push(`## π\n\n${parts.join('\n\n')}`);
      }
    }
    window.piApi.writeClipboardText(lines.join('\n\n---\n\n'));
    showToast('已复制整段对话到剪贴板', 'info');
  }

  async function pickWorkspaceDir() {
    const dir = await window.piApi.pickDirectory(state.activeSession ? state.activeSession.cwd : state.cwd);
    if (!dir) return;
    await openSession(dir, null);
  }

  async function openPiSetup(firstRun = false) {
    await Modals.showPiSetupModal({
      firstRun,
      showToast,
      onSelected: async (pi) => {
        state.pi = pi;
        renderTopBar();
        if (!state.activeSession) {
          await openSession(state.cwd, null);
        } else {
          showToast(`已绑定 pi ${pi.version || ''}`, 'info');
        }
      }
    });
  }

  async function openAuthGuide(detail = '') {
    await Modals.showAuthModal({
      cwd: state.activeSession ? state.activeSession.cwd : state.cwd,
      detail: detail || state.lastAuthError || 'get_available_models 返回 0 个模型（未检测到任何已配置的 API / 订阅）。',
      showToast,
      onRecheck: async () => {
        if (!state.activeSession) return;
        showToast('正在重新检测可用模型…', 'info');
        const next = await window.piApi.refreshModels(state.activeSession.id);
        if (next) {
          state.activeSession = next;
          renderTopBar();
          if (next.models && next.models.length > 0) {
            state.lastAuthError = '';
            showToast(`已加载 ${next.models.length} 个模型`, 'info');
          } else {
            showToast('仍未检测到可用模型，请确认 API Key 已保存', 'warn');
          }
        }
      }
    });
  }

  /* ---------------- Event Listeners ---------------- */
  function bindEvents() {
    // Window controls
    el.winMin.addEventListener('click', () => window.piApi.windowAction('minimize'));
    el.winMax.addEventListener('click', () => window.piApi.windowAction('maximize'));
    el.winClose.addEventListener('click', () => window.piApi.windowAction('close'));

    el.btnToggleSidebar.addEventListener('click', () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      applySidebarState();
      window.piApi.updatePrefs({ sidebarCollapsed: state.sidebarCollapsed });
    });

    el.sessionTitle.addEventListener('dblclick', () => renameCurrent());
    el.cwdPill.addEventListener('click', () => {
      const cwd = state.activeSession ? state.activeSession.cwd : state.cwd;
      if (cwd) window.piApi.openPath(cwd);
    });

    // Header actions
    el.btnAuthWarn.addEventListener('click', () => openAuthGuide(state.lastAuthError));
    el.btnModelPicker.addEventListener('click', () => {
      Modals.showModelPicker(el.btnModelPicker, state.activeSession, async (provider, modelId) => {
        const err = await window.piApi.setModel(state.activeSession.id, provider, modelId);
        if (err) showToast(`切换模型失败：${err}`, 'error');
      });
    });
    el.btnThinkPicker.addEventListener('click', () => {
      Modals.showThinkingPicker(el.btnThinkPicker, state.activeSession, async (level) => {
        const err = await window.piApi.setThinking(state.activeSession.id, level);
        if (err) showToast(`设置思考等级失败：${err}`, 'error');
      });
    });

    el.btnCopyAll.addEventListener('click', copyEntireConversation);
    el.btnCompact.addEventListener('click', compactCurrent);
    el.btnExport.addEventListener('click', exportCurrent);
    el.btnRename.addEventListener('click', () => renameCurrent());
    el.btnRestart.addEventListener('click', restartActiveSession);
    el.btnSetup.addEventListener('click', () => openPiSetup(false));

    // Sidebar actions
    el.btnNewSession.addEventListener('click', () => {
      openSession(state.activeSession ? state.activeSession.cwd : state.cwd, null);
    });
    el.btnPickDir.addEventListener('click', pickWorkspaceDir);
    el.btnRevealDir.addEventListener('click', () => {
      const cwd = state.activeSession ? state.activeSession.cwd : state.cwd;
      if (cwd) window.piApi.openPath(cwd);
    });
    el.btnRecentDirs.addEventListener('click', () => {
      Modals.showRecentDirsPicker(el.btnRecentDirs, state.recentDirs, (dir) => openSession(dir, null));
    });
    el.btnOpenDataDir.addEventListener('click', () => {
      if (state.boot?.sessionsRoot) window.piApi.openPath(state.boot.sessionsRoot);
    });
    el.btnFooterPi.addEventListener('click', () => openPiSetup(false));

    el.scopeCwd.addEventListener('click', () => {
      state.historyScope = 'cwd';
      el.scopeCwd.classList.add('active');
      el.scopeAll.classList.remove('active');
      refreshHistory();
    });
    el.scopeAll.addEventListener('click', () => {
      state.historyScope = 'all';
      el.scopeAll.classList.add('active');
      el.scopeCwd.classList.remove('active');
      refreshHistory();
    });

    let searchTimer = null;
    el.historySearch.addEventListener('input', () => {
      state.historyQuery = el.historySearch.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(refreshHistory, 160);
    });

    // Chat scroll & delegated actions (copy code, external links, image lightbox)
    el.chatScroll.addEventListener('scroll', () => {
      const gap = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight;
      state.nearBottom = gap < 48;
      el.btnJumpBottom.classList.toggle('hidden', state.nearBottom);
    });
    el.btnJumpBottom.addEventListener('click', () => scrollToBottom(true));

    el.chatColumn.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy-code]');
      if (copyBtn) {
        const pre = copyBtn.closest('.code-wrap')?.querySelector('pre');
        if (pre) {
          window.piApi.writeClipboardText(pre.textContent || '');
          copyBtn.textContent = '已复制 ✓';
          copyBtn.classList.add('copied');
          setTimeout(() => {
            copyBtn.textContent = '复制代码';
            copyBtn.classList.remove('copied');
          }, 1500);
        }
        return;
      }

      const link = e.target.closest('[data-external-link]');
      if (link) {
        e.preventDefault();
        const href = link.getAttribute('href');
        if (href && /^https?:\/\//i.test(href)) window.piApi.openExternal(href);
        return;
      }

      const img = e.target.closest('.chat-thumb');
      if (img) {
        el.lightboxImg.src = img.src;
        el.lightbox.classList.remove('hidden');
      }
    });

    el.lightbox.addEventListener('click', () => {
      el.lightbox.classList.add('hidden');
      el.lightboxImg.src = '';
    });

    // Composer input, paste, drag & drop
    el.composerInput.addEventListener('input', () => {
      autoGrowComposer();
      updateSlashPalette();
    });

    el.composerInput.addEventListener('keydown', (e) => {
      if (state.paletteItems.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          state.paletteIndex = Math.min(state.paletteItems.length - 1, state.paletteIndex + 1);
          renderSlashPalette();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          state.paletteIndex = Math.max(0, state.paletteIndex - 1);
          renderSlashPalette();
          return;
        }
        if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
          e.preventDefault();
          applySlashItem(state.paletteIndex);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          hideSlashPalette();
          return;
        }
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendCurrentInput();
      }
    });

    el.composerInput.addEventListener('paste', (e) => {
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of items) {
          if (item.type && item.type.startsWith('image/')) {
            e.preventDefault();
            const file = item.getAsFile();
            if (file) readImageFile(file);
            return;
          }
        }
      }
      // Electron fallback for native clipboard images
      setTimeout(() => {
        const img = window.piApi.readClipboardImage();
        if (img && (!e.clipboardData || !e.clipboardData.getData('text'))) {
          state.attachments.push(img);
          renderAttachments();
        }
      }, 0);
    });

    el.composerBox.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.composerBox.classList.add('drag-over');
    });
    el.composerBox.addEventListener('dragleave', () => {
      el.composerBox.classList.remove('drag-over');
    });
    el.composerBox.addEventListener('drop', (e) => {
      e.preventDefault();
      el.composerBox.classList.remove('drag-over');
      const files = e.dataTransfer?.files;
      if (!files || !files.length) return;
      for (const f of files) {
        if (f.type && f.type.startsWith('image/')) {
          readImageFile(f);
        } else if (f.path) {
          const cur = el.composerInput.value;
          const insert = f.path.includes(' ') ? `"${f.path}"` : f.path;
          el.composerInput.value = cur ? `${cur}${cur.endsWith(' ') ? '' : ' '}${insert} ` : `${insert} `;
          autoGrowComposer();
        }
      }
      el.composerInput.focus();
    });

    el.btnSend.addEventListener('click', sendCurrentInput);
    el.btnStop.addEventListener('click', abortCurrent);

    // Statusbar update actions
    el.btnVersionCheck.addEventListener('click', async () => {
      showToast('正在检查更新…', 'info');
      const res = await window.piApi.checkUpdates(true);
      if (!res.ok) {
        showToast(`检查更新失败：${res.error}`, 'error');
      } else if (res.hasUpdate) {
        state.pendingUpdate = res.release;
        el.btnUpdateChip.classList.remove('hidden');
        el.btnUpdateChip.textContent = `⬆ 新版本 ${res.release.version}`;
        Modals.showUpdateModal(res.release, state.boot.version);
      } else {
        showToast(`已是最新版本 v${state.boot.version}`, 'info');
      }
    });
    el.btnUpdateChip.addEventListener('click', () => {
      if (state.pendingUpdate) {
        Modals.showUpdateModal(state.pendingUpdate, state.boot.version);
      }
    });

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openSession(state.activeSession ? state.activeSession.cwd : state.cwd, null);
      } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        el.btnToggleSidebar.click();
      } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        if (!el.btnModelPicker.disabled && !el.btnModelPicker.classList.contains('hidden')) {
          el.btnModelPicker.click();
        }
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copyEntireConversation();
      } else if (e.key === 'Escape') {
        if (!el.lightbox.classList.contains('hidden')) {
          el.lightbox.click();
        } else {
          Modals.closePopover();
        }
      }
    });
  }

  function readImageFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const idx = dataUrl.indexOf(',');
      if (idx < 0) return;
      state.attachments.push({
        type: 'image',
        mimeType: file.type || 'image/png',
        data: dataUrl.slice(idx + 1)
      });
      renderAttachments();
    };
    reader.readAsDataURL(file);
  }

  /* ---------------- Main Process IPC Subscriptions ---------------- */
  function subscribeIpc() {
    window.piApi.on('sessions:open-list', (list) => {
      state.openSessions = list || [];
      renderOpenSessions();
    });

    window.piApi.on('session:meta', (summary) => {
      if (!summary || summary.id !== state.activeId || !state.activeSession) return;
      Object.assign(state.activeSession, summary);
      renderTopBar();
      renderStatusBar();
    });

    window.piApi.on('session:state_sync', (fullState) => {
      if (!fullState || fullState.id !== state.activeId) return;
      const hadMessages = state.activeSession?.messages?.length || 0;
      state.activeSession = fullState;
      renderTopBar();
      renderStatusBar();
      if (hadMessages === 0 && (!fullState.messages || fullState.messages.length === 0)) {
        rebuildChat();
      }
    });

    window.piApi.on('session:msg_add', ({ sessionId, message }) => {
      if (sessionId !== state.activeId || !state.activeSession) return;
      state.activeSession.messages.push(message);
      applyMessageAdded(message);
      renderTopBar();
    });

    window.piApi.on('session:block_update', ({ sessionId, messageId, block }) => {
      if (sessionId !== state.activeId || !state.activeSession) return;
      const msg = state.activeSession.messages.find((m) => m.id === messageId);
      if (msg) {
        const idx = msg.blocks.findIndex((b) => b.id === block.id);
        if (idx >= 0) msg.blocks[idx] = block;
        else msg.blocks.push(block);
      }
      applyBlockUpdate(messageId, block);
    });

    window.piApi.on('session:rebuild', (fullState) => {
      if (!fullState || fullState.id !== state.activeId) return;
      state.activeSession = fullState;
      renderTopBar();
      renderStatusBar();
      rebuildChat();
    });

    window.piApi.on('session:toast', ({ message, kind }) => {
      showToast(message, kind);
    });

    window.piApi.on('session:set_editor_text', ({ sessionId, text }) => {
      if (sessionId !== state.activeId) return;
      el.composerInput.value = text || '';
      autoGrowComposer();
      el.composerInput.focus();
    });

    window.piApi.on('session:ext_ui', async ({ sessionId, req }) => {
      if (!req) return;
      const resp = { id: req.id };
      if (req.method === 'confirm') {
        const ok = await Modals.showConfirmModal({
          title: req.title || '确认',
          message: req.message || ''
        });
        resp.confirmed = ok;
      } else if (req.method === 'select') {
        const val = await Modals.showSelectModal({
          title: req.title || '请选择',
          options: req.options || []
        });
        if (val === null) resp.cancelled = true;
        else resp.value = val;
      } else {
        const val = await Modals.showInputModal({
          title: req.title || '输入',
          label: req.placeholder || '',
          value: req.prefill || '',
          multiline: req.method === 'editor'
        });
        if (val === null) resp.cancelled = true;
        else resp.value = val;
      }
      await window.piApi.sendExtUiResponse(sessionId, resp);
    });

    window.piApi.on('app:update-available', (rel) => {
      state.pendingUpdate = rel;
      el.btnUpdateChip.classList.remove('hidden');
      el.btnUpdateChip.textContent = `⬆ 新版本 ${rel.version}`;
      showToast(`发现新版本 ${rel.version}（点击右下角可查看更新）`, 'info');
    });
  }

  /* ---------------- Boot ---------------- */
  async function init() {
    setupSidebarResizer();
    bindEvents();
    subscribeIpc();

    const boot = await window.piApi.getBootInfo();
    state.boot = boot;
    state.pi = boot.pi;
    state.cwd = boot.cwd;
    state.recentDirs = boot.recentDirs || [];
    state.sidebarCollapsed = Boolean(boot.prefs?.sidebarCollapsed);
    if (boot.prefs?.sidebarWidth) {
      el.sidebar.style.width = `${boot.prefs.sidebarWidth}px`;
    }
    applySidebarState();

    el.btnVersionCheck.textContent = `pi-client v${boot.version}`;

    if (boot.forceSetup || !boot.pi) {
      await openPiSetup(!boot.pi);
    }

    if (state.pi) {
      await openSession(boot.cwd, boot.openSessionPath || null);
    } else {
      renderTopBar();
      renderStatusBar();
      rebuildChat();
    }

    await refreshHistory();

    if (boot.smokePrompt) {
      let promptSent = false;
      let captured = false;
      const timer = setInterval(async () => {
        const s = state.activeSession;
        if (!s || !s.modelsLoaded) return;
        if (!promptSent) {
          promptSent = true;
          el.composerInput.value = boot.smokePrompt;
          await sendCurrentInput();
          return;
        }
        if (!s.streaming && s.messages.length >= 2 && !captured) {
          captured = true;
          clearInterval(timer);
          setTimeout(async () => {
            await window.piApi.captureSmoke('smoke.png');
            await window.piApi.quitApp();
          }, 800);
        }
      }, 500);
      setTimeout(async () => {
        if (!captured) {
          clearInterval(timer);
          await window.piApi.captureSmoke('smoke.png');
          await window.piApi.quitApp();
        }
      }, 90000);
    }
  }

  init();
})();
