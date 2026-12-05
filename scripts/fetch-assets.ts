import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeProblems, readAssetManifest, sha256Of, verifyAssets } from '../shared/build/asset-manifest.ts';

import { download } from './download-asset.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../shared');
const checkOnly = process.argv.includes('--check');
const entries = readAssetManifest(root);
const MIB = 1024 * 1024;

if (checkOnly) {
  const problems = verifyAssets(root, entries);
  if (problems.length > 0) {
    console.error(describeProblems(problems));
    process.exit(1);
  }
  console.log(`${entries.length} 個資產都存在且 SHA-256 相符。`);
  process.exit(0);
}

const needed = new Set(verifyAssets(root, entries).map((problem) => problem.entry.path));
const failures: string[] = [];
for (const entry of entries) {
  if (!needed.has(entry.path)) {
    console.log(`ok       ${entry.path}`);
    continue;
  }
  const target = join(root, entry.path);
  const temporary = `${target}.download`;
  try {
    const bytes = await download(entry.url);
    const actual = sha256Of(bytes);
    if (actual !== entry.sha256) throw new Error(`SHA-256 不符：預期 ${entry.sha256}，實際 ${actual}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(temporary, bytes);
    renameSync(temporary, target);
    console.log(`fetched  ${entry.path}（${(bytes.length / MIB).toFixed(2)} MiB）`);
  } catch (error) {
    rmSync(temporary, { force: true });
    const detail = error instanceof Error ? error.message : String(error);
    failures.push(`${entry.path}：${detail}`);
    console.error(`FAILED   ${entry.path}：${detail}`);
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} 個資產未取得或未通過驗證；沒有通過驗證的檔案不會留在 public/。`);
  process.exit(1);
}
console.log('\n全部資產就緒。');
