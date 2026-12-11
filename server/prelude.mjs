// The app's own mu-worker.js, run on the server (server.mjs makes gen/mu-worker.mjs from it): what a
// browser's worker has and Node hasn't. Messages through worker_threads; the model's small files
// (manifest, sounds) read from the server's copy of quran-models instead of fetched; no cache.
import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

globalThis.self = globalThis;
globalThis.SRV = workerData;
globalThis.postMessage = (m, transfer) => parentPort.postMessage(m, transfer);
globalThis.onmessage = null;
parentPort.on('message', d => globalThis.onmessage?.({ data: d }));

const none = { match: async () => undefined, put: async () => {}, delete: async () => false };
globalThis.caches = { open: async () => none };

const BASE = 'https://mahmoodana1.github.io/quran-models/';
const net = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const s = String(u);
  if (!s.startsWith(BASE)) return net(u, o);
  return new Response(await readFile(join(workerData.models, s.slice(BASE.length).split('?')[0])));
};
