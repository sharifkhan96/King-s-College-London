// Interiors: builds one floor at a time, in its true position inside the real building outline.
import * as THREE from 'three';
const V2 = THREE.Vector2;
const FLOOR = { corridor: [.55, .52, .47], lecture: [.27, .3, .4], seminar: [.42, .45, .5], office: [.46, .44, .42], computer: [.36, .4, .47], lab: [.62, .64, .65], library: [.38, .24, .2], cafe: [.5, .36, .24], foyer: [.66, .62, .54], lounge: [.34, .42, .42], hall: [.46, .31, .19], chapel: [.45, .36, .3], lift: [.5, .5, .5], stairs: [.5, .5, .5], link: [.5, .5, .48], wc: [.6, .65, .67], store: [.42, .42, .42], room: [.45, .45, .45] };
const WALL = { lecture: [.78, .76, .72], library: [.86, .82, .72], chapel: [.82, .68, .46], hall: [.84, .76, .62], lab: [.88, .91, .92], cafe: [.86, .7, .5], foyer: [.9, .87, .8], lounge: [.66, .76, .74], link: [.8, .8, .82], store: [.66, .66, .66] };
const RED = [.5, .1, .15], WOOD = [.45, .29, .17], DARK = [.13, .14, .16], STEEL = [.62, .64, .67], WHITE = [.93, .93, .91];

