"""Collects short, sourced descriptions of landmarks from Wikipedia. usage: facts.py <osm area.json> <web/data dir>"""
import sys, os, json, re, urllib.request, urllib.parse, time
import numpy as np
from pyproj import Transformer
T = Transformer.from_crs(4326, 27700, always_xy=True); els = json.load(open(sys.argv[1]))['elements']; pl = {p['o']: p for p in json.load(open(sys.argv[2]+'/places.json'))}; W = {}
for e in els:
    t = e.get('tags', {}); w = t.get('wikipedia', '')
    if not w.startswith('en:') or 'highway' in t: continue
    w = w[3:].split('#')[0]
    if e['type'] == 'node': x, y = e['lon'], e['lat']
    else: b = e['bounds']; x, y = (b['minlon']+b['maxlon'])/2, (b['minlat']+b['maxlat'])/2
    x, y = T.transform(x, y); x -= 530200; y -= 179050
    if not (5 < x < 3045 and 5 < y < 2395): continue
    r = W.setdefault(w, dict(t=w, x=round(x, 1), y=round(y, 1), o=[], m={})); r['o'].append(e['id']) if e['id'] in pl else None
    for k in ('architect', 'start_date', 'listed_status', 'heritage:operator'):
        if t.get(k): r['m'].setdefault(k, t[k])
API = 'https://en.wikipedia.org/w/api.php?'
def ask(ts):                                        # up to 20 introductions per request
    q = dict(action='query', format='json', formatversion=2, redirects=1, prop='extracts|info|pageprops', ppprop='disambiguation', inprop='url', exintro=1, explaintext=1, exlimit=20, titles='|'.join(ts))
    for k in range(4):
        try:
            j = json.load(urllib.request.urlopen(urllib.request.Request(API+urllib.parse.urlencode(q), headers={'User-Agent': 'campus-3d-prototype/0.1'}), timeout=20))['query']; m = {}
            for r in j.get('normalized', [])+j.get('redirects', []): m[r['from']] = r['to']
            pg = {p['title']: p for p in j['pages']}; o = {}
            for t in ts:
                u = t
                for _ in range(3): u = m.get(u, u)
                p = pg.get(u); o[t] = p if p and p.get('extract') and 'pageprops' not in p else None
            return o
        except urllib.error.HTTPError as e: time.sleep(min(60, int(e.headers.get('retry-after') or 10)+1))      # be polite: wait as long as asked
        except Exception: time.sleep(3)
    return {}
EXTRA = ["King's College London", 'Bush House', 'Maughan Library', "King's College London Chapel", 'Ivison Macadam', 'Rosalind Franklin', 'Maurice Wilkins', 'James Clerk Maxwell', 'Thomas Hodgkin', 'Virginia Woolf', 'Greenwood Theatre', 'Science Gallery', "King's College London Students' Union", "Guy's Hospital", "Guy's Campus", 'Edmond Safra', 'Desmond Tutu', 'John Keats', 'Florence Nightingale', "St Thomas' Hospital", 'Robert Smirke (architect)', 'James Gibbs', 'James Pennethorne', 'George Gilbert Scott', 'Deryck Maughan', "St Thomas's Hospital Medical School", 'Franklin-Wilkins Building', 'Strand Campus', 'Waterloo Campus', 'Hunt\'s House', 'Somerset House', 'Strand, London']
ts = list(dict.fromkeys([*W, *EXTRA])); CACHE = os.path.join(os.path.dirname(sys.argv[1]), 'wiki_cache.json'); R = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
for size in (15, 5):
    miss = [t for t in ts if not R.get(t)]
    for i in range(0, len(miss), size):
        R.update({k: v for k, v in ask(miss[i:i+size]).items() if v}); json.dump(R, open(CACHE, 'w')); time.sleep(1.2)
if len(sys.argv) > 3: json.dump({t: R[t] and dict(u=R[t]['fullurl'], x=R[t]['extract']) for t in EXTRA if t in R}, open(sys.argv[3], 'w'), ensure_ascii=False, indent=1)
out = []
for w, r in W.items():
    j = R.get(w)
    if not j: continue
    s = re.split(r'(?<=[a-z\d)\]][.])\s+(?=[A-Z])', j['extract'].split('\n\n')[0].replace('\n', ' ')); d = ''
    for q in s:
        if len(d)+len(q) > 330 and d: break
        d += (' ' if d else '')+q
    r.update(d=d[:420], u=j['fullurl'], t=j['title']); out.append({k: v for k, v in r.items() if v})
json.dump(out, open(sys.argv[2]+'/facts.json', 'w'), ensure_ascii=False, separators=(',', ':')); print('articles', len(W), 'kept', len(out))
