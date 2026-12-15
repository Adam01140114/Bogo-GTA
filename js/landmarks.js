/* Bogo GTA: landmarks (js/landmarks.js) - window.HeistLandmarks = { init, frame, minimap, build, TYPES }
 *
 * At most one landmark in every 12 x 12 cells (~770 m square) of the endless world, chosen for its place: a
 * lighthouse on the coast, a diner or a gas station by a desert road, windmills on the farmland, an observatory in
 * the snow, a stadium in town, a water tower, a cabin hidden in the woods, and the rare ones (a crashed flying
 * saucer out in the desert, a giant acorn statue by the road). js/endless.js decides where (landmarkAt(i, j): a
 * pure function of the seed, so every landmark has a stable id - 'lighthouse@3,-2' - and is built again the same
 * when its chunk comes back); this file builds them and makes them worth finding:
 *  - drive within 40 m of one for the first time in a run: "Discovered!" (+250) and its name;
 *  - ids found are remembered across runs (localStorage bogo.discovered: seed:id), the minimap shows the ones
 *    nearby (a dot, gold once found), and the end screen says how many you found.
 * WORLD.md has the table of types and where each goes.
 */
(function () {
'use strict';
let HX = null, T = null;
const TAU = Math.PI * 2;
const LM = { live: new Map(), anim: [], found: new Set(), run: new Set(), beamMat: null, t: 0 };

// type: name, where it can go (js/endless.js reads `where`), how rare, its minimap colour
const TYPES = {
  lighthouse:  { name: 'The Lighthouse',       col: '#f4f1ea' },
  diner:       { name: 'Route Diner',          col: '#ff5aa8' },
  gas:         { name: 'Gas Station',          col: '#f2c94a' },
  windmills:   { name: 'The Windmills',        col: '#e8e4dc' },
  observatory: { name: 'The Observatory',      col: '#cfe4ff' },
  stadium:     { name: 'The Stadium',          col: '#7ad07a' },
  waterTower:  { name: 'The Water Tower',      col: '#9ab8d8' },
  cabin:       { name: 'Hidden Cabin',         col: '#b07a46' },
  ufo:         { name: 'Crash Site',           col: '#7affd0' },
  acorn:       { name: 'The Giant Acorn',      col: '#d8903a' }
};

// ---------------------------------------------------------------- the builders
// K: js/endless.js's kit (sol: the chunk's flat-shaded geometry, boxes: colliders, pp: props, box/cyl/cone/gable/
// blob/flat/addCol, mesh(g): a mesh of a separate buffer, GB()); c: the cell (x0..x1, z0..z1, cx, cz, r(k), face:
// the yaw that looks at its road)
function lighthouse(K, c){
  const x = c.cx + (c.r(1) - 0.5) * 10, z = c.cz + (c.r(2) - 0.5) * 10;
  K.cyl(K.sol, x, z, 3.4, 0, 1.6, 0x8a8e96);
  const R = [2.7, 2.5, 2.3, 2.1, 1.9];
  for (let k = 0; k < 5; k++) K.cyl(K.sol, x, z, R[k], 1.6 + k * 3.8, 1.6 + (k + 1) * 3.8, k % 2 ? 0xd8342a : 0xf4f1ea);
  const top = 1.6 + 5 * 3.8;
  K.cyl(K.sol, x, z, 2.7, top, top + 0.3, 0x2a2c30);
  K.cyl(K.sol, x, z, 1.8, top + 0.3, top + 2.6, 0xfff2b0);
  K.cone(K.sol, x, z, 2.2, top + 2.6, top + 4.6, 0xd8342a);
  K.addCol(K.boxes, x - 2.9, x + 2.9, z - 2.9, z + 2.9, top + 4.6);
  // the keeper's cottage beside it
  const hx = x + 8, hz = z + 2;
  K.box(K.sol, hx, hz, 7, 6, 0, 3, 0, 0xf2efe6); K.gable(K.sol, hx, hz, 7, 6, 3, 2.2, 0, 0x3e4a5a, 0xf2efe6);
  K.addCol(K.boxes, hx - 3.5, hx + 3.5, hz - 3, hz + 3, 5);
  K.pp.push(['bench', x - 5, z + 4, Math.PI / 2], ['barrel', hx + 4.2, hz - 2, 0]);
  // its beam, turning at night
  const g = K.GB(), L = 70, w = 7;
  K.tri(g, [0, 0, 0], [L, 0, -w], [L, 0, w], [1, 0.95, 0.7]); K.tri(g, [0, 0, 0], [-L, 0, w], [-L, 0, -w], [1, 0.95, 0.7]);
  return { beam: { g, x, y: top + 1.4, z } };
}
function diner(K, c){
  const yaw = c.face, cs = Math.cos(yaw), sn = Math.sin(yaw), at = (a, b) => [c.cx + cs * a + sn * b, c.cz - sn * a + cs * b];
  // the car park toward the road, the diner behind it
  const [px, pz] = at(0, -8); K.box(K.sol, px, pz, 26, 14, 0.02, 0.06, yaw, 0x45474f);
  for (let k = -2; k <= 2; k++) { const [lx, lz] = at(k * 5, -8); K.box(K.sol, lx, lz, 0.15, 5, 0.06, 0.08, yaw, 0xeeeae0); }
  const [dx, dz] = at(0, 6);
  K.box(K.sol, dx, dz, 18, 8, 0, 4.6, yaw, 0xe8e4dc, 0xc8ccd2);
  K.box(K.sol, dx, dz, 18.3, 8.3, 2.1, 2.8, yaw, 0xd8342a);
  const [wx, wz] = at(0, 6 - 4.06); K.box(K.sol, wx, wz, 14, 0.1, 1.0, 2.0, yaw, 0x46607e);
  K.addCol(K.boxes, dx - 9.2, dx + 9.2, dz - 9.2, dz + 9.2, 4.6);
  // the sign on its pole: pink and teal
  const [sx, sz] = at(11, -2); K.cyl(K.sol, sx, sz, 0.25, 0, 8, 0x8a8e96);
  K.box(K.sol, sx, sz, 5.5, 0.5, 8, 10.4, yaw, 0xff5aa8); K.box(K.sol, sx, sz, 4.6, 0.6, 8.4, 10.0, yaw, 0x3ad0c0);
  K.addCol(K.boxes, sx - 0.4, sx + 0.4, sz - 0.4, sz + 0.4, 8);
  const [bx, bz] = at(-11, 3); K.pp.push(['bin', bx, bz, 0], ['newsBox', bx + 1.2, bz, yaw]);
  // two cars parked out front (the parking spots: js/traffic.js may park someone there)
  for (const k of [-1, 1]) { const [qx, qz] = at(k * 5 + 2.5, -8); K.spots.push({ x: qx, z: qz, h: yaw, kind: 'lot', area: 'diner' }); }
}
function gas(K, c){
  const yaw = c.face, cs = Math.cos(yaw), sn = Math.sin(yaw), at = (a, b) => [c.cx + cs * a + sn * b, c.cz - sn * a + cs * b];
  const [px, pz] = at(0, -6); K.box(K.sol, px, pz, 24, 16, 0.02, 0.06, yaw, 0x55575f);
  // the canopy on four posts, the pumps (red drums: they go up when hit) under it
  for (const [a, b] of [[-7, -10], [7, -10], [-7, -2], [7, -2]]) { const [qx, qz] = at(a, b); K.box(K.sol, qx, qz, 0.5, 0.5, 0, 5.2, yaw, 0xe8e4dc); K.addCol(K.boxes, qx - 0.3, qx + 0.3, qz - 0.3, qz + 0.3, 5); }
  const [cx2, cz2] = at(0, -6); K.box(K.sol, cx2, cz2, 17, 10, 5.2, 5.9, yaw, 0xf4f1ea); K.box(K.sol, cx2, cz2, 17.2, 10.2, 5.5, 5.8, yaw, 0x2f7ad8);
  for (const a of [-3.5, 3.5]) { const [qx, qz] = at(a, -6); K.pp.push(['redBarrel', qx, qz, 0], ['redBarrel', qx + 0.7 * cs, qz - 0.7 * sn, 0]); }
  // the shop behind
  const [sx, sz] = at(0, 7); K.box(K.sol, sx, sz, 12, 7, 0, 3.6, yaw, 0xf2efe6, 0xc8ccd2); K.box(K.sol, sx, sz, 12.2, 7.2, 3.0, 3.6, yaw, 0x2f7ad8);
  K.addCol(K.boxes, sx - 6.5, sx + 6.5, sz - 6.5, sz + 6.5, 3.6);
  const [gx, gz] = at(11, -12); K.cyl(K.sol, gx, gz, 0.2, 0, 6, 0x8a8e96); K.box(K.sol, gx, gz, 2.6, 0.4, 6, 8.2, yaw, 0xf2c94a);
  K.pp.push(['crates', sx + 7 * cs, sz - 7 * sn, yaw]);
}
function windmills(K, c){
  const out = { spin: [] };
  for (let k = 0; k < 3; k++) {
    const x = c.x0 + 10 + (c.x1 - c.x0 - 20) * (k + 0.5) / 3 + (c.r(10 + k) - 0.5) * 6, z = c.cz + (c.r(20 + k) - 0.5) * (c.z1 - c.z0 - 20);
    K.cyl(K.sol, x, z, 0.9, 0, 20, 0xf4f1ea); K.box(K.sol, x, z, 1.6, 2.6, 19.4, 21, 0, 0xe8e4dc);
    K.addCol(K.boxes, x - 1, x + 1, z - 1, z + 1, 20);
    // the blades: their own mesh, turning about the hub
    const g = K.GB();
    for (let b = 0; b < 3; b++) { const a = b / 3 * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const w = 0.5, L = 9; K.quad(g, [-sa * w, ca * w, 0], [ca * L - sa * w * 0.4, sa * L + ca * w * 0.4, 0], [ca * L + sa * w * 0.4, sa * L - ca * w * 0.4, 0], [sa * w, -ca * w, 0], 0xf4f1ea);
      K.quad(g, [sa * w, -ca * w, -0.05], [ca * L + sa * w * 0.4, sa * L - ca * w * 0.4, -0.05], [ca * L - sa * w * 0.4, sa * L + ca * w * 0.4, -0.05], [-sa * w, ca * w, -0.05], 0xe0dcd4); }
    out.spin.push({ g, x, y: 20.2, z: z - 1.4, speed: 0.6 + c.r(30 + k) * 0.5 });
  }
  return out;
}
function observatory(K, c){
  const x = c.cx, z = c.cz;
  K.box(K.sol, x, z, 14, 14, 0, 4, 0, 0xd8dde4, 0xc8ccd2);
  const R = [5.2, 5.0, 4.6, 3.9, 2.9, 1.5];
  K.cyl(K.sol, x, z, 5.4, 4, 8, 0xeef2f6);
  for (let k = 0; k < R.length; k++) K.cyl(K.sol, x, z, R[k], 8 + k * 0.9, 8.9 + k * 0.9, 0xf6f9fb);
  K.box(K.sol, x, z - 2.2, 1.4, 4.4, 8.6, 13.4, 0, 0x2a2c30);
  K.addCol(K.boxes, x - 7, x + 7, z - 7, z + 7, 13);
  K.cyl(K.sol, x + 10, z + 6, 0.15, 0, 9, 0x8a8e96); K.box(K.sol, x + 10, z + 6, 2.4, 0.2, 8, 9.2, 0.4, 0xd8342a);
}
function stadium(K, c){
  const cx = c.cx, cz = c.cz, a = (c.x1 - c.x0) / 2 - 1.5, b = (c.z1 - c.z0) / 2 - 1.5;
  K.flat(K.sol, c.x0 + 2, c.z0 + 2, c.x1 - 2, c.z1 - 2, 0.04, 0x5aa84a);
  K.flat(K.sol, cx - 0.15, cz - b * 0.6, cx + 0.15, cz + b * 0.6, 0.05, 0xf4f1ea);
  K.cyl(K.sol, cx, cz, 4, 0.045, 0.055, 0x6ab85a);
  // the stands: a ring of blocks, stepped, with two gaps to drive in through
  const N = 22;
  for (let k = 0; k < N; k++) {
    if (k === 0 || k === N / 2) continue;
    const t0 = k / N * TAU, t1 = (k + 1) / N * TAU, tm = (t0 + t1) / 2;
    const x = cx + Math.cos(tm) * a, z = cz + Math.sin(tm) * b, len = Math.hypot(Math.cos(t1) * a - Math.cos(t0) * a, Math.sin(t1) * b - Math.sin(t0) * b) + 0.4;
    const yaw = Math.atan2(-Math.sin(tm) * a, Math.cos(tm) * b) + Math.PI / 2;
    K.box(K.sol, x, z, len, 5, 0, 4, yaw, k % 2 ? 0xd8342a : 0x2f7ad8, 0xc8ccd2);
    K.box(K.sol, x + Math.cos(tm) * 2, z + Math.sin(tm) * 2, len, 3, 4, 7.5, yaw, k % 2 ? 0xb82a22 : 0x2a5ab0, 0xc8ccd2);
    K.addCol(K.boxes, x - 2.8, x + 2.8, z - 2.8, z + 2.8, 7.5);
  }
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = cx + sx * (a + 2), z = cz + sz * (b + 2);
    K.cyl(K.sol, x, z, 0.35, 0, 18, 0x8a8e96); K.box(K.sol, x, z, 3.2, 0.6, 17.5, 19.5, Math.atan2(-sx, -sz), 0xfff6dc);
    K.addCol(K.boxes, x - 0.5, x + 0.5, z - 0.5, z + 0.5, 18);
  }
}
function waterTower(K, c){
  const x = c.cx + (c.r(1) - 0.5) * 12, z = c.cz + (c.r(2) - 0.5) * 12;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { K.box(K.sol, x + sx * 2.6, z + sz * 2.6, 0.4, 0.4, 0, 14, 0, 0x8a8e96); K.addCol(K.boxes, x + sx * 2.6 - 0.3, x + sx * 2.6 + 0.3, z + sz * 2.6 - 0.3, z + sz * 2.6 + 0.3, 14); }
  K.box(K.sol, x, z, 5.6, 0.2, 7, 7.3, 0, 0x8a8e96); K.box(K.sol, x, z, 0.2, 5.6, 7, 7.3, 0, 0x8a8e96);
  K.cyl(K.sol, x, z, 4.2, 14, 20, 0x9ab8d8); K.cone(K.sol, x, z, 4.6, 20, 22.4, 0x6a88a8);
  K.cyl(K.sol, x, z, 4.3, 16.2, 17.4, 0xf4f1ea);
}
function cabin(K, c){
  const x = c.cx + (c.r(1) - 0.5) * 16, z = c.cz + (c.r(2) - 0.5) * 16;
  K.box(K.sol, x, z, 8, 6, 0, 3.2, 0, 0x7a5230); K.gable(K.sol, x, z, 8, 6, 3.2, 2.6, 0, 0x3a3a34, 0x7a5230);
  K.box(K.sol, x + 2.6, z - 1.5, 0.9, 0.9, 3, 7, 0, 0x6a6a6a);
  K.box(K.sol, x, z - 3.05, 1.2, 0.1, 0, 2.1, 0, 0x4a2e1e);
  K.addCol(K.boxes, x - 4, x + 4, z - 3, z + 3, 5);
  // the campfire and the woodpile
  K.blob(K.sol, x - 2, z - 7, 0.7, 0.2, 0x5a5550); K.blob(K.sol, x - 2, z - 7, 0.35, 0.45, 0xf28a2a);
  K.pp.push(['crates', x + 5.5, z + 1, 0], ['bench', x - 4.5, z - 7, Math.PI / 2], ['barrel', x + 5, z - 2, 0]);
}
function ufo(K, c){
  const x = c.cx, z = c.cz;
  K.cyl(K.sol, x, z, 10, 0.02, 0.07, 0xb89a6a);
  K.cyl(K.sol, x, z, 7, 0.4, 1.4, 0xc8ccd4); K.cyl(K.sol, x, z, 7.6, 1.0, 1.25, 0x7a7e86);
  K.cyl(K.sol, x, z, 3.2, 1.4, 2.4, 0x9ae0d0); K.cyl(K.sol, x, z, 2.3, 2.4, 3.1, 0xb8f0e4); K.cyl(K.sol, x, z, 1.2, 3.1, 3.5, 0xd8fff4);
  for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; K.box(K.sol, x + Math.cos(a) * 7.65, z + Math.sin(a) * 7.65, 0.5, 0.5, 0.95, 1.3, a, 0x7affd0); }
  K.addCol(K.boxes, x - 7, x + 7, z - 7, z + 7, 3.5);
  // the cordon round it: barriers and cones, and bits of it scattered
  for (let k = 0; k < 12; k++) { const a = k / 12 * TAU + 0.13; K.pp.push([k % 3 ? 'cone' : 'barrier', x + Math.cos(a) * 13, z + Math.sin(a) * 13, a + Math.PI / 2]); }
  for (let k = 0; k < 4; k++) K.pp.push(['crate', x + (c.r(40 + k) - 0.5) * 22, z + (c.r(50 + k) - 0.5) * 22, c.r(60 + k) * TAU]);
}
function acorn(K, c){
  const yaw = c.face, x = c.cx + Math.sin(yaw) * -6, z = c.cz + Math.cos(yaw) * -6;
  K.box(K.sol, x, z, 6, 6, 0, 1.6, yaw, 0xc8c4b8, 0xd8d4ca);
  K.blob(K.sol, x, z, 3.2, 4.2, 0xc8803a); K.blob(K.sol, x, z, 2.6, 6.6, 0xd8903a);
  K.blob(K.sol, x, z, 3.5, 7.9, 0x6a4a2e); K.cyl(K.sol, x, z, 0.35, 9.5, 11.2, 0x5a3e26);
  K.addCol(K.boxes, x - 3.2, x + 3.2, z - 3.2, z + 3.2, 10);
  K.pp.push(['bench', x + Math.cos(yaw) * 5, z - Math.sin(yaw) * 5, yaw], ['bin', x - Math.cos(yaw) * 5, z + Math.sin(yaw) * 5, 0]);
}
const BUILD = { lighthouse, diner, gas, windmills, observatory, stadium, waterTower, cabin, ufo, acorn };

