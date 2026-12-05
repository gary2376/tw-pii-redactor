/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { assertNoExternalBuildUrls, requireSelfHostedAssets, selfHostedDependencyPlugin } from '../shared/build/vite-plugins.ts';
import { writeServiceWorker } from './pwa/write-service-worker.ts';

interface PackageJson {
  version: string;
}

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as PackageJson;
const csp = "default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

export default defineConfig({
  // 網頁版原始碼在 web/；public/ 與 models/ 在 shared/（擴充功能共用），dist/ 在專案根目錄。
  // 一律從專案根目錄執行（package.json 的指令與 vitest 都帶 --config web/vite.config.ts）。
  root: import.meta.dirname,
  publicDir: '../shared/public',
  build: { outDir: '../dist', emptyOutDir: true },
  // vitest 沿用這份設定，但測試要從專案根目錄找。
  test: { root: resolve(import.meta.dirname, '..') },
  resolve: {
    // Select ONNX Runtime's external-WASM entry instead of embedding another
    // ~30 MB runtime in the OCR worker chunk.
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  // Only the workers import these, so the dev server finds them after the first upload,
  // re-bundles and reloads the page, which drops the image. Pre-bundle them at startup.
  optimizeDeps: {
    include: ['onnxruntime-web', 'ppu-paddle-ocr/web'],
  },
  worker: {
    plugins: () => [selfHostedDependencyPlugin()],
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  plugins: [
    selfHostedDependencyPlugin(),
    requireSelfHostedAssets(),
    {
      name: 'build-only-content-security-policy',
      apply: 'build',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: csp,
            },
            injectTo: 'head-prepend',
          },
        ];
      },
    },
    {
      name: 'precache-service-worker',
      apply: 'build',
      closeBundle() {
        if (!existsSync(resolve(process.cwd(), 'dist'))) return;
        const manifest = writeServiceWorker(resolve(process.cwd(), 'dist'));
        console.log(`sw.js：預快取 ${manifest.urls.length - 1} 個檔案，${(manifest.totalBytes / 1024 / 1024).toFixed(1)} MB，${manifest.cacheName}`);
      },
    },
    assertNoExternalBuildUrls('dist'),
  ],
});
