import * as THREE from 'three';
import { MapControls } from './vendor/MapControls.js';
import { makeInside } from './inside.js';
import { makeRouter, makeCab, makeBike, ribbon, SPEED } from './travel.js';
import { makeSigns } from './signs.js';
import { ABOUT, ROOMS, KIND, CAMPUS } from './info.js';
const $ = i => document.getElementById(i), V3 = THREE.Vector3, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

// King's buildings whose map entry has no name, or a clumsy one (keyed by OpenStreetMap id)
const NAMES = { 25904239: 'Bush House, Centre Block', 445266955: 'Bush House, South West Wing', 445266956: 'Bush House, North West Wing', 386209466: 'Bush House, South East Wing',
  386209467: 'Bush House, North East Wing', 386209468: 'Melbourne House', 115809009: "King's Building, Strand", 181939041: 'Virginia Woolf Building', 148388412: 'Drury Lane Building',
  115809016: 'Macadam Building', 382141849: 'Henriette Raphael Building', 77611537: 'Franklin-Wilkins, Waterloo Bridge Wing', 76911165: 'Great Dover Street Apartments', 76911168: 'Great Dover Street Apartments', 1335370435: "KCLSU Hub, Guy's Bar" };
const NOTKCL = new Set([23096607]);      // Somerset House: King's has only the East Wing
// name, hash, target x/north, distance, compass heading the camera looks towards, tilt in degrees
const PLACES = [['Strand', 'strand', 625, 1800, 330, 335, 33], ['Bush House', 'bush-house', 560, 1935, 260, 20, 32], ['Maughan Library', 'maughan', 970, 2220, 210, 20, 36],
  ['Waterloo', 'waterloo', 880, 1140, 330, 330, 34], ["Guy's", 'guys', 2560, 960, 400, 20, 36], ["St Thomas'", 'st-thomas', 360, 230, 380, 300, 34], ['All campuses', 'all', 1350, 1150, 2000, 345, 36]];
const MARKS = ['The Shard', "St Paul's Cathedral", 'Somerset House', 'National Theatre', 'Southwark Cathedral', 'Tate Modern', 'Royal Courts of Justice', 'London Waterloo Station', "St Thomas' Hospital", 'Royal Festival Hall'];

const SIZES = { 'buildings.bin': 22.7, 'decks.bin': 1.4, 'terrain.bin': .6, 'trees.bin': .2, 'walk.bin': 2.3 }, total = 27.2; let got = 0;
async function bin(n) {
  const r = await fetch('data/' + n); if (!r.ok) throw Error(n + ' ' + r.status);
  const rd = r.body.getReader(), parts = []; let len = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); len += value.length; got += value.length / 1e6; $('bar').value = got / total; $('pct').textContent = got.toFixed(0) + ' of 27 MB'; }
  const o = new Uint8Array(len); let p = 0; for (const c of parts) { o.set(c, p); p += c.length; } return o.buffer;
}
const img = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error(src)); i.src = src; });

const NOISE = `float h1(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*7.13);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+1.),f.x),f.y);}`;
const U = { uNight: { value: 0 }, uTime: { value: 0 }, uSun: { value: new V3() }, uSunC: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSel: { value: -1 }, uTint: { value: 1 },
  uHide: { value: new V3(-1, -1, -1) }, uIn: { value: 0 }, uCut: { value: null }, uCutB: { value: new THREE.Vector4(0, 0, 1, 1) } };

// centre x/north and turn of the wheel, from its mapped outline
const EYE = [404, 893, Math.atan2(.994, .112)];

