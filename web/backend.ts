/**
 * MusicFree Web backend.
 *
 * Runs the original MusicFree desktop main-process services (plugin runtime,
 * SQLite database, playlist/local music/download managers, config, i18n, ...)
 * inside a normal Node process and exposes their IPC surface to browser
 * windows through same-origin HTTP and server-sent events.
 */
import fs from 'fs';
import fsp from 'fs/promises';
import http from 'http';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { URL } from 'url';
import { ipcMain, app } from 'electron';
import { EventHub } from './event-hub';
import { handleProxyRequest, setProxyAgents } from './proxy';
import { requestContext, runtime, buildRendererGlobalContext } from './runtime';
import localPluginDefine from './localPlugin';
import {
    loadAllThemePacks,
    getThemeCss,
    installThemePack,
    installRemoteThemePack,
    uninstallThemePack,
    findLegacyThemes,
    resolveThemeAsset,
} from './theme-manager';

import appConfig from '@infra/appConfig/main';
import i18n from '@infra/i18n/main';
import database from '@infra/database/main';
import playlistManager from '@infra/playlist/main';
import mediaMeta from '@infra/mediaMeta/main';
import pluginManager from '@infra/pluginManager/main';
import downloadManager from '@infra/downloadManager/main';
import localMusic from '@infra/localMusic/main';
import backup from '@infra/backup/main';
import audioTag from '@infra/audioTag/main';
import proxyManager from '@main/core/proxyManager';
import {
    LOCAL_PLUGIN_HASH,
    SUPPORTED_AUDIO_EXTS,
} from '@common/constant';
import { IPC as RequestForwarderIPC } from '@infra/requestForwarder/common/constant';
import { IPC as ShortCutIPC } from '@infra/shortCut/common/constant';
import { IPC as LoggerIPC } from '@infra/logger/common/constant';

const api = ipcMain as any;

const MIME_TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg',
    '.mp4': 'audio/mp4',
    '.m4a': 'audio/mp4',
    '.m4s': 'audio/mp4',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.aac': 'audio/aac',
    '.wma': 'audio/x-ms-wma',
    '.ape': 'audio/x-ape',
    '.webm': 'audio/webm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.txt': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm',
};

const hub = new EventHub();
const windowManager: any = {
    broadcast(channel: string, ...args: any[]) {
        hub.broadcast(channel, args);
    },
    sendTo(windowType: string, channel: string, ...args: any[]) {
        hub.sendTo(windowType, channel, args);
    },
    postMessageTo() {},
    on() {},
    off() {},
    isWindowVisible: () => false,
    isWindowExist: () => false,
    isWindowDestroyed: () => true,
    showWindow() {},
    hideWindow() {},
    closeWindow() {},
    focusWindow() {},
    enterMinimode() {},
    exitMinimode() {},
    toggleMinimode() {},
    isMinimode: () => false,
};

const WWW_DIR = process.env.MF_WWW_DIR || path.join(process.cwd(), 'www');
const WEB_PRELOAD_MAIN = 'web-preload-main.js';
const WEB_PRELOAD_AUX = 'web-preload-aux.js';

function safeJson(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

function contentTypeFor(filePath: string): string {
    return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function safeTokenEqual(a: string | null | undefined, b: string): boolean {
    if (!a) return false;
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function getToken(req: http.IncomingMessage, url?: URL): string | null {
    const header = req.headers['x-mf-token'];
    if (typeof header === 'string') return header;
    if (url) return url.searchParams.get('token');
    return null;
}

function isAuthorizedApi(req: http.IncomingMessage, url: URL): boolean {
    return safeTokenEqual(getToken(req, url), runtime.token);
}

function requestOrigin(req: http.IncomingMessage): string {
    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto =
        typeof forwardedProto === 'string' && forwardedProto
            ? forwardedProto.split(',')[0].trim()
            : req.socket.encrypted
              ? 'https'
              : 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${runtime.port}`;
    return `${proto}://${Array.isArray(host) ? host[0] : host}`;
}

function sendJson(res: http.ServerResponse, status: number, value: unknown) {
    if (res.headersSent) {
        res.end();
        return;
    }
    const body = JSON.stringify(value);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
    });
    res.end(body);
}

function sendText(res: http.ServerResponse, status: number, text: string) {
    if (res.headersSent) {
        res.end();
        return;
    }
    res.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(text),
        'Cache-Control': 'no-store',
    });
    res.end(text);
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => {
        return (
            { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ||
            char
        );
    });
}

