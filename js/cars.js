// Squirrel Heist: the cars. window.HeistCars.build(kind, HX) returns { group, body, wheels, red, blue, update }.
// Each car's static parts are merged by material into a handful of meshes (vertex colours carry the colours),
// built once per variant + palette and shared between cars.
(function(){
'use strict';

let T = null, HXr = null;
const S = { ready: false };          // shared materials, textures, lights
const TPL = new Map();               // template cache: variant:palette -> { layers, wheel, info }
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pickA = (a) => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// ---------------------------------------------------------------- canvas atlas (one per car: plates + decals)
// 256 x 256: plate (0,0)-(256,64); band B (0,64)-(256,128); square C (0,128)-(128,256); white (192,192)-(256,256)
const ATL = 256;
const R_PLATE = [0, 0, 256, 64], R_B = [0, 64, 256, 128], R_C = [0, 128, 128, 256], R_SIDE = [0, 64, 256, 192];
const WHITE_UV = [0.94, 0.06];
const PLATES = ['NUT JOB', 'ACORN 1', 'SQRL 4U', 'HONK 22', 'QUACK', 'BRB 007', 'OAK 777', 'NUTZ', 'TREE 4ME', 'FLUFFY', 'PAWS 2', 'BUSHY', 'HAZEL 9', 'CHEEKS', 'BEEP 88', 'WALNUT', 'PECAN 3', 'GO NUTS', 'HOOT 41', 'BARK 12'];
function randPlate(){ if (Math.random() < 0.55) return pickA(PLATES); const L = 'ABCDEFGHJKLMNPRSTUVWXYZ'; let s = ''; for (let i = 0; i < 3; i++) s += L[Math.floor(Math.random() * L.length)]; return s + ' ' + Math.floor(rnd(100, 999)); }
function roundRect(x, X, Y, w, h, r){ x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function drawStar(x, cx, cy, R, r){ x.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } x.closePath(); }
function makeAtlas(variant, plate){
  const c = document.createElement('canvas'); c.width = c.height = ATL;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, ATL, ATL);
  // licence plate
  const police = variant === 'police', gold = variant === 'getaway';
  x.fillStyle = gold ? '#f6d56a' : police ? '#eef3ff' : '#f7f3e6'; x.fillRect(0, 0, 256, 64);
  x.strokeStyle = gold ? '#7a4a12' : '#2b4a8a'; x.lineWidth = 5; roundRect(x, 4, 4, 248, 56, 8); x.stroke();
  x.fillStyle = gold ? '#5a2a0a' : '#1f3570'; x.font = 'bold 13px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(police ? 'ACORN CITY  PD' : 'ACORN CITY', 128, 14);
  x.font = 'bold 34px system-ui, sans-serif'; x.fillStyle = gold ? '#4a1e06' : '#1a2440';
  x.fillText(plate, 128, 40);
  if (variant === 'police') {
    x.fillStyle = '#ffffff'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#1b2434'; x.font = 'bold 40px system-ui, sans-serif'; x.fillText('POLICE', 128, 98);
    x.fillStyle = '#f5f5f0'; x.fillRect(0, 128, 128, 128);
    x.fillStyle = '#d9a520'; drawStar(x, 64, 192, 58, 25); x.fill();
    x.fillStyle = '#f4cc4a'; drawStar(x, 64, 192, 46, 20); x.fill();
    x.fillStyle = '#7a5410'; x.font = 'bold 13px system-ui, sans-serif'; x.fillText('ACORN', 64, 196);
  } else if (variant === 'taxi') {
    x.fillStyle = '#ffd23a'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#20201c'; x.font = 'bold 44px system-ui, sans-serif'; x.fillText('TAXI', 128, 98);
  } else if (variant === 'van') {
    // side panel art: Quack Pack (R_SIDE: 0,64 - 256,192)
    x.fillStyle = '#f4f1ea'; x.fillRect(0, 64, 256, 128);
    x.fillStyle = '#f5b82e'; x.fillRect(0, 160, 256, 18);
    x.fillStyle = '#e2742c'; x.fillRect(0, 178, 256, 6);
    // duck
    x.fillStyle = '#ffcf33'; x.beginPath(); x.ellipse(50, 122, 30, 22, 0, 0, TAU); x.fill();
    x.beginPath(); x.arc(70, 96, 16, 0, TAU); x.fill();
    x.fillStyle = '#f08a24'; x.beginPath(); x.moveTo(84, 92); x.lineTo(102, 97); x.lineTo(84, 103); x.closePath(); x.fill();
    x.fillStyle = '#1d1d1d'; x.beginPath(); x.arc(74, 92, 3, 0, TAU); x.fill();
    x.fillStyle = '#ffffff'; x.fillRect(32, 116, 26, 18); x.strokeStyle = '#b07a2a'; x.lineWidth = 2; x.strokeRect(32, 116, 26, 18);
    x.fillStyle = '#20406e'; x.font = 'bold 34px system-ui, sans-serif'; x.textAlign = 'left'; x.fillText('Quack', 108, 100);
    x.fillStyle = '#e2742c'; x.fillText('Pack', 116, 132);
    x.fillStyle = '#20406e'; x.font = 'italic 12px system-ui, sans-serif'; x.fillText('we deliver, quack!', 112, 152);
    x.textAlign = 'center';
  } else if (variant === 'pickup') {
    x.fillStyle = '#ffffff'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#3a2a1a'; x.font = 'bold 30px system-ui, sans-serif'; x.fillText('OAKLEY & SONS', 128, 98);
  }
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.anisotropy = 4;
  return t;
}
function uvRect(r){ return [r[0] / ATL, 1 - r[3] / ATL, r[2] / ATL, 1 - r[1] / ATL]; }

// ---------------------------------------------------------------- geometry helpers
const _m = () => new T.Matrix4(), _e = () => new T.Euler(), _q = () => new T.Quaternion(), _v = () => new T.Vector3();
let M4, EU, QU, V1, V2;
function xf(geo, x, y, z, rx, ry, rz, sx, sy, sz){
  EU.set(rx || 0, ry || 0, rz || 0); QU.setFromEuler(EU); V1.set(x || 0, y || 0, z || 0); V2.set(sx || 1, sy === undefined ? (sx || 1) : sy, sz === undefined ? (sx || 1) : sz);
  M4.compose(V1, QU, V2); geo.applyMatrix4(M4); return geo;
}
const box = (w, h, d) => new T.BoxGeometry(w, h, d);
// a box with softened edges
function sbox(w, h, d, b){
  b = Math.min(b === undefined ? 0.04 : b, w * 0.45, h * 0.45, d * 0.45);
  const s = new T.Shape(), hw = w / 2 - b, hh = h / 2 - b;
  s.moveTo(-hw, -hh); s.lineTo(hw, -hh); s.lineTo(hw, hh); s.lineTo(-hw, hh); s.closePath();
  const g = new T.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -(d - 2 * b) / 2);
  return g;
}
const cyl = (rt, rb, h, seg) => new T.CylinderGeometry(rt, rb, h, seg || 12);
// a side profile (points [z, y] in car space) extruded across the car (width centred on x = 0)
function profile(pts, width, bev, segs){
  bev = bev || 0;
  const s = new T.Shape();
  pts.forEach((p, i) => { const u = -p[0], y = p[1]; if (i) s.lineTo(u, y); else s.moveTo(u, y); });
  s.closePath();
  const g = new T.ExtrudeGeometry(s, { depth: Math.max(0.001, width - 2 * bev), bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev * 0.8, bevelSegments: segs || 2, curveSegments: 3 });
  g.translate(0, 0, -(width - 2 * bev) / 2);
  g.rotateY(Math.PI / 2);
  return g;
}
// a hull: the top line given front-to-rear, the bottom line with wheel arches added automatically
function hullPts(top, wheelZ, ar, ay, by){
  const pts = top.slice();
  const back = [];
  // bottom from rear to front, arches over each wheel
  const zs = wheelZ.slice().sort((a, b) => b - a);
  const zr = top[top.length - 1][0], zf = top[0][0];
  back.push([zr, by]);
  for (const wz of zs) {
    back.push([wz + ar, by]); back.push([wz + ar, ay]);
    for (let i = 1; i < 8; i++) { const a = i / 8 * Math.PI; back.push([wz + Math.cos(a) * ar, ay + Math.sin(a) * ar]); }
    back.push([wz - ar, ay]); back.push([wz - ar, by]);
  }
  back.push([zf, by]);
  return pts.concat(back);
}
// a beam between two points (z, y) at a given x, thickness across (wx) and depth (th)
function beam(x, z0, y0, z1, y1, wx, th){
  const dz = z1 - z0, dy = y1 - y0, len = Math.hypot(dz, dy);
  const g = box(wx, len, th);
  return xf(g, x, (y0 + y1) / 2, (z0 + z1) / 2, Math.atan2(dz, dy), 0, 0);
}
function quad(w, h){ return new T.PlaneGeometry(w, h); }

