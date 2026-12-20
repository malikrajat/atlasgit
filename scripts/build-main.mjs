import { build, context } from 'esbuild';

const watch = process.argv.includes('--watch');
const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron', '@lydell/node-pty'],
  sourcemap: false,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production') },
};

if (watch) {
  const mainCtx = await context({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist-electron/main.cjs' });
  const preloadCtx = await context({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist-electron/preload.cjs' });
  await Promise.all([mainCtx.watch(), preloadCtx.watch()]);
} else {
  await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist-electron/main.cjs' });
  await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist-electron/preload.cjs' });
  console.log('Main and preload bundles built.');
}
