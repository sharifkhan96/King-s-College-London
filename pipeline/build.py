"""OSM + Environment Agency LiDAR -> compact 3D city files for the web viewer.
usage: build.py <osm area.json> <lidar dir> <output dir>
World frame: metres, x = easting-E0, y(north) = northing-N0, z = metres above sea level (ODN)."""
import sys, json, re, math, struct, hashlib
from multiprocessing import Pool
import numpy as np, tifffile, shapely, mapbox_earcut as earcut
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box
from shapely.ops import unary_union, polygonize
from shapely.strtree import STRtree
from scipy import ndimage as ndi
from pyproj import Transformer
from PIL import Image, ImageDraw
Image.MAX_IMAGE_PIXELS = None
OSM, LID, OUT = sys.argv[1:4]
E0, N0, W, H = 530200, 179050, 3050, 2400
AREA = box(0, 0, W, H)
T = Transformer.from_crs(4326, 27700, always_xy=True)

def grid(k):
    a = np.hstack([tifffile.imread(f'{LID}/{k}_{e}.tif') for e in (530200, 531725)]).astype('f4')
    return a[::-1]                       # row 0 = south
dtm = np.clip(grid('dtm'), -3, 60); lz = np.clip(grid('lz'), -3, 330); fz = np.clip(grid('fz'), -3, 330)
lzm = ndi.median_filter(lz, 3)

def samp(a, x, y):
    return a[np.clip(np.asarray(y).astype(int), 0, H-1), np.clip(np.asarray(x).astype(int), 0, W-1)]
def num(s):
    m = re.search(r'-?\d+(\.\d+)?', str(s or '')); return float(m[0]) if m else None
def line(g):
    g = [p for p in g if p]
    x, y = T.transform([p['lon'] for p in g], [p['lat'] for p in g])
    return np.c_[np.array(x)-E0, np.array(y)-N0]
def polys(g):
    if g.is_empty: return []
    if g.geom_type == 'Polygon': return [g]
    return [p for q in getattr(g, 'geoms', []) for p in polys(q)]
def geom(e):
    try:
        if e['type'] == 'way':
            c = line(e['geometry'])
            return Polygon(c).buffer(0) if len(c) > 3 and np.allclose(c[0], c[-1]) else None
        r = {'outer': [], 'inner': []}
        for m in e['members']:
            if m['type'] == 'way' and len(m.get('geometry') or []) > 1:
                r['inner' if m.get('role') == 'inner' else 'outer'].append(LineString(line(m['geometry'])))
        o = unary_union(list(polygonize(unary_union(r['outer'])))) if r['outer'] else None
        if o is None or o.is_empty: return None
        return o.difference(unary_union(list(polygonize(unary_union(r['inner']))))) if r['inner'] else o
    except Exception: return None

els = json.load(open(OSM))['elements']
tag = lambda e: e.get('tags', {})

COL = dict(brick=(150,92,70), stone=(205,196,176), sandstone=(203,184,150), limestone=(208,200,182), glass=(120,142,155),
           concrete=(168,166,160), plaster=(226,220,206), wood=(140,105,75), iron=(110,115,120), metal=(150,156,160))
NAMED = dict(white=(232,230,224), grey=(140,140,140), gray=(140,140,140), lightgrey=(190,190,188), brown=(128,88,66), light_brown=(170,135,105),
             black=(50,50,52), red=(150,70,58), beige=(214,202,176), yellow=(190,165,110), blue=(95,125,160), green=(90,120,95))
STY = dict(brick=0, stone=1, sandstone=1, limestone=1, plaster=1, glass=2, concrete=3, wood=0, iron=3, metal=3)
def colour(s):
    s = str(s or '').lower().strip()
    if re.fullmatch(r'#[0-9a-f]{6}', s): return tuple(int(s[i:i+2], 16) for i in (1, 3, 5))
    return NAMED.get(s)

# facing materials for campus buildings the map leaves untagged (OpenStreetMap id -> material)
MAT = {**dict.fromkeys((23096607, 25904239, 445266955, 445266956, 386209466, 386209467, 386209468, 115809009, 174793675, 181939041, 1366204934, 1366204936, 533831574), 'stone'),
       31110737: 'glass', **dict.fromkeys((139515782, 26595518, 115809016), 'concrete'),
       **dict.fromkeys((26595530, 77611537, 382141848, 382141849, 382141845, 90404392, 13535999, 1335370435, 1179432, 115809010, 657183905), 'brick')}
CAMPUS = (5747097, 14875126, 18398038)   # King's campus boundaries

