"""Interiors for the King's buildings.
usage: interiors.py <osm area.json> <plans dir> <web/data dir>
King's Building, Strand Building and Maughan Library follow the floor plans King's publishes for visitors.
Every other building gets a generated, illustrative layout that fits its real outline and floor count."""
import sys, json, math, os, re
import numpy as np, fitz, shapely
from shapely.geometry import Polygon, MultiPoint, Point, LineString, box
from shapely.ops import unary_union, nearest_points, linemerge
from shapely import affinity as aff
from scipy.optimize import minimize
from scipy import ndimage as ndi
from multiprocessing import Pool
from maughan_labels import LABELS
OSM, PLANS, OUT = sys.argv[1:4]; sys.argv = ['x', OSM, '-', OUT]
E0, N0, W, H = 530200, 179050, 3050, 2400
from pyproj import Transformer
T = Transformer.from_crs(4326, 27700, always_xy=True)
def line(g):
    x, y = T.transform([p['lon'] for p in g], [p['lat'] for p in g]); return np.c_[np.array(x)-E0, np.array(y)-N0]
def polys(g):
    return [] if g.is_empty else [g] if g.geom_type == 'Polygon' else [p for q in getattr(g, 'geoms', []) for p in polys(q)]
def big(g): return max(polys(g), key=lambda p: p.area)
walk = np.fromfile(f'{OUT}/walk.bin', '<u2').reshape(960, 1220)/100-10
def ground(x, y): return float(walk[min(959, max(0, int(y/2.5+.5))), min(1219, max(0, int(x/2.5+.5)))])

KB, SB, ML = 115809009, 139515782, 174793675
KBX = [533831574, 533831575]                       # blocks the King's Building plan covers too
SKIP = {76911165, 76911168, 1179432, 23096607, 115809011, 115809012, 657183909, 1366204934, 115809005, *KBX}   # homes, terraces, tiny blocks
LAB = {382141848, 382141846, 382141845, 90404392, 26595518, 382141849}; SOCIAL = {115809016, 1335370435}; SHOW = {90404378, 566205515}
NAMES = {115809008: 'Surrey Street block'}

def merge(g): return g if g.geom_type == 'LineString' else linemerge(g)

def medial(P):
    pts = shapely.segmentize(P.simplify(.4).exterior, 1.2); mp = [*pts.coords]
    for r in P.interiors: mp += [*shapely.segmentize(r, 1.2).coords]
    ed = shapely.voronoi_polygons(MultiPoint(mp), only_edges=True); bd = P.boundary; keep = []
    for e in shapely.get_parts(ed):
        c = np.array(e.coords)
        if all(P.contains(Point(q)) and bd.distance(Point(q)) > 2.9 for q in c): keep.append(e)
    L = merge(unary_union(keep)) if keep else LineString()
    for _ in range(4):                              # prune short twigs
        ls = [l for l in (L.geoms if hasattr(L, 'geoms') else [L]) if not l.is_empty]; ends = {}
        for l in ls:
            for q in (l.coords[0], l.coords[-1]): k = (round(q[0], 2), round(q[1], 2)); ends[k] = ends.get(k, 0)+1
        k2 = [l for l in ls if l.length > 8 or all(ends[(round(q[0], 2), round(q[1], 2))] > 1 for q in (l.coords[0], l.coords[-1]))]
        if len(k2) == len(ls) or not k2: break
        L = merge(unary_union(k2))
    return L.simplify(.9)

def joined(L):
    while True:
        cs = [c for c in polys(L.buffer(.2))]
        if len(cs) < 2: return L
        cs.sort(key=lambda c: c.area); a, b = nearest_points(cs[0], unary_union(cs[1:])); L = unary_union([L, LineString([a, b]).buffer(.01).exterior if a.distance(b) < .02 else LineString([a, b])])

def door(room, corr, near):
    """short passage joining a room to the corridor, close to a given point"""
    a = nearest_points(near, room.boundary)[1]; b = nearest_points(a, corr)[1]; a = nearest_points(b, room)[1]; d = a.distance(b)
    if d > 3: return None
    if d < .05:
        bd = room.exterior; s = bd.project(a); q0, q1 = bd.interpolate(s-.2), bd.interpolate(s+.2); t = np.array([q1.x-q0.x, q1.y-q0.y]); n = np.array([-t[1], t[0]])/max(np.hypot(*t), 1e-6)
    else: n = np.array([b.x-a.x, b.y-a.y])/d
    bd = room.exterior; s = bd.project(a)           # slide off corners so the whole doorway meets a straight wall
    for ds in (0, .7, -.7, 1.2, -1.2, 1.8, -1.8):
        q = bd.interpolate((s+ds) % bd.length); c = np.array([q.x, q.y])+n*d/2; t = np.array([-n[1], n[0]])*.6; h = n*(d/2+.45)
        R = Polygon([c-t-h, c+t-h, c+t+h, c-t+h]); i, j = R.intersection(room).area, R.intersection(corr).area
        if i > .25 and j > .25: return R, [c[0], c[1], math.atan2(n[1], n[0]), d+.32]
    return None

