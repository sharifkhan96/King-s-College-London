"""Positions for street name signs and banners. usage: streets.py <osm area.json> <web/data dir>"""
import sys, json, math
import numpy as np
from pyproj import Transformer
from PIL import Image
T = Transformer.from_crs(4326, 27700, always_xy=True); solid = np.array(Image.open(sys.argv[2]+'/solid.png')); rt = np.array(Image.open(sys.argv[2]+'/routes.png')); out = []; last = {}
for e in json.load(open(sys.argv[1]))['elements']:
    t = e.get('tags', {})
    if e['type'] != 'way' or not t.get('name') or t.get('highway') not in ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'pedestrian', 'living_street', 'service') or t.get('tunnel') or t.get('name') in ('Strand Underpass',): continue
    x, y = T.transform([p['lon'] for p in e['geometry']], [p['lat'] for p in e['geometry']]); c = np.c_[np.array(x)-530200, np.array(y)-179050]
    for a, b in zip(c[:-1], c[1:]):
        L = math.dist(a, b)
        if L < 12: continue
        m = (a+b)/2; d = (b-a)/L; n = np.array([-d[1], d[0]])
        if any(math.dist(m, q) < 110 for q in last.get(t['name'], [])): continue
        for s in (1, -1):                            # first free spot on the pavement, clear of the carriageway and walls
            for w in np.arange(3, 13, .5):
                q = m+n*s*w; i, j = int(q[0]), int(q[1])
                if not (3 < i < 3046 and 3 < j < 2396): break
                if solid[j, i]: break
                if not rt[int(q[1]/2.5), int(q[0]/2.5), 1] and rt[int(q[1]/2.5), int(q[0]/2.5), 0] and not solid[j-1:j+2, i-1:i+2].any():
                    out.append([t['name'], round(float(q[0]), 1), round(float(q[1]), 1), round(math.atan2(d[1], d[0]), 2)]); last.setdefault(t['name'], []).append(m); break
            else: continue
            if last.get(t['name']) and last[t['name']][-1] is m: break
json.dump(out, open(sys.argv[2]+'/streets.json', 'w'), ensure_ascii=False, separators=(',', ':')); print('street signs', len(out), 'streets', len(last))
