import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { describeProblems, readAssetManifest, verifyAssets } from './asset-manifest.ts';

/** Only package files named by the manifest, plus the bundled notices. */
export function extensionPublicAssets(project: string): { fileName: string; source: Uint8Array }[] {
  const shared = resolve(project, 'shared');
  const publicDir = resolve(shared, 'public');
  const paths = readAssetManifest(shared).map((entry) => entry.path.slice('public/'.length));
  paths.push('THIRD_PARTY_NOTICES.txt');
  const extra = readdirSync(publicDir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => ({ entry, path: relative(publicDir, resolve(entry.parentPath, entry.name)).replaceAll('\\', '/') }))
    .filter(({ entry, path }) => !entry.isFile() || (entry.name !== '.DS_Store' && path !== '_headers' && !paths.includes(path)));
  if (extra.length > 0) throw new Error(`public/ 有預期外的檔案：${extra.map(({ path }) => path).join('、')}`);
  return paths.map((fileName) => ({ fileName, source: readFileSync(resolve(publicDir, fileName)) }));
}

export function verifyExtensionAssets(project: string, output: string): void {
  const entries = readAssetManifest(resolve(project, 'shared')).map((entry) => ({ ...entry, path: entry.path.slice('public/'.length) }));
  const problems = verifyAssets(output, entries);
  if (problems.length > 0) throw new Error(describeProblems(problems));
}
