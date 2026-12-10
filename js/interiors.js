// Squirrel Heist: the crew's house and the Acorn Bank, inside and out, with their lots.
// Everything static is merged by material into a few meshes (vertex colours + one canvas atlas
// for every label, poster and sign); only the moving parts (bank doors, vault door, safe door,
// flags, cash bags) are their own meshes. Hooks: init, buildHouse, buildBank, frame.
(function(){
'use strict';

let THREE = null, HXr = null, ready = false;
const PI = Math.PI, TAU = PI * 2;
const COUNTER_TOP = 1.0, DAIS = 0.3;   // the bank's teller counter (it was 1.27: the teller vanished behind it) and the staff's raised floor
let B0 = null, AT = null, MAT = null;
let tM, tQ, tE, tP, tS, tN, tV;
const colCache = new Map();
const S = {
  clock: 0, nightSeen: -1,
  lights: [],
  door: null,     // bank sliding doors
  vault: null,    // vault door state
  flags: null,    // waving flags
  safe: null      // the crew's safe door
};

// ------------------------------------------------------------------ small kit
function lc(hex){
  let c = colCache.get(hex);
  if (!c) { const k = new THREE.Color(hex).convertSRGBToLinear(); c = [k.r, k.g, k.b]; colCache.set(hex, c); }
  return c;
}
function ni(g){ return g.index ? g.toNonIndexed() : g; }
function setupKit(){
  tM = new THREE.Matrix4(); tQ = new THREE.Quaternion(); tE = new THREE.Euler(0, 0, 0, 'YXZ');
  tP = new THREE.Vector3(); tS = new THREE.Vector3(); tN = new THREE.Matrix3(); tV = new THREE.Vector3();
  B0 = {
    box: ni(new THREE.BoxGeometry(1, 1, 1)),
    cyl: ni(new THREE.CylinderGeometry(1, 1, 1, 10)),
    cyl6: ni(new THREE.CylinderGeometry(1, 1, 1, 6)),
    cyl16: ni(new THREE.CylinderGeometry(1, 1, 1, 18)),
    cone: ni(new THREE.CylinderGeometry(0, 1, 1, 10)),
    cone4: ni(new THREE.CylinderGeometry(0, 1, 1, 4)),
    frust: ni(new THREE.CylinderGeometry(0.62, 1, 1, 10)),
    ball: ni(new THREE.SphereGeometry(1, 10, 7)),
    ball6: ni(new THREE.SphereGeometry(1, 7, 5)),
    cap: ni(new THREE.SphereGeometry(1, 7, 3, 0, TAU, 0, PI / 2)),
    dome: ni(new THREE.SphereGeometry(1, 16, 6, 0, TAU, 0, PI / 2)),
    blob: ni(new THREE.IcosahedronGeometry(1, 0)),
    blob1: ni(new THREE.IcosahedronGeometry(1, 1)),
    plane: ni(new THREE.PlaneGeometry(1, 1)),
    semi: ni(new THREE.CircleGeometry(1, 12, 0, PI)),
    disc: ni(new THREE.CircleGeometry(1, 16)),
    torus: ni(new THREE.TorusGeometry(1, 0.12, 6, 20)),
    ring: ni(new THREE.TorusGeometry(1, 0.06, 4, 18)),
    arc: ni(new THREE.TorusGeometry(1, 0.1, 4, 12, PI))
  };
}
function T(x, y, z, sx, sy, sz, rx, ry, rz){
  tE.set(rx || 0, ry || 0, rz || 0, 'YXZ'); tQ.setFromEuler(tE);
  tP.set(x, y, z); tS.set(sx, sy, sz);
  return tM.compose(tP, tQ, tS);
}
const FACE_RY = { s: 0, n: PI, e: PI / 2, w: -PI / 2 };
const OPP = { s: 'n', n: 's', e: 'w', w: 'e' };

// a batch of geometry merged into one mesh: positions, normals, vertex colours, atlas uvs
class Batch {
  constructor(){ this.p = []; this.n = []; this.c = []; this.u = []; }
  put(g, m, hex, rect){
    const pos = g.attributes.position.array, nor = g.attributes.normal ? g.attributes.normal.array : null, uv = g.attributes.uv ? g.attributes.uv.array : null;
    const col = lc(hex === undefined || hex === null ? 0xffffff : hex), e = m.elements;
    tN.getNormalMatrix(m);
    const wu = AT.white.cu, wv = AT.white.cv;
    for (let i = 0, k = 0; i < pos.length; i += 3, k += 2) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      this.p.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      if (nor) { tV.set(nor[i], nor[i + 1], nor[i + 2]).applyMatrix3(tN).normalize(); this.n.push(tV.x, tV.y, tV.z); } else this.n.push(0, 1, 0);
      this.c.push(col[0], col[1], col[2]);
      if (rect && uv) this.u.push(rect.u0 + uv[k] * (rect.u1 - rect.u0), rect.v0 + uv[k + 1] * (rect.v1 - rect.v0));
      else this.u.push(wu, wv);
    }
    return this;
  }
  obj(g, x, y, z, sx, sy, sz, rx, ry, rz, hex, rect){ return this.put(g, T(x, y, z, sx, sy, sz, rx, ry, rz), hex, rect); }
  box(x0, x1, y0, y1, z0, z1, hex){ return this.put(B0.box, T((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0), hex); }
  rbox(x, y, z, sx, sy, sz, ry, hex, rx, rz){ return this.put(B0.box, T(x, y, z, sx, sy, sz, rx || 0, ry || 0, rz || 0), hex); }
  cyl(x, z, y0, y1, r, hex, g){ return this.put(g || B0.cyl, T(x, (y0 + y1) / 2, z, r, y1 - y0, r), hex); }
  ball(x, y, z, rx, ry, rz, hex, g){ return this.put(g || B0.ball, T(x, y, z, rx, ry, rz), hex); }
  // a flat picture: face 's' (+z), 'n' (-z), 'e' (+x), 'w' (-x) or 'u' (up; spin turns it about y)
  quad(rect, x, y, z, w, h, face, hex, spin){
    if (face === 'u') return this.put(B0.plane, T(x, y, z, w, h, 1, -PI / 2, spin || 0, 0), hex, rect);
    return this.put(B0.plane, T(x, y, z, w, h, 1, 0, FACE_RY[face], spin || 0), hex, rect);
  }
  mesh(mat, cast, parent){
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.castShadow = !!cast; m.receiveShadow = true; m.matrixAutoUpdate = !!parent;
    if (!parent) m.updateMatrix();
    (parent || HXr.scene).add(m);
    return m;
  }
}

// walls described locally: u runs along the wall, d is the distance outwards from its centre line
function WL(axis, c, s, t){ return { axis, c, s, t }; }
// a downward-facing rectangle (a ceiling) from x0..x1, z0..z1 at height y
function dquad(bt, x0, x1, z0, z1, y, hex, rect){ return bt.put(B0.plane, T((x0 + x1) / 2, y, (z0 + z1) / 2, x1 - x0, z1 - z0, 1, PI / 2, 0, 0), hex, rect); }
function faceOf(W, out){ const f = W.axis === 'x' ? (W.s < 0 ? 'n' : 's') : (W.s < 0 ? 'w' : 'e'); return out ? f : OPP[f]; }
function lbox(bt, W, u0, u1, y0, y1, d0, d1, hex){
  const a = W.c + W.s * d0, b = W.c + W.s * d1, lo = Math.min(a, b), hi = Math.max(a, b);
  if (W.axis === 'x') bt.box(u0, u1, y0, y1, lo, hi, hex); else bt.box(lo, hi, y0, y1, u0, u1, hex);
}
function lq(bt, W, rect, u, y, d, w, h, out, hex){
  const p = W.c + W.s * d;
  if (W.axis === 'x') bt.quad(rect, u, y, p, w, h, faceOf(W, out), hex); else bt.quad(rect, p, y, u, w, h, faceOf(W, out), hex);
}
function lobj(bt, W, g, u, y, d, sx, sy, sz, out, hex, rect){
  const p = W.c + W.s * d, ry = FACE_RY[faceOf(W, out)];
  if (W.axis === 'x') bt.obj(g, u, y, p, sx, sy, sz, 0, ry, 0, hex, rect); else bt.obj(g, p, y, u, sx, sy, sz, 0, ry, 0, hex, rect);
}

// ------------------------------------------------------------------ the atlas: every label, sign and poster in one texture
function drawAcorn(c, x, y, s, nut, cap){
  c.save(); c.translate(x, y);
  c.fillStyle = cap; c.fillRect(-s * 0.05, -s * 0.62, s * 0.1, s * 0.22);
  c.fillStyle = nut; c.beginPath(); c.moveTo(-s * 0.4, -s * 0.12);
  c.bezierCurveTo(-s * 0.44, s * 0.35, -s * 0.12, s * 0.55, 0, s * 0.64);
  c.bezierCurveTo(s * 0.12, s * 0.55, s * 0.44, s * 0.35, s * 0.4, -s * 0.12); c.closePath(); c.fill();
  c.fillStyle = cap; c.beginPath(); c.ellipse(0, -s * 0.13, s * 0.5, s * 0.32, 0, PI, 0); c.quadraticCurveTo(0, s * 0.04, -s * 0.5, -s * 0.13); c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.18)'; c.lineWidth = Math.max(1, s * 0.03);
  for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(i * s * 0.16 - s * 0.1, -s * 0.38); c.lineTo(i * s * 0.16 + s * 0.1, -s * 0.06); c.stroke(); }
  c.fillStyle = 'rgba(255,255,255,0.28)'; c.beginPath(); c.ellipse(-s * 0.17, s * 0.15, s * 0.07, s * 0.18, 0.2, 0, TAU); c.fill();
  c.restore();
}
function tx(c, s, x, y, font, fill, align, maxW){
  c.font = font; c.fillStyle = fill; c.textAlign = align || 'center'; c.textBaseline = 'middle';
  if (maxW) c.fillText(s, x, y, maxW); else c.fillText(s, x, y);
}
function frame(c, w, h, bw, col){ c.strokeStyle = col; c.lineWidth = bw; c.strokeRect(bw / 2, bw / 2, w - bw, h - bw); }
function plaque(text, bg, fg, font){
  return (c, w, h) => { c.fillStyle = bg; c.fillRect(0, 0, w, h); frame(c, w, h, 4, fg); tx(c, text, w / 2, h / 2 + 1, font, fg, 'center', w - 16); };
}
function hand(sz){ return 'bold ' + sz + 'px "Comic Sans MS", "Segoe Print", cursive'; }
const SERIF = (sz, b) => (b === false ? '' : 'bold ') + sz + 'px Georgia, "Times New Roman", serif';
const SANS = (sz) => 'bold ' + sz + 'px "Trebuchet MS", "Segoe UI", sans-serif';