def layout(cells, corr, P, near=None, doors=None, halls=()):
    """cells: [(polygon, kind, name, height)], corr: polygon -> walls, doors and walkable space"""
    sh = [c[0].buffer(-.09, join_style=2) for c in cells]; cb = corr.buffer(-.09, join_style=2); D, parts = [], []
    for k, (c, s) in enumerate(zip(cells, sh)):
        if s.is_empty: continue
        want = [q for q in (doors or []) if c[0].distance(q) < .9] or [near[k] if near else nearest_points(corr, c[0].centroid)[0]]
        got = []
        for q in want[:6]:
            if any(q.distance(g) < 1.5 for g in got): continue
            r = door(big(s), corr, q)
            if r: parts.append(r[0]); D.append([*r[1], k]); got.append(q)
        if not got and want:
            r = door(big(s), corr, nearest_points(corr, c[0])[0]); (parts.append(r[0]), D.append([*r[1], k])) if r else None
    allc = [*cells, *[(p, 'corridor', '', 0) for p in polys(corr)]]; full = [*sh, *[p.buffer(-.09, join_style=2) for p in polys(corr)]]
    free = unary_union([*full, *parts]).buffer(0)
    comp = polys(free); main = max(comp, key=lambda c: c.area); free = unary_union([c for c in comp if c.area > 6 or c is main])
    dz = unary_union(parts) if parts else Polygon(); tree = shapely.STRtree([c[0] for c in allc]); walls = []
    for p in polys(free):
        p = shapely.geometry.polygon.orient(p.simplify(.02), 1)
        for r in (p.exterior, *p.interiors):
            c = np.array(r.coords)
            for a, b in zip(c[:-1], c[1:]):
                if np.hypot(*(b-a)) < .03: continue
                m = Point((a+b)/2); i = int(tree.nearest(m)); jam = int(dz.distance(m) < .02 and not any(s.distance(m) < .02 for s in [full[i]]))
                fac = P is not None and P.exterior.distance(m) < .7 and P.exterior.distance(Point(a+(b-a)*.1)) < .7 and P.exterior.distance(Point(a+(b-a)*.9)) < .7
                walls.append([*np.round([*a, *b], 2).tolist(), i, 2 if jam else int(fac)])
    ring = lambda p: [np.round(np.array(r.coords)[:-1], 2).ravel().tolist() for r in (p.exterior, *p.interiors)]
    return dict(free=[ring(p) for p in polys(free)], cells=[dict(p=ring(big(f)) if not f.is_empty else [], t=c[1], n=c[2], h=c[3]) for c, f in zip(allc, full)], walls=walls, doors=[np.round(d, 2).tolist() for d in D]), free

