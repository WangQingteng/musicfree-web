/**
 * Authenticated GET proxy for audio streams and other renderer fetches that
 * would otherwise be subject to CORS in a normal browser. The original desktop
 * app ran its renderer with webSecurity disabled and used a localhost proxy for
 * requests carrying plugin-provided headers. This is the same idea, exposed on
 * the web backend origin so a remote browser can use it too.
 */
import http from 'http';
import https from 'https';
import crypto from 'crypto';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { IncomingHttpHeaders, OutgoingHttpHeaders, RequestOptions } from 'http';
import type { Socket } from 'net';
import { URL } from 'url';
import { runtime } from './runtime';

const HOP_BY_HOP_HEADERS = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
]);

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;
const CROSS_ORIGIN_ALLOWED_HEADERS = new Set([
    'user-agent',
    'referer',
    'range',
    'if-range',
    'accept',
    'accept-encoding',
    'accept-language',
]);

const IGNORED_BROWSER_HEADERS = new Set([
    ...HOP_BY_HOP_HEADERS,
    'host',
    'content-length',
    'cookie',
    'referer',
    'origin',
]);

let httpAgent: http.Agent | undefined;
let httpsAgent: https.Agent | undefined;

export function setProxyAgents(proxyUrl: string | null) {
    if (!proxyUrl) {
        httpAgent = undefined;
        httpsAgent = undefined;
        return;
    }
    httpAgent = new HttpProxyAgent(proxyUrl) as unknown as http.Agent;
    httpsAgent = new HttpsProxyAgent(proxyUrl) as unknown as https.Agent;
    console.log('[proxy] upstream proxy enabled');
}

function sanitizeHeaders(raw: unknown): Record<string, string> {
    const result: Record<string, string> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
    for (const [key, value] of Object.entries(raw)) {
        const name = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(name)) continue;
        if (name === 'host' || name === 'content-length' || name === 'cookie' || name === 'authorization') {
            // authorization/cookie are allowed only when explicitly supplied via query headers,
            // handled by the caller below, not by this sanitizer.
            if (name === 'cookie' || name === 'authorization') {
                result[name] = typeof value === 'string' ? value : String(value);
            }
            continue;
        }
        if (typeof value === 'string') {
            result[name] = value;
        } else if (typeof value === 'number' || typeof value === 'boolean') {
            result[name] = String(value);
        }
    }
    return result;
}

function stripHopByHop(headers: IncomingHttpHeaders | OutgoingHttpHeaders): Record<string, any> {
    const result: Record<string, any> = {};
    for (const [key, value] of Object.entries(headers)) {
        if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
            result[key] = value;
        }
    }
    return result;
}

function crossOriginHeaders(headers: Record<string, string>) {
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
        const name = key.toLowerCase();
        if (!CROSS_ORIGIN_ALLOWED_HEADERS.has(name)) continue;
        if (name === 'referer') {
            try {
                const { origin } = new URL(value);
                if (origin !== 'null') result[key] = `${origin}/`;
            } catch {
                /* drop invalid referer */
            }
            continue;
        }
        result[key] = value;
    }
    return result;
}

function isForwardableUrl(url: URL): boolean {
    return url.protocol === 'http:' || url.protocol === 'https:';
}

