// Squirrel Heist: life.js
// A lived-in city: animal pedestrians on the sidewalks (walking, looking around, chatting in pairs,
// sitting on benches, going in and out of doors, fleeing from gunfire and fast cars, glancing at the
// crew), pigeons that flutter off when you run at them, flocks of birds overhead and the odd chirp.
// Everything is cosmetic and local to this page. Cheap by design: every pedestrian is 5 meshes
// (body, head, tail and two legs) built from merged, vertex-coloured parts; all the birds are 2 instanced meshes.
(function(){
'use strict';
let HX = null, T = null, built = false;
const peds = [], variants = [];
let fallbackLoops = null, roofBoxes = null, frameNo = 0, chirpT = 6, cooT = 3, chatT = 0, spawnT = 0;
let TPL = null, pigeonMesh = null, flyMesh = null, dummy = null, tmpCol = null;
const pigeons = [], flyers = [], flocks = [];
let V1, V2, V3b, CF;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const angLerp = (a, b, t) => a + wrap(b - a) * t;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

// ---------------------------------------------------------------- merged, vertex-coloured models
function makeTemplates(){
  const ni = (g) => g.index ? g.toNonIndexed() : g;
  TPL = {
    sph: ni(new T.SphereGeometry(1, 9, 7)), ico: ni(new T.IcosahedronGeometry(1, 1)), box: ni(new T.BoxGeometry(1, 1, 1)),
    cyl: ni(new T.CylinderGeometry(1, 1, 1, 9)), cone: ni(new T.ConeGeometry(1, 1, 7)), tor: ni(new T.TorusGeometry(1, 0.3, 5, 12))
  };
}
function parts(){
  const list = [], o = new T.Object3D();
  return {
    list,
    add(g, hex, x, y, z, sx, sy, sz, rx, ry, rz){
      o.position.set(x, y, z); o.scale.set(sx, sy === undefined ? sx : sy, sz === undefined ? sx : sz);
      o.rotation.set(rx || 0, ry || 0, rz || 0); o.updateMatrix();
      list.push({ g: TPL[g], c: hex, m: o.matrix.clone() }); return this;
    }
  };
}
function merge(list){
  let n = 0; for (const p of list) n += p.g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const v = new T.Vector3(), nm = new T.Matrix3(), c = new T.Color(); let k = 0;
  for (const p of list) {
    const P = p.g.attributes.position, N = p.g.attributes.normal;
    nm.getNormalMatrix(p.m); c.setHex(p.c).convertSRGBToLinear();
    for (let i = 0; i < P.count; i++, k++) {
      v.fromBufferAttribute(P, i).applyMatrix4(p.m); pos[k * 3] = v.x; pos[k * 3 + 1] = v.y; pos[k * 3 + 2] = v.z;
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor[k * 3] = v.x; nor[k * 3 + 1] = v.y; nor[k * 3 + 2] = v.z;
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setAttribute('normal', new T.BufferAttribute(nor, 3));
  g.setAttribute('color', new T.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

// the townsfolk
const KINDS = {
  rabbit: { fur: [0xd9c7b0, 0x9a8a7a, 0xf2efe8, 0x6b5a4a, 0xc8a888], light: 0xfaf5ec, nose: 0xe88a9a, foot: 0xfaf5ec },
  fox: { fur: [0xd86a28, 0xc85a20, 0xb8642c], light: 0xfaf0e4, nose: 0x1a1410, foot: 0x2a2220 },
  mouse: { fur: [0xa8a4a0, 0x8a7e74, 0xd8cfc4, 0x7a6a5e], light: 0xf0e8e0, nose: 0xe88a9a, foot: 0xe8a8a8 },
  raccoon: { fur: [0x8a8a90, 0x75767c, 0x9a948a], light: 0xe8e6e0, nose: 0x1a1410, foot: 0x2a2a2e, mask: 0x2a2a2e },
  pig: { fur: [0xf2b0b0, 0xe8a0a4, 0xf5c0b8], light: 0xf8d0cc, nose: 0xd88088, foot: 0xc87878 },
  sheep: { fur: [0xf4f2ea, 0xe8e2d6, 0xddd5c5], light: 0xf8f6f0, nose: 0x2a2420, foot: 0x3a3430, face: 0x3a3430 }
};
const ACC = [0xd8342c, 0x2f6fd0, 0xf2b632, 0x3a9a4a, 0x7a2f8a, 0xf08a24, 0x2a2a33, 0xe86aa0, 0x2fa8a0, 0xfafafa];

function buildVariant(kind){
  const K = KINDS[kind], fur = pick(K.fur), light = K.light, dark = 0x1a1410, white = 0xffffff;
  const B = parts(), H = parts(), Tl = parts(), L = parts();
  // body (group space): torso, belly, little arms
  if (kind === 'sheep') {
    for (const [x, y, z, r] of [[0, 0.64, 0, 0.3], [0.16, 0.72, 0.06, 0.2], [-0.16, 0.72, 0.06, 0.2], [0.15, 0.5, -0.05, 0.2], [-0.15, 0.5, -0.05, 0.2], [0, 0.82, -0.05, 0.2], [0, 0.55, 0.15, 0.22], [0, 0.62, -0.15, 0.2]]) B.add('ico', fur, x, y, z, r * 1.25);
    for (const s of [-1, 1]) B.add('sph', K.face, 0.34 * s, 0.6, -0.06, 0.07, 0.16, 0.07, 0, 0, 0.25 * s);
  } else {
    B.add('sph', fur, 0, 0.62, 0, 0.33, 0.36, 0.31);
    B.add('sph', light, 0, 0.58, -0.15, 0.22, 0.27, 0.14);
    for (const s of [-1, 1]) B.add('sph', fur, 0.31 * s, 0.6, -0.06, 0.08, 0.17, 0.08, 0, 0, 0.25 * s);
  }
  // head (pivot at the neck)
  const hf = kind === 'sheep' ? K.face : fur;
  H.add('sph', hf, 0, 0.13, 0, 0.26, 0.25, 0.25);
  if (kind === 'fox') { H.add('sph', light, 0, 0.04, -0.24, 0.12, 0.095, 0.2); H.add('sph', K.nose, 0, 0.07, -0.43, 0.04); }
  else if (kind === 'pig') { H.add('cyl', K.nose, 0, 0.05, -0.26, 0.09, 0.1, 0.075, Math.PI / 2); for (const s of [-1, 1]) H.add('sph', 0x8a4048, 0.03 * s, 0.05, -0.305, 0.018); }
  else if (kind === 'sheep') { H.add('ico', fur, 0, 0.3, 0.02, 0.19, 0.13, 0.19); H.add('sph', 0x2a2420, 0, 0.04, -0.24, 0.05, 0.03, 0.02); }
  else { H.add('sph', light, 0, 0.05, -0.19, 0.14, 0.1, 0.11); H.add('sph', K.nose, 0, 0.09, -0.3, 0.04); }
  if (kind === 'raccoon') H.add('sph', K.mask, 0, 0.17, -0.06, 0.27, 0.09, 0.2);
  for (const s of [-1, 1]) {
    H.add('sph', white, 0.1 * s, 0.16, -0.215, 0.058, 0.064, 0.035);
    H.add('sph', dark, 0.104 * s, 0.155, -0.245, 0.034, 0.038, 0.02);
    H.add('sph', white, 0.095 * s, 0.17, -0.262, 0.011);
    if (kind === 'rabbit') { H.add('sph', fur, 0.09 * s, 0.5, 0.02, 0.07, 0.23, 0.045, 0, 0, -0.14 * s); H.add('sph', K.nose, 0.09 * s, 0.49, -0.012, 0.042, 0.18, 0.02, 0, 0, -0.14 * s); }
    else if (kind === 'fox' || kind === 'raccoon') { H.add('cone', fur, 0.15 * s, 0.38, 0, 0.085, 0.2, 0.085, 0, 0, -0.35 * s); H.add('cone', dark, 0.148 * s, 0.37, -0.03, 0.05, 0.12, 0.03, 0, 0, -0.35 * s); }
    else if (kind === 'mouse') { H.add('sph', fur, 0.2 * s, 0.34, 0.03, 0.14, 0.14, 0.04); H.add('sph', K.nose, 0.2 * s, 0.34, 0.0, 0.09, 0.09, 0.02); }
    else if (kind === 'pig') H.add('cone', fur, 0.15 * s, 0.33, -0.04, 0.08, 0.15, 0.04, -0.7, 0, -0.45 * s);
    else if (kind === 'sheep') H.add('sph', K.face, 0.24 * s, 0.17, 0, 0.11, 0.045, 0.06, 0, 0, -0.3 * s);
    // cheeks
    if (kind !== 'sheep') H.add('sph', kind === 'pig' ? 0xf08a9a : light, 0.16 * s, 0.04, -0.15, 0.07, 0.05, 0.05);
  }
  // tail (pivot at the base, on the back)
  if (kind === 'rabbit') Tl.add('sph', white, 0, 0, 0.03, 0.11);
  else if (kind === 'fox') { Tl.add('sph', fur, 0, 0.12, 0.2, 0.13, 0.13, 0.3, -0.7); Tl.add('sph', light, 0, 0.3, 0.42, 0.08, 0.08, 0.1, -0.7); }
  else if (kind === 'mouse') { Tl.add('cyl', K.nose, 0, 0.05, 0.25, 0.018, 0.5, 0.018, 1.2); }
  else if (kind === 'raccoon') { for (let i = 0; i < 4; i++) Tl.add('sph', i % 2 ? K.mask : fur, 0, 0.04 + i * 0.07, 0.08 + i * 0.1, 0.1 - i * 0.008); }
  else if (kind === 'pig') Tl.add('tor', K.nose, 0, 0.02, 0.06, 0.05, 0.05, 0.05, 0, Math.PI / 2);
  else Tl.add('ico', fur, 0, 0.02, 0.04, 0.1);
  // a leg (pivot at the hip)
  L.add('sph', kind === 'sheep' ? K.face : fur, 0, -0.12, 0, 0.09, 0.15, 0.09);
  L.add('sph', K.foot, 0, -0.27, -0.04, 0.095, 0.06, 0.13);
  // accessories: up to two
  const a1 = pick(ACC), a2 = pick(ACC);
  const hat = Math.random() < 0.45 ? pick(['beanie', 'cap', 'top', 'flower', 'bow']) : null;
  const worn = Math.random() < 0.75 ? pick(['scarf', 'bag', 'coffee', 'backpack', 'glasses', 'coffee', 'bag']) : null;
  if (hat === 'beanie') { H.add('sph', a1, 0, 0.3, 0.01, 0.23, 0.16, 0.23); H.add('sph', a2, 0, 0.47, 0.01, 0.06); H.add('cyl', a2, 0, 0.25, 0.01, 0.245, 0.05, 0.245); }
  else if (hat === 'cap') { H.add('cyl', a1, 0, 0.34, 0.01, 0.22, 0.1, 0.22); H.add('box', a1, 0, 0.3, -0.2, 0.3, 0.025, 0.2); }
  else if (hat === 'top') { H.add('cyl', 0x22222a, 0, 0.5, 0.02, 0.13, 0.26, 0.13); H.add('cyl', 0x22222a, 0, 0.37, 0.02, 0.23, 0.02, 0.23); H.add('cyl', a1, 0, 0.41, 0.02, 0.135, 0.05, 0.135); }
  else if (hat === 'flower') { for (let i = 0; i < 5; i++) { const an = i / 5 * Math.PI * 2; H.add('sph', a1, 0.17 + Math.cos(an) * 0.05, 0.33 + Math.sin(an) * 0.05, -0.02, 0.035); } H.add('sph', 0xf2d032, 0.17, 0.33, -0.03, 0.03); }
  else if (hat === 'bow') { H.add('sph', a1, 0.09, 0.36, 0, 0.07, 0.05, 0.035, 0, 0, 0.4); H.add('sph', a1, 0.21, 0.36, 0, 0.07, 0.05, 0.035, 0, 0, -0.4); H.add('sph', a1, 0.15, 0.36, -0.01, 0.03); }
  if (worn === 'scarf') { B.add('tor', a1, 0, 0.92, -0.01, 0.2, 0.2, 0.22, Math.PI / 2); B.add('box', a1, 0.11, 0.78, -0.25, 0.09, 0.26, 0.04, 0.15, 0, 0.1); }
  else if (worn === 'bag') { B.add('box', a1, -0.37, 0.52, 0.02, 0.08, 0.24, 0.26); B.add('box', 0x3a2a1a, 0.02, 0.76, -0.2, 0.04, 0.7, 0.04, 0, 0, -0.7); }
  else if (worn === 'coffee') { B.add('cyl', 0xfaf6ee, 0.34, 0.46, -0.11, 0.05, 0.13, 0.05); B.add('cyl', 0x8a5a32, 0.34, 0.46, -0.11, 0.053, 0.05, 0.053); B.add('cyl', 0x3a2a22, 0.34, 0.535, -0.11, 0.054, 0.02, 0.054); }
  else if (worn === 'backpack') { B.add('box', a1, 0, 0.68, 0.3, 0.34, 0.38, 0.16); B.add('box', a2, 0, 0.6, 0.39, 0.24, 0.14, 0.04); }
  else if (worn === 'glasses') { for (const s of [-1, 1]) H.add('tor', 0x1a1a1a, 0.1 * s, 0.16, -0.255, 0.05, 0.05, 0.05); H.add('box', 0x1a1a1a, 0, 0.165, -0.26, 0.06, 0.012, 0.012); }
  return { kind, body: merge(B.list), head: merge(H.list), tail: merge(Tl.list), leg: merge(L.list), used: false };
}
function buildPigeonGeo(){
  const B = parts();
  B.add('sph', 0x8e93a0, 0, 0.13, 0, 0.1, 0.09, 0.15);
  B.add('sph', 0x4f8a80, 0, 0.19, -0.09, 0.065, 0.06, 0.06);
  B.add('sph', 0x5c6070, 0, 0.245, -0.12, 0.055);
  B.add('cone', 0x3a3636, 0, 0.24, -0.185, 0.016, 0.05, 0.016, -Math.PI / 2);
  B.add('box', 0x5c6070, 0, 0.14, 0.17, 0.08, 0.02, 0.14, 0.2);
  for (const s of [-1, 1]) { B.add('box', 0x3c4048, 0.085 * s, 0.15, 0.03, 0.025, 0.03, 0.1); B.add('cyl', 0xd8704a, 0.035 * s, 0.03, 0, 0.012, 0.07, 0.012); B.add('sph', 0xffffff, 0.035 * s, 0.255, -0.15, 0.012); }
  return merge(B.list);
}
function buildFlyerGeo(){
  const B = parts();
  B.add('sph', 0xffffff, 0, 0, 0, 0.09, 0.07, 0.17);
  B.add('sph', 0xffffff, 0, 0.03, -0.15, 0.05);
  for (const s of [-1, 1]) B.add('box', 0xffffff, 0.24 * s, 0.05, 0.02, 0.42, 0.015, 0.15, 0, 0, 0.3 * s);
  B.add('box', 0xffffff, 0, 0, 0.17, 0.1, 0.015, 0.1);
  return merge(B.list);
}

// ---------------------------------------------------------------- where they walk
function getLoops(){
  const s = HX.spots;
  if (s && Array.isArray(s.sidewalkLoops) && s.sidewalkLoops.length) return s.sidewalkLoops;
  if (!fallbackLoops) {
    fallbackLoops = [];
    const R = 21.5;
    for (const bx of HX.BLOCKS) for (const bz of HX.BLOCKS) {
      fallbackLoops.push([{ x: bx - R, z: bz - R }, { x: bx, z: bz - R }, { x: bx + R, z: bz - R }, { x: bx + R, z: bz }, { x: bx + R, z: bz + R }, { x: bx, z: bz + R }, { x: bx - R, z: bz + R }, { x: bx - R, z: bz }]);
    }
  }
  return fallbackLoops;
}
const seatsOf = () => { const s = HX.spots; if (!s) return null; const a = s.benches || [], b = s.cafeSeats || []; return a.length || b.length ? [a, b] : null; };
const seatTaken = new Map();
// keep a point off the roads and out of the crew's house lot and the bank
function keepWalkable(p){
  if (HX.endless) return;                // (the endless world: its pavement loops keep them right)
  const BL = HX.BLOCKS;
  let bx = BL[0], bz = BL[0];
  for (const b of BL) { if (Math.abs(p.x - b) < Math.abs(p.x - bx)) bx = b; if (Math.abs(p.z - b) < Math.abs(p.z - bz)) bz = b; }
  p.x = clamp(p.x, bx - 22.6, bx + 22.6); p.z = clamp(p.z, bz - 22.6, bz + 22.6);
  outOf(p, -110, -70, 70, 110, 0.4); outOf(p, 77.5, 102.5, -42.5, -21.5, 0.4);
}
function outOf(p, x0, x1, z0, z1, m){
  if (p.x <= x0 || p.x >= x1 || p.z <= z0 || p.z >= z1) return;
  const l = p.x - x0, r = x1 - p.x, t = p.z - z0, b = z1 - p.z, mn = Math.min(l, r, t, b);
  if (mn === l) p.x = x0 - m; else if (mn === r) p.x = x1 + m; else if (mn === t) p.z = z0 - m; else p.z = z1 + m;
}
const forbidden = (x, z) => !HX.endless && (x > -110.5 && x < -69.5 && z > 69.5 && z < 110.5 && Math.abs(x + 90) < 20.5 && Math.abs(z - 90) < 20.5) || (x > 77 && x < 103 && z > -43 && z < -21);

function listener(){
  const c = HX.cine && HX.cine.camera; if (c) return c.position;
  const v = HX.views; if (v && v.length && v[0].p && v[0].p.cam) return v[0].p.cam.position;
  const p = HX.players && HX.players[0]; return p ? p.pos : null;
}
function nearestPlayerD2(x, z){
  let best = Infinity;
  for (const p of HX.players || []) { const dx = p.pos.x - x, dz = p.pos.z - z, d = dx * dx + dz * dz; if (d < best) best = d; }
  return best;
}

// ---------------------------------------------------------------- pedestrians
function makePed(){
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, flatShading: true });
  const group = new T.Group(), v = variants[0];
  const body = new T.Mesh(v.body, mat), head = new T.Mesh(v.head, mat), tail = new T.Mesh(v.tail, mat);
  const legL = new T.Mesh(v.leg, mat), legR = new T.Mesh(v.leg, mat);
  body.castShadow = true; body.receiveShadow = true;
  for (const m of [head, tail, legL, legR]) { m.castShadow = false; m.receiveShadow = true; }
  head.position.set(0, 0.95, -0.02); tail.position.set(0, 0.48, 0.28);
  legL.position.set(-0.15, 0.32, 0.02); legR.position.set(0.15, 0.32, 0.02);
  body.add(head); body.add(tail); group.add(body); group.add(legL); group.add(legR);
  group.visible = false; HX.scene.add(group);
  return {
    group, body, head, tail, legL, legR, mat, v, active: false, pos: new T.Vector3(), yaw: 0, st: 'walk', stT: 0, spd: 1.3, curSpd: 0,
    loop: null, k: 0, dir: 1, lane: 0, tx: 0, tz: 0, decT: 3, chatCd: 5, partner: null, seat: null, seatList: null, door: null,
    fade: 0, fadeTo: 1, transparent: false, phase: Math.random() * 6, look: 0, lookP: 0, hop: 0, hopV: 0, from: new T.Vector3(), knock: 0,
    acc: 0, near: true, seed: Math.random() * 10, stare: 0, flee: new T.Vector3()
  };
}
function assignVariant(p){
  if (p.v) p.v.used = false;
  let v = null;
  for (let i = 0; i < 6; i++) { const c = pick(variants); if (!c.used) { v = c; break; } }
  if (!v) v = pick(variants);
  v.used = true; p.v = v;
  p.body.geometry = v.body; p.head.geometry = v.head; p.tail.geometry = v.tail; p.legL.geometry = v.leg; p.legR.geometry = v.leg;
  const s = rnd(0.82, 1.02); p.group.scale.setScalar(s);
}
function setFade(p, f){
  p.fade = f;
  const tr = f < 0.999;
  if (tr !== p.transparent) { p.transparent = tr; p.mat.transparent = tr; p.mat.depthWrite = !tr; p.mat.needsUpdate = true; }
  p.mat.opacity = f;
  p.group.visible = f > 0.01;
}
// a point on a loop: segment i, fraction t
function loopPoint(loop, i, t, out){
  const a = loop[i % loop.length], b = loop[(i + 1) % loop.length];
  out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t; return out;
}
function spawn(p, minD, maxD){
  const loops = getLoops(); if (!loops.length) return false;
  const L = listener(); if (!L) return false;
  for (let tries = 0; tries < 14; tries++) {
    const loop = pick(loops); if (!loop || loop.length < 2) continue;
    const a = loop[0]; if (Math.abs(a.x - L.x) > maxD + 50 || Math.abs(a.z - L.z) > maxD + 50) continue;
    const i = (Math.random() * loop.length) | 0;
    loopPoint(loop, i, Math.random(), V1);
    const d2 = nearestPlayerD2(V1.x, V1.z), dl = Math.hypot(V1.x - L.x, V1.z - L.z);
    if (d2 < minD * minD || dl > maxD || dl < minD * 0.7 || forbidden(V1.x, V1.z)) continue;
    assignVariant(p);
    p.active = true; p.loop = loop; p.dir = Math.random() < 0.5 ? 1 : -1; p.k = p.dir > 0 ? (i + 1) % loop.length : i;
    p.lane = rnd(-0.9, 0.9); p.pos.set(V1.x, 0, V1.z); p.st = 'walk'; p.stT = 0; p.spd = rnd(1.05, 1.6); p.decT = rnd(3, 8);
    p.partner = null; p.seat = null; p.door = null; p.knock = 0; p.stare = 0; p.hop = 0; p.hopV = 0;
    const tgt = loop[p.k]; p.yaw = Math.atan2(-(tgt.x - V1.x), -(tgt.z - V1.z));
    setFade(p, 0.01); p.fadeTo = 1;
    p.group.rotation.set(0, p.yaw, 0);
    return true;
  }
  return false;
}
// someone getting out of a parked car (js/traffic.js): a walker appears beside it and joins the nearest pavement
function spawnAt(x, z){
  const loops = getLoops(); let best = Infinity, bl = null, bk = 0;
  for (const loop of loops) {
    const a = loop[0]; if (Math.abs(a.x - x) > 70 || Math.abs(a.z - z) > 70) continue;
    for (let k = 0; k < loop.length; k++) { const q = loop[k], d = (q.x - x) ** 2 + (q.z - z) ** 2; if (d < best) { best = d; bl = loop; bk = k; } }
  }
  if (!bl || best > 30 * 30) return false;
  const p = peds.find((q) => !q.active); if (!p) return false;
  assignVariant(p);
  p.active = true; p.loop = bl; p.dir = Math.random() < 0.5 ? 1 : -1; p.k = bk;
  p.lane = rnd(-0.9, 0.9); p.pos.set(x, 0, z); p.st = 'walk'; p.stT = 0; p.spd = rnd(1.1, 1.5); p.decT = rnd(3, 8);
  p.partner = null; p.seat = null; p.door = null; p.knock = 0; p.stare = 0; p.hop = 0; p.hopV = 0;
  const tgt = bl[bk]; p.yaw = Math.atan2(-(tgt.x - x), -(tgt.z - z));
  setFade(p, 0.01); p.fadeTo = 1;
  p.group.rotation.set(0, p.yaw, 0);
  return true;
}
function despawn(p){
  p.active = false; setFade(p, 0); p.group.visible = false;
  if (p.seat) { seatTaken.delete(p.seat); p.seat = null; }
  if (p.partner) { p.partner.partner = null; if (p.partner.st === 'chat') p.partner.stT = 0; p.partner = null; }
  if (p.v) p.v.used = false;
}
// back to the nearest point of its loop (or any loop) after a detour
function rejoin(p){
  const loops = getLoops(); let best = Infinity, bl = null, bk = 0;
  for (const loop of loops) {
    const a = loop[0]; if (Math.abs(a.x - p.pos.x) > 60 || Math.abs(a.z - p.pos.z) > 60) continue;
    for (let k = 0; k < loop.length; k++) { const q = loop[k], d = (q.x - p.pos.x) ** 2 + (q.z - p.pos.z) ** 2; if (d < best) { best = d; bl = loop; bk = k; } }
  }
  if (bl) { p.loop = bl; p.k = bk; }
  p.st = 'walk'; p.stT = 0; p.decT = rnd(4, 9);
}
function walkTarget(p){
  const loop = p.loop, n = loop.length;
  const b = loop[p.k], a = loop[(p.k - p.dir + n) % n];
  let dx = b.x - a.x, dz = b.z - a.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
  p.tx = b.x - dz * p.lane; p.tz = b.z + dx * p.lane;
}
function stepTo(p, tx, tz, spd, dt, turn){
  const dx = tx - p.pos.x, dz = tz - p.pos.z, d = Math.hypot(dx, dz);
  if (d < 1e-3) return 0;
  const s = Math.min(d, spd * dt);
  p.pos.x += dx / d * s; p.pos.z += dz / d * s;
  p.yaw = angLerp(p.yaw, Math.atan2(-dx, -dz), 1 - Math.exp(-(turn || 7) * dt));
  return d;
}
function startFlee(p, from, k){
  if (!p.active || p.st === 'inside' || p.st === 'knocked') return;
  if (p.seat) { seatTaken.delete(p.seat); p.seat = null; }
  if (p.partner) { const q = p.partner; p.partner = null; q.partner = null; }
  p.from.copy(from);
  const was = p.st;
  p.st = 'flee'; p.stT = rnd(2.2, 3.8) * (k || 1);
  if (was !== 'flee' && was !== 'cower') p.hopV = 3.2;   // a startled jump
  p.flee.set(p.pos.x - from.x, 0, p.pos.z - from.z);
  if (p.flee.lengthSq() < 0.01) p.flee.set(Math.random() - 0.5, 0, Math.random() - 0.5);
  p.flee.normalize();
}
function scare(pos, radius){
  if (!pos) return;
  for (const p of peds) {
    if (!p.active) continue;
    const d = Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z);
    if (d < radius) startFlee(p, pos, 1 + (1 - d / radius));
  }
  for (const g of pigeons) if (g.state === 'ground' && Math.hypot(g.x - pos.x, g.z - pos.z) < radius * 1.2) takeOff(g, pos.x, pos.z);
}

function pedThink(p, dt, L){
  p.stT -= dt; p.decT -= dt; p.chatCd -= dt; p.stare -= dt;
  const players = HX.players || [];
  let lookYaw = null;
  // a crew member close by: glance at them (sometimes stop and stare)
  let nearP = null, nd = 49;
  for (const q of players) { const d = (q.pos.x - p.pos.x) ** 2 + (q.pos.z - p.pos.z) ** 2; if (d < nd) { nd = d; nearP = q; } }
  if (nearP && (p.st === 'walk' || p.st === 'idle' || p.st === 'sit' || p.st === 'chat')) {
    lookYaw = wrap(Math.atan2(-(nearP.pos.x - p.pos.x), -(nearP.pos.z - p.pos.z)) - p.yaw);
    if (Math.abs(lookYaw) > 1.7) lookYaw = null;
    if (p.st === 'walk' && nd < 16 && p.stare < -6 && Math.random() < 0.02) { p.st = 'idle'; p.stT = rnd(1.2, 2.2); p.stare = 0; p.yaw = angLerp(p.yaw, Math.atan2(-(nearP.pos.x - p.pos.x), -(nearP.pos.z - p.pos.z)), 0.5); }
  }
  let spd = 0;
  switch (p.st) {
    case 'walk': {
      walkTarget(p);
      const alarmRush = HX.G && HX.G.alarm ? 1.25 : 1;
      spd = p.spd * alarmRush;
      // a slower walker or a player right ahead: ease off
      for (const q of players) { const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z; if (dx * dx + dz * dz < 2.6 && (dx * -Math.sin(p.yaw) + dz * -Math.cos(p.yaw)) > 0) spd *= 0.35; }
      const d = stepTo(p, p.tx, p.tz, spd, dt);
      if (d < 0.5) { p.k = (p.k + p.dir + p.loop.length) % p.loop.length; }
      if (p.decT <= 0) decide(p);
      break;
    }
    case 'idle':
      if (lookYaw === null) lookYaw = Math.sin(p.stT * 1.3 + p.seed) * 0.9;
      if (p.stT <= 0) { p.st = 'walk'; p.decT = rnd(5, 12); }
      break;
    case 'chat': {
      const q = p.partner;
      if (!q || !q.active || q.st !== 'chat' || p.stT <= 0) { if (q) { q.partner = null; } p.partner = null; p.st = 'walk'; p.decT = rnd(6, 12); p.chatCd = rnd(20, 40); break; }
      const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z, d = Math.hypot(dx, dz) || 1;
      p.yaw = angLerp(p.yaw, Math.atan2(-dx, -dz), 1 - Math.exp(-5 * dt));
      if (d > 1.35) { p.pos.x += dx / d * Math.min(d - 1.3, dt * 1.2); p.pos.z += dz / d * Math.min(d - 1.3, dt * 1.2); spd = 0.8; }
      if (lookYaw === null) lookYaw = 0;
      if (Math.random() < dt * 0.25) p.hopV = 1.6;   // a laugh
      break;
    }
    case 'toSeat': {
      const s = p.seat; if (!s) { rejoin(p); break; }
      spd = p.spd;
      const d = stepTo(p, s.x, s.z, spd, dt);
      if (d < 0.15 || p.stT <= 0) { p.pos.x = s.x; p.pos.z = s.z; p.st = 'sit'; p.stT = rnd(8, 20); }
      break;
    }
    case 'sit': {
      const s = p.seat;
      if (s) p.yaw = angLerp(p.yaw, s.yaw || 0, 1 - Math.exp(-6 * dt));
      if (lookYaw === null) lookYaw = Math.sin(p.stT * 0.4 + p.seed) * 0.7;
      if (p.stT <= 0 || !s) { if (s) seatTaken.delete(s); p.seat = null; rejoin(p); }
      break;
    }
    case 'toDoor': {
      const s = p.door; if (!s) { rejoin(p); break; }
      spd = p.spd;
      const d = stepTo(p, s.x, s.z, spd, dt);
      if (d < 1.6) p.fadeTo = 0;
      if (d < 0.2 || p.stT <= 0) { p.st = 'inside'; p.stT = rnd(6, 18); p.fadeTo = 0; }
      break;
    }
    case 'inside':
      if (p.stT <= 0) {
        // out again, at this door or another one nearby
        const doors = HX.spots && HX.spots.doors;
        let s = p.door;
        if (doors && doors.length && Math.random() < 0.5) { const o = pick(doors); if (Math.hypot(o.x - p.pos.x, o.z - p.pos.z) < 40) s = o; }
        if (s) { p.pos.x = s.x; p.pos.z = s.z; p.yaw = (s.yaw || 0) + Math.PI; }
        p.door = null; p.fadeTo = 1; rejoin(p);
      }
      break;
    case 'flee': {
      spd = 5.2;
      p.pos.x += p.flee.x * spd * dt; p.pos.z += p.flee.z * spd * dt;
      p.yaw = angLerp(p.yaw, Math.atan2(-p.flee.x, -p.flee.z), 1 - Math.exp(-10 * dt));
      // glance back over the shoulder now and then
      lookYaw = Math.sin(p.stT * 3) > 0.6 ? 1.2 * Math.sign(Math.sin(p.seed)) : 0;
      if (p.stT <= 0) { p.st = 'cower'; p.stT = rnd(2.5, 5); }
      break;
    }
    case 'cower':
      if (p.stT <= 0) rejoin(p);
      break;
    case 'dodge':
      spd = 3.5;
      p.pos.x += p.flee.x * 4.2 * dt; p.pos.z += p.flee.z * 4.2 * dt;
      if (p.stT <= 0) { p.st = 'flee'; p.stT = rnd(0.8, 1.5); }
      break;
    case 'knocked':
      if (p.stT <= 0) { p.st = 'flee'; p.stT = rnd(1.5, 2.5); }
      break;
  }
  p.curSpd = damp(p.curSpd, spd, 8, dt);
  p.look = lookYaw === null ? 0 : clamp(lookYaw, -1.1, 1.1);
}
function decide(p){
  p.decT = rnd(4, 10);
  const r = Math.random();
  const seats = seatsOf(), doors = HX.spots && HX.spots.doors;
  if (seats && r < 0.3) {
    let best = null, bd = 12 * 12;
    for (const list of seats) for (const s of list) { if (seatTaken.has(s)) continue; const d = (s.x - p.pos.x) ** 2 + (s.z - p.pos.z) ** 2; if (d < bd && !forbidden(s.x, s.z)) { bd = d; best = s; } }
    if (best) { p.seat = best; seatTaken.set(best, p); p.st = 'toSeat'; p.stT = 15; return; }
  }
  if (doors && doors.length && r >= 0.3 && r < 0.45) {
    let best = null, bd = 14 * 14;
    for (const s of doors) { const d = (s.x - p.pos.x) ** 2 + (s.z - p.pos.z) ** 2; if (d < bd && !forbidden(s.x, s.z)) { bd = d; best = s; } }
    if (best) { p.door = best; p.st = 'toDoor'; p.stT = 15; return; }
  }
  if (r > 0.82) { p.st = 'idle'; p.stT = rnd(2, 5); return; }
  if (r > 0.76) p.dir = -p.dir;
}
// collisions: other walkers, the crew (they step aside, never push), cars, buildings, the walkable area
function pedPhysics(p, dt){
  if (p.st === 'inside') return;
  for (const q of peds) {
    if (q === p || !q.active || q.st === 'inside') continue;
    const dx = p.pos.x - q.pos.x, dz = p.pos.z - q.pos.z, d2 = dx * dx + dz * dz;
    if (d2 < 0.64 && d2 > 1e-6 && q !== p.partner) { const d = Math.sqrt(d2), k = (0.8 - d) * 0.5; p.pos.x += dx / d * k; p.pos.z += dz / d * k; }
  }
  for (const q of HX.players || []) {
    const dx = p.pos.x - q.pos.x, dz = p.pos.z - q.pos.z, d2 = dx * dx + dz * dz, r = q.car ? 0 : 1.0;
    if (d2 < r * r && d2 > 1e-6) { const d = Math.sqrt(d2); p.pos.x += dx / d * (r - d); p.pos.z += dz / d * (r - d); }
  }
  if (p.near && p.st !== 'sit' && p.st !== 'knocked') {
    HX.bodyVsCars(p.pos, (c) => {
      if (p.st === 'knocked') return;
      p.st = 'knocked'; p.stT = rnd(1.8, 2.8); p.knock = 0; p.hopV = 4; p.from.copy(c.pos);
      p.flee.set(p.pos.x - c.pos.x, 0, p.pos.z - c.pos.z).normalize();
      if (p.seat) { seatTaken.delete(p.seat); p.seat = null; }
    });
  }
  if (p.st !== 'toDoor' && p.st !== 'toSeat' && p.st !== 'sit') HX.pushOut(p.pos, 0.35, 0);
  keepWalkable(p.pos);
}
// fast cars coming at them: jump out of the way
function carCheck(p){
  if (p.st === 'knocked' || p.st === 'dodge' || p.st === 'inside') return;
  for (const c of HX.cars || []) {
    const sp = Math.abs(c.speed || 0); if (sp < 7) continue;
    const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z;
    if (dx * dx + dz * dz > 144) continue;
    HX.carFwd(c, CF); const sg = c.speed > 0 ? 1 : -1;
    const along = (dx * CF.x + dz * CF.z) * sg, lat = dx * CF.z - dz * CF.x;
    if (along > -1 && along < 4 + sp * 0.45 && Math.abs(lat) < 2.6) {
      if (p.seat) { seatTaken.delete(p.seat); p.seat = null; }
      if (p.partner) { p.partner.partner = null; p.partner = null; }
      const s = lat >= 0 ? 1 : -1;
      p.flee.set(CF.z * s, 0, -CF.x * s);
      p.st = 'dodge'; p.stT = 0.55; p.hopV = 3.8;
      return;
    }
  }
}
function pedAnimate(p, dt, t){
  const body = p.body, head = p.head;
  // hops (startled jumps, laughs, dodges)
  p.hopV -= 14 * dt; p.hop += p.hopV * dt; if (p.hop <= 0) { p.hop = 0; p.hopV = 0; }
  const sp = p.curSpd, run = clamp(sp / 5, 0, 1), walk = clamp(sp / 1.4, 0, 1);
  p.phase += dt * (2 + sp * 3.2);
  const sw = Math.sin(p.phase);
  let legA = sw * (0.45 * walk + 0.45 * run), by = Math.abs(Math.cos(p.phase)) * 0.05 * walk + p.hop, rx = -run * 0.28, rz = sw * 0.05 * walk, sy = 1, hx = 0;
  let legRest = 0;
  const br = Math.sin(t * 1.7 + p.seed) * 0.012;
  if (p.st === 'sit') { legA = 0; legRest = 1.35; by = 0.1; rx = 0.08; }
  else if (p.st === 'cower') { legA = 0; by = -0.12; sy = 0.82; rx = 0.35; hx = 0.45; rz = Math.sin(t * 38) * 0.035; legRest = 0.5; }
  else if (p.st === 'chat') { hx = Math.sin(t * 5 + p.seed) * 0.08; rz += Math.sin(t * 2 + p.seed) * 0.03; }
  else if (p.st === 'knocked') { p.knock = damp(p.knock, 1, 9, dt); }
  if (p.st !== 'knocked') p.knock = damp(p.knock, 0, 5, dt);
  body.position.y = by;
  body.rotation.set(rx, 0, rz);
  body.scale.set(1 + (1 - sy) * 0.3 - br * 0.3, sy + br, 1 + (1 - sy) * 0.3 - br * 0.3);
  p.legL.rotation.x = legRest + legA; p.legR.rotation.x = legRest - legA;
  p.legL.position.y = p.legR.position.y = 0.32 + by * (p.st === 'sit' ? 1 : 0.4);
  p.lookP = damp(p.lookP, p.look, 5, dt);
  head.rotation.set(-hx + (p.st === 'flee' ? 0.15 : 0), p.lookP, Math.sin(t * 0.9 + p.seed) * 0.05);
  p.tail.rotation.set(-0.2 + run * 0.4, Math.sin(t * (3 + run * 9) + p.seed) * 0.35, 0);
  p.group.position.set(p.pos.x, p.st === 'sit' ? 0.1 : 0, p.pos.z);
  p.group.rotation.set(0, p.yaw, p.knock * 1.45);
}

// ---------------------------------------------------------------- birds
function roofList(){
  if (roofBoxes) return roofBoxes;
  roofBoxes = [];
  for (const b of HX.boxes || []) if (b && b.y1 > 7 && b.x1 - b.x0 > 6 && b.z1 - b.z0 > 6 && b.y1 < 60) roofBoxes.push(b);
  return roofBoxes;
}
// a pigeon cluster's new home: a sidewalk spot or a roof edge, away from the crew
function placeCluster(ci, L){
  const loops = getLoops(), roofs = roofList();
  let x = 0, y = 0, z = 0, jx = 1.2, jz = 1.2, ok = false;
  for (let tries = 0; tries < 12 && !ok; tries++) {
    if (roofs.length && Math.random() < 0.4) {
      const b = pick(roofs), side = (Math.random() * 4) | 0, f = Math.random();
      x = side < 2 ? b.x0 + (b.x1 - b.x0) * f : (side === 2 ? b.x0 + 0.4 : b.x1 - 0.4);
      z = side >= 2 ? b.z0 + (b.z1 - b.z0) * f : (side === 0 ? b.z0 + 0.4 : b.z1 - 0.4);
      y = b.y1 + 0.02; jx = side < 2 ? 2 : 0; jz = side < 2 ? 0 : 2;
    } else {
      const loop = pick(loops); if (!loop) continue;
      loopPoint(loop, (Math.random() * loop.length) | 0, Math.random(), V1); x = V1.x; z = V1.z; y = 0.03; jx = jz = 1.2;
      if (forbidden(x, z)) continue;
    }
    const dl = Math.hypot(x - L.x, z - L.z);
    ok = dl > 18 && dl < 60 && nearestPlayerD2(x, z) > 100;
  }
  if (!ok) return false;
  for (let i = ci * 4; i < ci * 4 + 4 && i < pigeons.length; i++) {
    const g = pigeons[i];
    if (g.fly) { g.fly.busy = false; g.fly = null; }
    g.state = 'ground'; g.x = x + rnd(-jx, jx); g.y = y; g.z = z + rnd(-jz, jz); g.yaw = rnd(0, 6.28); g.peck = 0; g.t = rnd(0, 3);
  }
  return true;
}
function takeOff(g, fx, fz){
  if (g.state !== 'ground') return;
  let f = null; for (const o of flyers) if (!o.busy && o.role === 'pigeon') { f = o; break; }
  g.state = 'off';
  if (!f) return;
  f.busy = true; g.fly = f; f.g = g;
  let ax = g.x - fx, az = g.z - fz; const d = Math.hypot(ax, az) || 1; ax /= d; az /= d;
  ax += rnd(-0.5, 0.5); az += rnd(-0.5, 0.5);
  f.p0.set(g.x, g.y + 0.1, g.z);
  f.p1.set(g.x + ax * 5, g.y + 5, g.z + az * 5);
  f.p2.set(g.x + ax * 20, g.y + rnd(10, 16), g.z + az * 20);
  f.p3.set(g.x + ax * 34 + rnd(-6, 6), g.y + rnd(18, 26), g.z + az * 34 + rnd(-6, 6));
  f.t = 0; f.dur = rnd(3.2, 4.5); f.flap = rnd(0, 6);
}
function bez(a, b, c, d, t, out){
  const u = 1 - t, w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
  return out.set(a.x * w0 + b.x * w1 + c.x * w2 + d.x * w3, a.y * w0 + b.y * w1 + c.y * w2 + d.y * w3, a.z * w0 + b.z * w1 + c.z * w2 + d.z * w3);
}
function birdsFrame(dt, t, L){
  // ground pigeons: peck, shuffle, startle
  let gi = 0;
  const players = HX.players || [];
  for (let ci = 0; ci * 4 < pigeons.length; ci++) {
    // a cluster far away (or one that flew off) moves somewhere near the crew
    let far = true;
    for (let i = ci * 4; i < ci * 4 + 4; i++) { const g = pigeons[i]; if (g.state === 'ground' && Math.hypot(g.x - L.x, g.z - L.z) < 75) far = false; if (g.state === 'fly') far = false; }
    if (far && Math.random() < dt * 0.5) placeCluster(ci, L);
  }
  for (const g of pigeons) {
    if (g.state === 'ground') {
      g.t += dt;
      // scared by a crew member running (or driving) close, or anyone walking right into them
      for (const q of players) {
        const dx = q.pos.x - g.x, dz = q.pos.z - g.z, d2 = dx * dx + dz * dz, sp = q.car ? Math.abs(q.car.speed) : Math.hypot(q.vel.x, q.vel.z);
        if (Math.abs((q.pos.y || 0) - g.y) < 3 && (d2 < 2.2 || (d2 < 25 && sp > 3) || (d2 < 64 && sp > 9))) { takeOff(g, q.pos.x, q.pos.z); break; }
      }
      if (g.state === 'ground' && g.y < 1) for (const c of HX.cars || []) { if (Math.abs(c.speed || 0) > 5 && (c.pos.x - g.x) ** 2 + (c.pos.z - g.z) ** 2 < 49) { takeOff(g, c.pos.x, c.pos.z); break; } }
      if (g.state !== 'ground') continue;
      const ph = (g.t * 0.6) % 4;
      g.peck = ph < 1.2 ? Math.max(0, Math.sin(g.t * 9)) * 0.7 : 0;
      if (ph > 2.6 && ph < 3.4 && g.y < 1) { g.x += -Math.sin(g.yaw) * dt * 0.4; g.z += -Math.cos(g.yaw) * dt * 0.4; }
      if (Math.random() < dt * 0.3) g.yaw += rnd(-1.2, 1.2);
      dummy.position.set(g.x, g.y + (ph > 2.6 && ph < 3.4 ? Math.abs(Math.sin(g.t * 14)) * 0.04 : 0), g.z);
      dummy.rotation.set(-g.peck, g.yaw, 0); dummy.scale.setScalar(1);
      dummy.updateMatrix(); pigeonMesh.setMatrixAt(gi++, dummy.matrix);
    }
  }
  pigeonMesh.count = gi; pigeonMesh.instanceMatrix.needsUpdate = true;

  // flyers: flocks overhead and pigeons that took off
  let fi = 0;
  for (const fl of flocks) {
    // wander, staying around the crew
    const dx = L.x - fl.c.x, dz = L.z - fl.c.z, d = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    if (d > 70) fl.h = angLerp(fl.h, want, 1 - Math.exp(-0.4 * dt));
    fl.h += Math.sin(t * 0.13 + fl.seed) * 0.15 * dt;
    fl.c.x += Math.sin(fl.h) * fl.spd * dt; fl.c.z += Math.cos(fl.h) * fl.spd * dt;
    fl.c.y = fl.alt + Math.sin(t * 0.21 + fl.seed) * 4;
    const ch = Math.cos(fl.h), sh = Math.sin(fl.h);
    for (const b of fl.birds) {
      // a loose V
      const ox = b.ox + Math.sin(t * 0.7 + b.seed) * 0.8, oz = b.oz + Math.cos(t * 0.5 + b.seed) * 0.6;
      const x = fl.c.x + ox * ch + oz * sh, z = fl.c.z - ox * sh + oz * ch;
      const glide = Math.sin(t * 0.35 + b.seed) > 0.55;
      const flap = glide ? 0.35 : Math.sin(t * 11 + b.seed * 3);
      dummy.position.set(x, fl.c.y + b.oy + flap * 0.15, z);
      dummy.rotation.set(0, fl.h + Math.PI, Math.sin(t * 0.4 + b.seed) * 0.15);
      dummy.scale.set(1.7, 1.7 * flap, 1.7);
      dummy.updateMatrix(); flyMesh.setMatrixAt(fi, dummy.matrix); flyMesh.setColorAt(fi, b.col); fi++;
    }
  }
  for (const f of flyers) {
    if (f.role !== 'pigeon' || !f.busy) continue;
    f.t += dt / f.dur;
    if (f.t >= 1) { f.busy = false; if (f.g) { f.g.fly = null; f.g.state = 'off'; f.g = null; } continue; }
    bez(f.p0, f.p1, f.p2, f.p3, f.t, V1); bez(f.p0, f.p1, f.p2, f.p3, Math.min(1, f.t + 0.02), V2);
    f.flap += dt * 20;
    dummy.position.copy(V1);
    dummy.rotation.set(0, Math.atan2(-(V2.x - V1.x), -(V2.z - V1.z)), 0);
    dummy.scale.set(1.1, 1.1 * Math.sin(f.flap), 1.1);
    dummy.updateMatrix(); flyMesh.setMatrixAt(fi, dummy.matrix); flyMesh.setColorAt(fi, f.col); fi++;
  }
  flyMesh.count = fi; flyMesh.instanceMatrix.needsUpdate = true;
  if (flyMesh.instanceColor) flyMesh.instanceColor.needsUpdate = true;
}

// quiet chirps near the listener, and a coo when standing near pigeons
function sounds(dt, L){
  const AC = HX.AC; if (!AC || !AC.ctx || AC.muted || !HX.tone) return;
  if (!HX.G || HX.G.phase !== 'play') return;
  chirpT -= dt; cooT -= dt;
  if (chirpT <= 0) {
    chirpT = rnd(7, 16);
    if ((HX.night || 0) < 0.6 && !(HX.G.alarm && Math.random() < 0.6)) {
      const f = rnd(2600, 4200), n = 2 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) HX.tone(f * rnd(0.9, 1.12), 0.05 + Math.random() * 0.04, { type: 'sine', vol: 0.011, slide: f * rnd(0.7, 1.35), delay: i * rnd(0.08, 0.13) });
    }
  }
  if (cooT <= 0) {
    cooT = rnd(5, 10);
    for (const g of pigeons) if (g.state === 'ground' && Math.hypot(g.x - L.x, g.z - L.z) < 9) { HX.tone(rnd(380, 440), 0.28, { type: 'sine', vol: 0.009, slide: 330 }); HX.tone(400, 0.2, { type: 'sine', vol: 0.007, slide: 350, delay: 0.32 }); break; }
  }
}

// ---------------------------------------------------------------- the module
const HeistLife = {
  init(hx){
    HX = hx; T = hx.THREE || window.THREE;
    V1 = new T.Vector3(); V2 = new T.Vector3(); V3b = new T.Vector3(); CF = new T.Vector3();
    HX.on('shot', (d) => { if (d && d.pos) scare(d.pos, 28); });
    HX.on('boom', (d) => { if (d && d.pos) scare(d.pos, 45); });
    HX.on('alarm', () => { if (HX.BANK) scare(HX.BANK.door, 45); });
    HX.on('menu', () => { for (const p of peds) if (p.active) despawn(p); });
    HX.on('start', () => { for (const p of peds) if (p.active) despawn(p); spawnT = 0; });
  },
  ready(hx){
    try {
      makeTemplates();
      const low = HX.quality === 'low';
      const kinds = Object.keys(KINDS);
      const NV = low ? 10 : 22;
      for (let i = 0; i < NV; i++) variants.push(buildVariant(kinds[i % kinds.length]));
      const N = low ? 6 : 16;
      for (let i = 0; i < N; i++) peds.push(makePed());
      dummy = new T.Object3D(); tmpCol = new T.Color();
      // pigeons on the ground: one instanced mesh
      const NP = low ? 8 : 20;
      pigeonMesh = new T.InstancedMesh(buildPigeonGeo(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true }), NP);
      pigeonMesh.castShadow = false; pigeonMesh.receiveShadow = true; pigeonMesh.count = 0; pigeonMesh.frustumCulled = false;
      HX.scene.add(pigeonMesh);
      for (let i = 0; i < NP; i++) pigeons.push({ state: 'off', x: 0, y: 0, z: 0, yaw: 0, peck: 0, t: 0, fly: null });
      // everything in the air: another instanced mesh
      const NF = low ? 3 : 4, PER = low ? 4 : 6, NFP = NP;
      flyMesh = new T.InstancedMesh(buildFlyerGeo(), new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true, side: T.DoubleSide }), NF * PER + NFP);
      // (the colour buffer is made at full size first: setColorAt sizes it by the count, and the count starts at 0,
      //  which left the birds drawn with an empty buffer: invisible, and a GL warning every frame)
      flyMesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(flyMesh.instanceMatrix.count * 3).fill(1), 3);
      flyMesh.castShadow = false; flyMesh.receiveShadow = false; flyMesh.count = 0; flyMesh.frustumCulled = false;
      HX.scene.add(flyMesh);
      for (let k = 0; k < NF; k++) {
        const fl = { c: new T.Vector3(rnd(-80, 80), 35, rnd(-80, 80)), h: rnd(0, 6.28), spd: rnd(6, 9), alt: rnd(26, 42), seed: rnd(0, 9), birds: [] };
        const col = new T.Color(pick([0x2a2a30, 0x3a3a42, 0x4a4038, 0xeeeeee])).convertSRGBToLinear();
        for (let i = 0; i < PER; i++) { const row = Math.ceil(i / 2), s = i % 2 ? 1 : -1; fl.birds.push({ ox: i ? s * row * 1.6 : 0, oz: row * 1.4, oy: rnd(-0.4, 0.4), seed: rnd(0, 9), col }); }
        flocks.push(fl);
      }
      const pc = new T.Color(0x8e93a0).convertSRGBToLinear();
      for (let i = 0; i < NFP; i++) flyers.push({ role: 'pigeon', busy: false, g: null, p0: new T.Vector3(), p1: new T.Vector3(), p2: new T.Vector3(), p3: new T.Vector3(), t: 0, dur: 4, flap: 0, col: pc });
      built = true;
    } catch (e) { built = false; console.warn('HeistLife', e); }
  },
  frame(hx, dt){
    if (!built) return;
    frameNo++;
    const t = HX.time || 0;
    const L = listener();
    const playing = HX.G && HX.G.phase !== 'menu' && (HX.players || []).length;
    if (!playing || !L) {
      for (const p of peds) if (p.active) despawn(p);
      pigeonMesh.count = 0; flyMesh.count = 0;
      return;
    }
    // ---- the pool: despawn far walkers, spawn new ones out of the way
    spawnT -= dt;
    if (spawnT <= 0) {
      spawnT = 0.4;
      let spawned = 0;
      const first = !peds.some(p => p.active);
      // fewer people out late at night (js/traffic.js's crowd() follows the clock)
      const want = Math.ceil(peds.length * (HX.TRAFFIC && HX.TRAFFIC.crowd ? HX.TRAFFIC.crowd() : 1));
      let active = 0; for (const p of peds) if (p.active) active++;
      for (const p of peds) {
        if (p.active) {
          const dl = Math.hypot(p.pos.x - L.x, p.pos.z - L.z);
          if (dl > 95 && p.st !== 'flee') { despawn(p); }
          continue;
        }
        if (spawned >= (first ? 99 : 2) || active >= want) continue;
        if (spawn(p, first ? 8 : 26, first ? 65 : 80)) { spawned++; active++; }
      }
    }
    // ---- think and move
    for (const p of peds) {
      if (!p.active) continue;
      const dl2 = (p.pos.x - L.x) ** 2 + (p.pos.z - L.z) ** 2;
      p.near = dl2 < 45 * 45;
      const every = p.near ? 1 : dl2 < 70 * 70 ? 2 : 4;
      p.acc += dt;
      if ((frameNo + (p.seed * 10 | 0)) % every) continue;
      const d = Math.min(p.acc, 0.2); p.acc = 0;
      pedThink(p, d, L);
      if (p.near) carCheck(p);
      pedPhysics(p, d);
      // fade in and out (spawning, doors)
      if (p.fade !== p.fadeTo) setFade(p, p.fadeTo > p.fade ? Math.min(p.fadeTo, p.fade + d * 1.6) : Math.max(p.fadeTo, p.fade - d * 2.2));
      if (p.group.visible) pedAnimate(p, d, t);
    }
    // ---- pairs stop to chat
    chatT -= dt;
    if (chatT <= 0) {
      chatT = 1;
      for (let i = 0; i < peds.length; i++) {
        const a = peds[i]; if (!a.active || a.st !== 'walk' || a.chatCd > 0 || !a.near) continue;
        for (let j = i + 1; j < peds.length; j++) {
          const b = peds[j]; if (!b.active || b.st !== 'walk' || b.chatCd > 0) continue;
          if ((a.pos.x - b.pos.x) ** 2 + (a.pos.z - b.pos.z) ** 2 < 6.5 && Math.random() < 0.45) {
            const dur = rnd(5, 10);
            a.st = b.st = 'chat'; a.stT = b.stT = dur; a.partner = b; b.partner = a; a.chatCd = b.chatCd = 30;
            break;
          }
          if (a.st === 'chat') break;
        }
      }
    }
    birdsFrame(dt, t, L);
    sounds(dt, L);
  },
  // for tests and the console
  spawnAt(x, z){ try { return spawnAt(x, z); } catch (e) { return false; } },
  get peds(){ return peds; }, get pigeons(){ return pigeons; }
};
window.HeistLife = HeistLife;
})();