def generic(a):
    o, P, levels, h, outs, links = a
    P = big(P.buffer(-.25, join_style=2)).simplify(.3); Q = [q for q in polys(P.buffer(-7.6, join_style=2)) if not q.buffer(-3.6).is_empty]
    M = medial(P); ls = [*([M.difference(unary_union(Q).buffer(.6))] if Q and not M.is_empty else [M])]+[LineString(q.exterior.coords).simplify(.8) for q in Q]
    L = unary_union([l for l in ls if not l.is_empty])
    if L.is_empty: r = P.minimum_rotated_rectangle; c = np.array(r.exterior.coords); s = c if np.hypot(*(c[1]-c[0])) > np.hypot(*(c[2]-c[1])) else c[1:]; L = aff.scale(LineString([(s[0]+s[3 if len(s) > 3 else 2])/2, (s[1]+s[2])/2]), .7, .7)
    L = joined(L); ends = [q for l in shapely.get_parts(L) for q in (l.coords[0], l.coords[-1])]; knots = [Point(q).buffer(1.25, 2) for q in set(ends) if ends.count(q) > 1]     # fill the wedge where segments meet
    corr = big(unary_union([L.buffer(1.25, cap_style=2, join_style=2), *knots]).intersection(P.buffer(-.3)))
    for _ in range(6):                               # bridge places too narrow to walk through
        q = sorted(polys(corr.buffer(-.55)), key=lambda g: -g.area)
        if len(q) < 2: break
        corr = big(unary_union([corr, LineString(nearest_points(q[0], unary_union(q[1:]))).buffer(1.1)]).intersection(P))
    rng = np.random.default_rng(o % 99991); S = []
    for l in shapely.get_parts(linemerge(L) if L.geom_type != 'LineString' else L):
        if l.geom_type != 'LineString': continue
        s = rng.uniform(2, 4)
        while s < l.length:
            p, q = l.interpolate(s), l.interpolate(min(s+.3, l.length)); n = np.array([p.y-q.y, q.x-p.x]); n = n/max(np.hypot(*n), 1e-6)*1.6; S += [(p.x+n[0], p.y+n[1]), (p.x-n[0], p.y-n[1])]; s += rng.uniform(5.5, 10)
    vor = [*shapely.get_parts(shapely.voronoi_polygons(MultiPoint(S), extend_to=P))] if len(S) > 1 else [P]
    cells, near = [], []
    for v in vor:
        s = next((Point(q) for q in S if v.covers(Point(q))), None)
        for p in polys(v.intersection(P).difference(corr)):
            p = p.buffer(-.3, join_style=2).buffer(.3, join_style=2).intersection(p)
            if p.is_empty: continue
            p = big(p).simplify(.05)
            if p.area > 7 and p.distance(corr) < .3 and p.buffer(-.9).area > 1: cells.append(p); near.append(nearest_points(s or p.centroid, corr)[1])
    if not cells: return o, None
    used = {}
    def claim(pt, kind):
        k = min((k for k in range(len(cells)) if k not in used), key=lambda k: cells[k].distance(pt), default=None)
        if k is None: return -1
        used[k] = kind; return k
    ex = []
    for e in outs: k = claim(e, 'foyer'); ex.append([k, e])
    lk = [[claim(q, 'link'), q, to] for q, to in links]
    cen = P.centroid; far = max(cells, key=lambda c: c.distance(cen)).centroid; op = max(cells, key=lambda c: c.distance(far)).centroid; cores = []
    for q, kd in [(cen, 'lift'), (far, 'stairs')]+([(op, 'stairs')] if P.area > 900 else []):
        cand = [k for k in range(len(cells)) if k not in used and 9 < cells[k].area < 90] or [k for k in range(len(cells)) if k not in used]
        if cand: k = min(cand, key=lambda k: cells[k].centroid.distance(q)); used[k] = kd; cores.append([k, kd])
    if not cores:                                    # very small building: put the lift in the corridor
        cores = [[-1, 'lift']]
    lay, free = layout([(c, used.get(k, 'room'), '', 0) for k, c in enumerate(cells)], corr, P, near=near)
    n = max(1, int(levels or round(h/3.7))); fh = float(np.clip(h/n, 3.1, 4.6)); n = max(1, min(n, int(h/fh+.3))); z0 = ground(*ex[0][1].coords[0]) if ex else 5; fl = []
    def inside(k, pt):                               # a spot well inside cell k, near pt
        g = big(cells[k].buffer(-.7)) if k >= 0 and not cells[k].buffer(-.7).is_empty else corr.buffer(-.6); return [round(v, 2) for v in nearest_points(pt, g)[1].coords[0]]
    for f in range(n):
        ty = []
        for k, c in enumerate(cells):
            if k in used: ty.append([used[k] if used[k] != 'foyer' or f == 0 else 'lounge', {'foyer': 'Foyer' if f == 0 else 'Breakout space', 'lift': 'Lifts', 'stairs': 'Stairs', 'link': 'Link'}[used[k]]]); continue
            r = rng.random(); A = c.area
            if o in SHOW and A > 120: t = ('lecture', 'Auditorium' if o == 90404378 else 'Gallery')
            elif A > 130: t = ('lecture', 'Lecture theatre') if r < .6 else ('library', 'Study space')
            elif o in LAB and r < .5: t = ('lab', 'Laboratory')
            elif o in SOCIAL and r < .5: t = ('cafe', 'Café and social space')
            elif A > 48: t = ('seminar', 'Seminar room') if r < .6 else ('computer', 'Computer room') if r < .8 else ('library', 'Study space')
            elif r < .14: t = ('wc', 'Toilets')
            else: t = ('office', 'Office') if r < .75 else ('seminar', 'Meeting room')
            ty.append(t)
        fl.append(dict(n='Ground' if f == 0 else str(f), z=round(z0+.12+f*fh, 2), h=round(fh-.35, 2), l=0, t=ty, cores=[[*inside(k, cells[k].centroid if k >= 0 else cen), kd] for k, kd in cores],
            exits=[[*inside(k, e), round(e.x, 2), round(e.y, 2)] for k, e in ex] if f == 0 else [], links=[[*inside(k, q), to] for k, q, to in lk]))
    return o, dict(plan=0, layouts=[lay], floors=fl)

