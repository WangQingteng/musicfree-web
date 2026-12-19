# MusicFree Web 适配层

本目录把 MusicFreeDesktop 的 Electron 运行环境接到浏览器 + 主机 Node 后端上。
根目录的 [README.md](../README.md) 介绍功能与快速开始；这里说明实现细节。

## 目录

| 文件 | 作用 |
| --- | --- |
| `backend.ts` | 主机 HTTP/SSE 服务：RPC、静态前端、文件接口、音频代理、上传、主题 API |
| `runtime.ts` | 数据目录、API token、请求 origin 上下文 |
| `electron-stub.ts` | 给原主进程代码用的 `electron` 模块替代 |
| `event-hub.ts` | SSE 客户端注册、广播、按窗口类型定向推送、断线事件重放 |
| `proxy.ts` | 音频/请求代理：跟随重定向、Range、header 转发、媒体 MIME 修正 |
| `localPlugin.ts` | Web 版本地音乐插件：`getMediaSource` 返回 HTTP URL |
| `theme-manager.ts` | 主题包扫描、安装/卸载、zip 解压、`@/` 资源地址改写 |
| `host-dialog.ts` | 主机文件选择/保存弹窗（Shadow DOM UI） |
| `preload-electron-shim.ts` | 浏览器版 `contextBridge` / `ipcRenderer`、系统操作、弹窗管理、主题节点排序 |
| `preload-hooks.ts` | 媒体 URL 改写、fetch/XHR 代理、安全上下文 API 降级 |
| `app-sync-main.ts` / `app-sync-aux.ts` | 主窗口与歌词/迷你窗口之间的 BroadcastChannel 状态同步 |
| `fs-util-web.ts` | 原 fsUtil 的 HTTP 桥接 |
| `plugin-manager-preload.ts` | 插件管理 API 桥 |
| `theme-preload-main.ts` | 主题 DOM 注入、iframe 背景、blurHash |
| `preload-main.ts` / `preload-aux.ts` | 主窗口/辅助窗口 preload 入口 |
| `build-backend.mjs` / `build-preload.mjs` | esbuild 构建脚本 |

## 后端

`backend.ts` 打包原 `src/infra/*/main` 与 `src/main/core/*`，启动顺序：

1. `appConfig`、i18n、代理管理器。
2. SQLite 数据库、歌单、媒体元数据。
3. 插件管理器（含插件沙箱）、下载管理、本地音乐、备份。
4. 注册本地插件 `web/localPlugin.ts`。
5. 启动 HTTP 服务。

HTTP 路由：

- `/api/ipc/invoke` / `/api/ipc/send`：原 `ipcMain.handle` / `ipcMain.on`。
- `/api/ipc/events?window=main|lyric|minimode`：SSE 事件流。
- `/api/local-file`：主机音频文件（支持 Range、需要 token）。
- `/api/proxy`：带 header 的跨域 GET/HEAD 代理（媒体、HLS、主题市场）。
- `/api/themes*`、`/api/theme-asset/...`：主题包与资源。
- `/api/fs/*`、`/api/upload`、`/host-files`：主机文件访问与网页版文件浏览。
- 其他路径：`MF_WWW_DIR` 中的生产前端静态文件，HTML 在返回前注入 `window.globalContext`、
  `window.__MF_WEB__` 和 preload 脚本。

构建后代码为 `build/backend.cjs`，由 `build/server-bootstrap.cjs` 先初始化全局上下文再加载。
`better-sqlite3`、`sharp`、`taglib-wasm` 保持为外部依赖，需要本机安装可用的原生模块。

## 浏览器桥

- 原 preload 的 `contextBridge.exposeInMainWorld(key, api)` 直接挂到 `window[key]`。
- `ipcRenderer.invoke` 默认 `POST /api/ipc/invoke`；`send` 默认 `POST /api/ipc/send`。
  少数本应在 Electron 主进程处理的系统 UI 操作由 `preload-electron-shim.ts` 在浏览器本地实现
  （文件对话框、窗口/迷你模式、歌词弹窗、外部链接、剪贴板降级等）。
- 主进程广播通过 SSE 到达每个窗口；`EventSource` 断线重连会按 `Last-Event-ID` 重放。
- 主窗口与歌词/迷你窗口之间的 `appSync` 使用 `BroadcastChannel`，并保留原订阅/定向推送语义。
- 浏览器不能直接播放 `file://`，`preload-hooks.ts` 会把媒体 `src` 改写成 `/api/local-file`；
  原 requestForwarder 的 `127.0.0.1` 代理 URL 改写到同源 `/api/proxy`。
- 跨域 fetch/XHR 也会走 `/api/proxy`。XHR 为了支持 hls.js 在 `xhr.open` 之前设置
  Referer/User-Agent 等“浏览器禁止头”，会延迟原生 open，并在 send 时把显式设置的头编码进
  代理 URL 的 query。hls.js 的清单/分片因此也会带插件指定的 header。
- Electron preload 环境没有 Node 的 `fs`/`crypto`；文件操作走 `/api/fs/*`，主题包文件操作在
  后端完成。`web/` 中的适配文件尽量避免直接依赖 Node 内置模块（构建工具和本地插件除外）。

### 安全上下文 API 降级

局域网 HTTP 访问时 `window.isSecureContext` 为 false，Chrome 会隐藏
`navigator.mediaDevices`、`navigator.clipboard`、`crypto.randomUUID` 等 API。
`preload-hooks.ts` 为 `mediaDevices`、`mediaSession`、`MediaMetadata`、`clipboard`、
`HTMLMediaElement.setSinkId` 提供最小降级，避免原版桌面代码在 setup 阶段崩溃。
音频输出设备设置因此只显示系统默认设备。

## 构建

```bash
npm install --omit=dev
npm run web:build
```

- `web/build-backend.mjs`：`backend.ts` → `build/backend.cjs`
- `web/build-preload.mjs`：`preload-main.ts` / `preload-aux.ts` → `build/web-preload-*.js`，
  若仓库根目录存在 `www/`，同时更新其中的 preload 和 `web-overrides.css`
- `npm run web:start`：执行 `build/server-bootstrap.cjs`

运行时目录见根目录 README 的环境变量表。

## 与桌面版的边界

桌面端由 Electron 提供、而浏览器无法等价实现的部分：

- 原生无边框/透明/置顶/鼠标穿透窗口；歌词与迷你模式改为普通浏览器 popup。
- 全局快捷键、托盘、任务栏缩略图、随系统启动、安装更新等系统集成。
- 原生系统文件管理器；改为网页版文件选择器和主机文件浏览页。
- 同一台机器上的桌面端和网页端共享数据时要避免并发写入；推荐使用独立 `MF_USER_DATA`。

另外，网页版默认**无认证**：页面中的 token 只用于同源 API，能打开页面的人就能取得它。
不要把端口直接暴露到公网；请用反向代理认证或防火墙限制来源。