function atlasItems(){
  const G = '#244a39', GOLD = '#f0c75a', CREAM = '#f3ead6';
  const L = [];
  const add = (name, w, h, fn, bg) => L.push({ name, w, h, fn, bg });
  add('white', 16, 16, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  // ---- bank
  add('bankSign', 1024, 120, (c, w, h) => {
    c.fillStyle = G; c.fillRect(0, 0, w, h); frame(c, w, h, 6, '#c9a24a'); frame(c, w, h, 16, 'rgba(0,0,0,0)');
    c.strokeStyle = 'rgba(240,199,90,0.5)'; c.lineWidth = 2; c.strokeRect(14, 14, w - 28, h - 28);
    tx(c, 'ACORN  BANK', w / 2 + 2, h / 2 + 4, SERIF(80), '#6b4c12');
    tx(c, 'ACORN  BANK', w / 2, h / 2 + 2, SERIF(80), GOLD);
    drawAcorn(c, 70, h / 2 + 4, 62, '#e0b24c', '#8a6420'); drawAcorn(c, w - 70, h / 2 + 4, 62, '#e0b24c', '#8a6420');
  });
  add('banner', 1024, 96, (c, w, h) => {
    c.fillStyle = G; c.fillRect(0, 0, w, h); c.fillStyle = '#c9a24a'; c.fillRect(0, 6, w, 3); c.fillRect(0, h - 9, w, 3);
    tx(c, 'SAVING FOR WINTER SINCE 1923', w / 2, h / 2 + 2, SERIF(46), GOLD, 'center', w - 180);
    drawAcorn(c, 46, h / 2 + 3, 46, '#e0b24c', '#8a6420'); drawAcorn(c, w - 46, h / 2 + 3, 46, '#e0b24c', '#8a6420');
  });
  add('emblem', 256, 256, (c, w, h) => {
    c.fillStyle = '#e8e1d2'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c9a24a'; c.beginPath(); c.arc(128, 128, 122, 0, TAU); c.fill();
    c.fillStyle = G; c.beginPath(); c.arc(128, 128, 106, 0, TAU); c.fill();
    c.strokeStyle = '#e6c066'; c.lineWidth = 2; c.beginPath(); c.arc(128, 128, 96, 0, TAU); c.stroke();
    drawAcorn(c, 128, 124, 120, '#e8b84e', '#9a6e22');
    tx(c, '1923', 128, 206, SERIF(22), GOLD);
  });
  add('flag', 256, 160, (c, w, h) => {
    c.fillStyle = '#2b5a44'; c.fillRect(0, 0, w, h); c.fillStyle = '#d9ad4a'; c.fillRect(0, 10, w, 8); c.fillRect(0, h - 18, w, 8);
    c.fillStyle = '#f3ead6'; c.beginPath(); c.arc(w / 2, h / 2, 44, 0, TAU); c.fill();
    drawAcorn(c, w / 2, h / 2 + 2, 66, '#c98a2f', '#6e4a1e');
  });
  add('est', 512, 64, plaque('EST. 1923  ·  SAVINGS & LOANS', '#e9e2d2', '#5a4a2a', SERIF(30)));
  for (let i = 1; i <= 3; i++) add('teller' + i, 256, 64, plaque('TELLER ' + i, G, GOLD, SERIF(34)));
  add('nextWin', 256, 96, (c, w, h) => { c.fillStyle = CREAM; c.fillRect(0, 0, w, h); frame(c, w, h, 5, '#8a2c2c'); tx(c, 'NEXT WINDOW,', w / 2, 34, SERIF(28), '#8a2c2c'); tx(c, 'PLEASE →', w / 2, 66, SERIF(28), '#8a2c2c'); });
  const names = ['H. NUTLEY', 'P. PECANSKI', 'W. WALNUTT'];
  names.forEach((n, i) => add('name' + i, 256, 48, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#d8b55c'); gr.addColorStop(1, '#9a7a30');
    c.fillStyle = gr; c.fillRect(0, 0, w, h); tx(c, n, w / 2, h / 2 + 1, SERIF(28), '#2b2111');
  }));
  add('portrait', 256, 320, (c, w, h) => {
    c.fillStyle = '#b8913f'; c.fillRect(0, 0, w, h); c.fillStyle = '#8a6a2a'; c.fillRect(12, 12, w - 24, h - 24);
    const gr = c.createRadialGradient(128, 130, 20, 128, 150, 170); gr.addColorStop(0, '#6e3a2e'); gr.addColorStop(1, '#2c1611');
    c.fillStyle = gr; c.fillRect(20, 20, w - 40, h - 70);
    // the founder: an old squirrel in a top hat with a monocle
    c.fillStyle = '#7a4320'; c.beginPath(); c.moveTo(196, 250); c.bezierCurveTo(250, 200, 230, 70, 180, 60); c.bezierCurveTo(215, 110, 215, 190, 176, 250); c.fill();
    c.fillStyle = '#1f2a44'; c.beginPath(); c.ellipse(128, 262, 86, 60, 0, PI, 0); c.fill();
    c.fillStyle = '#f2ece0'; c.beginPath(); c.moveTo(108, 206); c.lineTo(128, 250); c.lineTo(148, 206); c.fill();
    c.fillStyle = '#b5542a'; c.beginPath(); c.moveTo(118, 214); c.lineTo(128, 226); c.lineTo(138, 214); c.lineTo(128, 210); c.fill();
    c.fillStyle = '#a8612f'; c.beginPath(); c.ellipse(128, 160, 50, 52, 0, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(90, 114, 13, 22, -0.4, 0, TAU); c.ellipse(166, 114, 13, 22, 0.4, 0, TAU); c.fill();
    c.fillStyle = '#efdcc0'; c.beginPath(); c.ellipse(128, 180, 30, 26, 0, 0, TAU); c.fill();
    c.fillStyle = '#1a1210'; c.beginPath(); c.arc(110, 152, 6, 0, TAU); c.arc(146, 152, 6, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(128, 172, 7, 5, 0, 0, TAU); c.fill();
    c.strokeStyle = '#e6c066'; c.lineWidth = 3; c.beginPath(); c.arc(146, 152, 12, 0, TAU); c.stroke(); c.beginPath(); c.moveTo(156, 160); c.lineTo(162, 200); c.stroke();
    c.strokeStyle = '#efdcc0'; c.lineWidth = 2; c.beginPath(); c.moveTo(112, 182); c.lineTo(80, 176); c.moveTo(112, 186); c.lineTo(80, 190); c.moveTo(144, 182); c.lineTo(176, 176); c.moveTo(144, 186); c.lineTo(176, 190); c.stroke();
    c.fillStyle = '#16161a'; c.fillRect(94, 62, 68, 56); c.fillRect(80, 112, 96, 10); c.fillStyle = '#6a1e1e'; c.fillRect(94, 100, 68, 9);
    c.fillStyle = '#d9b456'; c.fillRect(48, h - 44, w - 96, 26); tx(c, 'SIR ARCHIBALD ACORN', w / 2, h - 30, SERIF(15), '#2b2111', 'center', w - 104);
  });
  add('clock', 128, 128, (c, w, h) => {
    c.fillStyle = '#5a4520'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c9a24a'; c.beginPath(); c.arc(64, 64, 63, 0, TAU); c.fill();
    c.fillStyle = '#f7f2e6'; c.beginPath(); c.arc(64, 64, 54, 0, TAU); c.fill();
    c.fillStyle = '#2b2620';
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; c.save(); c.translate(64 + Math.sin(a) * 46, 64 - Math.cos(a) * 46); c.rotate(a); c.fillRect(-2, -5, 4, i % 3 ? 7 : 11); c.restore(); }
    c.strokeStyle = '#2b2620'; c.lineCap = 'round';
    c.lineWidth = 5; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 - 22, 64 - 14); c.stroke();
    c.lineWidth = 3; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 + 30, 64 - 24); c.stroke();
    c.fillStyle = '#b0402c'; c.beginPath(); c.arc(64, 64, 4, 0, TAU); c.fill();
    tx(c, 'ACORN', 64, 88, SERIF(11), '#6a5a3a');
  });
  for (const [k, t] of [['info', 'INFORMATION'], ['manager', 'MANAGER'], ['loans', 'LOANS'], ['staff', 'STAFF ONLY'], ['vaultPl', 'VAULT']]) {
    add(k, 256, 56, (c, w, h) => {
      const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#dcbc66'); gr.addColorStop(1, '#a5832f');
      c.fillStyle = gr; c.fillRect(0, 0, w, h); frame(c, w, h, 3, '#6a5220'); tx(c, t, w / 2, h / 2 + 2, SERIF(30), '#2b2111', 'center', w - 20);
    });
  }
  add('note', 256, 128, (c, w, h) => {
    c.fillStyle = '#b5d8a4'; c.fillRect(0, 0, w, h); frame(c, w, h, 6, '#4f7f4a');
    c.strokeStyle = '#6f9c63'; c.lineWidth = 2; c.strokeRect(14, 14, w - 28, h - 28);
    c.fillStyle = '#e8f1dc'; c.beginPath(); c.ellipse(128, 64, 34, 40, 0, 0, TAU); c.fill();
    drawAcorn(c, 128, 66, 52, '#8a6a3a', '#4f3a1e');
    tx(c, '100', 34, 32, SERIF(22), '#2f5a2c'); tx(c, '100', w - 34, h - 30, SERIF(22), '#2f5a2c');
    tx(c, 'ACORN NOTE', 62, h - 28, SERIF(13), '#2f5a2c'); tx(c, 'ONE HUNDRED', w - 62, 30, SERIF(13), '#2f5a2c');
  });
  add('rates', 256, 320, (c, w, h) => {
    c.fillStyle = '#f4ecd8'; c.fillRect(0, 0, w, h); c.fillStyle = G; c.fillRect(0, 0, w, 64); frame(c, w, h, 6, '#c9a24a');
    tx(c, "TODAY'S RATES", w / 2, 34, SERIF(28), GOLD);
    const rows = [['Acorn Savings', '3.5%'], ['Winter Fund', '4.2%'], ['Hollow Loan', '6.9%'], ['Seed Capital', '2.1%']];
    rows.forEach(([a, b], i) => { tx(c, a, 22, 96 + i * 42, SERIF(19, false), '#2b2111', 'left'); tx(c, b, w - 22, 96 + i * 42, SERIF(22), '#8a2c2c', 'right'); c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(20, 114 + i * 42, w - 40, 2); });
    tx(c, 'Your nuts are safe', w / 2, 270, SERIF(18, false), '#2b5a44'); tx(c, 'with us!', w / 2, 294, SERIF(18, false), '#2b5a44');
  });
  add('monitor', 128, 96, (c, w, h) => {
    c.fillStyle = '#2d5f78'; c.fillRect(0, 0, w, h); c.fillStyle = '#d9b456'; c.fillRect(0, 0, w, 16); tx(c, 'ACORN OS', 40, 9, SANS(10), '#2b2111');
    c.fillStyle = '#9fd0e6'; for (let i = 0; i < 5; i++) c.fillRect(10, 26 + i * 13, 50 + (i * 37) % 50, 6);
    c.fillStyle = '#f3ead6'; c.fillRect(84, 28, 34, 52);
  });
  add('atm', 128, 192, (c, w, h) => {
    c.fillStyle = '#3a4046'; c.fillRect(0, 0, w, h); c.fillStyle = G; c.fillRect(0, 0, w, 34); tx(c, 'ACORN ATM', w / 2, 18, SERIF(17), GOLD);
    c.fillStyle = '#1b2a33'; c.fillRect(14, 44, w - 28, 62); c.fillStyle = '#7fc2d8'; c.fillRect(18, 48, w - 36, 54);
    tx(c, 'WELCOME!', w / 2, 66, SANS(13), '#1b2a33'); tx(c, 'insert nut', w / 2, 86, SANS(11), '#1b2a33');
    c.fillStyle = '#c9ccd2'; for (let r = 0; r < 4; r++) for (let q = 0; q < 3; q++) c.fillRect(30 + q * 24, 118 + r * 15, 18, 11);
    c.fillStyle = '#111'; c.fillRect(30, h - 14, w - 60, 5);
  });
  add('wait', 256, 64, plaque('PLEASE WAIT HERE', '#e9dcc0', '#5a2a2a', SERIF(28)));
  add('van', 512, 128, (c, w, h) => {
    c.fillStyle = '#2f5a44'; c.fillRect(0, 0, w, h);
    drawAcorn(c, 70, 66, 90, '#e0b24c', '#8a6420');
    tx(c, 'ACORN BANK', 300, 50, SERIF(54), GOLD); tx(c, 'SECURE TRANSPORT', 300, 98, SANS(24), '#f3ead6');
  });
  add('sack', 256, 128, (c, w, h) => {
    c.fillStyle = '#c4a46c'; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(90,60,20,0.25)'; c.lineWidth = 1;
    for (let i = 0; i < w; i += 5) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, h); c.stroke(); }
    for (let j = 0; j < h; j += 5) { c.beginPath(); c.moveTo(0, j); c.lineTo(w, j); c.stroke(); }
    for (const x of [64, 192]) { tx(c, '$', x, 70, SERIF(64), '#2f6a35'); }
  });
  add('mono', 128, 64, plaque('NO DEPOSIT, NO RETURN', '#e9e2d2', '#5a4a2a', SERIF(12)));
  add('goldPl', 256, 56, plaque('THE GOLDEN ACORN', '#2b2b2b', GOLD, SERIF(26)));
  // ---- house
  add('poster1', 256, 384, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#2f5468'); gr.addColorStop(0.62, '#c9824a'); gr.addColorStop(1, '#e8b765');
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f4e6c8'; c.beginPath(); c.arc(190, 150, 34, 0, TAU); c.fill();
    c.fillStyle = '#1f2a33'; c.fillRect(40, 220, 176, 100); c.beginPath(); c.moveTo(30, 222); c.lineTo(128, 176); c.lineTo(226, 222); c.fill();
    c.fillStyle = '#2f3d48'; for (let i = 0; i < 5; i++) c.fillRect(54 + i * 33, 232, 14, 80);
    c.fillStyle = '#ffd27a'; c.fillRect(118, 280, 20, 40);
    // two masked squirrels peeking over the roofline
    for (const [x, f] of [[86, '#c8692a'], [170, '#8d9099']]) {
      c.fillStyle = f; c.beginPath(); c.arc(x, 186, 18, 0, TAU); c.fill(); c.beginPath(); c.arc(x - 12, 168, 6, 0, TAU); c.arc(x + 12, 168, 6, 0, TAU); c.fill();
      c.fillStyle = '#16161a'; c.fillRect(x - 17, 180, 34, 9); c.fillStyle = '#fff'; c.fillRect(x - 10, 182, 5, 5); c.fillRect(x + 5, 182, 5, 5);
    }
    tx(c, 'THE GREAT', w / 2, 38, SERIF(26), '#f4e6c8');
    tx(c, 'ACORN', w / 2, 78, SERIF(52), '#ffd27a'); tx(c, 'CAPER', w / 2, 124, SERIF(52), '#ffd27a');
    tx(c, 'COMING THIS WINTER', w / 2, 350, SANS(18), '#2b2111');
  });
  add('poster2', 256, 320, (c, w, h) => {
    c.fillStyle = '#a9cfe0'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(0, h - 70, w, 70);
    c.fillStyle = '#6b4423'; c.fillRect(0, 34, w, 16);
    c.fillStyle = '#4f9a3a'; c.beginPath(); c.ellipse(40, 34, 30, 14, 0, 0, TAU); c.ellipse(220, 44, 34, 14, 0, 0, TAU); c.fill();
    c.fillStyle = '#c8692a'; c.beginPath(); c.ellipse(128, 150, 34, 46, 0, 0, TAU); c.fill();
    c.beginPath(); c.moveTo(150, 180); c.bezierCurveTo(230, 190, 220, 90, 180, 110); c.bezierCurveTo(200, 130, 190, 170, 150, 160); c.fill();
    c.fillStyle = '#c8692a'; c.fillRect(104, 46, 12, 70); c.fillRect(140, 46, 12, 70);
    c.beginPath(); c.arc(128, 118, 26, 0, TAU); c.fill();
    c.fillStyle = '#f6e2bf'; c.beginPath(); c.ellipse(128, 160, 20, 28, 0, 0, TAU); c.fill();
    c.fillStyle = '#16161a'; c.beginPath(); c.arc(118, 114, 4, 0, TAU); c.arc(138, 114, 4, 0, TAU); c.fill();
    tx(c, 'HANG IN', w / 2, h - 48, SERIF(30), '#2b2111'); tx(c, 'THERE!', w / 2, h - 18, SERIF(30), '#2b2111');
  });
  add('calendar', 256, 320, (c, w, h) => {
    c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#cfe2ee'; c.fillRect(10, 18, w - 20, 120);
    c.fillStyle = '#fbf8f0'; c.fillRect(10, 110, w - 20, 28);
    c.fillStyle = '#3f7a4a'; for (const [x, s] of [[60, 50], [120, 70], [190, 56]]) { c.beginPath(); c.moveTo(x, 118 - s); c.lineTo(x - s * 0.45, 118); c.lineTo(x + s * 0.45, 118); c.fill(); }
    c.fillStyle = '#444'; for (let i = 0; i < 8; i++) { c.beginPath(); c.arc(24 + i * 30, 8, 4, 0, TAU); c.fill(); }
    tx(c, 'DECEMBER', w / 2, 156, SERIF(26), '#b0402c');
    const days = 'SMTWTFS'; for (let i = 0; i < 7; i++) tx(c, days[i], 22 + i * 35, 180, SANS(12), '#666');
    let d = 1; for (let r = 0; r < 5; r++) for (let q = 0; q < 7; q++) { const cell = r * 7 + q - 2; if (cell < 0 || d > 31) continue; tx(c, String(d), 22 + q * 35, 202 + r * 24, SANS(14), '#333'); if (d === 1) { c.strokeStyle = '#d42a2a'; c.lineWidth = 3; c.beginPath(); c.ellipse(22 + q * 35, 202 + r * 24, 15, 12, 0, 0, TAU); c.stroke(); } d++; }
    c.save(); c.translate(150, 196); c.rotate(-0.12); tx(c, 'RENT!!!', 0, 0, hand(26), '#d42a2a'); c.restore();
    c.strokeStyle = '#d42a2a'; c.lineWidth = 2; c.beginPath(); c.moveTo(104, 198); c.lineTo(124, 196); c.stroke();
    c.save(); c.translate(180, 300); c.rotate(-0.08); tx(c, 'heist? :)', 0, 0, hand(14), '#2a4ad4'); c.restore();
  });
  add('jar', 128, 64, (c, w, h) => { c.fillStyle = '#e8d6a8'; c.fillRect(0, 0, w, h); frame(c, w, h, 3, '#8a6a3a'); tx(c, 'ACORNS', w / 2, h / 2 + 1, hand(24), '#5a3a1a'); c.fillStyle = '#c0392b'; c.fillRect(20, h - 14, w - 40, 3); });
  add('pizza', 256, 256, (c, w, h) => {
    c.fillStyle = '#d8b98a'; c.fillRect(0, 0, w, h); c.strokeStyle = 'rgba(90,60,30,0.3)'; c.lineWidth = 3; c.strokeRect(10, 10, w - 20, h - 20);
    c.fillStyle = 'rgba(140,90,40,0.25)'; c.beginPath(); c.ellipse(70, 190, 30, 20, 0.4, 0, TAU); c.ellipse(196, 70, 18, 12, 0, 0, TAU); c.fill();
    c.fillStyle = '#b8463a'; c.beginPath(); c.arc(128, 116, 66, 0, TAU); c.fill(); c.fillStyle = '#f3ead6'; c.beginPath(); c.arc(128, 116, 56, 0, TAU); c.fill();
    c.fillStyle = '#b8463a'; c.beginPath(); c.arc(128, 116, 48, 0, TAU); c.fill();
    tx(c, "NUTTY'S", 128, 106, SERIF(28), '#f3ead6'); tx(c, 'PIZZA', 128, 136, SANS(18), '#f3ead6');
    tx(c, 'HOT & CRUNCHY', 128, 216, SANS(16), '#6a3a1a');
  });
  add('tv', 256, 192, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#4f86a6'); gr.addColorStop(1, '#2d5a75'); c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,230,150,0.35)'; c.beginPath(); c.arc(128, 78, 52, 0, TAU); c.fill();
    drawAcorn(c, 128, 80, 70, '#ffcf3a', '#b07a00');
    c.fillStyle = '#b8463a'; c.fillRect(0, 140, w, 34); tx(c, 'ACORN BANK GOLD: RECORD HIGH', w / 2, 158, SANS(15), '#fff', 'center', w - 16);
    c.fillStyle = '#d42a2a'; c.fillRect(10, 10, 46, 20); tx(c, 'LIVE', 33, 21, SANS(13), '#fff');
    c.fillStyle = 'rgba(255,255,255,0.06)'; for (let y = 0; y < h; y += 4) c.fillRect(0, y, w, 1);
  });
  add('plan', 384, 256, (c, w, h) => {
    c.fillStyle = '#b98a58'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(80,50,20,0.25)'; for (let i = 0; i < 260; i++) { const x = (i * 97) % w, y = (i * 61) % h; c.fillRect(x, y, 2, 2); }
    frame(c, w, h, 10, '#7a5532');
    c.fillStyle = '#2f5f9a'; c.fillRect(28, 26, 150, 110); c.strokeStyle = '#e8f0ff'; c.lineWidth = 2; c.strokeRect(40, 38, 126, 86); c.beginPath(); c.moveTo(100, 38); c.lineTo(100, 124); c.moveTo(40, 80); c.lineTo(100, 80); c.stroke();
    c.beginPath(); c.arc(140, 80, 12, 0, TAU); c.stroke(); tx(c, 'VAULT', 140, 104, SANS(10), '#e8f0ff');
    c.fillStyle = '#f8f6f0'; c.fillRect(210, 30, 120, 90); c.fillStyle = '#d8d2c4'; c.fillRect(220, 40, 100, 60); c.fillStyle = '#a8a296'; for (let i = 0; i < 4; i++) c.fillRect(228 + i * 24, 58, 8, 40); c.beginPath(); c.moveTo(220, 58); c.lineTo(270, 40); c.lineTo(320, 58); c.fill();
    c.fillStyle = '#f6e27a'; c.fillRect(46, 160, 92, 64); tx(c, 'GUARDS: 3', 92, 180, hand(14), '#333'); tx(c, 'nap @ 2?', 92, 204, hand(14), '#333');
    c.fillStyle = '#f8f6f0'; c.fillRect(232, 150, 96, 80); c.fillStyle = '#888'; c.beginPath(); c.arc(280, 182, 18, 0, TAU); c.fill(); c.fillRect(262, 200, 36, 22); tx(c, '???', 280, 182, SANS(14), '#fff');
    c.strokeStyle = '#d42a2a'; c.lineWidth = 2; c.beginPath(); c.moveTo(150, 60); c.lineTo(250, 40); c.moveTo(140, 80); c.lineTo(280, 160); c.moveTo(92, 164); c.lineTo(160, 90); c.moveTo(280, 160); c.lineTo(92, 164); c.stroke();
    for (const [x, y, col] of [[150, 60, '#d42a2a'], [250, 40, '#2a6ad4'], [280, 160, '#d4a12a'], [92, 164, '#2ad46a'], [140, 80, '#d42a2a']]) { c.fillStyle = col; c.beginPath(); c.arc(x, y, 5, 0, TAU); c.fill(); }
  });
  add('blueprint', 256, 192, (c, w, h) => {
    c.fillStyle = '#2f5f9a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(232,240,255,0.25)'; c.lineWidth = 1; for (let i = 0; i < w; i += 16) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, h); c.stroke(); } for (let j = 0; j < h; j += 16) { c.beginPath(); c.moveTo(0, j); c.lineTo(w, j); c.stroke(); }
    c.strokeStyle = '#e8f0ff'; c.lineWidth = 3; c.strokeRect(24, 30, 208, 130); c.beginPath(); c.moveTo(150, 30); c.lineTo(150, 160); c.moveTo(100, 50); c.lineTo(100, 140); c.stroke();
    c.beginPath(); c.arc(150, 95, 14, 0, TAU); c.stroke(); tx(c, 'ACORN BANK', w / 2, 16, SANS(14), '#e8f0ff'); tx(c, 'X', 190, 95, SANS(26), '#ff7a6a');
  });
  add('safeBrand', 256, 64, (c, w, h) => { c.fillStyle = '#2b4536'; c.fillRect(0, 0, w, h); tx(c, 'NutGuard', w / 2, 28, 'italic ' + SERIF(36), '#e0b850'); tx(c, 'FIREPROOF · SQUIRREL-PROOF', w / 2, 54, SANS(10), '#c9a24a'); });
  add('houseNo', 128, 64, (c, w, h) => { c.fillStyle = '#f7f3ea'; c.fillRect(0, 0, w, h); frame(c, w, h, 4, '#3f6b4f'); tx(c, 'No. 7', w / 2, h / 2 + 2, SERIF(32), '#2b2111'); });
  add('mat', 256, 128, (c, w, h) => { c.fillStyle = '#b0874f'; c.fillRect(0, 0, w, h); frame(c, w, h, 12, '#6a4a2a'); tx(c, 'WELCOME', w / 2, 52, SERIF(40), '#4a2e14'); tx(c, '(ish)', w / 2, 92, hand(26), '#4a2e14'); });
  add('mailName', 256, 64, (c, w, h) => { c.fillStyle = '#3c6fb0'; c.fillRect(0, 0, w, h); tx(c, 'THE CREW', w / 2, h / 2 + 2, SANS(34), '#f7f3ea'); });
  add('fridgeNote', 128, 128, (c, w, h) => { c.fillStyle = '#f6e27a'; c.fillRect(0, 0, w, h); tx(c, 'BUY', w / 2, 30, hand(22), '#333'); tx(c, 'ACORNS!!', w / 2, 60, hand(22), '#333'); drawAcorn(c, w / 2, 98, 36, '#b8732f', '#6e4a26'); });
  add('notice', 128, 160, (c, w, h) => {
    c.fillStyle = '#fbfaf6'; c.fillRect(0, 0, w, h); tx(c, 'FINAL', w / 2, 20, SANS(20), '#c0392b'); tx(c, 'NOTICE', w / 2, 42, SANS(20), '#c0392b');
    c.fillStyle = '#bbb'; for (let i = 0; i < 5; i++) c.fillRect(14, 62 + i * 12, w - 28 - (i % 2) * 20, 4);
    c.save(); c.translate(64, 130); c.rotate(-0.25); c.strokeStyle = '#c0392b'; c.lineWidth = 3; c.strokeRect(-46, -16, 92, 32); tx(c, 'RENT DUE', 0, 1, SANS(16), '#c0392b'); c.restore();
  });
  add('cereal', 128, 160, (c, w, h) => {
    c.fillStyle = '#d9823b'; c.fillRect(0, 0, w, h); c.fillStyle = '#f3ead6'; c.beginPath(); c.ellipse(64, 40, 56, 30, 0, 0, TAU); c.fill();
    tx(c, "ACORN", 64, 32, SERIF(22), '#8a3a1a'); tx(c, "O's", 64, 54, SERIF(20), '#8a3a1a');
    c.fillStyle = '#fff'; c.beginPath(); c.ellipse(64, 118, 40, 18, 0, 0, PI); c.fill(); c.fillStyle = '#c9923a'; for (let i = 0; i < 7; i++) { c.beginPath(); c.arc(36 + i * 9, 116 - (i % 2) * 4, 5, 0, TAU); c.fill(); }
  });
  add('crate', 256, 128, (c, w, h) => { c.fillStyle = '#c79a5e'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(90,50,20,0.25)'; c.fillRect(0, 40, w, 3); c.fillRect(0, 86, w, 3); tx(c, 'FRAGILE', w / 2, 46, 'bold 44px Impact, "Arial Black", sans-serif', 'rgba(140,40,30,0.85)'); tx(c, 'NUTS ↑ THIS SIDE UP', w / 2, 96, SANS(16), 'rgba(60,40,20,0.8)'); });
  add('photo', 128, 96, (c, w, h) => {
    c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, w, h); c.fillStyle = '#9fc6dc'; c.fillRect(8, 8, w - 16, h - 26); c.fillStyle = '#6aa04a'; c.fillRect(8, 56, w - 16, 14);
    for (const [x, f] of [[46, '#c8692a'], [82, '#8d9099']]) { c.fillStyle = f; c.beginPath(); c.arc(x, 40, 13, 0, TAU); c.fill(); c.fillRect(x - 10, 50, 20, 14); }
    tx(c, 'us :)', w / 2, h - 9, hand(11), '#555');
  });
  add('records', 128, 128, (c, w, h) => { c.fillStyle = '#1b1b1f'; c.fillRect(0, 0, w, h); c.fillStyle = '#c0392b'; c.beginPath(); c.arc(64, 64, 22, 0, TAU); c.fill(); c.strokeStyle = 'rgba(255,255,255,0.12)'; for (let r = 28; r < 62; r += 5) { c.beginPath(); c.arc(64, 64, r, 0, TAU); c.stroke(); } });
  return L;
}
function buildAtlas(){
  const low = HXr.quality === 'low', K = low ? 0.5 : 1, W = 2048, H = 2048;
  const items = atlasItems().sort((a, b) => b.h - a.h);
  const pad = 4; let x = 0, y = 0, rowH = 0;
  for (const it of items) {
    if (x + it.w + pad * 2 > W) { x = 0; y += rowH; rowH = 0; }
    it.x = x + pad; it.y = y + pad; x += it.w + pad * 2; rowH = Math.max(rowH, it.h + pad * 2);
  }
  const cv = document.createElement('canvas'); cv.width = W * K; cv.height = H * K;
  const c = cv.getContext('2d'); c.scale(K, K); c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
  const reg = {};
  for (const it of items) {
    c.save(); c.beginPath(); c.rect(it.x, it.y, it.w, it.h); c.clip(); c.translate(it.x, it.y);
    try { it.fn(c, it.w, it.h); } catch (e) { /* a missing font must not break the build */ }
    c.restore();
    const in1 = 1.5;
    reg[it.name] = { u0: (it.x + in1) / W, u1: (it.x + it.w - in1) / W, v0: 1 - (it.y + it.h - in1) / H, v1: 1 - (it.y + in1) / H };
  }
  const wr = reg.white; wr.cu = (wr.u0 + wr.u1) / 2; wr.cv = (wr.v0 + wr.v1) / 2;
  const tex = new THREE.CanvasTexture(cv); tex.encoding = THREE.sRGBEncoding;
  tex.anisotropy = Math.min(4, HXr.renderer.capabilities.getMaxAnisotropy ? HXr.renderer.capabilities.getMaxAnisotropy() : 1);
  AT = { tex, reg, white: wr };
}
function bankFloorTex(){
  const cv = document.createElement('canvas'); cv.width = cv.height = 512; const c = cv.getContext('2d');
  c.fillStyle = '#ece3cf'; c.fillRect(0, 0, 512, 512);
  // marble veins
  c.strokeStyle = 'rgba(160,140,110,0.18)'; c.lineWidth = 2;
  for (let i = 0; i < 14; i++) { c.beginPath(); let px = (i * 151) % 512, py = (i * 89) % 512; c.moveTo(px, py); for (let k = 0; k < 4; k++) { px += 40 + (i * k * 13) % 50; py += ((i + k) % 3 - 1) * 40; c.lineTo(px, py); } c.stroke(); }
  c.fillStyle = '#d9cdb4'; for (let i = 0; i <= 2; i++) { c.fillRect(i * 256 - 3, 0, 6, 512); c.fillRect(0, i * 256 - 3, 512, 6); }
  const dia = (x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill(); };
  for (const [x, y] of [[0, 0], [256, 0], [512, 0], [0, 256], [256, 256], [512, 256], [0, 512], [256, 512], [512, 512]]) { dia(x, y, 46, '#c9a24a'); dia(x, y, 40, '#2f5a46'); dia(x, y, 14, '#c9a24a'); }
  for (const [x, y] of [[128, 128], [384, 128], [128, 384], [384, 384]]) { dia(x, y, 10, '#b89a62'); }
  const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(8, HXr.renderer.capabilities.getMaxAnisotropy ? HXr.renderer.capabilities.getMaxAnisotropy() : 1);
  return t;
}

function setupMaterials(){
  const std = (o) => new THREE.MeshStandardMaterial(Object.assign({ vertexColors: true, flatShading: true, roughness: 0.82, metalness: 0 }, o));
  MAT = {
    A: std({ map: AT.tex }),
    flag: std({ map: AT.tex, side: THREE.DoubleSide }),
    metal: std({ metalness: 0.45, roughness: 0.38 }),
    gold: std({ metalness: 0.4, roughness: 0.32, emissive: new THREE.Color(0x4a3000), emissiveIntensity: 1 }),
    win: std({ roughness: 0.18, metalness: 0.1, emissive: new THREE.Color(0xffc477).convertSRGBToLinear(), emissiveIntensity: 0 }),
    sky: new THREE.MeshBasicMaterial({ vertexColors: true }),
    lit: new THREE.MeshBasicMaterial({ vertexColors: true, map: AT.tex }),
    glass: new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.32, roughness: 0.1, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide }),
    floor: new THREE.MeshStandardMaterial({ map: bankFloorTex(), roughness: 0.32, metalness: 0.05 })
  };
  MAT.floor.map.repeat.set(13.5 / 2, 19.6 / 2);
  MAT.sky.color.setRGB(0.62, 0.8, 0.95);
}
function setup(HX){
  if (ready) return;
  HXr = HX; THREE = HX.THREE || window.THREE;
  setupKit(); buildAtlas(); setupMaterials();
  ready = true;
}
function R(name){ return AT.reg[name]; }

// small reusable props
function treeAt(b, x, z, s, opts){
  opts = opts || {};
  const rr = HXr.rr;
  b.cyl(x, z, 0, 2.6 * s, 0.24 * s, 0x6e4a2c);
  b.obj(B0.cyl, x + 0.35 * s, 2.3 * s, z, 0.1 * s, 0.9 * s, 0.1 * s, 0, 0, -0.9, 0x6e4a2c);
  const greens = opts.greens || [0x5f9a45, 0x6dab4b, 0x568f3f];
  const n = opts.n || 5;
  for (let k = 0; k < n; k++) {
    const a = k / n * TAU + rr(-0.3, 0.3), r = k === 0 ? 0 : rr(0.7, 1.2) * s;
    b.obj(B0.blob1, x + Math.cos(a) * r, (3.2 + (k === 0 ? 0.9 : rr(-0.2, 0.5))) * s, z + Math.sin(a) * r, rr(1.1, 1.5) * s, rr(1.0, 1.3) * s, rr(1.1, 1.5) * s, rr(0, 1), rr(0, 3), 0, greens[k % greens.length]);
  }
  if (opts.acorns) for (let k = 0; k < opts.acorns; k++) {
    const a = rr(0, TAU), yy = rr(2.6, 4.2) * s, r = 1.55 * s;
    b.ball(x + Math.cos(a) * r, yy, z + Math.sin(a) * r, 0.07, 0.09, 0.07, 0x9a6a30, B0.ball6);
    b.obj(B0.cap, x + Math.cos(a) * r, yy + 0.04, z + Math.sin(a) * r, 0.08, 0.05, 0.08, 0, 0, 0, 0x5a3a1e);
  }
  if (opts.collide !== false) HXr.addBox(x - 0.3 * s, x + 0.3 * s, z - 0.3 * s, z + 0.3 * s, 3 * s);
}
function shrub(b, x, z, r, hex){ b.obj(B0.blob1, x, r * 0.8, z, r, r * 0.85, r, 0, HXr.rr(0, 3), 0, hex || 0x5a9442); }
function flower(b, x, z, h, hex){ b.box(x - 0.015, x + 0.015, 0, h, z - 0.015, z + 0.015, 0x4f8a3a); b.ball(x, h, z, 0.08, 0.06, 0.08, hex, B0.ball6); b.ball(x, h + 0.02, z, 0.03, 0.03, 0.03, 0xf2cf5b, B0.ball6); }
function acornGeo(b, x, y, z, s, nut, cap, ry){
  b.obj(B0.ball6, x, y, z, 0.13 * s, 0.16 * s, 0.13 * s, 0, ry || 0, 0, nut);
  b.obj(B0.cap, x, y + 0.06 * s, z, 0.145 * s, 0.1 * s, 0.145 * s, 0, ry || 0, 0, cap);
  b.box(x - 0.012 * s, x + 0.012 * s, y + 0.15 * s, y + 0.22 * s, z - 0.012 * s, z + 0.012 * s, cap);
}