// js/endless.js calls this from the chunk's build: the landmark's geometry into the chunk, its moving parts back
function build(lm, K, c){
  const f = BUILD[lm.type]; if (!f) return null;
  return f(K, c) || null;
}
// ... and these as its chunk comes and goes
function arrive(lm, parts, ch){
  LM.live.set(lm.id, { lm, ch });
  for (const p of parts || []) LM.anim.push(p);
}
function leave(lm){ LM.live.delete(lm.id); LM.anim = LM.anim.filter((a) => a.id !== lm.id); }

const KEY = 'bogo.discovered';
function loadFound(){ try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (e) { return new Set(); } }
function saveFound(){ try { localStorage.setItem(KEY, JSON.stringify([...LM.found].slice(-400))); } catch (e) { /* private mode */ } }

window.HeistLandmarks = {
  TYPES, build, arrive, leave,
  init(hx){
    HX = hx; T = hx.THREE;
    LM.found = loadFound();
    HX.LANDMARKS = { LM, TYPES, get live(){ return LM.live; }, get found(){ return LM.found; }, get run(){ return LM.run; },
      endHtml: () => LM.run.size ? `<div class="lmEnd">Discovered this run: ${[...LM.run].map((id) => TYPES[id.split('@')[0]] ? TYPES[id.split('@')[0]].name : id).join(', ')}</div>` : '' };
    HX.on('start', () => { LM.run.clear(); });
  },
  frame(hx, dt){
    if (!LM.live.size && !LM.anim.length) return;
    LM.t += dt || 0;
    // what turns: windmill blades, the lighthouse's beam (at night)
    const night = HX.night || 0;
    for (const a of LM.anim) {
      if (!a.mesh || !a.mesh.parent) continue;
      if (a.kind === 'spin') a.mesh.rotation.z += a.speed * dt;
      else if (a.kind === 'beam') { a.mesh.rotation.y += 0.9 * dt; a.mesh.visible = night > 0.15; if (a.mesh.material) a.mesh.material.opacity = 0.22 * Math.min(1, night * 1.5); }
    }
    LM.anim = LM.anim.filter((a) => a.mesh && a.mesh.parent);
    // discovery: the first time in a run a crew's car comes within 40 m
    if (!HX.G || !HX.G.players) return;
    for (const p of HX.G.players) {
      const q = p.car ? p.car.pos : p.pos; if (!q) continue;
      for (const [id, v] of LM.live) {
        if (LM.run.has(id)) continue;
        const dx = v.lm.x - q.x, dz = v.lm.z - q.z; if (dx * dx + dz * dz > 40 * 40) continue;
        LM.run.add(id);
        const ty = TYPES[v.lm.type], key = (HX.ENDLESS ? HX.ENDLESS.seed : 0) + ':' + id, first = !LM.found.has(key);
        LM.found.add(key); saveFound();
        if (HX.RUN && HX.RUN.award) HX.RUN.award(first ? 400 : 250, (first ? 'New discovery: ' : 'Discovered: ') + (ty ? ty.name : id), { x: v.lm.x, y: 4, z: v.lm.z });
        if (HX.toastFor) HX.toastFor(p, 'Discovered!', ty ? ty.name : id);
        try { HX.fire('discover', { id, type: v.lm.type, first, by: p }); } catch (e) { /* nothing */ }
      }
    }
  },
  minimap(hx, x, toPx, p, R){
    if (!LM.live.size) return;
    const q = p.car ? p.car.pos : p.pos;
    for (const [id, v] of LM.live) {
      const dx = v.lm.x - q.x, dz = v.lm.z - q.z; if (dx * dx + dz * dz > R * R * 2.6) continue;
      const [sx, sy] = toPx(v.lm.x, v.lm.z), ty = TYPES[v.lm.type], got = LM.run.has(id);
      x.beginPath(); x.arc(sx, sy, got ? 4.5 : 3.5, 0, TAU); x.fillStyle = got ? '#ffd23f' : (ty ? ty.col : '#fff'); x.fill();
      x.lineWidth = 1.5; x.strokeStyle = 'rgba(30,34,40,.85)'; x.stroke();
    }
  }
};
})();
