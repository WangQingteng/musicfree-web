/**
 * Host-side theme pack manager.
 *
 * Mirrors the filesystem half of MusicFreeDesktop's themepack preload. The
 * browser bridge talks to this over HTTP; CSS is rewritten so `@/...` asset
 * aliases point at authenticated theme-asset URLs instead of file:// URLs.
 */
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import yauzl from 'yauzl';
import axios from 'axios';
import { runtime } from './runtime';
import {
    BUILTIN_THEME_DIR_NAME,
    THEMEPACK_DIR_NAME,
} from '@infra/themepack/common/constant';
import { isLegacyThemeCss } from '@infra/themepack/common/themeCompat';

const userThemeRoot = path.resolve((globalThis as any).globalContext.appPath.userData, THEMEPACK_DIR_NAME);
const builtinThemeRoot = path.resolve(
    (globalThis as any).globalContext.appPath.res,
    BUILTIN_THEME_DIR_NAME
);

let baseDirEnsured = false;

function isSubPath(targetPath: string, parentDir: string): boolean {
    const normalizedBase = path.normalize(parentDir) + path.sep;
    const normalizedTarget = path.normalize(targetPath);
    return normalizedTarget.startsWith(normalizedBase);
}

function validateThemePackPath(themePackPath: string): boolean {
    return (
        isSubPath(themePackPath, userThemeRoot) ||
        isSubPath(themePackPath, builtinThemeRoot)
    );
}

function isBuiltinThemePath(themePackPath: string): boolean {
    return isSubPath(themePackPath, builtinThemeRoot);
}

function md5(content: string): string {
    return crypto.createHash('md5').update(content).digest('hex');
}

function encodeThemeBase(dir: string): string {
    return Buffer.from(path.resolve(dir), 'utf8').toString('base64url');
}

export function decodeThemeBase(id: string): string | null {
    try {
        return Buffer.from(id, 'base64url').toString('utf8');
    } catch {
        return null;
    }
}

export function isThemeRootPath(dir: string): boolean {
    return isSubPath(dir, userThemeRoot) || isSubPath(dir, builtinThemeRoot);
}

async function ensureBaseDir(): Promise<void> {
    if (baseDirEnsured) return;
    try {
        const stat = await fsp.stat(userThemeRoot);
        if (!stat.isDirectory()) {
            await fsp.rm(userThemeRoot, { recursive: true, force: true });
            await fsp.mkdir(userThemeRoot, { recursive: true });
        }
    } catch {
        await fsp.mkdir(userThemeRoot, { recursive: true });
    }
    baseDirEnsured = true;
}

function themeAssetBase(themePackPath: string): string {
    return `/api/theme-asset/${runtime.token}/${encodeThemeBase(themePackPath)}`;
}

function safeAssetUrl(themePackPath: string, rawPath: string): string | null {
    const relative = rawPath.startsWith('@/') ? rawPath.slice(2) : rawPath;
    const resolved = path.resolve(themePackPath, relative);
    if (!isSubPath(resolved, themePackPath)) return null;
    const relativePath = path.relative(themePackPath, resolved);
    const encoded = relativePath
        .split(path.sep)
        .filter(Boolean)
        .map((part) => encodeURIComponent(part))
        .join('/');
    return `${themeAssetBase(themePackPath)}/${encoded}`;
}

function replaceAlias(rawText: string, themePackPath: string): string {
    const pattern =
        /(?:url\(\s*['"]?)(@\/[^)'"\s]*)(?:['"]?\s*\))|(?:(?:src|href)\s*=\s*['"])(@\/[^'"]*)['"]/gi;
    const importPattern = /@import\s+['"](@\/[^'"]*)['"];?/gi;

    const replaceMatch = (match: string, ...groups: (string | undefined)[]) => {
        const rawPath = groups.find((g) => g !== undefined) ?? '';
        const url = rawPath ? safeAssetUrl(themePackPath, rawPath) : null;
        if (!url) return match;
        return match.replace(rawPath, url);
    };

    return rawText.replace(pattern, replaceMatch).replace(importPattern, replaceMatch);
}

function extractZip(zipPath: string, targetDir: string): Promise<void> {
    return new Promise((resolve, reject) => {
        yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
            if (err || !zipfile) {
                reject(err ?? new Error('Failed to open zip'));
                return;
            }
            let pending = 0;
            let ended = false;
            const checkDone = () => {
                if (ended && pending === 0) resolve();
            };
            zipfile.on('error', reject);
            zipfile.on('entry', (entry: any) => {
                const entryPath = path.resolve(targetDir, entry.fileName);
                if (
                    !entryPath.startsWith(path.resolve(targetDir) + path.sep) &&
                    entryPath !== path.resolve(targetDir)
                ) {
                    zipfile.readEntry();
                    return;
                }
                if (/\/$/.test(entry.fileName)) {
                    fsp
                        .mkdir(entryPath, { recursive: true })
                        .then(() => zipfile.readEntry())
                        .catch(reject);
                } else {
                    pending++;
                    fsp
                        .mkdir(path.dirname(entryPath), { recursive: true })
                        .then(() => {
                            zipfile.openReadStream(entry, (streamErr: any, readStream: any) => {
                                if (streamErr || !readStream) {
                                    reject(streamErr ?? new Error('Failed to open read stream'));
                                    return;
                                }
                                const writeStream = fs.createWriteStream(entryPath);
                                readStream.pipe(writeStream);
                                writeStream.on('finish', () => {
                                    pending--;
                                    checkDone();
                                });
                                writeStream.on('error', reject);
                                readStream.on('error', reject);
                                zipfile.readEntry();
                            });
                        })
                        .catch(reject);
                }
            });
            zipfile.on('end', () => {
                ended = true;
                checkDone();
            });
            zipfile.readEntry();
        });
    });
}

