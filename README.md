<div align="center">

# MusicFree Web

**把 MusicFreeDesktop 搬到浏览器：原版桌面界面 + 主机 Node 后端**

浏览器负责显示和交互，插件运行时、音源解析、SQLite、本地音乐、下载、歌词、主题和备份等仍运行在主机上。

[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](./LICENSE)
[![Upstream](https://img.shields.io/badge/upstream-MusicFreeDesktop-181717?logo=github)](https://github.com/maotoumao/MusicFreeDesktop)

</div>

> [!IMPORTANT]
> 这是一个**非官方**的 MusicFreeDesktop 网页化移植，基于上游
> [MusicFreeDesktop](https://github.com/maotoumao/MusicFreeDesktop) v1.0.1。
> 请遵守 [AGPL-3.0](./LICENSE) 和上游的使用约定，保留代码出处。
> 桌面版原说明见 [README_UPSTREAM.md](./README_UPSTREAM.md)。

<p align="center">
  <img src="docs/screenshots/home.png" alt="MusicFree Web 主界面" width="49%">
  <img src="docs/screenshots/search.png" alt="搜索页面" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/mini.png" alt="迷你模式" width="35%">
  <img src="docs/screenshots/lyric.png" alt="桌面歌词" width="60%">
</p>

## 功能

- 使用 MusicFreeDesktop v1.0.1 的原版桌面界面（侧边栏、搜索、排行榜、热门歌单、
  歌单、本地音乐、下载管理、设置、主题广场、插件管理、全屏播放器）。
- 插件管理：安装/卸载/更新入口，插件搜索、音源解析、排行榜与推荐歌单；
  HTTP/HLS 媒体播放和自定义请求头由主机代理转发。
- 本地音乐：扫描主机文件夹、播放、标签元数据写回。
- 下载管理：下载任务由主机执行，文件保存到主机下载目录。
- 歌词：从插件/文件读取歌词，支持浏览器 popup 的桌面歌词窗口。
- 主题：内置主题、远程主题市场、远程安装、动态 iframe 背景、主题切换持久化。
- 播放队列、收藏、歌单、备份导出/恢复、文件选择器、主机文件浏览页。
- 语言切换、本地快捷键、全屏播放器、迷你模式（浏览器 popup）。
- 支持局域网 HTTP 访问：对 `mediaDevices`、`mediaSession`、`clipboard` 等
  安全上下文 API 做了浏览器降级。

## 工作原理

1. **前端**：`www/` 中直接运行 MusicFreeDesktop v1.0.1 的 webpack 生产版 renderer
   （主窗口、歌词窗口、迷你模式窗口）。`res/` 为原桌面端语言包、内置主题和图标资源。
2. **浏览器 preload 桥**：把 Electron 的 `contextBridge` / `ipcRenderer` 换成浏览器实现；
   `invoke/send` 走同源 HTTP `/api/ipc/*`，主进程事件通过 SSE 推送；
   副窗口状态订阅改用 BroadcastChannel。
3. **主机后端**：原 `src/infra/*/main` 与 `src/main/core/*` 服务被打包进一个
   Node 进程，SQLite、插件沙箱、本地音乐扫描、下载、歌词、主题、备份等继续在主机运行。
4. **媒体与文件**：`file://` 媒体 URL 改写为 `/api/local-file`；带自定义头的 CDN
   音频与 HLS 请求走同源 `/api/proxy`；主机文件对话框和“打开文件夹”由
   `web/host-dialog.ts`、`/host-files` 页面替代。

更详细的实现说明见 [web/README.md](./web/README.md)。

## 快速开始

要求 **Node.js 22+**（开发和验证使用 Node 24），以及 npm 或 pnpm。

```bash
git clone https://github.com/WangQingteng/musicfree-web.git
cd musicfree-web

# 运行时只需要生产依赖
npm install --omit=dev

# 构建主机后端和浏览器 preload；同时刷新 www/ 中的运行文件
npm run web:build

# 启动。默认读取当前目录的 www/ 与 res/
MF_PORT=8097 MF_USER_DATA="$HOME/.config/MusicFreeWeb" npm run web:start
```

打开 <http://127.0.0.1:8097/>。局域网访问时把 `127.0.0.1` 换成主机 IP，并确保防火墙允许端口。

说明：

- 仓库已经包含 `www/`（上游 renderer 生产构建 + Web preload）和 `res/`，所以不需要先构建
  Electron 桌面版。
- `MF_USER_DATA` 用于存放 SQLite 数据库、插件、主题、`<userData>/.web-token` 等；不改则默认
  使用 `$HOME/.config/MusicFree`。
- 插件不随仓库提供。打开「插件管理 → 安装插件」，从
  [MusicFreePlugins](https://github.com/maotoumao/MusicFreePlugins) 等来源安装 `.js` 插件，
  或在设置里配置插件订阅。
- 如果想复用桌面版的数据，可将 `MF_USER_DATA` 指向桌面端配置目录，但不要同时用桌面版和
  网页版写同一份数据。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MF_PORT` | `8097` | HTTP 监听端口 |
| `MF_USER_DATA` | `$HOME/.config/MusicFree` | 主机端数据目录 |
| `MF_WWW_DIR` | `$PWD/www` | 前端生产文件目录 |
| `MF_RES_DIR` | `<repo>/res` | 桌面端资源目录（语言包、内置主题等） |
| `MF_DOWNLOAD_DIR` | `$HOME/Downloads`（不存在则 `<userData>/downloads`） | 默认下载目录 |
| `MF_TOKEN` | 自动生成并写入 `<userData>/.web-token` | 前端访问主机 API 的共享 token |
| `MF_APP_VERSION` | `1.0.1` | 页面与“关于”显示的版本号 |

## 已知限制

- **没有内置登录认证**。任何能够访问端口的用户都可以读取/写入主机文件、安装插件和发起下载。
  请只在可信局域网使用；建议通过 Caddy/Nginx 反向代理加 HTTP Basic Auth 或 TLS 后再暴露。
  详见 [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)。
- 桌面歌词、迷你模式是浏览器 popup，不是 Electron 无边框窗口；无法实现“始终置顶”、
  “鼠标穿透”。弹出式歌词被浏览器拦截时，页面右下角会出现“打开桌面歌词”的兜底按钮。
- 全局快捷键、系统托盘、任务栏缩略图、关闭到托盘、随系统启动、原生自动更新安装等系统能力
  在浏览器中不可用；原界面中的相关开关不会产生桌面端效果。
- 系统原生文件选择器被网页版主机文件选择器替代；“在文件管理器中显示”打开主机文件浏览页。
- 界面沿用桌面版布局，未针对手机竖屏重排。
- 自动化验证环境是无头 Chromium（不含 AAC 解码器），因此 AAC 音源的完整解码出声需要在
  正常 Chrome/Edge 中确认；本地 MP3、代理取流和 HLS 清单/分片请求已验证。

## 部署

systemd 单元示例、反向代理认证、数据目录和备份建议见
[docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md)。

## 上游与许可

- 原始项目：[maotoumao/MusicFreeDesktop](https://github.com/maotoumao/MusicFreeDesktop)
  （AGPL-3.0-only）
- 插件仓库：[maotoumao/MusicFreePlugins](https://github.com/maotoumao/MusicFreePlugins)
- 上游使用约定（摘自上游 README）：请保留代码出处，不要用于商业用途，合法合规使用代码。
- 本仓库的修改同样以 [AGPL-3.0-only](./LICENSE) 发布；`www/` 中的生产 renderer
  来自上游 v1.0.1，源码在本仓库的 `src/` 中。
- 第三方组件的许可证声明保留在 `www/**/*.LICENSE.txt`、`package.json` 以及依赖包中。
