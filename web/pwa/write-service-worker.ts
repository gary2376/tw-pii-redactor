import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { sha256Of } from '../../shared/build/asset-manifest.ts';
import { buildPrecacheManifest, renderServiceWorker, type BuiltFile, type PrecacheManifest } from './precache.ts';

function walk(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function writeServiceWorker(distDirectory: string): PrecacheManifest {
  const files: BuiltFile[] = walk(distDirectory).map((path) => {
    const bytes = readFileSync(path);
    return { path: relative(distDirectory, path).split(sep).join('/'), size: bytes.length, sha256: sha256Of(bytes) };
  });
  const manifest = buildPrecacheManifest(files);
  writeFileSync(join(distDirectory, 'sw.js'), renderServiceWorker(manifest));
  return manifest;
}
