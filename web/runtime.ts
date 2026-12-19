/**
 * Shared runtime state for the web backend.
 *
 * The Electron main process uses app.getPath()/globalContext for paths; in the
 * browser backend we expose the same information through an injected object so
 * the renderer's web-preload shim can build matching URLs.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { AsyncLocalStorage } from 'async_hooks';

export interface IRequestContext {
    origin: string;
}

export const requestContext = new AsyncLocalStorage<IRequestContext>();

function resolveUserData(): string {
    const gc = (globalThis as any).globalContext;
    return (
        process.env.MF_USER_DATA ||
        gc?.appPath?.userData ||
        path.join(process.env.HOME || '/root', '.config', 'MusicFree')
    );
}

function loadOrCreateToken(userData: string): string {
    if (process.env.MF_TOKEN) {
        return process.env.MF_TOKEN;
    }
    const tokenPath = path.join(userData, '.web-token');
    try {
        const existing = fs.readFileSync(tokenPath, 'utf8').trim();
        if (existing) return existing;
    } catch {
        /* create below */
    }
    const token = crypto.randomBytes(24).toString('hex');
    try {
        fs.mkdirSync(userData, { recursive: true });
        fs.writeFileSync(tokenPath, token, { mode: 0o600 });
    } catch (error) {
        console.warn('[runtime] Unable to persist web token', error);
    }
    return token;
}

export const userDataPath = resolveUserData();

export const runtime = {
    port: Number(process.env.MF_PORT || 8097),
    token: loadOrCreateToken(userDataPath),
    userData: userDataPath,
    publicOrigin: process.env.MF_PUBLIC_ORIGIN || '',
};

export function getRequestOrigin(): string {
    return (
        requestContext.getStore()?.origin ||
        runtime.publicOrigin ||
        `http://127.0.0.1:${runtime.port}`
    );
}

export function buildLocalFileUrl(filePath: string): string {
    return `${getRequestOrigin()}/api/local-file?path=${encodeURIComponent(
        filePath
    )}&token=${encodeURIComponent(runtime.token)}`;
}

/**
 * The value exposed to renderer windows as globalContext. It intentionally
 * mirrors the Electron shape read by MusicFreeDesktop's renderer.
 */
export function buildRendererGlobalContext(): Record<string, any> {
    const gc = (globalThis as any).globalContext || {};
    return {
        appVersion: gc.appVersion || process.env.MF_APP_VERSION || '1.0.1',
        appPath: gc.appPath || {
            defaultDownloadPath: path.join(userDataPath, 'downloads'),
            temp: path.join(userDataPath, 'temp'),
            userData: userDataPath,
            res: process.env.MF_RES_DIR || path.join(userDataPath, 'res'),
        },
        platform: gc.platform || process.platform,
        isWin10OrAbove: Boolean(gc.isWin10OrAbove),
        web: true,
    };
}
