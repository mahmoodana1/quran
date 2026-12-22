// node --test tests/   (the data the app ships agrees with itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const root = new URL('../', import.meta.url), read = f => readFileSync(new URL(f, root), 'utf8'), json = f => JSON.parse(read(f));

const meta = json('data/meta.json');
const counts = {};
for (const r of meta.riwayat) {
  const d = json(`data/${r.id}.json`), c = Array(114).fill(0);
  for (const a of d.ayas) c[a[0] - 1]++;
  counts[r.id] = c;
}

test('every riwaya has 114 surahs', () => {
  for (const [id, c] of Object.entries(counts)) assert.ok(c.every(n => n > 0), id);
  assert.equal(counts.hafs.reduce((a, b) => a + b), 6236);
});

test('recitation timing: each aya a start (and the end), in order, sizes for every surah', () => {
  for (const f of readdirSync(new URL('data/audio/', root))) {
    const d = json('data/audio/' + f), rid = f.split('.')[0];
    assert.ok(counts[rid], f);
    assert.equal(d.t.length, 114, f);
    assert.equal(d.size.length, 114, f);
    assert.ok(/^https:\/\//.test(d.url), f);
    d.t.forEach((t, s) => {
      assert.equal(t.length, counts[rid][s] + 1, `${f} surah ${s + 1}`);
      for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1], `${f} ${s + 1}:${i}`);
      assert.ok(d.size[s] > 0, `${f} size ${s + 1}`);
    });
  }
});