// ================================================================== THE HOUSE
function buildHouse(HX){
  setup(HX);
  const H = HX.HOME, h = 3.2, rr = HX.rr, AB = HX.addBox, CEIL = 3.17;   // the ceiling's underside (the core's camera stops at 3.18)
  const b = new Batch(), mt = new Batch(), gw = new Batch(), sk = new Batch(), lt = new Batch(), gl = new Batch(), rf = new Batch();
  const SIDING = 0xf0d79a, SIDING_D = 0xdcc283, TRIM = 0xf7f3ea, FOUND = 0x9a948a, SHUT = 0x4f7d5c, DOOR = 0x3f6b4f;
  const LIV = 0xe8c9a2, BED = 0x9fb8c9, KIT = 0xcfe0c2, BASE = 0xf4efe4, GLASS = 0x86a6bd;
  const WF = WL('x', 76, -1, 0.3), WB = WL('x', 88, 1, 0.3), WW = WL('z', -98, -1, 0.3), WE = WL('z', -82, 1, 0.3);

  // ---------------- the lot
  b.quad(null, -90, 0.036, 90, 40, 40, 'u', 0x78a852);
  b.quad(null, -84, 0.052, 71.45, 8, 9.1, 'u', 0xb8b2a6);                         // the driveway
  for (let z = 69; z < 76; z += 2.2) b.quad(null, -84, 0.068, z, 8, 0.05, 'u', 0x9a958a);
  b.quad(null, -83.2, 0.068, 70.4, 1.4, 0.9, 'u', 0x8e897f);                       // an oil stain
  b.quad(null, -84.6, 0.068, 70.2, 0.6, 0.5, 'u', 0x8e897f, 0.6);
  // white picket fence along the street (gap for the driveway)
  const picket = (x0, x1, z) => {
    for (let x = x0 + 0.12; x < x1; x += 0.3) { b.box(x - 0.05, x + 0.05, 0, 0.85, z - 0.025, z + 0.025, TRIM); b.obj(B0.cone4, x, 0.92, z, 0.075, 0.14, 0.04, 0, PI / 4, 0, TRIM); }
    b.box(x0, x1, 0.25, 0.33, z + 0.025, z + 0.07, 0xe8e2d4); b.box(x0, x1, 0.62, 0.7, z + 0.025, z + 0.07, 0xe8e2d4);
    AB(x0, x1, z - 0.08, z + 0.1, 0.95);
  };
  picket(-109.8, -88.3, 70.2); picket(-79.7, -70.2, 70.2);
  for (const x of [-88.3, -79.7]) { b.box(x - 0.1, x + 0.1, 0, 1.15, 70.1, 70.3, TRIM); b.ball(x, 1.2, 70.2, 0.12, 0.1, 0.12, TRIM, B0.ball6); }
  // hedges round the sides and back
  const hedge = (x0, x1, z0, z1) => {
    b.box(x0, x1, 0, 1.05, z0, z1, 0x4f8a3c);
    const len = Math.max(x1 - x0, z1 - z0), along = (x1 - x0) > (z1 - z0);
    for (let s = 0.4; s < len; s += 0.9) { const px = along ? x0 + s : (x0 + x1) / 2, pz = along ? (z0 + z1) / 2 : z0 + s; b.obj(B0.blob, px, 1.05, pz, 0.55, 0.35, 0.55, 0, rr(0, 3), 0, rr(0, 1) < 0.5 ? 0x5a9744 : 0x4b8539); }
    AB(x0, x1, z0, z1, 1.2);
  };
  hedge(-110, -109.2, 70.6, 110); hedge(-70.8, -70, 70.6, 110); hedge(-109.2, -70.8, 109.2, 110);
  // the mailbox (full of bills, flag up)
  {
    const x = -79.0, z = 69.3;
    b.box(x - 0.06, x + 0.06, 0, 1.05, z - 0.06, z + 0.06, 0x7a5236);
    b.box(x - 0.2, x + 0.2, 1.05, 1.3, z - 0.3, z + 0.3, 0x3c6fb0);
    b.obj(B0.cyl, x, 1.3, z, 0.2, 0.6, 0.2, PI / 2, 0, 0, 0x3c6fb0);
    b.quad(R('mailName'), x - 0.215, 1.24, z, 0.5, 0.13, 'w'); b.quad(R('mailName'), x + 0.215, 1.24, z, 0.5, 0.13, 'e');
    b.box(x + 0.2, x + 0.23, 1.2, 1.6, z + 0.1, z + 0.14, 0xd8342c); b.box(x + 0.2, x + 0.23, 1.45, 1.6, z + 0.14, z + 0.3, 0xd8342c);
    b.quad(R('notice'), x, 1.22, z - 0.316, 0.16, 0.2, 'n', 0xffffff, 0.2);
    AB(x - 0.2, x + 0.2, z - 0.3, z + 0.3, 1.4);
  }
  // trash bins by the driveway, one with pizza boxes sticking out
  for (const [z, col] of [[73.7, 0x3f7a4a], [74.65, 0x3c6fb0]]) {
    b.box(-79.6, -78.9, 0, 1.0, z - 0.33, z + 0.33, col); b.box(-79.65, -78.85, 1.0, 1.08, z - 0.37, z + 0.37, col === 0x3f7a4a ? 0x2f5f3a : 0x2c5590);
    b.cyl(-79.62, z + 0.25, 0.1, 0.2, 0.1, 0x222222);
  }
  b.rbox(-79.25, 1.2, 73.7, 0.5, 0.06, 0.5, 0.3, 0xd8b98a, 0.5); b.quad(R('pizza'), -79.25, 1.235, 73.7, 0.48, 0.48, 'u', 0xffffff, 0.3);
  AB(-79.7, -78.8, 73.3, 75.1, 1.1);
  // a basketball hoop at the side of the driveway
  b.cyl(-78.7, 77.2, 0, 3.0, 0.07, 0x3a3f46); b.box(-78.9, -78.86, 2.6, 3.5, 76.6, 77.8, TRIM); b.box(-78.92, -78.9, 2.85, 3.2, 77.0, 77.4, 0xd8342c);
  mt.obj(B0.ring, -79.2, 2.85, 77.2, 0.26, 0.26, 0.26, PI / 2, 0, 0, 0xe06a2a);
  AB(-78.85, -78.55, 77.05, 77.35, 3);
  // the front garden: flower beds, a squirrel garden gnome, a bird bath
  b.box(-97.7, -88.3, 0, 0.12, 74.7, 75.7, 0x6a4a32);
  for (let x = -97.4; x < -88.6; x += 0.34) { if (Math.abs(x + 92) < 0.3) continue; flower(b, x + rr(-0.08, 0.08), 75.2 + rr(-0.3, 0.3), rr(0.25, 0.5), rpickC([0xe88fa8, 0xf2cf5b, 0xf7f3ea, 0xa58ad0, 0xe86f5a])); }
  for (let x = -97.2; x < -88.6; x += 1.6) shrub(b, x, 75.45, 0.32, 0x5f9a45);
  {
    const x = -95.8, z = 73.4;
    b.ball(x, 0.25, z, 0.2, 0.25, 0.18, 0x3c6fb0, B0.ball6); b.ball(x, 0.6, z, 0.16, 0.16, 0.15, 0xc8692a, B0.ball6);
    b.ball(x, 0.56, z - 0.12, 0.08, 0.06, 0.06, 0xf6e2bf, B0.ball6); b.cyl(x, z, 0.7, 1.0, 0.15, 0xd8342c, B0.cone);
    b.obj(B0.ball6, x + 0.05, 0.5, z + 0.2, 0.12, 0.3, 0.12, 0.5, 0, 0, 0xc8692a);
    b.ball(x - 0.06, 0.64, z - 0.14, 0.02, 0.02, 0.02, 0x111111, B0.ball6); b.ball(x + 0.06, 0.64, z - 0.14, 0.02, 0.02, 0.02, 0x111111, B0.ball6);
  }
  { const x = -104, z = 84; b.cyl(x, z, 0, 0.12, 0.35, 0xbab4a8); b.cyl(x, z, 0.12, 0.8, 0.12, 0xbab4a8); b.cyl(x, z, 0.8, 0.95, 0.5, 0xbab4a8, B0.frust); b.obj(B0.disc, x, 0.966, z, 0.27, 0.27, 1, -PI / 2, 0, 0, 0x7fb0c8); AB(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 0.95); }
  // the big oak (with acorns, of course) and a tire swing
  treeAt(b, -103.5, 75.5, 1.45, { acorns: 26, n: 6, greens: [0x5d9443, 0x6aa64a, 0x4f8a3c] });
  b.obj(B0.cyl, -102.2, 4.0, 75.5, 0.13, 2.4, 0.13, 0, 0, PI / 2 - 0.15, 0x6e4a2c);
  b.box(-101.42, -101.38, 1.0, 3.95, 75.48, 75.52, 0xc8b78a);
  b.obj(B0.torus, -101.4, 0.85, 75.5, 0.36, 0.36, 0.9, 0, PI / 2, 0, 0x2a2a2a);
  // back garden: vegetable patch, sunflowers, a clothesline with tiny shirts, a shed, chairs and a fire pit
  b.box(-101, -92, 0, 0.1, 96, 100.5, 0x6a4a32);
  for (let x = -100.4; x < -92.4; x += 0.8) for (let z = 96.6; z < 100.3; z += 1.1) { if (rr(0, 1) < 0.5) b.ball(x, 0.24, z, 0.22, 0.18, 0.22, rpickC([0x7fb54d, 0x9ccd5a, 0x6aa04a]), B0.blob); else { b.ball(x, 0.15, z, 0.1, 0.08, 0.1, 0xe27a2a, B0.ball6); b.obj(B0.cone4, x, 0.35, z, 0.08, 0.3, 0.08, 0, 0, 0, 0x5aa04a); } }
  for (let x = -100.5; x < -92; x += 1.2) { b.cyl(x, 101.3, 0, 1.9, 0.04, 0x4f8a3a); b.obj(B0.cyl, x, 1.95, 101.2, 0.24, 0.05, 0.24, PI / 2 - 0.2, 0, 0, 0xf2c23a); b.obj(B0.cyl, x, 1.95, 101.16, 0.11, 0.06, 0.11, PI / 2 - 0.2, 0, 0, 0x6a4020); }
  for (const x of [-97, -87]) { b.cyl(x, 92.5, 0, 2.1, 0.05, 0xd8d2c4); AB(x - 0.1, x + 0.1, 92.4, 92.6, 2); }
  b.box(-97, -87, 2.0, 2.02, 92.49, 92.51, 0xe8e8e8);
  for (const [x, col, w] of [[-95.5, 0xd8342c, 0.55], [-94.4, 0x2f6fd0, 0.55], [-93.1, 0xf2cf5b, 0.3], [-92.2, 0xf7f3ea, 0.3], [-90.8, 0x8a5aa0, 0.6]]) {
    b.box(x - w / 2, x + w / 2, 1.45, 2.0, 92.47, 92.53, col); if (w > 0.4) { b.box(x - w / 2 - 0.12, x - w / 2, 1.75, 2.0, 92.47, 92.53, col); b.box(x + w / 2, x + w / 2 + 0.12, 1.75, 2.0, 92.47, 92.53, col); }
  }
  {
    const x0 = -108.6, x1 = -103.6, z0 = 103.2, z1 = 108.6;
    b.box(x0, x1, 0, 2.5, z0, z1, 0x9b5a3c); b.box(x0 - 0.05, x0 + 0.1, 0, 2.5, z0 - 0.05, z0 + 0.1, TRIM); b.box(x1 - 0.1, x1 + 0.05, 0, 2.5, z0 - 0.05, z0 + 0.1, TRIM);
    b.box(-107.2, -105.6, 0, 2.0, z0 - 0.06, z0, 0x7a4430); b.box(-106.45, -106.35, 0, 2.0, z0 - 0.08, z0 - 0.06, TRIM);
    gw.quad(null, -104.5, 1.6, z0 - 0.025, 0.7, 0.6, 'n', GLASS); b.box(-104.9, -104.1, 1.25, 1.3, z0 - 0.12, z0, TRIM);
    b.rbox((x0 + x1) / 2, 2.85, (z0 + z1) / 2, 5.6, 0.14, 6.2, 0, 0x5a5550, -0.12);
    b.box(x0, x1, 2.5, 2.95, z0 + 0.0, z0 + 0.05, 0x9b5a3c);
    AB(x0, x1, z0, z1, 2.8);
  }
  for (const [x, z, col] of [[-85.5, 97.5, 0x2f8a8a], [-83.4, 97.8, 0xd8a03a]]) {
    b.rbox(x, 0.35, z, 0.6, 0.06, 0.6, 0.2, col); b.rbox(x, 0.6, z + 0.3, 0.6, 0.55, 0.06, 0.2, col, -0.3);
    for (const s of [-1, 1]) b.rbox(x + s * 0.28, 0.18, z, 0.04, 0.36, 0.5, 0.2, 0xdcdcdc);
  }
  b.box(-84.75, -84.15, 0, 0.42, 97.2, 97.6, 0x2f6fd0); b.box(-84.75, -84.15, 0.42, 0.48, 97.2, 97.6, 0xf7f3ea);
  for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; b.ball(-84.5 + Math.cos(a) * 0.55, 0.1, 100.2 + Math.sin(a) * 0.55, 0.16, 0.12, 0.14, 0x8a857c, B0.blob); }
  b.rbox(-84.5, 0.1, 100.2, 0.7, 0.1, 0.1, 0.5, 0x6e4a2c); b.rbox(-84.5, 0.14, 100.2, 0.7, 0.1, 0.1, -0.6, 0x6e4a2c);
  treeAt(b, -75, 104.5, 1.2); treeAt(b, -90.5, 106.5, 1.05); treeAt(b, -106.5, 94.5, 1.15); treeAt(b, -74.5, 86, 1.0, { greens: [0x7aa94a, 0x8ab958, 0x6a9a40] });

  // ---------------- the house shell
  const fl = (x0, x1, z0, z1, col) => b.quad(null, (x0 + x1) / 2, 0.052, (z0 + z1) / 2, x1 - x0, z1 - z0, 'u', col);
  // floors: wood planks in the living room and bedroom, checker tiles in the kitchen, 1.6 cm over the
  // dark sub-floor that shows in the gaps (stacked flat things are never closer than 1.5 cm: no flicker)
  const FY = 0.068;
  const planks = (x0, x1, z0, z1, cols) => { for (let z = z0; z < z1 - 0.01; z += 0.3) { let x = x0; while (x < x1 - 0.01) { const L = Math.min(x1 - x, rr(1.2, 2.6)); b.quad(null, x + L / 2, FY, z + 0.15, L - 0.015, 0.285, 'u', rpickC(cols)); x += L; } } };
  fl(H.x0, H.x1, H.z0, H.z1, 0x6a4a32);
  planks(H.x0 + 0.15, H.x1 - 0.15, 76.15, 81.85, [0xb07a4c, 0xa66f43, 0xb98554]);
  planks(-97.85, -90.15, 82.15, 87.85, [0xc49a6a, 0xb98f60, 0xcca372]);
  for (let x = -89.85, i = 0; x < -82.16; x += 0.5, i++) for (let z = 82.15, j = 0; z < 87.84; z += 0.5, j++) { const w = Math.min(0.5, -82.15 - x), d = Math.min(0.5, 87.85 - z); b.quad(null, x + w / 2, FY, z + d / 2, w, d, 'u', (i + j) % 2 ? 0xf1e8d2 : 0x7d9a7a); }
  // outside walls (the front door is a gap at x -86..-84)
  const wallBox = (x0, x1, z0, z1, col) => { b.box(x0, x1, 0, h, z0, z1, col); AB(x0, x1, z0, z1, h); };
  wallBox(-98.15, -97.85, 75.85, 88.15, SIDING); wallBox(-82.15, -81.85, 75.85, 88.15, SIDING);
  wallBox(-97.85, -86, 75.85, 76.15, SIDING); wallBox(-84, -82.15, 75.85, 76.15, SIDING);
  wallBox(-97.85, -82.15, 87.85, 88.15, SIDING);
  b.box(-86, -84, 2.35, h, 75.85, 76.15, SIDING);
  // inside walls
  wallBox(-97.85, -95, 81.85, 82.15, LIV); wallBox(-93.5, -87, 81.85, 82.15, LIV); wallBox(-85.5, -82.15, 81.85, 82.15, LIV);
  b.box(-95, -93.5, 2.25, h, 81.85, 82.15, LIV); b.box(-87, -85.5, 2.25, h, 81.85, 82.15, LIV);
  wallBox(-90.15, -89.85, 82.15, 87.85, BED);
  // the windows: [wall, u, sill height, width, height, options] (built further down; the siding stops at their frames)
  const WINS = [
    [WF, -95.6, 1.0, 1.7, 1.3, { box: true, curtain: 0xd8a03a }], [WF, -88.6, 1.0, 1.1, 1.3, { box: true, curtain: 0xd8a03a }],
    [WW, 78.8, 1.0, 1.6, 1.3, { curtain: 0xd8a03a }], [WE, 79.2, 1.0, 1.4, 1.3, { curtain: 0xd8a03a }],
    [WB, -94.6, 1.1, 1.3, 1.2, { curtain: 0x5f7fa8 }], [WB, -86.5, 1.2, 1.6, 1.0, { shutters: false, curtain: 0xe8e0d0 }],
    [WE, 85.4, 1.2, 1.4, 1.0, { curtain: 0xe8e0d0 }], [WW, 85.0, 1.1, 1.2, 1.2, { curtain: 0x5f7fa8 }]
  ];
  const FW = 0.09;   // window frame width
  // siding boards, a stone foundation, corner trims and a fascia on the outside
  for (const W of [WF, WB, WW, WE]) {
    const segs = W === WF ? [[-98.15, -86], [-84, -81.85]] : W === WB ? [[-98.15, -81.85]] : [[75.85, 88.15]];
    const holes = WINS.filter(o => o[0] === W);
    for (const [u0, u1] of segs) {
      for (let y = 0.75; y < h - 0.1; y += 0.32) {
        // a board runs along the wall, broken where a window frame is
        let cuts = [[u0, u1]];
        for (const [, u, y0, w, wh] of holes) {
          if (y + 0.05 <= y0 - FW || y >= y0 + wh + FW) continue;
          const a = u - w / 2 - FW, c = u + w / 2 + FW, next = [];
          for (const [p, q] of cuts) { if (c <= p || a >= q) { next.push([p, q]); continue; } if (a > p) next.push([p, a]); if (c < q) next.push([c, q]); }
          cuts = next;
        }
        for (const [p, q] of cuts) if (q - p > 0.02) lbox(b, W, p, q, y, y + 0.05, 0.15, 0.175, SIDING_D);
      }
      lbox(b, W, u0, u1, 0, 0.45, 0.15, 0.22, FOUND);
      lbox(b, W, u0, u1, h - 0.18, h, 0.15, 0.2, TRIM);
    }
  }
  for (const [x, z] of [[-98.15, 75.85], [-81.85, 75.85], [-98.15, 88.15], [-81.85, 88.15]]) b.box(x - 0.1, x + 0.1, 0, h, z - 0.1, z + 0.1, TRIM);
  // inside skins: wallpaper colours per room, a white skirting, a picture rail and a cornice under the ceiling.
  // Where two skins meet in a corner they overlap a little: the ones on z-running walls are a hair taller
  // (and their skirting, rail and cornice step 1.5 cm) so no two faces there share a plane.
  const skin = (W, u0, u1, d, col, rail, y0) => {
    const zx = W.axis === 'z' ? 0.015 : 0;
    y0 = y0 || 0.05;
    lbox(b, W, u0, u1, y0, h - zx, d, d - 0.02, col);
    if (y0 < 0.1) lbox(b, W, u0, u1, 0.05, 0.16 + zx, d - 0.02, d - 0.045, BASE);
    if (rail) lbox(b, W, u0, u1, 2.35 - zx, 2.4 + zx, d - 0.02, d - 0.04, BASE);
    lbox(b, W, u0, u1, CEIL - 0.13 - zx, CEIL + zx * 1.3, d - 0.02, d - 0.09, BASE);          // cornice
    lbox(b, W, u0, u1, CEIL - 0.165 - zx, CEIL - 0.13 - zx, d - 0.02, d - 0.05, BASE);         // its lower step
  };
  skin(WF, -97.85, -86, -0.15, LIV, true); skin(WF, -84, -82.15, -0.15, LIV, true); skin(WF, -86, -84, -0.15, LIV, false, 2.37);
  skin(WW, 76.15, 81.85, -0.15, LIV, true); skin(WW, 82.15, 87.85, -0.15, BED);
  skin(WE, 76.15, 81.85, -0.15, LIV, true); skin(WE, 82.15, 87.85, -0.15, KIT);
  skin(WB, -97.85, -90.15, -0.15, BED); skin(WB, -89.85, -82.15, -0.15, KIT);
  const WM = WL('x', 82, -1, 0.3), WMl = WL('x', 82, 1, 0.3);   // the middle wall, from the bedroom/kitchen and from the living room
  for (const [u0, u1] of [[-97.85, -95], [-93.5, -87], [-85.5, -82.15]]) { skin(WMl, u0, u1, -0.15, LIV, true); }
  for (const [u0, u1] of [[-95, -93.5], [-87, -85.5]]) skin(WMl, u0, u1, -0.15, LIV, false, 2.35);
  for (const [u0, u1, col] of [[-97.85, -95, BED], [-93.5, -90.15, BED], [-89.85, -87, KIT], [-85.5, -82.15, KIT]]) skin(WM, u0, u1, -0.15, col);
  for (const [u0, u1, col] of [[-95, -93.5, BED], [-87, -85.5, KIT]]) skin(WM, u0, u1, -0.15, col, false, 2.35);
  const WX = WL('z', -90, -1, 0.3), WXb = WL('z', -90, 1, 0.3);  // bedroom | kitchen
  skin(WXb, 82.15, 87.85, -0.15, BED); skin(WX, 82.15, 87.85, -0.15, KIT);
  // door frames (white) around the inside doorways: the jambs reach 2 cm into the opening, past the wall ends
  for (const [u0, u1] of [[-95, -93.5], [-87, -85.5]]) {
    b.box(u0 - 0.08, u0 + 0.02, 0, 2.33, 81.8, 82.2, TRIM); b.box(u1 - 0.02, u1 + 0.08, 0, 2.33, 81.8, 82.2, TRIM); b.box(u0 - 0.1, u1 + 0.1, 2.23, 2.35, 81.78, 82.22, TRIM);
  }
  // windows: warm at night outside, sky-coloured from inside; frames, shutters, flower boxes, curtains.
  // The glass sits 2 cm out from the wall, the inside "sky" 2 cm in front of the wallpaper.
  const hWindow = (W, u, y0, w, wh, opts) => {
    opts = opts || {};
    const t = 0.15, fw = FW, d0 = -t - 0.07, d1 = t + 0.06;
    lq(gw, W, null, u, y0 + wh / 2, t + 0.02, w, wh, true, GLASS);
    lq(sk, W, null, u, y0 + wh / 2, -t - 0.04, w, wh, false, 0xffffff);
    lbox(b, W, u - w / 2 - fw, u + w / 2 + fw, y0 - fw, y0, d0, d1, TRIM); lbox(b, W, u - w / 2 - fw, u + w / 2 + fw, y0 + wh, y0 + wh + fw, d0, d1, TRIM);
    lbox(b, W, u - w / 2 - fw, u - w / 2, y0, y0 + wh, d0, d1, TRIM); lbox(b, W, u + w / 2, u + w / 2 + fw, y0, y0 + wh, d0, d1, TRIM);
    lbox(b, W, u - 0.03, u + 0.03, y0, y0 + wh, -t - 0.06, t + 0.035, TRIM);
    lbox(b, W, u - w / 2, u - 0.03, y0 + wh * 0.55 - 0.03, y0 + wh * 0.55 + 0.03, -t - 0.06, t + 0.035, TRIM); lbox(b, W, u + 0.03, u + w / 2, y0 + wh * 0.55 - 0.03, y0 + wh * 0.55 + 0.03, -t - 0.06, t + 0.035, TRIM);
    lbox(b, W, u - w / 2 - 0.18, u + w / 2 + 0.18, y0 - 0.16, y0 - 0.06, t, t + 0.17, TRIM);
    lbox(b, W, u - w / 2 - 0.12, u + w / 2 + 0.12, y0 - 0.12, y0 - 0.06, -t - 0.14, -t, TRIM);
    if (opts.shutters !== false) for (const s of [-1, 1]) {
      const c0 = u + s * (w / 2 + fw + 0.28);
      lbox(b, W, c0 - 0.25, c0 + 0.25, y0 - 0.05, y0 + wh + 0.05, t, t + 0.05, SHUT);
      for (let y = y0 + 0.15; y < y0 + wh - 0.05; y += 0.16) lbox(b, W, c0 - 0.2, c0 + 0.2, y, y + 0.04, t + 0.05, t + 0.065, 0x3f6b4f);
    }
    if (opts.box) {
      lbox(b, W, u - w / 2 - 0.1, u + w / 2 + 0.1, y0 - 0.48, y0 - 0.17, t, t + 0.3, 0x8a5a36);
      for (let k = -w / 2; k <= w / 2 + 0.01; k += 0.2) lobj(b, W, B0.ball6, u + k, y0 - 0.12, t + 0.15, 0.11, 0.1, 0.11, true, rpickC([0xe88fa8, 0xf2cf5b, 0xe86f5a, 0x7fb54d]));
    }
    if (opts.curtain) for (const s of [-1, 1]) {
      lbox(b, W, u + s * (w / 2 - 0.05) - 0.17, u + s * (w / 2 - 0.05) + 0.17, y0 - 0.25, y0 + wh + 0.12, -t - 0.14, -t - 0.09, opts.curtain);
    }
    if (opts.curtain) lobj(mt, W, B0.cyl, u, y0 + wh + 0.17, -t - 0.115, 0.02, w + 0.6, 0.02, false, 0x8a6a3a);
  };
  for (const o of WINS) hWindow(...o);
  // the front door: open, with a little canopy, porch lights, a house number and a doormat
  {
    const hx = -84.06, hz = 76.12, a = 1.42;
    const ca = Math.cos(a), sa = Math.sin(a), cx = hx - 0.97 * ca, cz = hz + 0.97 * sa;
    b.obj(B0.box, cx, 1.13, cz, 1.9, 2.22, 0.08, 0, a, 0, DOOR);
    b.obj(B0.box, cx - 0.045 * sa, 1.13, cz - 0.045 * ca, 1.5, 1.8, 0.02, 0, a, 0, 0x4a7a5c);
    gw.obj(B0.plane, cx - 0.075 * sa, 1.75, cz - 0.075 * ca, 0.6, 0.4, 1, 0, a + PI, 0, GLASS);
    mt.ball(hx - 1.75 * ca - 0.07 * sa, 1.05, hz + 1.75 * sa - 0.07 * ca, 0.05, 0.05, 0.05, 0xd9b456);
    b.box(-86.12, -85.98, 0, 2.35, 75.8, 76.2, TRIM); b.box(-84.02, -83.88, 0, 2.35, 75.8, 76.2, TRIM); b.box(-86.14, -83.86, 2.23, 2.37, 75.78, 76.22, TRIM);
    b.box(-86.5, -83.5, 0, 0.11, 75.2, 75.85, 0xbab4a8);
    b.quad(R('mat'), -85, 0.126, 75.5, 1.1, 0.55, 'u', 0xffffff, PI);
    b.quad(R('houseNo'), -83.25, 1.95, 75.81, 0.36, 0.18, 'n');
    // canopy
    b.rbox(-85, 3.02, 75.45, 3.4, 0.08, 1.1, 0, 0x8c4232, -0.22);
    b.box(-86.7, -83.3, 2.72, 2.86, 75.0, 75.12, TRIM);
    for (const x of [-86.55, -83.45]) { b.rbox(x, 2.62, 75.55, 0.08, 0.5, 0.08, 0, TRIM, 0.7); }
    for (const x of [-86.45, -83.55]) {
      mt.box(x - 0.1, x + 0.1, 1.95, 2.0, 75.68, 75.85, 0x2b2b2b); gw.box(x - 0.08, x + 0.08, 2.0, 2.3, 75.6, 75.76, 0xfff0d0); mt.cyl(x, 75.68, 2.3, 2.42, 0.12, 0x2b2b2b, B0.cone4);
    }
  }

  // ---------------- living room: two broke roommates, a little messy but cozy
  // TV on an old cabinet, facing the couch
  b.box(-92.5, -89.5, 0, 0.55, 76.17, 76.8, 0x7a5236); b.box(-92.55, -89.45, 0.55, 0.6, 76.15, 76.83, 0x6a4630);
  b.box(-92.4, -91.05, 0.08, 0.5, 76.8, 76.81, 0x8a6040); b.box(-90.95, -89.6, 0.08, 0.5, 76.8, 76.81, 0x8a6040);
  AB(-92.5, -89.5, 76.15, 76.8, 0.6);
  b.box(-91.85, -90.15, 0.6, 1.58, 76.22, 76.82, 0x6a5040); b.box(-91.75, -90.25, 0.68, 1.5, 76.82, 76.86, 0x2b2b2b);
  lt.quad(R('tv'), -91.0, 1.09, 76.875, 1.4, 0.75, 's');
  b.box(-90.5, -90.2, 0.62, 0.66, 76.82, 76.84, 0xc9ccd2);
  mt.obj(B0.cyl, -91.2, 1.85, 76.5, 0.012, 0.6, 0.012, 0, 0, 0.45, 0xc9ccd2); mt.obj(B0.cyl, -90.8, 1.85, 76.5, 0.012, 0.6, 0.012, 0, 0, -0.45, 0xc9ccd2);
  b.box(-92.3, -91.7, 0.6, 0.66, 76.3, 76.7, 0x2b2b2b);   // a game console
  for (let k = 0; k < 5; k++) b.box(-89.95 + k * 0.08, -89.9 + k * 0.08, 0.6, 0.78, 76.3, 76.5, rpickC([0x2b2b2b, 0x3a4a6a, 0x6a2a2a]));
  // rug and the crate coffee table: a pizza box, the empty ACORNS jar, a can and the remote
  b.quad(null, -91, 0.084, 78.75, 6.4, 2.9, 'u', 0xe9d9b0); b.quad(null, -91, 0.099, 78.75, 6.0, 2.5, 'u', 0x6f8fb5);
  for (let k = 0; k < 4; k++) b.quad(null, -91, 0.114, 77.75 + k * 0.66, 5.6, 0.07, 'u', 0x8faacb);
  b.box(-92.05, -89.95, 0, 0.45, 77.75, 78.55, 0xc79a5e);
  for (const y of [0.14, 0.3]) { b.box(-92.07, -89.93, y, y + 0.02, 77.73, 78.57, 0xa87e4a); }
  b.quad(R('crate'), -91, 0.24, 77.735, 1.6, 0.36, 'n'); b.quad(R('crate'), -91, 0.24, 78.565, 1.6, 0.36, 's');
  b.rbox(-91.3, 0.485, 78.12, 0.7, 0.07, 0.62, 0.12, 0xd8b98a); b.quad(R('pizza'), -91.3, 0.535, 78.12, 0.66, 0.58, 'u', 0xffffff, 0.12 + PI);
  gl.cyl(-90.35, 78.15, 0.46, 0.76, 0.12, 0xdfeef2, B0.cyl);
  mt.cyl(-90.35, 78.15, 0.76, 0.81, 0.125, 0xc9a24a);
  b.quad(R('jar'), -90.35, 0.6, 78.015, 0.22, 0.11, 'n'); b.quad(R('jar'), -90.35, 0.6, 78.285, 0.22, 0.11, 's');
  b.ball(-90.35, 0.5, 78.15, 0.025, 0.03, 0.025, 0x9a6a30, B0.ball6);  // one lonely crumb of an acorn
  mt.cyl(-90.75, 77.95, 0.45, 0.62, 0.05, 0xc0392b); mt.cyl(-89.9, 78.6, 0.0, 0.17, 0.05, 0x3c6fb0);
  b.rbox(-91.75, 0.47, 77.85, 0.06, 0.03, 0.2, 0.4, 0x2b2b2b);
  b.rbox(-92.6, 0.094, 79.6, 0.35, 0.05, 0.35, 0.5, 0xd8b98a);           // an old pizza box on the floor
  // the couch (seats at x -92 and -90, z 80.9, facing the TV)
  const COUCH = 0xb85a3c, CUSH = 0xc96a48;
  b.box(-93, -89, 0.12, 0.38, 80.2, 81.55, COUCH);
  b.box(-92.98, -91.03, 0.38, 0.52, 80.15, 81.2, CUSH); b.box(-90.97, -89.02, 0.38, 0.52, 80.15, 81.2, CUSH);
  b.box(-90.6, -90.1, 0.51, 0.535, 80.35, 80.75, 0x7f9a6a);           // a patch
  b.box(-93, -89, 0.38, 1.12, 81.15, 81.6, COUCH); b.obj(B0.cyl, -91, 1.12, 81.38, 0.22, 4.0, 0.22, 0, 0, PI / 2, COUCH);
  for (const x of [-93.17, -88.83]) { b.box(x - 0.17, x + 0.17, 0.12, 0.72, 80.15, 81.6, COUCH); b.obj(B0.cyl, x, 0.72, 80.88, 0.17, 1.45, 0.17, PI / 2, 0, 0, COUCH); }
  for (const [x, z] of [[-93.25, 80.25], [-88.75, 80.25], [-93.25, 81.5], [-88.75, 81.5]]) b.box(x - 0.05, x + 0.05, 0, 0.12, z - 0.05, z + 0.05, 0x4a2e1a);
  b.rbox(-93.17, 0.75, 80.75, 0.4, 0.1, 0.8, 0, 0x4f8a8b, 0, 0.1); b.box(-93.38, -93.34, 0.25, 0.8, 80.4, 81.1, 0x4f8a8b);   // a throw blanket
  b.rbox(-89.35, 0.72, 81.05, 0.45, 0.4, 0.16, 0.25, 0xf2cf5b, -0.35);                                                    // a pillow
  AB(-93.35, -88.65, 80.2, 81.6, 0.55);
  // posters and the calendar on the wall behind the couch
  b.quad(R('poster1'), -92.5, 2.25, 81.815, 0.95, 1.42, 'n');
  for (const [x, y] of [[-92.95, 2.93], [-92.05, 2.93], [-92.95, 1.57], [-92.05, 1.57]]) b.quad(null, x, y, 81.8, 0.12, 0.05, 'n', 0xf4efd0, 0.6);
  b.quad(R('calendar'), -89.85, 2.2, 81.815, 0.64, 0.8, 'n'); b.ball(-89.85, 2.62, 81.82, 0.015, 0.015, 0.015, 0x555555, B0.ball6);
  b.box(-91.35, -91.0, 1.72, 2.0, 81.79, 81.83, 0x7a5236); b.quad(R('photo'), -91.175, 1.86, 81.775, 0.3, 0.23, 'n', 0xffffff, 0.05);
  // a floor lamp at the east end of the couch
  b.cyl(-88.2, 81.4, 0.0, 0.04, 0.2, 0x3a3f46); mt.cyl(-88.2, 81.4, 0.04, 1.5, 0.02, 0xc9a24a);
  b.cyl(-88.2, 81.4, 1.45, 1.85, 0.25, 0xf2e2bc, B0.frust); gw.ball(-88.2, 1.5, 81.4, 0.08, 0.08, 0.08, 0xfff1d0);
  // the west end: a beanbag, crate shelves with records and books, a big plant
  b.ball(-96.6, 0.32, 78.9, 0.62, 0.36, 0.6, 0x7a5aa0, B0.ball); b.ball(-96.75, 0.5, 79.2, 0.45, 0.3, 0.25, 0x7a5aa0, B0.ball6);
  for (const [z, y] of [[80.4, 0], [81.15, 0], [80.4, 0.5], [81.15, 0.5]]) {
    b.box(-97.85, -97.4, y, y + 0.5, z - 0.35, z + 0.35, 0xc79a5e); b.box(-97.4, -97.39, y + 0.04, y + 0.46, z - 0.31, z + 0.31, 0x7a5236);
    for (let k = 0; k < 5; k++) b.box(-97.82, -97.45, y + 0.06, y + 0.06 + rr(0.28, 0.4), z - 0.3 + k * 0.12, z - 0.2 + k * 0.12, rpickC([0x2f6fd0, 0xd8342c, 0xf2cf5b, 0x3f7a4a, 0xe8e0d0, 0x2b2b2b]));
  }
  b.quad(R('records'), -97.37, 1.25, 80.75, 0.3, 0.3, 'e', 0xffffff, 0.1);
  mt.box(-97.75, -97.5, 1.0, 1.25, 80.2, 80.6, 0xc0392b); mt.cyl(-97.62, 80.7, 1.0, 1.25, 0.06, 0x2b2b2b);   // a radio
  b.cyl(-97.25, 76.75, 0, 0.45, 0.25, 0xb5553f, B0.frust);
  for (let k = 0; k < 7; k++) { const a = k / 7 * TAU; b.obj(B0.blob, -97.25 + Math.cos(a) * 0.3, 0.9 + rr(0, 0.6), 76.75 + Math.sin(a) * 0.3, 0.32, 0.12, 0.2, rr(-0.5, 0.5), a, 0.4, rpickC([0x4f9a3a, 0x63b043, 0x3f8a3a])); }
  AB(-97.85, -96.9, 76.15, 77.2, 1.2);
  // east side: coat hooks, a mail table with unpaid bills, a pile of shoes
  b.box(-82.2, -82.15, 1.65, 1.75, 76.5, 77.9, 0x7a5236);
  for (const z of [76.7, 77.2, 77.7]) mt.box(-82.25, -82.12, 1.58, 1.66, z - 0.02, z + 0.02, 0xc9a24a);
  b.box(-82.4, -82.2, 0.95, 1.55, 76.6, 76.85, 0xd8342c); b.box(-82.45, -82.2, 1.35, 1.6, 77.1, 77.35, 0x2f6fd0);
  b.ball(-82.35, 1.65, 77.72, 0.14, 0.12, 0.14, 0xf2cf5b, B0.ball6);
  b.box(-82.85, -82.2, 0.78, 0.82, 78.2, 79.6, 0x8a5a36); for (const z of [78.3, 79.5]) b.box(-82.8, -82.72, 0, 0.78, z - 0.04, z + 0.04, 0x6a4630);
  for (let k = 0; k < 4; k++) b.rbox(-82.5, 0.83 + k * 0.016, 78.7 + k * 0.05, 0.3, 0.01, 0.2, rr(-0.4, 0.4), 0xf7f3ea);
  b.quad(R('notice'), -82.5, 0.905, 79.1, 0.22, 0.28, 'u', 0xffffff, PI / 2 + 0.3);
  for (let k = 0; k < 5; k++) b.rbox(-83.0 + rr(-0.3, 0.3), 0.05, 77.0 + rr(-0.4, 0.4), 0.14, 0.1, 0.3, rr(0, 3), rpickC([0x6a4630, 0x2b2b2b, 0xd8342c]));
  // ---------------- kitchen
  b.box(-89.85, -88.75, 0, 1.85, 86.8, 87.85, 0xa8d5c4); b.obj(B0.cyl, -89.3, 1.85, 87.32, 0.12, 1.1, 0.52, 0, 0, PI / 2, 0xa8d5c4);
  b.box(-89.85, -88.75, 1.18, 1.2, 86.78, 86.8, 0x8ab8a6);
  mt.box(-88.95, -88.88, 0.6, 1.05, 86.72, 86.78, 0xc9ccd2); mt.box(-88.95, -88.88, 1.3, 1.6, 86.72, 86.78, 0xc9ccd2);
  b.quad(R('fridgeNote'), -89.45, 1.45, 86.765, 0.24, 0.24, 'n', 0xffffff, 0.08); b.quad(R('notice'), -89.2, 0.85, 86.765, 0.26, 0.32, 'n', 0xffffff, -0.05);
  for (const [x, y, c] of [[-89.65, 1.7, 0xd8342c], [-89.05, 1.15, 0x2f6fd0], [-89.6, 0.55, 0xf2cf5b]]) b.box(x - 0.04, x + 0.04, y - 0.04, y + 0.04, 86.75, 86.78, c);
  AB(-89.85, -88.75, 86.8, 87.85, 1.9);
  const CAB = 0xf0e6d0, TOP = 0x8a6a4a;
  b.box(-88.65, -82.15, 0, 0.9, 87.2, 87.85, CAB); b.box(-88.7, -82.15, 0.9, 0.96, 87.15, 87.85, TOP);
  b.box(-82.85, -82.15, 0, 0.9, 84.3, 87.2, CAB); b.box(-82.9, -82.15, 0.9, 0.96, 84.25, 87.2, TOP);
  for (let x = -88.5; x < -82.4; x += 0.6) { if (x + 0.55 > -84.5 && x < -83.5) continue; b.box(x, x + 0.55, 0.1, 0.82, 87.18, 87.2, 0xe4d8bf); mt.box(x + 0.24, x + 0.31, 0.7, 0.74, 87.15, 87.18, 0xc9a24a); }
  for (let z = 84.4; z < 87.1; z += 0.6) { b.box(-82.87, -82.85, 0.1, 0.82, z, z + 0.55, 0xe4d8bf); }
  AB(-88.65, -82.15, 87.15, 87.85, 0.96); AB(-82.9, -82.15, 84.25, 87.2, 0.96);
  // sink under the window, a pile of dishes in it; the stove with a pot; upper cabinets; tiles
  b.box(-86.95, -86.05, 0.94, 0.975, 87.25, 87.75, 0x9aa1a8); mt.cyl(-86.5, 87.75, 0.96, 1.25, 0.025, 0xc9ccd2); mt.obj(B0.cyl, -86.5, 1.25, 87.65, 0.022, 0.2, 0.022, PI / 2, 0, 0, 0xc9ccd2);
  for (let k = 0; k < 6; k++) b.obj(B0.cyl, -86.55 + rr(-0.12, 0.12), 0.98 + k * 0.03, 87.5 + rr(-0.06, 0.06), 0.16, 0.02, 0.16, rr(-0.2, 0.2), 0, rr(-0.2, 0.2), k % 2 ? 0xf7f3ea : 0xa8d5c4);
  b.box(-84.45, -83.55, 0.94, 0.975, 87.2, 87.8, 0x2b2b2b);
  for (const [x, z] of [[-84.25, 87.35], [-83.75, 87.35], [-84.25, 87.65], [-83.75, 87.65]]) mt.obj(B0.ring, x, 0.983, z, 0.1, 0.1, 0.1, PI / 2, 0, 0, 0x555555);
  b.box(-84.45, -83.55, 0.15, 0.75, 87.18, 87.2, 0x3a3a3a); mt.box(-84.35, -83.65, 0.68, 0.72, 87.13, 87.17, 0xc9ccd2);
  mt.cyl(-84.25, 87.35, 0.98, 1.2, 0.16, 0xd8342c); mt.cyl(-84.25, 87.35, 1.2, 1.23, 0.17, 0xb02a24);
  for (const [x0, x1] of [[-88.65, -87.75], [-85.25, -82.15]]) { b.box(x0, x1, 1.75, 2.5, 87.5, 87.85, CAB); for (let x = x0 + 0.05; x < x1 - 0.1; x += 0.6) { b.box(x, Math.min(x + 0.55, x1 - 0.05), 1.8, 2.45, 87.48, 87.5, 0xe4d8bf); } }
  for (let x = -88.6; x < -82.2; x += 0.2) for (let y = 0.98; y < 1.72; y += 0.2) { if (x > -87.6 && x < -85.4 && y > 1.15) continue; b.quad(null, x + 0.1, y + 0.1, 87.815, 0.19, 0.19, 'n', ((x * 5 + y * 5) | 0) % 2 ? 0xffffff : 0xe8f0ec); }
  b.quad(R('cereal'), -82.865, 1.17, 85.2, 0.2, 0.4, 'w'); b.box(-82.85, -82.65, 0.97, 1.37, 85.08, 85.32, 0xd9823b);
  b.box(-82.75, -82.4, 0.97, 1.15, 86.0, 86.25, 0xc9ccd2); b.box(-82.7, -82.45, 1.15, 1.16, 86.03, 86.1, 0x2b2b2b);
  for (const z of [84.6, 84.85]) b.cyl(-82.55, z, 0.97, 1.08, 0.05, rpickC([0xd8342c, 0xf2cf5b, 0x3c6fb0]));
  // a little table with two chairs, unpaid bills and the last acorn
  b.cyl(-86.4, 84.9, 0, 0.72, 0.06, 0x6a4630); b.cyl(-86.4, 84.9, 0.0, 0.04, 0.3, 0x6a4630); b.cyl(-86.4, 84.9, 0.72, 0.77, 0.55, 0xc49a6a, B0.cyl16);
  for (const s of [-1, 1]) {
    const x = -86.4 + s * 0.75;
    b.box(x - 0.2, x + 0.2, 0.45, 0.5, 84.7, 85.1, 0xd8342c); for (const [dx, dz] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) b.box(x + dx - 0.025, x + dx + 0.025, 0, 0.45, 84.9 + dz - 0.025, 84.9 + dz + 0.025, 0x6a4630);
    b.box(x + s * 0.17 - 0.025, x + s * 0.17 + 0.025, 0.5, 1.0, 84.72, 85.08, 0xd8342c);
  }
  for (let k = 0; k < 3; k++) b.rbox(-86.3, 0.776 + k * 0.012, 84.8, 0.24, 0.005, 0.3, k * 0.4, 0xf7f3ea);
  b.quad(R('notice'), -86.3, 0.818, 84.8, 0.22, 0.27, 'u', 0xffffff, 0.8);
  mt.cyl(-86.65, 85.05, 0.77, 0.88, 0.05, 0xf7f3ea);
  acornGeo(b, -86.6, 0.81, 84.75, 0.4, 0xb8732f, 0x6e4a26);
  mt.box(-86.42, -86.38, 2.4, h, 84.88, 84.92, 0x2b2b2b); b.cyl(-86.4, 84.9, 2.2, 2.42, 0.2, 0x3f6b4f, B0.cone); gw.ball(-86.4, 2.18, 84.9, 0.07, 0.07, 0.07, 0xfff1d0);
  // ---------------- bedroom: a bunk bed, the heist planning board, a wardrobe and THE SAFE
  {
    const x0 = -97.85, x1 = -95.85, z0 = 84.5, z1 = 87.85, WOOD = 0x8a5a36;
    for (const [x, z] of [[x0 + 0.05, z0 + 0.05], [x1 - 0.05, z0 + 0.05], [x0 + 0.05, z1 - 0.05], [x1 - 0.05, z1 - 0.05]]) b.box(x - 0.06, x + 0.06, 0, 2.05, z - 0.06, z + 0.06, WOOD);
    for (const y of [0.25, 1.35]) {
      b.box(x0, x1, y, y + 0.1, z0, z1, WOOD); b.box(x0 + 0.06, x1 - 0.06, y + 0.1, y + 0.3, z0 + 0.06, z1 - 0.06, 0xf4f1e8);
      b.box(x0 + 0.04, x1 - 0.04, y + 0.3, y + 0.34, z0 + 0.04, z1 - 0.7, y < 1 ? 0xb8463a : 0x4f8a5c);
      b.box(x0 + 0.15, x1 - 0.15, y + 0.3, y + 0.42, z1 - 0.6, z1 - 0.15, 0xf7f3ea);
    }
    for (let k = 0; k < 4; k++) b.box(x0 + 0.04 + k * 0.48, x0 + 0.1 + k * 0.48, 1.65, 1.69, z0 + 0.04, z1 - 0.7, 0xd9b456);   // stripes on the top blanket
    b.box(x1 - 0.06, x1 + 0.02, 1.68, 1.95, z0 + 0.05, z1 - 0.05, WOOD);
    for (let y = 0.3; y < 1.4; y += 0.27) b.box(x1 - 0.03, x1 + 0.02, y, y + 0.04, z0 + 0.1, z0 + 0.5, WOOD);
    b.box(x1 - 0.03, x1 + 0.02, 0, 1.5, z0 + 0.1, z0 + 0.14, WOOD); b.box(x1 - 0.03, x1 + 0.02, 0, 1.5, z0 + 0.46, z0 + 0.5, WOOD);
    b.obj(B0.ball6, -96.6, 1.85, 86.8, 0.22, 0.18, 0.4, 0, 0.2, 0, 0xc8692a);   // a tail-shaped pillow
    AB(x0, x1 + 0.05, z0, z1, 2.05);
  }
  b.box(-97.85, -96.75, 0, 2.0, 82.2, 83.95, 0x9a6a3e); b.box(-96.76, -96.74, 0.1, 1.9, 82.25, 83.05, 0xa87a4a); b.box(-96.76, -96.74, 0.1, 1.9, 83.1, 83.9, 0xa87a4a);
  mt.box(-96.74, -96.7, 0.95, 1.15, 82.98, 83.02, 0xc9a24a); mt.box(-96.74, -96.7, 0.95, 1.15, 83.13, 83.17, 0xc9a24a);
  b.box(-96.74, -96.72, 1.4, 1.75, 82.4, 82.7, 0xf2cf5b);   // a sock stuck in the door
  AB(-97.85, -96.75, 82.2, 83.95, 2.0);
  b.quad(null, -93.6, 0.084, 85.3, 2.6, 2.0, 'u', 0xd9b456); b.quad(null, -93.6, 0.099, 85.3, 2.3, 1.7, 'u', 0x8a4a3a);
  for (let k = 0; k < 6; k++) b.rbox(-95.2 + rr(-0.3, 0.3), 0.07 + k * 0.05, 87.3 + rr(-0.2, 0.2), 0.5, 0.06, 0.35, rr(0, 3), rpickC([0x2f6fd0, 0xf2cf5b, 0xd8342c, 0xf7f3ea]));
  b.quad(R('poster2'), -92.6, 1.85, 82.185, 0.8, 1.0, 's');
  // the planning board and a desk with the blueprint
  b.box(-90.2, -90.16, 1.25, 2.45, 83.15, 85.45, 0x7a5532);
  b.quad(R('plan'), -90.215, 1.85, 84.3, 2.2, 1.12, 'w');
  b.box(-91.05, -90.2, 0.72, 0.77, 83.4, 85.2, 0x8a5a36); for (const [x, z] of [[-91, 83.45], [-91, 85.15]]) b.box(x - 0.03, x + 0.03, 0, 0.72, z - 0.03, z + 0.03, 0x6a4630);
  b.quad(R('blueprint'), -90.62, 0.775, 84.3, 0.55, 0.72, 'u', 0xffffff, PI / 2 + 0.1);
  mt.cyl(-90.45, 83.65, 0.77, 0.9, 0.045, 0xf7f3ea); b.cyl(-90.45, 85.0, 0.77, 0.8, 0.1, 0x3a3f46); mt.obj(B0.cyl, -90.45, 1.0, 84.95, 0.015, 0.45, 0.015, 0.3, 0, 0, 0x3a3f46); b.cyl(-90.45, 84.85, 1.15, 1.3, 0.12, 0x3f6b4f, B0.cone);
  b.cyl(-91.55, 84.3, 0, 0.45, 0.03, 0x3a3f46); b.cyl(-91.55, 84.3, 0.45, 0.5, 0.2, 0xd8342c);
  // THE SAFE: a hollow body with cash and acorns inside, and a door that swings open when the job is done
  {
    const x0 = -92.0, x1 = -90.6, z0 = 86.75, z1 = 87.85, y1 = 1.3, SF = 0x2f4a3c, IN = 0x6a2a2a;
    // (sides full height; floor, top and back fit between them, so no two faces share a plane)
    b.box(x0 + 0.1, x1 - 0.1, 0.06, 0.16, z0, z1 - 0.1, SF); b.box(x0 + 0.1, x1 - 0.1, y1 - 0.1, y1, z0, z1, SF);
    b.box(x0, x0 + 0.1, 0.06, y1, z0, z1, SF); b.box(x1 - 0.1, x1, 0.06, y1, z0, z1, SF); b.box(x0 + 0.1, x1 - 0.1, 0.06, y1 - 0.1, z1 - 0.1, z1, SF);
    b.box(x0 + 0.1, x1 - 0.1, 0.16, y1 - 0.1, z1 - 0.12, z1 - 0.1, IN); b.box(x0 + 0.1, x1 - 0.1, 0.62, 0.65, z0 + 0.05, z1 - 0.1, 0x4a1e1e);
    for (let k = 0; k < 4; k++) b.box(x0 + 0.15 + k * 0.28, x0 + 0.39 + k * 0.28, 0.16, 0.36 + (k % 2) * 0.12, z0 + 0.25, z1 - 0.2, 0x9cc59a);
    for (let k = 0; k < 5; k++) acornGeo(b, x0 + 0.25 + k * 0.22, 0.75, z0 + 0.45, 0.7, 0xb8732f, 0x6e4a26);
    for (const [x, z] of [[x0 + 0.1, z0 + 0.1], [x1 - 0.1, z0 + 0.1], [x0 + 0.1, z1 - 0.1], [x1 - 0.1, z1 - 0.1]]) b.box(x - 0.06, x + 0.06, 0, 0.06, z - 0.06, z + 0.06, 0x1a1a1a);
    gw.box(x0 + 0.12, x1 - 0.12, 1.16, 1.18, z0 + 0.1, z1 - 0.12, 0xfff1d0);   // a little light inside
    b.cyl(-91.0, 87.3, y1, y1 + 0.12, 0.1, 0xb5553f, B0.frust); b.ball(-91.0, y1 + 0.24, 87.3, 0.07, 0.14, 0.07, 0x5aa04a, B0.ball6);   // a cactus
    b.box(-91.75, -91.35, y1, y1 + 0.3, 87.45, 87.5, 0x7a5236); b.quad(R('photo'), -91.55, y1 + 0.15, 87.435, 0.34, 0.25, 'n');
    AB(x0, x1, z0, z1, y1);
    // the door (its own mesh: hinged on the west edge)
    const pivot = new THREE.Group(); pivot.position.set(x0 + 0.02, 0, z0); HX.scene.add(pivot);
    const sd = new Batch();
    sd.box(0, 1.36, 0.08, y1 - 0.02, -0.11, -0.01, SF);
    sd.box(0.08, 1.28, 0.16, y1 - 0.1, -0.13, -0.11, 0x2b4536);
    for (const [a0, a1, b0, b1] of [[0.12, 1.24, 0.2, 0.215], [0.12, 1.24, y1 - 0.155, y1 - 0.14], [0.135, 0.15, 0.215, y1 - 0.155], [1.21, 1.225, 0.215, y1 - 0.155]]) sd.box(a0, a1, b0, b1, -0.145, -0.13, 0xd9b456);
    sd.quad(R('safeBrand'), 0.68, y1 - 0.3, -0.146, 0.62, 0.155, 'n');
    sd.obj(B0.cyl16, 0.55, 0.66, -0.15, 0.2, 0.06, 0.2, PI / 2, 0, 0, 0xc9ccd2); sd.obj(B0.cyl16, 0.55, 0.66, -0.185, 0.15, 0.02, 0.15, PI / 2, 0, 0, 0x2b2b2b);
    for (let k = 0; k < 12; k++) { const a = k / 12 * TAU; sd.box(0.55 + Math.cos(a) * 0.17 - 0.006, 0.55 + Math.cos(a) * 0.17 + 0.006, 0.66 + Math.sin(a) * 0.17 - 0.006, 0.66 + Math.sin(a) * 0.17 + 0.006, -0.19, -0.18, 0xf7f3ea); }
    sd.box(0.545, 0.555, 0.78, 0.82, -0.2, -0.185, 0xd8342c);
    sd.obj(B0.cyl, 1.0, 0.66, -0.16, 0.05, 0.08, 0.05, PI / 2, 0, 0, 0xc9ccd2);
    for (let k = 0; k < 3; k++) { const a = k / 3 * TAU + 0.3; sd.obj(B0.cyl, 1.0 + Math.cos(a) * 0.1, 0.66 + Math.sin(a) * 0.1, -0.19, 0.018, 0.22, 0.018, 0, 0, a - PI / 2, 0xc9ccd2); sd.ball(1.0 + Math.cos(a) * 0.21, 0.66 + Math.sin(a) * 0.21, -0.19, 0.035, 0.035, 0.035, 0xd8342c, B0.ball6); }
    for (const y of [0.3, 1.0]) sd.obj(B0.cyl, 0.0, y, -0.06, 0.04, 0.18, 0.04, 0, 0, 0, 0x1a1a1a);
    const door = sd.mesh(MAT.A, true, pivot);
    S.safe = { pivot, door, t: 0, target: 0 };
  }
  // roof: two shingled slopes, gables with a round attic window, a chimney (hidden from inside)
  {
    const run = 6.7, rise = 2.25, ang = Math.atan2(rise, run), L = Math.hypot(run, rise) + 0.1;
    const rows = 7, ROOF = [0xb5553f, 0xa44b37];
    for (const s of [-1, 1]) {
      for (let k = 0; k < rows; k++) {
        const t0 = k / rows, t1 = (k + 1) / rows, tm = (t0 + t1) / 2;
        const zc = 82 + s * (run * (1 - tm)) + s * 0.6 * (1 - tm), yc = 3.1 + rise * tm + 0.02 * (rows - k);
        rf.rbox(-90, yc + 0.08, zc, 17.6, 0.14, L / rows + 0.12, 0, ROOF[k % 2], -s * ang);
      }
    }
    rf.box(-98.8, -81.2, 5.3, 5.48, 81.82, 82.18, 0x8c3f2f);
    for (const s of [-1, 1]) rf.rbox(-90, 3.08, 82 + s * 6.72, 17.6, 0.22, 0.12, 0, TRIM, -s * ang);
    const tri = new THREE.Shape(); tri.moveTo(-75.85, 3.2); tri.lineTo(-88.15, 3.2); tri.lineTo(-82, 5.3); tri.lineTo(-75.85, 3.2);
    const gg = new THREE.ExtrudeGeometry(tri, { depth: 0.3, bevelEnabled: false }); const gn = ni(gg);
    for (const x0 of [-98.15, -82.15]) {
      rf.put(gn, T(x0, 0, 0, 1, 1, 1, 0, PI / 2, 0), SIDING);
      const xo = x0 < -90 ? x0 - 0.02 : x0 + 0.32, face = x0 < -90 ? 'w' : 'e';
      rf.obj(B0.ring, xo + (x0 < -90 ? -0.02 : 0.02), 4.15, 82, 0.42, 0.42, 1.2, 0, PI / 2, 0, TRIM);
      gw.quad(null, xo, 4.15, 82, 0.62, 0.62, face, GLASS);
      for (const k of [-1, 1]) rf.box(xo - 0.04, xo + 0.04, 4.15 + k * 0.02 - 0.02, 4.15 + k * 0.02, 81.6, 82.4, TRIM);
    }
    rf.box(-95.9, -94.7, 3.6, 6.3, 84.0, 85.0, 0x9a4a3a); rf.box(-96.0, -94.6, 6.3, 6.45, 83.9, 85.1, 0x7a3a2e);
    for (let y = 3.8; y < 6.2; y += 0.25) rf.box(-95.92, -94.68, y, y + 0.03, 83.98, 85.02, 0x8a4232);
  }
  // ---------------- the ceiling: painted plaster, wooden beams over the living room, lamps.
  // It belongs to the roof (it hides with it when a camera rises above it, like the finale's last shot).
  const cl = new Batch();
  dquad(cl, -97.85, -82.15, 76.15, 81.85, CEIL, 0xf6eee0);   // living room
  dquad(cl, -97.85, -90.15, 82.15, 87.85, CEIL, 0xe9eef3);   // bedroom
  dquad(cl, -89.85, -82.15, 82.15, 87.85, CEIL, 0xf8f5ec);   // kitchen
  for (const x of [-95.3, -92.7, -90.1, -87.5, -84.9]) {
    cl.box(x - 0.09, x + 0.09, CEIL - 0.2, CEIL, 76.17, 81.83, 0x9a6a40);
    cl.box(x - 0.1, x + 0.1, CEIL - 0.215, CEIL - 0.2, 76.17, 81.83, 0x8a5c36);
  }
  // living room: a pendant over the coffee table; kitchen: a rose for its lamp; bedroom: a paper lantern
  // and glow-in-the-dark stars over the bunk bed
  {
    const x = -91.4, z = 78.5;
    cl.cyl(x, z, CEIL - 0.04, CEIL, 0.09, 0xf7f3ea);
    mt.cyl(x, z, 2.62, CEIL - 0.04, 0.012, 0x2b2b2b);
    b.cyl(x, z, 2.32, 2.62, 0.34, 0x3f6b4f, B0.frust); b.cyl(x, z, 2.6, 2.64, 0.22, 0x2f5a40);
    gw.ball(x, 2.36, z, 0.09, 0.09, 0.09, 0xfff1d0);
  }
  cl.cyl(-86.4, 84.9, CEIL - 0.04, CEIL, 0.07, 0xf7f3ea);
  {
    const x = -93.4, z = 85.1;
    cl.cyl(x, z, CEIL - 0.04, CEIL, 0.07, 0xf7f3ea); mt.cyl(x, z, 2.86, CEIL - 0.04, 0.01, 0xe8e8e8);
    b.ball(x, 2.62, z, 0.27, 0.25, 0.27, 0xf7f0e0, B0.ball);
    for (const y of [2.5, 2.62, 2.74]) b.obj(B0.ring, x, y, z, 0.27 * Math.sqrt(1 - Math.pow((y - 2.62) / 0.25, 2)) + 0.004, 0.27 * Math.sqrt(1 - Math.pow((y - 2.62) / 0.25, 2)) + 0.004, 0.2, PI / 2, 0, 0, 0xe0d6c0);
    for (let k = 0; k < 9; k++) {
      const sx = -97.3 + (k * 0.53) % 1.7, sz = 84.8 + ((k * 0.79) % 2.8), sc = 0.07 + (k % 3) * 0.025;
      lt.put(B0.plane, T(sx, CEIL - 0.016, sz, sc, sc, 1, PI / 2, k * 0.7, 0), 0xf6e27a);
      lt.put(B0.plane, T(sx, CEIL - 0.032, sz, sc, sc, 1, PI / 2, k * 0.7 + PI / 4, 0), 0xf6e27a);
    }
  }
  // ---------------- meshes
  const roofMesh = rf.mesh(MAT.A, true), ceilMesh = cl.mesh(MAT.A, false);
  HX.roofs.push({ x0: H.x0, x1: H.x1, z0: H.z0, z1: H.z1, meshes: [roofMesh, ceilMesh], ownCeil: ceilMesh });
  b.mesh(MAT.A, true); mt.mesh(MAT.metal, true); gw.mesh(MAT.win, false); sk.mesh(MAT.sky, false); lt.mesh(MAT.lit, false); gl.mesh(MAT.glass, false);
  if (HX.quality !== 'low') {
    const L = new THREE.PointLight(0xffcf96, 0.6, 11, 2); L.position.set(-91.4, 2.25, 78.7); HX.scene.add(L);
    S.lights.push({ L, day: 0.35, night: 0.95 });
  }
}