def look(t, rnd, area, h):
    m = t.get('_mat') or (t.get('building:material') or '').split(';')[0]
    if m not in STY:
        k = t.get('building', '')
        if h > 45: m = rnd.choice(['glass', 'glass', 'concrete'])
        elif k in ('apartments', 'residential', 'house', 'terrace', 'dormitory', 'pub', 'warehouse'): m = 'brick'
        elif k in ('church', 'cathedral', 'chapel', 'government', 'museum'): m = 'stone'
        elif area > 1500: m = rnd.choice(['stone', 'stone', 'glass' if h > 22 else 'brick', 'concrete', 'brick'])
        else: m = rnd.choice(['brick', 'brick', 'brick', 'stone', 'plaster'])
    c = colour(t.get('building:colour')) or COL[m]
    j = rnd.integers(-12, 13) + rnd.integers(-4, 5, 3)
    return STY[m], np.clip(np.array(c)+j, 0, 255).astype(int)

def segment(poly, maxseg):
    """Fit planes to the laser points inside a footprint -> [(polygon, (a,b,c), zlo, zhi)]"""
    x0, y0, x1, y1 = poly.bounds
    x0, y0 = max(0, int(x0)-3), max(0, int(y0)-3); x1, y1 = min(W, int(x1)+4), min(H, int(y1)+4)
    X, Y = np.meshgrid(np.arange(x0, x1)+.5, np.arange(y0, y1)+.5)
    inside = shapely.contains_xy(poly.buffer(-.35), X, Y)
    if inside.sum() < 6: inside = shapely.contains_xy(poly.buffer(.3), X, Y)
    if inside.sum() < 3: return []
    Z = lzm[y0:y1, x0:x1]; lab = np.zeros(X.shape, int); free = inside.copy()
    planes = []; rng = np.random.default_rng(1); n0 = inside.sum(); cx, cy = X.mean(), Y.mean()
    minc = max(8, min(60, int(n0*.02)))
    while free.sum() > max(minc, n0*.04) and len(planes) < maxseg:
        iy, ix = np.nonzero(free); P = np.c_[ix+x0+.5-cx, iy+y0+.5-cy, Z[iy, ix]]
        S = P if len(P) < 1500 else P[rng.choice(len(P), 1500, False)]
        hyp = [(0, 0, z) for z in np.percentile(S[:, 2], [5, 15, 25, 35, 45, 55, 65, 75, 85, 95])]
        hyp += [(0, 0, z) for z in S[rng.integers(0, len(S), 15), 2]]
        for i in rng.integers(0, len(P), 45):
            d = np.abs(P[:, :2]-P[i, :2]).max(1) <= 3
            Q = P[d]
            if len(Q) < 8: continue
            A = np.c_[Q[:, :2], np.ones(len(Q))]; s = np.linalg.lstsq(A, Q[:, 2], rcond=None)[0]
            if math.hypot(s[0], s[1]) < 1.8 and np.abs(A@s-Q[:, 2]).mean() < .35: hyp.append(tuple(s))
        hyp = np.array(hyp); R = np.abs(hyp[:, :1]*S[:, 0]+hyp[:, 1:2]*S[:, 1]+hyp[:, 2:]-S[:, 2]) < .5
        sc = R.sum(1)*np.where(np.abs(hyp[:, :2]).sum(1) < 1e-6, 1.1, 1)
        best = None
        for k in np.argsort(-sc)[:4]:
            m = free & (np.abs(hyp[k, 0]*(X-cx)+hyp[k, 1]*(Y-cy)+hyp[k, 2]-Z) < .6)
            l, n = ndi.label(m)
            if not n: continue
            cnt = np.bincount(l.ravel()); cnt[0] = 0; j = cnt.argmax()
            if best is None or cnt[j] > best[0]: best = (cnt[j], l == j)
        if best is None or best[0] < minc: break
        m = best[1]; A = np.c_[X[m]-cx, Y[m]-cy, np.ones(m.sum())]
        s = np.linalg.lstsq(A, Z[m], rcond=None)[0]
        if math.hypot(s[0], s[1]) < .06: s = np.array([0, 0, np.median(Z[m])])
        planes.append((s, *np.percentile(Z[m], [2, 98]))); lab[m] = len(planes); free &= ~m
    if not planes:
        z = float(np.median(Z[inside])); return [(poly, (0, 0, z), z, z)]
    idx = ndi.distance_transform_edt(lab == 0, return_distances=False, return_indices=True); lab = lab[tuple(idx)]
    if len(planes) > 1:          # majority filter for clean edges
        cnt = np.stack([ndi.uniform_filter((lab == i+1).astype('f4'), 3) for i in range(len(planes))]); lab = cnt.argmax(0)+1
    shp, ids = [], []
    for i in range(len(planes)):
        m = lab == i+1
        if not m.any(): continue
        runs = []
        for r in np.nonzero(m.any(1))[0]:
            d = np.diff(np.r_[0, m[r].astype(int), 0]); a, b = np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]
            runs += [box(x0+p, y0+r, x0+q, y0+r+1) for p, q in zip(a, b)]
        shp.append(unary_union(runs)); ids.append(i)
    if len(shp) > 1:
        try: shp = list(shapely.coverage_simplify(np.array(shp, object), 1.5))
        except Exception: pass
    out = []
    for g, i in zip(shp, ids):
        s, lo, hi = planes[i]
        for p in polys(g.buffer(0).intersection(poly)):
            if p.area > 1.5: out.append((p, (s[0], s[1], s[2]-s[0]*cx-s[1]*cy), lo-.3, hi+.3))
    return out

