(() => {
  // web/preload-hooks.ts
  (function installMusicFreeWebHooks() {
    const info = window.__MF_WEB__ || {};
    const token3 = info.token || "";
    if (typeof navigator.mediaDevices === "undefined") {
      const mediaDevicesFallback = {
        addEventListener() {
        },
        removeEventListener() {
        },
        dispatchEvent() {
          return true;
        },
        enumerateDevices() {
          return Promise.resolve([
            {
              deviceId: "default",
              kind: "audiooutput",
              label: "\u7CFB\u7EDF\u9ED8\u8BA4",
              groupId: "default"
            }
          ]);
        },
        getUserMedia() {
          return Promise.reject(new Error("getUserMedia is not available in this context"));
        }
      };
      try {
        Object.defineProperty(navigator, "mediaDevices", {
          value: mediaDevicesFallback,
          configurable: true
        });
      } catch {
      }
    }
    if (typeof navigator.mediaSession === "undefined") {
      const mediaSessionFallback = {
        metadata: null,
        playbackState: "none",
        setActionHandler() {
        },
        setPositionState() {
        },
        setCameraActive() {
        },
        setMicrophoneActive() {
        }
      };
      try {
        Object.defineProperty(navigator, "mediaSession", {
          value: mediaSessionFallback,
          configurable: true
        });
      } catch {
      }
    }
    if (typeof window.MediaMetadata === "undefined") {
      window.MediaMetadata = class MediaMetadataFallback {
        constructor(init) {
          this.title = "";
          this.artist = "";
          this.album = "";
          this.artwork = [];
          if (init) Object.assign(this, init);
        }
      };
    }
    if (typeof navigator.clipboard === "undefined") {
      const clipboardFallback = {
        async writeText(text) {
          const textarea = document.createElement("textarea");
          textarea.value = String(text);
          textarea.setAttribute("readonly", "");
          textarea.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
          document.body.appendChild(textarea);
          textarea.select();
          try {
            document.execCommand("copy");
          } finally {
            textarea.remove();
          }
        },
        async readText() {
          return "";
        }
      };
      try {
        Object.defineProperty(navigator, "clipboard", {
          value: clipboardFallback,
          configurable: true
        });
      } catch {
      }
    }
    if (typeof HTMLMediaElement !== "undefined" && typeof HTMLMediaElement.prototype.setSinkId === "undefined") {
      try {
        Object.defineProperty(HTMLMediaElement.prototype, "setSinkId", {
          value() {
            return Promise.resolve();
          },
          configurable: true,
          writable: true
        });
      } catch {
      }
    }
    const nativeFetch = window.fetch.bind(window);
    const nativeXhrOpen = XMLHttpRequest.prototype.open;
    const nativeXhrSend = XMLHttpRequest.prototype.send;
    const nativeXhrSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
    const xhrPropNames = ["responseType", "timeout", "withCredentials"];
    const xhrPropDescriptors = {};
    for (const name of xhrPropNames) {
      xhrPropDescriptors[name] = Object.getOwnPropertyDescriptor(
        XMLHttpRequest.prototype,
        name
      );
    }
    const nativeMediaSrc = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "src"
    );
    const nativeSourceSrc = Object.getOwnPropertyDescriptor(
      HTMLSourceElement.prototype,
      "src"
    );
    function buildProxyUrl(target, headers) {
      const params = new URLSearchParams();
      params.set("token", token3);
      params.set("url", target);
      if (headers && Object.keys(headers).length) {
        params.set("headers", JSON.stringify(headers));
      }
      return `${window.location.origin}/api/proxy?${params.toString()}`;
    }
    function isLoopbackProxyUrl(value) {
      try {
        const url = new URL(value, window.location.href);
        if ((url.hostname === "127.0.0.1" || url.hostname === "localhost") && url.pathname === "/" && url.searchParams.get("url") && url.searchParams.get("token")) {
          return url;
        }
      } catch {
      }
      return null;
    }
    function rewriteLoopbackProxy(value) {
      const url = isLoopbackProxyUrl(value);
      if (!url) return null;
      return `${window.location.origin}/api/proxy?${url.searchParams.toString()}`;
    }
    function localFileUrl(value) {
      try {
        const url = new URL(value);
        if (url.protocol === "file:") {
          let hostPath = decodeURIComponent(url.pathname);
          if (url.hostname && url.hostname !== "localhost") {
            hostPath = `//${url.hostname}${hostPath}`;
          }
          return `${window.location.origin}/api/local-file?path=${encodeURIComponent(
            hostPath
          )}&token=${encodeURIComponent(token3)}`;
        }
      } catch {
      }
      return null;
    }
    function isCrossOrigin(value) {
      try {
        const url = new URL(value, window.location.href);
        return (url.protocol === "http:" || url.protocol === "https:") && url.origin !== window.location.origin;
      } catch {
        return false;
      }
    }
    function rewriteMediaUrl(value) {
      if (typeof value !== "string" || !value) return value;
      const local = localFileUrl(value);
      if (local) return local;
      const loopback = rewriteLoopbackProxy(value);
      if (loopback) return loopback;
      return value;
    }
    if (nativeMediaSrc && typeof nativeMediaSrc.set === "function") {
      Object.defineProperty(HTMLMediaElement.prototype, "src", {
        configurable: true,
        enumerable: nativeMediaSrc.enumerable,
        get() {
          return nativeMediaSrc.get.call(this);
        },
        set(value) {
          return nativeMediaSrc.set.call(this, rewriteMediaUrl(String(value)));
        }
      });
    }
    if (nativeSourceSrc && typeof nativeSourceSrc.set === "function") {
      Object.defineProperty(HTMLSourceElement.prototype, "src", {
        configurable: true,
        enumerable: nativeSourceSrc.enumerable,
        get() {
          return nativeSourceSrc.get.call(this);
        },
        set(value) {
          return nativeSourceSrc.set.call(this, rewriteMediaUrl(String(value)));
        }
      });
    }
    function headersToObject(headers) {
      const result = {};
      if (!headers) return result;
      try {
        new Headers(headers).forEach((value, key) => {
          const name = key.toLowerCase();
          if (name === "host" || name === "content-length") return;
          result[key] = value;
        });
      } catch {
      }
      return result;
    }
    window.fetch = function patchedFetch(input, init) {
      try {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const method = (init && init.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();
        const loopback = rewriteLoopbackProxy(rawUrl);
        if (loopback) {
          return nativeFetch(loopback, {
            method,
            signal: init?.signal || (input instanceof Request ? input.signal : void 0)
          });
        }
        if ((method === "GET" || method === "HEAD") && isCrossOrigin(rawUrl)) {
          const headers = init?.headers ? headersToObject(init.headers) : input instanceof Request ? headersToObject(input.headers) : {};
          const proxyUrl = buildProxyUrl(
            new URL(rawUrl, window.location.href).href,
            headers
          );
          return nativeFetch(proxyUrl, {
            method,
            signal: init?.signal || (input instanceof Request ? input.signal : void 0),
            credentials: init?.credentials,
            cache: init?.cache,
            redirect: init?.redirect,
            referrer: init?.referrer,
            referrerPolicy: init?.referrerPolicy
          });
        }
      } catch {
      }
      return nativeFetch(input, init);
    };
    const xhrStates = /* @__PURE__ */ new WeakMap();
    const xhrPreambleHeaders = /* @__PURE__ */ new WeakMap();
    function clearShadowedXhrProps(xhr) {
      for (const name of xhrPropNames) {
        try {
          delete xhr[name];
        } catch {
        }
      }
    }
    function readNativeXhrProp(xhr, name) {
      const descriptor = xhrPropDescriptors[name];
      try {
        if (descriptor?.get) return descriptor.get.call(xhr);
      } catch {
      }
      return xhr[name];
    }
    function writeNativeXhrProp(xhr, name, value) {
      const descriptor = xhrPropDescriptors[name];
      try {
        if (descriptor?.set) {
          descriptor.set.call(xhr, value);
          return;
        }
      } catch {
      }
      try {
        xhr[name] = value;
      } catch {
      }
    }
    function shadowXhrProps(xhr, state) {
      for (const name of xhrPropNames) {
        Object.defineProperty(xhr, name, {
          configurable: true,
          enumerable: true,
          get() {
            return state.props[name];
          },
          set(value) {
            state.props[name] = value;
          }
        });
      }
      state.shadowed = true;
    }
    XMLHttpRequest.prototype.setRequestHeader = function patchedSetRequestHeader(name, value) {
      const state = xhrStates.get(this);
      if (state) {
        state.headers.push([String(name), String(value)]);
        return;
      }
      if (this.readyState === 0) {
        let headers = xhrPreambleHeaders.get(this);
        if (!headers) {
          headers = [];
          xhrPreambleHeaders.set(this, headers);
        }
        headers.push([String(name), String(value)]);
        return;
      }
      return nativeXhrSetRequestHeader.call(this, name, value);
    };
    XMLHttpRequest.prototype.open = function patchedOpen(method, url) {
      const xhr = this;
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
          const result2 = nativeXhrOpen.apply(xhr, nextArgs);
          if (preamble) {
            for (const [name, value] of preamble) {
              nativeXhrSetRequestHeader.call(xhr, name, value);
            }
          }
          return result2;
        }
        const crossOrigin = isCrossOrigin(rawUrl);
        const upperMethod = String(method).toUpperCase();
        if (crossOrigin && (upperMethod === "GET" || upperMethod === "HEAD")) {
          const resolved = new URL(rawUrl, window.location.href).href;
          const props = {};
          for (const name of xhrPropNames) {
            props[name] = readNativeXhrProp(xhr, name);
          }
          const state = {
            targetUrl: resolved,
            openArgs,
            headers: preamble ? [...preamble] : [],
            props,
            shadowed: false
          };
          shadowXhrProps(xhr, state);
          xhrStates.set(xhr, state);
          return;
        }
      } catch {
      }
      const result = nativeXhrOpen.apply(xhr, openArgs);
      if (preamble) {
        for (const [name, value] of preamble) {
          try {
            nativeXhrSetRequestHeader.call(xhr, name, value);
          } catch {
          }
        }
      }
      return result;
    };
    XMLHttpRequest.prototype.send = function patchedSend(body) {
      const xhr = this;
      const state = xhrStates.get(xhr);
      if (!state) {
        return nativeXhrSend.call(xhr, body);
      }
      xhrStates.delete(xhr);
      const headers = {};
      for (const [name, value] of state.headers) {
        headers[name] = value;
      }
      let proxyUrl = state.targetUrl;
      try {
        proxyUrl = buildProxyUrl(state.targetUrl, headers);
      } catch {
      }
      const nextArgs = [...state.openArgs];
      nextArgs[1] = proxyUrl;
      nativeXhrOpen.apply(xhr, nextArgs);
      for (const name of xhrPropNames) {
        writeNativeXhrProp(xhr, name, state.props[name]);
      }
      return nativeXhrSend.call(xhr, body);
    };
  })();

  // web/host-dialog.ts
  var STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .mf-overlay {
        position: fixed; inset: 0; z-index: 2147483000;
        display: flex; align-items: center; justify-content: center;
        padding: 24px; background: rgba(0, 0, 0, 0.58);
        backdrop-filter: blur(5px);
        font-family: var(--font-family, system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif);
        color: var(--color-text-primary, #fff);
    }
    .mf-dialog {
        display: flex; flex-direction: column;
        width: min(760px, 96vw); height: min(600px, 90vh);
        border: 1px solid var(--color-border-default, rgba(255,255,255,.1));
        border-radius: 16px;
        background: var(--color-bg-modal, #1e1e1e);
        box-shadow: var(--shadow-xl, 0 25px 50px rgba(0,0,0,.55));
        overflow: hidden;
    }
    .mf-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 18px 20px 12px; gap: 16px;
    }
    .mf-head h3 { margin: 0; font-size: 16px; font-weight: 600; }
    .mf-close {
        width: 30px; height: 30px; border: 0; border-radius: 8px;
        background: transparent; color: var(--color-text-secondary, #a1a1aa);
        font-size: 20px; line-height: 1; cursor: pointer;
    }
    .mf-close:hover { background: var(--color-fill-subtle, rgba(255,255,255,.06)); color: var(--color-text-primary, #fff); }
    .mf-path-row {
        display: flex; gap: 8px; padding: 0 20px 10px;
    }
    .mf-path-row button, .mf-roots button, .mf-foot button, .mf-save-row button {
        border: 0; cursor: pointer; font: inherit;
    }
    .mf-path-input {
        flex: 1; min-width: 0; height: 36px; padding: 0 12px;
        border: 1px solid var(--color-border-default, rgba(255,255,255,.12));
        border-radius: 8px; outline: none;
        background: var(--color-bg-surface-raised, rgba(255,255,255,.06));
        color: inherit; font: inherit; font-size: 13px;
    }
    .mf-path-input:focus { border-color: var(--color-border-brand, rgba(52,211,153,.5)); }
    .mf-mini-btn {
        height: 36px; padding: 0 12px; border-radius: 8px;
        background: var(--color-fill-neutral, rgba(255,255,255,.1));
        color: inherit; font-size: 13px;
    }
    .mf-mini-btn:hover { background: var(--color-fill-neutral-hover, rgba(255,255,255,.16)); }
    .mf-roots {
        display: flex; flex-wrap: wrap; gap: 6px; padding: 0 20px 10px;
    }
    .mf-roots button {
        padding: 5px 9px; border-radius: 6px; font-size: 12px;
        background: var(--color-fill-subtle, rgba(255,255,255,.05));
        color: var(--color-text-secondary, #a1a1aa);
    }
    .mf-roots button:hover { color: var(--color-text-primary, #fff); background: var(--color-fill-subtle-hover, rgba(255,255,255,.1)); }
    .mf-listing-wrap {
        flex: 1; min-height: 0; margin: 0 20px;
        border: 1px solid var(--color-border-default, rgba(255,255,255,.1));
        border-radius: 10px; overflow: hidden;
        background: var(--color-bg-surface, rgba(255,255,255,.03));
        display: flex; flex-direction: column;
    }
    .mf-listing { flex: 1; min-height: 0; overflow: auto; padding: 6px; }
    .mf-row {
        display: flex; align-items: center; gap: 8px;
        min-height: 34px; padding: 0 8px; border: 0; border-radius: 6px;
        width: 100%; background: transparent; color: inherit;
        font: inherit; font-size: 13px; text-align: left; cursor: pointer;
    }
    .mf-row:hover { background: var(--color-fill-subtle, rgba(255,255,255,.06)); }
    .mf-row.is-selected { background: var(--color-fill-brand-muted, rgba(52,211,153,.16)); color: var(--color-text-brand, #34d399); }
    .mf-row .mf-icon { flex: none; width: 16px; height: 16px; opacity: .75; }
    .mf-row .mf-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mf-row .mf-meta { flex: none; color: var(--color-text-muted, rgba(255,255,255,.5)); font-size: 11px; }
    .mf-empty { padding: 32px 16px; color: var(--color-text-muted, rgba(255,255,255,.55)); font-size: 13px; text-align: center; }
    .mf-error { padding: 16px; color: var(--color-status-danger-text, #f87171); font-size: 13px; }
    .mf-save-row { display: flex; gap: 10px; align-items: center; padding: 10px 20px 0; }
    .mf-save-row label { flex: none; font-size: 12px; color: var(--color-text-secondary, #a1a1aa); }
    .mf-save-row input { flex: 1; min-width: 0; }
    .mf-foot {
        display: flex; align-items: center; gap: 8px;
        padding: 14px 20px 18px;
    }
    .mf-foot .mf-status { flex: 1; min-width: 0; color: var(--color-text-secondary, #a1a1aa); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mf-foot button { height: 34px; padding: 0 14px; border-radius: 8px; font-size: 13px; }
    .mf-btn-secondary { background: var(--color-fill-neutral, rgba(255,255,255,.1)); color: inherit; }
    .mf-btn-secondary:hover { background: var(--color-fill-neutral-hover, rgba(255,255,255,.16)); }
    .mf-btn-primary { background: var(--color-fill-brand, #34d399); color: var(--color-text-on-brand, #121212); font-weight: 600; }
    .mf-btn-primary:hover { background: var(--color-fill-brand-hover, rgba(52,211,153,.85)); }
    .mf-btn-primary:disabled { opacity: .4; cursor: not-allowed; }
`;
  function iconFolder() {
    return '<svg class="mf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  }
  function iconFile() {
    return '<svg class="mf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
  }
  function joinPath(dir, name) {
    if (!dir) return name;
    return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
  }
  function parentPath(path) {
    if (!path || path === "/") return "/";
    const trimmed = path.replace(/\/+$/, "");
    const index = trimmed.lastIndexOf("/");
    return index <= 0 ? "/" : trimmed.slice(0, index);
  }
  function baseName(path) {
    const trimmed = path.replace(/\/+$/, "");
    const index = trimmed.lastIndexOf("/");
    return index < 0 ? trimmed : trimmed.slice(index + 1);
  }
  function apiToken() {
    return (window.__MF_WEB__ || {}).token || "";
  }
  async function apiFetch(path, init) {
    const response = await fetch(path, {
      ...init || {},
      headers: {
        ...init?.headers || {},
        "x-mf-token": apiToken()
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || response.statusText || "Request failed");
    }
    return data;
  }
  function extensionsFrom(options) {
    const result = [];
    for (const filter of options.filters || []) {
      for (const extension of filter.extensions || []) {
        if (extension === "*" || extension === ".*") return [];
        result.push(extension.toLowerCase().replace(/^\./, ""));
      }
    }
    return result;
  }
  async function createPicker(kind, options) {
    const properties = options.properties || ["openFile"];
    const openDirectory = kind === "open" && properties.includes("openDirectory");
    return new Promise((resolve) => {
      const previousFocus = document.activeElement;
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = STYLE;
      shadow.appendChild(style);
      document.documentElement.appendChild(host);
      const stop = (event) => event.stopPropagation();
      host.addEventListener("keydown", stop);
      host.addEventListener("keyup", stop);
      host.addEventListener("pointerdown", stop);
      host.addEventListener("mousedown", stop);
      host.addEventListener("click", stop);
      const wrapper = document.createElement("div");
      wrapper.className = "mf-overlay";
      wrapper.innerHTML = `
            <div class="mf-dialog" role="dialog" aria-modal="true" aria-label="${kind === "save" ? "\u4FDD\u5B58\u6587\u4EF6" : "\u9009\u62E9\u6587\u4EF6"}" tabindex="-1">
                <div class="mf-head">
                    <h3>${escapeText(options.title || (kind === "save" ? "\u4FDD\u5B58\u6587\u4EF6" : openDirectory ? "\u9009\u62E9\u6587\u4EF6\u5939" : "\u9009\u62E9\u6587\u4EF6"))}</h3>
                    <button class="mf-close" type="button" aria-label="\u5173\u95ED" title="\u5173\u95ED">\xD7</button>
                </div>
                <div class="mf-path-row">
                    <button class="mf-mini-btn mf-up" type="button" title="\u4E0A\u4E00\u7EA7">\u2191</button>
                    <input class="mf-path-input" type="text" value="\u52A0\u8F7D\u4E2D..." spellcheck="false" autocomplete="off" aria-label="\u5F53\u524D\u76EE\u5F55">
                    <button class="mf-mini-btn mf-go" type="button">\u8F6C\u5230</button>
                </div>
                <div class="mf-roots"></div>
                <div class="mf-listing-wrap">
                    <div class="mf-listing"></div>
                </div>
                ${kind === "save" ? '<div class="mf-save-row"><label>\u6587\u4EF6\u540D</label><input class="mf-path-input mf-filename" type="text" spellcheck="false" autocomplete="off"></div>' : ""}
                <div class="mf-foot">
                    <span class="mf-status"></span>
                    <button class="mf-btn-secondary mf-cancel" type="button">\u53D6\u6D88</button>
                    <button class="mf-btn-primary mf-confirm" type="button">${escapeText(options.buttonLabel || (kind === "save" ? "\u4FDD\u5B58" : openDirectory ? "\u9009\u62E9\u6587\u4EF6\u5939" : "\u9009\u62E9"))}</button>
                </div>
            </div>
        `;
      shadow.appendChild(wrapper);
      const dialog = wrapper.querySelector(".mf-dialog");
      const pathInput = wrapper.querySelector(".mf-path-input:not(.mf-filename)");
      const filenameInput = wrapper.querySelector(".mf-filename");
      const listing = wrapper.querySelector(".mf-listing");
      const rootsEl = wrapper.querySelector(".mf-roots");
      const statusEl = wrapper.querySelector(".mf-status");
      const confirmButton = wrapper.querySelector(".mf-confirm");
      const upButton = wrapper.querySelector(".mf-up");
      const goButton = wrapper.querySelector(".mf-go");
      const closeButton = wrapper.querySelector(".mf-close");
      const cancelButton = wrapper.querySelector(".mf-cancel");
      let currentPath = "";
      let selectedPath = "";
      let roots = null;
      function escapeText(value) {
        return value.replace(/[&<>"']/g, (char) => {
          return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
        });
      }
      function cleanup(result) {
        host.remove();
        if (previousFocus && previousFocus.isConnected) {
          try {
            previousFocus.focus();
          } catch {
          }
        }
        resolve(result);
      }
      function cancel() {
        cleanup(kind === "save" ? { canceled: true, filePath: "" } : { canceled: true, filePaths: [] });
      }
      function formatSize(size) {
        if (!Number.isFinite(size)) return "";
        if (size < 1024) return `${size} B`;
        if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
        if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
        return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
      }
      async function navigate(path) {
        const target = path.trim() || "/";
        statusEl.textContent = "\u6B63\u5728\u8BFB\u53D6\u2026";
        try {
          const data = await apiFetch(`/api/fs/list?path=${encodeURIComponent(target)}`);
          currentPath = data.path;
          selectedPath = "";
          pathInput.value = currentPath;
          renderListing(data);
          statusEl.textContent = "";
        } catch (error) {
          statusEl.textContent = error?.message || "\u65E0\u6CD5\u8BFB\u53D6\u8BE5\u76EE\u5F55";
        }
      }
      let currentData = null;
      function renderListing(data) {
        currentData = data;
        listing.innerHTML = "";
        const extensions = kind === "open" && !openDirectory ? extensionsFrom(options) : [];
        const directories = (data.directories || []).filter((entry) => !entry.name.startsWith("."));
        const files = (data.files || []).filter((entry) => {
          if (entry.name.startsWith(".")) return false;
          if (extensions.length) {
            const ext = entry.name.includes(".") ? entry.name.split(".").pop().toLowerCase() : "";
            return extensions.includes(ext);
          }
          return true;
        });
        for (const entry of directories) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "mf-row";
          button.dataset.path = entry.path;
          button.dataset.kind = "directory";
          button.innerHTML = `${iconFolder()}<span class="mf-name">${escapeText(entry.name)}</span><span class="mf-meta">\u6587\u4EF6\u5939</span>`;
          button.addEventListener("click", () => navigate(entry.path));
          listing.appendChild(button);
        }
        if (!openDirectory) {
          for (const entry of files) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "mf-row";
            button.dataset.path = entry.path;
            button.dataset.kind = "file";
            button.innerHTML = `${iconFile()}<span class="mf-name">${escapeText(entry.name)}</span><span class="mf-meta">${formatSize(entry.size)}</span>`;
            button.addEventListener("click", () => {
              selectedPath = entry.path;
              listing.querySelectorAll(".mf-row.is-selected").forEach((node) => node.classList.remove("is-selected"));
              button.classList.add("is-selected");
              if (kind === "save" && filenameInput) {
                filenameInput.value = entry.name;
              }
              if (kind === "save") {
                filenameInput.value = entry.name;
              }
              updateConfirm();
            });
            button.addEventListener("dblclick", () => {
              selectedPath = entry.path;
              confirm();
            });
            listing.appendChild(button);
          }
        }
        if (!listing.children.length) {
          const empty = document.createElement("div");
          empty.className = "mf-empty";
          empty.textContent = openDirectory ? "\u8FD9\u4E2A\u6587\u4EF6\u5939\u662F\u7A7A\u7684" : "\u8FD9\u4E2A\u6587\u4EF6\u5939\u91CC\u6CA1\u6709\u6587\u4EF6";
          listing.appendChild(empty);
        }
        updateConfirm();
      }
      function updateConfirm() {
        if (kind === "open") {
          confirmButton.disabled = openDirectory ? false : !selectedPath;
          if (openDirectory) {
            statusEl.textContent = currentPath;
          } else {
            statusEl.textContent = selectedPath || "\u8BF7\u9009\u62E9\u6587\u4EF6";
          }
        } else {
          statusEl.textContent = currentPath;
        }
      }
      function confirm() {
        if (kind === "open") {
          if (openDirectory) {
            cleanup({ canceled: false, filePaths: [currentPath] });
          } else if (selectedPath) {
            cleanup({ canceled: false, filePaths: [selectedPath] });
          }
          return;
        }
        const filename = filenameInput ? filenameInput.value.trim() : "";
        if (!filename) {
          statusEl.textContent = "\u8BF7\u8F93\u5165\u6587\u4EF6\u540D";
          filenameInput?.focus();
          return;
        }
        cleanup({ canceled: false, filePath: joinPath(currentPath, filename) });
      }
      const defaultPath = options.defaultPath || "";
      let startPath = defaultPath;
      let startName = "";
      if (kind === "save") {
        if (startPath && /[\\/]/.test(startPath)) {
          startName = baseName(startPath);
          startPath = startPath.slice(0, startPath.length - startName.length).replace(/[\\/]$/, "");
          if (!startPath) startPath = "/";
        } else if (startPath) {
          startName = startPath;
          startPath = "";
        }
        if (filenameInput) filenameInput.value = startName || "MusicFreeBackup.json";
      }
      pathInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          navigate(pathInput.value);
        }
      });
      upButton.addEventListener("click", () => navigate(parentPath(currentPath)));
      goButton.addEventListener("click", () => navigate(pathInput.value));
      confirmButton.addEventListener("click", confirm);
      cancelButton.addEventListener("click", cancel);
      closeButton.addEventListener("click", cancel);
      wrapper.addEventListener("mousedown", (event) => {
        if (event.target === wrapper) {
          cancel();
        }
      });
      document.addEventListener(
        "keydown",
        function onKey(event) {
          if (!host.isConnected) {
            document.removeEventListener("keydown", onKey, true);
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        },
        true
      );
      if (filenameInput) {
        filenameInput.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            confirm();
          }
        });
      }
      (async () => {
        try {
          roots = await apiFetch("/api/fs/roots");
        } catch {
          roots = null;
        }
        if (roots) {
          const rootDefs = [
            { label: "\u4E3B\u76EE\u5F55", path: roots.home },
            { label: "\u6570\u636E\u76EE\u5F55", path: roots.userData },
            { label: "\u4E0B\u8F7D\u76EE\u5F55", path: roots.downloadDir },
            { label: "\u6839\u76EE\u5F55", path: roots.root || "/" }
          ];
          rootsEl.innerHTML = "";
          for (const item of rootDefs) {
            if (!item.path) continue;
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = item.label;
            button.addEventListener("click", () => navigate(item.path));
            rootsEl.appendChild(button);
          }
        }
        if (startPath) {
          await navigate(startPath);
          if (statusEl.textContent.includes("\u65E0\u6CD5\u8BFB\u53D6")) {
            await navigate(roots?.home || "/");
          }
        } else {
          await navigate(roots?.home || "/");
        }
        if (kind === "open" && !openDirectory && defaultPath && currentData) {
          const name = baseName(defaultPath);
          const row = Array.from(listing.querySelectorAll(".mf-row")).find(
            (element) => baseName(element.dataset.path || "") === name
          );
          if (row) {
            row.click();
          }
        }
        (filenameInput || pathInput || dialog).focus();
      })();
    });
  }
  function showHostOpenDialog(options) {
    return createPicker("open", options || {});
  }
  function showHostSaveDialog(options) {
    return createPicker("save", options || {});
  }

  // src/infra/systemUtil/common/constant.ts
  var IPC = {
    // ─── App ───
    EXIT_APP: "@infra/system-util/exit-app",
    GET_CACHE_SIZE: "@infra/system-util/get-cache-size",
    CLEAR_CACHE: "@infra/system-util/clear-cache",
    CHECK_UPDATE: "@infra/system-util/check-update",
    TAKE_OPENED_FILES: "@infra/system-util/take-opened-files",
    OPEN_FILES: "@infra/system-util/open-files",
    // ─── Window ───
    MINIMIZE_WINDOW: "@infra/system-util/minimize-window",
    SHOW_MAIN_WINDOW: "@infra/system-util/show-main-window",
    TOGGLE_MAXIMIZE: "@infra/system-util/toggle-maximize",
    TOGGLE_VISIBLE: "@infra/system-util/toggle-visible",
    IGNORE_MOUSE_EVENT: "@infra/system-util/ignore-mouse-event",
    ENTER_MINIMODE: "@infra/system-util/enter-minimode",
    EXIT_MINIMODE: "@infra/system-util/exit-minimode",
    TOGGLE_MINIMODE: "@infra/system-util/toggle-minimode",
    CENTER_WINDOW_HORIZONTALLY: "@infra/system-util/center-window-horizontally",
    // ─── Shell ───
    OPEN_EXTERNAL: "@infra/system-util/open-external",
    OPEN_PATH: "@infra/system-util/open-path",
    SHOW_ITEM_IN_FOLDER: "@infra/system-util/show-item-in-folder",
    // ─── Dialog ───
    SHOW_OPEN_DIALOG: "@infra/system-util/show-open-dialog",
    SHOW_SAVE_DIALOG: "@infra/system-util/show-save-dialog"
  };
  var CONTEXT_BRIDGE_KEY = "@infra/system-util";

  // src/infra/shortCut/common/constant.ts
  var IPC2 = {
    GET_STATUS: "@infra/short-cut/get-global-status",
    STATUS_CHANGED: "@infra/short-cut/global-status-changed"
  };

  // src/infra/requestForwarder/common/constant.ts
  var IPC3 = {
    GET_INFO: "@infra/request-forwarder/get-info",
    INFO_CHANGED: "@infra/request-forwarder/info-changed"
  };

  // src/infra/logger/common/constant.ts
  var IPC4 = {
    LOG: "@infra/logger/log"
  };
  var CONTEXT_BRIDGE_KEY2 = "@infra/logger";

  // src/infra/appConfig/common/constant.ts
  var IPC5 = {
    SYNC_APP_CONFIG: "@infra/app-config/sync-app-config",
    SET_APP_CONFIG: "@infra/app-config/set-app-config",
    RESET: "@infra/app-config/reset",
    UPDATE_APP_CONFIG: "@infra/app-config/update-app-config"
  };
  var CONTEXT_BRIDGE_KEY3 = "@infra/app-config";

  // src/infra/windowDrag/common/constant.ts
  var IPC6 = {
    START_DRAG: "@infra/window-drag/start-drag",
    STOP_DRAG: "@infra/window-drag/stop-drag"
  };
  var CONTEXT_BRIDGE_KEY4 = "@infra/window-drag";

  // src/infra/themepack/common/constant.ts
  var THEMEPACK_STORAGE_KEY = "themepack-cache";
  var THEMEPACK_STYLE_NODE_ID = "themepack-style";
  var IPC7 = {
    THEME_SWITCHED: "@infra/themepack/theme-switched"
  };

  // web/preload-electron-shim.ts
  var webInfo = window.__MF_WEB__ || {};
  var windowType = webInfo.windowType || "main";
  var token = webInfo.token || "";
  var appVersion = webInfo.appVersion || "1.0.1";
  function rpcUrl(path) {
    return path;
  }
  async function backendInvoke(channel2, args) {
    const response = await fetch(rpcUrl("/api/ipc/invoke"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-mf-token": token
      },
      body: JSON.stringify({ channel: channel2, args })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      const error = new Error(data?.error?.message || response.statusText || "IPC invoke failed");
      error.name = data?.error?.name || error.name;
      throw error;
    }
    return data.result;
  }
  function backendSend(channel2, args) {
    void fetch("/api/ipc/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-mf-token": token
      },
      body: JSON.stringify({ channel: channel2, args })
    }).catch((error) => {
      console.error("[MusicFree Web] IPC send failed", channel2, error);
    });
  }
  var listeners = /* @__PURE__ */ new Map();
  var onceListeners = /* @__PURE__ */ new Map();
  function addListener(channel2, listener, once = false) {
    const map = once ? onceListeners : listeners;
    if (!map.has(channel2)) map.set(channel2, /* @__PURE__ */ new Set());
    map.get(channel2).add(listener);
  }
  function removeListener(channel2, listener) {
    listeners.get(channel2)?.delete(listener);
    onceListeners.get(channel2)?.delete(listener);
  }
  function dispatch(channel2, args) {
    const event = {};
    const normal = listeners.get(channel2);
    if (normal) {
      for (const listener of [...normal]) {
        try {
          listener(event, ...args);
        } catch (error) {
          console.error("[MusicFree Web] IPC listener failed", channel2, error);
        }
      }
    }
    const once = onceListeners.get(channel2);
    if (once) {
      for (const listener of [...once]) {
        try {
          listener(event, ...args);
        } catch (error) {
          console.error("[MusicFree Web] IPC listener failed", channel2, error);
        }
      }
      once.clear();
    }
  }
  var LYRIC_WINDOW_NAME = "musicfree-aux-lyric";
  var MINIMODE_WINDOW_NAME = "musicfree-aux-minimode";
  var miniWindowRef = { value: null };
  var lyricWindowRef = { value: null };
  var auxOpenState = { lyric: false, minimode: false };
  var windowChannel = new BroadcastChannel("musicfree-windows");
  var themeChannel = new BroadcastChannel("musicfree-theme");
  var configCache = null;
  var configLoading = null;
  function mergeConfig(patch) {
    if (!patch || typeof patch !== "object") return;
    configCache = { ...configCache || {}, ...patch };
  }
  async function refreshConfigSnapshot() {
    try {
      const config = await backendInvoke(IPC5.SYNC_APP_CONFIG, []);
      if (config && typeof config === "object") {
        configCache = { ...config };
      }
    } catch (error) {
      console.warn("[MusicFree Web] Unable to read config snapshot", error);
    }
    return configCache;
  }
  function ensureConfig() {
    if (configCache) return Promise.resolve(configCache);
    if (!configLoading) configLoading = refreshConfigSnapshot();
    return configLoading;
  }
  function configNumber(key, fallback) {
    const value = configCache?.[key];
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }
  function windowFeatures(width, height, left, top) {
    const parts = [
      "popup=yes",
      `width=${Math.round(width)}`,
      `height=${Math.round(height)}`,
      "resizable=yes",
      "scrollbars=no",
      "menubar=no",
      "toolbar=no",
      "location=no",
      "status=no"
    ];
    if (typeof left === "number" && Number.isFinite(left)) parts.push(`left=${Math.round(left)}`);
    if (typeof top === "number" && Number.isFinite(top)) parts.push(`top=${Math.round(top)}`);
    return parts.join(",");
  }
  function lyricBounds() {
    const fontSize = configNumber("lyric.fontSize", 48);
    const size = configCache?.["private.lyricWindowSize"];
    const width = Math.max(
      Number.isFinite(size?.width) ? Number(size.width) : 920,
      920
    );
    const height = Math.max(92, Math.min(240, 60 + fontSize * 2));
    const position = configCache?.["private.lyricWindowPosition"];
    let left;
    let top;
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      left = position.x;
      top = position.y;
    } else {
      left = Math.max(0, Math.round((window.screen.availWidth - width) / 2));
      top = Math.max(0, window.screen.availHeight - height - 96);
    }
    return { width, height, left, top };
  }
  function miniBounds() {
    const size = configCache?.["private.minimodeWindowSize"];
    const width = Number.isFinite(size?.width) ? Number(size.width) : 420;
    const height = Number.isFinite(size?.height) ? Number(size.height) : 120;
    const position = configCache?.["private.minimodeWindowPosition"];
    let left;
    let top;
    if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
      left = position.x;
      top = position.y;
    } else {
      left = Math.max(0, window.screen.availWidth - width - 32);
      top = Math.max(0, window.screen.availHeight - height - 64);
    }
    return { width, height, left, top };
  }
  function focusAuxWindow(target) {
    windowChannel.postMessage({ type: "focus", target });
  }
  var lyricPrompt = null;
  function removeLyricPrompt() {
    if (lyricPrompt) {
      lyricPrompt.remove();
      lyricPrompt = null;
    }
    document.getElementById("mf-lyric-prompt")?.remove();
  }
  function showLyricPrompt() {
    if (windowType !== "main" || auxOpenState.lyric) return;
    if (document.getElementById("mf-lyric-prompt")) return;
    const lang = String(
      configCache?.["normal.language"] || navigator.language || "zh-CN"
    ).toLowerCase();
    const label = lang.startsWith("zh") ? "\u6253\u5F00\u684C\u9762\u6B4C\u8BCD" : "Open Desktop Lyrics";
    const mount = () => {
      const button = document.createElement("button");
      lyricPrompt = button;
      button.id = "mf-lyric-prompt";
      button.type = "button";
      button.title = label;
      button.textContent = `\u266A ${label}`;
      button.style.cssText = [
        "position:fixed",
        "right:18px",
        "bottom:92px",
        "z-index:2147482000",
        "display:flex",
        "align-items:center",
        "gap:6px",
        "height:36px",
        "padding:0 14px",
        "border-radius:999px",
        "border:1px solid var(--color-border-default, rgba(255,255,255,.16))",
        "background:var(--color-bg-popover, rgba(30,30,30,.92))",
        "color:var(--color-text-primary, #fff)",
        "box-shadow:var(--shadow-lg, 0 10px 30px rgba(0,0,0,.35))",
        'font:500 13px/1 system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif',
        "cursor:pointer",
        "backdrop-filter:blur(10px)"
      ].join(";");
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        removeLyricPrompt();
        openLyricWindow();
      });
      document.body.appendChild(button);
    };
    if (document.body) mount();
    else document.addEventListener("DOMContentLoaded", mount, { once: true });
  }
  function openLyricWindow() {
    if (auxOpenState.lyric) {
      focusAuxWindow("lyric");
      return;
    }
    const bounds = lyricBounds();
    const ref = window.open(
      "/lyric_window/index.html",
      LYRIC_WINDOW_NAME,
      windowFeatures(bounds.width, bounds.height, bounds.left, bounds.top)
    );
    if (ref) {
      lyricWindowRef.value = ref;
    } else {
      console.warn("[MusicFree Web] lyric window was blocked by the browser");
      showLyricPrompt();
    }
    void ensureConfig().then(() => {
      if (!lyricWindowRef.value || lyricWindowRef.value.closed) return;
      const next = lyricBounds();
      try {
        lyricWindowRef.value.resizeTo(next.width, next.height);
      } catch {
      }
    });
  }
  function closeLyricWindow() {
    removeLyricPrompt();
    if (windowType === "lyric") {
      window.close();
      return;
    }
    try {
      if (lyricWindowRef.value && !lyricWindowRef.value.closed) {
        lyricWindowRef.value.close();
      }
    } catch {
    }
    lyricWindowRef.value = null;
    windowChannel.postMessage({ type: "close", target: "lyric" });
  }
  function openMiniWindow() {
    if (auxOpenState.minimode) {
      focusAuxWindow("minimode");
      return;
    }
    const bounds = miniBounds();
    const ref = window.open(
      "/minimode_window/index.html",
      MINIMODE_WINDOW_NAME,
      windowFeatures(bounds.width, bounds.height, bounds.left, bounds.top) + ",resizable=no"
    );
    if (ref) {
      miniWindowRef.value = ref;
    } else {
      console.warn("[MusicFree Web] minimode window was blocked by the browser");
    }
  }
  function closeMiniWindow() {
    try {
      if (miniWindowRef.value && !miniWindowRef.value.closed) {
        miniWindowRef.value.close();
      }
    } catch {
    }
    miniWindowRef.value = null;
    windowChannel.postMessage({ type: "close", target: "minimode" });
  }
  function closeSelfWindow() {
    windowChannel.postMessage({
      type: "closed",
      target: windowType
    });
    window.close();
  }
  function handleConfigPatchForWindows(patch) {
    if (!patch || typeof patch !== "object") return;
    if (Object.prototype.hasOwnProperty.call(patch, "lyric.enableDesktopLyric")) {
      if (patch["lyric.enableDesktopLyric"]) {
        openLyricWindow();
      } else {
        closeLyricWindow();
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, "lyric.fontSize")) {
      const height = Math.max(92, Math.min(240, 60 + Number(patch["lyric.fontSize"]) * 2));
      if (windowType === "lyric") {
        try {
          window.resizeTo(window.outerWidth || 920, height);
        } catch {
        }
      } else {
        windowChannel.postMessage({
          type: "resize-lyric",
          height
        });
      }
    }
  }
  windowChannel.onmessage = (event) => {
    const data = event.data || {};
    if (data.type === "opened" && (data.target === "lyric" || data.target === "minimode")) {
      auxOpenState[data.target] = true;
      if (data.target === "lyric") removeLyricPrompt();
      return;
    }
    if (data.type === "closed" && (data.target === "lyric" || data.target === "minimode")) {
      auxOpenState[data.target] = false;
      if (data.target === "lyric") lyricWindowRef.value = null;
      if (data.target === "minimode") miniWindowRef.value = null;
      return;
    }
    if (data.type === "query-open") {
      if (windowType !== "main") {
        windowChannel.postMessage({ type: "opened", target: windowType });
      }
      return;
    }
    if (data.type === "close" && data.target === windowType && windowType !== "main") {
      window.close();
      return;
    }
    if (data.type === "focus" && data.target === windowType && windowType !== "main") {
      window.focus();
      return;
    }
    if (data.type === "resize-lyric" && windowType === "lyric") {
      try {
        window.resizeTo(window.outerWidth || 920, Number(data.height) || 120);
      } catch {
      }
    }
  };
  windowChannel.postMessage({ type: "opened", target: windowType });
  window.addEventListener("pagehide", () => {
    if (windowType !== "main") {
      windowChannel.postMessage({ type: "closed", target: windowType });
    }
  });
  if (windowType === "main") {
    windowChannel.postMessage({ type: "query-open" });
  }
  themeChannel.onmessage = (event) => {
    const data = event.data || {};
    if (data.type === "theme-switched") {
      dispatch(IPC7.THEME_SWITCHED, []);
    }
  };
  function keepThemeNodesLast() {
    const head = document.head;
    if (!head) return;
    const style = document.getElementById("themepack-style");
    if (!style) return;
    const compat = document.getElementById("themepack-style-compat");
    if (compat) {
      if (head.lastElementChild !== compat || compat.previousElementSibling !== style) {
        head.appendChild(style);
        head.appendChild(compat);
      }
    } else if (head.lastElementChild !== style) {
      head.appendChild(style);
    }
  }
  if (document.head) {
    const themeObserver = new MutationObserver(() => keepThemeNodesLast());
    themeObserver.observe(document.head, { childList: true });
    keepThemeNodesLast();
  }
  async function clearBrowserCaches() {
    try {
      if (typeof caches !== "undefined") {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
    } catch {
    }
  }
  function focusMainWindow() {
    if (windowType === "main") {
      window.focus();
      return;
    }
    if (window.opener && !window.opener.closed) {
      try {
        window.opener.focus();
        return;
      } catch {
      }
    }
    windowChannel.postMessage({ type: "focus", target: "main" });
  }
  function openHostFiles(path) {
    const url = `/host-files?path=${encodeURIComponent(path || "")}&token=${encodeURIComponent(token)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }
  var localInvokeHandlers = {
    [IPC.SHOW_OPEN_DIALOG]: (options) => showHostOpenDialog(options || {}),
    [IPC.SHOW_SAVE_DIALOG]: (options) => showHostSaveDialog(options || {}),
    [IPC.CHECK_UPDATE]: () => ({ version: appVersion }),
    [IPC.GET_CACHE_SIZE]: () => 0,
    [IPC.TAKE_OPENED_FILES]: () => [],
    [IPC.CENTER_WINDOW_HORIZONTALLY]: () => {
      const width = window.outerWidth || 920;
      const x = Math.max(
        0,
        Math.round((window.screen.availWidth - width) / 2) + (window.screen.availLeft || 0)
      );
      const y = window.screenY;
      try {
        window.moveTo(x, y);
      } catch {
      }
      return { x, y };
    },
    [IPC.SHOW_ITEM_IN_FOLDER]: (filePath) => {
      const parent = filePath ? filePath.replace(/[\\/][^\\/]*$/, "") || "/" : "/";
      openHostFiles(parent);
      return true;
    },
    [IPC3.GET_INFO]: () => ({
      port: Number(webInfo.port) || window.location.port,
      token
    }),
    [IPC2.GET_STATUS]: () => []
  };
  var dragState = null;
  function onDragMove(event) {
    if (!dragState) return;
    dragState.startX += event.movementX;
    dragState.startY += event.movementY;
    try {
      window.moveTo(dragState.winX + dragState.startX, dragState.winY + dragState.startY);
    } catch {
    }
  }
  function stopDrag() {
    dragState = null;
    window.removeEventListener("mousemove", onDragMove, true);
    window.removeEventListener("mouseup", stopDrag, true);
  }
  var localSendHandlers = {
    [IPC4.LOG]: () => {
    },
    [IPC.EXIT_APP]: () => {
      if (windowType !== "main") {
        closeSelfWindow();
      }
    },
    [IPC.CLEAR_CACHE]: () => {
      void clearBrowserCaches();
    },
    [IPC.MINIMIZE_WINDOW]: () => {
    },
    [IPC.SHOW_MAIN_WINDOW]: () => {
      focusMainWindow();
    },
    [IPC.TOGGLE_MAXIMIZE]: () => {
      try {
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        } else {
          void document.documentElement.requestFullscreen();
        }
      } catch {
      }
    },
    [IPC.TOGGLE_VISIBLE]: () => {
    },
    [IPC.IGNORE_MOUSE_EVENT]: () => {
    },
    [IPC.ENTER_MINIMODE]: () => {
      openMiniWindow();
    },
    [IPC.EXIT_MINIMODE]: () => {
      if (windowType === "minimode") {
        closeSelfWindow();
      } else {
        closeMiniWindow();
      }
    },
    [IPC.TOGGLE_MINIMODE]: () => {
      if (windowType === "minimode") {
        closeSelfWindow();
      } else if (auxOpenState.minimode || miniWindowRef.value && !miniWindowRef.value.closed) {
        closeMiniWindow();
      } else {
        openMiniWindow();
      }
    },
    [IPC.OPEN_EXTERNAL]: (url) => {
      if (typeof url === "string" && /^https?:\/\//i.test(url)) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    [IPC.OPEN_PATH]: (path) => {
      openHostFiles(path);
    },
    [IPC6.START_DRAG]: (offset) => {
      if (windowType === "main") return;
      dragState = {
        startX: 0,
        startY: 0,
        winX: window.screenX,
        winY: window.screenY
      };
      window.addEventListener("mousemove", onDragMove, true);
      window.addEventListener("mouseup", stopDrag, true);
    },
    [IPC6.STOP_DRAG]: () => {
      stopDrag();
    }
  };
  var ipcRenderer = {
    invoke(channel2, ...args) {
      const local = localInvokeHandlers[channel2];
      if (local) {
        try {
          return Promise.resolve(local(...args));
        } catch (error) {
          return Promise.reject(error);
        }
      }
      return backendInvoke(channel2, args);
    },
    send(channel2, ...args) {
      if (channel2 === IPC5.SET_APP_CONFIG) {
        const patch = args[0];
        mergeConfig(patch);
        handleConfigPatchForWindows(patch);
        backendSend(channel2, args);
        return;
      }
      if (channel2 === IPC5.RESET) {
        closeLyricWindow();
        backendSend(channel2, args);
        void ensureConfig();
        return;
      }
      if (channel2 === IPC5.UPDATE_APP_CONFIG) {
        backendSend(channel2, args);
        return;
      }
      const local = localSendHandlers[channel2];
      if (local) {
        try {
          local(...args);
        } catch (error) {
          console.error("[MusicFree Web] local IPC send failed", channel2, error);
        }
        return;
      }
      backendSend(channel2, args);
    },
    sendSync(channel2, ...args) {
      if (channel2 === "@infra/global-context/get-global-data") {
        return window.globalContext;
      }
      return void 0;
    },
    on(channel2, listener) {
      addListener(channel2, listener);
      return ipcRenderer;
    },
    once(channel2, listener) {
      addListener(channel2, listener, true);
      return ipcRenderer;
    },
    removeListener(channel2, listener) {
      removeListener(channel2, listener);
      return ipcRenderer;
    },
    removeAllListeners(channel2) {
      if (channel2) {
        listeners.delete(channel2);
        onceListeners.delete(channel2);
      } else {
        listeners.clear();
        onceListeners.clear();
      }
      return ipcRenderer;
    }
  };
  var contextBridge = {
    exposeInMainWorld(key, api2) {
      window[key] = api2;
    }
  };
  var webUtils = {
    getPathForFile(file) {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/upload?filename=${encodeURIComponent(file.name || "file")}`, false);
        xhr.setRequestHeader("x-mf-token", token);
        xhr.send(file);
        return xhr.status === 200 ? xhr.responseText : "";
      } catch {
        return "";
      }
    }
  };
  if (token) {
    const events = new EventSource(
      `/api/ipc/events?window=${encodeURIComponent(windowType)}&token=${encodeURIComponent(token)}`
    );
    events.onmessage = (event) => {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!payload || typeof payload.channel !== "string") return;
      const args = Array.isArray(payload.args) ? payload.args : [];
      if (payload.channel === IPC5.UPDATE_APP_CONFIG) {
        const patch = args[0];
        mergeConfig(patch);
        if (patch && typeof patch === "object" && Object.prototype.hasOwnProperty.call(patch, "lyric.enableDesktopLyric") && patch["lyric.enableDesktopLyric"] === false) {
          closeLyricWindow();
        }
        if (patch && typeof patch === "object" && Object.prototype.hasOwnProperty.call(patch, "lyric.fontSize")) {
          handleConfigPatchForWindows({ "lyric.fontSize": patch["lyric.fontSize"] });
        }
      }
      dispatch(payload.channel, args);
    };
    events.onerror = () => {
    };
  }
  void ensureConfig().then(() => {
    if (windowType !== "main") return;
    if (configCache?.["lyric.enableDesktopLyric"] !== true) return;
    const tryAutoOpen = () => {
      if (auxOpenState.lyric) return;
      openLyricWindow();
    };
    if (document.readyState === "complete") {
      setTimeout(tryAutoOpen, 900);
    } else {
      window.addEventListener("load", () => setTimeout(tryAutoOpen, 900), { once: true });
    }
  });

  // src/infra/globalContext/common/constant.ts
  var IPC8 = {
    GET_GLOBAL_DATA: "@infra/global-context/get-global-data"
  };
  var CONTEXT_BRIDGE_KEY5 = "globalContext";

  // src/infra/globalContext/preload.ts
  if (!globalThis.globalContext) {
    globalThis.globalContext = ipcRenderer.sendSync(IPC8.GET_GLOBAL_DATA);
  }
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY5, globalThis.globalContext);

  // src/infra/appConfig/preload.ts
  var mod = {
    syncConfig: () => ipcRenderer.invoke(IPC5.SYNC_APP_CONFIG),
    setConfig: (config) => ipcRenderer.send(IPC5.SET_APP_CONFIG, config),
    reset: () => ipcRenderer.send(IPC5.RESET),
    onConfigUpdate: (callback) => {
      const handler = (_event, patch, source) => {
        callback(patch, source);
      };
      ipcRenderer.on(IPC5.UPDATE_APP_CONFIG, handler);
      return () => {
        ipcRenderer.removeListener(IPC5.UPDATE_APP_CONFIG, handler);
      };
    }
  };
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY3, mod);

  // src/infra/appSync/common/constant.ts
  var CONTEXT_BRIDGE_KEY_AUXILIARY = "@infra/app-sync-auxiliary";

  // web/app-sync-aux.ts
  var webInfo2 = window.__MF_WEB__ || {};
  var windowType2 = webInfo2.windowType || "aux";
  var channel = new BroadcastChannel("musicfree-app-sync");
  var appState = {};
  var subscribedKeys = [];
  var stateListeners = /* @__PURE__ */ new Set();
  function sendSubscribe() {
    if (!subscribedKeys.length) return;
    channel.postMessage({
      type: "subscribe",
      windowType: windowType2,
      keys: subscribedKeys,
      timestamp: Date.now()
    });
  }
  channel.onmessage = (event) => {
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.type === "state" && message.target === windowType2) {
      const payload = message.payload && typeof message.payload === "object" ? message.payload : {};
      appState = { ...appState, ...payload };
      for (const listener of [...stateListeners]) {
        try {
          listener(appState, payload);
        } catch (error) {
          console.error("[appSync aux] state listener failed", error);
        }
      }
      return;
    }
    if (message.type === "main-ready") {
      sendSubscribe();
    }
  };
  function sendCommand(command, data) {
    channel.postMessage({
      type: "command",
      command,
      data,
      source: windowType2,
      timestamp: Date.now()
    });
  }
  function subscribeAppState(keys) {
    subscribedKeys = Array.isArray(keys) ? keys : [];
    sendSubscribe();
  }
  function getAppState() {
    return appState;
  }
  function onStateChange(cb) {
    stateListeners.add(cb);
    return () => {
      stateListeners.delete(cb);
    };
  }
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY_AUXILIARY, {
    sendCommand,
    subscribeAppState,
    getAppState,
    onStateChange
  });

  // src/infra/fsUtil/common/constant.ts
  var CONTEXT_BRIDGE_KEY6 = "@infra/fs-util";

  // web/fs-util-web.ts
  var webInfo3 = window.__MF_WEB__ || {};
  var token2 = webInfo3.token || "";
  async function api(path, body) {
    const response = await fetch(path, {
      method: body === void 0 ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "x-mf-token": token2
      },
      body: body === void 0 ? void 0 : JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || response.statusText || "File operation failed");
    }
    return data;
  }
  async function writeFile(filePath, data, options) {
    let payload = { path: filePath, encoding: options?.encoding || "utf8" };
    if (typeof data === "string") {
      payload.data = data;
    } else {
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      payload.dataBase64 = btoa(binary);
    }
    await api("/api/fs/write", payload);
  }
  async function readFile(filePath, encoding) {
    const data = await api("/api/fs/read", { path: filePath, encoding });
    if (encoding) return data.data;
    const binary = atob(data.dataBase64 || "");
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  async function isFile(filePath) {
    try {
      const data = await api("/api/fs/stat", { path: filePath });
      return !!data.isFile;
    } catch {
      return false;
    }
  }
  async function isFolder(filePath) {
    try {
      const data = await api("/api/fs/stat", { path: filePath });
      return !!data.isDirectory;
    } catch {
      return false;
    }
  }
  async function rimraf(filePath) {
    await api("/api/fs/remove", { path: filePath });
  }
  function addFileScheme(filePath) {
    const params = new URLSearchParams();
    params.set("path", filePath);
    params.set("token", token2);
    return `${window.location.origin}/api/local-file?${params.toString()}`;
  }
  function fileUrlToPath(fileUrl) {
    if (!fileUrl.startsWith("file:")) {
      throw new TypeError(`Expected a file: URL, got ${fileUrl}`);
    }
    const url = new URL(fileUrl);
    let value = decodeURIComponent(url.pathname);
    if (url.hostname && url.hostname !== "localhost") {
      value = `//${url.hostname}${value}`;
    }
    return value;
  }
  function getPathForFile(file) {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  }
  function normalizePath(filePath) {
    if (!filePath) return ".";
    const input = String(filePath).replace(/\\/g, "/");
    const isAbsolute = input.startsWith("/");
    const hadTrailingSlash = input.length > 1 && input.endsWith("/");
    const parts = input.split("/");
    const out = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (out.length && out[out.length - 1] !== "..") out.pop();
        else if (!isAbsolute) out.push("..");
      } else {
        out.push(part);
      }
    }
    let result = `${isAbsolute ? "/" : ""}${out.join("/")}`;
    if (!result) result = isAbsolute ? "/" : ".";
    if (hadTrailingSlash && result !== "/") result += "/";
    return result;
  }
  var mod2 = {
    writeFile,
    readFile,
    isFile,
    isFolder,
    rimraf,
    addFileScheme,
    fileUrlToPath,
    getPathForFile,
    normalizePath,
    pathSep: "/"
  };
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY6, mod2);

  // src/infra/i18n/common/constant.ts
  var IPC9 = {
    SETUP: "@infra/i18n/setup",
    CHANGE_LANG: "@infra/i18n/change-lang"
  };
  var CONTEXT_BRIDGE_KEY7 = "@infra/i18n";

  // src/infra/i18n/preload.ts
  var mod3 = {
    setupLanguage: () => ipcRenderer.invoke(IPC9.SETUP),
    changeLanguage: (lang) => ipcRenderer.invoke(IPC9.CHANGE_LANG, lang)
  };
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY7, mod3);

  // src/infra/logger/preload.ts
  var mod4 = {
    log: (entry) => ipcRenderer.send(IPC4.LOG, entry)
  };
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY2, mod4);

  // src/infra/systemUtil/preload.ts
  var mod5 = {
    app: {
      exitApp: () => ipcRenderer.send(IPC.EXIT_APP),
      getCacheSize: () => ipcRenderer.invoke(IPC.GET_CACHE_SIZE),
      clearCache: () => ipcRenderer.send(IPC.CLEAR_CACHE),
      checkUpdate: () => ipcRenderer.invoke(IPC.CHECK_UPDATE),
      takeOpenedFiles: () => ipcRenderer.invoke(IPC.TAKE_OPENED_FILES),
      onOpenFiles: (callback) => {
        ipcRenderer.on(IPC.OPEN_FILES, (_evt, paths) => callback(paths));
      }
    },
    window: {
      minimizeWindow: (skipTaskBar) => ipcRenderer.send(IPC.MINIMIZE_WINDOW, { skipTaskBar }),
      showMainWindow: () => ipcRenderer.send(IPC.SHOW_MAIN_WINDOW),
      toggleMaximize: () => ipcRenderer.send(IPC.TOGGLE_MAXIMIZE),
      toggleVisible: () => ipcRenderer.send(IPC.TOGGLE_VISIBLE),
      ignoreMouseEvent: (ignore) => ipcRenderer.send(IPC.IGNORE_MOUSE_EVENT, ignore),
      enterMinimode: () => ipcRenderer.send(IPC.ENTER_MINIMODE),
      exitMinimode: () => ipcRenderer.send(IPC.EXIT_MINIMODE),
      toggleMinimode: () => ipcRenderer.send(IPC.TOGGLE_MINIMODE),
      centerWindowHorizontally: () => ipcRenderer.invoke(IPC.CENTER_WINDOW_HORIZONTALLY)
    },
    shell: {
      openExternal: (url) => ipcRenderer.send(IPC.OPEN_EXTERNAL, url),
      openPath: (path) => ipcRenderer.send(IPC.OPEN_PATH, path),
      showItemInFolder: (path) => ipcRenderer.invoke(IPC.SHOW_ITEM_IN_FOLDER, path)
    },
    dialog: {
      showOpenDialog: (options) => ipcRenderer.invoke(IPC.SHOW_OPEN_DIALOG, options),
      showSaveDialog: (options) => ipcRenderer.invoke(IPC.SHOW_SAVE_DIALOG, options)
    }
  };
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod5);

  // src/infra/themepack/common/themeCompat.ts
  var LEGACY_VARS = [
    "textColor",
    "textSecondaryColor",
    "primaryColor",
    "backgroundColor",
    "backdropColor",
    "dividerColor",
    "maskColor",
    "listHoverColor",
    "listActiveColor",
    "placeholderColor",
    "successColor",
    "dangerColor",
    "infoColor"
  ];
  var SCRIM_TOKEN = "--color-bg-content-scrim";
  var MAX_NESTING = 64;
  var COMMENT = /\/\*[\s\S]*?(\*\/|$)/g;
  var IDENT_CHAR = /[\w-]/;
  function splitSelectorList(selector) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
      const ch = selector[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (ch === "," && depth === 0) {
        parts.push(selector.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(selector.slice(start));
    return parts;
  }
  function isRootSelector(selector) {
    return splitSelectorList(selector).some((part) => {
      const compound = part.trim();
      return compound !== "" && /^(html)?(:root)*$/i.test(compound);
    });
  }
  function unescapeIdent(name) {
    return name.replace(/\\([0-9a-fA-F]{1,6})(\r\n|[ \t\n\r\f])?|\\([\s\S])/g, (_, hex, __, ch) => {
      if (!hex) return ch;
      const code = parseInt(hex, 16);
      const valid = code > 0 && code <= 1114111 && (code < 55296 || code > 57343);
      return String.fromCodePoint(valid ? code : 65533);
    });
  }
  function scanDeclarations(css) {
    const result = { all: /* @__PURE__ */ new Set(), root: /* @__PURE__ */ new Set() };
    const stack = [];
    let segmentStart = 0;
    let parenDepth = 0;
    const flushDeclaration = (end) => {
      if (stack.length > 0) {
        const text = css.slice(segmentStart, end).replace(COMMENT, " ");
        const colon = text.indexOf(":");
        const name = colon > 0 ? unescapeIdent(text.slice(0, colon).trim()) : "";
        if (name.startsWith("--")) {
          result.all.add(name);
          if (stack[stack.length - 1]) result.root.add(name);
        }
      }
      segmentStart = end + 1;
    };
    for (let i = 0; i < css.length; i++) {
      const ch = css[i];
      if (ch === "/" && css[i + 1] === "*") {
        const close = css.indexOf("*/", i + 2);
        if (close === -1) break;
        i = close + 1;
        continue;
      }
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < css.length && css[j] !== ch && css[j] !== "\n") {
          j += css[j] === "\\" ? 2 : 1;
        }
        i = j;
        continue;
      }
      if (ch === "(") {
        const isUrl = css.slice(Math.max(0, i - 3), i).toLowerCase() === "url" && !IDENT_CHAR.test(css[i - 4] ?? "") && !/^\s*["']/.test(css.slice(i + 1, i + 64));
        if (isUrl) {
          let j = i + 1;
          while (j < css.length && css[j] !== ")") j += css[j] === "\\" ? 2 : 1;
          i = j;
          continue;
        }
        parenDepth++;
        continue;
      }
      if (ch === ")") {
        parenDepth = Math.max(0, parenDepth - 1);
        continue;
      }
      if (parenDepth > 0) continue;
      if (ch === "{") {
        const selector = css.slice(segmentStart, i).replace(COMMENT, "").trim();
        const parentRoot = stack.length > 0 && stack[stack.length - 1];
        stack.push(isRootSelector(selector) || selector.startsWith("@") && parentRoot);
        if (stack.length > MAX_NESTING) throw new Error("Theme CSS nests too deeply");
        segmentStart = i + 1;
      } else if (ch === "}") {
        flushDeclaration(i);
        stack.pop();
      } else if (ch === ";") {
        flushDeclaration(i);
      }
    }
    flushDeclaration(css.length);
    return result;
  }
  function legacyVarsOf(declared) {
    if ([...declared.all].some((name) => name.startsWith("--color-"))) return [];
    return LEGACY_VARS.filter((name) => declared.root.has(`--${name}`));
  }
  var DEFAULTS = {
    textColor: "rgb(255 255 255)",
    primaryColor: "rgb(52 211 153)",
    backgroundColor: "rgb(18 18 18)",
    maskColor: "rgb(0 0 0 / 0.6)",
    placeholderColor: "rgb(39 39 42)",
    successColor: "rgb(110 231 183)",
    dangerColor: "rgb(239 68 68 / 0.8)",
    infoColor: "rgb(34 211 238)"
  };
  var legacy = (name, fallback = DEFAULTS[name]) => `var(--${name}, ${fallback})`;
  var mixVar = (name, percent, other = "transparent") => `color-mix(in srgb, var(${name}) ${percent}%, ${other})`;
  var mixToken = (token3, percent, other) => mixVar(`--color-${token3}`, percent, other);
  var CONTRAST_VAR = "--mf-compat-contrast";
  var linear = (channel2) => `pow(clamp(0, ${channel2} / 255, 1), 2.2)`;
  var LUMA = `(0.2126 * ${linear("r")} + 0.7152 * ${linear("g")} + 0.0722 * ${linear("b")})`;
  var CONTRAST_CHANNEL = `round(clamp(0, (0.179 - ${LUMA}) * 100000, 255), 255)`;
  var contrastOf = (color) => `rgb(from ${color} ${CONTRAST_CHANNEL} ${CONTRAST_CHANNEL} ${CONTRAST_CHANNEL} / 1)`;
  var CONTRAST_VALUE = contrastOf("var(--color-text-primary)");
  var SUPPORTS = "(color: color-mix(in srgb, red, blue)) and (color: rgb(from red r g b)) and (width: round(1px, 1px)) and (opacity: pow(1, 2))";
  var SURFACE_VAR = "--mf-compat-surface";
  var DEFAULT_CONTENT_SCRIM = `rgb(from var(${CONTRAST_VAR}) r g b / 0.35)`;
  function legacyMapping() {
    const lines = [];
    const set = (token3, value) => lines.push(`--color-${token3}: ${value};`);
    set("text-primary", legacy("textColor", contrastOf("var(--color-bg-base)")));
    set("text-secondary", legacy("textSecondaryColor", mixToken("text-primary", 75)));
    set("text-muted", mixToken("text-primary", 60));
    set("text-placeholder", mixToken("text-primary", 50));
    set("text-disabled", mixToken("text-primary", 30));
    set("fill-neutral", mixToken("text-primary", 10));
    set("fill-neutral-hover", mixToken("text-primary", 16));
    set("fill-subtle", mixToken("text-primary", 5));
    set("fill-subtle-hover", mixToken("text-primary", 10));
    set("fill-neutral-active", mixToken("text-primary", 20));
    set("border-default", mixToken("text-primary", 8));
    set("border-strong", mixToken("text-primary", 16));
    set("border-focus", mixToken("text-primary", 20));
    set("border-subtle", legacy("dividerColor", mixToken("text-primary", 5)));
    set("bg-surface", legacy("listHoverColor", mixToken("text-primary", 4)));
    set("bg-surface-raised", legacy("listActiveColor", mixToken("text-primary", 8)));
    set("fill-brand", legacy("primaryColor"));
    set("fill-brand-hover", mixToken("fill-brand", 85));
    set("fill-brand-muted", mixToken("fill-brand", 15));
    set("text-brand", "var(--color-fill-brand)");
    set("border-brand", mixToken("fill-brand", 30));
    set("bg-base", legacy("backgroundColor"));
    set("bg-fullscreen", "var(--color-bg-base)");
    lines.push(`${SURFACE_VAR}: ${mixToken("bg-base", 60, `var(${CONTRAST_VAR})`)};`);
    set("bg-sidebar", mixVar(SURFACE_VAR, 50));
    set("bg-player", mixVar(SURFACE_VAR, 85));
    set("bg-modal", `var(--backdropColor, var(${SURFACE_VAR}))`);
    set("bg-popover", mixToken("bg-modal", 97));
    set("bg-drawer", mixToken("bg-modal", 95));
    set("bg-overlay", legacy("maskColor"));
    set("bg-placeholder", legacy("placeholderColor"));
    set("status-success-text", legacy("successColor"));
    set("status-info-text", legacy("infoColor"));
    set("status-info-border", mixToken("status-info-text", 30));
    set("status-danger-text", legacy("dangerColor"));
    set("status-danger-fill", legacy("dangerColor", "rgb(239 68 68)"));
    set("status-danger-border", mixToken("status-danger-fill", 20));
    set("status-danger-bg", mixToken("status-danger-fill", 10));
    return lines;
  }
  function themeCompatCss(css, options) {
    let declared;
    try {
      declared = scanDeclarations(css);
    } catch {
      return "";
    }
    const isLegacy = legacyVarsOf(declared).length > 0;
    const lines = isLegacy ? legacyMapping() : [];
    if ((isLegacy || options.hasIframe) && !declared.root.has(SCRIM_TOKEN)) {
      lines.push(`${SCRIM_TOKEN}: ${DEFAULT_CONTENT_SCRIM};`);
    }
    if (lines.length === 0) return "";
    lines.unshift(`${CONTRAST_VAR}: ${CONTRAST_VALUE};`);
    return [
      "/* MusicFree: theme compatibility */",
      `@supports ${SUPPORTS} {`,
      "    :root:root {",
      ...lines.map((line) => `        ${line}`),
      "    }",
      "}",
      ""
    ].join("\n");
  }

  // src/infra/themepack/preload/compatStyle.ts
  var COMPAT_STYLE_NODE_ID = "themepack-style-compat";
  function injectCompatStyle(themeStyleNode, rawCss, hasIframe) {
    let node = document.getElementById(COMPAT_STYLE_NODE_ID);
    if (!node) {
      node = document.createElement("style");
      node.id = COMPAT_STYLE_NODE_ID;
    }
    node.textContent = themeCompatCss(rawCss, { hasIframe });
    const compatNode = node;
    const place = () => {
      if (compatNode.previousElementSibling !== themeStyleNode) themeStyleNode.after(compatNode);
    };
    if (themeStyleNode.isConnected) {
      place();
    } else {
      document.addEventListener("DOMContentLoaded", place, { once: true });
    }
  }
  function removeCompatStyle() {
    document.getElementById(COMPAT_STYLE_NODE_ID)?.remove();
  }
  function syncCompatStyle(themeStyleNode, rawCss, hasIframe) {
    if (themeStyleNode) {
      injectCompatStyle(themeStyleNode, rawCss, hasIframe);
    } else {
      removeCompatStyle();
    }
  }

  // src/infra/themepack/preload/auxiliary.ts
  function injectCssFromCache() {
    if (!document.head) {
      document.addEventListener("DOMContentLoaded", injectCssFromCache, { once: true });
      return;
    }
    let styleNode = document.getElementById(THEMEPACK_STYLE_NODE_ID);
    const cache = readCache();
    if (cache === null) {
      styleNode?.remove();
      styleNode = null;
    } else {
      if (!styleNode) {
        styleNode = document.createElement("style");
        styleNode.id = THEMEPACK_STYLE_NODE_ID;
        document.head.appendChild(styleNode);
      }
      styleNode.textContent = cache.css;
    }
    syncCompatStyle(styleNode, cache?.css ?? "", !!cache?.hasIframe);
  }
  function readCache() {
    const raw = localStorage.getItem(THEMEPACK_STORAGE_KEY);
    if (!raw) return null;
    try {
      const cache = JSON.parse(raw);
      return { css: String(cache.css || ""), hasIframe: !!cache.hasIframe };
    } catch {
      return null;
    }
  }
  injectCssFromCache();
  ipcRenderer.on(IPC7.THEME_SWITCHED, () => {
    injectCssFromCache();
  });

  // src/infra/windowDrag/preload.ts
  var mod6 = {
    /** 通知主进程开始拖拽，传入鼠标相对窗口的初始偏移 */
    startDrag: (offset) => ipcRenderer.send(IPC6.START_DRAG, offset),
    /** 通知主进程停止拖拽 */
    stopDrag: () => ipcRenderer.send(IPC6.STOP_DRAG)
  };
  contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY4, mod6);
})();
//# sourceMappingURL=web-preload-aux.js.map
