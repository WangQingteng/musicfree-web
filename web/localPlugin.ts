/**
 * Web adaptation of MusicFree's built-in local plugin.
 * The only runtime difference from the desktop version is that getMediaSource
 * returns an authenticated HTTP URL served by this backend instead of file://,
 * because browsers cannot play host file URLs from another machine.
 */
import { LOCAL_PLUGIN_NAME, SUPPORTED_AUDIO_EXTS } from '@common/constant';
import { createHash } from 'crypto';
import fsp from 'fs/promises';
import path from 'path';
import url from 'url';
import i18n from '@infra/i18n/main';
import { parseAudioMeta } from '@infra/localMusic/common/parseAudioMeta';
import { buildLocalFileUrl } from './runtime';

function addFileScheme(filePath: string): string {
    return filePath.startsWith('file:') ? filePath : url.pathToFileURL(filePath).toString();
}

function toHostPath(musicItem: any): string | null {
    const candidate = musicItem?.localPath || musicItem?.url;
    if (typeof candidate !== 'string' || !candidate) return null;
    if (candidate.startsWith('file:')) {
        try {
            return url.fileURLToPath(candidate);
        } catch {
            return null;
        }
    }
    if (candidate.startsWith('/') || /^[A-Za-z]:[\\/]/.test(candidate)) {
        return candidate;
    }
    return null;
}

async function parseLocalMusicItem(filePath: string, withCover = false): Promise<IMusic.IMusicItem> {
    const id = createHash('md5').update(filePath).digest('hex');
    const meta = await parseAudioMeta(filePath, { skipCovers: !withCover });

    return {
        id,
        platform: LOCAL_PLUGIN_NAME,
        title: meta.title ?? (path.parse(filePath).name || filePath),
        artist: meta.artist ?? i18n.t('media.unknown_artist'),
        album: meta.album ?? i18n.t('media.unknown_album'),
        duration: meta.duration ?? null,
        url: addFileScheme(filePath),
        localPath: filePath,
        artwork: meta.artwork,
        rawLrc: meta.rawLrc,
    };
}

async function parseLocalMusicItemFolder(folderPath: string): Promise<IMusic.IMusicItem[]> {
    try {
        const stat = await fsp.stat(folderPath);
        if (!stat.isDirectory()) return [];

        const files = await fsp.readdir(folderPath);
        const musicFiles = files.filter((file) =>
            SUPPORTED_AUDIO_EXTS.has(path.extname(file).toLowerCase())
        );

        const { default: PQueue } = await import('p-queue');
        const queue = new PQueue({ concurrency: 10 });
        return queue.addAll(
            musicFiles.map(
                (file, index) => () => parseLocalMusicItem(path.resolve(folderPath, file), index === 0)
            )
        );
    } catch {
        return [];
    }
}

const localPluginDefine: IPlugin.IPluginInstance = {
    platform: LOCAL_PLUGIN_NAME,
    _path: '',
    async getMediaSource(musicItem) {
        const filePath = toHostPath(musicItem);
        if (!filePath) return null;
        return {
            url: buildLocalFileUrl(filePath),
        };
    },
    async getLyric(musicItem) {
        if (musicItem.rawLrc) {
            return { rawLrc: musicItem.rawLrc };
        }
        const filePath = toHostPath(musicItem) || musicItem.localPath;
        if (!filePath) return null;
        const meta = await parseAudioMeta(filePath, {
            skipCovers: true,
            skipLyrics: false,
        });
        return meta.rawLrc ? { rawLrc: meta.rawLrc } : null;
    },
    async importMusicItem(filePath) {
        return parseLocalMusicItem(filePath);
    },
    async importPlaylist(folderPath) {
        return parseLocalMusicItemFolder(folderPath);
    },
    async getMusicInfo(musicItem) {
        if (!musicItem.artwork) {
            const filePath = toHostPath(musicItem) || musicItem.localPath;
            if (!filePath) return null;
            const meta = await parseAudioMeta(filePath, {
                skipCovers: false,
                skipLyrics: true,
            });
            if (meta.artwork) {
                return { artwork: meta.artwork };
            }
        }
        return null;
    },
};

export default localPluginDefine;
