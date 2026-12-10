/* Squirrel Heist: the city (js/city.js)
 *
 * Builds the whole town procedurally, cheaply:
 *  - one canvas texture atlas holds the tiles (brick, siding, paving...), windows with curtains and
 *    blinds, shop interiors, signs and posters; a half-size mask atlas says what glows at night;
 *  - every static part is merged per area into a few big meshes that share ONE material: vertex
 *    colours tint the atlas, a per-vertex glow colour lights up at night (HX.night) and a per-vertex
 *    wave amplitude makes trees, flags and laundry sway in the vertex shader;
 *  - traffic lights are one InstancedMesh, lamp halos one Points, the light pools one mesh.
 * Everything placed uses the game's seeded random, so every player builds the identical town.
 * Contracts: HX.signal(i, j, axis) and HX.spots { benches, doors, cafeSeats, sidewalkLoops }.
 */
(function () {
'use strict';
let HX = null, THREE = null;
const PI = Math.PI, HP = Math.PI / 2;
const S = { t: 0, built: false, low: false, mute: false, uNight: { value: 0 }, uTime: { value: 0 }, chunks: new Map(),
  halos: [], pools: [], tl: [], light: {}, wmode: false, wchunks: new Map(), roadHit: null, cityMeshes: [], props: 0, tlMesh: null, tlOn: null, haloPts: null, poolMesh: null, warned: 0, decoN: 0, mats: [] };
let ROADS = [-120, -60, 0, 60, 120], RH = 7, BLOCKS = [-90, -30, 30, 90];
let rr = (a, b) => a + Math.random() * (b - a), rnd = Math.random, rpick = (a) => a[Math.floor(rnd() * a.length)];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
const SPOTS = { benches: [], doors: [], cafeSeats: [], sidewalkLoops: [] };

// ---------------------------------------------------------------- traffic lights (the contract)
// 14 s per crossing: along x green 5.5, amber 1.5, all red 0.5; along z green 5, amber 1, all red 0.5.
function sigClock(){ try { const G = HX.G; if (!G || G.phase === 'menu') return S.t; return typeof HX.time === 'number' ? HX.time : S.t; } catch (e) { return S.t; } }
function sigPhase(i, j){ return (((sigClock() + ((i * 5 + j * 3) % 7) * 2) % 14) + 14) % 14; }
function lit(i, j){ return i > 0 && j > 0 && i < ROADS.length - 1 && j < ROADS.length - 1; }
function signal(i, j, axis){
  if (!lit(i, j)) return true;                       // the outer crossings have stop signs
  const t = sigPhase(i, j);
  return axis === 'x' ? t < 5.5 : (t >= 7.5 && t < 12.5);
}
function sigState(i, j, axis){                       // 0 red, 1 amber, 2 green
  const t = sigPhase(i, j);
  if (axis === 'x') return t < 5.5 ? 2 : t < 7 ? 1 : 0;
  return t >= 7.5 && t < 12.5 ? 2 : t >= 12.5 && t < 13.5 ? 1 : 0;
}

// ---------------------------------------------------------------- colours
const LCC = new Map();
function LC(hex){ let c = LCC.get(hex); if (!c) { c = new THREE.Color(hex).convertSRGBToLinear(); LCC.set(hex, c); } return c; }
// (visual only: uses the texture random, never the game's, so quality settings cannot change the layout)
function jit(hex, a){
  const k = 1 + (tr() * 2 - 1) * a, f = (v) => clamp(Math.round(v * k), 0, 255);
  return (f((hex >> 16) & 255) << 16) | (f((hex >> 8) & 255) << 8) | f(hex & 255);
}
function shade(hex, k){ const f = (v) => clamp(Math.round(v * k), 0, 255); return (f((hex >> 16) & 255) << 16) | (f((hex >> 8) & 255) << 8) | f(hex & 255); }

// ---------------------------------------------------------------- merged geometry
function FA(n){ return { a: new Float32Array(n), n: 0 }; }
function need(f, k){ if (f.n + k > f.a.length) { const b = new (f.a.constructor)(Math.max(f.a.length * 2, f.n + k)); b.set(f.a); f.a = b; } }
// the city merges per 60 m cell; the world (js/world.js builds through the kit, S.wmode) per WC m cell
const WC = 150, WO = 1500;
function chunkFor(x, z, mat, ns){
  let cx, cz, key, map;
  if (S.wmode) { cx = Math.floor((x + WO) / WC); cz = Math.floor((z + WO) / WC); key = mat * 1e6 + ns * 1e5 + cx * 100 + cz; map = S.wchunks; }
  else { cx = clamp(Math.floor((x + 120) / 60), -1, 4); cz = clamp(Math.floor((z + 120) / 60), -1, 4); key = mat * 1000 + ns * 100 + (cx + 1) * 10 + (cz + 1); map = S.chunks; }
  let ch = map.get(key);
  if (!ch) { ch = { mat, ns, cx, cz, p: FA(6144), nm: FA(6144), uv: FA(4096), c: FA(6144), g: FA(8192), w: FA(4096), ix: { a: new Uint32Array(9216), n: 0 }, vc: 0 }; map.set(key, ch); }
  return ch;
}
const T = {};
function tpl(geo, dropBottom){
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, n = pos.length / 3;
  const uv = geo.attributes.uv ? geo.attributes.uv.array : new Float32Array(n * 2);
  let idx = [];
  if (geo.index) idx = Array.from(geo.index.array); else for (let i = 0; i < n; i++) idx.push(i);
  if (dropBottom) {
    const keep = [];
    for (let i = 0; i < idx.length; i += 3) { const a = idx[i], b = idx[i + 1], c = idx[i + 2]; if (nor[a * 3 + 1] < -0.9 && nor[b * 3 + 1] < -0.9 && nor[c * 3 + 1] < -0.9) continue; keep.push(a, b, c); }
    idx = keep;
  }
  return { pos, nor, uv, idx: Uint32Array.from(idx), n };
}
// a prism: a 2D outline in (z, y) pushed along x from -0.5 to 0.5 (no bottom face)
function extrudeX(poly){
  const P = [], N = [], U = [];
  const cz = poly.reduce((s, p) => s + p[0], 0) / poly.length, cyy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const tri = (a, b, c, n) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    if (gx * n[0] + gy * n[1] + gz * n[2] < 0) { const t = b; b = c; c = t; }
    for (const p of [a, b, c]) { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); U.push(p[3], p[4]); }
  };
  for (const sx of [-0.5, 0.5]) {
    for (let i = 1; i < poly.length - 1; i++) {
      const v = (p) => [sx, p[1], p[0], p[0] + 0.5, p[1]];
      tri(v(poly[0]), v(poly[i]), v(poly[i + 1]), [sx * 2, 0, 0]);
    }
  }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    let nz = b[1] - a[1], ny = -(b[0] - a[0]); const l = Math.hypot(nz, ny) || 1; nz /= l; ny /= l;
    const mz = (a[0] + b[0]) / 2 - cz, my = (a[1] + b[1]) / 2 - cyy; if (nz * mz + ny * my < 0) { nz = -nz; ny = -ny; }
    if (ny < -0.9) continue;                                 // the bottom sits on something
    const A = [-0.5, a[1], a[0], 0, 0], B = [0.5, a[1], a[0], 1, 0], C = [0.5, b[1], b[0], 1, 1], D = [-0.5, b[1], b[0], 0, 1];
    tri(A, B, C, [0, ny, nz]); tri(A, C, D, [0, ny, nz]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  return g;
}
function makeTemplates(){
  T.box = tpl(new THREE.BoxGeometry(1, 1, 1));
  T.boxNB = tpl(new THREE.BoxGeometry(1, 1, 1), true);
  for (const n of [4, 6, 8, 10, 12, 16]) T['cyl' + n] = tpl(new THREE.CylinderGeometry(1, 1, 1, n));
  T.cone = tpl(new THREE.ConeGeometry(1, 1, 8));
  T.cone6 = tpl(new THREE.ConeGeometry(1, 1, 6));
  T.pyr = tpl(new THREE.ConeGeometry(0.7071, 1, 4).rotateY(PI / 4));
  T.frust = tpl(new THREE.CylinderGeometry(0.7071 * 0.78, 0.7071, 1, 4, 1).rotateY(PI / 4), true);
  T.blob = tpl(new THREE.IcosahedronGeometry(1, 0));
  T.ball = tpl(new THREE.SphereGeometry(1, 8, 6));
  T.hemi = tpl(new THREE.SphereGeometry(1, 12, 5, 0, PI * 2, 0, PI / 2));
  T.hemiLo = tpl(new THREE.SphereGeometry(1, 6, 2, 0, PI * 2, 0, PI / 2));
  T.plane = tpl(new THREE.PlaneGeometry(1, 1));
  T.flag = tpl(new THREE.PlaneGeometry(1, 1, 5, 2));
  T.torus = tpl(new THREE.TorusGeometry(1, 0.07, 4, 14));
  T.prism = tpl(extrudeX([[-0.5, 0], [0.5, 0], [0, 1]]));
  T.wedge = tpl(extrudeX([[-0.5, 0], [0.5, 0], [0.5, 1]]));
}

const NOOP = {};
let WU = 0.01, WV = 0.99;          // the atlas' white pixel
// add one template, transformed by m (world), tinted hex. o: { mat, ns (no shadow), uv: rect, glow: hex, gi, th (night threshold), wa (wave amp), wq (wave freq), wf(x,y,z) (amp per template vertex) }
function put(tp, m, hex, o){
  if (S.mute) return;
  o = o || NOOP;
  const e = m.elements;
  const ch = chunkFor(e[12], e[14], o.mat || 0, o.ns ? 1 : 0);
  const n = tp.n, P = tp.pos, N = tp.nor, U = tp.uv;
  need(ch.p, n * 3); need(ch.nm, n * 3); need(ch.uv, n * 2); need(ch.c, n * 3); need(ch.g, n * 4); need(ch.w, n * 2);
  const col = LC(hex);
  let gr = 0, gg = 0, gb = 0, gw = 0;
  if (o.glow !== undefined) { const gc = LC(o.glow), k = o.gi === undefined ? 1 : o.gi; gr = gc.r * k; gg = gc.g * k; gb = gc.b * k; gw = o.th || 0.02; }
  const uvr = o.uv, wq = o.wq || 1.3, wa = o.wa || 0, wf = o.wf;
  const pa = ch.p.a, na = ch.nm.a, ua = ch.uv.a, ca = ch.c.a, ga = ch.g.a, wva = ch.w.a;
  let pn = ch.p.n, un = ch.uv.n, gn = ch.g.n, wn = ch.w.n;
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    pa[pn] = e[0] * x + e[4] * y + e[8] * z + e[12]; pa[pn + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pa[pn + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
    let qx = e[0] * nx + e[4] * ny + e[8] * nz, qy = e[1] * nx + e[5] * ny + e[9] * nz, qz = e[2] * nx + e[6] * ny + e[10] * nz;
    const l = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1; na[pn] = qx / l; na[pn + 1] = qy / l; na[pn + 2] = qz / l;
    ca[pn] = col.r; ca[pn + 1] = col.g; ca[pn + 2] = col.b;
    pn += 3;
    if (uvr) { ua[un] = uvr.u0 + U[i * 2] * (uvr.u1 - uvr.u0); ua[un + 1] = uvr.v0 + U[i * 2 + 1] * (uvr.v1 - uvr.v0); }
    else { ua[un] = WU; ua[un + 1] = WV; }
    un += 2;
    ga[gn] = gr; ga[gn + 1] = gg; ga[gn + 2] = gb; ga[gn + 3] = gw; gn += 4;
    wva[wn] = wf ? wf(x, y, z) : wa; wva[wn + 1] = wq; wn += 2;
  }
  ch.p.n = pn; ch.nm.n = pn; ch.c.n = pn; ch.uv.n = un; ch.g.n = gn; ch.w.n = wn;
  const ix = ch.ix, I = tp.idx;
  if (ix.n + I.length > ix.a.length) { const b = new Uint32Array(Math.max(ix.a.length * 2, ix.n + I.length)); b.set(ix.a); ix.a = b; }
  for (let k = 0; k < I.length; k++) ix.a[ix.n++] = I[k] + ch.vc;
  ch.vc += n;
}

// ---------------------------------------------------------------- local frames and shapes
let FR = null; const FRS = [];
let _m, _w, _q, _e, _p, _s, _v;
function pushF(x, y, z, ry, rx){
  FRS.push(FR);
  _e.set(rx || 0, ry || 0, 0, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(1, 1, 1);
  FR = FR.clone().multiply(new THREE.Matrix4().compose(_p, _q, _s));
}
function popF(){ FR = FRS.pop(); }
function trs(x, y, z, sx, sy, sz, ry, rx, rz){ _e.set(rx || 0, ry || 0, rz || 0, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz); return _m.compose(_p, _q, _s); }
function W(){ return _w.multiplyMatrices(FR, _m); }
function wpt(x, y, z){ return _v.set(x, y, z).applyMatrix4(FR); }
// a box by centre and size (rotations in radians)
function box(x, y, z, sx, sy, sz, hex, o, ry, rx, rz){ trs(x, y, z, sx, sy, sz, ry, rx, rz); put(o && o.nb ? T.boxNB : T.box, W(), hex, o); }
// a box by bounds
function bb(x0, x1, y0, y1, z0, z1, hex, o){ trs((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0); put(o && o.nb ? T.boxNB : T.box, W(), hex, o); }
// a cylinder standing on y0
function cy(x, y0, z, r, h, hex, o, seg){ trs(x, y0 + h / 2, z, r, h, r); put(T['cyl' + (seg || 8)], W(), hex, o); }
// a cylinder by centre with rotation
function cyr(x, y, z, r, h, hex, o, seg, ry, rx, rz){ trs(x, y, z, r, h, r, ry, rx, rz); put(T['cyl' + (seg || 8)], W(), hex, o); }
function shp(tp, x, y, z, sx, sy, sz, hex, o, ry, rx, rz){ trs(x, y, z, sx, sy, sz, ry, rx, rz); put(tp, W(), hex, o); }
// a flat quad facing f: 0 +z, 1 +x, 2 -z, 3 -x, 4 up (h runs along z), 5 down
const FACE_R = [[0, 0], [HP, 0], [PI, 0], [-HP, 0], [0, -HP], [0, HP]];
function qd(x, y, z, w, h, f, hex, o){ const r = FACE_R[f]; trs(x, y, z, w, h, 1, r[0], r[1], 0); put(T.plane, W(), hex, o); }
function qdr(x, y, z, w, h, ry, rx, hex, o){ trs(x, y, z, w, h, 1, ry, rx, 0); put(T.plane, W(), hex, o); }
// tile a texture over a rectangle: f as qd; a/b are the two in-plane axes (x|z, y|z), c the fixed coordinate
function tiles(f, a0, a1, b0, b1, c, cr, hex, ts, o, j){
  const lq = S.low ? 2 : 1, tx = ts * lq, ty = ((o && o.tsy) || ts) * lq;
  for (let a = a0; a < a1 - 1e-4; a += tx) {
    const a2 = Math.min(a1, a + tx), fa = (a2 - a) / tx;
    for (let b = b0; b < b1 - 1e-4; b += ty) {
      const b2 = Math.min(b1, b + ty), fb = (b2 - b) / ty;
      const uv = { u0: cr.u0, u1: cr.u0 + (cr.u1 - cr.u0) * fa, v0: cr.v1 - (cr.v1 - cr.v0) * fb, v1: cr.v1 };
      const oo = o ? Object.assign({}, o, { uv }) : { uv };
      const col = j ? jit(hex, j) : hex;
      const am = (a + a2) / 2, bm = (b + b2) / 2, wa = a2 - a, wb = b2 - b;
      if (f === 0 || f === 2) qd(am, bm, c, wa, wb, f, col, oo);
      else if (f === 1 || f === 3) qd(c, bm, am, wa, wb, f, col, oo);
      else qd(am, c, bm, wa, wb, 4, col, oo);
    }
  }
}
// low quality: every other decoration call is skipped (only visuals: colliders and the random sequence don't change)
function deco(fn){ const m = S.mute; if (S.low && (S.decoN++ & 1)) S.mute = true; try { fn(); } finally { S.mute = m; } }

// ---------------------------------------------------------------- colliders, lights, spots
// (the city's streets only: they run out to the ring road, the world's own roads are checked by S.roadHit)
function onRoad(x0, x1, z0, z1){
  if (S.wmode) return S.roadHit ? S.roadHit(x0, x1, z0, z1) : false;
  for (const r of ROADS) { if (x1 > r - RH && x0 < r + RH && z1 > -215 && z0 < 215) return true; if (z1 > r - RH && z0 < r + RH && x1 > -215 && x0 < 215) return true; }
  return false;
}
function addWorld(x0, x1, z0, z1, h, y0){
  if (S.noCol) return;
  if (onRoad(x0, x1, z0, z1)) { if (S.warned++ < 8) console.warn('HeistCity: skipped a collider on a road', x0.toFixed(1), x1.toFixed(1), z0.toFixed(1), z1.toFixed(1)); return; }
  HX.addBox(x0, x1, z0, z1, h, y0 || 0);
}
// a collider from a local rectangle (the current frame is a multiple of 90 degrees)
function col(x0, x1, z0, z1, h, y0){
  let ax = Infinity, bx2 = -Infinity, az = Infinity, bz = -Infinity;
  for (const c of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) { wpt(c[0], 0, c[1]); ax = Math.min(ax, _v.x); bx2 = Math.max(bx2, _v.x); az = Math.min(az, _v.z); bz = Math.max(bz, _v.z); }
  addWorld(ax, bx2, az, bz, h, y0);
}
function halo(x, y, z, hex, size){ if (S.mute) return -1; wpt(x, y, z); S.halos.push(_v.x, _v.y, _v.z, hex, size || 1); return S.halos.length / 5 - 1; }
function pool(x, z, r){ if (S.mute) return -1; wpt(x, 0, z); S.pools.push(_v.x, _v.z, r); return S.pools.length / 3 - 1; }
// a spot at a local point, facing a local direction
function spot(list, x, z, dx, dz){
  if (S.wmode) { list = S.wspots; }
  wpt(x, 0, z); const px = _v.x, pz = _v.z; wpt(x + dx, 0, z + dz);
  list.push({ x: Math.round(px * 100) / 100, z: Math.round(pz * 100) / 100, yaw: yawOf(_v.x - px, _v.z - pz) });
}
// places that belong to someone else
function reserved(x, z, m){
  m = m || 0;
  if (x > -110 - m && x < -70 + m && z > 70 - m && z < 110 + m) return true;     // the crew's house lot
  if (x > 70 - m && x < 110 + m && z > -50 - m && z < -10 + m) return true;       // the bank lot
  if (x > -89 - m && x < -79 + m && z > 59 - m && z < 71 + m) return true;        // the driveway
  if (x > 66 - m && x < 79 + m && z > -47 - m && z < -17 + m) return true;        // the bank's plaza
  return false;
}

// ---------------------------------------------------------------- the atlas
const AW = 2048, MW = 1024;
const AT = { cv: null, c: null, x: 0, y: 0, rowH: 0, masks: [] };
let TS = 9137;
const tr = () => (TS = (TS * 16807) % 2147483647) / 2147483647;
const FS = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif', FSR = 'Georgia, "Times New Roman", serif';
function cell(w, h, draw, mask){
  const P = 4;
  if (AT.x + w + 2 * P > AW) { AT.x = 0; AT.y += AT.rowH; AT.rowH = 0; }
  const x = AT.x + P, y = AT.y + P;
  AT.x += w + 2 * P; AT.rowH = Math.max(AT.rowH, h + 2 * P);
  if (y + h > AW) console.warn('HeistCity: atlas full at ' + w + 'x' + h);
  const c = AT.c;
  c.save(); c.translate(x, y); c.beginPath(); c.rect(0, 0, w, h); c.clip(); draw(c, w, h, false, x, y); c.restore();
  // bleed the edges into the padding so mipmaps don't pick up the neighbours
  c.drawImage(AT.cv, x, y, w, 1, x, y - P, w, P); c.drawImage(AT.cv, x, y + h - 1, w, 1, x, y + h, w, P);
  c.drawImage(AT.cv, x, y - P, 1, h + 2 * P, x - P, y - P, P, h + 2 * P); c.drawImage(AT.cv, x + w - 1, y - P, 1, h + 2 * P, x + w, y - P, P, h + 2 * P);
  const r = { u0: (x + 0.5) / AW, u1: (x + w - 0.5) / AW, v0: 1 - (y + h - 0.5) / AW, v1: 1 - (y + 0.5) / AW, x, y, w, h };
  if (mask) AT.masks.push([r, mask === true ? draw : mask]);
  return r;
}
function sub(r, a0, a1, b0, b1){ return { u0: r.u0 + (r.u1 - r.u0) * a0, u1: r.u0 + (r.u1 - r.u0) * a1, v0: r.v0 + (r.v1 - r.v0) * b0, v1: r.v0 + (r.v1 - r.v0) * b1 }; }
function noise(c, ax, ay, w, h, amt){
  const d = c.getImageData(ax, ay, w, h), a = d.data;
  for (let i = 0; i < a.length; i += 4) { const n = (tr() - 0.5) * amt; a[i] = clamp(a[i] + n, 0, 255); a[i + 1] = clamp(a[i + 1] + n, 0, 255); a[i + 2] = clamp(a[i + 2] + n, 0, 255); }
  c.putImageData(d, ax, ay);
}
const R = (c, x, y, w, h, col) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
const CI = (c, x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, PI * 2); c.fill(); };
const EL = (c, x, y, rx, ry, col, rot) => { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, rx, ry, rot || 0, 0, PI * 2); c.fill(); };
function TX_(c, s, x, y, px, col, bold, fam, align, maxW){
  c.fillStyle = col; c.font = (bold ? 'bold ' : '') + Math.round(px) + 'px ' + (fam || FS); c.textAlign = align || 'center'; c.textBaseline = 'middle';
  if (maxW) c.fillText(s, x, y, maxW); else c.fillText(s, x, y);
}
const grey = (v) => 'rgb(' + v + ',' + v + ',' + v + ')';
function icon(c, k, x, y, s, col, bg){
  c.save(); c.translate(x, y); c.scale(s, s); c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 3; c.lineCap = 'round';
  const path = (pts) => { c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); c.fill(); };
  switch (k) {
    case 'acorn': EL(c, 0, 5, 9, 11, col); c.beginPath(); c.ellipse(0, -3, 12, 8, 0, PI, PI * 2); c.fill(); R(c, -12, -4, 24, 3, col); R(c, -1.5, -16, 3, 6, col); break;
    case 'cup': R(c, -10, -6, 16, 16, col); c.beginPath(); c.arc(7, 2, 5, -HP, HP); c.stroke(); for (const sx of [-6, 0]) { c.beginPath(); c.moveTo(sx, -10); c.quadraticCurveTo(sx + 4, -14, sx, -19); c.stroke(); } break;
    case 'book': path([-14, -8, -1, -5, -1, 12, -14, 9]); path([14, -8, 1, -5, 1, 12, 14, 9]); break;
    case 'leaf': EL(c, 0, 0, 7, 14, col, 0.6); c.beginPath(); c.moveTo(-8, 12); c.lineTo(6, -9); c.strokeStyle = bg || '#000'; c.lineWidth = 1.5; c.stroke(); break;
    case 'star': c.beginPath(); for (let i = 0; i < 10; i++) { const r = i & 1 ? 6 : 14, a = i * PI / 5 - HP; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill(); break;
    case 'scissors': c.lineWidth = 3; CI(c, -7, 9, 5, col); CI(c, 7, 9, 5, col); CI(c, -7, 9, 2.2, bg); CI(c, 7, 9, 2.2, bg); c.beginPath(); c.moveTo(-5, 5); c.lineTo(8, -14); c.moveTo(5, 5); c.lineTo(-8, -14); c.stroke(); break;
    case 'bubble': c.lineWidth = 2.5; for (const [bx2, by, r] of [[-5, 4, 8], [7, -6, 6], [8, 9, 4]]) { c.beginPath(); c.arc(bx2, by, r, 0, PI * 2); c.stroke(); } break;
    case 'moon': CI(c, 0, 0, 13, col); CI(c, 6, -4, 11, bg); break;
    case 'fork': c.lineWidth = 3; c.beginPath(); c.moveTo(-6, -14); c.lineTo(-6, 14); c.moveTo(-10, -14); c.lineTo(-10, -4); c.moveTo(-2, -14); c.lineTo(-2, -4); c.moveTo(-10, -4); c.lineTo(-2, -4); c.stroke(); EL(c, 7, -6, 3.5, 8, col); R(c, 5.5, -2, 3, 16, col); break;
    case 'flower': for (let i = 0; i < 5; i++) { const a = i * PI * 0.4; CI(c, Math.cos(a) * 7, Math.sin(a) * 7, 6, col); } CI(c, 0, 0, 4.5, bg); break;
    case 'wrench': c.rotate(-0.7); R(c, -3, -4, 6, 20, col); CI(c, 0, -8, 8, col); R(c, -2.5, -18, 5, 9, bg); break;
    case 'cheese': path([-14, 10, 14, 10, 14, -2, -14, 10]); path([-14, 10, 14, -2, 6, -10]); CI(c, 4, 4, 2.2, bg); CI(c, 9, 0, 1.6, bg); break;
    case 'cross': R(c, -4.5, -13, 9, 26, col); R(c, -13, -4.5, 26, 9, col); break;
    case 'drop': c.beginPath(); c.moveTo(0, -15); c.quadraticCurveTo(12, 2, 0, 12); c.quadraticCurveTo(-12, 2, 0, -15); c.fill(); break;
    case 'coin': CI(c, 0, 0, 13, col); CI(c, 0, 0, 10, bg); icon(c, 'acorn', 0, 0, 0.6, col, bg); break;
    case 'box': R(c, -12, -9, 24, 19, col); R(c, -12, -3, 24, 2, bg); R(c, -1.5, -9, 3, 19, bg); break;
    case 'gear': c.lineWidth = 5; for (let i = 0; i < 8; i++) { const a = i * PI / 4; c.beginPath(); c.moveTo(Math.cos(a) * 8, Math.sin(a) * 8); c.lineTo(Math.cos(a) * 14, Math.sin(a) * 14); c.stroke(); } CI(c, 0, 0, 9, col); CI(c, 0, 0, 4, bg); break;
    default: break;
  }
  c.restore();
}
function signP(name, bg, fg, ic, subT, serif){
  return (c, w, h) => {
    R(c, 0, 0, w, h, bg);
    c.globalAlpha = 0.6; c.strokeStyle = fg; c.lineWidth = 3; c.strokeRect(7, 7, w - 14, h - 14); c.globalAlpha = 1;
    let x0 = 18; if (ic) { icon(c, ic, 46, h / 2, h / 44, fg, bg); x0 = 76; }
    const tw = w - x0 - 18, cxx = x0 + tw / 2;
    TX_(c, name, cxx, subT ? h * 0.4 : h * 0.53, subT ? h * 0.44 : h * 0.52, fg, true, serif ? FSR : FS, 'center', tw);
    if (subT) TX_(c, subT, cxx, h * 0.79, h * 0.2, fg, false, FS, 'center', tw);
  };
}
const TX = {}, CW = [], CO = [], CS = {}, CI_ = {}, CA = {}, CX = {};
function makeAtlas(){
  AT.cv = document.createElement('canvas'); AT.cv.width = AT.cv.height = AW;
  AT.c = AT.cv.getContext('2d', { willReadFrequently: true });
  R(AT.c, 0, 0, AW, AW, '#ffffff');
  const white = cell(120, 120, (c, w, h) => R(c, 0, 0, w, h, '#fff'));
  WU = (white.x + 60) / AW; WV = 1 - (white.y + 60) / AW;
  // ---- tiles (light greys: the vertex colour tints them)
  TX.brick = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#f6f3ee'); for (let r = 0; r < 16; r++) { const off = (r & 1) * 16; for (let k = -1; k < 5; k++) { const v = 196 + (tr() * 44 | 0); c.fillStyle = 'rgb(' + v + ',' + (v - 5) + ',' + (v - 9) + ')'; c.fillRect(k * 32 + off + 1, r * 8 + 1, 30, 6); } } noise(c, ax, ay, w, h, 16); });
  TX.stucco = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#f2f2f2'); for (let i = 0; i < 40; i++) { c.globalAlpha = 0.025; CI(c, tr() * w, tr() * h, 3 + tr() * 8, tr() < 0.5 ? '#000' : '#fff'); } c.globalAlpha = 1; noise(c, ax, ay, w, h, 14); });
  TX.siding = cell(128, 128, (c, w, h, m, ax, ay) => { for (let r = 0; r < 8; r++) { const g = c.createLinearGradient(0, r * 16, 0, r * 16 + 16); g.addColorStop(0, '#fdfdfd'); g.addColorStop(1, '#d9d9d9'); c.fillStyle = g; c.fillRect(0, r * 16, w, 16); R(c, 0, r * 16 + 15, w, 1, '#a8a8a8'); } noise(c, ax, ay, w, h, 8); });
  TX.stone = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#c8c8c8'); for (let r = 0; r < 4; r++) for (let k = -1; k < 3; k++) { const v = 222 + (tr() * 28 | 0); R(c, k * 64 + (r & 1) * 32 + 1, r * 32 + 1, 62, 30, grey(v)); } noise(c, ax, ay, w, h, 12); });
  TX.concrete = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#ececec'); R(c, 0, 0, w, 2, '#c4c4c4'); R(c, 0, 0, 2, h, '#c4c4c4'); for (const [x, y] of [[32, 32], [96, 32], [32, 96], [96, 96]]) CI(c, x, y, 2, '#c8c8c8'); noise(c, ax, ay, w, h, 18); });
  TX.corr = cell(128, 128, (c, w, h, m, ax, ay) => { for (let x = 0; x < w; x++) { const v = 205 + Math.round(48 * Math.sin(x / 8 * PI * 2) * 0.5 + 24); R(c, x, 0, 1, h, grey(clamp(v, 0, 255))); } R(c, 0, 0, w, 2, '#b0b0b0'); noise(c, ax, ay, w, h, 10); });
  TX.shingle = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#909090'); for (let r = 0; r < 10; r++) for (let k = -1; k < 9; k++) { const v = 196 + (tr() * 50 | 0); R(c, k * 16 + (r & 1) * 8 + 1, r * 12.8 + 1, 14, 11.5, grey(v)); } noise(c, ax, ay, w, h, 12); });
  TX.rooftile = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#9a9a9a'); for (let r = 0; r < 8; r++) for (let k = 0; k < 8; k++) { const g = c.createLinearGradient(k * 16, 0, k * 16 + 16, 0); g.addColorStop(0, '#c8c8c8'); g.addColorStop(0.5, '#fafafa'); g.addColorStop(1, '#bdbdbd'); c.fillStyle = g; c.beginPath(); c.moveTo(k * 16, r * 16 + 2); c.lineTo(k * 16 + 16, r * 16 + 2); c.lineTo(k * 16 + 16, r * 16 + 15); c.quadraticCurveTo(k * 16 + 8, r * 16 + 19, k * 16, r * 16 + 15); c.fill(); } noise(c, ax, ay, w, h, 10); });
  TX.roof = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#e0e0e0'); R(c, 0, 63, w, 2, '#c2c2c2'); R(c, 63, 0, 2, h, '#c8c8c8'); for (let i = 0; i < 5; i++) { c.globalAlpha = 0.08; CI(c, tr() * w, tr() * h, 10 + tr() * 16, '#555'); } c.globalAlpha = 1; noise(c, ax, ay, w, h, 26); });
  TX.paver = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#b4b4b4'); for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) R(c, i * 64 + 1, k * 64 + 1, 62, 62, grey(232 + (tr() * 18 | 0))); noise(c, ax, ay, w, h, 14); });
  TX.plaza = cell(128, 128, (c, w, h, m, ax, ay) => { for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) R(c, i * 32, k * 32, 32, 32, grey((i + k) & 1 ? 214 : 240)); R(c, 0, 0, w, 1, '#aaa'); R(c, 0, 0, 1, h, '#aaa'); noise(c, ax, ay, w, h, 10); });
  TX.brickpave = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#a8a8a8'); for (let r = 0; r < 8; r++) for (let k = -1; k < 5; k++) { if ((r + k) & 1) R(c, k * 32 + 1, r * 16 + 1, 30, 14, grey(200 + (tr() * 45 | 0))); else { R(c, k * 32 + 1, r * 16 + 1, 14, 14, grey(200 + (tr() * 45 | 0))); R(c, k * 32 + 17, r * 16 + 1, 14, 14, grey(200 + (tr() * 45 | 0))); } } noise(c, ax, ay, w, h, 10); });
  TX.asphalt = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#e6e6e6'); for (let i = 0; i < 6; i++) { c.globalAlpha = 0.06; CI(c, tr() * w, tr() * h, 12 + tr() * 22, tr() < 0.5 ? '#000' : '#fff'); } c.globalAlpha = 1; noise(c, ax, ay, w, h, 40); });
  TX.grass = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#e8e8e8'); for (let i = 0; i < 40; i++) { c.globalAlpha = 0.07; CI(c, tr() * w, tr() * h, 6 + tr() * 14, tr() < 0.5 ? '#000' : '#fff'); } c.globalAlpha = 1; for (let i = 0; i < 260; i++) R(c, tr() * w, tr() * h, 1, 3, tr() < 0.5 ? '#c4c4c4' : '#fff'); noise(c, ax, ay, w, h, 22); });
  TX.dirt = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#e0e0e0'); for (let i = 0; i < 70; i++) EL(c, tr() * w, tr() * h, 1 + tr() * 3, 1 + tr() * 2, tr() < 0.5 ? '#b8b8b8' : '#f8f8f8'); noise(c, ax, ay, w, h, 34); });
  TX.wood = cell(128, 128, (c, w, h, m, ax, ay) => { for (let k = 0; k < 8; k++) { R(c, k * 16, 0, 16, h, grey(205 + (tr() * 40 | 0))); R(c, k * 16, 0, 1, h, '#8a8a8a'); for (let i = 0; i < 4; i++) R(c, k * 16 + 3 + tr() * 10, 0, 1, h, 'rgba(0,0,0,0.06)'); } noise(c, ax, ay, w, h, 10); });
  TX.lattice = cell(128, 128, (c) => { R(c, 0, 0, 128, 128, '#5a5a5a'); c.strokeStyle = '#fff'; c.lineWidth = 7; c.strokeRect(4, 4, 120, 120); c.lineWidth = 6; c.beginPath(); c.moveTo(4, 4); c.lineTo(124, 124); c.moveTo(124, 4); c.lineTo(4, 124); c.moveTo(4, 64); c.lineTo(124, 64); c.stroke(); });
  TX.rollup = cell(128, 128, (c, w, h, m, ax, ay) => { for (let r = 0; r < 16; r++) { R(c, 0, r * 8, w, 8, '#f2f2f2'); R(c, 0, r * 8 + 6, w, 2, '#b6b6b6'); } R(c, 0, 118, w, 10, '#9a9a9a'); noise(c, ax, ay, w, h, 8); });
  TX.hedge = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#c8c8c8'); for (let i = 0; i < 160; i++) CI(c, tr() * w, tr() * h, 3 + tr() * 6, grey(180 + (tr() * 75 | 0))); noise(c, ax, ay, w, h, 20); });
  TX.rubber = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#ececec'); for (let i = 0; i < 400; i++) R(c, tr() * w, tr() * h, 2, 2, tr() < 0.5 ? '#c8c8c8' : '#fff'); noise(c, ax, ay, w, h, 12); });
  TX.louver = cell(64, 64, (c) => { for (let r = 0; r < 10; r++) { R(c, 0, r * 6.4, 64, 6.4, '#f4f4f4'); R(c, 0, r * 6.4 + 4.6, 64, 1.8, '#a8a8a8'); } R(c, 0, 0, 64, 3, '#ccc'); R(c, 0, 61, 64, 3, '#ccc'); });
  TX.netting = cell(64, 64, (c) => { R(c, 0, 0, 64, 64, '#d8d8d8'); c.strokeStyle = '#9a9a9a'; c.lineWidth = 1; for (let i = 0; i < 64; i += 6) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 64); c.moveTo(0, i); c.lineTo(64, i); c.stroke(); } });
  TX.plywood = cell(128, 128, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#ececec'); for (let i = 0; i < 30; i++) { c.globalAlpha = 0.07; EL(c, tr() * w, tr() * h, 20 + tr() * 30, 2 + tr() * 3, '#000'); } c.globalAlpha = 1; R(c, 0, 0, 2, h, '#b0b0b0'); noise(c, ax, ay, w, h, 10); });
  TX.grate = cell(64, 32, (c) => { R(c, 0, 0, 64, 32, '#d0d0d0'); for (let i = 4; i < 60; i += 6) R(c, i, 4, 3, 24, '#202020'); });
  TX.stripes = cell(128, 32, (c) => { for (let i = -2; i < 10; i++) { c.fillStyle = i & 1 ? '#f4f4f4' : '#d8342a'; c.beginPath(); c.moveTo(i * 16, 32); c.lineTo(i * 16 + 16, 32); c.lineTo(i * 16 + 32, 0); c.lineTo(i * 16 + 16, 0); c.fill(); } });
  TX.hazard = cell(128, 32, (c) => { for (let i = -2; i < 10; i++) { c.fillStyle = i & 1 ? '#222' : '#f2c21a'; c.beginPath(); c.moveTo(i * 16, 32); c.lineTo(i * 16 + 16, 32); c.lineTo(i * 16 + 32, 0); c.lineTo(i * 16 + 16, 0); c.fill(); } });
  TX.water = cell(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 10, 64, 64, 64); g.addColorStop(0, '#5fa6c8'); g.addColorStop(1, '#3d7896'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 1.5; for (let i = 0; i < 16; i++) { c.beginPath(); c.ellipse(tr() * 128, tr() * 128, 6 + tr() * 10, 2, 0, 0, PI * 2); c.stroke(); } });
  TX.sand = cell(64, 64, (c, w, h, m, ax, ay) => { R(c, 0, 0, w, h, '#f0f0f0'); noise(c, ax, ay, w, h, 30); });
  TX.planks = cell(64, 64, (c) => { for (let r = 0; r < 4; r++) { R(c, 0, r * 16, 64, 16, grey(220 + (tr() * 30 | 0))); R(c, 0, r * 16 + 15, 64, 1, '#8a8a8a'); } });
  TX.clock = cell(64, 64, (c) => { R(c, 0, 0, 64, 64, '#2a2a2a'); CI(c, 32, 32, 30, '#c8a24a'); CI(c, 32, 32, 26, '#fbf6e8'); for (let i = 0; i < 12; i++) { const a = i * PI / 6; R(c, 31 + Math.cos(a) * 21, 31 + Math.sin(a) * 21, 2.5, 2.5, '#333'); } c.strokeStyle = '#222'; c.lineWidth = 3; c.beginPath(); c.moveTo(32, 32); c.lineTo(32, 15); c.moveTo(32, 32); c.lineTo(44, 36); c.stroke(); }, true);
  // ---- windows (64 x 96): what you see inside by day, and (mask) what glows at night
  const curtainCols = ['#c84a3a', '#e8c060', '#5a8ac0', '#7aa860', '#e89ab0', '#efe6d4', '#9a6ab0', '#d88a40'];
  const kinds = ['curtain', 'blind', 'plant', 'cat', 'lamp', 'shelf', 'plain', 'cafe', 'vase', 'tv', 'curtain', 'half', 'curtain', 'plant'];
  kinds.forEach((kind, idx) => {
    const cc = curtainCols[idx % curtainCols.length];
    const p = (c, w, h, m) => {
      TS = 1000 + idx * 77;
      if (!m) { const g = c.createLinearGradient(0, 0, w * 0.3, h); g.addColorStop(0, '#8ea6bc'); g.addColorStop(0.55, '#4a6076'); g.addColorStop(1, '#2c3a4a'); c.fillStyle = g; c.fillRect(0, 0, w, h); R(c, 3, h * 0.62, w - 6, h * 0.38, 'rgba(70,55,40,0.35)'); }
      else { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#d8d8d8'); c.fillStyle = g; c.fillRect(0, 0, w, h); }
      const k = (a, b) => m ? b : a;
      if (kind === 'curtain') { c.fillStyle = k(cc, '#a0a0a0'); c.beginPath(); c.moveTo(0, 0); c.lineTo(20, 0); c.quadraticCurveTo(12, h * 0.5, 7, h); c.lineTo(0, h); c.fill(); c.beginPath(); c.moveTo(w, 0); c.lineTo(w - 20, 0); c.quadraticCurveTo(w - 12, h * 0.5, w - 7, h); c.lineTo(w, h); c.fill(); R(c, 0, 0, w, 7, k(cc, '#909090')); }
      if (kind === 'blind' || kind === 'half') { const hh = kind === 'half' ? h * 0.45 : h * 0.8; for (let y = 0; y < hh; y += 5) R(c, 0, y, w, 3.6, k('#ece4d2', '#bcbcbc')); }
      if (kind === 'plant' || kind === 'vase') { R(c, w * 0.32, h - 20, 18, 16, k('#b8643a', '#151515')); for (let i = 0; i < 7; i++) EL(c, w * 0.32 + 9 + (tr() - 0.5) * 22, h - 26 - tr() * 20, 4, 8, k('#3f7a3a', '#1a1a1a'), tr() * 2); if (kind === 'vase') for (let i = 0; i < 4; i++) CI(c, w * 0.32 + 4 + i * 4, h - 44 - tr() * 6, 3.5, k(['#e85a5a', '#f0d040', '#f0f0f0'][i % 3], '#222')); }
      if (kind === 'cat') { EL(c, w * 0.6, h - 10, 13, 8, k('#2a2622', '#0a0a0a')); CI(c, w * 0.6 + 11, h - 19, 6, k('#2a2622', '#0a0a0a')); c.fillStyle = k('#2a2622', '#0a0a0a'); c.beginPath(); c.moveTo(w * 0.6 + 6, h - 23); c.lineTo(w * 0.6 + 8, h - 30); c.lineTo(w * 0.6 + 11, h - 24); c.fill(); c.beginPath(); c.moveTo(w * 0.6 + 12, h - 24); c.lineTo(w * 0.6 + 16, h - 30); c.lineTo(w * 0.6 + 17, h - 22); c.fill(); R(c, w * 0.6 - 22, h - 8, 14, 3, k('#2a2622', '#0a0a0a')); }
      if (kind === 'lamp') { R(c, w * 0.62, h * 0.45, 3, h * 0.5, k('#3a3a3a', '#202020')); c.fillStyle = k('#f4d9a0', '#ffffff'); c.beginPath(); c.moveTo(w * 0.62 - 10, h * 0.46); c.lineTo(w * 0.62 + 13, h * 0.46); c.lineTo(w * 0.62 + 8, h * 0.3); c.lineTo(w * 0.62 - 5, h * 0.3); c.fill(); }
      if (kind === 'shelf') { for (let r = 0; r < 3; r++) { R(c, 4, 22 + r * 22, w - 8, 3, k('#6a4a2a', '#222')); for (let x = 6; x < w - 8; x += 5 + tr() * 3) R(c, x, 22 + r * 22 - 12 - tr() * 5, 4, 14, k(['#b84a3a', '#3a6aa8', '#e8c060', '#4a8a4a', '#eee'][(tr() * 5) | 0], '#3a3a3a')); } }
      if (kind === 'cafe') { R(c, 0, h * 0.5, w, h * 0.5, k('#f4efe2', '#c8c8c8')); R(c, 0, h * 0.5, w, 3, k('#8a6a4a', '#333')); }
      if (kind === 'tv') { if (m) { R(c, 0, 0, w, h, '#a8b8ff'); } R(c, w * 0.15, h * 0.55, w * 0.7, h * 0.35, k('#3a3430', '#202020')); }
      if (!m) { c.fillStyle = 'rgba(255,255,255,0.16)'; c.beginPath(); c.moveTo(w * 0.15, 0); c.lineTo(w * 0.42, 0); c.lineTo(w * 0.08, h * 0.55); c.lineTo(0, h * 0.55); c.lineTo(0, h * 0.25); c.fill(); }
      R(c, w / 2 - 2, 0, 4, h, k('#ece6da', '#262626')); R(c, 0, h * 0.4 - 2, w, 4, k('#ece6da', '#262626'));
    };
    CW.push(cell(64, 96, p, true));
  });
  // ---- office glass panels (128 x 128)
  for (let v = 0; v < 5; v++) {
    CO.push(cell(128, 128, (c, w, h, m) => {
      if (!m) { const g = c.createLinearGradient(0, 0, w * 0.4, h); g.addColorStop(0, '#b9d4de'); g.addColorStop(0.45, '#5d8698'); g.addColorStop(1, '#2f4c5c'); c.fillStyle = g; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,255,255,0.15)'; c.beginPath(); c.moveTo(20, 0); c.lineTo(70, 0); c.lineTo(10, 128); c.lineTo(0, 128); c.lineTo(0, 60); c.fill(); }
      else R(c, 0, 0, w, h, v === 4 ? '#303030' : '#e4e4e4');
      R(c, 6, 10, w - 12, 4, m ? '#ffffff' : 'rgba(230,240,245,0.55)');
      if (v === 1 || v === 3) for (let y = 16; y < 58; y += 5) R(c, 2, y, w - 4, 3, m ? '#9a9a9a' : 'rgba(235,235,230,0.65)');
      for (let i = 0; i < 3; i++) { R(c, 10 + i * 40, 88, 28, 4, m ? '#303030' : 'rgba(20,30,40,0.55)'); R(c, 18 + i * 40, 76, 12, 10, m ? '#606060' : 'rgba(20,30,40,0.5)'); }
      if (v === 2) { EL(c, 104, 92, 8, 14, m ? '#202020' : 'rgba(30,60,30,0.7)'); }
      R(c, 0, 0, w, 3, m ? '#000' : '#2a3a44'); R(c, 0, 0, 3, h, m ? '#000' : '#2a3a44'); R(c, w - 3, 0, 3, h, m ? '#000' : '#2a3a44'); R(c, 0, 34, w, 3, m ? '#000' : '#2a3a44');
    }, true));
  }
  // far skyline windows
  CX.far = cell(128, 128, (c, w, h, m) => {
    R(c, 0, 0, w, h, m ? '#000' : '#e8e8e8');
    for (let r = 0; r < 8; r++) for (let k = 0; k < 6; k++) { const on = tr() < 0.4; R(c, 6 + k * 20, 6 + r * 15.5, 13, 9, m ? (on ? '#fff' : '#000') : '#5a6a7a'); }
  }, true);
  // ---- doors
  CX.doorWood = cell(64, 128, (c) => { R(c, 0, 0, 64, 128, '#f0f0f0'); for (const [x, y, w, h] of [[8, 10, 20, 46], [36, 10, 20, 46], [8, 66, 20, 52], [36, 66, 20, 52]]) { R(c, x, y, w, h, '#cfcfcf'); R(c, x + 2, y + 2, w - 4, h - 4, '#e8e8e8'); } CI(c, 54, 66, 3, '#8a7a50'); R(c, 10, 14, 44, 30, '#6d8296'); R(c, 31, 14, 2, 30, '#e8e8e8'); });
  CX.doorGlass = cell(64, 128, (c, w, h, m) => { R(c, 0, 0, 64, 128, m ? '#111' : '#3a3f44'); const g = c.createLinearGradient(0, 0, 30, 128); g.addColorStop(0, m ? '#fff' : '#a8bfcc'); g.addColorStop(1, m ? '#ddd' : '#41586a'); c.fillStyle = g; c.fillRect(6, 6, 52, 112); R(c, 46, 56, 4, 22, m ? '#555' : '#d8d8d8'); R(c, 14, 40, 30, 14, m ? '#e8d8b0' : '#f2e6c8'); TX_(c, 'OPEN', 29, 47, 10, m ? '#a03020' : '#b03a2a', true); }, true);
  // ---- awnings: stripes run down the slope
  const aw = [['#c8402e', '#f4ead6'], ['#2f6a4a', '#f2ead6'], ['#2f5a8a', '#f4f4ee'], ['#e0b030', '#fbf6e8'], ['#7a2a3a', '#f2e6d0'], ['#e07a3a', '#fbf2e2'], ['#3a8a8a', '#f2f2ea']];
  aw.forEach((p, i) => { CA[i] = cell(64, 64, (c) => { for (let k = 0; k < 8; k++) R(c, k * 8, 0, 8, 64, p[k & 1]); }); });
  // ---- shop interiors (256 x 128)
  const intr = {
    bakery: (c) => { R(c, 0, 0, 256, 128, '#f2dcb4'); for (let r = 0; r < 3; r++) { R(c, 10, 22 + r * 22, 236, 4, '#8a5a2a'); for (let x = 16; x < 240; x += 18) EL(c, x, 16 + r * 22, 7, 5, ['#d89a4a', '#c88038', '#e8b060'][(r + x) % 3]); } R(c, 0, 92, 256, 36, '#7a4a28'); R(c, 20, 80, 216, 16, 'rgba(255,255,255,0.4)'); for (let x = 30; x < 230; x += 16) { c.fillStyle = '#d8902e'; c.beginPath(); c.arc(x, 88, 6, PI, 0); c.fill(); } CI(c, 64, 6, 6, '#fff1c0'); CI(c, 192, 6, 6, '#fff1c0'); },
    cafe: (c) => { R(c, 0, 0, 256, 128, '#3b4a3f'); R(c, 18, 12, 70, 44, '#1f2a24'); R(c, 18, 12, 70, 3, '#9a7a4a'); for (let i = 0; i < 4; i++) R(c, 24, 20 + i * 9, 30 + tr() * 25, 2, '#e8e0d0'); R(c, 0, 84, 256, 44, '#8a5a32'); R(c, 120, 58, 40, 26, '#c8ccd0'); R(c, 126, 62, 28, 10, '#555'); for (let x = 176; x < 240; x += 14) { R(c, x, 70, 8, 12, '#f4f0e8'); } CI(c, 90, 8, 7, '#ffd890'); CI(c, 170, 8, 7, '#ffd890'); EL(c, 236, 70, 10, 18, '#3f7a3a'); },
    books: (c) => { R(c, 0, 0, 256, 128, '#6a4a32'); for (let r = 0; r < 4; r++) { R(c, 0, 26 + r * 26, 256, 4, '#4a3020'); for (let x = 4; x < 250; x += 5 + (tr() * 4 | 0)) R(c, x, 26 + r * 26 - 17 - tr() * 5, 4, 22, ['#b84a3a', '#3a6aa8', '#e8c060', '#4a8a4a', '#eee', '#8a4a8a'][(tr() * 6) | 0]); } R(c, 90, 96, 80, 32, '#8a6a4a'); },
    grocer: (c) => { R(c, 0, 0, 256, 128, '#f4ecd8'); for (let r = 0; r < 2; r++) for (let k = 0; k < 6; k++) { const x = 10 + k * 41, y = 36 + r * 44; R(c, x, y, 36, 24, '#a87a4a'); const fc = ['#d83a2a', '#f09a2a', '#7ab83a', '#f2d23a', '#8a3a8a', '#3a8a3a'][(k + r * 3) % 6]; for (let i = 0; i < 6; i++) CI(c, x + 6 + (i % 3) * 12, y + 2 + (i / 3 | 0) * 6, 5.5, fc); } R(c, 0, 0, 256, 10, '#3f6f3a'); },
    toys: (c) => { R(c, 0, 0, 256, 128, '#fbe8c8'); for (let r = 0; r < 3; r++) { R(c, 0, 34 + r * 30, 256, 4, '#c88a4a'); for (let x = 10; x < 246; x += 22) R(c, x, 34 + r * 30 - 14, 14, 14, ['#d83a2a', '#2a7ad8', '#f2c23a', '#3aa85a'][(x + r) % 4]); } CI(c, 200, 100, 14, '#a8743a'); CI(c, 200, 82, 10, '#a8743a'); CI(c, 192, 74, 4, '#a8743a'); CI(c, 208, 74, 4, '#a8743a'); for (const [x, cc] of [[40, '#e83a5a'], [58, '#3ac8e8'], [76, '#f2d23a']]) { CI(c, x, 98, 9, cc); R(c, x, 107, 1, 20, '#666'); } },
    barber: (c) => { R(c, 0, 0, 256, 128, '#e8eef2'); for (let k = 0; k < 3; k++) { R(c, 24 + k * 80, 14, 48, 50, '#a8c8d8'); R(c, 32 + k * 80, 72, 32, 26, '#b03a2a'); R(c, 46 + k * 80, 98, 4, 24, '#555'); } for (let y = 0; y < 128; y += 16) { R(c, 0, y, 256, 8, 'rgba(0,0,0,0.03)'); } },
    laundry: (c) => { R(c, 0, 0, 256, 128, '#dff0f6'); for (let k = 0; k < 5; k++) { R(c, 8 + k * 50, 50, 42, 56, '#fafafa'); CI(c, 29 + k * 50, 82, 14, '#5a6a7a'); CI(c, 29 + k * 50, 82, 10, '#8ab0c8'); R(c, 12 + k * 50, 54, 34, 6, '#ccc'); } R(c, 0, 106, 256, 22, '#c8d8e0'); },
    diner: (c) => { R(c, 0, 0, 256, 128, '#f6e8d0'); for (let x = 0; x < 256; x += 16) for (let y = 104; y < 128; y += 8) R(c, x + ((y / 8) & 1) * 8, y, 8, 8, '#222'); R(c, 0, 62, 256, 30, '#c8402e'); for (let x = 20; x < 240; x += 40) { R(c, x, 50, 24, 12, '#c8402e'); } R(c, 150, 20, 90, 30, '#fff'); for (let i = 0; i < 4; i++) CI(c, 165 + i * 20, 35, 8, ['#e8a040', '#c83a3a', '#f0d080', '#8a4a2a'][i]); },
    bistro: (c) => { R(c, 0, 0, 256, 128, '#4a2a22'); for (let x = 10; x < 256; x += 60) { R(c, x, 80, 40, 6, '#f8f4ec'); R(c, x + 4, 86, 32, 20, '#f0ece2'); CI(c, x + 20, 76, 3, '#ffd070'); } for (let r = 0; r < 3; r++) for (let k = 0; k < 8; k++) CI(c, 190 + k * 7, 16 + r * 12, 3, '#3a1a2a'); R(c, 0, 0, 256, 6, '#2a1a12'); CI(c, 60, 14, 6, '#ffd890'); CI(c, 140, 14, 6, '#ffd890'); },
    florist: (c) => { R(c, 0, 0, 256, 128, '#eef4e8'); for (let k = 0; k < 9; k++) { const x = 14 + k * 27; R(c, x, 92, 20, 30, '#7a8a9a'); for (let i = 0; i < 9; i++) { R(c, x + 4 + tr() * 12, 66 + tr() * 20, 1.5, 24, '#3a7a3a'); CI(c, x + 2 + tr() * 16, 62 + tr() * 22, 4, ['#e83a5a', '#f2d23a', '#f4f4f4', '#e88a3a', '#a85ad8'][(k + i) % 5]); } } for (let i = 0; i < 6; i++) EL(c, 20 + i * 44, 10, 14, 7, '#4a8a3a'); },
    hardware: (c) => { R(c, 0, 0, 256, 128, '#d8d0c0'); for (let y = 6; y < 70; y += 8) for (let x = 6; x < 250; x += 8) CI(c, x, y, 1, '#a89a80'); for (let i = 0; i < 10; i++) R(c, 12 + i * 24, 14 + (i % 3) * 16, 6, 22, '#5a6068'); for (let k = 0; k < 8; k++) { R(c, 10 + k * 30, 86, 22, 28, ['#d83a2a', '#2a7ad8', '#f2c23a', '#3aa85a'][k % 4]); R(c, 10 + k * 30, 86, 22, 4, '#999'); } },
    cheese: (c) => { R(c, 0, 0, 256, 128, '#fbf0cc'); R(c, 0, 90, 256, 38, '#8a5a32'); for (let k = 0; k < 7; k++) { EL(c, 22 + k * 34, 70, 15, 10, '#f2c84a'); EL(c, 22 + k * 34, 66, 15, 8, '#f8d870'); } for (let k = 0; k < 6; k++) { c.fillStyle = '#f2c84a'; c.beginPath(); c.moveTo(20 + k * 40, 40); c.lineTo(48 + k * 40, 40); c.lineTo(48 + k * 40, 24); c.fill(); CI(c, 40 + k * 40, 35, 2, '#d8a83a'); } },
    pharmacy: (c) => { R(c, 0, 0, 256, 128, '#f4f8f6'); for (let r = 0; r < 4; r++) { R(c, 0, 26 + r * 24, 256, 3, '#c8d0d0'); for (let x = 4; x < 252; x += 9) R(c, x, 26 + r * 24 - 12, 7, 12, ['#e85a5a', '#5a9ae8', '#f4f4f4', '#7ac87a'][(x + r) % 4]); } R(c, 110, 4, 12, 30, '#3aa85a'); R(c, 101, 13, 30, 12, '#3aa85a'); },
    dept: (c) => { R(c, 0, 0, 256, 128, '#f2ece2'); for (let k = 0; k < 4; k++) { const x = 32 + k * 62; CI(c, x, 30, 8, '#e8e0d0'); c.fillStyle = ['#c83a4a', '#3a5aa8', '#e8b03a', '#3a8a5a'][k]; c.beginPath(); c.moveTo(x - 10, 40); c.lineTo(x + 10, 40); c.lineTo(x + 18, 96); c.lineTo(x - 18, 96); c.fill(); R(c, x - 1, 96, 2, 22, '#555'); } R(c, 0, 118, 256, 10, '#c8b898'); },
    juice: (c) => { R(c, 0, 0, 256, 128, '#e8f6d8'); R(c, 0, 84, 256, 44, '#6fb844'); for (let k = 0; k < 8; k++) CI(c, 20 + k * 30, 70, 9, ['#f09a2a', '#d83a2a', '#f2d23a', '#7ab83a'][k % 4]); for (let k = 0; k < 4; k++) { R(c, 30 + k * 60, 16, 20, 34, 'rgba(255,255,255,0.7)'); R(c, 30 + k * 60, 30, 20, 20, ['#e85a7a', '#f0a03a', '#7ac83a', '#a85ad8'][k]); } },
    lobby: (c) => { R(c, 0, 0, 256, 128, '#e8e2d6'); R(c, 0, 104, 256, 24, '#b8b0a0'); R(c, 80, 70, 96, 34, '#6a4a32'); R(c, 80, 66, 96, 6, '#2a2a2a'); EL(c, 30, 86, 14, 26, '#3f7a3a'); EL(c, 226, 86, 14, 26, '#3f7a3a'); for (let x = 20; x < 256; x += 50) CI(c, x, 8, 5, '#fff4d0'); R(c, 100, 20, 56, 26, '#c8a24a'); },
    garage: (c) => { R(c, 0, 0, 256, 128, '#9a9a96'); for (let k = 0; k < 6; k++) R(c, 10 + k * 40, 30, 30, 40, '#6a6e72'); R(c, 0, 100, 256, 28, '#6a6a66'); }
  };
  for (const k in intr) CI_[k] = cell(192, 96, (c, w, h, m) => { c.scale(0.75, 0.75); w = 256; h = 128; TS = 555; intr[k](c, w, h); if (!m) { c.fillStyle = 'rgba(255,255,255,0.14)'; c.beginPath(); c.moveTo(40, 0); c.lineTo(110, 0); c.lineTo(40, 128); c.lineTo(-30, 128); c.fill(); } }, (c, w, h) => { c.scale(0.75, 0.75); TS = 555; intr[k](c, 256, 128); });
  // ---- signs (384 x 80): name, background, letters, icon, subtitle, serif
  const SG = {
    bakery: ['NUTTY BUNS', '#6b3a1f', '#ffe3a3', 'acorn', 'acorn croissants · since 1987', 1],
    cafe: ['The Hollow Bean', '#2f4a3a', '#f4e6c8', 'cup', 'coffee · cocoa · seed cakes', 1],
    books: ['Paws & Pages', '#33406a', '#f2e8d0', 'book', 'books for every burrow', 1],
    grocer: ['Otterly Fresh', '#3f6f3a', '#fff6d8', 'leaf', 'fruit · greens · clams'],
    toys: ['The Hop Shop', '#e3a531', '#3a2a1a', 'star', 'toys & games'],
    barber: ["Badger's Barbers", '#1f2f4f', '#ffffff', 'scissors', 'trims for every stripe'],
    laundry: ['Fluffy Tail Laundry', '#8ac0d8', '#1f3a4a', 'bubble', 'wash · dry · fluff'],
    diner: ['OWL NIGHT DINER', '#a8362a', '#fff0c8', 'moon', 'open till dawn'],
    bistro: ['Le Petit Hérisson', '#2a2a3a', '#e8c87a', 'fork', 'bistro · fine grubs', 1],
    florist: ['Busy Bee Blooms', '#f0d060', '#3a2a10', 'flower', 'flowers & seedlings'],
    hardware: ['Quack Hardware', '#2a5a8a', '#ffd23f', 'wrench', 'nuts, bolts & bills'],
    cheese: ['Squeak & Co.', '#f2c84a', '#5a3a1a', 'cheese', 'fine cheeses since forever', 1],
    pharmacy: ["Dr. Hoot's Pharmacy", '#2a6a5a', '#ffffff', 'cross', 'open late, obviously'],
    dept: ["BURROWDALE'S", '#1f2a3a', '#e8c87a', '', 'department store · est. 1921', 1],
    juice: ['Moose Juice', '#6fb844', '#ffffff', 'drop', 'smoothies & shakes'],
    minimart: ['Corner Nook', '#c8503a', '#ffffff', 'box', 'snacks · seeds · stamps'],
    hedge: ['HEDGE FUND CAPITAL', '#1c2a36', '#d8e4ec', 'coin', ''],
    insure: ['GOLDEN ACORN INSURANCE', '#2a2a2a', '#e8c25a', 'acorn', ''],
    exchange: ['THE NUT EXCHANGE', '#14324a', '#ffffff', 'coin', ''],
    burrowcorp: ['BURROWCORP', '#3a3a3a', '#f2f2f2', 'gear', ''],
    hotel: ['THE WHISKER GRAND', '#2a1a2a', '#e8c87a', 'star', 'hotel', 1],
    gopher: ['GOPHER LOGISTICS', '#2a4a7a', '#ffffff', 'box', 'we dig deliveries'],
    feathers: ['FEATHERS FREIGHT', '#d8582a', '#ffffff', 'drop', 'light as a feather'],
    raccoon: ['RACCOON RECYCLING', '#3a5a3a', '#f2f2f2', 'gear', "one critter's trash..."],
    mill: ['OLD ACORN MILL', '#5a3a22', '#f2e0b8', 'acorn', '', 1],
    beaver: ['BEAVER BUILDERS CO.', '#f2c21a', '#2a2a2a', 'gear', 'we dam well build it'],
    cityhall: ['CITY HALL', '#e8e2d4', '#4a4238', '', 'ACORNVILLE', 1],
    theatre: ['MOONLIGHT HALL', '#3a1a3a', '#ffe7a0', 'moon', '', 1],
    apts: ['HAZEL HEIGHTS', '#4a3a2a', '#f2e6d0', 'leaf', 'apartments', 1],
    park: ['NUTWORTH PARK', '#2f5a3a', '#f4ecd0', 'leaf', 'no digging after dark', 1],
    scoops: ['POLAR SCOOPS', '#e8f4fa', '#2a5a8a', 'drop', 'ice cream'],
    office: ['SITE OFFICE', '#f2c21a', '#2a2a2a', '', 'Beaver Builders Co.'],
    potty: ['PORT-A-BURROW', '#2a6ab0', '#ffffff', '', ''],
    // the big world's places (js/regions.js)
    gulp: ['GULP & GO', '#d8402a', '#ffffff', 'drop', 'fuel · snacks · car wash'],
    rusty: ['THE RUSTY ACORN', '#8a3a22', '#ffe3a3', 'acorn', 'diner · pies · open late', 1],
    plaza: ['BURROWDALE PLAZA', '#2a3a5a', '#e8c87a', 'star', 'shops · eats · parking'],
    school: ['OAKRIDGE ELEMENTARY', '#3a5a3a', '#f4ecd0', 'book', 'home of the Little Acorns', 1],
    tunnel: ['ACORN RIDGE TUNNEL', '#2e4a3c', '#ffffff', '', 'Route 9 · Lake Whiskers'],
    golf: ['WHISKER WOODS GOLF', '#2f5a3a', '#f4ecd0', 'leaf', 'members & critters welcome', 1],
    port: ['PORT PINECONE', '#14324a', '#ffffff', 'box', 'cargo · ferries · fish'],
    beach: ['ACORN BEACH', '#2a6ab0', '#ffe7a0', 'star', 'pier · ice cream · sunshine'],
    farm: ['HAZEL HOLLOW FARM', '#7a3a22', '#f4ecd0', 'leaf', 'fresh eggs · apples · hay'],
    lake: ['LAKE WHISKERS', '#2f5a6a', '#f4ecd0', 'drop', 'boats · bait · cabins'],
    market: ['DOCKSIDE FISH MARKET', '#1f4a6a', '#ffffff', 'drop', 'fresh every morning'],
    icecream: ['SCOOPS AHOY', '#e86a8a', '#ffffff', 'star', 'ice cream on the pier'],
    speedway: ['ACORN SPEEDWAY', '#1b1c20', '#f6c21c', 'star', 'race day, every day', 1],
    pits: ['PIT LANE', '#d8342a', '#ffffff', '', 'speed limit 15'],
    finish: ['START  /  FINISH', '#f4f1ea', '#1b1c20', '', '']
  };
  for (const k in SG) { const s = SG[k]; CS[k] = cell(320, 66, signP(s[0], s[1], s[2], s[3], s[4], s[5]), true); }
  // ---- posters, boards and the rest
  CX.billboard1 = cell(512, 256, (c) => { const g = c.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, '#ffcf5a'); g.addColorStop(1, '#f08a2a'); c.fillStyle = g; c.fillRect(0, 0, 512, 256); for (let i = 0; i < 7; i++) icon(c, 'acorn', 380 + (i % 3) * 38 + (i > 2 ? 18 : 0), 140 + Math.floor(i / 3) * 34, 1.4, ['#8a4a1f', '#a85a24', '#6a3a18'][i % 3], '#000'); EL(c, 418, 200, 80, 18, 'rgba(120,60,20,0.25)'); TX_(c, 'CRUNCH!', 180, 78, 88, '#7a2a10', true); TX_(c, 'Maple Acorn Clusters', 180, 150, 32, '#3a1a08', true); TX_(c, 'now with 20% more crunch*', 180, 192, 22, '#3a1a08'); TX_(c, '*crunch not guaranteed after hibernation', 180, 232, 13, '#5a2a10'); }, true);
  CX.billboard2 = cell(512, 256, (c) => { R(c, 0, 0, 512, 256, '#2a3a6a'); for (let i = 0; i < 40; i++) CI(c, tr() * 512, tr() * 120, 1.5, '#fff'); CI(c, 430, 60, 34, '#f4ecc8'); CI(c, 446, 50, 30, '#2a3a6a'); R(c, 40, 170, 300, 50, '#f2ece0'); R(c, 40, 160, 80, 22, '#fff'); EL(c, 170, 160, 70, 26, '#8a5a3a'); CI(c, 120, 150, 18, '#8a5a3a'); TX_(c, 'HIBERNATE IN STYLE', 256, 44, 44, '#ffe7a0', true); TX_(c, 'Bear & Co. Mattresses', 380, 150, 26, '#fff', true); TX_(c, 'sleep till spring', 380, 186, 20, '#d8e0ff'); }, true);
  CX.billboard3 = cell(512, 256, (c) => { R(c, 0, 0, 512, 256, '#f4f0e6'); R(c, 0, 200, 512, 56, '#c8402e'); EL(c, 120, 120, 60, 50, '#fafafa'); CI(c, 160, 60, 28, '#fafafa'); R(c, 150, 60, 12, 60, '#fafafa'); c.fillStyle = '#f09a2a'; c.beginPath(); c.moveTo(186, 56); c.lineTo(214, 64); c.lineTo(186, 70); c.fill(); CI(c, 166, 52, 4, '#222'); TX_(c, 'VOTE GERALD GOOSE', 340, 70, 34, '#2a2a2a', true); TX_(c, 'for Mayor', 340, 112, 30, '#2a2a2a'); TX_(c, '"HONK."', 340, 160, 40, '#c8402e', true); TX_(c, 'he will make some noise', 256, 228, 26, '#fff', true); }, true);
  CX.busAd = cell(128, 192, (c) => { R(c, 0, 0, 128, 192, '#f2e8d0'); R(c, 0, 0, 128, 40, '#d8582a'); TX_(c, 'FERRET', 64, 14, 18, '#fff', true); TX_(c, 'FAST', 64, 32, 14, '#fff', true); EL(c, 64, 100, 44, 14, '#8a6a4a'); CI(c, 104, 92, 12, '#8a6a4a'); R(c, 40, 70, 40, 24, '#c89a5a'); TX_(c, 'couriers', 64, 140, 18, '#3a2a1a', true); TX_(c, "we'll get it there", 64, 160, 12, '#3a2a1a'); TX_(c, '(probably)', 64, 176, 12, '#3a2a1a'); }, true);
  CX.missing = cell(96, 128, (c) => { R(c, 0, 0, 96, 128, '#fbf8ee'); TX_(c, 'MISSING', 48, 14, 17, '#b02a1a', true); R(c, 18, 26, 60, 44, '#e8dcc0'); CI(c, 48, 52, 16, '#e8b070'); CI(c, 38, 40, 6, '#e8b070'); CI(c, 58, 40, 6, '#e8b070'); CI(c, 42, 50, 2, '#222'); CI(c, 54, 50, 2, '#222'); TX_(c, 'MR. NIBBLES', 48, 80, 12, '#222', true); TX_(c, 'answers to "snack"', 48, 94, 8, '#333'); TX_(c, 'reward: 3 seeds', 48, 105, 8, '#333'); for (let i = 0; i < 7; i++) R(c, 4 + i * 13, 114, 10, 14, i & 1 ? '#f2ecdc' : '#e8e2d0'); });
  CX.concert = cell(96, 128, (c) => { R(c, 0, 0, 96, 128, '#2a1a3a'); CI(c, 48, 46, 26, '#f4e8b0'); c.fillStyle = '#1a1022'; c.beginPath(); c.moveTo(24, 90); c.lineTo(40, 50); c.lineTo(44, 60); c.lineTo(52, 40); c.lineTo(56, 62); c.lineTo(72, 90); c.fill(); TX_(c, 'THE HOWLERS', 48, 100, 12, '#ffd23f', true); TX_(c, 'live at Moonlight Hall', 48, 114, 7.5, '#fff'); });
  CX.lost = cell(96, 128, (c) => { R(c, 0, 0, 96, 128, '#fff8c8'); TX_(c, 'LOST', 48, 16, 20, '#222', true); icon(c, 'acorn', 48, 54, 1.4, '#8a5a2a', '#000'); TX_(c, 'one acorn.', 48, 88, 11, '#222'); TX_(c, 'very sentimental.', 48, 102, 9, '#222'); TX_(c, 'no questions asked', 48, 116, 8, '#444'); });
  CX.menu = cell(128, 160, (c) => { R(c, 0, 0, 128, 160, '#6a4a2a'); R(c, 6, 6, 116, 148, '#26302a'); TX_(c, 'TODAY', 64, 22, 18, '#f4f0e0', true); const L = ['acorn croissant  2', 'clover salad  4', 'worm soup*  3', 'seed latte  3', 'pinecone pie  5']; L.forEach((s, i) => TX_(c, s, 64, 50 + i * 18, 10.5, ['#f4f0e0', '#f2c8a0', '#c8e8c0'][i % 3], false, FS, 'center', 110)); TX_(c, "*it's noodles", 64, 146, 9, '#e8e0a0'); });
  CX.news = cell(192, 96, (c) => { R(c, 0, 0, 192, 96, '#f4f0e4'); TX_(c, 'The Daily Acorn', 96, 16, 20, '#222', true, FSR); R(c, 8, 28, 176, 2, '#222'); TX_(c, "VAULT 'UNCRACKABLE'", 96, 48, 17, '#111', true); TX_(c, 'SAYS BANK', 96, 68, 17, '#111', true); TX_(c, 'also: squirrel wins pie contest', 96, 86, 9, '#444'); }, true);
  CX.stop = cell(96, 96, (c) => { R(c, 0, 0, 96, 96, '#c8241a'); TX_(c, 'STOP', 48, 50, 30, '#ffffff', true); });
  CX.bus = cell(96, 64, (c) => { R(c, 0, 0, 96, 64, '#2a6ab0'); TX_(c, 'BUS', 48, 22, 24, '#fff', true); TX_(c, 'route 7 · Acorn Express', 48, 48, 8.5, '#fff'); }, true);
  CX.closed = cell(256, 64, (c) => { R(c, 0, 0, 256, 64, '#f4f4f4'); R(c, 0, 0, 256, 10, '#d8342a'); R(c, 0, 54, 256, 10, '#d8342a'); TX_(c, 'ROAD CLOSED', 128, 32, 30, '#222', true); });
  CX.banner = cell(512, 96, (c) => { R(c, 0, 0, 512, 96, '#2a3a4a'); TX_(c, 'COMING SOON: BEAVER TOWER', 256, 34, 34, '#f2c21a', true); TX_(c, 'a dam fine place to live · hard hats (and tails) must be worn', 256, 70, 17, '#fff'); });
  CX.marquee = cell(384, 80, (c) => { R(c, 0, 0, 384, 80, '#fbf4dc'); TX_(c, 'TONIGHT', 192, 18, 16, '#7a2a10', true); TX_(c, 'THE HOWLERS', 192, 50, 36, '#1a1a1a', true); }, true);
  CX.ticker = cell(512, 48, (c) => { R(c, 0, 0, 512, 48, '#081420'); TX_(c, 'ACRN ▲2.4   PNCN ▼0.8   HZL ▲1.1   CHST ▲0.3   OAK ▲5.0', 256, 25, 21, '#5af08a', true); }, true);
  CX.plaque = cell(96, 64, (c) => { R(c, 0, 0, 96, 64, '#5a4a2a'); R(c, 4, 4, 88, 56, '#b8954a'); TX_(c, 'SIR REGINALD', 48, 16, 10, '#3a2a10', true); TX_(c, 'NUTWORTH', 48, 29, 11, '#3a2a10', true); TX_(c, 'founder. he buried', 48, 44, 7.5, '#3a2a10'); TX_(c, 'the first acorn', 48, 54, 7.5, '#3a2a10'); });
  CX.welcome = cell(512, 160, (c) => { R(c, 0, 0, 512, 160, '#3a6a4a'); c.strokeStyle = '#f4ecd0'; c.lineWidth = 5; c.strokeRect(10, 10, 492, 140); TX_(c, 'WELCOME TO', 256, 40, 24, '#f4ecd0', true); TX_(c, 'ACORNVILLE', 256, 84, 56, '#ffe7a0', true, FSR); TX_(c, 'pop. plenty of nuts · drive slowly, we dig here', 256, 128, 17, '#f4ecd0'); icon(c, 'acorn', 54, 84, 1.6, '#ffe7a0', '#3a6a4a'); icon(c, 'acorn', 458, 84, 1.6, '#ffe7a0', '#3a6a4a'); });
  CX.flagCity = cell(128, 80, (c) => { R(c, 0, 0, 128, 80, '#2f6a4a'); R(c, 0, 30, 128, 20, '#f4ecd0'); icon(c, 'acorn', 40, 40, 1.2, '#8a4a1f', '#f4ecd0'); });
  CX.flagFest = cell(64, 160, (c) => { R(c, 0, 0, 64, 160, '#c8582a'); icon(c, 'acorn', 32, 40, 1.1, '#ffe7a0', '#c8582a'); TX_(c, 'ACORN', 32, 84, 13, '#fff', true); TX_(c, 'FESTIVAL', 32, 102, 11, '#fff', true); TX_(c, 'Oct 3-5', 32, 124, 10, '#ffe7a0'); });
  CX.flagFin = cell(64, 160, (c) => { R(c, 0, 0, 64, 160, '#1c3a5a'); icon(c, 'coin', 32, 40, 1.1, '#e8c25a', '#1c3a5a'); TX_(c, 'FINANCIAL', 32, 88, 10, '#fff', true); TX_(c, 'DISTRICT', 32, 104, 10, '#fff', true); });
  CX.helipad = cell(128, 128, (c) => { R(c, 0, 0, 128, 128, '#5a5e62'); c.strokeStyle = '#f2d23a'; c.lineWidth = 6; c.beginPath(); c.arc(64, 64, 52, 0, PI * 2); c.stroke(); TX_(c, 'H', 64, 68, 64, '#ffffff', true); });
  CX.vertical = cell(64, 320, (c) => { R(c, 0, 0, 64, 320, '#3a1a3a'); c.strokeStyle = '#ffe7a0'; c.lineWidth = 3; c.strokeRect(5, 5, 54, 310); 'MOONLIGHT'.split('').forEach((ch, i) => TX_(c, ch, 32, 26 + i * 33, 28, '#ffe7a0', true)); }, true);
  CX.hours = cell(64, 64, (c) => { R(c, 0, 0, 64, 64, '#fbf8ee'); TX_(c, 'OPEN', 32, 12, 10, '#222', true); ['mon-fri 7-7', 'sat 8-4', 'sun: nap'].forEach((s, i) => TX_(c, s, 32, 28 + i * 12, 7.5, '#333')); });
  CX.hardhat = cell(128, 64, (c) => { R(c, 0, 0, 128, 64, '#f2f2f2'); R(c, 0, 0, 128, 18, '#2a6ab0'); TX_(c, 'SAFETY FIRST', 64, 10, 11, '#fff', true); TX_(c, 'hard hats AND', 64, 32, 11, '#222', true); TX_(c, 'tails must be worn', 64, 48, 11, '#222', true); });
  CX.dog = cell(64, 32, (c) => { R(c, 0, 0, 64, 32, '#8a5a32'); TX_(c, 'REX', 32, 17, 18, '#fff4d8', true); });
  CX.number = cell(32, 32, (c) => { R(c, 0, 0, 32, 32, '#2a3a4a'); TX_(c, '7', 16, 17, 20, '#e8d8a0', true); });
  // street names
  const xn = ['Frost Rd', 'Burrow Blvd', 'Acorn Ave', 'Hazel St', 'Meadow Rd'], zn = ['Bramble Rd', 'Whisker St', 'Nutmeg St', 'Chestnut Ave', 'Harbor Rd'];
  CX.streetX = xn.map((n) => cell(192, 40, (c) => { R(c, 0, 0, 192, 40, '#1f6a3a'); c.strokeStyle = '#fff'; c.lineWidth = 2; c.strokeRect(3, 3, 186, 34); TX_(c, n, 96, 21, 22, '#fff', true); }));
  CX.streetZ = zn.map((n) => cell(192, 40, (c) => { R(c, 0, 0, 192, 40, '#1f6a3a'); c.strokeStyle = '#fff'; c.lineWidth = 2; c.strokeRect(3, 3, 186, 34); TX_(c, n, 96, 21, 22, '#fff', true); }));
  // the mask atlas: a half-size copy, with the window regions painted as glow masks
  const mc = document.createElement('canvas'); mc.width = mc.height = MW; const m = mc.getContext('2d');
  m.drawImage(AT.cv, 0, 0, MW, MW);
  for (const [r, fn] of AT.masks) { m.save(); m.scale(MW / AW, MW / AW); m.translate(r.x, r.y); m.beginPath(); m.rect(0, 0, r.w, r.h); m.clip(); fn(m, r.w, r.h, true, 0, 0); m.restore(); }
  const t = new THREE.CanvasTexture(AT.cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = Math.min(8, HX.renderer.capabilities.getMaxAnisotropy());
  const tm = new THREE.CanvasTexture(mc); tm.encoding = THREE.sRGBEncoding;
  S.tex = t; S.mask = tm;
}

