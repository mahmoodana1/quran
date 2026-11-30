# Bring data/hadith/ built before tools/taqrib.py up to it, in place (tools/hadith.py now does the
# same while building): each narrator's level from Ibn Hajar's words in the Taqrib where they say,
# his words as the verdict (and 'ih' where the level is his), the graph's placeholders level 0.
#   python3 tools/hadith_grades.py
import json, os, sys, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from taqrib import grade

OUT = 'data/hadith'
NOT_RAWI = {30000, 30001, 30002, 1131}
dump = lambda d, p: json.dump(d, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
cards = {p: json.load(open(p)) for p in glob.glob(f'{OUT}/rawi/*.json')}
K = {}
for d in cards.values():
    for rid, c in d.items():
        rid = int(rid)
        if rid in NOT_RAWI: K[rid] = 0; c['k'] = 0; continue
        k0 = c.get('k0', c['k'])  # the graph's own, kept to make this rerunnable
        lv, w, his = grade(k0, c.get('q', []))
        c['k0'] = k0; c['k'] = lv; K[rid] = lv
        if w: c['rk'] = w
        if his: c['ih'] = 1
        else: c.pop('ih', None)
changed = 0
for d in cards.values():
    for c in d.values():
        for key in ('te', 'st'):
            if key in c:
                c[key] = [[x, n, m, K.get(x, k)] for x, n, m, k in c[key] if x not in NOT_RAWI]
for p, d in cards.items(): dump(d, p)
for p in glob.glob(f'{OUT}/*/*.json'):
    if '/rawi/' in p or '/search/' in p: continue
    d = json.load(open(p))
    if not isinstance(d, dict) or 'R' not in d: continue
    for rid, v in d['R'].items():
        if int(rid) in K and v[1] != K[int(rid)]: v[1] = K[int(rid)]; changed += 1
    dump(d, p)
p = f'{OUT}/search/rawi.json'
dump([[rid, n, K.get(rid, k), c] for rid, n, k, c in json.load(open(p))], p)
print(len(K), 'narrators;', changed, 'grades changed in the kutub')
