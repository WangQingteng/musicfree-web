/**
 * Plain-CJS bootstrap for the compiled backend bundle.
 * It must initialize globalContext before the bundle (and its module graph)
 * is loaded, so the Electron-less main-process services can resolve paths.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData =
    process.env.MF_USER_DATA ||
    path.join(process.env.HOME || os.homedir() || '/root', '.config', 'MusicFree');
const resDir = process.env.MF_RES_DIR || path.resolve(__dirname, '../res');
const tempDir = process.env.MF_TEMP_DIR || path.join(userData, 'temp');
let downloadDir = process.env.MF_DOWNLOAD_DIR;
if (!downloadDir) {
    const candidate = path.join(process.env.HOME || '/root', 'Downloads');
    downloadDir = fs.existsSync(candidate) ? candidate : path.join(userData, 'downloads');
}

try {
    fs.mkdirSync(userData, { recursive: true });
    fs.mkdirSync(tempDir, { recursive: true });
    fs.mkdirSync(downloadDir, { recursive: true });
} catch (error) {
    console.error('[MusicFree Web] Unable to prepare data directories', error);
}

globalThis.globalContext = {
    appVersion: process.env.MF_APP_VERSION || '1.0.1',
    appPath: {
        defaultDownloadPath: downloadDir,
        temp: tempDir,
        userData,
        res: resDir,
    },
    platform: process.platform,
    isWin10OrAbove: false,
};

require('./backend.cjs');