# ---- published plans ---------------------------------------------------------------------------------------------
def path(items):
    subs, cur = [], []
    for it in items:
        if it[0] == 're': r = it[1]; subs.append([(r.x0, r.y0), (r.x1, r.y0), (r.x1, r.y1), (r.x0, r.y1)]); continue
        if it[0] == 'qu': q = it[1]; subs.append([tuple(q.ul), tuple(q.ur), tuple(q.lr), tuple(q.ll)]); continue
        p = [tuple(q) for q in it[1:]]
        if not cur or math.dist(cur[-1], p[0]) > .05: subs.append(cur) if cur else None; cur = [p[0]]
        if it[0] == 'l': cur.append(p[1])
        else: cur += [tuple((1-t)**3*np.array(p[0])+3*(1-t)**2*t*np.array(p[1])+3*(1-t)*t*t*np.array(p[2])+t**3*np.array(p[3])) for t in (.25, .5, .75, 1)]
    if cur: subs.append(cur)
    g = Polygon()
    for s in subs:
        if len(s) > 2: g = g.symmetric_difference(Polygon(s).buffer(0))
    return g
def readplan(f):
    pg = fitz.open(f'{PLANS}/{f}')[0]; out, rooms, white, arcs, circ, tris, ticks = Polygon(), [], [], [], [], [], []; sc = pg.rect.width/842
    for d in pg.get_drawings():
        r = d['rect']
        if r.y0 < 115*sc or r.y0 > 500*sc: continue
        fl = d.get('fill'); ks = {i[0] for i in d['items']}; sz = max(r.width, r.height)/sc
        if fl is None:
            if d['type'] == 's' and ks == {'l'} and 4 < sz < 15 and min(r.width, r.height) < .3 and len(d['items']) == 1: ticks.append(Point((r.x0+r.x1)/2, (r.y0+r.y1)/2))
            continue
        g = path(d['items'])
        if .6 < fl[0] < .8: out = out.union(g) if g.area > 400*sc*sc else out
        elif fl[0] < .05 and g.area > 250*sc*sc: rooms.append(g)
        elif fl[0] < .2 and 8 < sz < 20 and 'c' in ks: circ.append(Point((r.x0+r.x1)/2, (r.y0+r.y1)/2))
        elif fl[0] > .95:
            if 'c' in ks and sz < 15: arcs.append(g.representative_point() if not g.is_empty else Point(r.x0, r.y0))
            elif ks == {'l'} and sz < 8: tris.append(Point((r.x0+r.x1)/2, (r.y0+r.y1)/2))
            elif g.area > 25: white.append(g)
    lifts = [c for c in circ if sum(c.distance(t) < 6*sc for t in tris) >= 2]; arcs = [a for a in arcs if not any(a.distance(c) < 7*sc for c in circ)]
    st = [q.centroid for q in polys(unary_union([t.buffer(1.7*sc) for t in ticks])) if sum(q.contains(t) for t in ticks) >= 6] if ticks else []
    wd = [(w[4], Point((w[0]+w[2])/2, (w[1]+w[3])/2)) for w in pg.get_text('words')]
    R = [(g, ' '.join(w for w, p in wd if g.contains(p)).replace('’', "'")) for g in rooms]
    corr = unary_union(white).buffer(.4).buffer(-.4).intersection(out.buffer(.5)).difference(unary_union(rooms)) if white else Polygon()
    return dict(out=out, rooms=R, corr=corr, arcs=arcs, lifts=lifts, stairs=st)
def tf(v): th, sx, sy, tx, ty = v; c, s = math.cos(th), math.sin(th); return [c*sx, s*sy, s*sx, -c*sy, tx, ty]     # page y runs downwards
def fit(out, P, starts=None, cover=False, hint=None):
    best = None; r = np.array(P.minimum_rotated_rectangle.exterior.coords); e = r[1]-r[0]; th0 = math.atan2(e[1], e[0]); o = np.array(out.centroid.coords[0]); O = aff.translate(out, *-o)
    def cost(v): g = aff.affine_transform(O, tf(v)); i = g.intersection(P).area; return -(i/g.area if cover else i/(g.area+P.area-i))
    for v0 in starts or [[th0+k*math.pi/2, s, s, *P.centroid.coords[0]] for k in range(4) for s in [math.sqrt(P.area/out.area)]]:
        m = minimize(cost, v0, method='Nelder-Mead', options=dict(maxiter=700, initial_simplex=[v0]+[[a+(d if i == j else 0) for j, a in enumerate(v0)] for i, d in enumerate((.12, v0[1]*.12, v0[2]*.12, 6, 6))]))
        if hint and aff.affine_transform(aff.translate(Point(hint[0]), *-o), tf(m.x)).distance(hint[1]) > 9: continue
        if best is None or m.fun < best.fun: best = m
    return best.x, -best.fun, lambda g: aff.affine_transform(aff.translate(g, *-o), tf(best.x))