// ---------------------------------------------------------------- a layer collects pieces of geometry to merge into one mesh
class Layer {
  constructor(uv){ this.items = []; this.uv = !!uv; }
  add(geo, hex, uv, colorFn){ this.items.push({ geo, col: hex === undefined ? null : hex, uv: uv || null, colorFn: colorFn || null }); return geo; }
}
const tc = () => new T.Color();
let CT;
function mergeLayer(L){
  if (!L.items.length) return null;
  const parts = [];
  let n = 0;
  for (const it of L.items) {
    let g = it.geo.index ? it.geo.toNonIndexed() : it.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    parts.push({ g, it }); n += g.attributes.position.count;
  }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = L.uv ? new Float32Array(n * 2) : null;
  let o = 0;
  for (const { g, it } of parts) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, c = g.attributes.position.count;
    pos.set(P, o * 3); nor.set(N, o * 3);
    if (it.col !== null) CT.setHex(it.col).convertSRGBToLinear(); else CT.setRGB(1, 1, 1);
    for (let i = 0; i < c; i++) {
      if (it.colorFn) { it.colorFn(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], CT); }
      col[(o + i) * 3] = CT.r; col[(o + i) * 3 + 1] = CT.g; col[(o + i) * 3 + 2] = CT.b;
    }
    if (uv) {
      const U = g.attributes.uv && it.uv ? g.attributes.uv.array : null;
      for (let i = 0; i < c; i++) {
        if (U) { const r = it.uv; uv[(o + i) * 2] = r[0] + U[i * 2] * (r[2] - r[0]); uv[(o + i) * 2 + 1] = r[1] + U[i * 2 + 1] * (r[3] - r[1]); }
        else { uv[(o + i) * 2] = WHITE_UV[0]; uv[(o + i) * 2 + 1] = WHITE_UV[1]; }
      }
    }
    o += c;
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.BufferAttribute(pos, 3));
  out.setAttribute('normal', new T.BufferAttribute(nor, 3));
  out.setAttribute('color', new T.BufferAttribute(col, 3));
  if (uv) out.setAttribute('uv', new T.BufferAttribute(uv, 2));
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}

