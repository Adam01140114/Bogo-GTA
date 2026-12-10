/* Squirrel Heist: things happening on the roads (js/events.js) - window.HeistEvents = { init, ready, frame, minimap, netWrite, netRead }
 *
 * Every so often the host starts something on a road near the players, out of their sight, so they come across it
 * the way you would in a real town:
 *   breakdown    a car pulls in to the kerb with its hazards on and smoke from the bonnet; the driver puts a warning
 *                triangle out and phones for help; a Hazel's Towing flatbed comes, winches it up and drives it away
 *   roadworks    a lane closed with cones and barriers, a dug-up hole, workers, the works van, and temporary lights
 *                at each end: the closed side goes round in the other lane on its green (js/traffic.js); the lights
 *                hold red both ways until the stretch is clear, and give the green early to a side that's waiting
 *   crash        two cars nose to tail across a lane, smoking, the drivers arguing; a police car comes with its
 *                siren (traffic pulls over), parks behind with its lights on; sometimes an ambulance; then everyone
 *                drives off. Traffic slows to look as it squeezes past
 *   delivery     a Quack Pack van or Nutty Buns truck stops half in the lane, hazards on; the courier carries a box
 *                to a door and back; traffic waits or goes round
 *   stop         a police car pulls someone over (lights, a whoop of the siren); the officer walks up to the window
 *   emergency    an ambulance or a police car on a call races through with its siren: everyone pulls over
 * How often and which follow the clock (deliveries and roadworks by day, crashes in the rush hours and at night,
 * police stops at night). Nothing ever appears or disappears in view. The host runs them; guests see the same thing
 * (the cars come with the snapshot; the cones, lights and people with netWrite). The people are this file's own
 * little animals (not shootable; they hop aside when a car comes at them).
 * Tests and the console: HX.EVENTS.start(kind, { at: {x, z}, force: true }), .list, .stats, .auto = false, .log.
 * Optional and fault-tolerant: without this file (or js/traffic.js) the roads are just quieter.
 */
