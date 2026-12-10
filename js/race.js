/* Squirrel Heist: Acorn Speedway (js/race.js) - window.HeistRace = { init, ready, frame, netWrite, netRead }
 *
 * The road course on the Harbourside yards (js/world.js lays it out: HX.world.track, HX.world.pit):
 * - the look: grandstands, pit garages and a pit wall, the start/finish gantry, a chequered line and the grid, red and
 *   white kerbs on the corners, tyre walls on the outside of the fast ones, floodlights (built with the town's kit);
 * - race cars parked in the pit boxes (js/vehicles.js parks them; steal one) and AI racers lapping whenever someone's near;
 * - a race: stop any car on the grid (behind the line) for a moment: the racers line up, 3-2-1-GO, three laps, positions,
 *   lap times, a finish. Without a race, crossing the line in any car times your lap (best lap kept).
 * The host runs the racers and the race; the other page shows the race panel from the snapshot.
 * Optional and fault-tolerant: without this file the track is still a road you can drive round.
 */
(function () {
'use strict';
let HX = null, THREE = null, TR = null, PIT = null;
const R = { pts: null, cum: null, len: 0, vmax: null, n: 0, built: false, meshes: [], racers: [], spawnT: 0,
  st: 'idle', cd: 0, t: 0, laps: 3, entrants: [], result: null, doneT: 0, gridT: 0, lap: { on: false, t: 0, best: 0, last: 0, prog: 0, s: -1 },
  hud: null, big: null, guest: null, errs: 0 };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = (a) => { const T = Math.PI * 2; a = (a + Math.PI) % T; if (a < 0) a += T; return a - Math.PI; };
const fmtT = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
const N_AI = 5;

// ---------------------------------------------------------------- the track as a polyline (from the world's road)
function prepTrack(){
  const rd = TR.road; if (!rd) return false;
  R.pts = rd.pts.map((p) => ({ x: p[0], z: p[1] }));
  if (Math.hypot(R.pts[0].x - R.pts[R.pts.length - 1].x, R.pts[0].z - R.pts[R.pts.length - 1].z) < 0.5) R.pts.pop();
  R.n = R.pts.length; R.cum = [0];
  for (let i = 1; i <= R.n; i++) { const a = R.pts[i - 1], b = R.pts[i % R.n]; R.cum.push(R.cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z)); }
  R.len = R.cum[R.n];
  // the speed each point can be taken at (a car's grip round its curve), then braking room before each corner
  const v = new Array(R.n);
  for (let i = 0; i < R.n; i++) {
    const a = R.pts[(i - 3 + R.n) % R.n], b = R.pts[i], c = R.pts[(i + 3) % R.n];
    const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ac = Math.hypot(c.x - a.x, c.z - a.z);
    const area2 = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    const k = area2 > 1e-6 ? 2 * area2 / (ab * bc * ac) : 0;     // curvature (1 / radius)
    v[i] = Math.min(58, k > 1e-5 ? Math.sqrt(1.75 * 9.8 / k) : 58);
  }
  for (let pass = 0; pass < 3; pass++) for (let i = R.n - 1; i >= 0; i--) { const j = (i + 1) % R.n, ds = R.cum[i + 1] - R.cum[i]; v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * 12 * ds)); }
  R.vmax = v;
  // where the start line is along the track
  R.s0 = project(TR.start.x, TR.start.z, -1).s;
  return true;
}
// the nearest point of the track to (x, z): { i, s, d, side }; near: search round a previous index
function project(x, z, near){
  let bi = 0, bd = Infinity, from = 0, to = R.n;
  if (near >= 0) { from = near - 40; to = near + 40; }
  for (let k = from; k < to; k++) {
    const i = ((k % R.n) + R.n) % R.n, a = R.pts[i], b = R.pts[(i + 1) % R.n];
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / L2, 0, 1);
    const px = a.x + dx * t, pz = a.z + dz * t, d = Math.hypot(x - px, z - pz);
    if (d < bd) { bd = d; bi = i + t; }
  }
  const i = Math.floor(bi), t = bi - i, s = R.cum[i] + (R.cum[i + 1] - R.cum[i]) * t;
  return { i, s, d: bd };
}
function pointAt(s){
  s = ((s % R.len) + R.len) % R.len;
  let lo = 0, hi = R.n; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (R.cum[m] <= s) lo = m; else hi = m; }
  const a = R.pts[lo], b = R.pts[(lo + 1) % R.n], seg = R.cum[lo + 1] - R.cum[lo] || 1, t = (s - R.cum[lo]) / seg;
  const dx = (b.x - a.x) / seg, dz = (b.z - a.z) / seg;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx, dz, i: lo };
}
const yawAlong = (dx, dz) => Math.atan2(-dx, -dz);

