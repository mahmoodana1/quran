// التسميع on the server: phones that would read slowly (or not at all) send the microphone here, and
// the model reads it as the phone's own worker would. It IS the phone's worker: the app's mu-worker.js
// (with ctc.js and fbank.js), run in a Node worker thread per reader (gen/mu-worker.mjs, made from it
// at start, only how it loads changed), so what it hears is the same, to the letter.
//
// Fair sharing: each reader has a thread of their own, one CPU thread each. With more readers than
// CPUs a read takes longer, the worker's own pacing (mu-worker.js gap(): a read at most half the
// time) reads each of them less often by itself: everyone a little slower, together, the CPUs full.
//
// Each reader (a random id the app keeps) has LIMIT_S of reading a day (Asia/Jerusalem) with
// priority. Past it, they still read here while nobody with time left is reading; when someone is,
// they wait (or read on their phone, if it can). A full server (MAX_WORKERS) takes a reader past
// their time off for one within theirs.
//
// Protocol (WebSocket /v1). Client: JSON {type:'hello', id, v}, then the worker's messages as JSON
// (load, rate, start, flush, score, gains, path, recording); audio as binary: Float64 'at' then Int16 samples.
// Server: {type:'welcome', left, limit, wait, why} · {type:'quota', left, limit} · {type:'busy', why} ·
// the worker's messages as JSON; a recording as binary Int16.
import http from 'node:http';
import { Worker } from 'node:worker_threads';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const DIR = dirname(fileURLToPath(import.meta.url));
const APP = process.env.APP || join(DIR, 'app');          // the app's mu-worker.js, ctc.js, fbank.js
const MODELS = process.env.MODELS || join(DIR, 'models'); // quran-models' muaalem/ (q8.onnx + stream/s8.onnx)
const DATA = join(DIR, 'data');
const PORT = +process.env.PORT || 8790;
const LIMIT_S = +process.env.LIMIT_S || 2 * 3600;      // a reader's daily time with priority
const MAX_WORKERS = +process.env.MAX || 16; // readers connected at once (memory: ~230 MB each)
const MAX_LIVE = +process.env.MAX_LIVE || 10; // reading at once (measured, 3 Ampere CPUs: 9 reading together
                                              // see their words ~0.5 s after saying them; 15, 4 s)
