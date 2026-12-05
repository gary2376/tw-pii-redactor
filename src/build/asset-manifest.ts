import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export interface AssetEntry {
  /** Relative to the project root, always under public/. */
  path: string;
  sha256: string;
  url: string;
}

const PUBLIC_FILE_MENTION = /public\/[\w./-]*\w\.\w+/g;

/** Reads the asset rows (path, SHA-256 and source URL) from the markdown table in models/MANIFEST.md. */
export function parseAssetManifest(markdown: string): AssetEntry[] {
  const entries = markdown.split('\n').filter((line) => line.startsWith('| `public/')).map((line) => {
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    const path = /^`([^`]+)`$/.exec(cells[0] ?? '')?.[1];
    const sha256 = cells.map((cell) => cell.replaceAll('`', '')).find((cell) => /^[0-9a-f]{64}$/.test(cell));
    const url = /`(https:\/\/[^`]+)`\s*$/.exec(cells.at(-1) ?? '')?.[1];
    if (!path || !sha256 || !url) throw new Error(`models/MANIFEST.md 這一列缺少路徑、SHA-256 或來源網址：${line.slice(0, 80)}`);
    return { path, sha256, url };
  });
  if (entries.length === 0) throw new Error('models/MANIFEST.md 沒有解析出任何資產列；資產檢查不可在空清單下通過。');
  const parsed = new Set(entries.map((entry) => entry.path));
  const unparsed = [...new Set(markdown.match(PUBLIC_FILE_MENTION) ?? [])].filter((path) => !parsed.has(path));
  if (unparsed.length > 0) throw new Error(`models/MANIFEST.md 提到但沒有被解析成資產列的 public/ 檔案：${unparsed.join('、')}`);
  return entries;
}

/** Validates models/assets.json: the explicit set of asset paths the build must have. */
export function parseExpectedPaths(json: unknown): string[] {
  const paths = typeof json === 'object' && json !== null && (json as { version?: unknown }).version === 1
    ? (json as { paths?: unknown }).paths
    : undefined;
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((path) => typeof path === 'string' && /^public\/[^\s`|]+$/.test(path))) {
    throw new Error('models/assets.json 格式錯誤：需為 { "version": 1, "paths": ["public/…", …] }，且 paths 不可為空。');
  }
  if (new Set(paths).size !== paths.length) throw new Error('models/assets.json 的 paths 有重複項目。');
  return paths as string[];
}

export function assertExpectedAssets(entries: readonly AssetEntry[], expected: readonly string[]): void {
  const parsed = new Set(entries.map((entry) => entry.path));
  const wanted = new Set(expected);
  const missing = expected.filter((path) => !parsed.has(path));
  const extra = entries.map((entry) => entry.path).filter((path) => !wanted.has(path));
  const duplicated = entries.length !== parsed.size;
  if (missing.length + extra.length > 0 || duplicated) {
    throw new Error(`models/MANIFEST.md 與 models/assets.json 的資產清單不一致；MANIFEST 缺少：${missing.join('、') || '無'}；MANIFEST 多出：${extra.join('、') || '無'}${duplicated ? '；MANIFEST 有重複列' : ''}。`);
  }
}

export function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function readAssetManifest(root: string): AssetEntry[] {
  const entries = parseAssetManifest(readFileSync(join(root, 'models', 'MANIFEST.md'), 'utf8'));
  assertExpectedAssets(entries, parseExpectedPaths(JSON.parse(readFileSync(join(root, 'models', 'assets.json'), 'utf8'))));
  return entries;
}

export interface AssetProblem {
  entry: AssetEntry;
  reason: 'missing' | 'mismatch';
}

export function verifyAssets(root: string, entries: readonly AssetEntry[]): AssetProblem[] {
  return entries.flatMap((entry): AssetProblem[] => {
    const file = join(root, entry.path);
    if (!existsSync(file)) return [{ entry, reason: 'missing' }];
    return sha256Of(readFileSync(file)) === entry.sha256 ? [] : [{ entry, reason: 'mismatch' }];
  });
}

/** Files under public/models and public/ort that the manifest does not list; Vite would copy them into dist unchecked. */
export function findUnlistedAssets(root: string, entries: readonly AssetEntry[]): string[] {
  const listed = new Set(entries.map((entry) => entry.path));
  return ['public/models', 'public/ort'].flatMap((dir) => {
    if (!existsSync(join(root, dir))) return [];
    return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => `${dir}/${relative(join(root, dir), join(item.parentPath, item.name)).split(sep).join('/')}`);
  }).filter((path) => !listed.has(path));
}

export function describeProblems(problems: readonly AssetProblem[]): string {
  const lines = problems.map(({ entry, reason }) => `  ${reason === 'missing' ? '缺少' : 'SHA-256 不符'}：${entry.path}`);
  return `大型模型／wasm 資產不完整：\n${lines.join('\n')}\n請先執行 npm run assets（會從 models/MANIFEST.md 的來源網址下載並驗證 SHA-256）。`;
}