class Mesh:
    def __init__(s): s.v, s.i = [], []
    def add(s, pts, uv, tris, at):
        b = len(s.v); s.v += [(*p, *q, *at) for p, q in zip(pts, uv)]; s.i += [b+int(t) for t in tris]

def tri(poly):
    rings = [np.array(r.coords)[:-1] for r in (poly.exterior, *poly.interiors)]
    v = np.vstack(rings); return v, earcut.triangulate_float64(v, np.cumsum([len(r) for r in rings]).astype('u4'))

def prism(M, poly, zf, bot, base, fh, wall, roof, edgebot=None):
    poly = shapely.geometry.polygon.orient(poly.simplify(.15), 1)
    if poly.is_empty or poly.geom_type != 'Polygon': return
    for r in (poly.exterior, *poly.interiors):
        c = np.array(r.coords); z = zf(c[:, 0], c[:, 1])
        for k in range(len(c)-1):
            L = np.hypot(*(c[k+1]-c[k]))
            if L < .05: continue
            b = bot if edgebot is None else edgebot((c[k]+c[k+1])/2)
            if max(z[k], z[k+1]) <= b: continue
            n = round(L/3.1) if L > 2 else 0
            top = (z[k]+z[k+1])/2-base; nf = max(1, round(top/fh)); f = top/nf if top > 2 else fh
            V = lambda q: max(0, (q-base)/f)
            M.add([(*c[k], b), (*c[k+1], b), (*c[k+1], z[k+1]), (*c[k], z[k])],
                  [(0, V(b)), (n, V(b)), (n, V(z[k+1])), (0, V(z[k]))], (0, 1, 2, 0, 2, 3), wall)
    v, t = tri(poly); z = zf(v[:, 0], v[:, 1])
    M.add([(*p, q) for p, q in zip(v, z)], [(0, 0)]*len(v), t, roof)

def roofpart(M, p, t, base, fh, wall, roof):
    top = num(t.get('height')) or (num(t.get('building:levels')) or 2)*3.4+(num(t.get('roof:height')) or 0)
    lo = num(t.get('min_height')) or (num(t.get('building:min_level')) or 0)*3.4
    sh = t.get('roof:shape', 'flat'); rh = num(t.get('roof:height')); c = np.array(p.exterior.coords)[:-1]
    if sh == 'flat' or len(c) < 3: rh = 0
    elif rh is None: rh = min(top*.3, math.sqrt(p.area)*(.5 if sh in('dome', 'onion') else .3))
    rh = min(rh, top-lo); ev = base+top-rh; bot = base+lo-(1.5 if lo == 0 else 0)
    if rh < .2:
        return prism(M, p, lambda x, y: np.full(len(x), ev), bot, base, fh, wall, roof)
    o = p.centroid
    if sh in ('pyramidal', 'dome', 'onion', 'cone', 'round') and not (sh == 'round' and len(c) < 9):
        prism(M, p, lambda x, y: np.full(len(x), ev), bot, base, fh, wall, roof)
        N = 1 if sh in ('pyramidal', 'cone') else 7; q = np.array([o.x, o.y]); n = len(c); rows = []
        for k in range(N+1):
            a = k/N; s, z = (1-a, a) if N == 1 else (math.cos(a*math.pi/2), math.sin(a*math.pi/2))
            rows += [(*(q+(w-q)*s), ev+rh*z) for w in c]
        ts = [x for k in range(N) for j in range(n) for x in
              (k*n+j, k*n+(j+1) % n, (k+1)*n+(j+1) % n, k*n+j, (k+1)*n+(j+1) % n, (k+1)*n+j)]
        return M.add(rows, [(0, 0)]*len(rows), ts, roof)
    r = np.array(p.minimum_rotated_rectangle.exterior.coords)[:4]; e1, e2 = r[1]-r[0], r[2]-r[1]
    if np.hypot(*e1) < np.hypot(*e2): e1, e2 = e2, e1
    if t.get('roof:orientation') == 'across': e1, e2 = e2, e1
    d = e2/max(np.hypot(*e2), .1); hw = np.hypot(*e2)/2; m = r.mean(0)
    if sh == 'skillion':
        b = num(t.get('roof:direction'))
        if b is not None: d = -np.array([math.sin(math.radians(b)), math.cos(math.radians(b))])
        pr = c@d; a, w = pr.min(), max(np.ptp(pr), .1)
        return prism(M, p, lambda x, y: ev+rh*(x*d[0]+y*d[1]-a)/w, bot, base, fh, wall, roof)
    f = lambda x, y: ev+rh*np.clip(1-np.abs((x-m[0])*d[0]+(y-m[1])*d[1])/hw, 0, 1)   # gabled / hipped
    u = e1/max(np.hypot(*e1), .1)*500; n = d*500
    for s in (1, -1):
        for q in polys(p.intersection(Polygon([m-u, m+u, m+u+n*s, m-u+n*s]))):
            prism(M, q, f, bot, base, fh, wall, roof)