// ---------------------------------------------------------------- the building kit (local frames: a facade is at z = 0, facing +z)
const LITC = [0xffd28a, 0xffc878, 0xffe0a8, 0xfff0d0, 0xffbe70, 0xffd8a0, 0xffd28a, 0xc8dcff];
function glowO(p, o){ if (rnd() < p) { o.glow = rpick(LITC); o.th = rr(0.05, 0.8); o.gi = 1.15; } return o; }
// one window: pane (with a room behind it), jambs, lintel, sill; styles: frame, key, shutter, plain
function win(x, y0, ww, wh, s, st){
  const o = glowO(s.lit === undefined ? 0.45 : s.lit, { uv: rpick(s.wcells || CW) });
  qd(x, y0 + wh / 2, 0.02, ww, wh, 0, 0xffffff, o);
  const tc = s.wtrim || s.trim;
  st = st || s.wst || 'frame';
  if (st === 'plain') { bb(x - ww / 2 - 0.08, x + ww / 2 + 0.08, y0 - 0.1, y0, 0, 0.14, tc); return; }
  const fd = 0.14;
  if (!S.low) { bb(x - ww / 2 - 0.1, x - ww / 2, y0, y0 + wh, 0, fd, tc); bb(x + ww / 2, x + ww / 2 + 0.1, y0, y0 + wh, 0, fd, tc); }
  bb(x - ww / 2 - 0.2, x + ww / 2 + 0.2, y0 + wh, y0 + wh + 0.2, 0, fd + 0.06, s.lintel || tc);
  if (st === 'key') bb(x - 0.13, x + 0.13, y0 + wh - 0.05, y0 + wh + 0.34, 0, fd + 0.12, s.lintel || tc);
  bb(x - ww / 2 - 0.2, x + ww / 2 + 0.2, y0 - 0.1, y0, 0, fd + 0.14, tc);
  if (st === 'shutter') for (const sx of [-1, 1]) box(x + sx * (ww / 2 + 0.42), y0 + wh / 2, 0.05, 0.6, wh, 0.05, s.shutter || 0x3f6a8a, { uv: TX.louver });
  if (s.fbox && rnd() < s.fbox) deco(() => { bb(x - ww / 2, x + ww / 2, y0 - 0.38, y0 - 0.1, 0.05, 0.35, 0x8a5a3a); for (let i = 0; i < 4; i++) shp(T.blob, x - ww / 2 + 0.18 + i * (ww - 0.36) / 3, y0 - 0.02, 0.2, 0.17, 0.14, 0.14, rpick([0xe85a5a, 0xf2d23a, 0xf4f4f4, 0x6aa84a, 0xe88ab0]), { wa: 0.01 }); });
  if (s.wac && rnd() < s.wac) bb(x + ww / 4 - 0.35, x + ww / 4 + 0.35, y0, y0 + 0.42, 0, 0.55, 0xd8d8d0);
}
function balcony(x, y, w, s){
  const rc = s.rail || 0x2f3338, D = 1.0;
  bb(x - w / 2, x + w / 2, y - 0.16, y, 0, D, s.trim);
  bb(x - w / 2, x + w / 2, y + 0.95, y + 1.0, D - 0.05, D, rc);
  for (const sx of [-1, 1]) bb(x + sx * w / 2 - 0.025, x + sx * w / 2 + 0.025, y + 0.95, y + 1.0, 0, D, rc);
  deco(() => { const n = Math.round(w / 0.3); for (let i = 0; i <= n; i++) bb(x - w / 2 + i * w / n - 0.018, x - w / 2 + i * w / n + 0.018, y, y + 0.95, D - 0.045, D - 0.01, rc); for (const sx of [-1, 1]) for (let i = 1; i < 3; i++) bb(x + sx * w / 2 - 0.018, x + sx * w / 2 + 0.018, y, y + 0.95, i * D / 3 - 0.02, i * D / 3 + 0.02, rc); });
  const r = rnd();
  if (r < 0.35) deco(() => { cy(x - w / 2 + 0.3, y, 0.35, 0.16, 0.3, 0xb8643a); shp(T.blob, x - w / 2 + 0.3, y + 0.5, 0.35, 0.28, 0.32, 0.28, 0x4f9a3a, { wa: 0.02 }); });
  else if (r < 0.55) deco(() => { for (let i = 0; i < 3; i++) qd(x - 0.5 + i * 0.5, y + 0.72, D - 0.08, 0.36, 0.45, 0, rpick([0xf4f4f4, 0xe85a5a, 0x5a8ac0, 0xf2d23a]), { wf: (lx, ly) => (0.5 - ly) * 0.08, wq: 2.4 }); });
  else if (r < 0.7) deco(() => { bb(x + 0.2, x + 0.6, y, y + 0.45, 0.3, 0.7, 0x5a7a6a); bb(x + 0.2, x + 0.6, y + 0.45, y + 0.9, 0.62, 0.7, 0x5a7a6a); });
}
function fireEscape(x0, x1, s){
  const ic = 0x2c2f33;
  for (let k = 1; k < s.floors; k++) {
    const y = s.gh + (k - 1) * s.fh;
    bb(x0, x1, y - 0.08, y, 0, 1.25, ic, { uv: TX.grate });
    bb(x0, x1, y + 0.92, y + 0.97, 1.2, 1.25, ic);
    for (const xx of [x0, (x0 + x1) / 2, x1]) bb(xx - 0.03, xx + 0.03, y, y + 0.97, 1.19, 1.25, ic);
    for (const xx of [x0, x1]) bb(xx - 0.03, xx + 0.03, y + 0.92, y + 0.97, 0, 1.25, ic);
    if (k < s.floors - 1) { const len = x1 - x0 - 0.6, a = Math.atan2(s.fh, len); box((x0 + x1) / 2, y + s.fh / 2, 0.6, Math.hypot(len, s.fh), 0.06, 0.55, ic, { uv: TX.grate }, 0, 0, (k & 1) ? a : -a); }
  }
  bb(x1 - 0.5, x1 - 0.46, 2.6, s.gh, 0.95, 0.99, ic); bb(x1 - 0.04, x1, 2.6, s.gh, 0.95, 0.99, ic);
  for (let y = 2.8; y < s.gh; y += 0.35) bb(x1 - 0.5, x1, y, y + 0.03, 0.95, 0.99, ic);
}
function wallLamp(x, y, z, hex){
  bb(x - 0.06, x + 0.06, y - 0.05, y + 0.25, z, z + 0.12, 0x2a2a2a);
  bb(x - 0.11, x + 0.11, y - 0.32, y - 0.02, z + 0.08, z + 0.3, 0xfff0c8, { glow: hex || 0xffcf80, gi: 1.6, th: 0.15 });
  bb(x - 0.14, x + 0.14, y - 0.02, y + 0.04, z + 0.05, z + 0.33, 0x2a2a2a);
  halo(x, y - 0.17, z + 0.25, 0xffcf80, 1);
}
// a shop front across the whole facade: pilasters, glass with the shop inside, door, sign band, awning
function storefront(len, gh, s){
  const sh = s.shopDef, fc = sh.fascia, frc = sh.frame || 0x2f3338;
  const kick = s.kick || shade(fc, 0.8);
  bb(-len / 2, -len / 2 + 0.45, 0, gh, 0, 0.2, s.trim); bb(len / 2 - 0.45, len / 2, 0, gh, 0, 0.2, s.trim);
  bb(-len / 2, len / 2, gh - 1.05, gh, 0, 0.24, fc);
  bb(-len / 2 - 0.05, len / 2 + 0.05, gh - 0.08, gh + 0.06, 0, 0.32, s.trim);
  const sw = Math.min(len - 1.4, 6.6);
  qd(0, gh - 0.52, 0.245, sw, sw * 80 / 384 > 0.8 ? 0.8 : sw * 80 / 384, 0, 0xffffff, { uv: CS[sh.sign], glow: 0xffffff, gi: 0.9, th: rr(0.08, 0.3) });
  const x0 = -len / 2 + 0.45, x1 = len / 2 - 0.45, dw = 1.3;
  const dx = s.doorX !== undefined ? s.doorX : clamp(rpick([-1, 0, 1]) * (len / 2 - 1.6), x0 + 1, x1 - 1);
  bb(x0, x1, 0, 0.55, 0, 0.1, kick);
  const gy0 = 0.55, gy1 = gh - 1.15, segs = [[x0, dx - dw / 2 - 0.1], [dx + dw / 2 + 0.1, x1]];
  for (const [a, b] of segs) {
    if (b - a < 0.3) continue;
    const u0 = (a - x0) / (x1 - x0), u1 = (b - x0) / (x1 - x0);
    qd((a + b) / 2, (gy0 + gy1) / 2, 0.03, b - a, gy1 - gy0, 0, 0xffffff, { mat: 1, uv: sub(CI_[sh.interior], u0, u1, 0, 1), glow: 0xffe8c8, gi: 1.0, th: rr(0.05, 0.25) });
    const n = Math.max(1, Math.round((b - a) / 1.8));
    for (let i = 0; i <= n; i++) { const xx = a + (b - a) * i / n; bb(xx - 0.05, xx + 0.05, gy0, gy1, 0, 0.12, frc); }
  }
  bb(x0, x1, gy1, gy1 + 0.1, 0, 0.12, frc);
  qd(dx, 1.17, 0.02, dw, 2.3, 0, 0xffffff, { mat: 1, uv: CX.doorGlass, glow: 0xffe0b0, gi: 0.8, th: 0.2 });
  bb(dx - dw / 2 - 0.1, dx - dw / 2, 0, 2.4, 0, 0.13, frc); bb(dx + dw / 2, dx + dw / 2 + 0.1, 0, 2.4, 0, 0.13, frc); bb(dx - dw / 2 - 0.1, dx + dw / 2 + 0.1, 2.32, 2.42, 0, 0.13, frc);
  bb(dx - dw / 2 - 0.25, dx + dw / 2 + 0.25, 0, 0.1, 0, 0.5, 0xb8b2a6);
  deco(() => qd(dx + 0.25, 1.55, 0.035, 0.22, 0.22, 0, 0xffffff, { uv: CX.hours }));
  spot(SPOTS.doors, dx, 1.2, 0, 1);
  if (sh.aw !== undefined && sh.aw >= 0) {
    const L = 1.7, drop = 0.7, a = Math.atan2(drop, L), y = gy1 - 0.05;
    box(0, y - drop / 2, L / 2, len - 0.7, 0.05, Math.hypot(L, drop), 0xffffff, { uv: CA[sh.aw] }, 0, a);
    bb(-len / 2 + 0.35, len / 2 - 0.35, y - drop - 0.28, y - drop, L - 0.02, L + 0.02, 0xffffff, { uv: CA[sh.aw] });
    for (const sx of [-1, 1]) bb(sx * (len / 2 - 0.38) - 0.02, sx * (len / 2 - 0.38) + 0.02, y - drop, y, 0, L, 0x2a2a2a);
  } else {
    for (const sx of [-1, 1]) deco(() => wallLamp(sx * (len / 2 - 0.9), gh + 0.4, 0.24, 0xffd890));
  }
  if (sh.blade) deco(() => { const bxp = (dx > 0 ? -1 : 1) * (len / 2 - 0.7); bb(bxp - 0.03, bxp + 0.03, gh + 0.55, gh + 0.62, 0, 1.2, 0x2a2a2a); bb(bxp - 0.04, bxp + 0.04, gh - 0.25, gh + 0.55, 0.3, 1.1, sh.fascia); for (const f of [1, 3]) qd(bxp + (f === 1 ? 0.045 : -0.045), gh + 0.15, 0.7, 0.8, 0.8, f, 0xffffff, { uv: sub(CS[sh.sign], 0.02, 0.21, 0.05, 0.95), glow: 0xffffff, gi: 0.8, th: 0.2 }); });
  return dx;
}
// an apartment entrance: door, surround, canopy, steps and lamps
function entrance(dx, s){
  const tc = s.trim;
  qd(dx, 1.25, 0.03, 1.2, 2.5, 0, s.door || rpick([0x3a5a7a, 0x7a2a2a, 0x2f5a3a, 0x6a4a2a, 0x2a2a2a]), { uv: CX.doorWood });
  bb(dx - 0.85, dx - 0.6, 0, 2.75, 0, 0.2, tc); bb(dx + 0.6, dx + 0.85, 0, 2.75, 0, 0.2, tc);
  bb(dx - 0.95, dx + 0.95, 2.7, 2.95, 0, 0.3, tc);
  if (s.canopy !== false) { bb(dx - 1.1, dx + 1.1, 3.0, 3.12, 0, 1.2, s.canopyCol || 0x2f3338); for (const sx of [-1, 1]) box(dx + sx * 0.95, 2.9, 0.6, 0.05, 0.05, 1.2, 0x2f3338, null, 0, 0.45); }
  bb(dx - 0.95, dx + 0.95, 0, 0.14, 0, 0.6, 0xb8b2a6); bb(dx - 0.95, dx + 0.95, 0, 0.07, 0.6, 1.0, 0xb8b2a6);
  for (const sx of [-1, 1]) wallLamp(dx + sx * 1.15, 2.3, 0.02);
  deco(() => qd(dx, 3.25, 0.03, 0.28, 0.28, 0, 0xffffff, { uv: CX.number }));
  spot(SPOTS.doors, dx, 1.3, 0, 1);
}
function rooftop(w, d, H, s){
  const nx = Math.max(1, Math.floor((w - 2) / 3.2)), nz = Math.max(1, Math.floor((d - 2) / 3.2));
  let tank = !!s.tank;
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const x = -w / 2 + 1 + (i + 0.5) * (w - 2) / nx, z = -d / 2 + 1 + (k + 0.5) * (d - 2) / nz, r = rnd();
    if (tank && r < 0.25) { tank = false; for (const [a, b] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) bb(x + a - 0.06, x + a + 0.06, H, H + 1.6, z + b - 0.06, z + b + 0.06, 0x3a3a3a); cy(x, H + 1.6, z, 1.2, 2.2, 0x9a6a42, { uv: TX.wood }, 12); for (const yy of [2.1, 3.1]) cy(x, H + yy, z, 1.23, 0.07, 0x3a3a3a, null, 12); shp(T.cone, x, H + 4.1, z, 1.3, 0.7, 1.3, 0x5a4a3a); continue; }
    if (r < 0.32) { bb(x - 0.7, x + 0.7, H, H + 1.0, z - 0.55, z + 0.55, 0xc8c8c0); cy(x, H + 1.0, z, 0.4, 0.06, 0x3a3a3a, null, 8); bb(x - 0.72, x + 0.72, H + 0.2, H + 0.75, z + 0.55, z + 0.58, 0x8a8a84, { uv: TX.louver }); }
    else if (r < 0.48) { cy(x, H, z, 0.18, 1.1, 0x9a9a9a, null, 6); cy(x, H + 1.1, z, 0.28, 0.12, 0x7a7a7a, null, 6); }
    else if (r < 0.56) { bb(x - 1.1, x + 1.1, H, H + 2.5, z - 1.1, z + 1.1, s.wall); bb(x - 1.25, x + 1.25, H + 2.5, H + 2.65, z - 1.25, z + 1.25, s.trim); qd(x, H + 1.05, z + 1.11, 0.9, 2.0, 0, 0x5a5048, { uv: CX.doorWood }); }
    else if (r < 0.62) { cy(x, H, z, 0.05, 1.2, 0x888888, null, 4); shp(T.cone, x, H + 1.35, z, 0.45, 0.25, 0.45, 0xe8e8e8, null, 0, 0.6); }
    else if (r < 0.7) { bb(x - 0.8, x + 0.8, H, H + 0.4, z - 0.6, z + 0.6, 0x8aa8b8, { mat: 1 }); }
  }
}
function prep(s){
  s.floors = s.floors || 3; s.fh = s.fh || 3.1;
  s.gh = s.gh || (s.ground === 'shop' ? 4.3 : s.fh);
  s.trim = s.trim || 0xefe6d6;
  s.H = s.gh + (s.floors - 1) * s.fh;
  if (s.shop) s.shopDef = SHOPS[s.shop];
  return s;
}
// a whole building: walls, foundation, floor bands, cornice, parapet, windows, ground floor, rooftop, collider
function bldg(s){
  prep(s);
  const w = s.w, d = s.d, hw = w / 2, hd = d / 2, H = s.H, tex = s.tex || TX.stucco, ts = s.ts || 2.5, wall = s.wall;
  pushF(s.x, 0, s.z, s.rot);
  tiles(0, -hw, hw, 0, H, hd, tex, wall, ts); tiles(2, -hw, hw, 0, H, -hd, tex, wall, ts);
  tiles(1, -hd, hd, 0, H, hw, tex, wall, ts); tiles(3, -hd, hd, 0, H, -hw, tex, wall, ts);
  bb(-hw - 0.08, hw + 0.08, 0, 0.5, -hd - 0.08, hd + 0.08, s.base || 0x8a8378);
  if (s.bands !== false) for (let k = 1; k < s.floors; k++) { const y = s.gh + (k - 1) * s.fh; bb(-hw - 0.07, hw + 0.07, y - 0.14, y + 0.04, -hd - 0.07, hd + 0.07, s.band || s.trim); }
  const roof = s.roof || 'flat';
  if (roof === 'flat') {
    tiles(4, -hw, hw, -hd, hd, H + 0.01, TX.roof, s.roofCol || 0x9a958e, 6);
    bb(-hw - 0.3, hw + 0.3, H - 0.4, H, -hd - 0.3, hd + 0.3, s.trim);
    bb(-hw - 0.14, hw + 0.14, H - 0.7, H - 0.4, -hd - 0.14, hd + 0.14, s.band || shade(s.trim, 0.85));
    const pc = s.parapet || wall;
    bb(-hw, hw, H, H + 0.75, hd - 0.25, hd, pc); bb(-hw, hw, H, H + 0.75, -hd, -hd + 0.25, pc);
    bb(-hw, -hw + 0.25, H, H + 0.75, -hd, hd, pc); bb(hw - 0.25, hw, H, H + 0.75, -hd, hd, pc);
    bb(-hw - 0.05, hw + 0.05, H + 0.75, H + 0.85, hd - 0.3, hd + 0.05, s.trim);
    { const mu = S.mute; if (S.low) S.mute = true; rooftop(w, d, H, s); S.mute = mu; }
  } else if (roof === 'mansard') {
    const mh = 2.6;
    shp(T.frust, 0, H + mh / 2, 0, w + 0.3, mh, d + 0.3, s.roofCol || 0x4a5058);
    tiles(4, -hw * 0.78, hw * 0.78, -hd * 0.78, hd * 0.78, H + mh, TX.roof, 0x8a8580, 6);
    bb(-hw - 0.3, hw + 0.3, H - 0.35, H, -hd - 0.3, hd + 0.3, s.trim);
    const n = Math.max(1, Math.floor(w / 3.4));
    for (let i = 0; i < n; i++) { const x = -hw + (i + 0.5) * w / n; bb(x - 0.55, x + 0.55, H + 0.3, H + 1.8, hd - 0.4, hd - 0.05, s.trim); qd(x, H + 1.0, hd - 0.03, 0.7, 1.0, 0, 0xffffff, glowO(0.4, { uv: rpick(CW) })); shp(T.prism, x, H + 1.8, hd - 0.4, 1.3, 0.5, 0.8, s.roofCol || 0x4a5058, null, HP); }
    s.H2 = H + mh;
  } else if (roof === 'gable') {
    const rh = Math.min(d * 0.35, 3.2);
    shp(T.prism, 0, H, 0, w, rh, d, wall);
    roofSlabs(w, d, H, rh, s.roofCol || 0x7a4a3a, TX.rooftile);
    s.H2 = H + rh;
  }
  // windows on every face
  const lens = [w, d, w, d], fr = [[0, hd, 0], [hw, 0, HP], [0, -hd, PI], [-hw, 0, -HP]];
  for (let f = 0; f < 4; f++) {
    if (s.blank && s.blank[f]) continue;
    pushF(f === 1 ? hw : f === 3 ? -hw : 0, 0, f === 0 ? hd : f === 2 ? -hd : 0, fr[f][2]);
    faceDetail(f, lens[f], s);
    popF();
  }
  if (s.extra) s.extra(s);
  col(-hw, hw, -hd, hd, (s.H2 || H) + 0.8);
  popF();
}
function roofSlabs(w, d, H, rh, rc, tex){
  const hd = d / 2, ov = 0.45, a = Math.atan2(rh, hd), L = Math.hypot(hd, rh) + ov;
  for (const sz of [1, -1]) {
    const cz = sz * (hd - (L * Math.cos(a)) / 2 + ov * Math.cos(a) * 0) , cyy = H + rh - (L / 2) * Math.sin(a);
    pushF(0, cyy, sz * ((L / 2) * Math.cos(a)), sz > 0 ? 0 : PI, a);
    bb(-w / 2 - 0.35, w / 2 + 0.35, -0.12, 0, -L / 2, L / 2, shade(rc, 0.7));
    tiles(4, -w / 2 - 0.35, w / 2 + 0.35, -L / 2, L / 2, 0.005, tex, rc, 1.6);
    popF();
    void cz;
  }
  bb(-w / 2 - 0.35, w / 2 + 0.35, H + rh - 0.05, H + rh + 0.12, -0.12, 0.12, shade(rc, 0.8));
}
function faceDetail(f, len, s){
  const bay = s.bay || 3.1, n = Math.max(1, Math.floor((len - 0.6) / bay)), sp = len / n;
  const ww = s.ww || Math.min(1.25, sp * 0.46);
  const minY = s.minY ? s.minY[f] || 0 : 0;
  let groundDone = false;
  if (f === 0) {
    if (s.ground === 'shop') { storefront(len, s.gh, s); groundDone = true; }
    else if (s.ground === 'door') { const dx = s.doorX !== undefined ? s.doorX : (n > 1 && (n & 1) === 0 ? 0 : -len / 2 + sp * (Math.floor(n / 2) + 0.5)); entrance(dx, s); s._dx = dx; }
    else if (s.ground && s.ground.call) { s.ground(len, s); groundDone = true; }
  }
  if (f === 2 && s.backDoor !== false && len > 6) { qd(-len / 2 + 1.6, 1.1, 0.02, 1.0, 2.2, 0, 0x6a6e72, { uv: CX.doorWood }); bb(-len / 2 + 0.9, -len / 2 + 2.3, 2.3, 2.4, 0, 0.6, 0x3a3a3a); wallLamp(-len / 2 + 1.6, 2.6, 0.02, 0xfff0d0); }
  const fireF = s.fire === f;
  for (let k = 0; k < s.floors; k++) {
    const y = k === 0 ? 0 : s.gh + (k - 1) * s.fh, fh = k === 0 ? s.gh : s.fh;
    if (k === 0 && (groundDone || (f === 0 && s.ground === 'none'))) continue;
    for (let i = 0; i < n; i++) {
      const x = -len / 2 + sp * (i + 0.5);
      const y0 = y + (k === 0 ? 0.95 : 0.85), wh = s.wh || Math.max(1.1, fh - 1.55);
      if (y0 < minY + 0.3) continue;
      if (k === 0 && f === 0 && s._dx !== undefined && Math.abs(x - s._dx) < 1.3) continue;
      if (k === 0 && f === 2 && x < -len / 2 + 2.6 && s.backDoor !== false && len > 6) continue;
      if (f === 0 && k > 0 && s.balc && rnd() < s.balc) {
        qd(x, y + (fh - 0.5) / 2, 0.02, ww + 0.2, fh - 0.55, 0, 0xffffff, glowO(s.lit === undefined ? 0.45 : s.lit, { uv: rpick(CW) }));
        bb(x - ww / 2 - 0.2, x + ww / 2 + 0.2, y + fh - 0.55, y + fh - 0.4, 0, 0.16, s.trim);
        balcony(x, y, Math.min(sp - 0.4, 2.6), s);
        continue;
      }
      if (S.low && f === 2) { const mu = S.mute; S.mute = true; win(x, y0, ww, wh, s, 'plain'); S.mute = mu; } else win(x, y0, ww, wh, s, f === 2 ? 'plain' : null);
    }
  }
  if (fireF && s.floors > 2) fireEscape(-len / 2 + sp * 0.5 - 1.3, -len / 2 + sp * 1.5 + 1.0, s);
  if (f === 0 && s.signTop) qd(0, s.H - 1.6, 0.06, Math.min(len - 1, 9), Math.min(len - 1, 9) * 80 / 384, 0, 0xffffff, { uv: CS[s.signTop], glow: 0xffffff, gi: 1, th: 0.2 });
}
const SHOPS = {
  bakery: { sign: 'bakery', interior: 'bakery', fascia: 0x6b3a1f, aw: 0, blade: 1 },
  cafe: { sign: 'cafe', interior: 'cafe', fascia: 0x2f4a3a, aw: 1 },
  books: { sign: 'books', interior: 'books', fascia: 0x33406a, aw: 2, blade: 1 },
  grocer: { sign: 'grocer', interior: 'grocer', fascia: 0x3f6f3a, aw: 1 },
  toys: { sign: 'toys', interior: 'toys', fascia: 0xe3a531, aw: 3 },
  barber: { sign: 'barber', interior: 'barber', fascia: 0x1f2f4f, aw: -1, blade: 1 },
  laundry: { sign: 'laundry', interior: 'laundry', fascia: 0x8ac0d8, aw: 6 },
  diner: { sign: 'diner', interior: 'diner', fascia: 0xa8362a, aw: 0 },
  bistro: { sign: 'bistro', interior: 'bistro', fascia: 0x2a2a3a, aw: 4 },
  florist: { sign: 'florist', interior: 'florist', fascia: 0xf0d060, aw: 3 },
  hardware: { sign: 'hardware', interior: 'hardware', fascia: 0x2a5a8a, aw: 2 },
  cheese: { sign: 'cheese', interior: 'cheese', fascia: 0xf2c84a, aw: 5, blade: 1 },
  pharmacy: { sign: 'pharmacy', interior: 'pharmacy', fascia: 0x2a6a5a, aw: -1 },
  dept: { sign: 'dept', interior: 'dept', fascia: 0x1f2a3a, aw: 4 },
  juice: { sign: 'juice', interior: 'juice', fascia: 0x6fb844, aw: 1 },
  minimart: { sign: 'minimart', interior: 'grocer', fascia: 0xc8503a, aw: 0 }
};
// a glass office tower on a stone podium
function tower(s){
  const w = s.w, d = s.d, hw = w / 2, hd = d / 2, P = s.podium || 7.5, fh = 3.6, H = P + s.floors * fh;
  pushF(s.x, 0, s.z, s.rot || 0);
  const pw = hw + 1.2, pd = hd + 1.2, stone = s.stone || 0xd8d4cc;
  // podium: stone piers and a glass lobby
  tiles(1, -pd, pd, 0, P, pw, TX.stone, stone, 2.5); tiles(3, -pd, pd, 0, P, -pw, TX.stone, stone, 2.5); tiles(2, -pw, pw, 0, P, -pd, TX.stone, stone, 2.5);
  bb(-pw, pw, P - 1.6, P, pd - 0.1, pd + 0.1, stone);
  qd(0, (P - 1.6) / 2, pd - 0.6, 2 * pw - 1, P - 1.6, 0, 0xffffff, { mat: 1, uv: CI_.lobby, glow: 0xfff0d8, gi: 0.9, th: 0.1 });
  tiles(4, -pw, pw, pd - 0.6, pd, P - 1.6, TX.plaza, stone, 3);
  for (let i = 0; i <= 5; i++) { const x = -pw + 0.4 + i * (2 * pw - 0.8) / 5; bb(x - 0.35, x + 0.35, 0, P - 1.6, pd - 0.6, pd, stone); }
  bb(-pw, pw, 0, 0.12, pd - 0.6, pd + 1.2, 0xb8b4ac);
  // a revolving door
  cy(0, 0, pd - 0.2, 1.1, 2.6, 0x9ab8c8, { mat: 1 }, 12); cy(0, 2.6, pd - 0.2, 1.2, 0.25, 0x5a5a5a, null, 12);
  spot(SPOTS.doors, 0, pd + 1.4, 0, 1);
  bb(-pw - 0.3, pw + 0.3, P, P + 0.4, -pd - 0.3, pd + 0.3, shade(stone, 0.9));
  tiles(4, -pw, pw, -pd, pd, P + 0.41, TX.plaza, 0xb8b4ac, 4);
  if (s.sign) qd(0, P - 0.8, pd + 0.11, Math.min(2 * pw - 2, 8), Math.min(2 * pw - 2, 8) * 80 / 384, 0, 0xffffff, { uv: CS[s.sign], glow: 0xffffff, gi: 1, th: 0.15 });
  // the glass tower
  const glass = s.glass || 0xffffff, frame = s.frame || 0x3a4650;
  const pan = 3.0;
  for (let f = 0; f < 4; f++) {
    const len = f & 1 ? d : w, n = Math.max(2, Math.round(len / pan)), sp = len / n;
    pushF(f === 1 ? hw : f === 3 ? -hw : 0, 0, f === 0 ? hd : f === 2 ? -hd : 0, [0, HP, PI, -HP][f]);
    for (let k = 0; k < s.floors; k++) {
      const y = P + 0.4 + k * fh, floorLit = rnd() < 0.6;
      for (let i = 0; i < n; i++) { const o = { mat: 1, uv: rpick(CO) }; if (floorLit && rnd() < 0.8) { o.glow = rpick([0xe8f0ff, 0xfff4e0, 0xdfe8f4]); o.gi = 0.9; o.th = rr(0.1, 0.9); } qd(-len / 2 + sp * (i + 0.5), y + fh / 2, 0, sp, fh, 0, glass, o); }
    }
    for (let i = 0; i <= n; i++) bb(-len / 2 + i * sp - 0.08, -len / 2 + i * sp + 0.08, P + 0.4, H + 0.4, 0, 0.28, frame);
    popF();
  }
  for (let k = 0; k <= s.floors; k++) { const y = P + 0.4 + k * fh; bb(-hw - 0.06, hw + 0.06, y - 0.16, y + 0.12, -hd - 0.06, hd + 0.06, frame); }
  // crown
  bb(-hw - 0.2, hw + 0.2, H + 0.4, H + 1.6, -hd - 0.2, hd + 0.2, frame);
  bb(-hw - 0.25, hw + 0.25, H + 1.0, H + 1.2, -hd - 0.25, hd + 0.25, 0xfff4d8, { glow: s.crown || 0xffe0a0, gi: 1.4, th: 0.1 });
  tiles(4, -hw, hw, -hd, hd, H + 1.61, TX.roof, 0x8a8a8a, 6);
  bb(-hw * 0.5, hw * 0.5, H + 1.6, H + 4.0, -hd * 0.5, hd * 0.5, shade(frame, 1.3));
  if (s.helipad) { cy(0, H + 4.0, 0, Math.min(hw, hd) * 0.5, 0.15, 0x5a5e62); qd(0, H + 4.16, 0, Math.min(w, d) * 0.5, Math.min(w, d) * 0.5, 4, 0xffffff, { uv: CX.helipad }); }
  else { cy(hw * 0.3, H + 4.0, -hd * 0.2, 0.12, 9, 0xb8b8b8, null, 6); beacon(hw * 0.3, H + 13.1, -hd * 0.2); }
  beacon(hw, H + 1.7, hd); beacon(-hw, H + 1.7, -hd);
  if (s.ticker) { bb(-hw - 0.4, hw + 0.4, P + 0.5, P + 1.4, hd, hd + 0.4, 0x081420); qd(0, P + 0.95, hd + 0.41, w, 0.8, 0, 0xffffff, { uv: CX.ticker, glow: 0x9affb0, gi: 1.2, th: 0.02 }); }
  if (s.topSign) for (const f of [0, 2]) { pushF(0, 0, f ? -hd - 0.3 : hd + 0.3, f ? PI : 0); qd(0, H - 1.4, 0, w * 0.8, w * 0.8 * 80 / 384, 0, 0xffffff, { uv: CS[s.topSign], glow: 0xffffff, gi: 1.1, th: 0.1 }); popF(); }
  col(-pw, pw, -pd, pd, P + 0.5); col(-hw, hw, -hd, hd, H + 2);
  popF();
}
function beacon(x, y, z){ wpt(x, y, z); S.tl.push({ x: _v.x, y: _v.y, z: _v.z, yaw: 0, kind: 3 }); }
// a small house: siding, gable roof with overhang, porch, shutters, chimney
function house(s){
  const w = s.w, d = s.d, hw = w / 2, hd = d / 2, H = s.floors === 2 ? 5.6 : 3.2, wall = s.wall, tc = s.trim || 0xfaf6ee;
  pushF(s.x, 0, s.z, s.rot);
  bb(-hw - 0.1, hw + 0.1, 0, 0.45, -hd - 0.1, hd + 0.1, 0x9a9288);
  tiles(0, -hw, hw, 0.45, H, hd, TX.siding, wall, 2); tiles(2, -hw, hw, 0.45, H, -hd, TX.siding, wall, 2);
  tiles(1, -hd, hd, 0.45, H, hw, TX.siding, wall, 2); tiles(3, -hd, hd, 0.45, H, -hw, TX.siding, wall, 2);
  for (const [x, z] of [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd]]) bb(x - 0.1, x + 0.1, 0.45, H, z - 0.1, z + 0.1, tc);
  bb(-hw - 0.12, hw + 0.12, H - 0.2, H, -hd - 0.12, hd + 0.12, tc);
  const rh = d * 0.36;
  shp(T.prism, 0, H, 0, w, rh, d, wall);
  roofSlabs(w, d, H, rh, s.roof, TX.shingle);
  bb(hw * 0.45 - 0.4, hw * 0.45 + 0.4, H, H + rh + 1.0, -hd * 0.3 - 0.4, -hd * 0.3 + 0.4, 0xa85b45, { uv: TX.brick });
  bb(hw * 0.45 - 0.48, hw * 0.45 + 0.48, H + rh + 1.0, H + rh + 1.15, -hd * 0.3 - 0.48, -hd * 0.3 + 0.48, 0x5a5550);
  const ss = { trim: tc, shutter: s.shutter, lit: 0.55, fbox: 0.7 };
  pushF(0, 0, hd, 0);
  qd(0, 1.3, 0.02, 1.1, 2.2, 0, s.door, { uv: CX.doorWood });
  bb(-0.7, -0.55, 0.45, 2.6, 0, 0.12, tc); bb(0.55, 0.7, 0.45, 2.6, 0, 0.12, tc); bb(-0.75, 0.75, 2.5, 2.7, 0, 0.16, tc);
  for (const sx of [-1, 1]) win(sx * (hw * 0.55 + 0.3), 1.2, 1.1, 1.4, ss, 'shutter');
  if (s.floors === 2) for (const sx of [-1, 0, 1]) win(sx * hw * 0.62, 3.6, 1.0, 1.3, ss, 'shutter');
  // the porch
  bb(-1.9, 1.9, 0, 0.16, 0, 2.0, 0xa08a6a, { uv: TX.planks }); bb(-1.0, 1.0, 0, 0.08, 2.0, 2.5, 0xa8a298);
  for (const sx of [-1, 1]) { cy(sx * 1.75, 0.16, 1.85, 0.08, 2.5, tc, null, 6); bb(sx * 1.75 - 0.03, sx * 1.75 + 0.03, 0.16, 0.95, 0.1, 1.85, tc); }
  box(0, 2.82, 1.05, 4.1, 0.12, 2.3, s.roof, null, 0, 0.18);
  wallLamp(0.95, 2.2, 0.02);
  bb(-0.2, 0.2, 2.75, 2.97, 0.05, 0.08, 0xffffff, { uv: CX.number });
  popF();
  spot(SPOTS.doors, 0, hd + 2.7, 0, 1);
  pushF(hw, 0, 0, HP); win(0, 1.2, 1.1, 1.4, ss, 'frame'); if (s.floors === 2) win(0, 3.6, 1.0, 1.3, ss, 'frame'); popF();
  pushF(-hw, 0, 0, -HP); win(0, 1.2, 1.1, 1.4, ss, 'frame'); popF();
  pushF(0, 0, -hd, PI); for (const sx of [-1, 1]) win(sx * hw * 0.5, 1.2, 1.0, 1.3, ss, 'plain'); qd(0, 1.1, 0.02, 0.9, 2.1, 0, s.door, { uv: CX.doorWood }); popF();
  col(-hw, hw, -hd, hd, H + rh);
  popF();
}
// a warehouse: corrugated walls, sawtooth roof with north lights, loading docks
function warehouse(s){
  const w = s.w, d = s.d, hw = w / 2, hd = d / 2, H = s.h || 8, wall = s.wall;
  pushF(s.x, 0, s.z, s.rot);
  tiles(0, -hw, hw, 1.2, H, hd, TX.corr, wall, 3); tiles(2, -hw, hw, 1.2, H, -hd, TX.corr, wall, 3);
  tiles(1, -hd, hd, 1.2, H, hw, TX.corr, wall, 3); tiles(3, -hd, hd, 1.2, H, -hw, TX.corr, wall, 3);
  bb(-hw - 0.05, hw + 0.05, 0, 1.2, -hd - 0.05, hd + 0.05, 0xb5b0a5, { uv: TX.concrete });
  bb(-hw - 0.2, hw + 0.2, H - 0.25, H, -hd - 0.2, hd + 0.2, shade(wall, 0.75));
  const n = Math.max(2, Math.round(w / 6)), tw = w / n;
  for (let i = 0; i < n; i++) {
    const x = -hw + tw * (i + 0.5);
    shp(T.wedge, x, H, 0, d, 2.2, tw, shade(wall, 0.9), null, HP);
    qd(x + tw / 2 + 0.02, H + 1.1, 0, d - 0.6, 1.6, 1, 0xffffff, { mat: 1, uv: CO[4], glow: 0xfff0d0, gi: 0.6, th: rr(0.2, 0.6) });
  }
  // docks on the front
  pushF(0, 0, hd, 0);
  const nd = s.docks || 3, dsp = (w - 4) / nd;
  bb(-hw + 1, hw - 1, 0, 1.2, 0, 2.2, 0xa8a398, { uv: TX.concrete });
  bb(-hw + 1, hw - 1, 1.1, 1.22, 2.1, 2.25, 0xf2c21a);
  for (let i = 0; i < nd; i++) {
    const x = -hw + 2 + dsp * (i + 0.5);
    qd(x, 1.2 + 1.6, 0.03, 3.0, 3.2, 0, s.door || 0xc8c8c0, { uv: TX.rollup });
    bb(x - 1.7, x - 1.5, 1.2, 4.6, 0, 0.3, 0x2a2a2a); bb(x + 1.5, x + 1.7, 1.2, 4.6, 0, 0.3, 0x2a2a2a); bb(x - 1.7, x + 1.7, 4.4, 4.7, 0, 0.3, 0x2a2a2a);
    for (const sx of [-1, 1]) bb(x + sx * 1.2 - 0.15, x + sx * 1.2 + 0.15, 0.6, 1.1, 2.2, 2.45, 0x1a1a1a);
    wallLamp(x, 5.6, 0.02, 0xfff0d0);
  }
  qd(0, H - 1.6, 0.06, Math.min(w - 4, 12), Math.min(w - 4, 12) * 80 / 384, 0, 0xffffff, { uv: CS[s.sign], glow: 0xffffff, gi: 0.9, th: 0.2 });
  popF();
  pushF(0, 0, -hd, PI); qd(0, H - 1.6, 0.06, Math.min(w - 4, 12), Math.min(w - 4, 12) * 80 / 384, 0, 0xffffff, { uv: CS[s.sign], glow: 0xffffff, gi: 0.9, th: 0.2 }); qd(-hw + 2, 1.1, 0.02, 1, 2.2, 0, 0x5a6a7a, { uv: CX.doorWood }); wallLamp(-hw + 2, 2.6, 0.02); popF();
  for (let i = 0; i < 3; i++) { cy(-hw + 3 + i * (w - 6) / 2, H + 2.2, -hd + 2, 0.35, 1.0, 0x9a9a9a, null, 8); shp(T.cone, -hw + 3 + i * (w - 6) / 2, H + 3.4, -hd + 2, 0.5, 0.4, 0.5, 0x7a7a7a); }
  col(-hw, hw, -hd, hd, H + 2.2); col(-hw + 1, hw - 1, hd, hd + 2.2, 1.2);
  popF();
}

