// Squirrel Heist: the cars. window.HeistCars.build(kind, HX) returns { group, body, wheels, red, blue, update, model, vtype, bike,
// dims, seats, exitW, reach, hp, dent, detach, smash, wheelOff, parts } (js/vehicles.js uses the damage calls).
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
  const police = variant === 'police' || variant === 'inter', gold = variant === 'getaway';
  x.fillStyle = gold ? '#f6d56a' : police ? '#eef3ff' : '#f7f3e6'; x.fillRect(0, 0, 256, 64);
  x.strokeStyle = gold ? '#7a4a12' : '#2b4a8a'; x.lineWidth = 5; roundRect(x, 4, 4, 248, 56, 8); x.stroke();
  x.fillStyle = gold ? '#5a2a0a' : '#1f3570'; x.font = 'bold 13px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(police ? 'ACORN CITY  PD' : 'ACORN CITY', 128, 14);
  x.font = 'bold 34px system-ui, sans-serif'; x.fillStyle = gold ? '#4a1e06' : '#1a2440';
  x.fillText(plate, 128, 40);
  if (police) {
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
  } else if (variant === 'sports') {
    // Foxworth: the name on a dark band, a fox head badge
    x.fillStyle = '#1b1c20'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#f4f1ea'; x.font = 'italic bold 38px system-ui, sans-serif'; x.fillText('FOXWORTH', 128, 98);
    x.fillStyle = '#e8862e'; x.fillRect(16, 112, 224, 4);
    x.fillStyle = '#ffffff'; x.fillRect(0, 128, 128, 128);
    x.fillStyle = '#e8862e'; x.beginPath(); x.moveTo(64, 236); x.lineTo(14, 150); x.lineTo(34, 140); x.lineTo(50, 168); x.lineTo(78, 168); x.lineTo(94, 140); x.lineTo(114, 150); x.closePath(); x.fill();
    x.fillStyle = '#fbf3e4'; x.beginPath(); x.moveTo(64, 236); x.lineTo(36, 190); x.lineTo(64, 200); x.lineTo(92, 190); x.closePath(); x.fill();
    x.fillStyle = '#1b1c20'; x.beginPath(); x.arc(64, 228, 7, 0, TAU); x.fill(); x.beginPath(); x.arc(48, 186, 5, 0, TAU); x.arc(80, 186, 5, 0, TAU); x.fill();
  } else if (variant === 'racer') {
    const [num, sp, st] = String(plate).split('|');
    x.fillStyle = st || '#f4f1ea'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#ffffff'; x.beginPath(); x.arc(44, 96, 28, 0, TAU); x.fill(); x.lineWidth = 4; x.strokeStyle = '#1b1c20'; x.stroke();
    x.fillStyle = '#1b1c20'; x.font = 'bold 34px system-ui, sans-serif'; x.fillText(num, 44, 98);
    x.font = 'italic bold 30px system-ui, sans-serif'; x.fillText(sp || '', 160, 98);
    x.fillStyle = '#ffffff'; x.fillRect(0, 128, 128, 128);
    x.beginPath(); x.arc(64, 192, 56, 0, TAU); x.fillStyle = '#ffffff'; x.fill(); x.lineWidth = 8; x.strokeStyle = '#1b1c20'; x.stroke();
    x.fillStyle = '#1b1c20'; x.font = 'bold 64px system-ui, sans-serif'; x.fillText(num, 64, 196);
  } else if (variant === 'truck') {
    // Nutty Buns bakery: cream panel, a big bun, the name, a brown band
    x.fillStyle = '#f7ecd6'; x.fillRect(0, 64, 256, 128);
    x.fillStyle = '#7a4a26'; x.fillRect(0, 172, 256, 20); x.fillStyle = '#e0a13a'; x.fillRect(0, 166, 256, 6);
    x.fillStyle = '#c8803c'; x.beginPath(); x.ellipse(50, 128, 36, 26, 0, 0, TAU); x.fill();
    x.fillStyle = '#e0a860'; x.beginPath(); x.ellipse(46, 120, 26, 14, -0.2, 0, TAU); x.fill();
    x.fillStyle = '#fff6e0'; for (const [a, b] of [[34, 116], [48, 110], [60, 118], [42, 126], [56, 128], [68, 124]]) { x.beginPath(); x.ellipse(a, b, 3, 1.8, 0.5, 0, TAU); x.fill(); }
    x.fillStyle = '#7a3a1a'; x.font = 'bold 40px Georgia, serif'; x.textAlign = 'left'; x.fillText('Nutty', 98, 104); x.fillText('Buns', 112, 142);
    x.fillStyle = '#a0602a'; x.font = 'italic 13px system-ui, sans-serif'; x.fillText('bakery · baked at dawn', 98, 162); x.textAlign = 'center';
    x.fillStyle = '#f7ecd6'; x.fillRect(0, 192, 64, 64); x.fillStyle = '#c8803c'; x.beginPath(); x.ellipse(32, 224, 24, 17, 0, 0, TAU); x.fill();
  } else if (variant === 'icecream') {
    // Frosty Paws: pink with mint drips, a cone and a paw print
    x.fillStyle = '#ffd6e4'; x.fillRect(0, 64, 256, 128);
    x.fillStyle = '#9fe3c8'; x.beginPath(); x.moveTo(0, 64); x.lineTo(256, 64); x.lineTo(256, 80);
    for (let i = 8; i >= 0; i--) { const cx = i * 32; x.quadraticCurveTo(cx + 16, 96 + (i % 2) * 8, cx, 80); }
    x.closePath(); x.fill();
    x.fillStyle = '#d99a52'; x.beginPath(); x.moveTo(34, 176); x.lineTo(18, 126); x.lineTo(50, 126); x.closePath(); x.fill();
    x.strokeStyle = '#b07636'; x.lineWidth = 2; for (let i = 0; i < 3; i++) { x.beginPath(); x.moveTo(20 + i * 10, 128); x.lineTo(34 + i * 6, 170); x.stroke(); }
    x.fillStyle = '#fff4f0'; x.beginPath(); x.arc(34, 116, 18, 0, TAU); x.fill(); x.fillStyle = '#f07aa0'; x.beginPath(); x.arc(30, 100, 13, 0, TAU); x.fill();
    x.fillStyle = '#d8203a'; x.beginPath(); x.arc(32, 86, 5, 0, TAU); x.fill();
    x.fillStyle = '#d83a6a'; x.font = 'bold 38px Georgia, serif'; x.textAlign = 'left'; x.fillText('Frosty', 74, 122); x.fillText('Paws', 92, 160);
    x.fillStyle = '#8a3a5a'; for (const [a, b, r] of [[226, 150, 8], [214, 136, 4], [224, 132, 4], [234, 134, 4], [240, 144, 4]]) { x.beginPath(); x.arc(a, b, r, 0, TAU); x.fill(); }
    x.textAlign = 'center';
  } else if (variant === 'bus') {
    // the destination sign (amber on black) and an ad for The Hollow Bean along the side
    x.fillStyle = '#121418'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#ffb02a'; x.font = 'bold 34px monospace'; x.fillText('7  DOWNTOWN', 128, 98);
    x.fillStyle = '#3b2a22'; x.fillRect(0, 128, 256, 64);
    x.fillStyle = '#f4e2c8'; x.font = 'bold 26px Georgia, serif'; x.textAlign = 'left'; x.fillText('The Hollow Bean', 66, 156);
    x.font = 'italic 13px system-ui, sans-serif'; x.fillText('coffee for night owls', 68, 178); x.textAlign = 'center';
    x.fillStyle = '#f4f1ea'; x.beginPath(); x.moveTo(22, 140); x.lineTo(50, 140); x.lineTo(46, 180); x.lineTo(26, 180); x.closePath(); x.fill();
    x.fillStyle = '#7a4a26'; x.fillRect(24, 146, 24, 6);
    x.fillStyle = '#2f8f5a'; x.fillRect(0, 192, 128, 64); x.fillStyle = '#f4f1ea'; x.font = 'bold 22px system-ui, sans-serif'; x.fillText('ACORN', 64, 218); x.fillText('TRANSIT', 64, 242);
  } else if (variant === 'ambulance') {
    // white sides, a red band, the name and the blue star of life (R_SIDE), the name again for the bonnet (R_C)
    x.fillStyle = '#f6f6f2'; x.fillRect(0, 64, 256, 128);
    x.fillStyle = '#d8342a'; x.fillRect(0, 150, 256, 22); x.fillStyle = '#f5b82e'; x.fillRect(0, 172, 256, 6);
    x.fillStyle = '#2a5ad8'; for (let i = 0; i < 3; i++) { x.save(); x.translate(44, 112); x.rotate(i * Math.PI / 3); x.fillRect(-7, -30, 14, 60); x.restore(); }
    x.fillStyle = '#f6f6f2'; x.fillRect(42, 96, 4, 32); x.beginPath(); x.arc(44, 98, 4, 0, TAU); x.fill();
    x.fillStyle = '#d8342a'; x.font = 'bold 30px system-ui, sans-serif'; x.textAlign = 'left'; x.fillText('AMBULANCE', 82, 110);
    x.fillStyle = '#2a3a5a'; x.font = 'italic 13px system-ui, sans-serif'; x.fillText('Acorn City Rescue', 86, 134); x.textAlign = 'center';
    x.fillStyle = '#ffffff'; x.fillRect(0, 192, 128, 64); x.fillStyle = '#d8342a'; x.font = 'bold 20px system-ui, sans-serif';
    x.save(); x.translate(64, 224); x.scale(-1, 1); x.fillText('AMBULANCE', 0, 0); x.restore();
  } else if (variant === 'swat') {
    // SWAT down the sides (R_B), a badge (R_C)
    x.fillStyle = '#1a1c22'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#f2f2ee'; x.font = 'bold 50px system-ui, sans-serif'; x.fillText('SWAT', 128, 100);
    x.fillStyle = '#1a1c22'; x.fillRect(0, 128, 128, 128);
    x.fillStyle = '#c9ccd3'; x.beginPath(); x.moveTo(64, 140); x.lineTo(112, 158); x.lineTo(104, 214); x.lineTo(64, 244); x.lineTo(24, 214); x.lineTo(16, 158); x.closePath(); x.fill();
    x.fillStyle = '#1a1c22'; x.font = 'bold 26px system-ui, sans-serif'; x.fillText('S', 64, 196);
  } else if (variant === 'jeep' || variant === 'tank') {
    // the army's white star in a ring (R_C) and a stencilled number (R_B)
    x.fillStyle = '#5d6b36'; x.fillRect(0, 64, 256, 64); x.fillRect(0, 128, 128, 128);
    x.strokeStyle = '#e8e4d0'; x.lineWidth = 7; x.beginPath(); x.arc(64, 192, 52, 0, TAU); x.stroke();
    x.fillStyle = '#e8e4d0'; drawStar(x, 64, 194, 46, 18); x.fill();
    x.font = 'bold 34px monospace'; x.fillText(variant === 'tank' ? 'B-' + Math.floor(rnd(11, 99)) : 'USA ' + Math.floor(rnd(100, 999)), 128, 98);
  } else if (variant === 'tow') {
    // Hazel's Towing on the doors: a hazelnut, the name, the number
    x.fillStyle = '#e8a41c'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = '#7a4a26'; x.beginPath(); x.ellipse(30, 98, 17, 20, 0, 0, TAU); x.fill();
    x.fillStyle = '#4e2e18'; x.beginPath(); x.ellipse(30, 82, 15, 7, 0, 0, TAU); x.fill();
    x.fillStyle = '#1b1c20'; x.font = 'bold 26px system-ui, sans-serif'; x.textAlign = 'left'; x.fillText("HAZEL'S", 56, 90);
    x.font = 'bold 15px system-ui, sans-serif'; x.fillText('TOWING  24/7', 58, 114); x.textAlign = 'center';
  } else if (variant === 'sportbike' || variant === 'scooter' || variant === 'chopper' || variant === 'pbike') {
    const name = { sportbike: 'HARE  RR', scooter: 'Zippy', chopper: 'WILD HOG', pbike: 'POLICE' }[variant];
    x.fillStyle = variant === 'pbike' ? '#ffffff' : variant === 'chopper' ? '#1b1c20' : '#ffffff'; x.fillRect(0, 64, 256, 64);
    x.fillStyle = variant === 'pbike' ? '#1b2434' : variant === 'chopper' ? '#e8b84a' : variant === 'scooter' ? '#d83a6a' : '#d8342a';
    x.font = (variant === 'scooter' ? 'italic bold 46px Georgia, serif' : 'bold 40px system-ui, sans-serif'); x.fillText(name, 128, 98);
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
// PART: the detachable piece (bumper, door, mirror, lamp...) the items added right now belong to (see tag())
let PART = null;
class Layer {
  constructor(uv){ this.items = []; this.uv = !!uv; }
  add(geo, hex, uv, colorFn){ this.items.push({ geo, col: hex === undefined ? null : hex, uv: uv || null, colorFn: colorFn || null, part: PART }); return geo; }
}
function tag(name, fn){ const was = PART; PART = name; try { fn(); } finally { PART = was; } }
const tc = () => new T.Color();
let CT;
// merge a layer's items into one geometry; out.userData.parts = { name: [[start, count], ...] } (vertex ranges)
function mergeLayer(L, only){
  const items = only ? L.items.filter(it => it.part === only) : L.items;
  if (!items.length) return null;
  const parts = [];
  let n = 0;
  for (const it of items) {
    let g = it.geo.index ? it.geo.toNonIndexed() : it.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    parts.push({ g, it }); n += g.attributes.position.count;
  }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = L.uv ? new Float32Array(n * 2) : null;
  let o = 0;
  const ranges = {};
  for (const { g, it } of parts) {
    const P = g.attributes.position.array, N = g.attributes.normal.array, c = g.attributes.position.count;
    pos.set(P, o * 3); nor.set(N, o * 3);
    if (it.part) { const r = ranges[it.part] || (ranges[it.part] = []), last = r[r.length - 1]; if (last && last[0] + last[1] === o) last[1] += c; else r.push([o, c]); }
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
  out.userData.parts = ranges;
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
  pickup: [0xa8472f, 0x3f6e44, 0x2f527e, 0xcbb487, 0x5b5f66].map(b => ({ body: b, rim: 0xd8d8d4 })),
  sports: [[0xe8562a, 0xf4f1ea], [0x8fd13a, 0x1b1c20], [0x2a6ad8, 0xf4f1ea], [0x1b1c20, 0xe8862e], [0xf2f0ea, 0xd8342a], [0xf6c21c, 0x1b1c20]].map(([b, t]) => ({ body: b, stripe: t, rim: 0x2a2c30 })),
  truck: [{ body: 0xc8803c, box: 0xf7ecd6, rim: 0xd8d8d4 }, { body: 0x7a4a26, box: 0xf7ecd6, rim: 0xd8d8d4 }],
  icecream: [{ body: 0xffd6e4, trim: 0x9fe3c8, rim: 0xf3efe4 }, { body: 0xd6f2ff, trim: 0xffb0c8, rim: 0xf3efe4 }],
  bus: [{ body: 0xf2f0ea, trim: 0x2f8f5a, rim: 0xc8ccd2 }],
  // the services (js/events.js sends them): Acorn Ambulance, Hazel's Towing (a flatbed)
  ambulance: [{ body: 0xf6f6f2, trim: 0xd8342a, rim: 0xc8ccd2 }],
  tow: [{ body: 0xe8a41c, bed: 0x3a3c40, rim: 0xd8d8d4 }],
  // the escape run's heavier units (js/chaos.js): SWAT, special forces, the army
  swat: [{ body: 0x22252c, trim: 0x3a3f4a, rim: 0x2a2c30 }],
  inter: [{ body: 0x16181d, trim: 0xe9edf3, rim: 0x3a3c40 }],      // black, white roof: not the patrol car
  suv: [{ body: 0x141619, trim: 0x141619, rim: 0x2a2c30 }],
  jeep: [{ body: 0x5d6b36, trim: 0x3e4a26, rim: 0x3a3c30 }],
  tank: [{ body: 0x5d6b36, trim: 0x3e4a26, rim: 0x2a2c24 }],
  sportbike: [[0xd8342a, 0xf4f1ea], [0x2a6ad8, 0xf4f1ea], [0x8fd13a, 0x1b1c20], [0x1b1c20, 0xe8862e]].map(([b, t]) => ({ body: b, trim: t, rim: 0x2a2c30 })),
  scooter: [0x9fe3c8, 0xffd6e4, 0xf2c14e, 0x5bbad6, 0xf3efe4].map(b => ({ body: b, trim: 0xf3efe4, rim: 0xd8d8d4 })),
  chopper: [[0x1b1c20, 0xe8b84a], [0x7a1e18, 0xe8b84a], [0x2f527e, 0xf4f1ea]].map(([b, t]) => ({ body: b, trim: t, rim: 0xc8ccd2 })),
  pbike: [{ body: 0xf6f6f2, trim: 0x1d2027, rim: 0x2a2c30 }],
  // Acorn Speedway race cars: a livery each, with its number and sponsor
  racer: [[0xd8342a, 0xf4f1ea, 7, 'NUTSPEED'], [0x2a6ad8, 0xf6c21c, 12, 'QUACK OIL'], [0x1b1c20, 0x8fd13a, 23, 'BURROW'], [0xf6c21c, 0x1b1c20, 4, 'ACORN'],
    [0xf2f0ea, 0x2a6ad8, 88, 'HOOT'], [0x8fd13a, 0x1b1c20, 31, 'MOOSE'], [0xe8862e, 0x1b1c20, 55, 'FOXWORTH'], [0x9a4ad8, 0xf4f1ea, 9, 'PURRFORM']]
    .map(([b, t, num, sp]) => ({ body: b, stripe: t, rim: 0x1b1c20, num, sp }))
};
const TRAFFIC = [['sedan', 28], ['hatch', 20], ['taxi', 13], ['van', 12], ['pickup', 15], ['sports', 8], ['truck', 6], ['icecream', 3], ['bus', 3]];
const BIKES = { sport: 'sportbike', scooter: 'scooter', chopper: 'chopper' };
const UNITS = new Set(['swat', 'suv', 'jeep', 'tank', 'inter']); // 'police:swat' and so on (js/chaos.js)
const isBikeV = (v) => v === 'sportbike' || v === 'scooter' || v === 'chopper' || v === 'pbike';
function pickBike(){ const r = Math.random(); return r < 0.45 ? 'sportbike' : r < 0.8 ? 'scooter' : 'chopper'; }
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
function plates(B, zf, yf, zr, yr, w){
  w = w || 0.56;
  if (zf !== null) tag('bumperF', () => {
    B.paint.add(xf(quad(w, w / 4), 0, yf, zf - 0.006, 0, Math.PI, 0), 0xffffff, uvRect(R_PLATE));
    B.matte.add(xf(box(w + 0.04, w / 4 + 0.03, 0.02), 0, yf, zf + 0.004), DARK);
  });
  tag('bumperR', () => {
    B.paint.add(xf(quad(w, w / 4), 0, yr, zr + 0.006, 0, 0, 0), 0xffffff, uvRect(R_PLATE));
    B.matte.add(xf(box(w + 0.04, w / 4 + 0.03, 0.02), 0, yr, zr - 0.004), DARK);
  });
}
function mirrors(B, z, y, w, col){
  for (const s of [-1, 1]) tag(s < 0 ? 'mirrorL' : 'mirrorR', () => {
    B.paint.add(xf(sbox(0.2, 0.13, 0.08, 0.03), s * (w / 2 + 0.12), y, z), col);
    B.chrome.add(xf(box(0.12, 0.03, 0.04), s * (w / 2 + 0.03), y - 0.05, z + 0.01), 0xd0d4da);
    B.glass.add(xf(box(0.16, 0.09, 0.01), s * (w / 2 + 0.12), y, z + 0.045), 0x9ab6cc);
  });
}
function handles(B, zs, y, w){ for (const z of zs) for (const s of [-1, 1]) B.chrome.add(xf(sbox(0.035, 0.04, 0.17, 0.012), s * (w / 2 + 0.005), y, z), 0xdfe2e6); }
// a hood: a panel lying on the hull's top line between (z0, y0) and (z1, y1) (hull points; the bevel lifts the real surface)
function hood(B, z0, y0, z1, y1, w, col, lift){
  const dz = z1 - z0, dy = y1 - y0, len = Math.hypot(dz, dy), a = Math.atan2(dy, dz);
  const up = (lift === undefined ? 0.064 : lift) + 0.035;
  tag('hood', () => B.paint.add(xf(sbox(w, 0.035, len, 0.015), 0, (y0 + y1) / 2 + up * Math.cos(a), (z0 + z1) / 2 - up * Math.sin(a), -a, 0, 0), col));
}
function seams(B, zs, y0, y1, w){ for (const z of zs) for (const s of [-1, 1]) B.matte.add(xf(box(0.012, y1 - y0, 0.018), s * (w / 2 + 0.002), (y0 + y1) / 2, z), LINE); }
function archTrim(B, wz, ay, ar, w, hex){
  for (const s of [-1, 1]) {
    const g = new T.TorusGeometry(ar + 0.03, 0.07, 4, 10, Math.PI);
    B.matte.add(xf(g, s * (w / 2 - 0.02), ay, wz, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2, 0), hex);
  }
  // the dark inside of the wheel well
  B.matte.add(xf(box(w - 0.26, 0.32, ar * 2 - 0.06), 0, ay + ar - 0.18, wz), 0x18191c);
}
const sideOf = (x) => x < 0 ? 'L' : 'R';
function headGlow(B, pts, z, pool){
  for (const p of pts) tag('head' + sideOf(p[0]), () => B.glow.add(xf(quad(1.1, 1.1), p[0], p[1], z - 0.05, 0, Math.PI, 0), 0xffe9c4, [0, 0, 1, 1]));
  if (pool) B.glow.add(xf(quad(3.6, 8.5), 0, 0.09, z - 5.0, -Math.PI / 2, 0, 0), 0x8a7458, [0, 0, 1, 1]);
}
function tailGlow(B, pts, z){
  for (const p of pts) tag('tail' + sideOf(p[0]), () => B.glow.add(xf(quad(0.7, 0.7), p[0], p[1], z + 0.05), 0xff3020, [0, 0, 1, 1]));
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
    tag(s < 0 ? 'doorL' : 'doorR', () => {
      B.paint.add(xf(sbox(0.14, 0.6, 1.86, 0.05), s * 0.93, 0.64, 0.12), pal.body);
      B.chrome.add(xf(sbox(0.16, 0.04, 1.9, 0.015), s * 0.93, 0.95, 0.12), 0xe4e6ea);
      B.paint.add(xf(box(0.012, 0.16, 1.5), s * 1.002, 0.64, -0.1), pal.trim);
      B.chrome.add(xf(sbox(0.035, 0.04, 0.17, 0.012), s * 1.005, 0.84, 0.6), 0xdfe2e6);
    });
    // tail fins
    B.paint.add(profile([[1.3, 0.88], [2.24, 1.08], [2.28, 0.86]], 0.12, 0.02, 1), pal.body).translate(s * 0.86, 0, 0);
    // side spear
    B.chrome.add(xf(box(0.02, 0.035, 3.6), s * 1.005, 0.8, 0.0), 0xe4e6ea);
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
  for (const h of I.head) tag('head' + sideOf(h[0]), () => {
    B.head.add(xf(cyl(0.15, 0.15, 0.1, 14), h[0], h[1], -2.26, Math.PI / 2, 0, 0));
    B.chrome.add(xf(new T.TorusGeometry(0.155, 0.03, 4, 14), h[0], h[1], -2.3), 0xe8eaee);
  });
  B.chrome.add(xf(new T.SphereGeometry(0.06, 8, 6), 0, 0.97, -2.0), 0xd9a14a);
  B.chrome.add(xf(new T.SphereGeometry(0.065, 8, 4, 0, TAU, 0, Math.PI / 2), 0, 1.0, -2.0), 0x8a5a2a);
  // bumpers with overriders
  tag('bumperF', () => { B.chrome.add(xf(sbox(2.02, 0.16, 0.2, 0.06), 0, 0.4, -2.33), 0xe8eaee); for (const s of [-1, 1]) B.chrome.add(xf(sbox(0.1, 0.24, 0.12, 0.04), s * 0.42, 0.48, -2.4), 0xe8eaee); });
  tag('bumperR', () => { B.chrome.add(xf(sbox(2.02, 0.16, 0.2, 0.06), 0, 0.4, 2.33), 0xe8eaee); for (const s of [-1, 1]) B.chrome.add(xf(sbox(0.1, 0.24, 0.12, 0.04), s * 0.42, 0.48, 2.4), 0xe8eaee); });
  // tail lights in the fins, reverse lights, exhaust
  I.tail = [[-0.86, 0.92], [0.86, 0.92]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => { B.tail.add(xf(cyl(0.085, 0.085, 0.1, 10), t[0], t[1], 2.26, Math.PI / 2, 0, 0)); B.chrome.add(xf(new T.TorusGeometry(0.09, 0.02, 4, 10), t[0], t[1], 2.3), 0xe8eaee); });
  for (const s of [-1, 1]) B.rev.add(xf(sbox(0.18, 0.08, 0.04, 0.015), s * 0.5, 0.64, 2.3));
  for (const s of [-1, 1]) B.chrome.add(xf(cyl(0.05, 0.05, 0.3, 8), s * 0.62, 0.3, 2.3, Math.PI / 2, 0, 0), 0xc8ccd2);
  I.exhaust = [0.62, 0.3, 2.45];
  mirrors(B, -0.72, 1.02, 1.9, 0xe8eaee);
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
  B.glass.add(profile([[c.zf, c.yb], [c.zft, c.yt], [c.zrt, c.yt], [c.zr, c.yb]], cw, 0.04, 1), o.glassHex || 0x2b3d52);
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
  tag('bumperF', () => B.matte.add(xf(sbox(o.bw || 2.04, 0.2, 0.22, 0.07), 0, 0.42, zf - 0.02), o.bumper || 0x6a6e76));
  tag('bumperR', () => B.matte.add(xf(sbox(o.bw || 2.04, 0.2, 0.22, 0.07), 0, 0.42, zr + 0.02), o.bumper || 0x6a6e76));
  // grille
  B.matte.add(xf(sbox(o.gw || 0.9, o.gh || 0.2, 0.06, 0.03), 0, o.gy || 0.62, zf + 0.04), 0x1e2024);
  for (let i = 0; i < 3; i++) B.chrome.add(xf(box((o.gw || 0.9) - 0.06, 0.02, 0.02), 0, (o.gy || 0.62) - 0.06 + i * 0.06, zf + 0.008), 0xc8ccd2);
  // headlights
  I.head = o.head;
  for (const h of o.head) tag('head' + sideOf(h[0]), () => {
    B.head.add(xf(sbox(o.hw || 0.36, o.hh || 0.16, 0.06, 0.03), h[0], h[1], zf + 0.06));
    B.matte.add(xf(sbox((o.hw || 0.36) + 0.06, (o.hh || 0.16) + 0.06, 0.04, 0.02), h[0], h[1], zf + 0.09), 0x2a2c30);
  });
  // tail lights (outer red) and reverse lights (inner white)
  I.tail = o.tail;
  for (const t of o.tail) tag('tail' + sideOf(t[0]), () => {
    B.tail.add(xf(sbox(o.tw || 0.34, o.th || 0.16, 0.06, 0.03), t[0], t[1], zr - 0.04));
    B.rev.add(xf(sbox(0.1, (o.th || 0.16) * 0.7, 0.05, 0.02), t[0] - Math.sign(t[0]) * ((o.tw || 0.34) / 2 + 0.07), t[1], zr - 0.03));
  });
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
  seams(B, [-0.84, 1.22], 0.34, 0.94, 2.0);
  hood(B, -1.86, 0.865, -0.92, 0.945, 1.7, pal.body);
  // the doors: skins standing 3 cm proud of the hull (they come off in a crash), handles, the middle seam
  for (const s of [-1, 1]) tag(s < 0 ? 'doorL' : 'doorR', () => {
    B.paint.add(xf(sbox(0.03, 0.52, 1.98, 0.012), s * 1.03, 0.66, 0.19), police ? pal.trim : pal.body);
    B.matte.add(xf(box(0.012, 0.5, 0.018), s * 1.047, 0.66, 0.3), LINE);
    for (const z of [-0.15, 0.85]) B.chrome.add(xf(sbox(0.035, 0.04, 0.17, 0.012), s * 1.055, 0.84, z), 0xdfe2e6);
    if (police) {
      // white doors with the star and POLICE
      B.paint.add(xf(quad(0.5, 0.5), s * 1.052, 0.64, -0.3, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_C));
      B.paint.add(xf(quad(0.86, 0.215), s * 1.052, 0.66, 0.72, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    }
    if (taxi) for (let i = 0; i < 14; i++) for (let r = 0; r < 2; r++) {
      if ((i + r) % 2) B.matte.add(xf(box(0.012, 0.07, 0.14), s * 1.052, 0.8 + r * 0.07, -0.8 + i * 0.14 + 0.07), 0x1c1c1c);
    }
  });
  if (police) {
    // a light bar, a push bar
    tag('lightbar', () => {
      B.matte.add(xf(sbox(1.5, 0.08, 0.36, 0.03), 0, 1.66, 0.28), 0x2a2d33);
      B.red.add(xf(sbox(0.62, 0.16, 0.3, 0.05), -0.38, 1.77, 0.28));
      B.blue.add(xf(sbox(0.62, 0.16, 0.3, 0.05), 0.38, 1.77, 0.28));
      B.chrome.add(xf(box(0.12, 0.14, 0.3), 0, 1.77, 0.28), 0xd8dade);
    });
    // push bar
    tag('bumperF', () => {
      for (const s of [-1, 1]) B.matte.add(xf(box(0.07, 0.5, 0.07), s * 0.45, 0.62, -2.5), 0x1a1b1e);
      B.matte.add(xf(box(1.1, 0.07, 0.07), 0, 0.84, -2.5), 0x1a1b1e);
      B.matte.add(xf(box(1.1, 0.07, 0.07), 0, 0.5, -2.5), 0x1a1b1e);
      for (const s of [-1, 1]) B.matte.add(xf(box(0.06, 0.06, 0.3), s * 0.45, 0.5, -2.35), 0x1a1b1e);
    });
    // spotlight + antenna
    B.chrome.add(xf(cyl(0.06, 0.08, 0.14, 8), -0.95, 1.12, -0.82, Math.PI / 2, 0, 0), 0xd8dade);
    B.matte.add(xf(cyl(0.01, 0.01, 0.8, 4), 0.6, 1.4, 2.05), 0x1a1b1e);
  }
  if (taxi) {
    // the roof sign (the checker band is on the doors)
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
  hood(B, -1.68, 0.905, -0.84, 0.985, 1.66, pal.body);
  handles(B, [0.1], 0.9, 1.96);
  seams(B, [-0.76, 0.6], 0.34, 0.98, 1.96);
  // roof spoiler
  B.paint.add(xf(sbox(1.5, 0.05, 0.22, 0.02), 0, 1.72, 1.6), pal.body);
  headGlow(B, I.head, -2.07, true);
  tailGlow(B, I.tail, 2.01);
  return B;
}

function buildVan(pal, variant){
  const ice = variant === 'icecream';
  const B = newB(), I = B.info, wz = [-1.42, 1.38], ar = 0.47, ay = 0.38, W = 2.02;
  I.wheels = [[-0.95, 0.38, -1.42], [0.95, 0.38, -1.42], [-0.95, 0.38, 1.38], [0.95, 0.38, 1.38]];
  const top = [[-2.26, 0.34], [-2.32, 0.56], [-2.26, 0.86], [-2.02, 1.02], [-1.55, 1.14], [-1.02, 2.12], [-0.86, 2.28], [2.18, 2.3], [2.28, 2.18], [2.3, 0.56], [2.24, 0.34]];
  B.paint.add(profile(hullPts(top, wz, ar, ay, 0.3), W, 0.09, 2), pal.body);
  // windshield + cab side windows
  B.glass.add(beam(0, -1.57, 1.17, -1.05, 2.08, 1.78, 0.04).translate(0, 0, -0.025), 0x2b3d52);
  for (const s of [-1, 1]) {
    B.glass.add(profile([[-1.42, 1.26], [-1.04, 2.0], [-0.3, 2.0], [-0.3, 1.26]], 0.03, 0, 1).translate(s * 1.005, 0, 0), 0x2b3d52);
    if (ice && s > 0) B.paint.add(xf(quad(1.2, 0.6), s * 1.016, 1.2, 1.25, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_SIDE));
    else B.paint.add(xf(quad(1.9, 0.95), s * 1.016, 1.54, 1.05, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_SIDE));
  }
  // rear doors: split line, handles, windows
  B.matte.add(xf(box(0.02, 1.8, 0.02), 0, 1.3, 2.31), LINE);
  for (const s of [-1, 1]) B.glass.add(xf(box(0.7, 0.45, 0.02), s * 0.45, 1.85, 2.305), 0x2b3d52);
  B.chrome.add(xf(box(0.06, 0.18, 0.04), -0.08, 1.25, 2.33), 0xc8ccd2); B.chrome.add(xf(box(0.06, 0.18, 0.04), 0.08, 1.25, 2.33), 0xc8ccd2);
  if (ice) {
    // a mint roof cap, a giant cone on top, a striped awning over the serving side
    B.paint.add(xf(box(1.6, 0.03, 2.6), 0, 2.33, 0.75), pal.trim);
    tag('cone', () => {
      B.matte.add(xf(new T.ConeGeometry(0.3, 0.8, 10), 0, 2.76, 0.7, Math.PI, 0, 0), 0xd99a52);
      B.matte.add(xf(new T.SphereGeometry(0.33, 10, 8), 0, 3.2, 0.7), 0xfff4f0);
      B.matte.add(xf(new T.SphereGeometry(0.27, 10, 8), 0, 3.5, 0.7), 0xf07aa0);
      B.matte.add(xf(new T.SphereGeometry(0.08, 8, 6), 0, 3.8, 0.7), 0xd8203a);
    });
    for (let i = 0; i < 9; i++) B.matte.add(xf(box(0.42, 0.03, 0.21), 1.22, 2.12, 0.15 + i * 0.21, 0, 0, -0.35), i % 2 ? 0xfff4f0 : 0xf07aa0);
    B.glass.add(xf(box(0.03, 0.5, 1.4), 1.02, 1.86, 1.05), 0x1e2a36);
  } else if (variant === 'ambulance') {
    // a white roof cap, the light bar over the cab, flashers at the back corners, the red band round the nose
    B.paint.add(xf(box(1.6, 0.03, 2.6), 0, 2.33, 0.75), 0xf6f6f2);
    tag('lightbar', () => {
      B.matte.add(xf(sbox(1.5, 0.08, 0.36, 0.03), 0, 2.34, -0.55), 0x2a2c30);
      B.red.add(xf(sbox(0.66, 0.16, 0.32, 0.05), -0.38, 2.44, -0.55));
      B.blue.add(xf(sbox(0.66, 0.16, 0.32, 0.05), 0.38, 2.44, -0.55));
    });
    for (const sx of [-1, 1]) (sx < 0 ? B.red : B.blue).add(xf(sbox(0.2, 0.14, 0.06, 0.02), sx * 0.86, 2.18, 2.3));
    B.paint.add(xf(box(2.06, 0.22, 0.04), 0, 0.95, -2.29), pal.trim);
    B.paint.add(xf(quad(0.9, 0.45), 0, 1.0, -2.36, -0.15, Math.PI, 0), 0xffffff, uvRect([0, 192, 128, 256]));
  } else {
    // a yellow roof cap and a little duck on top
    B.paint.add(xf(box(1.6, 0.03, 2.6), 0, 2.33, 0.75), 0xf5b82e);
    tag('duck', () => {
      B.matte.add(xf(new T.SphereGeometry(0.2, 8, 6), 0, 2.5, -0.2, 0, 0, 0, 1.2, 0.9, 1), 0xffcf33);
      B.matte.add(xf(new T.SphereGeometry(0.13, 8, 6), 0, 2.74, -0.38), 0xffcf33);
      B.matte.add(xf(box(0.12, 0.05, 0.14), 0, 2.72, -0.53), 0xf08a24);
    });
  }
  for (const z of wz) archTrim(B, z, ay, ar, W, PLASTIC);
  noseTail(B, I, { zf: -2.3, zr: 2.3, head: [[-0.7, 0.8], [0.7, 0.8]], hw: 0.34, hh: 0.2, tail: [[-0.88, 1.05], [0.88, 1.05]], tw: 0.16, th: 0.5, gy: 0.64, plateY: 0.56, bumper: 0x50545c });
  mirrors(B, -1.3, 1.6, 2.0, 0x2a2c30);
  hood(B, -2.0, 1.025, -1.6, 1.13, 1.66, pal.body);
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
  hood(B, -1.94, 1.042, -0.96, 1.098, 1.72, pal.body);
  handles(B, [0.1], 1.0, W);
  seams(B, [-0.88, 0.42], 0.36, 1.08, W);
  headGlow(B, I.head, -2.36, true);
  tailGlow(B, I.tail, 2.33);
  return B;
}

// a Foxworth GT: a low wedge with racing stripes, side intakes and a wing
function buildSports(pal){
  const B = newB(), I = B.info, wz = [-1.32, 1.3], ar = 0.45, ay = 0.36, W = 2.04;
  I.wheels = [[-0.95, 0.36, -1.32], [0.95, 0.36, -1.32], [-0.97, 0.36, 1.3], [0.97, 0.36, 1.3]];
  I.dims = [2.3, 1.02]; I.seats = [[-0.42, 0.3, 0.3], [0.42, 0.3, 0.3]];
  const top = [[-2.2, 0.3], [-2.3, 0.46], [-2.22, 0.6], [-1.7, 0.74], [-0.72, 0.84], [0.6, 0.9], [1.7, 0.86], [2.16, 0.8], [2.24, 0.56], [2.16, 0.3]];
  closedBody(B, { top, wz, ar, ay, w: W, cab: { zf: -0.72, yb: 0.84, zft: -0.02, yt: 1.26, zrt: 0.8, zr: 1.72, w: 1.6, cp: 0.3 }, roof: 0x1b1c20, archHex: 0x1b1c20 }, pal);
  hood(B, -1.66, 0.745, -0.8, 0.832, 1.64, pal.body);
  // stripes: on the hood (part of it), the roof and the deck
  const hz0 = -1.66, hy0 = 0.745, hz1 = -0.8, hy1 = 0.832, ha = Math.atan2(hy1 - hy0, hz1 - hz0), up = 0.064 + 0.035 + 0.03;
  tag('hood', () => { for (const s of [-1, 1]) B.paint.add(xf(box(0.16, 0.012, Math.hypot(hz1 - hz0, hy1 - hy0) - 0.04), s * 0.17, (hy0 + hy1) / 2 + up * Math.cos(ha), (hz0 + hz1) / 2 - up * Math.sin(ha), -ha, 0, 0), pal.stripe); });
  for (const s of [-1, 1]) {
    B.paint.add(xf(box(0.16, 0.012, 0.62), s * 0.17, 1.38, 0.4), pal.stripe);
    B.paint.add(xf(box(0.16, 0.012, 0.36), s * 0.17, 0.93, 1.95), pal.stripe);
    // side intakes and the name along the doors
    B.matte.add(xf(sbox(0.04, 0.2, 0.52, 0.015), s * 1.03, 0.56, 0.78), 0x141518);
    for (let i = 0; i < 3; i++) B.chrome.add(xf(box(0.012, 0.02, 0.48), s * 1.052, 0.5 + i * 0.06, 0.78), 0x55585f);
    B.paint.add(xf(quad(0.92, 0.23), s * 1.035, 0.58, -0.2, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
  }
  // the wing
  tag('spoiler', () => {
    for (const s of [-1, 1]) B.matte.add(xf(box(0.06, 0.24, 0.12), s * 0.62, 0.97, 2.0), 0x1b1c20);
    B.paint.add(xf(sbox(1.86, 0.05, 0.34, 0.02), 0, 1.11, 2.04, 0.08, 0, 0), pal.body);
    for (const s of [-1, 1]) B.matte.add(xf(box(0.03, 0.16, 0.38), s * 0.94, 1.1, 2.04), 0x1b1c20);
  });
  // the fox badge on the nose
  B.paint.add(xf(quad(0.22, 0.22), 0, 0.62, -2.255, -0.5, Math.PI, 0), 0xffffff, uvRect(R_C));
  noseTail(B, I, { zf: -2.24, zr: 2.2, head: [[-0.7, 0.56], [0.7, 0.56]], hw: 0.42, hh: 0.1, tail: [[-0.72, 0.66], [0.72, 0.66]], tw: 0.44, th: 0.09, gw: 1.2, gh: 0.13, gy: 0.4, plateY: 0.44, bumper: 0x2a2c30 });
  B.chrome.add(xf(cyl(0.05, 0.05, 0.22, 8), -0.12, 0.3, 2.2, Math.PI / 2, 0, 0), 0x9a9ea6);
  mirrors(B, -0.58, 0.98, 1.66, pal.body);
  handles(B, [0.2], 0.78, W);
  seams(B, [-0.72, 0.98], 0.32, 0.86, W);
  headGlow(B, I.head, -2.28, true);
  tailGlow(B, I.tail, 2.24);
  return B;
}

// an Acorn Speedway race car: low and wide, a splitter, a big wing on struts, a roof scoop, slicks, numbers on the
// doors and the bonnet, clear glass (you see who's driving)
function buildRacer(pal){
  const B = newB(), I = B.info, wz = [-1.36, 1.34], ar = 0.44, ay = 0.34, W = 2.16;
  I.wheels = [[-1.0, 0.34, -1.36], [1.0, 0.34, -1.36], [-1.03, 0.36, 1.34], [1.03, 0.36, 1.34]];
  I.dims = [2.35, 1.08]; I.seats = [[-0.36, 0.22, 0.28], [0.4, 0.22, 0.3]];
  I.glassClear = true; I.rearScale = 1.06; I.rearWide = 1.35; I.wheelWide = 1.2;
  const top = [[-2.3, 0.24], [-2.38, 0.38], [-2.28, 0.5], [-1.7, 0.62], [-0.72, 0.72], [0.6, 0.78], [1.7, 0.76], [2.24, 0.72], [2.3, 0.48], [2.22, 0.24]];
  closedBody(B, { top, wz, ar, ay, w: W, cab: { zf: -0.68, yb: 0.72, zft: 0.02, yt: 1.12, zrt: 0.78, zr: 1.66, w: 1.5, cp: 0.3 }, roof: pal.body, archHex: 0x1b1c20 }, pal);
  hood(B, -1.7, 0.625, -0.78, 0.71, 1.7, pal.body);
  for (const s of [-1, 1]) {
    // the livery band and the number on the doors
    B.paint.add(xf(quad(1.5, 0.3), s * 1.085, 0.5, 0.05, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    // side skirts and vents
    B.matte.add(xf(box(0.06, 0.08, 2.3), s * 1.06, 0.2, 0), 0x1b1c20);
    B.matte.add(xf(sbox(0.04, 0.16, 0.4, 0.012), s * 1.09, 0.48, -1.0), 0x141518);
  }
  // the bonnet roundel, the stripes over the top
  B.paint.add(xf(quad(0.5, 0.5), 0, 0.735, -1.25, -Math.PI / 2 + 0.09, 0, 0), 0xffffff, uvRect(R_C));
  for (const s of [-1, 1]) { B.paint.add(xf(box(0.14, 0.012, 0.6), s * 0.18, 1.255, 0.4), pal.stripe); B.paint.add(xf(box(0.14, 0.012, 0.5), s * 0.18, 0.79, 1.95), pal.stripe); }
  // splitter, diffuser, the wing on its struts, a roof scoop
  B.matte.add(xf(box(2.1, 0.04, 0.32), 0, 0.17, -2.36), 0x1b1c20);
  B.matte.add(xf(box(1.8, 0.16, 0.24), 0, 0.26, 2.3), 0x1b1c20);
  tag('spoiler', () => {
    for (const s of [-1, 1]) B.matte.add(xf(box(0.05, 0.34, 0.1), s * 0.55, 0.92, 2.08), 0x1b1c20);
    B.paint.add(xf(sbox(2.0, 0.06, 0.42, 0.02), 0, 1.11, 2.12, 0.1, 0, 0), pal.stripe);
    for (const s of [-1, 1]) B.matte.add(xf(box(0.03, 0.26, 0.5), s * 1.01, 1.08, 2.12), pal.body);
  });
  B.matte.add(xf(sbox(0.34, 0.14, 0.5, 0.03), 0, 1.18, 0.35), 0x1b1c20);
  noseTail(B, I, { zf: -2.36, zr: 2.28, head: [[-0.72, 0.46], [0.72, 0.46]], hw: 0.4, hh: 0.08, tail: [[-0.74, 0.6], [0.74, 0.6]], tw: 0.4, th: 0.07, gw: 1.3, gh: 0.14, gy: 0.32, plateY: 0.36, bumper: 0x1b1c20 });
  for (const s of [-1, 1]) B.chrome.add(xf(cyl(0.06, 0.06, 0.24, 8), s * 0.3, 0.26, 2.32, Math.PI / 2, 0, 0), 0x9a9ea6);
  mirrors(B, -0.55, 0.88, 1.6, pal.body);
  headGlow(B, I.head, -2.4, true);
  tailGlow(B, I.tail, 2.32);
  return B;
}

// a Nutty Buns box truck: a snub cab and a big cream box with the bakery's livery
function buildTruck(pal){
  const B = newB(), I = B.info, W = 2.36, ay = 0.54, ar = 0.6;
  I.wheels = [[-1.06, 0.53, -2.45], [1.06, 0.53, -2.45], [-1.06, 0.53, 2.15], [1.06, 0.53, 2.15]];
  I.wheelScale = 1.42; I.wheelWide = 1.35; I.dims = [3.7, 1.22]; I.width = W;
  I.seats = [[-0.5, 1.12, -2.6], [0.5, 1.12, -2.6]]; I.exitW = 2.9; I.reach = 5.2; I.exhaust = [1.12, 3.4, -1.42];
  const top = [[-3.62, 0.42], [-3.68, 0.72], [-3.64, 1.5], [-3.46, 2.52], [-3.22, 2.74], [-1.5, 2.76], [-1.42, 2.6], [-1.4, 0.42]];
  B.paint.add(profile(hullPts(top, [-2.45], ar, ay, 0.42), W, 0.1, 2), pal.body);
  archTrim(B, -2.45, ay, ar, W, 0x2a2c30);
  // the box, on a dark chassis with the rear wheels under it
  B.paint.add(xf(sbox(2.44, 2.32, 4.96, 0.08), 0, 2.28, 1.12), pal.box);
  B.matte.add(xf(box(1.9, 0.34, 5.0), 0, 0.78, 1.1), 0x24262a);
  B.matte.add(xf(box(2.3, 0.06, 1.5), 0, 1.08, 2.15), 0x24262a);
  for (const s of [-1, 1]) {
    B.chrome.add(xf(box(0.06, 0.08, 2.6), s * 1.12, 0.62, 0.15), 0xc8ccd2);
    B.paint.add(xf(quad(4.5, 2.04), s * 1.236, 2.28, 1.12, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_SIDE));
    // cab windows
    B.glass.add(profile([[-3.34, 1.56], [-3.22, 2.46], [-1.82, 2.46], [-1.82, 1.56]], 0.03, 0, 1).translate(s * (W / 2 + 0.016), 0, 0), 0x2b3d52);
  }
  // rear doors: the seam, handles, the bun badge
  B.matte.add(xf(box(0.02, 2.2, 0.02), 0, 2.28, 3.61), LINE);
  for (const s of [-1, 1]) B.chrome.add(xf(box(0.05, 0.9, 0.05), s * 0.16, 2.0, 3.63), 0xc8ccd2);
  B.paint.add(xf(quad(0.7, 0.7), 0.6, 2.7, 3.615), 0xffffff, [0, 0, 0.25, 0.25]);
  B.glass.add(beam(0, -3.62, 1.56, -3.45, 2.46, 2.08, 0.04).translate(0, 0, -0.085), 0x2b3d52);
  // front: grille, bumper, lights; marker lamps on the roof; a stack behind the cab
  B.matte.add(xf(sbox(1.5, 0.62, 0.08, 0.03), 0, 1.06, -3.76), 0x1e2024);
  for (let i = 0; i < 5; i++) B.chrome.add(xf(box(1.42, 0.03, 0.03), 0, 0.8 + i * 0.12, -3.81), 0xc8ccd2);
  tag('bumperF', () => B.matte.add(xf(sbox(2.42, 0.3, 0.26, 0.06), 0, 0.5, -3.79), 0x8a8e96));
  tag('bumperR', () => B.matte.add(xf(sbox(2.3, 0.22, 0.2, 0.05), 0, 0.68, 3.62), 0x3a3c40));
  I.head = [[-0.92, 0.92], [0.92, 0.92]];
  for (const h of I.head) tag('head' + sideOf(h[0]), () => { B.head.add(xf(sbox(0.34, 0.22, 0.06, 0.03), h[0], h[1], -3.78)); B.matte.add(xf(sbox(0.4, 0.28, 0.04, 0.02), h[0], h[1], -3.755), 0x2a2c30); });
  I.tail = [[-1.0, 0.86], [1.0, 0.86]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => { B.tail.add(xf(sbox(0.2, 0.2, 0.05, 0.02), t[0], t[1], 3.64)); B.rev.add(xf(sbox(0.1, 0.12, 0.04, 0.02), t[0] - Math.sign(t[0]) * 0.18, t[1], 3.64)); });
  for (let i = -1; i <= 1; i++) B.head.add(xf(box(0.14, 0.06, 0.08), i * 0.3, 2.8, -3.0));
  B.chrome.add(xf(cyl(0.07, 0.07, 1.7, 8), 1.12, 2.5, -1.42), 0xc8ccd2);
  for (const s of [-1, 1]) tag(s < 0 ? 'mirrorL' : 'mirrorR', () => {
    B.matte.add(xf(box(0.36, 0.04, 0.04), s * 1.32, 2.0, -3.1), 0x2a2c30);
    B.matte.add(xf(sbox(0.08, 0.42, 0.2, 0.03), s * 1.5, 1.95, -3.08), 0x2a2c30);
  });
  B.matte.add(xf(box(2.1, 0.04, 0.3), 0, 0.3, -3.55), 0x1a1b1e);
  plates(B, -3.88, 0.5, 3.74, 0.68);
  headGlow(B, I.head, -3.8, true);
  tailGlow(B, I.tail, 3.68);
  return B;
}

// a Hazel's Towing flatbed: the box truck's snub cab, a long flat bed with rails and a winch, an amber bar on the roof
// (js/events.js winches broken-down cars up onto it)
function buildTow(pal){
  const B = newB(), I = B.info, W = 2.36, ay = 0.54, ar = 0.6;
  I.wheels = [[-1.06, 0.53, -2.45], [1.06, 0.53, -2.45], [-1.06, 0.53, 2.15], [1.06, 0.53, 2.15]];
  I.wheelScale = 1.42; I.wheelWide = 1.35; I.dims = [3.7, 1.22]; I.width = W;
  I.seats = [[-0.5, 1.12, -2.6], [0.5, 1.12, -2.6]]; I.exitW = 2.9; I.reach = 5.2; I.exhaust = [1.12, 3.4, -1.42];
  I.bedY = 1.28; I.bedZ = 1.05;                    // where a carried car sits (its centre, relative to the truck)
  const top = [[-3.62, 0.42], [-3.68, 0.72], [-3.64, 1.5], [-3.46, 2.52], [-3.22, 2.74], [-1.5, 2.76], [-1.42, 2.6], [-1.4, 0.42]];
  B.paint.add(profile(hullPts(top, [-2.45], ar, ay, 0.42), W, 0.1, 2), pal.body);
  archTrim(B, -2.45, ay, ar, W, 0x2a2c30);
  // the bed: a dark deck with ribs, rails along the sides, a headboard behind the cab with the winch on it
  B.matte.add(xf(box(1.9, 0.34, 5.0), 0, 0.78, 1.1), 0x24262a);
  B.paint.add(xf(sbox(2.4, 0.16, 5.1, 0.04), 0, 1.12, 1.12), pal.bed);
  for (let i = 0; i < 9; i++) B.matte.add(xf(box(2.3, 0.03, 0.08), 0, 1.215, -1.1 + i * 0.56), 0x55585f);
  for (const s of [-1, 1]) {
    B.chrome.add(xf(box(0.06, 0.08, 4.9), s * 1.18, 1.3, 1.15), 0xc8ccd2);
    for (const z of [-1.2, 0.4, 2.0, 3.5]) B.chrome.add(xf(box(0.05, 0.2, 0.05), s * 1.18, 1.22, z), 0xc8ccd2);
    B.paint.add(xf(quad(1.3, 0.65), s * (W / 2 + 0.016), 1.4, -2.55, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    B.glass.add(profile([[-3.34, 1.56], [-3.22, 2.46], [-1.82, 2.46], [-1.82, 1.56]], 0.03, 0, 1).translate(s * (W / 2 + 0.016), 0, 0), 0x2b3d52);
    B.matte.add(xf(box(0.08, 0.06, 0.9), s * 0.95, 0.6, 3.9, 0.35, 0, 0), 0x55585f);       // the ramps' ends
  }
  B.paint.add(xf(sbox(2.3, 1.1, 0.12, 0.04), 0, 1.75, -1.32), pal.bed);
  B.matte.add(xf(cyl(0.16, 0.16, 0.9, 10), 0, 1.45, -1.12, 0, 0, Math.PI / 2), 0x2a2c30);
  B.chrome.add(xf(cyl(0.025, 0.025, 4.6, 4), 0, 1.36, 1.2, Math.PI / 2, 0, 0), 0x9a9ea6);
  B.glass.add(beam(0, -3.62, 1.56, -3.45, 2.46, 2.08, 0.04).translate(0, 0, -0.085), 0x2b3d52);
  B.matte.add(xf(sbox(1.5, 0.62, 0.08, 0.03), 0, 1.06, -3.76), 0x1e2024);
  for (let i = 0; i < 5; i++) B.chrome.add(xf(box(1.42, 0.03, 0.03), 0, 0.8 + i * 0.12, -3.81), 0xc8ccd2);
  tag('bumperF', () => B.matte.add(xf(sbox(2.42, 0.3, 0.26, 0.06), 0, 0.5, -3.79), 0x8a8e96));
  tag('bumperR', () => B.matte.add(xf(sbox(2.3, 0.22, 0.2, 0.05), 0, 0.68, 3.66), 0x3a3c40));
  I.head = [[-0.92, 0.92], [0.92, 0.92]];
  for (const h of I.head) tag('head' + sideOf(h[0]), () => { B.head.add(xf(sbox(0.34, 0.22, 0.06, 0.03), h[0], h[1], -3.78)); B.matte.add(xf(sbox(0.4, 0.28, 0.04, 0.02), h[0], h[1], -3.755), 0x2a2c30); });
  I.tail = [[-1.0, 0.86], [1.0, 0.86]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => { B.tail.add(xf(sbox(0.2, 0.2, 0.05, 0.02), t[0], t[1], 3.68)); B.rev.add(xf(sbox(0.1, 0.12, 0.04, 0.02), t[0] - Math.sign(t[0]) * 0.18, t[1], 3.68)); });
  // the amber bar on the cab roof (it flashes like a light bar: js/events.js sets c.lights)
  tag('lightbar', () => {
    B.matte.add(xf(sbox(1.5, 0.08, 0.34, 0.03), 0, 2.8, -2.6), 0x2a2c30);
    B.red.add(xf(sbox(0.66, 0.16, 0.3, 0.05), -0.38, 2.9, -2.6));
    B.blue.add(xf(sbox(0.66, 0.16, 0.3, 0.05), 0.38, 2.9, -2.6));
  });
  B.chrome.add(xf(cyl(0.07, 0.07, 1.7, 8), 1.12, 2.5, -1.42), 0xc8ccd2);
  for (const s of [-1, 1]) tag(s < 0 ? 'mirrorL' : 'mirrorR', () => {
    B.matte.add(xf(box(0.36, 0.04, 0.04), s * 1.32, 2.0, -3.1), 0x2a2c30);
    B.matte.add(xf(sbox(0.08, 0.42, 0.2, 0.03), s * 1.5, 1.95, -3.08), 0x2a2c30);
  });
  B.matte.add(xf(box(2.1, 0.04, 0.3), 0, 0.3, -3.55), 0x1a1b1e);
  plates(B, -3.88, 0.5, 3.74, 0.68);
  headGlow(B, I.head, -3.8, true);
  tailGlow(B, I.tail, 3.7);
  return B;
}

// ---------------------------------------------------------------- the escape run's heavier units (js/chaos.js)
// a turret (the jeep's gun, the tank's turret and cannon): its own layer, a mesh that turns (v.turret), muzzle in its space
function turretLayer(B, pos, muzzle){ B.turret = new Layer(false); B.info.turret = { pos, muzzle }; return B.turret; }

// SWAT: an armoured box truck, black, a ram on the nose, slit windows, SWAT down the sides
function buildSwat(pal){
  const B = newB(), I = B.info, W = 2.3, wz = [-1.75, 1.75], ar = 0.56, ay = 0.5;
  I.wheels = [[-1.05, 0.5, -1.75], [1.05, 0.5, -1.75], [-1.05, 0.5, 1.75], [1.05, 0.5, 1.75]];
  I.wheelScale = 1.32; I.wheelWide = 1.3; I.dims = [2.95, 1.16]; I.width = W;
  I.seats = [[-0.5, 1.28, -1.55], [0.5, 1.28, -1.55]]; I.exitW = 2.7; I.reach = 4.6; I.exhaust = [0.8, 0.4, 2.9];
  const top = [[-2.72, 0.45], [-2.78, 0.85], [-2.7, 1.28], [-2.35, 1.42], [-1.78, 1.5], [-1.36, 2.42], [-1.16, 2.56], [2.7, 2.58], [2.8, 2.44], [2.82, 0.85], [2.76, 0.45]];
  B.paint.add(profile(hullPts(top, wz, ar, ay, 0.42), W, 0.1, 2), pal.body);
  for (const z of wz) archTrim(B, z, ay, ar, W, 0x15161a);
  // the windscreen behind two armour bars; slit windows; the doors' gun ports
  B.glass.add(beam(0, -1.74, 1.54, -1.37, 2.36, 2.02, 0.04).translate(0, 0, -0.03), 0x1a2430);
  for (const y of [1.82, 2.1]) B.matte.add(xf(box(2.08, 0.06, 0.06), 0, y, -1.62 + (y - 1.82) * 0.45), 0x101114);
  for (const s of [-1, 1]) {
    B.glass.add(xf(box(0.03, 0.26, 0.74), s * (W / 2 + 0.012), 2.02, -0.95), 0x1a2430);
    B.paint.add(xf(quad(2.7, 0.68), s * (W / 2 + 0.016), 1.62, 0.95, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    for (const z of [0.1, 1.8]) B.matte.add(xf(box(0.03, 0.16, 0.22), s * (W / 2 + 0.016), 2.15, z), 0x0c0d10);
    B.chrome.add(xf(box(0.04, 0.06, 5.2), s * (W / 2 + 0.02), 0.95, 0.05), 0x50545c);          // a rub strip
    for (const z of [-1.1, 0.5, 2.2]) B.matte.add(xf(box(0.05, 0.05, 0.05), s * (W / 2 + 0.03), 2.4, z), 0x50545c);  // rivets
  }
  // the badge on the nose, the rear doors
  B.paint.add(xf(quad(0.6, 0.6), 0, 1.15, -2.86, 0, Math.PI, 0), 0xffffff, uvRect(R_C));
  B.matte.add(xf(box(0.02, 1.9, 0.02), 0, 1.45, 2.83), LINE);
  for (const s of [-1, 1]) B.glass.add(xf(box(0.5, 0.26, 0.02), s * 0.5, 2.0, 2.83), 0x1a2430);
  // the ram: a heavy black frame on the nose
  tag('bumperF', () => {
    B.matte.add(xf(sbox(2.3, 0.42, 0.3, 0.06), 0, 0.72, -2.98), 0x101114);
    for (const s of [-1, 0, 1]) B.matte.add(xf(box(0.14, 0.62, 0.14), s * 0.78, 1.0, -3.0), 0x101114);
    B.matte.add(xf(box(1.8, 0.1, 0.1), 0, 1.3, -3.0), 0x101114);
  });
  tag('bumperR', () => B.matte.add(xf(sbox(2.3, 0.26, 0.22, 0.05), 0, 0.62, 2.86), 0x2a2c30));
  I.head = [[-0.78, 1.05], [0.78, 1.05]];
  for (const h of I.head) tag('head' + sideOf(h[0]), () => { B.head.add(xf(sbox(0.34, 0.2, 0.06, 0.03), h[0], h[1], -2.8)); B.matte.add(xf(sbox(0.42, 0.28, 0.04, 0.02), h[0], h[1], -2.77), 0x101114); });
  I.tail = [[-1.0, 1.0], [1.0, 1.0]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => { B.tail.add(xf(sbox(0.18, 0.3, 0.05, 0.02), t[0], t[1], 2.83)); B.rev.add(xf(sbox(0.1, 0.12, 0.04, 0.02), t[0] - Math.sign(t[0]) * 0.18, t[1] - 0.1, 2.83)); });
  // a light bar over the cab, flashers in the grille and at the back
  tag('lightbar', () => {
    B.matte.add(xf(sbox(1.7, 0.08, 0.36, 0.03), 0, 2.62, -0.9), 0x101114);
    B.red.add(xf(sbox(0.76, 0.16, 0.32, 0.05), -0.42, 2.72, -0.9));
    B.blue.add(xf(sbox(0.76, 0.16, 0.32, 0.05), 0.42, 2.72, -0.9));
  });
  for (const sx of [-1, 1]) { (sx < 0 ? B.red : B.blue).add(xf(sbox(0.2, 0.1, 0.05, 0.02), sx * 0.35, 1.32, -2.83)); (sx < 0 ? B.red : B.blue).add(xf(sbox(0.2, 0.14, 0.06, 0.02), sx * 0.9, 2.45, 2.84)); }
  mirrors(B, -1.6, 1.85, 2.32, 0x101114);
  plates(B, -3.16, 0.72, 2.98, 0.62);
  headGlow(B, I.head, -2.84, true);
  tailGlow(B, I.tail, 2.86);
  return B;
}

// special forces: a long black SUV, dark glass, a push bar, lights hidden in the grille and the rear window
function buildSuv(pal){
  const B = newB(), I = B.info, wz = [-1.48, 1.48], ar = 0.5, ay = 0.43, W = 2.08;
  I.wheels = [[-0.98, 0.43, -1.48], [0.98, 0.43, -1.48], [-0.98, 0.43, 1.48], [0.98, 0.43, 1.48]];
  I.wheelScale = 1.12; I.wheelWide = 1.12; I.dims = [2.48, 1.06];
  const top = [[-2.36, 0.4], [-2.44, 0.68], [-2.38, 1.0], [-2.0, 1.12], [-1.0, 1.2], [2.3, 1.22], [2.42, 1.02], [2.46, 0.68], [2.38, 0.4]];
  closedBody(B, { top, wz, ar, ay, w: W, cab: { zf: -0.98, yb: 1.2, zft: -0.32, yt: 1.96, zrt: 2.2, zr: 2.36, bz: 0.55, w: 1.88, cp: 0.2 }, glassHex: 0x0e1217, archHex: 0x101114, beltHex: 0x2a2c30 }, pal);
  noseTail(B, I, { zf: -2.42, zr: 2.42, head: [[-0.7, 0.88], [0.7, 0.88]], hw: 0.38, hh: 0.14, tail: [[-0.88, 1.06], [0.88, 1.06]], tw: 0.16, th: 0.4, plateY: 0.72, gy: 0.74, gw: 1.0, gh: 0.32, bumper: 0x16181b, bw: 2.1 });
  mirrors(B, -0.86, 1.32, 1.96, pal.body);
  hood(B, -1.96, 1.125, -1.04, 1.2, 1.8, pal.body);
  handles(B, [-0.2, 0.9], 1.08, W);
  seams(B, [-0.96, 0.54, 1.6], 0.4, 1.2, W);
  // roof rails, a push bar, the hidden lights
  for (const s of [-1, 1]) B.matte.add(xf(box(0.06, 0.07, 2.5), s * 0.82, 2.04, 0.95), 0x2a2c30);
  tag('bumperF', () => {
    for (const s of [-1, 1]) B.matte.add(xf(box(0.08, 0.56, 0.08), s * 0.5, 0.74, -2.66), 0x0e0f12);
    B.matte.add(xf(box(1.2, 0.08, 0.08), 0, 1.0, -2.66), 0x0e0f12);
    B.matte.add(xf(box(1.2, 0.08, 0.08), 0, 0.56, -2.66), 0x0e0f12);
  });
  for (const sx of [-1, 1]) { (sx < 0 ? B.red : B.blue).add(xf(sbox(0.22, 0.08, 0.05, 0.02), sx * 0.24, 0.84, -2.45)); (sx < 0 ? B.red : B.blue).add(xf(sbox(0.3, 0.07, 0.04, 0.02), sx * 0.3, 1.86, 2.3)); }
  headGlow(B, I.head, -2.46, true);
  tailGlow(B, I.tail, 2.46);
  return B;
}

// the army's jeep: open top, a roll bar, a spare wheel, the star on the bonnet and a machine gun on a post that turns
function buildJeep(pal){
  const B = newB(), I = B.info, W = 2.1, wz = [-1.36, 1.36], ar = 0.52, ay = 0.46;
  I.wheels = [[-0.98, 0.46, -1.36], [0.98, 0.46, -1.36], [-0.98, 0.46, 1.36], [0.98, 0.46, 1.36]];
  I.wheelScale = 1.22; I.wheelWide = 1.25; I.dims = [2.32, 1.1]; I.glassClear = true;
  const top = [[-2.2, 0.44], [-2.26, 0.74], [-2.2, 1.12], [-1.02, 1.18], [-0.9, 1.02], [2.14, 1.02], [2.22, 0.74], [2.16, 0.44]];
  B.paint.add(profile(hullPts(top, wz, ar, ay, 0.4), W, 0.06, 1), pal.body);
  for (const z of wz) { archTrim(B, z, ay, ar, W, pal.trim); for (const s of [-1, 1]) B.paint.add(xf(box(0.3, 0.05, 1.3), s * (W / 2 + 0.1), ay + ar + 0.08, z), pal.body); }
  // the bonnet star, the windscreen frame (folded up), seats, the roll bar
  B.paint.add(xf(quad(0.8, 0.8), 0, 1.2, -1.6, -Math.PI / 2, 0, 0), 0xffffff, uvRect(R_C));
  for (const s of [-1, 1]) B.paint.add(xf(quad(0.9, 0.22), s * (W / 2 + 0.012), 0.78, 0.6, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
  B.matte.add(xf(box(1.9, 0.06, 0.06), 0, 1.66, -0.96), pal.trim);
  for (const s of [-1, 1]) B.matte.add(xf(box(0.06, 0.62, 0.06), s * 0.92, 1.36, -0.96), pal.trim);
  B.glass.add(xf(box(1.78, 0.5, 0.02), 0, 1.38, -0.95), 0xcfe6f2);
  B.matte.add(xf(box(1.86, 0.04, 1.9), 0, 1.04, 0.55), 0x2a2c24);
  for (const s of [-1, 1]) { B.matte.add(xf(sbox(0.62, 0.14, 0.6, 0.04), s * 0.45, 1.12, -0.35), 0x3a3a2c); B.matte.add(xf(sbox(0.62, 0.6, 0.14, 0.05), s * 0.45, 1.42, -0.02, 0.12, 0, 0), 0x3a3a2c); }
  for (const s of [-1, 1]) { B.matte.add(xf(box(0.07, 1.0, 0.07), s * 0.95, 1.5, 1.6), 0x2a2c24); B.matte.add(beam(s * 0.95, 1.6, 2.0, 0.6, 1.9, 0.07, 0.07), 0x2a2c24); }
  B.matte.add(xf(box(1.95, 0.07, 0.07), 0, 2.0, 1.6), 0x2a2c24);
  // grille slots, round lamps, the spare wheel, jerry cans
  B.matte.add(xf(box(1.2, 0.5, 0.05), 0, 0.82, -2.22), 0x2a2c24);
  for (let i = 0; i < 7; i++) B.matte.add(xf(box(0.06, 0.4, 0.04), -0.48 + i * 0.16, 0.82, -2.25), 0x15160f);
  I.head = [[-0.72, 0.86], [0.72, 0.86]];
  for (const h of I.head) tag('head' + sideOf(h[0]), () => { B.head.add(xf(cyl(0.13, 0.13, 0.08, 12), h[0], h[1], -2.24, Math.PI / 2, 0, 0)); B.matte.add(xf(new T.TorusGeometry(0.14, 0.03, 4, 12), h[0], h[1], -2.27), 0x2a2c24); });
  I.tail = [[-0.9, 0.78], [0.9, 0.78]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => { B.tail.add(xf(sbox(0.14, 0.14, 0.05, 0.02), t[0], t[1], 2.2)); });
  tag('spare', () => { B.matte.add(xf(cyl(0.42, 0.42, 0.26, 14), 0, 1.0, 2.38, Math.PI / 2, 0, 0), TIRE); B.matte.add(xf(cyl(0.22, 0.22, 0.28, 10), 0, 1.0, 2.38, Math.PI / 2, 0, 0), pal.trim); });
  for (const s of [-1, 1]) B.paint.add(xf(sbox(0.18, 0.42, 0.3, 0.03), s * 0.72, 0.9, 2.3), pal.trim);
  tag('bumperF', () => B.matte.add(xf(box(2.2, 0.16, 0.16), 0, 0.5, -2.3), 0x2a2c24));
  tag('bumperR', () => B.matte.add(xf(box(2.0, 0.14, 0.14), 0, 0.5, 2.25), 0x2a2c24));
  // the gun: a post, the gun, a box of ammunition, a little shield (turns as one)
  const T2 = turretLayer(B, [0, 1.04, 0.62], [0, 1.08, -1.45]);
  T2.add(xf(cyl(0.06, 0.08, 0.9, 8), 0, 0.45, 0), 0x2a2c24);
  T2.add(xf(box(0.18, 0.2, 0.9), 0, 1.02, -0.15), 0x1c1d18);
  T2.add(xf(cyl(0.035, 0.035, 0.9, 6), 0, 1.08, -0.95, Math.PI / 2, 0, 0), 0x1c1d18);
  T2.add(xf(box(0.16, 0.18, 0.26), 0.2, 0.96, -0.05), 0x4a5530);
  T2.add(xf(box(0.8, 0.5, 0.05), 0, 1.12, -0.55), pal.body);
  T2.add(xf(box(0.04, 0.22, 0.04), 0, 0.84, 0.3), 0x1c1d18);
  headGlow(B, I.head, -2.28, true);
  tailGlow(B, I.tail, 2.24);
  return B;
}

// a tank: tracks with road wheels, a sloped hull, a turret with a long gun (v.turret) and the star
function buildTank(pal){
  const B = newB(), I = B.info, HW = 1.15;
  I.wheels = [[-1.38, 0.45, -1.8], [1.38, 0.45, -1.8], [-1.38, 0.45, 1.8], [1.38, 0.45, 1.8]];         // hidden in the tracks
  I.dims = [3.45, 1.72]; I.width = 3.4; I.seats = [[-0.45, 2.55, 0.9], [0.45, 2.55, 0.9]]; I.exitW = 3.5; I.reach = 5.2; I.exhaust = [0.7, 1.3, 3.4];
  B.paint.add(profile([[-3.25, 0.6], [-3.4, 0.95], [-2.5, 1.48], [3.1, 1.5], [3.32, 1.15], [3.22, 0.6]], HW * 2, 0.06, 1), pal.body);
  for (const s of [-1, 1]) {
    B.matte.add(xf(sbox(0.62, 0.96, 6.7, 0.18), s * 1.38, 0.55, 0), 0x26271f);                  // the track
    for (let i = 0; i < 6; i++) B.matte.add(xf(cyl(0.34, 0.34, 0.12, 12), s * 1.72, 0.48, -2.5 + i, 0, 0, Math.PI / 2), 0x3a3c32);
    for (let i = 0; i < 6; i++) B.matte.add(xf(cyl(0.12, 0.12, 0.14, 8), s * 1.74, 0.48, -2.5 + i, 0, 0, Math.PI / 2), 0x55584a);
    for (const z of [-3.15, 3.15]) B.matte.add(xf(cyl(0.3, 0.3, 0.14, 10), s * 1.72, 0.66, z, 0, 0, Math.PI / 2), 0x3a3c32);
    for (let i = 0; i < 34; i++) B.matte.add(xf(box(0.66, 0.04, 0.08), s * 1.38, 1.04, -3.25 + i * 0.197), 0x1a1b15);      // track links
    B.paint.add(xf(box(0.8, 0.08, 6.9), s * 1.4, 1.12, 0), pal.body);                                // the fender
    B.paint.add(xf(box(0.04, 0.34, 6.4), s * 1.8, 0.94, 0), pal.trim);                                // the side skirt
    B.paint.add(xf(quad(0.75, 0.75), s * (HW + 0.02), 1.18, 1.4, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_C));
    B.matte.add(xf(box(0.3, 0.3, 0.7), s * 0.7, 1.66, 2.6), 0x3a3c32);                               // stowage boxes
  }
  I.head = [[-0.85, 1.25], [0.85, 1.25]];
  for (const h of I.head) tag('head' + sideOf(h[0]), () => { B.head.add(xf(sbox(0.2, 0.14, 0.06, 0.02), h[0], h[1], -2.95)); B.matte.add(xf(box(0.28, 0.06, 0.2), h[0], h[1] + 0.1, -2.92), 0x26271f); });
  I.tail = [[-0.95, 1.2], [0.95, 1.2]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => B.tail.add(xf(sbox(0.14, 0.12, 0.05, 0.02), t[0], t[1], 3.3)));
  B.matte.add(xf(box(1.6, 0.06, 0.9), 0, 1.53, 2.6), 0x1a1b15);                                     // the engine grille
  // the turret
  const T2 = turretLayer(B, [0, 1.5, 0.35], [0, 0.55, -5.1]);
  T2.add(profile([[-1.55, 0.0], [-1.6, 0.35], [-1.2, 0.8], [1.35, 0.82], [1.6, 0.5], [1.55, 0.0]], 2.3, 0.08, 1), pal.body);
  T2.add(xf(box(0.9, 0.7, 0.4), 0, 0.5, -1.55), pal.trim);                                          // the mantlet
  T2.add(xf(cyl(0.12, 0.15, 3.4, 10), 0, 0.55, -3.3, Math.PI / 2, 0, 0), pal.trim);                // the gun
  T2.add(xf(cyl(0.17, 0.17, 0.5, 10), 0, 0.55, -4.85, Math.PI / 2, 0, 0), 0x2f3523);               // the muzzle brake
  T2.add(xf(cyl(0.32, 0.36, 0.3, 12), 0.5, 0.96, 0.4), pal.body);                                    // the cupola
  T2.add(xf(cyl(0.3, 0.3, 0.06, 12), 0.5, 1.13, 0.4), 0x2f3523);
  T2.add(xf(cyl(0.012, 0.012, 2.2, 4), -0.8, 1.9, 1.1), 0x1a1b15);                                    // the aerial
  T2.add(xf(box(2.5, 0.42, 0.6), 0, 0.42, 1.55), pal.trim);                                          // the bustle
  for (const s of [-1, 1]) T2.add(xf(box(0.2, 0.2, 0.5), s * 1.2, 0.52, -0.9), 0x2f3523);           // smoke launchers
  headGlow(B, I.head, -3.0, true);
  tailGlow(B, I.tail, 3.32);
  return B;
}

// an Acorn Transit bus: long, boxy, a band of windows, the route sign, an ad down the side
function buildBus(pal){
  const B = newB(), I = B.info, W = 2.5, ay = 0.5, ar = 0.6;
  I.wheels = [[-1.1, 0.52, -3.4], [1.1, 0.52, -3.4], [-1.1, 0.52, 2.9], [1.1, 0.52, 2.9]];
  I.wheelScale = 1.4; I.wheelWide = 1.3; I.dims = [5.62, 1.28]; I.width = W;
  I.seats = [[-0.72, 0.62, -4.62], [0.62, 0.62, -3.7]]; I.exitW = 3.0; I.reach = 6.6; I.exhaust = [0.8, 0.4, 5.6];
  const top = [[-5.52, 0.36], [-5.6, 0.6], [-5.56, 2.86], [-5.34, 3.08], [5.3, 3.08], [5.52, 2.92], [5.56, 0.6], [5.48, 0.36]];
  B.paint.add(profile(hullPts(top, [-3.4, 2.9], ar, ay, 0.34), W, 0.08, 2), pal.body);
  for (const z of [-3.4, 2.9]) archTrim(B, z, ay, ar, W, 0x2a2c30);
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 0.016);
    // the window band with dark posts, the green stripe, the ad (left side)
    B.glass.add(xf(box(0.03, 1.0, s > 0 ? 8.2 : 9.6), x, 2.12, s > 0 ? 1.0 : 0.3), 0x2b3d52);
    for (let z = -4.4; z <= 5.0; z += 1.3) if (!(s > 0 && z < -3.0)) B.matte.add(xf(box(0.04, 1.02, 0.1), x + s * 0.01, 2.12, z), 0x1c1e22);
    B.paint.add(xf(box(0.03, 0.3, 10.6), x, 1.42, 0), pal.trim);
    B.paint.add(xf(box(0.03, 0.12, 10.6), x, 2.75, 0), pal.trim);
  }
  B.paint.add(xf(quad(3.6, 0.9), -(W / 2 + 0.03), 0.9, -0.2, 0, -Math.PI / 2, 0), 0xffffff, [0, 1 - 192 / ATL, 1, 1 - 128 / ATL]);
  // the door (front right), front and rear glass, the route sign, a roof unit
  B.glass.add(xf(box(0.03, 2.1, 1.0), W / 2 + 0.014, 1.5, -4.35), 0x22303e);
  B.matte.add(xf(box(0.02, 2.1, 0.03), W / 2 + 0.034, 1.5, -4.35), 0x1c1e22);
  B.glass.add(xf(box(2.3, 1.36, 0.04), 0, 2.0, -5.7), 0x2b3d52);
  B.glass.add(xf(box(2.0, 0.8, 0.04), 0, 2.3, 5.6), 0x2b3d52);
  B.matte.add(xf(box(1.9, 0.34, 0.04), 0, 2.86, -5.71), 0x121418);
  B.paint.add(xf(quad(1.8, 0.3), 0, 2.86, -5.735, 0, Math.PI, 0), 0xffffff, uvRect(R_B));
  B.matte.add(xf(sbox(1.6, 0.3, 2.4, 0.08), 0, 3.24, 1.2), 0xd8d8d4);
  B.paint.add(xf(quad(0.6, 0.6), 0, 1.3, 5.59), 0xffffff, [0, 0, 0.5, 0.25]);
  // the rear engine grille
  for (let i = 0; i < 4; i++) B.matte.add(xf(box(1.6, 0.04, 0.03), 0, 0.75 + i * 0.1, 5.585), 0x2a2c30);
  tag('bumperF', () => B.matte.add(xf(sbox(2.5, 0.3, 0.2, 0.06), 0, 0.45, -5.66), 0x3a3c40));
  tag('bumperR', () => B.matte.add(xf(sbox(2.5, 0.3, 0.2, 0.06), 0, 0.45, 5.58), 0x3a3c40));
  I.head = [[-0.9, 0.8], [0.9, 0.8]];
  for (const h of I.head) tag('head' + sideOf(h[0]), () => { B.head.add(xf(sbox(0.42, 0.2, 0.06, 0.03), h[0], h[1], -5.69)); B.matte.add(xf(sbox(0.48, 0.26, 0.04, 0.02), h[0], h[1], -5.665), 0x2a2c30); });
  I.tail = [[-1.0, 0.9], [1.0, 0.9]];
  for (const t of I.tail) tag('tail' + sideOf(t[0]), () => { B.tail.add(xf(sbox(0.2, 0.4, 0.05, 0.02), t[0], t[1], 5.6)); B.rev.add(xf(sbox(0.12, 0.12, 0.04, 0.02), t[0], t[1] - 0.32, 5.6)); });
  for (const s of [-1, 1]) tag(s < 0 ? 'mirrorL' : 'mirrorR', () => {
    B.matte.add(xf(box(0.04, 0.04, 0.5), s * 1.3, 2.7, -5.7), 0x2a2c30);
    B.matte.add(xf(sbox(0.12, 0.44, 0.22, 0.03), s * 1.36, 2.42, -5.94), 0x2a2c30);
  });
  plates(B, -5.78, 0.45, 5.7, 0.45);
  headGlow(B, I.head, -5.72, true);
  tailGlow(B, I.tail, 5.66);
  return B;
}

// ---------------------------------------------------------------- the bikes
// Wheels stand in the body (they lean with it); entries 1 and 3 of info.wheels are dummies (the core
// turns four wheels). The fork and handlebars are the 'steer' mesh, turned about the raked head.
function bikeFork(B, head, axle, bar, o){
  const dz = axle[1] - head[2], dy = axle[0] - head[1], L = Math.hypot(dz, dy);
  B.info.steer = { x: 0, y: head[1], z: head[2], tilt: Math.asin(-dz / L), bike: true };
  for (const s of [-1, 1]) B.steer.add(xf(cyl(0.032, 0.032, L, 6), s * (o.fw || 0.11), -L / 2, 0), o.fork || 0xc8ccd2);
  B.steer.add(xf(box((o.fw || 0.11) * 2 + 0.08, 0.06, 0.08), 0, -0.02, 0), 0x2a2c30);
  // the handlebar, grips, little mirrors
  const bw = bar.w || 0.62, by = bar.y || 0.08;
  if (bar.ape) for (const s of [-1, 1]) B.steer.add(xf(cyl(0.02, 0.02, 0.4, 6), s * 0.22, 0.22, 0.04, 0, 0, s * 0.12), 0xd8dade);
  B.steer.add(xf(cyl(0.02, 0.02, bw, 6), 0, by, bar.z || 0.04, 0, 0, Math.PI / 2), 0xd8dade);
  for (const s of [-1, 1]) {
    B.steer.add(xf(cyl(0.03, 0.03, 0.12, 6), s * (bw / 2 - 0.04), by, bar.z || 0.04, 0, 0, Math.PI / 2), 0x1c1e22);
    if (!o.noMirror) { B.steer.add(xf(cyl(0.008, 0.008, 0.2, 4), s * (bw / 2 - 0.12), by + 0.1, (bar.z || 0.04) + 0.02, 0, 0, s * 0.3), 0x2a2c30); B.steer.add(xf(sbox(0.1, 0.06, 0.02, 0.01), s * (bw / 2 - 0.08), by + 0.2, (bar.z || 0.04) + 0.02), 0x2a2c30); }
  }
  // a front fender over the wheel
  if (o.fender) B.steer.add(xf(sbox(0.16, 0.04, 0.46, 0.02), 0, -L + (o.wr || 0.33) + 0.08, -0.02), o.fender);
}
function buildBike(pal, variant){
  const B = newB(), I = B.info;
  I.bike = true; I.glassClear = true; I.width = 0.7;
  const pb = variant === 'pbike';
  if (variant === 'scooter') {
    const r = 0.25, fz = -0.62, rz = 0.56;
    I.wheels = [[0, r, fz], [0, r, fz], [0, r, rz], [0, r, rz]]; I.wheelScale = 0.66; I.wheelWide = 0.62;
    I.dims = [0.98, 0.38]; I.seats = [[0, 0.5, 0.18], [0, 0.56, 0.5]]; I.exhaust = [0.16, 0.22, 0.8];
    // a rounded cowl over the engine, the floorboard, the leg shield, a cream seat
    tag('cowl', () => B.paint.add(xf(sbox(0.46, 0.4, 0.72, 0.17), 0, 0.5, 0.42), pal.body));
    B.matte.add(xf(box(0.3, 0.06, 0.62), 0, 0.27, -0.12), 0x2a2c30);
    B.paint.add(xf(sbox(0.36, 0.12, 0.66, 0.04), 0, 0.22, -0.12), pal.body);
    B.paint.add(xf(sbox(0.52, 0.72, 0.1, 0.05), 0, 0.62, -0.48, -0.22, 0, 0), pal.body);
    B.matte.add(xf(sbox(0.34, 0.1, 0.56, 0.05), 0, 0.76, 0.36), 0x8a5a36);
    B.chrome.add(xf(box(0.3, 0.03, 0.3), 0, 0.74, 0.8), 0xc8ccd2);
    B.paint.add(xf(sbox(0.2, 0.08, 0.32, 0.03), 0, 0.42, 0.62), pal.trim);
    for (const s of [-1, 1]) B.paint.add(xf(quad(0.5, 0.13), s * 0.235, 0.5, 0.42, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    I.head = [[0, 0.96]]; tag('headL', () => B.head.add(xf(cyl(0.07, 0.08, 0.06, 10), 0, 0.96, -0.62, Math.PI / 2, 0, 0)));
    I.tail = [[0, 0.62]]; tag('tailL', () => B.tail.add(xf(sbox(0.14, 0.06, 0.04, 0.02), 0, 0.62, 0.79)));
    plates(B, null, 0, 0.82, 0.5, 0.24);
    bikeFork(B, [0, 0.98, -0.56], [r, fz], { w: 0.6, y: 0.06 }, { fw: 0.06, fork: 0x8a8e96, fender: pal.body, wr: r });
    B.steer.add(xf(sbox(0.26, 0.14, 0.16, 0.05), 0, 0.06, -0.02), pal.body);
    headGlow(B, [[0, 0.96]], -0.66, false);
    tailGlow(B, [[0, 0.62]], 0.81);
    return B;
  }
  if (variant === 'chopper') {
    const rf = 0.33, rr = 0.36, fz = -1.02, rz = 0.68;
    I.wheels = [[0, rf, fz], [0, rf, fz], [0, rr, rz], [0, rr, rz]]; I.wheelScale = 0.9; I.wheelWide = 0.75; I.rearScale = 0.97; I.rearWide = 1.05;
    I.dims = [1.3, 0.45]; I.seats = [[0, 0.38, 0.18], [0, 0.5, 0.52]]; I.exhaust = [0.22, 0.32, 0.95];
    // frame, a teardrop tank, a V-twin, a low leather seat, a sissy bar, a fat fender
    for (const [a, b] of [[[-0.62, 1.06], [-0.22, 0.32]], [[-0.62, 1.02], [0.3, 0.72]], [[0.3, 0.72], [rz, rr]], [[-0.22, 0.32], [rz, rr]]]) B.chrome.add(beam(0, a[0], a[1], b[0], b[1], 0.06, 0.06), 0xc8ccd2);
    tag('tank', () => B.paint.add(xf(new T.SphereGeometry(0.2, 10, 8), 0, 1.0, -0.26, 0.15, 0, 0, 0.8, 0.62, 1.5), pal.body));
    B.paint.add(xf(box(0.04, 0.03, 0.44), 0, 1.13, -0.26, 0.15, 0, 0), pal.trim);
    for (const a of [-0.45, 0.45]) B.chrome.add(xf(cyl(0.09, 0.1, 0.36, 10), 0, 0.56, -0.06 + a * 0.18, a, 0, 0), 0xc8ccd2);
    B.matte.add(xf(sbox(0.3, 0.26, 0.36, 0.06), 0, 0.42, 0.06), 0x2a2c30);
    B.matte.add(xf(sbox(0.36, 0.1, 0.5, 0.05), 0, 0.68, 0.22, -0.05, 0, 0), 0x5a3a22);
    B.matte.add(xf(sbox(0.3, 0.08, 0.3, 0.04), 0, 0.8, 0.54), 0x5a3a22);
    for (const s of [-1, 1]) B.chrome.add(beam(s * 0.14, 0.62, 0.78, 0.7, 1.3, 0.03, 0.03), 0xd8dade);
    B.chrome.add(xf(box(0.3, 0.03, 0.03), 0, 1.3, 0.7), 0xd8dade);
    tag('fender', () => B.paint.add(xf(new T.CylinderGeometry(rr + 0.08, rr + 0.08, 0.28, 12, 1, true, -0.3, 2.2), 0, rr, rz, 0, 0, Math.PI / 2), pal.body));
    for (const k of [0, 1]) B.chrome.add(beam(0.2, -0.1 + k * 0.08, 0.36 + k * 0.06, 1.0, 0.3 + k * 0.08, 0.07, 0.07), 0xd8dade);
    for (const s of [-1, 1]) B.paint.add(xf(quad(0.34, 0.085), s * 0.13, 1.0, -0.26, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    I.head = [[0, 1.0]]; tag('headL', () => { B.head.add(xf(cyl(0.1, 0.1, 0.08, 12), 0, 1.0, -0.84, Math.PI / 2, 0, 0)); B.chrome.add(xf(new T.TorusGeometry(0.1, 0.02, 4, 12), 0, 1.0, -0.88), 0xd8dade); });
    I.tail = [[0, 0.78]]; tag('tailL', () => B.tail.add(xf(sbox(0.12, 0.06, 0.05, 0.02), 0, 0.78, 1.06)));
    plates(B, null, 0, 1.08, 0.62, 0.26);
    bikeFork(B, [0, 1.06, -0.64], [rf, fz], { w: 0.7, y: 0.42, ape: true, z: 0.06 }, { fw: 0.1, fork: 0xd8dade, wr: rf });
    headGlow(B, [[0, 1.0]], -0.9, false);
    tailGlow(B, [[0, 0.78]], 1.08);
    return B;
  }
  // the sport bike (and the police one, a tourer with panniers and lights)
  const r = 0.33, fz = -0.72, rz = 0.7;
  I.wheels = [[0, r, fz], [0, r, fz], [0, r, rz], [0, r, rz]]; I.wheelScale = 0.88; I.wheelWide = 0.62;
  I.dims = [1.12, 0.42]; I.seats = [[0, 0.56, 0.14], [0, 0.66, 0.5]]; I.exhaust = [0.2, 0.62, 0.86];
  for (const s of [-1, 1]) {
    B.matte.add(beam(s * 0.13, -0.5, 0.96, 0.22, 0.56, 0.05, 0.08), 0x3a3d44);
    B.matte.add(beam(s * 0.13, 0.22, 0.52, rz, r, 0.04, 0.07), 0x3a3d44);
  }
  B.matte.add(xf(sbox(0.32, 0.34, 0.5, 0.05), 0, 0.48, -0.06), 0x3a3d44);
  B.chrome.add(xf(cyl(0.08, 0.08, 0.3, 10), 0, 0.44, -0.28, 0, 0, Math.PI / 2), 0xa8acb4);
  tag('tank', () => B.paint.add(xf(sbox(0.42, 0.24, 0.52, 0.1), 0, 0.98, -0.2, 0.12, 0, 0), pal.body));
  tag('fairing', () => {
    B.paint.add(xf(sbox(0.46, 0.44, 0.42, 0.13), 0, 0.84, -0.62, -0.35, 0, 0), pal.body);
    for (const s of [-1, 1]) B.paint.add(xf(sbox(0.06, 0.3, 0.6, 0.03), s * 0.2, 0.62, -0.32), pb ? pal.trim : pal.body);
    for (const s of [-1, 1]) B.paint.add(xf(quad(0.48, 0.12), s * 0.235, 0.64, -0.3, 0, s * Math.PI / 2, 0), 0xffffff, uvRect(R_B));
    B.glass.add(beam(0, -0.82, 1.04, -0.62, pb ? 1.34 : 1.22, 0.36, 0.02), 0xbcd8ea);
  });
  B.matte.add(xf(sbox(0.3, 0.08, 0.48, 0.03), 0, 0.88, 0.2, -0.08, 0, 0), 0x1c1e22);
  B.paint.add(xf(sbox(0.3, 0.16, 0.42, 0.06), 0, 0.98, 0.56, -0.25, 0, 0), pb ? pal.trim : pal.body);
  B.paint.add(xf(box(0.08, 0.012, 0.5), 0, 1.115, -0.2, 0.12, 0, 0), pal.trim);
  B.chrome.add(xf(cyl(0.06, 0.07, 0.46, 10), 0.2, 0.56, 0.6, Math.PI / 2 - 0.35, 0, 0), 0xb8bcc4);
  for (const s of [-1, 1]) { B.matte.add(xf(box(0.1, 0.03, 0.05), s * 0.22, 0.42, 0.02), 0x1c1e22); B.matte.add(xf(box(0.08, 0.03, 0.05), s * 0.2, 0.56, 0.42), 0x1c1e22); }
  if (pb) {
    for (const s of [-1, 1]) tag(s < 0 ? 'panL' : 'panR', () => B.paint.add(xf(sbox(0.2, 0.32, 0.44, 0.05), s * 0.3, 0.66, 0.5), pal.body));
    B.matte.add(xf(box(0.04, 0.5, 0.04), 0, 1.25, 0.74), 0x1c1e22);
    B.red.add(xf(sbox(0.16, 0.1, 0.08, 0.03), -0.1, 1.5, 0.74)); B.blue.add(xf(sbox(0.16, 0.1, 0.08, 0.03), 0.1, 1.5, 0.74));
    B.red.add(xf(sbox(0.06, 0.05, 0.04, 0.01), -0.12, 0.78, -0.86)); B.blue.add(xf(sbox(0.06, 0.05, 0.04, 0.01), 0.12, 0.78, -0.86));
  }
  I.head = [[0, 0.84]]; tag('headL', () => B.head.add(xf(sbox(0.22, 0.1, 0.06, 0.03), 0, 0.84, -0.84, -0.35, 0, 0)));
  I.tail = [[0, 1.02]]; tag('tailL', () => B.tail.add(xf(sbox(0.16, 0.06, 0.04, 0.02), 0, 1.02, 0.78)));
  plates(B, null, 0, 0.84, 0.74, 0.24);
  bikeFork(B, [0, 0.98, -0.52], [r, fz], { w: 0.56, y: 0.04, z: 0.1 }, { fw: 0.1, fork: 0xc8a040, fender: pb ? pal.trim : pal.body, wr: r });
  headGlow(B, [[0, 0.84]], -0.88, false);
  tailGlow(B, [[0, 1.02]], 0.8);
  return B;
}

const LAYERS = ['paint', 'matte', 'chrome', 'glass', 'head', 'tail', 'rev', 'glow', 'red', 'blue', 'steer', 'sign'];
function template(variant, pi){
  const key = variant + ':' + pi;
  if (TPL.has(key)) return TPL.get(key);
  const pal = PAL[variant][pi];
  let B;
  if (variant === 'getaway') B = buildGetaway(pal);
  else if (variant === 'police' || variant === 'inter') B = buildSedan(pal, 'police');
  else if (variant === 'sedan' || variant === 'taxi') B = buildSedan(pal, variant);
  else if (variant === 'hatch') B = buildHatch(pal);
  else if (variant === 'van' || variant === 'icecream' || variant === 'ambulance') B = buildVan(pal, variant);
  else if (variant === 'tow') B = buildTow(pal);
  else if (variant === 'swat') B = buildSwat(pal);
  else if (variant === 'suv') B = buildSuv(pal);
  else if (variant === 'jeep') B = buildJeep(pal);
  else if (variant === 'tank') B = buildTank(pal);
  else if (variant === 'sports') B = buildSports(pal);
  else if (variant === 'racer') B = buildRacer(pal);
  else if (variant === 'truck') B = buildTruck(pal);
  else if (variant === 'bus') B = buildBus(pal);
  else if (isBikeV(variant)) B = buildBike(pal, variant);
  else B = buildPickup(pal);
  const tpl = { info: B.info, geo: {}, parts: {} };
  const names = new Set();
  for (const k of LAYERS) { tpl.geo[k] = mergeLayer(B[k]); if (tpl.geo[k]) for (const n in tpl.geo[k].userData.parts) names.add(n); }
  // every detachable part also on its own (centred on itself), to fly off as debris
  const bb = new T.Box3();
  for (const n of names) {
    const P = { geo: {}, center: new T.Vector3(), size: new T.Vector3(), light: /^(head|tail)/.test(n) };
    bb.makeEmpty();
    for (const k of LAYERS) {
      if (k === 'glow' || !tpl.geo[k] || !tpl.geo[k].userData.parts[n]) continue;
      const g = mergeLayer(B[k], n); if (!g) continue;
      P.geo[k] = g; g.computeBoundingBox(); bb.union(g.boundingBox);
    }
    if (bb.isEmpty()) continue;
    bb.getCenter(P.center); bb.getSize(P.size);
    for (const k in P.geo) { P.geo[k].translate(-P.center.x, -P.center.y, -P.center.z); P.geo[k].computeBoundingSphere(); }
    tpl.parts[n] = P;
  }
  tpl.wheel = wheelGeo(pal.rim, B.info.wheelWhite);
  if (B.turret) tpl.turret = mergeLayer(B.turret);
  TPL.set(key, tpl);
  return tpl;
}
const HP = { inter: 190, swat: 900, suv: 420, jeep: 520, tank: 4200, truck: 420, bus: 620, tow: 420, ambulance: 240, van: 200, pickup: 220, icecream: 220, sports: 150, hatch: 140, sportbike: 90, scooter: 60, chopper: 110, pbike: 120 };
// a hash of a vertex's original position: coincident vertices crumple together (no cracks between faces)
const vhash = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };

// ---------------------------------------------------------------- one car
// kind: 'getaway' | 'police' | 'police:bike' | 'traffic[:variant[:palette]]' | 'bike[:sport|scooter|chopper[:palette]]'
// (any other prefix behaves like traffic). v.model is the full string that rebuilds the same vehicle.
function build(kind, HX){
  initShared(HX);
  const bits = String(kind || 'traffic').split(':'), base = bits[0];
  let variant;
  if (base === 'getaway') variant = 'getaway';
  else if (base === 'police') variant = bits[1] === 'bike' ? 'pbike' : UNITS.has(bits[1]) ? bits[1] : 'police';
  else if (base === 'bike') variant = BIKES[bits[1]] || (isBikeV(bits[1]) ? bits[1] : pickBike());
  else variant = PAL[bits[1]] && !isBikeV(bits[1]) && bits[1] !== 'getaway' && bits[1] !== 'police' ? bits[1] : pickVariant();
  let pi = bits[2] !== undefined ? parseInt(bits[2], 10) : NaN;
  if (!(pi >= 0 && pi < PAL[variant].length)) pi = Math.floor(Math.random() * PAL[variant].length);
  const bikeName = Object.keys(BIKES).find(k => BIKES[k] === variant) || variant;
  const model = base === 'getaway' ? 'getaway' : base === 'police' ? (variant === 'pbike' ? 'police:bike' : variant === 'police' ? 'police' : 'police:' + variant) : base + ':' + (base === 'bike' ? bikeName : variant) + ':' + pi;
  const tpl = template(variant, pi), I = tpl.info, G = tpl.geo, isBike = !!I.bike;
  const group = new T.Group(), body = new T.Group(); group.add(body);
  const plate = variant === 'getaway' ? 'NUT JOB' : variant === 'police' || variant === 'pbike' || variant === 'swat' || variant === 'suv' ? 'PD ' + Math.floor(rnd(10, 99)) : variant === 'racer' ? (() => { const q = PAL.racer[pi]; return q.num + '|' + q.sp + '|#' + q.stripe.toString(16).padStart(6, '0'); })() : randPlate();
  const atlas = makeAtlas(variant, plate);
  const paint = new T.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: variant === 'van' || variant === 'truck' || variant === 'bus' ? 0.5 : 0.32, metalness: 0.12, flatShading: true, envMap: S.env, envMapIntensity: 0.55 });
  const tail = new T.MeshStandardMaterial({ color: new T.Color(0x8a1410).convertSRGBToLinear(), emissive: new T.Color(0xff2a18).convertSRGBToLinear(), emissiveIntensity: 0.35, roughness: 0.3, flatShading: true });
  const rev = new T.MeshStandardMaterial({ color: new T.Color(0xd8dadc).convertSRGBToLinear(), emissive: new T.Color(0xffffff), emissiveIntensity: 0, roughness: 0.3, flatShading: true });
  const meshes = {};
  const add = (k, mat, shadow) => { const geo = G[k]; if (!geo) return null; const m = new T.Mesh(geo, mat); m.castShadow = !!shadow; m.receiveShadow = true; body.add(m); meshes[k] = m; return m; };
  add('paint', paint, true);
  add('matte', S.matte, true);
  add('chrome', S.chrome, true);
  add('glass', I.glassClear ? S.glassClear : S.glass, !I.glassClear);
  add('head', S.head, false);
  add('tail', tail, false);
  add('rev', rev, false);
  add('sign', S.sign, false);
  const glowM = add('glow', S.glow, false); if (glowM) { glowM.receiveShadow = false; glowM.renderOrder = 2; glowM.visible = false; }
  // turn signals: an amber lamp at each corner (left pair and right pair blink apart); c.blink -1 / +1, c.hazard both
  let blinkL = null, blinkR = null;
  if (!isBike && G.paint) {
    if (!G.paint.boundingBox) G.paint.computeBoundingBox();
    const bb = G.paint.boundingBox, xw = Math.max(0.5, Math.min(bb.max.x, -bb.min.x) - 0.1);
    const hy = I.head && I.head.length ? I.head[0][1] : 0.7, ty = I.tail && I.tail.length ? I.tail[0][1] : 0.8;
    const amber = () => new T.MeshStandardMaterial({ color: new T.Color(0x7a4a10).convertSRGBToLinear(), emissive: new T.Color(0xffa020).convertSRGBToLinear(), emissiveIntensity: 0, roughness: 0.3, flatShading: true });
    blinkL = amber(); blinkR = amber();
    const lamp = new T.BoxGeometry(0.16, 0.09, 0.05);
    for (const [sx, mat] of [[-1, blinkL], [1, blinkR]]) for (const [y, z] of [[hy, bb.min.z + 0.01], [ty, bb.max.z - 0.01]]) { const m = new T.Mesh(lamp, mat); m.position.set(sx * xw, y, z); body.add(m); }
  }
  let red = null, blue = null;
  if (variant === 'police' || variant === 'pbike' || variant === 'ambulance' || variant === 'tow' || variant === 'swat' || variant === 'suv') {
    const amb = variant === 'tow';      // (the tow truck's bar is amber both sides)
    red = new T.MeshStandardMaterial({ color: new T.Color(amb ? 0xffb02a : 0xff2a2a).convertSRGBToLinear(), emissive: new T.Color(amb ? 0xff9a10 : 0xff1010).convertSRGBToLinear(), emissiveIntensity: 0.1, roughness: 0.3, flatShading: true });
    blue = new T.MeshStandardMaterial({ color: new T.Color(amb ? 0xffb02a : 0x2a5aff).convertSRGBToLinear(), emissive: new T.Color(amb ? 0xff9a10 : 0x1040ff).convertSRGBToLinear(), emissiveIntensity: 0.1, roughness: 0.3, flatShading: true });
    add('red', red, false); add('blue', blue, false);
  }
  let steerM = null;
  if (G.steer && I.steer) {
    steerM = add('steer', S.matte, isBike);
    steerM.position.set(I.steer.x, I.steer.y, I.steer.z);
    steerM.rotation.set(I.steer.tilt, 0, 0);
  }
  // wheels: pivots on the group (so the body can lean on its springs; a bike's lean with it), the tyre mesh is children[0]
  const wheels = [];
  I.wheels.forEach((w, i) => {
    const piv = new T.Group(); piv.position.set(w[0], w[1], w[2]); (isBike ? body : group).add(piv);
    if (isBike && (i === 1 || i === 3)) { piv.add(new T.Object3D()); wheels.push(piv); return; }
    const m = new T.Mesh(tpl.wheel, S.wheel); m.castShadow = isBike; m.receiveShadow = true;
    const rear = i >= 2, sc = (rear && I.rearScale) || I.wheelScale || 1, wd = (rear && I.rearWide) || I.wheelWide || 1;
    m.scale.set((w[0] < 0 ? -1 : 1) * wd, sc, sc);
    piv.add(m); wheels.push(piv);
  });

  // ---- damage: crumple near a hit, parts that come off, smashed lamps
  // (the merged geometry is shared between cars of a template: a car gets its own positions the first time it's hurt)
  let own = null;
  const dead = [], gone = {};
  function ownGeo(){
    if (own) return;
    own = {};
    for (const k in meshes) {
      if (k === 'steer') continue;
      const m = meshes[k], g0 = m.geometry, g = new T.BufferGeometry();
      for (const a in g0.attributes) g.setAttribute(a, a === 'position' ? g0.attributes.position.clone() : g0.attributes[a]);
      g.boundingSphere = g0.boundingSphere; g.boundingBox = g0.boundingBox; g.userData = g0.userData;
      m.geometry = g; own[k] = g;
    }
  }
  function collapse(k, s, n){
    const g = own[k]; if (!g) return;
    const P = g.attributes.position.array, x = P[s * 3], y = P[s * 3 + 1], z = P[s * 3 + 2];
    for (let i = s; i < s + n; i++) { P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; }
    g.attributes.position.needsUpdate = true;
  }
  function killPart(name){
    if (gone[name]) return false;
    ownGeo(); gone[name] = true;
    for (const k in own) { const r = own[k].userData.parts && own[k].userData.parts[name]; if (r) for (const [s, n] of r) { dead.push([k, s, n]); collapse(k, s, n); } }
    return true;
  }
  // push the body in around a local point (lx, ly, lz), along the local direction (nx, ny, nz), by up to amt metres
  function dent(lx, ly, lz, nx, ny, nz, amt){
    if (!(amt > 0.004)) return;
    ownGeo();
    amt = Math.min(amt, 0.4);
    const R = 0.75 + amt * 2.2, R2 = R * R, MAXD = 0.42;
    for (const k of ['paint', 'matte', 'chrome', 'glass', 'head', 'tail', 'rev', 'sign']) {
      const g = own[k]; if (!g) continue;
      const P = g.attributes.position.array, O = G[k].attributes.position.array;
      let touched = false;
      for (let i = 0; i < P.length; i += 3) {
        const dx = P[i] - lx, dy = (P[i + 1] - ly) * 0.8, dz = P[i + 2] - lz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= R2) continue;
        let f = 1 - Math.sqrt(d2) / R; f *= f;
        const h = vhash(O[i], O[i + 1], O[i + 2]), j = 0.55 + h * 0.9, push = amt * f * j;
        let x = P[i] + nx * push, y = P[i + 1] + ny * push - push * 0.18 * h, z = P[i + 2] + nz * push;
        // never more than MAXD from where it was built
        const ex = x - O[i], ey = y - O[i + 1], ez = z - O[i + 2], el = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (el > MAXD) { const q = MAXD / el; x = O[i] + ex * q; y = O[i + 1] + ey * q; z = O[i + 2] + ez * q; }
        P[i] = x; P[i + 1] = y; P[i + 2] = z; touched = true;
      }
      if (touched) g.attributes.position.needsUpdate = true;
    }
    for (const [k, s, n] of dead) collapse(k, s, n);
    st.dmg = Math.min(1, st.dmg + amt * 0.6);
  }
  // a part comes off: it disappears from the body and comes back as its own object, where it was (world space)
  const dq = new T.Quaternion(), dsc = new T.Vector3();
  function detach(name){
    const P = tpl.parts[name];
    if (!P || P.light || !killPart(name)) return null;
    const obj = new T.Group();
    for (const k in P.geo) { const m = new T.Mesh(P.geo[k], meshes[k] ? meshes[k].material : S.matte); m.castShadow = true; obj.add(m); }
    body.updateMatrixWorld(true);
    obj.position.copy(P.center).applyMatrix4(body.matrixWorld);
    body.matrixWorld.decompose(tp, dq, dsc); obj.quaternion.copy(dq);
    return { obj, size: P.size.clone(), name };
  }
  // a lamp breaks: it goes dark (glass bits are the caller's)
  function smash(name){ const P = tpl.parts[name]; if (!P || !P.light) return false; return killPart(name); }
  // a wheel pops off (a wreck): returns a copy of the tyre where it was
  function wheelOff(i){
    const piv = wheels[i]; if (!piv || !piv.children[0] || !piv.children[0].isMesh || !piv.children[0].visible) return null;
    const src = piv.children[0], m = new T.Mesh(src.geometry, src.material); m.scale.copy(src.scale); m.castShadow = true;
    piv.updateMatrixWorld(true); piv.matrixWorld.decompose(tp, dq, dsc);
    const obj = new T.Group(); obj.add(m); obj.position.copy(tp); obj.quaternion.copy(dq);
    src.visible = false;
    return { obj, size: new T.Vector3(0.3, 0.75, 0.75).multiply(src.scale), name: 'wheel' };
  }

  // ---- the car's springs, lights and effects
  const st = { sp: 0, h: null, acc: 0, lat: 0, roll: 0, rollV: 0, pitch: 0, pitchV: 0, bob: 0, bobV: 0, phase: Math.random() * 10, exT: Math.random(), smT: 0, duT: 0, brake: 0, dmg: 0, sagS: Math.random() < 0.5 ? -1 : 1, lean: 0, wheelie: 0 };
  const tp = new T.Vector3(), tvv = new T.Vector3();
  const nearView = (x, z, r) => { const vs = HX.views; if (!vs || !vs.length) return true; for (let i = 0; i < vs.length; i++) { const p = vs[i].p && vs[i].p.pos; if (p && Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) return true; } return false; };
  const toWorld = (c, lx, ly, lz, out) => { const cs = Math.cos(c.h), sn = Math.sin(c.h); return out.set(c.pos.x + lx * cs + lz * sn, ly, c.pos.z - lx * sn + lz * cs); };
  const rw = I.wheels[2], rearY = rw[1], rearZ = rw[2];
  const heavy = variant === 'truck' || variant === 'bus';

  function update(c, dt){
    if (!dt || dt <= 0) return;
    const night = HX.night || 0;
    if (c.wreck) {
      if (glowM) glowM.visible = false;
      tail.emissiveIntensity = 0; rev.emissiveIntensity = 0;
      if (isBike) { body.rotation.set(0, 0, 1.32); body.position.set(0, 0.12, 0); }
      else { body.rotation.set(0.02 * st.sagS, 0, -0.05 * st.sagS); body.position.set(0, -0.08, 0); }
      return;
    }
    if (st.h === null) { st.h = c.h; st.sp = c.speed; }
    let dh = c.h - st.h; dh = ((dh + Math.PI) % TAU + TAU) % TAU - Math.PI;
    const yawRate = dh / dt, a = (c.speed - st.sp) / dt;
    st.h = c.h; st.sp = c.speed;
    const k = 1 - Math.exp(-dt * 10);
    st.acc += (clamp(a, -40, 40) - st.acc) * k;
    st.lat += (clamp(c.speed * yawRate, -40, 40) - st.lat) * k;
    const spd = Math.abs(c.speed);
    st.phase += dt * (3 + spd * 0.5);
    if (isBike) {
      // lean into the turn; stand on the kickstand when nobody's on it; fall over after a crash; wheelies at launch
      const parked = c.seats && c.seats[0] === null && spd < 0.5;
      const leanT = c.fallen ? 1.3 : parked ? 0.16 : clamp(Math.atan(st.lat / 9.8), -0.8, 0.8);
      st.lean += (leanT - st.lean) * (1 - Math.exp(-dt * (c.fallen ? 4 : 7)));
      const wT = !parked && !c.fallen && (c.thrIn || 0) > 0.6 && spd < 16 && st.acc > 5 && variant !== 'scooter' ? clamp((st.acc - 5) * 0.06, 0, 0.42) * (1 - spd / 16) : 0;
      st.wheelie += (wT - st.wheelie) * (1 - Math.exp(-dt * (wT > st.wheelie ? 5 : 3)));
      const th = st.wheelie, cs = Math.cos(th), sn = Math.sin(th);
      body.rotation.set(th, 0, st.lean);
      body.position.set(0, rearY - (rearY * cs - rearZ * sn) + (c.sinkY ? -c.sinkY : 0), rearZ - (rearY * sn + rearZ * cs));
      if (steerM) steerM.rotation.set(I.steer.tilt, -c.steer * 0.5, 0);
    } else {
      // springs: roll out of the turn, pitch under acceleration and braking, a little road bob; a beaten car sags
      const soft = heavy ? 1.5 : 1;
      const rollT = clamp(-st.lat * 0.0035 * soft, -0.075 * soft, 0.075 * soft) + st.dmg * 0.035 * st.sagS, pitchT = clamp(st.acc * 0.0028, -0.06, 0.045) + st.dmg * 0.015;
      st.rollV += ((rollT - st.roll) * 90 - st.rollV * 11) * dt; st.roll += st.rollV * dt;
      st.pitchV += ((pitchT - st.pitch) * 80 - st.pitchV * 10) * dt; st.pitch += st.pitchV * dt;
      const bobT = Math.sin(st.phase) * 0.006 * Math.min(1, spd / 8) + Math.sin(st.phase * 2.7) * 0.004 * Math.min(1, spd / 15);
      st.bobV += ((bobT - st.bob) * 120 - st.bobV * 12) * dt; st.bob += st.bobV * dt;
      body.rotation.set(st.pitch, 0, st.roll);
      body.position.y = st.bob + Math.abs(st.roll) * 0.4 + (c.sinkY ? -c.sinkY : 0);
      if (steerM) steerM.rotation.z = -c.steer * 1.7;
    }

    // lights
    const braking = c.speed > 0.6 && st.acc < -4;
    st.brake += ((braking ? 1 : 0) - st.brake) * (1 - Math.exp(-dt * 18));
    tail.emissiveIntensity = 0.35 + night * 0.9 + st.brake * 2.6;
    rev.emissiveIntensity = c.speed < -0.3 ? 1.8 : 0;
    if (glowM) glowM.visible = night > 0.04;
    if (blinkL) { const on = Math.floor((HX.time || 0) * 2.6 + c.id * 0.37) % 2 === 0, b = c.blink || 0; blinkL.emissiveIntensity = on && (b < 0 || c.hazard) ? 2.4 + night : 0; blinkR.emissiveIntensity = on && (b > 0 || c.hazard) ? 2.4 + night : 0; }

    // effects (only near a camera, to save particles)
    if (!HX.emit || c.sinkY || !nearView(c.pos.x, c.pos.z, 70)) return;
    const ex = I.exhaust;
    st.exT -= dt;
    if (st.exT <= 0) {
      const thr = st.acc > 2 ? 1 : 0;
      st.exT = thr ? rnd(0.07, 0.12) : rnd(0.35, 0.6) * (variant === 'getaway' || variant === 'police' ? 1 : 1.8);
      toWorld(c, ex[0], ex[1], ex[2], tp);
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      tvv.set(-fx * (1 + rnd(0, 1)) + rnd(-0.3, 0.3), rnd(0.4, 0.9) + (heavy ? 1 : 0), -fz * (1 + rnd(0, 1)) + rnd(-0.3, 0.3));
      HX.emit(tp, tvv, heavy && thr ? 0x6a6660 : thr ? 0x9a968f : 0xc4c0b8, rnd(0.07, 0.12) * (thr ? 1.4 : 1) * (heavy ? 1.6 : 1), rnd(0.5, 0.9), 1.2, 2.2);
    }
    // tyre smoke when sliding or braking hard (vehicles.js says how much the tyres slip: c.skid), a little dust when fast
    const skid = c.skid !== undefined ? c.skid : (Math.abs(st.lat) > 15 && spd > 7) || (st.acc < -16 && spd > 6) ? 1 : 0;
    if (skid > 0.25) {
      st.smT -= dt;
      if (st.smT <= 0) {
        st.smT = 0.05 / Math.min(1.5, skid);
        for (let i = 2; i < (isBike ? 3 : 4); i++) {
          const w = I.wheels[i];
          toWorld(c, w[0], 0.2, w[2] + 0.2, tp);
          tvv.set(rnd(-0.8, 0.8), rnd(0.6, 1.4), rnd(-0.8, 0.8));
          HX.emit(tp, tvv, pickA([0xe8e4dc, 0xd8d4cc, 0xf2efe8]), rnd(0.22, 0.38), rnd(0.8, 1.3), 0.9, 2.4);
        }
      }
    }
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
  // a turret that turns (the jeep's gun, the tank's): v.turret (a group on the body, yaw in rotation.y), v.muzzle in its space
  let turret = null;
  if (tpl.turret) {
    turret = new T.Group(); turret.position.set(I.turret.pos[0], I.turret.pos[1], I.turret.pos[2]);
    const m = new T.Mesh(tpl.turret, S.matte); m.castShadow = true; m.receiveShadow = true; turret.add(m); body.add(turret);
  }
  group.userData.heistCar = { variant, steer: steerM, glow: glowM };
  const V3 = T.Vector3, v = { group, body, wheels, red, blue, update, model, vtype: variant, bike: isBike, dent, detach, smash, wheelOff,
    parts: Object.keys(tpl.parts).map(n => ({ name: n, c: tpl.parts[n].center, light: tpl.parts[n].light, size: tpl.parts[n].size })), gone };
  if (I.dims) v.dims = { hl: I.dims[0], hw: I.dims[1] };
  if (I.seats) v.seats = I.seats.map(s => new V3(s[0], s[1], s[2]));
  if (I.exitW) v.exitW = I.exitW;
  if (I.reach) v.reach = I.reach;
  if (isBike) { v.exitW = 1.25; v.reach = 2.6; }
  if (HP[variant]) v.hp = HP[variant];
  if (turret) { v.turret = turret; v.muzzle = new V3(I.turret.muzzle[0], I.turret.muzzle[1], I.turret.muzzle[2]); }
  return v;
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
