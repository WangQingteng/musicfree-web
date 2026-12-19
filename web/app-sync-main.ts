/**
 * appSync main-window bridge.
 *
 * Electron's implementation used MessagePorts from the main process for each
 * auxiliary window. All windows here are same-origin browser windows, so a
 * BroadcastChannel replaces the port topology while keeping the renderer API
 * and the subscribe/filter semantics intact.
 */
import { contextBridge } from 'electron';
import {
    CONTEXT_BRIDGE_KEY,
} from '@infra/appSync/common/constant';

const channel = new BroadcastChannel('musicfree-app-sync');

const subscriptions = new Map<string, string[]>();
const commandHandlers = new Map<string, Set<(data: unknown, from: string) => void>>();
const subscribeHandlers = new Set<(windowType: string) => void>();

function filterState(keys: string[], state: Record<string, any>) {
    const filtered: Record<string, any> = {};
    let count = 0;
    for (const key of keys) {
        if (key in state) {
            filtered[key] = state[key];
            count++;
        }
    }
    return count > 0 ? filtered : null;
}

function dispatchCommand(command: string, data: unknown, from: string) {
    const set = commandHandlers.get(command);
    if (!set) return;
    for (const handler of [...set]) {
        try {
            handler(data, from);
        } catch (error) {
            console.error('[appSync] command handler failed', command, error);
        }
    }
}

channel.onmessage = (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;

    if (message.type === 'subscribe' && message.windowType && Array.isArray(message.keys)) {
        subscriptions.set(message.windowType, message.keys);
        for (const handler of [...subscribeHandlers]) {
            try {
                handler(message.windowType);
            } catch (error) {
                console.error('[appSync] subscribe handler failed', error);
            }
        }
        return;
    }

    if (message.type === 'command' && typeof message.command === 'string') {
        dispatchCommand(message.command, message.data, message.source || 'auxiliary');
        return;
    }
};

function syncAppState(state: Record<string, any>) {
    for (const [windowType, keys] of subscriptions) {
        const filtered = filterState(keys, state);
        if (!filtered) continue;
        channel.postMessage({
            type: 'state',
            target: windowType,
            payload: filtered,
            source: 'main',
        });
    }
}

function syncAppStateTo(windowType: string, state: Record<string, any>) {
    const keys = subscriptions.get(windowType);
    if (!keys?.length) return;
    const filtered = filterState(keys, state);
    if (!filtered) return;
    channel.postMessage({
        type: 'state',
        target: windowType,
        payload: filtered,
        source: 'main',
    });
}

function onCommand(command: string, cb: (data: unknown, from: string) => void) {
    if (!commandHandlers.has(command)) commandHandlers.set(command, new Set());
    commandHandlers.get(command)!.add(cb);
    return () => {
        commandHandlers.get(command)?.delete(cb);
    };
}

function sendCommand(command: string, data?: unknown) {
    dispatchCommand(command, data, 'main');
}

function onSubscribe(cb: (windowType: string) => void) {
    subscribeHandlers.add(cb);
    // Auxiliary windows may have subscribed before the renderer registered this
    // callback (e.g. a lyric window opened while the main app was still
    // booting). Replay current subscriptions so their initial state is sent.
    for (const windowType of subscriptions.keys()) {
        try {
            cb(windowType);
        } catch (error) {
            console.error('[appSync] late subscribe replay failed', error);
        }
    }
    return () => {
        subscribeHandlers.delete(cb);
    };
}

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, {
    syncAppState,
    syncAppStateTo,
    onCommand,
    sendCommand,
    onSubscribe,
});

// Let auxiliary windows that survived a reload of the main window resubscribe.
channel.postMessage({ type: 'main-ready' });
