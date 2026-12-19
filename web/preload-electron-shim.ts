/**
 * Browser replacement for Electron's preload realm.
 *
 * The original MusicFree preload modules communicate over ipcRenderer and
 * contextBridge. They are bundled with this module aliased as `electron`, so
 * every invoke/send/on call ends up here and is transported to the Node
 * backend over HTTP/SSE.
 */
import './preload-hooks';
import { showHostOpenDialog, showHostSaveDialog } from './host-dialog';
import { IPC as SystemUtilIPC } from '@infra/systemUtil/common/constant';
import { IPC as ShortCutIPC } from '@infra/shortCut/common/constant';
import { IPC as RequestForwarderIPC } from '@infra/requestForwarder/common/constant';
import { IPC as LoggerIPC } from '@infra/logger/common/constant';
import { IPC as AppConfigIPC } from '@infra/appConfig/common/constant';
import { IPC as WindowDragIPC } from '@infra/windowDrag/common/constant';
import { IPC as ThemePackIPC } from '@infra/themepack/common/constant';

const webInfo: any = (window as any).__MF_WEB__ || {};
const windowType: 'main' | 'lyric' | 'minimode' = webInfo.windowType || 'main';
const token: string = webInfo.token || '';
const appVersion: string = webInfo.appVersion || '1.0.1';

function rpcUrl(path: string): string {
    return path;
}

async function backendInvoke(channel: string, args: any[]): Promise<any> {
    const response = await fetch(rpcUrl('/api/ipc/invoke'), {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-mf-token': token,
        },
        body: JSON.stringify({ channel, args }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
        const error = new Error(data?.error?.message || response.statusText || 'IPC invoke failed');
        (error as any).name = data?.error?.name || error.name;
        throw error;
    }
    return data.result;
}

function backendSend(channel: string, args: any[]): void {
    void fetch('/api/ipc/send', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-mf-token': token,
        },
        body: JSON.stringify({ channel, args }),
    }).catch((error) => {
        console.error('[MusicFree Web] IPC send failed', channel, error);
    });
}

// ─── IPC event listeners ───

type Listener = (...args: any[]) => void;
const listeners = new Map<string, Set<Listener>>();
const onceListeners = new Map<string, Set<Listener>>();

function addListener(channel: string, listener: Listener, once = false) {
    const map = once ? onceListeners : listeners;
    if (!map.has(channel)) map.set(channel, new Set());
    map.get(channel)!.add(listener);
}

function removeListener(channel: string, listener: Listener) {
    listeners.get(channel)?.delete(listener);
    onceListeners.get(channel)?.delete(listener);
}

function dispatch(channel: string, args: any[]) {
    const event = {};
    const normal = listeners.get(channel);
    if (normal) {
        for (const listener of [...normal]) {
            try {
                listener(event, ...args);
            } catch (error) {
                console.error('[MusicFree Web] IPC listener failed', channel, error);
            }
        }
    }
    const once = onceListeners.get(channel);
    if (once) {
        for (const listener of [...once]) {
            try {
                listener(event, ...args);
            } catch (error) {
                console.error('[MusicFree Web] IPC listener failed', channel, error);
            }
        }
        once.clear();
    }
}

// ─── Window / popup management ───

const LYRIC_WINDOW_NAME = 'musicfree-aux-lyric';
const MINIMODE_WINDOW_NAME = 'musicfree-aux-minimode';
const miniWindowRef: { value: Window | null } = { value: null };
const lyricWindowRef: { value: Window | null } = { value: null };
const auxOpenState: { lyric: boolean; minimode: boolean } = { lyric: false, minimode: false };
const windowChannel = new BroadcastChannel('musicfree-windows');
const themeChannel = new BroadcastChannel('musicfree-theme');

// The backend's config, mirrored for window sizing and titlebar actions.
let configCache: Record<string, any> | null = null;
let configLoading: Promise<Record<string, any> | null> | null = null;

function mergeConfig(patch: any) {
    if (!patch || typeof patch !== 'object') return;
    configCache = { ...(configCache || {}), ...patch };
}