// ---------------------------------------------------------------- the look
function buildLook(){
  const K = window.HeistCity && window.HeistCity.kit; if (!K) return;
  K.begin({ rng: (() => { let s = 777; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })(), roadHit: () => false });
  try {
    const half = TR.half;
    // white edge lines all round, red / white kerbs where it bends
    for (let i = 0; i < R.n; i++) {
      const a = R.pts[i], b = R.pts[(i + 1) % R.n], seg = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / seg, nz = (b.x - a.x) / seg;
      for (const sd of [-1, 1]) {
        const o = sd * (half - 0.35), w = 0.18;
        K.quad4([a.x + nx * (o - w), 0.05, a.z + nz * (o - w)], [a.x + nx * (o + w), 0.05, a.z + nz * (o + w)], [b.x + nx * (o + w), 0.05, b.z + nz * (o + w)], [b.x + nx * (o - w), 0.05, b.z + nz * (o - w)], 0xf4f4f0, { ns: 1 }, [0, 1, 0]);
        if (R.vmax[i] < 42) {
          const o0 = sd * half, o1 = sd * (half + 1.3), col = (i & 1) ? 0xd8342a : 0xf4f4f0;
          K.quad4([a.x + nx * o0, 0.07, a.z + nz * o0], [a.x + nx * o1, 0.07, a.z + nz * o1], [b.x + nx * o1, 0.07, b.z + nz * o1], [b.x + nx * o0, 0.07, b.z + nz * o0], col, { ns: 1 }, [0, 1, 0]);
        }
      }
      // tyre walls on the outside of the tight corners (a few metres beyond the kerb), with their collider
      if (R.vmax[i] < 30 && i % 3 === 0) {
        const pa = R.pts[(i - 2 + R.n) % R.n], pc = R.pts[(i + 2) % R.n];
        const cross = (b.x - pa.x) * (pc.z - b.z) - (b.z - pa.z) * (pc.x - b.x), out = cross > 0 ? 1 : -1;
        const x = a.x + nx * out * (half + 9), z = a.z + nz * out * (half + 9);
        if (HX.world && HX.world.roadGap && HX.world.roadGap(x, z, 5) < 2) continue;
        for (let k = -1; k <= 1; k++) { const tx = x + (b.x - a.x) / seg * k * 1.2, tz = z + (b.z - a.z) / seg * k * 1.2; K.cy(tx, 0, tz, 0.55, 0.42, 0x1b1c20, null, 10); K.cy(tx, 0.42, tz, 0.55, 0.42, (i + k) & 1 ? 0xd8342a : 0xf4f4f0, null, 10); K.cy(tx, 0.84, tz, 0.55, 0.42, 0x1b1c20, null, 10); }
        K.col(x - 1.8, x + 1.8, z - 1.8, z + 1.8, 1.3);
      }
    }
    // the chequered start line and the grid boxes behind it (travel is +x on the main straight)
    const sx = TR.start.x, sz = TR.start.z;
    for (let k = -8; k < 8; k++) for (let r = 0; r < 2; r++) K.bb(sx - 0.6 + r * 0.6, sx + r * 0.6, 0.06, 0.075, sz + k * (half / 8), sz + (k + 1) * (half / 8), (k + r) & 1 ? 0x1b1c20 : 0xf4f4f0, { ns: 1 });
    for (let row = 0; row < 3; row++) for (const sd of [-1, 1]) {
      const gx = sx - 10 - row * 9 - (sd > 0 ? 4.5 : 0), gz = sz + sd * 3.6;
      K.bb(gx - 0.1, gx + 0.1, 0.06, 0.08, gz - 1.6, gz + 1.6, 0xf4f4f0, { ns: 1 }); K.bb(gx - 0.1, gx + 4.6, 0.06, 0.08, gz - 1.7, gz - 1.5, 0xf4f4f0, { ns: 1 }); K.bb(gx - 0.1, gx + 4.6, 0.06, 0.08, gz + 1.5, gz + 1.7, 0xf4f4f0, { ns: 1 });
    }
    // the gantry over the line, its sign and lights
    for (const sd of [-1, 1]) { const z = sz + sd * (half + 1.2); K.bb(sx - 0.35, sx + 0.35, 0, 7.6, z - 0.35, z + 0.35, 0x2a2c30); K.col(sx - 0.35, sx + 0.35, z - 0.35, z + 0.35, 4); }
    K.bb(sx - 0.5, sx + 0.5, 6.4, 7.8, sz - half - 1.6, sz + half + 1.6, 0x1b1c20);
    if (K.CS.finish) { K.pushF(sx - 0.52, 0, sz, -Math.PI / 2); K.qd(0, 7.1, 0, 12, 1.2, 0, 0xffffff, { uv: K.CS.finish, glow: 0xffffff, gi: 0.4, th: 0.4 }); K.popF(); K.pushF(sx + 0.52, 0, sz, Math.PI / 2); K.qd(0, 7.1, 0, 12, 1.2, 0, 0xffffff, { uv: K.CS.speedway, glow: 0xffffff, gi: 0.4, th: 0.4 }); K.popF(); }
    for (let k = -3; k <= 3; k++) K.bb(sx - 0.56, sx - 0.5, 6.0, 6.3, sz + k * 1.4 - 0.4, sz + k * 1.4 + 0.4, 0xff3a2a, { glow: 0xff2010, gi: 1.2, th: 0.05 });
    // the grandstands north of the straight (z 46..64), stepped seats in team colours, a roof
    for (let x = 632; x < 770; x += 34) {
      const x0 = x, x1 = x + 30;
      for (let r = 0; r < 6; r++) {
        const z0 = 64 - r * 2.6, y = 0.6 + r * 0.9;
        K.bb(x0, x1, 0, y, z0 - 2.6, z0, 0xb8b2a6, { uv: K.TX.concrete });
        for (let k = 0; k < 10; k++) K.bb(x0 + 0.6 + k * 2.9, x0 + 2.8 + k * 2.9, y, y + 0.35, z0 - 1.1, z0 - 0.4, [0xd8342a, 0x2a6ad8, 0xf6c21c, 0x8fd13a][(k + r + (x >> 3)) & 3]);
      }
      K.bb(x0, x1, 9.4, 9.8, 46, 66, 0xf4f1ea);
      for (const px of [x0 + 0.4, x1 - 0.4]) for (const pz of [46.4, 65.6]) K.bb(px - 0.2, px + 0.2, 0, 9.4, pz - 0.2, pz + 0.2, 0x8a8a8a);
      K.col(x0, x1, 46, 66, 3);
    }
    if (K.CS.speedway) { K.bb(698, 702, 9.8, 12.6, 63.8, 64.4, 0x1b1c20); K.pushF(700, 0, 64.45, 0); K.qd(0, 11.2, 0, 13, 2.6, 0, 0xffffff, { uv: K.CS.speedway, glow: 0xfff0d0, gi: 0.5, th: 0.4 }); K.popF(); }
    // the pit wall (a gap at each end), the pit lane, the garages and their numbers
    K.bb(PIT.x0 - 8, PIT.x1 + 8, 0, 1.05, TR.start.z + half + 2.4, TR.start.z + half + 3.0, 0xc8c2b6, { uv: K.TX.concrete });
    K.col(PIT.x0 - 8, PIT.x1 + 8, TR.start.z + half + 2.4, TR.start.z + half + 3.0, 1.1);
    for (let k = 0; k < 40; k++) { const x = PIT.x0 - 8 + k * ((PIT.x1 - PIT.x0 + 16) / 40); K.bb(x, x + 1.6, 1.05, 1.1, TR.start.z + half + 2.4, TR.start.z + half + 3.0, k & 1 ? 0xd8342a : 0xf4f4f0); }
    K.tiles(4, PIT.x0 - 14, PIT.x1 + 14, TR.start.z + half + 3.0, PIT.garageZ - 4, 0.03, K.TX.asphalt, 0x4a4e55, 8, { ns: 1 });
    for (let x = PIT.x0; x < PIT.x1; x += 12) {
      K.bb(x, x + 11.6, 0, 5, PIT.garageZ - 4, PIT.garageZ + 8, 0xf4f1ea, { uv: K.TX.stucco });
      K.qd(x + 5.8, 2.1, PIT.garageZ - 4.02, 9, 4.2, 2, 0xd8dade, { uv: K.TX.rollup });
      K.bb(x, x + 11.6, 4.6, 5.2, PIT.garageZ - 4.4, PIT.garageZ - 4, 0xd8342a);
      K.bb(x + 5.5, x + 6.1, 0.03, 0.06, PIT.z - 3, PIT.z + 3, 0xf6c21c, { ns: 1 });
    }
    K.col(PIT.x0, PIT.x1, PIT.garageZ - 4, PIT.garageZ + 8, 5);
    if (K.CS.pits) { K.pushF((PIT.x0 + PIT.x1) / 2, 0, PIT.garageZ - 4.5, Math.PI); K.qd(0, 6.2, 0, 8, 1.6, 0, 0xffffff, { uv: K.CS.pits }); K.popF(); }
    // floodlights round the infield
    for (const [x, z] of [[700, 180], [760, 300], [650, 420], [740, 430], [630, 250]]) {
      K.cy(x, 0, z, 0.35, 22, 0x8a8a8a, null, 8);
      K.bb(x - 2.2, x + 2.2, 21.5, 23.5, z - 0.4, z + 0.4, 0x2a2c30);
      for (let k = -1; k <= 1; k++) K.bb(x + k * 1.4 - 0.55, x + k * 1.4 + 0.55, 21.7, 23.3, z - 0.45, z - 0.4, 0xfff6dc, { glow: 0xfff0c0, gi: 1.6, th: 0.15 });
      K.halo(x, 22.5, z, 0xfff0c0, 2.4);
      K.col(x - 0.4, x + 0.4, z - 0.4, z + 0.4, 3);
    }
  } catch (e) { console.error('HeistRace: look', e); }
  const out = K.end();
  for (const e of out.meshes) { HX.scene.add(e.mesh); R.meshes.push(e); }
  R.light = out.light;
  R.built = true;
}

