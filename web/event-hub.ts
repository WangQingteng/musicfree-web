/**
 * Server-sent-events hub. It replaces Electron's BrowserWindow.webContents
 * event delivery and lets any number of browser windows be the renderer.
 */
import type http from 'http';

interface IClient {
    res: http.ServerResponse;
    windowType: string;
    heartbeat: NodeJS.Timeout;
}

interface IHistoryEvent {
    id: number;
    target: string;
    channel: string;
    args: any[];
}

const HISTORY_LIMIT = 500;

export class EventHub {
    private clients = new Set<IClient>();
    private history: IHistoryEvent[] = [];
    private nextId = 1;

    addClient(req: http.IncomingMessage, res: http.ServerResponse, windowType: string) {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        });
        res.write('retry: 2500\n\n');

        const client: IClient = {
            res,
            windowType,
            heartbeat: setInterval(() => {
                try {
                    res.write(': heartbeat\n\n');
                } catch {
                    /* closed */
                }
            }, 15000),
        };
        this.clients.add(client);

        const lastEventId = Number(req.headers['last-event-id'] || 0);
        if (Number.isFinite(lastEventId) && lastEventId > 0) {
            this.history
                .filter(
                    (event) =>
                        event.id > lastEventId &&
                        (event.target === windowType || event.target === '*')
                )
                .forEach((event) => this.writeEvent(client, event.id, event.channel, event.args));
        }

        req.on('close', () => {
            clearInterval(client.heartbeat);
            this.clients.delete(client);
        });
    }

    broadcast(channel: string, args: any[]) {
        this.emit('*', channel, args);
    }

    sendTo(windowType: string, channel: string, args: any[]) {
        this.emit(windowType, channel, args);
    }

    private emit(target: string, channel: string, args: any[]) {
        const id = this.nextId++;
        const entry: IHistoryEvent = { id, target, channel, args };
        this.history.push(entry);
        if (this.history.length > HISTORY_LIMIT) {
            this.history.shift();
        }
        this.clients.forEach((client) => {
            if (target === '*' || client.windowType === target) {
                this.writeEvent(client, id, channel, args);
            }
        });
    }

    private writeEvent(client: IClient, id: number, channel: string, args: any[]) {
        try {
            const data = JSON.stringify({ channel, args });
            client.res.write(`id: ${id}\ndata: ${data}\n\n`);
        } catch (error) {
            console.error('[EventHub] failed to serialize event', channel, error);
        }
    }
}
