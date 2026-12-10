/* Squirrel Heist: planes and helicopters (js/aircraft.js) - window.HeistAir = { init, ready, frame }
 *
 * Acorn Airport (js/world.js lays it out: HX.world.airport): a runway, the apron, the terminal, two hangars and the
 * tower, drawn with the town's kit; a plane or two and a couple of helicopters on their stands whenever someone's near.
 * Get in like any car (they're HX.cars with c.air): the core seats you, follows you with the camera (v.camDist / v.camY,
 * at the aircraft's height), and js/vehicles.js hands their physics to HX.AIR.fly (no car collisions in the air).
 *   plane:      W / S (RT / LT) throttle up / down, A / D (stick) bank and turn, Space (stick up) climb, Shift or Q
 *               (stick down) dive; it needs ~26 m/s to lift off and stalls below 22 in the air.
 *   helicopter: W / S forward / back, A / D turn, Space climb, Shift or Q descend; controller: left stick to fly,
 *               RT / LT up and down.
 * Hit a building, a hill or the ground too hard and it's wrecked (the crew is thrown out, hurt). Get out while
 * hovering and you drop. Host-run like every vehicle: online, the other page sees it from the snapshots (at its height
 * through netWrite).  Optional and fault-tolerant.
 */
(function () {
'use strict';
let HX = null, T = null, AP = null;
const A = { meshes: [], spawnT: 0, built: false, errs: 0, mats: null };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const wrap = (a) => { const TAU = Math.PI * 2; a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };

// ---------------------------------------------------------------- models (chunky, rounded-ish, a few materials)
function mats(){
  if (A.mats) return A.mats;
  const std = (hex, o) => new T.MeshStandardMaterial(Object.assign({ color: new T.Color(hex).convertSRGBToLinear(), roughness: 0.45, metalness: 0.08, flatShading: true }, o || {}));
  A.mats = { cream: std(0xf4efe2), red: std(0xd8402a), blue: std(0x2a6ab0), white: std(0xf8f8f4), dark: std(0x24272d), metal: std(0xb8bcc4, { metalness: 0.5, roughness: 0.3 }),
    glass: new T.MeshStandardMaterial({ color: new T.Color(0x9ad0f0).convertSRGBToLinear(), roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.45, depthWrite: false }),
    yellow: std(0xf6c21c), prop: std(0x2a2c30) };
  return A.mats;
}
function box(g, m, x, y, z, sx, sy, sz, rx, ry, rz){ const o = new T.Mesh(new T.BoxGeometry(sx, sy, sz), m); o.position.set(x, y, z); o.rotation.set(rx || 0, ry || 0, rz || 0); o.castShadow = true; o.receiveShadow = true; g.add(o); return o; }
function cyl(g, m, x, y, z, r0, r1, h, seg, rx, ry, rz){ const o = new T.Mesh(new T.CylinderGeometry(r0, r1, h, seg || 10), m); o.position.set(x, y, z); o.rotation.set(rx || 0, ry || 0, rz || 0); o.castShadow = true; g.add(o); return o; }
function wheelPivot(g, x, y, z, r){ const p = new T.Group(); p.position.set(x, y, z); const w = new T.Mesh(new T.CylinderGeometry(r, r, 0.22, 10), mats().dark); w.rotation.z = Math.PI / 2; p.add(w); g.add(p); return p; }
function buildPlane(){
  const M = mats(), group = new T.Group(), body = new T.Group(); group.add(body);
  // fuselage: a box nose to tail, tapering; a cream body with a red cheat line
  box(body, M.cream, 0, 1.55, -0.6, 1.5, 1.5, 4.6);
  box(body, M.cream, 0, 1.65, 2.6, 1.1, 1.1, 2.2);
  box(body, M.cream, 0, 1.8, 4.4, 0.6, 0.7, 1.8);
  box(body, M.red, 0, 1.3, -0.6, 1.54, 0.22, 4.62); box(body, M.red, 0, 1.45, 2.6, 1.14, 0.18, 2.24);
  box(body, M.cream, 0, 1.45, -3.2, 1.3, 1.2, 0.8);                      // the nose
  cyl(body, M.red, 0, 1.45, -3.7, 0.36, 0.5, 0.4, 10, Math.PI / 2);       // the spinner's base
  // the cockpit glass, the high wing on struts, the tail
  box(body, M.glass, 0, 2.35, -1.2, 1.4, 0.75, 1.9);
  box(body, M.cream, 0, 2.85, -0.9, 11.5, 0.18, 1.7);
  box(body, M.red, -5.4, 2.85, -0.9, 0.9, 0.2, 1.72); box(body, M.red, 5.4, 2.85, -0.9, 0.9, 0.2, 1.72);
  for (const s of [-1, 1]) box(body, M.metal, s * 1.6, 2.05, -0.9, 0.08, 1.6, 0.08, 0, 0, s * 0.62);
  box(body, M.cream, 0, 2.1, 5.0, 3.6, 0.14, 0.9);
  box(body, M.red, 0, 2.8, 5.1, 0.14, 1.5, 1.0);
  // the gear and the propeller
  const wheels = [wheelPivot(body, -0.9, 0.42, -1.2, 0.4), wheelPivot(body, 0.9, 0.42, -1.2, 0.4), wheelPivot(body, 0, 0.32, 4.6, 0.26), wheelPivot(body, 0, 0.32, 4.6, 0.26)];
  for (const s of [-1, 1]) box(body, M.metal, s * 0.75, 0.9, -1.2, 0.08, 1.0, 0.08, 0, 0, -s * 0.3);
  const prop = new T.Group(); prop.position.set(0, 1.45, -3.95); body.add(prop);
  box(prop, M.prop, 0, 0, 0, 2.6, 0.22, 0.06); box(prop, M.prop, 0, 0, 0, 0.22, 2.6, 0.06);
  cyl(prop, M.red, 0, 0, -0.1, 0.12, 0.26, 0.35, 8, Math.PI / 2);
  return { group, body, wheels, prop, kind: 'plane', seats: [new T.Vector3(0, 1.25, -1.3), new T.Vector3(0, 1.25, 0.2)], camDist: 15, camY: 3.4, reach: 5, hp: 420, dims: { hl: 4.5, hw: 1.2 } };
}
function buildHeli(){
  const M = mats(), group = new T.Group(), body = new T.Group(); group.add(body);
  // the cabin: a rounded blue pod with a big bubble window, a white stripe; the boom and fins
  const pod = new T.Mesh(new T.SphereGeometry(1.45, 10, 8), M.blue); pod.scale.set(1.05, 0.9, 1.45); pod.position.set(0, 1.75, 0); pod.castShadow = true; body.add(pod);
  const bub = new T.Mesh(new T.SphereGeometry(1.2, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.glass); bub.rotation.x = -Math.PI / 2; bub.scale.set(1.0, 1.0, 0.9); bub.position.set(0, 1.85, -0.9); body.add(bub);
  box(body, M.white, 0, 1.45, 0.2, 2.18, 0.2, 2.8);
  box(body, M.blue, 0, 2.0, 3.3, 0.42, 0.42, 3.6);
  box(body, M.white, 0, 2.7, 5.0, 0.12, 1.3, 0.8); box(body, M.blue, 0, 2.05, 4.9, 1.4, 0.1, 0.5);
  // skids, the mast, the rotors
  for (const s of [-1, 1]) { box(body, M.metal, s * 1.05, 0.12, 0, 0.12, 0.12, 3.6); for (const z of [-0.9, 0.9]) box(body, M.metal, s * 0.95, 0.5, z, 0.08, 0.8, 0.08, 0, 0, s * 0.25); }
  cyl(body, M.metal, 0, 3.2, 0.1, 0.12, 0.16, 0.7, 8);
  const rotor = new T.Group(); rotor.position.set(0, 3.55, 0.1); body.add(rotor);
  for (let k = 0; k < 4; k++) box(rotor, M.prop, 0, 0, 0, 0.32, 0.06, 9.8, 0, k * Math.PI / 4 * 2 / 2 + k * Math.PI / 4, 0);
  cyl(rotor, M.yellow, 0, 0.05, 0, 0.3, 0.3, 0.2, 10);
  const trotor = new T.Group(); trotor.position.set(0.28, 2.75, 5.1); body.add(trotor);
  box(trotor, M.prop, 0, 0, 0, 0.06, 1.5, 0.18); box(trotor, M.prop, 0, 0, 0, 0.06, 0.18, 1.5);
  const wheels = [0, 1, 2, 3].map(() => wheelPivot(body, 0, -10, 0, 0.01));
  return { group, body, wheels, rotor, trotor, kind: 'heli', seats: [new T.Vector3(-0.42, 1.2, -0.45), new T.Vector3(0.42, 1.2, -0.45)], camDist: 13, camY: 3.2, reach: 4.6, hp: 360, dims: { hl: 2.6, hw: 1.2 } };
}
function buildAir(kind){
  const which = String(kind).split(':')[1];
  const m = which === 'heli' ? buildHeli() : buildPlane();
  const noop = () => {};
  return { group: m.group, body: m.body, wheels: m.wheels, model: 'air:' + m.kind, vtype: m.kind, bike: false, air: m.kind, dims: m.dims, seats: m.seats,
    exitW: 2.2, reach: m.reach, hp: m.hp, camDist: m.camDist, camY: m.camY, prop: m.prop, rotor: m.rotor, trotor: m.trotor,
    update: (c, dt) => airVisual(c, dt), dent: noop, detach: noop, smash: noop, wheelOff: noop, parts: {}, red: null, blue: null };
}

// ---------------------------------------------------------------- flight
function pilotOf(c){ const i = c.seats && c.seats[0]; return i !== null && i !== undefined ? HX.G.players[i] : null; }
function fl(c){ return c.fl || (c.fl = { v: 0, vy: 0, vx: 0, vz: 0, pitch: 0, roll: 0, T: 0, rotor: 0, ground: true, crashT: 0 }); }
function fly(c, thrIn, steerIn, handIn, dt){
  if (c.remote) return;
  const F = fl(c), p = pilotOf(c), I = p && !p.down ? p.in : null, pad = !!(p && p.lastPad);
  if (c.wreck) { F.vy -= 9.8 * dt; c.pos.y = Math.max(0, c.pos.y + F.vy * dt); if (c.pos.y <= 0) { F.vy = 0; F.v = damp(F.v, 0, 2, dt); } c.speed = F.v; return; }
  const heli = c.v.air === 'heli';
  // someone got out up in the air: they drop from there (the core puts them on the ground)
  if (F.pilot !== undefined && F.pilot !== null && !p && c.pos.y > 2) { const q = HX.G.players[F.pilot]; if (q && !q.car) { q.pos.y = c.pos.y - 0.5; if (q.prev) q.prev.y = q.pos.y; } }
  F.pilot = p ? p.idx : null;
  const thr = I ? clamp(I.thr || 0, -1, 1) : 0, steer = I ? clamp(I.steer || 0, -1, 1) : 0;
  // climb / dive: Space vs Shift / Q on keys; on a controller the stick's up-down (plane) or the triggers (helicopter)
  const climb = I ? (pad ? (heli ? thr : clamp(I.my || 0, -1, 1)) : (I.hand ? 1 : 0) - (I.sprint ? 1 : 0)) : 0;
  const fwd = I ? (pad && heli ? clamp(I.my || 0, -1, 1) : thr) : 0;
  const prevX = c.pos.x, prevY = c.pos.y, prevZ = c.pos.z;
  if (heli) {
    F.rotor = damp(F.rotor, I ? 1 : 0, I ? 0.8 : 0.35, dt);
    const lift = F.rotor > 0.75;
    // vertical: aim for a climb rate; without lift it falls
    const vyT = lift ? climb * 9 : -12 * (1 - F.rotor);
    F.vy = damp(F.vy, vyT, lift ? 1.8 : 0.9, dt) - (lift ? 0 : 4 * dt);
    // horizontal: lean forward / back to fly, turn on the spot
    const air = c.pos.y > 0.4;
    c.h = wrap(c.h - steer * (air ? 1.3 : 0.9) * dt * F.rotor);
    const spT = air ? fwd * 34 : 0, fx = -Math.sin(c.h), fz = -Math.cos(c.h);
    const vf = F.vx * fx + F.vz * fz;
    const vfn = damp(vf, spT, 0.9, dt), side = F.vx * Math.cos(c.h) - F.vz * Math.sin(c.h), siden = damp(side, 0, 1.5, dt);
    F.vx = fx * vfn + Math.cos(c.h) * siden; F.vz = fz * vfn - Math.sin(c.h) * siden;
    c.pos.x += F.vx * dt; c.pos.z += F.vz * dt; c.pos.y += F.vy * dt;
    F.pitch = damp(F.pitch, -fwd * 0.28 * (air ? 1 : 0), 3, dt); F.roll = damp(F.roll, steer * 0.18 * (air ? 1 : 0), 3, dt);
    F.v = Math.hypot(F.vx, F.vz); c.speed = vfn;
  } else {
    // throttle up and down; on the ground S brakes; nobody at the controls: the engine winds down
    F.T = clamp(F.T + (thr > 0.1 ? 0.45 : thr < -0.1 ? -0.6 : I ? 0 : -0.3) * dt, 0, 1);
    const air = !F.ground;
    const stall = 22, rot = 26;
    if (!air) {
      // rolling on the runway: thrust, rolling friction, brakes when you throttle down hard, steering like a car
      F.v += (F.T * 10 - 0.6 - (thr < -0.1 ? 8 : 0)) * dt; F.v = Math.max(0, F.v);
      c.h = wrap(c.h - steer * 0.9 * clamp(F.v / 10, 0, 1) * dt);
      F.pitch = damp(F.pitch, climb > 0 && F.v > rot ? 0.2 : 0, 3, dt);
      F.roll = damp(F.roll, 0, 4, dt);
      if (F.pitch > 0.12 && F.v > rot) F.ground = false;      // rotate: off it goes
    } else {
      // flying: thrust against drag, gravity along the climb, lift needs speed
      F.v += (F.T * 9 - 0.0028 * F.v * F.v - 9.8 * Math.sin(F.pitch) * 0.55) * dt;
      F.v = Math.max(0, F.v);
      const lifting = F.v > stall;
      const pT = lifting ? climb * 0.42 : -0.35;            // a stall drops the nose
      F.pitch = damp(F.pitch, pT, lifting ? 1.6 : 0.8, dt);
      F.roll = damp(F.roll, steer * 0.8, 2.2, dt);
      c.h = wrap(c.h - steer * 0.62 * clamp(F.v / 35, 0.4, 1.1) * dt);
    }
    const fx = -Math.sin(c.h) * Math.cos(F.pitch), fy = Math.sin(F.pitch), fz = -Math.cos(c.h) * Math.cos(F.pitch);
    c.pos.x += fx * F.v * dt; c.pos.z += fz * F.v * dt;
    // (throttled back it settles gently: that's how you land; a stall sinks it)
    if (!F.ground) { c.pos.y += fy * F.v * dt - (F.v < stall ? (stall - F.v) * 0.3 * dt : 0) - (F.T < 0.35 ? (0.35 - F.T) * 7 * dt : 0); F.vy = fy * F.v; }
    else if (F.v > 0.5 && HX.rayWorld) {
      // taxiing into a hangar or the terminal: it just stops
      A.o = A.o || new T.Vector3(); A.d = A.d || new T.Vector3();
      A.o.set(prevX, 1.2, prevZ); A.d.set(fx, 0, fz).normalize();
      if (HX.rayWorld(A.o, A.d, 6) < 5) { c.pos.x = prevX; c.pos.z = prevZ; F.v = 0; F.T = Math.min(F.T, 0.2); }
    }
    c.speed = F.v;
  }
  c.steer = steer;
  // the world's edge: it wraps round (js/wrap.js); without that module, turn round
  if (!(HX.wrap && HX.wrap.on)) { const W = 1092; if (Math.abs(c.pos.x) > W || Math.abs(c.pos.z) > W) { c.pos.x = clamp(c.pos.x, -W, W); c.pos.z = clamp(c.pos.z, -W, W); c.h = wrap(c.h + Math.PI * dt * 1.5); } }
  // the ground: land softly or crash
  if (c.pos.y <= 0) {
    const sink = -(heli ? F.vy : F.v * Math.sin(F.pitch));
    // (it was in the air a step ago: at 9 m/s that step is only 0.15 m)
    if (prevY > 0.01 && sink > 9) return crash(c, 'ground');
    c.pos.y = 0; F.vy = 0;
    if (!heli) { if (!F.ground && Math.abs(F.roll) > 0.6) return crash(c, 'wingtip'); F.ground = true; F.pitch = Math.max(0, F.pitch); }
  }
  // buildings (the city's colliders) and the hills (scenery up to ~40 m)
  if (c.pos.y > 0.5 && (A.chk = (A.chk || 0) + 1) % 2 === 0) {
    const dx = c.pos.x - prevX, dy = c.pos.y - prevY, dz = c.pos.z - prevZ, L = Math.hypot(dx, dy, dz);
    if (L > 0.01 && HX.rayWorld) {
      A.o = A.o || new T.Vector3(); A.d = A.d || new T.Vector3();
      A.o.set(prevX, prevY + 1.2, prevZ); A.d.set(dx / L, dy / L, dz / L);
      // (rayWorld also stops at the ground: a hit that low is the ground, handled below)
      const t = HX.rayWorld(A.o, A.d, L * 2 + 3);
      if (t < L * 2 + 2.5 && A.o.y + A.d.y * t > 0.4) return crash(c, 'building');
    }
    const b = HX.world && HX.world.blockedAt ? HX.world.blockedAt(c.pos.x, c.pos.z) : null;
    // (the hills' blobs stand up to ~35 m, the ridge ~40, the trees ~12; the edge's mountains are further out)
    if (b && /hills|edge|ridge|pines|headland/.test(b.id) && c.pos.y < (/edge/.test(b.id) ? 60 : /ridge/.test(b.id) ? 40 : /pines/.test(b.id) ? 12 : 30)) return crash(c, 'hill');
  }
}
function crash(c, why){
  if (c.wreck) return;
  const G = HX.G;
  c.wreck = true; c.hp = 0;
  try { if (HX.burst) { const at = new T.Vector3(c.pos.x, c.pos.y + 1.5, c.pos.z); HX.burst(at, 40, [0xffd27a, 0xff6a2a, 0x3a3a3a], 10, 0.2, 1.4, -6, 1.2); } if (HX.sfx && HX.sfx.boom) HX.sfx.boom(); HX.fire('boom', { pos: c.pos.clone() }); } catch (e) {}
  // the crew is thrown out, hurt
  for (let s = 0; s < c.seats.length; s++) {
    const i = c.seats[s]; if (i === null || i === undefined) continue;
    const p = G.players[i]; if (!p) continue;
    if (HX.unseatPlayer) HX.unseatPlayer(p);
    p.pos.set(c.pos.x + (Math.random() - 0.5) * 3, Math.max(0, c.pos.y), c.pos.z + (Math.random() - 0.5) * 3);
    if (HX.hurtPlayer) HX.hurtPlayer(p, why === 'ground' && c.pos.y < 1 ? 45 : 70, c.pos);
  }
  if (c.fl) { c.fl.v *= 0.2; c.fl.ground = c.pos.y <= 0.1; }
  A.crashes = (A.crashes || 0) + 1;
}
// the look each frame: pitch and roll on the body, the propeller, the rotors
function airVisual(c, dt){
  const v = c.v, F = fl(c);
  v.body.rotation.set(F.pitch, 0, -F.roll, 'YXZ');
  if (v.prop) v.prop.rotation.z += dt * (c.wreck ? 0 : 4 + (F.T || 0) * 60);
  if (v.rotor) { v.rotor.rotation.y += dt * (c.wreck ? 0 : 2 + F.rotor * 28); v.trotor.rotation.x += dt * (c.wreck ? 0 : F.rotor * 36); }
}

// ---------------------------------------------------------------- the airport
function buildLook(){
  const K = window.HeistCity && window.HeistCity.kit; if (!K || !AP) return;
  K.begin({ rng: (() => { let s = 9090; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })(), roadHit: () => false });
  try {
    const R = AP.runway, AR = AP.apron, TX = AP.taxi;
    // the runway: asphalt, edge lines, centre dashes, threshold piano keys, the numbers' blocks; edge lights
    K.tiles(4, R.x0, R.x1, R.z - R.half, R.z + R.half, 0.03, K.TX.asphalt, 0x4a4e55, 12, { ns: 1 });
    for (const sd of [-1, 1]) K.bb(R.x0, R.x1, 0.03, 0.045, R.z + sd * (R.half - 1) - 0.3, R.z + sd * (R.half - 1) + 0.3, 0xf4f4f0, { ns: 1 });
    for (let x = R.x0 + 60; x < R.x1 - 60; x += 36) K.bb(x, x + 18, 0.03, 0.046, R.z - 0.45, R.z + 0.45, 0xf4f4f0, { ns: 1 });
    for (const [x0, dir] of [[R.x0 + 8, 1], [R.x1 - 8, -1]]) { for (let k = -5; k <= 5; k++) if (k) K.bb(Math.min(x0, x0 + dir * 26), Math.max(x0, x0 + dir * 26), 0.03, 0.047, R.z + k * 3.6 - 1, R.z + k * 3.6 + 1, 0xf4f4f0, { ns: 1 }); }
    for (let x = R.x0; x <= R.x1; x += 30) for (const sd of [-1, 1]) { K.cy(x, 0, R.z + sd * (R.half + 1), 0.15, 0.5, 0xd8d8d8, null, 6); K.halo(x, 0.6, R.z + sd * (R.half + 1), x < R.x0 + 40 || x > R.x1 - 40 ? 0x6aff6a : 0xfff4c0, 0.5); }
    // the taxiway and the apron, with its stand markings
    K.tiles(4, TX.x - 9, TX.x + 9, TX.z0, TX.z1 + 2, 0.031, K.TX.asphalt, 0x50545b, 10, { ns: 1 });
    K.bb(TX.x - 0.2, TX.x + 0.2, 0.031, 0.048, TX.z0, TX.z1, 0xf6c21c, { ns: 1 });
    K.tiles(4, AR.x0, AR.x1, AR.z0, AR.z1, 0.032, K.TX.concrete, 0xb4b0a6, 10, { ns: 1 });
    for (const s of AP.stands) { if (s.kind === 'heli') { for (let k = 0; k < 24; k++) { const a0 = k / 24 * Math.PI * 2, a1 = (k + 1) / 24 * Math.PI * 2; K.quad4([s.x + Math.cos(a0) * 6, 0.05, s.z + Math.sin(a0) * 6], [s.x + Math.cos(a1) * 6, 0.05, s.z + Math.sin(a1) * 6], [s.x + Math.cos(a1) * 6.5, 0.05, s.z + Math.sin(a1) * 6.5], [s.x + Math.cos(a0) * 6.5, 0.05, s.z + Math.sin(a0) * 6.5], 0xf6c21c, { ns: 1 }, [0, 1, 0]); } K.bb(s.x - 2, s.x - 1.3, 0.05, 0.06, s.z - 2.6, s.z + 2.6, 0xf4f4f0, { ns: 1 }); K.bb(s.x + 1.3, s.x + 2, 0.05, 0.06, s.z - 2.6, s.z + 2.6, 0xf4f4f0, { ns: 1 }); K.bb(s.x - 1.3, s.x + 1.3, 0.05, 0.06, s.z - 0.35, s.z + 0.35, 0xf4f4f0, { ns: 1 }); }
      else K.bb(s.x - 0.2, s.x + 0.2, 0.05, 0.06, s.z - 12, s.z + 10, 0xf6c21c, { ns: 1 }); }
    // the terminal: glass front, a roof, the name
    const Tm = AP.terminal;
    K.bb(Tm.x0, Tm.x1, 0, 9, Tm.z0, Tm.z1, 0xe8e2d4, { uv: K.TX.stucco });
    K.bb(Tm.x0 + 2, Tm.x1 - 2, 1, 7.5, Tm.z1, Tm.z1 + 0.06, 0x6aa8c8, { glow: 0xfff0c0, gi: 0.5, th: 0.4 });
    for (let x = Tm.x0 + 2; x < Tm.x1 - 1; x += 6) K.bb(x - 0.15, x + 0.15, 0, 9, Tm.z1, Tm.z1 + 0.3, 0xd8d4c8);
    K.bb(Tm.x0 - 1, Tm.x1 + 1, 9, 9.6, Tm.z0 - 1, Tm.z1 + 3, 0xf4f1ea);
    K.col(Tm.x0, Tm.x1, Tm.z0, Tm.z1, 9);
    // the hangars: barrel roofs, big doors
    for (const [hx, hz] of AP.hangars) {
      K.bb(hx - 18, hx + 18, 0, 8, hz, hz + 34, 0x9aa6b0, { uv: K.TX.corr });
      K.shp(K.T.cyl16, hx, 8, hz + 17, 18, 34, 7, 0x8a96a0, { uv: K.TX.corr }, 0, Math.PI / 2, 0);     // a low barrel roof
      K.qd(hx, 4, hz + 34.05, 30, 8, 0, 0xc8ccd2, { uv: K.TX.rollup });
      K.col(hx - 18, hx + 18, hz, hz + 34, 8);
    }
    // the tower: a shaft, a glass cab, a beacon
    const tw = AP.tower;
    K.cy(tw.x, 0, tw.z, 3, 22, 0xe8e2d4, null, 10);
    K.cy(tw.x, 22, tw.z, 5, 4, 0x6aa8c8, { glow: 0xfff0c0, gi: 0.6, th: 0.3 }, 10);
    K.cy(tw.x, 26, tw.z, 5.6, 0.6, 0x2a2c30, null, 10);
    K.halo(tw.x, 27.4, tw.z, 0xff4030, 1.2);
    K.col(tw.x - 3, tw.x + 3, tw.z - 3, tw.z + 3, 22);
    // a windsock
    K.cy(AR.x1 + 20, 0, AR.z1 + 10, 0.08, 7, 0xd8d8d8, null, 6);
    K.shp(K.T.cone, AR.x1 + 21.5, 6.6, AR.z1 + 10, 0.5, 3, 0.5, 0xe86a2a, { wa: 0.05 }, 0, 0, Math.PI / 2);
  } catch (e) { console.error('HeistAir: look', e); }
  const out = K.end();
  for (const e of out.meshes) { HX.scene.add(e.mesh); A.meshes.push(e); }
  A.light = out.light;
}
// aircraft on their stands when someone's near and none is sitting there
function stockTick(dt){
  const G = HX.G; if (!G.host || G.phase !== 'play' || !AP) return;
  A.spawnT -= dt; if (A.spawnT > 0) return; A.spawnT = 1.5;
  let d = Infinity; for (const p of G.players) { const q = p.car ? p.car.pos : p.pos; d = Math.min(d, Math.hypot(q.x + 250, q.z - 780)); }
  if (d > 420) return;
  for (const s of AP.stands) {
    if (HX.cars.some((c) => c.air && Math.hypot(c.pos.x - s.x, c.pos.z - s.z) < 9)) continue;
    if (HX.cars.some((c) => !c.air && Math.hypot(c.pos.x - s.x, c.pos.z - s.z) < 6)) continue;
    // not more than 8 aircraft in the world
    if (HX.cars.filter((c) => c.air).length >= 8) return;
    const c = HX.makeCar('air:' + s.kind, s.x, s.z, s.h);
    c.air = s.kind; c.kind = 'air';
  }
}

window.HeistAir = {
  init(hx){
    HX = hx; T = hx.THREE;
    try {
      // our models through the cars module (the core builds every vehicle through it)
      const HC = window.HeistCars;
      if (HC && typeof HC.build === 'function') { const orig = HC.build; HC.build = (kind, h) => String(kind).startsWith('air:') ? buildAir(kind) : orig.call(HC, kind, h); }
      HX.AIR = { fly, crash, get stats(){ return { crashes: A.crashes || 0, aircraft: HX.cars.filter((c) => c.air).length }; } };
    } catch (e) { console.error('HeistAir.init', e); }
  },
  ready(hx){
    try {
      AP = HX.world && HX.world.airport; if (!AP) return;
      buildLook();
      const VEH = HX.VEH, orig = VEH.populate;
      VEH.populate = (dt) => { orig(dt); try { stockTick(dt); } catch (e) { if (A.errs++ < 5) console.error('HeistAir.stock', e); } };
    } catch (e) { console.error('HeistAir.ready', e); }
  },
  frame(hx, dt){
    try {
      const K = window.HeistCity && window.HeistCity.kit;
      if (K && A.meshes.length) { const vp = K.viewers(), D = K.viewDist() + 200; for (const e of A.meshes) { const bs = e.mesh.geometry.boundingSphere; e.mesh.visible = vp.some((p) => { const dx = p.x - bs.center.x, dz = p.z - bs.center.z, r = D + bs.radius; return dx * dx + dz * dz < r * r; }); } }
      if (A.light) A.light.on = K ? K.viewers().some((p) => p.z > 500 && p.x > -800 && p.x < 300) : true;
      // the c.air flag survives being made from a snapshot on the other page
      for (const c of HX.cars) if (!c.air && c.v && c.v.air) { c.air = c.v.air; }
    } catch (e) { if (A.errs++ < 5) console.error('HeistAir.frame', e); }
  },
  // online: the height and attitude of every aircraft (the snapshot has x, z and heading)
  netWrite(hx, x){ const a = HX.cars.filter((c) => c.air && c.fl); if (a.length) x.air = a.map((c) => [c.id, Math.round(c.pos.y * 10) / 10, Math.round(c.fl.pitch * 100) / 100, Math.round(c.fl.roll * 100) / 100, Math.round((c.fl.T || c.fl.rotor || 0) * 100) / 100]); },
  netRead(hx, x){ if (!Array.isArray(x.air)) return; for (const [id, y, p, r, k] of x.air) { const c = HX.cars.find((q) => q.id === id); if (!c || !c.remote && HX.G.host) continue; c.pos.y = +y || 0; const F = fl(c); F.pitch = +p || 0; F.roll = +r || 0; F.T = F.rotor = +k || 0; } }
};
})();
