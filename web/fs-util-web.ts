/**
 * fsUtil browser bridge.
 *
 * The original preload used Node's fs directly. Here the operations are
 * forwarded to the host backend. `addFileScheme` intentionally returns an
 * authenticated same-origin URL instead of file:// so media elements can play
 * host files while the backend stays on the host machine.
 */
import { contextBridge, webUtils } from 'electron';
import { CONTEXT_BRIDGE_KEY } from '@infra/fsUtil/common/constant';

const webInfo: any = (window as any).__MF_WEB__ || {};
const token: string = webInfo.token || '';

async function api(path: string, body?: any): Promise<any> {
    const response = await fetch(path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-mf-token': token,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data?.error || response.statusText || 'File operation failed');
    }
    return data;
}

async function writeFile(
    filePath: string,
    data: string | Uint8Array | ArrayBuffer,
    options?: { encoding?: string; flag?: string }
): Promise<void> {
    let payload: any = { path: filePath, encoding: options?.encoding || 'utf8' };
    if (typeof data === 'string') {
        payload.data = data;
    } else {
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 1) {
            binary += String.fromCharCode(bytes[i]);
        }
        payload.dataBase64 = btoa(binary);
    }
    await api('/api/fs/write', payload);
}

async function readFile(filePath: string, encoding?: string): Promise<string | Uint8Array> {
    const data = await api('/api/fs/read', { path: filePath, encoding });
    if (encoding) return data.data as string;
    const binary = atob(data.dataBase64 || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

async function isFile(filePath: string): Promise<boolean> {
    try {
        const data = await api('/api/fs/stat', { path: filePath });
        return !!data.isFile;
    } catch {
        return false;
    }
}

async function isFolder(filePath: string): Promise<boolean> {
    try {
        const data = await api('/api/fs/stat', { path: filePath });
        return !!data.isDirectory;
    } catch {
        return false;
    }
}

async function rimraf(filePath: string): Promise<void> {
    await api('/api/fs/remove', { path: filePath });
}

function addFileScheme(filePath: string): string {
    const params = new URLSearchParams();
    params.set('path', filePath);
    params.set('token', token);
    return `${window.location.origin}/api/local-file?${params.toString()}`;
}

function fileUrlToPath(fileUrl: string): string {
    if (!fileUrl.startsWith('file:')) {
        throw new TypeError(`Expected a file: URL, got ${fileUrl}`);
    }
    const url = new URL(fileUrl);
    let value = decodeURIComponent(url.pathname);
    if (url.hostname && url.hostname !== 'localhost') {
        value = `//${url.hostname}${value}`;
    }
    return value;
}

function getPathForFile(file: File): string {
    try {
        return webUtils.getPathForFile(file) || '';
    } catch {
        return '';
    }
}

function normalizePath(filePath: string): string {
    if (!filePath) return '.';
    const input = String(filePath).replace(/\\/g, '/');
    const isAbsolute = input.startsWith('/');
    const hadTrailingSlash = input.length > 1 && input.endsWith('/');
    const parts = input.split('/');
    const out: string[] = [];
    for (const part of parts) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (out.length && out[out.length - 1] !== '..') out.pop();
            else if (!isAbsolute) out.push('..');
        } else {
            out.push(part);
        }
    }
    let result = `${isAbsolute ? '/' : ''}${out.join('/')}`;
    if (!result) result = isAbsolute ? '/' : '.';
    if (hadTrailingSlash && result !== '/') result += '/';
    return result;
}

const mod = {
    writeFile,
    readFile,
    isFile,
    isFolder,
    rimraf,
    addFileScheme,
    fileUrlToPath,
    getPathForFile,
    normalizePath,
    pathSep: '/',
};

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod);
