/**
 * pluginManager browser bridge. Same surface as the original preload, minus the
 * synchronous Node fs cache read (getCachedPlugins returns null and the renderer
 * loads the list asynchronously).
 */
import { contextBridge, ipcRenderer } from 'electron';
import {
    IPC_CALL_PLUGIN_METHOD,
    IPC_INSTALL_PLUGIN,
    IPC_UNINSTALL_PLUGIN,
    IPC_UPDATE_PLUGIN,
    IPC_UPDATE_ALL_PLUGINS,
    IPC_UNINSTALL_ALL_PLUGINS,
    IPC_GET_ALL_PLUGINS,
    IPC_SET_PLUGIN_META,
    IPC_BATCH_SET_PLUGIN_META,
    IPC_GET_ALL_PLUGIN_META,
    IPC_PLUGIN_LIST_CHANGED,
    IPC_GET_LYRIC,
    IPC_GET_MEDIA_SOURCE,
    CONTEXT_BRIDGE_KEY,
} from '@infra/pluginManager/common/constant';

async function callPluginMethod(params: any): Promise<any> {
    return ipcRenderer.invoke(IPC_CALL_PLUGIN_METHOD, params);
}

async function installPlugin(urlOrPath: string) {
    return ipcRenderer.invoke(IPC_INSTALL_PLUGIN, urlOrPath);
}

async function uninstallPlugin(hash: string) {
    return ipcRenderer.invoke(IPC_UNINSTALL_PLUGIN, hash);
}

async function updatePlugin(hash: string) {
    return ipcRenderer.invoke(IPC_UPDATE_PLUGIN, hash);
}

async function updateAllPlugins() {
    return ipcRenderer.invoke(IPC_UPDATE_ALL_PLUGINS);
}

async function uninstallAllPlugins() {
    return ipcRenderer.invoke(IPC_UNINSTALL_ALL_PLUGINS);
}

async function getAllPlugins() {
    return ipcRenderer.invoke(IPC_GET_ALL_PLUGINS);
}

async function setPluginMeta(hash: string, meta: any) {
    return ipcRenderer.invoke(IPC_SET_PLUGIN_META, hash, meta);
}

async function batchSetPluginMeta(updates: Array<{ hash: string; meta: any }>) {
    return ipcRenderer.invoke(IPC_BATCH_SET_PLUGIN_META, updates);
}

async function getAllPluginMeta() {
    return ipcRenderer.invoke(IPC_GET_ALL_PLUGIN_META);
}

function getCachedPlugins() {
    return null;
}

async function getLyric(musicItem: any) {
    return ipcRenderer.invoke(IPC_GET_LYRIC, { musicItem });
}

async function getMediaSource(params: any) {
    return ipcRenderer.invoke(IPC_GET_MEDIA_SOURCE, params);
}

const listChangedCallbacks = new Set<(plugins: any[], meta: any) => void>();

ipcRenderer.on(
    IPC_PLUGIN_LIST_CHANGED,
    (_event: unknown, plugins: any[], meta: any) => {
        for (const callback of listChangedCallbacks) {
            try {
                callback(plugins, meta);
            } catch (error) {
                console.error('[PluginManager bridge] callback error', error);
            }
        }
    }
);

function onPluginListChanged(callback: (plugins: any[], meta: any) => void) {
    listChangedCallbacks.add(callback);
    return () => {
        listChangedCallbacks.delete(callback);
    };
}

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, {
    callPluginMethod,
    installPlugin,
    uninstallPlugin,
    updatePlugin,
    updateAllPlugins,
    uninstallAllPlugins,
    getAllPlugins,
    setPluginMeta,
    batchSetPluginMeta,
    getAllPluginMeta,
    getCachedPlugins,
    getLyric,
    getMediaSource,
    onPluginListChanged,
});
