/**
 * themepack main-window bridge for the web build.
 *
 * Host filesystem work (scanning, hashing, zip install/uninstall) lives in the
 * backend's theme manager. This module keeps the original DOM behaviour:
 * synchronous CSS injection from the localStorage cache, compat styles, iframe
 * backgrounds and blurHash placeholders. Remote theme downloads are also done
 * server-side so the configured network proxy/routing applies.
 */
import { contextBridge } from 'electron';
import { decode } from 'blurhash';
import {
    THEMEPACK_STORAGE_KEY,
    THEMEPACK_STYLE_NODE_ID,
    THEMEPACK_BLURHASH_NODE_ID,
    THEMEPACK_IFRAME_NODE_ID,
    CONTEXT_BRIDGE_KEY,
} from '@infra/themepack/common/constant';
import { injectCompatStyle, removeCompatStyle } from '@infra/themepack/preload/compatStyle';

const webInfo: any = (window as any).__MF_WEB__ || {};
const token: string = webInfo.token || '';
const themeChannel = new BroadcastChannel('musicfree-theme');

let selectionGeneration = 0;
let iframeGeneration = 0;
const NO_BACKDROP_CLASS = 'no-backdrop';

async function themeApi(path: string, body?: any): Promise<any> {
    const response = await fetch(path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-mf-token': token,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        throw new Error(data?.error || response.statusText || 'Theme request failed');
    }
    return data;
}

function whenParentReady<T extends HTMLElement>(getParent: () => T | null, callback: (parent: T) => void) {
    const parent = getParent();
    if (parent) {
        callback(parent);
        return;
    }
    document.addEventListener(
        'DOMContentLoaded',
        () => {
            const next = getParent();
            if (next) callback(next);
        },
        { once: true }
    );
}

function setNoBackdrop(enabled: boolean) {
    const apply = () => document.documentElement?.classList.toggle(NO_BACKDROP_CLASS, enabled);
    if (document.documentElement) apply();
    else document.addEventListener('DOMContentLoaded', apply, { once: true });
}

function injectCss(css: string, hasIframe: boolean) {
    let styleNode = document.getElementById(THEMEPACK_STYLE_NODE_ID) as HTMLStyleElement | null;
    if (!styleNode) {
        styleNode = document.createElement('style');
        styleNode.id = THEMEPACK_STYLE_NODE_ID;
        whenParentReady(() => document.head, (head) => head.appendChild(styleNode!));
    }
    styleNode.textContent = css;
    // The renderer's base CSS is injected by the webpack runtime. Keep the
    // theme style node last so its :root variables win after a reload, just as
    // they do after an in-app selection.
    if (document.head) document.head.appendChild(styleNode);
    injectCompatStyle(styleNode, css, hasIframe);
    setNoBackdrop(hasIframe);
}

function removeCss() {
    document.getElementById(THEMEPACK_STYLE_NODE_ID)?.remove();
    removeCompatStyle();
    setNoBackdrop(false);
}

function renderBlurHash(blurHashStr: string) {
    document.getElementById(THEMEPACK_BLURHASH_NODE_ID)?.remove();
    const container = document.createElement('div');
    container.id = THEMEPACK_BLURHASH_NODE_ID;
    container.style.cssText = [
        'position: fixed',
        'top: 0',
        'left: 0',
        'width: 100vw',
        'height: 100vh',
        'z-index: 0',
        'pointer-events: none',
        'transition: opacity 0.3s ease-out',
    ].join(';');
    whenParentReady(
        () => document.body,
        (body) => body.prepend(container)
    );
    try {
        const width = 32;
        const height = 32;
        const pixels = decode(blurHashStr, width, height);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.style.cssText = 'width:100%;height:100%;';
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const imageData = new ImageData(new Uint8ClampedArray(pixels), width, height);
            ctx.putImageData(imageData, 0, 0);
            container.appendChild(canvas);
        }
    } catch {
        /* invalid blurHash */
    }
}