function formatBytes(size: number): string {
    if (!Number.isFinite(size)) return '';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
    return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/**
 * Browser-side stand-in for the desktop's OS file manager. `openPath` and
 * `showItemInFolder` point at this page instead of xdg-open.
 */
async function handleHostFilesPage(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendText(res, 405, 'Method Not Allowed');
    }
    if (!safeTokenEqual(url.searchParams.get('token'), runtime.token)) {
        return sendText(res, 403, 'Forbidden');
    }
    const targetPath = resolveHostPath(url.searchParams.get('path'));
    let stat: fs.Stats;
    try {
        stat = await fsp.stat(targetPath);
    } catch {
        return sendText(res, 404, 'Not Found');
    }

    const token = runtime.token;
    const dirLink = (pathValue: string) =>
        `/host-files?path=${encodeURIComponent(pathValue)}&token=${encodeURIComponent(token)}`;
    const downloadLink = (pathValue: string) =>
        `/api/fs/download?path=${encodeURIComponent(pathValue)}&token=${encodeURIComponent(token)}`;

    let content = '';
    if (stat.isFile()) {
        content = `
            <div class="card">
                <div class="label">文件</div>
                <div class="path">${escapeHtml(targetPath)}</div>
                <div class="row"><span>${formatBytes(stat.size)}</span>
                    <a class="btn" href="${downloadLink(targetPath)}">下载文件</a>
                </div>
            </div>`;
    } else if (stat.isDirectory()) {
        const listing = await listHostDirectory(targetPath);
        const parent = path.dirname(targetPath);
        const rows: string[] = [];
        if (targetPath !== path.dirname(targetPath)) {
            rows.push(`<a class="row entry" href="${dirLink(parent)}"><span class="icon">↩</span><span class="name">..</span></a>`);
        }
        for (const entry of listing.directories) {
            rows.push(
                `<a class="row entry" href="${dirLink(entry.path)}"><span class="icon">📁</span><span class="name">${escapeHtml(entry.name)}</span><span class="meta">文件夹</span></a>`
            );
        }
        for (const entry of listing.files) {
            rows.push(
                `<a class="row entry" href="${downloadLink(entry.path)}"><span class="icon">📄</span><span class="name">${escapeHtml(entry.name)}</span><span class="meta">${formatBytes(entry.size)}</span></a>`
            );
        }
        if (!rows.length) {
            rows.push('<div class="empty">这个文件夹是空的</div>');
        }
        content = `
            <div class="label">文件夹</div>
            <div class="path">${escapeHtml(targetPath)}</div>
            <div class="list">${rows.join('')}</div>`;
    }

    const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>主机文件 - ${escapeHtml(targetPath)}</title>
<style>
* { box-sizing: border-box; }
body { margin: 0; padding: 32px; background: #111214; color: #e9e9ec; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif; }
.page { max-width: 960px; margin: 0 auto; }
h1 { font-size: 20px; margin: 0 0 18px; }
.card { border: 1px solid rgba(255,255,255,.1); border-radius: 12px; padding: 16px; background: rgba(255,255,255,.03); }
.label { font-size: 12px; color: rgba(255,255,255,.5); margin-bottom: 4px; }
.path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; word-break: break-all; margin-bottom: 12px; }
.row { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; color: inherit; text-decoration: none; }
.entry:hover { background: rgba(255,255,255,.06); }
.icon { width: 20px; text-align: center; }
.name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta { color: rgba(255,255,255,.5); font-size: 12px; }
.list { margin-top: 6px; }
.note { color: rgba(255,255,255,.45); font-size: 12px; margin-top: 18px; }
.btn { display: inline-block; padding: 7px 14px; border-radius: 8px; background: #34d399; color: #101010; text-decoration: none; font-weight: 600; }
.empty { padding: 28px 10px; text-align: center; color: rgba(255,255,255,.5); }
</style></head><body><div class="page"><h1>主机文件</h1>${content}
<div class="note">这是网页版的主机文件浏览页；桌面端会打开系统文件管理器。</div></div></body></html>`;

    res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(html);
}

async function readJsonBody(req: http.IncomingMessage, limit = 8 * 1024 * 1024): Promise<any> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) throw new Error('Request body too large');
        chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text.trim()) return {};
    return JSON.parse(text);
}

function injectRendererPage(html: string, windowType: 'main' | 'lyric' | 'minimode'): string {
    const webInfo = {
        windowType,
        token: runtime.token,
        port: runtime.port,
        userData: runtime.userData,
        home: os.homedir(),
        publicOrigin: runtime.publicOrigin || '',
        appVersion: process.env.MF_APP_VERSION || '1.0.1',
    };
    const globalContext = buildRendererGlobalContext();
    const contextScript = `<script>window.globalContext=${safeJson(globalContext)};window.__MF_WEB__=${safeJson(webInfo)};</script>`;
    const preloadScript = `<script src="/${
        windowType === 'main' ? WEB_PRELOAD_MAIN : WEB_PRELOAD_AUX
    }"></script>`;
    const overrides = '<link rel="stylesheet" href="/web-overrides.css">';
    const injection = `${contextScript}${preloadScript}${overrides}`;
    if (html.includes('</head>')) {
        return html.replace('</head>', `${injection}</head>`);
    }
    return `${injection}${html}`;
}