test('the continuous Hafs reciters (HAFS_CONT) each have their timing', () => {
  const app = read('app.js'), m = app.match(/const HAFS_CONT = \{([^}]+)\}/);
  assert.ok(m, 'HAFS_CONT');
  const ids = [...m[1].matchAll(/['"]?([\w-]+)['"]?\s*:/g)].map(x => x[1]);
  assert.ok(ids.length >= 19);
  for (const id of ids) assert.ok(existsSync(new URL(`data/audio/hafs.${id}.json`, root)), id);
});

test('the service worker caches files that exist, and the page loads them', () => {
  const sw = read('sw.js'), shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  for (const f of shell) if (f !== './') assert.ok(existsSync(new URL(f, root)), f);
  const html = read('index.html');
  for (const [, f] of html.matchAll(/<script src="([^"]+)"/g)) {
    assert.ok(existsSync(new URL(f, root)), f);
    // (dev.js and dev.css: dev mode's only, fetched on a device with it on and kept then, never
    // downloaded for anyone else, so not in the shell)
    if (!f.startsWith('http') && f !== 'dev.js') assert.ok(shell.includes(f), `${f} not cached by sw.js`);
  }
  // and the scripts app.js runs once the first page is shown (LATER)
  const later = JSON.parse(read('app.js').match(/const LATER = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  assert.ok(later.includes('recite.js'));
  for (const f of later) assert.ok(existsSync(new URL(f, root)) && shell.includes(f), `${f} not cached by sw.js`);
});

test('surah info and causes of revelation', () => {
  const si = json('data/surah-info.json');
  assert.equal(si.surahs.length, 114);
  const as = json('data/asbab.json');
  for (const k of Object.keys(as.ayas)) assert.match(k, /^\d+:\d+(-\d+)?$/);
  // صحيح أسباب النزول: [surah, [ayas], [[paragraph, ...], ...]], each aya one of its surah's (Hafs)
  const hafs = counts.hafs, sh = json('data/asbab-sahih.json');
  assert.ok(sh.list.length > 150);
  for (const [s, l, nar] of sh.list) {
    assert.ok(s >= 1 && s <= 114 && l.length && l.every(n => Number.isInteger(n) && n >= 1 && n <= hafs[s - 1]), `${s}:${l}`);
    assert.ok(nar.length && nar.every(ps => ps.length && ps.every(p => typeof p === 'string' && p && !/[{}]|<(?!\/?q>)/.test(p))), `${s}:${l}`);
  }
});

test("index.html's first script asks for the data app.js will (DATA_VERSION), and Hafs's texts are apart", () => {
  const v = read('app.js').match(/const DATA_VERSION = (\d+);/)?.[1], w = read('index.html').match(/var V = (\d+); \/\/ = DATA_VERSION/)?.[1];
  assert.ok(v && v === w, `app.js ${v}, index.html ${w}`);
  const h = json('data/hafs.json'), t = json('data/hafs-text.json'), e = json('data/emlaey.json');
  assert.ok(!h.utext && !meta.emlaey, 'the texts are not in the files the first page waits for');
  assert.equal(t.length, h.ayas.length);
  assert.equal(e.length, meta.hafs.length);
  // the pages it asks the surahs' names font for: those with a surah's heading or basmala
  const sb = read('index.html').match(/var SB = '([\d,]+)';/)?.[1];
  assert.equal(sb, h.pages.flatMap((p, i) => p.some(l => Array.isArray(l) && (l[0] === 'H' || l[0] === 'B')) ? [i + 1] : []).join(','));
});

test('الحديث: every kitab has its parts, each hadith its text, the names its chains need, the narrators their cards', () => {
  const ix = json('data/hadith/index.json');
  assert.deepEqual(ix.books.map(b => b.id), ['bukhari', 'muslim', 'abudawud']);
  const shards = {};
  for (const b of ix.books) {
    let n = 0;
    b.k.forEach(([t, count, , parts], k) => {
      let got = 0;
      for (let p = 0; p < parts; p++) {
        const d = json(`data/hadith/${b.id}/${k}-${p}.json`);
        for (const h of d.h) {
          assert.ok(h.t && h.n.length, `${b.id} ${k}-${p}`);
          for (const c of h.c || []) for (const id of c) assert.ok(d.R[id], `${b.id} ${h.n[0]}: name of ${id}`);
          for (const q of h.q || []) assert.ok(q[0] < q[1] && q[1] <= h.t.length);
          if (h.m) assert.ok(h.m[0] < h.m[1] && h.m[1] <= h.t.length);
        }
        got += d.h.length;
      }
      assert.equal(got, count, `${b.id} kitab ${k}`);
      n += got;
    });
    assert.equal(n, b.n, b.id);
  }
  // a few known: Bukhari 1, Muslim 2564 (Abd al-Baqi), Abu Dawud 1 graded by al-Albani
  const b1 = json('data/hadith/bukhari/0-0.json').h[0];
  assert.ok(b1.n.includes(1) && b1.t.replace(/[\u064B-\u0652\u0670]/g, '').includes('إنما الأعمال بالنيات'));
  assert.ok(b1.o.some(o => o[0] === 'muslim' && o[3] === 1907));
  const ad1 = json('data/hadith/abudawud/0-0.json').h[0];
  assert.ok(ad1.gr.some(([who]) => who === 'الألباني'));
  for (const f of readdirSync(new URL('data/hadith/rawi/', root))) Object.assign(shards, json('data/hadith/rawi/' + f));
  assert.ok(shards[7272]?.s.includes('الزهري'));
  assert.equal(json('data/hadith/search/rawi.json').length, Object.keys(shards).length);
});

// الحديث: the source's placeholders are not narrators, the grades are Ibn Hajar's where he gave one
// (tools/taqrib.py), and the ways an author gives as «قوله» are marked (tools/hadith_mawquf.py)
test('hadith narrators: placeholders ungraded, grades from the Taqrib', () => {
  const card = id => json(`data/hadith/rawi/${id % 64}.json`)[id];
  for (const id of [30000, 30001, 30002, 1131]) assert.equal(card(id).k, 0, `placeholder ${id}`);
  assert.equal(card(457).k, 5);   // أحمد بن عبد الرحمن بن وهب: «صدوق تغير بأخرة», not ضعيف
  assert.equal(card(379).k, 6);   // مصدع: «مقبول», not مجهول
  assert.equal(card(4606).k, 8);  // عبد الكريم بن أبي المخارق: «ضعيف», not متروك
  for (const f of readdirSync(new URL('data/hadith/rawi/', root))) for (const c of Object.values(json(`data/hadith/rawi/${f}`))) {
    for (const key of ['te', 'st']) for (const x of c[key] || []) assert.ok(![30000, 30001, 30002, 1131].includes(x[0]) || c.k === 0, `${c.s}: a placeholder among his ${key}`);
  }
});
test('hadith 7042: three of its ways given as «قوله» are mawquf, the marfu\' one is not', () => {
  const d = json('data/hadith/bukhari/90-0.json'), h = d.h.find(x => x.n[0] === 7042);
  assert.deepEqual(h.mw, [0, 1, 2]);
  const marfu = h.c.findIndex(c => c.includes(746)); // أيوب السختياني
  assert.ok(!h.mw.includes(marfu));
});

test("Ibn Juzayy's introduction: his preface, twelve chapters, the words by letter, no footnote marks", () => {
  const { parts } = JSON.parse(readFileSync(new URL('../data/juzay-intro.json', import.meta.url)));
  assert.equal(parts.filter(p => p[0].startsWith('الباب ')).length, 12);
  assert.equal(parts.filter(p => p[0].startsWith('حرف ')).length, 28);
  assert.ok(parts[1][0] === 'المقدمة الأولى' && parts.some(p => p[0] === 'المقدمة الثانية'));
  for (const [t, , text] of parts) assert.ok(text && !/[<>]|\([٠-٩]+\)/.test(text), t);
});
