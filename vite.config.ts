import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

/**
 * prismjs language files are classic browser scripts that attach grammars to a
 * global `Prism` as a side effect. When bundled, those side effects can run
 * before the core module is initialised (or inside an optimized chunk), which
 * throws "Prism is not defined" as soon as a diff tries to highlight code.
 * Wrap each language file in a registrar function so the app can initialize
 * core first and then register grammars explicitly in dependency order.
 */
function prismLanguageModules(): Plugin {
  return {
    name: 'atlas-prism-language-modules',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0].replace(/\\/g, '/');
      if (!cleanId.includes('/node_modules/prismjs/components/') || !/\/prism-(?!core)[^/]+\.js$/.test(cleanId)) return null;
      return {
        code: `export default function (Prism) {\n${code}\n}\n`,
        map: null,
      };
    },
  };
}

export default defineConfig({
  root: '.',
  base: './',
  plugins: [prismLanguageModules(), react()],
  optimizeDeps: {
    rolldownOptions: {
      plugins: [prismLanguageModules()],
    },
  },
  resolve: {
    alias: { '@': resolve(import.meta.dirname, 'src') },
  },
  server: { port: 5173, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome130',
    sourcemap: false,
    cssCodeSplit: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Keep vendor-heavy libraries in separate cacheable chunks so lazy views
        // (editor, terminal, syntax highlighting) are only loaded when needed.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@tauri-apps')) return 'tauri';
          if (id.includes('lucide-react')) return 'icons';
          if (id.includes('@xterm')) return 'terminal';
          if (id.includes('codemirror') || id.includes('@codemirror') || id.includes('@lezer')) return 'editor';
          if (id.includes('prismjs')) return 'syntax';
          if (id.includes('react') || id.includes('scheduler') || id.includes('zustand')) return 'react-vendor';
          return 'vendor';
        },
      },
    },
  },
});