// ---------------------------------------------------------------- AI racers (the host drives them in the fixed tick)
function spawnRacers(){
  const taken = new Set(R.racers.map((c) => c.raceNum));
  for (let k = 0; R.racers.length < N_AI && k < 8; k++) {
    if (taken.has(k)) continue;
    // spread round the lap, out of the way of the line
    const s = R.s0 + R.len * (0.15 + R.racers.length / N_AI * 0.8), p = pointAt(s);
    if (HX.cars.some((o) => Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 12)) continue;
    const c = HX.makeCar('race:racer:' + k, p.x, p.z, yawAlong(p.dx, p.dz));
    c.raceNum = k; c.ai = { mode: 'race', racer: true, idx: p.i, lane: (Math.random() - 0.5) * 3, skill: 0.9 + Math.random() * 0.08, stuckT: 0, back: 0 };
    R.racers.push(c);
  }
}
function despawnRacers(){ for (const c of R.racers) if (HX.cars.indexOf(c) >= 0 && !(c.seats && c.seats.some((q) => q !== null && q !== undefined))) HX.removeCar(c); R.racers.length = 0; }
function driveRacer(c, dt){
  const ai = c.ai, VEH = HX.VEH;
  if (c.wreck || ai.driverDead) { VEH.drive(c, 0, 0, !ai.driverDead, dt); return; }
  if (R.st === 'countdown' && R.entrants.includes(c)) { VEH.drive(c, 0, 0, true, dt); return; }
  const pr = project(c.pos.x, c.pos.z, ai.idx); ai.idx = pr.i;
  const spd = Math.abs(c.speed);
  // stuck (spun into a wall, nosed into something): back out, then go
  if (ai.back > 0) { ai.back -= dt; VEH.drive(c, -0.8, ai.backSteer, false, dt); return; }
  if (spd < 1.2) { ai.stuckT += dt; if (ai.stuckT > 1.6) { ai.stuckT = 0; ai.back = 1.2; ai.backSteer = Math.random() < 0.5 ? 1 : -1; } } else ai.stuckT = 0;
  // the line: a point ahead along the track, a lane offset (and round the car in front)
  const ds = R.len / R.n, ahead = 8 + spd * 0.5, look = pointAt(pr.s + ahead);
  let lane = ai.lane;
  for (const o of HX.cars) {
    if (o === c) continue;
    const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z, along = dx * -Math.sin(c.h) + dz * -Math.cos(c.h), side = dx * Math.cos(c.h) - dz * Math.sin(c.h);
    if (along > 2 && along < 14 + spd * 0.4 && Math.abs(side) < 3) { lane = side > 0 ? -4 : 4; break; }
  }
  const tx = look.x - look.dz * lane, tz = look.z + look.dx * lane;
  const want = Math.atan2(-(tx - c.pos.x), -(tz - c.pos.z)), e = wrap(want - c.h);
  const steer = clamp(-2.3 * e, -1, 1);
  // the speed for here and just ahead, by this driver's skill (and gentle on a green start)
  const iA = (pr.i + Math.round(ahead / ds)) % R.n, vt = Math.min(R.vmax[pr.i], R.vmax[iA]) * ai.skill * (R.st === 'racing' && R.entrants.includes(c) ? 1 : 0.9);
  const diff = vt - spd;
  const thr = pr.d > TR.half + 6 ? clamp(diff / 4, -1, 0.6) : diff > 0 ? clamp(diff / 3, 0.25, 1) : clamp(diff / 5, -1, 0);
  VEH.drive(c, thr, steer, false, dt);
}
function racersTick(dt){
  const G = HX.G; if (!G.host || G.phase !== 'play' || !R.pts) return;
  // only while someone's near the speedway
  const C = { x: 720, z: 300 };
  let d = Infinity; for (const p of G.players) { const q = p.car ? p.car.pos : p.pos; d = Math.min(d, Math.hypot(q.x - C.x, q.z - C.z)); }
  R.racers = R.racers.filter((c) => HX.cars.indexOf(c) >= 0 && c.ai && c.ai.mode === 'race' && !(c.seats && c.seats.some((q) => q !== null && q !== undefined)));
  if (d < 480) { R.spawnT -= dt; if (R.spawnT <= 0) { R.spawnT = 2; spawnRacers(); } }
  else if (d > 750 && R.racers.length && R.st === 'idle') despawnRacers();
  for (const c of R.racers) { try { driveRacer(c, dt); } catch (e) { if (R.errs++ < 5) console.warn('racer', e); } }
  raceTick(dt);
}