async function main() {
  const js = n => fetch(`data/${n}.json`).then(r => r.json());
  const [meta, places, nearby, streets, facts, ri, bb, db, tb, trb, wb, gi, si] = await Promise.all([js('meta'), js('places'), js('nearby'), js('streets'), js('facts'), img('data/routes.png'),
    bin('buildings.bin'), bin('decks.bin'), bin('terrain.bin'), bin('trees.bin'), bin('walk.bin'), img('data/ground.png'), img('data/solid.png')]);
  const [W, H] = meta.size;
  const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, logarithmicDepthBuffer: false, powerPreference: 'high-performance' });
  let dpr = Math.min(devicePixelRatio, 1.5); renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 1, 1, 9000); scene.fog = new THREE.FogExp2(0xffffff, .00022);
  const sun = new THREE.DirectionalLight(0xffffff, 3), hemi = new THREE.HemisphereLight(0xffffff, 0x6b665e, 1); scene.add(sun, sun.target, hemi);
  sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.normalBias = .4; sun.shadow.bias = -.0004;

  // sky
  const sky = new THREE.Mesh(new THREE.SphereGeometry(7000, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: U,
    vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: NOISE + `varying vec3 d;uniform vec3 uSun,uSunC,uSky,uHor;uniform float uNight;void main(){vec3 v=normalize(d);float s=max(dot(v,uSun),0.);
      vec3 c=mix(uHor,uSky,pow(clamp(v.y*1.6,0.,1.),.6));c+=uSunC*(pow(s,900.)*3.+pow(s,12.)*.16)*(1.-uNight);
      if(v.y>.03){vec2 p=v.xz/(v.y+.12)*1.5;float n=ns(p)*.5+ns(p*2.3+4.)*.3+ns(p*5.1)*.2;c=mix(c,mix(uHor*1.08,vec3(1.),.35*(1.-uNight)),smoothstep(.52,.85,n)*.6*smoothstep(.03,.3,v.y));}
      c+=step(.9985,h1(floor(v.xz/(v.y+.4)*260.)))*uNight*.6*step(.1,v.y);gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` })); sky.frustumCulled = false; scene.add(sky);

  const patch = (m, vs, vb, fs, fb) => { m.onBeforeCompile = s => { Object.assign(s.uniforms, U, m.userData.u || {});
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 wp;' + vs).replace('#include <begin_vertex>', '#include <begin_vertex>\nwp=(modelMatrix*vec4(position,1.)).xyz;\n' + vb);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 wp;uniform float uNight,uSel,uTint,uIn;uniform vec3 uSky,uHor,uSun,uHide;' + NOISE + fs).replace('#include <color_fragment>', '#include <color_fragment>\nvec3 glow=vec3(0.);' + fb)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=glow;'); }; return m; };

  // terrain
  const TW = W / 5 + 1, TH = H / 5 + 1, tr = new Uint16Array(tb), tp = new Float32Array(TW * TH * 3), ti = new Uint32Array((TW - 1) * (TH - 1) * 6);
  for (let j = 0, k = 0; j < TH; j++) for (let i = 0; i < TW; i++) { tp[k++] = i * 5; tp[k++] = tr[j * TW + i] / 100 - 10; tp[k++] = -j * 5; }
  for (let j = 0, k = 0; j < TH - 1; j++) for (let i = 0; i < TW - 1; i++) { const a = j * TW + i, b = a + 1, c = a + TW, d = c + 1; ti.set([a, b, d, a, d, c], k); k += 6; }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(tp, 3)); tg.setIndex(new THREE.BufferAttribute(ti, 1)); tg.computeVertexNormals();
  const gt = new THREE.Texture(gi); gt.flipY = false; gt.generateMipmaps = true; gt.anisotropy = 8; gt.needsUpdate = true;
  const gm = new THREE.MeshLambertMaterial(); gm.userData.u = { uG: { value: gt } };
  patch(gm, '', '', 'uniform sampler2D uG,uCut;uniform vec4 uCutB;', `
    if(uIn>.5){vec2 ct=(vec2(wp.x,-wp.z)-uCutB.xy)/uCutB.zw;if(ct.x>0.&&ct.y>0.&&ct.x<1.&&ct.y<1.&&texture2D(uCut,ct).r>.5)discard;}
    vec3 g=texture2D(uG,vec2(wp.x/${W}.,-wp.z/${H}.)).rgb;if(g.b>.5)discard;float fw=fwidth(g.r)+.02;
    float near=1.-smoothstep(40.,160.,length(vViewPosition));float n=ns(wp.xz*.35),n2=ns(wp.xz*7.);
    vec3 pave=vec3(.43,.415,.39)*(.9+.14*n+.1*near*n2);vec2 sl=abs(fract(wp.xz/vec2(.9,.6))-.5);pave*=1.-.16*near*smoothstep(.47,.49,max(sl.x,sl.y));
    vec3 road=vec3(.135,.137,.145)*(.9+.2*n+.25*near*(n2-.5));vec3 grass=mix(vec3(.12,.2,.055),vec3(.2,.27,.085),n)*(.85+.3*n2);
    vec3 c=mix(pave,grass,smoothstep(.5-fw,.5+fw,g.g));float r=smoothstep(.5-fw,.5+fw,g.r);c=mix(c,vec3(.5,.49,.47),smoothstep(.3,.42,g.r)*(1.-r)*near);c=mix(c,road,r);
    diffuseColor.rgb=c;glow=vec3(1.,.62,.28)*uNight*.07*r;`);
  const ground = new THREE.Mesh(tg, gm); ground.receiveShadow = true; scene.add(ground);
  const beyond = new THREE.Mesh(new THREE.RingGeometry(1, 9000, 48), new THREE.MeshBasicMaterial({ fog: false })); beyond.rotation.x = -Math.PI / 2; beyond.position.set(W / 2, -4, -H / 2); scene.add(beyond);

  // river
  const water = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.ShaderMaterial({ uniforms: U, vertexShader: 'varying vec3 w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}',
    fragmentShader: NOISE + `varying vec3 w;uniform float uTime,uNight;uniform vec3 uSun,uSunC,uSky,uHor;float hh(vec2 p){return ns(p*.16+uTime*.22)*1.1+ns(p*.45-uTime*.35)*.5+ns(p*1.3+uTime*.6)*.18;}
      void main(){vec3 v=cameraPosition-w;float D=length(v);v/=D;float a=.9/(1.+D*.004),e=.3+D*.002,o=hh(w.xz);vec3 n=normalize(vec3((o-hh(w.xz+vec2(e,0)))/e*a,2.2,(o-hh(w.xz+vec2(0,e)))/e*a));
      float f=.04+.96*pow(1.-max(dot(n,v),0.),5.);vec3 r=reflect(-v,n);vec3 s=mix(uHor,uSky,clamp(r.y*1.3,0.,1.));vec3 deep=mix(vec3(.15,.165,.125),vec3(.008,.012,.02),uNight);
      vec3 c=mix(deep,s,clamp(f*1.1+.1,0.,1.))+uSunC*pow(max(dot(r,uSun),0.),220.)*1.6*(1.-uNight);c=mix(uHor,c,exp(-pow(D*.00022,2.)));gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }` })); water.rotation.x = -Math.PI / 2; water.position.set(W / 2, 1, -H / 2); scene.add(water);

  // buildings
  const N = meta.verts, dv = new DataView(bb), u8 = new Uint8Array(bb), kset = new Set(), byId = new Map();
  for (const p of places) { p.k = p.k && !NOTKCL.has(p.o); p.n = NAMES[p.o] || p.n; byId.set(p.i, p); if (p.k) kset.add(p.i); }
  const bm = patch(new THREE.MeshLambertMaterial({ vertexColors: true }), 'attribute vec2 auv;attribute vec4 st;attribute float bid;varying vec2 vq;varying vec4 vs;varying float vb;', 'vq=auv;vs=st;vb=bid;',
    'varying vec2 vq;varying vec4 vs;varying float vb;', `
    if(uIn>.5&&(abs(vb-uHide.x)<.5||abs(vb-uHide.y)<.5||abs(vb-uHide.z)<.5))discard;
    float n=ns(wp.xz*.5+wp.y*.3);vec3 V=normalize(cameraPosition-wp);float near=1.-smoothstep(30.,110.,length(vViewPosition));
    vec3 Nw=normalize(cross(dFdx(wp),dFdy(wp)));
    int sty=int(vs.y+.5);bool slope=vs.x>.5&&sty==2&&abs(Nw.y)<.45;vec2 q=slope?vec2(dot(wp.xz,normalize(vec2(-Nw.z,Nw.x)))/3.+500.,wp.y/3.9+2.):vq;
    if(vs.x<.5||slope){vec2 f=fract(q),c=floor(q),w=fwidth(q)+1e-4;float fade=1.-smoothstep(.3,.9,max(w.x,w.y));
      vec4 b=sty==2?vec4(.05,.95,.07,.95):sty==3?vec4(.05,.95,.32,.84):sty==1?vec4(.3,.7,.2,.82):vec4(.29,.71,.26,.8);if(c.y<.5&&sty<2)b=vec4(.14,.86,.1,.84);
      float m=smoothstep(b.x-w.x,b.x+w.x,f.x)*(1.-smoothstep(b.y-w.x,b.y+w.x,f.x))*smoothstep(b.z-w.y,b.z+w.y,f.y)*(1.-smoothstep(b.w-w.y,b.w+w.y,f.y));
      float has=step(.0005,q.x+w.x-1e-4)*step(.02,q.y);m=mix((b.y-b.x)*(b.w-b.z),m,fade)*has;
      vec3 wall=diffuseColor.rgb*(.88+.2*n);
      if(sty<2){float band=smoothstep(.93,.96,f.y)*fade;wall*=1.-.16*band;vec2 o=vec2(.035,.05);float fr=step(b.x-o.x,f.x)*step(f.x,b.y+o.x)*step(b.z-o.y*1.6,f.y)*step(f.y,b.w+o.y)*fade*has;wall=mix(wall,min(wall*1.25+.05,vec3(.8)),fr*.7);}
      if(sty==0){vec2 t=vec2((wp.x+wp.z)*4.4,wp.y*13.3);t.x+=.5*mod(floor(t.y),2.);vec2 g=smoothstep(.0,.12,fract(t));float mt=1.-smoothstep(12.,40.,length(vViewPosition));wall*=1.+mt*(.14*h1(floor(t))-.1-.14*(1.-g.x*g.y));}
      wall*=mix(.72,1.,smoothstep(0.,.9,q.y));
      vec3 R=reflect(-V,Nw);float fr=.14+.7*pow(1.-abs(dot(Nw,V)),4.);vec3 gl=mix(vec3(.035,.045,.055),mix(uHor,uSky,clamp(R.y+.3,0.,1.))*.7,fr*(sty==2?1.5:1.));
      float mu=sty<2?max(step(abs(f.x-.5),.012),step(abs(f.y-.5*(b.z+b.w)),.014))*near:0.;gl=mix(gl,vec3(.6),mu*.8);
      float r=h1(c+vs.z*3.7+vb*.37);float lit=step(r,sty==2?.42:.3);glow=mix(vec3(1.,.66,.3),vec3(.85,.9,1.),step(.22,r)*.6)*mix(sty==2?.24:.3,lit,fade)*m*uNight*(.5+r*1.3);
      diffuseColor.rgb=mix(wall,gl,m);}
    else diffuseColor.rgb*=.82+.3*n;
    if(vs.w>.5)diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.62,.035,.07),uTint*(vs.x>.5?.72:.3)),glow+=vec3(.25,.01,.02)*uTint*uNight*.5;
    if(abs(vb-uSel)<.5){diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.,.62,.05),.5);glow+=vec3(.12,.07,.0);}`);
  const bt = [], io = N * 20;
  for (const [vo, vn, ix, n] of meta.tiles) {
    const p = new Float32Array(vn * 3), uv = new Float32Array(vn * 2), c = new Uint8Array(vn * 3), s = new Uint8Array(vn * 4), id = new Float32Array(vn);
    for (let i = 0; i < vn; i++) { const o = (vo + i) * 20; p[i * 3] = dv.getUint16(o, 1) / 20; p[i * 3 + 1] = dv.getUint16(o + 4, 1) / 100 - 10; p[i * 3 + 2] = -dv.getUint16(o + 2, 1) / 20; const d = id[i] = dv.getUint16(o + 6, 1);
      uv[i * 2] = dv.getUint16(o + 8, 1) / 128; uv[i * 2 + 1] = dv.getUint16(o + 10, 1) / 128; for (let k = 0; k < 3; k++) { c[i * 3 + k] = 255 * Math.pow(u8[o + 12 + k] / 255, 2.2); s[i * 4 + k] = u8[o + 16 + k]; } s[i * 4 + 3] = kset.has(d) ? 1 : 0; }
    const x = new Uint32Array(bb.slice(io + ix * 4, io + (ix + n) * 4));
    for (let t = 0; t < n; t += 3) { const a = x[t], b = x[t + 1], e = x[t + 2]; if (s[a * 4] && (p[b * 3 + 2] - p[a * 3 + 2]) * (p[e * 3] - p[a * 3]) - (p[b * 3] - p[a * 3]) * (p[e * 3 + 2] - p[a * 3 + 2]) < 0) { x[t + 1] = e; x[t + 2] = b; } }
    const g = new THREE.BufferGeometry(), A = (k, a, z, nm) => g.setAttribute(k, new THREE.BufferAttribute(a, z, nm)); A('position', p, 3); A('auv', uv, 2); A('color', c, 3, true); A('st', s, 4); A('bid', id, 1); g.setIndex(new THREE.BufferAttribute(x, 1)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, bm); m.castShadow = m.receiveShadow = true; scene.add(m); bt.push(m);
  }

  // bridges, viaducts, embankment
  { const [vn, n] = meta.deck, d = new DataView(db), p = new Float32Array(vn * 3), c = new Float32Array(vn * 3), K = [[.2, .2, .21], [.3, .29, .27], [.52, .5, .46], [.42, .4, .36], [.44, .42, .38]], R = [[.22, .2, .18], [.2, .18, .16], [.3, .18, .13], [.33, .21, .16]];
    for (let i = 0; i < vn; i++) { const o = i * 8; p[i * 3] = d.getUint16(o, 1) / 20; p[i * 3 + 1] = d.getUint16(o + 4, 1) / 100 - 10; p[i * 3 + 2] = -d.getUint16(o + 2, 1) / 20; const k = d.getUint8(o + 6); c.set(d.getUint8(o + 7) && R[k] || K[k], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setIndex(new THREE.BufferAttribute(new Uint32Array(db.slice(vn * 8)), 1));
    const m = new THREE.Mesh(g, patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true }), '', '', '', 'diffuseColor.rgb*=.85+.3*ns(wp.xz*.6+wp.y);')); m.castShadow = m.receiveShadow = true; scene.add(m); }

  // London Eye, modelled by hand at its real size and place
  { const g = new THREE.Group(), white = new THREE.MeshLambertMaterial({ color: 0xe9ecef }), glass = new THREE.MeshLambertMaterial({ color: 0x9fb8c8, emissive: 0xff3050, emissiveIntensity: 0 }); g.userData.glass = glass;
    for (const [r, z] of [[59, -2], [59, 2], [56, 0]]) { const t = new THREE.Mesh(new THREE.TorusGeometry(r, .45, 6, 96), white); t.position.z = z; g.add(t); }
    const sp = []; for (let i = 0; i < 64; i++) { const a = i / 64 * 6.2832, z = i % 2 ? 4 : -4; sp.push(0, 0, z, Math.cos(a) * 58, Math.sin(a) * 58, 0); }
    g.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)), new THREE.LineBasicMaterial({ color: 0xdfe4e8, transparent: true, opacity: .6 })));
    const cap = new THREE.SphereGeometry(2, 10, 8); cap.scale(1, 1, 2); for (let i = 0; i < 32; i++) { const a = i / 32 * 6.2832, m = new THREE.Mesh(cap, glass); m.position.set(Math.cos(a) * 62, Math.sin(a) * 62, 0); g.add(m); }
    const beam = (a, b, r) => { const d = b.clone().sub(a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 10), white); m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.normalize()); g.add(m); };
    beam(new V3(0, 0, -6), new V3(0, 0, 12), 1.6); beam(new V3(0, 0, 11), new V3(-20, -66, 30), 1.4); beam(new V3(0, 0, 11), new V3(20, -66, 30), 1.4);
    g.position.set(EYE[0], 70, -EYE[1]); g.rotation.y = EYE[2]; g.traverse(o => { o.castShadow = o.isMesh; }); scene.add(g); scene.userData.eye = g; }

  // trees
  const tree = []; { const a = new Uint16Array(trb), bins = new Map(); for (let i = 0; i < a.length; i += 4) { const x = a[i] / 20, y = a[i + 1] / 20, k = (x / 200 | 0) + ',' + (y / 200 | 0); if (!bins.has(k)) bins.set(k, []); bins.get(k).push([x, a[i + 2] / 100 - 10, -y, a[i + 3] / 100]); }
    const lump = (d, bits) => { const g = new THREE.IcosahedronGeometry(1, d), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = new V3().fromBufferAttribute(p, i), s = 1 + bits * (Math.sin(v.x * 7 + 1) * Math.sin(v.y * 6) * Math.sin(v.z * 8 + 2)); p.setXYZ(i, v.x * s, v.y * s, v.z * s); } g.setAttribute('normal', new THREE.BufferAttribute(new THREE.IcosahedronGeometry(1, d).attributes.position.array.slice(), 3)); return g; };
    const top = lump(4, .35), hi = lump(2, .35), lo = lump(0, 0), tk = new THREE.CylinderGeometry(.5, .8, 1, 5); tk.translate(0, .5, 0);
    const leaf = patch(new THREE.MeshLambertMaterial(), '', '#ifdef USE_INSTANCING\nwp=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;\n#endif\n', '', 'float l=(ns(wp.xy*2.3)+ns(wp.zy*2.3+7.)+ns(wp.xz*2.3+3.))/3.;l=clamp((l-.5)*2.+.5,0.,1.);float l2=(ns(wp.xy*9.)+ns(wp.zy*9.+5.)+ns(wp.xz*9.+9.))/3.;l2=clamp((l2-.5)*2.4+.5,0.,1.);if(l2*.6+l*.6<.5-.75*abs(dot(normalize(vNormal),normalize(vViewPosition))))discard;diffuseColor.rgb*=(.25+.95*l)*(.75+.5*l2);'), bark = new THREE.MeshLambertMaterial({ color: 0x4a3f33 });
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), C = new THREE.Color(), Y = new V3(0, 1, 0);
    for (const L of bins.values()) { const n = L.length, a = new THREE.InstancedMesh(hi, leaf, n), b = new THREE.InstancedMesh(lo, leaf, n), z3 = new THREE.InstancedMesh(top, leaf, n), t = new THREE.InstancedMesh(tk, bark, n); let cx = 0, cz = 0;
      L.forEach(([x, y, z, h], i) => { const r = Math.min(h * .3, 5.5) * (.85 + (i * 37 % 10) / 33), ch = h * .36; cx += x / n; cz += z / n; Q.setFromAxisAngle(Y, i * 2.4); M.compose(new V3(x, y + h - ch, z), Q, new V3(r, ch, r)); for (const m of [a, b, z3]) m.setMatrixAt(i, M);
        C.setHSL(.235 + (i * 53 % 17) / 340, .4, .125 + (i * 31 % 13) / 260); for (const m of [a, b, z3]) m.setColorAt(i, C); M.compose(new V3(x, y - .3, z), Q, new V3(h * .025, h * .45, h * .025)); t.setMatrixAt(i, M); });
      for (const m of [a, b, z3, t]) { m.castShadow = m !== t; m.receiveShadow = m === b; m.computeBoundingSphere(); scene.add(m); } tree.push({ a, b, z3, t, cx, cz }); } }

  const inside = makeInside({ scene, U }); let raining = false;
  // light for a given hour (London, late September sun path)
  const sunDir = new V3(), mixC = (o, a, b, t) => o.setRGB(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t); let dirty = true;
  function setHour(h) { const t = (h - 13) * Math.PI / 12, la = .899, de = .12, el = Math.asin(Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(t)), az = Math.atan2(-Math.sin(t), Math.tan(de) * Math.cos(la) - Math.sin(la) * Math.cos(t));
    sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); const day = THREE.MathUtils.smoothstep(el, -.12, .22), low = 1 - THREE.MathUtils.smoothstep(el, .05, .45), nt = 1 - THREE.MathUtils.smoothstep(el, -.12, .06);
    U.uNight.value = nt; U.uSun.value.copy(sunDir); mixC(U.uSunC.value, [1, .95, .86], [1, .52, .22], low); mixC(U.uSky.value, [.012, .02, .055], [.16, .34, .68], day); mixC(U.uHor.value, [.035, .045, .085], [.62, .74, .86], day); U.uHor.value.lerp(new THREE.Color(.95, .5, .28), low * day * (1 - nt) * .45);
    scene.fog.color.copy(U.uHor.value); beyond.material.color.copy(U.uHor.value).multiplyScalar(.93); sun.color.copy(U.uSunC.value); sun.intensity = 3.6 * THREE.MathUtils.smoothstep(el, 0, .2); if (nt > .6) { sunDir.set(-.4, .75, .5).normalize(); sun.color.setRGB(.5, .62, 1); sun.intensity = .35; }
    if (raining) { sun.intensity *= .22; U.uSky.value.lerp(new THREE.Color(.42, .46, .5), .8 * day); U.uHor.value.lerp(new THREE.Color(.55, .58, .61), .8 * day); scene.fog.color.copy(U.uHor.value); beyond.material.color.copy(U.uHor.value).multiplyScalar(.93); } scene.fog.density = raining ? .0006 : .00022;
    hemi.color.copy(U.uSky.value).lerp(new THREE.Color(1, 1, 1), .45 * day + .08); hemi.groundColor.setRGB(.34, .31, .28).multiplyScalar(.15 + .85 * day); hemi.intensity = .5 + 1.5 * day; scene.userData.eye.userData.glass.emissiveIntensity = nt * 1.6;
    renderer.toneMappingExposure = 1 + nt * .5; $('clock').textContent = String(h | 0).padStart(2, '0') + ':' + String((h % 1) * 60 | 0).padStart(2, '0'); dirty = true; }

  // heights and collisions
  const wk = new Uint16Array(wb), ww = W / 2.5, hAt = (x, n) => { const a = Math.min(Math.max(x / 2.5, 0), ww - 1.01), b = Math.min(Math.max(n / 2.5, 0), H / 2.5 - 1.01), i = a | 0, j = b | 0, f = a - i, g = b - j, k = j * ww + i; return ((wk[k] * (1 - f) + wk[k + 1] * f) * (1 - g) + (wk[k + ww] * (1 - f) + wk[k + ww + 1] * f) * g) / 100 - 10; };
  const pixels = (im, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
  const sd = pixels(si, W, H), gd = pixels(gi, W / 2, H / 2), router = makeRouter(ri, hAt), solid = (x, n) => x < 5 || n < 5 || x > W - 5 || n > H - 5 || sd[((n | 0) * W + (x | 0)) * 4] > 127, wet = (x, n) => gd[((n / 2 | 0) * (W / 2) + (x / 2 | 0)) * 4 + 2] > 127 && !router.canWalk(x, n), blocked = (x, n) => solid(x, n) || wet(x, n);
  const index = await inside.init(), trains = nearby.filter(p => p[1] === 'train' && p[2] !== 'Station entrance'), signs = makeSigns({ scene, hAt, solid, router, streets, index, facts, about: ABOUT, campus: CAMPUS, trains });
  const factOf = new Map(); for (const f of facts) for (const o of f.o || []) if (!factOf.has(o)) factOf.set(o, f);

  // state
  const ctl = new MapControls(cam, $('view')); Object.assign(ctl, { enableDamping: true, dampingFactor: .08, maxPolarAngle: 1.5, minDistance: 15, maxDistance: 3200, zoomToCursor: true });
  let mode = 'fly', yaw = 0, pitch = 0, fly = null, touring = 0, wantMode = 'walk', dest = null, route = null, auto = false, act = null, busy = false; const keys = new Set(), eye = new V3(), car = { x: 0, n: 0, h: 0, v: 0, look: 0, t: 0 }, cab = makeCab(), bike = makeBike(); for (const v of [cab, bike]) { v.g.visible = false; scene.add(v.g); }
  const ride = () => mode === 'cab' ? cab : mode === 'cycle' ? bike : null, here = () => mode === 'fly' ? [ctl.target.x, -ctl.target.z] : ride() ? [car.x, car.n] : [eye.x, -eye.z];
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
  const pose = ([, , x, n, d, hd, tl]) => { const a = hd * Math.PI / 180, b = tl * Math.PI / 180, t = new V3(x, hAt(x, n) + 12, -n); return { t, p: t.clone().add(new V3(-Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)).multiplyScalar(d)) }; };
  function go(to, ms = 2600) { setMode('fly'); if (calm || !ms) { cam.position.copy(to.p); ctl.target.copy(to.t); fly = null; return; } const d = cam.position.distanceTo(to.p); fly = { p0: cam.position.clone(), t0: ctl.target.clone(), ...to, s: performance.now(), ms: ms + Math.min(d, 2500) * .8, arc: Math.min(d * .22, 350) }; }
  const spot = (x, n) => { if (!blocked(x, n)) return [x, n]; for (let r = 1.5; r < 120; r += 1.5) for (let a = 0; a < 24; a++) { const X = x + Math.cos(a * .2618) * r, M = n + Math.sin(a * .2618) * r; if (!blocked(X, M) && !blocked(X + 1.5, M) && !blocked(X - 1.5, M) && !blocked(X, M + 1.5) && !blocked(X, M - 1.5)) return [X, M]; } return [x, n]; };

  function setMode(m, x, n) {
    const was = mode; if (m === was && x === undefined) return; if (inside.on && m !== 'walk') leave(); if (x === undefined) [x, n] = here();
    fly = null; auto = false; if (was === 'fly' && m !== 'fly') { const d = ctl.target.clone().sub(cam.position); yaw = Math.atan2(-d.x, -d.z); } else if (was === 'cab' || was === 'cycle') yaw = car.h;
    mode = m; if (m !== 'fly') wantMode = m; cab.g.visible = m === 'cab'; bike.g.visible = m === 'cycle';
    if (m === 'walk') { if (was === 'cab') { x += Math.cos(car.h) * 2; n += Math.sin(car.h) * 2; } if (!inside.on) [x, n] = spot(x, n); eye.set(x, (inside.on ? inside.z : hAt(x, n)) + 1.7, -n); pitch = .03; }
    else if (m === 'fly') { if (was !== 'fly') { ctl.target.set(x, hAt(x, n) + 2, -n); cam.position.copy(ctl.target).add(new V3(Math.sin(yaw) * 90, 70, Math.cos(yaw) * 90)); } }
    else { const p = router.snapRoad(x, n) || [x, n]; Object.assign(car, { x: p[0], n: p[1], h: yaw, v: 0, look: 0 }); let best = 0; for (let k = 0; k < 16; k++) { const a = yaw + k * Math.PI / 8; let d = 0; while (d < 60 && router.isRoad(p[0] - Math.sin(a) * d, p[1] + Math.cos(a) * d)) d += 2.5; if (d > best + 4) { best = d; car.h = a; } } }
    cam.near = m === 'fly' ? 1 : .1; cam.fov = m === 'fly' ? 50 : m === 'walk' ? 68 : 58; cam.updateProjectionMatrix(); ctl.enabled = m === 'fly'; $('pad').hidden = m === 'fly'; $('speed').hidden = !ride(); for (const b of $('modes').children) { b.classList.toggle('on', b.dataset.m === m); b.setAttribute('aria-pressed', b.dataset.m === m); } hint(); dirty = true; if (dest && was !== m && m !== 'fly') plan();
  }
  const hint = () => { $('hint').textContent = { fly: 'Drag to move, right-drag to turn, scroll to zoom, double-click to walk', walk: 'WASD or arrows to walk, Shift to run, drag to look, E to use doors and lifts', cycle: 'W to pedal, S to brake, A and D to steer, drag to look around', cab: 'W to drive, S to brake or reverse, A and D to steer, drag to look around' }[mode]; };

  // going in and out of buildings
  async function enter(o, floor = 0, x, n) { if (busy || !index[o]) return; busy = true; try { const e = index[o].exits[0]; if (mode !== 'walk') setMode('walk'); await inside.open(o, floor); if (x === undefined) { const q = inside.f.exits[0] || inside.f.cores[0] || e; [x, n] = q; } const p = inside.near(x, n); eye.set(p[0], inside.z + 1.7, -p[1]); pitch = 0; yaw = inside.facing(p[0], p[1]); select(null); arrived(); } catch (er) { console.error(er); flash('This interior could not be loaded'); } finally { busy = false; } }
  function leave(ex) { if (!inside.on) return; const q = ex || index[inside.osm].exits[0]; inside.close(); $('floors').hidden = true; if (q) { const a = Math.atan2(-(q[2] - q[0]), q[3] - q[1]), [x, n] = spot(q[2], q[3]); eye.set(x, hAt(x, n) + 1.7, -n); yaw = a; } arrived(); }
  function arrived() { U.uSel.value = -1; $('room').hidden = !inside.on; lastRoom = null; dirty = true; if (dest) plan(); }
  function floorTo(i) { const [x, n] = here(), c = inside.f.cores.reduce((a, b) => Math.hypot(a[0] - x, a[1] - n) < Math.hypot(b[0] - x, b[1] - n) ? a : b); inside.setFloor(i); const k = inside.f.cores.reduce((a, b) => Math.hypot(a[0] - c[0], a[1] - c[1]) < Math.hypot(b[0] - c[0], b[1] - c[1]) ? a : b), p = inside.near(k[0], k[1]); eye.set(p[0], inside.z + 1.7, -p[1]); yaw = inside.facing(p[0], p[1]); $('floors').hidden = true; arrived(); }
  function lift() { const u = $('fl'); u.textContent = ''; inside.data.floors.map((f, i) => [f, i]).reverse().forEach(([f, i]) => { const b = document.createElement('button'); b.textContent = f.n; if (i === inside.floor) b.className = 'on'; b.onclick = () => floorTo(i); u.append(b); }); $('floors').hidden = false; u.querySelector('button').focus(); }
  function actions() { act = null; if (mode !== 'fly') { const [x, n] = here(), d = (a, b) => Math.hypot(a - x, b - n); if (inside.on) { const f = inside.f; for (const e of f.exits) if (d(e[0], e[1]) < 2) act = ['Go outside', () => leave(e)]; for (const l of f.links) if (d(l[0], l[1]) < 2) act = ['Go through to ' + index[l[2]].n, async () => { const from = inside.osm; await enter(l[2], l[3]); const b = inside.f.links.find(q => q[2] === from); if (b) { const p = inside.near(b[0], b[1]); eye.set(p[0], inside.z + 1.7, -p[1]); yaw = inside.facing(p[0], p[1]); arrived(); } }]; if (!act) for (const c of f.cores) if (d(c[0], c[1]) < 1.9) act = [c[2] === 'lift' ? 'Use the lift' : 'Take the stairs', lift]; if (!act || act[1] !== lift) $('floors').hidden = true; }
      else { let bd = ride() ? 14 : 5; for (const [o, b] of Object.entries(index)) for (const e of b.exits) { const q = d(e[2], e[3]); if (q < bd) { bd = q; act = [(ride() ? 'Park and go into ' : 'Go into ') + b.n, () => enter(+o)]; } } if (!act && mode === 'walk') for (const b of signs.boards) if (b.f && d(b.x, b.y) < 2.6) act = ['Read about ' + b.f.t, () => showFact(b.f)]; } }
    const b = $('act'); b.hidden = !act; if (act) b.textContent = act[0] + (matchMedia('(pointer:fine)').matches ? '  (E)' : ''); }
  let lastRoom = null; function roomInfo() { const [x, n] = here(), c = inside.room(x, n) || { n: '', t: 'corridor' }; if (c === lastRoom) return; lastRoom = c; const R = ROOMS.find(r => r[0].test(c.n)); $('rn').textContent = c.n && c.n !== 'Room' ? c.n : c.t === 'corridor' ? 'Corridor' : 'Room'; $('rw').textContent = R ? R[1] : c.t === 'corridor' ? '' : KIND[c.t] || ''; const s = $('rs'); s.textContent = `${inside.name}, floor ${inside.f.n}. ` + (inside.data.plan ? "Layout from King's published floor plans. " : 'Illustrative layout, not the real room plan. '); if (R && R[2]) s.append(link(R[2])); }

  // directions
  const nearestExit = (o, x, n) => index[o].exits.reduce((a, b) => Math.hypot(a[2] - x, a[3] - n) < Math.hypot(b[2] - x, b[3] - n) ? a : b);
  function dropRoute() { if (route) { scene.remove(route.mesh); route.mesh.geometry.dispose(); route.mesh.material.dispose(); } route = null; }
  function directions(d) { dest = d; auto = false; if (mode === 'fly') { const [x, n] = d.from || [ctl.target.x, -ctl.target.z]; setMode(wantMode, x, n); } else plan(); }
  function plan() { dropRoute(); if (!dest || mode === 'fly') return nav(); const [x, n] = here(); let p = null, next = '', len = 0;
    if (inside.on) { const f = inside.f; let t; if (dest.o === inside.osm && dest.floor !== undefined) { if (dest.floor === inside.floor) { t = [dest.x, dest.y]; next = 'to the room'; } else { t = f.cores.reduce((a, b) => Math.hypot(a[0] - x, a[1] - n) < Math.hypot(b[0] - x, b[1] - n) ? a : b); next = `to the ${t[2] === 'lift' ? 'lifts' : 'stairs'}, then floor ${inside.data.floors[dest.floor].n}`; } } else if (dest.o === inside.osm) { done(); return; } else if (f.links.some(l => l[2] === dest.o)) { t = f.links.find(l => l[2] === dest.o); next = 'to the link into ' + index[dest.o].n; } else if (f.exits.length) { t = f.exits[0]; next = 'to the way out'; } else { const g = inside.data.floors.findIndex(q => q.exits.length); t = f.cores.reduce((a, b) => Math.hypot(a[0] - x, a[1] - n) < Math.hypot(b[0] - x, b[1] - n) ? a : b); next = `to the ${t[2] === 'lift' ? 'lifts' : 'stairs'}, then floor ${inside.data.floors[g].n}`; }
      p = inside.path(x, n, t[0], t[1]); if (p) for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); }
    else { let t = [dest.x, dest.y]; if (dest.o && index[dest.o]?.exits.length) { const e = nearestExit(dest.o, x, n); t = [e[2], e[3]]; } const r = router.find(mode, x, n, t[0], t[1]); if (r) { p = r.p; len = r.len; } }
    if (!p || p.length < 2) { route = null; nav(p ? '' : 'No route found from here'); return; } const z = inside.on ? () => inside.z + .03 : (a, b) => hAt(a, b) + .18, mesh = ribbon(p, z, inside.on ? .22 : mode === 'walk' ? .8 : 1.6, 0xffb81c); scene.add(mesh); route = { p, len, mesh, i: 0, next, mode, inn: inside.on }; nav(); }
  function done() { dropRoute(); auto = false; const n = dest?.n; dest = null; nav(); if (n) flash('You have arrived at ' + n); }
  function nav(msg) { $('nav').hidden = !dest; if (!dest) return; $('nt').textContent = dest.n; if (!route) { $('nd').textContent = msg || 'Choose walk, cycle or cab'; $('ngo').hidden = true; return; } $('ngo').hidden = false; const [x, n] = here(), q = route.p; let bd = 1e9, bi = route.i; for (let i = route.i; i < Math.min(q.length, route.i + 40); i++) { const d = Math.hypot(q[i][0] - x, q[i][1] - n); if (d < bd) { bd = d; bi = i; } } route.i = bi; let left = bd; for (let i = bi; i < q.length - 1; i++) left += Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]);
    if (bd > (ride() ? 45 : 30) && !route.inn) { plan(); return; } const end = Math.hypot(q[q.length - 1][0] - x, q[q.length - 1][1] - n);
    if (end < (route.inn ? 1.4 : ride() ? 9 : 4)) { if (!route.inn && (dest.floor !== undefined) && dest.o) { auto = false; $('nd').textContent = `Go inside, then floor ${index[dest.o].fl?.[dest.floor] ?? dest.fl}`; return; } if (route.inn && !(dest.o === inside.osm && dest.floor === inside.floor)) { auto = false; $('nd').textContent = 'You are at the right place: ' + route.next.replace(/^to /, ''); return; } done(); return; }
    let turn = '', run = 0; if (!route.inn) for (let i = Math.max(bi, 1); i < q.length - 4 && run < 160; i++) { const a = Math.atan2(q[i][1] - q[i - 1][1], q[i][0] - q[i - 1][0]), j = Math.min(i + 4, q.length - 1), b = Math.atan2(q[j][1] - q[j - 1][1], q[j][0] - q[j - 1][0]); let t = b - a; t = Math.atan2(Math.sin(t), Math.cos(t)); if (Math.abs(t) > .7) { turn = `${t > 0 ? 'Left' : 'Right'} in ${Math.max(5, Math.round(run / 5) * 5)} m. `; break; } run += Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]); }
    $('nd').textContent = turn + (left > 950 ? (left / 1000).toFixed(1) + ' km' : Math.round(left / 5) * 5 + ' m') + (route.next ? ' ' + route.next : `, about ${Math.max(1, Math.round(left / 1000 / SPEED[mode] * 60))} min`); $('ngo').textContent = auto ? 'Stop' : mode === 'walk' ? 'Walk me there' : mode === 'cycle' ? 'Ride me there' : 'Drive me there'; }
  let ft = 0; function flash(t) { $('hint').textContent = t; $('hint').style.fontSize = '18px'; clearTimeout(ft); ft = setTimeout(() => { $('hint').style.fontSize = ''; hint(); }, 4500); }

  // information cards
  const link = ([t, u]) => { const a = document.createElement('a'); a.href = u; a.textContent = t; return a; }, sect = (h, t) => { if (!t) return; const a = document.createElement('h3'), b = document.createElement('p'); a.textContent = h; b.textContent = t; $('ci').append(a, b); };
  let sel = null; function card(title, sub) { $('card').hidden = false; $('room').hidden = true; $('cn').textContent = title; $('ca').textContent = sub || ''; $('ci').textContent = ''; $('ch').textContent = ''; $('cs').textContent = ''; $('ce').hidden = true; }
  const srcs = L => { if (!L.length) return; $('cs').append('Sources: '); L.forEach((s, i) => { if (i) $('cs').append(', '); $('cs').append(link(s)); }); };
  function select(p) { sel = null; U.uSel.value = p ? p.i : -1; if (!p) { $('card').hidden = true; $('room').hidden = !inside.on; return; } card(p.n || p.a || 'Building', p.n ? p.a : ''); const a = ABOUT[p.o], f = factOf.get(p.o), S = []; if (a) { sect('What it is for', a.use); sect('Named after', a.name); sect('History', a.past); S.push(...a.src); } else if (f) { sect('About', f.d); S.push(['Wikipedia', f.u]); } if (f?.m?.architect && !a) sect('Architect', f.m.architect.replace(/;/g, ', ')); S.push(['OpenStreetMap', `https://www.openstreetmap.org/${[1179432, 13535999, 23096607].includes(p.o) ? 'relation' : 'way'}/${p.o}`]);
    $('ch').textContent = `About ${Math.round(p.h)} m tall` + (p.l ? `, ${p.l} storeys` : '') + (p.k ? ". King's College London." : '.') + (index[p.o] ? index[p.o].plan ? ' The inside follows published floor plans.' : ' The inside is an illustrative layout.' : ''); srcs(S); $('ce').hidden = !index[p.o]; sel = { n: p.n || p.a || 'Building', x: p.x, y: p.y, o: index[p.o] ? p.o : 0 }; }
  function showFact(f) { U.uSel.value = -1; card(f.t, ''); sect('About', f.d); if (f.m?.architect) sect('Architect', f.m.architect.replace(/;/g, ', ')); srcs([['Wikipedia', f.u]]); sel = { n: f.t, x: f.px ?? f.x, y: f.py ?? f.y }; }
  function showPlace(p) { U.uSel.value = -1; card(p[0], p[2]); if (p[5]) sect('Opening hours', p[5].replace(/;\s*/g, ', ')); srcs([['OpenStreetMap', 'https://www.openstreetmap.org/#map=19']]); $('cs').textContent = 'Source: OpenStreetMap. Check hours before you go.'; sel = { n: p[0], x: p[3], y: p[4] }; }
  $('close').onclick = () => select(null); $('ce').onclick = () => enter(sel.o); $('cw').onclick = () => { const p = sel; if (inside.on) leave(); const e = p.o && nearestExit(p.o, p.x, p.y); setMode('walk', e ? e[2] : p.x, e ? e[3] : p.y); yaw = e ? Math.atan2(-(e[0] - e[2]), e[1] - e[3]) : Math.atan2(eye.x - p.x, eye.z + p.y); select(null); };
  $('cd').onclick = () => { const d = { ...sel }; select(null); if (mode === 'fly') { const s = index[139515782].exits[0], far = Math.hypot(s[2] - d.x, s[3] - d.y) > 60; d.from = far ? [s[2], s[3]] : [index[174793675].exits[0][2], index[174793675].exits[0][3]]; } directions(d); };
  $('nx').onclick = () => { dest = null; auto = false; dropRoute(); nav(); }; $('ngo').onclick = () => { auto = !auto; if (auto) plan(); nav(); };

  // picking and input
  const ray = new THREE.Raycaster(), hitAt = e => { const r = $('view').getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), cam); return ray.intersectObjects([...bt, ground], false)[0]; };
  const view = $('view'); let dn = null;
  view.addEventListener('pointerdown', e => { dn = [e.clientX, e.clientY, e.clientX, e.clientY]; fly = null; touring = 0; $('tour').classList.remove('on'); view.focus(); if (mode !== 'fly') view.setPointerCapture(e.pointerId); });
  view.addEventListener('pointermove', e => { if (mode !== 'fly' && dn) { const dx = (e.clientX - dn[0]) * .004; if (ride()) car.look += dx; else yaw += dx; pitch = Math.max(-1.2, Math.min(1.35, pitch + (e.clientY - dn[1]) * .004)); dn[0] = e.clientX; dn[1] = e.clientY; } });
  view.addEventListener('pointerup', e => { if (dn && !inside.on && Math.hypot(e.clientX - dn[2], e.clientY - dn[3]) < 5) { const h = hitAt(e); select(h && h.object !== ground ? byId.get(h.object.geometry.attributes.bid.getX(h.face.a)) || null : null); } dn = null; });
  view.addEventListener('dblclick', e => { if (inside.on || mode !== 'fly') return; const h = hitAt(e); if (h) { setMode('walk', h.point.x, -h.point.z); select(null); } });
  const typing = e => e.target.id === 'search' || e.target.type === 'range';
  addEventListener('keydown', e => { if (document.body.classList.contains('clean')) { document.body.classList.remove('clean'); if (e.code === 'KeyH') return; } if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return; if (e.code === 'Escape') { if (!$('floors').hidden) $('floors').hidden = true; else if (!$('card').hidden) select(null); else setMode('fly'); return; } if (e.code === 'KeyE' && act && !e.repeat) { act[1](); return; } if (e.code === 'KeyH') { document.body.classList.add('clean'); return; } if (/^Digit[1-4]$/.test(e.code)) { setMode(['fly', 'walk', 'cycle', 'cab'][e.code[5] - 1]); return; } if (/^(Key[WASD]|Arrow|Shift)/.test(e.code)) { keys.add(e.code); if (!e.code.startsWith('Shift')) { auto = false; if (mode === 'fly') setMode('walk'); } if (e.code.startsWith('Arrow')) e.preventDefault(); } });
  addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
  for (const b of $('pad').children) { b.onpointerdown = () => { keys.add(b.dataset.k); auto = false; }; b.onpointerup = b.onpointerleave = b.onpointercancel = () => keys.delete(b.dataset.k); }

  // interface
  $('act').onclick = () => act && act[1](); for (const b of $('modes').children) b.onclick = () => { setMode(b.dataset.m); view.focus(); };
  $('tint').onclick = () => { U.uTint.value = 1 - U.uTint.value; $('tint').setAttribute('aria-pressed', !!U.uTint.value); }; $('hour').oninput = e => setHour(+e.target.value); $('photo').onclick = () => { document.body.classList.add('clean'); }; addEventListener('pointerdown', e => { if (document.body.classList.contains('clean') && e.pointerType === 'touch' && e.isPrimary === false) document.body.classList.remove('clean'); });
  for (const p of PLACES) { const b = document.createElement('button'); b.textContent = p[0]; b.onclick = () => { touring = 0; $('tour').classList.remove('on'); select(null); history.replaceState(null, '', '#' + p[1]); go(pose(p)); }; $('places').append(b); }
  $('tour').onclick = () => { touring = touring ? 0 : 1; $('tour').classList.toggle('on', !!touring); if (touring) go(pose(PLACES[0])); };
  const named = places.filter(p => p.n), low = s => s.toLowerCase().replace(/[’']/g, ''), rooms = Object.entries(index).flatMap(([o, b]) => b.rooms.map(r => ({ n: r[0], sub: b.n, o: +o, floor: r[1], x: r[2], y: r[3], fl: b.fl?.[r[1]] })));
  const goP = p => { if (mode === 'fly') go(pose([0, 0, p.x, p.y, 120 + p.h * 2.2, 340, 30])); select(p); };
  $('search').oninput = e => { const q = low(e.target.value.trim()), u = $('hits'); u.textContent = ''; u.hidden = !q; if (!q) return; const sc = s => { const l = low(s); return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : 9; };
    const L = [...named.map(p => ({ t: p.n, s: p.k ? "King's" : '', k: sc(p.n) - (p.k ? .5 : 0), f: () => goP(p) })), ...rooms.map(r => ({ t: r.n, s: r.sub, k: sc(r.n), f: () => { select(null); card(r.n, `${r.sub}, floor ${r.fl}`); const R = ROOMS.find(a => a[0].test(r.n)); if (R) sect('What it is for', R[1]); srcs(R?.[2] ? [R[2]] : []); sel = { n: r.n, x: r.x, y: r.y, o: r.o, floor: r.floor, fl: r.fl }; $('ce').hidden = false; $('ce').onclick = () => { $('ce').onclick = () => enter(sel.o); enter(r.o, r.floor, r.x, r.y); }; } })), ...nearby.map(p => ({ t: p[0], s: p[2], k: sc(p[0]) + .6, f: () => showPlace(p) }))].filter(a => a.k < 4).sort((a, b) => a.k - b.k || a.t.length - b.t.length).slice(0, 14);
    if (!L.length) u.textContent = 'Nothing by that name'; for (const p of L) { const b = document.createElement('button'), l = document.createElement('li'), m = document.createElement('small'); b.textContent = p.t + ' '; m.textContent = p.s; b.append(m); b.onclick = () => { u.hidden = true; e.target.value = ''; $('ce').onclick = () => enter(sel.o); p.f(); }; l.append(b); u.append(l); } };
  $('search').onkeydown = e => { if (e.key === 'Enter') $('hits').querySelector('button')?.click(); if (e.key === 'Escape') $('hits').hidden = true; };
  const kinds = new Set(); for (const b of $('near').children) { b.setAttribute('aria-pressed', false); b.onclick = () => { const k = b.dataset.p; kinds.has(k) ? kinds.delete(k) : kinds.add(k); b.setAttribute('aria-pressed', kinds.has(k)); refreshPois(1); }; }

  // floating labels
  const seen = new Set(), labs = named.filter(p => (p.k || MARKS.includes(p.n.replace('’', "'"))) && !seen.has(p.n) && seen.add(p.n)).map(p => { const b = document.createElement('b'); b.textContent = p.n; if (!p.k) b.className = 'o'; $('labels').append(b); return { p, b, v: new V3(p.x, p.z + p.h + 7, -p.y), w: b.offsetWidth }; });
  let pois = [], pc = [-1e9, 0]; function refreshPois(force) { const [x, n] = here(); if (!force && Math.hypot(x - pc[0], n - pc[1]) < 25) return; pc = [x, n]; const want = kinds.size ? nearby.filter(p => kinds.has(p[1])).map(p => [p, Math.hypot(p[3] - x, p[4] - n)]).filter(p => p[1] < 450).sort((a, b) => a[1] - b[1]).slice(0, 26).map(p => p[0]) : []; pois = pois.filter(l => want.includes(l.q) || (l.b.remove(), 0)); for (const q of want) if (!pois.some(l => l.q === q)) { const b = document.createElement('b'); b.className = 'p'; b.textContent = q[0]; b.onclick = () => showPlace(q); $('labels').append(b); pois.push({ q, b, v: new V3(q[3], hAt(q[3], q[4]) + 4, -q[4]), w: b.offsetWidth }); } }
  const pv = new V3(); function label() { const w = innerWidth, h = innerHeight, used = [], off = inside.on; for (const l of labs) l.d = l.v.distanceTo(cam.position); for (const l of pois) l.d = l.v.distanceTo(cam.position); const all = [...pois.sort((a, b) => a.d - b.d), ...labs.sort((a, b) => a.d - b.d)];
    for (const l of all) { pv.copy(l.v).project(cam); const x = (pv.x + 1) / 2 * w - l.w / 2, y = (1 - pv.y) / 2 * h - 24, ok = !off && pv.z < 1 && l.d < (l.q ? 700 : mode !== 'fly' ? 200 : l.p.k ? 1100 : 2600) && x > 0 && x + l.w < w && y > 70 && y < h - 90 && !(x + l.w > w - 315 && y < 220) && !(x + l.w > w - 215 && y > h - 300) && !used.some(u => Math.abs(u[0] + u[2] / 2 - x - l.w / 2) < (u[2] + l.w) / 2 + 4 && Math.abs(u[1] - y) < 26); l.b.style.display = ok ? '' : 'none'; if (ok) { l.b.style.transform = `translate(${x | 0}px,${y | 0}px)`; used.push([x, y, l.w]); } } }

  // map
  const base = document.createElement('canvas'); { base.width = W / 2; base.height = H / 2; const g = base.getContext('2d'), I = g.createImageData(W / 2, H / 2); for (let j = 0; j < H / 2; j++) for (let i = 0; i < W / 2; i++) { const k = (j * W / 2 + i) * 4, s = sd[(j * 2 * W + i * 2) * 4] > 127, c = s ? [176, 168, 166] : gd[k + 2] > 127 && !router.canWalk(i * 2, j * 2) ? [150, 186, 204] : gd[k] > 127 ? [255, 255, 255] : gd[k + 1] > 127 ? [190, 214, 170] : [233, 229, 224]; I.data.set([...c, 255], k); } g.putImageData(I, 0, 0); g.fillStyle = '#c00d2d'; g.globalAlpha = .55; for (const b of Object.values(index)) for (const e of b.exits) { g.beginPath(); g.arc(e[0] / 2, e[1] / 2, 4, 0, 7); g.fill(); } }
  const mc = $('map').getContext('2d'); function map() { const S = 380, [x, n] = here(), ind = inside.on, M = inside.map, k = ind ? 7 : mode === 'fly' ? Math.max(.12, Math.min(1.1, 260 / cam.position.distanceTo(ctl.target))) : mode === 'walk' ? 1.5 : .95, X = a => S / 2 + (a - x) * k, Y = b => S / 2 - (b - n) * k; mc.fillStyle = ind ? '#6d5f61' : '#dcd7d2'; mc.fillRect(0, 0, S, S); mc.save(); mc.translate(S / 2, S / 2); mc.scale(1, -1);
    if (ind) { mc.drawImage(M.c, (M.x - x) * k, (M.y - n) * k, M.c.width / M.s * k, M.c.height / M.s * k); } else mc.drawImage(base, -x * k, -n * k, W * k, H * k); mc.restore();
    if (route) { mc.strokeStyle = '#e08a00'; mc.lineWidth = 7; mc.lineJoin = 'round'; mc.beginPath(); route.p.forEach((p, i) => mc[i ? 'lineTo' : 'moveTo'](X(p[0]), Y(p[1]))); mc.stroke(); } if (ind) { mc.textAlign = 'center'; mc.font = '600 19px Archivo,sans-serif'; mc.fillStyle = '#3a1219'; for (const [t, a, b] of M.cells) if (Math.hypot(a - x, b - n) < 30 && t.length < 24) mc.fillText(t.replace('Classroom ', '').slice(0, 14), X(a), Y(b) + 6); for (const c of inside.f.cores) { mc.fillStyle = '#1c5a7a'; mc.fillRect(X(c[0]) - 8, Y(c[1]) - 8, 16, 16); } for (const c of inside.f.exits) { mc.fillStyle = '#0f6b3a'; mc.fillRect(X(c[0]) - 9, Y(c[1]) - 9, 18, 18); } } else for (const l of pois) { mc.fillStyle = '#1d2a3a'; mc.beginPath(); mc.arc(X(l.q[3]), Y(l.q[4]), 6, 0, 7); mc.fill(); }
    if (dest) { mc.fillStyle = '#c00d2d'; mc.beginPath(); mc.arc(Math.max(12, Math.min(S - 12, X(dest.x))), Math.max(12, Math.min(S - 12, Y(dest.y))), 10, 0, 7); mc.fill(); } const d = cam.getWorldDirection(pv); mc.save(); mc.translate(S / 2, S / 2); mc.rotate(ride() ? -car.h : Math.atan2(d.x, -d.z)); mc.fillStyle = '#c00d2d'; mc.strokeStyle = '#fff'; mc.lineWidth = 4; mc.beginPath(); mc.moveTo(0, -17); mc.lineTo(12, 13); mc.lineTo(0, 6); mc.lineTo(-12, 13); mc.closePath(); mc.stroke(); mc.fill(); mc.restore(); mc.fillStyle = '#1b1719'; mc.font = '650 24px Archivo,sans-serif'; mc.textAlign = 'center'; mc.fillText('N', S - 22, 32); mc.beginPath(); mc.moveTo(S - 22, 38); mc.lineTo(S - 29, 52); mc.lineTo(S - 15, 52); mc.fill(); }

  // rain
  const RN = 5000, rp = new Float32Array(RN * 6), rs = Array.from({ length: RN }, () => [Math.random() * 50 - 25, Math.random() * 30, Math.random() * 50 - 25]), rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rp, 3)); const rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaebfcc, transparent: true, opacity: .35 })); rain.frustumCulled = false; rain.visible = false; scene.add(rain);
  $('rain').onclick = () => { rain.visible = !rain.visible; $('rain').setAttribute('aria-pressed', rain.visible); raining = rain.visible; setHour(+$('hour').value); };
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }; addEventListener('resize', resize); resize();
  const start = ms => { const p = PLACES.find(p => '#' + p[1] === location.hash) || PLACES[0]; go(pose(p), ms); }; addEventListener('hashchange', () => start());

  const K = (...a) => a.some(k => keys.has(k)) ? 1 : 0, wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
  function aim(look) { const q = route.p, [x, n] = here(); let i = route.i, d = Math.hypot(q[i][0] - x, q[i][1] - n); while (i < q.length - 1 && d < look) { i++; d = Math.hypot(q[i][0] - x, q[i][1] - n); } return Math.atan2(-(q[i][0] - x), q[i][1] - n); }
  function stepWalk(dt) { let f = K('KeyW', 'ArrowUp') - K('KeyS', 'ArrowDown'), s = K('KeyD') - K('KeyA'); const ind = inside.on; let v = (K('ShiftLeft', 'ShiftRight') ? (ind ? 6 : 12) : ind ? 3 : 4.2) * dt; yaw -= (K('ArrowRight') - K('ArrowLeft')) * dt * 1.7;
    if (auto && route) { const a = wrapA(aim(ind ? 1.1 : 4) - yaw); yaw += a * Math.min(1, dt * 5); f = Math.abs(a) < 1 ? 1 : .2; v = (ind ? 3.2 : 7) * dt; }
    if (f || s) { const dx = (-Math.sin(yaw) * f + Math.cos(yaw) * s) * v, dn2 = (Math.cos(yaw) * f + Math.sin(yaw) * s) * v, x = eye.x, n = -eye.z, free = ind ? inside.free : (a, b) => !blocked(a, b) && hAt(a, b) - hAt(x, n) > -.9, stuck = !free(x, n); const r = ind ? 1 : 1.3; if (stuck || free(x + dx * r, n)) eye.x += dx; if (stuck || free(eye.x, n + dn2 * r)) eye.z -= dn2; car.t += v; }
    eye.y += ((ind ? inside.z : hAt(eye.x, -eye.z)) + 1.7 - eye.y) * Math.min(1, dt * 10); cam.position.copy(eye); if (!calm && (f || s)) cam.position.y += Math.sin(car.t * 3.6) * .022; cam.rotation.set(pitch, yaw, 0, 'YXZ'); }
  function stepRide(dt) { const C = mode === 'cab', R = ride(); let th = K('KeyW', 'ArrowUp') - K('KeyS', 'ArrowDown'), st = K('KeyA', 'ArrowLeft') - K('KeyD', 'ArrowRight'); const top = C ? 13.4 : 7; if (auto && route) { const a = wrapA(aim(Math.max(5, Math.abs(car.v) * 1.1)) - car.h); st = Math.max(-1, Math.min(1, a * 2.2)); const want = top * .8 * Math.max(.22, 1 - Math.abs(a) * 1.3); th = car.v < want ? 1 : -.6; }
    const off = !router.isRoad(car.x, car.n), lim = off ? top * .45 : top; car.v += th * (th * car.v < 0 ? 11 : C ? 4.6 : 2.8) * dt; car.v -= car.v * (C ? .12 : .18) * dt + (th ? 0 : Math.sign(car.v) * Math.min(Math.abs(car.v), .9 * dt)); if (car.v > lim) car.v += (lim - car.v) * Math.min(1, dt * 2.5); car.v = Math.max(C ? -4 : -1.2, car.v);
    car.st = (car.st || 0) + (st - (car.st || 0)) * Math.min(1, dt * 7); const turn = car.st * (C ? .62 : .8) * Math.min(1, Math.abs(car.v) / 3) * Math.sign(car.v) / (1 + Math.abs(car.v) * (C ? .05 : .06)); car.h += turn * dt * 1.7;
    const fx = -Math.sin(car.h), fn = Math.cos(car.h), l = C ? 2.6 : 1, d = car.v * dt, sg = Math.sign(car.v) || 1, nx = car.x + fx * d, nn = car.n + fn * d, z0 = hAt(car.x, car.n), bad = (a, b) => blocked(a, b) || Math.abs(hAt(a, b) - z0) > 2.2; if (bad(nx + fx * l * sg, nn + fn * l * sg) && !bad(car.x, car.n)) car.v *= -.15; else { car.x = nx; car.n = nn; }
    const zf = hAt(car.x + fx * l * .55, car.n + fn * l * .55), zb = hAt(car.x - fx * l * .55, car.n - fn * l * .55), g = R.g; g.position.set(car.x, g.userData.y = (g.userData.y ?? z0) + ((zf + zb) / 2 + .06 - (g.userData.y ?? z0)) * Math.min(1, dt * 12), -car.n); if (Math.abs(g.position.y - z0) > 3) g.position.y = g.userData.y = z0; g.rotation.set(Math.atan2(zf - zb, l * 1.1), car.h, C ? car.st * car.v * .003 : car.st * Math.min(.3, Math.abs(car.v) * .05), 'YXZ');
    for (const w of R.wheels) w.rotation.x -= d / R.r; car.p = (car.p || 0) - d * 1.1; R.pedal?.(car.p); R.night(U.uNight.value); if (!dn) car.look *= Math.exp(-dt * 1.2 * Math.min(1, Math.abs(car.v) / 2));
    const a = car.h + car.look, D = C ? 8.2 : 4.6, hgt = C ? 3.1 : 2.3; car.cy = (car.cy ?? a) + wrapA(a - (car.cy ?? a)) * Math.min(1, dt * 5); let D2 = D; while (D2 > 1.5 && solid(car.x + Math.sin(car.cy) * D2, car.n - Math.cos(car.cy) * D2)) D2 -= .5; const cx = car.x + Math.sin(car.cy) * D2, cn = car.n - Math.cos(car.cy) * D2; cam.position.set(cx, Math.max(g.position.y + hgt + Math.max(0, pitch) * -2 - Math.min(0, pitch) * 6, hAt(cx, cn) + .6), -cn); cam.lookAt(car.x - Math.sin(car.cy) * 3, g.position.y + (C ? 1.5 : 1.3), -car.n - Math.cos(car.cy) * 3); $('speed').textContent = Math.round(Math.abs(car.v) * 2.237) + ' mph'; }

  const sc0 = new V3(); let sr = 0, last = performance.now(), slow = 0, fr = 0;
  function shadow() { const c = mode === 'fly' ? ctl.target : pv.set(here()[0], hAt(...here()), -here()[1]).clone(), r = mode !== 'fly' ? 130 : THREE.MathUtils.clamp(cam.position.distanceTo(ctl.target) * 1.1, 160, 1500), moving = ride() && Math.abs(car.v) > .1 && fr % 2 === 0; if (!dirty && !moving && sc0.distanceTo(c) < sr * .15 && Math.abs(r - sr) < sr * .2) return; if (dirty || sc0.distanceTo(c) >= sr * .15 || Math.abs(r - sr) >= sr * .2) { sc0.copy(c); sr = r; } dirty = false; const s = sun.shadow.camera; s.left = s.bottom = -sr; s.right = s.top = sr; s.near = 10; s.far = 4000; s.updateProjectionMatrix(); sun.target.position.copy(sc0); sun.position.copy(sc0).addScaledVector(sunDir, 2000); sun.target.updateMatrixWorld(); sun.shadow.normalBias = sr / 700; renderer.shadowMap.needsUpdate = true; }
  function frame(now) { const dt = Math.min((now - last) / 1000, .1); last = now; U.uTime.value = calm ? 0 : now / 1000;
    if (fly) { const u = Math.min((now - fly.s) / fly.ms, 1), k = u * u * u * (u * (u * 6 - 15) + 10); cam.position.lerpVectors(fly.p0, fly.p, k); cam.position.y += Math.sin(k * Math.PI) * fly.arc; ctl.target.lerpVectors(fly.t0, fly.t, k); if (u === 1) { fly = null; if (touring) touring = now + 6000; } }
    else if (touring > 1) { if (now > touring) { const i = (scene.userData.ti = ((scene.userData.ti || 0) + 1) % PLACES.length); touring = 1; go(pose(PLACES[i]), 4500); } else { const o = cam.position.clone().sub(ctl.target).applyAxisAngle(new V3(0, 1, 0), dt * .07); cam.position.copy(ctl.target).add(o); } }
    if (mode === 'walk') stepWalk(dt); else if (ride()) stepRide(dt); else { ctl.update(); const g = hAt(cam.position.x, -cam.position.z) + 2; if (cam.position.y < g) cam.position.y = g; }
    if (rain.visible && !inside.on) { for (let i = 0; i < RN; i++) { const r = rs[i], o = i * 6; r[1] -= dt * 11; if (r[1] < -6) r[1] += 30; const x = cam.position.x + r[0], y = cam.position.y + r[1] - 8, z = cam.position.z + r[2]; rp[o] = x; rp[o + 1] = y; rp[o + 2] = z; rp[o + 3] = x + .03; rp[o + 4] = y + .45; rp[o + 5] = z; } rg.attributes.position.needsUpdate = true; }
    sky.position.copy(cam.position); for (const t of tree) { const d = Math.hypot(t.cx - cam.position.x, t.cz - cam.position.z, cam.position.y); t.z3.visible = d < 130; t.a.visible = !t.z3.visible && d < 480; t.b.visible = d >= 480; t.t.visible = d < 800; }
    fr++; if (fr % 8 === 0) { actions(); nav(); refreshPois(); if (inside.on) roomInfo(); } if (fr % 3 === 0) map(); signs.update(...here(), mode === 'fly' && cam.position.distanceTo(ctl.target) > 60); if (inside.on) inside.spin(cam);
    shadow(); cam.updateMatrixWorld(); renderer.render(scene, cam); if (fr % 2 === 0) label();
    slow = slow * .95 + dt * .05; if (fr > 90 && fr % 60 === 0 && slow > .034 && dpr > .75) { dpr = Math.max(.75, dpr * .85); renderer.setPixelRatio(dpr); resize(); }
  }
  setHour(+(store('hour') || 15)); $('hour').value = store('hour') || 15; $('hour').onchange = e => store('hour', e.target.value); mode = ''; setMode('fly', ...PLACES[0].slice(2, 4)); start(0); frame(performance.now()); renderer.setAnimationLoop(frame); $('load').remove();
  window.__app = { setMode, setHour, go, pose, cam, ctl, renderer, PLACES, eye, car, inside, enter, leave, floorTo, directions, index, keys, signs, router, here, get route() { return route; }, get act() { return act; }, get mode() { return mode; }, setYaw: (y, p) => { yaw = y; pitch = p; }, go2: () => $('ngo').click() };
}
main().catch(e => { console.error(e); const s = document.querySelector('#load span'); if (s) s.textContent = 'This could not load: ' + e.message + '. It needs WebGL and a web server (see README).'; });