async function refreshConfigSnapshot(): Promise<Record<string, any> | null> {
    try {
        const config = await backendInvoke(AppConfigIPC.SYNC_APP_CONFIG, []);
        if (config && typeof config === 'object') {
            configCache = { ...config };
        }
    } catch (error) {
        console.warn('[MusicFree Web] Unable to read config snapshot', error);
    }
    return configCache;
}

function ensureConfig(): Promise<Record<string, any> | null> {
    if (configCache) return Promise.resolve(configCache);
    if (!configLoading) configLoading = refreshConfigSnapshot();
    return configLoading;
}

function configNumber(key: string, fallback: number): number {
    const value = configCache?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function windowFeatures(width: number, height: number, left?: number, top?: number): string {
    const parts = [
        'popup=yes',
        `width=${Math.round(width)}`,
        `height=${Math.round(height)}`,
        'resizable=yes',
        'scrollbars=no',
        'menubar=no',
        'toolbar=no',
        'location=no',
        'status=no',
    ];
    if (typeof left === 'number' && Number.isFinite(left)) parts.push(`left=${Math.round(left)}`);
    if (typeof top === 'number' && Number.isFinite(top)) parts.push(`top=${Math.round(top)}`);
    return parts.join(',');
}

function lyricBounds() {
    const fontSize = configNumber('lyric.fontSize', 48);
    const size = configCache?.['private.lyricWindowSize'];
    const width = Math.max(
        Number.isFinite(size?.width) ? Number(size.width) : 920,
        920
    );
    const height = Math.max(92, Math.min(240, 60 + fontSize * 2));
    const position = configCache?.['private.lyricWindowPosition'];
    let left: number | undefined;
    let top: number | undefined;
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
        left = position.x;
        top = position.y;
    } else {
        left = Math.max(0, Math.round((window.screen.availWidth - width) / 2));
        top = Math.max(0, window.screen.availHeight - height - 96);
    }
    return { width, height, left, top };
}

function miniBounds() {
    const size = configCache?.['private.minimodeWindowSize'];
    const width = Number.isFinite(size?.width) ? Number(size.width) : 420;
    const height = Number.isFinite(size?.height) ? Number(size.height) : 120;
    const position = configCache?.['private.minimodeWindowPosition'];
    let left: number | undefined;
    let top: number | undefined;
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
        left = position.x;
        top = position.y;
    } else {
        left = Math.max(0, window.screen.availWidth - width - 32);
        top = Math.max(0, window.screen.availHeight - height - 64);
    }
    return { width, height, left, top };
}

function focusAuxWindow(target: 'lyric' | 'minimode') {
    windowChannel.postMessage({ type: 'focus', target });
}

let lyricPrompt: HTMLElement | null = null;

function removeLyricPrompt() {
    if (lyricPrompt) {
        lyricPrompt.remove();
        lyricPrompt = null;
    }
    document.getElementById('mf-lyric-prompt')?.remove();
}

function showLyricPrompt() {
    if (windowType !== 'main' || auxOpenState.lyric) return;
    if (document.getElementById('mf-lyric-prompt')) return;
    const lang = String(
        configCache?.['normal.language'] || navigator.language || 'zh-CN'
    ).toLowerCase();
    const label = lang.startsWith('zh') ? '打开桌面歌词' : 'Open Desktop Lyrics';
    const mount = () => {
        const button = document.createElement('button');
        lyricPrompt = button;
        button.id = 'mf-lyric-prompt';
        button.type = 'button';
        button.title = label;
        button.textContent = `♪ ${label}`;
        button.style.cssText = [
            'position:fixed',
            'right:18px',
            'bottom:92px',
            'z-index:2147482000',
            'display:flex',
            'align-items:center',
            'gap:6px',
            'height:36px',
            'padding:0 14px',
            'border-radius:999px',
            'border:1px solid var(--color-border-default, rgba(255,255,255,.16))',
            'background:var(--color-bg-popover, rgba(30,30,30,.92))',
            'color:var(--color-text-primary, #fff)',
            'box-shadow:var(--shadow-lg, 0 10px 30px rgba(0,0,0,.35))',
            'font:500 13px/1 system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif',
            'cursor:pointer',
            'backdrop-filter:blur(10px)',
        ].join(';');
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            removeLyricPrompt();
            openLyricWindow();
        });
        document.body.appendChild(button);
    };
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