function removeBlurHash() {
    const el = document.getElementById(THEMEPACK_BLURHASH_NODE_ID);
    if (!el) return;
    el.removeAttribute('id');
    el.style.opacity = '0';
    el.addEventListener('transitionend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
}

function destroyIframe() {
    iframeGeneration++;
    document
        .querySelectorAll(`iframe#${THEMEPACK_IFRAME_NODE_ID}`)
        .forEach((node) => node.remove());
}

function encodeRelativePath(rawPath: string): string {
    return rawPath
        .split('/')
        .filter((part) => part && part !== '.')
        .map((part) => encodeURIComponent(part))
        .join('/');
}

function assetUrlFromBase(assetBase: string, rawPath: string): string | null {
    const relative = rawPath.startsWith('@/') ? rawPath.slice(2) : rawPath;
    if (relative.includes('..')) return null;
    return `${assetBase}/${encodeRelativePath(relative)}`;
}

function replaceAssetAliases(rawText: string, assetBase: string): string {
    const pattern =
        /(?:url\(\s*['"]?)(@\/[^)'"\s]*)(?:['"]?\s*\))|(?:(?:src|href)\s*=\s*['"])(@\/[^'"]*)['"]/gi;
    const importPattern = /@import\s+['"](@\/[^'"]*)['"];?/gi;
    const replaceMatch = (match: string, ...groups: (string | undefined)[]) => {
        const rawPath = groups.find((group) => group !== undefined) ?? '';
        const url = rawPath ? assetUrlFromBase(assetBase, rawPath) : null;
        return url ? match.replace(rawPath, url) : match;
    };
    return rawText.replace(pattern, replaceMatch).replace(importPattern, replaceMatch);
}

async function applyIframe(themePack: any): Promise<void> {
    destroyIframe();
    const generation = iframeGeneration;
    const app = themePack?.iframe?.app;
    if (!app) return;

    const iframe = document.createElement('iframe');
    iframe.id = THEMEPACK_IFRAME_NODE_ID;
    iframe.setAttribute('scrolling', 'no');
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('allow', 'autoplay; fullscreen');
    iframe.style.cssText = [
        'position: fixed',
        'top: 0',
        'left: 0',
        'width: 100%',
        'height: 100%',
        'border: none',
        'z-index: 0',
        'pointer-events: none',
        'opacity: 0',
        'transition: opacity 0.3s ease-in',
    ].join(';');

    iframe.onload = () => {
        iframe.style.opacity = '1';
        removeBlurHash();
    };

    if (/^https?:\/\//i.test(app)) {
        iframe.src = app;
    } else {
        const assetBase = themePack?.assetBase;
        if (!assetBase) return;
        const url = assetUrlFromBase(assetBase, app);
        if (!url) return;
        let html: string;
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            html = await response.text();
        } catch (error) {
            console.warn('[themepack] failed to load iframe html', error);
            if (generation === iframeGeneration) removeBlurHash();
            return;
        }
        if (generation !== iframeGeneration) return;
        let transformed = replaceAssetAliases(html, assetBase);
        if (!/<base\b/i.test(transformed)) {
            const baseTag = `<base href="${assetBase}/">`;
            transformed = /<head[^>]*>/i.test(transformed)
                ? transformed.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`)
                : `${baseTag}${transformed}`;
        }
        iframe.srcdoc = transformed;
    }

    await new Promise<void>((resolve) => {
        whenParentReady(
            () => document.body,
            (body) => {
                body.prepend(iframe);
                resolve();
            }
        );
    });
}

function readCache(): { path: string; hash: string; css: string; blurHash: string | null; hasIframe: boolean } | null {
    try {
        const raw = localStorage.getItem(THEMEPACK_STORAGE_KEY);
        if (!raw) return null;
        const value = JSON.parse(raw);
        return {
            path: String(value.path || ''),
            hash: String(value.hash || ''),
            css: String(value.css || ''),
            blurHash: value.blurHash ? String(value.blurHash) : null,
            hasIframe: !!value.hasIframe,
        };
    } catch {
        return null;
    }
}

function writeCache(themePack: any, css: string): boolean {
    try {
        localStorage.setItem(
            THEMEPACK_STORAGE_KEY,
            JSON.stringify({
                path: themePack.path,
                hash: themePack.hash,
                css,
                blurHash: themePack.iframe?.app ? (themePack.blurHash ?? null) : null,
                hasIframe: !!themePack.iframe?.app,
            })
        );
        return true;
    } catch {
        return false;
    }
}

function clearCache() {
    try {
        localStorage.removeItem(THEMEPACK_STORAGE_KEY);
    } catch {
        /* ignore */
    }
}

function broadcastThemeSwitched() {
    try {
        themeChannel.postMessage({ type: 'theme-switched', timestamp: Date.now() });
    } catch {
        /* ignore */
    }
}

// Synchronous first-paint injection from cache.
const cached = readCache();
if (cached && (cached.css || cached.hasIframe)) {
    injectCss(cached.css, cached.hasIframe);
}
if (cached && cached.hasIframe && cached.blurHash) {
    renderBlurHash(cached.blurHash);
}

async function loadAllThemePacks(): Promise<any[]> {
    const packs = await themeApi('/api/themes');
    return Array.isArray(packs) ? packs : [];
}

async function initCurrentTheme(): Promise<any | null> {
    const cache = readCache();
    if (!cache) {
        removeCss();
        destroyIframe();
        removeBlurHash();
        return null;
    }
    let packs: any[];
    try {
        packs = await loadAllThemePacks();
    } catch {
        packs = [];
    }
    const themePack = packs.find((pack) => pack.path === cache.path);
    if (!themePack) {
        removeCss();
        destroyIframe();
        removeBlurHash();
        clearCache();
        return null;
    }

    let css = cache.css;
    try {
        const result = await themeApi(`/api/themes/css?path=${encodeURIComponent(themePack.path)}`);
        css = String(result?.css ?? '');
    } catch {
        css = cache.css;
    }

    // Always (re)apply after the renderer boot, even when the cache is fresh:
    // the webpack runtime injects the base :root variables after preload runs.
    injectCss(css, !!themePack.iframe?.app);
    if (themePack.hash !== cache.hash || css !== cache.css) {
        if (writeCache(themePack, css)) {
            broadcastThemeSwitched();
        }
    }

    if (themePack.iframe?.app) {
        if (themePack.hash !== cache.hash) {
            removeBlurHash();
            if (themePack.blurHash) renderBlurHash(themePack.blurHash);
        }
        await applyIframe(themePack);
    } else {
        destroyIframe();
        removeBlurHash();
    }
    return themePack;
}

async function selectTheme(themePack: any | null): Promise<void> {
    const generation = ++selectionGeneration;
    destroyIframe();
    removeBlurHash();

    if (!themePack) {
        removeCss();
        clearCache();
        broadcastThemeSwitched();
        return;
    }
    if (!themePack.path) {
        throw new Error('Invalid theme pack path');
    }

    let css = '';
    try {
        const result = await themeApi(`/api/themes/css?path=${encodeURIComponent(themePack.path)}`);
        css = String(result?.css ?? '');
    } catch {
        const cache = readCache();
        if (cache && cache.path === themePack.path) {
            css = cache.css;
        } else {
            throw new Error('Unable to load theme CSS');
        }
    }
    if (generation !== selectionGeneration) return;

    injectCss(css, !!themePack.iframe?.app);
    writeCache(themePack, css);
    broadcastThemeSwitched();

    if (themePack.iframe?.app) {
        if (themePack.blurHash) renderBlurHash(themePack.blurHash);
        await applyIframe(themePack);
    }
}

async function installThemePack(filePath: string): Promise<any | null> {
    return themeApi('/api/themes/install', { path: filePath });
}

async function installRemoteThemePack(remoteUrl: string): Promise<any | null> {
    return themeApi('/api/themes/install-remote', { url: remoteUrl });
}

async function uninstallThemePack(themePack: any): Promise<void> {
    await themeApi('/api/themes/uninstall', { path: themePack?.path });
}

async function findLegacyThemes(themePackPaths: string[]): Promise<string[]> {
    return themeApi('/api/themes/legacy', { paths: themePackPaths });
}

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, {
    initCurrentTheme,
    selectTheme,
    loadAllThemePacks,
    installThemePack,
    installRemoteThemePack,
    uninstallThemePack,
    findLegacyThemes,
});