export function makeInside(ctx) {
  const { scene, U } = ctx, cache = {}; let idx = null, grp = null, B = null, osm = 0, fi = 0, px = null, pw = 0, bx = 0, by = 0, mapC = null;
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false });
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 kd;varying vec2 k;varying vec3 wp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nk=kd;wp=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 k;varying vec3 wp;float hh(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*7.13);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nvec3 n=normalize(cross(dFdx(wp),dFdy(wp)));float d=length(wp-cameraPosition);
      float sh=.56+.26*max(n.y,0.)*1.+.2*n.x*n.x+.1*abs(dot(n,vec3(.5,.2,.84)));if(k.x>3.5&&k.x<4.5)sh=1.5;vec3 c=diffuseColor.rgb;
      vec2 lg=abs(fract(wp.xz/vec2(2.8))-.5);float pool=1.-dot(lg,lg)*.55;if(k.x<2.5)sh*=pool;
      if(k.x<.5){float g=hh(floor(wp.xz*9.));c*=.96+.08*g;}
      else if(k.x<1.5){vec2 p=vec2(wp.x/.16,wp.z/1.4+floor(wp.x/.16)*.37);c*=.84+.3*hh(floor(p));c*=1.-.25*step(.94,fract(p.x))*smoothstep(14.,3.,d);}
      else if(k.x<2.5){vec2 p=abs(fract(wp.xz/.6)-.5);c*=.97+.06*hh(floor(wp.xz/.6));c*=1.-.2*smoothstep(.475,.49,max(p.x,p.y))*smoothstep(18.,4.,d);}
      if(k.x<3.5&&k.x>2.5){sh*=(.72+.28*smoothstep(0.,1.1,k.y))*(1.04-.05*max(0.,k.y-1.2));if(k.y<1.)c*=vec3(.86,.85,.84);if(abs(k.y-1.)<.025)c*=.7;c*=.97+.05*hh(floor(wp.xz*40.+wp.y*40.));}
      diffuseColor.rgb=c*c*sh*1.12*vec3(1.03,1.,.95)*exp(-d*.006);`);
  };
  const glass = new THREE.MeshBasicMaterial({ color: 0xbfd8e6, transparent: true, opacity: .14, side: THREE.DoubleSide, depthWrite: false, fog: false });

  // mesh builder: k = surface kind (0 carpet, 1 wood, 2 tile, 3 wall, 4 light, 5 plain)
  function builder() {
    const P = [], C = [], K = [], I = [];
    const quad = (a, b, c, d, col, k = 5, v = [1, 1, 1, 1]) => { const n = P.length / 3; [a, b, c, d].forEach((q, i) => { P.push(q[0], q[2], -q[1]); C.push(...col); K.push(k, v[i]); }); I.push(n, n + 1, n + 2, n, n + 2, n + 3); };
    const box = (x, y, z, w, l, h, a, col, k = 5) => { const c = Math.cos(a), s = Math.sin(a), p = (i, j, z) => [x + c * i * w / 2 - s * j * l / 2, y + s * i * w / 2 + c * j * l / 2, z]; const A = [p(-1, -1, z), p(1, -1, z), p(1, 1, z), p(-1, 1, z)], T = A.map(q => [q[0], q[1], z + h]); quad(...T, col, k); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(A[i], A[j], T[j], T[i], col, k); } if (z > .3 + zb) quad(...A, col, k); };
    let zb = 0;
    return { P, C, K, I, quad, box, base: z => { zb = z; }, poly(rings, z, col, k) { const r = rings.map(q => { const o = []; for (let i = 0; i < q.length; i += 2) o.push(new V2(q[i], q[i + 1])); return o; }); if (!r[0] || r[0].length < 3) return; const t = THREE.ShapeUtils.triangulateShape(r[0], r.slice(1)), n = P.length / 3; for (const q of r.flat()) { P.push(q.x, z, -q.y); C.push(...col); K.push(k, 1); } for (const f of t) I.push(n + f[0], n + f[1], n + f[2]); },
      mesh(m) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('kd', new THREE.Float32BufferAttribute(K, 2)); g.setIndex(I); return new THREE.Mesh(g, m); } };
  }
  const pip = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
  function frame(r, door) {        // local axes of a room: u along its longest wall, origin at the centre
    let L = 0, a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length, d = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); if (d > L) { L = d; a = Math.atan2(r[j + 1] - r[i + 1], r[j] - r[i]); } }
    const c = Math.cos(a), s = Math.sin(a); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (let i = 0; i < r.length; i += 2) { const u = r[i] * c + r[i + 1] * s, v = -r[i] * s + r[i + 1] * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const at = (u, v) => [u * c - v * s, u * s + v * c]; let du = door ? door[0] * c + door[1] * s : u0, dv = door ? -door[0] * s + door[1] * c : v0;
    return { a, u0, u1, v0, v1, at, du, dv, W: u1 - u0, H: v1 - v0 };
  }

  const textures = []; function sign(text, sub, bg = '#9d0f26') { const c = document.createElement('canvas'); c.width = 384; c.height = 128; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 384, 128); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center'; let f = 46; do g.font = `600 ${f}px Archivo,sans-serif`; while (g.measureText(text).width > 360 && (f -= 3) > 14); g.fillText(text, 192, sub ? 50 : 66); if (sub) { g.font = '400 24px Archivo,sans-serif'; g.fillText(sub, 192, 98); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; textures.push(t); return t; }

  function build() {
    const f = B.floors[fi], L = B.layouts[f.l], b = builder(), gl = builder(), z = f.z, Z = q => z + q; b.base(z); grp = new THREE.Group(); const solid = [];
    const cells = L.cells.map((c, i) => ({ ...c, ...(f.t && f.t[i] ? { t: f.t[i][0], n: f.t[i][1] } : {}) })); cells.forEach(c => { c.H = c.h || f.h; });
    const doorOf = {}; for (const d of L.doors) doorOf[d[4]] ??= d;
    const put = (x, y, z0, w, l, h, a, col, hard, k) => { b.box(x, y, Z(z0), w, l, h, a, col, k); if (hard) solid.push([x, y, w, l, a]); };
    const chair = (x, y, a, col = RED) => { put(x, y, .42, .44, .44, .06, a, col); put(x - Math.cos(a) * .2, y - Math.sin(a) * .2, .48, .05, .42, .42, a, col); put(x, y, 0, .07, .07, .42, a, STEEL); };
    cells.forEach((c, i) => {
      if (!c.p.length) return; const kind = ['lab', 'foyer', 'wc', 'lift', 'stairs', 'link'].includes(c.t) || c.t === 'corridor' ? 2 : ['hall', 'library', 'cafe', 'chapel'].includes(c.t) ? 1 : 0;
      b.poly(c.p, Z(0), FLOOR[c.t] || FLOOR.room, kind); b.poly(c.p, Z(c.H), [.93, .92, .9], 5);
      const r = c.p[0], F = frame(r, doorOf[i]), ok = (x, y, m = .45) => pip(r, x - m, y - m) && pip(r, x + m, y - m) && pip(r, x - m, y + m) && pip(r, x + m, y + m) && !c.p.slice(1).some(h => pip(h, x, y)), clear = (x, y, m = 1.5) => !doorOf[i] || Math.hypot(x - doorOf[i][0], y - doorOf[i][1]) > m;
      // ceiling lights
      const su = c.t === 'corridor' ? 3.6 : 2.8; for (let u = F.u0 + 1.2; u < F.u1 - .6; u += su) for (let v = F.v0 + 1.1; v < F.v1 - .5; v += c.t === 'corridor' ? 1.3 : 2.8) { const [x, y] = F.at(u, v); if (ok(x, y, .35)) b.box(x, y, Z(c.H - .04), 1.2, .28, .03, F.a, [1.05, 1.03, .96], 4); }
      const long = F.du > (F.u0 + F.u1) / 2 ? -1 : 1, back = F.a + (long > 0 ? 0 : Math.PI), U0 = long > 0 ? F.u1 : F.u0, uv = (d, v) => F.at(U0 - long * d, v), vc = (F.v0 + F.v1) / 2; // d = distance from the front wall (the end away from the door)
      const screen = (w = Math.min(F.H * .6, 4)) => { const [x, y] = uv(.12, vc); if (ok(...uv(.5, vc), .2)) { put(x, y, .95, .05, w, Math.min(c.H - 1.3, w * .56), F.a, WHITE, 0, 4); } };
      if (c.t === 'lecture' || c.t === 'hall') {
        screen(Math.min(F.H * .55, 6)); { const [x, y] = uv(1.5, vc + F.H * .28); if (ok(x, y)) { put(x, y, 0, .6, .9, 1.1, F.a, WOOD, 1); } }
        for (let d = 3.4, n = 0; d < F.W - 1.3; d += c.t === 'hall' ? 1.1 : 1.25, n++) for (let v = F.v0 + .9; v < F.v1 - .7; v += .62) { if (Math.abs(v - vc) < .7) continue; const [x, y] = uv(d, v); if (!ok(x, y, .35) || !clear(x, y, 1.8)) continue; chair(x, y, back + 0, c.t === 'hall' ? RED : [.2, .27, .42]); if (c.t === 'lecture') { const [p, q] = uv(d - .48, v); put(p, q, .7, .32, .62, .04, F.a, WOOD); } }
      } else if (c.t === 'chapel') {
        { const [x, y] = uv(1.6, vc); if (ok(x, y)) { put(x, y, 0, 1, 2.6, 1, F.a, [.8, .66, .36], 1); put(...uv(.5, vc), 1.6, .1, 1.1, .14, F.a, [.85, .7, .3]); put(...uv(.5, vc), .9, .1, .14, 2.2, F.a, [.85, .7, .3]); } }
        for (let d = 4.5; d < F.W - 2; d += 1.15) for (const s of [-1, 1]) { const w = F.H / 2 - 2.6, v = vc + s * (1 + w / 2), [x, y] = uv(d, v); if (ok(x, y, .3)) { put(x, y, .4, .42, w, .07, F.a, WOOD); put(...uv(d + .2, v), 0, .06, w, .95, F.a, WOOD); } }
        for (let d = 3; d < F.W - 1; d += 4) for (const s of [-1, 1]) { const [x, y] = uv(d, vc + s * (F.H / 2 - 1.1)); if (ok(x, y, .2)) put(x, y, 0, .42, .42, c.H, F.a, [.55, .2, .2], 1); }
      } else if (c.t === 'library') {
        for (let u = F.u0 + .9, n = 0; u < F.u1 - .6; u += 1.9, n++) { const l = F.H > 6 ? F.H * .42 : F.H * .5, v = F.dv > vc ? F.v0 + l / 2 + .3 : F.v1 - l / 2 - .3, [x, y] = F.at(u, v), e1 = F.at(u, v - l / 2), e2 = F.at(u, v + l / 2); if (ok(x, y, .2) && ok(...e1, .05) && ok(...e2, .05) && clear(x, y, 1.6)) { put(x, y, 0, .5, l, 2.05, F.a, [.3, .2, .13], 1); for (let h = .25; h < 1.9; h += .4) for (let q = -l / 2 + .15; q < l / 2 - .1; q += .22) { const H1 = .2 + ((n * 7 + q * 31 + h * 13) % 1 + 1) % 1 * .1, [bx, by] = F.at(u, v + q); put(bx, by, h, .53, .19, H1, F.a, [[.5, .12, .12], [.15, .25, .4], [.2, .35, .25], [.6, .5, .3], [.3, .2, .35]][Math.abs(Math.round(q * 9 + h * 20 + n)) % 5]); } } }
        if (F.H > 6) for (let u = F.u0 + 1.6; u < F.u1 - 1.2; u += 2.6) { const v = F.dv > vc ? F.v1 - F.H * .22 : F.v0 + F.H * .22, [x, y] = F.at(u, v); if (ok(x, y, .9) && clear(x, y, 2)) { put(x, y, .7, 1.5, .8, .05, F.a, WOOD); put(x, y, 0, .1, .6, .7, F.a, DARK); chair(...F.at(u, v - .75), F.a + Math.PI / 2); chair(...F.at(u, v + .75), F.a - Math.PI / 2); } }
      } else if (['seminar', 'computer', 'lab', 'office', 'cafe', 'lounge'].includes(c.t)) {
        if (c.t === 'seminar' || c.t === 'computer') screen();
        const du = { seminar: 2.3, computer: 1.9, lab: 2.7, office: 2.4, cafe: 2.3, lounge: 3 }[c.t], dv = { seminar: 1.9, computer: 1.6, lab: 3.2, office: 2.4, cafe: 2.2, lounge: 2.6 }[c.t];
        for (let d = c.t === 'office' || c.t === 'cafe' ? 1.1 : 2.3; d < F.W - .9; d += du) for (let v = F.v0 + 1.1; v < F.v1 - .8; v += dv) { const [x, y] = uv(d, v); if (!ok(x, y, .8) || !clear(x, y, 1.9)) continue;
          if (c.t === 'lab') { put(x, y, .86, .9, 2.2, .05, F.a, [.2, .22, .24], 1); put(x, y, 0, .8, 2.1, .86, F.a, WHITE); put(x, y, 1.25, .3, 2, .04, F.a, STEEL); for (const s of [-.6, .1, .7]) put(...uv(d, v + s), .91, .1, .1, .2 + Math.abs(s) * .12, F.a, [.5, .72, .78]); }
          else if (c.t === 'cafe') { put(x, y, .72, .75, .75, .04, F.a + .4, WOOD); put(x, y, 0, .08, .08, .72, 0, DARK); for (const q of [0, 1.57, 3.14, 4.71]) chair(x + Math.cos(q) * .72, y + Math.sin(q) * .72, q + Math.PI, [.25, .4, .36]); }
          else if (c.t === 'lounge') { put(x, y, 0, .85, 1.9, .42, F.a, [.16, .36, .38]); put(...uv(d + .36, v), .42, .16, 1.9, .4, F.a, [.13, .3, .32]); put(...uv(d - 1, v), 0, .6, .9, .38, F.a, WOOD); }
          else { put(x, y, .7, .75, c.t === 'seminar' ? 1.5 : 1.4, .04, F.a, c.t === 'office' ? WOOD : WHITE); put(x, y, 0, .5, .06, .7, F.a, STEEL); if (c.t !== 'seminar') { put(x, y, .8, .04, .6, .36, F.a, DARK); put(x, y, .74, .12, .2, .08, F.a, DARK); } for (const s of c.t === 'seminar' ? [-.36, .36] : [0]) chair(...uv(d + .68, v + s), back, c.t === 'office' ? DARK : RED); } }
      } else if (c.t === 'foyer') { const [x, y] = F.at((F.u0 + F.u1) / 2, vc); if (F.W > 5 && F.H > 4 && clear(x, y, 3) && f.exits.every(e => Math.hypot(e[0] - x, e[1] - y) > 2.6)) { put(x, y, 0, 2.6, .7, 1.05, F.a, RED, 1); put(x, y, 1.05, 2.8, .85, .05, F.a, WHITE); } }
      else if (c.t === 'lift') { const v = F.dv > vc ? F.v0 + .06 : F.v1 - .06, s = F.dv > vc ? 1 : -1; for (const q of [-1.1, 1.1]) { const u = (F.u0 + F.u1) / 2 + q, [x, y] = F.at(u, v); if (!ok(...F.at(u, v + s * .5), .25)) continue; put(x, y, 0, 1.3, .1, 2.25, F.a, DARK); for (const w of [-.27, .27]) put(...F.at(u + w, v + s * .06), .02, .52, .06, 2.1, F.a, STEEL); put(...F.at(u + .85, v + s * .05), 1.05, .12, .05, .2, F.a, [.9, .7, .2], 0, 4); } }
      else if (c.t === 'stairs') { const n = 12, l = Math.min(F.W - 1, 4.2); for (let k = 0; k < n; k++) { const [x, y] = F.at((F.u0 + F.u1) / 2 - l / 2 + k * l / n, F.dv > vc ? F.v0 + .9 : F.v1 - .9); if (ok(x, y, .25)) put(x, y, 0, l / n, 1.3, (k + 1) * f.h / n * .98, F.a, [.6, .59, .56], 1); } }
    });
    // lifts: a pair of steel doors on a small portal by each lift point
    for (const [x, y, k] of f.cores) { const s = new THREE.Mesh(new THREE.PlaneGeometry(.9, .3), new THREE.MeshBasicMaterial({ map: sign(k === 'lift' ? 'Lifts' : 'Stairs', '', '#1c5a7a'), fog: false })); s.position.set(x, Z(2.25), -y); s.userData.face = 1; grp.add(s); b.box(x, y, Z(.005), 1.3, 1.3, .01, 0, k === 'lift' ? [.2, .5, .66] : [.66, .5, .2], 4); }
    // walls
    L.walls.forEach(([x1, y1, x2, y2, ci, fl]) => {
      const c = cells[ci], H = fl === 2 ? 2.15 : c.H, col = fl === 2 ? WOOD : WALL[c.t] || [.87, .86, .83], len = Math.hypot(x2 - x1, y2 - y1), at = (t, h) => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, Z(h)], w = (a, e, l, h) => h - l > .01 && b.quad(at(a, l), at(e, l), at(e, h), at(a, h), col, 3, [l, l, h, h]);
      if (fl === 1 && len > 1.5 && c.t !== 'link') { const n = Math.max(1, Math.round(len / 3.1)), lo = c.t === 'chapel' || c.t === 'hall' ? 2 : .9, hi = Math.min(H - .35, c.h ? H - 1 : 2.75); for (let i = 0; i < n; i++) { const a = i / n, e = (i + 1) / n, m = (e - a) * .2, p = a + m, q = e - m; w(a, p, 0, H); w(q, e, 0, H); w(p, q, 0, lo); w(p, q, hi, H); gl.quad(at(p, lo), at(q, lo), at(q, hi), at(p, hi), [1, 1, 1]); const mx = (p + q) / 2, t = .03 / len; b.quad(at(mx - t, lo), at(mx + t, lo), at(mx + t, hi), at(mx - t, hi), WHITE); b.quad(at(p, (lo + hi) / 2 - .03), at(q, (lo + hi) / 2 - .03), at(q, (lo + hi) / 2 + .03), at(p, (lo + hi) / 2 + .03), WHITE); } }
      else w(0, 1, 0, H);
      if (fl !== 2 && len > .3) { const o = [(y2 - y1) / len * -.012, (x2 - x1) / len * .012], s = (t, h) => { const q = at(t, h); return [q[0] + o[0], q[1] + o[1], q[2]]; }; b.quad(s(0, 0), s(1, 0), s(1, .12), s(0, .12), [.36, .34, .32], 5); }
    });
    // doorways: threshold, lintels, an open leaf and a name sign on the corridor side
    L.doors.forEach(([x, y, a, l, ci]) => { const c = cells[ci], n = [Math.cos(a), Math.sin(a)], t = [-n[1], n[0]], p = (s, w, h) => [x + n[0] * s + t[0] * w, y + n[1] * s + t[1] * w, Z(h)], e = l / 2 - .07, top = Math.max(c.H, f.h);
      b.quad(p(-e, -.6, .003), p(e, -.6, .003), p(e, .6, .003), p(-e, .6, .003), [.4, .37, .33]); b.quad(p(-e, -.6, 2.15), p(e, -.6, 2.15), p(e, .6, 2.15), p(-e, .6, 2.15), WOOD); b.quad(p(-e - .004, -.78, 2.15), p(-e - .004, .78, 2.15), p(-e - .004, .78, c.H), p(-e - .004, -.78, c.H), WALL[c.t] || [.87, .86, .83], 3); b.quad(p(e + .004, -.78, 2.15), p(e + .004, .78, 2.15), p(e + .004, .78, f.h), p(e + .004, -.78, f.h), [.87, .86, .83], 3);
      if (c.t !== 'link' && c.t !== 'foyer') { const h = p(-e - .5, .57, 0); b.box(h[0], h[1], Z(.02), 1, .05, 2.1, a, c.t === 'store' ? [.4, .42, .45] : WOOD); }
      if (c.n && c.n !== 'Room') { const s = new THREE.Mesh(new THREE.PlaneGeometry(.96, .32), new THREE.MeshBasicMaterial({ map: sign(c.n), fog: false })); s.position.set(...(q => [q[0], Z(2.38), -q[1]])(p(e + .03, 0))); s.rotation.y = a + Math.PI / 2; grp.add(s); } });
    guide(cells, f, L, Z, b);
    for (const [x, y, to] of f.links) { const s = new THREE.Mesh(new THREE.PlaneGeometry(1.5, .5), new THREE.MeshBasicMaterial({ map: sign('To ' + (idx[to]?.n || 'next building'), '', '#4b2a6b'), fog: false })); s.position.set(x, Z(2.2), -y); s.userData.face = 1; grp.add(s); b.box(x, y, Z(.005), 1.4, 1.4, .01, 0, [.55, .35, .75], 4); }
    for (const [x, y] of f.exits) { const s = new THREE.Mesh(new THREE.PlaneGeometry(.9, .3), new THREE.MeshBasicMaterial({ map: sign('Way out', '', '#0f6b3a'), fog: false })); s.position.set(x, Z(2.25), -y); s.userData.face = 1; grp.add(s); b.box(x, y, Z(.005), 1.5, 1.5, .01, 0, [.2, .6, .35], 4); }
    const m = b.mesh(mat), g2 = gl.mesh(glass); m.frustumCulled = false; grp.add(m, g2); scene.add(grp);
    // plan picture, also used for collisions (8 px per metre)
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const r of L.free) for (let i = 0; i < r[0].length; i += 2) { x0 = Math.min(x0, r[0][i]); x1 = Math.max(x1, r[0][i]); y0 = Math.min(y0, r[0][i + 1]); y1 = Math.max(y1, r[0][i + 1]); }
    bx = x0 - 2; by = y0 - 2; const S = 8, w = Math.ceil((x1 - x0 + 4) * S), h = Math.ceil((y1 - y0 + 4) * S), cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d', { willReadFrequently: true }), tr = (r, q = g) => { q.moveTo((r[0] - bx) * S, (r[1] - by) * S); for (let i = 2; i < r.length; i += 2) q.lineTo((r[i] - bx) * S, (r[i + 1] - by) * S); q.closePath(); };
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = .42 * S; for (const p of L.free) { g.beginPath(); p.forEach(r => tr(r)); g.fill('evenodd'); g.stroke(); }
    g.fillStyle = '#000'; for (const [x, y, a1, a2, a] of solid) { g.save(); g.translate((x - bx) * S, (y - by) * S); g.rotate(a); g.fillRect(-a1 * S / 2 - 1, -a2 * S / 2 - 1, a1 * S + 2, a2 * S + 2); g.restore(); }
    const d = g.getImageData(0, 0, w, h).data; px = new Uint8Array(w * h); for (let i = 0; i < px.length; i++) px[i] = d[i * 4] > 140 ? 1 : 0; pw = w;
    mapC = document.createElement('canvas'); mapC.width = w; mapC.height = h; const q = mapC.getContext('2d'); for (const c of cells) { if (!c.p.length) continue; q.beginPath(); c.p.forEach(r => tr(r, q)); q.fillStyle = c.t === 'corridor' ? '#fff' : c.t === 'store' ? '#b9b3b0' : '#eac9cd'; q.fill('evenodd'); q.strokeStyle = '#5b4a4d'; q.lineWidth = 2; q.stroke(); }
    q.fillStyle = '#fff'; for (const [x, y] of L.doors) q.fillRect((x - bx) * S - 4, (y - by) * S - 4, 8, 8);
    self.map = { c: mapC, x: bx, y: by, s: S, cells: cells.filter(c => c.n && c.p.length && c.t !== 'store').map(c => { let X = 0, Y = 0; const r = c.p[0]; for (let i = 0; i < r.length; i += 2) { X += r[i]; Y += r[i + 1]; } return [c.n, X / r.length * 2, Y / r.length * 2]; }) };
    self.cells = cells; U.uHide.value.fromArray([B.hide[0], B.hide[1] ?? -1, B.hide[2] ?? -1]);
  }
  // hanging direction signs and wall directories beside lifts and stairs
  function guide(cells, f, L, Z, b) {
    const ctr = c => { const r = c.p[0]; let X = 0, Y = 0; for (let i = 0; i < r.length; i += 2) { X += r[i]; Y += r[i + 1]; } return [X / r.length * 2, Y / r.length * 2]; }, place = cells.filter(c => c.p.length && c.n && !['Room', 'Office', 'Staff or service room', 'Lifts', 'Stairs', 'Link'].includes(c.n)).map(c => [c.n, ...ctr(c)]); for (const l of f.links) place.push([idx[l[2]].n, l[0], l[1]]); for (const e of f.exits) place.push(['Way out', e[0], e[1]]);
    const walls = L.walls.filter(w => cells[w[4]].t === 'corridor' && w[5] === 0 && Math.hypot(w[2] - w[0], w[3] - w[1]) > 2.4), done = [];
    for (const [x, y] of f.cores) { let W = null, bd = 9; for (const w of walls) { const l = Math.hypot(w[2] - w[0], w[3] - w[1]), t = Math.max(1 / l, Math.min(1 - 1 / l, ((x - w[0]) * (w[2] - w[0]) + (y - w[1]) * (w[3] - w[1])) / l / l)), q = [w[0] + (w[2] - w[0]) * t, w[1] + (w[3] - w[1]) * t], d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; W = [q, [(w[2] - w[0]) / l, (w[3] - w[1]) / l]]; } } if (!W) continue; const [q, t] = W, n = [-t[1], t[0]]; if (done.some(k => Math.hypot(k[0] - q[0], k[1] - q[1]) < 6)) continue; done.push(q);
      { const c = document.createElement('canvas'); c.width = 512; c.height = 640; const g = c.getContext('2d'); g.fillStyle = '#f6f4ef'; g.fillRect(0, 0, 512, 640); g.fillStyle = '#9d0f26'; g.fillRect(0, 0, 512, 96); g.fillStyle = '#fff'; g.font = '600 32px Archivo,sans-serif'; g.fillText(idx[osm].n.slice(0, 30), 22, 42); g.font = '400 24px Archivo,sans-serif'; g.fillText('Floor ' + f.n, 22, 78); g.fillStyle = '#1b1719'; let yy = 134; B.floors.forEach((_, i) => { const k = B.floors.length - 1 - i, F = B.floors[k], nm = [...new Set((B.layouts[F.l].cells.map((c, j) => F.t && F.t[j] ? F.t[j][1] : c.n)).filter(s => s && !/^(Room|Lifts|Stairs|Link|Staff)/.test(s)))]; if (yy > 620) return; if (k === fi) { g.fillStyle = '#f1dadd'; g.fillRect(0, yy - 26, 512, B.floors.length > 8 ? 42 : 62); g.fillStyle = '#1b1719'; } g.font = '600 22px Archivo,sans-serif'; g.fillText(F.n.replace('mezzanine', 'mezz.').replace('Lower ground', 'Lower gr.').slice(0, 12), 16, yy); g.font = '400 19px Archivo,sans-serif'; let a = '', ln = 0; for (const s of nm) { if (g.measureText(a + s).width > 330) { g.fillText(a, 160, yy + ln * 24); a = ''; if (++ln > (B.floors.length > 8 ? 0 : 1)) break; } a += s + ', '; } if (a && ln < 2) g.fillText(a.replace(/, $/, ''), 160, yy + ln * 24); yy += B.floors.length > 8 ? 42 : 64; });
        const T = new THREE.CanvasTexture(c); T.colorSpace = THREE.SRGBColorSpace; T.anisotropy = 4; textures.push(T); const s = pip2(cells, q[0] + n[0] * .3, q[1] + n[1] * .3) ? 1 : -1, m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.25), new THREE.MeshBasicMaterial({ map: T, color: 0xd8d8d8, fog: false })); m.position.set(q[0] + n[0] * s * .02, Z(1.55), -(q[1] + n[1] * s * .02)); m.rotation.y = Math.atan2(n[0] * s, -n[1] * s); grp.add(m);
        const H = Math.min(2.62, f.h - .25), cx = q[0] + n[0] * s * 1.2, cy = q[1] + n[1] * s * 1.2; for (const o of [-2.4, 2.4]) { const px0 = cx + t[0] * o, py0 = cy + t[1] * o; if (!pip2(cells, px0, py0)) continue; for (const dir of [1, -1]) { const ahead = place.map(p => { const dx = p[1] - px0, dy = p[2] - py0; return [p[0], (dx * t[0] + dy * t[1]) * dir, Math.abs(dx * n[0] + dy * n[1])]; }).filter(p => p[1] > 2.5 && p[2] < p[1] * 1.3 + 7).sort((a, b) => a[1] - b[1]), nm = [...new Set(ahead.map(p => p[0]))].slice(0, 3); const c2 = document.createElement('canvas'); c2.width = 640; c2.height = 128; const g2 = c2.getContext('2d'); g2.fillStyle = '#1d2a3a'; g2.fillRect(0, 0, 640, 128); g2.strokeStyle = '#ffb81c'; g2.lineWidth = 9; g2.beginPath(); g2.moveTo(52, 100); g2.lineTo(52, 30); g2.moveTo(28, 56); g2.lineTo(52, 28); g2.lineTo(76, 56); g2.stroke(); g2.fillStyle = '#fff'; g2.textBaseline = 'middle'; const tx = nm.join(', ') || 'Lifts and stairs'; let z = 42; do g2.font = `600 ${z}px Archivo,sans-serif`; while (g2.measureText(tx).width > 510 && --z > 16); g2.fillText(tx, 108, 66, 515); const T2 = new THREE.CanvasTexture(c2); T2.colorSpace = THREE.SRGBColorSpace; T2.anisotropy = 4; textures.push(T2); const k = new THREE.Mesh(new THREE.PlaneGeometry(1.8, .36), new THREE.MeshBasicMaterial({ map: T2, fog: false })); k.position.set(px0 - t[0] * dir * .03, Z(H), -(py0 - t[1] * dir * .03)); k.rotation.y = Math.atan2(-t[0] * dir, t[1] * dir); grp.add(k); } b.box(px0, py0, Z(H - .19), .05, 1.84, .38, Math.atan2(t[1], t[0]), DARK); b.box(px0, py0, Z(H + .19), .03, .03, Math.max(.05, f.h - H - .2), 0, STEEL); } }
    }
  }
  const pip2 = (cells, x, y) => cells.some(c => c.t === 'corridor' && c.p.length && pip(c.p[0], x, y) && !c.p.slice(1).some(h => pip(h, x, y)));
  function cut() {     // the ground is cut away inside the building so lower floors are not buried
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const r of B.shell) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.fillRect(0, 0, 512, 512); g.fillStyle = '#fff'; for (const r of B.shell) { g.beginPath(); for (let i = 0; i < r.length; i += 2) g.lineTo((r[i] - x0) / (x1 - x0) * 512, (r[i + 1] - y0) / (y1 - y0) * 512); g.fill(); }
    const t = new THREE.Texture(c); t.flipY = false; t.needsUpdate = true; U.uCut.value?.dispose?.(); U.uCut.value = t; U.uCutB.value.set(x0, y0, x1 - x0, y1 - y0);
  }
  const clear = () => { if (!grp) return; scene.remove(grp); grp.traverse(o => { o.geometry?.dispose(); if (o.material && o.material !== mat && o.material !== glass) o.material.dispose(); }); textures.splice(0).forEach(t => t.dispose()); grp = null; };
  const free = (x, y) => { const i = ((x - bx) * 8) | 0, j = ((y - by) * 8) | 0; return i >= 0 && j >= 0 && i < pw && px[j * pw + i] === 1; };
  function near(x, y) { if (free(x, y)) return [x, y]; for (let r = .2; r < 25; r += .2) for (let a = 0; a < 20; a++) { const X = x + Math.cos(a * .314) * r, Y = y + Math.sin(a * .314) * r; if (free(X, Y)) return [X, Y]; } return [x, y]; }
  function path(x0, y0, x1, y1) {     // breadth-first over quarter-metre cells
    const S = 2, w = Math.ceil(pw / S), h = Math.ceil(px.length / pw / S), ok = (i, j) => i >= 0 && j >= 0 && i < w && j < h && px[Math.min(j * S + 1, px.length / pw - 1) * pw + Math.min(i * S + 1, pw - 1)], cell = (x, y) => { const a = ((x - bx) * 8 / S) | 0, b = ((y - by) * 8 / S) | 0; for (let r = 0; r < 24; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r && ok(a + i, b + j)) return (b + j) * w + a + i; return -1; };
    const s = cell(x0, y0), t = cell(x1, y1); if (s < 0 || t < 0) return null; const from = new Int32Array(w * h).fill(-1); from[s] = s; let q = [s]; while (q.length && from[t] < 0) { const n = []; for (const c of q) { const i = c % w, j = c / w | 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) if (ok(i + a, j + b) && (!a || !b || (ok(i + a, j) && ok(i, j + b)))) { const k = (j + b) * w + i + a; if (from[k] < 0) { from[k] = c; n.push(k); } } } q = n; }
    if (from[t] < 0) return null; const o = []; for (let c = t; ; c = from[c]) { o.push([bx + (c % w + .5) * S / 8, by + ((c / w | 0) + .5) * S / 8]); if (c === s) break; } return o.reverse();
  }
  const self = {
    get on() { return !!grp; }, get osm() { return osm; }, get floor() { return fi; }, get data() { return B; }, get name() { return idx[osm]?.n; }, get z() { return B.floors[fi].z; }, get f() { return B.floors[fi]; }, get index() { return idx; },
    async init() { idx = await fetch('data/interiors/index.json').then(r => r.json()); return idx; }, free, near, path,
    async open(o, i = 0) { const b = cache[o] ??= await fetch(`data/interiors/${o}.json`).then(r => { if (!r.ok) throw Error('interior ' + r.status); return r.json(); }); clear(); B = b; if (osm !== o || !U.uCut.value) { osm = o; cut(); } fi = Math.max(0, Math.min(i, B.floors.length - 1)); build(); U.uIn.value = 1; },
    setFloor(i) { clear(); fi = i; build(); },
    close() { clear(); U.uIn.value = 0; U.uHide.value.set(-1, -1, -1); },
    facing(x, y) { let best = 0, ba = 0; for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; let d = 0; while (d < 30 && free(x - Math.sin(a) * d, y + Math.cos(a) * d)) d += .25; if (d > best) { best = d; ba = a; } } return ba; },
    room(x, y) { for (const c of self.cells) if (c.p.length && pip(c.p[0], x, y) && !c.p.slice(1).some(h => pip(h, x, y))) return c; return null; },
    spin(cam) { grp?.children.forEach(s => { if (s.userData.face) s.rotation.y = Math.atan2(cam.position.x - s.position.x, cam.position.z - s.position.z); }); },
  }; return self;
}
