# 部署建议

这里给出一个通用的 Linux systemd 部署示例，以及访问控制建议。示例路径
`/srv/musicfree-web` 和 `/var/lib/musicfree-web` 可以按需替换。

## 准备

```bash
git clone https://github.com/WangQingteng/musicfree-web.git /srv/musicfree-web
cd /srv/musicfree-web
npm install --omit=dev
npm run web:build
```

运行要求：

- Node.js 22+（验证环境为 Node 24；`better-sqlite3` 需要与当前 Node ABI 匹配的原生模块）。
- 服务用户要有数据目录、下载目录和需要扫描/播放的主机文件的读写权限。
- 端口默认是 `8097`，用 `MF_PORT` 修改。

## systemd

```ini
[Unit]
Description=MusicFree Web
RequiresMountsFor=/srv/musicfree-web
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=musicfree
WorkingDirectory=/srv/musicfree-web
Environment=NODE_ENV=production
Environment=MF_PORT=8095
Environment=MF_USER_DATA=/var/lib/musicfree-web/data
Environment=MF_WWW_DIR=/srv/musicfree-web/www
Environment=MF_RES_DIR=/srv/musicfree-web/res
Environment=MF_DOWNLOAD_DIR=/var/lib/musicfree-web/downloads
ExecStart=/usr/bin/node build/server-bootstrap.cjs
Restart=always
RestartSec=3
TimeoutStopSec=10
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd --system --home /var/lib/musicfree-web --create-home musicfree
sudo mkdir -p /var/lib/musicfree-web/downloads
sudo chown -R musicfree:musicfree /var/lib/musicfree-web
# 如果服务需要扫描的主机文件归其他用户所有，请相应调整权限。
sudo systemctl daemon-reload
sudo systemctl enable --now musicfree-web
```

如果需要通过 `openPath` / “在文件管理器中显示”访问其他主机目录，服务用户必须对这些目录有读权限；
网页版会在 `/host-files` 中列出这些目录。不要为了方便直接使用 root 运行，除非你清楚风险。

## 访问控制

**网页版默认没有登录认证。** 页面会注入用于 API 的 token，能打开页面的客户端都能拿到。
在局域网内使用是前提，不要把端口直接映射到公网。

推荐在反向代理层加认证；例如 Nginx：

```nginx
server {
    listen 443 ssl;
    server_name musicfree.example.com;

    ssl_certificate     /etc/ssl/fullchain.pem;
    ssl_certificate_key /etc/ssl/privkey.pem;

    auth_basic "MusicFree";
    auth_basic_user_file /etc/nginx/musicfree.htpasswd;

    location / {
        proxy_pass http://127.0.0.1:8095;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;          # SSE / 音频流
        proxy_read_timeout 3600s;
    }
}
```

也可以用 Caddy 的 `basic_auth`、Authelia、Cloudflare Access 等。反向代理或 HTTPS
并不是本项目内置的功能，需要自行配置。

即使有认证，也建议：

- 只允许可信来源访问端口（防火墙/安全组/VPN）。
- 不要把 `<userData>/.web-token` 或整个数据目录放进可公开访问的目录。
- 定期备份 `<userData>`（SQLite、插件、配置）和下载目录。

## 数据目录

运行时由 `MF_USER_DATA` 决定，主要包含：

- `config.json`：界面/播放/网络/下载等设置。
- `musicfree.db`：歌单、播放队列、下载记录、本地音乐索引等。
- `musicfree-plugins/`：已安装插件。
- `musicfree-themepacks/`：已安装主题包。
- `.web-token`：同源 API 的共享 token。
- `temp/`、`web-uploads/`：临时文件与拖拽上传的文件（可清理）。

停止服务后备份整个 `MF_USER_DATA` 即可。下载目录由 `MF_DOWNLOAD_DIR` 或设置中的下载路径决定，
不在数据目录内时请单独备份。

## 端口与代理

- `MF_PORT`：HTTP 端口。可通过反向代理转发到该端口。
- 应用设置里的“网络 → 代理”会让以下请求走主机代理：插件/网络 API、主题远程下载、
  `/api/proxy` 的媒体请求等。浏览器直接加载的图片仍由浏览器自己的网络访问。
- 若反向代理终止 TLS，请保留 `X-Forwarded-Proto` / `X-Forwarded-Host`，以便应用生成正确的
  同源 URL。

## 升级

```bash
cd /srv/musicfree-web
git pull
npm install --omit=dev
npm run web:build
sudo systemctl restart musicfree-web
```

`www/` 是运行时前端产物，升级后请用 `npm run web:build` 刷新。
