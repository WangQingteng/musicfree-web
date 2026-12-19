import esbuild from 'esbuild';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outdir = path.resolve(root, 'build');

await esbuild.build({
    entryPoints: [path.join(__dirname, 'backend.ts')],
    outfile: path.join(outdir, 'backend.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    tsconfig: path.join(root, 'tsconfig.json'),
    logLevel: 'info',
    alias: {
        electron: path.join(__dirname, 'electron-stub.ts'),
        '@infra': path.join(root, 'src/infra'),
        '@main': path.join(root, 'src/main'),
        '@common': path.join(root, 'src/common'),
        '@appTypes': path.join(root, 'src/types'),
        '@renderer': path.join(root, 'src/renderer'),
        '@assets': path.join(root, 'src/assets'),
    },
    external: ['better-sqlite3', 'sharp', 'taglib-wasm'],
});

await fs.mkdir(outdir, { recursive: true });
await fs.copyFile(
    path.join(__dirname, 'server-bootstrap.cjs'),
    path.join(outdir, 'server-bootstrap.cjs')
);
