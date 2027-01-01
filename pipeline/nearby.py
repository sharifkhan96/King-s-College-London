"""Useful places around the campuses. usage: nearby.py <nearby.json> <web/data dir>"""
import sys, json
from pyproj import Transformer
T = Transformer.from_crs(4326, 27700, always_xy=True); out = []; seen = set()
G = dict(cafe='food', restaurant='food', fast_food='food', food_court='food', pub='food', bicycle_rental='bike', pharmacy='service', library='study', atm='service', bank='service', toilets='service', drinking_water='service', post_office='service',
         supermarket='shop', convenience='shop', books='study', stationery='study', bicycle='bike', station='train', subway_entrance='train', fitness_centre='service')
K = dict(bicycle_rental='Bike hire dock', bicycle='Bike shop', atm='Cash machine', toilets='Public toilets', drinking_water='Drinking water', fast_food='Takeaway', fitness_centre='Gym', subway_entrance='Station entrance', books='Bookshop', stationery='Stationery shop', convenience='Convenience store', post_office='Post office')
for e in json.load(open(sys.argv[1]))['elements']:
    t = e['tags']; c = e.get('center', e); k = next((t[a] for a in ('amenity', 'shop', 'railway', 'leisure') if t.get(a) in G), None)
    if not k or t.get('access') in ('private', 'no'): continue
    x, y = T.transform(c['lon'], c['lat']); x -= 530200; y -= 179050; n = t.get('name') or K.get(k, k.capitalize())
    if not (5 < x < 3045 and 5 < y < 2395) or (n, int(x/12), int(y/12)) in seen: continue
    seen.add((n, int(x/12), int(y/12))); o = [n, G[k], K.get(k, k.capitalize()), round(x, 1), round(y, 1)]
    if t.get('opening_hours') and len(t['opening_hours']) < 60: o.append(t['opening_hours'])
    out.append(o)
json.dump(out, open(sys.argv[2]+'/nearby.json', 'w'), ensure_ascii=False, separators=(',', ':')); print('nearby places', len(out))