function rpickC(arr){ return arr[Math.floor(HXr.rr(0, arr.length - 0.0001))]; }

// ================================================================== THE ACORN BANK
const OCX = 84.6, OCZ = -32, OCR = 1.75;   // the lobby's skylight under the dome
const BANK_CEIL = 5.93;                    // the bank's ceiling (under the roof slab at 5.95)
function buildBank(HX){
  setup(HX);
  const B = HX.BANK, h = 6, rr = HX.rr, AB = HX.addBox;
  const b = new Batch(), mt = new Batch(), gd = new Batch(), gw = new Batch(), sk = new Batch(), lt = new Batch(), gl = new Batch(), rf = new Batch(), rg = new Batch();
  const STONE = 0xe3dccd, STONE_D = 0xcfc6b5, STONE_L = 0xf0eadc, GREEN = 0x2b5a44, GLASS = 0x86a6bd;
  const WOOD = 0x6e4630, UPPER = 0xeadfc6, CROWN = 0xf3ede0, BRASS = 0xc9a24a, STEEL = 0x8a929b;
  const WBW = WL('z', 78, -1, 0.4), WBE = WL('z', 102, 1, 0.4), WBN = WL('x', -42, -1, 0.4), WBS = WL('x', -22, 1, 0.4);
  const WV = WL('z', 92, 1, 0.6);   // the vault wall: "outside" is the vault

  // ---------------- the gameplay-critical moving parts first: the vault door and the cash bags
  {
    const pivot = new THREE.Group(); pivot.position.set(92.3, 0, -33.5); HX.scene.add(pivot);
    const dm = new Batch(), wh = new Batch(), R0 = 1.42, TH = 0.54;
    // the door: a thick steel disc, rings, bolt heads, radial locking bolts, a hub, a dial, the hinge
    dm.obj(B0.cyl16, 0, 0, 0, R0, TH, R0, 0, 0, PI / 2, 0x9aa3ad);
    dm.obj(B0.torus, -TH / 2 - 0.01, 0, 0, 1.18, 1.18, 0.6, 0, PI / 2, 0, 0x7d868f);
    dm.obj(B0.torus, -TH / 2 - 0.01, 0, 0, 0.72, 0.72, 0.5, 0, PI / 2, 0, 0x7d868f);
    dm.obj(B0.cyl16, -TH / 2 - 0.02, 0, 0, 0.98, 0.04, 0.98, 0, 0, PI / 2, 0xa9b2bb);
    for (let k = 0; k < 20; k++) { const a = k / 20 * TAU; dm.obj(B0.cyl6, -TH / 2 - 0.03, Math.cos(a) * 1.3, Math.sin(a) * 1.3, 0.05, 0.06, 0.05, 0, 0, PI / 2, 0xd0d6dc); }
    for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; dm.obj(B0.cyl, 0, Math.cos(a) * (R0 + 0.1), Math.sin(a) * (R0 + 0.1), 0.07, 0.28, 0.07, a, 0, 0, 0xc9cfd6); }
    dm.obj(B0.cyl16, -TH / 2 - 0.06, 0, 0, 0.3, 0.12, 0.3, 0, 0, PI / 2, BRASS);
    dm.obj(B0.cyl16, -TH / 2 - 0.04, 0.62, 0.62, 0.17, 0.08, 0.17, 0, 0, PI / 2, 0x2b2b2b);
    dm.obj(B0.cyl16, -TH / 2 - 0.09, 0.62, 0.62, 0.13, 0.03, 0.13, 0, 0, PI / 2, 0xd0d6dc);
    dm.box(-TH / 2 - 0.12, -TH / 2 - 0.1, 0.72, 0.78, 0.61, 0.63, 0xd8342c);
    dm.box(-0.1, TH / 2 + 0.15, -0.9, 0.9, -R0 - 0.08, -R0 + 0.25, 0x6d757e);
    for (const y of [-0.6, 0.6]) dm.obj(B0.cyl, TH / 2 + 0.05, y, -R0 + 0.05, 0.12, 0.5, 0.12, 0, 0, 0, 0x5d656e);
    dm.box(TH / 2, TH / 2 + 0.05, -0.85, 0.85, -0.85, 0.85, 0x80878e);
    for (const y of [-0.5, 0, 0.5]) dm.box(TH / 2 + 0.05, TH / 2 + 0.1, y - 0.06, y + 0.06, -1.2, 1.2, BRASS);
    for (const [y, z, r] of [[0.3, 0.35, 0.28], [-0.35, -0.3, 0.22]]) dm.obj(B0.cyl16, TH / 2 + 0.12, y, z, r, 0.05, r, 0, 0, PI / 2, 0xb59a5a);
    const door = dm.mesh(MAT.metal, true, pivot); door.position.set(-TH / 2, 1.5, 1.5);
    // the wheel: hub, rim, six spokes with knobs
    wh.obj(B0.cyl16, 0, 0, 0, 0.12, 0.2, 0.12, 0, 0, PI / 2, 0xd0d6dc);
    wh.obj(B0.torus, 0, 0, 0, 0.5, 0.5, 0.9, 0, PI / 2, 0, 0xd0d6dc);
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; wh.obj(B0.cyl, 0, Math.cos(a) * 0.26, Math.sin(a) * 0.26, 0.025, 0.5, 0.025, a, 0, 0, 0xc9cfd6); wh.ball(0, Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0.06, 0.06, 0.06, BRASS, B0.ball6); }
    const wheel = wh.mesh(MAT.metal, true, door); wheel.position.set(-TH / 2 - 0.24, 0, 0);
    const box = AB(91.6, 92.4, -33, -31, 3);
    S.vault = { pivot, door, wheel, box, t: 0, spin: 0, anim: false, at: 0, dur: 3 };
    const apply = () => { const v = S.vault; v.pivot.rotation.y = ease(v.t) * 1.78; v.wheel.rotation.x = v.spin; };
    S.vault.apply = apply;
    HX.vault = {
      box,
      set(open){ const v = S.vault; v.anim = false; v.t = open ? 1 : 0; box.off = !!open; apply(); },
      animateOpen(seconds){ const v = S.vault; v.dur = Math.max(0.4, +seconds || 3); v.at = 0; v.anim = true; v.t = 0; box.off = true; apply(); },
      get open(){ return S.vault.t > 0.5; }, pivot, door, wheel
    };
    // the four cash bags, in BANK.bags order
    for (const [x, z] of B.bags) {
      const s = new Batch(), ry = rr(0, TAU);
      s.obj(B0.ball, 0, 0.4, 0, 0.42, 0.42, 0.38, 0, 0, 0, 0xffffff, R('sack'));
      s.obj(B0.ball6, 0, 0.12, 0, 0.36, 0.14, 0.33, 0, 0, 0, 0xc4a46c);
      s.obj(B0.cyl, 0, 0.83, 0, 0.13, 0.14, 0.13, 0, 0, 0, 0xb39460);
      s.obj(B0.ring, 0, 0.82, 0, 0.14, 0.14, 0.3, PI / 2, 0, 0, 0x7a5a30);
      s.obj(B0.cone, 0, 0.98, 0, 0.17, 0.18, 0.17, PI, 0, 0, 0xc4a46c);
      for (let k = 0; k < 3; k++) s.obj(B0.cyl6, 0.22 - k * 0.1, 0.06, 0.32 - k * 0.04, 0.07, 0.025, 0.07, 0, 0, 0, 0xf0c75a);
      const m = s.mesh(MAT.A, true); m.position.set(x, 0, z); m.rotation.y = ry; m.matrixAutoUpdate = true;
      HX.bagMeshes.push(m);
    }
  }

  // ---------------- the lot and the plaza
  b.quad(null, 88.5, 0.034, -30, 43, 40, 'u', 0x78a852);
  for (let x = 67, i = 0; x < 77.9; x += 1.5, i++) for (let z = -46, j = 0; z < -17.9; z += 1.5, j++) { const w = Math.min(1.5, 78 - x); b.quad(null, x + w / 2, 0.05, z + 0.75, w - 0.03, 1.47, 'u', (i + j) % 2 ? 0xd9d2c3 : 0xcfc6b5); }
  for (const z of [-35.1, -28.9]) b.quad(null, 70.5, 0.066, z, 6, 0.12, 'u', 0xf7f3ea);
  b.quad(null, 73.4, 0.066, -32, 0.12, 6.3, 'u', 0xf7f3ea);
  // service yard behind the bank: asphalt, the armoured van, a dumpster
  b.quad(null, 106.1, 0.05, -32, 7.8, 22, 'u', 0x50565d);
  for (const z of [-37, -27]) b.quad(null, 106.1, 0.066, z, 4.5, 0.1, 'u', 0xf7f3ea);
  {
    const x0 = 105.0, x1 = 107.3, z0 = -35.4, z1 = -28.6, VG = 0x2f5a44;
    b.box(x0, x1, 0.45, 2.55, z0 + 1.6, z1, VG); b.box(x0, x1, 0.45, 1.9, z0, z0 + 1.6, VG);
    b.rbox((x0 + x1) / 2, 2.0, z0 + 1.2, 2.3, 0.6, 0.9, 0, VG, 0.6);
    gw.quad(null, (x0 + x1) / 2, 2.0, z0 + 0.88, 1.9, 0.62, 'n', 0x5a6a78, 0); gw.quad(null, x0 - 0.016, 1.55, z0 + 0.7, 0.8, 0.5, 'w', 0x5a6a78); gw.quad(null, x1 + 0.016, 1.55, z0 + 0.7, 0.8, 0.5, 'e', 0x5a6a78);
    b.quad(R('van'), x0 - 0.016, 1.55, -31.2, 4.2, 1.05, 'w'); b.quad(R('van'), x1 + 0.016, 1.55, -31.2, 4.2, 1.05, 'e');
    b.box(x0 - 0.05, x1 + 0.05, 0.35, 0.6, z0 - 0.1, z0 + 0.1, 0x3a3f46); b.box(x0 - 0.05, x1 + 0.05, 0.35, 0.6, z1 - 0.1, z1 + 0.1, 0x3a3f46);
    for (const [x, z] of [[x0 - 0.02, z0 + 1.1], [x1 + 0.02, z0 + 1.1], [x0 - 0.02, z1 - 1.2], [x1 + 0.02, z1 - 1.2]]) { b.obj(B0.cyl, x, 0.42, z, 0.42, 0.32, 0.42, 0, 0, PI / 2, 0x222428); b.obj(B0.cyl, x + (x < 106 ? -0.17 : 0.17), 0.42, z, 0.18, 0.02, 0.18, 0, 0, PI / 2, 0xc9ccd2); }
    for (const x of [x0 + 0.35, x1 - 0.35]) gw.box(x - 0.2, x + 0.2, 0.85, 1.05, z0 - 0.04, z0, 0xfff1d0);
    mt.box(106.1 - 0.5, 106.1 + 0.5, 1.0, 2.3, z1 + 0.0, z1 + 0.03, 0x5d656e); mt.box(106.05, 106.15, 1.0, 2.3, z1 + 0.03, z1 + 0.05, 0x3a3f46);
    AB(x0, x1, z0, z1, 2.6);
  }
  b.box(104.6, 106.8, 0, 1.3, -21.0, -19.6, 0x3f7a4a); b.rbox(105.7, 1.38, -20.3, 2.3, 0.12, 1.5, 0, 0x2f5f3a, -0.08); AB(104.6, 106.8, -21, -19.6, 1.4);
  // lawns: hedges along the facades, round shrubs, trees, benches, flower beds
  for (const [z0, z1] of [[-43.4, -42.4], [-21.6, -20.6]]) { b.box(79, 101.5, 0, 0.6, z0, z1, 0x4f8a3c); for (let x = 79.4; x < 101.4; x += 0.8) b.obj(B0.blob, x, 0.62, (z0 + z1) / 2, 0.5, 0.25, 0.55, 0, rr(0, 3), 0, rr(0, 1) < 0.5 ? 0x5a9744 : 0x4b8539); }
  for (const [x, z] of [[73.2, -47.5], [86, -47.6], [98.5, -47.4], [108.2, -47], [86, -12.6], [98.5, -12.8], [108.3, -13.5], [73.4, -12.8]]) treeAt(b, x, z, rr(1.0, 1.25));
  for (const [x, z, r] of [[80, -45.5, 0.6], [92.5, -45.2, 0.7], [104, -45.8, 0.6], [80.5, -16.5, 0.6], [92.5, -15.8, 0.7], [104.5, -16.5, 0.55]]) shrub(b, x, z, r);
  for (let x = 80; x < 101; x += 0.45) { flower(b, x + rr(-0.1, 0.1), -44.1 + rr(-0.15, 0.15), rr(0.25, 0.4), rpickC([0xf2cf5b, 0xf7f3ea, 0xe88fa8])); flower(b, x + rr(-0.1, 0.1), -19.9 + rr(-0.15, 0.15), rr(0.25, 0.4), rpickC([0xf2cf5b, 0xf7f3ea, 0xe88fa8])); }
  const bench = (bt, x, z, ry, col) => {
    const c = Math.cos(ry), s = Math.sin(ry), P = (dx, dz) => [x + dx * c + dz * s, z - dx * s + dz * c];
    let p = P(0, 0); bt.rbox(p[0], 0.45, p[1], 1.8, 0.07, 0.45, ry, col || 0x8a5a36);
    p = P(0, 0.22); bt.rbox(p[0], 0.75, p[1], 1.8, 0.35, 0.06, ry, col || 0x8a5a36, -0.15);
    for (const dx of [-0.8, 0.8]) { p = P(dx, 0); mt.rbox(p[0], 0.22, p[1], 0.06, 0.45, 0.4, ry, 0x2e3438); }
  };
  bench(b, 86, -18.5, PI); bench(b, 99, -18.5, PI); bench(b, 86, -45.8, 0); bench(b, 99, -45.8, 0);
  // the portico: a low stylobate (walk-through), six columns, the entablature with the sign, a pediment with the emblem
  b.box(74.6, 78, 0, 0.12, -42.4, -21.6, 0xe8e1d2); b.box(74.15, 74.6, 0, 0.06, -42.4, -21.6, 0xddd5c4);
  const colZ = [-40.8, -37.6, -34.6, -29.4, -26.4, -23.2];
  for (const z of colZ) {
    const x = 75.3;
    b.box(x - 0.5, x + 0.5, 0.12, 0.32, z - 0.5, z + 0.5, STONE_L); b.cyl(x, z, 0.32, 0.45, 0.46, STONE_L, B0.cyl16);
    b.cyl(x, z, 0.45, 5.5, 0.38, 0xeee8da, B0.cyl16);
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; b.box(x + Math.cos(a) * 0.37 - 0.02, x + Math.cos(a) * 0.37 + 0.02, 0.6, 5.35, z + Math.sin(a) * 0.37 - 0.02, z + Math.sin(a) * 0.37 + 0.02, 0xdcd4c2); }
    b.cyl(x, z, 5.5, 5.62, 0.46, STONE_L, B0.cyl16); b.box(x - 0.55, x + 0.55, 5.62, 5.85, z - 0.55, z + 0.55, STONE_L);
    for (const s of [-1, 1]) b.obj(B0.cyl, x - 0.4, 5.6, z + s * 0.45, 0.12, 0.2, 0.12, 0, 0, PI / 2, STONE_L);
    AB(x - 0.42, x + 0.42, z - 0.42, z + 0.42, 6);
  }
  b.box(74.75, 78, 5.85, 6.25, -42.4, -21.6, 0xeae3d4);
  b.box(74.8, 78, 6.25, 6.95, -42.4, -21.6, STONE);
  b.box(74.5, 78.2, 6.95, 7.2, -42.65, -21.35, STONE_L);
  for (let z = -42.2; z < -21.7; z += 0.4) b.box(74.62, 74.8, 6.85, 6.95, z, z + 0.2, STONE_L);
  b.box(74.8, 77.8, 5.82, 5.85, -42.3, -21.7, 0xd8d0be);
  for (let z = -41.5; z < -22; z += 1.6) b.box(74.9, 77.7, 5.6, 5.82, z, z + 0.08, 0xd8d0be);
  lt.quad(R('bankSign'), 74.78, 6.6, -32, 10.4, 1.22 * 0.5, 'w');
  for (const z of [-42.3, -21.7]) b.box(74.78, 74.8, 6.3, 6.9, z, z + 0.01, STONE);
  {
    const tri = new THREE.Shape(); tri.moveTo(25.4, 7.2); tri.lineTo(38.6, 7.2); tri.lineTo(32, 9.35); tri.lineTo(25.4, 7.2);
    const g = ni(new THREE.ExtrudeGeometry(tri, { depth: 3.2, bevelEnabled: false }));
    b.put(g, T(74.85, 0, 0, 1, 1, 1, 0, PI / 2, 0), STONE);
    const ang = Math.atan2(2.15, 6.6), L = Math.hypot(6.6, 2.15) + 0.3;
    for (const s of [-1, 1]) b.rbox(76.4, 8.3 + 0.1, -32 + s * 3.3, 3.6, 0.22, L, 0, STONE_L, s * ang);
    b.quad(R('emblem'), 74.83, 7.95, -32, 1.3, 1.3, 'w');
    gd.ball(76.4, 9.5, -32, 0.22, 0.27, 0.22, 0xf0c75a, B0.ball6); gd.obj(B0.cap, 76.4, 9.6, -32, 0.25, 0.17, 0.25, 0, 0, 0, 0xc99a3a);
  }
  // ---------------- the building's shell
  const wallBox = (x0, x1, z0, z1, col, y0) => { b.box(x0, x1, y0 || 0, h, z0, z1, col); if (!y0) AB(x0, x1, z0, z1, h); };
  wallBox(77.8, 78.2, -42.2, -33.5, STONE); wallBox(77.8, 78.2, -30.5, -21.8, STONE); b.box(77.8, 78.2, 4.4, h, -33.5, -30.5, STONE);
  wallBox(101.8, 102.2, -42.2, -21.8, STONE); wallBox(78.2, 101.8, -42.2, -41.8, STONE); wallBox(78.2, 101.8, -22.2, -21.8, STONE);
  // the vault wall: two plain sections and a middle one with the round doorway cut out
  b.box(91.7, 92.3, 0, h, -41.8, -35, 0x80878e); b.box(91.7, 92.3, 0, h, -29, -22.2, 0x80878e);
  AB(91.7, 92.3, -42, -33, h); AB(91.7, 92.3, -31, -22, h);
  {
    const sh = new THREE.Shape(); sh.moveTo(29, 0); sh.lineTo(35, 0); sh.lineTo(35, h); sh.lineTo(29, h); sh.lineTo(29, 0);
    const hole = new THREE.Path(); hole.absarc(32, 1.5, 1.45, 0, TAU, true); sh.holes.push(hole);
    const g = ni(new THREE.ExtrudeGeometry(sh, { depth: 0.6, bevelEnabled: false, curveSegments: 28 }));
    b.put(g, T(91.7, 0, 0, 1, 1, 1, 0, PI / 2, 0), 0x80878e);
    const g2 = ni(new THREE.ExtrudeGeometry(sh, { depth: 0.02, bevelEnabled: false, curveSegments: 28 }));
    b.put(g2, T(91.68, 0, 0, 1, 1, 1, 0, PI / 2, 0), UPPER);
  }
  // outside: rusticated base, quoins, pilasters, cornice
  const outs = [[WBW, [[-42.2, -33.75], [-30.25, -21.8]]], [WBE, [[-42.2, -21.8]]], [WBN, [[77.8, 102.2]]], [WBS, [[77.8, 102.2]]]];
  for (const [W, segs] of outs) for (const [u0, u1] of segs) {
    lbox(b, W, u0, u1, 0, 1.3, 0.2, 0.28, STONE_D);
    for (const y of [0.43, 0.86]) lbox(b, W, u0, u1, y - 0.02, y + 0.02, 0.28, 0.285, 0xb8ae9a);
    lbox(b, W, u0, u1, 1.3, 1.42, 0.2, 0.3, STONE_L);
    lbox(b, W, u0, u1, 5.55, 5.75, 0.2, 0.3, STONE_L);
  }
  for (const [x, z] of [[77.8, -42.2], [102.2, -42.2], [77.8, -21.8], [102.2, -21.8]]) for (let y = 1.42, k = 0; y < 5.5; y += 0.5, k++) { const e = k % 2 ? 0.35 : 0.55; b.box(x - e * (x > 90 ? 1 : -1) * 0 - 0.32, x + 0.32, y, y + 0.46, z - 0.32, z + 0.32, STONE_L); }
  const pil = (W, u) => { lbox(b, W, u - 0.4, u + 0.4, 1.42, 5.3, 0.2, 0.32, STONE_L); lbox(b, W, u - 0.5, u + 0.5, 5.3, 5.55, 0.2, 0.38, STONE_L); };
  for (const u of [86.6, 92, 97, 101.4]) { pil(WBN, u); pil(WBS, u); }
  pil(WBN, 78.6); pil(WBS, 78.6);
  for (const z of [-41.4, -22.6]) pil(WBE, z);
  // windows: tall arched panes (warm at night), stone surrounds with keystones; muntins through the wall
  const bWindow = (W, u, y0, w, wh) => {
    const t = 0.2, r = w / 2;
    // glass 2 cm out from the stone; the inside "sky" 2.5 cm in front of the plaster (the wall isn't cut)
    lq(gw, W, null, u, y0 + wh / 2, t + 0.02, w, wh, true, GLASS); lobj(gw, W, B0.semi, u, y0 + wh, t + 0.02, r, r, 1, true, GLASS);
    lq(sk, W, null, u, y0 + wh / 2, -t - 0.04, w, wh, false, 0xffffff); lobj(sk, W, B0.semi, u, y0 + wh, -t - 0.04, r, r, 1, false, 0xffffff);
    lbox(b, W, u - r - 0.2, u - r, y0 - 0.1, y0 + wh, t, t + 0.1, STONE_L); lbox(b, W, u + r, u + r + 0.2, y0 - 0.1, y0 + wh, t, t + 0.1, STONE_L);
    lobj(b, W, B0.arc, u, y0 + wh, t + 0.06, r + 0.1, r + 0.1, 1.3, true, STONE_L);
    lbox(b, W, u - 0.14, u + 0.14, y0 + wh + r - 0.05, y0 + wh + r + 0.32, t, t + 0.14, STONE_D);
    lbox(b, W, u - r - 0.3, u + r + 0.3, y0 - 0.22, y0 - 0.08, t, t + 0.2, STONE_L);
    lbox(b, W, u - 0.03, u + 0.03, y0, y0 + wh + r - 0.02, -t - 0.06, t + 0.035, 0xf7f3ea);
    for (const f of [0.33, 0.66, 1.0]) { lbox(b, W, u - r, u - 0.03, y0 + wh * f - 0.03, y0 + wh * f + 0.03, -t - 0.06, t + 0.035, 0xf7f3ea); lbox(b, W, u + 0.03, u + r, y0 + wh * f - 0.03, y0 + wh * f + 0.03, -t - 0.06, t + 0.035, 0xf7f3ea); }
    lbox(b, W, u - r - 0.12, u - r, y0 - 0.05, y0 + wh, -t - 0.07, -t, 0x5a3a24); lbox(b, W, u + r, u + r + 0.12, y0 - 0.05, y0 + wh, -t - 0.07, -t, 0x5a3a24);
    lobj(b, W, B0.arc, u, y0 + wh, -t - 0.035, r + 0.06, r + 0.06, 0.7, false, 0x5a3a24);
    lbox(b, W, u - r - 0.2, u + r + 0.2, y0 - 0.12, y0 - 0.04, -t - 0.16, -t, 0x5a3a24);
  };
  for (const u of [84.4, 89.0]) bWindow(WBN, u, 1.75, 1.5, 2.5);   // (no window at 80.6: the founder's portrait hangs there)
  for (const u of [84.4, 89.0]) bWindow(WBS, u, 1.75, 1.5, 2.5);
  for (const u of [-38.9, -25.1]) bWindow(WBW, u, 1.75, 1.5, 2.5);
  // vault facades: blind panels with small barred slits up high
  for (const W of [WBN, WBS]) for (const u of [94.5, 99.2]) {
    lbox(b, W, u - 1.2, u + 1.2, 1.9, 4.8, 0.2, 0.24, STONE_D);
    lq(gw, W, null, u, 4.4, 0.26, 1.4, 0.35, true, 0x5a6a78);
    for (let k = -0.6; k <= 0.61; k += 0.2) lbox(mt, W, u + k - 0.02, u + k + 0.02, 4.22, 4.58, 0.24, 0.29, 0x3a3f46);
  }
  // ATM in the south facade
  {
    const W = WBS, u = 80.9;
    lbox(b, W, u - 0.7, u + 0.7, 0, 2.3, 0.2, 0.35, STONE_L); lbox(b, W, u - 0.55, u + 0.55, 0.2, 2.0, 0.35, 0.62, 0x3a4046);
    lq(lt, W, R('atm'), u, 1.3, 0.635, 0.82, 1.24, true); lbox(b, W, u - 0.6, u + 0.6, 2.0, 2.12, 0.35, 0.8, GREEN);
    AB(u - 0.7, u + 0.7, -21.8, -21.15, 2.3);
  }
  // the entrance: bronze surround, transom, the EST. plaque, lamps either side
  {
    const BR = 0x8a6a3a;
    // (the surround reaches 2 cm into the opening, past the wall's ends: no shared faces on the jambs)
    gd.box(77.68, 78.32, 0, 4.4, -33.8, -33.48, BR); gd.box(77.68, 78.32, 0, 4.4, -30.52, -30.2, BR);
    gd.box(77.67, 78.33, 4.38, 4.62, -33.81, -30.19, BR); gd.box(77.7, 78.3, 3.2, 3.32, -33.5, -30.5, BR);
    gw.quad(null, 77.98, 3.86, -32, 3.0, 1.08, 'w', GLASS); sk.quad(null, 78.02, 3.86, -32, 3.0, 1.08, 'e', 0xffffff);
    for (const z of [-32.75, -32, -31.25]) gd.box(77.94, 78.06, 3.32, 4.4, z - 0.025, z + 0.025, BR);
    b.quad(R('est'), 77.78, 4.95, -32, 2.6, 0.32, 'w');
    gd.box(77.76, 78.24, 0, 0.135, -33.48, -30.52, BR);
    for (const z of [-34.2, -29.8]) { mt.box(77.6, 77.8, 2.3, 2.42, z - 0.08, z + 0.08, 0x2e3438); gw.ball(77.48, 2.6, z, 0.15, 0.2, 0.15, 0xfff1d0); mt.cyl(77.48, z, 2.78, 2.9, 0.12, 0x2e3438, B0.cone); mt.box(77.46, 77.62, 2.38, 2.44, z - 0.02, z + 0.02, 0x2e3438); }
  }
  // sliding glass doors (their own meshes) and the collider in the gap while they're shut
  {
    const leaves = [];
    for (const s of [-1, 1]) {
      const g = new THREE.Group(); g.position.set(78, 0, -32 + s * 0.75); HX.scene.add(g);
      const fr = new Batch(), gp = new Batch();
      fr.box(-0.04, 0.04, 0.05, 3.18, -0.75, -0.67, 0x8a6a3a); fr.box(-0.04, 0.04, 0.05, 3.18, 0.67, 0.75, 0x8a6a3a);
      fr.box(-0.034, 0.034, 0.05, 0.22, -0.67, 0.67, 0x8a6a3a); fr.box(-0.034, 0.034, 3.05, 3.18, -0.67, 0.67, 0x8a6a3a);
      fr.box(-0.1, 0.1, 1.0, 1.4, -s * 0.6 - 0.02, -s * 0.6 + 0.02, 0xd9b456);
      fr.quad(R('mono'), -0.045, 2.1, 0, 0.5, 0.25, 'w', 0xffffff);
      gp.box(-0.012, 0.012, 0.22, 3.05, -0.67, 0.67, 0xcfe3ee);
      const fm = fr.mesh(MAT.gold, false, g); const gm = gp.mesh(MAT.glass, false, g);
      leaves.push({ g, s });
    }
    const box = AB(77.85, 78.15, -33.5, -30.5, 3.2);
    S.door = { leaves, box, t: 0 };
  }
  // ---------------- the lobby
  b.box(78.2, 91.7, 0, 0.05, -41.8, -22.2, 0x8a7a62);
  const floorM = new THREE.Mesh(new THREE.PlaneGeometry(13.5, 19.6), MAT.floor); floorM.rotation.x = -PI / 2; floorM.position.set(84.95, 0.064, -32); floorM.receiveShadow = true;
  floorM.matrixAutoUpdate = false; floorM.updateMatrix(); HX.scene.add(floorM);
  // wall finishes: dark wood wainscot, a brass rail, cream walls, a white crown moulding
  // (in a corner the skin of the cross wall stops where the long wall's skin begins, part by part: butt joints,
  // no two faces in one plane; ta / tb: trim the start / the end of this run)
  const lobbySkin = (W, u0, u1, d, ta, tb) => {
    const U = (k) => [u0 + (ta ? k : 0), u1 - (tb ? k : 0)];
    let [a, c] = U(0.05); lbox(b, W, a, c, 0.05, 1.2, d, d - 0.05, WOOD);
    for (let u = u0 + 0.15; u < u1 - 0.6; u += 1.05) lbox(b, W, u, Math.min(u + 0.85, u1 - 0.15), 0.3, 1.0, d - 0.05, d - 0.07, 0x7e5238);
    [a, c] = U(0.07); lbox(gd, W, a, c, 1.2, 1.27, d - 0.02, d - 0.07, BRASS);
    [a, c] = U(0.015); lbox(b, W, a, c, 1.27, 5.6, d, d - 0.015, UPPER);
    [a, c] = U(0.14); lbox(b, W, a, c, 5.6, 6.0, d, d - 0.14, CROWN);
    [a, c] = U(0.06); lbox(b, W, a, c, 5.45, 5.6, d, d - 0.06, CROWN);
  };
  lobbySkin(WBW, -41.8, -33.8, -0.2, true, false); lobbySkin(WBW, -30.2, -22.2, -0.2, false, true);
  lobbySkin(WBN, 78.2, 91.7, -0.2); lobbySkin(WBS, 78.2, 91.7, -0.2);
  lobbySkin(WV, -41.8, -35, -0.3, true, false); lobbySkin(WV, -29, -22.2, -0.3, false, true);

  b.box(78.2, 78.3, 4.62, 6.0, -33.8, -30.2, UPPER);
  // pilasters along the walls inside
  const ipil = (W, u, d) => { lbox(b, W, u - 0.35, u + 0.35, 0.05, 5.45, d, d - 0.14, CROWN); lbox(b, W, u - 0.45, u + 0.45, 0.05, 0.4, d, d - 0.2, 0xdcd4c2); lbox(b, W, u - 0.45, u + 0.45, 5.2, 5.45, d, d - 0.22, CROWN); lbox(gd, W, u - 0.36, u + 0.36, 5.05, 5.12, d - 0.14, d - 0.16, BRASS); };
  for (const u of [-41.1, -36.6, -27.4, -22.9]) ipil(WBW, u, -0.2);
  for (const u of [82.5, 86.7]) { ipil(WBN, u, -0.2); ipil(WBS, u, -0.2); }
  // two free-standing columns (cover in a fight)
  for (const z of [-37.4, -26.6]) {
    const x = 83;
    b.box(x - 0.5, x + 0.5, 0.05, 0.35, z - 0.5, z + 0.5, 0xdcd4c2); b.cyl(x, z, 0.35, 5.3, 0.36, 0xeee8da, B0.cyl16);
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU + 0.2; b.box(x + Math.cos(a) * 0.35 - 0.02, x + Math.cos(a) * 0.35 + 0.02, 0.5, 5.15, z + Math.sin(a) * 0.35 - 0.02, z + Math.sin(a) * 0.35 + 0.02, 0xdcd4c2); }
    gd.cyl(x, z, 5.3, 5.4, 0.42, BRASS, B0.cyl16); b.box(x - 0.55, x + 0.55, 5.4, 5.7, z - 0.55, z + 0.55, CROWN); b.box(x - 0.6, x + 0.6, 5.7, 6.0, z - 0.6, z + 0.6, CROWN);
    gd.cyl(x, z, 0.35, 0.45, 0.4, BRASS, B0.cyl16);
    AB(x - 0.42, x + 0.42, z - 0.42, z + 0.42, 6);
  }
  // runner rug from the doors to the counter
  b.quad(null, 81.3, 0.08, -32, 6.1, 2.3, 'u', 0xc9a24a); b.quad(null, 81.3, 0.095, -32, 5.9, 2.1, 'u', 0x8a2c2c);
  for (let x = 78.8; x < 84; x += 1.2) b.quad(null, x, 0.11, -32, 0.35, 0.35, 'u', 0xc9a24a, PI / 4);
  // the teller counter: wood panels, a marble top at 1 m, a brass foot rail, and a glass-and-brass security
  // screen with three open windows; behind it the staff stand on a raised floor (the teller is lifted onto it
  // every frame), so the teller reads clearly from the lobby, hands up and all
  {
    const x0 = 86.5, x1 = 87.7, z0 = -40, z1 = -27.5, CT = COUNTER_TOP, D = DAIS;
    b.box(x0, x1 - 0.05, 0, CT - 0.1, z0, z1, 0x7a4a2a); b.box(x0 - 0.05, x1 - 0.1, 0, 0.15, z0 - 0.05, z1 + 0.05, 0x4a2c1a);
    for (let z = z0 + 0.15; z < z1 - 0.5; z += 1.25) { b.box(x0 - 0.04, x0, 0.28, CT - 0.24, z, z + 1.05, 0x8a5a36); b.box(x0 - 0.06, x0 - 0.04, 0.36, CT - 0.32, z + 0.08, z + 0.97, 0x6a3e22); }
    b.box(x0 - 0.15, x1 + 0.15, CT - 0.1, CT, z0 - 0.1, z1 + 0.1, 0xeae5da); gd.box(x0 - 0.17, x0 - 0.15, CT - 0.08, CT - 0.04, z0 - 0.09, z1 + 0.09, BRASS);
    gd.obj(B0.cyl, x0 - 0.25, 0.2, (z0 + z1) / 2, 0.03, z1 - z0, 0.03, PI / 2, 0, 0, BRASS);
    for (let z = z0 + 0.5; z < z1; z += 2) gd.box(x0 - 0.27, x0, 0.18, 0.22, z - 0.02, z + 0.02, BRASS);
    AB(x0, x1, z0, z1, CT);
    // the screen: glass panes between the windows (they stop bullets and jumps), brass mullions, arched windows
    const SB = 2.45, wins = [-37.5, -33.75, -30];
    const panes = [[z0, wins[0] - 0.65], [wins[0] + 0.65, wins[1] - 0.65], [wins[1] + 0.65, wins[2] - 0.65], [wins[2] + 0.65, z1]];
    for (const [a, c] of panes) { gl.box(87.08, 87.12, CT, SB, a, c, 0xd8ecf4); AB(87.04, 87.16, a, c, SB + 0.1); }
    for (const zz of [z0, z1, ...wins.map(w => w - 0.65), ...wins.map(w => w + 0.65)]) gd.box(87.05, 87.15, CT, SB + 0.05, zz - 0.04, zz + 0.04, BRASS);
    gd.box(87.04, 87.16, SB, SB + 0.1, z0 - 0.06, z1 + 0.06, BRASS);
    wins.forEach((w, i) => {
      const ay = 2.02;
      gd.obj(B0.arc, 87.1, ay, w, 0.62, 0.4, 0.5, 0, PI / 2, 0, BRASS);
      for (let k = -0.45; k <= 0.46; k += 0.15) gd.box(87.09, 87.11, ay + Math.sqrt(Math.max(0, 1 - (k / 0.62) * (k / 0.62))) * 0.4 * 0.2, SB, w + k - 0.01, w + k + 0.01, BRASS);
      b.box(87.0, 87.04, SB + 0.16, SB + 0.46, w - 0.55, w + 0.55, GREEN); b.quad(R('teller' + (i + 1)), 86.985, SB + 0.31, w, 1.05, 0.27, 'w');
      gd.box(87.08, 87.12, SB + 0.1, SB + 0.16, w - 0.3, w - 0.26, BRASS); gd.box(87.08, 87.12, SB + 0.1, SB + 0.16, w + 0.26, w + 0.3, BRASS);
      // a name plate (tilted up to the customer), a pen on a chain, deposit slips
      {
        const px = 86.5, py = CT + 0.06, pz = w + 0.35, a = -0.25, nx = -Math.cos(a), ny = -Math.sin(a);
        b.rbox(px, py, pz, 0.08, 0.12, 0.46, 0, 0x6a3e22, 0, a);
        b.put(B0.plane, T(px + nx * 0.055, py + ny * 0.055, pz, 0.42, 0.08, 1, a, -PI / 2, 0), 0xffffff, R('name' + i));
      }
      mt.obj(B0.cyl, 86.65, CT + 0.03, w - 0.4, 0.012, 0.2, 0.012, 0, 0, 1.3, 0x2b2b2b); b.rbox(86.7, CT + 0.008, w - 0.15, 0.18, 0.01, 0.12, 0.3, 0xf7f3ea);
      for (let k = 0; k < 3; k++) b.rbox(87.45, CT + 0.004 + k * 0.012, w - 0.35, 0.22, 0.006, 0.3, k * 0.3, 0xf7f3ea);
      mt.cyl(87.4, w + 0.45, CT, CT + 0.05, 0.06, 0x2b2b2b); b.cyl(87.4, w + 0.45, CT + 0.05, CT + 0.15, 0.02, 0x6a3e22);
      // the teller's monitor and keyboard on the back desk, off to the side so the window stays clear
      const mz = w + 0.8;
      b.box(88.0, 88.12, D + 0.6, D + 0.75, mz - 0.1, mz + 0.1, 0xd8d0bc); b.box(87.95, 88.17, D + 0.75, D + 1.13, mz - 0.27, mz + 0.27, 0xd8d0bc);
      lt.quad(R('monitor'), 88.185, D + 0.94, mz, 0.42, 0.32, 'e');
      b.box(88.15, 88.3, D + 0.6, D + 0.625, w + 0.05, w + 0.5, 0x3a3a3a);
    });
    gd.obj(B0.dome, 86.62, CT, -33.2, 0.07, 0.07, 0.07, 0, 0, 0, BRASS); gd.cyl(86.62, -33.2, CT + 0.06, CT + 0.1, 0.012, BRASS);   // the bell
    b.box(86.55, 86.6, CT, CT + 0.28, -38.2, -37.6, 0x6a3e22); b.quad(R('nextWin'), 86.535, CT + 0.14, -37.9, 0.52, 0.2, 'w');
    // the raised floor behind the counter, carpeted, with a brass nosing; the back desk on it
    const dx1 = 89.75, dz0 = -39.6, dz1 = -27.9;
    b.box(x1, dx1, 0, D, dz0, dz1, 0x6e4630);
    b.quad(null, (x1 + dx1) / 2 - 0.02, D + 0.016, (dz0 + dz1) / 2, dx1 - x1 - 0.1, dz1 - dz0 - 0.1, 'u', 0x2b5a44);
    gd.box(dx1 - 0.02, dx1 + 0.03, D - 0.06, D + 0.01, dz0 - 0.03, dz1 + 0.03, BRASS);
    for (const z of [dz0, dz1]) gd.box(x1 + 0.05, dx1 - 0.02, D - 0.06, D + 0.01, z - 0.03, z + 0.03, BRASS);
    b.box(87.88, 88.3, D, D + 0.55, dz0 + 0.1, dz1 - 0.1, 0x6a3e22); b.box(87.86, 88.32, D + 0.55, D + 0.6, dz0 + 0.08, dz1 - 0.08, 0x7a4a2a);
    AB(x1, dx1, dz0, dz1, 0.45);   // (pushOut ignores boxes under 0.4 m: the staff floor is a solid step)
    S.dais = { x0: x1 - 0.05, x1: dx1 + 0.05, z0: dz0 - 0.05, z1: dz1 + 0.05, y: D };
  }
  // queue posts with red ropes
  {
    const rope = (xa, xb, z) => { const n = 4; for (let k = 0; k < n; k++) { const t0 = k / n, t1 = (k + 1) / n, s0 = Math.sin(t0 * PI) * 0.16, s1 = Math.sin(t1 * PI) * 0.16; const xa0 = xa + (xb - xa) * t0, xb1 = xa + (xb - xa) * t1; const y0 = 0.9 - s0, y1 = 0.9 - s1; b.rbox((xa0 + xb1) / 2, (y0 + y1) / 2, z, Math.hypot(xb1 - xa0, y1 - y0) + 0.02, 0.04, 0.04, 0, 0x9a2a2a, 0, Math.atan2(y1 - y0, xb1 - xa0)); } };
    for (const z of [-29.4, -35.6]) {
      for (const x of [84.3, 85.9]) { gd.cyl(x, z, 0.03, 0.1, 0.16, BRASS, B0.cyl16); gd.cyl(x, z, 0.1, 0.92, 0.03, BRASS); gd.ball(x, 0.96, z, 0.05, 0.05, 0.05, BRASS, B0.ball6); }
      rope(84.3, 85.9, z);
    }
    gd.cyl(84.0, -36.6, 0.03, 0.1, 0.18, BRASS, B0.cyl16); gd.cyl(84.0, -36.6, 0.1, 1.3, 0.025, BRASS);
    b.box(83.98, 84.02, 1.3, 1.58, -37.1, -36.1, 0x5a2a2a); b.quad(R('wait'), 83.965, 1.44, -36.6, 0.96, 0.24, 'w');
  }
  // information desk with a green banker's lamp; benches; the manager's and loans doors; plants
  {
    b.box(78.3, 80.5, 0, 1.0, -24.3, -22.2, 0x7a4a2a); b.box(78.25, 80.6, 1.0, 1.08, -24.4, -22.2, 0xeae5da);
    for (const z of [-23.9, -22.9]) b.box(80.5, 80.52, 0.2, 0.85, z - 0.35, z + 0.35, 0x8a5a36);
    b.box(80.55, 80.6, 1.08, 1.34, -23.7, -22.8, GREEN); b.quad(R('info'), 80.615, 1.21, -23.25, 0.86, 0.2, 'e');
    gd.cyl(79.2, -23.0, 1.08, 1.1, 0.1, BRASS); gd.cyl(79.2, -23.0, 1.1, 1.35, 0.015, BRASS); b.obj(B0.cyl, 79.2, 1.4, -23.0, 0.08, 0.45, 0.08, 0, 0, PI / 2, 0x2f7a4a); lt.box(78.98, 79.42, 1.33, 1.35, -23.05, -22.95, 0xfff1d0);
    for (let k = 0; k < 3; k++) b.box(79.6 + k * 0.18, 79.75 + k * 0.18, 1.08, 1.3, -23.9, -23.75, rpickC([0x2b5a44, 0xc9a24a, 0x8a2c2c]));
    AB(78.2, 80.6, -24.4, -22.2, 1.1);
    bench(b, 83.25, -22.85, PI, 0x6e4630); bench(b, 83.3, -41.15, 0, 0x6e4630);
    // (the doors stand clear of the windows: the loans office under the founder's portrait)
    for (const [x, W, key] of [[81.4, WBS, 'manager'], [80.6, WBN, 'loans']]) {
      lbox(b, W, x - 0.62, x + 0.62, 0.05, 2.6, -0.2, -0.26, 0x5a3420); lbox(b, W, x - 0.55, x + 0.55, 0.05, 2.5, -0.26, -0.3, 0x7a4a2a);
      lbox(b, W, x - 0.45, x - 0.05, 0.3, 1.2, -0.3, -0.32, 0x6a3e22); lbox(b, W, x + 0.05, x + 0.45, 0.3, 1.2, -0.3, -0.32, 0x6a3e22);
      lbox(b, W, x - 0.45, x - 0.05, 1.4, 2.3, -0.3, -0.32, 0x6a3e22); lbox(b, W, x + 0.05, x + 0.45, 1.4, 2.3, -0.3, -0.32, 0x6a3e22);
      lobj(gd, W, B0.ball6, x + 0.4, 1.15, -0.33, 0.05, 0.05, 0.05, false, BRASS);
      lq(b, W, R(key), x, 2.85, -0.235, 0.9, 0.2, false);
    }
    for (const [x, z] of [[78.85, -41.15], [85.5, -41.15], [84.6, -22.8]]) {
      b.cyl(x, z, 0, 0.55, 0.32, 0x2b5a44, B0.frust); gd.cyl(x, z, 0.5, 0.56, 0.33, BRASS);
      for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; b.obj(B0.blob, x + Math.cos(a) * 0.35, 1.0 + (k % 3) * 0.25, z + Math.sin(a) * 0.35, 0.42, 0.1, 0.16, 0.5, -a, 0.6, rpickC([0x4f9a3a, 0x63b043, 0x3f8a3a])); }
      b.cyl(x, z, 0.55, 1.2, 0.05, 0x6b4423);
      AB(x - 0.33, x + 0.33, z - 0.33, z + 0.33, 1.2);
    }
  }
  // the founder's portrait, the rates board, clocks, the banner, security cameras
  lq(b, WBN, R('portrait'), 80.6, 4.55, -0.23, 1.15, 1.44, false);
  lbox(gd, WBN, 80.0, 81.2, 3.72, 3.76, -0.2, -0.26, BRASS); lobj(lt, WBN, B0.cone, 80.6, 5.42, -0.4, 0.15, 0.12, 0.08, false, 0xfff1d0);
  lq(b, WBS, R('rates'), 79.7, 2.4, -0.235, 0.9, 1.12, false);
  lq(b, WV, R('banner'), -32, 4.7, -0.335, 11.0, 1.03, false);
  for (const z of [-38.6, -25.4]) { lq(b, WV, R('clock'), z, 3.5, -0.335, 0.8, 0.8, false); lobj(gd, WV, B0.ring, z, 3.5, -0.335, 0.42, 0.42, 0.5, false, BRASS); }
  lq(b, WBW, R('clock'), -35.6, 4.6, -0.235, 0.7, 0.7, false);
  const cam = (x, z, ry) => {
    mt.box(x - 0.06, x + 0.06, 5.25, 5.9, z - 0.06, z + 0.06, 0xe8e8e8);
    const c = Math.cos(ry), s = Math.sin(ry);
    mt.rbox(x + s * 0.18, 5.25, z + c * 0.18, 0.18, 0.18, 0.42, ry, 0xe8e8e8, 0.35);
    mt.obj(B0.cyl, x + s * 0.4, 5.17, z + c * 0.4, 0.06, 0.06, 0.06, PI / 2 + 0.35, ry, 0, 0x2b2b2b);
    lt.ball(x + s * 0.1, 5.38, z + c * 0.1, 0.025, 0.025, 0.025, 0xff3a2a, B0.ball6);
  };
  cam(78.55, -41.45, PI * 0.25); cam(78.55, -22.55, PI * 0.75); cam(91.35, -41.45, -PI * 0.25); cam(91.35, -22.55, -PI * 0.75); cam(101.45, -22.55, -PI * 0.75); cam(92.65, -41.45, PI * 0.25);
  // chandeliers (emissive globes) on rods
  for (const [x, z, big] of [[81.6, -36.6, 0], [84.6, -32, 1], [81.6, -27.4, 0]]) {
    const y = big ? 4.2 : 4.5, r = big ? 0.85 : 0.6;
    gd.cyl(x, z, y + 0.25, 6.0, 0.025, BRASS); gd.cyl(x, z, y - 0.05, y + 0.25, r * 0.35, BRASS, B0.frust);
    gd.obj(B0.ring, x, y, z, r, r, r, PI / 2, 0, 0, BRASS);
    const n = big ? 8 : 6;
    for (let k = 0; k < n; k++) { const a = k / n * TAU; lt.ball(x + Math.cos(a) * r, y + 0.15, z + Math.sin(a) * r, 0.11, 0.13, 0.11, 0xfff1d0, B0.ball6); gd.cyl(x + Math.cos(a) * r, z + Math.sin(a) * r, y, y + 0.06, 0.06, BRASS); }
    lt.ball(x, y - 0.15, z, 0.16, 0.16, 0.16, 0xfff1d0, B0.ball6);
  }
  // sconces on the pilasters
  for (const u of [-41.1, -22.9]) { lobj(gd, WBW, B0.cyl, u, 3.4, -0.45, 0.05, 0.25, 0.05, false, BRASS); lobj(lt, WBW, B0.ball6, u, 3.62, -0.48, 0.1, 0.13, 0.1, false, 0xfff1d0); }
  // behind the counter: filing cabinets, a water cooler, the staff door, a coat stand
  for (let k = 0; k < 3; k++) {
    const z0 = -41.75 + k * 1.0;
    b.box(91.0, 91.68, 0, 1.35, z0, z0 + 0.95, 0x7d8a7a);
    for (let d = 0; d < 3; d++) { b.box(90.98, 91.0, 0.1 + d * 0.42, 0.46 + d * 0.42, z0 + 0.05, z0 + 0.9, 0x8d9a8a); mt.box(90.94, 90.98, 0.36 + d * 0.42, 0.4 + d * 0.42, z0 + 0.35, z0 + 0.6, 0xc9ccd2); }
  }
  for (let k = 0; k < 4; k++) b.rbox(91.3, 1.36 + k * 0.03, -40.8 + k * 0.05, 0.3, 0.03, 0.4, rr(-0.3, 0.3), rpickC([0xf7f3ea, 0xe8dcc0]));
  AB(90.98, 91.7, -41.8, -38.8, 1.35);
  b.box(91.1, 91.5, 0, 1.0, -23.0, -22.6, 0xe8e8e8); gl.cyl(91.3, -22.8, 1.0, 1.45, 0.16, 0x9fd0e6, B0.cyl); b.cyl(91.3, -22.8, 1.45, 1.52, 0.1, 0x4a8ab0);
  AB(91.1, 91.5, -23.0, -22.4, 1.5);
  lbox(b, WBS, 90.05, 91.05, 0.05, 2.6, -0.2, -0.28, 0x7a4a2a); lobj(gd, WBS, B0.ball6, 90.9, 1.15, -0.31, 0.05, 0.05, 0.05, false, BRASS); lq(b, WBS, R('staff'), 90.55, 2.85, -0.235, 0.9, 0.2, false);
  // the vault doorway from the lobby: a massive steel ring with rivets, a plaque, a threshold
  mt.obj(B0.torus, 91.64, 1.5, -32, 1.62, 1.62, 1.2, 0, PI / 2, 0, 0x8c949c);
  mt.obj(B0.torus, 92.36, 1.5, -32, 1.62, 1.62, 1.2, 0, PI / 2, 0, 0x8c949c);
  for (let k = 0; k < 24; k++) { const a = k / 24 * TAU; if (Math.sin(a) < -0.9) continue; mt.ball(91.58, 1.5 + Math.sin(a) * 1.85, -32 + Math.cos(a) * 1.85, 0.05, 0.05, 0.05, 0xd0d6dc, B0.ball6); }
  b.box(91.6, 91.7, 3.38, 3.72, -32.75, -31.25, 0x3a3f46); lq(b, WV, R('vaultPl'), -32, 3.55, -0.415, 1.3, 0.28, false);
  mt.box(91.65, 92.35, 0, 0.09, -32.9, -31.1, 0xa9b2bb);
  for (let k = 0; k < 6; k++) b.quad(null, 90.9, 0.08, -33.0 + k * 0.4, 0.5, 0.2, 'u', k % 2 ? 0x2b2b2b : 0xf2c23a, PI / 4);
  // ---------------- the vault
  {
    const SP = 0x7c848c, SP2 = 0x8e959c;
    for (let x = 92.3, i = 0; x < 101.79; x += 1.0, i++) for (let z = -41.8, j = 0; z < -22.21; z += 1.0, j++) { const w = Math.min(1, 101.8 - x), d = Math.min(1, -22.2 - z); b.quad(null, x + w / 2, 0.065, z + d / 2, w - 0.03, d - 0.03, 'u', (i + j) % 2 ? 0x6d737a : 0x666c73); }
    b.box(92.3, 101.8, 0, 0.05, -41.8, -22.2, 0x3a3f46);
    const vSkin = (W, u0, u1, d) => {
      lbox(b, W, u0, u1, 0.05, 1.3, d, d - 0.04, SP); lbox(b, W, u0, u1, 1.3, 6, d, d - 0.02, SP2);
      for (let u = u0 + 1.2; u < u1 - 0.3; u += 1.2) lbox(b, W, u - 0.025, u + 0.025, 0.05, 5.6, d - 0.02, d - 0.05, 0x6d757e);
      lbox(b, W, u0, u1, 1.28, 1.34, d - 0.02, d - 0.06, 0x6d757e);
      for (let u = u0 + 0.6; u < u1 - 0.2; u += 1.2) for (const y of [0.3, 1.0, 2.0, 4.6]) lobj(b, W, B0.ball6, u, y, d - 0.04, 0.03, 0.03, 0.03, false, 0xb0b8c0);
    };
    vSkin(WBN, 92.3, 101.8, -0.2); vSkin(WBS, 92.3, 101.8, -0.2); vSkin(WBE, -41.8, -22.2, -0.2);
    const WVv = WL('z', 92, -1, 0.6);   // the vault wall seen from the vault (its skin used to be buried in the wall)
    vSkin(WVv, -41.8, -34.2, -0.3); vSkin(WVv, -29.8, -22.2, -0.3);
    // north wall: shelves of gold acorns and gold bars
    const shelfUnit = (W, u0, u1, d0, d1, fill) => {
      for (let u = u0; u <= u1 + 0.01; u += (u1 - u0) / 3) lbox(mt, W, u - 0.04, u + 0.04, 0, 2.75, d0, d1, 0x5d656e);
      for (const y of [0.35, 1.0, 1.65, 2.3]) { lbox(mt, W, u0, u1, y - 0.04, y, d0, d1, 0x6d757e); fill(y); }
    };
    const low = HX.quality === 'low';
    shelfUnit(WBN, 93.0, 100.6, -0.27, -0.95, (y) => {
      if (y === 0.35 || y === 1.65) {
        for (let x = 93.25; x < 100.4; x += low ? 0.45 : 0.3) for (const z of [-41.55, -41.25]) acornGeo(gd, x + (z > -41.4 ? 0.15 : 0), y + 0.13, z, 1.1, 0xf0c75a, 0xc99a3a, rr(0, 3));
      } else {
        for (let x = 93.3; x < 100.3; x += 0.9) { for (let r = 0; r < 3; r++) for (let c = 0; c < 3 - r; c++) gd.box(x + c * 0.24 + r * 0.12 - 0.1, x + c * 0.24 + r * 0.12 + 0.1, y + r * 0.08, y + r * 0.08 + 0.08, -41.6, -41.2, 0xf0c75a); }
      }
    });
    AB(92.9, 100.7, -41.8, -41.0, 2.75);
    // south wall: shelves of Acorn notes
    shelfUnit(WBS, 93.0, 100.6, -0.27, -0.95, (y) => {
      for (let x = 93.2; x < 100.4; x += 0.36) for (let k = 0; k < 3; k++) {
        b.box(x, x + 0.32, y + k * 0.13, y + k * 0.13 + 0.12, -22.92, -22.5, 0x9cc59a);
        b.box(x + 0.12, x + 0.2, y + k * 0.13 + 0.003, y + k * 0.13 + 0.126, -22.93, -22.49, 0xf7f3ea);   // the paper band, clearly proud of the bundle (1 mm flickered)
        b.quad(R('note'), x + 0.16, y + k * 0.13 + 0.06, -22.945, 0.3, 0.11, 'n');
      }
    });
    AB(92.9, 100.7, -23.0, -22.2, 2.75);
    // pallets of bundled notes
    for (const x of [94.4, 99.4]) {
      b.box(x - 0.65, x + 0.65, 0, 0.14, -25.0, -23.4, 0xa87a4a); for (const z of [-24.9, -24.2, -23.5]) b.box(x - 0.65, x + 0.65, 0.14, 0.16, z - 0.06, z + 0.06, 0xb88a5a);
      for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) for (let q = 0; q < 3; q++) {
        if (r === 4 && (c + q) % 2) continue;
        const bx = x - 0.6 + c * 0.32, bz = -24.95 + q * 0.5;
        b.box(bx, bx + 0.3, 0.16 + r * 0.13, 0.28 + r * 0.13, bz, bz + 0.46, 0x9cc59a);
        if (q === 0) b.quad(R('note'), bx + 0.15, 0.22 + r * 0.13, bz - 0.015, 0.28, 0.11, 'n');
      }
      for (const z of [-24.6, -23.8]) b.box(x - 0.67, x + 0.67, 0.14, 0.8, z - 0.02, z + 0.02, 0x5a3a24);
      AB(x - 0.65, x + 0.65, -25.0, -23.4, 0.8);
    }
    // east wall: safe-deposit boxes either side of the Golden Acorn on its pedestal
    for (const [z0, z1] of [[-41.5, -34.4], [-29.6, -22.5]]) {
      b.box(101.3, 101.6, 0.05, 3.7, z0, z1, 0x5d656e);
      const cw = low ? 0.7 : 0.5, chh = low ? 0.55 : 0.42;
      for (let z = z0 + 0.05, i = 0; z + cw <= z1 + 0.01; z += cw, i++) for (let y = 0.15, j = 0; y + chh <= 3.65; y += chh, j++) {
        mt.box(101.24, 101.3, y + 0.02, y + chh - 0.02, z + 0.02, z + cw - 0.02, (i + j) % 3 ? 0xb59a5a : 0x9aa1a8);
        mt.box(101.2, 101.24, y + chh / 2 - 0.03, y + chh / 2 + 0.03, z + cw / 2 - 0.04, z + cw / 2 + 0.04, 0x3a3f46);
        b.box(101.221, 101.225, y + chh - 0.12, y + chh - 0.06, z + 0.06, z + 0.18, 0xf7f3ea);
      }
      AB(101.2, 101.8, z0, z1, 3.7);
    }
    b.box(100.7, 101.5, 0, 1.0, -32.4, -31.6, 0x2b2b2b); gd.box(100.65, 101.55, 1.0, 1.12, -32.45, -31.55, BRASS);
    b.box(100.75, 101.45, 1.12, 1.2, -32.35, -31.65, 0x8a2c2c);
    gl.box(100.75, 101.45, 1.2, 1.95, -32.35, -31.65, 0xe0f0f8);
    acornGeo(gd, 101.1, 1.46, -32, 2.2, 0xffd04a, 0xc99a3a, 0.4);
    b.box(100.68, 100.7, 0.55, 0.75, -32.3, -31.7, 0x2b2b2b); b.quad(R('goldPl'), 100.665, 0.65, -32, 0.55, 0.12, 'w');
    AB(100.65, 101.55, -32.45, -31.55, 1.95);
    // a trolley at the middle with gold bars, coins and bundles
    {
      const x = 97.35, z = -32;
      mt.box(x - 0.5, x + 0.5, 0.55, 0.6, z - 0.4, z + 0.4, 0x5d656e); mt.box(x - 0.5, x + 0.5, 0.15, 0.18, z - 0.4, z + 0.4, 0x5d656e);
      for (const [dx, dz] of [[-0.45, -0.35], [0.45, -0.35], [-0.45, 0.35], [0.45, 0.35]]) { mt.box(x + dx - 0.02, x + dx + 0.02, 0.1, 0.6, z + dz - 0.02, z + dz + 0.02, 0x5d656e); b.cyl(x + dx, z + dz, 0, 0.1, 0.05, 0x2b2b2b); }
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3 - r; c++) gd.box(x - 0.35 + c * 0.24 + r * 0.12, x - 0.15 + c * 0.24 + r * 0.12, 0.6 + r * 0.08, 0.68 + r * 0.08, z - 0.3, z + 0.05, 0xf0c75a);
      for (let k = 0; k < 5; k++) gd.cyl(x + 0.25, z + 0.22, 0.6 + k * 0.025, 0.62 + k * 0.025, 0.07, 0xf0c75a, B0.cyl);
      for (let k = 0; k < 3; k++) { b.box(x - 0.05 - k * 0.03, x + 0.27 - k * 0.03, 0.6 + k * 0.12, 0.72 + k * 0.12, z + 0.1, z + 0.32, 0x9cc59a); b.quad(R('note'), x + 0.11 - k * 0.03, 0.66 + k * 0.12, z + 0.335, 0.3, 0.11, 's'); }
    }
    // lights: caged lamps
    for (const x of [95, 99.2]) {
      mt.cyl(x, -32, 4.2, 6, 0.02, 0x3a3f46); lt.ball(x, 4.0, -32, 0.16, 0.2, 0.16, 0xfff1d0, B0.ball6);
      for (let k = 0; k < 4; k++) mt.obj(B0.ring, x, 4.0, -32, 0.22, 0.22, 0.25, 0, k * PI / 4, 0, 0x3a3f46);
      mt.cyl(x, -32, 3.75, 3.78, 0.23, 0x3a3f46);
    }
  }
  // ---------------- plaza furniture: flags, lamps, planters, benches
  for (const z of [-41.2, -22.8]) {
    b.box(68.6, 69.4, 0, 0.35, z - 0.4, z + 0.4, STONE_L); mt.cyl(69, z, 0.35, 8.0, 0.06, 0xd0d6dc); gd.ball(69, 8.08, z, 0.12, 0.12, 0.12, 0xf0c75a, B0.ball6);
    AB(68.7, 69.3, z - 0.3, z + 0.3, 8);
  }
  for (const z of [-36.2, -27.8]) {
    const x = 73.0;
    b.box(x - 0.28, x + 0.28, 0, 0.4, z - 0.28, z + 0.28, 0x2e3438); mt.cyl(x, z, 0.4, 3.6, 0.07, 0x2e3438);
    for (const s of [-1, 1]) { mt.box(x - 0.04, x + 0.04, 3.4, 3.46, z + s * 0.05, z + s * 0.45, 0x2e3438); gw.ball(x, 3.62, z + s * 0.45, 0.17, 0.22, 0.17, 0xfff1d0); mt.cyl(x, z + s * 0.45, 3.82, 3.92, 0.1, 0x2e3438, B0.cone); }
    gw.ball(x, 4.0, z, 0.19, 0.24, 0.19, 0xfff1d0); mt.cyl(x, z, 4.2, 4.32, 0.12, 0x2e3438, B0.cone);
    AB(x - 0.25, x + 0.25, z - 0.25, z + 0.25, 4);
  }
  for (const [x, z] of [[68.4, -45], [68.4, -19], [73.6, -43.8], [73.6, -20.2]]) {
    b.box(x - 0.6, x + 0.6, 0, 0.7, z - 0.6, z + 0.6, STONE_L); b.box(x - 0.66, x + 0.66, 0.62, 0.72, z - 0.66, z + 0.66, STONE);
    b.ball(x, 1.25, z, 0.62, 0.6, 0.62, 0x4f8a3c, B0.blob1); AB(x - 0.6, x + 0.6, z - 0.6, z + 0.6, 0.9);
  }
  bench(b, 77.15, -39.2, PI / 2, 0x2b5a44); bench(b, 77.15, -24.8, PI / 2, 0x2b5a44);
  // waving flags: two planes whose vertices move a little each frame
  {
    const segs = 10, L = 2.3, FH = 1.45, poles = [[69, -41.2], [69, -22.8]], rect = R('flag');
    const n = poles.length * segs * 6, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3).fill(1), nor = new Float32Array(n * 3);
    const base = [];
    let v = 0;
    for (const [px, pz] of poles) for (let i = 0; i < segs; i++) {
      const u0 = i / segs, u1 = (i + 1) / segs;
      for (const [uu, vv] of [[u0, 0], [u1, 0], [u1, 1], [u0, 0], [u1, 1], [u0, 1]]) {
        base.push(px, pz, uu, vv);
        uv[v * 2] = rect.u0 + uu * (rect.u1 - rect.u0); uv[v * 2 + 1] = rect.v0 + vv * (rect.v1 - rect.v0);
        nor[v * 3] = 1; v++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    const m = new THREE.Mesh(g, MAT.flag); m.castShadow = true; m.frustumCulled = false; HX.scene.add(m);
    S.flags = { g, pos, base: new Float32Array(base), L, FH, top: 7.85 };
    waveFlags(0);
    g.computeBoundingSphere();
  }
  // ---------------- roof (hidden from inside): slab, parapet, a copper dome with a golden acorn on top
  {
    // the slab, with a round opening under the dome: the lobby's skylight (the ceiling below has the same hole)
    {
      const sh = new THREE.Shape(); sh.moveTo(77.8, -42.2); sh.lineTo(102.2, -42.2); sh.lineTo(102.2, -21.8); sh.lineTo(77.8, -21.8); sh.lineTo(77.8, -42.2);
      const hole = new THREE.Path(); hole.absarc(OCX, OCZ, OCR, 0, TAU, true); sh.holes.push(hole);
      rf.put(ni(new THREE.ExtrudeGeometry(sh, { depth: 0.3, bevelEnabled: false, curveSegments: 24 })), T(0, 6.25, 0, 1, 1, 1, PI / 2, 0, 0), 0xe6dfcf);
    }
    // the parapet (its inner faces sit 5 cm inside the walls, never on their faces)
    for (const [x0, x1, z0, z1] of [[77.6, 102.4, -42.4, -41.85], [77.6, 102.4, -22.15, -21.6], [77.6, 78.15, -41.85, -22.15], [101.85, 102.4, -41.85, -22.15]]) {
      rf.box(x0, x1, 5.75, 6.4, z0, z1, STONE_L); rf.box(x0 + 0.1, x1 - 0.1, 6.4, 7.0, z0 + (z1 - z0 > 1 ? 0.1 : 0.1), z1 - 0.1, STONE); rf.box(x0, x1, 7.0, 7.12, z0, z1, STONE_L);
    }
    const dx = 84.6, dz = -32;
    rf.cyl(dx, dz, 6.25, 7.3, 2.35, STONE_L, B0.cyl16); rf.cyl(dx, dz, 7.3, 7.45, 2.5, STONE_L, B0.cyl16);
    for (let k = 0; k < 12; k++) { const a = k / 12 * TAU; gw.quad(null, dx + Math.cos(a) * 2.36, 6.78, dz + Math.sin(a) * 2.36, 0.4, 0.62, 's', 0x5a6a78, 0); }
    rf.obj(B0.dome, dx, 7.45, dz, 2.3, 2.0, 2.3, 0, 0, 0, 0x76a898);
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; rf.obj(B0.arc, dx, 7.45, dz, 2.32, 2.02, 0.4, 0, a, 0, 0x5f8a7d); }
    rf.cyl(dx, dz, 9.4, 9.9, 0.35, STONE_L, B0.cyl16); rf.cyl(dx, dz, 9.9, 10.0, 0.45, 0x76a898, B0.cyl16);
    rg.ball(dx, 10.42, dz, 0.4, 0.5, 0.4, 0xf0c75a, B0.ball); rg.obj(B0.cap, dx, 10.6, dz, 0.46, 0.32, 0.46, 0, 0, 0, 0xc99a3a); rg.cyl(dx, dz, 10.85, 11.1, 0.05, 0xc99a3a);
    rf.box(96.5, 99.0, 6.25, 7.4, -39.5, -37.0, 0xb8bcc2); for (let k = 0; k < 5; k++) rf.box(96.6, 98.9, 6.5 + k * 0.18, 6.54 + k * 0.18, -39.52, -39.48, 0x8a9097);
    rf.cyl(98.2, -25.5, 6.25, 7.2, 0.18, 0x8a9097); rf.cyl(98.2, -25.5, 7.2, 7.35, 0.28, 0x8a9097, B0.cone);
  }
  // ---------------- the grand ceiling: a coffered lobby (cream beams with gilded fillets and rosettes) round
  // a skylight under the dome; a plain steel-beamed ceiling over the vault. It hides with the roof.
  const cl = new Batch(), cg = new Batch(), C = BANK_CEIL;
  {
    const sh = new THREE.Shape(); sh.moveTo(78.2, -41.8); sh.lineTo(91.7, -41.8); sh.lineTo(91.7, -22.2); sh.lineTo(78.2, -22.2); sh.lineTo(78.2, -41.8);
    const hole = new THREE.Path(); hole.absarc(OCX, OCZ, OCR, 0, TAU, true); sh.holes.push(hole);
    cl.put(ni(new THREE.ShapeGeometry(sh, 24)), T(0, C, 0, 1, 1, 1, PI / 2, 0, 0), 0xf3ede0);
    const XL = [80.4, 82.6, 86.6, 89.15], ZL = [-39.4, -36.7, -34, -30, -27.3, -24.6];
    for (const x of XL) { cl.box(x - 0.15, x + 0.15, C - 0.27, C, -41.8, -22.2, CROWN); cg.box(x - 0.04, x + 0.04, C - 0.285, C - 0.27, -41.66, -22.34, BRASS); }
    for (const z of ZL) { cl.box(78.2, 91.7, C - 0.22, C - 0.01, z - 0.13, z + 0.13, CROWN); cg.box(78.34, 91.56, C - 0.235, C - 0.22, z - 0.04, z + 0.04, BRASS); }
    const xs = [78.2, ...XL, 91.7], zs = [-41.8, ...ZL, -22.2];
    for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
      const x = (xs[i] + xs[i + 1]) / 2, z = (zs[j] + zs[j + 1]) / 2;
      if (Math.hypot(x - OCX, z - OCZ) < OCR + 0.5) continue;
      cg.obj(B0.ball6, x, C, z, 0.16, 0.05, 0.16, 0, 0, 0, BRASS); cl.obj(B0.ring, x, C - 0.005, z, 0.32, 0.32, 0.4, PI / 2, 0, 0, 0xe0d4b8);
    }
    // the skylight: a gilded ring at the ceiling, glass (sky-coloured, dark at night) with brass ribs above
    cg.obj(B0.ring, OCX, C - 0.01, OCZ, OCR + 0.04, OCR + 0.04, 0.6, PI / 2, 0, 0, BRASS);
    sk.put(B0.disc, T(OCX, 6.235, OCZ, OCR, OCR, 1, PI / 2, 0, 0), 0xffffff);
    for (let k = 0; k < 8; k++) { const a = k / 8 * PI; cg.rbox(OCX, 6.205, OCZ, OCR * 2, 0.03, 0.04, a, BRASS); }
    cg.obj(B0.ring, OCX, 6.205, OCZ, OCR * 0.55, OCR * 0.55, 0.4, PI / 2, 0, 0, BRASS); cg.ball(OCX, 6.19, OCZ, 0.14, 0.06, 0.14, BRASS, B0.ball6);
    // the vault
    dquad(cl, 92.3, 101.8, -41.8, -22.2, C, 0x7c848c);
    for (const x of [94.7, 97.1, 99.5]) { cl.box(x - 0.12, x + 0.12, C - 0.06, C, -41.8, -22.2, 0x5d656e); cl.box(x - 0.03, x + 0.03, C - 0.28, C - 0.06, -41.8, -22.2, 0x5d656e); cl.box(x - 0.12, x + 0.12, C - 0.32, C - 0.28, -41.8, -22.2, 0x5d656e); }
  }
  // ---------------- meshes
  const roofA = rf.mesh(MAT.A, true), roofG = rg.mesh(MAT.gold, true), ceilA = cl.mesh(MAT.A, false), ceilG = cg.mesh(MAT.gold, false);
  HX.roofs.push({ x0: B.x0, x1: B.x1, z0: B.z0, z1: B.z1, meshes: [roofA, roofG, ceilA, ceilG], ownCeil: ceilA, ceilAt: BANK_CEIL });
  b.mesh(MAT.A, true); mt.mesh(MAT.metal, true); gd.mesh(MAT.gold, true); gw.mesh(MAT.win, false); sk.mesh(MAT.sky, false); lt.mesh(MAT.lit, false); gl.mesh(MAT.glass, false);
  if (HX.quality !== 'low') {
    const L1 = new THREE.PointLight(0xffd49a, 0.8, 20, 1.6); L1.position.set(84.5, 4.3, -32); HX.scene.add(L1); S.lights.push({ L: L1, day: 0.55, night: 1.05 });
    const L2 = new THREE.PointLight(0xffcf70, 0.7, 11, 1.8); L2.position.set(97, 3.4, -32); HX.scene.add(L2); S.lights.push({ L: L2, day: 0.6, night: 0.9 });
  }
  if (HX.vault) HX.vault.set(false);
}