def work(a):
    i, g, t, parts, kcl, skip = a
    M = Mesh(); rnd = np.random.default_rng(i+7); ps = polys(g)
    if not ps or skip: return M.v, M.i, 0, 0
    b = np.vstack([np.array(p.exterior.coords) for p in ps]); base = float(np.percentile(samp(dtm, b[:, 0], b[:, 1]), 10))
    c = g.representative_point(); osmh = num(t.get('height')) or (num(t.get('building:levels')) or 0)*3.4
    segs = []; usep = sum(p.area for p, q in parts if num(q.get('height')) or num(q.get('building:levels'))) > .6*g.area and not kcl
    if not usep:
        for p in ps: segs += segment(p, 45 if kcl else min(25, 4+int(p.area/120)))
    top = max([s[3] for s in segs], default=base)-base
    sty, col = look(t, rnd, g.area, max(top, osmh)); seed = int(rnd.integers(0, 256))
    lev = num(t.get('building:levels')); fh = np.clip(top/lev, 3, 4.8) if lev and top > 3 else (3.9 if sty == 2 else 3.5)
    at = lambda kind, s, cc, i=i: (kind, s, *map(int, cc), seed, i)
    flat = np.array([118, 120, 121])+rnd.integers(-14, 15); slate = np.array([84, 88, 96])+rnd.integers(-10, 11)
    if sty == 0 and t.get('building') in ('house', 'terrace', 'residential') : slate = np.array([112, 84, 72])
    if usep:
        for p, q in parts:
            s2, c2 = look({**t, **q}, np.random.default_rng(i+7), g.area, osmh)
            rc = colour(q.get('roof:colour')) or (flat if q.get('roof:shape', 'flat') == 'flat' else slate)
            for pp in polys(p): roofpart(M, pp, q, base, fh, at(0, s2, c2), at(1, s2, rc))
        return M.v, M.i, max([num(q.get('height')) or 0 for _, q in parts]+[osmh]), 1
    good = [s for s in segs if s[3]-base > 2.2]
    if not good or (osmh > top*1.7 and osmh-top > 9):       # newer than the survey: fall back to mapped height
        h = osmh or 4
        for p in ps: prism(M, p, lambda x, y: np.full(len(x), base+h), base-1.5, base, fh, at(0, sty, col), at(1, sty, flat))
        return M.v, M.i, h, 2
    lo = min(s[2] for s in good)-.8; holes = len(good) < len(segs); bd = g.boundary
    eb = (lambda m: base-1.5) if holes else (lambda m: base-1.5 if bd.distance(Point(m)) < .4 else max(base-1.5, lo))
    for p, (A, B, C), zl, zh in good:
        prism(M, p, lambda x, y: np.clip(A*x+B*y+C, zl, zh), base-1.5, base, fh, at(0, sty, col),
              at(1, sty, slate if math.hypot(A, B) > .12 else flat), eb)
    return M.v, M.i, top, 0

