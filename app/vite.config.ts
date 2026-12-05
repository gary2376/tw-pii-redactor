import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// App 用的偵測規則包：把 shared/ 打成單一腳本給 JavaScriptCore（npm run build:app）。
export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  build: {
    outDir: resolve(import.meta.dirname, 'Resources'),
    emptyOutDir: false,
    minify: false,
    lib: { entry: resolve(import.meta.dirname, 'js/bridge.ts'), formats: ['iife'], name: 'niKanBuDaoBridge', fileName: () => 'pii.js' },
  },
});