function openLyricWindow() {
    if (auxOpenState.lyric) {
        focusAuxWindow('lyric');
        return;
    }
    // Open synchronously so the click that toggled lyrics still counts as user
    // activation for the browser's popup blocker.
    const bounds = lyricBounds();
    const ref = window.open(
        '/lyric_window/index.html',
        LYRIC_WINDOW_NAME,
        windowFeatures(bounds.width, bounds.height, bounds.left, bounds.top)
    );
    if (ref) {
        lyricWindowRef.value = ref;
    } else {
        console.warn('[MusicFree Web] lyric window was blocked by the browser');
        showLyricPrompt();
    }
    // Fill the size in once the config snapshot arrives if it was not ready yet.
    void ensureConfig().then(() => {
        if (!lyricWindowRef.value || lyricWindowRef.value.closed) return;
        const next = lyricBounds();
        try {
            lyricWindowRef.value.resizeTo(next.width, next.height);
        } catch {
            /* ignore */
        }
    });
}

function closeLyricWindow() {
    removeLyricPrompt();
    if (windowType === 'lyric') {
        // The lyric toolbar's close button flips the config in this very
        // window. Close it locally so it does not depend on another window
        // being present to receive the broadcast.
        window.close();
        return;
    }
    try {
        if (lyricWindowRef.value && !lyricWindowRef.value.closed) {
            lyricWindowRef.value.close();
        }
    } catch {
        /* ignore */
    }
    lyricWindowRef.value = null;
    windowChannel.postMessage({ type: 'close', target: 'lyric' });
}

function openMiniWindow() {
    if (auxOpenState.minimode) {
        focusAuxWindow('minimode');
        return;
    }
    const bounds = miniBounds();
    const ref = window.open(
        '/minimode_window/index.html',
        MINIMODE_WINDOW_NAME,
        windowFeatures(bounds.width, bounds.height, bounds.left, bounds.top) + ',resizable=no'
    );
    if (ref) {
        miniWindowRef.value = ref;
    } else {
        console.warn('[MusicFree Web] minimode window was blocked by the browser');
    }
}

function closeMiniWindow() {
    try {
        if (miniWindowRef.value && !miniWindowRef.value.closed) {
            miniWindowRef.value.close();
        }
    } catch {
        /* ignore */
    }
    miniWindowRef.value = null;
    windowChannel.postMessage({ type: 'close', target: 'minimode' });
}

function closeSelfWindow() {
    windowChannel.postMessage({
        type: 'closed',
        target: windowType,
    });
    window.close();
}

function handleConfigPatchForWindows(patch: any) {
    if (!patch || typeof patch !== 'object') return;
    if (Object.prototype.hasOwnProperty.call(patch, 'lyric.enableDesktopLyric')) {
        if (patch['lyric.enableDesktopLyric']) {
            openLyricWindow();
        } else {
            closeLyricWindow();
        }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'lyric.fontSize')) {
        const height = Math.max(92, Math.min(240, 60 + Number(patch['lyric.fontSize']) * 2));
        if (windowType === 'lyric') {
            try {
                window.resizeTo(window.outerWidth || 920, height);
            } catch {
                /* ignore */
            }
        } else {
            windowChannel.postMessage({
                type: 'resize-lyric',
                height,
            });
        }
    }
}

windowChannel.onmessage = (event) => {
    const data = event.data || {};
    if (data.type === 'opened' && (data.target === 'lyric' || data.target === 'minimode')) {
        auxOpenState[data.target] = true;
        if (data.target === 'lyric') removeLyricPrompt();
        return;
    }
    if (data.type === 'closed' && (data.target === 'lyric' || data.target === 'minimode')) {
        auxOpenState[data.target] = false;
        if (data.target === 'lyric') lyricWindowRef.value = null;
        if (data.target === 'minimode') miniWindowRef.value = null;
        return;
    }
    if (data.type === 'query-open') {
        if (windowType !== 'main') {
            windowChannel.postMessage({ type: 'opened', target: windowType });
        }
        return;
    }
    if (data.type === 'close' && data.target === windowType && windowType !== 'main') {
        window.close();
        return;
    }
    if (data.type === 'focus' && data.target === windowType && windowType !== 'main') {
        window.focus();
        return;
    }
    if (data.type === 'resize-lyric' && windowType === 'lyric') {
        try {
            window.resizeTo(window.outerWidth || 920, Number(data.height) || 120);
        } catch {
            /* ignore */
        }
    }
};

