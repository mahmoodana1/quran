// App files (html/css/js) come from the copy saved with this version, at once,
// with no wait on the network (the app opens as fast with a poor connection as
// with none). An update is a new sw.js (VERSION bumped with every change): the
// browser looks for one each time the app is opened or comes back, and the new
// worker saves the new files before it takes over, the page then loaded again
// (app.js: controllerchange). Data and fonts are cache-first; app.js
// requests data with ?v=N, so bumping DATA_VERSION there fetches new copies.
// Hafs page fonts (verses.quran.foundation) are cached as pages are opened.
// Recitation audio: see audioResponse below.
const VERSION = 'quran-v256';
const TAFSIR = 'tafsir-saadi';
// the other tafsirs (app.js: TAFASIR), an aya at a time from GitHub, kept once read, across versions
const TAFSIR_MORE = 'tafsir-more';
// recitation files saved by the app (or while listening); kept across versions.
// Hafs: aya files from everyayah.com; the other riwayat: surah files from
// mp3quran.net, saved only by the download in the settings
const AUDIO = 'audio-yasser-128';
const RIWAYA_AUDIO = 'audio-riwayat';
// the speech recogniser's code (transformers.js and its ONNX runtime, pinned
// versions from jsDelivr), kept across versions so التسميع works offline; the
// model itself is cached by transformers.js
const ASR = 'asr-lib';
// page fonts never change, so they live in their own cache across versions
const FONTS = 'qcf-v2-fonts';
// the Quran text files and local fonts also outlive app updates, so a phone that
// saved the mushaf for offline use keeps it
const MUSHAF = 'mushaf-data';
// downloaded speech models: transformers.js keeps Whisper in 'transformers-cache',
// mu-worker.js keeps Muaalem in 'muaalem-lab' (shared with the lab in
// quran-models, on the same site); they must outlive app updates too
const MODELS = ['transformers-cache', 'muaalem-lab'];
const SHELL = ['./', 'index.html', 'app.css', 'desk.css', 'app.js', 'desk.js', 'sync.js', 'plan.js', 'extras.js', 'marks.js', 'prayer.js', 'adhkar.js', 'hadith.js', 'hadith.css', 'hadith-worker.js', 'listen.js', 'recite.js', 'hifz.js', 'word.js', 'asr-worker.js', 'match.js', 'mu.js', 'mu-worker.js', 'ctc.js', 'fbank.js', 'capture.js', 'install.js', 'ui.css', 'ui.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];

// a file of this very version. While a push spreads, GitHub's servers may give some files new and some
// old: a phone that updated in that moment kept an old recite.js beside the new app.js (v255: the reciting
// bar then stayed over the line being read). Each script is published with its version on its last line
// (pages.yml); another's is asked for again, and past TRIES the update waits for the next opening
const TRIES = 6, LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname); // (served from the sources: no versions in them)
async function fetchNew(u) {
  for (let i = 0; ; i++) {
    const res = await fetch(new Request(`${u}${u.includes('?') ? '&' : '?'}v=${VERSION}${i ? '.' + i : ''}`, { cache: 'reload' }));
    const its = res.ok && !LOCAL && /\.js$/.test(u) ? (await res.clone().text()).match(/\/\*(quran-v\d+)\*\/\s*$/)?.[1] || 'older' : null;
    if (res.ok && (its === null || its === VERSION)) return res;
    if (i >= TRIES - 1) throw new Error(`${u} ${its || res.status}`);
    await new Promise(r => setTimeout(r, 4000));
  }
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION)
    // each file asked for past every cache on the way (GitHub's CDN keeps a file up to ten minutes
    // after a push: a version saved in that time kept an old file of it for as long as it lasted),
    // and saved under its own name
    .then(c => Promise.all(SHELL.map(async u => {
      const res = await fetchNew(u);
      await c.put(new URL(u, self.registration.scope).href, res);
    })))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== FONTS && k !== ASR && k !== AUDIO && k !== RIWAYA_AUDIO && k !== TAFSIR && k !== TAFSIR_MORE && k !== MUSHAF && !MODELS.includes(k)).map(k => caches.delete(k))))
    .then(moveFonts)
    .then(() => self.clients.claim()));
});
// the mushaf's page fonts are the app's own now (fonts/qcf/, copied from verses.quran.foundation):
// those a phone kept under the old address put under the new, so nothing is fetched twice
async function moveFonts() {
  try {
    const c = await caches.open(FONTS), OLD = 'https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/';
    for (const req of await c.keys()) {
      if (!req.url.startsWith(OLD)) continue;
      const res = await c.match(req);
      if (res) await c.put(new URL(`fonts/qcf/${req.url.slice(OLD.length)}`, self.registration.scope).href, new Response(await res.blob(), { headers: { 'Content-Type': 'font/woff2' } }));
      await c.delete(req);
    }
  } catch {}
}


