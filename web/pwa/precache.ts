import { createHash } from 'node:crypto';

export interface BuiltFile {
  path: string;
  size: number;
  sha256: string;
}

export interface PrecacheManifest {
  cacheName: string;
  urls: string[];
  totalBytes: number;
}

export const CACHE_PREFIX = 'pii-redactor-';

const toUrl = (path: string): string => `/${path.split('/').map(encodeURIComponent).join('/')}`;

function isPrecached(path: string): boolean {
  return path !== 'sw.js' && path !== '_headers' && !path.endsWith('.map') && !path.split('/').some((part) => part.startsWith('.'));
}

export function buildPrecacheManifest(files: readonly BuiltFile[]): PrecacheManifest {
  const kept = files.filter((file) => isPrecached(file.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const digest = createHash('sha256');
  kept.forEach((file) => digest.update(`${file.path}\0${file.sha256}\n`));
  return {
    cacheName: `${CACHE_PREFIX}${digest.digest('hex').slice(0, 12)}`,
    urls: ['/', ...kept.map((file) => toUrl(file.path))],
    totalBytes: kept.reduce((sum, file) => sum + file.size, 0),
  };
}

export function renderServiceWorker(manifest: PrecacheManifest): string {
  return `const CACHE = ${JSON.stringify(manifest.cacheName)};
const PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const URLS = ${JSON.stringify(manifest.urls)};

const MARK = '/.generation';
const IDLE_REPLY_MS = 1000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(URLS.map((url) => new Request(url, { cache: 'reload' })))
    .then(() => cache.put(MARK, new Response(String(Date.now()))))));
});

const completedAt = (name) => caches.open(name).then((cache) => cache.match(MARK)).then((mark) => (mark ? mark.text() : null)).then((text) => (text === null ? null : Number(text)));

const previousGeneration = () => caches.keys()
  .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => completedAt(key).then((at) => ({ key, at })))))
  .then((found) => found.filter((entry) => entry.at !== null).sort((a, b) => b.at - a.at))
  .then((found) => (found.length > 0 ? found[0].key : null));

self.addEventListener('activate', (event) => {
  event.waitUntil(
    previousGeneration()
      .then((previous) => caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE && key !== previous).map((key) => caches.delete(key)))))
      .then(() => self.clients.claim()),
  );
});

const askPages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  .then((pages) => Promise.all(pages.map((page) => new Promise((resolve) => {
    const channel = new MessageChannel();
    const silent = setTimeout(() => resolve('silent'), IDLE_REPLY_MS);
    channel.port1.onmessage = (reply) => { clearTimeout(silent); resolve(reply.data); };
    page.postMessage('idle?', [channel.port2]);
  }))));

self.addEventListener('message', (event) => {
  if (event.data !== 'activate') return;
  event.waitUntil(askPages().then((answers) => (answers.includes('busy') ? event.source && event.source.postMessage('update-busy') : self.skipWaiting())));
});

const fromPreviousGeneration = (path, failure) => previousGeneration()
  .then((previous) => (previous ? caches.open(previous).then((cache) => cache.match(path)) : undefined))
  .then((hit) => { if (hit) return hit; throw failure; });

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = request.mode === 'navigate' ? '/index.html' : url.pathname;
  event.respondWith(caches.open(CACHE).then((cache) => cache.match(path).then((hit) => hit || fetch(request).catch((failure) => fromPreviousGeneration(path, failure)))));
});
`;
}