const SPARE = 2;               // loaded and waiting, so a reader starts at once
const IDLE_MS = 4 * 60e3;      // nothing from a reader this long: let go (the app reconnects when needed)
const ACTIVE_MS = 60e3;        // "reading now": audio within this long
const PER_IP = 30; // (mobile carriers put many phones behind one address)
const ORIGIN = /^(https:\/\/mahmoodana1\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;

// ---- the worker, made from the app's
function gen() {
  const out = join(DIR, 'gen');
  mkdirSync(out, { recursive: true });
  let src = readFileSync(join(APP, 'mu-worker.js'), 'utf8');
  const swap = (from, to, all = false) => {
    if (!src.includes(from)) throw new Error('mu-worker.js changed, not found: ' + from);
    src = all ? src.split(from).join(to) : src.replace(from, to);
  };
  swap("await import(ORT + 'ort.webgpu.min.mjs')", "await import('onnxruntime-node')", true);
  swap('const bytes = await fetchParts(variant);', 'const bytes = null; // (the server: the files are on disk)');
  swap('if (st) st.bytes = await fetchGraph(st.graph);', 'if (st) st.bytes = null;');
  swap("session = await ort.InferenceSession.create(st.bytes, { executionProviders: [ep], graphOptimizationLevel: 'all', externalData: [{ path: st.location, data: bytes }] });",
    "session = await ort.InferenceSession.create(SRV.graph, { executionProviders: ['cpu'], graphOptimizationLevel: 'all', intraOpNumThreads: 1, interOpNumThreads: 1 });");
  // no glances: on a phone they show words sooner between slow reads; here the CPUs are shared, and
  // a glance is a read taken from another reader (slow reads here mean a busy server, not a slow one)
  swap('const SLOW_MS = 300,', 'const SLOW_MS = 1e9,');
  writeFileSync(join(out, 'mu-worker.mjs'), "import './prelude.mjs';\n" + src);
  for (const f of ['ctc.js', 'fbank.js']) copyFileSync(join(APP, f), join(out, f));
  copyFileSync(join(DIR, 'prelude.mjs'), join(out, 'prelude.mjs'));
  writeFileSync(join(out, 'package.json'), '{"type":"module"}');
  return join(out, 'mu-worker.mjs');
}
const WORKER = gen();
const GRAPH = join(MODELS, 'muaalem/stream/s8.onnx');
if (!existsSync(join(MODELS, 'muaalem/stream/q8.onnx'))) throw new Error('models: muaalem/stream/q8.onnx missing (the 8-bit weights next to the stream graph)');

// ---- workers: SPARE loaded and waiting
let made = 0;
const spare = [];
function spawn() {
  made++;
  const w = new Worker(WORKER, { workerData: { models: MODELS, graph: GRAPH } });
  w.ready = new Promise((res, rej) => {
    const on = d => {
      if (d.type === 'ready') { w.off('message', on); w.info = d; res(w); }
      if (d.type === 'error') { w.off('message', on); rej(new Error(d.message)); }
    };
    w.on('message', on);
    w.once('error', rej);
  });
  w.once('exit', () => { made--; const i = spare.indexOf(w); if (i >= 0) spare.splice(i, 1); fill(); });
  w.postMessage({ type: 'load', variant: 'q8', ep: 'cpu', stream: 's8', threads: 1 });
  w.postMessage({ type: 'rate', rate: 'auto' });
  w.ready.catch(e => { console.error('worker failed to load', e); retire(w); });
  return w;
}
// a worker let go: told to end once its model is between runs (prelude.mjs), only forced long after
function retire(w) {
  w.removeAllListeners('message');
  w.postMessage({ type: 'bye' });
  setTimeout(() => w.terminate(), 20e3).unref();
}
function fill() {
  while (spare.length < SPARE && made < MAX_WORKERS + SPARE && sessions.size + spare.length < MAX_WORKERS + SPARE) spare.push(spawn());
}
const take = () => { const w = spare.shift() || spawn(); fill(); return w; };

// ---- each reader's time today
const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
mkdirSync(DATA, { recursive: true });
let usage = { day: day(), ids: {} };
try { usage = JSON.parse(readFileSync(join(DATA, 'usage.json'), 'utf8')); } catch {}
// each day's totals kept once it is over (history.json, for the app's stats page: no reader's id in it)
let history = [];
try { history = JSON.parse(readFileSync(join(DATA, 'history.json'), 'utf8')); } catch {}
const summary = u => ({ day: u.day, readers: Object.keys(u.ids).length, seconds: Math.round(Object.values(u.ids).reduce((a, b) => a + b, 0)),
  sessions: u.sess || 0, peak: u.peak || 0, waited: u.waited || 0, over: Object.values(u.ids).filter(x => x >= LIMIT_S).length });
function newDay() {
  if (usage.day !== day()) {
    if (Object.keys(usage.ids).length || usage.sess) {
      history = history.filter(h => h.day !== usage.day).concat(summary(usage)).slice(-1000);
      writeFileSync(join(DATA, 'history.json.tmp'), JSON.stringify(history));
      renameSync(join(DATA, 'history.json.tmp'), join(DATA, 'history.json'));
    }
    usage = { day: day(), ids: {} }; dirty = true;
  }
}
const used = id => { newDay(); return usage.ids[id] || 0; };
const left = id => Math.max(0, LIMIT_S - used(id));
let dirty = false;
setInterval(() => {
  newDay();
  if (!dirty) return;
  dirty = false;
  writeFileSync(join(DATA, 'usage.json.tmp'), JSON.stringify(usage));
  renameSync(join(DATA, 'usage.json.tmp'), join(DATA, 'usage.json'));
}, 30e3).unref();

// ---- readers
const sessions = new Set(), waiting = new Set(), perIp = new Map();
const prio = s => left(s.id) > 0;
// someone with time left reading now (other than s)
const prioActive = s => [...sessions].some(o => o !== s && prio(o) && Date.now() - o.heard < ACTIVE_MS);
const send = (s, m) => { if (s.ws.readyState === 1) s.ws.send(JSON.stringify(m)); };
const quota = s => send(s, { type: 'quota', left: Math.round(left(s.id)), limit: LIMIT_S });

function admit(s) {
  if (s.worker || s.closed) return;
  let why = null;
  if (!prio(s) && prioActive(s)) why = 'prio';
  else if (sessions.size >= MAX_WORKERS) {
    // full: one past their time, not reading at this moment if any, makes room for one within theirs
    const out = prio(s) && [...sessions].filter(o => !prio(o)).sort((a, b) => a.live - b.live || a.heard - b.heard)[0];
    if (out) bump(out, 'prio'); else why = 'full';
  }
  if (why && !waiting.has(s)) { newDay(); usage.waited = (usage.waited || 0) + 1; dirty = true; }
  if (why) { waiting.add(s); send(s, { type: 'welcome', wait: true, why, left: Math.round(left(s.id)), limit: LIMIT_S }); return; }
  waiting.delete(s);
  sessions.add(s);
  newDay(); usage.sess = (usage.sess || 0) + 1; usage.peak = Math.max(usage.peak || 0, sessions.size); dirty = true;
  s.worker = take();
  s.worker.on('message', d => {
    if (d.type === 'ready' || d.type === 'progress') return;
    if (d.type === 'recording') {
      const x = d.samples, b = new Int16Array(x.length);
      for (let i = 0; i < x.length; i++) b[i] = Math.max(-1, Math.min(1, x[i])) * 0x7fff;
      if (s.ws.readyState === 1) s.ws.send(b);
      return;
    }
    send(s, d);
  });
  s.worker.on('error', e => { console.error('worker error', e); send(s, { type: 'error', message: 'server worker: ' + e.message }); s.ws.close(); });
  send(s, { type: 'welcome', wait: false, left: Math.round(left(s.id)), limit: LIMIT_S });
  if (s.loadAsked) ready(s);
}
async function ready(s) {
  try {
    const w = await s.worker.ready;
    if (s.worker === w) send(s, { ...w.info, type: 'ready', ep: 'server', fromCache: true, loadMs: 0, totalMs: 0 });
  } catch (e) { send(s, { type: 'error', message: 'server: model failed to load' }); }
}
// a reader past their time, made to wait (or read on their phone)
function bump(s, why) {
  send(s, { type: 'busy', why });
  release(s);
  s.ws.close(4001, why);
}
function release(s) {
  if (s.worker) retire(s.worker), s.worker = null;
  sessions.delete(s); waiting.delete(s);
  fill();
}
// those waiting, looked at again (someone finished, or went quiet)
setInterval(() => { for (const s of waiting) admit(s); }, 2000).unref();

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ readers: sessions.size, waiting: waiting.size, live: [...sessions].filter(s => s.live).length, spare: spare.length, workers: made }));
    return;
  }
  // a reader's time left today and how busy it is, for the tasmee panel (no worker taken)
  if (req.url.startsWith('/quota?')) {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    if (!/^[\w-]{6,64}$/.test(id)) { res.end('{}'); return; }
    res.end(JSON.stringify({ left: Math.round(left(id)), limit: LIMIT_S, prioBusy: prioActive({}), full: sessions.size >= MAX_WORKERS }));
    return;
  }
  // how much التسميع is used: each day's totals, and today's so far (stats.html)
  if (req.url === '/stats') {
    newDay();
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ history, today: { ...summary(usage), now: sessions.size, waitingNow: waiting.size }, limit: LIMIT_S }));
    return;
  }
  res.writeHead(404); res.end();
});
const wss = new WebSocketServer({ server, path: '/v1', maxPayload: 4 << 20 });
wss.on('connection', (ws, req) => {
  const origin = req.headers.origin || '';
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (origin && !ORIGIN.test(origin)) { ws.close(4003, 'origin'); return; }
  if ((perIp.get(ip) || 0) >= PER_IP) { ws.close(4029, 'too many'); return; }
  perIp.set(ip, (perIp.get(ip) || 0) + 1);
  const s = { ws, ip, id: null, worker: null, live: false, heard: 0, seen: Date.now(), closed: false, loadAsked: false, qAt: 0 };
  ws.on('message', (data, binary) => {
    s.seen = Date.now();
    if (binary) {
      if (!s.worker || data.length < 10) return;
      const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
      const at = new Float64Array(buf.slice(0, 8))[0], x = new Int16Array(buf.slice(8, 8 + ((data.length - 8) & ~1)));
      const f = new Float32Array(x.length);
      for (let i = 0; i < x.length; i++) f[i] = x[i] / 32768;
      s.worker.postMessage({ type: 'audio', samples: f, at }, [f.buffer]);
      if (s.live) {
        const was = left(s.id);
        usage.ids[s.id] = used(s.id) + x.length / 16000; dirty = true;
        s.heard = Date.now();
        if (Date.now() - s.qAt > 10e3 || (was > 0 && left(s.id) === 0)) { s.qAt = Date.now(); quota(s); }
      }
      return;
    }
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.type === 'hello') {
      if (s.id) return;
      s.id = String(m.id || '').slice(0, 64) || 'anon-' + ip;
      admit(s);
      return;
    }
    if (!s.id) return;
    if (m.type === 'load') { s.loadAsked = true; if (s.worker) ready(s); return; }
    if (!s.worker) return;
    if (m.type === 'rate') m.rate = m.rate === 'save' ? 'save' : 'auto'; // (all read as often as the server can, shared fairly)
    if (m.type === 'start') {
      if (!prio(s) && prioActive(s)) { bump(s, 'prio'); return; }
      const live = [...sessions].filter(o => o !== s && o.live);
      if (live.length >= MAX_LIVE) {
        // as many reading as the CPUs can follow: one past their time gives way to one within theirs
        const out = prio(s) && live.filter(o => !prio(o)).sort((a, b) => a.heard - b.heard)[0];
        if (out) bump(out, 'prio'); else { bump(s, 'full'); return; }
      }
      s.live = true; s.heard = Date.now(); quota(s);
    }
    if (m.type === 'flush') s.live = false;
    if (['rate', 'warm', 'start', 'flush', 'score', 'gains', 'path', 'recording', 'times'].includes(m.type)) s.worker.postMessage(m);
  });
  ws.on('close', () => {
    s.closed = true;
    perIp.set(ip, (perIp.get(ip) || 1) - 1);
    if (!perIp.get(ip)) perIp.delete(ip);
    release(s);
  });
  ws.on('error', () => {});
});
// readers gone quiet a long while: let go
setInterval(() => { for (const s of sessions) if (Date.now() - s.seen > IDLE_MS) s.ws.close(4000, 'idle'); }, 30e3).unref();
// (a connection that died without closing: pings)
setInterval(() => { for (const ws of wss.clients) { if (ws.pinged) { ws.terminate(); continue; } ws.pinged = true; ws.ping(); } }, 30e3).unref();
wss.on('connection', ws => ws.on('pong', () => { ws.pinged = false; }));

fill();
server.listen(PORT, '127.0.0.1', () => console.log(`voice server on ${PORT}, worker ${WORKER}`));