// ---------------------------------------------------------------- the race
function me(){ const G = HX.G; return G.players.find((p) => !p.remote && !p.bot) || G.players[0]; }
function onGrid(c){ return c && c.pos.x > TR.start.x - 45 && c.pos.x < TR.start.x - 2 && Math.abs(c.pos.z - TR.start.z) < TR.half && Math.abs(c.speed) < 2; }
function startRace(car){
  const G = HX.G;
  R.st = 'countdown'; R.cd = 3.4; R.t = 0; R.result = null;
  spawnRacers();
  R.entrants = R.racers.slice(0, N_AI).concat([car]);
  // the grid: two by two behind the line, the player at the back
  R.entrants.forEach((c, k) => {
    const row = Math.floor(k / 2), sd = k % 2 ? 1 : -1, x = TR.start.x - 8 - row * 9 - (sd > 0 ? 4.5 : 0), z = TR.start.z + sd * 3.6;
    c.pos.set(x, 0, z); c.h = -Math.PI / 2; c.speed = 0; c.ph = null; c.raceProg = 0; c.raceS = project(x, z, -1).s; c.raceIdx = -1; c.raceFin = 0; c.raceLapT = 0; c.raceBest = 0; c.raceLap0 = 0;
    if (c.ai && c.ai.racer) c.ai.idx = project(x, z, -1).i;
  });
  R.gridT = 0;
  for (const p of G.players) if (!p.remote && !p.bot && HX.toastFor) HX.toastFor(p, 'Race!', '3 laps of Acorn Speedway');
}
function progressTick(c, dt){
  const pr = project(c.pos.x, c.pos.z, c.raceIdx); c.raceIdx = pr.i;
  let ds = pr.s - c.raceS; if (ds > R.len / 2) ds -= R.len; if (ds < -R.len / 2) ds += R.len;
  c.raceS = pr.s;
  if (pr.d < TR.half + 14 && Math.abs(ds) < 60) c.raceProg += ds;     // off the track (a short cut) doesn't count
  c.raceLapT += dt;
  // a lap done (from the start line): its time, the best one
  const lapsDone = Math.floor((c.raceProg + ((c.raceS0 === undefined ? 0 : 0))) / R.len);
  if (lapsDone > (c.raceLap0 || 0)) { c.raceLap0 = lapsDone; if (!c.raceBest || c.raceLapT < c.raceBest) c.raceBest = c.raceLapT; c.raceLastLap = c.raceLapT; c.raceLapT = 0; }
}
function raceTick(dt){
  const G = HX.G, p = me(); if (!p) return;
  const car = p.car;
  if (R.st === 'idle') {
    // the grid: stop a car there for a moment to start a race
    if (car && onGrid(car)) { R.gridT += dt; if (R.gridT > 1.4) startRace(car); } else R.gridT = 0;
    lapTimer(car, dt);
    return;
  }
  if (R.st === 'countdown') {
    R.cd -= dt;
    const pc = R.entrants[R.entrants.length - 1];
    if (pc && !pc.ai) { pc.speed = 0; if (pc.ph) { pc.ph.vx = 0; pc.ph.vz = 0; pc.ph.w = 0; } }
    if (R.cd <= 0) { R.st = 'racing'; R.t = 0; if (HX.sfx && HX.sfx.wave) try { HX.tone(880, 0.25, { type: 'square', vol: 0.08 }); } catch (e) {} }
    else if (Math.ceil(R.cd) !== R.lastBeep) { R.lastBeep = Math.ceil(R.cd); try { HX.tone(440, 0.15, { type: 'square', vol: 0.07 }); } catch (e) {} }
    return;
  }
  if (R.st === 'racing') {
    R.t += dt;
    const total = R.len * R.laps;
    for (const c of R.entrants) { if (HX.cars.indexOf(c) < 0) continue; if (!c.raceFin) { progressTick(c, dt); if (c.raceProg >= total) c.raceFin = R.t; } }
    const pc = R.entrants[R.entrants.length - 1];
    // you left the car, or wandered off: the race is off
    if (!car || car !== pc) { R.offT = (R.offT || 0) + dt; if (R.offT > 4) endRace('abandoned'); return; }
    R.offT = 0;
    if (project(pc.pos.x, pc.pos.z, pc.raceIdx).d > 90) { R.awayT = (R.awayT || 0) + dt; if (R.awayT > 6) endRace('abandoned'); } else R.awayT = 0;
    if (pc.raceFin) endRace('finished');
    return;
  }
  if (R.st === 'done') { R.doneT -= dt; if (R.doneT <= 0) { R.st = 'idle'; R.entrants = []; } lapTimer(car, dt); }
}
function order(){ return R.entrants.filter((c) => HX.cars.indexOf(c) >= 0).slice().sort((a, b) => (b.raceFin ? 1e9 - b.raceFin : b.raceProg) - (a.raceFin ? 1e9 - a.raceFin : a.raceProg)); }
function endRace(why){
  const pc = R.entrants[R.entrants.length - 1], G = HX.G, p = me();
  const pos = pc ? order().indexOf(pc) + 1 : 0;
  R.result = why === 'finished' ? { pos, of: R.entrants.length, t: pc.raceFin, best: pc.raceBest || 0 } : { abandoned: true };
  R.st = 'done'; R.doneT = 8;
  const ord = ['1st', '2nd', '3rd', '4th', '5th', '6th'][pos - 1] || pos + 'th';
  if (p && HX.toastFor) HX.toastFor(p, why === 'finished' ? (pos === 1 ? 'You won! 🏆' : 'You finished ' + ord) : 'Race abandoned', why === 'finished' ? 'Time ' + fmtT(pc.raceFin) + ' · best lap ' + fmtT(pc.raceBest || pc.raceFin / R.laps) : '');
  if (why === 'finished' && pos === 1) try { HX.sfx.win(); } catch (e) {}
  R.lap = { on: false, t: 0, best: R.lap.best, last: 0, prog: 0, s: -1 };
}
// no race: crossing the line in any car times a lap
function lapTimer(car, dt){
  const L = R.lap;
  if (!car) { L.on = false; return; }
  const pr = project(car.pos.x, car.pos.z, L.idx === undefined ? -1 : L.idx); L.idx = pr.i;
  const onT = pr.d < TR.half + 10;
  if (!onT) { if (L.on) { L.offT = (L.offT || 0) + dt; if (L.offT > 3) L.on = false; } return; }
  L.offT = 0;
  if (L.s >= 0) {
    let ds = pr.s - L.s; if (ds > R.len / 2) ds -= R.len; if (ds < -R.len / 2) ds += R.len;
    // over the line, forwards
    const before = ((L.s - R.s0) % R.len + R.len) % R.len, after = ((pr.s - R.s0) % R.len + R.len) % R.len;
    if (ds > 0 && before > R.len - 80 && after < 80) {
      if (L.on && L.prog > R.len * 0.9) { L.last = L.t; if (!L.best || L.t < L.best) L.best = L.t; }
      L.on = true; L.t = 0; L.prog = 0;
    } else if (L.on) L.prog += ds;
  }
  L.s = pr.s;
  if (L.on) L.t += dt;
}

