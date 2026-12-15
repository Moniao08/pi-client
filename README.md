# pi 客户端 2.0（Electron 重构版）

> 架构说明与长期维护文档见 [PROJECT.md](PROJECT.md)，变更记录见 [CHANGELOG.md](CHANGELOG.md)。

给 [pi](https://pi.dev) 编码助手打造的 **Electron 2.0 桌面客户端**：
在保留原有青绿暗色主题与完整 RPC 能力的基础上，彻底重构了 UI 布局、交互体验与阅读排版。

## 2.0 重构亮点

- **全新工作台布局**：无边框自绘标题栏 + 可折叠/拖拽调宽的侧栏 + 居中阅读栏（max-width 880px）+ 智能输入区。
- **分组可搜索模型选择器**：按厂商分组展示模型（如 SiliconFlow / Anthropic / OpenAI 等），支持关键词实时过滤与显示上下文窗口。
- **原生 Chromium 阅读体验**：
  - 完整支持**跨消息连续拖选复制**、双击选词、三击选行、`Ctrl+Shift+C` 一键复制整段对话。
  - **代码块语法高亮**（`highlight.js` + 青绿主题配色）与一键复制按钮。
  - **图片大图灯箱**：对话中用户图片与工具返回图片均可点击放大预览。
  - **智能工具卡片 & 思考块**：按工具类型提取摘要（命令 / 路径 / 搜索词），支持折叠、运行中微动画与单独复制输出。
- **交互式 API 与自定义厂商向导**：在「⚠ 未配置 API」引导窗口中可直接填写 Provider / Base URL / Model ID / API Key 一键写入 `~/.pi/agent/models.json` 与 `auth.json`（内置硅基流动预设），也支持打开 `/login` 终端或直接编辑 JSON。
- **更多高效快捷操作**：
  - 历史会话支持**关键词搜索**与**当前目录 / 全部工作区**切换。
  - 支持直接输入 `!cmd` 执行 Shell 命令（通过 pi RPC `bash`）。
  - 支持**拖放图片附加**或**拖入文件自动插入路径**，以及 `Ctrl+V` 剪贴板贴图。
  - 支持 `Ctrl+N` 新建、`Ctrl+B` 折叠侧栏、`Ctrl+M` 切换模型、双击标题重命名。

## 快速开始

```bash
npm install
npm run build:vendor
npm start
```

### 命令行参数

- `npm start -- --setup`：强制打开 pi 绑定向导
- `npm start -- --session "C:\Users\...\xxx.jsonl"`：直接打开指定历史会话
- `npm start -- --shot`：启动并自动截取主界面到 `smoke-shot.png`

## 目录结构

```
e:\Pi2.0\
├─ electron/              主进程与预加载
│  ├─ main.js             窗口生命周期、单实例、IPC 路由、更新检查
│  ├─ preload.js          安全桥接 (contextIsolation: true)
│  ├─ pi-locator.js       本机 pi 安装探测与控制台安装/登录启动
│  ├─ pi-rpc.js           JSONL RPC 子进程管理与进程树清理 (taskkill /T /F)
│  ├─ session-manager.js  会话状态机与节流增量事件分发
│  ├─ session-store.js    ~/.pi/agent/sessions 历史索引 + models/auth 读写
│  ├─ config.js           便携配置（优先同目录 config.json）
│  └─ updater.js          Gitee（主）/ GitHub（备）Release 检查
├─ renderer/              前端界面（零构建直接运行）
│  ├─ index.html          三段式工作台与弹窗容器
│  ├─ styles.css          Deep Teal-Emerald 主题系统
│  ├─ markdown.js         Marked + Highlight.js + DOMPurify 渲染器
│  ├─ modals.js           模型选择器 / pi 绑定 / API 向导 / 扩展 UI 弹窗
│  ├─ app.js              增量渲染引擎与快捷键交互
│  └─ vendor/vendor.js    esbuild 打包的本地 Markdown/高亮依赖
├─ scripts/build-vendor.js
└─ assets/icon.ico & icon.png
```
