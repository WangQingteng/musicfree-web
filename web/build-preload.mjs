import esbuild from 'esbuild';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outdir = path.resolve(root, 'build');

await esbuild.build({
    entryPoints: {
        'web-preload-main': path.join(__dirname, 'preload-main.ts'),
        'web-preload-aux': path.join(__dirname, 'preload-aux.ts'),
    },
    outdir,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome100',
    sourcemap: true,
    tsconfig: path.join(root, 'tsconfig.json'),
    logLevel: 'info',
    define: {
        'process.env.NODE_ENV': '"production"',
    },
    alias: {
        electron: path.join(__dirname, 'preload-electron-shim.ts'),
        '@infra': path.join(root, 'src/infra'),
        '@main': path.join(root, 'src/main'),
        '@common': path.join(root, 'src/common'),
        '@appTypes': path.join(root, 'src/types'),
        '@renderer': path.join(root, 'src/renderer'),
        '@assets': path.join(root, 'src/assets'),
    },
});

// Refresh the runtime copy when the repository's prebuilt www/ directory is
// present. This keeps `npm run web:build` sufficient after editing preload code.
const wwwDir = path.resolve(root, 'www');
try {
    await fs.access(wwwDir);
    for (const file of [
        'web-preload-main.js',
        'web-preload-main.js.map',
        'web-preload-aux.js',
        'web-preload-aux.js.map',
    ]) {
        await fs.copyFile(path.join(outdir, file), path.join(wwwDir, file));
    }
    await fs.copyFile(
        path.join(__dirname, 'overrides.css'),
        path.join(wwwDir, 'web-overrides.css')
    );
} catch (error) {
    if (error?.code !== 'ENOENT') {
        throw error;
    }
}
