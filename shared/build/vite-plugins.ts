import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { describeProblems, findUnlistedAssets, readAssetManifest, verifyAssets } from './asset-manifest.ts';
import { externalUrls } from './external-urls.ts';

// 網頁版與擴充功能共用的建置外掛。

function filesBelow(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = resolve(directory, name);
    return statSync(path).isDirectory() ? filesBelow(path) : [path];
  });
}

export function selfHostedDependencyPlugin(): Plugin {
  return {
    name: 'force-self-hosted-dependency-urls',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!id.includes('/node_modules/')) return null;
      const urls = externalUrls(code);
      if (urls.length === 0) return null;
      let selfHosted = code;
      urls.forEach((url) => { selfHosted = selfHosted.replaceAll(url, '/blocked-external-reference'); });
      return { code: selfHosted, map: null };
    },
  };
}

export function requireSelfHostedAssets(ignoreFinderMetadata = false): Plugin {
  return {
    name: 'require-self-hosted-assets',
    apply: 'build',
    buildStart() {
      const root = resolve(process.cwd(), 'shared');
      const entries = readAssetManifest(root);
      const problems = verifyAssets(root, entries);
      if (problems.length > 0) throw new Error(describeProblems(problems));
      const unlisted = findUnlistedAssets(root, entries)
        .filter((path) => !ignoreFinderMetadata || !path.endsWith('/.DS_Store'));
      if (unlisted.length > 0) throw new Error(`shared/public/ 內有未列入 shared/models/MANIFEST.md 的模型或 wasm 檔，不可出貨：\n  ${unlisted.join('\n  ')}\n請刪除，或先補上來源、授權與 SHA-256。`);
    },
  };
}

export function assertNoExternalBuildUrls(outputDirectory: string, exception?: { file: string; url: string }): Plugin {
  return {
    name: 'assert-no-external-build-urls',
    apply: 'build',
    closeBundle() {
      const output = resolve(process.cwd(), outputDirectory);
      if (!existsSync(output)) return;
      const violations = filesBelow(output).flatMap((path) => {
        if (!/\.(?:html|css|js|mjs|json|txt)$/i.test(path)) return [];
        const file = path.slice(output.length + 1).replaceAll('\\', '/');
        const source = readFileSync(path, 'utf8');
        const allowedUrl = file === exception?.file ? exception.url : undefined;
        if (exception && source.split(exception.url).length !== (allowedUrl ? 2 : 1)) {
          return [`${file}: 隱私權政策網址的出現位置或次數不符`];
        }
        // 授權聲明是靜態純文字，網址只是出處說明，不會被載入或執行；其他檔案一律照掃（ADR 0037）
        if (file === 'THIRD_PARTY_NOTICES.txt') return [];
        return externalUrls(source, allowedUrl).map((url) => `${file}: ${url}`);
      });
      if (violations.length > 0) {
        throw new Error(`建置輸出含外部網址：\n${violations.join('\n')}`);
      }
    },
  };
}