async function serveRangeFile(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    filePath: string,
    contentType: string,
    extraHeaders: Record<string, string | number> = {}
) {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) {
        return sendText(res, 404, 'Not Found');
    }
    const rangeHeader = req.headers.range;
    let start = 0;
    let end = stat.size - 1;
    let status = 200;
    if (typeof rangeHeader === 'string') {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
        }
        start = match[1] ? Number(match[1]) : 0;
        end = match[2] ? Number(match[2]) : stat.size - 1;
        if (!match[1] && match[2]) {
            const suffix = Number(match[2]);
            start = Math.max(0, stat.size - suffix);
            end = stat.size - 1;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
        }
        end = Math.min(end, stat.size - 1);
        status = 206;
    }
    const headers: Record<string, string | number> = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Cache-Control': 'no-store',
        ...extraHeaders,
    };
    if (status === 206) {
        headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
    res.writeHead(status, headers);
    if (req.method === 'HEAD') {
        res.end();
        return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on('error', () => res.end());
    stream.pipe(res);
}

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendText(res, 405, 'Method Not Allowed');
    }

    let pathname: string;
    try {
        pathname = decodeURIComponent(url.pathname);
    } catch {
        return sendText(res, 400, 'Bad Request');
    }

    let pageType: 'main' | 'lyric' | 'minimode' | null = null;
    if (pathname === '/' || pathname === '/index.html') {
        pathname = '/main_window/index.html';
        pageType = 'main';
    } else if (pathname === '/main_window/index.html' || pathname === '/main_window/') {
        pathname = '/main_window/index.html';
        pageType = 'main';
    } else if (pathname === '/lyric_window/index.html' || pathname === '/lyric_window/') {
        pathname = '/lyric_window/index.html';
        pageType = 'lyric';
    } else if (pathname === '/minimode_window/index.html' || pathname === '/minimode_window/') {
        pathname = '/minimode_window/index.html';
        pageType = 'minimode';
    } else if (pathname.endsWith('/')) {
        pathname += 'index.html';
    }

    if (pathname === '/favicon.ico' || pathname === '/favicon.png') {
        pathname = '/favicon.png';
    }

    const resolved = path.resolve(WWW_DIR, `.${pathname}`);
    if (resolved !== WWW_DIR && !resolved.startsWith(`${WWW_DIR}${path.sep}`)) {
        return sendText(res, 403, 'Forbidden');
    }

    let stat: fs.Stats;
    try {
        stat = await fsp.stat(resolved);
    } catch {
        return sendText(res, 404, 'Not Found');
    }
    if (stat.isDirectory()) {
        return sendText(res, 403, 'Forbidden');
    }

    if (resolved.endsWith('.html')) {
        try {
            let html = await fsp.readFile(resolved, 'utf8');
            if (pageType) {
                html = injectRendererPage(html, pageType);
            }
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Length': Buffer.byteLength(html),
                'Cache-Control': 'no-store',
            });
            if (req.method === 'HEAD') res.end();
            else res.end(html);
            return;
        } catch {
            return sendText(res, 404, 'Not Found');
        }
    }

    return serveRangeFile(req, res, resolved, contentTypeFor(resolved));
}

