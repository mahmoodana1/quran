// node --test tests/   (التسميع: one wrong letter, or a word cut short, with opt.tight)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const Match = createRequire(import.meta.url)('../match.js');
const phon = JSON.parse(readFileSync(new URL('../data/phon-hafs.json', import.meta.url), 'utf8'));
const entry = ai => { const [ph, f, wasl] = phon[ai], spans = []; for (let i = 0; i < f.length; i += 2) spans.push([f[i], f[i + 1]]); return { ph, spans, wasl: wasl || [] }; };
const say = (ai, k, from, to, tight, conf = 1) => {
  const e = entry(ai), w = e.spans.map(s => e.ph.slice(...s));
  assert.ok(w[k].includes(from), w[k]);
  w[k] = w[k].replace(from, to);
  const h = w.join('');
  return Match.words(e, h, h.length, true, { tight, conf: [...h].map(() => conf), freeLead: true })[k];
};
test('one wrong letter, surely heard: marked in the first word and the last, with tight only', () => {
  assert.equal(say(1, 0, 'د', 'ش', 'mid').state, 'err');
  assert.equal(say(1, 0, 'د', 'ش', undefined).state, 'ok');
  assert.equal(say(1, 3, 'ل', 'ش', 'mid').state, 'err');
});
test('heard unsurely: the clear level marks it, the others do not', () => {
  assert.equal(say(1, 0, 'د', 'ش', 'clear', 0.85).state, 'err');
  assert.equal(say(1, 0, 'د', 'ش', 'mid', 0.85).state, 'ok');
  assert.equal(say(1, 0, 'د', 'ش', 'noisy', 0.96).state, 'ok');
});
test('every aya said as written, at every level: nothing marked', () => {
  for (const tight of ['clear', 'mid', 'noisy']) for (let ai = 0; ai < 6236; ai += 97) {
    const e = entry(ai);
    assert.ok(Match.words(e, e.ph, e.ph.length, true, { tight }).every(x => x.state === 'ok'), `aya ${ai} ${tight}`);
  }
});
