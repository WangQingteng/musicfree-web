/**
 * Host filesystem dialogs for the browser UI.
 *
 * Electron's showOpenDialog/showSaveDialog work on the host. In the web build
 * the browser cannot open a host folder picker, so we draw a small picker in a
 * shadow root and talk to the backend's /api/fs endpoints.
 */

interface IBrowserOpenOptions {
    title?: string;
    buttonLabel?: string;
    defaultPath?: string;
    filters?: Array<{ name?: string; extensions?: string[] }>;
    properties?: string[];
}

interface IBrowserSaveOptions {
    title?: string;
    buttonLabel?: string;
    defaultPath?: string;
    filters?: Array<{ name?: string; extensions?: string[] }>;
}

const STYLE = `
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

function iconFolder(): string {
    return '<svg class="mf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
}

function iconFile(): string {
    return '<svg class="mf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
}

function joinPath(dir: string, name: string): string {
    if (!dir) return name;
    return dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
}

function parentPath(path: string): string {
    if (!path || path === '/') return '/';
    const trimmed = path.replace(/\/+$/, '');
    const index = trimmed.lastIndexOf('/');
    return index <= 0 ? '/' : trimmed.slice(0, index);
}

function baseName(path: string): string {
    const trimmed = path.replace(/\/+$/, '');
    const index = trimmed.lastIndexOf('/');
    return index < 0 ? trimmed : trimmed.slice(index + 1);
}

function apiToken(): string {
    return ((window as any).__MF_WEB__ || {}).token || '';
}

async function apiFetch(path: string, init?: RequestInit) {
    const response = await fetch(path, {
        ...(init || {}),
        headers: {
            ...(init?.headers || {}),
            'x-mf-token': apiToken(),
        },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data?.error || response.statusText || 'Request failed');
    }
    return data;
}

function extensionsFrom(options: { filters?: Array<{ extensions?: string[] }> }): string[] {
    const result: string[] = [];
    for (const filter of options.filters || []) {
        for (const extension of filter.extensions || []) {
            if (extension === '*' || extension === '.*') return [];
            result.push(extension.toLowerCase().replace(/^\./, ''));
        }
    }
    return result;
}

async function createPicker(
    kind: 'open' | 'save',
    options: IBrowserOpenOptions | IBrowserSaveOptions
): Promise<{ canceled: boolean; filePaths?: string[]; filePath?: string }> {
    const properties = (options as IBrowserOpenOptions).properties || ['openFile'];
    const openDirectory = kind === 'open' && properties.includes('openDirectory');

    return new Promise((resolve) => {
        const previousFocus = document.activeElement as HTMLElement | null;
        const host = document.createElement('div');
        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = STYLE;
        shadow.appendChild(style);

        document.documentElement.appendChild(host);

        const stop = (event: Event) => event.stopPropagation();
        host.addEventListener('keydown', stop);
        host.addEventListener('keyup', stop);
        host.addEventListener('pointerdown', stop);
        host.addEventListener('mousedown', stop);
        host.addEventListener('click', stop);

        // Build after setting up the event shielding above.
        const wrapper = document.createElement('div');
        wrapper.className = 'mf-overlay';
        wrapper.innerHTML = `
            <div class="mf-dialog" role="dialog" aria-modal="true" aria-label="${kind === 'save' ? '保存文件' : '选择文件'}" tabindex="-1">
                <div class="mf-head">
                    <h3>${escapeText(options.title || (kind === 'save' ? '保存文件' : openDirectory ? '选择文件夹' : '选择文件'))}</h3>
                    <button class="mf-close" type="button" aria-label="关闭" title="关闭">×</button>
                </div>
                <div class="mf-path-row">
                    <button class="mf-mini-btn mf-up" type="button" title="上一级">↑</button>
                    <input class="mf-path-input" type="text" value="加载中..." spellcheck="false" autocomplete="off" aria-label="当前目录">
                    <button class="mf-mini-btn mf-go" type="button">转到</button>
                </div>
                <div class="mf-roots"></div>
                <div class="mf-listing-wrap">
                    <div class="mf-listing"></div>
                </div>
                ${kind === 'save' ? '<div class="mf-save-row"><label>文件名</label><input class="mf-path-input mf-filename" type="text" spellcheck="false" autocomplete="off"></div>' : ''}
                <div class="mf-foot">
                    <span class="mf-status"></span>
                    <button class="mf-btn-secondary mf-cancel" type="button">取消</button>
                    <button class="mf-btn-primary mf-confirm" type="button">${escapeText(options.buttonLabel || (kind === 'save' ? '保存' : openDirectory ? '选择文件夹' : '选择'))}</button>
                </div>
            </div>
        `;
        shadow.appendChild(wrapper);

        const dialog = wrapper.querySelector('.mf-dialog') as HTMLElement;
        const pathInput = wrapper.querySelector('.mf-path-input:not(.mf-filename)') as HTMLInputElement;
        const filenameInput = wrapper.querySelector('.mf-filename') as HTMLInputElement | null;
        const listing = wrapper.querySelector('.mf-listing') as HTMLElement;
        const rootsEl = wrapper.querySelector('.mf-roots') as HTMLElement;
        const statusEl = wrapper.querySelector('.mf-status') as HTMLElement;
        const confirmButton = wrapper.querySelector('.mf-confirm') as HTMLButtonElement;
        const upButton = wrapper.querySelector('.mf-up') as HTMLButtonElement;
        const goButton = wrapper.querySelector('.mf-go') as HTMLButtonElement;
        const closeButton = wrapper.querySelector('.mf-close') as HTMLButtonElement;
        const cancelButton = wrapper.querySelector('.mf-cancel') as HTMLButtonElement;

        let currentPath = '';
        let selectedPath = '';
        let roots: any = null;

        function escapeText(value: string): string {
            return value.replace(/[&<>"']/g, (char) => {
                return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!;
            });
        }

        function cleanup(result: { canceled: boolean; filePaths?: string[]; filePath?: string }) {
            host.remove();
            if (previousFocus && previousFocus.isConnected) {
                try {
                    previousFocus.focus();
                } catch {
                    /* ignore */
                }
            }
            resolve(result);
        }

        function cancel() {
            cleanup(kind === 'save' ? { canceled: true, filePath: '' } : { canceled: true, filePaths: [] });
        }

        function formatSize(size: number): string {
            if (!Number.isFinite(size)) return '';
            if (size < 1024) return `${size} B`;
            if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
            if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
            return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
        }

        async function navigate(path: string) {
            const target = path.trim() || '/';
            statusEl.textContent = '正在读取…';
            try {
                const data = await apiFetch(`/api/fs/list?path=${encodeURIComponent(target)}`);
                currentPath = data.path;
                selectedPath = '';
                pathInput.value = currentPath;
                renderListing(data);
                statusEl.textContent = '';
            } catch (error: any) {
                statusEl.textContent = error?.message || '无法读取该目录';
            }
        }

        let currentData: any = null;

        function renderListing(data: any) {
            currentData = data;
            listing.innerHTML = '';
            const extensions = kind === 'open' && !openDirectory ? extensionsFrom(options) : [];
            const directories = (data.directories || []).filter((entry: any) => !entry.name.startsWith('.'));
            const files = (data.files || []).filter((entry: any) => {
                if (entry.name.startsWith('.')) return false;
                if (extensions.length) {
                    const ext = entry.name.includes('.')
                        ? entry.name.split('.').pop()!.toLowerCase()
                        : '';
                    return extensions.includes(ext);
                }
                return true;
            });

            for (const entry of directories) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'mf-row';
                button.dataset.path = entry.path;
                button.dataset.kind = 'directory';
                button.innerHTML = `${iconFolder()}<span class="mf-name">${escapeText(entry.name)}</span><span class="mf-meta">文件夹</span>`;
                button.addEventListener('click', () => navigate(entry.path));
                listing.appendChild(button);
            }

            if (!openDirectory) {
                for (const entry of files) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'mf-row';
                    button.dataset.path = entry.path;
                    button.dataset.kind = 'file';
                    button.innerHTML = `${iconFile()}<span class="mf-name">${escapeText(entry.name)}</span><span class="mf-meta">${formatSize(entry.size)}</span>`;
                    button.addEventListener('click', () => {
                        selectedPath = entry.path;
                        listing.querySelectorAll('.mf-row.is-selected').forEach((node) => node.classList.remove('is-selected'));
                        button.classList.add('is-selected');
                        if (kind === 'save' && filenameInput) {
                            filenameInput.value = entry.name;
                        }
                        if (kind === 'save') {
                            filenameInput!.value = entry.name;
                        }
                        updateConfirm();
                    });
                    button.addEventListener('dblclick', () => {
                        selectedPath = entry.path;
                        confirm();
                    });
                    listing.appendChild(button);
                }
            }

            if (!listing.children.length) {
                const empty = document.createElement('div');
                empty.className = 'mf-empty';
                empty.textContent = openDirectory ? '这个文件夹是空的' : '这个文件夹里没有文件';
                listing.appendChild(empty);
            }
            updateConfirm();
        }

        function updateConfirm() {
            if (kind === 'open') {
                confirmButton.disabled = openDirectory ? false : !selectedPath;
                if (openDirectory) {
                    statusEl.textContent = currentPath;
                } else {
                    statusEl.textContent = selectedPath || '请选择文件';
                }
            } else {
                statusEl.textContent = currentPath;
            }
        }

        function confirm() {
            if (kind === 'open') {
                if (openDirectory) {
                    cleanup({ canceled: false, filePaths: [currentPath] });
                } else if (selectedPath) {
                    cleanup({ canceled: false, filePaths: [selectedPath] });
                }
                return;
            }
            const filename = filenameInput ? filenameInput.value.trim() : '';
            if (!filename) {
                statusEl.textContent = '请输入文件名';
                filenameInput?.focus();
                return;
            }
            cleanup({ canceled: false, filePath: joinPath(currentPath, filename) });
        }

        // Determine the initial path / name.
        const defaultPath = options.defaultPath || '';
        let startPath = defaultPath;
        let startName = '';
        if (kind === 'save') {
            if (startPath && /[\\/]/.test(startPath)) {
                startName = baseName(startPath);
                startPath = startPath.slice(0, startPath.length - startName.length).replace(/[\\/]$/, '');
                if (!startPath) startPath = '/';
            } else if (startPath) {
                startName = startPath;
                startPath = '';
            }
            if (filenameInput) filenameInput.value = startName || 'MusicFreeBackup.json';
        }

        // Event wiring.
        pathInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                navigate(pathInput.value);
            }
        });
        upButton.addEventListener('click', () => navigate(parentPath(currentPath)));
        goButton.addEventListener('click', () => navigate(pathInput.value));
        confirmButton.addEventListener('click', confirm);
        cancelButton.addEventListener('click', cancel);
        closeButton.addEventListener('click', cancel);
        wrapper.addEventListener('mousedown', (event) => {
            if (event.target === wrapper) {
                cancel();
            }
        });
        document.addEventListener(
            'keydown',
            function onKey(event) {
                if (!host.isConnected) {
                    document.removeEventListener('keydown', onKey, true);
                    return;
                }
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancel();
                }
            },
            true
        );
        if (filenameInput) {
            filenameInput.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    confirm();
                }
            });
        }

        (async () => {
            try {
                roots = await apiFetch('/api/fs/roots');
            } catch {
                roots = null;
            }
            if (roots) {
                const rootDefs = [
                    { label: '主目录', path: roots.home },
                    { label: '数据目录', path: roots.userData },
                    { label: '下载目录', path: roots.downloadDir },
                    { label: '根目录', path: roots.root || '/' },
                ];
                rootsEl.innerHTML = '';
                for (const item of rootDefs) {
                    if (!item.path) continue;
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = item.label;
                    button.addEventListener('click', () => navigate(item.path));
                    rootsEl.appendChild(button);
                }
            }
            if (startPath) {
                await navigate(startPath);
                if (statusEl.textContent.includes('无法读取')) {
                    await navigate(roots?.home || '/');
                }
            } else {
                await navigate(roots?.home || '/');
            }
            if (kind === 'open' && !openDirectory && defaultPath && currentData) {
                // If defaultPath was a file inside the current directory, select it.
                const name = baseName(defaultPath);
                const row = Array.from(listing.querySelectorAll<HTMLElement>('.mf-row')).find(
                    (element) => baseName(element.dataset.path || '') === name
                );
                if (row) {
                    row.click();
                }
            }
            (filenameInput || pathInput || dialog).focus();
        })();
    });
}

export function showHostOpenDialog(options: IBrowserOpenOptions) {
    return createPicker('open', options || {});
}

export function showHostSaveDialog(options: IBrowserSaveOptions) {
    return createPicker('save', options || {});
}