(function () {
'use strict';
let HX = null, T = null, V = null;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rnd = (a, b) => a + Math.random() * (b - a);
const pickA = (a) => a[Math.floor(Math.random() * a.length)];
const KINDS = ['breakdown', 'roadworks', 'crash', 'delivery', 'stop', 'emergency'];
const EV = { list: [], seq: 0, pseq: 0, t: 10, errs: 0, auto: true, stats: { started: {}, ended: 0, failed: {}, towed: 0, knocked: 0 }, log: [], looks: new Map(), people: new Map() };
const TRF = () => HX.TRAFFIC;
const wrapD = (d) => HX.wrap && HX.wrap.on ? HX.wrap.wrapX(d) : d;
const dist = (ax, az, bx, bz) => Math.hypot(wrapD(ax - bx), wrapD(az - bz));
function note(s){ EV.log.push((Math.round(HX.time * 10) / 10) + ' ' + s); if (EV.log.length > 60) EV.log.shift(); }
function playersD(x, z){ let bd = Infinity; for (const p of HX.G.players) { const q = p.car ? p.car.pos : p.pos; bd = Math.min(bd, dist(q.x, q.z, x, z)); } return bd; }
function camD(x, z){ let bd = Infinity; for (const v of HX.G.views || []) { const c = v.p && v.p.cam; if (c) bd = Math.min(bd, dist(c.position.x, c.position.z, x, z)); } return bd; }
const seen = (x, z) => V && V.seenAt ? V.seenAt(x, z) : true;
const hlOf = (c) => V.phys(c).S.hl, hwOf = (c) => V.phys(c).S.hw;
const fwdOf = (h) => ({ x: -Math.sin(h), z: -Math.cos(h) });
const rightOf = (h) => ({ x: -Math.cos(h), z: Math.sin(h) });

// ---------------------------------------------------------------- along a road: a->b, s metres along, lat to the right
function frameOf(a, b){ const len = Math.hypot(b.x - a.x, b.z - a.z) || 1, ux = (b.x - a.x) / len, uz = (b.z - a.z) / len; return { a, b, len, ux, uz, h: Math.atan2(-ux, -uz) }; }
const at = (F, s, lat) => ({ x: F.a.x + F.ux * s - F.uz * lat, z: F.a.z + F.uz * s + F.ux * lat });
// a run of road (nodes in order): how far along each node is; idx: each segment's place (when the nodes are real)
function stretch(nodes, real){
  const cum = [0], idx = new Map();
  for (let i = 0; i + 1 < nodes.length; i++) { if (real) idx.set(HX.roads.edgeOf(nodes[i], nodes[i + 1]), i); cum.push(cum[i] + Math.hypot(nodes[i + 1].x - nodes[i].x, nodes[i + 1].z - nodes[i].z)); }
  return { nodes, cum, idx, total: cum[cum.length - 1] };
}
// a point S along it, lat to the right of its way (and the way there)
function along(W, S, lat){
  const c = W.cum; S = clamp(S, 0, W.total); let i = 0; while (i < c.length - 2 && S > c[i + 1]) i++;
  const F = frameOf(W.nodes[i], W.nodes[i + 1]), q = at(F, S - c[i], lat); q.h = F.h; return q;
}
// a point's place by it: S, lat (+ right of the A way), how far off, the way there
function project(W, x, z){
  let best = null;
  for (let i = 0; i + 1 < W.nodes.length; i++) {
    const F = frameOf(W.nodes[i], W.nodes[i + 1]), dx = x - F.a.x, dz = z - F.a.z, t = clamp(dx * F.ux + dz * F.uz, 0, F.len), lat = -dx * F.uz + dz * F.ux;
    const d = Math.hypot(x - (F.a.x + F.ux * t), z - (F.a.z + F.uz * t));
    if (!best || d < best.d) best = { d, S: W.cum[i] + t, lat, h: F.h };
  }
  return best;
}
// the run of road through e between crossings (or dead ends), the same kind of road all the way
function chainOf(e){
  const fwd = [e.a, e.b]; let prev = e.a, cur = e.b;
  while (cur.links.length === 2 && fwd.length < 160) { const l = cur.links.find((k) => k.n !== prev); if (!l || l.e.kind !== e.kind || fwd.indexOf(l.n) >= 0) break; fwd.push(l.n); prev = cur; cur = l.n; }
  const back = []; prev = e.b; cur = e.a;
  while (cur.links.length === 2 && back.length < 160) { const l = cur.links.find((k) => k.n !== prev); if (!l || l.e.kind !== e.kind || fwd.indexOf(l.n) >= 0 || back.indexOf(l.n) >= 0) break; back.push(l.n); prev = cur; cur = l.n; }
  return back.reverse().concat(fwd);
}

// ---------------------------------------------------------------- the people (little animals in work clothes)
const SPECIES = {
  beaver: { fur: 0x8a5a32, snout: 0xc89a6a, ear: 0x6a4224 }, bear: { fur: 0x7a4a2a, snout: 0xc8955e, ear: 0x5a341c },
  rabbit: { fur: 0xe8e4dc, snout: 0xf6f2ec, ear: 0xe8a8b0, long: true }, duck: { fur: 0xffcf33, snout: 0xf08a24, ear: 0xffcf33, beak: true },
  fox: { fur: 0xd8742c, snout: 0xf6ecdc, ear: 0x3a2418 }, raccoon: { fur: 0x8a8e96, snout: 0xdcdcd8, ear: 0x3a3c40 },
  cat: { fur: 0xc8a070, snout: 0xf2e6d4, ear: 0x9a7448 }, mouse: { fur: 0xb0a898, snout: 0xe8d8d0, ear: 0xe8a8b0 },
  dormouse: { fur: 0xc8803c, snout: 0xf2dcc0, ear: 0x9a5a26 }
};
const ROLES = {
  worker: { sp: 'beaver', top: 0xff7a1a, hat: 'hard', hatC: 0xf6c21c, stripe: 0xf4f4e8 },
  cop: { sp: 'bear', top: 0x22305a, hat: 'cap', hatC: 0x1e2f6e, stripe: 0xd9a520 },
  medic: { sp: 'rabbit', top: 0x2f8f5a, hat: null, stripe: 0xf4f4e8 },
  courier: { sp: 'duck', top: 0x20406e, hat: 'cap', hatC: 0xf5b82e, stripe: 0xf5b82e },
  baker: { sp: 'mouse', top: 0xf4efe4, hat: 'cap', hatC: 0x7a4a26, stripe: 0xc8803c },
  tow: { sp: 'dormouse', top: 0xe8a41c, hat: 'cap', hatC: 0x1b1c20, stripe: 0x1b1c20 },
  driver: { sp: null, top: null, hat: null }
};
const ROLE_LIST = Object.keys(ROLES), DRIVER_SP = ['fox', 'raccoon', 'cat', 'mouse', 'rabbit', 'bear'];
const DRIVER_TOPS = [0x3f7fd6, 0xe86a5a, 0x5aa86a, 0x9a4ad8, 0xe0a13a, 0x2f8f8f, 0x55585f, 0xd9cfbd];
const GEO = {}, MATS = new Map();
function mat(hex){ let m = MATS.get(hex); if (!m) { m = new T.MeshLambertMaterial({ color: new T.Color(hex).convertSRGBToLinear(), flatShading: true }); MATS.set(hex, m); } return m; }
function geos(){
  if (GEO.ball) return GEO;
  GEO.ball = new T.SphereGeometry(1, 10, 8); GEO.cyl = new T.CylinderGeometry(1, 1, 1, 10); GEO.box = new T.BoxGeometry(1, 1, 1);
  GEO.band = new T.CylinderGeometry(0.43, 0.47, 0.44, 12, 1, true); GEO.cone = new T.ConeGeometry(1, 1, 10);
  GEO.hemi = new T.SphereGeometry(1, 10, 6, 0, TAU, 0, Math.PI / 2);
  return GEO;
}
function part(geo, m, x, y, z, sx, sy, sz, parent){ const o = new T.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy === undefined ? sx : sy, sz === undefined ? sx : sz); o.castShadow = false; parent.add(o); return o; }
// one person: seed picks the species and colours of a 'driver' (the same on every screen)
function makePerson(role, seed){
  const G = geos(), R = ROLES[role] || ROLES.driver;
  const sp = SPECIES[R.sp || DRIVER_SP[seed % DRIVER_SP.length]], top = R.top !== null ? R.top : DRIVER_TOPS[(seed >> 2) % DRIVER_TOPS.length];
  const g = new T.Group(), body = new T.Group(); g.add(body);
  const fur = mat(sp.fur);
  const torso = part(G.ball, fur, 0, 0.7, 0, 0.4, 0.46, 0.36, body); torso.castShadow = true;
  part(G.band, mat(top), 0, 0.68, 0, 1, 1, 0.9, body);
  part(G.band, mat(R.stripe || top), 0, 0.7, 0, 1.02, 0.18, 0.92, body);
  const head = new T.Group(); head.position.set(0, 1.2, 0); body.add(head);
  part(G.ball, fur, 0, 0, 0, 0.27, 0.26, 0.26, head);
  if (sp.beak) part(G.box, mat(sp.snout), 0, -0.05, -0.27, 0.16, 0.06, 0.16, head);
  else { part(G.ball, mat(sp.snout), 0, -0.07, -0.22, 0.13, 0.1, 0.12, head); part(G.ball, mat(0x1a120c), 0, -0.03, -0.33, 0.04, 0.035, 0.03, head); }
  for (const s of [-1, 1]) {
    part(G.ball, mat(0x1a120c), 0.1 * s, 0.05, -0.23, 0.035, 0.04, 0.03, head);
    if (!sp.beak) part(G.ball, mat(sp.ear), 0.16 * s, sp.long ? 0.34 : 0.21, 0.02, 0.07, sp.long ? 0.2 : 0.08, 0.05, head);
  }
  if (R.hat === 'hard') { part(G.hemi, mat(R.hatC), 0, 0.12, 0, 0.27, 0.2, 0.27, head); part(G.cyl, mat(R.hatC), 0, 0.12, -0.04, 0.32, 0.02, 0.33, head); }
  else if (R.hat === 'cap') { part(G.cyl, mat(R.hatC), 0, 0.2, 0, 0.25, 0.12, 0.25, head); part(G.box, mat(R.hatC), 0, 0.15, -0.24, 0.3, 0.025, 0.18, head); }
  const legs = [], arms = [];
  for (const s of [-1, 1]) {
    const hip = new T.Group(); hip.position.set(0.15 * s, 0.36, 0); g.add(hip);
    part(G.cyl, mat(role === 'driver' ? 0x3a3c40 : top), 0, -0.16, 0, 0.09, 0.32, 0.09, hip);
    part(G.ball, mat(0x2a2420), 0, -0.33, -0.05, 0.1, 0.06, 0.14, hip);
    legs.push(hip);
    const sh = new T.Group(); sh.position.set(0.37 * s, 0.86, 0); body.add(sh);
    part(G.cyl, mat(top), 0, -0.17, 0, 0.075, 0.34, 0.075, sh);
    part(G.ball, fur, 0, -0.36, 0, 0.08, 0.08, 0.08, sh);
    arms.push(sh);
  }
  const box = part(G.box, mat(0xb08452), 0, 0.82, -0.38, 0.42, 0.3, 0.32, body); box.visible = false;
  const tool = new T.Group(); tool.position.set(0.37, 0.5, -0.1); body.add(tool); tool.visible = false;
  part(G.cyl, mat(0x7a5430), 0, 0.35, 0, 0.03, 0.95, 0.03, tool); part(G.box, mat(0x8a8e96), 0, -0.15, 0, 0.2, 0.25, 0.03, tool);
  g.traverse((o) => { o.matrixAutoUpdate = true; });
  HX.scene.add(g);
  return { g, body, head, legs, arms, box, tool, phase: Math.random() * 6 };
}
function posePerson(V_, p, dt){
  const t = (p.phase += dt), a = p.anim || 'stand';
  const L = V_.legs, A = V_.arms;
  let swing = 0, bob = 0, lean = 0;
  if (a === 'walk') { swing = Math.sin(t * 7.5) * 0.6; bob = Math.abs(Math.sin(t * 7.5)) * 0.05; }
  L[0].rotation.x = swing; L[1].rotation.x = -swing;
  A[0].rotation.x = -swing * 0.8; A[1].rotation.x = swing * 0.8; A[0].rotation.z = 0; A[1].rotation.z = 0;
  V_.head.rotation.set(0, 0, 0);
  if (a === 'talk') { A[0].rotation.x = -0.6 - Math.max(0, Math.sin(t * 3.1)) * 1.1; A[1].rotation.x = -0.4 - Math.max(0, Math.sin(t * 2.3 + 1)) * 0.9; V_.head.rotation.x = Math.sin(t * 5) * 0.08; V_.head.rotation.y = Math.sin(t * 0.9) * 0.4; }
  else if (a === 'phone') { A[1].rotation.x = -2.6; A[1].rotation.z = 0.5; V_.head.rotation.y = Math.sin(t * 0.6) * 0.5; }
  else if (a === 'dig') { lean = 0.25 + Math.max(0, Math.sin(t * 2.8)) * 0.35; A[0].rotation.x = A[1].rotation.x = -0.9 - lean; }
  else if (a === 'wave') { A[0].rotation.z = 2.4 + Math.sin(t * 6) * 0.5; V_.head.rotation.y = Math.sin(t * 0.7) * 0.6; }
  else if (a === 'knocked') { lean = -1.4; }
  else if (a === 'stand') { V_.head.rotation.y = Math.sin(t * 0.5 + p.id) * 0.5; bob = Math.sin(t * 2) * 0.01; }
  if (p.carry) { A[0].rotation.x = A[1].rotation.x = -1.2; }
  V_.box.visible = !!p.carry; V_.tool.visible = a === 'dig' || p.role === 'worker' && a !== 'walk';
  V_.body.rotation.x = -lean; V_.body.position.y = bob + (a === 'knocked' ? -0.35 : 0);
  V_.g.position.set(p.x, 0, p.z); V_.g.rotation.y = p.yaw;
}
// a person (host): walks to points, stands, talks, digs; gets in a car (gone)
function addPerson(ev, role, x, z, yaw){
  const p = { id: ++EV.pseq, ev: ev.id, role, x, z, yaw: yaw || 0, anim: 'stand', carry: 0, route: [], then: null, spd: rnd(1.3, 1.6), gone: false, seed: Math.floor(Math.random() * 1000), knockT: 0 };
  ev.people.push(p); return p;
}
function walk(p, pts, then){ p.route = pts.map((q) => ({ x: q.x, z: q.z })); p.then = then || null; p.anim = 'walk'; }
function personTick(p, dt){
  if (p.gone) return;
  if (p.knockT > 0) { p.knockT -= dt; p.anim = 'knocked'; if (p.knockT <= 0) p.anim = p.route.length ? 'walk' : (p.idle || 'stand'); return; }
  if (p.route.length) {
    const q = p.route[0], dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
    if (d < 0.25) { p.route.shift(); if (!p.route.length) { p.anim = p.idle || 'stand'; const f = p.then; p.then = null; if (f) { try { f(p); } catch (e) { if (EV.errs++ < 5) console.error('HeistEvents person', e); } } } }
    else { const s = Math.min(d, p.spd * dt); p.x += dx / d * s; p.z += dz / d * s; p.yaw = Math.atan2(-dx, -dz); p.anim = 'walk'; }
  }
  // cars: step out of the way of one that's on top of us; knocked over by a fast one
  for (const c of HX.cars) {
    if (c.carried || c.air) continue;
    const dx = p.x - c.pos.x, dz = p.z - c.pos.z; if (dx * dx + dz * dz > 30) continue;
    const S = V.phys(c).S, cs = Math.cos(c.h), sn = Math.sin(c.h), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
    if (Math.abs(lx) < S.hw + 0.35 && Math.abs(lz) < S.hl + 0.35) {
      const px = (S.hw + 0.36 - Math.abs(lx)) * Math.sign(lx || 1), pz = (S.hl + 0.36 - Math.abs(lz)) * Math.sign(lz || 1);
      if (Math.abs(px) < Math.abs(pz)) { p.x += px * cs; p.z -= px * sn; } else { p.x += pz * sn; p.z += pz * cs; }
      if (Math.abs(c.speed) > 5 && p.knockT <= 0) { p.knockT = 2.5; EV.stats.knocked++; }
    }
  }
}

// ---------------------------------------------------------------- the look of an event (built the same on every screen)
function lampMat(hex){ return new T.MeshStandardMaterial({ color: new T.Color(hex).convertSRGBToLinear(), emissive: new T.Color(hex).convertSRGBToLinear(), emissiveIntensity: 0.05, roughness: 0.4, flatShading: true }); }
function coneMesh(G){
  const c = new T.Group();
  part(G.cone, mat(0xff6a1a), 0, 0.36, 0, 0.17, 0.72, 0.17, c);
  part(G.cyl, mat(0xf4f4ec), 0, 0.42, 0, 0.125, 0.1, 0.125, c);
  part(G.box, mat(0x2a2c30), 0, 0.02, 0, 0.42, 0.04, 0.42, c);
  return c;
}
// spec: { k, ax, az, bx, bz, ... } (numbers only: it goes over the network)
function buildLook(spec){
  const G = geos(), root = new T.Group(); root.name = 'event-' + spec.k;
  const L = { root, cones: [], lights: null, lamps: [] };
  if (spec.k === 'roadworks') {
    const W = stretch(spec.pts.map((q) => ({ x: q[0], z: q[1] })), false), half = spec.half, lane = spec.lane, s0 = spec.s0, s1 = spec.s1, lights = spec.mode === 'lights';
    const coneLat = lights ? 0.4 : 0.65, taper = lights ? 11 : 6, mid = (s0 + s1) / 2;
    const cone = (S, lat) => { const q = along(W, S, lat), m = coneMesh(G); m.position.set(q.x, 0, q.z); root.add(m); L.cones.push({ m, x: q.x, z: q.z, vx: 0, vz: 0, vy: 0, y: 0, down: false, spin: 0 }); };
    // the taper in, the line along the closed lane, the taper back out
    const nIn = lights ? 5 : 3; for (let i = 0; i <= nIn; i++) cone(s0 - taper + i * taper / nIn, half - 0.7 - (half - 0.7 - coneLat) * (i / nIn));
    for (let S = s0 + 2.4; S < s1; S += 2.6) cone(S, coneLat);
    for (let i = 1; i <= 3; i++) cone(s1 + i * (lights ? 2.2 : 1.6), coneLat + (half - 0.7 - coneLat) * (i / 3));
    // barriers across the closed lane, red and white, a flashing lamp on each
    for (const S of [s0 + 1, s1 - 1.5]) {
      const q = along(W, S, (coneLat + half) / 2), b = new T.Group(); b.position.set(q.x, 0, q.z); b.rotation.y = q.h; root.add(b);
      const w = half - coneLat - 1.0;
      for (let i = 0; i < 5; i++) part(G.box, mat(i % 2 ? 0xf4f4ec : 0xd8342a), (i - 2) * w / 5, 0.85, 0, w / 5, 0.24, 0.06, b);
      for (const sx of [-1, 1]) { part(G.box, mat(0x2a2c30), sx * w / 2, 0.42, 0, 0.06, 0.84, 0.06, b); part(G.box, mat(0x2a2c30), sx * w / 2, 0.03, 0, 0.12, 0.06, 0.6, b); }
      const lm = lampMat(0xffa21a); L.lamps.push(lm); part(G.ball, lm, 0, 1.1, 0, 0.09, 0.09, 0.09, b);
    }
    // the hole, the dirt, a pile of pipes
    const hq = along(W, mid + 3, lane);
    const hole = part(G.cyl, mat(0x2a2018), hq.x, 0.025, hq.z, 1.3, 0.04, 0.9, root); hole.rotation.y = hq.h;
    const dq = along(W, mid + (lights ? 6 : 6.5), lane + 1.3); part(G.cone, mat(0x6a4a2a), dq.x, 0.38, dq.z, 1.0, 0.76, 1.0, root);
    for (let i = 0; i < 3; i++) { const pq = along(W, mid - 2 + (i - 1) * 0.36, lane + 1.6); const pp = part(G.cyl, mat(0x55585f), pq.x, 0.16 + (i === 2 ? 0.26 : 0), pq.z, 0.15, 2.4, 0.15, root); pp.rotation.set(0, pq.h, Math.PI / 2); }
    // signs on the pavement before each end: ROAD WORK (a red diamond on an A-frame); in town, give way to oncoming
    const sign = (S, lat, face, giveWay) => { const q = along(W, clamp(S, 2, W.total - 2), lat), sg = new T.Group(); sg.position.set(q.x, 0, q.z); sg.rotation.y = q.h + face; root.add(sg);
      for (const sx of [-1, 1]) part(G.box, mat(0x2a2c30), sx * 0.4, 0.55, 0, 0.05, 1.1, 0.05, sg);
      part(G.box, mat(0x2a2c30), 0, 1.0, 0.02, 0.9, 0.06, 0.04, sg);
      if (giveWay) {
        const ring = part(G.cyl, mat(0xd8342a), 0, 1.45, -0.01, 0.34, 0.03, 0.34, sg); ring.rotation.x = Math.PI / 2;
        const disc = part(G.cyl, mat(0xf4f4ec), 0, 1.45, -0.03, 0.27, 0.03, 0.27, sg); disc.rotation.x = Math.PI / 2;
        part(G.box, mat(0xd8342a), -0.08, 1.45, -0.05, 0.05, 0.34, 0.02, sg); part(G.box, mat(0x1b1c20), 0.08, 1.45, -0.05, 0.05, 0.34, 0.02, sg);
      } else {
        part(G.box, mat(0xd8342a), 0, 1.45, -0.01, 0.62, 0.62, 0.03, sg).rotation.z = Math.PI / 4;
        part(G.box, mat(0xf4f4ec), 0, 1.45, -0.03, 0.46, 0.46, 0.03, sg).rotation.z = Math.PI / 4;
        part(G.box, mat(0x1b1c20), 0, 1.42, -0.05, 0.2, 0.16, 0.02, sg);
      }
    };
    sign(s0 - spec.gapA - (lights ? 28 : 14), half + 0.9, Math.PI);
    sign(s1 + spec.gapB + (lights ? 28 : 12), -(half + 0.9), 0);
    if (!lights) sign(s0 - spec.gapA, half + 0.9, Math.PI, true);
    // the temporary lights: one at each stop line, facing its traffic (red / amber / green)
    if (lights) {
      L.lights = {};
      const light = (side, S, lat, face) => { const q = along(W, S, lat), lg = new T.Group(); lg.position.set(q.x, 0, q.z); lg.rotation.y = q.h + face; root.add(lg);
        part(G.box, mat(0x2a2c30), 0, 1.3, 0, 0.1, 2.6, 0.1, lg); part(G.box, mat(0xf6c21c), 0, 0.06, 0, 0.7, 0.12, 0.7, lg);
        part(G.box, mat(0x1b1c20), 0, 2.75, 0, 0.36, 0.95, 0.26, lg);
        const red = lampMat(0xff2a18), amb = lampMat(0xffb02a), grn = lampMat(0x2aff6a);
        part(G.ball, red, 0, 3.05, 0.14, 0.11, 0.11, 0.05, lg); part(G.ball, amb, 0, 2.75, 0.14, 0.11, 0.11, 0.05, lg); part(G.ball, grn, 0, 2.45, 0.14, 0.11, 0.11, 0.05, lg);
        L.lights[side] = { red, amb, grn }; };
      light('A', s0 - spec.gapA, half + 0.6, 0);
      light('B', s1 + spec.gapB, -(half + 0.6), Math.PI);
    }
  } else if (spec.k === 'crash' || spec.k === 'breakdown') {
    // bits on the road: glass and plastic (a crash), the red warning triangle (both)
    for (const d of spec.bits || []) { const m = part(G.box, mat(d[2] ? 0x9ad0e8 : 0x2a2c30), d[0], 0.02, d[1], d[2] ? 0.08 : 0.16, 0.02, d[2] ? 0.06 : 0.1, root); m.rotation.y = d[0] * 7.1; }
    for (const t of spec.tri || []) {
      const tg = new T.Group(); tg.position.set(t[0], 0, t[1]); tg.rotation.y = t[2]; root.add(tg);
      const side = 0.44, hgt = side * Math.sqrt(3) / 2, red = mat(0xd8342a);
      part(G.box, red, 0, 0.05, 0, side, 0.05, 0.03, tg);
      for (const sx of [-1, 1]) { const bar = part(G.box, red, sx * side / 4, hgt / 2 + 0.05, 0, side, 0.05, 0.03, tg); bar.rotation.z = -sx * Math.PI / 3; }
      part(G.box, mat(0x2a2c30), 0, 0.01, 0.08, 0.3, 0.02, 0.18, tg);
    }
  }
  HX.scene.add(root);
  return L;
}
function dropLook(L){ if (!L) return; HX.scene.remove(L.root); }
// every frame on every screen: the lights' colours, flashing lamps, cones knocked by cars
function lookTick(L, ev, dt){
  const night = HX.night || 0, blink = Math.floor((HX.time || 0) * 1.6) % 2 === 0;
  for (const m of L.lamps) m.emissiveIntensity = blink ? 1.4 + night * 2 : 0.05;
  if (L.lights && ev) {
    for (const side of ['A', 'B']) { const q = L.lights[side]; if (!q) continue; const g = ev.green === side, amber = ev.green === null && ev.amber === side;
      q.red.emissiveIntensity = !g && !amber ? 2.2 + night : 0.05; q.grn.emissiveIntensity = g ? 2.2 + night : 0.05; q.amb.emissiveIntensity = amber ? 2.2 + night : 0.05; }
  }
  for (const k of L.cones) {
    if (k.down && k.y <= 0 && k.vx === 0) continue;
    if (!k.down) {
      for (const c of HX.cars) {
        if (c.carried || c.air) continue;
        const dx = k.x - c.pos.x, dz = k.z - c.pos.z; if (dx * dx + dz * dz > 16) continue;
        const S = V.phys(c).S, cs = Math.cos(c.h), sn = Math.sin(c.h), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        if (Math.abs(lx) < S.hw + 0.2 && Math.abs(lz) < S.hl + 0.2 && Math.abs(c.speed) > 0.8) {
          const f = fwdOf(c.h), sp = Math.abs(c.speed);
          k.down = true; k.vx = f.x * sp * 0.7 * Math.sign(c.speed) + rnd(-1, 1); k.vz = f.z * sp * 0.7 * Math.sign(c.speed) + rnd(-1, 1); k.vy = 1 + sp * 0.15; k.spin = rnd(-8, 8);
          if (HX.noise && camD(k.x, k.z) < 40) HX.noise(0.12, { vol: 0.06, freq: 900, type: 'bandpass', q: 2 });
          break;
        }
      }
      continue;
    }
    // flying, then lying on its side
    k.x += k.vx * dt; k.z += k.vz * dt; k.y += k.vy * dt; k.vy -= 9.8 * dt;
    if (k.y <= 0) { k.y = 0; k.vy = 0; k.vx *= 0.6; k.vz *= 0.6; if (Math.hypot(k.vx, k.vz) < 0.3) { k.vx = 0; k.vz = 0; } }
    k.m.position.set(k.x, k.y + 0.17, k.z); k.m.rotation.x = Math.PI / 2; k.m.rotation.y += k.spin * dt; k.spin *= 0.96;
  }
}

// ---------------------------------------------------------------- cars for events
function cruiseAI(a, b){ return { mode: 'cruise', traffic: true, prev: a, next: b, after: null, pers: rnd(0.9, 1.08), stunT: 0, honkT: rnd(0, 2), waitT: 0, swerve: 0, swT: 0, flee: 0 }; }
function own(ev, c){ c.evt = ev.id; if (ev.cars.indexOf(c) < 0) ev.cars.push(c); return c; }
// a driver for a car that's standing (a crash car, the works van), on the road it's on, facing the way it faces
function giveDriver(c, temper){
  const rp = TRF().roadPoint(c.pos.x, c.pos.z, c.h); if (!rp) return false;
  c.ai = cruiseAI(rp.a, rp.b); if (temper) c.__temper = temper; TRF().driver(c); return true;
}
function setModelKind(c, model){ if (model === 'police') { c.kind = 'service'; c.svc = 'police'; } }
// somewhere on a road r0-r1 from (x, z), nobody looking, nobody close: a car heading roughly toward (x, z)
function spawnOnRoad(ev, model, x, z, r0, r1, temper, anywhere){
  const R = HX.roads, nodes = R.nodes.filter((n) => { const d = dist(n.x, n.z, x, z); return d > r0 && d < r1 && n.links && n.links.length; });
  for (let k = 0; k < 24 && nodes.length; k++) {
    const n = pickA(nodes), l = pickA(n.links), e = l.e; if (!e || e.kind === 'track' || e.works || e.len < 9) continue;
    // the way along it that gets closer
    const da = dist(e.a.x, e.a.z, x, z), db = dist(e.b.x, e.b.z, x, z), a = da > db ? e.a : e.b, b = a === e.a ? e.b : e.a;
    const F = frameOf(a, b), s = rnd(0.3, 0.7) * F.len, q = at(F, s, e.lane || 3.5);
    const pd = playersD(q.x, q.z); if (pd < 75) continue;
    // (in sight only if far enough for the haze to hide it appearing)
    if (seen(q.x, q.z) && (!anywhere || pd < 170)) continue;
    if (HX.cars.some((o) => Math.abs(o.pos.x - q.x) < 13 && Math.abs(o.pos.z - q.z) < 13)) continue;
    const c = HX.makeCar(model, q.x, q.z, F.h); setModelKind(c, model);
    c.ai = cruiseAI(a, b); if (temper) c.__temper = temper; TRF().driver(c);
    const sp = (e.speed || 11) * 0.6, P = V.phys(c); c.speed = sp; P.vx = -Math.sin(F.h) * sp; P.vz = -Math.cos(F.h) * sp; P.sp = sp;
    return own(ev, c);
  }
  return null;
}
// a crossing well away to drive off to (out of the area, ideally the far side from the players)
function awayGoal(c){
  const ps = HX.G.players, q = ps.length ? (ps[0].car ? ps[0].car.pos : ps[0].pos) : c.pos;
  const opts = HX.roads.nodes.filter((n) => { const d = dist(n.x, n.z, q.x, q.z); return d > 320 && d < 650 && n.links && n.links.length; });
  return opts.length ? { node: pickA(opts), kind: 'away' } : null;
}
// a crossing 40-150 m from a player, on the far side from the car: it comes by them
function nearGoal(c){
  const ps = HX.G.players; if (!ps.length) return null;
  const q = ps[0].car ? ps[0].car.pos : ps[0].pos, dx = q.x - c.pos.x, dz = q.z - c.pos.z, d = Math.hypot(dx, dz) || 1;
  const opts = HX.roads.nodes.filter((n) => { const nd = dist(n.x, n.z, q.x, q.z); return nd > 40 && nd < 150 && ((n.x - q.x) * dx + (n.z - q.z) * dz) / (nd * d) > 0 && n.links && n.links.length && !n.links.every((l) => l.e.kind === 'track'); });
  return opts.length ? { node: pickA(opts), kind: 'by' } : null;
}
function leave(c, lightsOff){ if (!c || HX.cars.indexOf(c) < 0 || c.wreck) return; if (lightsOff !== false) { c.lights = false; c.siren = false; } c.hazard = false; if (!c.ai) giveDriver(c); if (c.ai) TRF().release(c, awayGoal(c)); c.leaving = HX.time; }
const alive = (c) => c && HX.cars.indexOf(c) >= 0 && !c.wreck;
const playerIn = (c) => c && c.seats && c.seats.some((s) => s !== null && s !== undefined);

// ---------------------------------------------------------------- where: a road near a player, out of sight
const avoid = () => { const out = []; const B = HX.BANK || {}; for (const q of [B.lot, B.door, HX.HOME, HX.HOME && HX.HOME.door]) if (q && typeof q.x === 'number') out.push(q); return out; };
function pickRoad(o){
  const ps = HX.G.players; if (!ps.length) return null;
  const kinds = o.kinds || ['street', 'country'], av = avoid();
  for (let k = 0; k < 40; k++) {
    const p = pickA(ps), q = p.car ? p.car.pos : p.pos;
    // ahead of where they're heading, mostly
    const hd = p.car ? p.car.h : (p.yaw || 0), ang = (Math.random() < 0.7 ? Math.atan2(-Math.sin(hd), -Math.cos(hd)) + rnd(-1.1, 1.1) : rnd(0, TAU)), d = rnd(o.r0, o.r1);
    const x = q.x + Math.sin(ang) * d * 1, z = q.z + Math.cos(ang) * d * 1;
    const r = HX.roads.nearestRoad(x, z); if (!r || !r.e) continue;
    const e = r.e; if (kinds.indexOf(e.kind) < 0 || e.len < (o.minLen || 40) || e.works) continue;
    const fwd = Math.random() < 0.5, F = frameOf(fwd ? e.a : e.b, fwd ? e.b : e.a);
    const jA = F.a.links.length >= 3 ? (e.half || 7) + 10 : 6, jB = F.b.links.length >= 3 ? (e.half || 7) + 10 : 6;
    const sMin = jA + (o.padA || 8), sMax = F.len - jB - (o.padB || 8); if (sMax < sMin) continue;
    const s = o.mid ? (sMin + sMax) / 2 : rnd(sMin, sMax), m = at(F, s, 0);
    if (playersD(m.x, m.z) < (o.minP || 90)) continue;
    if (!o.force && seen(m.x, m.z)) continue;
    if (av.some((a) => dist(a.x, a.z, m.x, m.z) < 75)) continue;
    if (EV.list.some((ev) => !ev.done && dist(ev.x, ev.z, m.x, m.z) < 90)) continue;
    return { e, F, s, x: m.x, z: m.z, sMin, sMax };
  }
  return null;
}
// a road through the point (tests: HX.EVENTS.start(kind, { at }))
function roadAt(x, z, o){
  const r = HX.roads.nearestRoad(x, z); if (!r || !r.e) return null;
  const e = r.e, F = frameOf(e.a, e.b), s = clamp(r.t * F.len, 10, F.len - 10), m = at(F, s, 0);
  const jA = F.a.links.length >= 3 ? (e.half || 7) + 10 : 6, jB = F.b.links.length >= 3 ? (e.half || 7) + 10 : 6;
  return { e, F, s: o && o.mid ? (jA + 8 + F.len - jB - 8) / 2 : s, x: m.x, z: m.z, sMin: jA + 8, sMax: F.len - jB - 8 };
}

// ---------------------------------------------------------------- the events (host)
function newEvent(kind, x, z){ const ev = { id: ++EV.seq, kind, x, z, t: 0, phase: 'start', phT: 0, cars: [], people: [], spec: null, look: null, done: false, green: null, amber: null }; return ev; }
function phase(ev, ph){ ev.phase = ph; ev.phT = 0; }
function addScene(ev, x, z, r, v){ const sc = { x, z, r: r || 18, v: v || 6, ev: ev.id }; TRF().scenes.push(sc); ev.scene = sc; return sc; }
function dropScene(ev){ const L = TRF() ? TRF().scenes : null; if (L && ev.scene) { const i = L.indexOf(ev.scene); if (i >= 0) L.splice(i, 1); } ev.scene = null; }

// a car that's going to stop at the kerb: tries each second (as it drives on) until a stretch has room
function seek(ev, c){
  if (ev.phase !== 'seeking') return false;
  if (playersD(c.pos.x, c.pos.z) > 300 && ev.phT > 8) { note(ev.kind + ': drove off before stopping'); for (const k of ev.cars) { k.evt = null; k.lights = false; } ev.cars.length = 0; ev.done = true; return true; }
  // got where it was going without finding room: on to another crossing near the players
  if (c.ai && !c.ai.goal && HX.time - (ev.regoal || -9) > 3) { ev.regoal = HX.time; const g = nearGoal(c); if (g) { TRF().setGoal(c, g); if (ev.pol && ev.pol.ai) TRF().setGoal(ev.pol, { node: g.node, kind: 'follow' }); } }
  if (HX.time - (ev.seekAt || -9) < 0.5) return true;
  ev.seekAt = HX.time;
  if (c.ai && c.ai.drv && TRF().pullOver(c, ev.pull)) { phase(ev, 'pulling'); if (ev.onPull) ev.onPull(c); }
  return true;
}
// ---- a breakdown and the tow truck
function startBreakdown(o){
  const ev = newEvent('breakdown', 0, 0);
  // a car already on its way near the players, or a new one round the corner
  let c = null;
  const ps = HX.G.players;
  const toward = (q) => { const p0 = ps[0], pp = p0.car ? p0.car.pos : p0.pos, f = fwdOf(q.h); return (pp.x - q.pos.x) * f.x + (pp.z - q.pos.z) * f.z > 0; };
  const cands = HX.cars.filter((q) => q.ai && q.ai.mode === 'cruise' && q.ai.drv && !q.evt && !q.wreck && !playerIn(q) && !(q.v && (q.v.bike || q.v.vtype === 'bus' || q.v.vtype === 'truck')) && toward(q) && (() => { const d = playersD(q.pos.x, q.pos.z); return d > 90 && d < 230; })());
  if (o.at) { const r = roadAt(o.at.x, o.at.z); if (r) { const q = at(r.F, r.s - 25, r.e.lane || 3.5); c = HX.makeCar('traffic:' + pickA(['sedan', 'hatch', 'pickup', 'taxi']), q.x, q.z, r.F.h); c.ai = cruiseAI(r.F.a, r.F.b); TRF().driver(c); own(ev, c); } }
  if (!c && cands.length) c = own(ev, pickA(cands));
  if (!c) { const r = pickRoad({ r0: 130, r1: 230, kinds: ['street', 'country'], minLen: 70 }); if (r) { ev.x = r.x; ev.z = r.z; c = spawnOnRoad(ev, 'traffic:' + pickA(['sedan', 'hatch', 'pickup', 'taxi', 'van']), r.x, r.z, 60, 160); } }
  if (!c) return null;
  ev.car = c; ev.x = c.pos.x; ev.z = c.pos.z; phase(ev, 'seeking');
  { const g = nearGoal(c); if (g) TRF().setGoal(c, g); }
  ev.pull = { room: 20, min: 14, kind: 'breakdown', cb: () => { phase(ev, 'down'); } };
  note('breakdown: #' + c.id + ' is going to break down');
  return ev;
}
function tickBreakdown(ev, dt){
  const c = ev.car;
  if (!alive(c) || playerIn(c)) { if (ev.phase !== 'gone') { phase(ev, 'gone'); for (const p of ev.people) if (!p.gone) walk(p, [{ x: p.x + rnd(-8, 8), z: p.z + rnd(-8, 8) }], (q) => { q.gone = true; }); if (ev.tow) leave(ev.tow); } return; }
  if (ev.phase === 'seeking' || ev.phase === 'pulling') { ev.x = c.pos.x; ev.z = c.pos.z; if (seek(ev, c)) return; if (ev.phT > 50) { note('breakdown: never found room to pull over'); c.evt = null; ev.cars = ev.cars.filter((q) => q !== c); ev.done = true; } return; }
  if (ev.phase === 'down') {
    if (ev.phT === 0 || !ev.driver) {
      c.hazard = true; c.hp = Math.min(c.hp, c.maxHp * 0.27); ev.x = c.pos.x; ev.z = c.pos.z;
      const f = fwdOf(c.h), r = rightOf(c.h), hl = hlOf(c);
      const tri = { x: c.pos.x - f.x * (hl + 9) - r.x * 0.6, z: c.pos.z - f.z * (hl + 9) - r.z * 0.6 };
      ev.spec = { k: 'breakdown', tri: [[+tri.x.toFixed(2), +tri.z.toFixed(2), +c.h.toFixed(2)]], bits: [] };
      const d = addPerson(ev, 'driver', c.pos.x + r.x * 1.4 - f.x * 0.4, c.pos.z + r.z * 1.4 - f.z * 0.4, c.h);
      ev.driver = d;
      walk(d, [{ x: tri.x + r.x * 1.8, z: tri.z + r.z * 1.8 }, { x: c.pos.x + r.x * 2.6 - f.x * (hl + 2), z: c.pos.z + r.z * 2.6 - f.z * (hl + 2) }], (p) => { p.idle = 'phone'; p.anim = 'phone'; p.yaw = c.h + Math.PI / 2; });
      addScene(ev, c.pos.x, c.pos.z, 14, 7);
      ev.towAt = rnd(16, 28);
      note('breakdown: #' + c.id + ' broken down');
    }
    if (ev.phT > ev.towAt) phase(ev, 'calling');
    return;
  }
  if (ev.phase === 'calling') {
    // the tow truck: from out of sight, to the kerb just in front of the car
    if (!ev.tow && (ev.phT > 0 && Math.floor(ev.phT * 2) !== Math.floor((ev.phT - dt) * 2) || ev.phT === dt)) {
      const t = spawnOnRoad(ev, 'traffic:tow:0', c.pos.x, c.pos.z, 140, 300, 'commercial', ev.phT > (ev.force ? 6 : 20));
      if (t) {
        ev.tow = t; t.lights = true;
        // (far enough ahead to get past the car and over to the kerb)
        const f = fwdOf(c.h), gap = hlOf(c) + hlOf(t) + 8, q = { x: c.pos.x + f.x * gap, z: c.pos.z + f.z * gap };
        if (!TRF().sendTo(t, q.x, q.z, { face: c.h, kind: 'tow', cb: () => { phase(ev, 'load'); } })) note('breakdown: the tow truck has no way there');
        note('breakdown: tow truck #' + t.id + ' on its way');
      }
    }
    if (ev.tow && !alive(ev.tow)) ev.tow = null;
    if (ev.phT > 150) {
      // nobody came: it starts again in the end
      note('breakdown: gets going again'); if (ev.driver) walk(ev.driver, [{ x: c.pos.x, z: c.pos.z }], (p) => { p.gone = true; leave(c); });
      if (ev.tow) leave(ev.tow); phase(ev, 'gone');
    }
    return;
  }
  if (ev.phase === 'load') {
    const t = ev.tow; if (!alive(t)) { phase(ev, 'calling'); ev.tow = null; return; }
    if (!ev.loading) {
      // the driver climbs into the cab; the car is winched up onto the bed
      const r = rightOf(t.h), f = fwdOf(t.h);
      if (ev.driver) walk(ev.driver, [{ x: t.pos.x + r.x * 2 + f.x * 1.5, z: t.pos.z + r.z * 2 + f.z * 1.5 }], (p) => { p.gone = true; });
      ev.loading = { t: 0, x0: c.pos.x, z0: c.pos.z, h0: c.h };
      c.carried = t; c.hazard = false; c.ai = null; c.vspot = null;
      dropScene(ev); addScene(ev, c.pos.x, c.pos.z, 14, 7);
      note('breakdown: winching #' + c.id + ' onto the flatbed');
    }
    ev.loading.t = Math.min(1, ev.loading.t + dt / 6);
    if (HX.tone && camD(c.pos.x, c.pos.z) < 45 && Math.floor(ev.phT * 4) !== Math.floor((ev.phT - dt) * 4)) HX.tone(70 + ev.loading.t * 30, 0.22, { type: 'square', vol: 0.02 * (1 - camD(c.pos.x, c.pos.z) / 45) });
    if (ev.loading.t >= 1 && ev.phT > 7.5) { EV.stats.towed++; dropScene(ev); leave(t, false); t.lights = true; phase(ev, 'away'); note('breakdown: towed away'); }
    return;
  }
  if (ev.phase === 'away') { if (ev.tow && alive(ev.tow) && ev.phT > 20) ev.tow.lights = false; }
}
// the carried car sits on the flatbed (every frame, after the cars are placed: smooth with the truck)
const BED = { y: 1.22, z: 1.05 };
function carryTick(){
  for (const c of HX.cars) {
    const t = c.carried; if (!t) continue;
    if (!alive(t) && !(t && HX.cars.indexOf(t) >= 0)) { c.carried = null; c.pos.y = 0; continue; }
    if (playerIn(c)) { const f = fwdOf(t.h); c.carried = null; c.pos.x = t.pos.x - f.x * (hlOf(t) + hlOf(c) + 1.5); c.pos.z = t.pos.z - f.z * (hlOf(t) + hlOf(c) + 1.5); c.pos.y = 0; c.prev.copy(c.pos); continue; }
    const ev = EV.list.find((e) => e.car === c), L = ev && ev.loading ? ev.loading : { t: 1 };
    const k = L.t < 1 ? L.t * L.t * (3 - 2 * L.t) : 1;
    // where the bed is: from the truck's drawn position (it's interpolated) and its logical one
    const G = t.v.group, gh = G.rotation.y, bx = G.position.x + Math.sin(gh) * BED.z, bz = G.position.z + Math.cos(gh) * BED.z;
    const lx = t.pos.x + Math.sin(t.h) * BED.z, lz = t.pos.z + Math.cos(t.h) * BED.z;
    const x0 = L.x0 === undefined ? lx : L.x0, z0 = L.z0 === undefined ? lz : L.z0, h0 = L.h0 === undefined ? t.h : L.h0;
    const y = BED.y * clamp((k - 0.1) / 0.75, 0, 1), dh = Math.atan2(Math.sin(t.h - h0), Math.cos(t.h - h0));
    c.pos.set(x0 + (lx - x0) * k, y, z0 + (lz - z0) * k); c.h = h0 + dh * k;
    c.v.group.position.set(x0 + (bx - x0) * k, y, z0 + (bz - z0) * k); c.v.group.rotation.y = h0 + Math.atan2(Math.sin(gh - h0), Math.cos(gh - h0)) * k;
    c.v.group.rotation.x = L.t < 1 && L.t > 0.1 && L.t < 0.85 ? 0.12 : 0;
    c.prev.copy(c.pos); c.prevH = c.h; c.speed = 0;
  }
}

// ---- roadworks
function startWorks(o){
  const r = o.at ? roadAt(o.at.x, o.at.z) : pickRoad({ r0: 110, r1: 280, kinds: o.kinds || ['street', 'country'], minLen: 12, padA: 0, padB: 0, force: o.force });
  if (!r || r.e.works) return null;
  let W, s0, s1, gapA, gapB, mode;
  if (r.e.kind === 'street') {
    // in town, one block: the road narrows past the cones; the closed side gives way to what's coming
    const e = r.e; if (e.len < 50) return null;
    const nodes = Math.random() < 0.5 ? [e.a, e.b] : [e.b, e.a];
    W = stretch(nodes, true); mode = 'narrow'; gapA = 4; gapB = 0;
    const jA = nodes[0].links.length >= 3 ? (e.half || 7) + 1.5 : 2, jB = nodes[1].links.length >= 3 ? (e.half || 7) + 1.5 : 2;
    s0 = jA + 12; s1 = W.total - jB - 9;
    if (s1 - s0 < 14) return null;
    if (s1 - s0 > 24) { const m = (s0 + s1) / 2; s0 = m - 12; s1 = m + 12; }
  } else {
    // in the country, a run of road round the bends: temporary lights at each end
    let nodes = chainOf(r.e); if (Math.random() < 0.5) nodes = nodes.slice().reverse();
    const full = stretch(nodes, true); mode = 'lights'; gapA = 14; gapB = 22;
    const need0 = 13 + gapA + 50, need1 = 13 + gapB + 50;
    if (full.total < need0 + need1) return null;
    const here = project(full, r.x, r.z), mid = clamp(here ? here.S : full.total / 2, need0, full.total - need1);
    // (just the stretch the drivers need to know about: 85 m either side)
    const lo = Math.max(0, mid - 13 - gapA - 85), hi = Math.min(full.total, mid + 13 + gapB + 85);
    let i0 = 0; while (i0 + 1 < full.cum.length && full.cum[i0 + 1] <= lo) i0++;
    let i1 = full.cum.length - 1; while (i1 - 1 > i0 && full.cum[i1 - 1] >= hi) i1--;
    W = stretch(nodes.slice(i0, i1 + 1), true); s0 = mid - 13 - full.cum[i0]; s1 = mid + 13 - full.cum[i0];
  }
  const lane = r.e.lane || 3.5, half = r.e.half || 7, m = along(W, (s0 + s1) / 2, 0);
  if (!o.force && (seen(m.x, m.z) || playersD(m.x, m.z) < 100)) return null;
  if (EV.list.some((ev) => !ev.done && dist(ev.x, ev.z, m.x, m.z) < 90)) return null;
  for (const e of W.idx.keys()) if (!e || e.works) return null;
  // clear: nothing standing in the stretch (parked cars there go, if nobody's looking)
  for (const c of HX.cars.slice()) {
    const q = project(W, c.pos.x, c.pos.z); if (!q || q.d > half + 2) continue;
    if (q.S > s0 - gapA - 6 && q.S < s1 + gapB + 6) {
      if (c.vspot && !playerIn(c) && !c.evt && (o.force || !seen(c.pos.x, c.pos.z))) { if (c.vspot.car === c) c.vspot.car = null; HX.removeCar(c); continue; }
      if (q.S > s0 - 4 && q.S < s1 + 4) return null;           // something's in the way: another time
    }
  }
  const ev = newEvent('roadworks', m.x, m.z);
  const w = Object.assign(W, { mode, s0, s1, gapA, gapB, lane, half, cone: mode === 'lights' ? 0.4 : 0.65, green: mode === 'lights' ? 'A' : null, amber: null, phT: 0, last: null,
    mid: { x: m.x, z: m.z }, r: (s1 - s0) / 2 + 20, ev: ev.id, edges: [...W.idx.keys()] });
  w.project = (x, z) => project(w, x, z);
  for (const e of w.edges) e.works = w;
  TRF().works.push(w); ev.works = w;
  ev.spec = { k: 'roadworks', mode, pts: W.nodes.map((n) => [+n.x.toFixed(2), +n.z.toFixed(2)]), s0: +s0.toFixed(2), s1: +s1.toFixed(2), lane, half, gapA, gapB };
  // the works van inside the cones, and the crew
  const mid = (s0 + s1) / 2, vq = along(W, mid - (mode === 'lights' ? 8.5 : 6.5), lane + 0.3);
  const van = HX.makeCar('traffic:' + pickA(['pickup', 'van']), vq.x, vq.z, vq.h); own(ev, van); van.hazard = true;
  const dig = along(W, mid + 3, lane - 1.2), w1 = addPerson(ev, 'worker', dig.x, dig.z, dig.h + Math.PI / 2); w1.idle = 'dig'; w1.anim = 'dig';
  const p2 = along(W, mid - 3, lane + 1.6), w2 = addPerson(ev, 'worker', p2.x, p2.z, p2.h); w2.loop = [along(W, mid - 4, lane + 1.6), along(W, mid + 5, lane + 1.8)]; w2.idle = 'stand';
  ev.life = o.life || rnd(300, 480);
  phase(ev, 'on');
  note('roadworks (' + mode + ', ' + Math.round(s1 - s0) + ' m of cones on ' + (r.e.kind) + ')');
  return ev;
}
// zone checks: is anyone of side X still in the stretch where they'd meet the other side?
function inStretch(w, side){
  const R = (w.s1 - w.s0) / 2 + Math.max(w.gapA, w.gapB) + 30;
  for (const c of HX.cars) {
    if (c.carried || c.air || (c.evt === w.ev && !c.ai)) continue;
    if (dist(c.pos.x, c.pos.z, w.mid.x, w.mid.z) > R) continue;
    const q = project(w, c.pos.x, c.pos.z); if (!q || q.d > w.half + 2.5) continue;
    const goingA = Math.cos(c.h - q.h) > 0, va = (c._tvx || 0) * -Math.sin(q.h) + (c._tvz || 0) * -Math.cos(q.h);
    if (side === 'A' && goingA && (q.lat < w.lane * 0.75 || (c.ai && c.ai.drv && c.ai.drv.wk === w)) && q.S > w.s0 - w.gapA - 26 && q.S < w.s1 + w.gapB + 2) return true;   // round on the wrong side (or on its way round)
    if (side === 'B' && !goingA && q.S < w.s1 + w.gapB - 1 && q.S > w.s0 - w.gapA - 30 && (Math.abs(va) > 0.3 || q.S < w.s1)) return true;   // past its line, coming through (or still where A swings out)
  }
  return false;
}
// how many are waiting at a side's light (the players too)
function waiting(w, side){
  let n = 0;
  const R = (w.s1 - w.s0) / 2 + Math.max(w.gapA, w.gapB) + 75;
  for (const c of HX.cars) {
    if (c.carried || c.air || !(c.ai && c.ai.drv) && !playerIn(c)) continue;
    if (dist(c.pos.x, c.pos.z, w.mid.x, w.mid.z) > R) continue;
    const q = project(w, c.pos.x, c.pos.z); if (!q || q.d > w.half + 2) continue;
    const goingA = Math.cos(c.h - q.h) > 0;
    if (side === 'A' ? goingA && q.S < w.s0 - w.gapA + 1 && q.S > w.s0 - w.gapA - 60 : !goingA && q.S > w.s1 + w.gapB - 1 && q.S < w.s1 + w.gapB + 60) n++;
  }
  return n;
}
function tickWorks(ev, dt){
  const w = ev.works; if (!w) { ev.done = true; return; }
  w.phT += dt;
  if (w.mode === 'lights') lightsTick(w);
  ev.green = w.green; ev.amber = w.amber;
  // last resort: red both ways a whole minute (something's stuck in the stretch): the crew waves everyone through
  if (w.mode === 'lights' && !w.green && w.phT > 60) { note('roadworks: the crew waves everyone through'); endWorks(ev); ev.green = null; ev.done = true; return; }
  // the crew: one digs; the other walks between the van and the hole
  for (const p of ev.people) if (p.loop && !p.route.length && p.anim !== 'walk') { p.waitT = (p.waitT || rnd(3, 7)) - dt; if (p.waitT <= 0) { p.waitT = rnd(4, 9); p.li = ((p.li || 0) + 1) % p.loop.length; walk(p, [p.loop[p.li]], (q) => { q.carry = q.li === 1 ? 0 : 1; }); } }
  if (HX.noise && Math.floor(ev.t * 0.36) !== Math.floor((ev.t - dt) * 0.36)) { const d = camD(ev.x, ev.z); if (d < 50) HX.noise(0.08, { vol: 0.05 * (1 - d / 50), freq: 2400, type: 'bandpass', q: 6 }); }
}
function lightsTick(w){
  // the lights: a green (12-16 s, or less if nobody's coming and the other side waits), amber, then red both
  // ways until the stretch has cleared, then the other side
  if (w.green) {
    const other = w.green === 'A' ? 'B' : 'A';
    const end = w.phT > 16 || (w.phT > 5 && waiting(w, w.green) === 0 && waiting(w, other) > 0) || (w.phT > 12 && waiting(w, other) > 0);
    if (end) { w.amber = w.green; w.last = w.green; w.green = null; w.phT = 0; }
  } else {
    if (w.amber && w.phT > 2.5) w.amber = null;
    const next = w.last === 'A' ? 'B' : 'A', other = next === 'A' ? 'B' : 'A';
    const clear = !inStretch(w, other);
    if (w.phT > 4 && clear) {
      // nobody waiting this side but someone the other: give it straight back
      const pick = waiting(w, next) === 0 && waiting(w, other) > 0 && clear ? other : next;
      w.green = pick; w.phT = 0;
    }
  }
}
function endWorks(ev){
  const w = ev.works; if (!w) return;
  const L = TRF() ? TRF().works : null; if (L) { const i = L.indexOf(w); if (i >= 0) L.splice(i, 1); }
  for (const e of w.edges || []) if (e && e.works === w) e.works = null;
  ev.works = null;
}

// ---- a crash: police (and maybe an ambulance) come, then everyone goes
function startCrash(o){
  const r = o.at ? roadAt(o.at.x, o.at.z) : pickRoad({ r0: 120, r1: 250, kinds: ['street', 'country', 'highway'], minLen: 44, padA: 0, padB: 0 });
  if (!r) return null;
  // (room behind it for the police car: 14 m, and 6 m in front)
  const F = r.F, lane = r.e.lane || 3.5, lo = Math.max(r.sMin - 8 + 14, 16), hi = Math.min(r.sMax + 8 - 6, F.len - 8); if (hi < lo) return null;
  const s = clamp(r.s, lo, hi);
  const ev = newEvent('crash', at(F, s, lane).x, at(F, s, lane).z);
  if (HX.cars.some((c) => dist(c.pos.x, c.pos.z, ev.x, ev.z) < 14)) return null;
  const models = ['sedan', 'hatch', 'pickup', 'taxi', 'van', 'sports'];
  const q1 = at(F, s + 3.2, lane + rnd(-0.2, 0.7)), q2 = at(F, s - 2.4, lane + rnd(-0.7, 0.3));
  const c1 = own(ev, HX.makeCar('traffic:' + pickA(models), q1.x, q1.z, F.h + rnd(-0.3, 0.3)));
  const c2 = own(ev, HX.makeCar('traffic:' + pickA(models), q2.x, q2.z, F.h + rnd(-0.35, 0.35)));
  // nose into tail: dents, glass, smoke from the one behind
  try { if (c1.v.dent) { c1.v.dent(0.4, 0.7, hlOf(c1) - 0.1, 0, 0, -1, 0.3); c1.v.dent(-0.5, 0.6, hlOf(c1) - 0.1, 0, 0, -1, 0.22); } if (c2.v.dent) { c2.v.dent(0.2, 0.7, -hlOf(c2) + 0.1, 0, 0, 1, 0.34); c2.v.dent(-0.6, 0.8, -hlOf(c2) + 0.2, 0, 0, 1, 0.25); } } catch (e) {}
  c1.hp = c1.maxHp * 0.45; c2.hp = c2.maxHp * 0.26; c1.hazard = c2.hazard = true;
  const bits = []; for (let i = 0; i < 14; i++) { const q = at(F, s + rnd(-2, 2.5), lane + rnd(-1.6, 1.8)); bits.push([+q.x.toFixed(2), +q.z.toFixed(2), i % 3 ? 1 : 0]); }
  const tq = at(F, s - 16, lane + 0.5);
  ev.spec = { k: 'crash', bits, tri: [[+tq.x.toFixed(2), +tq.z.toFixed(2), +F.h.toFixed(2)]] };
  ev.c1 = c1; ev.c2 = c2; ev.F = F; ev.s = s; ev.lane = lane;
  // the two drivers, on the kerb side between the cars, having it out
  const half = r.e.half || 7, k1 = at(F, s + 1.4, half + 0.6), k2 = at(F, s - 0.4, half + 0.4);
  const d1 = addPerson(ev, 'driver', k1.x, k1.z, 0), d2 = addPerson(ev, 'driver', k2.x, k2.z, 0);
  d1.yaw = Math.atan2(-(k2.x - k1.x), -(k2.z - k1.z)); d2.yaw = d1.yaw + Math.PI; d1.idle = d2.idle = 'talk'; d1.anim = d2.anim = 'talk';
  ev.d1 = d1; ev.d2 = d2; ev.copAt = rnd(5, 10); ev.amb = Math.random() < 0.55;
  addScene(ev, ev.x, ev.z, 18, 6);
  phase(ev, 'wait');
  note('crash: #' + c1.id + ' and #' + c2.id);
  return ev;
}
function tickCrash(ev, dt){
  const F = ev.F, lane = ev.lane, half = (lane * 2) || 7;
  if (ev.phase === 'wait') {
    // the police: siren on, through the traffic, to the lane behind the crash
    if (!ev.pol && ev.t > ev.copAt && Math.floor(ev.t * 2) !== Math.floor((ev.t - dt) * 2)) {
      const p = spawnOnRoad(ev, 'police', ev.x, ev.z, 140, 300, 'emergency', ev.t > ev.copAt + (ev.force ? 6 : 20));
      if (p) {
        ev.pol = p; p.siren = true;
        const q = at(F, ev.s - 13, lane + 0.3);
        TRF().sendTo(p, q.x, q.z, { face: F.h, lat: lane + 0.3, kind: 'scene', cb: (c) => { c.siren = false; c.lights = true; const r = rightOf(c.h); const cop = addPerson(ev, 'cop', c.pos.x + r.x * 1.6, c.pos.z + r.z * 1.6, c.h); ev.cop = cop; const k = at(F, ev.s - 4, lane * 2 + 0.8); walk(cop, [k], (pp) => { pp.idle = 'wave'; pp.anim = 'wave'; pp.yaw = F.h + Math.PI; }); ev.onScene = HX.time; note('crash: police on the scene'); } });
        note('crash: police #' + p.id + ' on its way');
      }
    }
    if (ev.amb && !ev.ambC && ev.t > ev.copAt + 4 && Math.floor(ev.t * 2) !== Math.floor((ev.t - dt) * 2)) {
      const a = spawnOnRoad(ev, 'traffic:ambulance:0', ev.x, ev.z, 150, 300, 'emergency', ev.t > ev.copAt + (ev.force ? 10 : 24));
      if (a) {
        ev.ambC = a; a.siren = true;
        // behind the police car if there's room before the crossing; otherwise across the road, facing the other way
        const jA = F.a.links.length >= 3 ? lane * 2 + 1.5 : 2, behind = ev.s - 13 - 4.6 - 6;
        const q = behind - 3 > jA + 4 ? at(F, behind, lane) : at(F, ev.s + 3, -lane), face = behind - 3 > jA + 4 ? F.h : F.h + Math.PI;
        TRF().sendTo(a, q.x, q.z, { face, kind: 'scene', cb: (c) => { c.siren = false; c.lights = true; ev.ambOn = HX.time; const r = rightOf(c.h), f = fwdOf(c.h);
          const m = addPerson(ev, 'medic', c.pos.x + r.x * 1.5 + f.x * (hlOf(c) + 0.5), c.pos.z + r.z * 1.5 + f.z * (hlOf(c) + 0.5), c.h + Math.PI); ev.medic = m;
          const k = at(F, ev.s + 2.6, lane * 2 + 0.9); walk(m, [k], (pp) => { pp.idle = 'talk'; pp.anim = 'talk'; }); note('crash: ambulance on the scene'); } });
        note('crash: ambulance #' + a.id + ' on its way');
      }
    }
    // the ambulance goes again after a while
    if (ev.ambOn && HX.time - ev.ambOn > 28 && ev.medic && !ev.medicBack) { ev.medicBack = true; const a = ev.ambC; walk(ev.medic, [{ x: a.pos.x + rightOf(a.h).x * 1.6, z: a.pos.z + rightOf(a.h).z * 1.6 }], (pp) => { pp.gone = true; leave(a); note('crash: ambulance leaves'); }); }
    // everyone goes: 40-60 s after the police got there (or 100 s with no police at all)
    const over = (ev.onScene && HX.time - ev.onScene > (ev.stay || (ev.stay = rnd(40, 60)))) || (!ev.onScene && ev.t > 110);
    // (an ambulance that hasn't got there 40 s after the police: it's turned back)
    if (ev.ambC && !ev.ambOn && ev.onScene && HX.time - ev.onScene > 40 && alive(ev.ambC)) { note('crash: ambulance turned back'); ev.ambC.siren = false; leave(ev.ambC); ev.ambC = null; }
    if (over && (!ev.ambC || ev.medicBack || !alive(ev.ambC))) {
      phase(ev, 'clearing');
      for (const [d, c] of [[ev.d1, ev.c1], [ev.d2, ev.c2]]) {
        if (!alive(c)) { if (d) walk(d, [{ x: d.x + rnd(-10, 10), z: d.z + rnd(-10, 10) }], (pp) => { pp.gone = true; }); continue; }
        if (!d) { leave(c); continue; }
        const r = rightOf(c.h); d.idle = 'stand';
        walk(d, [{ x: c.pos.x + r.x * 1.6, z: c.pos.z + r.z * 1.6 }], (pp) => { pp.gone = true; leave(c); });
      }
      note('crash: clearing up');
    }
    return;
  }
  if (ev.phase === 'clearing') {
    if (ev.phT > 6 && ev.scene) { dropScene(ev); }
    if (ev.phT > 9 && ev.pol && !ev.polGone) {
      ev.polGone = true; const p = ev.pol;
      if (ev.cop && alive(p)) walk(ev.cop, [{ x: p.pos.x + rightOf(p.h).x * 1.6, z: p.pos.z + rightOf(p.h).z * 1.6 }], (pp) => { pp.gone = true; leave(p); note('crash: police leave'); });
      else if (alive(p)) leave(p);
    }
    if (ev.phT > 30 && ev.pol && alive(ev.pol) && !ev.pol.leaving) leave(ev.pol);
  }
}

// ---- a delivery: half in the lane, hazards, a courier and a box
function startDelivery(o){
  const ev = newEvent('delivery', 0, 0);
  let c = null;
  const ps = HX.G.players, toward = (q) => { const p0 = ps[0], pp = p0.car ? p0.car.pos : p0.pos, f = fwdOf(q.h); return (pp.x - q.pos.x) * f.x + (pp.z - q.pos.z) * f.z > 0; };
  const cands = HX.cars.filter((q) => q.ai && q.ai.mode === 'cruise' && q.ai.drv && !q.evt && !q.wreck && !playerIn(q) && q.v && (q.v.vtype === 'van' || q.v.vtype === 'truck') && toward(q) && (() => { const d = playersD(q.pos.x, q.pos.z); const e = HX.roads.edgeOf(q.ai.prev, q.ai.next); return d > 80 && d < 230 && e && e.kind === 'street'; })());
  if (o.at) { const r = roadAt(o.at.x, o.at.z); if (r) { const q = at(r.F, r.s - 25, r.e.lane || 3.5); c = own(ev, HX.makeCar('traffic:' + pickA(['van', 'truck']), q.x, q.z, r.F.h)); c.ai = cruiseAI(r.F.a, r.F.b); c.__temper = 'commercial'; TRF().driver(c); } }
  if (!c && cands.length) c = own(ev, pickA(cands));
  if (!c) { const r = pickRoad({ r0: 130, r1: 230, kinds: ['street'], minLen: 60 }); if (r) { c = spawnOnRoad(ev, 'traffic:' + pickA(['van', 'van', 'truck']), r.x, r.z, 60, 170, 'commercial'); } }
  if (!c) return null;
  const S = V.phys(c).S;
  // double-parked: a bit further out than parked cars (traffic squeezes by, or waits and goes round)
  ev.pull = { room: 3, min: 16, kind: 'delivery', lat: Math.max(3.9, 7 - S.hw - 1.0), cb: () => phase(ev, 'unload') };
  ev.car = c; ev.x = c.pos.x; ev.z = c.pos.z; phase(ev, 'seeking');
  { const g = nearGoal(c); if (g) TRF().setGoal(c, g); }
  note('delivery: #' + c.id + ' stopping');
  return ev;
}
function tickDelivery(ev, dt){
  const c = ev.car;
  if (!alive(c) || playerIn(c)) { for (const p of ev.people) if (!p.gone) walk(p, [{ x: p.x + rnd(-8, 8), z: p.z + rnd(-8, 8) }], (q) => { q.gone = true; }); ev.done = true; if (c) c.evt = null; return; }
  if (ev.phase === 'seeking' || ev.phase === 'pulling') {
    ev.x = c.pos.x; ev.z = c.pos.z;
    // (only on a street, where there's a door to take it to)
    if (ev.phase === 'seeking' && c.ai && c.ai.prev && c.ai.next) { const e = HX.roads.edgeOf(c.ai.prev, c.ai.next); ev.pull.lat = e && e.kind === 'street' ? Math.max(3.9, (e.half || 7) - V.phys(c).S.hw - 1.0) : undefined; if (e && e.kind === 'street') seek(ev, c); }
    if (ev.phT > 60) { c.evt = null; ev.cars = []; ev.done = true; note('delivery: never found a place'); }
    return;
  }
  if (ev.phase === 'unload') {
    if (!ev.courier) {
      c.hazard = true; ev.x = c.pos.x; ev.z = c.pos.z;
      const f = fwdOf(c.h), r = rightOf(c.h), hl = hlOf(c), half = 7;
      const back = { x: c.pos.x - f.x * (hl + 0.7) + r.x * 0.5, z: c.pos.z - f.z * (hl + 0.7) + r.z * 0.5 };
      const kerb = { x: back.x + r.x * 3.2, z: back.z + r.z * 3.2 }, door = { x: c.pos.x + r.x * (half - 1.5) + f.x * rnd(-2, 4), z: c.pos.z + r.z * (half - 1.5) + f.z * rnd(-2, 4) };
      const p = addPerson(ev, c.v.vtype === 'truck' ? 'baker' : 'courier', back.x, back.z, c.h + Math.PI); p.carry = 1; ev.courier = p;
      walk(p, [kerb, door], (q) => { q.anim = 'stand'; q.yaw = c.h - Math.PI / 2; q.waitT = rnd(2.5, 4.5); q.atDoor = true; });
      ev.back = back; ev.kerb = kerb;
    }
    const p = ev.courier;
    if (p.atDoor) { p.waitT -= dt; if (p.waitT <= 0) { p.atDoor = false; p.carry = 0; walk(p, [ev.kerb, ev.back], (q) => { q.gone = true; phase(ev, 'off'); }); } }
    if (ev.phT > 70) phase(ev, 'off');
    return;
  }
  if (ev.phase === 'off') { if (ev.phT > 1.2) { c.hazard = false; TRF().release(c, null); c.evt = null; ev.cars = []; ev.done = true; note('delivery: done, pulls out'); } }
}

// ---- the police pull someone over
function startStop(o){
  const r = o.at ? roadAt(o.at.x, o.at.z) : pickRoad({ r0: 150, r1: 260, kinds: ['street', 'country', 'highway'], minLen: 44, padA: 0, padB: 0 });
  if (!r || r.F.len < 44) return null;
  const F = r.F, lane = r.e.lane || 3.5, sP = Math.max(r.sMin - 6, 6), sC = sP + 20;
  if (sC > F.len - 4) return null;
  const q1 = at(F, sC, lane), q2 = at(F, sP, lane);
  if (!o.force && (seen(q1.x, q1.z) || seen(q2.x, q2.z))) return null;
  if (HX.cars.some((c) => dist(c.pos.x, c.pos.z, q1.x, q1.z) < 12 || dist(c.pos.x, c.pos.z, q2.x, q2.z) < 12)) return null;
  const ev = newEvent('stop', q1.x, q1.z);
  const c = own(ev, HX.makeCar('traffic:' + pickA(['sedan', 'hatch', 'sports', 'pickup']), q1.x, q1.z, F.h)); c.ai = cruiseAI(F.a, F.b); c.__temper = 'calm'; TRF().driver(c);
  const p = own(ev, HX.makeCar('police', q2.x, q2.z, F.h)); setModelKind(p, 'police'); p.ai = cruiseAI(F.a, F.b); p.__temper = 'confident'; TRF().driver(p); p.lights = true;
  const sp = Math.min(r.e.speed || 11, 10); for (const k of [c, p]) { const P = V.phys(k); k.speed = sp; P.vx = -Math.sin(F.h) * sp; P.vz = -Math.cos(F.h) * sp; P.sp = sp; }
  // both the same way (the police follow it) until there's room at the kerb to pull it over
  const goal = nearGoal(c); if (goal) { TRF().setGoal(c, goal); TRF().setGoal(p, { node: goal.node, kind: 'follow' }); }
  ev.car = c; ev.pol = p; ev.F = F;
  ev.pull = { min: 24, room: 2, kind: 'stopped', cb: () => phase(ev, 'stopped') };
  ev.onPull = (cc) => { const G0 = cc.ai.goal, gap = hlOf(cc) + hlOf(p) + 3.5; const back = { x: cc.pos.x, z: cc.pos.z }; const ux = (G0.b.x - G0.a.x) / Math.hypot(G0.b.x - G0.a.x, G0.b.z - G0.a.z), uz = (G0.b.z - G0.a.z) / Math.hypot(G0.b.x - G0.a.x, G0.b.z - G0.a.z);
    const sx = G0.a.x + ux * (G0.s - gap) - uz * G0.lat, sz = G0.a.z + uz * (G0.s - gap) + ux * G0.lat; void back;
    TRF().sendTo(p, sx, sz, { face: Math.atan2(-ux, -uz), lat: G0.lat, kind: 'stopping', cb: () => { ev.polIn = true; } }); p.siren = true; ev.whoop = HX.time; };
  phase(ev, 'seeking');
  note('stop: police #' + p.id + ' following #' + c.id);
  return ev;
}
function tickStop(ev, dt){
  const c = ev.car, p = ev.pol;
  if (!alive(p) || playerIn(p)) { if (alive(c) && !c.leaving) leave(c); for (const q of ev.people) if (!q.gone) walk(q, [{ x: q.x + rnd(-8, 8), z: q.z + rnd(-8, 8) }], (z) => { z.gone = true; }); phase(ev, 'gone'); return; }
  if (!alive(c) || playerIn(c)) { if (!p.leaving) { const cop = ev.cop; if (cop && !cop.gone) walk(cop, [{ x: p.pos.x, z: p.pos.z }], (z) => { z.gone = true; leave(p); }); else leave(p); } phase(ev, 'gone'); return; }
  if (ev.phase === 'seeking') { ev.x = c.pos.x; ev.z = c.pos.z; seek(ev, c); if (ev.phT > 70) { leave(c); leave(p); phase(ev, 'gone'); } return; }
  if (ev.phase === 'pulling') {
    // a whoop of the siren to get them to stop
    if (ev.whoop && HX.time - ev.whoop > 0.9) { p.siren = false; ev.whoop = 0; }
    if (ev.phT > 60) { leave(c); leave(p); phase(ev, 'gone'); }
    return;
  }
  if (ev.phase === 'stopped') {
    ev.x = c.pos.x; ev.z = c.pos.z;
    if (!ev.scene) addScene(ev, c.pos.x, c.pos.z, 14, 7);
    if (!ev.polIn && ev.phT < 20) return;
    if (!ev.cop) {
      const r = rightOf(p.h), f = fwdOf(c.h), rc = rightOf(c.h);
      const cop = addPerson(ev, 'cop', p.pos.x + r.x * 1.6, p.pos.z + r.z * 1.6, p.h); ev.cop = cop;
      // up the kerb side to the passenger window (out of the traffic)
      walk(cop, [{ x: c.pos.x + rc.x * 2.1 - f.x * (hlOf(c) - 0.4), z: c.pos.z + rc.z * 2.1 - f.z * (hlOf(c) - 0.4) }, { x: c.pos.x + rc.x * 1.7 - f.x * 0.5, z: c.pos.z + rc.z * 1.7 - f.z * 0.5 }], (z) => { z.idle = 'talk'; z.anim = 'talk'; z.yaw = c.h + Math.PI / 2; ev.talkT = rnd(9, 14); });
    }
    if (ev.talkT !== undefined) { ev.talkT -= dt; if (ev.talkT <= 0) { ev.talkT = undefined; const cop = ev.cop, rp = rightOf(p.h); walk(cop, [{ x: p.pos.x + rp.x * 1.6, z: p.pos.z + rp.z * 1.6 }], (z) => { z.gone = true; phase(ev, 'off'); }); dropScene(ev); leave(c); note('stop: let off with a warning'); } }
    return;
  }
  if (ev.phase === 'off') { if (ev.phT > 3 && !p.leaving) { leave(p); note('stop: police drive off'); } }
}

// ---- an emergency run: through the area with the siren on
function startEmergency(o){
  const ev = newEvent('emergency', 0, 0);
  const ps = HX.G.players; if (!ps.length) return null;
  const q = ps[0].car ? ps[0].car.pos : ps[0].pos;
  const model = Math.random() < 0.6 ? 'traffic:ambulance:0' : 'police';
  const c = spawnOnRoad(ev, model, q.x, q.z, 170, 260, 'emergency', !!o.force);
  if (!c) return null;
  c.siren = true;
  // to the far side of the players: it passes by them
  const dx = q.x - c.pos.x, dz = q.z - c.pos.z, d = Math.hypot(dx, dz) || 1;
  const opts = HX.roads.nodes.filter((n) => { const nd = dist(n.x, n.z, q.x, q.z); return nd > 140 && nd < 340 && ((n.x - q.x) * dx + (n.z - q.z) * dz) / (nd * d) > 0.3 && n.links && n.links.length; });
  if (!opts.length) { HX.removeCar(c); return null; }
  TRF().setGoal(c, { node: pickA(opts), kind: 'call' });
  if (!c.ai.route) { HX.removeCar(c); return null; }
  ev.car = c; ev.x = c.pos.x; ev.z = c.pos.z; phase(ev, 'run');
  note('emergency: #' + c.id + ' (' + model + ') on a call');
  return ev;
}
function tickEmergency(ev, dt){
  const c = ev.car; if (!alive(c)) { ev.done = true; return; }
  ev.x = c.pos.x; ev.z = c.pos.z;
  // there: the siren off, off somewhere else
  if (ev.phase === 'run' && (!c.ai || !c.ai.goal || ev.phT > 120)) { c.siren = false; phase(ev, 'back'); if (c.ai) TRF().setGoal(c, awayGoal(c)); c.leaving = HX.time; }
}

const STARTS = { breakdown: startBreakdown, roadworks: startWorks, crash: startCrash, delivery: startDelivery, stop: startStop, emergency: startEmergency };
const TICKS = { breakdown: tickBreakdown, roadworks: tickWorks, crash: tickCrash, delivery: tickDelivery, stop: tickStop, emergency: tickEmergency };
function start(kind, o){
  o = o || {};
  if (!STARTS[kind] || !HX.G.host || !TRF() || !V) return null;
  let ev = null;
  try { ev = STARTS[kind](o); } catch (e) { if (EV.errs++ < 5) console.error('HeistEvents.' + kind, e); ev = null; }
  if (!ev) { EV.stats.failed[kind] = (EV.stats.failed[kind] || 0) + 1; return null; }
  ev.force = !!o.force; EV.list.push(ev);
  EV.stats.started[kind] = (EV.stats.started[kind] || 0) + 1;
  return ev;
}
// how likely each is at this hour
function weights(h){
  const night = h >= 21.5 || h < 5.5, day = h >= 8 && h < 18, rush = (h >= 7 && h < 9.5) || (h >= 16.5 && h < 19);
  return { breakdown: 1, roadworks: day ? 1.2 : night ? 0.45 : 0.8, crash: rush ? 1.1 : night ? 0.9 : 0.6, delivery: day ? 1.4 : 0.15, stop: night ? 1.1 : 0.5, emergency: 0.6 };
}
function schedule(dt){
  EV.t -= dt; if (EV.t > 0) return;
  EV.t = rnd(6, 10);
  const G = HX.G; if (G.phase !== 'play' || G.step === 'intro' || !G.players.length) return;
  const low = HX.quality === 'low', max = low ? 2 : 3;
  const live = EV.list.filter((e) => !e.done && e.kind !== 'emergency');
  if (live.length >= max || Math.random() > 0.45) return;
  const h = TRF().hour(), W = weights(h);
  for (const e of live) if (e.kind !== 'roadworks') W[e.kind] = 0; else W.roadworks *= 0.4;
  if (EV.list.some((e) => e.kind === 'emergency' && !e.done)) W.emergency = 0;
  let t = 0; for (const k in W) t += W[k]; if (t <= 0) return;
  let r = Math.random() * t; for (const k in W) { r -= W[k]; if (r <= 0) { if (!start(k, {})) EV.t = rnd(1.5, 3); return; } }
}
// finished, or everyone's gone far away: tidy up out of sight
function cleanup(ev){
  const far = playersD(ev.x, ev.z), out = !seen(ev.x, ev.z);
  // the cars it still owns: gone once they've left (far away, nobody looking)
  for (const c of ev.cars.slice()) {
    if (HX.cars.indexOf(c) < 0) { ev.cars.splice(ev.cars.indexOf(c), 1); continue; }
    if (playerIn(c)) { c.evt = null; c.lights = false; ev.cars.splice(ev.cars.indexOf(c), 1); continue; }
    const d = playersD(c.pos.x, c.pos.z);
    const leaving = c.leaving && HX.time - c.leaving > 4;
    if ((leaving && d > 200 && !seen(c.pos.x, c.pos.z)) || (d > 340 && !seen(c.pos.x, c.pos.z) && (ev.done || leaving || far > 340))) {
      if (c.carried) { /* goes with its truck */ }
      for (const k of HX.cars.slice()) if (k.carried === c) HX.removeCar(k);
      if (!c.carried) HX.removeCar(c);
      ev.cars.splice(ev.cars.indexOf(c), 1);
    }
  }
  const quiet = ev.people.every((p) => p.gone);
  // (roadworks: packed up once their time's over, or everyone's gone far away, when nobody's looking)
  if (ev.kind === 'roadworks') { if ((ev.done || ev.t > ev.life || far > 380) && out && far > 140) { endWorks(ev); for (const c of ev.cars.slice()) if (!playerIn(c)) HX.removeCar(c); ev.cars.length = 0; for (const p of ev.people) p.gone = true; ev.done = true; ev.dead = true; } return; }
  if (ev.phase === 'gone' || ev.phase === 'away' && !ev.cars.some((c) => c.carried) || ev.kind === 'crash' && ev.phase === 'clearing' && ev.phT > 35) ev.done = ev.done || quiet;
  if (!ev.done && far > 420 && out) { for (const p of ev.people) p.gone = true; ev.done = true; }
  if (!ev.done && !ev.cars.length && quiet && ev.t > 5) ev.done = true;
  if (ev.done) {
    dropScene(ev);
    for (const p of ev.people) if (!p.gone && (!seen(p.x, p.z) || far > 120)) p.gone = true;
    if (ev.people.every((p) => p.gone) && !ev.cars.length) ev.dead = true;
    else if (ev.cars.length && ev.cars.every((c) => !c.carried && (c.leaving || !c.ai)) && far > 340 && out) { for (const c of ev.cars) { if (!playerIn(c)) HX.removeCar(c); } ev.cars.length = 0; }
  }
}
function wipe(){
  for (const ev of EV.list) { if (ev.works) endWorks(ev); dropScene(ev); for (const c of ev.cars) { c.evt = null; c.carried = null; } }
  EV.list.length = 0;
  for (const [, L] of EV.looks) dropLook(L); EV.looks.clear();
  for (const [, P] of EV.people) HX.scene.remove(P.g); EV.people.clear();
  if (TRF()) { TRF().works.length = 0; TRF().scenes.length = 0; }
  EV.remote = null;
}

// ---------------------------------------------------------------- drawing (every screen)
function draw(list, dt){
  // looks: one per event with a spec
  const keep = new Set();
  for (const ev of list) {
    if (!ev.spec) continue; keep.add(ev.id);
    let L = EV.looks.get(ev.id); if (!L) { L = buildLook(ev.spec); EV.looks.set(ev.id, L); }
    lookTick(L, ev, dt);
  }
  for (const [id, L] of EV.looks) if (!keep.has(id)) { dropLook(L); EV.looks.delete(id); }
  // people
  const pk = new Set();
  for (const ev of list) for (const p of ev.people) {
    if (p.gone) continue; pk.add(p.id);
    let P = EV.people.get(p.id); if (!P) { P = makePerson(p.role, p.seed || p.id * 7); EV.people.set(p.id, P); }
    posePerson(P, p, dt);
  }
  for (const [id, P] of EV.people) if (!pk.has(id)) { HX.scene.remove(P.g); EV.people.delete(id); }
}

// ---------------------------------------------------------------- Acorn Transit's stops
// A pole with the green disc on the pavement every so often along the town's streets (the same on every screen:
// picked from the road layout), so the buses (js/traffic.js busTrip) have somewhere to stop. One merged mesh.
const frac = (v) => v - Math.floor(v);
function busStops(){
  const T_ = TRF(); if (!T_ || !HX.roads || !HX.roads.edges) return;
  const list = T_.busStops; list.length = 0;
  // one in four or so of the town's runs of street between crossings (picked by where they are: the same everywhere)
  const done = new Set();
  for (const e of HX.roads.edges) {
    if (e.kind !== 'street' || done.has(e)) continue;
    const nodes = chainOf(e), W = stretch(nodes, true);
    for (const k of W.idx.keys()) done.add(k);
    if (W.total < 50) continue;
    const n0 = nodes[0], r = frac(Math.sin(n0.x * 12.9898 + n0.z * 78.233 + Math.round(W.total) * 0.37) * 43758.5453);
    if (r > 0.28) continue;
    const WW = r < 0.14 ? W : stretch(nodes.slice().reverse(), true);
    // on a piece of it long enough to pull in on
    let best = -1; for (let i = 0; i + 1 < WW.nodes.length; i++) { const L = WW.cum[i + 1] - WW.cum[i]; if (L >= 14 && (best < 0 || Math.abs(WW.cum[i] + L / 2 - WW.total * 0.58) < Math.abs(WW.cum[best] + (WW.cum[best + 1] - WW.cum[best]) / 2 - WW.total * 0.58))) best = i; }
    if (best < 0) continue;
    const a = WW.nodes[best], b = WW.nodes[best + 1], seg = HX.roads.edgeOf(a, b); if (!seg) continue;
    const L = WW.cum[best + 1] - WW.cum[best], s = Math.min(L - 3, Math.max(8, L * 0.6)), S = WW.cum[best] + s, half = seg.half || 7;
    if ((a.links.length >= 3 && s < half + 10) || (b.links.length >= 3 && L - s < half + 6)) continue;
    const q = along(WW, S, 0), pole = along(WW, S + 2.5, half + 1.2), kerb = along(WW, S, half - 1.3);
    if (avoid().some((x) => dist(x.x, x.z, kerb.x, kerb.z) < 30)) continue;
    list.push({ x: pole.x, z: pole.z, rx: kerb.x, rz: kerb.z, h: q.h, a, b, s, e: seg });
  }
  // the poles
  const G = geos(), parts = [], M4 = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), P = new T.Vector3(), S = new T.Vector3();
  const put = (geo, hex, x, y, z, sx, sy, sz, ry, rx) => { E.set(rx || 0, ry || 0, 0); Q.setFromEuler(E); M4.compose(P.set(x, y, z), Q, S.set(sx, sy, sz)); const g = geo.clone().toNonIndexed(); g.applyMatrix4(M4); parts.push([g, hex]); };
  for (const b of list) {
    const fx = -Math.sin(b.h), fz = -Math.cos(b.h);
    put(G.cyl, 0x3a3f46, b.x, 1.4, b.z, 0.05, 2.8, 0.05);
    // the disc faces along the road (both ways), the timetable under it
    put(G.cyl, 0xf4f4ec, b.x, 2.75, b.z, 0.34, 0.04, 0.34, b.h, Math.PI / 2);
    put(G.cyl, 0x2f8f5a, b.x + fx * 0.025, 2.75, b.z + fz * 0.025, 0.29, 0.04, 0.29, b.h, Math.PI / 2);
    put(G.cyl, 0x2f8f5a, b.x - fx * 0.025, 2.75, b.z - fz * 0.025, 0.29, 0.04, 0.29, b.h, Math.PI / 2);
    put(G.box, 0xf6c21c, b.x, 2.75, b.z, 0.32, 0.07, 0.09, b.h);
    put(G.box, 0xfbf3e4, b.x, 1.5, b.z, 0.3, 0.42, 0.06, b.h);
  }
  if (!parts.length) return;
  let n = 0; for (const [g] of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3); let o = 0;
  for (const [g, hex] of parts) { const c = new T.Color(hex).convertSRGBToLinear(), k = g.attributes.position.count; pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); for (let i = 0; i < k; i++) { col[(o + i) * 3] = c.r; col[(o + i) * 3 + 1] = c.g; col[(o + i) * 3 + 2] = c.b; } o += k; g.dispose(); }
  const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('normal', new T.BufferAttribute(nor, 3)); geo.setAttribute('color', new T.BufferAttribute(col, 3)); geo.computeBoundingSphere();
  if (EV.poles) HX.scene.remove(EV.poles);
  EV.poles = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true }));
  EV.poles.name = 'event-busstops'; EV.poles.matrixAutoUpdate = false; EV.poles.updateMatrix();
  HX.scene.add(EV.poles);
}