// ---------------------------------------------------------------- shared things
function glowTexture(){
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.55)'); g.addColorStop(0.6, 'rgba(255,255,255,0.14)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new T.CanvasTexture(c);
}
function envTexture(r){
  // a soft studio-ish sky to reflect: blue above, a warm bright horizon, a darker ground, two soft light panels
  try {
    const c = document.createElement('canvas'); c.width = 256; c.height = 128;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#5f8fc8'); g.addColorStop(0.38, '#a9c8e6'); g.addColorStop(0.49, '#f4e2c8'); g.addColorStop(0.52, '#8a8278'); g.addColorStop(1, '#3a3632');
    x.fillStyle = g; x.fillRect(0, 0, 256, 128);
    x.fillStyle = 'rgba(255,255,255,0.85)'; x.fillRect(40, 18, 60, 14); x.fillRect(160, 24, 46, 10);
    const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.mapping = T.EquirectangularReflectionMapping;
    const pm = new T.PMREMGenerator(r);
    const rt = pm.fromEquirectangular(t);
    pm.dispose(); t.dispose();
    return rt.texture;
  } catch (e) { return null; }
}
function initShared(HX){
  if (S.ready) return;
  T = HX.THREE; HXr = HX;
  M4 = _m(); EU = _e(); QU = _q(); V1 = _v(); V2 = _v(); CT = tc();
  S.env = envTexture(HX.renderer);
  const std = (o) => new T.MeshStandardMaterial(Object.assign({ flatShading: true, vertexColors: true }, o));
  S.matte = std({ roughness: 0.82, metalness: 0 });
  S.chrome = std({ roughness: 0.22, metalness: 0.85, envMap: S.env, envMapIntensity: 1.0 });
  S.glass = std({ roughness: 0.08, metalness: 0.2, envMap: S.env, envMapIntensity: 0.9 });
  S.glassClear = std({ roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.32, depthWrite: false, envMap: S.env, envMapIntensity: 1.0 });
  S.wheel = std({ roughness: 0.6, metalness: 0.15, envMap: S.env, envMapIntensity: 0.6 });
  S.head = new T.MeshStandardMaterial({ color: new T.Color(0xfff6dc).convertSRGBToLinear(), emissive: new T.Color(0xfff0c8).convertSRGBToLinear(), emissiveIntensity: 0.5, roughness: 0.2, flatShading: true });
  S.sign = new T.MeshStandardMaterial({ color: new T.Color(0xfff3c4).convertSRGBToLinear(), emissive: new T.Color(0xffd870).convertSRGBToLinear(), emissiveIntensity: 0.2, roughness: 0.4, flatShading: true, vertexColors: true });
  S.glowTex = glowTexture();
  S.glow = new T.MeshBasicMaterial({ map: S.glowTex, vertexColors: true, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
  S.glow.toneMapped = false;
  // two headlight spots for the getaway car, always in the scene (so the light count never changes), dark by day
  S.spots = [];
  for (let i = 0; i < 2; i++) {
    const sp = new T.SpotLight(0xffe2b8, 0, 46, 0.52, 0.65, 1.3);
    sp.castShadow = false;
    HX.scene.add(sp); HX.scene.add(sp.target);
    S.spots.push(sp);
  }
  S.ready = true;
}

// ---------------------------------------------------------------- the variants
const PAL = {
  getaway: [{ body: 0xd8342a, trim: 0xf3e6c8, seat: 0xf1e1c0, dash: 0x7a1e18, rim: 0xf3eee2 }],
  police: [{ body: 0x1d2027, trim: 0xf6f6f2, rim: 0xc8ccd2 }],
  sedan: [0x3f7fd6, 0x5aa86a, 0xe0a13a, 0x9aa3ad, 0x7c58b8, 0x2f8f8f, 0xd9cfbd, 0x8a2f3a].map(b => ({ body: b, rim: 0xc8ccd2 })),
  hatch: [0xe86a5a, 0x84c46a, 0x5bbad6, 0xf2c14e, 0xef9bbf, 0xf3efe4].map(b => ({ body: b, rim: 0xeeeeea })),
  taxi: [{ body: 0xf6c21c, rim: 0xc8ccd2 }],
  van: [{ body: 0xf4f1ea, rim: 0xc8ccd2 }, { body: 0xf4f1ea, rim: 0xc8ccd2 }],
  pickup: [0xa8472f, 0x3f6e44, 0x2f527e, 0xcbb487, 0x5b5f66].map(b => ({ body: b, rim: 0xd8d8d4 }))
};
const TRAFFIC = [['sedan', 30], ['hatch', 22], ['taxi', 15], ['van', 15], ['pickup', 18]];
function pickVariant(){ let t = 0; for (const v of TRAFFIC) t += v[1]; let r = Math.random() * t; for (const v of TRAFFIC) { r -= v[1]; if (r <= 0) return v[0]; } return 'sedan'; }

const DARK = 0x1c1e22, TIRE = 0x23252a, GREY = 0x55585f, PLASTIC = 0x2c2e33, LINE = 0x141518;

// a wheel: a rounded tyre and a rim with spokes, axis along x, merged into one mesh (vertex colours)
const WHEELS = new Map();
function wheelGeo(rim, white){
  const key = rim + ':' + (white ? 1 : 0);
  if (WHEELS.has(key)) return WHEELS.get(key);
  const L = new Layer(false);
  const pts = [[0.2, -0.15], [0.31, -0.155], [0.355, -0.13], [0.375, -0.06], [0.375, 0.06], [0.355, 0.13], [0.31, 0.155], [0.2, 0.15]].map(p => new T.Vector2(p[0], p[1]));
  const tire = new T.LatheGeometry(pts, 16); tire.rotateZ(Math.PI / 2);
  const wc = new T.Color(0xf3efe4).convertSRGBToLinear(), tcol = new T.Color(TIRE).convertSRGBToLinear();
  L.add(tire, TIRE, null, white ? (x, y, z, c) => { const r = Math.hypot(y, z); if (r > 0.235 && r < 0.3 && Math.abs(x) > 0.1) c.copy(wc); else c.copy(tcol); } : null);
  L.add(xf(cyl(0.22, 0.22, 0.27, 14), 0, 0, 0, 0, 0, Math.PI / 2), rim);
  L.add(xf(cyl(0.1, 0.12, 0.31, 10), 0, 0, 0, 0, 0, Math.PI / 2), white ? 0xd8342a : GREY);
  L.add(xf(cyl(0.04, 0.04, 0.33, 6), 0, 0, 0, 0, 0, Math.PI / 2), 0xe8e8e8);
  for (let i = 0; i < 5; i++) L.add(xf(box(0.29, 0.05, 0.36), 0, 0, 0, i * TAU / 10, 0, 0), white ? 0xe8e2d4 : 0x9a9ea6);
  const g = mergeLayer(L); WHEELS.set(key, g); return g;
}

// common detail helpers (write into the layers of template B)
function plates(B, zf, yf, zr, yr){
  B.paint.add(xf(quad(0.56, 0.14), 0, yf, zf - 0.006, 0, Math.PI, 0), 0xffffff, uvRect(R_PLATE));
  B.paint.add(xf(quad(0.56, 0.14), 0, yr, zr + 0.006, 0, 0, 0), 0xffffff, uvRect(R_PLATE));
  B.matte.add(xf(box(0.6, 0.17, 0.02), 0, yf, zf + 0.004), DARK);
  B.matte.add(xf(box(0.6, 0.17, 0.02), 0, yr, zr - 0.004), DARK);
}
function mirrors(B, z, y, w, col){
  for (const s of [-1, 1]) {
    B.paint.add(xf(sbox(0.2, 0.13, 0.08, 0.03), s * (w / 2 + 0.12), y, z), col);
    B.chrome.add(xf(box(0.12, 0.03, 0.04), s * (w / 2 + 0.03), y - 0.05, z + 0.01), 0xd0d4da);
    B.glass.add(xf(box(0.16, 0.09, 0.01), s * (w / 2 + 0.12), y, z + 0.045), 0x9ab6cc);
  }
}
function handles(B, zs, y, w){ for (const z of zs) for (const s of [-1, 1]) B.chrome.add(xf(sbox(0.035, 0.04, 0.17, 0.012), s * (w / 2 + 0.005), y, z), 0xdfe2e6); }
function seams(B, zs, y0, y1, w){ for (const z of zs) for (const s of [-1, 1]) B.matte.add(xf(box(0.012, y1 - y0, 0.018), s * (w / 2 + 0.002), (y0 + y1) / 2, z), LINE); }
function archTrim(B, wz, ay, ar, w, hex){
  for (const s of [-1, 1]) {
    const g = new T.TorusGeometry(ar + 0.03, 0.07, 4, 10, Math.PI);
    B.matte.add(xf(g, s * (w / 2 - 0.02), ay, wz, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2, 0), hex);
  }
  // the dark inside of the wheel well
  B.matte.add(xf(box(w - 0.26, 0.32, ar * 2 - 0.06), 0, ay + ar - 0.18, wz), 0x18191c);
}
function headGlow(B, pts, z, pool){
  for (const p of pts) B.glow.add(xf(quad(1.1, 1.1), p[0], p[1], z - 0.05, 0, Math.PI, 0), 0xffe9c4, [0, 0, 1, 1]);
  if (pool) B.glow.add(xf(quad(3.6, 8.5), 0, 0.09, z - 5.0, -Math.PI / 2, 0, 0), 0x8a7458, [0, 0, 1, 1]);
}
function tailGlow(B, pts, z){
  for (const p of pts) B.glow.add(xf(quad(0.7, 0.7), p[0], p[1], z + 0.05), 0xff3020, [0, 0, 1, 1]);
  B.glow.add(xf(quad(2.6, 2.4), 0, 0.09, z + 1.3, -Math.PI / 2, 0, 0), 0x501008, [0, 0, 1, 1]);
}

// ---------------------------------------------------------------- template builders
function newB(){
  return { paint: new Layer(true), matte: new Layer(), chrome: new Layer(), glass: new Layer(), head: new Layer(), tail: new Layer(), rev: new Layer(),
    glow: new Layer(true), red: new Layer(), blue: new Layer(), steer: new Layer(), sign: new Layer(),
    info: { wheels: [], head: [], tail: [], exhaust: [0.55, 0.3, 2.3], width: 2.0, steer: null, glassClear: false, wheelWhite: false } };
}

function buildGetaway(pal){
  const B = newB(), I = B.info, W = 2.0, wz = [-1.4, 1.4], ar = 0.46, ay = 0.37;
  I.wheels = [[-0.94, 0.37, -1.4], [0.94, 0.37, -1.4], [-0.94, 0.37, 1.4], [0.94, 0.37, 1.4]];
  I.glassClear = true; I.wheelWhite = true;
  const top = [[-2.24, 0.36], [-2.3, 0.56], [-2.24, 0.76], [-2.0, 0.86], [-1.2, 0.9], [-0.82, 0.93], [-0.74, 0.56], [0.98, 0.56], [1.06, 0.9], [1.9, 0.9], [2.2, 0.84], [2.3, 0.62], [2.25, 0.36]];
  B.paint.add(profile(hullPts(top, wz, ar, ay, 0.3), W, 0.07, 2), pal.body);
  // the cockpit's side walls (doors) and their chrome caps
  for (const s of [-1, 1]) {
    B.paint.add(xf(sbox(0.14, 0.6, 1.86, 0.05), s * 0.93, 0.64, 0.12), pal.body);
    B.chrome.add(xf(sbox(0.16, 0.04, 1.9, 0.015), s * 0.93, 0.95, 0.12), 0xe4e6ea);
    // tail fins
    B.paint.add(profile([[1.3, 0.88], [2.24, 1.08], [2.28, 0.86]], 0.12, 0.02, 1), pal.body).translate(s * 0.86, 0, 0);
    // side spear
    B.chrome.add(xf(box(0.02, 0.035, 3.6), s * 1.005, 0.8, 0.0), 0xe4e6ea);
    // cream side cove
    B.paint.add(xf(box(0.012, 0.16, 1.5), s * 1.002, 0.64, -0.1), pal.trim);
  }
  // interior: carpet, seats, dashboard, gauges
  B.matte.add(xf(box(1.66, 0.03, 1.66), 0, 0.575, 0.12), 0x5a3426);
  for (const s of [-1, 1]) {
    const x = s * 0.45;
    B.matte.add(xf(sbox(0.66, 0.14, 0.62, 0.05), x, 0.64, 0.42), pal.seat);
    B.matte.add(xf(sbox(0.66, 0.74, 0.18, 0.06), x, 0.98, 0.8, 0.14, 0, 0), pal.seat);
    for (const k of [-1, 0, 1]) B.matte.add(xf(box(0.04, 0.6, 0.02), x + k * 0.16, 0.98, 0.7, 0.14, 0, 0), 0xc9a77a);
    B.matte.add(xf(sbox(0.4, 0.24, 0.14, 0.05), x, 1.46, 0.88, 0.14, 0, 0), pal.seat);
  }
  B.matte.add(xf(sbox(1.84, 0.26, 0.34, 0.05), 0, 0.82, -0.62), pal.dash);
  B.matte.add(xf(box(1.7, 0.05, 0.3), 0, 0.97, -0.68), 0x3a1410);
  for (const gx of [-0.58, -0.34]) { B.chrome.add(xf(cyl(0.075, 0.075, 0.03, 10), gx, 0.86, -0.44, Math.PI / 2, 0, 0), 0xdadde2); B.matte.add(xf(cyl(0.058, 0.058, 0.03, 10), gx, 0.86, -0.43, Math.PI / 2, 0, 0), 0xf6efdc); }
  B.chrome.add(xf(box(0.36, 0.08, 0.03), 0.4, 0.86, -0.445), 0xdadde2);
  // steering column (static) and wheel (its own mesh, turned by update)
  B.matte.add(beam(-0.45, -0.6, 0.86, -0.42, 0.98, 0.06, 0.06), 0x2a2a2a);
  I.steer = { x: -0.45, y: 1.0, z: -0.38, tilt: -0.55 };
  B.steer.add(new T.TorusGeometry(0.19, 0.028, 5, 16), 0x2a1c16);
  B.steer.add(xf(cyl(0.05, 0.05, 0.05, 8), 0, 0, 0, Math.PI / 2, 0, 0), 0xd8342a);
  B.steer.add(xf(box(0.36, 0.03, 0.02), 0, 0, 0), 0xc8ccd2);
  B.steer.add(xf(box(0.03, 0.18, 0.02), 0, -0.09, 0), 0xc8ccd2);
  // windshield: chrome frame + clear glass
  const wf = [-0.8, 0.92], wt = [-0.56, 1.44];
  for (const s of [-1, 1]) B.chrome.add(beam(s * 0.86, wf[0], wf[1], wt[0], wt[1], 0.06, 0.06), 0xe4e6ea);
  B.chrome.add(xf(box(1.78, 0.06, 0.07), 0, wt[1], wt[0]), 0xe4e6ea);
  B.glass.add(beam(0, wf[0] + 0.01, wf[1] + 0.02, wt[0], wt[1] - 0.02, 1.66, 0.02), 0xcfe6f2);
  // nose: grille, round headlights with chrome rings, an acorn hood ornament
  B.matte.add(xf(sbox(1.0, 0.28, 0.08, 0.04), 0, 0.58, -2.3), 0x24252a);
  for (let i = 0; i < 4; i++) B.chrome.add(xf(box(0.98, 0.025, 0.03), 0, 0.48 + i * 0.065, -2.34), 0xe8eaee);
  B.chrome.add(xf(sbox(1.06, 0.06, 0.06, 0.02), 0, 0.73, -2.31), 0xe8eaee);
  I.head = [[-0.7, 0.66], [0.7, 0.66]];
  for (const h of I.head) {
    B.head.add(xf(cyl(0.15, 0.15, 0.1, 14), h[0], h[1], -2.26, Math.PI / 2, 0, 0));
    B.chrome.add(xf(new T.TorusGeometry(0.155, 0.03, 4, 14), h[0], h[1], -2.3), 0xe8eaee);
  }
  B.chrome.add(xf(new T.SphereGeometry(0.06, 8, 6), 0, 0.97, -2.0), 0xd9a14a);
  B.chrome.add(xf(new T.SphereGeometry(0.065, 8, 4, 0, TAU, 0, Math.PI / 2), 0, 1.0, -2.0), 0x8a5a2a);
  // bumpers with overriders
  B.chrome.add(xf(sbox(2.02, 0.16, 0.2, 0.06), 0, 0.4, -2.33), 0xe8eaee);
  B.chrome.add(xf(sbox(2.02, 0.16, 0.2, 0.06), 0, 0.4, 2.33), 0xe8eaee);
  for (const s of [-1, 1]) { B.chrome.add(xf(sbox(0.1, 0.24, 0.12, 0.04), s * 0.42, 0.48, -2.4), 0xe8eaee); B.chrome.add(xf(sbox(0.1, 0.24, 0.12, 0.04), s * 0.42, 0.48, 2.4), 0xe8eaee); }
  // tail lights in the fins, reverse lights, exhaust
  I.tail = [[-0.86, 0.92], [0.86, 0.92]];
  for (const t of I.tail) { B.tail.add(xf(cyl(0.085, 0.085, 0.1, 10), t[0], t[1], 2.26, Math.PI / 2, 0, 0)); B.chrome.add(xf(new T.TorusGeometry(0.09, 0.02, 4, 10), t[0], t[1], 2.3), 0xe8eaee); }
  for (const s of [-1, 1]) B.rev.add(xf(sbox(0.18, 0.08, 0.04, 0.015), s * 0.5, 0.64, 2.3));
  for (const s of [-1, 1]) B.chrome.add(xf(cyl(0.05, 0.05, 0.3, 8), s * 0.62, 0.3, 2.3, Math.PI / 2, 0, 0), 0xc8ccd2);
  I.exhaust = [0.62, 0.3, 2.45];
  mirrors(B, -0.72, 1.02, 1.9, 0xe8eaee);
  handles(B, [0.6], 0.84, 2.0);
  seams(B, [-0.78, 0.92], 0.34, 0.92, 2.0);
  for (const z of wz) B.matte.add(xf(box(W - 0.26, 0.3, ar * 2 - 0.08), 0, ay + ar - 0.18, z), 0x18191c);
  plates(B, -2.44, 0.42, 2.33, 0.66);
  headGlow(B, I.head, -2.32, false);
  tailGlow(B, I.tail, 2.32);
  return B;
}

// a closed car: hull + greenhouse (glass) + roof and pillars (paint)
function closedBody(B, o, pal){
  const W = o.w || 2.0;
  B.paint.add(profile(hullPts(o.top, o.wz, o.ar, o.ay, 0.3), W, 0.08, 2), pal.body);
  const c = o.cab, cw = c.w || 1.7;
  // greenhouse in glass
  B.glass.add(profile([[c.zf, c.yb], [c.zft, c.yt], [c.zrt, c.yt], [c.zr, c.yb]], cw, 0.04, 1), 0x2b3d52);
  // roof
  B.paint.add(profile([[c.zft - 0.04, c.yt - 0.03], [c.zft + 0.08, c.yt + 0.07], [c.zrt - 0.06, c.yt + 0.07], [c.zrt + 0.05, c.yt - 0.03]], cw + 0.08, 0.035, 1), o.roof || pal.body);
  // pillars
  for (const s of [-1, 1]) {
    const x = s * (cw / 2 + 0.01);
    B.paint.add(beam(x, c.zf, c.yb, c.zft, c.yt, 0.08, 0.1), o.roof || pal.body);
    B.paint.add(beam(x, c.zr, c.yb, c.zrt, c.yt, 0.08, c.cp || 0.16), o.roof || pal.body);
    if (c.bz !== undefined) B.paint.add(beam(x, c.bz, c.yb, c.bz + (c.btilt || 0), c.yt, 0.08, 0.12), o.roof || pal.body);
    // window trim along the beltline
    B.chrome.add(xf(box(0.03, 0.03, c.zr - c.zf), x, c.yb + 0.015, (c.zf + c.zr) / 2), o.beltHex || 0xc8ccd2);
  }
  for (const z of o.wz) archTrim(B, z, o.ay, o.ar, W, o.archHex || PLASTIC);
  return W;
}
function noseTail(B, I, o){
  const zf = o.zf, zr = o.zr;
  // bumpers
  B.matte.add(xf(sbox(2.04, 0.2, 0.22, 0.07), 0, 0.42, zf - 0.02), o.bumper || 0x6a6e76);
  B.matte.add(xf(sbox(2.04, 0.2, 0.22, 0.07), 0, 0.42, zr + 0.02), o.bumper || 0x6a6e76);
  // grille
  B.matte.add(xf(sbox(o.gw || 0.9, o.gh || 0.2, 0.06, 0.03), 0, o.gy || 0.62, zf + 0.04), 0x1e2024);
  for (let i = 0; i < 3; i++) B.chrome.add(xf(box((o.gw || 0.9) - 0.06, 0.02, 0.02), 0, (o.gy || 0.62) - 0.06 + i * 0.06, zf + 0.008), 0xc8ccd2);
  // headlights
  I.head = o.head;
  for (const h of o.head) {
    B.head.add(xf(sbox(o.hw || 0.36, o.hh || 0.16, 0.06, 0.03), h[0], h[1], zf + 0.06));
    B.matte.add(xf(sbox((o.hw || 0.36) + 0.06, (o.hh || 0.16) + 0.06, 0.04, 0.02), h[0], h[1], zf + 0.09), 0x2a2c30);
  }
  // tail lights (outer red) and reverse lights (inner white)
  I.tail = o.tail;
  for (const t of o.tail) {
    B.tail.add(xf(sbox(o.tw || 0.34, o.th || 0.16, 0.06, 0.03), t[0], t[1], zr - 0.04));
    B.rev.add(xf(sbox(0.1, (o.th || 0.16) * 0.7, 0.05, 0.02), t[0] - Math.sign(t[0]) * ((o.tw || 0.34) / 2 + 0.07), t[1], zr - 0.03));
  }
  // exhaust
  B.chrome.add(xf(cyl(0.045, 0.045, 0.24, 8), 0.6, 0.28, zr - 0.02, Math.PI / 2, 0, 0), 0x9a9ea6);
  I.exhaust = [0.6, 0.28, zr + 0.12];
  plates(B, zf - 0.13, 0.42, zr + 0.13, o.plateY || 0.42);
}

function buildSedan(pal, variant){
  const B = newB(), I = B.info, wz = [-1.36, 1.36], ar = 0.46, ay = 0.37;
  I.wheels = [[-0.93, 0.37, -1.36], [0.93, 0.37, -1.36], [-0.93, 0.37, 1.36], [0.93, 0.37, 1.36]];
  const police = variant === 'police', taxi = variant === 'taxi';
  const top = [[-2.18, 0.34], [-2.24, 0.56], [-2.18, 0.78], [-1.9, 0.86], [-0.86, 0.95], [1.2, 0.95], [1.95, 0.92], [2.2, 0.84], [2.24, 0.58], [2.18, 0.34]];
  closedBody(B, { top, wz, ar, ay, cab: { zf: -0.86, yb: 0.95, zft: -0.22, yt: 1.56, zrt: 0.78, zr: 1.24, bz: 0.26, w: 1.72 }, roof: police ? pal.trim : undefined }, pal);
  noseTail(B, I, { zf: -2.22, zr: 2.22, head: [[-0.66, 0.72], [0.66, 0.72]], tail: [[-0.72, 0.76], [0.72, 0.76]], plateY: 0.6 });
  mirrors(B, -0.7, 1.04, 1.8, police ? pal.trim : pal.body);
  handles(B, [-0.15, 0.85], 0.86, 2.0);
  seams(B, [-0.84, 0.3, 1.22], 0.34, 0.94, 2.0);
  if (police) {
    // white doors with the star and POLICE, a light bar, a push bar
    for (const s of [-1, 1]) {
      B.paint.add(xf(box(0.02, 0.56, 2.04), s * 1.005, 0.64, 0.2), pal.trim);
      B.paint.add(xf(quad(0.5, 0.5), s * 1.018, 0.66, -0.3, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_C));
      B.paint.add(xf(quad(0.86, 0.215), s * 1.018, 0.68, 0.72, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    }
    B.matte.add(xf(sbox(1.5, 0.08, 0.36, 0.03), 0, 1.66, 0.28), 0x2a2d33);
    B.red.add(xf(sbox(0.62, 0.16, 0.3, 0.05), -0.38, 1.77, 0.28));
    B.blue.add(xf(sbox(0.62, 0.16, 0.3, 0.05), 0.38, 1.77, 0.28));
    B.chrome.add(xf(box(0.12, 0.14, 0.3), 0, 1.77, 0.28), 0xd8dade);
    // push bar
    for (const s of [-1, 1]) B.matte.add(xf(box(0.07, 0.5, 0.07), s * 0.45, 0.62, -2.5), 0x1a1b1e);
    B.matte.add(xf(box(1.1, 0.07, 0.07), 0, 0.84, -2.5), 0x1a1b1e);
    B.matte.add(xf(box(1.1, 0.07, 0.07), 0, 0.5, -2.5), 0x1a1b1e);
    for (const s of [-1, 1]) B.matte.add(xf(box(0.06, 0.06, 0.3), s * 0.45, 0.5, -2.35), 0x1a1b1e);
    // spotlight + antenna
    B.chrome.add(xf(cyl(0.06, 0.08, 0.14, 8), -0.95, 1.12, -0.82, Math.PI / 2, 0, 0), 0xd8dade);
    B.matte.add(xf(cyl(0.01, 0.01, 0.8, 4), 0.6, 1.4, 2.05), 0x1a1b1e);
  }
  if (taxi) {
    // checker band and the roof sign
    for (const s of [-1, 1]) for (let i = 0; i < 14; i++) for (let r = 0; r < 2; r++) {
      if ((i + r) % 2) B.matte.add(xf(box(0.012, 0.07, 0.14), s * 1.006, 0.82 + r * 0.07, -0.8 + i * 0.14 + 0.07), 0x1c1c1c);
    }
    B.sign.add(xf(sbox(0.9, 0.26, 0.34, 0.06), 0, 1.76, 0.3), 0xfff4c8);
    B.matte.add(xf(box(0.7, 0.06, 0.22), 0, 1.63, 0.3), 0x2a2d33);
    B.paint.add(xf(quad(0.8, 0.2), 0, 1.76, 0.3 - 0.175, 0, Math.PI, 0), 0xffffff, uvRect(R_B));
    B.paint.add(xf(quad(0.8, 0.2), 0, 1.76, 0.3 + 0.175, 0, 0, 0), 0xffffff, uvRect(R_B));
  }
  headGlow(B, I.head, -2.25, true);
  tailGlow(B, I.tail, 2.25);
  return B;
}

function buildHatch(pal){
  const B = newB(), I = B.info, wz = [-1.3, 1.25], ar = 0.45, ay = 0.37;
  I.wheels = [[-0.92, 0.37, -1.3], [0.92, 0.37, -1.3], [-0.92, 0.37, 1.25], [0.92, 0.37, 1.25]];
  const top = [[-1.98, 0.34], [-2.06, 0.56], [-2.0, 0.8], [-1.72, 0.9], [-0.78, 0.99], [1.62, 0.99], [1.9, 0.92], [1.98, 0.6], [1.92, 0.34]];
  closedBody(B, { top, wz, ar, ay, w: 1.96, cab: { zf: -0.78, yb: 0.99, zft: -0.1, yt: 1.66, zrt: 1.52, zr: 1.84, bz: 0.42, w: 1.68, cp: 0.22 }, roof: pal.roof }, pal);
  // a contrasting roof stripe
  B.paint.add(xf(box(0.36, 0.02, 1.55), 0, 1.745, 0.7), 0xf6f4ee);
  noseTail(B, I, { zf: -2.04, zr: 1.98, head: [[-0.62, 0.74], [0.62, 0.74]], hw: 0.3, hh: 0.2, tail: [[-0.76, 0.9], [0.76, 0.9]], tw: 0.18, th: 0.34, plateY: 0.62, gw: 0.7 });
  mirrors(B, -0.66, 1.07, 1.76, pal.body);
  handles(B, [0.1], 0.9, 1.96);
  seams(B, [-0.76, 0.6], 0.34, 0.98, 1.96);
  // roof spoiler
  B.paint.add(xf(sbox(1.5, 0.05, 0.22, 0.02), 0, 1.72, 1.6), pal.body);
  headGlow(B, I.head, -2.07, true);
  tailGlow(B, I.tail, 2.01);
  return B;
}

function buildVan(pal){
  const B = newB(), I = B.info, wz = [-1.42, 1.38], ar = 0.47, ay = 0.38, W = 2.02;
  I.wheels = [[-0.95, 0.38, -1.42], [0.95, 0.38, -1.42], [-0.95, 0.38, 1.38], [0.95, 0.38, 1.38]];
  const top = [[-2.26, 0.34], [-2.32, 0.56], [-2.26, 0.86], [-2.02, 1.02], [-1.55, 1.14], [-1.02, 2.12], [-0.86, 2.28], [2.18, 2.3], [2.28, 2.18], [2.3, 0.56], [2.24, 0.34]];
  B.paint.add(profile(hullPts(top, wz, ar, ay, 0.3), W, 0.09, 2), pal.body);
  // windshield + cab side windows
  B.glass.add(beam(0, -1.57, 1.17, -1.05, 2.08, 1.78, 0.04).translate(0, 0, -0.025), 0x2b3d52);
  for (const s of [-1, 1]) {
    B.glass.add(profile([[-1.42, 1.26], [-1.04, 2.0], [-0.3, 2.0], [-0.3, 1.26]], 0.03, 0, 1).translate(s * 1.005, 0, 0), 0x2b3d52);
    B.paint.add(xf(quad(1.9, 0.95), s * 1.016, 1.54, 1.05, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_SIDE));
  }
  // rear doors: split line, handles, windows
  B.matte.add(xf(box(0.02, 1.8, 0.02), 0, 1.3, 2.31), LINE);
  for (const s of [-1, 1]) B.glass.add(xf(box(0.7, 0.45, 0.02), s * 0.45, 1.85, 2.305), 0x2b3d52);
  B.chrome.add(xf(box(0.06, 0.18, 0.04), -0.08, 1.25, 2.33), 0xc8ccd2); B.chrome.add(xf(box(0.06, 0.18, 0.04), 0.08, 1.25, 2.33), 0xc8ccd2);
  // a yellow roof cap and a little duck on top
  B.paint.add(xf(box(1.6, 0.03, 2.6), 0, 2.31, 0.75), 0xf5b82e);
  B.matte.add(xf(new T.SphereGeometry(0.2, 8, 6), 0, 2.48, -0.2, 0, 0, 0, 1.2, 0.9, 1), 0xffcf33);
  B.matte.add(xf(new T.SphereGeometry(0.13, 8, 6), 0, 2.72, -0.38), 0xffcf33);
  B.matte.add(xf(box(0.12, 0.05, 0.14), 0, 2.7, -0.53), 0xf08a24);
  for (const z of wz) archTrim(B, z, ay, ar, W, PLASTIC);
  noseTail(B, I, { zf: -2.3, zr: 2.3, head: [[-0.7, 0.8], [0.7, 0.8]], hw: 0.34, hh: 0.2, tail: [[-0.88, 1.05], [0.88, 1.05]], tw: 0.16, th: 0.5, gy: 0.64, plateY: 0.56, bumper: 0x50545c });
  mirrors(B, -1.3, 1.6, 2.0, 0x2a2c30);
  handles(B, [-0.5], 1.2, W);
  seams(B, [-0.28], 0.34, 2.05, W); seams(B, [-1.5], 0.34, 1.1, W);
  headGlow(B, I.head, -2.36, true);
  tailGlow(B, I.tail, 2.34);
  return B;
}

function buildPickup(pal){
  const B = newB(), I = B.info, wz = [-1.42, 1.42], ar = 0.48, ay = 0.4, W = 2.02;
  I.wheels = [[-0.95, 0.4, -1.42], [0.95, 0.4, -1.42], [-0.95, 0.4, 1.42], [0.95, 0.4, 1.42]];
  const top = [[-2.24, 0.36], [-2.3, 0.6], [-2.24, 0.9], [-1.98, 1.04], [-0.9, 1.1], [2.22, 1.1], [2.28, 0.6], [2.22, 0.36]];
  B.paint.add(profile(hullPts(top, wz, ar, ay, 0.32), W, 0.08, 2), pal.body);
  const c = { zf: -0.9, yb: 1.1, zft: -0.42, yt: 1.82, zrt: 0.36, zr: 0.44 };
  B.glass.add(profile([[c.zf, c.yb], [c.zft, c.yt], [c.zrt, c.yt], [c.zr, c.yb]], 1.74, 0.04, 1), 0x2b3d52);
  B.paint.add(profile([[c.zft - 0.04, c.yt - 0.03], [c.zft + 0.08, c.yt + 0.07], [c.zrt - 0.02, c.yt + 0.07], [c.zrt + 0.1, c.yt - 0.03]], 1.82, 0.035, 1), pal.body);
  for (const s of [-1, 1]) {
    B.paint.add(beam(s * 0.88, c.zf, c.yb, c.zft, c.yt, 0.08, 0.1), pal.body);
    B.paint.add(beam(s * 0.88, c.zr, c.yb, c.zrt, c.yt, 0.08, 0.18), pal.body);
    // bed walls
    B.paint.add(xf(sbox(0.12, 0.36, 1.72, 0.04), s * 0.95, 1.26, 1.36), pal.body);
    B.chrome.add(xf(box(0.14, 0.03, 1.72), s * 0.95, 1.45, 1.36), 0xb8bcc4);
    B.paint.add(xf(quad(0.95, 0.24), s * 1.012, 0.72, -0.25, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
  }
  B.paint.add(xf(sbox(1.92, 0.36, 0.1, 0.04), 0, 1.26, 2.2), pal.body);
  B.matte.add(xf(box(1.76, 0.02, 1.7), 0, 1.11, 1.36), 0x2a2a2c);
  // cargo: an acorn crate and a sack
  B.matte.add(xf(sbox(0.62, 0.42, 0.6, 0.03), -0.4, 1.32, 1.1, 0, 0.2, 0), 0xb08452);
  B.matte.add(xf(box(0.64, 0.05, 0.05), -0.4, 1.36, 0.8, 0, 0.2, 0), 0x7a5430);
  B.matte.add(xf(new T.SphereGeometry(0.1, 8, 6), -0.4, 1.57, 1.1), 0xb8732f);
  B.matte.add(xf(new T.SphereGeometry(0.105, 8, 4, 0, TAU, 0, Math.PI / 2), -0.4, 1.61, 1.1), 0x6e4a26);
  B.matte.add(xf(new T.SphereGeometry(0.3, 8, 6), 0.42, 1.3, 1.7, 0, 0, 0, 1, 0.75, 1.2), 0xc9b07a);
  for (const z of wz) archTrim(B, z, ay, ar, W, 0x2a2c30);
  noseTail(B, I, { zf: -2.28, zr: 2.26, head: [[-0.7, 0.86], [0.7, 0.86]], hw: 0.34, hh: 0.18, gw: 1.0, gh: 0.3, gy: 0.7, tail: [[-0.9, 0.98], [0.9, 0.98]], tw: 0.14, th: 0.34, plateY: 0.56, bumper: 0x9a9ea6 });
  mirrors(B, -0.8, 1.2, 1.9, 0x2a2c30);
  handles(B, [0.1], 1.0, W);
  seams(B, [-0.88, 0.42], 0.36, 1.08, W);
  headGlow(B, I.head, -2.36, true);
  tailGlow(B, I.tail, 2.33);
  return B;
}

function template(variant, pi){
  const key = variant + ':' + pi;
  if (TPL.has(key)) return TPL.get(key);
  const pal = PAL[variant][pi];
  let B;
  if (variant === 'getaway') B = buildGetaway(pal);
  else if (variant === 'police') B = buildSedan(pal, 'police');
  else if (variant === 'sedan' || variant === 'taxi') B = buildSedan(pal, variant);
  else if (variant === 'hatch') B = buildHatch(pal);
  else if (variant === 'van') B = buildVan(pal);
  else B = buildPickup(pal);
  const tpl = { info: B.info, geo: {} };
  for (const k of ['paint', 'matte', 'chrome', 'glass', 'head', 'tail', 'rev', 'glow', 'red', 'blue', 'steer', 'sign']) tpl.geo[k] = mergeLayer(B[k]);
  tpl.wheel = wheelGeo(pal.rim, B.info.wheelWhite);
  TPL.set(key, tpl);
  return tpl;
}

// ---------------------------------------------------------------- one car
function build(kind, HX){
  initShared(HX);
  const forced = typeof kind === 'string' && kind.indexOf('traffic:') === 0 && PAL[kind.slice(8)] ? kind.slice(8) : null;
  const variant = kind === 'getaway' ? 'getaway' : kind === 'police' ? 'police' : forced || pickVariant();
  const pi = Math.floor(Math.random() * PAL[variant].length);
  const tpl = template(variant, pi), I = tpl.info, G = tpl.geo;
  const group = new T.Group(), body = new T.Group(); group.add(body);
  const plate = variant === 'getaway' ? 'NUT JOB' : variant === 'police' ? 'PD ' + Math.floor(rnd(10, 99)) : randPlate();
  const atlas = makeAtlas(variant, plate);
  const paint = new T.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: variant === 'van' ? 0.5 : 0.32, metalness: 0.12, flatShading: true, envMap: S.env, envMapIntensity: 0.55 });
  const tail = new T.MeshStandardMaterial({ color: new T.Color(0x8a1410).convertSRGBToLinear(), emissive: new T.Color(0xff2a18).convertSRGBToLinear(), emissiveIntensity: 0.35, roughness: 0.3, flatShading: true });
  const rev = new T.MeshStandardMaterial({ color: new T.Color(0xd8dadc).convertSRGBToLinear(), emissive: new T.Color(0xffffff), emissiveIntensity: 0, roughness: 0.3, flatShading: true });
  const add = (geo, mat, shadow) => { if (!geo) return null; const m = new T.Mesh(geo, mat); m.castShadow = !!shadow; m.receiveShadow = true; body.add(m); return m; };
  add(G.paint, paint, true);
  add(G.matte, S.matte, true);
  add(G.chrome, S.chrome, true);
  add(G.glass, I.glassClear ? S.glassClear : S.glass, !I.glassClear);
  add(G.head, S.head, false);
  add(G.tail, tail, false);
  add(G.rev, rev, false);
  add(G.sign, S.sign, false);
  const glowM = add(G.glow, S.glow, false); if (glowM) { glowM.receiveShadow = false; glowM.renderOrder = 2; glowM.visible = false; }
  let red = null, blue = null;
  if (variant === 'police') {
    red = new T.MeshStandardMaterial({ color: new T.Color(0xff2a2a).convertSRGBToLinear(), emissive: new T.Color(0xff1010).convertSRGBToLinear(), emissiveIntensity: 0.1, roughness: 0.3, flatShading: true });
    blue = new T.MeshStandardMaterial({ color: new T.Color(0x2a5aff).convertSRGBToLinear(), emissive: new T.Color(0x1040ff).convertSRGBToLinear(), emissiveIntensity: 0.1, roughness: 0.3, flatShading: true });
    add(G.red, red, false); add(G.blue, blue, false);
  }
  let steerM = null;
  if (G.steer && I.steer) {
    steerM = add(G.steer, S.matte, false);
    steerM.position.set(I.steer.x, I.steer.y, I.steer.z);
    steerM.rotation.set(I.steer.tilt, 0, 0);
  }
  // wheels: pivots on the group (so the body can lean on its springs), the tyre mesh is children[0]
  const wheels = [];
  for (const w of I.wheels) {
    const piv = new T.Group(); piv.position.set(w[0], w[1], w[2]); group.add(piv);
    const m = new T.Mesh(tpl.wheel, S.wheel); m.castShadow = false; m.receiveShadow = true;
    if (w[0] < 0) m.scale.x = -1;
    piv.add(m); wheels.push(piv);
  }

  // ---- the car's springs, lights and effects
  const st = { sp: 0, h: null, acc: 0, lat: 0, roll: 0, rollV: 0, pitch: 0, pitchV: 0, bob: 0, bobV: 0, phase: Math.random() * 10, exT: Math.random(), smT: 0, scT: 0, duT: 0, brake: 0 };
  const isGetaway = variant === 'getaway';
  const tp = new T.Vector3(), tvv = new T.Vector3();
  const nearView = (x, z, r) => { const vs = HX.views; if (!vs || !vs.length) return true; for (let i = 0; i < vs.length; i++) { const p = vs[i].p && vs[i].p.pos; if (p && Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) return true; } return false; };
  const toWorld = (c, lx, ly, lz, out) => { const cs = Math.cos(c.h), sn = Math.sin(c.h); return out.set(c.pos.x + lx * cs + lz * sn, ly, c.pos.z - lx * sn + lz * cs); };
  const localPlayerIn = (c) => { const ps = HX.players; if (!ps) return false; for (let i = 0; i < ps.length; i++) { const p = ps[i]; if (p.car === c && !p.remote && !p.bot) return true; } return false; };

  function update(c, dt){
    if (!dt || dt <= 0) return;
    const night = HX.night || 0;
    if (c.wreck) {
      if (glowM) glowM.visible = false;
      tail.emissiveIntensity = 0; rev.emissiveIntensity = 0;
      body.rotation.set(0, 0, -0.04); body.position.y = -0.06;
      return;
    }
    if (st.h === null) { st.h = c.h; st.sp = c.speed; }
    let dh = c.h - st.h; dh = ((dh + Math.PI) % TAU + TAU) % TAU - Math.PI;
    const yawRate = dh / dt, a = (c.speed - st.sp) / dt;
    st.h = c.h; st.sp = c.speed;
    const k = 1 - Math.exp(-dt * 10);
    st.acc += (clamp(a, -40, 40) - st.acc) * k;
    st.lat += (clamp(c.speed * yawRate, -40, 40) - st.lat) * k;
    // springs: roll out of the turn, pitch under acceleration and braking, a little road bob
    const rollT = clamp(-st.lat * 0.0035, -0.075, 0.075), pitchT = clamp(st.acc * 0.0028, -0.06, 0.045);
    st.rollV += ((rollT - st.roll) * 90 - st.rollV * 11) * dt; st.roll += st.rollV * dt;
    st.pitchV += ((pitchT - st.pitch) * 80 - st.pitchV * 10) * dt; st.pitch += st.pitchV * dt;
    const spd = Math.abs(c.speed);
    st.phase += dt * (3 + spd * 0.5);
    const bobT = Math.sin(st.phase) * 0.006 * Math.min(1, spd / 8) + Math.sin(st.phase * 2.7) * 0.004 * Math.min(1, spd / 15);
    st.bobV += ((bobT - st.bob) * 120 - st.bobV * 12) * dt; st.bob += st.bobV * dt;
    body.rotation.set(st.pitch, 0, st.roll);
    body.position.y = st.bob + Math.abs(st.roll) * 0.4;
    if (steerM) steerM.rotation.z = -c.steer * 1.7;

    // lights
    const braking = c.speed > 0.6 && st.acc < -4;
    st.brake += ((braking ? 1 : 0) - st.brake) * (1 - Math.exp(-dt * 18));
    tail.emissiveIntensity = 0.35 + night * 0.9 + st.brake * 2.6;
    rev.emissiveIntensity = c.speed < -0.3 ? 1.8 : 0;
    if (glowM) glowM.visible = night > 0.04;

    // effects (only near a camera, to save particles)
    if (!HX.emit || !nearView(c.pos.x, c.pos.z, 70)) return;
    const ex = I.exhaust;
    st.exT -= dt;
    if (st.exT <= 0) {
      const thr = st.acc > 2 ? 1 : 0;
      st.exT = thr ? rnd(0.07, 0.12) : rnd(0.35, 0.6) * (variant === 'getaway' || variant === 'police' ? 1 : 1.8);
      toWorld(c, ex[0], ex[1], ex[2], tp);
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      tvv.set(-fx * (1 + rnd(0, 1)) + rnd(-0.3, 0.3), rnd(0.4, 0.9), -fz * (1 + rnd(0, 1)) + rnd(-0.3, 0.3));
      HX.emit(tp, tvv, thr ? 0x9a968f : 0xc4c0b8, rnd(0.07, 0.12) * (thr ? 1.4 : 1), rnd(0.5, 0.9), 1.2, 2.2);
    }
    // tyre smoke when sliding or braking hard, a little dust when fast
    const slide = Math.abs(st.lat) > 15 && spd > 7, hardBrake = st.acc < -16 && spd > 6;
    if (slide || hardBrake) {
      st.smT -= dt;
      if (st.smT <= 0) {
        st.smT = 0.035;
        for (let i = 2; i < 4; i++) {
          const w = I.wheels[i];
          toWorld(c, w[0], 0.2, w[2] + 0.2, tp);
          tvv.set(rnd(-0.8, 0.8), rnd(0.6, 1.4), rnd(-0.8, 0.8));
          HX.emit(tp, tvv, pickA([0xe8e4dc, 0xd8d4cc, 0xf2efe8]), rnd(0.22, 0.38), rnd(0.8, 1.3), 0.9, 2.4);
        }
      }
      if (isGetaway && HX.noise && localPlayerIn(c)) {
        st.scT -= dt;
        if (st.scT <= 0) { st.scT = 0.14; try { HX.noise(0.2, { vol: 0.07 + Math.min(0.1, Math.abs(st.lat) * 0.002), freq: rnd(2400, 3200), type: 'bandpass', q: 7 }); } catch (e) {} }
      }
    } else st.scT = 0;
    if (spd > 20) {
      st.duT -= dt;
      if (st.duT <= 0) {
        st.duT = 0.12;
        const w = I.wheels[Math.random() < 0.5 ? 2 : 3];
        toWorld(c, w[0], 0.12, w[2] + 0.4, tp);
        tvv.set(rnd(-0.5, 0.5), rnd(0.3, 0.8), rnd(-0.5, 0.5));
        HX.emit(tp, tvv, 0xcbbd9e, rnd(0.12, 0.2), rnd(0.5, 0.8), 0.5, 2.5);
      }
    }
  }
  group.userData.heistCar = { variant, steer: steerM, glow: glowM };
  return { group, body, wheels, red, blue, update };
}

// ---------------------------------------------------------------- per frame: shared night glow and the getaway's headlight spots
function frame(HX){
  if (!S.ready) return;
  const night = HX.night || 0;
  S.head.emissiveIntensity = 0.45 + night * 2.2;
  S.sign.emissiveIntensity = 0.15 + night * 1.6;
  S.glow.opacity = Math.min(1, night * 1.1);
  const envK = 1 - night * 0.75;
  S.chrome.envMapIntensity = 1.0 * envK; S.glass.envMapIntensity = 0.9 * envK; S.glassClear.envMapIntensity = envK; S.wheel.envMapIntensity = 0.6 * envK;
  let gc = null;
  const cars = HX.cars;
  for (let i = 0; cars && i < cars.length; i++) if (cars[i].kind === 'getaway' && !cars[i].wreck) { gc = cars[i]; break; }
  const on = gc && night > 0.05 && gc.v && gc.v.group && gc.v.group.parent;
  for (let i = 0; i < S.spots.length; i++) {
    const sp = S.spots[i];
    if (!on) { sp.intensity = 0; continue; }
    const g = gc.v.group, h = g.rotation.y, cs = Math.cos(h), sn = Math.sin(h);
    const lx = i ? 0.7 : -0.7, lz = -2.3, tz = -16;
    sp.position.set(g.position.x + lx * cs + lz * sn, 0.75, g.position.z - lx * sn + lz * cs);
    sp.target.position.set(g.position.x + lx * 1.6 * cs + tz * sn, 0, g.position.z - lx * 1.6 * sn + tz * cs);
    sp.target.updateMatrixWorld();
    sp.intensity = night * 2.6;
  }
  // keep each car's lean in sync when no sim step ran (paused): nothing to do
}

window.HeistCars = {
  init(HX){ try { initShared(HX); } catch (e) { console.warn('HeistCars init', e); } },
  build(kind, HX){ return build(kind, HX); },
  frame(HX){ frame(HX); }
};
})();
