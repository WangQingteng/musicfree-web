/**
 * Browser-side hooks installed before the renderer bundle runs.
 *
 * 1. file:// media URLs are rewritten to the backend's local-file route.
 * 2. The localhost audio proxy URL produced by the original requestForwarder
 *    renderer is rewritten to our same-origin /api/proxy route.
 * 3. Cross-origin fetch/XHR GETs are routed through the backend proxy so that
 *    the renderer keeps working where Electron had webSecurity disabled.
 */
(function installMusicFreeWebHooks() {
    const info = (window as any).__MF_WEB__ || {};
    const token = info.token || '';

    // ── insecure-context API fallbacks ──
    //
    // The app is normally reached over plain HTTP on the LAN, where Chrome
    // hides a few secure-context-only APIs. The original renderer accesses
    // mediaDevices/mediaSession unconditionally during setup, and the context
    // menu uses clipboard.writeText. Provide small fallbacks so the desktop UI
    // can boot and the affected settings remain harmless.

    if (typeof (navigator as any).mediaDevices === 'undefined') {
        const mediaDevicesFallback = {
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() {
                return true;
            },
            enumerateDevices() {
                return Promise.resolve([
                    {
                        deviceId: 'default',
                        kind: 'audiooutput',
                        label: '系统默认',
                        groupId: 'default',
                    },
                ]);
            },
            getUserMedia() {
                return Promise.reject(new Error('getUserMedia is not available in this context'));
            },
        };
        try {
            Object.defineProperty(navigator, 'mediaDevices', {
                value: mediaDevicesFallback,
                configurable: true,
            });
        } catch {
            /* ignore */
        }
    }

    if (typeof (navigator as any).mediaSession === 'undefined') {
        const mediaSessionFallback = {
            metadata: null,
            playbackState: 'none',
            setActionHandler() {},
            setPositionState() {},
            setCameraActive() {},
            setMicrophoneActive() {},
        };
        try {
            Object.defineProperty(navigator, 'mediaSession', {
                value: mediaSessionFallback,
                configurable: true,
            });
        } catch {
            /* ignore */
        }
    }

    if (typeof (window as any).MediaMetadata === 'undefined') {
        (window as any).MediaMetadata = class MediaMetadataFallback {
            title = '';
            artist = '';
            album = '';
            artwork = [];
            constructor(init?: Record<string, any>) {
                if (init) Object.assign(this, init);
            }
        };
    }

    if (typeof (navigator as any).clipboard === 'undefined') {
        const clipboardFallback = {
            async writeText(text: string) {
                const textarea = document.createElement('textarea');
                textarea.value = String(text);
                textarea.setAttribute('readonly', '');
                textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
                document.body.appendChild(textarea);
                textarea.select();
                try {
                    document.execCommand('copy');
                } finally {
                    textarea.remove();
                }
            },
            async readText() {
                return '';
            },
        };
        try {
            Object.defineProperty(navigator, 'clipboard', {
                value: clipboardFallback,
                configurable: true,
            });
        } catch {
            /* ignore */
        }
    }

    if (
        typeof HTMLMediaElement !== 'undefined' &&
        typeof (HTMLMediaElement.prototype as any).setSinkId === 'undefined'
    ) {
        try {
            Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
                value() {
                    return Promise.resolve();
                },
                configurable: true,
                writable: true,
            });
        } catch {
            /* ignore */
        }
    }

    const nativeFetch = window.fetch.bind(window);
    const nativeXhrOpen = XMLHttpRequest.prototype.open;
    const nativeXhrSend = XMLHttpRequest.prototype.send;
    const nativeXhrSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
    const xhrPropNames = ['responseType', 'timeout', 'withCredentials'] as const;
    const xhrPropDescriptors: Record<string, PropertyDescriptor | undefined> = {};
    for (const name of xhrPropNames) {
        xhrPropDescriptors[name] = Object.getOwnPropertyDescriptor(
            XMLHttpRequest.prototype,
            name
        );
    }
    const nativeMediaSrc = Object.getOwnPropertyDescriptor(
        HTMLMediaElement.prototype,
        'src'
    );
    const nativeSourceSrc = Object.getOwnPropertyDescriptor(
        HTMLSourceElement.prototype,
        'src'
    );

    function buildProxyUrl(target: string, headers?: Record<string, string>): string {
        const params = new URLSearchParams();
        params.set('token', token);
        params.set('url', target);
        if (headers && Object.keys(headers).length) {
            params.set('headers', JSON.stringify(headers));
        }
        return `${window.location.origin}/api/proxy?${params.toString()}`;
    }

    function isLoopbackProxyUrl(value: string): URL | null {
        try {
            const url = new URL(value, window.location.href);
            if (
                (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
                url.pathname === '/' &&
                url.searchParams.get('url') &&
                url.searchParams.get('token')
            ) {
                return url;
            }
        } catch {
            /* ignore */
        }
        return null;
    }

    function rewriteLoopbackProxy(value: string): string | null {
        const url = isLoopbackProxyUrl(value);
        if (!url) return null;
        return `${window.location.origin}/api/proxy?${url.searchParams.toString()}`;
    }

    function localFileUrl(value: string): string | null {
        try {
            const url = new URL(value);
            if (url.protocol === 'file:') {
                let hostPath = decodeURIComponent(url.pathname);
                if (url.hostname && url.hostname !== 'localhost') {
                    hostPath = `//${url.hostname}${hostPath}`;
                }
                return `${window.location.origin}/api/local-file?path=${encodeURIComponent(
                    hostPath
                )}&token=${encodeURIComponent(token)}`;
            }
        } catch {
            /* ignore */
        }
        return null;
    }

    function isCrossOrigin(value: string): boolean {
        try {
            const url = new URL(value, window.location.href);
            return (
                (url.protocol === 'http:' || url.protocol === 'https:') &&
                url.origin !== window.location.origin
            );
        } catch {
            return false;
        }
    }

    function rewriteMediaUrl(value: string): string {
        if (typeof value !== 'string' || !value) return value;
        const local = localFileUrl(value);
        if (local) return local;
        const loopback = rewriteLoopbackProxy(value);
        if (loopback) return loopback;
        return value;
    }

    // ── media element src ──
    if (nativeMediaSrc && typeof nativeMediaSrc.set === 'function') {
        Object.defineProperty(HTMLMediaElement.prototype, 'src', {
            configurable: true,
            enumerable: nativeMediaSrc.enumerable,
            get() {
                return nativeMediaSrc.get!.call(this);
            },
            set(value: string) {
                return nativeMediaSrc.set!.call(this, rewriteMediaUrl(String(value)));
            },
        });
    }
    if (nativeSourceSrc && typeof nativeSourceSrc.set === 'function') {
        Object.defineProperty(HTMLSourceElement.prototype, 'src', {
            configurable: true,
            enumerable: nativeSourceSrc.enumerable,
            get() {
                return nativeSourceSrc.get!.call(this);
            },
            set(value: string) {
                return nativeSourceSrc.set!.call(this, rewriteMediaUrl(String(value)));
            },
        });
    }

    function headersToObject(headers: HeadersInit | undefined | null): Record<string, string> {
        const result: Record<string, string> = {};
        if (!headers) return result;
        try {
            new Headers(headers).forEach((value, key) => {
                const name = key.toLowerCase();
                if (name === 'host' || name === 'content-length') return;
                result[key] = value;
            });
        } catch {
            /* ignore */
        }
        return result;
    }

    // ── fetch ──
    window.fetch = function patchedFetch(input: RequestInfo | URL, init?: RequestInit) {
        try {
            const rawUrl =
                typeof input === 'string'
                    ? input
                    : input instanceof URL
                      ? input.href
                      : (input as Request).url;
            const method = (
                (init && init.method) ||
                (input instanceof Request ? input.method : 'GET') ||
                'GET'
            ).toUpperCase();
            const loopback = rewriteLoopbackProxy(rawUrl);
            if (loopback) {
                return nativeFetch(loopback, {
                    method,
                    signal: init?.signal || (input instanceof Request ? input.signal : undefined),
                });
            }
            if ((method === 'GET' || method === 'HEAD') && isCrossOrigin(rawUrl)) {
                const headers = init?.headers
                    ? headersToObject(init.headers)
                    : input instanceof Request
                      ? headersToObject(input.headers)
                      : {};
                const proxyUrl = buildProxyUrl(
                    new URL(rawUrl, window.location.href).href,
                    headers
                );
                return nativeFetch(proxyUrl, {
                    method,
                    signal: init?.signal || (input instanceof Request ? input.signal : undefined),
                    credentials: init?.credentials,
                    cache: init?.cache,
                    redirect: init?.redirect,
                    referrer: init?.referrer,
                    referrerPolicy: init?.referrerPolicy,
                });
            }
        } catch {
            /* fall through to the native implementation */
        }
        return nativeFetch(input as any, init);
    } as typeof fetch;

    // ── XMLHttpRequest ──
    //
    // MusicFree's HLS path installs an xhrSetup callback that sets headers
    // (Referer / User-Agent / Cookie...) on the request. hls.js invokes that
    // callback before calling xhr.open(), even though browsers normally require
    // an open XHR before setRequestHeader. We buffer headers set at readyState
    // 0 and then, for cross-origin GET/HEAD, delay the native open until send.
    // All explicitly-set headers go into the backend proxy URL so even
    // forbidden headers can reach the upstream host.
    interface IXhrProxyState {
        targetUrl: string;
        openArgs: any[];
        headers: Array<[string, string]>;
        props: Record<string, any>;
        shadowed: boolean;
    }
    const xhrStates = new WeakMap<XMLHttpRequest, IXhrProxyState>();
    const xhrPreambleHeaders = new WeakMap<XMLHttpRequest, Array<[string, string]>>();

    function clearShadowedXhrProps(xhr: XMLHttpRequest) {
        for (const name of xhrPropNames) {
            try {
                delete (xhr as any)[name];
            } catch {
                /* ignore */
            }
        }
    }

    function readNativeXhrProp(xhr: XMLHttpRequest, name: string): any {
        const descriptor = xhrPropDescriptors[name];
        try {
            if (descriptor?.get) return descriptor.get.call(xhr);
        } catch {
            /* ignore */
        }
        return (xhr as any)[name];
    }

    function writeNativeXhrProp(xhr: XMLHttpRequest, name: string, value: any) {
        const descriptor = xhrPropDescriptors[name];
        try {
            if (descriptor?.set) {
                descriptor.set.call(xhr, value);
                return;
            }
        } catch {
            /* ignore */
        }
        try {
            (xhr as any)[name] = value;
        } catch {
            /* ignore */
        }
    }

    function shadowXhrProps(xhr: XMLHttpRequest, state: IXhrProxyState) {
        for (const name of xhrPropNames) {
            Object.defineProperty(xhr, name, {
                configurable: true,
                enumerable: true,
                get() {
                    return state.props[name];
                },
                set(value: any) {
                    state.props[name] = value;
                },
            });
        }
        state.shadowed = true;
    }

    XMLHttpRequest.prototype.setRequestHeader = function patchedSetRequestHeader(
        name: string,
        value: string
    ) {
        const state = xhrStates.get(this);
        if (state) {
            state.headers.push([String(name), String(value)]);
            return;
        }
        if ((this as XMLHttpRequest).readyState === 0) {
            let headers = xhrPreambleHeaders.get(this);
            if (!headers) {
                headers = [];
                xhrPreambleHeaders.set(this, headers);
            }
            headers.push([String(name), String(value)]);
            return;
        }
        return nativeXhrSetRequestHeader.call(this, name, value);
    } as typeof XMLHttpRequest.prototype.setRequestHeader;

    XMLHttpRequest.prototype.open = function patchedOpen(
        method: string,
        url: string | URL
    ) {
        const xhr = this as XMLHttpRequest;
        const openArgs = Array.from(arguments);
        const rawUrl = String(url);
        xhrStates.delete(xhr);
        clearShadowedXhrProps(xhr);
        const preamble = xhrPreambleHeaders.get(xhr);
        xhrPreambleHeaders.delete(xhr);

        try {
            const loopback = rewriteLoopbackProxy(rawUrl);
            if (loopback) {
                const nextArgs = [...openArgs];
                nextArgs[1] = loopback;
                const result = nativeXhrOpen.apply(xhr, nextArgs as any);
                if (preamble) {
                    for (const [name, value] of preamble) {
                        nativeXhrSetRequestHeader.call(xhr, name, value);
                    }
                }
                return result;
            }

            const crossOrigin = isCrossOrigin(rawUrl);
            const upperMethod = String(method).toUpperCase();
            if (crossOrigin && (upperMethod === 'GET' || upperMethod === 'HEAD')) {
                const resolved = new URL(rawUrl, window.location.href).href;
                const props: Record<string, any> = {};
                for (const name of xhrPropNames) {
                    props[name] = readNativeXhrProp(xhr, name);
                }
                const state: IXhrProxyState = {
                    targetUrl: resolved,
                    openArgs,
                    headers: preamble ? [...preamble] : [],
                    props,
                    shadowed: false,
                };
                shadowXhrProps(xhr, state);
                xhrStates.set(xhr, state);
                // The native open is delayed until send(), after all headers
                // (including hls.js's xhrSetup headers) are known.
                return;
            }
        } catch {
            /* fall through to the native implementation */
        }

        const result = nativeXhrOpen.apply(xhr, openArgs as any);
        if (preamble) {
            for (const [name, value] of preamble) {
                try {
                    nativeXhrSetRequestHeader.call(xhr, name, value);
                } catch {
                    /* ignore invalid preamble headers */
                }
            }
        }
        return result;
    } as typeof XMLHttpRequest.prototype.open;

    XMLHttpRequest.prototype.send = function patchedSend(body?: Document | XMLHttpRequestBodyInit | null) {
        const xhr = this as XMLHttpRequest;
        const state = xhrStates.get(xhr);
        if (!state) {
            return nativeXhrSend.call(xhr, body);
        }
        xhrStates.delete(xhr);

        const headers: Record<string, string> = {};
        for (const [name, value] of state.headers) {
            headers[name] = value;
        }

        let proxyUrl = state.targetUrl;
        try {
            proxyUrl = buildProxyUrl(state.targetUrl, headers);
        } catch {
            /* fall back to the resolved target */
        }

        const nextArgs = [...state.openArgs];
        nextArgs[1] = proxyUrl;
        nativeXhrOpen.apply(xhr, nextArgs as any);
        for (const name of xhrPropNames) {
            writeNativeXhrProp(xhr, name, state.props[name]);
        }
        return nativeXhrSend.call(xhr, body);
    } as typeof XMLHttpRequest.prototype.send;
})();