function resolveHostPath(userPath: unknown, fallback = os.homedir()): string {
    const raw = typeof userPath === 'string' && userPath.trim() ? userPath.trim() : fallback;
    return path.resolve(raw);
}

async function listHostDirectory(dirPath: string) {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    const directories: any[] = [];
    const files: any[] = [];
    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        try {
            const stat = await fsp.stat(fullPath);
            if (stat.isDirectory()) {
                directories.push({ name: entry.name, path: fullPath });
            } else if (stat.isFile()) {
                files.push({ name: entry.name, path: fullPath, size: stat.size });
            }
        } catch {
            /* unreadable entry */
        }
    }
    directories.sort((a, b) => a.name.localeCompare(b.name));
    files.sort((a, b) => a.name.localeCompare(b.name));
    return { path: dirPath, directories, files };
}

async function handleApiRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL
): Promise<void> {
    const pathname = url.pathname;

    if (pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'musicfree-web', port: runtime.port });
    }

    // Theme assets authenticate with the token embedded in their path so CSS
    // url(...) references can be served to <img>/iframe/CSS without headers.
    if (pathname.startsWith('/api/theme-asset/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return sendText(res, 405, 'Method Not Allowed');
        }
        try {
            const rest = pathname.slice('/api/theme-asset/'.length);
            const segments = rest.split('/');
            const assetToken = decodeURIComponent(segments.shift() || '');
            const baseId = decodeURIComponent(segments.shift() || '');
            const relativePath = segments.map((segment) => decodeURIComponent(segment)).join('/');
            if (!safeTokenEqual(assetToken, runtime.token)) {
                return sendText(res, 403, 'Forbidden');
            }
            const filePath = await resolveThemeAsset(baseId, relativePath);
            if (!filePath) return sendText(res, 404, 'Not Found');
            return await serveRangeFile(req, res, filePath, contentTypeFor(filePath), {
                'Cache-Control': 'public, max-age=300',
            });
        } catch {
            return sendText(res, 400, 'Bad Request');
        }
    }

    if (!isAuthorizedApi(req, url)) {
        return sendText(res, 403, 'Forbidden');
    }

    if (pathname === '/api/ipc/events') {
        if (req.method !== 'GET') return sendText(res, 405, 'Method Not Allowed');
        const windowType = url.searchParams.get('window') || 'main';
        hub.addClient(req, res, windowType);
        return;
    }

    if (pathname === '/api/ipc/invoke') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            const channel = body?.channel;
            if (typeof channel !== 'string') return sendJson(res, 400, { ok: false, error: { message: 'Missing channel' } });
            const args = Array.isArray(body?.args) ? body.args : [];
            const origin = requestOrigin(req);
            const result = await requestContext.run({ origin }, () =>
                api.__invoke(channel, args)
            );
            return sendJson(res, 200, {
                ok: true,
                result: result === undefined ? null : result,
            });
        } catch (error: any) {
            console.error('[backend] invoke failed', error);
            return sendJson(res, 500, {
                ok: false,
                error: {
                    name: error?.name || 'Error',
                    message: error?.message || String(error),
                    stack: error?.stack || '',
                },
            });
        }
    }

    if (pathname === '/api/ipc/send') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            const channel = body?.channel;
            if (typeof channel !== 'string') return sendJson(res, 400, { ok: false });
            const args = Array.isArray(body?.args) ? body.args : [];
            requestContext.run({ origin: requestOrigin(req) }, () => {
                api.__emit(channel, args);
            });
            return sendJson(res, 200, { ok: true, result: null });
        } catch (error: any) {
            console.error('[backend] send failed', error);
            return sendJson(res, 500, {
                ok: false,
                error: { name: error?.name || 'Error', message: error?.message || String(error) },
            });
        }
    }

    if (pathname === '/api/local-file') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return sendText(res, 405, 'Method Not Allowed');
        }
        const filePath = url.searchParams.get('path');
        if (!filePath) return sendText(res, 400, 'Missing path');
        const resolved = path.resolve(filePath);
        const extension = path.extname(resolved).toLowerCase();
        if (!SUPPORTED_AUDIO_EXTS.has(extension)) {
            return sendText(res, 403, 'Only audio files are served');
        }
        try {
            return await serveRangeFile(req, res, resolved, contentTypeFor(resolved), {
                'Cache-Control': 'no-store',
            });
        } catch {
            return sendText(res, 404, 'Not Found');
        }
    }

    if (pathname === '/api/proxy') {
        return handleProxyRequest(req, res, url);
    }

    if (pathname === '/api/themes') {
        if (req.method !== 'GET') return sendText(res, 405, 'Method Not Allowed');
        try {
            return sendJson(res, 200, await loadAllThemePacks());
        } catch (error: any) {
            return sendJson(res, 500, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/themes/css') {
        if (req.method !== 'GET') return sendText(res, 405, 'Method Not Allowed');
        try {
            const themePath = url.searchParams.get('path');
            if (!themePath) return sendJson(res, 400, { error: 'Missing theme path' });
            const css = await getThemeCss(themePath);
            return sendJson(res, 200, { css });
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/themes/install') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            if (typeof body?.path !== 'string' || !body.path) {
                return sendJson(res, 400, { error: 'Missing file path' });
            }
            return sendJson(res, 200, await installThemePack(body.path));
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/themes/install-remote') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            if (typeof body?.url !== 'string' || !/^https?:\/\//i.test(body.url)) {
                return sendJson(res, 400, { error: 'Invalid theme URL' });
            }
            return sendJson(res, 200, await installRemoteThemePack(body.url));
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/themes/uninstall') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            if (typeof body?.path !== 'string' || !body.path) {
                return sendJson(res, 400, { error: 'Missing theme path' });
            }
            await uninstallThemePack(body.path);
            return sendJson(res, 200, { ok: true });
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/themes/legacy') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            return sendJson(
                res,
                200,
                await findLegacyThemes(Array.isArray(body?.paths) ? body.paths : [])
            );
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/fs/roots') {
        if (req.method !== 'GET') return sendText(res, 405, 'Method Not Allowed');
        return sendJson(res, 200, {
            home: os.homedir(),
            userData: runtime.userData,
            downloadDir:
                appConfig.getConfigByKey('download.path') ||
                buildRendererGlobalContext().appPath.defaultDownloadPath,
            cwd: process.cwd(),
            root: path.parse(os.homedir()).root,
        });
    }

    if (pathname === '/api/fs/download') {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return sendText(res, 405, 'Method Not Allowed');
        }
        const filePath = resolveHostPath(url.searchParams.get('path'));
        try {
            return await serveRangeFile(req, res, filePath, contentTypeFor(filePath));
        } catch {
            return sendText(res, 404, 'Not Found');
        }
    }

    if (pathname === '/api/fs/list') {
        if (req.method !== 'GET') return sendText(res, 405, 'Method Not Allowed');
        const dirPath = resolveHostPath(url.searchParams.get('path'));
        try {
            return sendJson(res, 200, await listHostDirectory(dirPath));
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error), path: dirPath });
        }
    }

    if (pathname === '/api/fs/stat') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            const target = resolveHostPath(body.path);
            try {
                const stat = await fsp.stat(target);
                return sendJson(res, 200, {
                    path: target,
                    exists: true,
                    isFile: stat.isFile(),
                    isDirectory: stat.isDirectory(),
                    size: stat.size,
                });
            } catch {
                return sendJson(res, 200, { path: target, exists: false, isFile: false, isDirectory: false });
            }
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/fs/read') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            const target = resolveHostPath(body.path);
            const encoding = body.encoding;
            if (encoding) {
                const text = await fsp.readFile(target, encoding);
                return sendJson(res, 200, { data: text });
            }
            const buf = await fsp.readFile(target);
            return sendJson(res, 200, { dataBase64: buf.toString('base64') });
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/fs/write') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            const target = resolveHostPath(body.path);
            await fsp.mkdir(path.dirname(target), { recursive: true });
            if (typeof body.dataBase64 === 'string') {
                await fsp.writeFile(target, Buffer.from(body.dataBase64, 'base64'));
            } else {
                await fsp.writeFile(target, String(body.data ?? ''), body.encoding || 'utf8');
            }
            return sendJson(res, 200, { ok: true, path: target });
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/fs/remove') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const body = await readJsonBody(req);
            const target = resolveHostPath(body.path);
            await fsp.rm(target, { recursive: true, force: true });
            return sendJson(res, 200, { ok: true });
        } catch (error: any) {
            return sendJson(res, 400, { error: error?.message || String(error) });
        }
    }

    if (pathname === '/api/upload') {
        if (req.method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
        try {
            const originalName = path.basename(String(url.searchParams.get('filename') || 'upload.bin'));
            const safeName = originalName.replace(/[^\w.\-() ]/g, '_') || 'upload.bin';
            const uploadDir = path.join(runtime.userData, 'web-uploads');
            await fsp.mkdir(uploadDir, { recursive: true });
            const targetName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName}`;
            const targetPath = path.join(uploadDir, targetName);
            const out = fs.createWriteStream(targetPath);
            await new Promise<void>((resolve, reject) => {
                req.on('error', reject);
                out.on('error', reject);
                out.on('finish', () => resolve());
                req.pipe(out);
            });
            return sendText(res, 200, targetPath);
        } catch (error: any) {
            return sendText(res, 500, error?.message || 'Upload failed');
        }
    }

    if (pathname === '/api/system/check-update') {
        // The browser UI performs its own version handling; report no update.
        return sendJson(res, 200, { update: null });
    }

    return sendText(res, 404, 'Not Found');
}

function registerCustomIpcHandlers() {
    api.handle(RequestForwarderIPC.GET_INFO, () => ({
        port: runtime.port,
        token: runtime.token,
    }));
    api.handle(ShortCutIPC.GET_STATUS, () => []);
    api.on(LoggerIPC.LOG, () => {});
}

async function setupBackendServices() {
    await fsp.mkdir(runtime.userData, { recursive: true });
    await fsp.mkdir(path.join(runtime.userData, 'temp'), { recursive: true });

    await appConfig.setup(windowManager);
    await i18n.setup(appConfig);
    await proxyManager.setup({
        appConfig,
        updateWorkerProxy: (proxyUrl: string | null) => setProxyAgents(proxyUrl),
    });

    database.setup();
    playlistManager.setup({ db: database, windowManager });
    mediaMeta.setup({ db: database, windowManager });

    const mediaMetaProvider = mediaMeta.getProvider();
    const musicItemProvider = playlistManager.getMusicItemProvider();

    pluginManager.setup({
        appConfigReader: appConfig,
        mediaMeta: mediaMetaProvider,
        musicItemProvider,
        windowManager,
    });

    downloadManager.setup({
        db: database,
        appConfig,
        windowManager,
        pluginManager,
        mediaMeta: mediaMetaProvider,
        downloadedPlaylist: playlistManager.getDownloadedPlaylistProvider(),
        musicItemProvider,
        audioTag,
    });

    localMusic.setup({
        db: database,
        windowManager,
        appConfig,
        mediaMeta: mediaMetaProvider,
        audioTag,
    });

    backup.setup({
        windowManager,
        appConfig,
        backupProvider: playlistManager.getBackupProvider(),
    });

    pluginManager.registerBuiltinPlugin(localPluginDefine, LOCAL_PLUGIN_HASH);
}

async function main() {
    await setupBackendServices();
    registerCustomIpcHandlers();

    const server = http.createServer((req, res) => {
        const origin = requestOrigin(req);
        let url: URL;
        try {
            url = new URL(req.url || '/', origin);
        } catch {
            return sendText(res, 400, 'Bad Request');
        }

        if (url.pathname === '/host-files') {
            handleHostFilesPage(req, res, url).catch((error) => {
                console.error('[backend] host files request failed', error);
                if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
                else res.end();
            });
            return;
        }

        if (url.pathname.startsWith('/api/')) {
            handleApiRequest(req, res, url).catch((error) => {
                console.error('[backend] API request failed', error);
                if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
                else res.end();
            });
            return;
        }

        serveStatic(req, res, url).catch((error) => {
            console.error('[backend] static request failed', error);
            if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
            else res.end();
        });
    });

    server.requestTimeout = 0;
    server.keepAliveTimeout = 65000;

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(runtime.port, '0.0.0.0', () => resolve());
    });

    const address = server.address();
    if (address && typeof address === 'object') {
        runtime.port = address.port;
    }
    console.log(`[MusicFree Web] backend listening on http://0.0.0.0:${runtime.port}`);
    console.log(`[MusicFree Web] userData=${runtime.userData}`);
    console.log(`[MusicFree Web] www=${WWW_DIR}`);

    const shutdown = () => {
        console.log('[MusicFree Web] shutting down');
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 3000);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

main().catch((error) => {
    console.error('[MusicFree Web] backend failed to start', error);
    process.exit(1);
});