// ---------------------------------------------------------------- breakable street furniture
// When the vehicles module is there (HX.props.add), lamps, signs, hydrants, bins, benches... are its props
// (it builds, collides and breaks them); this file then only adds what they light at night. Placement
// doesn't depend on the quality setting, so every page has the same props.
function frameYaw(){ const e = FR.elements; return Math.atan2(e[8], e[10]); }
function prop(kind, x, z, yaw, opts){
  const P = HX.props; if (!P || typeof P.add !== 'function') return null;
  wpt(x, 0, z); const px = _v.x, pz = _v.z;
  try { const h = P.add(kind, px, pz, (yaw || 0) + frameYaw(), opts || {}); if (!h) return null; S.props++; return h; }
  catch (e) { if (S.warned++ < 8) console.warn('HeistCity: props.add ' + kind, e); return null; }
}
// a broken lamp's halo and pool of light go out
function lightOff(set, hi, pi){
  const L = S.light[set]; if (!L) return;
  if (hi >= 0 && L.pts) { const a = L.pts.geometry.attributes.color; a.array.fill(0, hi * 3, hi * 3 + 3); a.needsUpdate = true; }
  if (pi >= 0 && L.pool) { const a = L.pool.geometry.attributes.position; for (let k = 0; k < 4; k++) a.array[pi * 12 + k * 3 + 1] = -60; a.needsUpdate = true; }
}
function onBreak(h, fn){ const was = h.onBreak; h.onBreak = function () { try { fn(); } catch (e) { /* nothing */ } if (typeof was === 'function') return was.apply(this, arguments); }; }

