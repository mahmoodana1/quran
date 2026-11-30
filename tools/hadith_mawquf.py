# The chains of a marfu' hadith that its author gives as the companion's own words (موقوف): where he
# says so right after the companion, as al-Bukhari in 7042: «…عن أبي هريرة، قوله» (only where it is
# said in so many words; a way that just goes on «قال: …» without the Prophet ﷺ is left). Marked on
# the hadith as 'mw': the indices of those chains in 'c' (hadith.js: no line from that companion to
# the Prophet ﷺ in its chain, «موقوف» on its book in the tree). Run by tools/hadith.py, or alone on
# data/hadith/ as built:   python3 tools/hadith_mawquf.py
import json, re, glob

DIAC = re.compile('[ً-ْٰ]')
SAID = re.compile(r'\s*[،,:]?\s*(?:رضي الله عن\w+\s*[،,]?\s*)?(?:[،,:]\s*)?(?:قوله|من قوله|موقوفا|موقوف|لم يرفعه|ولم يرفعه)')

def mark(h, R):
    """The indices of h's chains its text gives as mawquf, or []."""
    c, spans, t = h.get('c') or [], h.get('r') or [], h.get('t', '')
    if len(c) < 2 or not (h.get('ty') is None or h.get('ty') == 0): return []
    plain = lambda a, b: DIAC.sub('', t[a:b])
    said = []
    for m, (s, e, rid) in enumerate(spans):
        if R.get(str(rid), ['', 0])[1] != 1: continue
        after = plain(e, e + 30)
        if SAID.match(after): said.append(m)
    out = set()
    for m in said:
        # the chain that ends as the text does before this companion: the longest match, going back
        best, bi = 0, None
        for i, ch in enumerate(c):
            names = [x for x in ch if x not in (30000, 30001, 30002, 1131)]
            n = 0
            while n < len(names) and m - n >= 0 and spans[m - n][2] == names[-1 - n]: n += 1
            if n > best: best, bi = n, i
        if bi is not None and best >= 2: out.add(bi)
    return sorted(out)

def run(out='data/hadith'):
    n = 0
    for p in glob.glob(f'{out}/*/*.json'):
        if '/rawi/' in p or '/search/' in p: continue
        d = json.load(open(p))
        if not isinstance(d, dict) or 'h' not in d: continue
        touched = False
        for h in d['h']:
            mw = mark(h, d['R'])
            if mw != h.get('mw', []):
                touched = True
                if mw: h['mw'] = mw
                else: h.pop('mw', None)
            n += bool(mw)
        if touched: json.dump(d, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
    return n

if __name__ == '__main__':
    print(run(), 'hadiths with a mawquf way marked')
