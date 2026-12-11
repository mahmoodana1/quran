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
// the model's runs counted: a worker is let go only between them ('bye'). Ended in the middle of one
// (Worker.terminate), onnxruntime aborts the whole server, every reader with it
import * as ort from 'onnxruntime-node';
let busy = 0, leaving = false;
const run0 = ort.InferenceSession.prototype.run;
ort.InferenceSession.prototype.run = async function (...a) { busy++; try { return await run0.apply(this, a); } finally { busy--; } };
parentPort.on('message', d => {
  if (d?.type === 'bye') { leaving = true; let calm = 0; const t = setInterval(() => { calm = busy ? 0 : calm + 1; if (calm >= 3) { clearInterval(t); process.exit(0); } }, 100); return; }
  if (!leaving) globalThis.onmessage?.({ data: d });
});

const none = { match: async () => undefined, put: async () => {}, delete: async () => false };
globalThis.caches = { open: async () => none };

const BASE = 'https://mahmoodana1.github.io/quran-models/';
const net = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const s = String(u);
  if (!s.startsWith(BASE)) return net(u, o);
  return new Response(await readFile(join(workerData.models, s.slice(BASE.length).split('?')[0])));
};
