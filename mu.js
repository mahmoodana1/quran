'use strict';

// the microphone as it is: the browser's echo cancellation, noise suppression and
// gain control are made for calls, and take recitation's long held sounds (madd,
// ghunna) and echo for noise to remove; the model evens out loudness itself
const RAW_MIC = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false };

// التسميع for Hafs: Muaalem, a Quran recitation model that writes what the
// reader actually said, harakat and all (mu-worker.js runs it, match.js lines
// it up with the aya). The model files live in mahmoodana1/quran-models; the
// copy downloaded once is kept in the browser's cache (shared with the lab
// there, which is on the same site), so it works offline after that.
//
// Before anything is downloaded, each kind of model (8-bit, 4-bit, fp16; on
// the CPU or the GPU) is timed on this device with a stand-in of a few hundred
// KB, and the fastest is the one offered.
const Mu = (() => {
  const BASE = 'https://mahmoodana1.github.io/quran-models/';
  // ---- on the server (server/server.mjs, an Oracle VM): the same model, the same worker, run there, so a
  // phone that would read slowly (or not at all) reads as fast as any. The default; 'device' in the
  // settings reads on the phone as before. Each reader has 2 hours a day with priority (the server's
  // count, shown as it goes: quota()); past them, they wait while someone within theirs is reading, or
  // read on their phone if it can (recite.js)
  // (two names for the one server: some providers' filters block one, Bezeq's sslip.io; the other
  // tried when the first can't be reached, and the one that worked kept. mu.server: a test server)
  const SERVERS = store.get('mu.server', null) ? [store.get('mu.server')] : ['wss://129-159-129-114.nip.io/v1', 'wss://129-159-129-114.sslip.io/v1'];
  let host = Math.min(SERVERS.length - 1, Math.max(0, store.get('mu.host', 0) | 0));
  const SERVER = () => SERVERS[host];
  const nextHost = () => { host = (host + 1) % SERVERS.length; store.set('mu.host', host); };
  let via = null; // this opening only: 'device' when the server couldn't take the reader
  const where = () => via || (store.get('mu.where', 'server') === 'device' ? 'device' : 'server');
  const sid = () => {
    let id = store.get('mu.sid', null);
    if (!id) { id = (crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)); store.set('mu.sid', id); }
    return id;
  };
  let quota = null; // { left, limit, at } as the server last said (s)
  const quotaNow = () => quota && { ...quota, left: Math.max(0, quota.left - (mic && quota.live ? (Date.now() - quota.at) / 1000 : 0)) };
  let onQuota = null, onBusy = null, onConn = null;
  // the time left and how busy the server is, asked over HTTPS (no worker taken): for the panel's card.
  // null when it can't be reached
  let srvState = null;
  async function srvAsk(tried) {
    try {
      const r = await fetch(SERVER().replace(/^ws/, 'http').replace(/\/v1$/, '') + '/quota?id=' + encodeURIComponent(sid()), { cache: 'no-store', signal: AbortSignal.timeout?.(6000) });
      const d = await r.json();
      if (d.left == null) throw 0;
      if (!(mic && onServer && ready)) quota = { left: d.left, limit: d.limit, at: Date.now() };
      srvState = { ok: true, prioBusy: !!d.prioBusy, full: !!d.full, at: Date.now() };
    } catch {
      srvState = { ok: false, at: Date.now() };
      if (!tried && SERVERS.length > 1) { nextHost(); return srvAsk(true); }
    }
    return srvState;
  }
  // the worker on the server, as a Worker: the same messages, over a WebSocket (audio as 16-bit)
  class Remote {
    constructor() {
      this.q = []; this.onmessage = null; this.onerror = null; this.onclose = null;
      this.open(SERVERS.length - 1);
    }
    open(more) {
      const ws = this.ws = new WebSocket(SERVER());
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => { ws.send(JSON.stringify({ type: 'hello', id: sid(), v: 1 })); for (const m of this.q) ws.send(m); this.q = []; };
      ws.onmessage = e => {
        if (typeof e.data !== 'string') { const x = new Int16Array(e.data), f = new Float32Array(x.length); for (let i = 0; i < x.length; i++) f[i] = x[i] / 32768; this.onmessage?.({ data: { type: 'recording', samples: f } }); return; }
        let d; try { d = JSON.parse(e.data); } catch { return; }
        this.onmessage?.({ data: d });
      };
      // (not reached: the other name, once)
      ws.onerror = () => { if (ws.readyState !== 1 && !ws.opened && more > 0 && !this.gone) { ws.onclose = null; nextHost(); this.open(more - 1); return; } this.onerror?.({ message: 'server unreachable' }); };
      ws.addEventListener('open', () => { ws.opened = true; });
      ws.onclose = e => { if (!this.gone && this.ws === ws) this.onclose?.(e); };
    }
    postMessage(m) {
      let out;
      if (m.type === 'audio') {
        const x = m.samples, b = new ArrayBuffer(8 + x.length * 2), v = new Int16Array(b, 8);
        new Float64Array(b, 0, 1)[0] = m.at || now();
        for (let i = 0; i < x.length; i++) v[i] = Math.max(-1, Math.min(1, x[i])) * 0x7fff;
        out = b;
      } else { const { shared: _, ...rest } = m; out = JSON.stringify(rest); }
      if (this.ws.readyState === 1) this.ws.send(out);
      else if (this.ws.readyState === 0 && this.q.length < 400) this.q.push(out);
    }
    terminate() { this.gone = true; try { this.ws.close(); } catch {} }
  }
  // s8: the 8-bit model read as a stream (mu-worker.js: each read computes only the newest frames, a
  // third to a half of a window's work, the same text). Its weights are the 8-bit model's own file
  const CANDS = [
    { id: 's8-cpu', variant: 'q8', stream: 's8', ep: 'wasm', mb: 126 },
    { id: 'q8-cpu', variant: 'q8', ep: 'wasm', mb: 126 },
    { id: 'q8-gpu', variant: 'q8', ep: 'webgpu', mb: 126 },
    { id: 'fp16-gpu', variant: 'fp16', ep: 'webgpu', mb: 234, f16: true },
    { id: 'q4-cpu', variant: 'q4', ep: 'wasm', mb: 86 },
    { id: 'q4-gpu', variant: 'q4', ep: 'webgpu', mb: 86 },
  ];
  // every device starts on whichever of these runs fastest there: the stream on the CPU, or 4-bit
  // on a GPU where that is clearly faster still (GPU_BY: a phone's GPU is the likelier to fail, to be
  // taken back, or to fill its memory); the others are there to choose in the settings
  const BASE_IDS = ['s8-cpu', 'q4-gpu'];
  // (a phone with little memory, navigator.deviceMemory where the browser tells: its GPU must be
  // faster by more to be taken, and with 2 GB or less it isn't offered at all unless asked for by
  // hand: the page is what such a phone closes first when the model fills the GPU's memory)
  const MEM = navigator.deviceMemory || 8;
  const GPU_BY = MEM <= 4 ? 2 : 1.4;
  const PROBE_X = 19; // a full update (a WIN s window) takes about this many times the stand-in (2.5 s)
  const PROBE_SX = 8; // and a stream's read (1.5 s of new frames), its stand-in's
  // threads: a phone's cores are not alike (2 fast and 6 slow, say), and four threads, two of them on
  // slow cores, can be slower than two: the stream is timed with each of THREADS, the faster kept
  // (in the choice); the others run on 4 as before
  const THREADS = [2, 4];
  const threads = () => { const c = store.get('mu.choice', null); return Math.min(c?.threads || 4, navigator.hardwareConcurrency || 4); };
  const GEN = 3; // the candidates changed (the stream): a device chosen for before is timed again, once (upgrade)
  // how often the recitation is read: 'auto' (as often as the phone can at ease), 'fast', 'save' (mu-worker.js)
  const RATES = ['auto', 'fast', 'save'];
  const rate = () => RATES.includes(store.get('mu.rate')) ? store.get('mu.rate') : 'auto';
  // (a fast reading: read as often as the phone can, whatever the setting, so the words keep up)
  let boosted = false;
  const rateNow = () => boosted ? 'fast' : rate();
  function setRate(r) { store.set('mu.rate', r); worker?.postMessage({ type: 'rate', rate: rateNow() }); }
  function boost(on) { boosted = !!on; worker?.postMessage({ type: 'rate', rate: rateNow() }); }
  const now = () => performance.timeOrigin + performance.now();
  // a promise given up on after ms (some phones never answer some calls): `or` instead
  const within = (p, ms, or) => Promise.race([p, new Promise(r => setTimeout(() => r(or), ms))]);

  // the candidate chosen for this device: { id, ms } (ms: expected per update)
  const choice = () => {
    let c = store.get('mu.choice', null);
    // a bigger model chosen for the device before 4-bit was the start (not by hand): its 4-bit
    return c && CANDS.find(x => x.id === c.id) ? c : null;
  };
  const cand = () => CANDS.find(x => x.id === choice()?.id);
  const mb = () => cand()?.mb ?? 126;

  // ---- timing the candidates on this device
  async function gpuInfo() {
    // (some Android drivers never answer: then as if there were no GPU)
    try { const a = navigator.gpu && await within(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), 3000, null); return a ? { f16: a.features.has('shader-f16') } : null; } catch { return null; }
  }
  // onStep(done, total); resolves with the fastest 4-bit candidate, which becomes
  // the choice unless keep (a choice made by hand stays); all: the bigger ones too
  // only: just these candidates (ids)
  async function probe(onStep, keep = false, all = false, only = null) {
    // the model in use let go first (loaded again when next needed): two at once on a phone
    // fill its memory, and the test then times them fighting over it
    if (!mic) reset();
    const gpu = await gpuInfo();
    // (a GPU that failed here before is only tried again when everything is tested, by hand)
    const noGpu = !gpu || (!all && (MEM <= 2 || store.get('mu.gpuFailed', false)));
    const list = CANDS.filter(c => (only ? only.includes(c.id) : all || BASE_IDS.includes(c.id)) && !(c.ep === 'webgpu' && (noGpu || (c.f16 && !gpu.f16))));
    const res = {}, cores = navigator.hardwareConcurrency || 4;
    // a worker's threads are set once: one worker for each number of them the stream is timed
    // with (where the page can have threads at all), the rest in the last (4)
    const ths = self.crossOriginIsolated ? THREADS.filter((t, i) => t <= cores || i === 0) : [4];
    let done = 0;
    const total = list.length + (list.some(c => c.stream) ? ths.length - 1 : 0);
    for (const th of ths) {
      const part = list.filter(c => c.stream || th === ths[ths.length - 1]);
      if (!part.length) continue;
      await new Promise(resolve => {
        const w = new Worker('mu-worker.js', { type: 'module' });
        // a candidate that hangs (a GPU that never answers) is given up after a while: the
        // ones timed by then are what there is
        let stall;
        const end = () => { clearTimeout(stall); w.terminate(); resolve(); };
        const wait = () => { clearTimeout(stall); stall = setTimeout(end, 60e3); };
        wait();
        w.onmessage = ({ data: d }) => {
          wait();
          if (d.type === 'probed') {
            d.threads = Math.min(th, cores);
            // (the stream: more threads only where they are faster by a tenth or more; as fast on fewer, the phone stays cooler)
            if (!res[d.id] || res[d.id].error || (!d.error && d.ms < res[d.id].ms * 0.9)) res[d.id] = d;
            onStep?.(++done, total);
          }
          if (d.type === 'probedAll') end();
        };
        w.onerror = end;
        w.postMessage({ type: 'probe', list: part.map(({ id, variant, ep, stream }) => ({ id, variant, ep, stream })), threads: Math.min(th, cores) });
      });
    }
    // each candidate's time, for choosing by hand in the settings: ms per update, null (doesn't
    // run here), or none yet (not tested); times from an earlier test are kept
    // (errs: why one didn't run, shown with it; one whose test file could not be had is not tested yet)
    const times = { ...store.get('mu.bench', null)?.times }, thr = { ...store.get('mu.bench', null)?.threads }, errs = { ...store.get('mu.bench', null)?.errs };
    for (const c of CANDS) if (list.includes(c) || !gpu && c.ep === 'webgpu') {
      delete errs[c.id];
      if (res[c.id]?.net) { delete times[c.id]; errs[c.id] = res[c.id].error; continue; }
      times[c.id] = res[c.id] && !res[c.id].error ? Math.round(res[c.id].ms * (c.stream ? PROBE_SX : PROBE_X)) : null;
      if (times[c.id] == null) errs[c.id] = res[c.id]?.error || (list.includes(c) ? 'no answer' : 'no GPU');
      if (c.stream && times[c.id] != null) thr[c.id] = res[c.id].threads;
    }
    probe.net = list.some(c => res[c.id]?.net);
    const runs = list.filter(c => times[c.id] != null), base = runs.filter(c => BASE_IDS.includes(c.id));
    const ok = base.length ? base : runs;
    if (!ok.length) { store.set('mu.bench', { ...store.get('mu.bench', null), times, threads: thr, errs }); throw new Error('no model runs on this device'); }
    // the fastest (a GPU only when faster by GPU_BY than the CPU's best)
    const eff = c => times[c.id] * (c.ep === 'webgpu' && ok.some(x => x.ep !== 'webgpu') ? GPU_BY : 1);
    const best = ok.sort((a, b) => eff(a) - eff(b))[0];
    if (only) { store.set('mu.bench', { ...store.get('mu.bench', null), at: Date.now(), times, threads: thr, errs }); return best; } // (a part of the test: no choice made of it)
    store.set('mu.bench', { at: Date.now(), times, threads: thr, errs, best: best.id });
    if (!probe.net) store.set('mu.gen', GEN); // (a file not had: timed again before a session, when it may be)
    const pick = id => ({ id, ms: times[id], threads: thr[id], at: Date.now() });
    if (!choice() || !keep) store.set('mu.choice', pick(best.id));
    else if (times[choice().id] != null) store.set('mu.choice', pick(choice().id)); // its time, fresh
    return best;
  }
  // a device whose model was chosen before the stream was there: timed again once, before a session
  // (a few seconds), and moved to the stream where that is the fastest and its file (the 8-bit model's)
  // is already on the device; a model chosen by hand stays. Resolves 'moved', 'offer' (the stream is
  // faster here, its file not yet downloaded: the reader's to choose, in the settings), or null
  async function upgrade(onStep) {
    if (store.get('mu.gen', 1) >= GEN || !choice()) return null;
    // (a stream found not to run before the reason was kept — its file may only not have been there yet: not tested)
    const b0 = store.get('mu.bench', null);
    if (b0?.times && !b0.errs) { for (const c of CANDS) if (c.stream && b0.times[c.id] === null) delete b0.times[c.id]; store.set('mu.bench', { ...b0, errs: {} }); }
    if (store.get('mu.big', false) || mic) { store.set('mu.gen', GEN); return null; }
    // (the stream alone is timed, a few seconds: the GPU's time is the one it had; a GPU may take a
    // minute to answer, or never, which is no way to begin a reading)
    const was = choice(), ws = CANDS.find(c => c.id === was.id);
    let best;
    try { best = await probe(onStep, true, false, CANDS.filter(c => c.stream).map(c => c.id)); } catch { return null; } finally { if (!probe.net) store.set('mu.gen', GEN); }
    const t = store.get('mu.bench', null)?.times?.[best.id];
    if (best.id === was.id || t == null) return null;
    if (ws?.ep === 'webgpu' && was.ms != null && was.ms * GPU_BY < t) return null; // its GPU is still clearly the faster
    if (!(await savedVariants())[best.variant]) return 'offer';
    use(best.id);
    return 'moved';
  }

  // ---- the model on this device
  let man = null;
  // (kept, as the worker keeps it: with no network, the one kept says what is on the device)
  const manifest = async () => man ||= await (async () => {
    const url = BASE + 'muaalem/manifest.json', cache = await caches.open('muaalem-lab');
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await cache.put(url, res.clone());
      return await res.json();
    } catch (e) {
      const hit = await cache.match(url);
      if (!hit) throw e;
      return hit.json();
    }
  })();
  const partUrl = p => BASE + p.path + '?h=' + p.sha256.slice(0, 12); // the worker caches under these
  async function saved() {
    const c = cand();
    if (!c) return false;
    try {
      const v = (await manifest()).variants[c.variant], cache = await caches.open('muaalem-lab');
      for (const p of v.parts) if (!(await cache.match(partUrl(p)))) return false;
      return true;
    } catch { return false; }
  }
  // which variants are downloaded: { q8: true, … }
  async function savedVariants() {
    const out = {};
    try {
      const m = await manifest(), cache = await caches.open('muaalem-lab');
      for (const [k, v] of Object.entries(m.variants)) {
        let all = true;
        for (const p of v.parts) if (!(await cache.match(partUrl(p)))) { all = false; break; }
        out[k] = all;
      }
    } catch {}
    return out;
  }
  // room for the download: how many MB the browser will still let the app keep (null: it doesn't say)
  async function room() {
    try { const e = await within(navigator.storage.estimate(), 2000, null); return e?.quota ? Math.max(0, (e.quota - (e.usage || 0)) / 1e6) : null; } catch { return null; }
  }
  // the browser asked to keep the app's files when the phone runs short of space (a phone nearly
  // full is where a browser throws a downloaded model away, and it is downloaded again each time)
  function keepFiles() { try { navigator.storage?.persisted?.().then(p => p || navigator.storage.persist?.()).catch(() => {}); } catch {} }
  // use this candidate from now on (its time from the last test, if any)
  function use(id) {
    if (!CANDS.some(c => c.id === id) || choice()?.id === id) return;
    store.set('mu.big', !BASE_IDS.includes(id));
    store.set('mu.choice', { id, ms: store.get('mu.bench', null)?.times?.[id] ?? null, threads: store.get('mu.bench', null)?.threads?.[id], at: Date.now() });
    reset();
  }
  // delete a downloaded variant (the one in use by default)
  async function remove(variant = cand()?.variant) {
    if (variant === cand()?.variant) reset();
    if (!variant) return;
    try {
      const v = (await manifest()).variants[variant], cache = await caches.open('muaalem-lab');
      for (const p of v.parts) await cache.delete(partUrl(p));
    } catch {}
  }

  let onServer = false, busyNow = false; // the worker is the server's; it made this reader give way
  let worker = null, ready = false, loading = null, onText = null, onFlushed = null, onRecording = null, shared = null, info = null, onDead = null;
  const MUTE_MS = 3000; // only silence this long, while listening: the microphone is gone
  let fails = 0, onLost = null, warmed = false, onWarm = null, warmDone = null;
  function reset() {
    worker?.terminate();
    worker = null; ready = false; loading = null; warmed = false;
    scores?.forEach(r => r(null)); scores?.clear();
  }
  // every length of window it will read, read once (on a GPU: it prepares them all now,
  // not during the recitation); progress(0..1). On a CPU there is nothing to prepare.
  // A GPU that stops answering while it prepares (some phones' drivers): the CPU instead,
  // loaded now from the same files.
  function warm(progress) {
    if (warmed || !ready) return Promise.resolve();
    if (info?.ep !== 'webgpu') { warmed = true; return Promise.resolve(); }
    return new Promise(r => {
      let stall;
      const wait = () => { clearTimeout(stall); stall = setTimeout(giveUp, 30e3); };
      const giveUp = () => {
        warmDone = onWarm = null;
        if (!toCpu()) { warmed = true; r(); return; }
        load(p => progress?.(p)).then(() => { warmed = true; r(); }, () => r());
      };
      onWarm = p => { wait(); progress?.(p); };
      warmDone = () => { clearTimeout(stall); r(); };
      wait();
      worker.postMessage({ type: 'warm' });
    });
  }
  // the same model on the CPU, for a GPU that fails or hangs (the same files: nothing to download)
  function toCpu() {
    const c = cand(), cpu = c && c.ep === 'webgpu' && CANDS.find(x => x.variant === c.variant && x.ep === 'wasm');
    if (!cpu) return false;
    console.warn('Muaalem: the GPU failed here, on the CPU from now on');
    store.set('mu.gpuFailed', true);
    use(cpu.id);
    return true;
  }
  // the phone closed the page while it read (short of memory): a lighter way to read, if there is
  // one already on the device: the CPU instead of the GPU, or 4-bit instead of 8. Its id, or null
  async function lighter() {
    const c = cand();
    if (!c) return null;
    if (c.ep === 'webgpu') return toCpu() ? cand().id : null;
    if (c.variant !== 'q4' && (await savedVariants()).q4) { use('q4-cpu'); return 'q4-cpu'; }
    return null;
  }
  // download (first time) or load from the cache; progress(0..1). On a GPU that fails, the CPU.
  function load(progress) {
    if (ready) return Promise.resolve();
    if (loading) return loading;
    return loading = load1(progress).catch(e => {
      if (where() === 'server' || !toCpu()) throw e;
      return load1(progress);
    });
  }
  function load1(progress) {
    const c = where() === 'server' ? CANDS[0] : cand();
    if (!c) return Promise.reject(new Error('no model chosen'));
    // (kept across a reload of the model, as the microphone writes into it)
    if (!shared) shared = self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'
      ? { ring: new Float32Array(new SharedArrayBuffer(4 * 16000 * 30)), meta: new Int32Array(new SharedArrayBuffer(4)), time: new Float64Array(new SharedArrayBuffer(8)) }
      : null;
    return loading = new Promise((resolve, reject) => {
      onServer = where() === 'server';
      worker = onServer ? new Remote() : new Worker('mu-worker.js', { type: 'module' });
      // nothing at all from the worker for this long while loading: it hangs (a phone's GPU, or
      // short of memory), and is given up rather than leave the reader waiting
      let stall;
      const wait = () => { clearTimeout(stall); if (!ready) stall = setTimeout(() => { if (!ready) { reset(); reject(new Error('model load stalled')); } }, 90e3); };
      wait();
      worker.onmessage = ({ data: d }) => {
        wait();
        // (the server: whether it takes this reader now, their time left, made to give way)
        if (d.type === 'welcome') {
          quota = { left: d.left, limit: d.limit, at: Date.now() }; onQuota?.(quotaNow());
          if (d.wait) { clearTimeout(stall); reset(); reject(Object.assign(new Error('server: wait'), { wait: d.why || 'full' })); }
          return;
        }
        if (d.type === 'quota') { quota = { left: d.left, limit: d.limit, at: Date.now(), live: true }; onQuota?.(quotaNow()); return; }
        if (d.type === 'busy') { busy(d.why); return; }
        if (d.type === 'progress') progress?.(d.loaded / d.total);
        if (d.type === 'ready') { ready = true; info = d; resolve(); }
        if (d.type === 'warmed') { onWarm?.(d.done / d.total); if (d.done === d.total) { warmed = true; const f = warmDone; warmDone = null; f?.(); } }
        if (d.type === 'text') { fails = 0; trackPace(d); onText?.(d); }
        if (d.type === 'flushed') { const f = onFlushed; onFlushed = null; f?.(); }
        if (d.type === 'recording') { const f = onRecording; onRecording = null; f?.(d.samples); }
        if (d.type === 'scored') { scores.get(d.id)?.(d.scores); scores.delete(d.id); }
        if (d.type === 'pathed') { scores.get(d.id)?.(d.segs); scores.delete(d.id); }
        if (d.type === 'error') {
          if (!ready) { reset(); reject(new Error(d.message)); return; }
          console.warn('Muaalem:', d.message);
          if (++fails >= 3) recover();
        }
      };
      worker.onerror = e => { if (!ready) { clearTimeout(stall); reset(); reject(Object.assign(new Error(e.message || 'worker failed'), { down: onServer })); } };
      // (the server gone while reading: loaded again, as when a phone's GPU is lost: recover())
      // (closed when not listening, as after minutes unused: only let go, connected again on the next use)
      if (onServer) worker.onclose = () => { if (!ready) { clearTimeout(stall); reset(); reject(Object.assign(new Error('server closed'), { down: true })); } else if (busyNow) return; else if (mic) recover(); else { reset(); onConn?.(); } };
      worker.postMessage({ type: 'load', variant: c.variant, ep: c.ep, stream: c.stream, threads: threads(), shared: onServer ? null : shared });
      worker.postMessage({ type: 'rate', rate: rateNow() });
    });
  }

  // away from the app a while with nothing being read: the model is let go (it takes
  // hundreds of MB; a phone closes a background tab that holds that much, and the app
  // starts over when it comes back). Loaded again from the device when next needed.
  const IDLE_MS = 60e3;
  let idleT = null, kept = null; // kept: the recording from before the model was let go
  document.addEventListener('visibilitychange', () => {
    clearTimeout(idleT);
    // (the last minutes heard, kept for sharing, are taken out of it first)
    if (document.hidden) idleT = setTimeout(() => {
      if (!document.hidden || mic || !worker || !ready) return;
      recording().then(r => { if (document.hidden && !mic) { if (r) kept = r; reset(); } }, () => {});
    }, IDLE_MS);
  });

  // the server made this reader give way (past their 2 hours, someone within theirs reading; or full):
  // listening stops, the page is told (it waits, or reads on the phone)
  function busy(why) {
    busyNow = true;
    const m = mic;
    mic = null;
    if (m) { m.on = false; m.unwatch?.(); release(m); }
    const f = onFlushed; onFlushed = null; f?.();
    reset();
    busyNow = false;
    onBusy?.(why);
  }
  // the model stopped working while listening (on phones, the GPU is sometimes
  // taken back): load it again, from the cache, and tell the page (onLost), which
  // goes on from where the reading was
  function recover() {
    fails = 0;
    const m = mic;
    mic = null;
    if (m) { m.on = false; m.unwatch?.(); release(m); }
    const f = onFlushed; onFlushed = null; f?.();
    reset();
    load().then(() => onLost?.(), e => onLost?.(e?.wait || e?.down ? e : new Error('model lost')));
  }

  // ---- the microphone, captured on the audio thread (capture.js)
  let actx = null, tapReady = null, mic = null;
  function context() {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    tapReady = actx.audioWorklet.addModule('capture.js');
  }
  // inside the tap that starts listening (phones only allow sound from a tap)
  function prime() {
    if (!actx || actx.state === 'closed') context();
    actx.resume();
  }
  // handler({ final, tent, ms, lag }) as the reading grows
  async function start(handler) {
    onText = handler;
    if (mic) return;
    prime();
    mic = { on: true };
    // (let go while the app was away: loaded again, from the device)
    try { if (!ready) await load(); await capture(mic); } catch (e) { mic = null; throw e; }
    paceLog = [];
    worker.postMessage({ type: 'start' });
    watch(mic);
  }
  // the microphone, raw if it can be (a new device may not take the settings: then as it comes)
  async function ask() {
    try { return await navigator.mediaDevices.getUserMedia({ audio: RAW_MIC }); }
    catch (e) { if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e; return navigator.mediaDevices.getUserMedia({ audio: true }); }
  }
  // some phones never answer the ask once «allow» is pressed (left waiting for good): asked
  // again as the permission turns to allowed, and every few seconds while it is, the first
  // microphone to come used. Allowed and none after ms (or with no way to know, after 25 s): a
  // 'TimeoutError'. Waited on for as long as the browser's question is up
  let micErr = ''; // why it last failed, shown with the failure (a screenshot says it)
  function openMic(ms = 9000) {
    return new Promise(async (ok, no) => {
      let done = false, out = 0, st = null, since = Date.now(), wait = 25e3;
      const end = (f, v) => {
        if (done) { if (f === ok) v.getTracks().forEach(t => t.stop()); return; }
        done = true; clearInterval(iv); if (st) st.onchange = null;
        f(v);
      };
      const go = () => {
        out++;
        ask().then(s => end(ok, s), e => { micErr = e.name || 'err'; if (--out === 0 && !(st?.state === 'granted' && e.name !== 'NotAllowedError')) end(no, e); });
      };
      const iv = setInterval(() => {
        if (done) return;
        if (st && st.state !== 'granted') { since = Date.now(); return; }
        if (Date.now() - since > wait) return micErr = `wait${out}·${st?.state || '?'}`, end(no, Object.assign(new Error('no answer'), { name: 'TimeoutError' }));
        if (st && out < 4) go();
      }, 3000);
      go();
      try { st = await within(navigator.permissions?.query({ name: 'microphone' }), 1000, null); } catch {}
      if (st && !done) { wait = ms; st.onchange = () => { since = Date.now(); if (st.state === 'granted') setTimeout(() => !done && out < 4 && go(), 600); }; }
    });
  }
  // the microphone, asked for and listened to: 'ok' once real sound comes in (a room is never
  // perfectly silent), 'denied', 'silent' (it opened but sends nothing: unplugged, taken by
  // another app, a phone that lost it), 'hung' (asked, never answered), or 'none' (no
  // microphone found, or it can't be opened)
  const SILENT = 1e-6;
  async function micCheck(ms = 1500) {
    let stream;
    try { stream = await openMic(); }
    catch (e) { return e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'denied' : e.name === 'TimeoutError' ? 'hung' : 'none'; }
    try {
      if (!actx || actx.state === 'closed') context();
      // (an engine started outside a tap, or paused by the permission prompt, may never say it
      // started: not waited on for long; one not running is no fault of the microphone)
      await within(actx.resume().catch(() => {}), 1500);
      // (just allowed, a phone may hold the track muted a moment)
      const t = stream.getAudioTracks()[0];
      if (t?.muted) await within(new Promise(r => t.addEventListener('unmute', r, { once: true })), 1500);
      if (stream.getAudioTracks().every(t => t.readyState === 'ended' || t.muted)) return 'silent';
      const src = actx.createMediaStreamSource(stream), an = actx.createAnalyser();
      an.fftSize = 2048; src.connect(an);
      const buf = new Float32Array(an.fftSize), t0 = Date.now();
      let peak = 0;
      while (Date.now() - t0 < ms && peak <= SILENT) {
        await new Promise(r => setTimeout(r, 60));
        an.getFloatTimeDomainData(buf);
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
      }
      src.disconnect();
      // (an audio engine not running hears nothing either: not the microphone's fault)
      return peak > SILENT || actx.state !== 'running' ? 'ok' : 'silent';
    } finally { stream.getTracks().forEach(t => t.stop()); }
  }
  // the microphone into the tap; m: the listening it is for
  async function capture(m) {
    const stream = await openMic();
    if (!m.on) { stream.getTracks().forEach(t => t.stop()); return; }
    await tapReady;
    const clock0 = now() - actx.currentTime * 1000;
    const sh = onServer ? null : shared; // (the server's worker is sent the samples)
    const node = new AudioWorkletNode(actx, 'tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { shared: sh, clock0 } });
    m.fed = Date.now();
    m.sound = Date.now(); // when sound last came in (not only samples: an unplugged microphone sends silence)
    node.port.onmessage = e => {
      m.fed = Date.now();
      if (!sh) { const x = e.data.samples; for (let i = 0; i < x.length; i += 7) if (Math.abs(x[i]) > SILENT) { m.sound = Date.now(); break; } loudness(m, x); worker?.postMessage({ type: 'audio', samples: x, at: e.data.at }); }
    };
    node.connect(actx.destination); // silent
    const src = actx.createMediaStreamSource(stream);
    src.connect(node);
    Object.assign(m, { stream, src, node });
  }
  // a voice heard: well above the room's own level (the quietest moment of the last 10 s or so).
  // m.loud, when it last was. A madd held at the end has no new letters, but is still being said
  function level(m, r, t) {
    if (m.hushed) return;
    const L = (m.lv ||= new Float32Array(160).fill(Infinity));
    L[m.lvi = ((m.lvi || 0) + 1) % L.length] = r;
    let floor = Infinity;
    for (const v of L) if (v < floor) floor = v;
    if (r > Math.max(floor * 4, 0.004)) m.loud = t;
  }
  const rms = (x, a, b, L) => { let e = 0; for (let k = a; k < b; k += 4) { const v = x[k % L]; e += v * v; } return Math.sqrt(e / Math.ceil((b - a) / 4)); };
  function loudness(m, x) { level(m, rms(x, 0, x.length, x.length), Date.now()); }
  // how long since a voice was last heard (ms; the ring read up to now, 64 ms at a time)
  function quiet() {
    const m = mic;
    if (!m?.on) return Infinity;
    if (shared) {
      const w = Atomics.load(shared.meta, 0), R = shared.ring, N = 1024;
      let i = Math.max(m.qAt || 0, w - 16000 * 10);
      for (; i + N <= w; i += N) level(m, rms(R, i, i + N, R.length), Date.now() - (w - i - N) / 16);
      m.qAt = i;
    }
    return Date.now() - (m.loud || 0);
  }
  // the app's own voice (the right word, played): the microphone sends silence meanwhile, else the model
  // hears the word from the speaker and takes it for the reader's
  function hush(on) {
    const m = mic;
    if (!m || !!m.hushed === on) return;
    m.hushed = on; m.sound = Date.now();
    m.stream?.getAudioTracks().forEach(t => { t.enabled = !on; });
  }
  function release(m) {
    m.node?.port.postMessage('stop'); m.src?.disconnect(); m.node?.disconnect(); m.stream?.getTracks().forEach(t => t.stop());
    m.node = m.src = m.stream = null;
  }
  // phones stop the microphone or the sound behind the page's back (a call,
  // another app, the screen locked, a recitation played): when nothing comes in
  // while listening, take the microphone again, on a new audio engine if needed
  function watch(m) {
    let seen = shared ? Atomics.load(shared.meta, 0) : 0, busy = false;
    const kick = () => { if (actx && actx.state !== 'running' && actx.state !== 'closed') actx.resume(); };
    const tap = () => kick();
    const vis = () => { if (!document.hidden) kick(); };
    document.addEventListener('pointerdown', tap, true);
    document.addEventListener('visibilitychange', vis);
    m.unwatch = () => { clearInterval(m.timer); document.removeEventListener('pointerdown', tap, true); document.removeEventListener('visibilitychange', vis); };
    m.timer = setInterval(async () => {
      if (!m.on || busy || document.hidden) return;
      if (m.hushed) m.sound = Date.now();
      if (shared) {
        const w = Atomics.load(shared.meta, 0), R = shared.ring, L = R.length;
        if (w !== seen) {
          for (let i = Math.max(seen, w - 16000); i < w; i += 7) if (Math.abs(R[i % L]) > SILENT) { m.sound = Date.now(); break; }
          seen = w; m.fed = Date.now();
        }
      }
      // held by the phone (a call, another app): only a tap brings it back; no new engine
      if (actx.state === 'suspended' || actx.state === 'interrupted') {
        kick(); m.fed = Date.now();
        m.held ||= Date.now();
        if (Date.now() - m.held > 2500 && !m.told) { m.told = true; toast('اضغط على الشاشة ليعود الميكروفون'); }
        return;
      }
      m.held = 0; m.told = false;
      // samples, but only silence for a while: the microphone is gone (unplugged, lost by the phone)
      const mute = actx.state === 'running' && Date.now() - m.fed < 1500 && Date.now() - (m.sound || 0) > MUTE_MS;
      const dead = m.stream?.getAudioTracks().some(t => t.readyState === 'ended') || mute;
      if (!dead && actx.state === 'running' && Date.now() - m.fed < 1500) return;
      // twice a minute at most: past that, taking the microphone again and again would only
      // make it worse (a phone asking again each time, for ever): the reader is told instead
      m.tries = (m.tries || []).filter(t => Date.now() - t < 60000);
      if (m.tries.length >= 2) { if (!m.gaveUp) { m.gaveUp = true; onDead?.(); } return; }
      m.tries.push(Date.now());
      busy = true;
      try {
        await new Promise(r => setTimeout(r, 300));
        if (!m.on) return;
        if (!dead && shared && Atomics.load(shared.meta, 0) !== seen) return; // it came back by itself
        release(m);
        if (actx.state === 'closed') { context(); actx.resume(); }
        await capture(m);
      } catch (e) { if (e?.name === 'NotAllowedError' && !m.gaveUp) { m.gaveUp = true; onDead?.(); } } finally { busy = false; m.fed = Date.now(); m.sound = Date.now(); }
    }, 1000);
  }
  // the handler only (the same reading goes on: the found aya takes it over)
  const listen = handler => { onText = handler; };
  // stop listening; resolves once the last of it has been read
  function stop() {
    const m = mic;
    mic = null;
    if (!m) return Promise.resolve();
    m.on = false; m.unwatch?.();
    release(m);
    return new Promise(r => { onFlushed = r; worker.postMessage({ type: 'flush' }); });
  }

  // ---- the last minutes heard, as a WAV file (16 kHz, 16-bit), to share when
  // the recognition goes wrong; null when nothing was heard yet
  // how well each text (its words, in the phonetic script) fits what was heard between two of the model's
  // frames (40 ms, as in `at`): its log-probability (ctc.js), null where those frames are gone
  const scores = new Map();
  let scoreId = 0;
  function score(from, to, texts) {
    if (!worker || !ready) return Promise.resolve(null);
    const id = ++scoreId;
    return new Promise(r => { scores.set(id, r); worker.postMessage({ type: 'score', id, from, to, texts }); });
  }
  // each of these words as written against it with one haraka or one letter another, on the frames
  // [from, to): { fit, words: [{ h, l }] }, each [how much better, where in the word, the sound] (ctc.js: gains)
  function gains(from, to, words) {
    if (!worker || !ready) return Promise.resolve(null);
    const id = ++scoreId;
    return new Promise(r => { scores.set(id, r); worker.postMessage({ type: 'gains', id, from, to, words }); });
  }
  // the reading's path through these words (each its sounds; start: begins an aya) on the model's frames
  // [from, to) settled so far: which words were said, in what order, and where each began (ctc.js: path)
  function path(from, to, words, start) {
    if (!worker || !ready) return Promise.resolve(null);
    const id = ++scoreId;
    return new Promise(r => { scores.set(id, r); worker.postMessage({ type: 'path', id, from, to, words, start }); });
  }
  function recording() {
    if (!worker || !ready) return Promise.resolve(kept);
    return new Promise(r => { onRecording = r; worker.postMessage({ type: 'recording' }); }).then(x => {
      if (!x || !x.length) return null;
      const buf = new ArrayBuffer(44 + x.length * 2), v = new DataView(buf);
      const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      str(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
      v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, x.length * 2, true);
      for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true);
      return new Blob([buf], { type: 'audio/wav' });
    });
  }

  // ---- the reader's pace: sounds per second over the last PACE_WIN s read (a
  // pause counts little), followed as it changes; the references heard from the
  // PACE_N reciters nearest it are the ones that count (all, until it is known)
  const PACE_WIN = 12, PACE_N = 6;
  let paceLog = [], pace = 0, paceMask = 0;
  function trackPace(d) {
    if (!refs || d.end == null) return;
    const u = Match.units(d.final).length;
    if (paceLog.length && d.end < paceLog[paceLog.length - 1][0]) paceLog = [];
    paceLog.push([d.end, u]);
    while (d.end - paceLog[0][0] > PACE_WIN) paceLog.shift();
    let du = 0, act = 0;
    for (let i = 1; i < paceLog.length; i++) {
      const dt = paceLog[i][0] - paceLog[i - 1][0], dd = paceLog[i][1] - paceLog[i - 1][1];
      if (dd > 0) { du += dd; act += dt; } else act += Math.min(dt, 0.25);
    }
    if (act < 4 || du < 15) return;
    pace = du / act;
    const near = refs.r.map(([, p], i) => [Math.abs(p - pace), i]).sort((a, b) => a[0] - b[0]).slice(0, PACE_N);
    const mask = near.reduce((m, [, i]) => m | 1 << i, 0);
    if (mask !== paceMask) { paceMask = mask; cache.clear(); }
  }

  // ---- how each aya sounds: [phonetic script, word ranges, words starting with ٱ]
  // and, per aya, how real reciters reading it right were heard where the rules
  // alone would mark them, and who said it: { r: [[reciter, pace]], a: { ai: { wi: { heard: reciters (bits) } } } }
  // (data/refs-hafs.json; optional). Only the reciters nearest the reader's pace count.
  // and where tajweed isn't checked (correct reciters heard otherwise there: data/tj-hafs.json,
  // { ai: [character offsets in its phonetic script] }; optional)
  let phon = null, phonLoading = null, refs = null, tjSkip = null;
  function sounds() {
    return phonLoading ||= Promise.all([
      fetch(`data/phon-hafs.json?v=${DATA_VERSION}`).then(r => r.json()).then(d => { phon = d; }),
      fetch(`data/tj-hafs.json?v=${DATA_VERSION}t`).then(r => r.ok ? r.json() : null).then(d => { tjSkip = d; }, () => {}),
      fetch(`data/refs-hafs.json?v=${DATA_VERSION}q`).then(r => r.ok ? r.json() : null).then(d => { refs = d?.a ? d : null; }, () => {}),
    ]);
  }
  const cache = new Map();
  // what aya ai should sound like from its word w0 on (as match.js takes it)
  const STOP = /[\u06D6-\u06D8\u06DA\u06DB]/;
  function expect(ai, w0 = 0) {
    const key = ai + ':' + w0;
    if (cache.has(key)) return cache.get(key);
    const [ph, sp, wasl] = phon[ai], o = sp[w0 * 2];
    const spans = [];
    for (let i = w0 * 2; i < sp.length; i += 2) spans.push([sp[i] - o, sp[i + 1] - o]);
    const e = { ph: ph.slice(o), spans, wasl: wasl.filter(k => k >= w0).map(k => k - w0) };
    if (tjSkip?.[ai]) e.tj = tjSkip[ai].filter(c => c >= o).map(c => c - o);
    // the words with a stop sign (ۖ ۗ ۘ ۚ ۛ): the reader may stop there, so a madd before their last
    // letter is free as at the aya's end (فِيهِۛ held long)
    const t = typeof R !== 'undefined' && R.text?.[ai]?.replace(/\s*[٠-٩]+$/, '').split(' ');
    if (t && t.length === sp.length / 2) {
      const stops = [];
      t.forEach((x, i) => { if (i >= w0 && i < t.length - 1 && STOP.test(x)) stops.push(i - w0); });
      if (stops.length) e.ends = [...stops, spans.length - 1];
    }
    const r = refs?.a[ai];
    if (r) {
      e.refs = [];
      for (const wi in r) if (wi >= w0) {
        const vs = Object.keys(r[wi]).filter(v => !paceMask || r[wi][v] & paceMask);
        if (vs.length) e.refs[wi - w0] = vs;
      }
    }
    if (cache.size > 400) cache.clear();
    cache.set(key, e);
    return e;
  }
  // two of them read one after the other
  function expect2(a, b) {
    const k = a.ph + '|' + b.ph;
    if (cache.has(k)) return cache.get(k);
    const n = a.ph.length, e = { ph: a.ph + b.ph, spans: a.spans.concat(b.spans.map(([x, y]) => [x + n, y + n])), wasl: a.wasl.concat(b.wasl.map(k => k + a.spans.length)) };
    if (a.tj || b.tj) e.tj = (a.tj || []).concat((b.tj || []).map(c => c + n));
    // the words that end an aya (a madd before its last letter is free at the stop)
    e.ends = (a.ends || [a.spans.length - 1]).concat((b.ends || [b.spans.length - 1]).map(w => w + a.spans.length));
    if (a.refs || b.refs) { e.refs = []; a.refs?.forEach((v, i) => { e.refs[i] = v; }); b.refs?.forEach((v, i) => { e.refs[i + a.spans.length] = v; }); }
    cache.set(k, e);
    return e;
  }

  // ---- where in the Quran a reading is: its sounds reduced to their consonants
  // (with the sounds the model confuses as one), and the whole Quran as one run
  // of them; each three-letter run the reading shares with a place votes for
  // where the reading began there, and the places with most votes are checked
  // word by word (begun at any word, read on into the ayas after)
  const FOLD = { 'ں': 'ن', 'م': 'ن', '۾': 'ن', 'ط': 'ت', 'ض': 'د', 'ص': 'س', 'ث': 'س', 'ز': 'ذ', 'ظ': 'ذ', 'ك': 'ق', 'ع': 'ء', 'ح': 'ه' };
  const LETTERS = /[ءبتثجحخدذرزسشصضطظعغفقكلمنهويں۾]/;
  function skeleton(ph) {
    let out = '';
    for (const c of ph) {
      if (!LETTERS.test(c)) continue;
      const f = FOLD[c] || c;
      if (out[out.length - 1] !== f) out += f;
    }
    return out;
  }
  // the Quran's skeleton, each of its letters' aya and word, each aya's first
  // word counted from the Quran's start, and where each three-letter run is
  let quran = null;
  function whole() {
    if (quran) return quran;
    const at = [], word0 = new Int32Array(phon.length + 1);
    let s = '', last = '', g = 0;
    phon.forEach(([ph, sp], ai) => {
      word0[ai] = g;
      for (let w = 0; w < sp.length / 2; w++, g++) {
        for (let k = sp[2 * w]; k < sp[2 * w + 1]; k++) {
          const c = ph[k];
          if (!LETTERS.test(c)) continue;
          const f = FOLD[c] || c;
          if (f === last) continue;
          s += f; last = f; at.push(g);
        }
      }
    });
    word0[phon.length] = g;
    const grams = new Map();
    for (let i = 0; i + 3 <= s.length; i++) {
      const k = s.slice(i, i + 3);
      let l = grams.get(k);
      if (!l) grams.set(k, l = []);
      l.push(i);
    }
    // a word counted from the Quran's start: its aya, and its place in it
    const where = g => { let lo = 0, hi = phon.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (word0[mid] <= g) lo = mid; else hi = mid - 1; } return [lo, g - word0[lo]]; };
    return quran = { s, at: Int32Array.from(at), word0, grams, where };
  }
  // what readers say before the aya: an isti'adha (in any of its usual forms)
  // and the basmala, both or one; the isti'adha's last word as said joined on too
  const ISTIADHA = [
    ['ءَعُۥۥذُ', 'بِللَااهِ', 'سسَمِۦۦعِ', 'لعَلِۦۦمِ', 'مِنَ', 'ششَيطَاانِ', 'ررَجِۦۦمِ', 'مِن', 'هَمزِهِۦۦ', 'وَنَفخِهِۦۦ', 'وَنَفثِه'],
    ['ءَعُۥۥذُ', 'بِللَااهِ', 'سسَمِۦۦعِ', 'لعَلِۦۦمِ', 'مِنَ', 'ششَيطَاانِ', 'ررَجِۦۦۦۦم'],
    ['ءَعُۥۥذُ', 'بِللَااهِ', 'لعَظِۦۦمِ', 'مِنَ', 'ششَيطَاانِ', 'ررَجِۦۦۦۦم'],
    ['ءَستَعِۦۦذُ', 'بِللَااهِ', 'مِنَ', 'ششَيطَاانِ', 'ررَجِۦۦۦۦم'],
    ['ءَعُۥۥذُ', 'بِللَااهِ', 'مِنَ', 'ششَيطَاانِ', 'ررَجِۦۦۦۦم'],
  ];
  const BASMALA = ['بِسمِ', 'للَااهِ', 'ررَحمَاانِ', 'ررَحِۦۦۦۦم'];
  const joined = f => f[f.length - 1] === 'ررَجِۦۦۦۦم' ? [...f.slice(0, -1), 'ررَجِۦۦمِ'] : f;
  // longest first: an isti'adha and a basmala are found as both, not as the isti'adha alone
  const OPENINGS = [
    ...ISTIADHA.flatMap(f => [[...f, ...BASMALA], [...joined(f), ...BASMALA]].map(w => [w, true])),
    ...ISTIADHA.flatMap(f => [f, joined(f)].map(w => [w, false])),
    [BASMALA, true],
  ].filter(([w], i, all) => all.findIndex(([v]) => v.join() === w.join()) === i).map(([words, basmala]) => {
    const e = { ph: '', spans: [], wasl: [], basmala };
    for (const w of words) { e.spans.push([e.ph.length, e.ph.length + w.length]); e.ph += w; }
    e.m = Match.units(e.ph).length; e.first = Match.text(Match.units(e.ph).slice(0, 1));
    return e;
  });
  // what an isti'adha or basmala said first takes: { cut: heard units (0: none),
  // basmala: it ends with one }, or null: one is being said, so wait for the rest;
  // noBasmala: the aya read is al-Fatiha's first, the basmala itself
  const HARAKA = /^[\u064B-\u0652\u06E5\u06E6]+$/;
  function opening(heard, noBasmala = false) {
    const U = Match.units(heard);
    for (const e of OPENINGS) {
      if (noBasmala && e.basmala) continue;
      if (U.length && Match.text(U.slice(0, 1)) !== e.first) continue; // its first sound, as itself (not فَ for its ءَ)
      if (U.length < e.m + 3) {
        // all that was heard is its beginning, said right
        const st = Match.words(e, heard, heard.length, false), said = st.filter(x => x.state !== 'todo');
        if (said.length && st[0].state !== 'todo' && st[0].at?.[0] <= 1 && said.every(x => x.state !== 'err') && said[said.length - 1].at?.[1] >= U.length - 3) return null;
        continue;
      }
      // the shortest start of the reading that is all of it, said right
      for (let x = -3; x <= 3; x++) {
        const pre = Match.text(U.slice(0, e.m + x)), st = Match.words(e, pre, pre.length, true);
        if (st.filter(y => y.state !== 'ok').length > (st.length >= 4 ? 1 : 0) || st[0].state !== 'ok' || st[st.length - 1].state !== 'ok') continue;
        // the last word's haraka, when it was joined on to the aya, goes with it
        let cut = st[st.length - 1].at[1];
        while (cut < U.length && HARAKA.test(Match.text(U.slice(cut, cut + 1)))) cut++;
        return { cut, basmala: e.basmala };
      }
    }
    return { cut: 0, basmala: false };
  }
  const BUCKET = 8;    // letters: starts this close vote together
  const COMMON = 4000; // a run found in more places than this says little
  // the places a reading most likely began, best first: [{ ai, w, g, fit, ok, err, cut }]
  // (fit: how many of the heard sounds its words said right account for, so the
  // same reading fits the same text equally wherever it is; ok, err: its words
  // heard right and wrong there; g: the word counted from the Quran's start; cut: the heard sounds
  // before its first word, a false start, left out)
  // (range: [first aya, last aya], looked in alone)
  function locate(heard, conf, alts, n = 10, range = null) {
    // an isti'adha or a basmala said first is set aside (the basmala is al-Fatiha's
    // first aya here, which would be found instead of the aya read after it)
    const lead = opening(heard);
    if (lead === null) return [];
    if (lead.cut > 0) {
      const U = Match.units(heard), rest = Match.text(U.slice(lead.cut));
      const found = locate(rest, conf && Match.unitConf(heard, conf).slice(lead.cut), alts && Match.unitAlts(heard, alts).slice(lead.cut), n, range);
      // al-Fatiha read from its start, its basmala and all: from its basmala
      if (lead.basmala) for (const x of found) if (x.ai === 1 && x.w === 0) Object.assign(x, { ai: 0, g: 0 });
      for (const x of found) { x.cut += lead.cut; x.open = lead.cut; }
      return found;
    }
    const q = whole(), h = skeleton(heard).slice(0, 160), votes = new Map();
    for (let i = 0; i + 3 <= h.length; i++) {
      const l = q.grams.get(h.slice(i, i + 3));
      if (!l || (!range && l.length > COMMON)) continue;
      for (const p of l) {
        if (range && (q.at[p] < q.word0[range[0]] || q.at[p] >= q.word0[range[1] + 1])) continue; const b = Math.floor((p - i) / BUCKET); votes.set(b, (votes.get(b) || 0) + 1); }
    }
    const v = b => votes.get(b) || 0;
    const tops = [...votes.keys()].map(b => [b, v(b) + Math.max(v(b - 1), v(b + 1))]).sort((x, y) => y[1] - x[1]);
    const picked = [], out = [];
    for (const [b] of tops) {
      if (picked.length >= n) break;
      if (picked.some(c => Math.abs(c - b) <= 2)) continue;
      picked.push(b);
      // from a little before where the vote says, words enough for what was heard
      const p0 = Math.max(0, Math.min(q.s.length - 1, (b - 1) * BUCKET)), g0 = q.at[p0];
      const pEnd = Math.min(q.s.length - 1, p0 + BUCKET * 3 + Math.ceil(h.length * 1.5) + 16), g1 = q.at[pEnd] + 1;
      const ex = { ph: '', spans: [], wasl: [] }, words = [];
      for (let g = g0; g < g1;) {
        const [ai, w] = q.where(g), e = expect(ai, w), k = Math.min(e.spans.length, g1 - g), o = ex.ph.length;
        const cut = e.spans[k - 1][1];
        e.wasl.forEach(x => { if (x < k) ex.wasl.push(x + ex.spans.length); });
        for (let i = 0; i < k; i++) { ex.spans.push([e.spans[i][0] + o, e.spans[i][1] + o]); words.push(g + i); }
        ex.ph += e.ph.slice(0, cut);
        g += k;
      }
      const st = Match.words(ex, heard, heard.length, false, { freeLead: true, freeStart: true, conf, alts });
      // begun at the first two words heard right together: words wrong before them (a word right
      // among them at most, by chance) are a false start, a word or two of another aya said and
      // left, not the words before the one read
      const two = st.findIndex((x, i) => x.state === 'ok' && st[i + 1]?.state === 'ok');
      const first = two > 0 && st.slice(0, two).filter(x => x.state === 'ok').length <= 1 ? two : st.findIndex(x => x.state === 'ok');
      if (first < 0) continue;
      const ok = st.filter(x => x.state === 'ok').length, err = st.slice(first).filter(x => x.state === 'err').length;
      const said = new Uint8Array(heard.length + 1);
      for (const x of st) if (x.state === 'ok' && x.at) for (let k = x.at[0]; k < x.at[1]; k++) said[k] = 1;
      const g = words[first], [ai, w] = q.where(g);
      if (range && (ai < range[0] || ai > range[1])) continue;
      if (ai === 0) continue; // a basmala alone is not where a reading is
      out.push({ ai, w, g, fit: said.reduce((a, b) => a + b, 0), ok, err, cut: st[first].at?.[0] || 0, open: 0 });
    }
    // the same place found from two votes: once, at its best
    out.sort((x, y) => y.fit - x.fit || x.err - y.err);
    return out.filter((x, i) => !out.slice(0, i).some(y => Math.abs(y.g - x.g) <= 1));
  }

  return {
    CANDS, BASE_IDS, choice, mb, probe, upgrade, saved, savedVariants, use, bench: () => store.get('mu.bench', null), remove, load, prime, start, listen, stop, sounds, expect, expect2, locate, opening, path,
    ready: () => ready, listening: () => !!mic, quiet, hush, pace: () => ({ pace, near: refs ? refs.r.filter((_, i) => paceMask & 1 << i).map(([r]) => r) : [] }), lost: f => { onLost = f; }, sound: () => actx, info: () => info, recording,
    reprobe: () => { store.set('mu.choice', null); reset(); },
    rate, setRate, boost, score, gains, warm, warmed: () => warmed, micCheck, micWhy: () => micErr, toCpu, lighter, room, keepFiles, dead: f => { onDead = f; },
    // the server: where it reads ('server' | 'device'), this opening's way round it, the time left today
    where, onServer: () => onServer && ready, via: w => { if (via !== w) { via = w; reset(); } },
    setWhere: w => { store.set('mu.where', w); via = null; reset(); },
    quota: quotaNow, srvAsk, srvState: () => srvState, onQuota: f => { onQuota = f; }, busy: f => { onBusy = f; }, conn: f => { onConn = f; },
  };
})();