export async function parseThemePack(
    themePackPath: string,
    builtin = false
): Promise<any | null> {
    try {
        if (!themePackPath) return null;
        const configPath = path.resolve(themePackPath, 'config.json');
        const rawConfig = await fsp.readFile(configPath, 'utf-8');
        const config = JSON.parse(rawConfig);
        if (!config.name) return null;
        const hash = md5(rawConfig);
        const normalize = (value: any) => {
            if (!value) return value;
            if (typeof value !== 'string') return value;
            if (value.startsWith('#') || /^https?:\/\//i.test(value)) return value;
            return safeAssetUrl(themePackPath, value) || undefined;
        };
        return {
            ...config,
            preview: normalize(config.preview),
            thumb: normalize(config.thumb),
            path: themePackPath,
            hash,
            assetBase: themeAssetBase(themePackPath),
            ...(builtin || isBuiltinThemePath(themePackPath) ? { builtin: true } : {}),
        };
    } catch {
        return null;
    }
}

export async function readThemeCss(themePackPath: string): Promise<string | null> {
    if (!validateThemePackPath(themePackPath)) return '';
    try {
        const cssPath = path.resolve(themePackPath, 'index.css');
        const raw = await fsp.readFile(cssPath, 'utf-8');
        return replaceAlias(raw, themePackPath);
    } catch (error: any) {
        return error?.code === 'ENOENT' ? '' : null;
    }
}

async function loadBuiltinThemePacks(): Promise<any[]> {
    try {
        const dirNames = await fsp.readdir(builtinThemeRoot);
        const parsed = await Promise.all(
            dirNames.map((dir) => parseThemePack(path.resolve(builtinThemeRoot, dir), true))
        );
        return parsed.filter(Boolean);
    } catch {
        return [];
    }
}

export async function loadAllThemePacks(): Promise<any[]> {
    await ensureBaseDir();
    const [builtinPacks, userDirNames] = await Promise.all([
        loadBuiltinThemePacks(),
        fsp.readdir(userThemeRoot),
    ]);
    const userPacks = await Promise.all(
        userDirNames.map((dir) => parseThemePack(path.resolve(userThemeRoot, dir)))
    );
    return [...builtinPacks, ...userPacks.filter(Boolean)];
}

export async function getThemePackByPath(themePackPath: string): Promise<any | null> {
    if (!validateThemePackPath(themePackPath)) return null;
    return parseThemePack(themePackPath, isBuiltinThemePath(themePackPath));
}

export async function getThemeCss(themePackPath: string): Promise<string> {
    const css = await readThemeCss(themePackPath);
    return css ?? '';
}

export async function installThemePack(mfthemePath: string): Promise<any | null> {
    let targetDir: string | undefined;
    try {
        await ensureBaseDir();
        targetDir = path.resolve(userThemeRoot, crypto.randomBytes(6).toString('base64url'));
        await extractZip(mfthemePath, targetDir);
        const themePack = await parseThemePack(targetDir);
        if (!themePack) {
            await fsp.rm(targetDir, { recursive: true, force: true });
            return null;
        }
        return themePack;
    } catch {
        if (targetDir) {
            await fsp.rm(targetDir, { recursive: true, force: true }).catch(() => {});
        }
        return null;
    }
}

export async function installRemoteThemePack(remoteUrl: string): Promise<any | null> {
    const MAX_DOWNLOAD_SIZE = 50 * 1024 * 1024;
    const tempFilePath = path.resolve(
        (globalThis as any).globalContext.appPath.temp,
        `${crypto.randomBytes(8).toString('hex')}.mftheme`
    );
    try {
        const response = await axios.get(remoteUrl, {
            responseType: 'arraybuffer',
            maxContentLength: MAX_DOWNLOAD_SIZE,
            maxBodyLength: MAX_DOWNLOAD_SIZE,
            timeout: 90_000,
        });
        const data = Buffer.from(response.data);
        if (data.byteLength > MAX_DOWNLOAD_SIZE) return null;
        await fsp.writeFile(tempFilePath, data);
        return await installThemePack(tempFilePath);
    } catch {
        return null;
    } finally {
        await fsp.rm(tempFilePath, { force: true }).catch(() => {});
    }
}

export async function uninstallThemePack(themePackPath: string): Promise<void> {
    if (isBuiltinThemePath(themePackPath)) {
        throw new Error('Cannot uninstall builtin theme');
    }
    if (!isSubPath(themePackPath, userThemeRoot)) {
        throw new Error('Invalid theme pack path');
    }
    await fsp.rm(themePackPath, { recursive: true, force: true });
}

export async function findLegacyThemes(themePackPaths: string[]): Promise<string[]> {
    const flags = await Promise.all(
        (Array.isArray(themePackPaths) ? themePackPaths : []).map((themePackPath) =>
            fsp
                .readFile(path.resolve(themePackPath, 'index.css'), 'utf-8')
                .then(isLegacyThemeCss, () => false)
        )
    );
    return themePackPaths.filter((_, index) => flags[index]);
}

/**
 * Resolve a theme asset by base id and relative path. The base dir must be a
 * theme pack under one of the two theme roots (so even a crafted id cannot
 * expose the rest of userData).
 */
export async function resolveThemeAsset(
    baseId: string,
    relativePath: string
): Promise<string | null> {
    const baseDir = decodeThemeBase(baseId);
    if (!baseDir) return null;
    if (!isThemeRootPath(baseDir)) return null;
    const target = path.resolve(baseDir, relativePath || '');
    if (!isSubPath(target, baseDir) && target !== baseDir) return null;
    try {
        const stat = await fsp.stat(target);
        return stat.isFile() ? target : null;
    } catch {
        return null;
    }
}