// ---------------------------------------------------------------- the panel
function buildHud(){
  const css = document.createElement('style');
  css.textContent = `#raceHud{position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:6;background:rgba(20,14,10,.78);color:#fff3dc;border-radius:12px;padding:6px 14px;font:600 15px system-ui,sans-serif;display:none;white-space:nowrap;pointer-events:none}
#raceHud b{color:#f6c21c;font-family:var(--display,system-ui)}#raceBig{position:fixed;left:50%;top:56%;transform:translate(-50%,-50%);z-index:6;font:900 96px var(--display,system-ui);color:#fff;text-shadow:0 6px 0 rgba(0,0,0,.35);display:none;pointer-events:none}`;
  document.head.appendChild(css);
  R.hud = document.createElement('div'); R.hud.id = 'raceHud'; document.body.appendChild(R.hud);
  R.big = document.createElement('div'); R.big.id = 'raceBig'; document.body.appendChild(R.big);
}
function hudTick(){
  const G = HX.G; if (!R.hud) return;
  const show = (el, on) => { el.style.display = on ? 'block' : 'none'; };
  if (G.phase !== 'play' || (HX.cine && HX.cine.hideHud)) { show(R.hud, false); show(R.big, false); return; }
  const s = G.host ? state() : R.guest;
  if (!s) { show(R.hud, false); show(R.big, false); return; }
  if (s.st === 'countdown') { show(R.big, true); R.big.textContent = s.cd > 0.05 ? String(Math.ceil(s.cd)) : 'GO!'; show(R.hud, true); R.hud.innerHTML = '<b>RACE</b> · get ready'; return; }
  if (s.st === 'racing') { show(R.big, s.t < 0.9); R.big.textContent = 'GO!'; show(R.hud, true); R.hud.innerHTML = '<b>RACE</b> · Lap ' + Math.min(s.laps, s.lap + 1) + '/' + s.laps + ' · P' + s.pos + ' of ' + s.of + ' · ' + fmtT(s.t) + (s.best ? ' · best ' + fmtT(s.best) : ''); return; }
  show(R.big, false);
  if (s.st === 'done' && s.result) { show(R.hud, true); R.hud.innerHTML = s.result.abandoned ? '<b>RACE</b> · abandoned' : '<b>FINISHED</b> · P' + s.result.pos + ' of ' + s.result.of + ' · ' + fmtT(s.result.t); return; }
  if (s.lapOn || s.lapBest) { show(R.hud, true); R.hud.innerHTML = '<b>LAP</b> ' + (s.lapOn ? fmtT(s.lapT) : '—') + (s.lapBest ? ' · best ' + fmtT(s.lapBest) : '') + (s.onGrid ? ' · stop here to start a race' : ''); return; }
  if (s.nearGrid) { show(R.hud, true); R.hud.innerHTML = '<b>ACORN SPEEDWAY</b> · stop on the grid to start a race'; return; }
  show(R.hud, false);
}
function state(){
  const G = HX.G, p = me(), pc = R.entrants[R.entrants.length - 1];
  const s = { st: R.st, cd: R.cd, t: R.t, laps: R.laps, of: R.entrants.length, result: R.result, lapOn: R.lap.on, lapT: R.lap.t, lapBest: R.lap.best };
  if (R.st === 'racing' && pc) { s.pos = order().indexOf(pc) + 1; s.lap = Math.floor(pc.raceProg / R.len); s.best = pc.raceBest || 0; }
  const car = p && p.car;
  if (car && R.st === 'idle') { const d = Math.hypot(car.pos.x - TR.start.x, car.pos.z - TR.start.z); s.nearGrid = d < 70; s.onGrid = onGrid(car); }
  return s;
}

