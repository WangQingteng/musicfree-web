/**
 * appSync auxiliary-window bridge (lyric / minimode).
 */
import { contextBridge } from 'electron';
import { CONTEXT_BRIDGE_KEY_AUXILIARY } from '@infra/appSync/common/constant';

const webInfo: any = (window as any).__MF_WEB__ || {};
const windowType: string = webInfo.windowType || 'aux';
const channel = new BroadcastChannel('musicfree-app-sync');

let appState: Record<string, any> = {};
let subscribedKeys: string[] = [];
const stateListeners = new Set<
    (state: Record<string, any>, changed: Record<string, any>) => void
>();

function sendSubscribe() {
    if (!subscribedKeys.length) return;
    channel.postMessage({
        type: 'subscribe',
        windowType,
        keys: subscribedKeys,
        timestamp: Date.now(),
    });
}

channel.onmessage = (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;

    if (message.type === 'state' && message.target === windowType) {
        const payload =
            message.payload && typeof message.payload === 'object' ? message.payload : {};
        appState = { ...appState, ...payload };
        for (const listener of [...stateListeners]) {
            try {
                listener(appState, payload);
            } catch (error) {
                console.error('[appSync aux] state listener failed', error);
            }
        }
        return;
    }

    if (message.type === 'main-ready') {
        // A newly loaded/reloaded main window does not know about us yet.
        sendSubscribe();
    }
};

function sendCommand(command: string, data?: unknown) {
    channel.postMessage({
        type: 'command',
        command,
        data,
        source: windowType,
        timestamp: Date.now(),
    });
}

function subscribeAppState(keys: string[]) {
    subscribedKeys = Array.isArray(keys) ? keys : [];
    sendSubscribe();
}

function getAppState() {
    return appState;
}

function onStateChange(
    cb: (state: Record<string, any>, changed: Record<string, any>) => void
) {
    stateListeners.add(cb);
    return () => {
        stateListeners.delete(cb);
    };
}

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY_AUXILIARY, {
    sendCommand,
    subscribeAppState,
    getAppState,
    onStateChange,
});
