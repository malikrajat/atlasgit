import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import electronPath from 'electron';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const server = await createServer({ root, server: { port: 5173, strictPort: true } });
await server.listen();
const url = 'http://localhost:5173';
console.log(`[dev] Vite renderer at ${url}`);

const buildMain = spawn(process.execPath, ['scripts/build-main.mjs', '--watch'], { cwd: root, stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 1800));

const electron = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ATLAS_DEV_SERVER_URL: url, NODE_ENV: 'development' },
});
electron.on('exit', async () => {
  buildMain.kill();
  await server.close();
  process.exit(0);
});