windowChannel.postMessage({ type: 'opened', target: windowType });
window.addEventListener('pagehide', () => {
    if (windowType !== 'main') {
        windowChannel.postMessage({ type: 'closed', target: windowType });
    }
});

// A reloaded main window has lost track of which auxiliary windows are already
// open. Ask them to announce themselves.
if (windowType === 'main') {
    windowChannel.postMessage({ type: 'query-open' });
}

themeChannel.onmessage = (event) => {
    const data = event.data || {};
    if (data.type === 'theme-switched') {
        // The original auxiliary themepack preload listens to this IPC channel.
        dispatch(ThemePackIPC.THEME_SWITCHED, []);
    }
};

// Theme CSS is injected by the themepack preload before the renderer's
// webpack styles are mounted (and can be re-injected while it runs). Keep the
// theme style node after the base :root variables so a selected theme wins,
// both on first load and when a theme is switched while this window is open.
function keepThemeNodesLast() {
    const head = document.head;
    if (!head) return;
    const style = document.getElementById('themepack-style');
    if (!style) return;
    const compat = document.getElementById('themepack-style-compat');
    if (compat) {
        if (head.lastElementChild !== compat || compat.previousElementSibling !== style) {
            head.appendChild(style);
            head.appendChild(compat);
        }
    } else if (head.lastElementChild !== style) {
        head.appendChild(style);
    }
}

if (document.head) {
    const themeObserver = new MutationObserver(() => keepThemeNodesLast());
    themeObserver.observe(document.head, { childList: true });
    keepThemeNodesLast();
}

// ─── local systemUtility / windowDrag implementations ───

async function clearBrowserCaches() {
    try {
        if (typeof caches !== 'undefined') {
            const keys = await caches.keys();
            await Promise.all(keys.map((key) => caches.delete(key)));
        }
    } catch {
        /* ignore */
    }
}

function focusMainWindow() {
    if (windowType === 'main') {
        window.focus();
        return;
    }
    if (window.opener && !window.opener.closed) {
        try {
            window.opener.focus();
            return;
        } catch {
            /* ignore */
        }
    }
    windowChannel.postMessage({ type: 'focus', target: 'main' });
}