function ease(t){ t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
function waveFlags(time){
  const F = S.flags; if (!F) return;
  const p = F.pos, b = F.base;
  for (let i = 0, n = b.length / 4; i < n; i++) {
    const px = b[i * 4], pz = b[i * 4 + 1], u = b[i * 4 + 2], v = b[i * 4 + 3];
    const d = u * F.L, w = Math.sin(time * 3.1 - d * 2.3 + pz * 0.3) * 0.17 * u + Math.sin(time * 5.3 - d * 4.1) * 0.04 * u;
    p[i * 3] = px + w; p[i * 3 + 1] = F.top - F.FH + v * F.FH - u * u * 0.08; p[i * 3 + 2] = pz + 0.07 + d * 0.98;
  }
  F.g.attributes.position.needsUpdate = true;
}

// ------------------------------------------------------------------ per frame: night glow, doors, vault, safe, flags
function frame(HX, dt){
  if (!ready) return;
  dt = Math.min(dt || 0, 0.1);
  S.clock += dt;
  const night = Math.max(0, Math.min(1, +HX.night || 0));
  if (Math.abs(night - S.nightSeen) > 0.004) {
    S.nightSeen = night;
    MAT.win.emissiveIntensity = night * 1.35;
    MAT.sky.color.setRGB(0.62 + (0.05 - 0.62) * night, 0.8 + (0.08 - 0.8) * night, 0.95 + (0.2 - 0.95) * night);
    for (const l of S.lights) l.L.intensity = l.day + (l.night - l.day) * night;
  }
  // bank doors slide open for anyone close (players on foot, the staff, the cops)
  const D = S.door;
  if (D) {
    let near = false;
    const P = HX.players || [];
    for (let i = 0; i < P.length && !near; i++) { const p = P[i]; if (!p || p.car || !p.pos) continue; if (Math.abs(p.pos.x - 78) < 3.6 && Math.abs(p.pos.z + 32) < 3.2) near = true; }
    const N = HX.npcs || [];
    for (let i = 0; i < N.length && !near; i++) { const n = N[i]; if (!n || n.dead || !n.pos) continue; if (Math.abs(n.pos.x - 78) < 3.6 && Math.abs(n.pos.z + 32) < 3.2) near = true; }
    const tgt = near ? 1 : 0;
    if (D.t !== tgt) {
      D.t += Math.sign(tgt - D.t) * dt * 2.4; D.t = Math.max(0, Math.min(1, D.t));
      const e = ease(D.t);
      for (const L of D.leaves) L.g.position.z = -32 + L.s * (0.75 + e * 1.42);
    }
    D.box.off = D.t > 0.3;
  }
  // the vault door
  const V = S.vault;
  if (V) {
    if (V.anim) {
      V.at += dt; const f = V.at / V.dur;
      if (f < 0.35) { V.spin += dt * (3 + f * 20); V.t = 0; }
      else { V.spin += dt * Math.max(0, 6 * (1 - f)); V.t = (f - 0.35) / 0.65; }
      if (f >= 1) { V.anim = false; V.t = 1; }
      V.apply();
    } else if (V.t === 0) {
      const G = HX.G, prog = G && G.step === 'vault' ? (+G.vault || 0) : 0;
      const want = prog * 14;
      if (Math.abs(want - V.spin) > 0.001 && prog > 0) { V.spin += (want - V.spin) * Math.min(1, dt * 6); V.apply(); }
    }
  }
  // the crew's safe swings open when the job is done
  const SF = S.safe;
  if (SF && SF.t !== SF.target) {
    SF.t += Math.sign(SF.target - SF.t) * dt * 0.9; SF.t = Math.max(0, Math.min(1, SF.t));
    SF.pivot.rotation.y = ease(SF.t) * 1.9;
  }
  if (S.flags) waveFlags(S.clock);
  // the teller stands on the raised floor behind the counter (the core places every NPC at y 0)
  const DS = S.dais;
  if (DS) for (const n of HX.npcs || []) {
    if (n.type !== 'teller' || !n.m || !n.pos) continue;
    if (!(n.pos.x > DS.x0 && n.pos.x < DS.x1 && n.pos.z > DS.z0 && n.pos.z < DS.z1)) continue;
    // (on top of what the core placed this frame; if it placed nothing new, the same lift again, not a second one)
    const g = n.m.group.position, w = n.m.__lift || (n.m.__lift = { out: NaN, base: 0 });
    const base = g.y === w.out ? w.base : g.y;
    w.base = base; w.out = base + DS.y; g.y = w.out;
  }
}

// the top of whatever flat thing covers the floor at x, z (rugs, planks, the staff floor), for contact shadows
const FLOORS = [
  // [x0, x1, z0, z1, top] — first match wins
  [-94.2, -87.8, 77.3, 80.2, 0.114], [-94.9, -92.3, 84.3, 86.3, 0.099], [-97.85, -82.15, 76.15, 87.85, 0.068],
  [87.7, 89.75, -39.6, -27.9, DAIS + 0.016], [78.25, 84.35, -33.15, -30.85, 0.11], [78.2, 91.7, -41.8, -22.2, 0.064], [91.7, 101.8, -41.8, -22.2, 0.065],
  [-88, -80, 66.9, 76, 0.068], [67, 78, -46, -18, 0.066]
];
function floorY(x, z){
  for (const f of FLOORS) if (x >= f[0] && x <= f[1] && z >= f[2] && z <= f[3]) return f[4];
  return null;
}

window.HeistInteriors = {
  init(HX){
    try {
      HXr = HX;
      HX.floorY = floorY;
      if (HX.on) {
        HX.on('done', () => { if (S.safe) S.safe.target = 1; });
        HX.on('start', () => { if (S.safe) { S.safe.target = 0; S.safe.t = 0; S.safe.pivot.rotation.y = 0; } });
        HX.on('menu', () => { if (S.safe) { S.safe.target = 0; S.safe.t = 0; S.safe.pivot.rotation.y = 0; } });
      }
    } catch (e) { console.warn('HeistInteriors.init', e); }
  },
  buildHouse(HX){ try { buildHouse(HX); } catch (e) { console.warn('HeistInteriors.buildHouse', e); } },
  buildBank(HX){ try { buildBank(HX); } catch (e) { console.warn('HeistInteriors.buildBank', e); } },
  // the core has added its plain ceiling planes by now: ours replace them (the core's camera-only collider
  // and r.ceil stay; the bank's are moved down to our ceiling, under the roof slab)
  ready(HX){
    try {
      for (const r of HX.roofs || []) {
        if (!r.ownCeil) continue;
        if (r.ceilMesh && r.ceilMesh !== r.ownCeil && r.meshes.indexOf(r.ceilMesh) < 0) { if (r.ceilMesh.parent) r.ceilMesh.parent.remove(r.ceilMesh); r.ceilMesh = r.ownCeil; }
        if (r.ceilAt) {
          r.ceil = r.ceilAt;
          for (const bx of HX.boxes || []) if (bx.camOnly && bx.x0 === r.x0 && bx.z0 === r.z0 && bx.x1 === r.x1 && bx.z1 === r.z1) bx.y0 = r.ceilAt;
        }
      }
    } catch (e) { console.warn('HeistInteriors.ready', e); }
  },
  frame(HX, dt){ try { frame(HX, dt); } catch (e) { if (!S.warned) { S.warned = true; console.warn('HeistInteriors.frame', e); } } },
  // for testing: how many meshes and triangles this module put in the scene
  stats(){
    const mats = MAT ? Object.values(MAT) : [], out = { meshes: 0, casters: 0, tris: 0, lights: S.lights.length };
    if (!HXr) return out;
    HXr.scene.traverse(o => { if (o.isMesh && mats.indexOf(o.material) >= 0) { out.meshes++; if (o.castShadow) out.casters++; const g = o.geometry; out.tris += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
    return out;
  }
};
})();