def kind(n):
    l = n.lower()
    for k, w in (('chapel', ('chapel',)), ('hall', ('great hall',)), ('lecture', ('lecture', 'theatre')), ('cafe', ('chapters', 'common room', 'river room')), ('seminar', ('council', 'committee', 'somerset', "david's")), ('office', ('office', 'centre', 'admissions', 'chaplain'))):
        if any(x in l for x in w): return k
    return 'seminar'

def planned(o, P, spec, z0, fh, KP=None):
    F, res = None, dict(plan=1, layouts=[], floors=[]); ref = None
    for label, f, lv, lks, exs in spec:
        R = readplan(f)
        if lv == -2 and ref:                        # wider than the building above: line it up by its seven lifts
            a = sorted(R['lifts'], key=lambda p: p.x); b = ref; A = np.array([[p.x, p.y, 1] for p in a]); B = np.array(b); m = np.linalg.lstsq(A, B, rcond=None)[0] if len(a) == len(b) else None; iou = -1
            if m is None: print('lifts differ', len(a), len(b)); continue
            F = lambda g, m=m: aff.affine_transform(g, [m[0, 0], m[1, 0], m[0, 1], m[1, 1], m[2, 0], m[2, 1]])
        else: v, iou, F = fit(big(R['out']), P, hint=(lks[0][0], KP) if o == SB and lks else ((408, 190), KP) if o == SB else None)
        if lv == 3: ref = [F(p).coords[0] for p in sorted(R['lifts'], key=lambda p: p.x)]
        corr = F(R['corr']); corr = unary_union([c for c in polys(corr.simplify(.08)) if c.area > 4]); big_h = lambda n: 9 if 'Chapel' in n else fh*2-.5 if 'Great Hall' in n else 0
        cells = [(F(g).difference(corr).buffer(0), kind(n), n or 'Room', big_h(n)) for g, n in R['rooms']]; cells = [(big(c[0]), *c[1:]) for c in cells if not c[0].is_empty]
        uniq = []
        for c in cells:
            if not any(c[0].intersection(u[0]).area > .5*min(c[0].area, u[0].area) for u in uniq): uniq.append(c)
        cells = uniq
        lay, free = layout(cells, corr, big(F(R['out'])), doors=[F(a) for a in R['arcs']])
        safe = big(free).buffer(-.45); on = lambda q: [round(x, 2) for x in nearest_points(q, safe)[1].coords[0]]; page = lambda q: F(Point(q))
        cores = [[*on(F(p)), 'lift'] for p in R['lifts'][:1]+R['lifts'][-1:]]+[[*on(F(p)), 'stairs'] for p in R['stairs']]; cc = []
        for c in cores:
            if not any(math.dist(c[:2], d[:2]) < 2.5 for d in cc): cc.append(c)
        print(f'  {label}: IoU {iou:.2f} rooms {len(cells)} doors {len(lay["doors"])} walkable parts {[round(p.area) for p in polys(free)]} cores {len(cc)}')
        res['layouts'].append(lay); res['floors'].append(dict(n=label, z=round(z0+.12+lv*fh, 2), h=round(fh-.35, 2), l=len(res['layouts'])-1, cores=cc or [[*on(safe.centroid), 'stairs']], links=[[*on(page(q)), to] for q, to in lks], exits=[[*on(page(q)), *np.round(page(q2).coords[0], 2).tolist()] for q, q2 in exs]))
        res.setdefault('fits', []).append((lay, free))
    return res

