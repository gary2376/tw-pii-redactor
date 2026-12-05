import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, defineConfig, type Plugin } from 'vite';
import { extensionPublicAssets, verifyExtensionAssets } from '../shared/build/extension-assets.ts';
import { assertNoExternalBuildUrls, requireSelfHostedAssets, selfHostedDependencyPlugin } from '../shared/build/vite-plugins.ts';
import { PRIVACY_POLICY_URL } from './privacy-policy.ts';

// 擴充功能建置：npm run build:extension，輸出到 dist-extension/（在 chrome://extensions 載入這個資料夾）。
// 模型與 wasm 與網頁版共用 shared/public/。

const here = import.meta.dirname;
const project = resolve(here, '..');
const output = resolve(project, 'dist-extension');
const manifest = readFileSync(resolve(here, 'manifest.json'), 'utf8');
const { version } = JSON.parse(manifest) as { version: string };
const policyModule = resolve(here, 'privacy-policy.ts');
const policyChunk = 'consent-policy';
const policyException = { file: `assets/${policyChunk}.js`, url: PRIVACY_POLICY_URL };

/** 工作區的畫面直接取自網頁版 index.html，兩邊不會各改各的。 */
function workspaceFromWebPage(): Plugin {
  return {
    name: 'workspace-from-web-page',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        if (!context.filename.endsWith('workspace.html')) return html;
        let page = readFileSync(resolve(project, 'web/index.html'), 'utf8');
        const swap = (from: string, to: string): void => {
          if (!page.includes(from)) throw new Error(`網頁版 index.html 找不到「${from}」，擴充功能工作區無法產生`);
          page = page.replace(from, to);
        };
        swap('src="/main.ts"', 'src="/workspace.ts"');
        swap('<main class="shell tool-shell">', '<main class="shell tool-shell" inert>');
        swap('<button id="download-image"', '<button id="copy-image" class="secondary-button" type="button" disabled>複製打碼圖片</button>\n            <button id="download-image"');
        return page;
      },
    },
  };
}

/** manifest 與圖示原樣放進輸出；小卡片是注入網頁的傳統腳本，另外打包成單一檔案。 */
function extensionFiles(): Plugin {
  return {
    name: 'extension-files',
    generateBundle(_options, bundle) {
      const policy = bundle[policyException.file];
      if (policy?.type !== 'chunk' || policy.moduleIds.length !== 1 || policy.moduleIds[0] !== policyModule) {
        throw new Error('隱私權政策網址需要專屬的同意畫面檔案。');
      }
      for (const asset of extensionPublicAssets(project)) this.emitFile({ type: 'asset', ...asset });
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: manifest });
      for (const size of [16, 32, 48, 128]) {
        this.emitFile({ type: 'asset', fileName: `icons/${size}.png`, source: readFileSync(resolve(here, `icons/${size}.png`)) });
      }
    },
    async writeBundle() {
      try {
        await build({
          configFile: false,
          root: here,
          publicDir: false,
          logLevel: 'warn',
          // 等 card.js 寫完再掃描整份套件。
          plugins: [selfHostedDependencyPlugin(), assertNoExternalBuildUrls(output, policyException)],
          build: {
            outDir: output,
            emptyOutDir: false,
            lib: { entry: resolve(here, 'card.ts'), formats: ['iife'], name: 'niKanBuDao', fileName: () => 'card.js' },
          },
        });
        verifyExtensionAssets(project, output);
      } catch (error) {
        rmSync(output, { recursive: true, force: true });
        throw error;
      }
    },
  };
}

export default defineConfig({
  root: here,
  publicDir: resolve(project, 'shared/public'),
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm'] },
  worker: { plugins: () => [selfHostedDependencyPlugin()] },
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: {
    outDir: output,
    emptyOutDir: true,
    copyPublicDir: false,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: { popup: resolve(here, 'popup.html'), workspace: resolve(here, 'workspace.html'), background: resolve(here, 'background.ts') },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
        chunkFileNames: (chunk) => (chunk.name === policyChunk ? policyException.file : 'assets/[name]-[hash].js'),
        manualChunks: (id) => id === policyModule ? policyChunk : undefined,
      },
    },
  },
  plugins: [selfHostedDependencyPlugin(), requireSelfHostedAssets(true), workspaceFromWebPage(), extensionFiles()],
});
