/**
 * Browser-server replacement for the Electron API used by MusicFree's main
 * process modules. Only the handful of APIs imported by the backend services
 * that we run on the host are implemented.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

type Listener = (...args: any[]) => any;

const invokeHandlers = new Map<string, Listener>();
const eventHandlers = new Map<string, Listener[]>();

function getUserId(): string {
    return (
        process.env.MF_USER_DATA ||
        (globalThis as any).globalContext?.appPath?.userData ||
        path.join(os.homedir(), '.config', 'MusicFree')
    );
}

export const ipcMain = {
    handle(channel: string, listener: Listener) {
        invokeHandlers.set(channel, listener);
    },
    removeHandler(channel: string) {
        invokeHandlers.delete(channel);
    },
    on(channel: string, listener: Listener) {
        const list = eventHandlers.get(channel) || [];
        list.push(listener);
        eventHandlers.set(channel, list);
        return ipcMain;
    },
    addListener(channel: string, listener: Listener) {
        return ipcMain.on(channel, listener);
    },
    once(channel: string, listener: Listener) {
        const wrapped: Listener = (...args) => {
            ipcMain.removeListener(channel, wrapped);
            return listener(...args);
        };
        return ipcMain.on(channel, wrapped);
    },
    removeListener(channel: string, listener: Listener) {
        const list = eventHandlers.get(channel);
        if (!list) return ipcMain;
        eventHandlers.set(
            channel,
            list.filter((item) => item !== listener)
        );
        return ipcMain;
    },
    off(channel: string, listener: Listener) {
        return ipcMain.removeListener(channel, listener);
    },
    removeAllListeners(channel?: string) {
        if (channel) {
            eventHandlers.delete(channel);
        } else {
            eventHandlers.clear();
        }
        return ipcMain;
    },
    /** Internal bridge helpers, not part of Electron's API. */
    __invoke(channel: string, args: any[]): Promise<any> {
        const handler = invokeHandlers.get(channel);
        if (!handler) {
            return Promise.reject(new Error(`No IPC handler registered for ${channel}`));
        }
        const event = {
            sender: { send: () => {}, id: 1 },
            reply: () => {},
        };
        return Promise.resolve().then(() => handler(event, ...args));
    },
    __emit(channel: string, args: any[]): boolean {
        const list = eventHandlers.get(channel);
        if (!list || list.length === 0) return false;
        const event = {
            sender: { send: () => {}, id: 1 },
            returnValue: undefined,
        };
        for (const listener of list.slice()) {
            try {
                listener(event, ...args);
            } catch (error) {
                console.error(`[ipcMain] listener for ${channel} failed`, error);
            }
        }
        return true;
    },
    __invokeHandler(channel: string) {
        return invokeHandlers.get(channel);
    },
    __eventHandlers(channel: string) {
        return eventHandlers.get(channel) || [];
    },
};

const noop = () => {};

export const app = {
    getPath(name: string) {
        const userId = getUserId();
        switch (name) {
            case 'userData':
                return userId;
            case 'appData':
                return path.dirname(userId);
            case 'temp':
                return path.join(userId, 'temp');
            case 'downloads':
                return process.env.MF_DOWNLOAD_DIR || path.join(userId, 'downloads');
            case 'music':
                return process.env.MF_MUSIC_DIR || path.join(userId, 'music');
            case 'home':
                return os.homedir();
            case 'exe':
                return process.execPath;
            case 'appPath':
                return process.cwd();
            default:
                return path.join(userId, name);
        }
    },
    getLocale() {
        return process.env.MF_LOCALE || 'zh-CN';
    },
    getVersion() {
        return process.env.MF_APP_VERSION || '1.0.1';
    },
    getName() {
        return 'MusicFree';
    },
    getAppPath() {
        return process.cwd();
    },
    isPackaged: true,
    on: noop,
    once: noop,
    off: noop,
    removeListener: noop,
    whenReady: () => Promise.resolve(),
    quit: noop,
    exit: noop,
    requestSingleInstanceLock: () => true,
    getSystemVersion: () => '0',
};

export const shell = {
    async trashItem(targetPath: string) {
        await fs.promises.rm(targetPath, { recursive: true, force: true });
    },
    async openExternal(url: string) {
        // no-op in the headless server; browser clients handle this locally
        console.log('[shell.openExternal]', url);
    },
    async openPath(targetPath: string) {
        console.log('[shell.openPath]', targetPath);
        return '';
    },
    async showItemInFolder(targetPath: string) {
        console.log('[shell.showItemInFolder]', targetPath);
        return true;
    },
};

export const dialog = {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
    showMessageBox: async () => ({ response: 0 }),
};

export class BrowserWindow {
    static fromWebContents() {
        return null;
    }
    static getAllWindows() {
        return [];
    }
    static getFocusedWindow() {
        return null;
    }
}

export const screen = {
    getPrimaryDisplay: () => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
        workAreaSize: { width: 1920, height: 1080 },
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    }),
    getDisplayNearestPoint: () => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    }),
};

export const nativeImage = {
    createFromPath: () => ({ isEmpty: () => true }),
};

export const Menu = {
    buildFromTemplate: () => ({ popup: noop }),
};

export const Tray = class Tray {
    setToolTip() {}
    setContextMenu() {}
    on() {}
    destroy() {}
};

export const globalShortcut = {
    register: () => true,
    unregister: noop,
    unregisterAll: noop,
    isRegistered: () => false,
};

export const utilityProcess = {
    fork: () => {
        throw new Error('utilityProcess is not available in the web backend');
    },
};

export const contextBridge = {
    exposeInMainWorld: (key: string, api: any) => {
        (globalThis as any)[key] = api;
    },
};

export const ipcRenderer = {
    invoke: async () => {
        throw new Error('ipcRenderer is not available in the web backend');
    },
    send: noop,
    sendSync: () => undefined,
    on: noop,
    once: noop,
    removeListener: noop,
    removeAllListeners: noop,
};

export const webUtils = {
    getPathForFile: () => '',
};

export const session = {
    defaultSession: {
        setProxy: async () => {},
        webRequest: {
            onBeforeSendHeaders: () => {},
        },
        clearCache: async () => {},
    },
};

export default {
    ipcMain,
    app,
    shell,
    dialog,
    BrowserWindow,
    screen,
    nativeImage,
    Menu,
    Tray,
    globalShortcut,
    utilityProcess,
    contextBridge,
    ipcRenderer,
    webUtils,
    session,
};