function tokenMatches(token: string | null): boolean {
    if (!token) return false;
    const a = Buffer.from(token);
    const b = Buffer.from(runtime.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function respondText(res: http.ServerResponse, status: number, message: string) {
    if (res.headersSent) {
        res.end();
        return;
    }
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(message);
}

/**
 * Many media CDNs label DASH/audio segments as application/octet-stream.
 * Browsers can still sniff the container, but a correct audio/* MIME type makes
 * <audio> and HLS loading more reliable. Only upgrade generic binary types; do
 * not overwrite a specific upstream content type.
 */
function maybeFixMediaContentType(
    headers: Record<string, any>,
    targetUrl: URL
): void {
    const current = String(headers['content-type'] || '').toLowerCase();
    if (current && !current.includes('octet-stream') && !current.includes('binary/octet')) {
        return;
    }
    const pathname = targetUrl.pathname.toLowerCase();
    const type = pathname.endsWith('.m4s') || pathname.endsWith('.m4a') || pathname.endsWith('.m4b')
        ? 'audio/mp4'
        : pathname.endsWith('.aac')
          ? 'audio/aac'
          : pathname.endsWith('.mp3')
            ? 'audio/mpeg'
            : pathname.endsWith('.flac')
              ? 'audio/flac'
              : pathname.endsWith('.ogg') || pathname.endsWith('.opus') || pathname.endsWith('.oga')
                ? 'audio/ogg'
                : pathname.endsWith('.wav')
                  ? 'audio/wav'
                  : pathname.endsWith('.webm')
                    ? 'audio/webm'
                    : null;
    if (type) headers['content-type'] = type;
}

function forwardRequest(
    clientReq: http.IncomingMessage,
    clientRes: http.ServerResponse,
    targetUrl: URL,
    headers: Record<string, string>,
    method: string,
    redirectCount = 0
) {
    const requestHeaders: OutgoingHttpHeaders = stripHopByHop(headers || {});
    delete requestHeaders['content-length'];
    // The browser-facing Host header must never leak to the upstream host.
    requestHeaders.host = targetUrl.host;
    // We do not forward cookies from the browser anyway; plugin-provided values are
    // included via query `headers`.
    const isHttps = targetUrl.protocol === 'https:';
    const options: RequestOptions = {
        method,
        headers: requestHeaders,
        agent: isHttps ? httpsAgent : httpAgent,
    };

    let handedOff = false;
    const transport = isHttps ? https : http;
    const req = transport.request(targetUrl, options, (targetRes) => {
        const location = targetRes.headers.location;
        if (location && REDIRECT_STATUS_CODES.has(targetRes.statusCode || 0)) {
            handedOff = true;
            try {
                req.destroy();
            } catch {
                /* ignore */
            }
            if (clientRes.destroyed) return;
            if (redirectCount >= MAX_REDIRECTS) {
                respondText(clientRes, 502, 'Bad Gateway: Too Many Redirects');
                return;
            }
            let nextUrl: URL;
            try {
                nextUrl = new URL(location, targetUrl);
            } catch {
                respondText(clientRes, 502, 'Bad Gateway: Invalid Redirect');
                return;
            }
            if (!isForwardableUrl(nextUrl)) {
                respondText(clientRes, 502, 'Bad Gateway: Unsupported Redirect Protocol');
                return;
            }
            const nextHeaders =
                nextUrl.origin === targetUrl.origin ? headers : crossOriginHeaders(headers);
            forwardRequest(clientReq, clientRes, nextUrl, nextHeaders, method, redirectCount + 1);
            return;
        }

        const responseHeaders = stripHopByHop(targetRes.headers);
        maybeFixMediaContentType(responseHeaders, targetUrl);
        // Do not pass upstream CORS headers; requests are made same-origin by the browser.
        for (const key of Object.keys(responseHeaders)) {
            if (key.toLowerCase().startsWith('access-control-')) {
                delete responseHeaders[key];
            }
        }
        try {
            clientRes.writeHead(targetRes.statusCode || 502, responseHeaders);
        } catch (error) {
            clientRes.writeHead(502, { 'Content-Type': 'text/plain' });
            clientRes.end('Bad Gateway');
            return;
        }
        targetRes.on('error', () => clientRes.end());
        targetRes.pipe(clientRes);
    });

    req.on('error', (error) => {
        if (handedOff) return;
        console.error('[proxy] upstream error', error instanceof Error ? error.message : error);
        respondText(clientRes, 502, 'Bad Gateway');
    });

    clientReq.on('close', () => {
        if (!handedOff) {
            try {
                req.destroy();
            } catch {
                /* ignore */
            }
        }
    });

    req.end();
}

export function handleProxyRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    requestUrl: URL
) {
    const params = requestUrl.searchParams;
    if (!tokenMatches(params.get('token'))) {
        return respondText(res, 403, 'Forbidden');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        return respondText(res, 405, 'Only GET and HEAD requests are allowed');
    }
    const target = params.get('url');
    if (!target) {
        return respondText(res, 400, 'Bad Request: Missing URL');
    }
    let targetUrl: URL;
    try {
        targetUrl = new URL(target);
    } catch {
        return respondText(res, 400, 'Bad Request: Invalid URL');
    }
    if (!isForwardableUrl(targetUrl)) {
        return respondText(res, 400, 'Bad Request: Unsupported Protocol');
    }

    let suppliedHeaders: Record<string, string> = {};
    try {
        suppliedHeaders = sanitizeHeaders(JSON.parse(params.get('headers') || '{}'));
    } catch {
        suppliedHeaders = {};
    }

    const browserHeaders: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
        if (IGNORED_BROWSER_HEADERS.has(name)) continue;
        if (name.startsWith('sec-')) continue;
        if (typeof value === 'string') {
            browserHeaders[name] = value;
        } else if (Array.isArray(value)) {
            browserHeaders[name] = value.join(', ');
        }
    }
    const mergedHeaders = { ...browserHeaders, ...suppliedHeaders };
    forwardRequest(req, res, targetUrl, mergedHeaders, req.method === 'HEAD' ? 'HEAD' : 'GET');
}