def main():
    B, PT = [], []
    for e in els:
        t = tag(e)
        if 'building' not in t and 'building:part' not in t: continue
        if t.get('location') == 'underground' or (num(t.get('layer')) or 0) < 0: continue
        g = geom(e)
        if g is None or g.is_empty or not AREA.intersects(g): continue
        g = g if AREA.contains(g) else g.intersection(AREA.buffer(-.5))
        if g.is_empty: continue
        if e['id'] in MAT: t['_mat'] = MAT[e['id']]
        if t.get('building', 'no') != 'no' and g.area > 8: B.append((g, t, e))
        elif 'building:part' in t: PT.append((g, t))
    # King's Quad is a deck over underground rooms, which the bare-ground model removes: put its measured surface back
    im0 = Image.new('1', (W, H)); d0 = ImageDraw.Draw(im0)
    for g, t, e in B:
        for p in polys(g): d0.polygon([(x, y) for x, y in p.exterior.coords], fill=1)
    lab, _ = ndi.label(~np.array(im0) & (lzm > 12.5) & (lzm < 17.5) & (np.hypot(*np.meshgrid(np.arange(W)-622, np.arange(H)-1792)) < 75)); w = lab[1778:1800, 596:612]; q = lab == np.bincount(w[w > 0]).argmax()
    q = ndi.binary_dilation(ndi.binary_closing(q, iterations=4), iterations=3); dtm[q] = np.maximum(dtm[q], np.clip(ndi.median_filter(np.where(q, lzm, 14.7), 9), 14, 15.4)[q]); print('quad m2', q.sum()); assert 500 < q.sum() < 6000
    own = {}; tr = STRtree([b[0] for b in B])
    for g, t in PT:
        q = [j for j in tr.query(g) if B[j][0].intersection(g).area > .5*g.area]
        if q: own.setdefault(min(q, key=lambda j: B[j][0].area), []).append((g, t))
    isk = lambda t: 'King' in t.get('operator', '') and 'College' in t.get('operator', '')
    KN = ("hodgkin building", "henriette raphael", "new hunt", "shepherd's house", "old guy's house", "kclsu hub", "somerset house")
    camp = unary_union([x for x in (geom(e) for e in els if e['type'] == 'relation' and e['id'] in CAMPUS) if x is not None]); print('campus m2', round(camp.area))
    jobs = []
    for i, (g, t, e) in enumerate(B):
        k = isk(t) or any(t.get('name', '').lower().replace('’', "'").startswith(n) for n in KN) or (t['building'] in ('university', 'college', 'library') and g.intersection(camp).area > .7*g.area)
        jobs.append((i, g, t, own.get(i, []), k, e['id'] == 204068874))
    V, I, meta = [], [], []; off = 0; src = [0, 0, 0]; tiles = {}
    with Pool(6) as P: res = P.map(work, jobs, 24)
    for j, (v, ix, h, s) in zip(jobs, res):
        src[s] += 1; c = j[1].centroid; tiles.setdefault((int(c.x//305), int(c.y//300)), []).append((v, ix))
        nm = j[2].get('name') or (j[2].get('addr:housename') if j[4] else None)
        if (nm or j[4]) and v:
            r = j[1].representative_point()
            meta.append(dict(i=j[0], n=nm or '', k=int(j[4]), x=round(r.x, 1), y=round(r.y, 1), z=round(float(samp(dtm, r.x, r.y)), 1), h=round(float(h), 1),
                 a=' '.join(filter(None, [j[2].get('addr:housenumber'), j[2].get('addr:street')])), l=j[2].get('building:levels', ''), o=B[j[0]][2]['id']))
    print('buildings', len(B), 'lidar/parts/mapped-height', src)
    tl = []; vb, ib = [], []; vo = io = 0
    for k, lst in sorted(tiles.items()):
        v, ix, b = [], [], 0
        for a, c in lst: v += a; ix += [q+b for q in c]; b += len(a)
        if not v: continue
        a = np.array(v, 'f8'); d = np.zeros(len(a), dtype=[('p', '<u2', 3), ('id', '<u2'), ('uv', '<u2', 2), ('c', 'u1', 4), ('s', 'u1', 4)])
        d['p'] = np.clip(np.round(np.c_[a[:, 0]*20, a[:, 1]*20, (a[:, 2]+10)*100]), 0, 65535); d['uv'] = np.clip(np.round(a[:, 3:5]*128), 0, 65535)
        d['c'][:, :3] = a[:, 7:10]; d['c'][:, 3] = 255; d['s'][:, 0] = a[:, 5]; d['s'][:, 1] = a[:, 6]; d['s'][:, 2] = a[:, 10]; d['id'] = a[:, 11]
        vb.append(d.tobytes()); ib.append(np.array(ix, '<u4').tobytes()); tl.append([vo, len(d), io, len(ix)]); vo += len(d); io += len(ix)
    open(f'{OUT}/buildings.bin', 'wb').write(b''.join(vb)+b''.join(ib)); print('verts', vo, 'tris', io//3)

    # river, ground cover
    riv = unary_union([x for x in (geom(e) for e in els if tag(e).get('natural') == 'water' and tag(e).get('water') == 'river') if x is not None]).intersection(AREA.buffer(50))
    print('river km2', riv.area/1e6)
    bld = unary_union([b[0] for b in B]); S = .75; gw, gh = int(W/S), int(H/S); SS = 2
    def paint(gs, w=0):
        im = Image.new('L', (gw*SS, gh*SS)); d = ImageDraw.Draw(im); f = lambda c: [(x/S*SS, (H-y)/S*SS) for x, y in np.array(c)[:, :2]]
        for g in gs:
            for p in polys(g):
                d.polygon(f(p.exterior.coords), fill=255)
                for r in p.interiors: d.polygon(f(r.coords), fill=0)
        return im.resize((gw, gh), Image.BOX)
    WID = dict(primary=11, trunk=12, secondary=9, tertiary=8, unclassified=6.5, residential=6.5, service=4, living_street=5, primary_link=6, cycleway=2.5)
    roads, hb, rb, tracks = [], [], [], []
    for e in els:
        t = tag(e)
        if e['type'] != 'way' or not ('highway' in t or t.get('railway') == 'rail'): continue
        c = line(e['geometry'])
        if len(c) < 2: continue
        L = LineString(c).intersection(AREA)
        if L.is_empty or t.get('tunnel') in ('yes', 'building_passage') or (num(t.get('layer')) or 0) < 0: continue
        br = t.get('bridge', 'no') != 'no'
        if 'railway' in t: tracks.append(L.buffer(7)); rb.append(L.buffer(2.6, cap_style=2)) if br else None; continue
        k = t['highway']; w = WID.get(k)
        if w and not br:
            ln = num(t.get('lanes')); w = max(w, ln*3.1) if ln and k not in ('service', 'cycleway') else w; roads.append(L.buffer(w/2))
        if br and k not in ('corridor', 'proposed', 'construction'): hb.append(L.buffer(((w or 3)+2)/2, cap_style=2))
    mb = [(geom(e), tag(e)) for e in els if tag(e).get('man_made') == 'bridge']; mb = [(g, t) for g, t in mb if g is not None]
    green = [geom(e) for e in els if tag(e).get('leisure') in ('park', 'garden', 'pitch') or tag(e).get('landuse') == 'grass']
    Image.merge('RGB', [paint(roads), paint([g for g in green if g is not None]), paint([riv])]).transpose(Image.FLIP_TOP_BOTTOM).save(f'{OUT}/ground.png', optimize=True)

    # terrain 5 m grid; river cells take nearest bank height (the shader cuts the water out)
    rm = np.array(paint([riv]).resize((W, H)).transpose(Image.FLIP_TOP_BOTTOM)) > 127
    wet = ndi.binary_dilation(rm, iterations=5); idx = ndi.distance_transform_edt(wet, return_distances=False, return_indices=True)
    land = ndi.gaussian_filter(dtm[tuple(idx)], 1.2)
    gx, gy = np.meshgrid(np.arange(0, W+1, 5), np.arange(0, H+1, 5)); terr = samp(land, gx, gy)
    np.round((terr+10)*100).astype('<u2').tofile(f'{OUT}/terrain.bin')

    # bridges and viaducts: deck height measured from the laser survey
    road_u = unary_union(hb+[g for g, t in mb]).intersection(AREA); rail_u = unary_union(rb).intersection(AREA)
    def surface(u):                      # only laser points on the deck itself count, so water and streets below cannot pull it down
        m = np.array(paint([u.buffer(-1.5)]).resize((W//2, H//2)).transpose(Image.FLIP_TOP_BOTTOM)) > 127
        i = ndi.distance_transform_edt(~m, return_distances=False, return_indices=True); z = lz[1::2, 1::2]
        z = ndi.percentile_filter(z[tuple(i)], 35, 9)[tuple(i)]; w = ndi.gaussian_filter(m.astype('f4'), 4)+1e-6
        return np.where(w > .02, ndi.gaussian_filter(np.where(m, z, 0), 4)/w, z)
    deckzs = [surface(road_u), surface(rail_u)]
    dk = Mesh(); walk = samp(land, *np.meshgrid(np.arange(0, W, 2.5), np.arange(0, H, 2.5))).copy()
    WX, WY = np.meshgrid(np.arange(0, W, 2.5), np.arange(0, H, 2.5))
    def zd(x, y):
        deckz = deckzs[rail]; return np.maximum(deckz[np.clip((np.asarray(y)/2).astype(int), 0, H//2-1), np.clip((np.asarray(x)/2).astype(int), 0, W//2-1)], samp(land, x, y)+.1)
    def decks(u, r):
        nonlocal rail; rail = r; return polys(u)
    rail = 0
    for u, r in ((road_u, 0), (rail_u.difference(road_u.buffer(.5)), 1)):
        for p in decks(u, r):
            if p.area < 25: continue
            p = p.simplify(.4); x0, y0, x1, y1 = p.bounds; st = 8; wat = p.intersection(riv).area > 30
            rest = p if wat else p.difference(bld.intersection(p.buffer(2)))
            for a in np.arange(x0//st*st, x1, st):
                for b in np.arange(y0//st*st, y1, st):
                    for q in polys(rest.intersection(box(a, b, a+st, b+st))):
                        if q.area < .3: continue
                        v, t = tri(q); z = zd(v[:, 0], v[:, 1]); dk.add([(*c, d) for c, d in zip(v, z)], [(0, 0)]*len(v), t, (0, rail))
                        dk.add([(*c, d-1.3) for c, d in zip(v, z)], [(0, 0)]*len(v), t[::-1], (1, rail))
            for r in (p.exterior, *p.interiors):
                c = np.array(r.segmentize(8).coords); z = zd(c[:, 0], c[:, 1]); g = samp(land, c[:, 0], c[:, 1])
                over = shapely.contains_xy(riv, c[:, 0], c[:, 1])
                for k in range(len(c)-1):
                    bt = [z[j]-1.3 if over[k] or over[k+1] or not rail else g[j]-.5 for j in (k, k+1)]
                    dk.add([(*c[k], bt[0]), (*c[k+1], bt[1]), (*c[k+1], z[k+1]+1), (*c[k], z[k]+1)], [(0, 0)]*4, (0, 1, 2, 0, 2, 3), (2, rail))
            # piers in the river
            w = polys(p.intersection(riv))
            for q in w:
                if q.area < 400: continue
                R = np.array(q.minimum_rotated_rectangle.exterior.coords)[:4]; e1, e2 = R[1]-R[0], R[2]-R[1]; o = R[0]
                if np.hypot(*e1) < np.hypot(*e2): e1, e2, o = e2, -e1, R[1]
                n = max(2, round(np.hypot(*e1)/62)); d1 = e1/np.hypot(*e1)*2.2
                for k in range(1, n):
                    m = o+e1*k/n; pr = Polygon([m-d1, m+d1, m+d1+e2, m-d1+e2]).intersection(q)
                    for s in polys(pr):
                        zt = float(zd(np.array([s.centroid.x]), np.array([s.centroid.y]))[0])-1; c = np.array(s.exterior.coords)
                        for h in range(len(c)-1): dk.add([(*c[h], -5), (*c[h+1], -5), (*c[h+1], zt), (*c[h], zt)], [(0, 0)]*4, (0, 1, 2, 0, 2, 3), (3, rail))
            if not rail:
                m = shapely.contains_xy(p, WX, WY); walk[m] = zd(WX[m], WY[m])
    # embankment walls
    for p in polys(riv.intersection(box(1, 1, W-1, H-1))):
        for r in (p.exterior, *p.interiors):
            c = np.array(r.segmentize(6).coords); g = samp(land, c[:, 0], c[:, 1])
            for k in range(len(c)-1):
                if min(c[k][0], c[k][1], W-c[k][0], H-c[k][1]) < 2: continue
                dk.add([(*c[k], -5), (*c[k+1], -5), (*c[k+1], g[k+1]+1), (*c[k], g[k]+1)], [(0, 0)]*4, (0, 1, 2, 0, 2, 3), (4, 0))
    a = np.array(dk.v); d = np.zeros(len(a), dtype=[('p', '<u2', 3), ('k', 'u1'), ('r', 'u1')])
    d['p'] = np.clip(np.round(np.c_[a[:, 0]*20, a[:, 1]*20, (a[:, 2]+10)*100]), 0, 65535); d['k'] = a[:, 5]; d['r'] = a[:, 6]
    open(f'{OUT}/decks.bin', 'wb').write(d.tobytes()+np.array(dk.i, '<u4').tobytes())
    np.round((walk+10)*100).astype('<u2').tofile(f'{OUT}/walk.bin')
    im = Image.new('1', (W, H)); dr = ImageDraw.Draw(im)
    for g, t, e in B:
        for p in polys(g):
            dr.polygon([(x, y) for x, y in p.exterior.coords], fill=1)
            for r in p.interiors: dr.polygon([(x, y) for x, y in r.coords], fill=0)
    # covered passages through buildings stay open
    for e in els:
        if tag(e).get('tunnel') == 'building_passage' and e['type'] == 'way' and 'highway' in tag(e):
            for p in polys(LineString(line(e['geometry'])).buffer(1.8, cap_style=2)): dr.polygon([(x, y) for x, y in p.exterior.coords], fill=0)
    # where each way of travelling can go, 2.5 m cells: red = on foot, green = by road
    lo = lambda a: np.array(Image.fromarray(a.astype('u1')*255).resize((1220, 960), Image.BOX))
    dk2 = np.array(paint([road_u]).resize((W, H)).transpose(Image.FLIP_TOP_BOTTOM)) > 127; foot = lo(~np.array(im) & (~rm | dk2)) > 150
    WR = {k: v for k, v in WID.items() if k != 'cycleway'}; rd = [LineString(line(e['geometry'])).buffer(WR[tag(e)['highway']]/2) for e in els if e['type'] == 'way' and tag(e).get('highway') in WR and tag(e).get('access') not in ('private', 'no') and (num(tag(e).get('layer')) or 0) >= 0 and tag(e).get('tunnel') != 'yes' and len(e['geometry']) > 1]
    drive = lo((np.array(paint(rd).resize((W, H)).transpose(Image.FLIP_TOP_BOTTOM)) > 127) & ~np.array(im)) > 120
    Image.fromarray(np.dstack([foot*255, drive*255, foot*0]).astype('u1')).save(f'{OUT}/routes.png', optimize=True)
    im.save(f'{OUT}/solid.png', optimize=True)

    # trees: mapped positions with laser-measured heights + canopy the map misses
    solid = ndi.binary_dilation(np.array(im), iterations=1); dm = np.zeros((H, W), bool)
    for p in polys(unary_union([road_u, rail_u, *tracks])):
        x0, y0, x1, y1 = map(int, p.bounds); x0, y0 = max(x0, 0), max(y0, 0); X, Y = np.meshgrid(np.arange(x0, min(x1+1, W)), np.arange(y0, min(y1+1, H))); dm[Y, X] |= shapely.contains_xy(p.buffer(2), X+.5, Y+.5)
    can = fz-dtm; can[solid | dm | rm] = 0; cm = ndi.maximum_filter(can, 5)
    tx = []
    for e in els:
        if e['type'] == 'node' and tag(e).get('natural') == 'tree':
            x, y = T.transform(e['lon'], e['lat']); x -= E0; y -= N0
            if 2 < x < W-2 and 2 < y < H-2:
                h = float(samp(cm, x, y)); tx.append((x, y, h if 3.5 < h < 32 else 6.5))
    n = len(tx); veg = can*((fz-lz) > 1.5); pk = (ndi.maximum_filter(ndi.gaussian_filter(veg, 1), 7) == ndi.gaussian_filter(veg, 1)) & (veg > 4.5) & (veg < 32)
    from scipy.spatial import cKDTree
    K = cKDTree([q[:2] for q in tx])
    for y, x in zip(*np.nonzero(pk)):
        if K.query((x, y))[0] > 5: tx.append((x+.5, y+.5, float(can[y, x])))
    rdm = np.array(paint(roads).resize((W, H)).transpose(Image.FLIP_TOP_BOTTOM)) > 100; rd_, ri_ = ndi.distance_transform_edt(rdm, return_indices=True); keep = []
    for k, (x, y, h) in enumerate(tx):              # no trunks in the carriageway: move kerbside trees back, drop canopy detections over the road
        d = rd_[int(y), int(x)]
        if d == 0: keep.append((x, y, h))
        elif k < n and d < 4: j, i = ri_[:, int(y), int(x)]; keep.append((i+.5+(i-x)/max(d, 1)*.6, j+.5+(j-y)/max(d, 1)*.6, h))
    n = sum(1 for k in range(n) if rd_[int(tx[k][1]), int(tx[k][0])] < 4); tx = keep
    print('trees mapped', n, 'from laser', len(tx)-n)
    a = np.array(tx); z = samp(land, a[:, 0], a[:, 1])
    np.clip(np.round(np.c_[a[:, 0]*20, a[:, 1]*20, (z+10)*100, a[:, 2]*100]), 0, 65535).astype('<u2').tofile(f'{OUT}/trees.bin')
    json.dump(dict(size=[W, H], origin=[E0, N0], tiles=tl, verts=vo, idx=io, deck=[len(a := dk.v), len(dk.i)], trees=len(tx), buildings=len(B)), open(f'{OUT}/meta.json', 'w'))
    json.dump(meta, open(f'{OUT}/places.json', 'w'), ensure_ascii=False, separators=(',', ':'))
if __name__ == '__main__': main()
