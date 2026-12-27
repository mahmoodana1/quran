// node --test tests/   (ctc.js: each word against it with one haraka or one letter another)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gains } from '../ctc.js';
// a small alphabet, 0 the blank; frames saying a text, each sound two frames and a blank, surely (p)
const V = ['', 'َ', 'ُ', 'ِ', 'ب', 'ت', 'ك', 'ل'], ids = new Map(V.map((c, i) => [c, i]).filter(([, i]) => i));
const har = [1, 2, 3], letters = [4, 5, 6, 7];
const frames = (text, p = 0.9) => {
  const L = [], row = v => L.push(Float32Array.from(V, (_, i) => Math.log(i === v ? p : (1 - p) / (V.length - 1))));
  row(0);
  for (const c of text) { row(ids.get(c)); row(ids.get(c)); row(0); }
  return L;
};
const ask = (said, words) => { const L = frames(said); return gains(t => L[t], 0, L.length, words, ids, har, letters, []).words; };
test('said as written: nothing fits better', () => {
  for (const w of ask('كَتَبَلَكُ', ['كَتَبَ', 'لَكُ'])) { assert.ok(w.h[0] < 0); assert.ok(w.l[0] < 0); }
});
test('one haraka another: found, in its word and place', () => {
  const [a, b] = ask('كَتِبَلَكُ', ['كَتَبَ', 'لَكُ']);
  assert.ok(a.h[0] > 4); assert.deepEqual(a.h.slice(1), [3, 3]);
  assert.ok(b.h[0] < 0);
});
test('one letter another: found', () => {
  const [a, b] = ask('كَتَبَتَكُ', ['كَتَبَ', 'لَكُ']);
  assert.ok(b.l[0] > 4); assert.deepEqual(b.l.slice(1), [0, 5]);
  assert.ok(a.l[0] < 0);
});
test('a last haraka dropped at a stop is not another haraka', () => {
  const [, b] = ask('كَتَبَلَك', ['كَتَبَ', 'لَكُ']);
  assert.ok(b.h[0] <= 0.5);
});