// ---------------------------------------------------------------- props (world position, yaw = the way it faces; local -z is the front)
const LEAF = [0x4f9a3a, 0x5fa843, 0x3f8a3a, 0x6ab04a, 0x4a9040];
const AUTUMN = [0xd9a03a, 0xc8662e, 0xe0b84a];
function tree(x, z, s, kind, collide){
  kind = kind || 'round';
  pushF(x, 0, z, rr(0, PI * 2));
  const th = 2.2 * s;
  cy(0, 0, 0, 0.16 * s, th + 0.6 * s, 0x6b4a2e, null, 6);
  const sw = { wa: 0.06 * s, wq: rr(1.0, 1.5) };
  if (kind === 'pine') { for (let i = 0; i < 3; i++) shp(T.cone6, 0, th * 0.6 + i * 1.15 * s + 0.9 * s, 0, (1.7 - i * 0.45) * s, 1.9 * s, (1.7 - i * 0.45) * s, rpick([0x2f6a3a, 0x3a7a42, 0x2a5f34]), sw); }
  else if (kind === 'lolli') shp(T.ball, 0, th + 1.1 * s, 0, 1.3 * s, 1.5 * s, 1.3 * s, rpick(LEAF), sw);
  else {
    const fall = rnd() < 0.18, pal = fall ? AUTUMN : LEAF;
    for (let i = 0; i < 3; i++) shp(T.blob, rr(-0.6, 0.6) * s, th + rr(0.6, 1.6) * s, rr(-0.6, 0.6) * s, rr(1.1, 1.5) * s, rr(0.95, 1.3) * s, rr(1.1, 1.5) * s, rpick(pal), sw);
    if (fall) deco(() => { for (let i = 0; i < 10; i++) qdr(rr(-2.2, 2.2), 0.1, rr(-2.2, 2.2), 0.14, 0.1, rr(0, 6), -HP, rpick(AUTUMN), { ns: 1 }); });
  }
  popF();
  if (collide !== false) addWorld(x - 0.3 * s, x + 0.3 * s, z - 0.3 * s, z + 0.3 * s, 3);
}
function shrub(x, z, s, hex){ shp(T.blob, x, 0.35 * s + 0.08, z, 0.6 * s, 0.5 * s, 0.6 * s, hex || rpick(LEAF), { wa: 0.02 }); }
function lamp(x, z, yaw, style){
  const ph = prop('lamp', x, z, yaw, { style: style || 0 });
  if (ph) {
    pushF(x, 0, z, yaw);
    const hi = style === 1 ? halo(0, 3.9, 0, 0xffc070, 1) : halo(0, 6.15, -1.95, 0xffd28a, 1.4), pi = style === 1 ? pool(0, 0, 3.6) : pool(0, -1.9, 4.6);
    popF();
    const set = S.wmode ? 'w' : 'c'; onBreak(ph, () => lightOff(set, hi, pi));
    return ph;
  }
  pushF(x, 0, z, yaw);
  if (style === 1) {
    cy(0, 0, 0, 0.17, 0.55, 0x2a3530, null, 8); cy(0, 0, 0, 0.07, 3.6, 0x2a3530, null, 8);
    bb(-0.2, 0.2, 3.55, 3.62, -0.2, 0.2, 0x2a3530);
    bb(-0.16, 0.16, 3.62, 4.15, -0.16, 0.16, 0xfff0c8, { glow: 0xffc070, gi: 1.6, th: 0.12 });
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bb(a * 0.17 - 0.02, a * 0.17 + 0.02, 3.62, 4.15, b * 0.17 - 0.02, b * 0.17 + 0.02, 0x2a3530);
    shp(T.pyr, 0, 4.3, 0, 0.5, 0.32, 0.5, 0x2a3530); shp(T.ball, 0, 4.5, 0, 0.06, 0.06, 0.06, 0x2a3530);
    halo(0, 3.9, 0, 0xffc070, 1); pool(0, 0, 3.6);
  } else {
    cy(0, 0, 0, 0.2, 0.55, 0x3a3f46, null, 8); cy(0, 0, 0, 0.09, 6.6, 0x50565e, null, 8);
    bb(-0.05, 0.05, 6.4, 6.52, -1.8, 0, 0x50565e);
    bb(-0.22, 0.22, 6.32, 6.56, -2.3, -1.6, 0x3a3f46);
    bb(-0.17, 0.17, 6.26, 6.32, -2.2, -1.7, 0xfff4d8, { glow: 0xffd890, gi: 1.8, th: 0.1 });
    halo(0, 6.15, -1.95, 0xffd28a, 1.4); pool(0, -1.9, 4.6);
    if (style === 2 || style === 3) { bb(-0.02, 0.02, 3.4, 5.0, 0.05, 0.75, 0x50565e); qd(0.03, 4.2, 0.42, 0.62, 1.5, 1, 0xffffff, { uv: style === 2 ? CX.flagFin : CX.flagFest, wf: (lx, ly) => (lx + 0.5) * 0.06, wq: 2.6 }); qd(-0.03, 4.2, 0.42, 0.62, 1.5, 3, 0xffffff, { uv: style === 2 ? CX.flagFin : CX.flagFest, wf: (lx, ly) => (0.5 - lx) * 0.06, wq: 2.6 }); }
  }
  popF();
  addWorld(x - 0.15, x + 0.15, z - 0.15, z + 0.15, 3);
}
function bench(x, z, yaw, cup){
  if (prop('bench', x, z, yaw, { cup: !!cup })) { benchSpot(x, z, yaw); return; }
  pushF(x, 0, z, yaw);
  const wd = 0x9a6a42, ir = 0x2f3338;
  for (let i = 0; i < 3; i++) bb(-0.9, 0.9, 0.42, 0.47, -0.22 + i * 0.16, -0.09 + i * 0.16, wd, { uv: TX.wood });
  for (let i = 0; i < 2; i++) box(0, 0.62 + i * 0.18, 0.31, 1.8, 0.12, 0.04, wd, { uv: TX.wood }, 0, -0.15);
  for (const sx of [-1, 1]) { bb(sx * 0.8 - 0.03, sx * 0.8 + 0.03, 0, 0.45, -0.22, 0.2, ir); bb(sx * 0.8 - 0.03, sx * 0.8 + 0.03, 0.45, 0.95, 0.25, 0.33, ir); bb(sx * 0.8 - 0.035, sx * 0.8 + 0.035, 0.62, 0.66, -0.2, 0.3, ir); }
  if (cup) { cy(0.4, 0.47, -0.05, 0.04, 0.12, 0xf4f0e6, null, 8); cy(0.4, 0.59, -0.05, 0.045, 0.02, 0x3a3a3a, null, 8); cy(0.4, 0.5, -0.05, 0.043, 0.05, 0xa8743a, null, 8); }
  popF();
  benchSpot(x, z, yaw);
}
function benchSpot(x, z, yaw){
  if (S.wmode) return;
  spot(SPOTS.benches, x, z, -Math.sin(yaw), -Math.cos(yaw)); SPOTS.benches[SPOTS.benches.length - 1].x = Math.round(x * 100) / 100; SPOTS.benches[SPOTS.benches.length - 1].z = Math.round(z * 100) / 100;
}
function hydrant(x, z, hex){
  hex = hex || 0xd8402e;
  if (prop('hydrant', x, z, 0, { color: hex })) return;
  cy(x, 0.08, z, 0.17, 0.1, shade(hex, 0.8), null, 6); cy(x, 0.18, z, 0.13, 0.55, hex, null, 6); cy(x, 0.73, z, 0.16, 0.06, shade(hex, 0.8), null, 6);
  shp(T.hemiLo, x, 0.78, z, 0.12, 0.12, 0.12, hex); cyr(x, 0.48, z, 0.06, 0.4, shade(hex, 0.85), null, 4, 0, 0, HP);
  addWorld(x - 0.2, x + 0.2, z - 0.2, z + 0.2, 0.8);
}
function meter(x, z, yaw){ if (prop('meter', x, z, yaw)) return; pushF(x, 0, z, yaw); cy(0, 0, 0, 0.04, 1.15, 0x4a4e54, null, 4); bb(-0.1, 0.1, 1.1, 1.42, -0.08, 0.08, 0x6a7078); shp(T.hemiLo, 0, 1.42, 0, 0.1, 0.08, 0.08, 0x6a7078); qd(0, 1.3, -0.085, 0.12, 0.1, 2, 0xc8e0d8); popF(); }
function bin(x, z){ if (prop('bin', x, z, 0)) return; cy(x, 0.08, z, 0.26, 0.85, 0x2f5a3a, null, 8); cy(x, 0.75, z, 0.28, 0.06, 0x24442c, null, 8); shp(T.hemiLo, x, 0.93, z, 0.27, 0.12, 0.27, 0x24442c); deco(() => shp(T.blob, x + 0.1, 0.97, z, 0.08, 0.06, 0.08, 0xf4f4f4)); addWorld(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 1); }
function newsBox(x, z, yaw, hex){ if (prop('newsBox', x, z, yaw, { color: hex || 0x2a6ab0 })) return; pushF(x, 0, z, yaw); bb(-0.25, 0.25, 0.08, 1.0, -0.22, 0.22, hex || 0x2a6ab0); qd(0, 0.72, -0.225, 0.42, 0.22, 2, 0xffffff, { uv: CX.news }); bb(-0.27, 0.27, 1.0, 1.05, -0.24, 0.24, shade(hex || 0x2a6ab0, 0.7)); popF(); }
function utilBox(x, z, yaw){ pushF(x, 0, z, yaw); bb(-0.35, 0.35, 0.08, 1.25, -0.2, 0.2, 0x7a8a80); bb(-0.38, 0.38, 1.25, 1.3, -0.23, 0.23, 0x6a7a70); deco(() => qd(0.05, 0.85, -0.205, 0.22, 0.3, 2, 0xffffff, { uv: rpick([CX.missing, CX.concert, CX.lost]) })); popF(); addWorld(x - 0.38, x + 0.38, z - 0.38, z + 0.38, 1.3); }
function planter(x, z, w, d, flowers){
  bb(x - w / 2, x + w / 2, 0.08, 0.55, z - d / 2, z + d / 2, 0xb8b0a2, { uv: TX.stone });
  bb(x - w / 2 + 0.08, x + w / 2 - 0.08, 0.55, 0.58, z - d / 2 + 0.08, z + d / 2 - 0.08, 0x5a4030);
  const n = Math.max(1, Math.round(w * d / 0.8));
  for (let i = 0; i < n; i++) { const px = x + rr(-w / 2 + 0.3, w / 2 - 0.3), pz = z + rr(-d / 2 + 0.3, d / 2 - 0.3); if (flowers && rnd() < 0.6) shp(T.blob, px, 0.7, pz, 0.14, 0.14, 0.14, rpick([0xe85a5a, 0xf2d23a, 0xf4f4f4, 0xe88ab0, 0xa85ad8]), { wa: 0.02 }); else shp(T.blob, px, 0.8, pz, 0.38, 0.32, 0.38, rpick(LEAF), { wa: 0.02 }); }
  addWorld(x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0.6);
}
function cone(x, z){ if (prop('cone', x, z, 0)) return; bb(x - 0.2, x + 0.2, 0.06, 0.1, z - 0.2, z + 0.2, 0x2a2a2a); shp(T.cone, x, 0.45, z, 0.16, 0.7, 0.16, 0xf06a1a); cy(x, 0.42, z, 0.115, 0.1, 0xf4f4f4, null, 8); }
function barrier(x, z, yaw){ if (prop('barrier', x, z, yaw)) return; pushF(x, 0, z, yaw); for (const sx of [-1, 1]) { box(sx * 0.7, 0.5, 0.18, 0.06, 1.0, 0.06, 0xd8d8d8, null, 0, 0.25); box(sx * 0.7, 0.5, -0.18, 0.06, 1.0, 0.06, 0xd8d8d8, null, 0, -0.25); } bb(-0.9, 0.9, 0.72, 0.98, -0.05, 0.05, 0xffffff, { uv: TX.stripes }); bb(-0.15, 0.15, 0.98, 1.1, -0.06, 0.06, 0xf2a21a, { glow: 0xffa030, gi: 1, th: 0.3 }); popF(); }
function bikeRack(x, z, yaw, bikes){
  pushF(x, 0, z, yaw);
  for (let i = 0; i < 3; i++) { const bxp = -0.8 + i * 0.8; shp(T.torus, bxp, 0.08, 0, 0.4, 0.8, 0.4, 0x5a6068, null, 0, 0, 0); }
  if (bikes) { const bc = rpick([0xc8402e, 0x2f6ab0, 0x3a8a4a, 0xe0b030]); for (const sz of [-0.55, 0.55]) shp(T.torus, -0.4, 0.38, sz, 0.34, 0.34, 0.9, 0x222222, null, HP); box(-0.4, 0.55, 0, 0.05, 0.05, 1.0, bc, null, 0, 0.3); box(-0.4, 0.8, -0.35, 0.05, 0.05, 0.4, bc); bb(-0.48, -0.32, 0.85, 0.9, 0.3, 0.5, 0x222222); }
  popF();
}
function busStop(x, z, yaw){
  if (prop('busStop', x, z, yaw)) { if (!S.wmode) spot(SPOTS.benches, x, z, -Math.sin(yaw), -Math.cos(yaw)); return; }
  pushF(x, 0, z, yaw);
  for (const sx of [-1.4, 1.4]) bb(sx - 0.04, sx + 0.04, 0.08, 2.5, 0.5, 0.58, 0x3a3f46);
  bb(-1.6, 1.6, 2.5, 2.62, -0.6, 0.7, 0x3a3f46);
  bb(-1.4, 1.4, 0.4, 2.4, 0.52, 0.56, 0x9ab8c8, { mat: 1 });
  bb(1.38, 1.42, 0.4, 2.3, -0.4, 0.5, 0x3a3f46); qd(1.36, 1.35, 0.05, 0.85, 1.3, 3, 0xffffff, { uv: CX.busAd, glow: 0xfff4e0, gi: 0.9, th: 0.1 });
  bb(-1.2, 1.1, 0.45, 0.5, 0.15, 0.48, 0x9a6a42, { uv: TX.wood }); for (const sx of [-1, 0.9]) bb(sx - 0.03, sx + 0.03, 0.08, 0.45, 0.25, 0.4, 0x3a3f46);
  bb(-1.5, 1.5, 2.38, 2.46, -0.5, 0.6, 0xfff4d8, { glow: 0xf0f4ff, gi: 0.9, th: 0.12 });
  cy(-2.0, 0.08, -0.5, 0.04, 2.8, 0x5a6068, null, 6); qd(-2.0, 2.7, -0.53, 0.5, 0.33, 2, 0xffffff, { uv: CX.bus });
  popF();
  spot(SPOTS.benches, x, z, -Math.sin(yaw), -Math.cos(yaw));
  col_world(x, z, yaw, 1.5, 0.6);
}
function col_world(x, z, yaw, hw, hd){ pushF(x, 0, z, Math.round(yaw / HP) * HP); col(-hw, hw, 0.45, hd, 2.6); popF(); }
function cafeSet(x, z, aw){
  cy(x, 0.08, z, 0.25, 0.04, 0x2a2a2a, null, 8); cy(x, 0.08, z, 0.04, 0.68, 0x2a2a2a, null, 6); cy(x, 0.74, z, 0.42, 0.04, 0xf4f0e8, null, 12);
  deco(() => { cy(x + 0.12, 0.78, z, 0.04, 0.09, 0xf4f4f4, null, 8); shp(T.blob, x - 0.12, 0.81, z + 0.05, 0.1, 0.05, 0.07, 0xd89a4a); });
  const n = rnd() < 0.5 ? 2 : 3, a0 = rr(0, PI);
  for (let i = 0; i < n; i++) {
    const a = a0 + i * PI * 2 / n, cx = x + Math.cos(a) * 0.78, cz = z + Math.sin(a) * 0.78, yaw = yawOf(x - cx, z - cz);
    pushF(cx, 0, cz, yaw); bb(-0.22, 0.22, 0.44, 0.48, -0.22, 0.22, 0x2f5a4a); bb(-0.22, 0.22, 0.48, 0.92, 0.18, 0.22, 0x2f5a4a); for (const [a2, b2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bb(a2 * 0.19 - 0.02, a2 * 0.19 + 0.02, 0.08, 0.44, b2 * 0.19 - 0.02, b2 * 0.19 + 0.02, 0x2a2a2a); popF();
    SPOTS.cafeSeats.push({ x: Math.round(cx * 100) / 100, z: Math.round(cz * 100) / 100, yaw });
  }
  if (aw !== undefined) { cy(x, 0.78, z, 0.03, 1.6, 0xd8d8d8, null, 6); shp(T.cone, x, 2.55, z, 1.35, 0.5, 1.35, 0xffffff, { uv: CA[aw], wa: 0.015, wq: 2 }); }
}
function menuBoard(x, z, yaw){ pushF(x, 0, z, yaw); for (const s2 of [-1, 1]) box(0, 0.55, s2 * 0.18, 0.62, 1.0, 0.04, 0x6a4a2a, null, 0, s2 * 0.2); qd(0, 0.58, -0.205, 0.54, 0.68, 2, 0xffffff, { uv: CX.menu }, ); popF(); }
function crate(x, y, z, s, hex){ box(x, y + s / 2, z, s, s, s, hex || 0xb88a5a, { uv: TX.planks }, rr(-0.3, 0.3)); }
function pallet(x, z, yaw){ box(x, 0.1, z, 1.2, 0.14, 1.0, 0xa8845a, { uv: TX.planks }, yaw); }
function drum(x, z, hex){ cy(x, 0.06, z, 0.3, 0.9, hex, null, 10); cy(x, 0.5, z, 0.31, 0.05, shade(hex, 0.7), null, 10); }
function dumpster(x, z, yaw, hex){ pushF(x, 0, z, yaw); bb(-1, 1, 0.15, 1.3, -0.7, 0.7, hex || 0x2f6a4a); box(0, 1.38, -0.05, 2.05, 0.08, 1.45, shade(hex || 0x2f6a4a, 0.75), null, 0, 0.08); for (const sx of [-0.8, 0.8]) cy(sx, 0, 0.55, 0.1, 0.15, 0x222222, null, 6); deco(() => { shp(T.blob, 0.5, 1.5, 0.2, 0.3, 0.2, 0.3, 0x3a3a3a); }); popF(); col_world2(x, z, yaw, 1.05, 0.75, 1.4); }
function col_world2(x, z, yaw, hw, hd, h){ pushF(x, 0, z, Math.round(yaw / HP) * HP); col(-hw, hw, -hd, hd, h); popF(); }
function litter(x, z){ deco(() => { const r = rnd(); if (r < 0.4) shp(T.blob, x, 0.12, z, 0.07, 0.06, 0.07, 0xf4f0e4); else if (r < 0.7) cyr(x, 0.13, z, 0.035, 0.12, rpick([0xc8402e, 0x2f6ab0, 0xd8d8d8]), null, 6, rr(0, 3), 0, HP); else qdr(x, 0.1, z, 0.3, 0.22, rr(0, 3), -HP, 0xe8e2d0, { ns: 1 }); }); }
function container(x, y, z, yaw, hex, label){
  pushF(x, y, z, yaw);
  tiles(0, -3, 3, 0, 2.6, 1.2, TX.corr, hex, 3); tiles(2, -3, 3, 0, 2.6, -1.2, TX.corr, hex, 3);
  qd(3, 1.3, 0, 2.4, 2.6, 1, shade(hex, 0.9), { uv: TX.rollup }); qd(-3, 1.3, 0, 2.4, 2.6, 3, shade(hex, 0.9), { uv: TX.corr });
  qd(0, 2.6, 0, 6, 2.4, 4, shade(hex, 0.85), { uv: TX.corr });
  for (const sx of [-2.98, 2.98]) for (const sz of [-1.18, 1.18]) bb(sx - 0.06, sx + 0.06, 0, 2.6, sz - 0.06, sz + 0.06, shade(hex, 0.6));
  if (label) qd(0, 1.9, 1.21, 3.6, 0.75, 0, 0xffffff, { uv: CS[label] });
  popF();
  col_world2(x, z, yaw, 3, 1.2, y + 2.6);
}
function truck(x, z, yaw, label, hex){
  pushF(x, 0, z, yaw);
  hex = hex || 0xf2ead8;
  bb(-1.15, 1.15, 0.5, 3.2, -1.2, 3.6, hex);
  for (const f of [1, 3]) qd(f === 1 ? 1.16 : -1.16, 2.0, 1.2, 4.2, 0.88, f, 0xffffff, { uv: CS[label] });
  bb(-1.15, 1.15, 0.5, 2.3, -3.4, -1.25, shade(hex, 0.95));
  bb(-1.1, 1.1, 1.45, 2.2, -3.42, -2.4, 0x3a4a5a, { mat: 1 });
  bb(-1.2, 1.2, 0.35, 0.7, -3.5, -3.3, 0x8a8a8a);
  for (const sx of [-0.8, 0.8]) bb(sx - 0.2, sx + 0.2, 0.9, 1.1, -3.45, -3.38, 0xfff4d8, { glow: 0xfff0d0, gi: 0.6, th: 0.4 });
  for (const sz of [-2.4, 0.4, 2.6]) for (const sx of [-1, 1]) cyr(sx * 1.05, 0.48, sz, 0.48, 0.32, 0x222222, null, 10, 0, 0, HP);
  popF();
  col_world2(x, z, yaw, 1.2, 3.6, 3.2);
}


// ---------------------------------------------------------------- street furniture at crossings
const XNAMES = ['Frost Rd', 'Burrow Blvd', 'Acorn Ave', 'Hazel St', 'Meadow Rd'], ZNAMES = ['Bramble Rd', 'Whisker St', 'Nutmeg St', 'Chestnut Ave', 'Harbor Rd'];
const XN = ['Frost Rd', 'Burrow Blvd', 'Acorn Ave', 'Hazel St', 'Meadow Rd'];
function signalPole(px, pz, armDir, faceDir, i, j, axis, names){
  const armYaw = yawOf(armDir[0], armDir[1]);
  pushF(px, 0, pz, armYaw);
  const pc = 0x3f454c;
  cy(0, 0, 0, 0.22, 0.4, 0x5a5e64, null, 8); cy(0, 0, 0, 0.12, 6.9, pc, null, 8);
  const len = 5.2;
  bb(-0.07, 0.07, 6.15, 6.3, -len, 0, pc); box(0, 5.8, -0.8, 0.05, 0.05, 1.7, pc, null, 0, 0.45);
  const fy = yawOf(faceDir[0], faceDir[1]) - armYaw;
  const head = (hx, hy, hz) => {
    pushF(hx, 0, hz, fy);
    bb(-0.32, 0.32, hy - 0.84, hy + 0.84, 0.12, 0.15, 0x24272a);
    bb(-0.22, 0.22, hy - 0.72, hy + 0.72, -0.12, 0.13, 0xd8a81c);
    for (let k = 0; k < 3; k++) { const ly = hy + 0.45 - k * 0.45; bb(-0.18, 0.18, ly + 0.15, ly + 0.19, -0.42, -0.12, 0x24272a); wpt(0, ly, -0.13); S.tl.push({ x: _v.x, y: _v.y, z: _v.z, yaw: yawOf(faceDir[0], faceDir[1]), i, j, axis, kind: k === 0 ? 0 : k === 1 ? 1 : 2 }); }
    popF();
  };
  head(0, 5.4, -len + 0.4);
  head(0.3, 3.0, 0);
  if (names) {
    for (let n = 0; n < 2; n++) { pushF(0, 0, 0, n ? HP : 0); bb(-0.03, 0.03, 7.0, 7.35, -1.0, 1.0, 0x1f6a3a); qd(0.035, 7.175, 0, 1.95, 0.33, 1, 0xffffff, { uv: names[n] }); qd(-0.035, 7.175, 0, 1.95, 0.33, 3, 0xffffff, { uv: names[n] }); popF(); }
  }
  bb(0.1, 0.22, 1.0, 1.3, -0.08, 0.08, 0xd8d8d8);
  popF();
  addWorld(px - 0.2, px + 0.2, pz - 0.2, pz + 0.2, 3);
}
function stopSign(x, z, yaw){ if (prop('stopSign', x, z, yaw)) return true; pushF(x, 0, z, yaw); cy(0, 0, 0, 0.04, 2.5, 0x8a8e94, null, 6); cyr(0, 2.4, 0.02, 0.4, 0.04, 0xc8241a, null, 8, 0, HP, 0); qd(0, 2.4, -0.005, 0.54, 0.54, 2, 0xffffff, { uv: CX.stop }); popF(); }

// ---------------------------------------------------------------- districts
const DIST = {};
function district(bx, bz){ return DIST[bx + ',' + bz]; }
function setDistricts(){
  const d = (bx, bz, k) => { DIST[bx + ',' + bz] = k; };
  d(-90, -90, 'industrial'); d(-90, -30, 'construction'); d(-90, 30, 'residential'); d(-90, 90, 'home');
  d(-30, -90, 'downtown'); d(-30, -30, 'downtown'); d(-30, 30, 'park'); d(-30, 90, 'shopping');
  d(30, -90, 'downtown'); d(30, -30, 'civic'); d(30, 30, 'shopping'); d(30, 90, 'shopping');
  d(90, -90, 'financial'); d(90, -30, 'bank'); d(90, 30, 'financial'); d(90, 90, 'apartments');
}
const WALK = { industrial: 0xb2ada2, construction: 0xb5b0a6, residential: 0xcbc5b8, home: 0xcbc5b8, downtown: 0xc6c0b4, park: 0xcfc8b8, shopping: 0xd2c6b0, civic: 0xd8d4cc, financial: 0xd6d4d0, bank: 0xd6d4d0, apartments: 0xc8c0b2 };

// ---------------------------------------------------------------- streets
function streets(){
  // the ground
  tiles(4, -150, 150, -150, 150, 0, TX.grass, 0x76a24e, 30, { ns: 1 }, 0.05);
  const ext = 141, segs = [];
  let prev = -ext;
  for (const r of ROADS) { segs.push([prev, r - RH]); prev = r + RH; } segs.push([prev, ext]);
  for (const r of ROADS) {
    // asphalt: the roads along x full length, those along z between the crossings
    tiles(4, -ext, ext, r - RH, r + RH, 0.02, TX.asphalt, 0x4a4e55, 7, { ns: 1 }, 0.035);
    for (const [a, b] of segs) tiles(4, r - RH, r + RH, a, b, 0.02, TX.asphalt, 0x4a4e55, 7, { ns: 1 }, 0.035);
    for (const [a, b] of segs) for (const ax of [0, 1]) {
      const L = b - a, m = (a + b) / 2;
      const Q = (u, v, wu, wv, hex, o) => ax === 0 ? qd(m + u, 0.04, r + v, wu, wv, 4, hex, o || { ns: 1 }) : qd(r + v, 0.04, m + u, wv, wu, 4, hex, o || { ns: 1 });
      // centre line (double yellow), lane edge lines, gutters
      Q(0, -0.18, L - 1, 0.12, 0xe8c23a); Q(0, 0.18, L - 1, 0.12, 0xe8c23a);
      Q(0, -6.1, L, 0.14, 0xeeeae0); Q(0, 6.1, L, 0.14, 0xeeeae0);
      Q(0, -6.75, L, 0.5, 0x8e8a82); Q(0, 6.75, L, 0.5, 0x8e8a82);
      // patches and manholes
      const np = Math.floor(L / 25);
      for (let k = 0; k < np; k++) { const u = rr(-L / 2 + 4, L / 2 - 4), v = rr(-5, 5); Q(u, v, rr(1.5, 4), rr(1, 2.6), rnd() < 0.5 ? 0x3e4248 : 0x585c62, { ns: 1, uv: TX.asphalt }); }
      if (L > 30) { const u = rr(-L / 2 + 8, L / 2 - 8), v = rpick([-3.5, 3.5]); if (ax === 0) { cy(m + u, 0.02, r + v, 0.45, 0.03, 0x34373b, { ns: 1 }, 12); cy(m + u, 0.02, r + v, 0.36, 0.035, 0x5a5d61, { ns: 1, uv: TX.grate }, 12); } else { cy(r + v, 0.02, m + u, 0.45, 0.03, 0x34373b, { ns: 1 }, 12); cy(r + v, 0.02, m + u, 0.36, 0.035, 0x5a5d61, { ns: 1, uv: TX.grate }, 12); } }
    }
  }
  // crossings: zebras, stop lines, arrows, drains, lights or stop signs, street names
  for (let i = 0; i < ROADS.length; i++) for (let j = 0; j < ROADS.length; j++) crossing(i, j);
}
function crossing(i, j){
  const cx = ROADS[i], cz = ROADS[j];
  // zebras on all four arms
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const ex = cx + dx * 9.1, ez = cz + dz * 9.1;
    for (let k = -6; k <= 6; k++) {
      if (dx) qd(ex, 0.04, cz + k * 1.05, 2.8, 0.55, 4, 0xf0ece0, { ns: 1 });
      else qd(cx + k * 1.05, 0.04, ez, 0.55, 2.8, 4, 0xf0ece0, { ns: 1 });
    }
    // the stop line and an arrow on the lane coming in
    const lx = dz, lz = -dx;       // the incoming lane is on this side (traffic keeps right)
    const sx = cx + dx * 11.2, sz = cz + dz * 11.2;
    if (dx) qd(sx, 0.04, cz + lz * 3.4, 0.45, 6.6, 4, 0xf0ece0, { ns: 1 }); else qd(cx + lx * 3.4, 0.04, sz, 6.6, 0.45, 4, 0xf0ece0, { ns: 1 });
    const ax = cx + dx * 22 + lx * 3.5, az = cz + dz * 22 + lz * 3.5;
    pushF(ax, 0, az, yawOf(-dx, -dz)); qd(0, 0.045, 0.6, 0.22, 2.2, 4, 0xf0ece0, { ns: 1 }); for (const s of [-1, 1]) qdr(s * 0.25, 0.045, -0.75, 0.16, 0.85, s * 0.55, -HP, 0xf0ece0, { ns: 1 }); popF();
    // a storm drain at the curb
    const gx = cx + dx * 13 + lx * 6.7, gz = cz + dz * 13 + lz * 6.7;
    deco(() => qd(gx, 0.042, gz, dx ? 0.9 : 0.45, dx ? 0.45 : 0.9, 4, 0x6a6a6a, { ns: 1, uv: TX.grate }));
  }
  const poles = [[-1, 1], [1, -1], [-1, -1], [1, 1]];
  if (lit(i, j)) {
    // SW pole: eastbound (arm north, faces west); NE: westbound; NW: southbound; SE: northbound
    const P = 7.75;
    signalPole(cx - P, cz + P, [0, -1], [-1, 0], i, j, 'x', [CX.streetZ[i], CX.streetX[j]]);
    signalPole(cx + P, cz - P, [0, 1], [1, 0], i, j, 'x', null);
    signalPole(cx - P, cz - P, [1, 0], [0, -1], i, j, 'z', null);
    signalPole(cx + P, cz + P, [-1, 0], [0, 1], i, j, 'z', [CX.streetZ[i], CX.streetX[j]]);
  } else {
    const P = 7.75;
    for (const [sx, sz] of poles) {
      const x = cx + sx * P, z = cz + sz * P;
      if (Math.abs(x) > 131 || Math.abs(z) > 131 || reserved(x, z, 0.5)) continue;
      // the sign faces the traffic about to cross: on a corner, the lane that ends there
      const yaw = (sx === -1 && sz === 1) ? HP : (sx === 1 && sz === -1) ? -HP : (sx === -1 && sz === -1) ? 0 : PI;
      const asProp = stopSign(x, z, yaw);
      if (asProp) { if (sx === sz) prop('streetSign', x - sx * 0.7, z, 0, { names: [ZNAMES[i], XNAMES[j]] }); }
      else if (sx === sz) { pushF(x, 0, z, 0); cy(0, 2.5, 0, 0.04, 0.9, 0x8a8e94, null, 6); for (let n = 0; n < 2; n++) { pushF(0, 0, 0, n ? HP : 0); bb(-0.03, 0.03, 3.05, 3.35, -0.9, 0.9, 0x1f6a3a); qd(0.035, 3.2, 0, 1.75, 0.28, 1, 0xffffff, { uv: n ? CX.streetX[j] : CX.streetZ[i] }); qd(-0.035, 3.2, 0, 1.75, 0.28, 3, 0xffffff, { uv: n ? CX.streetX[j] : CX.streetZ[i] }); popF(); } popF(); }
    }
  }
}
// the sidewalk ring of a block (raised 8 cm, a curb, paving joints) and the lot surface
function sidewalk(bx, bz){
  const k = district(bx, bz), wc = WALK[k] || 0xc8c2b6, y = 0.08;
  tiles(4, bx - 23, bx + 23, bz - 23, bz - 20, y, TX.paver, wc, 2, { ns: 1 }, 0.03);
  tiles(4, bx - 23, bx + 23, bz + 20, bz + 23, y, TX.paver, wc, 2, { ns: 1 }, 0.03);
  tiles(4, bx - 23, bx - 20, bz - 20, bz + 20, y, TX.paver, wc, 2, { ns: 1 }, 0.03);
  tiles(4, bx + 20, bx + 23, bz - 20, bz + 20, y, TX.paver, wc, 2, { ns: 1 }, 0.03);
  const cc = 0xd8d4ca;
  const curbX = (z0, z1, x0, x1) => bb(x0, x1, 0, 0.1, z0, z1, cc, { ns: 1, nb: 1 });
  if (k === 'home') { curbX(bz - 23, bz - 22.75, bx - 23, -88); curbX(bz - 23, bz - 22.75, -80, bx + 23); bb(-88, -80, 0, 0.085, 67, 70, 0xb8b2a6, { ns: 1 }); }
  else curbX(bz - 23, bz - 22.75, bx - 23, bx + 23);
  curbX(bz + 22.75, bz + 23, bx - 23, bx + 23);
  bb(bx - 23, bx - 22.75, 0, 0.1, bz - 23, bz + 23, cc, { ns: 1, nb: 1 }); bb(bx + 22.75, bx + 23, 0, 0.1, bz - 23, bz + 23, cc, { ns: 1, nb: 1 });
  SPOTS.sidewalkLoops.push([[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].map(([a, b]) => ({ x: bx + a * 21.6, z: bz + b * 21.6 })));
}
function lot(bx, bz, tex, hex, ts){ tiles(4, bx - 20, bx + 20, bz - 20, bz + 20, 0.081, tex, hex, ts || 2, { ns: 1 }, 0.02); }
// lamps, hydrants, bins, meters... along the curb (they stay within 0.5 m of it)
function curbProps(bx, bz){
  const k = district(bx, bz);
  const style = k === 'residential' || k === 'park' || k === 'home' || k === 'shopping' || k === 'apartments' ? 1 : (k === 'financial' || k === 'civic' || k === 'bank') ? 2 : k === 'downtown' ? 3 : 0;
  const sides = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  for (const [nx, nz] of sides) {
    const at = (a, off) => [bx + (nx ? nx * off : a), bz + (nz ? nz * off : a)];
    const out = yawOf(nx, nz);
    for (const a of [-12, 12]) { const [x, z] = at(a, 22.45); if (!reserved(x, z, 1)) lamp(x, z, out, style); }
    { const a = rr(-6, 6), [x, z] = at(a, 22.55); if (!reserved(x, z, 1)) hydrant(x, z, k === 'financial' ? 0xe0b030 : undefined); }
    if (k === 'downtown' || k === 'shopping' || k === 'civic') for (let a = -17; a <= 17; a += 7) { if (Math.abs(Math.abs(a) - 12) < 1.5) continue; const [x, z] = at(a + 0.3, 22.6); if (!reserved(x, z, 1)) deco(() => meter(x, z, out)); }
    { const a = rpick([-16.5, 16.5]), [x, z] = at(a, 22.5); if (!reserved(x, z, 1) && k !== 'residential') bin(x, z); }
    if (k === 'downtown' && rnd() < 0.6) { const a = rr(-9, -3), [x, z] = at(a, 22.55); if (!reserved(x, z, 1)) deco(() => { newsBox(x, z, out + PI, rpick([0x2a6ab0, 0xc8402e, 0xe0b030])); }); }
    if (rnd() < 0.35) { const a = rr(3, 9), [x, z] = at(a, 22.55); if (!reserved(x, z, 1)) utilBox(x, z, out + PI); }
    // fallen leaves and a little litter in the gutter
    deco(() => { for (let n = 0; n < 6; n++) { const [x, z] = at(rr(-21, 21), 23.3 + rr(0, 0.6)); qdr(x, 0.045, z, 0.13, 0.09, rr(0, 6), -HP, rpick(AUTUMN.concat([0x8a6a3a])), { ns: 1 }); } });
    if (rnd() < 0.4) { const [x, z] = at(rr(-18, 18), 22.9); if (!reserved(x, z, 1)) litter(x, z); }
  }
}

// ---------------------------------------------------------------- block layout helpers
function place(bx, bz, side, a, d, sb){
  switch (side) {
    case 'S': return { x: bx + a, z: bz + 20 - sb - d / 2, rot: 0 };
    case 'N': return { x: bx + a, z: bz - 20 + sb + d / 2, rot: PI };
    case 'E': return { x: bx + 20 - sb - d / 2, z: bz + a, rot: HP };
    default: return { x: bx - 20 + sb + d / 2, z: bz + a, rot: -HP };
  }
}
// buildings side by side along one side of a block; side windows only where a neighbour doesn't hide them
function row(bx, bz, side, items, start){
  let a = start === undefined ? -20 : start;
  const ax = side === 'N' || side === 'S' ? [1, 0] : [0, 1];
  for (const s of items) { if (s.make === bldg) prep(s); else s.H = s.H || 4; s.a = a + s.w / 2; a += s.w + (s.gap || 0); const p = place(bx, bz, side, s.a, s.d, s.sb === undefined ? 0.8 : s.sb); s.x = p.x; s.z = p.z; s.rot = p.rot; }
  items.forEach((s, i) => {
    const rd = [Math.cos(s.rot), -Math.sin(s.rot)], dot = rd[0] * ax[0] + rd[1] * ax[1];
    const nxt = items[i + 1] && !items[i + 1].gap ? items[i + 1] : null, prv = items[i - 1] && !(items[i - 1].gap) ? items[i - 1] : null;
    s.minY = [0, 0, 0, 0];
    s.minY[1] = (dot > 0 ? nxt : prv) ? (dot > 0 ? nxt : prv).H : 0;
    s.minY[3] = (dot > 0 ? prv : nxt) ? (dot > 0 ? prv : nxt).H : 0;
    s.make(s);
  });
}
const DTW = [[0xb5654a, 'brick'], [0xa85b45, 'brick'], [0xc8826a, 'brick'], [0xe3d5b8, 'stone'], [0xd9c7a0, 'stucco'], [0x9fb39a, 'stucco'], [0xc9a07a, 'brick'], [0x9aa6b2, 'stucco']];
const PASTEL = [0xf2c4a0, 0xf5e1a4, 0xb8d8c8, 0xe8b4b8, 0xc8d8e8, 0xf0d8c0, 0xd8e8b0, 0xf4ecd8];
function dtB(w, d, floors, ground, extra){
  const p = rpick(DTW);
  return Object.assign({ w, d, floors, ground, wall: p[0], tex: TX[p[1]], ts: p[1] === 'brick' ? 2 : 2.5, trim: rpick([0xefe6d6, 0xe8dcc4, 0xd8d0c0]), wst: rpick(['frame', 'key', 'frame']), make: bldg, lit: 0.45, wac: 0.1, fbox: 0.15, fire: rnd() < 0.45 ? 2 : -1, roof: rnd() < 0.22 && floors < 6 ? 'mansard' : 'flat', tank: rnd() < 0.4 }, extra || {});
}
function shopB(w, d, floors, shop, extra){
  return Object.assign({ w, d, floors, ground: 'shop', shop, wall: rpick(PASTEL), tex: TX.stucco, trim: 0xfaf6ee, wst: rpick(['frame', 'shutter', 'key']), shutter: rpick([0x3f6a8a, 0x8a3f3f, 0x3f7a4f, 0x5a5a6a]), make: bldg, lit: 0.5, fbox: 0.45, balc: 0.15, roof: rnd() < 0.35 ? 'gable' : 'flat', roofCol: rpick([0x8a4a3a, 0xa85a3a, 0x6a5a4a]), tank: rnd() < 0.2 }, extra || {});
}
function alley(bx, bz, z0, z1){
  tiles(4, bx - 20, bx + 20, z0, z1, 0.084, TX.asphalt, 0x6a6c70, 5, { ns: 1 }, 0.04);
  for (let k = 0; k < 4; k++) { const x = bx + rr(-16, 16), z = rr(z0 + 0.8, z1 - 0.8); litter(x, z); }
  const zm = (z0 + z1) / 2;
  dumpster(bx + rr(-12, -6), z0 + 1.0, 0, rpick([0x2f6a4a, 0x2f4a6a, 0x6a4a2a]));
  dumpster(bx + rr(6, 12), z1 - 1.0, PI, rpick([0x2f6a4a, 0x2f4a6a]));
  deco(() => { for (let k = 0; k < 4; k++) crate(bx + rr(-3, 3), 0.08, rpick([z0 + 0.6, z1 - 0.6]), rr(0.5, 0.8), rpick([0xb88a5a, 0xc8a06a, 0x9a7048])); });
  deco(() => { drum(bx + rr(-18, -14), zm + rr(-1, 1), 0x3a6aa8); pallet(bx + rr(14, 18), zm, rr(0, 1)); });
}
function flag(x, z, h, cellR, ry){ cy(x, 0.08, z, 0.08, h, 0xd8d8d8, null, 6); shp(T.ball, x, h + 0.12, z, 0.12, 0.12, 0.12, 0xe8c25a); pushF(x, 0, z, ry || 0); shp(T.flag, 1.0, h - 0.65, 0, 1.9, 1.15, 1, 0xffffff, { uv: cellR, wf: (lx) => (lx + 0.5) * 0.32, wq: 3.4 }); popF(); addWorld(x - 0.12, x + 0.12, z - 0.12, z + 0.12, 3); }
function fountain(x, z, r){
  cy(x, 0.08, z, r, 0.55, 0xd8d0c0, { uv: TX.stone }, 16); cy(x, 0.08, z, r - 0.3, 0.6, 0x5fa6c8, { mat: 1, uv: TX.water }, 16);
  cy(x, 0.6, z, 0.35, 1.6, 0xd8d0c0, null, 8); cy(x, 2.1, z, 1.2, 0.25, 0xd8d0c0, null, 12); cy(x, 2.3, z, 1.0, 0.05, 0x7fc0e0, { mat: 1 }, 12);
  shp(T.blob, x, 2.85, z, 0.25, 0.6, 0.25, 0xcfe8f4, { mat: 1, wa: 0.04, wq: 6 });
  for (let i = 0; i < 6; i++) { const a = i * PI / 3; shp(T.blob, x + Math.cos(a) * 1.3, 1.0, z + Math.sin(a) * 1.3, 0.12, 0.45, 0.12, 0xcfe8f4, { mat: 1, wa: 0.03, wq: 7 }); }
  addWorld(x - r, x + r, z - r, z + r, 0.7);
}
function billboard(cellR){
  return (s) => { const H = s.H, w = Math.min(s.w - 2, 10); for (const sx of [-1, 1]) { bb(sx * w * 0.3 - 0.1, sx * w * 0.3 + 0.1, H, H + 6.5, s.d / 2 - 2.2, s.d / 2 - 2.0, 0x4a4e54); box(sx * w * 0.3, H + 2.2, s.d / 2 - 3.2, 0.1, 4.5, 0.1, 0x4a4e54, null, 0, 0.45); }
    bb(-w / 2 - 0.15, w / 2 + 0.15, H + 3.0, H + 8.3, s.d / 2 - 2.2, s.d / 2 - 1.95, 0x2a2a2a); qd(0, H + 5.65, s.d / 2 - 1.94, w, w / 2, 0, 0xffffff, { uv: cellR, glow: 0xffffff, gi: 0.85, th: 0.1 });
    bb(-w / 2, w / 2, H + 2.8, H + 2.9, s.d / 2 - 1.95, s.d / 2 - 1.2, 0x3a3a3a);
    for (const sx of [-0.3, 0.3]) { bb(sx * w - 0.05, sx * w + 0.05, H + 2.9, H + 3.0, s.d / 2 - 1.2, s.d / 2 - 0.6, 0x3a3a3a); bb(sx * w - 0.15, sx * w + 0.15, H + 3.0, H + 3.1, s.d / 2 - 0.7, s.d / 2 - 0.5, 0xfff4d8, { glow: 0xfff4d8, gi: 1.2, th: 0.1 }); } };
}
// the theatre's front: three glass doors, a marquee with bulbs, posters, a tall blade sign
function theatreFront(len, s){
  const gh = s.gh;
  bb(-len / 2, len / 2, 0, gh, 0, 0.1, 0x5a2a3a);
  for (let i = -1; i <= 1; i++) { qd(i * 1.6, 1.2, 0.12, 1.3, 2.4, 0, 0xffffff, { mat: 1, uv: CX.doorGlass, glow: 0xffe0b0, gi: 1, th: 0.1 }); bb(i * 1.6 - 0.72, i * 1.6 + 0.72, 2.4, 2.55, 0.1, 0.2, 0xc8a24a); }
  spot(SPOTS.doors, 0, 1.4, 0, 1);
  for (const sx of [-1, 1]) { qd(sx * (len / 2 - 2.2), 1.6, 0.13, 1.1, 1.5, 0, 0xffffff, { uv: CX.concert, glow: 0xfff0d0, gi: 0.8, th: 0.1 }); bb(sx * (len / 2 - 2.2) - 0.65, sx * (len / 2 - 2.2) + 0.65, 0.75, 2.45, 0.1, 0.12, 0xc8a24a); }
  const mw = 10, my = 3.6;
  bb(-mw / 2, mw / 2, my, my + 1.3, 0, 2.6, 0x3a1a3a);
  for (const [x, z, f, w] of [[0, 2.61, 0, mw - 0.3], [mw / 2 + 0.01, 1.3, 1, 2.3], [-mw / 2 - 0.01, 1.3, 3, 2.3]]) qd(x, my + 0.65, z, w, 0.95, f, 0xffffff, { uv: CX.marquee, glow: 0xfff4d8, gi: 1, th: 0.05 });
  bb(-mw / 2 - 0.1, mw / 2 + 0.1, my - 0.12, my, 0, 2.7, 0xc8a24a);
  for (let i = 0; i < 26; i++) { const x = -mw / 2 + 0.2 + i * (mw - 0.4) / 25; bb(x - 0.06, x + 0.06, my + 1.3, my + 1.42, 2.5, 2.62, 0xfff0c0, { glow: 0xffd070, gi: 2, th: 0.02 }); bb(x - 0.06, x + 0.06, my - 0.24, my - 0.12, 2.5, 2.62, 0xfff0c0, { glow: 0xffd070, gi: 2, th: 0.02 }); }
  halo(0, my - 0.2, 2.6, 0xffd070, 1.2); pool(0, 2.5, 5);
  bb(len / 2 - 1.6, len / 2 - 1.1, my + 1.6, my + 9.6, 0, 1.6, 0x3a1a3a); for (const f of [1, 3]) qd(len / 2 - 1.35 + (f === 1 ? 0.26 : -0.26), my + 5.6, 0.85, 1.4, 7.6, f, 0xffffff, { uv: CX.vertical, glow: 0xffe7a0, gi: 1.2, th: 0.05 });
}
function hotelFront(len, s){
  // canopy to the curb, flags above it
  bb(-2.2, 2.2, 3.4, 3.6, 0, 4.0, 0x2a1a2a); bb(-2.25, 2.25, 3.3, 3.4, 0, 4.05, 0xc8a24a);
  for (const sx of [-1, 1]) cy(sx * 2.0, 0.08, 3.85, 0.07, 3.3, 0xc8a24a, null, 8);
  bb(-2.1, 2.1, 3.25, 3.3, 0.2, 3.8, 0xfff0d0, { glow: 0xffd8a0, gi: 1.1, th: 0.05 }); pool(0, 2, 4);
  for (const sx of [-1.3, 0, 1.3]) { box(sx, 4.6, 0.7, 0.06, 0.06, 1.6, 0xd8d8d8, null, 0, -0.6); shp(T.flag, sx + 0.55, 4.7, 1.3, 1.0, 0.65, 1, 0xffffff, { uv: CX.flagCity, wf: (lx) => (lx + 0.5) * 0.2, wq: 3 }, 0, -0.3); }
  bb(1.0, 1.6, 0.08, 1.2, 1.2, 1.6, 0x6a4a2a);
  qd(0, 1.3, 0.03, 2.4, 2.6, 0, 0xffffff, { mat: 1, uv: CI_.lobby, glow: 0xfff0d8, gi: 1, th: 0.05 }); bb(-1.35, 1.35, 2.6, 2.8, 0, 0.2, 0xc8a24a); for (const sx of [-1, 1]) bb(sx * 1.3 - 0.12, sx * 1.3 + 0.12, 0, 2.6, 0, 0.2, 0xc8a24a);
  spot(SPOTS.doors, 0, 1.4, 0, 1);
  const n = Math.max(1, Math.floor((len - 0.6) / 3.1)), sp = len / n;
  for (let i = 0; i < n; i++) { const x = -len / 2 + sp * (i + 0.5); if (Math.abs(x) > 2.8) win(x, 0.95, 1.2, s.gh - 1.6, s); }
}

// ---------------------------------------------------------------- the blocks
function downtownA(bx, bz){       // (-30,-90): the Whisker Grand, Moonlight Hall
  lot(bx, bz, TX.paver, 0xc6c0b4);
  row(bx, bz, 'N', [dtB(22, 15, 7, hotelFront, { wall: 0xc8a68a, tex: TX.stone, ts: 2.5, signTop: 'hotel', fire: -1, roof: 'flat', wst: 'key', balc: 0.2 }), dtB(18, 14, 5, 'door', { fire: 2 })]);
  row(bx, bz, 'S', [dtB(18, 16, 3, theatreFront, { fh: 4.2, gh: 9.5, wall: 0x8a3a3a, tex: TX.brick, ts: 2, fire: -1, roof: 'flat', bands: true, wst: 'key', lit: 0.3 }), shopB(10, 14, 3, 'pharmacy', { roof: 'flat' }), shopB(12, 14, 4, 'cheese', { tex: TX.brick, ts: 2, wall: 0xc8826a, roof: 'flat' })]);
  alley(bx, bz, bz - 5, bz + 4);
}
function downtownB(bx, bz){       // (30,-90): Burrowcorp, hardware, books, the corner shop
  lot(bx, bz, TX.paver, 0xc6c0b4);
  row(bx, bz, 'N', [dtB(20, 15, 8, 'door', { wall: 0xd8d0c0, tex: TX.stone, ts: 2.5, signTop: 'burrowcorp', bay: 2.6, fire: -1, roof: 'flat' }), dtB(20, 14, 6, 'door', { fire: 2, balc: 0.2 })]);
  row(bx, bz, 'S', [shopB(12, 15, 3, 'hardware', { roof: 'flat', tex: TX.brick, ts: 2, wall: 0xb5654a, extra: billboard(CX.billboard1) }), shopB(10, 15, 3, 'books'), dtB(18, 15, 5, 'shop', { shop: 'minimart', fire: 2 })]);
  alley(bx, bz, bz - 5, bz + 5);
}
function downtownC(bx, bz){       // (-30,-30): Burrowdale's, toys, barber
  lot(bx, bz, TX.paver, 0xc6c0b4);
  row(bx, bz, 'N', [dtB(26, 16, 4, 'shop', { shop: 'dept', wall: 0xe3d5b8, tex: TX.stone, ts: 2.5, fh: 3.8, gh: 4.8, fire: -1, roof: 'flat', signTop: 'dept', wst: 'key' }), dtB(14, 15, 5, 'door', { fire: 2 })]);
  row(bx, bz, 'S', [shopB(13, 15, 3, 'toys', { roof: 'flat' }), shopB(11, 15, 3, 'barber', { tex: TX.brick, ts: 2, wall: 0xa85b45 }), dtB(16, 15, 4, 'door', { balc: 0.3, extra: billboard(CX.billboard3) })]);
  alley(bx, bz, bz - 4, bz + 5);
  // a clock on the corner
  pushF(bx + 18.6, 0, bz + 18.6, 0); cy(0, 0.08, 0, 0.12, 3.6, 0x2a3530, null, 8); bb(-0.45, 0.45, 3.6, 4.5, -0.45, 0.45, 0x2a3530); for (let f = 0; f < 4; f++) { pushF(0, 0, 0, f * HP); qd(0, 4.05, 0.46, 0.75, 0.75, 0, 0xffffff, { uv: TX.clock, glow: 0xfff4d8, gi: 0.8, th: 0.1 }); popF(); } popF();
  addWorld(bx + 18.4, bx + 18.8, bz + 18.4, bz + 18.8, 3);
}
function civic(bx, bz){            // (30,-30): City Hall and its plaza
  lot(bx, bz, TX.plaza, 0xdedad2, 3);
  bldg({ x: bx, z: bz - 12, rot: 0, w: 30, d: 15, floors: 3, fh: 3.6, gh: 3.6, wall: 0xe8e2d4, tex: TX.stone, ts: 2.5, trim: 0xf4f0e6, wst: 'key', lit: 0.35, ground: 'none', roof: 'flat', bay: 3.4,
    extra: (s) => {
      const H = s.H, hd = s.d / 2;
      for (let i = 0; i < 6; i++) { const x = -8.75 + i * 3.5; cy(x, 0.3, hd + 2.0, 0.42, H - 0.9, 0xf4f0e6, null, 12); bb(x - 0.55, x + 0.55, 0, 0.3, hd + 1.45, hd + 2.55, 0xe0dace); bb(x - 0.55, x + 0.55, H - 0.6, H - 0.35, hd + 1.45, hd + 2.55, 0xe0dace); col(x - 0.45, x + 0.45, hd + 1.55, hd + 2.45, H); }
      bb(-10, 10, H - 0.35, H + 0.5, hd, hd + 2.7, 0xf4f0e6);
      shp(T.prism, 0, H + 0.5, hd + 1.3, 20.4, 2.4, 2.9, 0xf4f0e6, null, 0);
      bb(-10.2, 10.2, H + 0.45, H + 0.55, hd - 0.1, hd + 2.85, 0xd8d0c0);
      qd(0, H + 1.05, hd + 2.76, 4.6, 0.95, 0, 0xffffff, { uv: CS.cityhall });
      for (let i = 0; i < 3; i++) bb(-10.5 - i * 0.4, 10.5 + i * 0.4, 0, 0.05 + i * 0.03, hd, hd + 3.3 + (2 - i) * 0.45, 0xe0dace, { ns: 1 });
      for (let i = -1; i <= 1; i++) { qd(i * 3.5, 1.5, 0.02 + hd, 1.6, 3.0, 0, 0x6a4a2a, { uv: CX.doorWood }); }
      spot(SPOTS.doors, 0, hd + 3.8, 0, 1);
      cy(0, H, 0, 4.2, 3.0, 0xf4f0e6, null, 16); for (let i = 0; i < 12; i++) { const a = i * PI / 6; bb(Math.cos(a) * 4.2 - 0.2, Math.cos(a) * 4.2 + 0.2, H + 0.4, H + 2.6, Math.sin(a) * 4.2 - 0.2, Math.sin(a) * 4.2 + 0.2, 0xe0dace); }
      shp(T.hemi, 0, H + 3.0, 0, 4.4, 3.6, 4.4, 0x6aa894); cy(0, H + 6.5, 0, 0.6, 1.2, 0xf4f0e6, null, 8); shp(T.cone, 0, H + 8.1, 0, 0.75, 0.9, 0.75, 0x6aa894);
      cy(0, H + 8.5, 0, 0.05, 3.2, 0xd8d8d8, null, 6); shp(T.flag, 0.75, H + 11.1, 0, 1.5, 0.9, 1, 0xffffff, { uv: CX.flagCity, wf: (lx) => (lx + 0.5) * 0.3, wq: 3.2 });
      for (const sx of [-1, 1]) { pushF(sx * 4.25, H + 1.6, 0, sx > 0 ? HP : -HP); qd(0, 0, 0.02, 1.2, 1.2, 0, 0xffffff, { uv: TX.clock, glow: 0xfff4d8, gi: 0.8, th: 0.1 }); popF(); }
    } });
  fountain(bx, bz + 6, 3.4);
  for (const [x, c] of [[-12, CX.flagCity], [12, CX.flagFin]]) flag(bx + x, bz - 1.2, 9, c);
  for (const sx of [-1, 1]) {
    planter(bx + sx * 14, bz + 6, 3, 1.4, true); tree(bx + sx * 15, bz + 15, 1.1, 'lolli'); tree(bx + sx * 15, bz - 1, 1.0, 'lolli');
    bench(bx + sx * 6, bz + 11.5, yawOf(-sx * 6, -5.5)); bench(bx + sx * 9, bz + 5, sx > 0 ? HP : -HP, sx > 0);
  }
  // the golden acorn
  pushF(bx - 9, 0, bz + 15, 0.4); bb(-0.8, 0.8, 0.08, 1.0, -0.8, 0.8, 0x3a3a3a); shp(T.ball, 0, 1.9, 0, 0.8, 1.0, 0.8, 0xe8b83a, { mat: 1 }); shp(T.hemi, 0, 2.2, 0, 0.95, 0.6, 0.95, 0x8a5a2a); cy(0, 2.75, 0, 0.08, 0.35, 0x6a4a2a, null, 6); popF(); addWorld(bx - 9.8, bx - 8.2, bz + 14.2, bz + 15.8, 2);
  deco(() => { newsBox(bx + 12, bz + 18.8, PI, 0xc8402e); bikeRack(bx + 4, bz + 18.6, 0, true); });
}
function finA(bx, bz){             // (90,-90): Hedge Fund Capital, Golden Acorn Insurance
  lot(bx, bz, TX.plaza, 0xd6d4d0, 3);
  tower({ x: bx - 10, z: bz - 8, rot: PI, w: 15, d: 15, floors: 15, sign: 'hedge', topSign: 'hedge', glass: 0xd8ecf4, frame: 0x2f3a44, crown: 0xcfe4ff });
  tower({ x: bx + 10, z: bz + 9, rot: 0, w: 13, d: 13, floors: 11, sign: 'insure', topSign: 'insure', glass: 0xf4ecd8, frame: 0x5a4a3a, stone: 0xc8bca8, crown: 0xffd890, helipad: true });
  pushF(bx - 6, 0, bz + 10, 0.3); bb(-0.6, 0.6, 0.08, 0.8, -0.6, 0.6, 0x3a3a3a); for (let i = 0; i < 3; i++) box(0, 1.6 + i * 0.9, 0, 0.9 - i * 0.2, 0.9, 0.9 - i * 0.2, 0xc8a24a, { mat: 1 }, i * 0.5); popF(); addWorld(bx - 6.7, bx - 5.3, bz + 9.3, bz + 10.7, 2);
  for (const [x, z] of [[-2, 4], [-13, 14], [2, -16]]) planter(bx + x, bz + z, 2.2, 2.2, rnd() < 0.5);
  bench(bx - 3, bz + 13, -HP); bench(bx + 1, bz - 3, PI, true);
  for (const [x, z] of [[-16, 16], [16, -16], [3, 16]]) tree(bx + x, bz + z, 1.0, 'lolli');
}
function finB(bx, bz){             // (90,30): the Nut Exchange
  lot(bx, bz, TX.plaza, 0xd6d4d0, 3);
  tower({ x: bx + 6, z: bz - 7, rot: -HP, w: 16, d: 16, floors: 13, sign: 'exchange', topSign: 'exchange', glass: 0xe4eef4, frame: 0x24303a, ticker: true, helipad: false });
  bldg({ x: bx - 11, z: bz + 10, rot: -HP, w: 16, d: 14, floors: 6, fh: 3.4, gh: 4.2, wall: 0xd8d0c0, tex: TX.stone, ts: 2.5, trim: 0xf0ece4, wst: 'frame', ground: 'door', canopy: true, bay: 2.8, lit: 0.5, roof: 'flat' });
  fountain(bx + 8, bz + 12, 3);
  for (let i = 0; i < 4; i++) flag(bx - 2 + i * 0, bz - 14 + i * 4, 8, i & 1 ? CX.flagFin : CX.flagCity, -HP);
  for (const [x, z] of [[16, 18], [0, 18], [-18, -16]]) tree(bx + x, bz + z, 1.0, 'lolli');
  bench(bx + 2, bz + 7, HP); bench(bx + 14, bz + 4, 0, true); planter(bx + 2, bz + 17.5, 4, 1.2, true);
}
function apartments(bx, bz){       // (90,90): Hazel Heights
  lot(bx, bz, TX.grass, 0x7aa851, 4);
  const ap = (w, fl, o) => dtB(w, 13, fl, 'door', Object.assign({ balc: 0.45, fire: -1, roof: 'flat', wac: 0.15, lit: 0.55 }, o));
  row(bx, bz, 'N', [ap(20, 5, { signTop: 'apts', wall: 0xc8826a, tex: TX.brick, ts: 2 }), ap(20, 5, { fire: 2 })]);
  row(bx, bz, 'S', [shopB(13, 13, 2, 'juice', { roof: 'flat' }), ap(27, 4, { wall: 0xe8d8b8, tex: TX.stucco })]);
  // a community garden in the middle: raised beds, sunflowers, a shed
  for (let i = 0; i < 4; i++) { const x = bx - 13 + i * 7; bb(x - 2.2, x + 2.2, 0.08, 0.4, bz - 2.5, bz + 2.5, 0x8a5a3a, { uv: TX.planks }); bb(x - 2.0, x + 2.0, 0.4, 0.42, bz - 2.3, bz + 2.3, 0x5a4030); deco(() => { for (let k = 0; k < 6; k++) shp(T.blob, x + rr(-1.6, 1.6), 0.55, bz + rr(-1.9, 1.9), 0.25, 0.2, 0.25, rpick([0x4f9a3a, 0x6ab04a, 0xd84a3a]), { wa: 0.02 }); }); addWorld(x - 2.2, x + 2.2, bz - 2.5, bz + 2.5, 0.5); }
  for (let k = 0; k < 5; k++) { const x = bx + 14 + (k % 2) * 0.6, z = bz - 2 + k; cy(x, 0.08, z, 0.03, 1.8, 0x4a8a3a, null, 4); shp(T.cyl12, x, 1.95, z, 0.28, 0.06, 0.28, 0xf2c21a, { wa: 0.03 }, 0, 0.5); }
  bb(bx + 15.5, bx + 18, 0.08, 2.2, bz - 1, bz + 2, 0x8a6a4a, { uv: TX.wood }); shp(T.prism, bx + 16.75, 2.2, bz + 0.5, 2.7, 0.8, 3.3, 0x5a4a3a, null, HP); addWorld(bx + 15.5, bx + 18, bz - 1, bz + 2, 2.6);
  bench(bx - 17, bz, -HP); tree(bx - 17, bz - 4, 1.1); tree(bx + 10, bz + 3.5, 0.9);
}
function shoppingA(bx, bz){        // (30,30): grocer, florist / The Hollow Bean, Nutty Buns
  lot(bx, bz, TX.brickpave, 0xd8c8b0, 2.5);
  row(bx, bz, 'N', [shopB(14, 14, 3, 'grocer'), shopB(12, 14, 2, 'florist'), shopB(14, 14, 3, 'laundry', { roof: 'flat' })]);
  row(bx, bz, 'S', [shopB(14, 12, 3, 'cafe', { sb: 4.2 }), shopB(12, 14, 2, 'bakery', { roof: 'gable', roofCol: 0x8a4a3a }), dtB(14, 14, 4, 'door', { balc: 0.4, fire: -1 })]);
  alley(bx, bz, bz - 6, bz + 6);
  // the café terrace
  for (let i = 0; i < 3; i++) cafeSet(bx - 17.5 + i * 4.3, bz + 17.3, 1);
  deco(() => menuBoard(bx - 6.6, bz + 18.8, 0));
  // Nutty Buns' delivery truck in the alley, boxes by its back door
  truck(bx + 1, bz + 2.8, -HP, 'bakery', 0xf4ead6);
  for (let k = 0; k < 5; k++) crate(bx + rr(-5, -1), 0.08 + (k > 2 ? 0.7 : 0), bz + 5.2 + rr(-0.3, 0.3), 0.65, 0xc8a06a);
  // the grocer's fruit stands out front
  pushF(bx - 13, 0, bz - 19.2, 0); for (let i = 0; i < 3; i++) { box(-2 + i * 1.6, 0.6, 0, 1.4, 0.5, 0.8, 0xa87a4a, { uv: TX.planks }, 0, 0.25); deco(() => { for (let k = 0; k < 8; k++) shp(T.ball, -2.5 + i * 1.6 + (k % 4) * 0.33, 0.92, -0.15 + (k >> 2) * 0.3, 0.13, 0.13, 0.13, [0xd83a2a, 0xf09a2a, 0x7ab83a][i]); }); } popF();
  addWorld(bx - 15.8, bx - 10.2, bz - 19.6, bz - 18.8, 0.9);
  deco(() => { for (let i = 0; i < 4; i++) cy(bx - 2 + i * 0.6, 0.08, bz - 19.2, 0.22, 0.45, 0x7a8a9a, null, 8); for (let i = 0; i < 12; i++) shp(T.blob, bx - 2 + rr(-0.2, 2), 0.75, bz - 19.2 + rr(-0.2, 0.2), 0.12, 0.12, 0.12, rpick([0xe83a5a, 0xf2d23a, 0xf4f4f4, 0xa85ad8]), { wa: 0.02 }); });
  bench(bx + 17, bz + 18.9, PI, true); bikeRack(bx + 11, bz + 18.8, 0, true);
}
function shoppingB(bx, bz){        // (30,90): bistro, juice... and flats with balconies
  lot(bx, bz, TX.brickpave, 0xd8c8b0, 2.5);
  row(bx, bz, 'N', [shopB(14, 12, 3, 'bistro', { sb: 3.6, wall: 0x9a5a4a, tex: TX.brick, ts: 2 }), shopB(11, 14, 3, 'diner', { roof: 'flat' }), dtB(15, 14, 4, 'door', { balc: 0.4 })]);
  row(bx, bz, 'S', [dtB(20, 14, 4, 'door', { balc: 0.5, wall: 0xf0d8c0, tex: TX.stucco, fire: -1 }), dtB(20, 14, 5, 'door', { balc: 0.4, fire: -1 })]);
  alley(bx, bz, bz - 4, bz + 6);
  for (let i = 0; i < 3; i++) cafeSet(bx - 17.6 + i * 4.4, bz - 17.4, 4);
  deco(() => menuBoard(bx - 5.6, bz - 18.8, PI));
  planter(bx + 17.5, bz - 18.7, 2.2, 0.9, true);
}
function shoppingC(bx, bz){        // (-30,90): the corner shop row and the townhouses
  lot(bx, bz, TX.brickpave, 0xd8c8b0, 2.5);
  row(bx, bz, 'N', [shopB(14, 14, 2, 'minimart', { roof: 'gable', roofCol: 0x6a5a4a }), shopB(12, 14, 3, 'juice', { roof: 'flat' }), dtB(14, 14, 3, 'door', { wall: 0xf5e1a4, tex: TX.stucco, wst: 'shutter', shutter: 0x3f6a8a, fbox: 0.6 })]);
  const th = [];
  for (let i = 0; i < 6; i++) th.push({ w: 6.4, d: 11, floors: 3, ground: 'door', doorX: -1.4, canopy: false, wall: rpick(PASTEL.concat([0xb5654a, 0xc8826a])), tex: rnd() < 0.4 ? TX.brick : TX.stucco, ts: 2, trim: 0xfaf6ee, wst: 'frame', fbox: 0.5, bay: 3.2, make: bldg, roof: 'gable', roofCol: rpick([0x5a6470, 0x7a4a3a, 0x4a4a52]), lit: 0.55, sb: 2.6 });
  row(bx, bz, 'S', th, -19.2);
  for (let i = 0; i < 6; i++) { const x = bx - 19.2 + 6.4 * i + 3.2 + 1.4; planter(x + 1.6, bz + 19.2, 0.8, 0.5, true); }
  alley(bx, bz, bz - 6, bz + 6);
  // somebody's bike, and a missing pet poster on a post
  bikeRack(bx + 6, bz - 18.8, 0, true);
  cy(bx + 2, 0.08, bz - 18.9, 0.06, 2.6, 0x6a4a2a, null, 6); qd(bx + 2, 1.6, bz - 18.83, 0.36, 0.48, 0, 0xffffff, { uv: CX.missing }); addWorld(bx + 1.85, bx + 2.15, bz - 19.05, bz - 18.75, 2.6);
}
function fence(x0, z0, x1, z1, hex, gaps){
  // a picket fence along an axis-aligned line, with gaps [[from, to]] along it (world)
  const alongX = Math.abs(z1 - z0) < 0.01, a0 = alongX ? Math.min(x0, x1) : Math.min(z0, z1), a1 = alongX ? Math.max(x0, x1) : Math.max(z0, z1), c = alongX ? z0 : x0;
  const pieces = []; let s = a0;
  for (const g of (gaps || []).slice().sort((p, q) => p[0] - q[0])) { if (g[0] > s) pieces.push([s, g[0]]); s = Math.max(s, g[1]); }
  if (a1 > s) pieces.push([s, a1]);
  for (const [p, q] of pieces) {
    const m = (p + q) / 2, L = q - p;
    if (prop('fence', alongX ? m : c, alongX ? c : m, alongX ? 0 : HP, { len: L, color: hex })) continue;
    pushF(alongX ? m : c, 0, alongX ? c : m, alongX ? 0 : HP);
    bb(-L / 2, L / 2, 0.3, 0.38, -0.03, 0.03, hex); bb(-L / 2, L / 2, 0.75, 0.83, -0.03, 0.03, hex);
    if (!S.low) deco(() => { for (let t = -L / 2 + 0.1; t < L / 2; t += 0.2) { bb(t - 0.045, t + 0.045, 0.08, 0.95, 0.03, 0.07, hex, { nb: 1 }); box(t, 0.95, 0.05, 0.064, 0.064, 0.04, hex, null, 0, 0, PI / 4); } });
    for (let t = -L / 2; t <= L / 2 + 0.01; t += Math.max(1, L / Math.ceil(L / 2.4))) bb(t - 0.06, t + 0.06, 0.08, 1.05, -0.06, 0.06, hex);
    popF();
    if (alongX) addWorld(p, q, c - 0.08, c + 0.08, 1); else addWorld(c - 0.08, c + 0.08, p, q, 1);
  }
}
function hedge(x0, x1, z0, z1, h){ bb(x0, x1, 0.08, h, z0, z1, 0x4a8a3a, { uv: TX.hedge }); addWorld(x0, x1, z0, z1, h); }
function residential(bx, bz){      // (-90,30): six little houses and their gardens
  lot(bx, bz, TX.grass, 0x7aa851, 4);
  const walls = [0xf4e3c1, 0xc9dfe8, 0xf0c9b5, 0xd5e3c3, 0xe8d0e8, 0xf5f0e0, 0xbfd8d0], roofs = [0x8a4a3a, 0x5a6470, 0x7a5a3a, 0x4a6a5a, 0x6a4a5a];
  for (const side of ['N', 'S']) for (let i = 0; i < 3; i++) {
    const sgn = side === 'S' ? 1 : -1, cx = bx - 13.33 + i * 13.33, edge = bz + sgn * 20;
    const w = rr(7.6, 9), d = rr(6.6, 7.6), fz = edge - sgn * 5.2;
    house({ x: cx + rr(-1, 1), z: fz - sgn * d / 2, rot: side === 'S' ? 0 : PI, w, d, floors: rnd() < 0.45 ? 2 : 1, wall: rpick(walls), roof: rpick(roofs), shutter: rpick([0x3f6a8a, 0x8a3f3f, 0x3f7a4f, 0xf4f4f4]), door: rpick([0x8a2a2a, 0x2a4a7a, 0x2f6a3a, 0xe0b030]) });
    // front path, picket fence with a gate, a mailbox
    const hx = cx;
    tiles(4, hx - 0.6, hx + 0.6, Math.min(edge, fz), Math.max(edge, fz), 0.086, TX.paver, 0xc8bca8, 1.2, { ns: 1 });
    fence(cx - 6.65, edge - sgn * 0.3, cx + 6.65, edge - sgn * 0.3, rpick([0xf8f6f0, 0xf8f6f0, 0xe8e0d0]), [[hx - 0.8, hx + 0.8]]);
    if (!prop('mailbox', hx + 1.3, edge - sgn * 0.75, side === 'S' ? PI : 0, { color: 0x2a5a9a })) deco(() => { pushF(hx + 1.3, 0, edge - sgn * 0.75, side === 'S' ? PI : 0); cy(0, 0.08, 0, 0.05, 1.0, 0x6a4a2a, null, 6); bb(-0.2, 0.2, 1.0, 1.3, -0.28, 0.28, rpick([0x2a5a9a, 0xc8402e, 0x3a6a4a])); shp(T.hemi, 0, 1.3, 0, 0.2, 0.15, 0.28, 0x2a5a9a, null, 0, 0, 0); popF(); });
    // flower beds and shrubs along the fence
    deco(() => { for (let k = 0; k < 7; k++) { const fx = cx + rr(-6, 6); if (Math.abs(fx - hx) < 1.2) continue; shp(T.blob, fx, 0.3, edge - sgn * rr(0.8, 1.4), 0.25, 0.22, 0.25, rpick([0xe85a5a, 0xf2d23a, 0xf4f4f4, 0xe88ab0, 0x4f9a3a]), { wa: 0.02 }); } });
    // the garden: something different in each
    const g = (i + (side === 'S' ? 1 : 0)) % 4, yz = bz + sgn * 3;
    if (g === 0) { for (const sx of [-1, 1]) cy(cx + sx * 3, 0.08, yz, 0.05, 2.0, 0x6a4a2a, null, 6); bb(cx - 3, cx + 3, 1.97, 1.99, yz - 0.01, yz + 0.01, 0xe8e8e8); for (let k = 0; k < 6; k++) qd(cx - 2.4 + k * 0.95, 1.65, yz, 0.6, rr(0.5, 0.8), 0, rpick([0xf4f4f4, 0xe85a5a, 0x5a8ac0, 0xf2d23a, 0xe88ab0]), { wf: (lx, ly) => (0.5 - ly) * 0.12, wq: 2.2 }); }
    else if (g === 1) { bb(cx - 1.2, cx + 1.2, 0.08, 1.0, yz - 0.6, yz + 0.6, 0xa85a3a, { uv: TX.planks }); shp(T.prism, cx, 1.0, yz, 2.6, 0.6, 1.5, 0x5a4a3a); qd(cx, 0.95, yz + sgn * 0.62, 0.5, 0.25, side === 'S' ? 2 : 0, 0xffffff, { uv: CX.dog }); addWorld(cx - 1.2, cx + 1.2, yz - 0.6, yz + 0.6, 1.2); }
    else if (g === 2) { tree(cx + 3, yz, 1.2, 'round'); for (const sx of [-0.3, 0.3]) bb(cx + 3 + sx - 0.02, cx + 3 + sx + 0.02, 0.6, 3.2, yz + 0.9, yz + 0.94, 0x8a8a7a); bb(cx + 2.6, cx + 3.4, 0.55, 0.62, yz + 0.75, yz + 1.1, 0x8a5a3a); }
    else { cy(cx - 2, 0.08, yz, 0.25, 0.8, 0xd8d0c0, null, 8); cy(cx - 2, 0.88, yz, 0.6, 0.12, 0xd8d0c0, null, 10); cy(cx - 2, 0.95, yz, 0.5, 0.05, 0x7fc0e0, { mat: 1 }, 10); shp(T.ball, cx + 1.5, 0.45, yz, 0.3, 0.35, 0.28, 0x8a5a3a); shp(T.ball, cx + 1.5, 0.95, yz, 0.2, 0.2, 0.2, 0x8a5a3a); shp(T.cone, cx + 1.5, 1.35, yz, 0.2, 0.35, 0.2, 0xc8402e); addWorld(cx - 2.6, cx - 1.4, yz - 0.6, yz + 0.6, 1); }
    if (rnd() < 0.7) tree(cx + rpick([-4.8, 4.8]), edge - sgn * 2.6, rr(0.9, 1.2), rnd() < 0.3 ? 'pine' : 'round');
  }
  // hedges between the gardens and a wooden fence down the middle
  for (const sgn of [-1, 1]) for (const k of [-1, 1]) hedge(bx + k * 6.67 - 0.35, bx + k * 6.67 + 0.35, sgn > 0 ? bz + 0.4 : bz - 19.4, sgn > 0 ? bz + 19.4 : bz - 0.4, 1.0);
  bb(bx - 20, bx + 20, 0.08, 1.6, bz - 0.08, bz + 0.08, 0x9a7050, { uv: TX.wood }); addWorld(bx - 20, bx + 20, bz - 0.1, bz + 0.1, 1.6);
}
function park(bx, bz){             // (-30,30): Nutworth Park
  lot(bx, bz, TX.grass, 0x6fae4f, 4);
  const pc = 0xd8cdb0;
  tiles(4, bx - 1.4, bx + 1.4, bz - 20, bz + 20, 0.09, TX.paver, pc, 1.4, { ns: 1 });
  tiles(4, bx - 20, bx + 20, bz - 1.4, bz + 1.4, 0.091, TX.paver, pc, 1.4, { ns: 1 });
  cy(bx, 0.08, bz, 5.2, 0.013, pc, { ns: 1, uv: TX.paver }, 16);
  // the founder's statue (with a pigeon on his head)
  bb(bx - 0.9, bx + 0.9, 0.08, 1.6, bz - 0.9, bz + 0.9, 0xc8c0b0, { uv: TX.stone }); qd(bx, 1.0, bz + 0.91, 0.75, 0.5, 0, 0xffffff, { uv: CX.plaque });
  const br = 0x8a6a3a;
  pushF(bx, 1.6, bz, 0.3); shp(T.ball, 0, 0.9, 0, 0.45, 0.7, 0.4, br, { mat: 1 }); shp(T.ball, 0, 1.75, 0.05, 0.33, 0.33, 0.33, br, { mat: 1 }); for (const sx of [-1, 1]) shp(T.cone6, sx * 0.17, 2.1, 0.05, 0.08, 0.2, 0.08, br, { mat: 1 }); for (let k = 0; k < 4; k++) shp(T.ball, 0, 0.6 + k * 0.42, -0.55 - Math.sin(k * 0.8) * 0.3, 0.32 - k * 0.03, 0.34, 0.3, br, { mat: 1 }); shp(T.ball, 0.3, 1.25, 0.35, 0.13, 0.16, 0.13, 0xc8a24a, { mat: 1 }); shp(T.ball, 0, 2.15, 0, 0.12, 0.1, 0.16, 0x8a8e98); shp(T.ball, 0, 2.25, -0.1, 0.07, 0.07, 0.07, 0x8a8e98); popF();
  addWorld(bx - 0.9, bx + 0.9, bz - 0.9, bz + 0.9, 3.6);
  for (let k = 0; k < 14; k++) { const a = k * PI / 7 + 0.2, r = 4.4; if (Math.abs(Math.sin(a * 2)) < 0.35) continue; shp(T.blob, bx + Math.cos(a) * r, 0.3, bz + Math.sin(a) * r, 0.35, 0.25, 0.35, rpick([0xe85a5a, 0xf2d23a, 0xf4f4f4, 0xe88ab0, 0xa85ad8]), { wa: 0.02 }); }
  // the pond (NE), with lily pads, a duck house and ducks
  const px = bx + 10.5, pz = bz - 10.5;
  cy(px, 0.08, pz, 6.2, 0.12, 0xa8a090, null, 16); cy(px, 0.08, pz, 5.8, 0.14, 0x5fa6c8, { mat: 1, uv: TX.water }, 16);
  for (let k = 0; k < 16; k++) { const a = k * PI / 8; shp(T.blob, px + Math.cos(a) * 6.1, 0.2, pz + Math.sin(a) * 6.1, rr(0.35, 0.55), 0.25, rr(0.35, 0.5), rpick([0x9a958a, 0xa8a398, 0x8a8578])); }
  for (let k = 0; k < 6; k++) cy(px + rr(-4, 4), 0.22, pz + rr(-4, 4), rr(0.3, 0.5), 0.01, 0x4f8a3a, { wa: 0.02, wq: 0.8 }, 8);
  cy(px + 2.5, 0.08, pz + 1.5, 0.08, 1.6, 0x6a4a2a, null, 6); bb(px + 2.0, px + 3.0, 1.6, 2.3, pz + 1.0, pz + 2.0, 0xe8d8b0); shp(T.prism, px + 2.5, 2.3, pz + 1.5, 1.2, 0.6, 1.2, 0xa8402e);
  for (const [dx, dz, c] of [[-1.5, -1, 0xf4f4f0], [0.5, -2.5, 0xf4f4f0], [-2.5, 1.5, 0xf2d23a]]) { pushF(px + dx, 0, pz + dz, rr(0, 6)); shp(T.ball, 0, 0.3, 0, 0.25, 0.17, 0.35, c, { wa: 0.03, wq: 0.7 }); shp(T.ball, 0, 0.5, -0.25, 0.12, 0.12, 0.12, c, { wa: 0.03, wq: 0.7 }); bb(-0.04, 0.04, 0.47, 0.51, -0.45, -0.34, 0xf09a2a, { wa: 0.03, wq: 0.7 }); popF(); }
  addWorld(px - 5.5, px + 5.5, pz - 5.5, pz + 5.5, 0.5);
  // the playground (SW)
  const qx = bx - 10.5, qz = bz + 10.5;
  cy(qx, 0.08, qz, 6.5, 0.012, 0xc8664a, { ns: 1, uv: TX.rubber }, 16);
  bb(qx - 3.2, qx - 1.8, 1.5, 1.62, qz - 3.2, qz - 1.8, 0xe0b030); for (const [a, b] of [[-3.2, -3.2], [-1.8, -3.2], [-3.2, -1.8], [-1.8, -1.8]]) cy(qx + a, 0.08, qz + b, 0.07, 2.4, 0x2a6ab0, null, 6); shp(T.pyr, qx - 2.5, 2.8, qz - 2.5, 1.9, 0.8, 1.9, 0xd83a2a);
  box(qx - 2.5, 0.85, qz - 0.4, 0.8, 0.08, 3.4, 0xf2c21a, null, 0, 0.5); for (const s of [-1, 1]) box(qx - 2.5 + s * 0.42, 1.0, qz - 0.4, 0.05, 0.2, 3.4, 0xd8a01a, null, 0, 0.5);
  for (let k = 0; k < 5; k++) bb(qx - 3.25, qx - 2.95, 0.3 + k * 0.28, 0.34 + k * 0.28, qz - 3.6, qz - 3.4, 0x2a6ab0);
  for (const s of [-1, 1]) { box(qx + 2.5 + s * 1.6, 1.2, qz - 0.4, 0.08, 2.5, 0.08, 0xd83a2a, null, 0, 0.25); box(qx + 2.5 + s * 1.6, 1.2, qz + 0.4, 0.08, 2.5, 0.08, 0xd83a2a, null, 0, -0.25); }
  bb(qx + 0.8, qx + 4.2, 2.36, 2.46, qz - 0.05, qz + 0.05, 0xd83a2a);
  for (const s of [-0.8, 0.8]) { const sw = (lx, ly) => (0.5 - ly) * 0.12; for (const c2 of [-0.25, 0.25]) bb(qx + 2.5 + s + c2 - 0.01, qx + 2.5 + s + c2 + 0.01, 0.6, 2.36, qz - 0.01, qz + 0.01, 0x8a8a8a, { wf: (lx, ly) => (0.5 - ly) * 0.12, wq: 1.6 }); bb(qx + 2.5 + s - 0.28, qx + 2.5 + s + 0.28, 0.56, 0.62, qz - 0.15, qz + 0.15, 0x2a2a2a, { wa: 0.12, wq: 1.6 }); void sw; }
  bb(qx - 1, qx + 1, 0.08, 0.3, qz + 3, qz + 5, 0xa8845a); bb(qx - 0.85, qx + 0.85, 0.08, 0.27, qz + 3.15, qz + 4.85, 0xe8d8a8, { uv: TX.sand });
  pushF(qx + 2.6, 0, qz + 3.6, 0); cy(0, 0.08, 0, 0.12, 0.4, 0x6a6a6a, null, 6); box(0, 0.5, 0, 3.0, 0.08, 0.3, 0x3a8a4a, null, 0, 0, 0.18); popF();
  addWorld(qx - 3.3, qx - 1.7, qz - 3.3, qz - 1.7, 2.4);
  // a gazebo (NW)
  const gx = bx - 10.5, gz = bz - 10.5;
  cy(gx, 0.08, gz, 3.4, 0.16, 0xa8845a, { uv: TX.planks }, 8);
  for (let k = 0; k < 8; k++) { const a = k * PI / 4 + PI / 8; cy(gx + Math.cos(a) * 3.0, 0.24, gz + Math.sin(a) * 3.0, 0.09, 2.6, 0xf4f0e6, null, 6); }
  shp(T.cone, gx, 3.6, gz, 3.9, 1.8, 3.9, 0x6aa894, null, PI / 8); shp(T.ball, gx, 4.6, gz, 0.18, 0.18, 0.18, 0xe8c25a);
  cy(gx, 0.24, gz, 3.05, 0.06, 0xf4f0e6, null, 8);
  bench(gx, gz + 1.8, 0); bench(gx, gz - 1.8, PI);
  // picnic (SE)
  for (const [ox, oz] of [[8, 9], [13, 13]]) { const tx = bx + ox, tz = bz + oz; bb(tx - 1, tx + 1, 0.75, 0.82, tz - 0.45, tz + 0.45, 0x9a6a42, { uv: TX.wood }); for (const s of [-1, 1]) { bb(tx - 1, tx + 1, 0.42, 0.47, tz + s * 0.75 - 0.15, tz + s * 0.75 + 0.15, 0x9a6a42); bb(tx + s * 0.8 - 0.05, tx + s * 0.8 + 0.05, 0.08, 0.8, tz - 0.9, tz + 0.9, 0x7a5a3a); } deco(() => { cy(tx + 0.3, 0.82, tz, 0.05, 0.12, 0xf4f0e6, null, 8); shp(T.ball, tx - 0.3, 0.88, tz + 0.1, 0.12, 0.06, 0.12, 0xd83a2a); }); SPOTS.benches.push({ x: tx, z: tz - 0.75, yaw: PI }); }
  // trees, hedges with gaps at the four gates, lamps and benches along the paths
  for (const [a, b] of [[-17, -17], [-17, 4], [-6, -17], [4, -17], [17, 4], [17, 17], [4, 17], [-6, 17], [-17, 17], [17, -4], [-4, 6], [6, 4.5], [14, 6], [-15, -4]]) tree(bx + a + rr(-0.8, 0.8), bz + b + rr(-0.8, 0.8), rr(1.0, 1.4), rnd() < 0.2 ? 'pine' : 'round');
  for (const [a0, a1] of [[-19.6, -2], [2, 19.6]]) { hedge(bx + a0, bx + a1, bz - 19.6, bz - 19.0, 0.9); hedge(bx + a0, bx + a1, bz + 19.0, bz + 19.6, 0.9); hedge(bx - 19.6, bx - 19.0, bz + a0, bz + a1, 0.9); hedge(bx + 19.0, bx + 19.6, bz + a0, bz + a1, 0.9); }
  for (const [a, b] of [[2, 8], [-2, 14], [2, -12], [-2, -6], [8, 2], [-12, -2], [14, -2], [-6, 2]]) lamp(bx + a, bz + b, 0, 1);
  for (const z of [-9, 9]) { bench(bx + 2.0, bz + z, HP, z > 0); bench(bx - 2.0, bz + z + 2, -HP); }
  for (const x of [-15, 15]) bench(bx + x, bz - 2.0, PI);
  // park sign at the south gate, ice cream cart, a kite stuck in a tree
  pushF(bx + 3.6, 0, bz + 19.0, PI); for (const s of [-1, 1]) cy(s * 1.1, 0.08, 0, 0.07, 1.6, 0x5a3a22, null, 6); bb(-1.3, 1.3, 1.0, 1.65, -0.05, 0.05, 0x2f5a3a); qd(0, 1.32, -0.06, 2.5, 0.55, 2, 0xffffff, { uv: CS.park }); popF();
  pushF(bx - 4.5, 0, bz + 16.5, 0.3); bb(-0.9, 0.9, 0.45, 1.3, -0.5, 0.5, 0xe8f4fa); qd(0, 0.9, -0.51, 1.6, 0.33, 2, 0xffffff, { uv: CS.scoops }); for (const s of [-1, 1]) cyr(s * 0.75, 0.4, 0, 0.32, 0.1, 0x3a3a3a, null, 10, 0, 0, HP); cy(0, 1.3, 0, 0.04, 1.3, 0xd8d8d8, null, 6); shp(T.cone, 0, 2.75, 0, 1.2, 0.45, 1.2, 0xffffff, { uv: CA[2], wa: 0.015, wq: 2 }); popF(); addWorld(bx - 5.5, bx - 3.5, bz + 15.8, bz + 17.2, 1.3);
  pushF(bx + 6 - 0.8, 5.2, bz + 4.5, 0.5); qdr(0, 0, 0, 0.9, 0.9, 0, 0, 0xd83a2a, { wa: 0.05, wq: 3 }, 0); for (let k = 0; k < 5; k++) bb(-0.03, 0.03, -0.6 - k * 0.3, -0.35 - k * 0.3, -0.01, 0.01, rpick([0xf2d23a, 0x2a6ab0]), { wa: 0.06 + k * 0.03, wq: 3 }); popF();
  // a bus stop on the south side
  busStop(bx + 12, bz + 18.9, PI);
}
function industrial(bx, bz){       // (-90,-90): warehouses, a container yard, the old mill
  lot(bx, bz, TX.concrete, 0xa8a398, 4);
  warehouse({ x: bx - 6, z: bz - 12, rot: 0, w: 26, d: 14, h: 8, wall: 0x8a9aa6, sign: 'gopher', docks: 3, door: 0xd8c8a0 });
  warehouse({ x: bx + 13.5, z: bz - 1, rot: -HP, w: 20, d: 12, h: 7, wall: 0xc8a07a, sign: 'feathers', docks: 2, door: 0xf4f4ee });
  // yard markings and oil stains
  for (let k = 0; k < 6; k++) qd(bx - 14 + k * 4, 0.086, bz + 3, 0.12, 4, 4, 0xf2d23a, { ns: 1 });
  deco(() => { for (let k = 0; k < 8; k++) cy(bx + rr(-16, 6), 0.083, bz + rr(-2, 16), rr(0.4, 1.1), 0.002, 0x6a6862, { ns: 1 }, 8); });
  // containers, stacked
  const cc = [0xc8402e, 0x2f6ab0, 0x3a8a4a, 0xe0a030, 0x7a4a8a, 0xd8d8d0];
  container(bx - 15, 0.08, bz + 9, HP, rpick(cc), 'gopher'); container(bx - 15, 2.68, bz + 9, HP, rpick(cc)); container(bx - 11.8, 0.08, bz + 10, HP, rpick(cc), 'raccoon');
  container(bx - 4, 0.08, bz + 17, 0, rpick(cc)); container(bx + 3, 0.08, bz + 17, 0, rpick(cc), 'feathers'); container(bx - 0.5, 2.68, bz + 17, 0, rpick(cc));
  // a trailer at the dock, a forklift, pallets and drums
  truck(bx - 10, bz + 1.2, PI, 'gopher', 0xe8e8e0);
  pushF(bx + 1, 0, bz + 5, 0.6); bb(-0.6, 0.6, 0.3, 1.2, -0.9, 0.9, 0xf2c21a); bb(-0.5, 0.5, 1.2, 2.1, 0.2, 0.9, 0x2a2a2a, { nb: 1 }); bb(-0.55, 0.55, 2.1, 2.16, -0.1, 0.95, 0xf2c21a); for (const sx of [-0.45, 0.45]) bb(sx - 0.04, sx + 0.04, 0.3, 2.8, -1.0, -0.92, 0x3a3a3a); for (const sx of [-0.3, 0.3]) bb(sx - 0.06, sx + 0.06, 0.12, 0.18, -2.1, -1.0, 0x3a3a3a); for (const [a, b] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) cyr(a, 0.3, b, 0.3, 0.2, 0x222222, null, 8, 0, 0, HP); popF();
  addWorld(bx + 0.2, bx + 1.8, bz + 4, bz + 6, 2);
  for (let k = 0; k < 4; k++) { pallet(bx + 2 + (k % 2) * 1.4, bz + 9 + (k >> 1) * 1.3, 0); deco(() => { crate(bx + 2 + (k % 2) * 1.4, 0.18, bz + 9 + (k >> 1) * 1.3, 0.8, 0xb88a5a); }); }
  for (let k = 0; k < 5; k++) drum(bx - 6 + (k % 3) * 0.7, bz + 12 + (k > 2 ? 0.7 : 0), rpick([0x3a6aa8, 0xc8402e, 0x3a8a4a]));
  addWorld(bx + 1.2, bx + 4.2, bz + 8.3, bz + 11.1, 1);
  // the old mill's silos
  for (let k = 0; k < 3; k++) { const x = bx + 9 + k * 4.4, z = bz + 15.4; cy(x, 0.08, z, 2.1, 13, 0xd8d0c0, { uv: TX.concrete }, 12); shp(T.cone, x, 13.9, z, 2.2, 1.7, 2.2, 0x9a9a9a); for (const y of [4, 8, 12]) cy(x, y, z, 2.15, 0.15, 0x8a8a8a, null, 12); addWorld(x - 2.1, x + 2.1, z - 2.1, z + 2.1, 13); }
  bb(bx + 9.9, bx + 10.1, 0.08, 14, bz + 13.2, bz + 13.4, 0x5a5e62);
  pushF(bx + 13.4, 0, bz + 17.6, 0); qd(0, 9, 0, 3.6, 0.75, 0, 0xffffff, { uv: CS.mill }); popF();
  // a low wall and a gate along the streets
  for (const [x0, x1, z0, z1] of [[bx - 20, bx - 6, bz + 19.4, bz + 19.8], [bx + 2, bx + 20, bz + 19.4, bz + 19.8], [bx - 20, bx - 19.6, bz - 4, bz + 19.8]]) { bb(x0, x1, 0.08, 1.1, z0, z1, 0xb8b2a6, { uv: TX.concrete }); addWorld(x0, x1, z0, z1, 1.1); }
  dumpster(bx + 4, bz - 3, 0, 0x3a5a3a);
}
function construction(bx, bz){     // (-90,-30): Beaver Tower, going up
  lot(bx, bz, TX.dirt, 0xa08262, 4);
  // the hoarding: plywood with a banner, a gate on the south side
  const hc = 0x5a7a9a;
  const seg = (x0, x1, z0, z1) => { bb(x0, x1, 0.08, 2.4, z0, z1, hc, { uv: TX.plywood }); addWorld(x0, x1, z0, z1, 2.4); };
  seg(bx - 19.8, bx + 19.8, bz - 19.8, bz - 19.5); seg(bx - 19.8, bx - 19.5, bz - 19.5, bz + 19.8); seg(bx + 19.5, bx + 19.8, bz - 19.5, bz + 19.8);
  seg(bx - 19.8, bx - 4, bz + 19.5, bz + 19.8); seg(bx + 4, bx + 19.8, bz + 19.5, bz + 19.8);
  for (const [x, z, f] of [[bx - 9, bz + 19.81, 0], [bx, bz - 19.81, 2], [bx + 19.81, bz, 1], [bx - 19.81, bz, 3]]) qd(x, 1.4, z, f === 0 ? 8.5 : 12, f === 0 ? 1.6 : 2.25, f, 0xffffff, { uv: CX.banner, glow: 0xffffff, gi: 0.5, th: 0.3 });
  qd(bx + 9, 1.4, bz + 19.82, 1.6, 0.8, 0, 0xffffff, { uv: CX.hardhat });
  for (const s of [-1, 1]) { cy(bx + s * 4, 0.08, bz + 19.65, 0.1, 2.6, 0x3a3a3a, null, 6); bb(bx + s * 4 - 0.1, bx + s * 4 + 0.1, 2.5, 2.9, bz + 19.6, bz + 19.7, 0xf2a21a, { glow: 0xffa030, gi: 1.2, th: 0.2 }); }
  // the frame: four floors of slabs, the top one just columns and rebar
  const fx = bx - 4, fz = bz - 6, fw = 20, fd = 14;
  for (let k = 0; k < 5; k++) {
    const y = k * 3.6;
    if (k > 0 && k < 4) bb(fx - fw / 2, fx + fw / 2, y - 0.3, y, fz - fd / 2, fz + fd / 2, 0xb8b4aa, { uv: TX.concrete });
    if (k < 4) for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const x = fx - fw / 2 + 0.3 + i * (fw - 0.6) / 4, z = fz - fd / 2 + 0.3 + j * (fd - 0.6) / 2; if (k === 3 && (i + j) % 2) { for (let r2 = 0; r2 < 4; r2++) bb(x - 0.18 + (r2 & 1) * 0.32, x - 0.14 + (r2 & 1) * 0.32, y, y + 1.4, z - 0.18 + (r2 >> 1) * 0.32, z - 0.14 + (r2 >> 1) * 0.32, 0x8a4a2a); continue; } bb(x - 0.25, x + 0.25, y, y + 3.6 - (k < 3 ? 0.3 : 1.8), z - 0.25, z + 0.25, 0xc8c4ba); if (k === 0) addWorld(x - 0.25, x + 0.25, z - 0.25, z + 0.25, 3.3); }
  }
  // scaffolding with green netting on the front
  for (let i = 0; i <= 6; i++) bb(fx - fw / 2 + i * fw / 6 - 0.04, fx - fw / 2 + i * fw / 6 + 0.04, 0.08, 11.5, fz + fd / 2 + 1.2, fz + fd / 2 + 1.28, 0x9aa0a6);
  for (let k = 1; k <= 3; k++) { bb(fx - fw / 2, fx + fw / 2, k * 3.6 - 0.06, k * 3.6, fz + fd / 2 + 0.2, fz + fd / 2 + 1.3, 0xa8845a, { uv: TX.planks }); bb(fx - fw / 2, fx + fw / 2, k * 3.6 + 0.9, k * 3.6 + 0.96, fz + fd / 2 + 1.25, fz + fd / 2 + 1.3, 0xf2c21a); }
  tiles(0, fx - fw / 2, fx - fw / 2 + 7, 3.6, 11, fz + fd / 2 + 1.33, TX.netting, 0x4a8a5a, 3.5, { wa: 0.03, wq: 1.2 });
  // the tower crane
  const kx = bx + 13, kz = bz - 13;
  bb(kx - 1.6, kx + 1.6, 0.08, 1.2, kz - 1.6, kz + 1.6, 0x9a9690);
  for (let f = 0; f < 4; f++) { pushF(kx, 0, kz, f * HP); tiles(0, -0.8, 0.8, 1.2, 31, 0.8, TX.lattice, 0xf2c21a, 1.6); popF(); }
  bb(kx - 1.0, kx + 1.0, 31, 33, kz - 1.0, kz + 1.0, 0xf2c21a); bb(kx - 0.8, kx + 0.8, 31.5, 33, kz + 1.0, kz + 2.4, 0x3a4a5a, { mat: 1 });
  const jl = 26, cl = 6;
  for (const f of [0, 2]) { pushF(kx - jl / 2 + 1, 33, kz, HP); tiles(f, -0.6, 0.6, 0, 1.2, 0, TX.lattice, 0xf2c21a, 1.2); popF(); }
  bb(kx - jl, kx + cl, 33, 34.2, kz - 0.6, kz + 0.6, 0xf2c21a, { uv: TX.lattice });
  bb(kx + cl - 3, kx + cl, 31.8, 33.2, kz - 1.0, kz + 1.0, 0x8a8a8a, { uv: TX.concrete });
  shp(T.pyr, kx, 36.2, kz, 1.4, 4, 1.4, 0xf2c21a); box(kx - 8, 35.1, kz, 16.3, 0.05, 0.05, 0x3a3a3a, null, 0, 0, 0.26); box(kx + 3, 35.1, kz, 6.2, 0.05, 0.05, 0x3a3a3a, null, 0, 0, -0.6);
  const hx = kx - 17;
  bb(hx - 0.5, hx + 0.5, 32.6, 33, kz - 0.5, kz + 0.5, 0x3a3a3a);
  bb(hx - 0.02, hx + 0.02, 14, 32.6, kz - 0.02, kz + 0.02, 0x2a2a2a, { wf: (lx, ly) => (0.5 - ly) * 0.25, wq: 0.9 });
  bb(hx - 0.25, hx + 0.25, 13.5, 14, kz - 0.25, kz + 0.25, 0xf2c21a, { wa: 0.25, wq: 0.9 });
  for (let k = 0; k < 6; k++) bb(hx - 0.7 + (k % 3) * 0.47, hx - 0.25 + (k % 3) * 0.47, 12.6 + (k > 2 ? 0.28 : 0), 12.85 + (k > 2 ? 0.28 : 0), kz - 0.4, kz + 0.4, 0xb5654a, { wa: 0.25, wq: 0.9 });
  beacon(kx - jl, 34.4, kz); beacon(kx, 38.3, kz);
  addWorld(kx - 1.6, kx + 1.6, kz - 1.6, kz + 1.6, 31);
  // the site office, a portable loo, a sand pile, pipes, bricks, an excavator
  bb(bx + 10, bx + 18, 0.3, 3.0, bz + 9, bz + 12, 0xe8e2d0, { uv: TX.corr }); qd(bx + 14, 2.4, bz + 8.98, 3.8, 0.8, 2, 0xffffff, { uv: CS.office }); qd(bx + 11.5, 1.3, bz + 8.98, 0.9, 2.0, 2, 0x5a6a7a, { uv: CX.doorWood }); qd(bx + 16, 1.7, bz + 8.98, 1.4, 0.9, 2, 0xffffff, glowO(1, { uv: CW[1] })); addWorld(bx + 10, bx + 18, bz + 9, bz + 12, 3);
  for (let k = 0; k < 3; k++) shp(T.hemi, bx + 12 + k * 0.45, 1.05, bz + 8.6, 0.16, 0.12, 0.18, [0xf2c21a, 0xf4f4f4, 0xf06a1a][k]);
  bb(bx + 11.4, bx + 13.4, 0.08, 0.95, bz + 7.8, bz + 8.8, 0x8a6a4a);
  bb(bx + 3, bx + 4.4, 0.08, 2.4, bz + 16, bz + 17.4, 0x2a6ab0); shp(T.hemi, bx + 3.7, 2.4, bz + 16.7, 0.8, 0.25, 0.8, 0xe8e8e8); qd(bx + 3.7, 2.0, bz + 15.99, 1.3, 0.28, 2, 0xffffff, { uv: CS.potty }); addWorld(bx + 3, bx + 4.4, bz + 16, bz + 17.4, 2.4);
  shp(T.cone, bx - 14, 0.08 + 1.1, bz + 12, 3.2, 2.2, 3.2, 0xd8b878, { uv: TX.sand });
  for (let k = 0; k < 5; k++) cyr(bx - 8, 0.4 + (k > 2 ? 0.7 : 0), bz + 15 + (k % 3) * 0.75 - (k > 2 ? -0.35 : 0), 0.36, 5, 0x6a7a8a, null, 10, 0, 0, HP);
  for (let k = 0; k < 2; k++) { pallet(bx + 6 + k * 1.5, bz + 3, 0); bb(bx + 5.6 + k * 1.5, bx + 6.4 + k * 1.5, 0.18, 0.9, bz + 2.7, bz + 3.3, 0xb5654a, { uv: TX.brick }); }
  addWorld(bx - 16, bx - 12, bz + 10, bz + 14, 2); addWorld(bx - 10.6, bx - 5.4, bz + 14.5, bz + 16.6, 1.2);
  pushF(bx + 8, 0, bz + 12, 0.5);
  for (const s of [-1, 1]) bb(s * 1.1 - 0.35, s * 1.1 + 0.35, 0.08, 0.8, -1.8, 1.8, 0x2a2a2a);
  bb(-1.2, 1.2, 0.8, 1.9, -1.4, 1.4, 0xf2c21a); bb(-0.2, 1.1, 1.9, 3.2, -0.2, 1.2, 0x3a4a5a, { mat: 1 }); bb(-0.25, 1.15, 3.2, 3.3, -0.25, 1.25, 0xf2c21a);
  box(-0.5, 2.9, -2.2, 0.35, 0.4, 3.2, 0xf2c21a, null, 0, 0.6); box(-0.5, 2.6, -4.0, 0.3, 2.6, 0.35, 0xf2c21a, null, 0, -0.3); bb(-1.0, 0, 0.9, 1.6, -4.9, -4.2, 0x5a5a5a);
  popF(); addWorld(bx + 6.5, bx + 9.5, bz + 9.5, bz + 14.5, 3);
  // cones and barriers by the gate
  for (const s of [-1, 1]) cone(bx + s * 4.8, bz + 22.5); barrier(bx - 8, bz + 22.4, 0);
}
// the edge of town: a sidewalk ring round the outside (open where the streets run on out to the ring road),
// a belt of trees, and the welcome sign. Past that it's the world's (js/world.js): no more backdrop here.
function outskirts(){
  const y = 0.08, wc = 0xc8c2b6, cc = 0xd8d4ca;
  // the pieces of [-130, 130] not on a street
  const open = []; let p0 = -130;
  for (const r of ROADS) { if (r - RH > p0) open.push([p0, r - RH]); p0 = r + RH; }
  if (p0 < 130) open.push([p0, 130]);
  for (const s of [-1, 1]) {
    const z0 = s > 0 ? 127 : -130, z1 = s > 0 ? 130 : -127, cz0 = s * 127 - 0.25 * (s < 0 ? 1 : 0), cz1 = s * 127 + 0.25 * (s > 0 ? 1 : 0);
    for (const [a, b] of open) {
      tiles(4, a, b, z0, z1, y, TX.paver, wc, 2, { ns: 1 }, 0.03);
      const ca = Math.max(a, -127), cb = Math.min(b, 127);
      if (cb > ca) bb(ca, cb, 0, 0.1, cz0, cz1, cc, { ns: 1, nb: 1 });
      // along x = ±127..130 (the corners are done by the strips along z)
      const ia = Math.max(a, -127), ib = Math.min(b, 127);
      if (ib > ia) { tiles(4, z0, z1, ia, ib, y, TX.paver, wc, 2, { ns: 1 }, 0.03); bb(cz0, cz1, 0, 0.1, ia, ib, cc, { ns: 1, nb: 1 }); }
    }
    // the curb's ends where the sidewalk stops at a street
    for (const r of ROADS) for (const e of [r - RH, r + RH]) { if (Math.abs(e) >= 130) continue; bb(e - 0.125, e + 0.125, 0, 0.1, z0, z1, cc, { ns: 1, nb: 1 }); bb(z0, z1, 0, 0.1, e - 0.125, e + 0.125, cc, { ns: 1, nb: 1 }); }
    for (let a = -90; a <= 90; a += 60) { for (const off of [-12, 12]) { lamp(a + off, s * 127.55, yawOf(0, -s), 1); lamp(s * 127.55, a + off, yawOf(-s, 0), 1); } }
  }
  // a belt of trees and hedges just beyond the walkable edge (clear of the streets running out)
  for (let k = 0; k < 110; k++) {
    const side = k % 4, t = rr(-145, 145), dd = rr(137, 147);
    const x = side === 0 || side === 1 ? t : side === 2 ? -dd : dd, z = side === 0 ? -dd : side === 1 ? dd : t;
    if (ROADS.some((r) => Math.abs((side < 2 ? x : z) - r) < 10.5)) continue;
    if (Math.abs(x) < 136 && Math.abs(z) < 136) continue;
    tree(x, z, rr(1.1, 1.6), rnd() < 0.35 ? 'pine' : 'round', true);
  }
  // the welcome sign
  pushF(16, 0, 138.5, PI); for (const s of [-1, 1]) cy(s * 3.6, 0, 0, 0.18, 3.4, 0x5a3a22, null, 6); bb(-4.2, 4.2, 1.2, 3.8, -0.1, 0.1, 0x3a6a4a); qd(0, 2.5, -0.11, 8, 2.5, 2, 0xffffff, { uv: CX.welcome, glow: 0xffffff, gi: 0.6, th: 0.2 }); popF();
  addWorld(12, 20, 138.3, 138.7, 3.8);
}

// kerbside parking along the town's streets (HX.parkSpots: the vehicles module parks cars there): in the kerb lane,
// facing the way that side's traffic goes (right-hand traffic), clear of the crossings, the bank's front and the crew's drive
function parking(){
  const out = HX.parkSpots || (HX.parkSpots = []);
  let seed = 4242; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const skip = (x, z) => (x > -94 && x < -74 && z > 55 && z < 72) || (x > 55 && x < 72 && z > -52 && z < -12) || Math.hypot(x + 18, z - 55) < 9;
  for (const r of ROADS) for (let k = 0; k < ROADS.length - 1; k++) {
    const a = ROADS[k] + 15, b = ROADS[k + 1] - 15;
    for (const ax of [0, 1]) for (const side of [-1, 1]) {
      if (R() < 0.3) continue;
      for (let t = a + 3; t <= b - 3 + 1e-6; t += 6.5) {
        const x = ax === 0 ? t : r + side * 5.4, z = ax === 0 ? r + side * 5.4 : t;
        if (skip(x, z)) continue;
        // along x: the south side goes east (h -90°); along z: the east side goes north (h 0)
        const h = ax === 0 ? (side > 0 ? -HP : HP) : (side > 0 ? 0 : PI);
        out.push({ x, z, h, kind: 'kerb', area: 'city' });
      }
    }
  }
}

// ---------------------------------------------------------------- assembling the meshes
function makeMat(rough, metal, tex, mask, key){
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex || S.tex, emissive: 0x000000, emissiveMap: mask || S.mask, vertexColors: true, roughness: rough, metalness: metal || 0, flatShading: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = S.uNight; sh.uniforms.uTime = S.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 glow;\nattribute vec2 wv;\nvarying vec4 vGlow;\nuniform float uTime;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;\nif (wv.x > 0.0) { float ph = position.x * 0.31 + position.z * 0.23 + position.y * 0.45; transformed.x += wv.x * sin(uTime * wv.y + ph); transformed.z += wv.x * 0.8 * sin(uTime * wv.y * 0.77 + ph * 1.7); }');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vGlow;\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow.rgb * smoothstep(vGlow.w, vGlow.w + 0.12, uNight) * emissiveColor.rgb;');
  };
  m.customProgramCacheKey = () => 'heistcity-' + rough + '-' + (metal || 0) + (key || '');
  return m;
}
function finalize(){
  S.mats = [makeMat(0.86, 0), makeMat(0.28, 0.15)];
  S.stats = finalizeMap(S.chunks, 'city', S.cityMeshes);
  for (const e of S.cityMeshes) HX.scene.add(e.mesh);
}
// the merged buffers of a chunk map → meshes (not added to the scene): out gets { mesh, cx, cz, ns }
function finalizeMap(map, name, out){
  let tris = 0, verts = 0;
  for (const ch of map.values()) {
    if (!ch.vc) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(ch.p.a.slice(0, ch.p.n), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(ch.nm.a.slice(0, ch.nm.n), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(ch.uv.a.slice(0, ch.uv.n), 2));
    g.setAttribute('color', new THREE.BufferAttribute(ch.c.a.slice(0, ch.c.n), 3));
    g.setAttribute('glow', new THREE.BufferAttribute(ch.g.a.slice(0, ch.g.n), 4));
    g.setAttribute('wv', new THREE.BufferAttribute(ch.w.a.slice(0, ch.w.n), 2));
    const idx = ch.vc > 65535 ? ch.ix.a.slice(0, ch.ix.n) : Uint16Array.from(ch.ix.a.subarray(0, ch.ix.n));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere(); g.boundingSphere.radius += 0.5;
    const mesh = new THREE.Mesh(g, S.mats[ch.mat]);
    mesh.castShadow = !ch.ns; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.name = name;
    out.push({ mesh, cx: ch.cx, cz: ch.cz, ns: ch.ns });
    tris += ch.ix.n / 3; verts += ch.vc;
  }
  map.clear();
  return { tris: Math.round(tris), verts };
}
// what the cameras see from: the views' players (the camera is a few metres behind), a cutscene's camera, the menu's
const VP = [];
function viewers(){
  VP.length = 0;
  const G = HX.G;
  if (HX.cine && HX.cine.camera) VP.push(HX.cine.camera.position);
  if (!G || G.phase === 'menu' || !HX.views || !HX.views.length) { if (HX.menuCam) VP.push(HX.menuCam.position); }
  else if (G.step === 'intro' && HX.introCam) VP.push(HX.introCam.position);
  else for (const v of HX.views) if (v.p && v.p.pos) VP.push(v.p.pos);
  if (!VP.length) VP.push({ x: 0, y: 0, z: 0 });
  return VP;
}
function viewDist(){ const f = HX.scene.fog; return Math.min(f && f.isFog ? f.far + 45 : 600, HX.quality === 'low' ? 380 : 600); }
// city chunks out in the fog (the player is out in the world) aren't drawn
function cull(){
  const vp = viewers(), D = viewDist();
  for (const e of S.cityMeshes) {
    const bs = e.mesh.geometry.boundingSphere; let vis = false;
    for (const p of vp) { const dx = p.x - bs.center.x, dz = p.z - bs.center.z, r = D + bs.radius; if (dx * dx + dz * dz < r * r) { vis = true; break; } }
    e.mesh.visible = vis;
  }
  if (S.tlMesh) S.tlMesh.visible = vp.some((p) => Math.abs(p.x) < 130 + D && Math.abs(p.z) < 130 + D);
  if (S.light.c) S.light.c.on = vp.some((p) => Math.abs(p.x) < 150 + D && Math.abs(p.z) < 150 + D);
}
function glowTex(soft){
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (soft) { g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.5, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); }
  else { g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.15, 'rgba(255,255,255,0.7)'); g.addColorStop(0.45, 'rgba(255,255,255,0.15)'); g.addColorStop(1, 'rgba(255,255,255,0)'); }
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
function dynamics(){
  // traffic light lamps and the beacons on the towers: one instanced mesh, colours set per frame
  const n = S.tl.length;
  if (n) {
    const geo = new THREE.CylinderGeometry(0.15, 0.15, 0.06, 10); geo.rotateX(HP);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n);
    const o = new THREE.Object3D();
    S.tl.forEach((e, k) => { o.position.set(e.x, e.y, e.z); o.rotation.set(0, e.yaw, 0); const s = e.kind === 3 ? 1.4 : 1; o.scale.set(s, s, s); o.updateMatrix(); mesh.setMatrixAt(k, o.matrix); mesh.setColorAt(k, S.off[Math.min(e.kind, 3)]); });
    mesh.instanceMatrix.needsUpdate = true; mesh.frustumCulled = false; mesh.name = 'city-signals';
    HX.scene.add(mesh); S.tlMesh = mesh; S.tlOn = new Int8Array(n).fill(-1);
  }
  S.light.c = lightMeshes(S.halos, S.pools, 'city');
}
// halos round the lamps and pools of light under them, at night (one Points and one mesh for a whole set)
function lightMeshes(hp, pp, name){
  const out = { pts: null, pool: null };
  const nh = hp.length / 5;
  if (nh) {
    const pos = new Float32Array(nh * 3), colA = new Float32Array(nh * 3);
    for (let k = 0; k < nh; k++) { pos[k * 3] = hp[k * 5]; pos[k * 3 + 1] = hp[k * 5 + 1]; pos[k * 3 + 2] = hp[k * 5 + 2]; const c = LC(hp[k * 5 + 3]); colA[k * 3] = c.r; colA[k * 3 + 1] = c.g; colA[k * 3 + 2] = c.b; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    const m = new THREE.PointsMaterial({ size: 4.2, map: glowTex(false), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, sizeAttenuation: true });
    const pts = new THREE.Points(g, m); pts.visible = false; pts.name = name + '-halos'; HX.scene.add(pts); out.pts = pts;
  }
  // soft pools of light on the ground under the lamps
  const np = pp.length / 3;
  if (np) {
    const pos = new Float32Array(np * 12), uv = new Float32Array(np * 8), idx = new Uint16Array(np * 6);
    for (let k = 0; k < np; k++) {
      const x = pp[k * 3], z = pp[k * 3 + 1], r = pp[k * 3 + 2], y = 0.11;
      pos.set([x - r, y, z - r, x + r, y, z - r, x + r, y, z + r, x - r, y, z + r], k * 12);
      uv.set([0, 0, 1, 0, 1, 1, 0, 1], k * 8);
      idx.set([k * 4, k * 4 + 2, k * 4 + 1, k * 4, k * 4 + 3, k * 4 + 2], k * 6);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = new THREE.MeshBasicMaterial({ map: glowTex(true), color: 0xffcf8a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(g, m); mesh.visible = false; mesh.name = name + '-pools'; mesh.renderOrder = 1; HX.scene.add(mesh); out.pool = mesh;
  }
  return out;
}
function build(){
  const t0 = performance.now();
  _m = new THREE.Matrix4(); _w = new THREE.Matrix4(); _q = new THREE.Quaternion(); _e = new THREE.Euler(); _p = new THREE.Vector3(); _s = new THREE.Vector3(); _v = new THREE.Vector3();
  FR = new THREE.Matrix4();
  S.low = HX.quality === 'low';
  makeTemplates();
  makeAtlas();
  setDistricts();
  S.on = [0xff2a1a, 0xffb21e, 0x2cff6a, 0xff2020].map((h) => new THREE.Color(h));
  S.off = [0x3a1512, 0x3a2a10, 0x0f2a18, 0x2a0a0a].map((h) => new THREE.Color(h));
  S.times = {}; S.tri = {}; const triCount = () => { let n = 0; for (const ch of S.chunks.values()) n += ch.ix.n; return n / 3; }; const step = (name, fn) => { const t1 = performance.now(), c1 = triCount(); try { fn(); } catch (e) { console.error('HeistCity: ' + name + ' ' + (e && e.stack || e)); } FR = new THREE.Matrix4(); FRS.length = 0; S.mute = false; S.times[name] = (S.times[name] || 0) + Math.round(performance.now() - t1); S.tri[name] = (S.tri[name] || 0) + Math.round(triCount() - c1); };
  step('streets', streets);
  for (const bx of BLOCKS) for (const bz of BLOCKS) step('sidewalk', () => sidewalk(bx, bz));
  for (const bx of BLOCKS) for (const bz of BLOCKS) step('curb', () => curbProps(bx, bz));
  step('industrial', () => industrial(-90, -90));
  step('construction', () => construction(-90, -30));
  step('residential', () => residential(-90, 30));
  step('downtownA', () => downtownA(-30, -90));
  step('downtownC', () => downtownC(-30, -30));
  step('park', () => park(-30, 30));
  step('shoppingC', () => shoppingC(-30, 90));
  step('downtownB', () => downtownB(30, -90));
  step('civic', () => civic(30, -30));
  step('shoppingA', () => shoppingA(30, 30));
  step('shoppingB', () => shoppingB(30, 90));
  step('finA', () => finA(90, -90));
  step('finB', () => finB(90, 30));
  step('apartments', () => apartments(90, 90));
  step('outskirts', outskirts);
  step('parking', parking);
  step('finalize', finalize);
  step('dynamics', dynamics);
  S.built = true;
  window.HeistCity.kit = makeKit();
  console.log('HeistCity: atlas used to y=' + (AT.y + AT.rowH) + ' of ' + AW + ', props ' + S.props);
  console.log('HeistCity: built in ' + Math.round(performance.now() - t0) + ' ms', S.stats, 'signals ' + S.tl.length, 'halos ' + S.halos.length / 5);
}
function frame(dt){
  S.t += dt; S.uTime.value = S.t;
  const night = clamp(+HX.night || 0, 0, 1); S.uNight.value = night;
  for (const k in S.light) {
    const L = S.light[k];
    if (L.pts) { L.pts.visible = night > 0.03 && L.on !== false; L.pts.material.opacity = Math.min(1, night * 1.1); }
    if (L.pool) { L.pool.visible = night > 0.03 && L.on !== false; L.pool.material.opacity = night * 0.85; }
  }
  cull();
  const m = S.tlMesh; if (!m) return;
  let dirty = false;
  const blink = (S.t % 2.2) < 0.35 ? 1 : 0;
  for (let k = 0; k < S.tl.length; k++) {
    const e = S.tl[k];
    const on = e.kind === 3 ? blink : (sigState(e.i, e.j, e.axis) === e.kind ? 1 : 0);
    if (S.tlOn[k] !== on) { S.tlOn[k] = on; m.setColorAt(k, on ? S.on[e.kind] : S.off[e.kind]); dirty = true; }
  }
  if (dirty) m.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------- the kit: js/world.js builds the rest of the world with
// the same atlas, materials, merging and props as the town (begin → shapes, props, colliders → end → meshes per WC cell)
const RQ = { pos: new Float32Array(12), nor: new Float32Array(12), uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), idx: new Uint32Array([0, 1, 2, 0, 2, 3]), n: 4 };
const RT = { pos: new Float32Array(9), nor: new Float32Array(9), uv: new Float32Array([0, 0, 1, 0, 0.5, 1]), idx: new Uint32Array([0, 1, 2]), n: 3 };
let IDM = null;
// a free quad (world points a b c d, in order round it) facing roughly 'up' (a vector); uvs: [u,v]x4 in 0..1 of o.uv's rect
function quad4(a, b, c, d, hex, o, up, uvs){
  // (positions relative to the middle: put() picks the chunk from the matrix' translation)
  const mx = (a[0] + b[0] + c[0] + d[0]) / 4, my = (a[1] + b[1] + c[1] + d[1]) / 4, mz = (a[2] + b[2] + c[2] + d[2]) / 4;
  const P = RQ.pos; P.set([a[0] - mx, a[1] - my, a[2] - mz, b[0] - mx, b[1] - my, b[2] - mz, c[0] - mx, c[1] - my, c[2] - mz, d[0] - mx, d[1] - my, d[2] - mz]);
  IDM.makeTranslation(mx, my, mz);
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  const flip = up && (nx * up[0] + ny * up[1] + nz * up[2] < 0);
  if (flip) { nx = -nx; ny = -ny; nz = -nz; RQ.idx.set([0, 2, 1, 0, 3, 2]); } else RQ.idx.set([0, 1, 2, 0, 2, 3]);
  for (let k = 0; k < 4; k++) { RQ.nor[k * 3] = nx; RQ.nor[k * 3 + 1] = ny; RQ.nor[k * 3 + 2] = nz; }
  if (uvs) RQ.uv.set(uvs); else RQ.uv.set([0, 0, 1, 0, 1, 1, 0, 1]);
  put(RQ, IDM, hex, o);
}
function tri3(a, b, c, hex, o, up){
  const mx = (a[0] + b[0] + c[0]) / 3, my = (a[1] + b[1] + c[1]) / 3, mz = (a[2] + b[2] + c[2]) / 3;
  const P = RT.pos; P.set([a[0] - mx, a[1] - my, a[2] - mz, b[0] - mx, b[1] - my, b[2] - mz, c[0] - mx, c[1] - my, c[2] - mz]);
  IDM.makeTranslation(mx, my, mz);
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  if (up && nx * up[0] + ny * up[1] + nz * up[2] < 0) { nx = -nx; ny = -ny; nz = -nz; RT.idx.set([0, 2, 1]); } else RT.idx.set([0, 1, 2]);
  for (let k = 0; k < 3; k++) { RT.nor[k * 3] = nx; RT.nor[k * 3 + 1] = ny; RT.nor[k * 3 + 2] = nz; }
  put(RT, IDM, hex, o);
}
function kitBegin(o){
  o = o || {};
  S.saved = { rr, rnd, rpick };
  if (o.rng) { const g = o.rng; rnd = g; rr = (a, b) => a + g() * (b - a); rpick = (arr) => arr[Math.floor(g() * arr.length)]; }
  S.wmode = true; S.wspots = []; S.halos = []; S.pools = []; S.roadHit = o.roadHit || null;
  FR = new THREE.Matrix4(); FRS.length = 0; S.mute = false; IDM = new THREE.Matrix4();
}
function kitEnd(){
  const meshes = [], stats = finalizeMap(S.wchunks, 'world', meshes);
  const light = lightMeshes(S.halos, S.pools, 'world'); S.light.w = light;
  rr = S.saved.rr; rnd = S.saved.rnd; rpick = S.saved.rpick;
  S.wmode = false; S.halos = []; S.pools = []; S.roadHit = null; FR = new THREE.Matrix4(); FRS.length = 0; S.mute = false;
  return { meshes, light, stats };
}
function makeKit(){
  return {
    WC, WO, T, TX, CX, CS, CA, CW, CO, LEAF, AUTUMN, S,
    begin: kitBegin, end: kitEnd, mats: S.mats, matFor: (tex, mask, rough, metal) => { S.mats.push(makeMat(rough || 0.86, metal || 0, tex, mask, '-w' + S.mats.length)); return S.mats.length - 1; }, uNight: S.uNight, uTime: S.uTime, viewers, viewDist,
    put, box, bb, cy, cyr, shp, qd, qdr, tiles, deco, pushF, popF, wpt, quad4, tri3, halo, pool, addWorld, col, prop, onBreak, lightOff,
    SHOPS, PASTEL: typeof PASTEL !== 'undefined' ? PASTEL : null, shade, jit, glowO, win, wallLamp, roofSlabs, bldg, house, warehouse, storefront, tree, shrub, lamp, bench, hydrant, meter, bin, newsBox,
    utilBox, planter, cone, barrier, bikeRack, busStop, crate, pallet, drum, dumpster, container, truck, fence, hedge, flag, fountain, stopSign
  };
}

window.HeistCity = {
  init(hx){
    try {
      HX = hx; THREE = hx.THREE;
      ROADS = hx.ROADS || ROADS; RH = hx.RHALF || RH; BLOCKS = hx.BLOCKS || BLOCKS;
      if (hx.rr) rr = hx.rr; if (hx.rnd) rnd = hx.rnd; if (hx.rpick) rpick = hx.rpick;
      hx.signal = signal;
      hx.spots = SPOTS;
    } catch (e) { console.error('HeistCity.init', e); }
  },
  build(hx){ try { if (!HX) this.init(hx); build(); } catch (e) { console.error('HeistCity.build', e); } },
  ready(hx){ try { hx.signal = signal; hx.spots = SPOTS; } catch (e) { /* nothing */ } },
  frame(hx, dt){ try { if (S.built) frame(dt || 0); } catch (e) { if (!S.ferr) { S.ferr = 1; console.error('HeistCity.frame', e); } } },
  // for debugging: the build's numbers
  get stats(){ return Object.assign({ times: S.times, tri: S.tri }, S.stats); }
};
})();