def maughan(P, z0, fh):
    D = fitz.open(f'{PLANS}/maughan-all-floors.pdf'); res = dict(plan=1, layouts=[], floors=[]); v1 = None; K = 4
    def parts(i):
        pg = D[i]; im = pg.get_pixmap(matrix=fitz.Matrix(K, K)); a = np.frombuffer(im.samples, 'u1').reshape(im.h, im.w, im.n)[:, :, :3]; dark = a.min(2) < 190
        dark[int(508*K):] = 0; lab, n = ndi.label(dark); out = []
        lb = [(w[4], Point((w[0]+w[2])/2, (w[1]+w[3])/2)) for w in pg.get_text('words')]; lb = [(w, p) for w, p in lb if re.fullmatch(r'(?:LG|GM|G|1M|2M|1|2)\.\d\d|GS\d', w)] if i == 2 else [(n, Point(x, y)) for n, x, y in LABELS[i]]
        for j, s in enumerate(ndi.find_objects(lab)):
            m = lab[s] == j+1; y0, x0 = s[0].start-3, s[1].start-3
            if m.sum() < 190*K*K or (x0 < 480*K and s[0].stop < 190*K): continue
            m = ndi.binary_opening(ndi.binary_fill_holes(np.pad(m, 3)), iterations=4); runs = []
            for r in np.nonzero(m.any(1))[0]:
                d = np.diff(np.r_[0, m[r].astype(int), 0]); runs += [box((x0+p)/K, (y0+r)/K, (x0+q)/K, (y0+r+1)/K) for p, q in zip(np.nonzero(d == 1)[0], np.nonzero(d == -1)[0])]
            for g in polys(unary_union(runs)):
                g = Polygon(big(g.buffer(4.5, join_style=2).buffer(-4.5, join_style=2)).exterior).simplify(1.1).buffer(0)
                if g.is_empty or g.area < 180: continue
                g = big(g); q = [p for w, p in lb if g.contains(p)]      # rooms that open into each other: divide halfway between their labels
                out += [x for v in shapely.get_parts(shapely.voronoi_polygons(MultiPoint(q), extend_to=g)) for x in polys(v.intersection(g)) if x.area > 120] if len(q) > 1 else [g]
        out.sort(key=lambda g: g.area); done = []
        for g in out:                               # the round reading room sits inside its neighbours
            for d in done: g = g.difference(d.buffer(.3))
            if not g.is_empty: done.append(big(g))
        wd = [(w[4], Point((w[0]+w[2])/2, (w[1]+w[3])/2)) for w in pg.get_text('words')]; wd = wd if i == 2 else [(('Classroom ' if n in ('1.23', '1.63', 'G.63', '2.23') else '')+n, p) for n, p in lb]; rn = [(g, ' '.join(w for w, p in wd if g.contains(p))) for g in done]
        strip = {7: box(819, 37, 842, 420), 8: box(826, 24, 845, 423), 10: box(826, 22, 845, 418), 12: box(826, 12, 846, 433)}.get(i, Polygon()); hull = unary_union([*done, strip]).buffer(13, join_style=2).buffer(-13, join_style=2); return rn, Polygon(big(hull).exterior)
    for label, i, lv in (('First', 7, 3), ('Lower ground', 2, -1), ('Ground', 4, 0), ('Ground mezzanine', 5, 1), ('First mezzanine', 8, 4), ('Second', 10, 5), ('Second mezzanine', 12, 6)):
        rn, hull = parts(i)
        if v1 is None: v1, iou, F = fit(hull, P)
        else:
            o = hull.centroid; s0 = [*v1[:3], *P.centroid.coords[0]]; v, iou, F = fit(hull, P, [s0, [*v1[:3], s0[3]+12, s0[4]], [*v1[:3], s0[3]-12, s0[4]], [*v1[:3], s0[3], s0[4]+12], [*v1[:3], s0[3], s0[4]-12]])
        hm = F(hull); cells = []
        for g, n in rn:
            m = re.search(r'\b(?:LG|GM|G|1M|2M|1|2)\.\d\d\b|\bGS\d', n); c = F(g).intersection(hm)
            if c.is_empty: continue
            nm = m[0] if m else 'Prayer Room' if 'Prayer' in n else next((w for w in ('Round Reading Room', 'Weston Room', 'Original Cell', 'Assistive Technology') if w in n), ''); cells.append([big(c), 'lecture' if 'Classroom' in n else 'library', ('Classroom ' if 'Classroom' in n else '')+nm])
        corr = hm.difference(unary_union([c[0].buffer(.03) for c in cells])).buffer(-.5).buffer(.5); corr = unary_union([c for c in polys(corr) if c.area > 9])
        keep = [(c, k if n else 'store', n or 'Staff or service room', 0) for c, k, n in cells if c.distance(corr) < 1.5]
        lay, free = layout(keep, corr, hm); safe = big(free).buffer(-.5); L = P.centroid; on = lambda q: [round(x, 2) for x in nearest_points(q, safe)[1].coords[0]]; cm = big(corr).buffer(-.5); cm = big(cm) if not cm.is_empty else safe
        ends = np.array(cm.minimum_rotated_rectangle.exterior.coords); cs = [[*on(Point(nearest_points(Point(q), cm)[1])), k] for q, k in ((cm.centroid.coords[0], 'lift'), (ends[0], 'stairs'), (ends[2], 'stairs'))]
        print(f'  {label}: fit {iou:.2f} rooms {len(keep)} named {sum(bool(c[2]) and c[1] != "store" for c in keep)} doors {len(lay["doors"])} parts {[round(p.area) for p in polys(free)]}')
        res['layouts'].append(lay); res['floors'].append(dict(n=label, z=round(z0+.12+lv*fh, 2), h=round(fh-.35, 2), l=len(res['layouts'])-1, cores=cs, links=[], exits=[], _s=safe))
    res['floors'].sort(key=lambda f: f['z']); return res