self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'everyayah.com') {
    e.respondWith(audioResponse(e.request));
    return;
  }
  if (url.hostname === 'cdn.mp3quran.net') {
    // the app reads one aya at a time with a range of the surah's file
    e.respondWith(caches.open(RIWAYA_AUDIO).then(c => c.match(e.request.url)).then(hit => hit ? ranged(hit, e.request) : fetch(e.request)));
    return;
  }
  if (url.hostname === 'cdn.jsdelivr.net' && /^\/npm\/(@huggingface\/transformers|onnxruntime-web)@/.test(url.pathname)) {
    e.respondWith(caches.open(ASR).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  if (url.hostname === 'raw.githubusercontent.com' && url.pathname.startsWith('/spa5k/tafsir_api/')) {
    e.respondWith(caches.open(TAFSIR_MORE).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin === location.origin && url.pathname.includes('/fonts/qcf/')) {
    e.respondWith(caches.open(FONTS).then(async c => {
      const key = url.origin + url.pathname;
      const hit = await c.match(key);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(key, res.clone());
      return res;
    }));
    return;
  }
  if (url.hostname === 'verses.quran.foundation') {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // the recitation check's libraries, kept in the models' repository: once fetched, kept (as above)
  if (url.pathname.startsWith('/quran-models/lib/')) {
    e.respondWith(caches.open(ASR).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  // the model repository on the same site: fetched as is (the worker keeps its own copy)
  if (!url.pathname.startsWith(new URL('./', location.href).pathname)) return;
  if (/\/data\/tafsir\//.test(url.pathname)) {
    // tafsir files live in their own cache, kept across app updates
    e.respondWith(caches.open(TAFSIR).then(async c => {
      const key = url.origin + url.pathname;
      const hit = await c.match(key);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(key, res.clone());
      return res;
    }));
    return;
  }
  if (url.pathname.endsWith('/stats.html')) return; // (the owner's stats page: always fresh, never kept)
  const assets = /\/(data|fonts)\//.test(url.pathname);
  e.respondWith(caches.open(assets ? MUSHAF : VERSION).then(async c => {
    if (assets) {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return isolate(hit);
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) c.put(e.request, res.clone());
      return isolate(res);
    } catch {
      return Response.error();
    }
  }));
});

// The app's own pages and scripts are served cross-origin isolated (static
// hosts such as GitHub Pages cannot send these headers), which lets the speech
// model use several CPU cores. 'credentialless' keeps other sites' audio and
// fonts loading as before; browsers that don't know it simply stay as they were.
function isolate(res) {
  if (res.type !== 'basic' && res.type !== 'default') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

// Serve a saved recitation file, honouring Range requests (Safari's <audio>
// always asks for ranges). Unsaved files come from the network and, when the
// full file is fetched, are saved for next time.
async function audioResponse(req) {
  const cache = await caches.open(AUDIO);
  const hit = await cache.match(req.url);
  if (!hit) {
    if (req.headers.has('range')) {
      // fetch the whole file once in the background so it's offline next time
      fetch(req.url, { mode: 'cors' }).then(r => r.ok && cache.put(req.url, r)).catch(() => {});
      return fetch(req);
    }
    const res = await fetch(req.url, { mode: 'cors' });
    if (res.ok) cache.put(req.url, res.clone());
    return res;
  }
  return ranged(hit, req);
}

// the part of a saved file a Range request asks for (a slice of its Blob,
// so a whole surah's file is not read into memory for one aya)
async function ranged(hit, req) {
  const range = req.headers.get('range');
  if (!range) return hit;
  const blob = await hit.blob();
  const size = blob.size;
  const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
  let start = m[1] ? +m[1] : 0;
  let end = m[2] ? +m[2] : size - 1;
  if (!m[1] && m[2]) { start = size - +m[2]; end = size - 1; } // suffix range
  end = Math.min(end, size - 1);
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}