// ---------------------------------------------------------------- the module
window.HeistEvents = {
  init(hx){
    HX = hx; T = hx.THREE;
    HX.EVENTS = {
      start: (kind, o) => { const ev = start(kind, o); return ev ? ev.id : null; },
      get list(){ return EV.list.map((e) => ({ id: e.id, kind: e.kind, phase: e.phase, t: Math.round(e.t), x: Math.round(e.x), z: Math.round(e.z), cars: e.cars.map((c) => c.id), people: e.people.filter((p) => !p.gone).length, green: e.green, done: !!e.done })); },
      get raw(){ return EV.list; }, stats: EV.stats, log: EV.log, KINDS,
      get auto(){ return EV.auto; }, set auto(v){ EV.auto = !!v; },
      end: (id) => { const ev = EV.list.find((e) => e.id === id); if (ev) { if (ev.works) endWorks(ev); dropScene(ev); for (const c of ev.cars) { if (c.carried) HX.removeCar(c); c.evt = null; } for (const p of ev.people) p.gone = true; ev.cars.length = 0; ev.done = true; ev.dead = true; } },
      wipe,
      debug: { chainOf, stretch, along, project, frameOf, at }
    };
    HX.on('menu', wipe); HX.on('start', wipe);
  },
  ready(){ V = HX.VEH; if (!V || !V.phys) console.warn('HeistEvents: the vehicle module is missing'); try { busStops(); } catch (e) { console.error('HeistEvents bus stops', e); } },
  frame(hx, dt){
    if (!V || !HX.G) return;
    const G = HX.G;
    if (G.phase !== 'play') { if (EV.list.length || EV.looks.size) wipe(); return; }
    if (!G.host) { draw(EV.remote || [], dt); carryTick(); return; }
    if (!TRF()) return;
    try {
      if (EV.auto) schedule(dt);
      for (const ev of EV.list) {
        ev.t += dt; ev.phT += dt;
        if (!ev.done) { try { TICKS[ev.kind](ev, dt); } catch (e) { if (EV.errs++ < 5) console.error('HeistEvents.' + ev.kind, e); ev.done = true; } }
        for (const p of ev.people) personTick(p, dt);
        cleanup(ev);
      }
      for (let i = EV.list.length - 1; i >= 0; i--) if (EV.list[i].dead) { const ev = EV.list[i]; if (ev.works) endWorks(ev); EV.list.splice(i, 1); EV.stats.ended++; }
      carryTick();
      draw(EV.list, dt);
    } catch (e) { if (EV.errs++ < 5) console.error('HeistEvents.frame', e); }
  },
  minimap(hx, x, toPx, p, R){
    const list = HX.G && HX.G.host ? EV.list : (EV.remote || []);
    for (const ev of list) {
      if (ev.done && ev.kind !== 'roadworks') continue;
      if (ev.kind === 'emergency' || ev.kind === 'delivery') continue;
      const [px, py] = toPx(ev.x, ev.z);
      x.save(); x.translate(px, py);
      x.fillStyle = ev.kind === 'roadworks' ? '#ff8a1a' : ev.kind === 'crash' ? '#e8342a' : ev.kind === 'stop' ? '#3a6aff' : '#f6c21c';
      x.strokeStyle = 'rgba(0,0,0,.6)'; x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(0, -6); x.lineTo(5.5, 4); x.lineTo(-5.5, 4); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = '#1b1c20'; x.fillRect(-0.8, -2.6, 1.6, 3.6); x.fillRect(-0.8, 2.2, 1.6, 1.2);
      x.restore();
    }
  },
  // guests: the events' looks, the people, the lights' colours; flags on cars the snapshot doesn't carry
  netWrite(hx, x){
    if (!HX.G || !HX.G.host) return;
    const evs = EV.list.filter((e) => e.spec || e.people.some((p) => !p.gone));
    if (evs.length) x.ev = evs.map((e) => [e.id, e.kind, e.spec || 0, e.green || 0, e.amber || 0, Math.round(e.x), Math.round(e.z), e.people.filter((p) => !p.gone).map((p) => [p.id, ROLE_LIST.indexOf(p.role), Math.round(p.x * 20) / 20, Math.round(p.z * 20) / 20, Math.round(p.yaw * 50) / 50, p.anim, p.carry ? 1 : 0, p.seed])]);
    const fl = [];
    for (const c of HX.cars) { const b = (c.hazard ? 1 : 0) | (c.lights ? 2 : 0) | (c.blink === -1 ? 4 : c.blink === 1 ? 8 : 0); if (b || c.carried) fl.push([c.id, b, c.carried ? c.carried.id : 0, c.carried ? Math.round(c.pos.y * 100) / 100 : 0]); }
    if (fl.length) x.cf = fl;
  },
  netRead(hx, x){
    if (!HX.G || HX.G.host) return;
    const list = [];
    if (Array.isArray(x.ev)) for (const r of x.ev) {
      const [id, kind, spec, green, amber, ex, ez, ppl] = r;
      list.push({ id, kind, spec: spec || null, green: green || null, amber: amber || null, x: ex, z: ez, people: (ppl || []).map((q) => {
        const old = (EV.remote || []).find((e) => e.id === id); const prev = old && old.people.find((pp) => pp.id === q[0]);
        const p = prev || { id: q[0], phase: Math.random() * 6 };
        p.role = ROLE_LIST[q[1]] || 'driver'; p.x = q[2]; p.z = q[3]; p.yaw = q[4]; p.anim = q[5]; p.carry = q[6]; p.seed = q[7]; return p; }) });
    }
    EV.remote = list;
    const seenIds = new Set();
    if (Array.isArray(x.cf)) for (const [id, b, carrier, y] of x.cf) {
      const c = HX.cars.find((q) => q.id === id); if (!c) continue; seenIds.add(id);
      c.hazard = !!(b & 1); c.lights = !!(b & 2); c.blink = b & 4 ? -1 : b & 8 ? 1 : 0;
      c.carried = carrier ? HX.cars.find((q) => q.id === carrier) || null : null; c.pos.y = y || 0;
    }
    for (const c of HX.cars) if (!seenIds.has(c.id)) { c.hazard = false; c.lights = false; c.blink = 0; if (c.carried) { c.carried = null; c.pos.y = 0; } }
  }
};
})();