window.HeistRace = {
  init(hx){ HX = hx; THREE = hx.THREE; },
  ready(hx){
    try {
      if (!HX.world || !HX.world.track || !HX.world.track.road) return;
      TR = HX.world.track; PIT = HX.world.pit;
      if (!prepTrack()) return;
      buildLook(); buildHud();
      // drive the racers in the fixed tick, with the traffic (host)
      const VEH = HX.VEH, orig = VEH.populate;
      VEH.populate = (dt) => { orig(dt); try { racersTick(dt); } catch (e) { if (R.errs++ < 5) console.error('HeistRace.tick', e); } };
      HX.race = { get state(){ return state(); }, get racers(){ return R.racers; }, start: (car) => startRace(car || (me() && me().car)), get track(){ return R; } };
    } catch (e) { console.error('HeistRace.ready', e); }
  },
  frame(hx, dt){
    try {
      if (!R.pts) return;
      const G = HX.G;
      if (G.phase === 'menu') { if (R.racers.length) R.racers.length = 0; R.st = 'idle'; R.entrants = []; }
      // the look's cells: hidden out in the fog
      const K = window.HeistCity && window.HeistCity.kit;
      if (K && R.meshes.length) { const vp = K.viewers(), D = K.viewDist(); for (const e of R.meshes) { const bs = e.mesh.geometry.boundingSphere; e.mesh.visible = vp.some((p) => { const dx = p.x - bs.center.x, dz = p.z - bs.center.z, r = D + bs.radius; return dx * dx + dz * dz < r * r; }); } }
      if (R.light) R.light.on = K ? K.viewers().some((p) => Math.abs(p.x - 715) < 400 && Math.abs(p.z - 300) < 450) : true;
      if (!G.host && G.phase === 'play') { /* the guest's panel comes from the snapshot */ }
      hudTick();
    } catch (e) { if (R.errs++ < 5) console.error('HeistRace.frame', e); }
  },
  netWrite(hx, x){ if (R.st !== 'idle' || R.lap.on) { const s = state(); x.race = { st: s.st, cd: Math.round(s.cd * 10) / 10, t: Math.round(s.t * 10) / 10, laps: s.laps, of: s.of, pos: s.pos, lap: s.lap, best: s.best, result: s.result }; } },
  netRead(hx, x){ R.guest = x && x.race ? x.race : null; }
};
})();
