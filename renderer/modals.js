(function () {
  const { escapeHtml, renderMarkdown } = window.PiMarkdown;

  const popoverEl = document.getElementById('popover');
  const modalBackdrop = document.getElementById('modalBackdrop');
  const modalTitle = document.getElementById('modalTitle');
  const modalBody = document.getElementById('modalBody');
  const modalFooter = document.getElementById('modalFooter');
  const modalCloseX = document.getElementById('modalCloseX');

  let activeModalClose = null;

  function closePopover() {
    popoverEl.classList.add('hidden');
    popoverEl.innerHTML = '';
  }

  function openPopover(anchorEl, width, renderFn) {
    closePopover();
    const rect = anchorEl.getBoundingClientRect();
    popoverEl.style.width = `${width}px`;
    popoverEl.classList.remove('hidden');
    renderFn(popoverEl, closePopover);

    // Position safely inside viewport
    const pw = popoverEl.offsetWidth || width;
    const ph = popoverEl.offsetHeight || 240;
    let left = rect.left;
    if (left + pw > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - pw - 12);
    }
    let top = rect.bottom + 6;
    if (top + ph > window.innerHeight - 12) {
      top = Math.max(12, rect.top - ph - 6);
    }
    popoverEl.style.left = `${left}px`;
    popoverEl.style.top = `${top}px`;
  }

  document.addEventListener('mousedown', (e) => {
    if (!popoverEl.classList.contains('hidden') && !popoverEl.contains(e.target)) {
      const btn = e.target.closest('button');
      if (btn && (btn.id === 'btnModelPicker' || btn.id === 'btnThinkPicker' || btn.id === 'btnRecentDirs')) {
        return;
      }
      closePopover();
    }
  });

  function closeModal(result = null) {
    modalBackdrop.classList.add('hidden');
    modalBody.innerHTML = '';
    modalFooter.innerHTML = '';
    const cb = activeModalClose;
    activeModalClose = null;
    if (cb) cb(result);
  }

  modalCloseX.addEventListener('click', () => closeModal(null));
  modalBackdrop.addEventListener('mousedown', (e) => {
    if (e.target === modalBackdrop) closeModal(null);
  });

  function openModal({ title, bodyHtml, setupBody, buttons = [], width = 620, onClose = null }) {
    closePopover();
    const modalBox = modalBackdrop.querySelector('.modal');
    modalBox.style.width = `min(${width}px, 100%)`;
    modalTitle.textContent = title || '';
    modalBody.innerHTML = bodyHtml || '';
    modalFooter.innerHTML = '';
    activeModalClose = onClose;

    for (const btnCfg of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn${btnCfg.primary ? ' primary' : ''}`;
      btn.textContent = btnCfg.label;
      btn.addEventListener('click', () => {
        if (btnCfg.onClick) btnCfg.onClick(closeModal);
        else closeModal(btnCfg.value ?? null);
      });
      modalFooter.appendChild(btn);
    }

    if (setupBody) setupBody(modalBody, closeModal);
    modalBackdrop.classList.remove('hidden');
  }

  function showModelPicker(anchorEl, session, onSelect) {
    if (!session || !session.models || session.models.length === 0) return;

    openPopover(anchorEl, 360, (root, close) => {
      root.innerHTML = `
        <div class="popover-search">
          <input type="text" id="modelSearchInput" placeholder="搜索模型名称或厂商…" />
        </div>
        <div class="popover-list" id="modelListBody"></div>
      `;
      const input = root.querySelector('#modelSearchInput');
      const listBody = root.querySelector('#modelListBody');

      const render = (q) => {
        const needle = (q || '').trim().toLowerCase();
        const groups = new Map();
        for (const m of session.models) {
          const prov = m.provider || 'other';
          const name = m.name || m.id || '?';
          const hay = `${prov} ${name} ${m.id || ''}`.toLowerCase();
          if (needle && !hay.includes(needle)) continue;
          if (!groups.has(prov)) groups.set(prov, []);
          groups.get(prov).push(m);
        }

        if (groups.size === 0) {
          listBody.innerHTML = '<div class="empty-list-hint">没有匹配的模型</div>';
          return;
        }

        listBody.innerHTML = '';
        for (const [prov, items] of groups) {
          const gEl = document.createElement('div');
          gEl.className = 'popover-group-title';
          gEl.textContent = `${prov} (${items.length})`;
          listBody.appendChild(gEl);

          for (const m of items) {
            const isSel = session.model &&
              session.model.provider === m.provider &&
              session.model.id === m.id;
            const opt = document.createElement('div');
            opt.className = `popover-option${isSel ? ' selected' : ''}`;
            const ctxTxt = m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : '';
            opt.innerHTML = `
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(m.name || m.id)}</span>
              <span class="popover-option-sub">${escapeHtml(ctxTxt)}</span>
            `;
            opt.addEventListener('click', () => {
              close();
              onSelect(m.provider, m.id);
            });
            listBody.appendChild(opt);
          }
        }
      };

      render('');
      input.addEventListener('input', () => render(input.value));
      setTimeout(() => input.focus(), 10);
    });
  }

  function showThinkingPicker(anchorEl, session, onSelect) {
    if (!session) return;
    const levels = session.levels && session.levels.length ? session.levels : ['off'];
    openPopover(anchorEl, 190, (root, close) => {
      const list = document.createElement('div');
      list.className = 'popover-list';
      for (const lv of levels) {
        const opt = document.createElement('div');
        opt.className = `popover-option${session.thinkingLevel === lv ? ' selected' : ''}`;
        opt.innerHTML = `<span>${escapeHtml(lv)}</span>`;
        opt.addEventListener('click', () => {
          close();
          onSelect(lv);
        });
        list.appendChild(opt);
      }
      root.appendChild(list);
    });
  }

  function showRecentDirsPicker(anchorEl, dirs, onSelect) {
    openPopover(anchorEl, 340, (root, close) => {
      const list = document.createElement('div');
      list.className = 'popover-list';
      if (!dirs || dirs.length === 0) {
        list.innerHTML = '<div class="empty-list-hint">暂无最近目录</div>';
      } else {
        for (const d of dirs) {
          const opt = document.createElement('div');
          opt.className = 'popover-option';
          const parts = d.replace(/\\/g, '/').split('/').filter(Boolean);
          const name = parts[parts.length - 1] || d;
          opt.innerHTML = `
            <div style="min-width:0;flex:1;">
              <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(name)}</div>
              <div class="popover-option-sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(d)}</div>
            </div>
          `;
          opt.addEventListener('click', () => {
            close();
            onSelect(d);
          });
          list.appendChild(opt);
        }
      }
      root.appendChild(list);
    });
  }

  async function showPiSetupModal({ firstRun = false, onSelected, showToast }) {
    let data = await window.piApi.detectPi();
    let selectedHome = data.installs[0] ? data.installs[0].home : '';

    openModal({
      title: firstRun ? 'pi 客户端 · 首次绑定本机 pi' : '绑定 / 管理本机 pi',
      width: 660,
      bodyHtml: `
        <div style="color:var(--text-muted);font-size:12.5px;">
          客户端通过官方 RPC 协议驱动你电脑上已有的 <code>pi</code>（不含 AI 模型逻辑，扩展/技能/配置与终端完全一致）。
        </div>
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <span class="field-label" style="margin:0;">检测到的 pi 安装</span>
            <button type="button" class="btn" id="setupRescanBtn" style="height:26px;font-size:12px;">↻ 重新检测</button>
          </div>
          <div id="setupInstallList" style="display:flex;flex-direction:column;gap:8px;"></div>
        </div>
        <div class="card-option">
          <div style="font-size:12.5px;font-weight:600;">还没有安装 pi？</div>
          <div style="font-size:12px;color:var(--text-muted);">可执行官方 npm 安装命令（会打开命令行窗口显示进度）：</div>
          <input id="setupCmdBox" class="text-input" readonly style="font-family:var(--font-mono);font-size:12px;" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
            <button type="button" class="btn primary" id="setupInstallBtn">安装 pi</button>
            <button type="button" class="btn" id="setupCopyCmdBtn">复制命令</button>
            <button type="button" class="btn" id="setupBrowseBtn">手动选择目录…</button>
            <button type="button" class="btn" id="setupShortcutBtn">创建桌面快捷方式</button>
            <button type="button" class="btn" id="setupDocsBtn">pi 文档</button>
          </div>
        </div>
      `,
      setupBody: (root, close) => {
        const listEl = root.querySelector('#setupInstallList');
        const cmdBox = root.querySelector('#setupCmdBox');

        const renderInstalls = () => {
          cmdBox.value = data.installCmd || '';
          listEl.innerHTML = '';
          if (!data.installs.length) {
            listEl.innerHTML = '<div class="card-option" style="color:var(--warn);">本机暂未检测到 pi —— 请先安装，或手动选择包含 node_modules 的目录。</div>';
            selectedHome = '';
            return;
          }
          if (!selectedHome || !data.installs.some((i) => i.home === selectedHome)) {
            selectedHome = data.installs[0].home;
          }
          for (const item of data.installs) {
            const card = document.createElement('div');
            card.className = `card-option${item.home === selectedHome ? ' selected' : ''}`;
            card.style.cursor = 'pointer';
            card.innerHTML = `
              <div class="card-option-row">
                <strong>pi ${escapeHtml(item.version || '?')}</strong>
                <span class="slash-badge">${escapeHtml(item.source || '自动检测')}</span>
              </div>
              <div style="font-size:12px;color:var(--text-muted);font-family:var(--font-mono);word-break:break-all;">${escapeHtml(item.home)}</div>
            `;
            card.addEventListener('click', () => {
              selectedHome = item.home;
              renderInstalls();
            });
            card.addEventListener('dblclick', async () => {
              selectedHome = item.home;
              const res = await window.piApi.selectPi(selectedHome);
              if (res.ok) {
                close();
                if (onSelected) onSelected(res.pi);
              }
            });
            listEl.appendChild(card);
          }
        };

        renderInstalls();

        root.querySelector('#setupRescanBtn').addEventListener('click', async () => {
          data = await window.piApi.detectPi();
          renderInstalls();
          if (showToast) showToast(`检测完成，找到 ${data.installs.length} 个 pi`, 'info');
        });

        root.querySelector('#setupInstallBtn').addEventListener('click', async () => {
          const ok = await window.piApi.installPiInConsole(cmdBox.value);
          if (!ok && showToast) showToast('无法打开安装终端，请复制命令手动运行', 'warn');
        });

        root.querySelector('#setupCopyCmdBtn').addEventListener('click', () => {
          window.piApi.writeClipboardText(cmdBox.value);
          if (showToast) showToast('安装命令已复制到剪贴板', 'info');
        });

        root.querySelector('#setupBrowseBtn').addEventListener('click', async () => {
          const dir = await window.piApi.pickDirectory();
          if (!dir) return;
          const info = await window.piApi.inspectPiDir(dir);
          if (!info) {
            if (showToast) showToast('该目录未识别到 @earendil-works/pi-coding-agent 或 pi.cmd', 'warn');
            return;
          }
          const res = await window.piApi.selectPi(dir);
          if (res.ok) {
            close();
            if (onSelected) onSelected(res.pi);
          }
        });

        root.querySelector('#setupShortcutBtn').addEventListener('click', async () => {
          const res = await window.piApi.createShortcut();
          if (res && res.ok) {
            if (showToast) showToast('已创建桌面快捷方式「pi 客户端」', 'info');
          } else if (showToast) {
            showToast('创建快捷方式失败：' + ((res && res.error) || '未知错误'), 'error');
          }
        });

        root.querySelector('#setupDocsBtn').addEventListener('click', () => {
          window.piApi.openExternal('https://pi.dev');
        });
      },
      buttons: [
        { label: '取消' },
        {
          label: '使用选中的 pi',
          primary: true,
          onClick: async (close) => {
            if (!selectedHome) {
              if (showToast) showToast('请先检测或选择一个有效的 pi 安装', 'warn');
              return;
            }
            const res = await window.piApi.selectPi(selectedHome);
            if (res.ok) {
              close();
              if (onSelected) onSelected(res.pi);
            } else if (showToast) {
              showToast(res.error || '绑定失败', 'error');
            }
          }
        }
      ]
    });
  }

  async function showAuthModal({ cwd, detail, onRecheck, showToast }) {
    const customCfg = await window.piApi.readCustomConfig();
    const sfExisting = customCfg.models && customCfg.models.providers && customCfg.models.providers.siliconflow;

    openModal({
      title: '配置模型 / API Key',
      width: 660,
      bodyHtml: `
        <div style="color:var(--text-muted);font-size:12.5px;">
          pi 本体需要先登录或配置至少一个厂商的 API Key 才能使用模型。配置写在 <code>~/.pi/agent/</code>，终端与客户端共用。
        </div>
        ${detail ? `<div class="card-option" style="border-color:rgba(251,191,116,0.45);color:var(--warn);font-size:12px;">${escapeHtml(detail)}</div>` : ''}

        <div class="card-option">
          <div class="card-option-row">
            <strong>① 打开登录终端（官方厂商推荐）</strong>
            <button type="button" class="btn primary" id="authLoginTermBtn">启动 pi 登录</button>
          </div>
          <div style="font-size:12px;color:var(--text-muted);">在打开的终端里输入 <code>/login</code> 选择厂商（支持订阅登录或 API Key），完成后回到这里点「重新检测」。</div>
        </div>

        <div class="card-option">
          <div class="card-option-row">
            <strong>② 配置自定义厂商（硅基流动 / OpenAI 兼容网关）</strong>
            <button type="button" class="btn" id="authOpenModelsBtn">编辑 models.json</button>
          </div>
          <div style="font-size:12px;color:var(--text-muted);">直接在此快速写入 <code>models.json</code> 与 <code>auth.json</code>（以硅基流动为例，也可自定义网关）：</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            <div>
              <label class="field-label">Provider ID</label>
              <input id="cpId" class="text-input" value="siliconflow" />
            </div>
            <div>
              <label class="field-label">显示名称</label>
              <input id="cpName" class="text-input" value="${escapeHtml(sfExisting && sfExisting.name || '硅基流动')}" />
            </div>
            <div style="grid-column:span 2;">
              <label class="field-label">Base URL</label>
              <input id="cpBaseUrl" class="text-input" value="${escapeHtml(sfExisting && sfExisting.baseUrl || 'https://api.siliconflow.cn/v1')}" />
            </div>
            <div>
              <label class="field-label">模型 ID</label>
              <input id="cpModelId" class="text-input" value="deepseek-ai/DeepSeek-V3" />
            </div>
            <div>
              <label class="field-label">API Key（写入 auth.json）</label>
              <input id="cpApiKey" type="password" class="text-input" placeholder="sk-..." />
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;margin-top:6px;">
            <button type="button" class="btn primary" id="cpSaveBtn">保存并应用自定义厂商</button>
          </div>
        </div>

        <div class="card-option">
          <div class="card-option-row">
            <strong>③ 环境变量 & 配置目录</strong>
            <button type="button" class="btn" id="authOpenDirBtn">打开 ~/.pi/agent</button>
          </div>
          <div style="font-size:12px;color:var(--text-muted);font-family:var(--font-mono);">
            ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / DEEPSEEK_API_KEY / OPENROUTER_API_KEY
          </div>
        </div>
      `,
      setupBody: (root, close) => {
        root.querySelector('#authLoginTermBtn').addEventListener('click', () => {
          window.piApi.launchLoginTerminal(cwd);
        });
        root.querySelector('#authOpenDirBtn').addEventListener('click', () => {
          window.piApi.openPath(customCfg.dir);
        });
        root.querySelector('#authOpenModelsBtn').addEventListener('click', async () => {
          const res = await window.piApi.ensureModelsFile();
          await window.piApi.openPath(res.modelsPath);
        });
        root.querySelector('#cpSaveBtn').addEventListener('click', async () => {
          const id = root.querySelector('#cpId').value.trim();
          const name = root.querySelector('#cpName').value.trim();
          const baseUrl = root.querySelector('#cpBaseUrl').value.trim();
          const modelId = root.querySelector('#cpModelId').value.trim();
          const apiKey = root.querySelector('#cpApiKey').value.trim();
          if (!id || !baseUrl) {
            if (showToast) showToast('请填写 Provider ID 与 Base URL', 'warn');
            return;
          }
          await window.piApi.saveCustomProvider({ id, name, baseUrl, modelId, apiKey });
          if (showToast) showToast('已保存自定义厂商配置，正在刷新模型列表…', 'info');
          close();
          if (onRecheck) onRecheck();
        });
      },
      buttons: [
        { label: '关闭' },
        {
          label: '重新检测模型',
          primary: true,
          onClick: (close) => {
            close();
            if (onRecheck) onRecheck();
          }
        }
      ]
    });
  }

  function showUpdateModal(release, currentVersion) {
    openModal({
      title: `发现新版本 ${release.version}`,
      width: 560,
      bodyHtml: `
        <div class="card-option">
          <div class="card-option-row">
            <span>当前版本：<strong>v${escapeHtml(currentVersion)}</strong></span>
            <span>最新版本：<strong style="color:var(--accent);">${escapeHtml(release.version)}</strong>（${escapeHtml(release.source)}）</span>
          </div>
        </div>
        <div class="md-block" style="max-height:300px;overflow-y:auto;padding:4px 2px;">
          ${renderMarkdown(release.body || '暂无更新说明')}
        </div>
      `,
      buttons: [
        { label: '稍后再说' },
        {
          label: '打开发布页下载',
          primary: true,
          onClick: (close) => {
            if (release.pageUrl) window.piApi.openExternal(release.pageUrl);
            close();
          }
        }
      ]
    });
  }

  function showInputModal({ title, label, value = '', placeholder = '', multiline = false }) {
    return new Promise((resolve) => {
      let submitted = false;
      openModal({
        title,
        width: multiline ? 600 : 440,
        bodyHtml: `
          <div>
            ${label ? `<label class="field-label">${escapeHtml(label)}</label>` : ''}
            ${multiline
              ? `<textarea id="dlgInput" class="textarea-input" placeholder="${escapeHtml(placeholder)}"></textarea>`
              : `<input id="dlgInput" class="text-input" placeholder="${escapeHtml(placeholder)}" />`}
          </div>
        `,
        setupBody: (root, close) => {
          const el = root.querySelector('#dlgInput');
          el.value = value || '';
          setTimeout(() => { el.focus(); el.select(); }, 15);
          if (!multiline) {
            el.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                submitted = true;
                const v = el.value;
                close(v);
              }
            });
          }
        },
        buttons: [
          { label: '取消', onClick: (close) => close(null) },
          {
            label: '确定',
            primary: true,
            onClick: (close) => {
              submitted = true;
              const v = modalBody.querySelector('#dlgInput').value;
              close(v);
            }
          }
        ],
        onClose: (res) => resolve(submitted ? res : null)
      });
    });
  }

  function showConfirmModal({ title, message }) {
    return new Promise((resolve) => {
      let confirmed = false;
      openModal({
        title: title || '确认',
        width: 440,
        bodyHtml: `<div style="white-space:pre-wrap;color:var(--text);">${escapeHtml(message)}</div>`,
        buttons: [
          { label: '取消', onClick: (close) => close(false) },
          {
            label: '确定',
            primary: true,
            onClick: (close) => {
              confirmed = true;
              close(true);
            }
          }
        ],
        onClose: () => resolve(confirmed)
      });
    });
  }

  function showSelectModal({ title, options = [] }) {
    return new Promise((resolve) => {
      let picked = null;
      openModal({
        title: title || '请选择',
        width: 460,
        bodyHtml: `<div id="selOptList" style="display:flex;flex-direction:column;gap:6px;"></div>`,
        setupBody: (root, close) => {
          const list = root.querySelector('#selOptList');
          for (const opt of options) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'card-option';
            btn.style.cursor = 'pointer';
            btn.style.textAlign = 'left';
            btn.textContent = opt;
            btn.addEventListener('click', () => {
              picked = opt;
              close(opt);
            });
            list.appendChild(btn);
          }
        },
        buttons: [{ label: '取消', onClick: (close) => close(null) }],
        onClose: () => resolve(picked)
      });
    });
  }

  window.PiModals = {
    closePopover,
    showModelPicker,
    showThinkingPicker,
    showRecentDirsPicker,
    showPiSetupModal,
    showAuthModal,
    showUpdateModal,
    showInputModal,
    showConfirmModal,
    showSelectModal
  };
})();
