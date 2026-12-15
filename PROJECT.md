# PROJECT — pi 客户端 2.0 长期维护说明

## 1. 项目定位

- 目标：为 [pi](https://pi.dev) 编码助手提供现代化的 Electron 图形客户端（重构自 v1.x 原生 WinForms 版本 `C:\Users\Administrator\pi-client`）。
- 原则：
  1. **不重复实现 Agent**：所有 AI 对话、工具执行、扩展、技能、斜杠命令、会话持久化均由本机 `pi --mode rpc` 驱动。
  2. **零外部运行时依赖**：前端仅依赖 `scripts/build-vendor.js` 预先打包好的 `renderer/vendor/vendor.js`，无需运行时 Vite/Webpack dev server，冷启动快且打包简单。
  3. **进程安全与整树清理**：`electron/pi-rpc.js` 在会话关闭和应用退出时使用 `taskkill /T /F /PID` 清理 node 子进程树，防止残留进程。
  4. **配置便携**：`electron/config.js` 优先读写程序同目录 `config.json`，不可写时退回 `%APPDATA%\pi-client\config.json`。

## 2. 架构与数据流

```
pi --mode rpc (JSONL stdout)
  └─> electron/pi-rpc.js (行缓冲解析 & 请求/响应配对)
        └─> electron/session-manager.js (会话状态机 + 32ms 节流分发)
              └─> IPC (session:meta / msg_add / block_update / rebuild)
                    └─> renderer/app.js (按 data-msg-id / data-block-id 增量更新 DOM)
```

- 切换多会话时，渲染层通过 `piApi.getSessionState(id)` 拉取主进程权威状态；后台会话流式输出不会丢失。
- 历史会话索引由 `electron/session-store.js` 只读扫描 `~/.pi/agent/sessions/**/*.jsonl` 的头尾字节生成，支持关键词搜索和跨工作区查看。

## 3. 常用命令

```bat
cd /d e:\Pi2.0
npm install
npm run build:vendor
npm start
```

快速验证界面截图：
```bat
npx electron . --shot
```

打包 Windows 安装包 / 便携版（需先 `npm i -D electron-builder`）：
```bat
npm run dist
```

## 4. 关键协议约定（对齐 pi v0.87+）

- 启动优先使用 `node.exe <rpc-entry.js>`，避免 Windows `cmd.exe` 引号转义问题；仅在找不到 `rpc-entry.js` 时回落到 `cmd /c "<pi.cmd>" --mode rpc`。
- 支持 `prompt`（含 `streamingBehavior: "steer"`）、`bash`、`abort`、`clear_queue`、`compact`、`export_html`、`set_session_name`、`set_model`、`set_thinking_level`、`get_commands`、`get_session_stats`、`get_messages` 以及 `extension_ui_request/response`。
