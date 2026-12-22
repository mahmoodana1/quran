#!/usr/bin/env python3
"""data/juzay-intro.json: Ibn Juzayy's own introduction to al-Tashil li-'Ulum al-Tanzil (d. 741 AH):
his preface, the first muqaddima (twelve chapters on the sciences of the Quran) and the second (the
words that recur in the Quran, by letter). From al-Maktaba al-Shamela, book 30186 (Dar Taybah
al-Khadra'), pages 42-225 there, without the editor's preface and footnotes.

  python3 tools/juzay_intro.py <dir with the pages, N.html; those missing are fetched>
"""
import html, json, os, re, sys, time, urllib.request

FIRST, LAST = 42, 225
AR = '٠-٩0-9'
d = sys.argv[1]


def page(n):
    f = os.path.join(d, f'{n}.html')
    if not os.path.exists(f):
        req = urllib.request.Request(f'https://shamela.ws/book/30186/{n}', headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=60) as r:
            open(f, 'wb').write(r.read())
        time.sleep(.5)
    t = open(f, encoding='utf-8').read()
    m = re.search(r'<div class="nass" data-page-id="(\d+)"[^>]*>(.*?)</div>\s*<div id="appended', t, re.S)
    assert m and int(m[1]) == n, n
    b = re.sub(r'<a [^>]*btn_tag.*?</a>', '', m[2], flags=re.S)
    b = re.sub(r'<p class="hamesh">.*?</p>', '', b, flags=re.S)               # the editor's footnotes
    b = re.sub(rf'\s*<span class="c2">\([{AR}]+\)</span>', '', b)             # and their marks
    out = []
    for p in re.findall(r'<p[^>]*>(.*?)</p>', b, re.S):
        for x in re.split(r'<br ?/?>', p):
            x = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]*>', '', x))).strip()
            if x:
                out.append(x)
    return out


HEAD = re.compile(r'^[(\[]\s*((?:المقدم|الباب|حرف )[^)\]]*)[)\]]\s*(.*)$')
bare = lambda s: re.sub(r'[\u064B-\u0652]', '', s)
parts = [{'t': 'خطبة الكتاب', 's': '', 'p': []}]
for n in range(FIRST, LAST + 1):
    for i, x in enumerate(page(n)):
        m = HEAD.match(x)
        if m:
            parts.append({'t': bare(m[1]).strip(), 's': bare(m[2]).strip(' .:'), 'p': []})
            continue
        ps = parts[-1]['p']
        # a paragraph the printed page cut in two
        if i == 0 and ps and not re.search(r'[.:؟!…]["»)\]﴾]*$', ps[-1]):
            ps[-1] += ' ' + x
        else:
            ps.append(x)

json.dump({'parts': [[p['t'], p['s'], '\n'.join(p['p'])] for p in parts]},
          open(os.path.join(os.path.dirname(__file__), '..', 'data', 'juzay-intro.json'), 'w', encoding='utf-8'),
          ensure_ascii=False, separators=(',', ':'))
for p in parts:
    print(p['t'], '|', p['s'], '|', len(p['p']), sum(map(len, p['p'])))