function openHostFiles(path: string) {
    const url = `/host-files?path=${encodeURIComponent(path || '')}&token=${encodeURIComponent(token)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
}

const localInvokeHandlers: Record<string, (...args: any[]) => any> = {
    [SystemUtilIPC.SHOW_OPEN_DIALOG]: (options: any) => showHostOpenDialog(options || {}),
    [SystemUtilIPC.SHOW_SAVE_DIALOG]: (options: any) => showHostSaveDialog(options || {}),
    [SystemUtilIPC.CHECK_UPDATE]: () => ({ version: appVersion }),
    [SystemUtilIPC.GET_CACHE_SIZE]: () => 0,
    [SystemUtilIPC.TAKE_OPENED_FILES]: () => [],
    [SystemUtilIPC.CENTER_WINDOW_HORIZONTALLY]: () => {
        const width = window.outerWidth || 920;
        const x = Math.max(
            0,
            Math.round((window.screen.availWidth - width) / 2) + (window.screen.availLeft || 0)
        );
        const y = window.screenY;
        try {
            window.moveTo(x, y);
        } catch {
            /* browsers may restrict this for user-opened tabs */
        }
        return { x, y };
    },
    [SystemUtilIPC.SHOW_ITEM_IN_FOLDER]: (filePath: string) => {
        // There is no OS file manager the remote browser can see; open a
        // browser-side host file list at the containing directory instead.
        const parent = filePath ? filePath.replace(/[\\/][^\\/]*$/, '') || '/' : '/';
        openHostFiles(parent);
        return true;
    },
    [RequestForwarderIPC.GET_INFO]: () => ({
        port: Number(webInfo.port) || window.location.port,
        token,
    }),
    [ShortCutIPC.GET_STATUS]: () => [],
};

let dragState: {
    startX: number;
    startY: number;
    winX: number;
    winY: number;
} | null = null;

function onDragMove(event: MouseEvent) {
    if (!dragState) return;
    dragState.startX += event.movementX;
    dragState.startY += event.movementY;
    try {
        window.moveTo(dragState.winX + dragState.startX, dragState.winY + dragState.startY);
    } catch {
        /* ignore */
    }
}

function stopDrag() {
    dragState = null;
    window.removeEventListener('mousemove', onDragMove, true);
    window.removeEventListener('mouseup', stopDrag, true);
}

const localSendHandlers: Record<string, (...args: any[]) => void> = {
    [LoggerIPC.LOG]: () => {
        /* keep browser console clean; the original renderer logs to the host */
    },
    [SystemUtilIPC.EXIT_APP]: () => {
        if (windowType !== 'main') {
            closeSelfWindow();
        }
    },
    [SystemUtilIPC.CLEAR_CACHE]: () => {
        void clearBrowserCaches();
    },
    [SystemUtilIPC.MINIMIZE_WINDOW]: () => {
        /* the browser controls its own window chrome */
    },
    [SystemUtilIPC.SHOW_MAIN_WINDOW]: () => {
        focusMainWindow();
    },
    [SystemUtilIPC.TOGGLE_MAXIMIZE]: () => {
        try {
            if (document.fullscreenElement) {
                void document.exitFullscreen();
            } else {
                void document.documentElement.requestFullscreen();
            }
        } catch {
            /* ignore */
        }
    },
    [SystemUtilIPC.TOGGLE_VISIBLE]: () => {
        /* no-op */
    },
    [SystemUtilIPC.IGNORE_MOUSE_EVENT]: () => {
        /* always-on-top / click-through are not available in a normal tab */
    },
    [SystemUtilIPC.ENTER_MINIMODE]: () => {
        openMiniWindow();
    },
    [SystemUtilIPC.EXIT_MINIMODE]: () => {
        if (windowType === 'minimode') {
            closeSelfWindow();
        } else {
            closeMiniWindow();
        }
    },
    [SystemUtilIPC.TOGGLE_MINIMODE]: () => {
        if (windowType === 'minimode') {
            closeSelfWindow();
        } else if (auxOpenState.minimode || (miniWindowRef.value && !miniWindowRef.value.closed)) {
            closeMiniWindow();
        } else {
            openMiniWindow();
        }
    },
    [SystemUtilIPC.OPEN_EXTERNAL]: (url: string) => {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    },
    [SystemUtilIPC.OPEN_PATH]: (path: string) => {
        openHostFiles(path);
    },
    [WindowDragIPC.START_DRAG]: (offset: { x: number; y: number }) => {
        if (windowType === 'main') return;
        dragState = {
            startX: 0,
            startY: 0,
            winX: window.screenX,
            winY: window.screenY,
        };
        window.addEventListener('mousemove', onDragMove, true);
        window.addEventListener('mouseup', stopDrag, true);
    },
    [WindowDragIPC.STOP_DRAG]: () => {
        stopDrag();
    },
};

// ─── ipcRenderer ───

const ipcRenderer = {
    invoke(channel: string, ...args: any[]) {
        const local = localInvokeHandlers[channel];
        if (local) {
            try {
                return Promise.resolve(local(...args));
            } catch (error) {
                return Promise.reject(error);
            }
        }
        return backendInvoke(channel, args);
    },
    send(channel: string, ...args: any[]) {
        if (channel === AppConfigIPC.SET_APP_CONFIG) {
            const patch = args[0];
            mergeConfig(patch);
            handleConfigPatchForWindows(patch);
            backendSend(channel, args);
            return;
        }
        if (channel === AppConfigIPC.RESET) {
            closeLyricWindow();
            backendSend(channel, args);
            void ensureConfig();
            return;
        }
        if (channel === AppConfigIPC.UPDATE_APP_CONFIG) {
            backendSend(channel, args);
            return;
        }
        const local = localSendHandlers[channel];
        if (local) {
            try {
                local(...args);
            } catch (error) {
                console.error('[MusicFree Web] local IPC send failed', channel, error);
            }
            return;
        }
        backendSend(channel, args);
    },
    sendSync(channel: string, ...args: any[]) {
        // Only the globalContext preload uses sendSync, and it is bypassed by
        // the context injected into the page. Keep a useful fallback.
        if (channel === '@infra/global-context/get-global-data') {
            return (window as any).globalContext;
        }
        return undefined;
    },
    on(channel: string, listener: Listener) {
        addListener(channel, listener);
        return ipcRenderer;
    },
    once(channel: string, listener: Listener) {
        addListener(channel, listener, true);
        return ipcRenderer;
    },
    removeListener(channel: string, listener: Listener) {
        removeListener(channel, listener);
        return ipcRenderer;
    },
    removeAllListeners(channel?: string) {
        if (channel) {
            listeners.delete(channel);
            onceListeners.delete(channel);
        } else {
            listeners.clear();
            onceListeners.clear();
        }
        return ipcRenderer;
    },
};

const contextBridge = {
    exposeInMainWorld(key: string, api: any) {
        (window as any)[key] = api;
    },
};

const webUtils = {
    getPathForFile(file: File) {
        try {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', `/api/upload?filename=${encodeURIComponent(file.name || 'file')}`, false);
            xhr.setRequestHeader('x-mf-token', token);
            xhr.send(file);
            return xhr.status === 200 ? xhr.responseText : '';
        } catch {
            return '';
        }
    },
};

// Expose the same names the original Electron preload modules import.
export { ipcRenderer, contextBridge, webUtils };
export const app: any = {};
export const shell: any = {};
export const dialog: any = {};
export const webFrame: any = {};
export const session: any = {};

// ─── connect IPC event stream and initial config ───

if (token) {
    const events = new EventSource(
        `/api/ipc/events?window=${encodeURIComponent(windowType)}&token=${encodeURIComponent(token)}`
    );
    events.onmessage = (event) => {
        let payload: any;
        try {
            payload = JSON.parse(event.data);
        } catch {
            return;
        }
        if (!payload || typeof payload.channel !== 'string') return;
        const args = Array.isArray(payload.args) ? payload.args : [];
        if (payload.channel === AppConfigIPC.UPDATE_APP_CONFIG) {
            const patch = args[0];
            mergeConfig(patch);
            if (
                patch &&
                typeof patch === 'object' &&
                Object.prototype.hasOwnProperty.call(patch, 'lyric.enableDesktopLyric') &&
                patch['lyric.enableDesktopLyric'] === false
            ) {
                // Closing is idempotent and safe to do from every window.
                closeLyricWindow();
            }
            if (
                patch &&
                typeof patch === 'object' &&
                Object.prototype.hasOwnProperty.call(patch, 'lyric.fontSize')
            ) {
                handleConfigPatchForWindows({ 'lyric.fontSize': patch['lyric.fontSize'] });
            }
        }
        dispatch(payload.channel, args);
    };
    events.onerror = () => {
        // EventSource reconnects automatically.
    };
}

void ensureConfig().then(() => {
    if (windowType !== 'main') return;
    if (configCache?.['lyric.enableDesktopLyric'] !== true) return;
    const tryAutoOpen = () => {
        if (auxOpenState.lyric) return;
        openLyricWindow();
    };
    // Give the renderer a moment to initialize its player/appSync bridges.
    // If the browser blocks the unannounced popup, openLyricWindow shows the
    // small clickable fallback prompt instead.
    if (document.readyState === 'complete') {
        setTimeout(tryAutoOpen, 900);
    } else {
        window.addEventListener('load', () => setTimeout(tryAutoOpen, 900), { once: true });
    }
});