def main():
    els = json.load(open(OSM))['elements']; by = {e['id']: e for e in els if e['type'] != 'node'}; pl = {p['o']: p for p in json.load(open(f'{OUT}/places.json')) if p['k']}; G = {}
    for o in pl:
        e = by[o]; G[o] = Polygon(line(e['geometry'])).buffer(0) if e['type'] == 'way' else unary_union([Polygon(line(m['geometry'])).buffer(0) for m in e['members'] if m['role'] == 'outer' and len(m['geometry']) > 3]).difference(unary_union([Polygon(line(m['geometry'])).buffer(0) for m in e['members'] if m['role'] == 'inner' and len(m['geometry']) > 3]))
    allb = []
    for e in els:
        if 'building' in e.get('tags', {}) and e['type'] == 'way' and len(e['geometry']) > 3:
            c = line(e['geometry']); 
            if c[:, 0].max() > 0 and c[:, 0].min() < W: allb.append(Polygon(c).buffer(0))
    BT = shapely.STRtree(allb); roads = [LineString(line(e['geometry'])) for e in els if e['type'] == 'way' and e.get('tags', {}).get('highway') in ('primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'pedestrian', 'service', 'footway', 'living_street') and not e['tags'].get('tunnel') and len(e['geometry']) > 1]
    RT = shapely.STRtree(roads); ent = {}
    for e in json.load(open(os.path.join(os.path.dirname(OSM), 'indoor.json')))['elements']:
        if e['type'] == 'node' and 'entrance' in e.get('tags', {}): c = line([e])[0]; ent.setdefault(0, []).append((Point(c), e['tags']['entrance']))
    use = [o for o in pl if o not in SKIP]; KP = unary_union([G[KB].buffer(.3), *[G[k].buffer(.3) for k in KBX]]).buffer(-.3)
    def street(o):                                  # door points 1.6 m outside the wall, on open ground
        g = big(G[o]); r = g.exterior; c = []
        for p, t in ent[0]:
            if r.distance(p) < 1: c.append((0 if t == 'main' else 1, r.project(p)))
        for s in np.arange(1, r.length, 2.5): p = r.interpolate(s); c.append((3+roads[int(RT.nearest(p))].distance(p)/10, s))
        out = []
        for _, s in sorted(c):
            a, b, p = r.interpolate(s-.3), r.interpolate((s+.3) % r.length), r.interpolate(s); n = np.array([b.y-a.y, a.x-b.x]); n = n/max(np.hypot(*n), 1e-6); n = n if not g.contains(Point(p.x+n[0], p.y+n[1])) else -n; q = Point(p.x+n[0]*1.6, p.y+n[1]*1.6)
            if BT.query(q.buffer(.7), 'intersects').size == 0 and not any(q.distance(z) < 15 for z in out): out.append(q)
            if len(out) == (2 if g.area > 1500 else 1): break
        return out
    pairs = {}
    for i, a in enumerate(use):
        for b in use[i+1:]:
            if G[a].distance(G[b]) < .7 and {a, b} != {KB, SB}:
                s = big(G[a].buffer(.7).intersection(G[b].buffer(.7)))
                if s.area > 3: q = nearest_points(s.centroid, G[a].boundary)[1]; pairs.setdefault(a, []).append((q, b)); pairs.setdefault(b, []).append((nearest_points(s.centroid, G[b].boundary)[1], a))
    for b in (115809016, 1366204936): pairs.setdefault(b, []).append((nearest_points(KP, G[b].boundary)[1], KB))
    res = {}; px = .6545; quad = None
    # King's Building: level 0 opens on the Quad; Strand Building: level 0 opens on the Strand
    probe = readplan('Kings-Building-GF-D.pdf'); _, iou, F = fit(big(probe['out']), KP); print("King's Building outline match", round(iou, 2)); quad = float(np.median([ground(*F(Point(547, y)).coords[0]) for y in (620, 630, 640, 650)]))
    sbp = readplan('sbgroundforweb.pdf'); _, iou, F2 = fit(big(sbp['out']), G[SB], hint=((407, 197), KP)); sd = F2(Point(431, 360)); zs = ground(sd.x, sd.y); print('Strand outline match', round(iou, 2), 'quad z', quad, 'street z', zs)
    res[KB] = planned(KB, KP, [('0', 'Kings-Building-GF-D.pdf', 0, [((95, 479), SB), ((979, 268), 115809016), ((174, 342), 1366204936)], [((547, 560), (547, 612))]), ('1', 'kblevel1forweb.pdf', 1, [((64, 338), SB)], []), ('2', 'kblevel2forweb.pdf', 2, [((64, 337), SB)], []), ('4U', 'kblevel4uforweb.pdf', 5, [], [])], quad, 3.4)
    res[SB] = planned(SB, G[SB], [('Ground', 'sbgroundforweb.pdf', 0, [((407, 197), KB)], [((431, 338), (431, 360))]), ('1', 'sbfloor1forweb.pdf', 1, [((409, 190), KB)], []), ('2', 'sbfloor2forweb.pdf', 2, [((404, 190), KB)], []), ('3', 'sbfloor3forweb.pdf', 3, [], []), ('Basement 2', 'sbbasement2forweb.pdf', -2, [], [])], zs, 3.7, KP)
    res[SB]['floors'].sort(key=lambda f: f['z'])
    o = street(ML); z = ground(*o[0].coords[0]); res[ML] = maughan(G[ML], z, 3.1)
    for f in res[ML]['floors']:
        s = f.pop('_s')
        if f['n'] == 'Ground': f['exits'] = [[*[round(x, 2) for x in nearest_points(q, s)[1].coords[0]], round(q.x, 2), round(q.y, 2)] for q in o]
    jobs = [(b, G[b] if G[b].geom_type == 'Polygon' else big(G[b]), float(pl[b]['l'] or 0), pl[b]['h'], street(b), pairs.get(b, [])) for b in use if b not in (KB, SB, ML)]
    with Pool(6) as p: R = p.map(generic, jobs, 1)
    for b, r in R:
        if r: res[b] = r
        else: print('no layout for', b, pl[b]['n'])
    os.makedirs(f'{OUT}/interiors', exist_ok=True); idx = {}
    for b, r in res.items():
        r.pop('fits', None)
        for f in r['floors']:                       # a link leads to the floor nearest in height that links back, otherwise nearest floor
            L = []
            for x, y, to in f['links']:
                if to not in res: continue
                back = [(abs(g['z']-f['z']), i) for i, g in enumerate(res[to]['floors']) if any(l[2] == b for l in g['links'])]
                if back and min(back)[0] < 3.2: L.append([x, y, to, min(back)[1]])
            f['_l'] = L
    for b, r in res.items():
        for f in r['floors']: f['links'] = f.pop('_l')
        r['shell'] = [np.round(np.array(q.exterior.coords), 2).ravel().tolist() for k in [b]+(KBX if b == KB else []) for q in polys(G[k])]; r['hide'] = [pl[k]['i'] for k in [b]+(KBX if b == KB else [])]
        json.dump(r, open(f'{OUT}/interiors/{b}.json', 'w'), separators=(',', ':'))
        rooms = []
        for i, f in enumerate(r['floors']):
            if r['plan']:
                for c in r['layouts'][f['l']]['cells']:
                    if c['t'] not in ('corridor', 'store') and c['n'] not in ('', 'Room') and c['p']: q = Polygon(np.array(c['p'][0]).reshape(-1, 2)).representative_point(); rooms.append([c['n'], i, round(q.x, 1), round(q.y, 1)])
        ex = [[*e, i] for i, f in enumerate(r['floors']) for e in f['exits']]; idx[b] = dict(n=NAMES.get(b) or pl[b]['n'] or 'Campus building', plan=r['plan'], f=len(r['floors']), fl=[f['n'] for f in r['floors']], exits=ex, rooms=rooms, links=sorted({l[2] for f in r['floors'] for l in f['links']}), all=r['hide'])
        print(b, idx[b]['n'], 'plan' if r['plan'] else 'generated', 'floors', len(r['floors']), 'cells', len(r['layouts'][0]['cells']), 'doors', len(r['layouts'][0]['doors']), 'free parts', len(r['layouts'][0]['free']), 'exits', len(ex), 'links', idx[b]['links'])
    json.dump(idx, open(f'{OUT}/interiors/index.json', 'w'), ensure_ascii=False, separators=(',', ':'))
if __name__ == '__main__': main()
