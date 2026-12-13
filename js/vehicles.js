// Squirrel Heist: driving. window.HeistVehicles takes over HX.VEH in its init:
//  - drive(c, thr, steer, hand, dt): a rigid body in the plane (x, z, yaw) on a bicycle model: front and rear
//    axles with slip angles and a saturating tyre curve, weight transfer, drive/brake forces, handbrake slides,
//    speed-sensitive steering, per-vehicle stats (js/cars.js says which vehicle it is: v.vtype)
//  - collide(dt): oriented boxes (SAT) between vehicles and against the city's boxes, impulses at the contact
//    point with restitution and friction (hits spin cars), mass ratios; crumpling, parts flying off, smashed lamps
//  - bodyVsCars(pos, onHit): people are pushed out of vehicles and street furniture
//  - populate(dt): traffic on HX.roads around the players, parked cars and bikes on HX.parkSpots
//  - steer / follow: physics-aware AI driving for the police
// plus HX.props (breakable street furniture), water, engine / tyre / crash sounds and the bikes' riders.
(function(){
'use strict';

let HX = null, T = null;
const TAU = Math.PI * 2, G9 = 9.8;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rnd = (a, b) => a + Math.random() * (b - a);
const pickA = (a) => a[Math.floor(Math.random() * a.length)];
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const sgn = (v) => v < 0 ? -1 : 1;
let TICK = 0;
const low = () => HX && HX.quality === 'low';
const isLocalP = (p) => p && !p.remote && !p.bot;
const G = () => HX.G;
const near = (x, z, r) => { const vs = HX.views; if (!vs || !vs.length) return true; for (const v of vs) { const p = v.p && v.p.pos; if (p && Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) return true; } return false; };
const PERF = { drive: 0, collide: 0, props: 0, populate: 0, frame: 0, n: 0 };
const now = () => performance.now();

// ================================================================ vehicle stats
// m kg, hl/hw half length/width (m), a/b: centre of mass to the front/rear axle, cgH: its height, acc: full-throttle
// m/s^2 from rest, vmax/vrev m/s, brake m/s^2, mu: tyre grip (g), steer: lock (rad) at a standstill, sens: the speed
// (m/s) where the lock has halved, hb: rear grip on the handbrake, assist: yaw stability help (0..1), rest: bounce
const BASE = { m: 1300, hl: 2.25, hw: 1.0, a: 1.3, b: 1.42, cgH: 0.55, acc: 7.5, vmax: 36, vrev: 10, brake: 15, mu: 1.4, steer: 0.6, sens: 13, hb: 0.3, assist: 0.55, rest: 0.15,
  gears: 5, bike: false, eng: { idle: 34, red: 150, type: 'sawtooth', filt: 900, vol: 1 } };
const STATS = {
  sedan: {}, taxi: { vmax: 37 },
  hatch: { m: 1050, hl: 2.06, a: 1.22, b: 1.33, acc: 7.8, vmax: 34, eng: { idle: 44, red: 175 } },
  getaway: { m: 1250, hl: 2.42, acc: 9.5, vmax: 44, mu: 1.5, assist: 0.6, eng: { idle: 30, red: 140, filt: 700 } },
  police: { m: 1550, hl: 2.3, acc: 9.6, vmax: 42, mu: 1.5, brake: 17, assist: 0.7, eng: { idle: 32, red: 150, filt: 800 } },
  sports: { m: 1150, hl: 2.3, hw: 1.02, a: 1.3, b: 1.32, acc: 11.5, vmax: 52, mu: 1.62, steer: 0.56, assist: 0.6, gears: 6, eng: { idle: 48, red: 230, filt: 1500 } },
  // the Acorn Speedway race cars: light, sticky, fast (and loud)
  racer: { m: 900, hl: 2.35, hw: 1.08, a: 1.32, b: 1.34, cgH: 0.42, acc: 14.5, vmax: 64, brake: 22, mu: 2.05, steer: 0.52, sens: 17, assist: 0.72, hb: 0.32, gears: 6, eng: { idle: 60, red: 300, filt: 2400, vol: 1.15 } },
  van: { m: 2100, hl: 2.35, hw: 1.02, a: 1.4, b: 1.4, cgH: 0.9, acc: 5.8, vmax: 31, mu: 1.22, steer: 0.58, eng: { idle: 30, red: 120, filt: 700 } },
  icecream: { m: 2300, hl: 2.35, hw: 1.02, a: 1.4, b: 1.4, cgH: 1.0, acc: 4.8, vmax: 27, mu: 1.16, steer: 0.58, eng: { idle: 30, red: 115, filt: 650 } },
  ambulance: { m: 2600, hl: 2.35, hw: 1.02, a: 1.4, b: 1.4, cgH: 0.95, acc: 6.8, vmax: 37, brake: 14, mu: 1.28, steer: 0.58, assist: 0.65, eng: { idle: 30, red: 125, filt: 720 } },
  tow: { m: 5200, hl: 3.75, hw: 1.22, a: 2.0, b: 2.6, cgH: 1.1, acc: 4.6, vmax: 30, brake: 11, mu: 1.08, steer: 0.55, sens: 16, rest: 0.08, gears: 6, eng: { idle: 24, red: 95, filt: 520 } },
  // the escape run's heavier units (js/chaos.js): an armoured truck that rams, a fast black SUV, the army's jeep, a tank
  swat: { m: 5400, hl: 2.95, hw: 1.16, a: 1.75, b: 1.75, cgH: 1.0, acc: 8.2, vmax: 40, brake: 13, mu: 1.32, steer: 0.55, sens: 15, assist: 0.72, rest: 0.08, eng: { idle: 26, red: 110, filt: 600 } },
  // the highway interceptor: the fastest thing the police own in a straight line, and the worst at holding
  // a corner. Catches you on an open road, loses you in the lanes - a reason to stop driving in straight lines.
  inter: { m: 1500, hl: 2.36, hw: 1.0, a: 1.4, b: 1.42, cgH: 0.5, acc: 13.2, vmax: 52, brake: 18, mu: 1.36, assist: 0.66, eng: { idle: 34, red: 190, filt: 1100 } },
  suv: { m: 2300, hl: 2.48, hw: 1.06, a: 1.45, b: 1.5, cgH: 0.75, acc: 10.8, vmax: 46, brake: 17, mu: 1.56, assist: 0.72, eng: { idle: 30, red: 150, filt: 820 } },
  jeep: { m: 2500, hl: 2.32, hw: 1.1, a: 1.36, b: 1.36, cgH: 0.8, acc: 9.2, vmax: 41, mu: 1.48, assist: 0.7, eng: { idle: 26, red: 125, filt: 620 } },
  tank: { m: 42000, hl: 3.45, hw: 1.72, a: 1.75, b: 1.75, cgH: 1.0, acc: 3.8, vmax: 21, vrev: 6, brake: 9, mu: 2.4, steer: 0.95, sens: 40, hb: 1, assist: 0.95, rest: 0.02, gears: 3, eng: { idle: 16, red: 55, filt: 300, vol: 1.3 } },
  pickup: { m: 1900, hl: 2.32, hw: 1.02, a: 1.4, b: 1.44, cgH: 0.7, acc: 7, vmax: 35, mu: 1.32, eng: { idle: 28, red: 125, filt: 650 } },
  truck: { m: 6500, hl: 3.75, hw: 1.22, a: 2.0, b: 2.6, cgH: 1.2, acc: 4.2, vmax: 28, brake: 10, mu: 1.05, steer: 0.55, sens: 16, rest: 0.08, gears: 6, eng: { idle: 22, red: 90, filt: 480 } },
  bus: { m: 11000, hl: 5.62, hw: 1.28, a: 3.0, b: 3.3, cgH: 1.3, acc: 3.3, vmax: 24, brake: 9, mu: 1.0, steer: 0.62, sens: 18, rest: 0.06, eng: { idle: 20, red: 80, filt: 420 } },
  sportbike: { m: 250, hl: 1.12, hw: 0.42, a: 0.72, b: 0.7, cgH: 0.75, acc: 12, vmax: 54, mu: 1.55, steer: 0.5, sens: 11, hb: 0.42, assist: 0.8, rest: 0.3, bike: true, gears: 6, eng: { idle: 70, red: 330, type: 'square', filt: 2400, vol: 0.75 } },
  scooter: { m: 150, hl: 0.98, hw: 0.38, a: 0.62, b: 0.56, cgH: 0.6, acc: 6.5, vmax: 26, mu: 1.45, steer: 0.55, sens: 10, assist: 0.8, rest: 0.3, bike: true, gears: 1, eng: { idle: 90, red: 260, type: 'square', filt: 2800, vol: 0.65 } },
  chopper: { m: 340, hl: 1.3, hw: 0.45, a: 0.95, b: 0.75, cgH: 0.7, acc: 8.5, vmax: 43, mu: 1.45, steer: 0.45, sens: 12, assist: 0.8, rest: 0.25, bike: true, gears: 5, eng: { idle: 26, red: 105, type: 'sawtooth', filt: 650, vol: 1.1 } },
  pbike: { m: 300, hl: 1.12, hw: 0.45, a: 0.72, b: 0.7, cgH: 0.75, acc: 11, vmax: 50, mu: 1.55, steer: 0.5, sens: 11, assist: 0.85, rest: 0.3, bike: true, gears: 6, eng: { idle: 60, red: 280, type: 'square', filt: 2000, vol: 0.75 } }
};
const SCACHE = {};
function statsFor(c){
  const v = c.v || {}, vt = v.vtype || (c.kind === 'police' ? 'police' : c.kind === 'getaway' ? 'getaway' : 'sedan');
  const key = vt + (v.dims ? ':' + v.dims.hl + ':' + v.dims.hw : '');
  if (SCACHE[key]) return SCACHE[key];
  const S = Object.assign({}, BASE, STATS[vt] || {});
  S.eng = Object.assign({}, BASE.eng, (STATS[vt] || {}).eng || {});
  if (v.dims) { S.hl = v.dims.hl; S.hw = v.dims.hw; }
  S.vt = vt; S.L = S.a + S.b;
  S.I = S.m * ((2 * S.hl) * (2 * S.hl) + (2 * S.hw) * (2 * S.hw)) / 12;
  S.R = Math.hypot(S.hl, S.hw);
  return (SCACHE[key] = S);
}
// the physics state lives on the car: c.ph (velocity, yaw rate...). The public fields stay the truth for everyone
// else: c.pos, c.h, c.speed (signed forward m/s), c.steer.
function phys(c){
  let P = c.ph;
  if (P && P.v === c.v) return P;
  const S = statsFor(c), sp = c.speed || 0;
  P = c.ph = { v: c.v, S, vx: -Math.sin(c.h) * sp, vz: -Math.cos(c.h) * sp, w: 0, ax: 0, sp, lx: c.pos.x, lz: c.pos.z, lh: c.h, driven: -1,
    skid: 0, thr: 0, hand: false, hit: null, crashT: 0, scrapeT: 0, sink: 0, im: 1 / S.m, iI: 1 / S.I, box: { x: 0, z: 0, fx: 0, fz: 0, rx: 0, rz: 0, hl: S.hl, hw: S.hw },
    nav: null, slipT: 0, partsT: 0, lastHp: c.hp, playerT: -99 };
  return P;
}
// someone else moved or stopped the car (a reset, a teleport, getting in): believe them
function sync(c, P){
  const dx = c.pos.x - P.lx, dz = c.pos.z - P.lz;
  if (dx * dx + dz * dz > 25 || Math.abs(wrap(c.h - P.lh)) > 0.7) {
    const sp = c.speed || 0; P.vx = -Math.sin(c.h) * sp; P.vz = -Math.cos(c.h) * sp; P.w = 0;
  } else if (Math.abs((c.speed || 0) - P.sp) > 0.05) {
    const fx = -Math.sin(c.h), fz = -Math.cos(c.h), vf = P.vx * fx + P.vz * fz, d = (c.speed || 0) - vf;
    P.vx += fx * d; P.vz += fz * d;
    if (!c.speed) { P.vx = 0; P.vz = 0; P.w = 0; }
  }
}
function finish(c, P){
  c.speed = P.vx * -Math.sin(c.h) + P.vz * -Math.cos(c.h);
  P.sp = c.speed; P.lx = c.pos.x; P.lz = c.pos.z; P.lh = c.h;
  c.skid = P.skid;
}
// the tyre: lateral force (as a share of the grip) for a slip angle; peaks near 0.13 rad, then falls off a little
const pac = (a) => Math.sin(1.35 * Math.atan(9 * a));

// ================================================================ driving
function drive(c, thr, steer, hand, dt){
  if (!c || c.remote || !c.pos) return;
  if (c.carried) { c.speed = 0; c.steer = 0; if (c.ph) { c.ph.vx = c.ph.vz = c.ph.w = 0; c.ph.sp = 0; } return; }     // up on a tow truck (js/events.js moves it)
  if (c.air) { if (HX.AIR && HX.AIR.fly) HX.AIR.fly(c, thr, steer, hand, dt); return; }      // planes and helicopters fly themselves (js/aircraft.js)
  const t0 = now();
  const P = phys(c), S = P.S;
  sync(c, P);
  thr = clamp(+thr || 0, -1, 1); steer = clamp(+steer || 0, -1, 1); hand = !!hand;
  if (c.wreck || P.sink > 0) { thr = 0; steer = 0; hand = true; }
  c.thrIn = thr;
  // the wheel follows the stick: quick back to the middle, a little slower out (keys are all-or-nothing)
  const back = Math.abs(steer) < Math.abs(c.steer || 0) || steer * (c.steer || 0) < 0;
  c.steer = damp(c.steer || 0, steer, back ? 12 : 6.5, dt);
  P.driven = TICK; P.hand = hand; P.thr = thr;
  if (c.seats && c.seats[0] !== null && c.seats[0] !== undefined) P.playerT = HX.time;
  const n = 2, h = dt / n;
  for (let i = 0; i < n; i++) { integrate(c, P, S, thr, hand, h); worldHit(c, P, S, h, false); }
  finish(c, P);
  PERF.drive += now() - t0;
}
function integrate(c, P, S, thr, hand, dt){
  const sh = Math.sin(c.h), ch = Math.cos(c.h), fx = -sh, fz = -ch, rx = ch, rz = -sh;
  const vf = P.vx * fx + P.vz * fz, vr = P.vx * rx + P.vz * rz, avf = Math.abs(vf);
  let wl = -P.w;   // the yaw rate, + = turning right
  const m = S.m, L = S.L, I = S.I;
  const mu = S.mu * (c.gripMul === undefined ? 1 : c.gripMul) * (c.wreck ? 0.6 : 1);
  // in the air (off a ramp or thrown by a blast, js/chaos.js hops()): no grip and no engine; it keeps its way and
  // turns a little with the stick
  if ((c.hopY || 0) > 0.25) {
    const k = Math.exp(-0.06 * dt); P.vx *= k; P.vz *= k;
    P.w += (-(c.steer || 0) * 0.9 - P.w) * Math.min(1, dt * 2.5);
    c.h = wrap(c.h + P.w * dt); c.pos.x += P.vx * dt; c.pos.z += P.vz * dt;
    P.ax = damp(P.ax, 0, 8, dt); P.crashT = Math.max(0, P.crashT - dt); P.skid = 0;
    return;
  }
  // nitro (js/pickups.js sets c.nitroT): a much higher top speed and a big shove
  const nos = (c.nitroT || 0) > 0 && !c.wreck;
  const vmax = S.vmax * (c.maxSpdMul === undefined ? 1 : c.maxSpdMul) * (c.hp < c.maxHp * 0.25 ? 0.8 : 1) * (nos ? 1.38 : 1);
  // parked with the brake on: stay put
  if (hand && Math.abs(thr) < 0.05 && avf < 0.25 && Math.abs(vr) < 0.25 && Math.abs(wl) < 0.25) { P.vx = 0; P.vz = 0; P.w = 0; P.skid = 0; return; }
  const delta = (c.steer || 0) * S.steer / (1 + avf / S.sens);
  // weight on each axle: it shifts back under power, forward under the brakes
  const wt = clamp(P.ax * S.cgH / L, -0.35 * G9, 0.35 * G9);
  const Fzf = m * (G9 * S.b / L - wt), Fzr = m * (G9 * S.a / L + wt);
  // engine, brakes, rolling and air
  let Fdrive = 0, Fbrake = 0;
  if (thr > 0.02) { if (vf < -0.5) Fbrake += m * S.brake * thr; else { const q = Math.max(0, vf) / vmax; Fdrive = m * S.acc * thr * Math.max(0, 1 - q * q) * (nos ? 2.2 : 1); } }
  else if (thr < -0.02) { if (vf > 0.5) Fbrake += m * S.brake * -thr; else { const q = Math.max(0, -vf) / S.vrev; Fdrive = m * S.acc * 0.65 * thr * Math.max(0, 1 - q * q); } }
  else Fbrake += m * 0.9;
  if (hand) Fbrake += m * (Math.abs(thr) < 0.05 ? 8 : 3.5);
  if (c.wreck) Fbrake += m * 4;
  Fbrake += m * 0.12;
  const drag = 0.00045 * vf * avf * m;
  // grip left at the rear after the engine takes its share (power slides), and on the handbrake
  const rearUse = clamp(Math.abs(Fdrive) * 0.6 / Math.max(1, mu * Fzr), 0, 0.95);
  const gripR = mu * Fzr * Math.sqrt(1 - rearUse * rearUse) * (hand ? S.hb : 1);
  const gripF = mu * Fzf * (Fbrake > m * 10 ? 0.85 : 1);
  // slip angles at each axle
  const cd = Math.cos(delta), sd = Math.sin(delta);
  const vrF = vr + wl * S.a, vrR = vr - wl * S.b;
  const vlongF = cd * vf + sd * vrF, vlatF = -sd * vf + cd * vrF;
  const aF = Math.atan2(vlatF, Math.max(Math.abs(vlongF), 1.0)), aR = Math.atan2(vrR, Math.max(avf, 1.0));
  let FyF = -gripF * pac(aF), FyR = -gripR * pac(aR);
  // never more than it takes to stop the axle sliding sideways this step (keeps a crawl stable)
  const mF = 1 / (1 / m + S.a * S.a / I), mR = 1 / (1 / m + S.b * S.b / I);
  const capF = Math.abs(vlatF) * mF / dt * 0.85, capR = Math.abs(vrR) * mR / dt * 0.85;
  FyF = clamp(FyF, -capF, capF); FyR = clamp(FyR, -capR, capR);
  // forces in the car's frame
  let Flong = Fdrive - drag - sd * FyF;
  Flong -= sgn(vf) * Math.min(Fbrake, avf * m / dt);
  const Flat = cd * FyF + FyR;
  let tau = S.a * cd * FyF - S.b * FyR;
  // stability help: ease the yaw rate towards what the steering asks for (much less on the handbrake)
  const wTarget = vf * Math.tan(delta) / L;
  const kA = S.assist * (hand ? 0.12 : 1) * clamp(avf / 8, 0, 1) * (P.crashT > 0 ? 0.2 : 1);
  tau -= kA * I * 3.2 * (wl - wTarget);
  // the handbrake swings the tail out
  if (hand && avf > 6 && !c.wreck) tau += (c.steer || 0) * I * 2.2 * clamp(avf / 20, 0, 1);
  const axl = Flong / m, ayl = Flat / m;
  P.vx += (axl * fx + ayl * rx) * dt; P.vz += (axl * fz + ayl * rz) * dt;
  wl += tau / I * dt;
  // at a crawl the car simply turns the way its wheels point
  if (avf < 2.5 && P.crashT <= 0) wl += (wTarget - wl) * (1 - avf / 2.5) * 0.5;
  wl = clamp(wl, -9, 9);
  P.w = -wl;
  c.h = wrap(c.h + P.w * dt);
  c.pos.x += P.vx * dt; c.pos.z += P.vz * dt;
  // the world's edge: a wall, unless the world wraps round (js/wrap.js moves cars across; this is only its safety net)
  const W = HX.endless ? Infinity : (HX.WORLD_HALF || 1100) + (HX.wrap && HX.wrap.on ? 600 : 0);     // (the endless world has no edge)
  if (Math.abs(c.pos.x) > W - 2) { c.pos.x = clamp(c.pos.x, -W + 2, W - 2); P.vx *= -0.3; }
  if (Math.abs(c.pos.z) > W - 2) { c.pos.z = clamp(c.pos.z, -W + 2, W - 2); P.vz *= -0.3; }
  P.ax = damp(P.ax, axl, 8, dt);
  P.crashT = Math.max(0, P.crashT - dt);
  // how much the tyres are sliding (smoke, squeal)
  const sR = Math.abs(aR) > 0.14 ? Math.min(1, (Math.abs(aR) - 0.14) * 3) : 0, sF = Math.abs(aF) > 0.22 ? Math.min(1, (Math.abs(aF) - 0.22) * 2) : 0;
  const lock = hand && avf > 4 ? 0.65 : Fbrake > m * 12 && avf > 6 ? 0.5 : 0;
  const spin = thr > 0.7 && avf < 9 && S.acc > 8.5 ? 0.7 * (1 - avf / 9) : 0;
  P.skid = c.wreck ? 0 : Math.max(sR, sF * 0.7, lock, spin) * clamp((Math.hypot(P.vx, P.vz) - 2) / 5, 0, 1);
}

// ================================================================ oriented boxes (SAT)
// box: { x, z, fx, fz (forward axis), rx, rz (right axis), hl (half length along f), hw }
function boxOf(c, B, pad){
  const S = c.ph.S;
  B.x = c.pos.x; B.z = c.pos.z; B.fx = -Math.sin(c.h); B.fz = -Math.cos(c.h); B.rx = Math.cos(c.h); B.rz = -Math.sin(c.h);
  B.hl = S.hl + (pad || 0); B.hw = S.hw + (pad || 0);
  return B;
}
const CT = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0 };
const insideBox = (O, x, z, tol) => { const dx = x - O.x, dz = z - O.z; return Math.abs(dx * O.fx + dz * O.fz) <= O.hl + tol && Math.abs(dx * O.rx + dz * O.rz) <= O.hw + tol; };
// do A and B overlap? CT gets the normal (from A towards B), the depth and a contact point
function sat(A, B){
  let best = Infinity, bnx = 0, bnz = 0;
  const dx = B.x - A.x, dz = B.z - A.z;
  for (let k = 0; k < 4; k++) {
    const nx = k === 0 ? A.fx : k === 1 ? A.rx : k === 2 ? B.fx : B.rx, nz = k === 0 ? A.fz : k === 1 ? A.rz : k === 2 ? B.fz : B.rz;
    const ra = A.hl * Math.abs(A.fx * nx + A.fz * nz) + A.hw * Math.abs(A.rx * nx + A.rz * nz);
    const rb = B.hl * Math.abs(B.fx * nx + B.fz * nz) + B.hw * Math.abs(B.rx * nx + B.rz * nz);
    const d = dx * nx + dz * nz, o = ra + rb - Math.abs(d);
    if (o <= 0) return false;
    if (o < best) { best = o; const s = d < 0 ? -1 : 1; bnx = nx * s; bnz = nz * s; }
  }
  CT.nx = bnx; CT.nz = bnz; CT.depth = best;
  // the contact: the corners of each box that are inside the other, averaged
  let sx = 0, sz = 0, n = 0;
  for (let i = 0; i < 4; i++) {
    const a = i & 1 ? 1 : -1, b = i & 2 ? 1 : -1;
    let x = B.x + B.fx * B.hl * a + B.rx * B.hw * b, z = B.z + B.fz * B.hl * a + B.rz * B.hw * b;
    if (insideBox(A, x, z, 0.02)) { sx += x; sz += z; n++; }
    x = A.x + A.fx * A.hl * a + A.rx * A.hw * b; z = A.z + A.fz * A.hl * a + A.rz * A.hw * b;
    if (insideBox(B, x, z, 0.02)) { sx += x; sz += z; n++; }
  }
  if (!n) {
    // edges crossing: between A's furthest corner along the normal and B's furthest back
    let am = -Infinity, ax = 0, az = 0, bm = Infinity, bx = 0, bz = 0;
    for (let i = 0; i < 4; i++) {
      const a = i & 1 ? 1 : -1, b = i & 2 ? 1 : -1;
      const x1 = A.x + A.fx * A.hl * a + A.rx * A.hw * b, z1 = A.z + A.fz * A.hl * a + A.rz * A.hw * b, p1 = x1 * bnx + z1 * bnz;
      if (p1 > am) { am = p1; ax = x1; az = z1; }
      const x2 = B.x + B.fx * B.hl * a + B.rx * B.hw * b, z2 = B.z + B.fz * B.hl * a + B.rz * B.hw * b, p2 = x2 * bnx + z2 * bnz;
      if (p2 < bm) { bm = p2; bx = x2; bz = z2; }
    }
    sx = (ax + bx) / 2; sz = (az + bz) / 2; n = 1;
  }
  CT.px = sx / n; CT.pz = sz / n;
  return true;
}
// a circle (cx, cz, r) against box A: CT normal points from A towards the circle
function satCircle(A, cx, cz, r){
  const dx = cx - A.x, dz = cz - A.z;
  let lf = dx * A.fx + dz * A.fz, lr = dx * A.rx + dz * A.rz;
  const qf = clamp(lf, -A.hl, A.hl), qr = clamp(lr, -A.hw, A.hw);
  let nx, nz, depth, px, pz;
  if (qf === lf && qr === lr) {
    // the centre is inside: out through the nearest side
    const ef = A.hl - Math.abs(lf), er = A.hw - Math.abs(lr);
    if (ef < er) { nx = A.fx * sgn(lf); nz = A.fz * sgn(lf); depth = ef + r; px = A.x + A.fx * A.hl * sgn(lf) + A.rx * lr; pz = A.z + A.fz * A.hl * sgn(lf) + A.rz * lr; }
    else { nx = A.rx * sgn(lr); nz = A.rz * sgn(lr); depth = er + r; px = A.x + A.fx * lf + A.rx * A.hw * sgn(lr); pz = A.z + A.fz * lf + A.rz * A.hw * sgn(lr); }
  } else {
    px = A.x + A.fx * qf + A.rx * qr; pz = A.z + A.fz * qf + A.rz * qr;
    const ex = cx - px, ez = cz - pz, d = Math.hypot(ex, ez);
    if (d >= r) return false;
    nx = ex / (d || 1); nz = ez / (d || 1); depth = r - d;
  }
  CT.nx = nx; CT.nz = nz; CT.depth = depth; CT.px = px; CT.pz = pz;
  return true;
}

// ================================================================ impulses
// A (a car) and B (a car, or null for something that doesn't move) touch at (px, pz), normal n from A to B.
// Returns the closing speed (0 if they were already parting); IMP.j = the impulse.
const IMP = { j: 0, vn: 0 };
function resolve(A, PA, B, PB, nx, nz, px, pz, depth, e, muF, corrK){
  const imA = PA.im, iIA = PA.iI, imB = B ? PB.im : 0, iIB = B ? PB.iI : 0, imS = imA + imB;
  IMP.j = 0; IMP.vn = 0;
  if (imS <= 0) return 0;
  // push apart, the lighter one more
  const corr = Math.max(0, depth - 0.004) * (corrK || 0.85) / imS;
  A.pos.x -= nx * corr * imA; A.pos.z -= nz * corr * imA;
  if (B) { B.pos.x += nx * corr * imB; B.pos.z += nz * corr * imB; }
  const rAx = px - A.pos.x, rAz = pz - A.pos.z, rBx = B ? px - B.pos.x : 0, rBz = B ? pz - B.pos.z : 0;
  // velocity at the contact: v + w x r (here: v + w * (rz, -rx))
  const vAx = PA.vx + PA.w * rAz, vAz = PA.vz - PA.w * rAx;
  const vBx = B ? PB.vx + PB.w * rBz : 0, vBz = B ? PB.vz - PB.w * rBx : 0;
  const rvx = vBx - vAx, rvz = vBz - vAz, vn = rvx * nx + rvz * nz;
  if (vn >= 0) return 0;
  const rnA = rAz * nx - rAx * nz, rnB = rBz * nx - rBx * nz;
  const K = imS + rnA * rnA * iIA + rnB * rnB * iIB;
  const j = -(1 + e) * vn / K;
  let jx = nx * j, jz = nz * j;
  // friction along the contact
  let tx = rvx - vn * nx, tz = rvz - vn * nz; const tl = Math.hypot(tx, tz);
  if (tl > 1e-4) {
    tx /= tl; tz /= tl;
    const rtA = rAz * tx - rAx * tz, rtB = rBz * tx - rBx * tz, Kt = imS + rtA * rtA * iIA + rtB * rtB * iIB;
    const jt = clamp(-tl / Kt, -muF * j, muF * j);
    jx += tx * jt; jz += tz * jt;
  }
  PA.vx -= jx * imA; PA.vz -= jz * imA; PA.w -= (rAz * jx - rAx * jz) * iIA;
  if (B) { PB.vx += jx * imB; PB.vz += jz * imB; PB.w += (rBz * jx - rBx * jz) * iIB; }
  IMP.j = j; IMP.vn = -vn;
  return -vn;
}
// remember the hardest hit of the tick on a car: its speed change, the contact, the direction into the car
function note(c, P, other, dv, impact, px, pz, inx, inz, kind){
  if (!P.hit || dv > P.hit.dv) P.hit = { dv, impact, px, pz, inx, inz, other, kind };
  if (impact > 3) P.crashT = Math.max(P.crashT, 0.35);
}

// ================================================================ the city's boxes
const WB = { x: 0, z: 0, fx: 0, fz: 1, rx: 1, rz: 0, hl: 1, hw: 1 };
const CB = { x: 0, z: 0, fx: 0, fz: 0, rx: 0, rz: 0, hl: 0, hw: 0 };
function worldHit(c, P, S, dt, detectOnly){
  if (!HX.boxesNear) return 0;
  boxOf(c, CB);
  const R = S.R + 0.5;
  const list = HX.boxesNear(c.pos.x, c.pos.z, R), cy = Math.max(0, c.pos.y || 0);
  let worst = 0;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.off || b.camOnly || b.y1 < 0.45 + cy || b.y0 > 1.1 + cy || b.car) continue;        // (in the air: over the low ones)
    if (c.pos.x + R < b.x0 || c.pos.x - R > b.x1 || c.pos.z + R < b.z0 || c.pos.z - R > b.z1) continue;
    WB.x = (b.x0 + b.x1) / 2; WB.z = (b.z0 + b.z1) / 2; WB.hl = (b.z1 - b.z0) / 2; WB.hw = (b.x1 - b.x0) / 2;
    if (!sat(CB, WB)) continue;
    if (detectOnly) {
      const vn = (P.vx * CT.nx + P.vz * CT.nz); if (vn > worst) worst = vn; continue;
    }
    const nx = CT.nx, nz = CT.nz, px = CT.px, pz = CT.pz;
    const imp = resolve(c, P, null, null, nx, nz, px, pz, CT.depth, 0.12, 0.35, 1.0);
    boxOf(c, CB);
    // scraping along a wall: sparks and a grind
    const tv = Math.abs(P.vx * nz - P.vz * nx);
    if (tv > 5 && imp < 4) {
      P.scrapeT -= dt;
      if (P.scrapeT <= 0 && near(px, pz, 60)) { P.scrapeT = 0.05; sparks(px, 0.5, pz, 2, tv); if (Math.random() < 0.3) SND.scrape(c, tv); }
    }
    if (imp > 2) note(c, P, null, IMP.j * P.im, imp, px, pz, nx, nz, 'wall');
    if (imp > worst) worst = imp;
  }
  return worst;
}

// ================================================================ collisions, every tick
const pairs = [];
function collide(dt){
  const t0 = now();
  const cars = HX.cars;
  // cars nobody drove this tick still roll, slide and stop
  for (let i = 0; i < cars.length; i++) { const c = cars[i]; if (c.remote || c.air || c.carried) continue; const P = phys(c); if (P.driven !== TICK) drive(c, 0, 0, true, dt); }
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i]; if (c.air || c.carried) continue;
    const P = phys(c);
    if (c.remote) {
      // another page moves it: our view of its velocity comes from its snapshots; it doesn't move for us
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      P.vx = fx * (c.speed || 0); P.vz = fz * (c.speed || 0);
      P.w = clamp(wrap(c.h - P.lh) / dt, -5, 5); P.lh = c.h; P.lx = c.pos.x; P.lz = c.pos.z;
      P.im = 0; P.iI = 0;
    } else { P.im = 1 / P.S.m; P.iI = 1 / P.S.I; }
    boxOf(c, P.box);
  }
  // vehicles against each other (two passes settle piles)
  pairs.length = 0;
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i], Pa = a.ph; if (a.air || a.carried) continue;
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j], Pb = b.ph; if (b.air || b.carried) continue;
      const R = Pa.S.R + Pb.S.R;
      if (Math.abs(a.pos.x - b.pos.x) > R || Math.abs(a.pos.z - b.pos.z) > R) continue;
      if (a.remote && b.remote) continue;
      if (Math.abs((a.pos.y || 0) - (b.pos.y || 0)) > 1.3) continue;        // one flying over the other
      pairs.push(a, b);
    }
  }
  for (let it = 0; it < 2; it++) {
    for (let k = 0; k < pairs.length; k += 2) {
      const a = pairs[k], b = pairs[k + 1], Pa = a.ph, Pb = b.ph;
      boxOf(a, Pa.box); boxOf(b, Pb.box);
      if (!sat(Pa.box, Pb.box)) continue;
      const nx = CT.nx, nz = CT.nz, px = CT.px, pz = CT.pz;
      const e = Math.max(Pa.S.rest, Pb.S.rest);
      const imp = resolve(a, Pa, b, Pb, nx, nz, px, pz, CT.depth, it ? 0 : e, 0.45, 0.8);
      if (imp > 1.5 && it === 0) {
        const ma = a.remote ? Infinity : Pa.S.m, mb = b.remote ? Infinity : Pb.S.m;
        // what each would feel: our impulse for the local ones; for a remote one, the same hit by momentum
        const dvA = a.remote ? IMP.j / Pa.S.m : IMP.j * Pa.im, dvB = b.remote ? IMP.j / Pb.S.m : IMP.j * Pb.im;
        note(a, Pa, b, dvA, imp, px, pz, nx, nz, 'car');
        note(b, Pb, a, dvB, imp, px, pz, -nx, -nz, 'car');
        if (imp > 6) { const ev = { a, b, impact: imp, pos: new T.Vector3(px, 0.6, pz) }; HX.fire('crash', ev); }
        if (!(ma === Infinity && mb === Infinity) && near(px, pz, 80)) SND.crash(imp, Math.min(ma, mb) / Math.max(1, Math.max(ma === Infinity ? mb : ma, mb === Infinity ? ma : mb)), px, pz);
      }
    }
  }
  const tp = now();
  propsVsCars(dt);
  PERF.props += now() - tp;
  // after the pushes: the public fields, damage, water
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i], P = c.ph; if (c.air || c.carried) continue;
    if (!c.remote) {
      finish(c, P);
      // a remote bike's crash into a wall is ours to judge on the host (its riders' seats are the host's)
    } else if (G().host && c.v && c.v.bike && P.S) { const imp = worldHit(c, P, P.S, dt, true); if (imp > 11) note(c, P, null, imp * 0.8, imp, c.pos.x, c.pos.z, 0, 0, 'wall'); }
    if (P.hit) processHit(c, P);
    water(c, P, dt);
    if (c.wreck && !P.wreckFx) wrecked(c, P);
    if (c.v && c.v.bike && c.fallen && c.seats[0] !== null) c.fallen = false;
  }
  TICK++;
  PERF.collide += now() - t0; PERF.n++;
}

// ================================================================ damage you can see
const tmpV = () => new T.Vector3();
let _pv = null;
function toLocal(c, x, z){ const dx = x - c.pos.x, dz = z - c.pos.z, cs = Math.cos(c.h), sn = Math.sin(c.h); return [dx * cs - dz * sn, dx * sn + dz * cs]; }
function processHit(c, P){
  const H = P.hit; P.hit = null;
  const v = c.v; if (!v) return;
  const dv = H.dv, local = !c.remote;
  if (dv < 2 && H.impact < 4) return;
  // the core keeps the books (noise, sparks, hp; host-authoritative online) for the car this page moves. Online, a
  // crash with the car the other page drives is that page's to judge (it has its own car where it really is; our copy
  // is a tenth of a second behind and barely touches): the other page says how hard ('ram', below)
  const o = H.other, viaRemote = !!(o && o.remote && G().net);
  if (local && dv > 3.5 && HX.bump && !(G().host && viaRemote)) HX.bump(c, dv * 1.15);
  else if (!local && near(c.pos.x, c.pos.z, 60) && dv > 3.5) sparks(H.px, 0.6, H.pz, 6, dv);
  if (!local && !G().host && G().net && o && !o.remote && dv > 3.5 && HX.netSend) HX.netSend({ t: 'ram', c: c.id, by: o.id, d: Math.round(dv * 1.15 * 1.4), i: Math.round(H.impact || dv) });
  if (c.ai && dv > 3) { c.ai.stunT = Math.max(c.ai.stunT || 0, 0.8 + Math.min(2.5, dv * 0.15)); c.ai.hitBy = H.other; c.ai.honkDue = true; }
  // crumple around the hit
  const [lx, lz] = toLocal(c, H.px, H.pz), cs = Math.cos(c.h), sn = Math.sin(c.h);
  let inx = H.inx * cs - H.inz * sn, inz = H.inx * sn + H.inz * cs;
  if (!H.inx && !H.inz) { const l = Math.hypot(lx, lz) || 1; inx = -lx / l; inz = -lz / l; }
  // (the dent pushes into the car: against the normal that pushed it)
  const dx = -inx, dz = -inz;
  const amt = clamp((dv - 2.5) * 0.02, 0, 0.32);
  if (v.dent && amt > 0) { try { v.dent(lx, 0.65, lz, dx, -0.1, dz, amt); } catch (e) { console.warn('dent', e); } }
  // lamps near the hit break; parts near a hard hit come off
  if (v.parts && dv > 5) {
    for (const p of v.parts) {
      if (v.gone[p.name]) continue;
      const d = Math.hypot(p.c.x - lx, p.c.z - lz);
      if (p.light) { if (d < 1.1 && Math.random() < 0.35 + dv * 0.05 && v.smash(p.name)) glassBits(c, p.c, p.name[0] === 'h' ? 0xfff6dc : 0xff3020); continue; }
      if (dv > 8 && d < 1.7 && Math.random() < (dv - 7) * 0.09 && HX.time - P.partsT > 0.08) {
        const d2 = v.detach(p.name); if (d2) { P.partsT = HX.time; partFly(c, P, d2, dx, dz, dv); }
      }
    }
  }
  if (dv > 12 && near(c.pos.x, c.pos.z, 50)) glassBits(c, { x: lx, y: 1.0, z: lz }, 0xcfe6f2);
  // a bike in a hard crash throws its riders
  if (v.bike && (dv > 8 || H.impact > 11)) throwRiders(c, P, H);
}
function wrecked(c, P){
  P.wreckFx = true;
  const v = c.v; if (!v || !v.detach) return;
  if (!near(c.pos.x, c.pos.z, 120)) return;
  // the blast: a door or two, the hood, a wheel; the car hops
  let n = 0;
  for (const p of v.parts || []) {
    if (p.light || v.gone[p.name] || n >= 4 || Math.random() < 0.4) continue;
    const d = v.detach(p.name); if (d) { n++; partFly(c, P, d, p.c.x, p.c.z, 14, true); }
  }
  if (v.wheelOff && Math.random() < 0.7) { const w = v.wheelOff(Math.floor(Math.random() * 4)); if (w) partFly(c, P, w, 0, 0, 12, true); }
  if (!c.remote) { P.vx += rnd(-2, 2); P.vz += rnd(-2, 2); P.w += rnd(-2, 2); }
  c.burnT = 22;
}

// ================================================================ debris: little rigid bodies (car parts, broken street furniture, chunks)
const BODIES = [];
const QMAX = 260;
let CHUNK = null;     // instanced boxes for splinters and bits
const chunkFree = [];
const tq = { q: null, v: null, m: null };
function body(o){
  const b = Object.assign({ p: new T.Vector3(), v: new T.Vector3(), q: new T.Quaternion(), w: new T.Vector3(), m: 10, iI: 1, pts: [], e: 0.25, mu: 0.6, sleep: 0, asleep: false,
    life: 10, age: 0, fade: 1, kind: 'part', obj: null, prop: null, ci: -1, scale: new T.Vector3(1, 1, 1), r: 0.5 }, o);
  BODIES.push(b);
  return b;
}
function boxPts(sx, sy, sz){ const out = []; for (let i = 0; i < 8; i++) out.push(new T.Vector3((i & 1 ? 0.5 : -0.5) * sx, (i & 2 ? 0.5 : -0.5) * sy, (i & 4 ? 0.5 : -0.5) * sz)); return out; }
// a car part flies off: obj is already where it was on the car
function partFly(c, P, d, dx, dz, dv, blast){
  const o = d.obj; HX.scene.add(o);
  const s = d.size, m = Math.max(4, s.x * s.y * s.z * 120);
  const cs = Math.cos(c.h), sn = Math.sin(c.h);
  // outwards (local dx, dz to world), plus the car's own motion
  const ox = dx * cs + dz * sn, oz = -dx * sn + dz * cs, ol = Math.hypot(ox, oz) || 1;
  const k = blast ? rnd(5, 9) : dv * rnd(0.25, 0.45);
  const b = body({ kind: 'part', obj: o, m, iI: 1 / (m * (s.x * s.x + s.y * s.y + s.z * s.z) / 12 + 0.05), pts: boxPts(s.x, s.y, s.z), e: 0.3, mu: 0.5, life: rnd(9, 14), r: s.length() / 2 });
  b.p.copy(o.position); b.q.copy(o.quaternion);
  b.v.set((P.vx || 0) * 0.7 - ox / ol * k * 0.5 + rnd(-1, 1), rnd(2.5, 5) + (blast ? 5 : 0), (P.vz || 0) * 0.7 - oz / ol * k * 0.5 + rnd(-1, 1));
  b.w.set(rnd(-8, 8), rnd(-6, 6), rnd(-8, 8));
  while (BODIES.length > QMAX) dropBody(BODIES[0]);
}
function chunkMesh(){
  if (CHUNK) return CHUNK;
  const g = new T.BoxGeometry(1, 1, 1);
  const mat = new T.MeshStandardMaterial({ roughness: 0.75, flatShading: true });
  CHUNK = new T.InstancedMesh(g, mat, 240); CHUNK.frustumCulled = false; CHUNK.castShadow = true; CHUNK.receiveShadow = true;
  const col = new T.Color(1, 1, 1), M0 = new T.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < 240; i++) { CHUNK.setMatrixAt(i, M0); CHUNK.setColorAt(i, col); chunkFree.push(i); }
  CHUNK.count = 240;
  HX.scene.add(CHUNK);
  return CHUNK;
}
const CCOL = new T_Color();
function T_Color(){ return null; }
function chunk(x, y, z, sx, sy, sz, hex, vx, vy, vz, life){
  chunkMesh();
  if (!chunkFree.length) { const old = BODIES.find(b => b.ci >= 0); if (old) dropBody(old); if (!chunkFree.length) return null; }
  const ci = chunkFree.pop();
  const col = new T.Color(hex).convertSRGBToLinear(); CHUNK.setColorAt(ci, col); CHUNK.instanceColor.needsUpdate = true;
  const m = Math.max(0.3, sx * sy * sz * 500);
  const b = body({ kind: 'chunk', ci, m, iI: 1 / (m * (sx * sx + sy * sy + sz * sz) / 12 + 0.002), pts: boxPts(sx, sy, sz), e: 0.3, mu: 0.6, life: life || rnd(6, 10), r: Math.max(sx, sy, sz) / 2 });
  b.scale.set(sx, sy, sz); b.p.set(x, y, z); b.v.set(vx, vy, vz); b.w.set(rnd(-10, 10), rnd(-10, 10), rnd(-10, 10));
  b.q.setFromEuler(new T.Euler(rnd(0, 3), rnd(0, 3), rnd(0, 3)));
  return b;
}
function dropBody(b){
  const i = BODIES.indexOf(b); if (i >= 0) BODIES.splice(i, 1);
  if (b.obj && b.obj.parent) b.obj.parent.remove(b.obj);
  if (b.ci >= 0 && CHUNK) { CHUNK.setMatrixAt(b.ci, ZERO_M); CHUNK.instanceMatrix.needsUpdate = true; chunkFree.push(b.ci); b.ci = -1; }
  if (b.prop) propSettled(b.prop, b);
}
let ZERO_M = null;
const _r = { x: 0, y: 0, z: 0 };
let _w = null, _m4 = null, _sc = null, _qd = null;
function stepBodies(dt){
  if (!BODIES.length) return;
  const cars = HX.cars;
  for (let k = BODIES.length - 1; k >= 0; k--) {
    const b = BODIES[k];
    b.age += dt;
    // a car driving through kicks it along (and wakes it)
    if (b.age > 0.15) for (let i = 0; i < cars.length; i++) {
      const c = cars[i], sp = Math.abs(c.speed || 0);
      if (sp < 2.5) continue;
      const S = c.ph ? c.ph.S : null; if (!S) continue;
      if (Math.abs(c.pos.x - b.p.x) > S.R + 0.6 || Math.abs(c.pos.z - b.p.z) > S.R + 0.6 || b.p.y > 1.6) continue;
      const dx = b.p.x - c.pos.x, dz = b.p.z - c.pos.z, fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      if (Math.abs(dx * fx + dz * fz) > S.hl + 0.3 || Math.abs(dx * fz - dz * fx) > S.hw + 0.3) continue;
      const P = c.ph, vx = P ? P.vx : fx * c.speed, vz = P ? P.vz : fz * c.speed;
      if (b.v.x * vx + b.v.z * vz > sp * sp * 0.9) continue;
      b.v.set(vx * rnd(1.0, 1.25) + rnd(-1, 1), rnd(1.5, 3.5) + sp * 0.06, vz * rnd(1.0, 1.25) + rnd(-1, 1));
      b.w.set(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)); b.asleep = false; b.sleep = 0;
      if (b.prop && b.prop.K.snd && near(b.p.x, b.p.z, 40) && Math.random() < 0.5) SND.prop(b.prop.K.snd, Math.min(1, sp / 20), b.p.x, b.p.z);
    }
    if (!b.asleep) integrateBody(b, dt);
    // fading out at the end of its life (whole props stay until they're repaired)
    if (b.kind !== 'prop' && b.age > b.life) { b.fade -= dt * 1.5; if (b.fade <= 0) { dropBody(b); continue; } }
    renderBody(b);
  }
  if (CHUNK) CHUNK.instanceMatrix.needsUpdate = true;
}
function integrateBody(b, dt){
  const p = b.p, v = b.v, w = b.w, q = b.q;
  v.y -= G9 * dt;
  p.addScaledVector(v, dt);
  // the orientation turns with the spin
  const wl = w.length();
  if (wl > 1e-5) { _qd.setFromAxisAngle(_w.copy(w).divideScalar(wl), wl * dt); q.premultiply(_qd).normalize(); }
  // the ground: an impulse at every corner below it
  let minY = 0, touching = false;
  for (let i = 0; i < b.pts.length; i++) {
    _w.copy(b.pts[i]).applyQuaternion(q);
    const y = p.y + _w.y;
    if (y >= 0) continue;
    touching = true; if (y < minY) minY = y;
    const rx = _w.x, ry = _w.y, rz = _w.z;
    // velocity of that corner: v + w x r
    const cvx = v.x + w.y * rz - w.z * ry, cvy = v.y + w.z * rx - w.x * rz, cvz = v.z + w.x * ry - w.y * rx;
    if (cvy >= 0) continue;
    const K = 1 / b.m + (rx * rx + rz * rz) * b.iI;
    const j = -(1 + (cvy < -2 ? b.e : 0)) * cvy / K;
    // friction along the ground
    const tl = Math.hypot(cvx, cvz);
    let jx = 0, jz = 0;
    if (tl > 1e-4) { const Kt = 1 / b.m + (ry * ry + rx * rx * 0.5 + rz * rz * 0.5) * b.iI, jt = Math.min(tl / Kt, b.mu * j); jx = -cvx / tl * jt; jz = -cvz / tl * jt; }
    v.x += jx / b.m; v.y += j / b.m; v.z += jz / b.m;
    // w += I^-1 (r x J)
    w.x += (ry * jz - rz * j) * b.iI; w.y += (rz * jx - rx * jz) * b.iI; w.z += (rx * j - ry * jx) * b.iI;
  }
  if (minY < 0) p.y -= minY;
  w.multiplyScalar(Math.exp(-(touching ? 2.2 : 0.3) * dt));
  if (touching) { v.x *= Math.exp(-1.2 * dt); v.z *= Math.exp(-1.2 * dt); }
  // asleep once it's still
  if (touching && v.lengthSq() < 0.04 && w.lengthSq() < 0.09) { b.sleep += dt; if (b.sleep > 0.5) { b.asleep = true; v.set(0, 0, 0); w.set(0, 0, 0); } }
  else b.sleep = 0;
  if (p.y < -30) b.fade = 0;
}
function renderBody(b){
  if (b.obj) { b.obj.position.copy(b.p); b.obj.quaternion.copy(b.q); if (b.fade < 1) b.obj.scale.setScalar(Math.max(0.001, b.fade)); return; }
  if (b.ci >= 0) { _sc.copy(b.scale).multiplyScalar(Math.max(0.001, b.fade)); _m4.compose(b.p, b.q, _sc); CHUNK.setMatrixAt(b.ci, _m4); return; }
  if (b.prop) propMatrixFromBody(b.prop, b);
}

// ================================================================ effects
function sparks(x, y, z, n, sp){
  if (!HX.emit) return;
  const pv = _pv || (_pv = new T.Vector3()), vv = new T.Vector3();
  for (let i = 0; i < n; i++) { pv.set(x, y, z); vv.set(rnd(-1, 1) * 3, rnd(1, 4), rnd(-1, 1) * 3).multiplyScalar(0.4 + Math.min(1, sp / 20)); HX.emit(pv, vv, pickA([0xffe08a, 0xffc040, 0xfff4c0]), rnd(0.03, 0.06), rnd(0.2, 0.4), -12, 0.5); }
}
function glassBits(c, lp, hex){
  if (!HX.emit || !near(c.pos.x, c.pos.z, 60)) return;
  const cs = Math.cos(c.h), sn = Math.sin(c.h), x = c.pos.x + lp.x * cs + lp.z * sn, z = c.pos.z - lp.x * sn + lp.z * cs;
  const pv = new T.Vector3(x, lp.y || 0.7, z), vv = new T.Vector3();
  for (let i = 0; i < 10; i++) { vv.set(rnd(-2.5, 2.5), rnd(1, 4), rnd(-2.5, 2.5)); HX.emit(pv, vv, pickA([hex, 0xffffff, 0xd8ecf6]), rnd(0.03, 0.07), rnd(0.5, 1), -14, 0.4); }
  SND.glass(c.pos.x, c.pos.z, 0.6);
}
// smoke from a hurt engine, flames from a wreck (the core adds its own smoke at < 30%: this is the thicker stuff)
function carFx(c, dt){
  if (!HX.emit || !c.v || c.pos.y < -0.3) return;
  const P = c.ph; if (!P) return;
  const f = c.maxHp ? c.hp / c.maxHp : 1;
  const burning = c.wreck ? (c.burnT || 0) > 0 : f < 0.12;
  if (c.wreck && c.burnT > 0) c.burnT -= dt;
  if (f > 0.5 && !burning) return;
  if (!near(c.pos.x, c.pos.z, 90)) return;
  P.fxT = (P.fxT || 0) - dt;
  if (P.fxT > 0) return;
  P.fxT = burning ? 0.05 : f < 0.3 ? 0.1 : 0.2;
  const S = P.S, fx = -Math.sin(c.h), fz = -Math.cos(c.h), lz = S.bike ? 0.1 : S.hl * 0.6;
  const p = new T.Vector3(c.pos.x + fx * lz + rnd(-0.3, 0.3), S.bike ? 0.6 : 1.0, c.pos.z + fz * lz + rnd(-0.3, 0.3)), vv = new T.Vector3(rnd(-0.4, 0.4), rnd(1.2, 2.4), rnd(-0.4, 0.4));
  if (burning) {
    HX.emit(p, vv, pickA([0xff8a3c, 0xffd27a, 0xff5a1c]), rnd(0.18, 0.34), rnd(0.35, 0.6), 2, 1.2);
    if (Math.random() < 0.5) HX.emit(p.setY(p.y + 0.6), vv.set(rnd(-0.3, 0.3), rnd(1.5, 2.6), rnd(-0.3, 0.3)), pickA([0x2a2826, 0x3a3634, 0x4a4644]), rnd(0.3, 0.5), rnd(1.4, 2.2), 0.6, 0.5);
  } else HX.emit(p, vv, f < 0.3 ? pickA([0x4a4644, 0x5a5652]) : pickA([0x9a968f, 0xb4b0a8]), rnd(0.22, 0.36), rnd(1.0, 1.6), 0.7, 0.6);
}

// ================================================================ bikes: riders astride, thrown off in a crash
const THROWN = [];
function throwRiders(c, P, H){
  if (!G().host) return;
  const g = G();
  for (let s = 0; s < c.seats.length; s++) {
    const idx = c.seats[s]; if (idx === null || idx === undefined) continue;
    const p = g.players[idx]; if (!p) continue;
    HX.unseatPlayer(p);
    const vx = (P.vx || 0) * 0.55 + rnd(-1.5, 1.5), vz = (P.vz || 0) * 0.55 + rnd(-1.5, 1.5), vy = rnd(4.5, 6.5);
    p.pos.set(c.pos.x + rnd(-0.4, 0.4), 0.6, c.pos.z + rnd(-0.4, 0.4));
    if (HX.pushOut) HX.pushOut(p.pos, 0.45, 0.6);
    p.prev.copy(p.pos);
    p.vel.set(vx, vy, vz); p.onGround = false; p.tumbleT = 1.1; p.tumbleA = 0;
    THROWN.push([idx, Math.round(vx * 10) / 10, Math.round(vy * 10) / 10, Math.round(vz * 10) / 10, HX.time]);
    HX.hurtPlayer(p, clamp(10 + (H.impact || 0) * 1.2, 12, 45), c.pos);
  }
  c.fallen = true;
  if (near(c.pos.x, c.pos.z, 50)) SND.crash(14, 0.2, c.pos.x, c.pos.z);
}
// riders' poses (every frame, after the core has posed them sitting)
function poseRiders(dt){
  const ps = HX.players; if (!ps) return;
  for (const p of ps) {
    if (p.tumbleT > 0) {
      p.tumbleT -= dt; p.tumbleA = (p.tumbleA || 0) + dt * 11;
      p.m.group.rotation.x = p.tumbleT > 0 && !p.onGround ? -p.tumbleA : 0;
      if (p.tumbleT <= 0) p.m.group.rotation.x = 0;
    }
    const c = p.car;
    if (!c || !c.v || !c.v.bike) continue;
    const m = p.m, vt = c.v.vtype;
    const lean = vt === 'chopper' ? 0.08 : vt === 'scooter' ? 0.02 : -0.32;
    m.body.rotation.x = p.seat === 0 ? lean : lean * 0.6;
    m.body.position.y = 0;
    if (m.feet) m.feet.forEach((ft, i) => {
      const s = i ? 1 : -1;
      if (vt === 'scooter') ft.position.set(0.14 * s, -0.24, -0.34);
      else if (vt === 'chopper') ft.position.set(0.3 * s, -0.12, p.seat === 0 ? -0.62 : -0.08);
      else ft.position.set(0.26 * s, -0.12, p.seat === 0 ? -0.06 : -0.02);
    });
    m.group.rotation.y = 0;
  }
}

// ================================================================ water
function water(c, P, dt){
  if (!HX.waterAt || (c.hopY || 0) > 0.2) return;        // (flying over it)
  let wet = false;
  try { wet = !!HX.waterAt(c.pos.x, c.pos.z); } catch (e) { return; }
  if (!wet && P.sink <= 0) return;
  if (!wet && P.sink < 0.4) { P.sink = 0; c.pos.y = 0; return; }
  const first = P.sink === 0;
  P.sink += dt;
  if (first) {
    SND.splash(c.pos.x, c.pos.z);
    if (HX.burst) HX.burst(new T.Vector3(c.pos.x, 0.2, c.pos.z), 30, [0xd8f0ff, 0xffffff, 0x9fd0ea], 7, 0.16, 1.1, -12, 1.2);
  }
  // it slows in the water and goes down nose first
  if (!c.remote) { P.vx *= Math.exp(-2.5 * dt); P.vz *= Math.exp(-2.5 * dt); P.w *= Math.exp(-2 * dt); c.speed = P.vx * -Math.sin(c.h) + P.vz * -Math.cos(c.h); P.sp = c.speed; }
  c.pos.y = -Math.min(3, P.sink * 0.9);
  if (HX.emit && near(c.pos.x, c.pos.z, 60) && Math.random() < 0.6) HX.emit(new T.Vector3(c.pos.x + rnd(-1, 1), 0.1, c.pos.z + rnd(-1, 1)), new T.Vector3(rnd(-0.3, 0.3), rnd(0.6, 1.6), rnd(-0.3, 0.3)), pickA([0xe8f6ff, 0xffffff]), rnd(0.06, 0.14), rnd(0.4, 0.8), 1, 1);
  // the crew swims back to the nearest road, a little worse for wear
  if (P.sink > 1.2 && !P.bailed) {
    P.bailed = true;
    const g = G();
    for (let s = 0; s < c.seats.length; s++) {
      const idx = c.seats[s]; if (idx === null || idx === undefined) continue;
      const p = g.players[idx]; if (!p || (!g.host && p.remote)) continue;
      if (!g.host) continue;    // seats are the host's to change
      HX.unseatPlayer(p);
      const r = HX.roads && HX.roads.nearestRoad ? HX.roads.nearestRoad(c.pos.x, c.pos.z) : null;
      if (r) {
        const e = r.e, dx = e.b.x - e.a.x, dz = e.b.z - e.a.z, l = Math.hypot(dx, dz) || 1, side = ((c.pos.x - r.x) * -dz + (c.pos.z - r.z) * dx) > 0 ? 1 : -1;
        p.pos.set(r.x - dz / l * side * Math.max(0, (e.half || 7) - 1.2), 0, r.z + dx / l * side * Math.max(0, (e.half || 7) - 1.2));
      }
      p.prev.copy(p.pos); p.vel.set(0, 0, 0);
      HX.hurtPlayer(p, 25, c.pos);
      if (HX.toastFor) HX.toastFor(p, 'Splash!', 'You swam back to the road');
    }
  }
  if (P.sink > 2.5 && !c.wreck && G().host && HX.carHurt) HX.carHurt(c, 99999);
  if (P.sink > 7 && G().host && c !== G().car && !c.seats.some(s => s !== null) && HX.removeCar) { HX.removeCar(c); }
}

// ================================================================ AI driving helpers (for traffic and the police)
// steer(c, tx, tz, maxSpd, dt) -> { thr, steer, hand }: turn towards the point as hard as the tyres allow,
// slow for the turn it needs, catch slides with opposite lock.
function steer(c, tx, tz, maxSpd, dt, opt){
  const P = phys(c), S = P.S;
  const dx = tx - c.pos.x, dz = tz - c.pos.z, d = Math.hypot(dx, dz);
  const fx = -Math.sin(c.h), fz = -Math.cos(c.h), rx = Math.cos(c.h), rz = -Math.sin(c.h);
  const vf = P.vx * fx + P.vz * fz, vr = P.vx * rx + P.vz * rz, avf = Math.abs(vf);
  const want = Math.atan2(-dx, -dz), err = wrap(want - c.h), aerr = Math.abs(err);
  const mu = S.mu * (c.gripMul === undefined ? 1 : c.gripMul);
  // three-point turn: the target is behind and we're slow
  if (aerr > 2.1 && d < 30 && avf < 6 && !(opt && opt.noReverse)) return { thr: -0.8, steer: clamp(err * 2, -1, 1), hand: false };
  // the yaw rate that would point us at it soon, no more than the grip can hold at this speed
  const wMax = mu * G9 * 0.85 / Math.max(avf, 3);
  const wDes = clamp(-err * 2.6, -wMax, wMax);
  const lock = S.steer / (1 + avf / S.sens);
  let st = Math.atan(wDes * S.L / Math.max(avf, 2)) / lock;
  // a slide: steer into it
  const beta = Math.atan2(vr, Math.max(avf, 2));
  if (avf > 4) st += beta * 1.2 / lock * clamp((Math.abs(beta) - 0.05) * 6, 0, 1);
  st = clamp(st, -1, 1);
  // speed: what the turn to the target allows (an arc through it), never more than maxSpd
  const R = aerr > 0.02 ? d / (2 * Math.sin(Math.min(aerr, 1.5))) : 1e4;
  let vAllow = Math.min(maxSpd, Math.sqrt(mu * G9 * 0.8 * Math.max(R, 4)));
  if (opt && opt.vCap !== undefined) vAllow = Math.min(vAllow, opt.vCap);
  if (aerr > 1.2) vAllow = Math.min(vAllow, 9);
  let thr;
  if (vf < vAllow - 1.5) thr = clamp((vAllow - vf) / 4, 0.35, 1);
  else if (vf > vAllow + 1.5) thr = -clamp((vf - vAllow) / 5, 0.25, 1);
  else thr = 0.25;
  if (Math.abs(beta) > 0.3 && thr > 0) thr *= 0.4;
  return { thr, steer: st, hand: false };
}
// follow the roads (HX.roads.route) to a point; straight at it once close; back out when stuck
function follow(c, tx, tz, maxSpd, dt){
  const P = phys(c);
  const N = P.nav || (P.nav = { route: null, rt: 0, tx: 0, tz: 0, rev: 0, stuck: 0, rs: 1 });
  const d = Math.hypot(tx - c.pos.x, tz - c.pos.z);
  N.rt -= dt;
  const R = HX.roads;
  if (R && R.route && (!N.route || N.rt <= 0 || Math.hypot(tx - N.tx, tz - N.tz) > 25)) { try { N.route = R.route(c.pos.x, c.pos.z, tx, tz) || []; } catch (e) { N.route = []; } N.rt = 2.5; N.tx = tx; N.tz = tz; }
  const rt = N.route || [];
  // drop crossings we've reached or passed
  while (rt.length) {
    const n0 = rt[0], d0 = Math.hypot(n0.x - c.pos.x, n0.z - c.pos.z);
    if (d0 < 9) { rt.shift(); continue; }
    if (rt.length > 1) { const n1 = rt[1], ux = n1.x - n0.x, uz = n1.z - n0.z; if ((c.pos.x - n0.x) * ux + (c.pos.z - n0.z) * uz > 0 && d0 < 30) { rt.shift(); continue; } }
    break;
  }
  let s;
  if (d < 38 || !rt.length) s = steer(c, tx, tz, maxSpd, dt);
  else {
    const n0 = rt[0], d0 = Math.hypot(n0.x - c.pos.x, n0.z - c.pos.z);
    // slow for the corner at the next crossing (how sharp it turns), in time
    let vCorner = maxSpd;
    const n1 = rt.length > 1 ? rt[1] : null;
    if (n1) {
      const a1 = Math.atan2(n0.x - c.pos.x, n0.z - c.pos.z), a2 = Math.atan2(n1.x - n0.x, n1.z - n0.z), turn = Math.abs(wrap(a2 - a1));
      const S = P.S, mu = S.mu * (c.gripMul === undefined ? 1 : c.gripMul);
      const vc = turn < 0.25 ? maxSpd : Math.sqrt(mu * G9 * 0.75 * clamp(14 / Math.sin(Math.min(turn, 1.5) / 2 + 0.05) * 0.25, 6, 200));
      vCorner = Math.min(maxSpd, Math.sqrt(vc * vc + 2 * 9 * Math.max(0, d0 - 6)));
    }
    // aim a little past the crossing's middle on the way out (smoother lines)
    let gx = n0.x, gz = n0.z;
    if (n1 && d0 < 16) { const ux = n1.x - n0.x, uz = n1.z - n0.z, ul = Math.hypot(ux, uz) || 1; gx += ux / ul * 6; gz += uz / ul * 6; }
    s = steer(c, gx, gz, maxSpd, dt, { vCap: vCorner });
  }
  // stuck against something: back up, wheel the other way, then try again
  if (N.rev > 0) { N.rev -= dt; return { thr: -1, steer: -N.rs, hand: false }; }
  if (Math.abs(c.speed || 0) < 1.2 && s.thr > 0.2) { N.stuck += dt; if (N.stuck > 1.1) { N.rev = 1.2; N.stuck = 0; N.rs = s.steer >= 0 ? 1 : -1; } }
  else N.stuck = Math.max(0, N.stuck - dt);
  return s;
}

// ================================================================ traffic and parked cars
const POP = { t: 0, spots: null, spotVer: -1, cum: null, cumVer: -1, cumTotal: 0 };
const TRAFFIC_MODEL = () => {
  const r = Math.random();
  return r < 0.08 ? 'bike:' + (Math.random() < 0.5 ? 'scooter' : Math.random() < 0.6 ? 'sport' : 'chopper') : 'traffic';
};
function edgesCum(){
  const R = HX.roads; if (!R || !R.edges) return null;
  const ver = (R.net && R.net.ver) || R.edges.length;
  if (POP.cum && POP.cumVer === ver) return POP.cum;
  const cum = []; let t = 0;
  for (const e of R.edges) { t += e.len * (e.kind === 'highway' ? 1.6 : 1); cum.push(t); }
  POP.cum = cum; POP.cumVer = ver; POP.cumTotal = t;
  return cum;
}
function randomEdge(){
  const cum = edgesCum(); if (!cum || !cum.length) return null;
  const r = Math.random() * POP.cumTotal; let lo = 0, hi = cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
  return HX.roads.edges[lo];
}
// how far the nearest player is, and can any camera see the point?
function nearestPlayerD(x, z){ let bd = Infinity; for (const p of G().players) { const q = p.car ? p.car.pos : p.pos, d = Math.hypot(q.x - x, q.z - z); if (d < bd) bd = d; } return bd; }
const losA = { x: 0, y: 0, z: 0 };
let losV1 = null, losV2 = null;
function seen(x, z){
  for (const v of G().views || []) {
    const cam = v.p && v.p.cam; if (!cam) continue;
    const dx = x - cam.position.x, dz = z - cam.position.z, d = Math.hypot(dx, dz);
    if (d > 260) continue;
    cam.getWorldDirection(losV1);
    if ((dx * losV1.x + dz * losV1.z) / (d || 1) < 0.35 && d > 25) continue;   // behind the camera
    losV2.set(x, 1.6, z);
    if (HX.los && !HX.los(cam.position, losV2)) continue;      // behind a building
    return true;
  }
  return false;
}
function clearAt(x, z, r){ for (const o of HX.cars) if (Math.abs(o.pos.x - x) < r && Math.abs(o.pos.z - z) < r) return false; return true; }
const isMine = (c) => c.ai && c.ai.mode === 'cruise';
function crewish(c){ const g = G(); return c.kind === 'getaway' || c.evt || c === g.car || c.seats.some(s => s !== null) || (c.ph && HX.time - c.ph.playerT < 20); }
// a road near a player: a point 95-210 m away in any direction, its nearest node, one of that node's roads
// (picking from the whole 2 km network and throwing away the far ones starved the countryside of traffic)
function localEdge(){
  const ps = G().players; if (!ps.length || !HX.roads.nearestNode) return null;
  const p = pickA(ps), q = p.car ? p.car.pos : p.pos, a = rnd(0, TAU), d = rnd(95, 210);
  const n = HX.roads.nearestNode(q.x + Math.cos(a) * d, q.z + Math.sin(a) * d);
  const e = n && n.links && n.links.length ? pickA(n.links).e : null;
  return e && e.kind === 'track' ? null : e;      // (the speedway is for racing: no traffic on it)
}
function spawnTrafficCar(){
  const R = HX.roads;
  for (let tries = 0; tries < 14; tries++) {
    const e = tries < 10 ? localEdge() : randomEdge(); if (!e || e.len < 12 || e.kind === 'track' || e.works) continue;
    const t = rnd(0.15, 0.85), fwd = Math.random() < 0.5;
    const a = fwd ? e.a : e.b, b = fwd ? e.b : e.a, ux = (b.x - a.x) / e.len, uz = (b.z - a.z) / e.len, lane = e.lane || 3.5;
    const x = a.x + (b.x - a.x) * t - uz * lane, z = a.z + (b.z - a.z) * t + ux * lane;
    const d = nearestPlayerD(x, z);
    if (d < 80 || d > 220) continue;
    // out of sight, or far enough that the fog hides it popping in (open country and bridges have nothing to hide behind)
    if (!clearAt(x, z, 14) || (d < 160 && seen(x, z))) continue;
    if (HX.TRAFFIC && HX.TRAFFIC.spotBlocked && HX.TRAFFIC.spotBlocked(x, z)) continue;     // (not into a crash scene)
    const g = G();
    if (g.car && Math.hypot(g.car.pos.x - x, g.car.pos.z - z) < 20) continue;
    // what's on the road follows the clock (js/traffic.js: buses by day, bakery trucks at dawn, taxis at night)
    const c = HX.makeCar(HX.TRAFFIC && HX.TRAFFIC.model ? HX.TRAFFIC.model() : TRAFFIC_MODEL(), x, z, Math.atan2(-ux, -uz));
    c.ai = cruiseAI(c, a, b);
    if (HX.TRAFFIC && HX.TRAFFIC.trip) { try { HX.TRAFFIC.trip(c); } catch (e) { console.warn('trip', e); } }
    const sp = (e.speed || 11) * c.ai.pers * 0.8; c.speed = sp; const P = phys(c); P.vx = -ux * 0 + -Math.sin(c.h) * sp; P.vz = -Math.cos(c.h) * sp; P.sp = sp;
    return c;
  }
  return null;
}
function cruiseAI(c, prev, next){ return { mode: 'cruise', traffic: true, prev, next, after: null, pers: rnd(0.85, 1.12), stunT: 0, honkT: rnd(0, 2), waitT: 0, swerve: 0, swT: 0, flee: 0 }; }
// kerbside spots along city streets, when the world doesn't give us HX.parkSpots
function fallbackSpots(){
  const R = HX.roads; if (!R || !R.edges) return [];
  const out = [];
  for (const e of R.edges) {
    if ((e.kind && e.kind !== 'street') || e.len < 30) continue;
    const ux = (e.b.x - e.a.x) / e.len, uz = (e.b.z - e.a.z) / e.len, off = (e.half || 7) - 1.25;
    for (let s = 13; s < e.len - 13; s += 6.5) for (const side of [-1, 1]) {
      // parked facing the way traffic goes on that side
      const x = e.a.x + ux * s - uz * off * side, z = e.a.z + uz * s + ux * off * side;
      out.push({ x, z, h: side > 0 ? Math.atan2(-ux, -uz) : Math.atan2(ux, uz) });
    }
  }
  return out;
}
function spotsList(){
  if (Array.isArray(HX.parkSpots) && HX.parkSpots.length) return HX.parkSpots;
  const R = HX.roads, ver = R && R.net ? R.net.ver : 0;
  if (!POP.spots || POP.spotVer !== ver) { POP.spots = fallbackSpots(); POP.spotVer = ver; }
  return POP.spots;
}
// every spot always gets the same answer: a car or not, and which (a street looks the same when you come back)
const hash1 = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function spotModel(i){
  const r = hash1(i + 0.5);
  if (r < 0.12) return 'bike:' + (r < 0.05 ? 'scooter' : r < 0.09 ? 'sport' : 'chopper');
  return 'traffic';
}
function populate(dt){
  const t0 = now();
  try { populateInner(dt); } catch (e) { console.warn('populate', e); }
  PERF.populate += now() - t0;
}
function populateInner(dt){
  const g = G(); if (!g.host || !g.players.length) return;
  if (!losV1) { losV1 = new T.Vector3(); losV2 = new T.Vector3(); }
  const cars = HX.cars;
  // the core's own traffic: ours to drive now
  for (const c of cars) if (c.ai && c.ai.mode === 'traffic') { c.ai = cruiseAI(c, c.ai.prev, c.ai.next); }
  // (the drivers in js/traffic.js drive them when it's there; otherwise the plain lane-follower below)
  const drv = HX.TRAFFIC && HX.TRAFFIC.drive ? HX.TRAFFIC.drive : cruise;
  for (const c of cars) if (isMine(c)) { try { drv(c, dt); } catch (e) { console.warn('cruise', e); c.ai.mode = 'idle'; } }
  if (HX.VEH.noSpawn) return;                    // (tests stage their own traffic)
  POP.t -= dt;
  if (POP.t > 0) return;
  POP.t = 0.4;
  // traffic: keep a sensible number around the players; drop what's far
  // (how many follows the clock: rush hours busy, the small hours nearly empty)
  const lowQ = low(), want = Math.max(3, Math.round((lowQ ? 10 : 18) * (HX.TRAFFIC && HX.TRAFFIC.density ? HX.TRAFFIC.density() : 1)));
  let n = 0;
  for (const c of cars.slice()) {
    if (!isMine(c) && !(c.ai && c.ai.mode === 'idle')) continue;
    const d = nearestPlayerD(c.pos.x, c.pos.z);
    if (d > 300 || (c.wreck && d > 120 && !seen(c.pos.x, c.pos.z))) { if (!crewish(c)) { HX.removeCar(c); continue; } }
    n++;
  }
  const cap = (lowQ ? 28 : 44);
  if (n < want && cars.length < cap) { spawnTrafficCar(); if (n < want / 2 && cars.length < cap) spawnTrafficCar(); }
  // parked cars and bikes on the spots near the players
  const spots = spotsList(); if (!spots.length) return;
  let parked = 0;
  for (const c of cars.slice()) {
    if (!c.vspot) continue;
    const sp = c.vspot, moved = Math.hypot(c.pos.x - sp.x, c.pos.z - sp.z) > 4;
    if (moved || crewish(c)) { if (sp.car === c) sp.car = null; c.vspot = null; continue; }
    const d = nearestPlayerD(c.pos.x, c.pos.z);
    if (d > 190 && !seen(c.pos.x, c.pos.z)) { sp.car = null; HX.removeCar(c); continue; }
    parked++;
  }
  const maxParked = lowQ ? 12 : 26;
  // (parked cars leave room under the cap for the traffic and the police)
  if (parked >= maxParked || cars.length >= cap - 8) return;
  // the speedway's pit boxes every time (a dozen of them), then a handful of the rest at random
  if (!POP.pits || POP.pitsFor !== spots) { POP.pits = []; spots.forEach((sp, i) => { if (sp.kind === 'pit') POP.pits.push(i); }); POP.pitsFor = spots; }
  const look = POP.pits.concat(Array.from({ length: 24 }, () => Math.floor(Math.random() * spots.length)));
  for (let k = 0; k < look.length && parked < maxParked + POP.pits.length; k++) {
    const i = look[k], sp = spots[i];
    if (sp.car && HX.cars.indexOf(sp.car) < 0) sp.car = null;
    const pit = sp.kind === 'pit';
    // (how full: homes at night, the shops and the school by day; never a space someone's driving to, or in roadworks)
    const fill = HX.TRAFFIC && HX.TRAFFIC.parkFill ? HX.TRAFFIC.parkFill(sp) : 0.42;
    if (sp.car || (!pit && hash1(i) > fill)) continue;
    if (sp.res && HX.cars.indexOf(sp.res) >= 0 && sp.res.ai) continue;
    if (!pit && HX.TRAFFIC && HX.TRAFFIC.spotBlocked && HX.TRAFFIC.spotBlocked(sp.x, sp.z)) continue;
    const d = nearestPlayerD(sp.x, sp.z);
    if (pit ? d > 320 || !clearAt(sp.x, sp.z, 3) : d < 40 || d > 150 || !clearAt(sp.x, sp.z, 4.5) || seen(sp.x, sp.z)) continue;
    const c = HX.makeCar(pit ? 'race:racer:' + (i % 8) : spotModel(i), sp.x, sp.z, sp.h || 0);
    c.vspot = sp; sp.car = c; parked++;
  }
}
// one traffic car: follow its lane, stop for red lights and whatever is in front, honk, swerve, get going after a knock
function cruise(c, dt){
  const ai = c.ai, P = phys(c);
  if (c.wreck) { drive(c, 0, 0, true, dt); return; }
  if (ai.driverDead) { drive(c, 0, 0, false, dt); return; }      // shot through the glass: it rolls on, nobody steering
  ai.honkT -= dt;
  if (ai.stunT > 0) {
    // knocked: stop, collect yourself, give them a piece of your horn
    ai.stunT -= dt;
    drive(c, Math.abs(c.speed) > 1 ? -0.6 : 0, 0, Math.abs(c.speed) < 2, dt);
    if (ai.stunT <= 0) { if (ai.honkDue && near(c.pos.x, c.pos.z, 70)) honk(c, 0.8); ai.honkDue = false; if (Math.random() < 0.25 && c.hp < c.maxHp * 0.7) { ai.flee = rnd(8, 15); } relane(c); }
    return;
  }
  let prev = ai.prev, next = ai.next;
  if (!prev || !next || !prev.links) { relane(c); prev = ai.prev; next = ai.next; if (!prev || !next) { drive(c, 0, 0, true, dt); return; } }
  const R = HX.roads, edge = R.edgeOf(prev, next);
  const len = Math.hypot(next.x - prev.x, next.z - prev.z) || 1, ux = (next.x - prev.x) / len, uz = (next.z - prev.z) / len, lane = edge ? edge.lane || 3.5 : 3.5;
  // way off the road (a crash, a spin): find the road again
  const ox = c.pos.x - prev.x, oz = c.pos.z - prev.z, along = ox * ux + oz * uz, off = Math.abs(ox * -uz + oz * ux - lane);
  if (off > 14) { relane(c); return; }
  // choose the way on at the next crossing
  if (!ai.after || ai.afterOf !== next) {
    const opts = next.links.map(l => l.n).filter(n => n !== prev);
    ai.after = opts.length ? pickA(opts) : prev; ai.afterOf = next;
  }
  const after = ai.after, len2 = Math.hypot(after.x - next.x, after.z - next.z) || 1, vx2 = (after.x - next.x) / len2, vz2 = (after.z - next.z) / len2;
  const e2 = R.edgeOf(next, after), lane2 = e2 ? e2.lane || 3.5 : 3.5;
  const spd = Math.abs(c.speed), look = 6 + spd * 0.55;
  let tx, tz;
  const tAlong = along + look;
  if (tAlong < len - lane) { tx = prev.x + ux * tAlong - uz * (lane + ai.swerve); tz = prev.z + uz * tAlong + ux * (lane + ai.swerve); }
  else { const k = Math.max(0, tAlong - len + lane * 0.6); tx = next.x + vx2 * k - vz2 * lane2; tz = next.z + vz2 * k + vx2 * lane2; }
  // on to the next piece of road once we're through the crossing
  if (along > len - 1 || (along > len - lane * 1.6 && ((c.pos.x - next.x) * vx2 + (c.pos.z - next.z) * vz2) > -lane * 0.5)) { ai.prev = next; ai.next = after; ai.after = null; }
  // speed: the road's, slower for the turn coming up
  const base = (edge ? edge.speed || 11 : 11) * ai.pers * (ai.flee > 0 ? 1.35 : 1);
  const turn = Math.abs(wrap(Math.atan2(vx2, vz2) - Math.atan2(ux, uz)));
  const dNode = Math.max(0, len - along - lane);
  const vTurn = turn < 0.3 ? base : turn > 2.5 ? 4 : clamp(14 - turn * 5, 6, base);
  let vWant = Math.min(base, Math.sqrt(vTurn * vTurn + 2 * 4 * dNode));
  if (ai.flee > 0) ai.flee -= dt;
  // red light ahead (grid crossings): stop at the line (unless fleeing)
  if (HX.signal && next.i !== undefined && ai.flee <= 0) {
    const dn = len - along;
    if (dn < 18 && dn > 9 && !HX.signal(next.i, next.j, Math.abs(ux) > Math.abs(uz) ? 'x' : 'z')) vWant = Math.min(vWant, Math.max(0, (dn - 10) * 1.2));
  }
  // whatever is in front in our lane: keep a gap that grows with speed
  const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
  let blockD = Infinity, blocker = null;
  for (const o of HX.cars) {
    if (o === c) continue;
    const rx = o.pos.x - c.pos.x, rz = o.pos.z - c.pos.z;
    if (Math.abs(rx) > 40 || Math.abs(rz) > 40) continue;
    const ah = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx), oS = o.ph ? o.ph.S : null;
    if (ah > 0 && ah < 34 && side < 1.6 + (oS ? oS.hw : 1) + ai.swerve * 0) { const dd = ah - P.S.hl - (oS ? oS.hl : 2.2); if (dd < blockD) { blockD = dd; blocker = o; } }
  }
  for (const p of G().players) { if (p.car) continue; const rx = p.pos.x - c.pos.x, rz = p.pos.z - c.pos.z, ah = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx); if (ah > 0 && ah < 20 && side < 2.2) { const dd = ah - P.S.hl - 0.5; if (dd < blockD) { blockD = dd; blocker = p; } } }
  if (blockD < Infinity) {
    const oSpd = blocker && blocker.speed !== undefined && blocker.h !== undefined ? Math.max(0, (blocker.speed || 0) * Math.cos(wrap(blocker.h - c.h))) : 0;
    const gapV = Math.max(0, (blockD - 2.5) / 1.3) + oSpd * 0.6;
    vWant = Math.min(vWant, gapV);
    // about to rear-end something stopped: swerve if there's room
    if (blockD < 6 && spd > 7 && ai.swT <= 0) { ai.swerve = -2.6; ai.swT = 1.6; }
  }
  if (ai.swT > 0) { ai.swT -= dt; if (ai.swT <= 0) ai.swerve = 0; }
  // stuck behind something: honk, then go round it
  if (vWant < 0.5 && spd < 0.6 && blocker) {
    ai.waitT += dt;
    if (ai.waitT > 3 && ai.honkT <= 0 && near(c.pos.x, c.pos.z, 60)) { honk(c, ai.waitT > 6 ? 1 : 0.6); ai.honkT = rnd(2, 4); }
    if (ai.waitT > 7 && !(blocker.ai && blocker.ai.mode === 'cruise' && Math.abs(blocker.speed) < 0.5 && ai.waitT < 12)) { ai.swerve = -3.2; ai.swT = 3; ai.waitT = 3; }
  } else ai.waitT = Math.max(0, ai.waitT - dt * 2);
  const s = steer(c, tx, tz, vWant, dt, { noReverse: true, vCap: vWant });
  const stop = vWant < 0.4;
  drive(c, stop ? (spd > 0.5 ? -1 : 0) : s.thr, s.steer, stop && spd < 0.8, dt);
}
// find the lane we're nearest and carry on along it
function relane(c){
  const ai = c.ai, R = HX.roads; if (!R || !R.nearestRoad) return;
  const r = R.nearestRoad(c.pos.x, c.pos.z); if (!r || !r.e) { ai.prev = ai.next = null; return; }
  const e = r.e, fx = -Math.sin(c.h), fz = -Math.cos(c.h), ux = e.b.x - e.a.x, uz = e.b.z - e.a.z;
  if (ux * fx + uz * fz >= 0) { ai.prev = e.a; ai.next = e.b; } else { ai.prev = e.b; ai.next = e.a; }
  ai.after = null;
}
function honk(c, vol){
  if (!HX.tone || !HX.AC || !HX.AC.ctx) return;
  const d = nearestCamD(c.pos.x, c.pos.z); if (d > 70) return;
  const v = (vol || 0.7) * 0.07 * clamp(1 - d / 70, 0, 1);
  const big = c.ph && c.ph.S.m > 4000, bike = c.ph && c.ph.S.bike;
  const f1 = big ? 220 : bike ? 520 : 392, f2 = big ? 277 : bike ? 660 : 494, len = rnd(0.25, 0.5);
  HX.tone(f1, len, { type: 'square', vol: v }); HX.tone(f2, len, { type: 'square', vol: v * 0.8 });
}
function nearestCamD(x, z){ let bd = Infinity; for (const v of G().views || []) { const p = v.p && v.p.cam; if (p) { const d = Math.hypot(p.position.x - x, p.position.z - z); if (d < bd) bd = d; } } return bd; }

// ================================================================ sounds
const SND = {
  eng: null,
  ready(){
    const AC = HX.AC; if (!AC || !AC.ctx || !AC.master) return false;
    if (this.eng) return true;
    const c = AC.ctx;
    const o1 = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), g2 = c.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; f.type = 'lowpass'; f.frequency.value = 800; f.Q.value = 2; g.gain.value = 0; g2.gain.value = 0.35;
    o1.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(AC.master); o1.start(); o2.start();
    // the tyres: looping noise through a narrow band
    let sq = null;
    if (AC.noise) {
      const src = c.createBufferSource(), bf = c.createBiquadFilter(), sg = c.createGain();
      src.buffer = AC.noise; src.loop = true; bf.type = 'bandpass'; bf.frequency.value = 2700; bf.Q.value = 6; sg.gain.value = 0;
      src.connect(bf); bf.connect(sg); sg.connect(AC.master); src.start();
      sq = { src, bf, sg };
    }
    this.eng = { o1, o2, f, g, g2, sq, rpm: 900, gear: 0, shiftT: 0, type: null, car: null };
    return true;
  },
  // the engine of whatever this page's player is riding in: rpm from the speed through the gears
  tick(dt){
    if (!this.ready()) return;
    const E = this.eng, c0 = HX.AC.ctx, t = c0.currentTime;
    const g = G();
    let car = null;
    if (g.phase === 'play' && !g.paused) for (const p of g.players) if (isLocalP(p) && p.car && !p.car.wreck && p.car.pos.y > -0.5) { car = p.car; break; }
    if (!car || !car.ph) { E.g.gain.setTargetAtTime(0, t, 0.08); if (E.sq) E.sq.sg.gain.setTargetAtTime(0, t, 0.05); E.car = null; return; }
    const S = car.ph.S, en = S.eng;
    if (E.type !== en.type) { E.o1.type = en.type; E.type = en.type; }
    const spd = Math.abs(car.speed), thr = Math.abs(car.thrIn || 0), n = S.gears;
    // gears: shift up near the red line, down when it drops low
    const ratio = (k) => 1 / (S.vmax * Math.pow((k + 1) / n, 0.85));
    let gear = E.car === car ? E.gear : Math.max(0, Math.min(n - 1, Math.floor(spd / S.vmax * n)));
    let r = spd * ratio(gear);
    if (r > 0.93 && gear < n - 1) { gear++; E.shiftT = 0.14; }
    else if (r < 0.42 && gear > 0) { gear--; }
    r = spd * ratio(gear);
    E.gear = gear; E.car = car;
    // revving at a standstill / wheelspin
    let rpm = clamp(Math.max(r, thr * (spd < 4 ? 0.55 : 0.2) + (car.skid || 0) * 0.3), 0, 1.05);
    if (E.shiftT > 0) { E.shiftT -= dt; rpm *= 0.78; }
    E.rpm = damp(E.rpm, rpm, E.shiftT > 0 ? 25 : 10, dt);
    const fq = en.idle + (en.red - en.idle) * E.rpm;
    E.o1.frequency.setTargetAtTime(fq, t, 0.03); E.o2.frequency.setTargetAtTime(fq * 0.5, t, 0.03);
    E.f.frequency.setTargetAtTime(en.filt * (0.55 + E.rpm * 0.9) * (0.7 + thr * 0.4), t, 0.05);
    const vol = (0.035 + thr * 0.03 + E.rpm * 0.02) * en.vol * (E.shiftT > 0 ? 0.6 : 1);
    E.g.gain.setTargetAtTime(vol, t, 0.05);
    if (E.sq) {
      const s = car.skid || 0;
      E.sq.sg.gain.setTargetAtTime(s > 0.25 ? Math.min(0.12, (s - 0.2) * 0.16) : 0, t, 0.06);
      E.sq.bf.frequency.setTargetAtTime(2300 + spd * 25, t, 0.1);
    }
  },
  crash(impact, ratio, x, z){
    if (!HX.noise || !HX.AC || !HX.AC.ctx) return;
    const d = nearestCamD(x, z), k = clamp(1 - d / 80, 0, 1); if (k <= 0) return;
    const v = Math.min(1, impact / 25) * k;
    HX.noise(0.25 + v * 0.35, { vol: 0.15 + v * 0.45, freq: 180 + ratio * 200, type: 'lowpass' });
    HX.tone(70 + ratio * 40, 0.3, { type: 'sine', vol: 0.12 + v * 0.3, slide: 40 });
    if (impact > 9) { HX.noise(0.18, { vol: 0.12 * v + 0.04, freq: 2400, type: 'bandpass', q: 1.5, delay: 0.03 }); HX.tone(rnd(380, 520), 0.12, { type: 'square', vol: 0.03 * v, slide: 200, delay: 0.02 }); }
  },
  scrape(c, tv){ if (!HX.noise) return; const d = nearestCamD(c.pos.x, c.pos.z); if (d > 50) return; HX.noise(0.14, { vol: 0.08 * clamp(tv / 20, 0.3, 1) * (1 - d / 50), freq: 3200, type: 'bandpass', q: 3 }); },
  glass(x, z, v){ if (!HX.noise) return; const d = nearestCamD(x, z); if (d > 50) return; const k = (1 - d / 50) * (v || 1); HX.noise(0.3, { vol: 0.12 * k, freq: 5000, type: 'highpass' }); HX.tone(2600 + rnd(0, 800), 0.08, { type: 'triangle', vol: 0.03 * k, delay: 0.05 }); HX.tone(3400 + rnd(0, 600), 0.07, { type: 'triangle', vol: 0.025 * k, delay: 0.12 }); },
  splash(x, z){ if (!HX.noise) return; const d = nearestCamD(x, z); if (d > 80) return; const k = 1 - d / 80; HX.noise(0.9, { vol: 0.45 * k, freq: 700, type: 'lowpass' }); HX.noise(0.5, { vol: 0.2 * k, freq: 2400, type: 'bandpass', delay: 0.1 }); },
  prop(kind, v, x, z){
    if (!HX.noise || !HX.AC || !HX.AC.ctx) return;
    const d = nearestCamD(x, z); if (d > 60) return;
    const k = (1 - d / 60) * clamp(v, 0.3, 1);
    if (kind === 'metal') { HX.tone(rnd(260, 420), 0.35, { type: 'triangle', vol: 0.1 * k, slide: rnd(150, 220) }); HX.tone(rnd(900, 1300), 0.25, { type: 'sine', vol: 0.04 * k }); HX.noise(0.12, { vol: 0.15 * k, freq: 2000, type: 'bandpass' }); }
    else if (kind === 'wood') { HX.noise(0.22, { vol: 0.3 * k, freq: 600, type: 'lowpass' }); HX.tone(150, 0.12, { type: 'square', vol: 0.05 * k, slide: 90 }); HX.noise(0.08, { vol: 0.15 * k, freq: 1800, type: 'bandpass', delay: 0.06 }); }
    else if (kind === 'glass') this.glass(x, z, 1.4);
    else if (kind === 'water') { HX.noise(1.2, { vol: 0.2 * k, freq: 1800, type: 'bandpass', q: 0.6 }); HX.tone(180, 0.2, { type: 'triangle', vol: 0.06 * k, slide: 90 }); }
    else { HX.tone(rnd(200, 280), 0.12, { type: 'triangle', vol: 0.08 * k, slide: 120 }); HX.noise(0.1, { vol: 0.15 * k, freq: 900, type: 'bandpass' }); }
  }
};
function hornKey(e){
  if (e.code !== 'KeyH' || e.repeat) return;
  const g = HX && HX.G; if (!g || g.phase !== 'play') return;
  const p = g.players.find(q => q.ctrl === 'local' && q.car && q.seat === 0);
  if (!p) return;
  if (HX.initAudio) HX.initAudio();
  const c = p.car, big = c.ph && c.ph.S.m > 4000, bike = c.ph && c.ph.S.bike;
  HX.tone(big ? 220 : bike ? 520 : 392, 0.4, { type: 'square', vol: 0.06 }); HX.tone(big ? 277 : bike ? 660 : 494, 0.4, { type: 'square', vol: 0.05 });
  HX.fire('horn', { car: c, by: p });
}

// ================================================================ street props
// kinds: shape c (circle r) or b (box hl x hw, turned by yaw); h height; m kg; brk: the speed (m/s) it gives at;
// snap: bend-kinds break off above this; mode: bend | topple | burst | fly | splinter | shatter; slow: extra
// share of the car's speed it takes; snd: the sound it makes; foot: a smaller box for people on foot
const PK = {
  stopSign:   { s: 'c', r: 0.14, h: 2.65, m: 18, brk: 2.5, snap: 11, mode: 'bend', snd: 'metal', chunks: [0xd8342a, 0x9aa0a8] },
  streetSign: { s: 'c', r: 0.14, h: 3.15, m: 22, brk: 2.5, snap: 12, mode: 'bend', snd: 'metal', chunks: [0x2f7a4a, 0x9aa0a8] },
  lamp:       { s: 'c', r: 0.22, h: 5.6, m: 160, brk: 6, mode: 'topple', snd: 'metal', slow: 0.22, chunks: [0x2e4a3c] },
  hydrant:    { s: 'c', r: 0.26, h: 0.75, m: 90, brk: 5, mode: 'burst', snd: 'metal', slow: 0.15, chunks: [0xd8342a] },
  meter:      { s: 'c', r: 0.12, h: 1.45, m: 20, brk: 2, mode: 'fly', snd: 'metal', chunks: [0x55606e] },
  bin:        { s: 'c', r: 0.32, h: 1.0, m: 14, brk: 1.2, mode: 'fly', snd: 'plastic', bits: [0x7a5a3a, 0xf4f1ea, 0x6aa84a, 0xd8c8a0] },
  newsBox:    { s: 'b', hl: 0.23, hw: 0.26, h: 1.05, m: 30, brk: 2, mode: 'fly', snd: 'metal', bits: [0xf4f1ea, 0xe8e4dc, 0xffffff] },
  bench:      { s: 'b', hl: 0.32, hw: 0.92, h: 0.9, m: 40, brk: 2.5, mode: 'splinter', snd: 'wood', chunks: [0xb07a46, 0xa06a3a, 0x2a2c30] },
  mailbox:    { s: 'b', hl: 0.28, hw: 0.28, h: 1.25, m: 45, brk: 3, mode: 'fly', snd: 'metal', bits: [0xf4f1ea, 0xf6e8c8, 0xffffff] },
  cone:       { s: 'c', r: 0.22, h: 0.7, m: 3, brk: 0.3, mode: 'fly', snd: 'plastic', light: true },
  barrier:    { s: 'b', hl: 0.22, hw: 0.82, h: 1.05, m: 20, brk: 1.5, mode: 'fly', snd: 'wood', chunks: [0xd8342a, 0xf4f4f0] },
  busStop:    { s: 'b', hl: 0.72, hw: 1.65, h: 2.55, m: 220, brk: 7, mode: 'shatter', snd: 'glass', slow: 0.28, foot: { hl: 0.06, hw: 1.62, oz: -0.66 }, chunks: [0x55585f, 0x9ec8dc, 0xb07a46] },
  fence:      { s: 'b', hl: 0.08, hw: 1.0, h: 1.0, m: 25, brk: 2, mode: 'splinter', snd: 'wood', chunks: [0xf2efe4, 0xe4e0d4] },
  sapling:    { s: 'c', r: 0.14, h: 3.2, m: 25, brk: 3, snap: 13, mode: 'bend', snd: 'wood', chunks: [0x7a5230, 0x5aa84a] }
};
const PROPS = [];                 // every prop (fence segments one by one)
const PGRID = new Map(), PCELL = 8;
const KM = {};                    // kind -> { mesh, list, cap, dirty, geo, cy }
let PMAT = null, PATLAS = null;
const pkey = (i, j) => (i + 4096) * 8192 + (j + 4096);
function pgridAdd(p){
  const r = p.rad, i0 = Math.floor((p.x - r) / PCELL), i1 = Math.floor((p.x + r) / PCELL), j0 = Math.floor((p.z - r) / PCELL), j1 = Math.floor((p.z + r) / PCELL);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = pkey(i, j); let l = PGRID.get(k); if (!l) PGRID.set(k, l = []); l.push(p); }
}
let pstamp = 0;
const pnear = [];
function propsNear(x, z, r){
  pstamp++; pnear.length = 0;
  const i0 = Math.floor((x - r) / PCELL), i1 = Math.floor((x + r) / PCELL), j0 = Math.floor((z - r) / PCELL), j1 = Math.floor((z + r) / PCELL);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const l = PGRID.get(pkey(i, j)); if (l) for (const p of l) if (p.st !== pstamp) { p.st = pstamp; pnear.push(p); } }
  return pnear;
}
// add(kind, x, z, yaw, opts) -> handle. yaw turns the prop's front (+z: a sign's face, a bench's seat side, the
// open side of a bus stop, where a lamp's arm reaches) to (sin yaw, cos yaw). handle.onBreak(handle) is called
// when it breaks (handle.onRepair when it's put back, out of sight, a while later).
function addProp(kind, x, z, yaw, opts){
  const K = PK[kind]; if (!K) { console.warn('HX.props: unknown kind ' + kind); return null; }
  yaw = yaw || 0; opts = opts || {};
  if (kind === 'fence') {
    const len = Math.max(0.5, +opts.len || 2), n = Math.max(1, Math.round(len / 2)), seg = len / n, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const h = { kind, x, z, yaw, segs: [], broken: false, onBreak: null, onRepair: null };
    for (let i = 0; i < n; i++) { const o = (i + 0.5) * seg - len / 2; const p = newProp(kind, K, x + cs * o, z - sn * o, yaw, seg / 2); p.parent = h; h.segs.push(p); }
    return h;
  }
  return newProp(kind, K, x, z, yaw, 0);
}
function newProp(kind, K, x, z, yaw, segHalf){
  const p = { id: PROPS.length, kind, K, x, z, yaw, cs: Math.cos(yaw), sn: Math.sin(yaw), sx: segHalf ? segHalf : 1, state: 0, broken: false,
    hl: K.hl || 0, hw: segHalf ? segHalf : K.hw || 0, r: K.r || 0, rad: K.s === 'c' ? K.r : Math.hypot(K.hl, segHalf || K.hw), ii: -1,
    bend: 0, bendT: 0, bax: 0, baz: 0, body: null, brokeT: 0, onBreak: null, onRepair: null, parent: null, st: 0 };
  PROPS.push(p); pgridAdd(p);
  const km = kmOf(kind); p.ii = km.list.length; km.list.push(p); km.dirty = true;
  return p;
}
function kmOf(kind){ return KM[kind] || (KM[kind] = { mesh: null, list: [], cap: 0, dirty: false, geo: null, cy: 0, pts: null }); }
const PSET = { all: () => PROPS };
// take a prop away for good (js/endless.js: its chunk is thrown away): out of the grid, out of its kind's instances
function removeProp(h){
  for (const p of (h && h.segs) || [h]) {
    if (!p || p.gone) continue;
    p.gone = true; p.state = 3;
    const r = p.rad, i0 = Math.floor((p.x - r) / PCELL), i1 = Math.floor((p.x + r) / PCELL), j0 = Math.floor((p.z - r) / PCELL), j1 = Math.floor((p.z + r) / PCELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = pkey(i, j), l = PGRID.get(k); if (!l) continue; const q = l.indexOf(p); if (q >= 0) l.splice(q, 1); if (!l.length) PGRID.delete(k); }
    const km = KM[p.kind];
    if (km && p.ii >= 0) { const last = km.list[km.list.length - 1]; if (last !== p) { km.list[p.ii] = last; last.ii = p.ii; } km.list.pop(); p.ii = -1; km.dirty = true; }
    if (p.body) { const b = p.body; p.body = null; b.prop = null; const i = BODIES.indexOf(b); if (i >= 0) BODIES.splice(i, 1); }
  }
}
// ---- the props' look: one merged, vertex-coloured geometry per kind, one InstancedMesh per kind
function propAtlas(){
  if (PATLAS) return PATLAS;
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 512, 256);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  // stop sign face (0,0)-(128,128): red, white border, STOP
  const oct = (cx, cy, r) => { x.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; x.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } x.closePath(); };
  x.fillStyle = '#f4f4f0'; x.fillRect(0, 0, 128, 128);
  x.fillStyle = '#c8262a'; oct(64, 64, 64); x.fill(); x.fillStyle = '#f4f4f0'; oct(64, 64, 58); x.fill(); x.fillStyle = '#c8262a'; oct(64, 64, 54); x.fill();
  x.fillStyle = '#ffffff'; x.font = 'bold 34px system-ui, sans-serif'; x.fillText('STOP', 64, 66);
  // street names (128,0)-(256,32) and (128,32)-(256,64)
  for (const [y, t] of [[0, 'ACORN AVE'], [32, 'OAK ST'], [64, 'BIRCH RD'], [96, 'PINE ST']]) { x.fillStyle = '#2f7a4a'; x.fillRect(128, y, 128, 32); x.strokeStyle = '#f4f4f0'; x.lineWidth = 2; x.strokeRect(131, y + 3, 122, 26); x.fillStyle = '#f4f4f0'; x.font = 'bold 17px system-ui, sans-serif'; x.fillText(t, 192, y + 17); }
  // newspaper (256,0)-(384,128)
  x.fillStyle = '#f2efe6'; x.fillRect(256, 0, 128, 128); x.fillStyle = '#1b1c20'; x.font = 'bold 15px Georgia, serif'; x.fillText('THE DAILY NUT', 320, 16);
  x.fillRect(264, 26, 112, 2); x.font = 'bold 13px Georgia, serif'; x.fillText('BANK ROBBED?', 320, 42);
  x.fillStyle = '#8a8478'; x.fillRect(266, 54, 50, 40); for (let i = 0; i < 6; i++) x.fillRect(322, 56 + i * 7, 52, 3); for (let i = 0; i < 4; i++) x.fillRect(266, 100 + i * 7, 108, 3);
  // MAIL (384,0)-(512,128)
  x.fillStyle = '#2a4fa0'; x.fillRect(384, 0, 128, 128); x.fillStyle = '#f4f1ea'; x.font = 'bold 34px system-ui, sans-serif'; x.fillText('MAIL', 448, 40);
  x.fillStyle = '#f4f1ea'; x.fillRect(414, 64, 68, 44); x.strokeStyle = '#2a4fa0'; x.lineWidth = 3; x.beginPath(); x.moveTo(414, 64); x.lineTo(448, 90); x.lineTo(482, 64); x.stroke();
  // bus stop ad (0,128)-(256,256): Nutty Buns
  x.fillStyle = '#f7ecd6'; x.fillRect(0, 128, 256, 128); x.fillStyle = '#c8803c'; x.beginPath(); x.ellipse(70, 200, 46, 32, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#e0a860'; x.beginPath(); x.ellipse(64, 190, 32, 16, -0.2, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#7a3a1a'; x.font = 'bold 30px Georgia, serif'; x.fillText('Nutty', 178, 176); x.fillText('Buns', 186, 210); x.font = 'italic 13px system-ui'; x.fillText('warm at the next stop', 172, 236);
  // BUS sign (256,128)-(384,256)
  x.fillStyle = '#f4f4f0'; x.fillRect(256, 128, 128, 128); x.fillStyle = '#2f8f5a'; x.beginPath(); x.arc(320, 192, 58, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#f4f4f0'; x.font = 'bold 40px system-ui, sans-serif'; x.fillText('BUS', 320, 194);
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.anisotropy = 4;
  return (PATLAS = t);
}
const AT = (x0, y0, x1, y1) => [x0 / 512, 1 - y1 / 256, x1 / 512, 1 - y0 / 256];
const WHITE = [0.995, 0.005, 0.999, 0.009];
function pgeo(parts){
  // parts: [geometry (already placed), hex, uvRect|null]; merge into one non-indexed, vertex-coloured geometry
  let n = 0; const list = [];
  for (const [g0, hex, uv] of parts) { const g = g0.index ? g0.toNonIndexed() : g0; if (!g.attributes.normal) g.computeVertexNormals(); list.push([g, hex, uv]); n += g.attributes.position.count; }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  const C = new T.Color(); let o = 0;
  for (const [g, hex, uv] of list) {
    const c = g.attributes.position.count; pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
    C.setHex(hex).convertSRGBToLinear();
    const U = g.attributes.uv ? g.attributes.uv.array : null, r = uv || WHITE;
    for (let i = 0; i < c; i++) {
      col[(o + i) * 3] = C.r; col[(o + i) * 3 + 1] = C.g; col[(o + i) * 3 + 2] = C.b;
      const u = uv && U ? U[i * 2] : 0.5, v = uv && U ? U[i * 2 + 1] : 0.5;
      uvs[(o + i) * 2] = r[0] + u * (r[2] - r[0]); uvs[(o + i) * 2 + 1] = r[1] + v * (r[3] - r[1]);
    }
    o += c;
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.BufferAttribute(pos, 3)); out.setAttribute('normal', new T.BufferAttribute(nor, 3));
  out.setAttribute('color', new T.BufferAttribute(col, 3)); out.setAttribute('uv', new T.BufferAttribute(uvs, 2));
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}
function P_(g, x, y, z, rx, ry, rz){ g.rotateX(rx || 0); g.rotateY(ry || 0); g.rotateZ(rz || 0); g.translate(x || 0, y || 0, z || 0); return g; }
const Bx = (w, h, d) => new T.BoxGeometry(w, h, d), Cy = (a, b, h, s) => new T.CylinderGeometry(a, b, h, s || 8), Sp = (r, a, b) => new T.SphereGeometry(r, a || 8, b || 6);
// a flat shape facing +z, its uv from its own extent (for the textured faces)
function flat(shape){ const g = new T.ShapeGeometry(shape); g.computeBoundingBox(); const bb = g.boundingBox, P = g.attributes.position.array, U = g.attributes.uv.array; for (let i = 0; i < U.length / 2; i++) { U[i * 2] = (P[i * 3] - bb.min.x) / (bb.max.x - bb.min.x); U[i * 2 + 1] = (P[i * 3 + 1] - bb.min.y) / (bb.max.y - bb.min.y); } return g; }
function octShape(r){ const s = new T.Shape(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; if (i) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(Math.cos(a) * r, Math.sin(a) * r); } s.closePath(); return s; }
function propGeo(kind){
  const L = [], add = (g, hex, uv) => L.push([g, hex, uv]);
  const GREYP = 0x9aa0a8;
  if (kind === 'stopSign') {
    add(P_(Cy(0.045, 0.05, 2.3), 0, 1.15, 0), GREYP);
    add(P_(flat(octShape(0.36)), 0, 2.25, 0.05), 0xffffff, AT(0, 0, 128, 128));
    add(P_(flat(octShape(0.37)), 0, 2.25, 0.03, 0, Math.PI), 0x8a8e96);
    add(P_(Bx(0.1, 0.14, 0.06), 0, 2.25, 0.01), 0x6a6e76);
  } else if (kind === 'streetSign') {
    add(P_(Cy(0.045, 0.05, 2.95), 0, 1.47, 0), 0x2f5a3a);
    add(P_(Sp(0.06), 0, 2.98, 0), 0x2f5a3a);
    for (const [y, ry, k] of [[2.72, 0, 0], [2.92, Math.PI / 2, 1]]) {
      add(P_(Bx(0.92, 0.2, 0.025), 0, y, 0, 0, ry), 0x2f7a4a);
      for (const s of [-1, 1]) add(P_(new T.PlaneGeometry(0.9, 0.18), 0, y, 0, 0, ry + (s < 0 ? Math.PI : 0)).translate(Math.sin(ry) * 0.014 * s, 0, Math.cos(ry) * 0.014 * s), 0xffffff, AT(128, k * 32 + (s < 0 ? 64 : 0), 256, k * 32 + 32 + (s < 0 ? 64 : 0)));
    }
  } else if (kind === 'lamp') {
    add(P_(Cy(0.17, 0.24, 0.5, 10), 0, 0.25, 0), 0x2e4a3c);
    add(P_(Cy(0.21, 0.21, 0.06, 10), 0, 0.52, 0), 0x3a5a48);
    add(P_(Cy(0.065, 0.09, 4.9, 8), 0, 2.95, 0), 0x2e4a3c);
    add(P_(Cy(0.1, 0.1, 0.12, 8), 0, 5.35, 0), 0x3a5a48);
    add(P_(Bx(0.1, 0.09, 1.1), 0, 5.42, 0.5), 0x2e4a3c);
    add(P_(Bx(0.05, 0.3, 0.05), 0, 5.25, 0.18, -0.7), 0x2e4a3c);
    add(P_(Bx(0.46, 0.16, 0.32), 0, 5.36, 1.05), 0x2a3a32);
    add(P_(Bx(0.4, 0.04, 0.26), 0, 5.27, 1.05), 0xfff2c8);
  } else if (kind === 'hydrant') {
    add(P_(Cy(0.17, 0.19, 0.08, 10), 0, 0.04, 0), 0xb82a24);
    add(P_(Cy(0.13, 0.14, 0.5, 10), 0, 0.33, 0), 0xd8342a);
    add(P_(Cy(0.15, 0.15, 0.05, 10), 0, 0.56, 0), 0xb82a24);
    add(P_(new T.SphereGeometry(0.13, 10, 6, 0, TAU, 0, Math.PI / 2), 0, 0.58, 0), 0xd8342a);
    add(P_(Cy(0.03, 0.04, 0.06, 6), 0, 0.73, 0), 0xe8b84a);
    for (const s of [-1, 1]) add(P_(Cy(0.05, 0.05, 0.12, 8), s * 0.15, 0.4, 0, 0, 0, Math.PI / 2), 0xe8b84a);
    add(P_(Cy(0.065, 0.065, 0.12, 8), 0, 0.38, 0.15, Math.PI / 2), 0xe8b84a);
  } else if (kind === 'meter') {
    add(P_(Cy(0.035, 0.04, 1.12, 6), 0, 0.56, 0), 0x55585f);
    add(P_(Bx(0.2, 0.3, 0.15), 0, 1.26, 0), 0x55606e);
    add(P_(new T.SphereGeometry(0.1, 8, 6, 0, TAU, 0, Math.PI / 2), 0, 1.41, 0), 0x55606e);
    add(P_(Bx(0.14, 0.1, 0.01), 0, 1.3, 0.08), 0xdfe8ee);
    add(P_(Bx(0.06, 0.04, 0.012), 0.03, 1.31, 0.085), 0xd8342a);
    add(P_(Bx(0.04, 0.06, 0.01), 0, 1.17, 0.078), 0x1c1e22);
  } else if (kind === 'bin') {
    add(P_(Cy(0.3, 0.26, 0.86, 12), 0, 0.43, 0), 0x3f7a4a);
    for (const y of [0.2, 0.7]) add(P_(Cy(0.305, 0.3, 0.04, 12), 0, y, 0), 0x2f5a3a);
    add(P_(Cy(0.33, 0.33, 0.06, 12), 0, 0.89, 0), 0x2f5a3a);
    add(P_(Bx(0.2, 0.04, 0.05), 0, 0.95, 0), 0x2a2c30);
  } else if (kind === 'newsBox') {
    for (const s of [-1, 1]) for (const t of [-1, 1]) add(P_(Bx(0.04, 0.3, 0.04), s * 0.2, 0.15, t * 0.17), 0x2a2c30);
    add(P_(Bx(0.5, 0.7, 0.42), 0, 0.65, 0), 0x2f6fd0);
    add(P_(new T.PlaneGeometry(0.36, 0.36), 0, 0.72, 0.212), 0xffffff, AT(256, 0, 384, 128));
    add(P_(Bx(0.5, 0.1, 0.46), 0, 1.03, -0.02, -0.25), 0x2a58b0);
    add(P_(Bx(0.08, 0.05, 0.02), 0.14, 0.96, 0.22), 0xc8ccd2);
  } else if (kind === 'bench') {
    for (const s of [-1, 1]) { add(P_(Bx(0.06, 0.45, 0.06), s * 0.78, 0.22, 0.15), 0x2a2c30); add(P_(Bx(0.06, 0.85, 0.06), s * 0.78, 0.42, -0.2, -0.12), 0x2a2c30); add(P_(Bx(0.06, 0.05, 0.42), s * 0.78, 0.44, 0.0), 0x2a2c30); }
    for (let i = 0; i < 3; i++) add(P_(Bx(1.84, 0.045, 0.12), 0, 0.47, -0.12 + i * 0.14), i % 2 ? 0xa06a3a : 0xb07a46);
    for (let i = 0; i < 2; i++) add(P_(Bx(1.84, 0.12, 0.04), 0, 0.64 + i * 0.17, -0.24 - i * 0.02, -0.12), i % 2 ? 0xa06a3a : 0xb07a46);
  } else if (kind === 'mailbox') {
    for (const s of [-1, 1]) add(P_(Bx(0.06, 0.5, 0.36), s * 0.2, 0.25, 0), 0x223f80);
    add(P_(Bx(0.5, 0.6, 0.5), 0, 0.8, 0), 0x2a4fa0);
    add(P_(new T.CylinderGeometry(0.25, 0.25, 0.5, 12, 1, false, 0, Math.PI), 0, 1.1, 0, 0, 0, Math.PI / 2).rotateY(Math.PI / 2).translate(0, 0, 0), 0x2a4fa0);
    add(P_(Bx(0.3, 0.035, 0.02), 0, 1.0, 0.255), 0x1c1e22);
    add(P_(new T.PlaneGeometry(0.4, 0.4), 0, 0.72, 0.252), 0xffffff, AT(384, 0, 512, 128));
  } else if (kind === 'cone') {
    add(P_(Bx(0.42, 0.04, 0.42), 0, 0.02, 0), 0x1c1e22);
    add(P_(new T.ConeGeometry(0.19, 0.64, 10), 0, 0.36, 0), 0xf26a1c);
    add(P_(Cy(0.122, 0.135, 0.09, 10), 0, 0.37, 0), 0xf4f4f0);
  } else if (kind === 'barrier') {
    for (const s of [-1, 1]) for (const t of [-1, 1]) add(P_(Bx(0.05, 1.0, 0.05), s * 0.7, 0.48, t * 0.12, t * 0.2), 0x55585f);
    for (const y of [0.88, 0.5]) for (let i = 0; i < 8; i++) add(P_(Bx(0.2, 0.18, 0.03), -0.7 + i * 0.2, y, 0.03), i % 2 ? 0xf4f4f0 : 0xd8342a);
    add(P_(Bx(0.1, 0.1, 0.1), 0.6, 1.03, 0), 0x2a2c30); add(P_(Sp(0.06), 0.6, 1.11, 0), 0xffb02a);
  } else if (kind === 'busStop') {
    for (const s of [-1, 1]) for (const t of [-1, 1]) add(P_(Bx(0.08, 2.4, 0.08), s * 1.58, 1.2, t * 0.62), 0x55585f);
    add(P_(Bx(3.36, 0.1, 1.56), 0, 2.45, 0, 0.06), 0x3a3c40);
    add(P_(Bx(3.3, 0.05, 1.5), 0, 2.52, 0, 0.06), 0x2f8f5a);
    add(P_(Bx(3.08, 1.7, 0.03), 0, 1.25, -0.64), 0x9ec8dc);
    add(P_(Bx(0.03, 1.7, 1.0), -1.58, 1.25, -0.1), 0x9ec8dc);
    add(P_(new T.PlaneGeometry(1.3, 0.66), 0.75, 1.3, -0.62), 0xffffff, AT(0, 128, 256, 256));
    add(P_(new T.PlaneGeometry(1.3, 0.66), 0.75, 1.3, -0.66, 0, Math.PI), 0xffffff, AT(0, 128, 256, 256));
    add(P_(Bx(1.8, 0.05, 0.36), -0.4, 0.48, -0.42), 0xb07a46);
    for (const s of [-1, 1]) add(P_(Bx(0.05, 0.48, 0.3), -0.4 + s * 0.8, 0.24, -0.42), 0x2a2c30);
    add(P_(new T.CircleGeometry(0.3, 16), 1.58, 2.2, 0.66), 0xffffff, AT(256, 128, 384, 256));
  } else if (kind === 'fence') {
    for (const s of [-1, 1]) add(P_(Bx(0.1, 1.05, 0.1), s * 0.95, 0.52, 0), 0xe4e0d4);
    for (const y of [0.32, 0.74]) add(P_(Bx(2.0, 0.07, 0.04), 0, y, -0.04), 0xe4e0d4);
    for (let i = 0; i < 8; i++) { add(P_(Bx(0.13, 0.82, 0.03), -0.84 + i * 0.24, 0.5, 0.0), 0xf2efe4); add(P_(new T.ConeGeometry(0.092, 0.1, 4), -0.84 + i * 0.24, 0.96, 0.0, 0, Math.PI / 4).scale(1, 1, 0.33), 0xf2efe4); }
  } else if (kind === 'sapling') {
    add(P_(Cy(0.045, 0.07, 1.9, 6), 0, 0.95, 0), 0x7a5230);
    add(P_(new T.IcosahedronGeometry(0.72, 0), 0, 2.35, 0), 0x5aa84a);
    add(P_(new T.IcosahedronGeometry(0.5, 0), 0.25, 2.8, 0.1), 0x6cba54);
    add(P_(new T.IcosahedronGeometry(0.45, 0), -0.3, 2.1, -0.15), 0x4f9a42);
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; add(P_(Bx(0.035, 0.7, 0.035), Math.cos(a) * 0.22, 0.35, Math.sin(a) * 0.22, 0, 0, 0), 0xa88a5a); }
  }
  return pgeo(L);
}
function propMesh(kind){
  const km = kmOf(kind);
  if (!km.geo) {
    km.geo = propGeo(kind);
    const bb = km.geo.boundingBox; km.cy = (bb.min.y + bb.max.y) / 2;
    const sz = new T.Vector3(); bb.getSize(sz); km.size = sz;
    km.pts = boxPts(sz.x, sz.y, sz.z);
    km.cx = (bb.min.x + bb.max.x) / 2; km.cz = (bb.min.z + bb.max.z) / 2;
  }
  if (!PMAT) PMAT = new T.MeshStandardMaterial({ vertexColors: true, map: propAtlas(), roughness: 0.68, metalness: 0.05, flatShading: true });
  if (km.mesh && km.cap >= km.list.length) return km;
  if (km.mesh) { HX.scene.remove(km.mesh); km.mesh.dispose && km.mesh.dispose(); }
  const cap = Math.max(16, Math.pow(2, Math.ceil(Math.log2(km.list.length + 1))));
  const m = new T.InstancedMesh(km.geo, PMAT, cap);
  m.frustumCulled = false; m.castShadow = kind !== 'cone' && kind !== 'fence'; m.receiveShadow = true;
  m.count = km.list.length;
  km.mesh = m; km.cap = cap;
  HX.scene.add(m);
  for (const p of km.list) propMatrix(p);
  m.instanceMatrix.needsUpdate = true;
  return km;
}
const _pq = { q: null, e: null, p: null, s: null, ax: null, q2: null };
function propMatrix(p){
  const km = KM[p.kind]; if (!km || !km.mesh) return;
  if (p.state === 3) { km.mesh.setMatrixAt(p.ii, ZERO_M); km.mesh.instanceMatrix.needsUpdate = true; return; }
  if (p.body) return;
  _pq.q.setFromAxisAngle(_pq.ax.set(0, 1, 0), p.yaw);
  if (p.bend > 0) { _pq.q2.setFromAxisAngle(_pq.ax.set(p.bax, 0, p.baz), p.bend); _pq.q.premultiply(_pq.q2); }
  _pq.p.set(p.x, 0, p.z); _pq.s.set(p.sx, 1, 1);
  _m4.compose(_pq.p, _pq.q, _pq.s);
  km.mesh.setMatrixAt(p.ii, _m4); km.mesh.instanceMatrix.needsUpdate = true;
}
const _off = { v: null };
function propMatrixFromBody(p, b){
  const km = KM[p.kind]; if (!km || !km.mesh) return;
  // the body sits at the prop's centre: the instance's origin (its foot) is below it
  _off.v.set(-km.cx * p.sx, -km.cy, -km.cz).applyQuaternion(b.q);
  _pq.p.copy(b.p).add(_off.v); _pq.s.set(p.sx * Math.max(0.001, b.fade), Math.max(0.001, b.fade), Math.max(0.001, b.fade));
  _m4.compose(_pq.p, b.q, _pq.s);
  km.mesh.setMatrixAt(p.ii, _m4); km.mesh.instanceMatrix.needsUpdate = true;
}
// ---- hits: cars against props
const PB = { x: 0, z: 0, fx: 0, fz: 0, rx: 0, rz: 0, hl: 0, hw: 0 };
function propBox(p, K){
  // a box prop: its local x is the long side (hw), local z the depth (hl); forward axis = its +z turned by yaw
  PB.x = p.x; PB.z = p.z; PB.fx = p.sn; PB.fz = p.cs; PB.rx = p.cs; PB.rz = -p.sn; PB.hl = p.hl; PB.hw = p.hw;
  return PB;
}
function propsVsCars(dt){
  if (!PROPS.length) return;
  const cars = HX.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i], P = c.ph; if (!P || c.pos.y < -0.5 || c.pos.y > 1.6) continue;        // (sunk, or flying over)
    const S = P.S, list = propsNear(c.pos.x, c.pos.z, S.R + 0.6);
    if (!list.length) continue;
    boxOf(c, CB);
    for (let k = 0; k < list.length; k++) {
      const p = list[k];
      if (p.state >= 2) continue;
      const K = p.K;
      let hit;
      if (K.s === 'c') hit = satCircle(CB, p.x, p.z, p.r);
      else hit = sat(CB, propBox(p, K));
      if (!hit) continue;
      const nx = CT.nx, nz = CT.nz, px = CT.px, pz = CT.pz;
      // how hard the car meets it (its velocity at the contact, into the prop)
      const rx = px - c.pos.x, rz = pz - c.pos.z;
      const vx = P.vx + P.w * rz, vz = P.vz - P.w * rx, vn = vx * nx + vz * nz;
      const brk = p.state === 1 ? Math.min(K.brk, 3) : K.brk;
      if (vn > brk) {
        breakProp(p, vx, vz, vn, c, px, pz);
        if (!c.remote) {
          // it takes some of the car's speed with it
          const take = Math.min(0.75, K.m / (S.m + K.m) * 1.3 + (K.slow || 0)) * (S.bike ? 1.5 : 1);
          P.vx -= nx * vn * take; P.vz -= nz * vn * take;
          if (K.m > 60 || S.bike) note(c, P, null, vn * take, vn * take, px, pz, nx, nz, 'prop');
        }
      } else if (!c.remote) {
        // too slow to knock it over: it's as good as a wall
        resolve(c, P, null, null, nx, nz, px, pz, CT.depth, 0.1, 0.3, 1.0);
        boxOf(c, CB);
      }
    }
  }
}
// people on foot don't walk through standing props
function propsPush(pos, r){
  if (!PROPS.length) return;
  const list = propsNear(pos.x, pos.z, r + 1.8);
  for (let k = 0; k < list.length; k++) {
    const p = list[k]; if (p.state >= 2) continue;
    const K = p.K;
    if (K.s === 'c') {
      if (p.state === 1 && p.bend > 0.9) continue;
      const dx = pos.x - p.x, dz = pos.z - p.z, d = Math.hypot(dx, dz), m = p.r + r;
      if (d < m && d > 1e-4) { pos.x = p.x + dx / d * m; pos.z = p.z + dz / d * m; }
      continue;
    }
    if (K.light) continue;
    const B = propBox(p, K);
    if (K.foot) { B.x += p.sn * K.foot.oz; B.z += p.cs * K.foot.oz; B.hl = K.foot.hl; B.hw = K.foot.hw; }
    const dx = pos.x - B.x, dz = pos.z - B.z;
    let lf = dx * B.fx + dz * B.fz, lr = dx * B.rx + dz * B.rz;
    const ef = B.hl + r - Math.abs(lf), er = B.hw + r - Math.abs(lr);
    if (ef <= 0 || er <= 0) continue;
    if (ef < er) lf = sgn(lf) * (B.hl + r); else lr = sgn(lr) * (B.hw + r);
    pos.x = B.x + B.fx * lf + B.rx * lr; pos.z = B.z + B.fz * lf + B.rz * lr;
  }
}
const BROKE = [];   // recent breaks, for the other page: [id, dir (deg), speed, time]
const GEYSERS = [];
function breakProp(p, vx, vz, vn, by, px, pz, fromNet){
  const K = p.K, sp = Math.hypot(vx, vz) || 1, dx = vx / sp, dz = vz / sp;
  const loud = near(p.x, p.z, 70);
  if (!fromNet && G().host) BROKE.push([p.id, Math.round(Math.atan2(dx, dz) * 57.3), Math.round(vn), HX.time]);
  if (!fromNet && p.state === 0) HX.fire('propbreak', { kind: p.kind, pos: new T.Vector3(p.x, 0, p.z), by: by || null, prop: p.parent || p });
  // bend-kinds bend first; only a hard hit (or a second one) snaps them off
  if (K.mode === 'bend' && (vn < K.snap && p.state === 0)) {
    p.state = 1; p.bax = dz; p.baz = -dx; p.bendT = Math.min(1.45, 0.45 + vn * 0.1);
    if (loud) SND.prop(K.snd, vn / 12, p.x, p.z);
    if (loud) sparks(p.x, 0.4, p.z, 3, vn);
    return;
  }
  const wasIntact = p.state === 0;
  p.state = 2; p.broken = true; p.brokeT = HX.time;
  if (p.parent) { if (!p.parent.broken) { p.parent.broken = true; callBreak(p.parent); } } else callBreak(p);
  if (loud) SND.prop(K.snd, vn / 12, p.x, p.z);
  const km = KM[p.kind];
  if (K.mode === 'splinter' || K.mode === 'shatter') {
    p.state = 3; propMatrix(p);
    if (!loud) return;
    const n = low() ? 4 : K.mode === 'shatter' ? 9 : 7, cs = p.cs, sn = p.sn;
    for (let i = 0; i < n; i++) {
      const o = rnd(-1, 1) * p.hw, x = p.x + cs * o, z = p.z - sn * o, hex = pickA(K.chunks);
      const long = K.mode === 'splinter' ? rnd(0.4, 0.9) : rnd(0.3, 1.2);
      chunk(x, rnd(0.3, 0.9), z, long, rnd(0.04, 0.1), rnd(0.06, 0.16), hex, vx * rnd(0.5, 1.0) + rnd(-1.5, 1.5), rnd(2, 5), vz * rnd(0.5, 1.0) + rnd(-1.5, 1.5), rnd(6, 10));
    }
    if (K.mode === 'shatter' && HX.burst) { HX.burst(new T.Vector3(p.x, 1.4, p.z), low() ? 14 : 30, [0xd8ecf6, 0xffffff, 0x9ec8dc], 5, 0.06, 1.0, -12, 0.4); SND.glass(p.x, p.z, 1.6); }
    return;
  }
  // the whole thing comes loose and flies (or topples)
  const sz = km.size, m = K.m;
  const b = body({ kind: 'prop', prop: p, m, iI: 1 / (m * (sz.x * sz.x + sz.y * sz.y + sz.z * sz.z) / 12 + 0.01), pts: km.pts.map(v => v.clone().multiply(new T.Vector3(p.sx, 1, 1))), e: 0.25, mu: 0.6, life: 1e9, r: sz.length() / 2 });
  p.body = b;
  // its centre, where it stands (or leans)
  const q0 = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), p.yaw);
  if (p.bend > 0) q0.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(p.bax || dz, 0, p.baz || -dx), p.bend));
  b.q.copy(q0);
  b.p.set(km.cx * p.sx, km.cy, km.cz).applyQuaternion(q0).add(new T.Vector3(p.x, 0, p.z));
  if (K.mode === 'topple') {
    // a lamp post tips over from its foot
    b.v.set(dx * Math.min(3, vn * 0.2), 0.5, dz * Math.min(3, vn * 0.2));
    b.w.set(dz, 0, -dx).multiplyScalar(Math.min(1.6, 0.35 + vn * 0.06));
    if (loud && HX.burst) HX.burst(new T.Vector3(p.x, 0.3, p.z), 8, [0xffe08a, 0xffc040], 4, 0.05, 0.4, -12, 0.5);
  } else {
    const k = K.light ? rnd(1.1, 1.5) : rnd(0.7, 1.15) * clamp(40 / Math.max(K.m, 8), 0.5, 1.2);
    b.v.set(vx * k + rnd(-1, 1), clamp(1.5 + vn * 0.25, 1.5, 7) * (K.light ? 1.3 : 1), vz * k + rnd(-1, 1));
    b.w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(K.light ? 12 : 6).add(new T.Vector3(dz, 0, -dx).multiplyScalar(vn * 0.4));
  }
  if (K.mode === 'burst') { GEYSERS.push({ x: p.x, z: p.z, t: low() ? 6 : 12, sT: 0 }); if (loud) SND.prop('water', 1, p.x, p.z); }
  if (loud && K.bits && HX.emit) {
    const pv = new T.Vector3(p.x, 0.8, p.z), vv = new T.Vector3();
    for (let i = 0; i < (low() ? 5 : 12); i++) { vv.set(vx * 0.3 + rnd(-2, 2), rnd(2, 5), vz * 0.3 + rnd(-2, 2)); HX.emit(pv, vv, pickA(K.bits), rnd(0.05, 0.1), rnd(1.4, 2.4), -5, 1.5); }
  }
  if (!wasIntact) p.bend = 0;
}
function callBreak(h){ if (typeof h.onBreak === 'function') { try { h.onBreak(h); } catch (e) { console.warn('prop onBreak', e); } } }
function propSettled(p, b){ /* a body dropped (only on repair) */ }
// put broken props back once nobody has seen them for a while
let repairI = 0;
function repairProps(){
  if (!PROPS.length) return;
  for (let k = 0; k < 30; k++) {
    repairI = (repairI + 1) % PROPS.length;
    const p = PROPS[repairI];
    if (p.gone || p.state === 0 || HX.time - p.brokeT < 60) continue;
    if (p.state === 1 && HX.time - p.brokeT < 90) continue;
    const bx = p.body ? p.body.p.x : p.x, bz = p.body ? p.body.p.z : p.z;
    if (nearestPlayerD(p.x, p.z) < 140 || nearestPlayerD(bx, bz) < 140 || seen(p.x, p.z)) continue;
    if (p.body) { const b = p.body; p.body = null; b.prop = null; const i = BODIES.indexOf(b); if (i >= 0) BODIES.splice(i, 1); }
    p.state = 0; p.bend = 0; p.bendT = 0; p.broken = false;
    propMatrix(p);
    const h = p.parent || p;
    if (p.parent) { if (p.parent.segs.every(s => s.state === 0)) { p.parent.broken = false; if (typeof h.onRepair === 'function') try { h.onRepair(h); } catch (e) {} } }
    else if (typeof h.onRepair === 'function') { try { h.onRepair(h); } catch (e) {} }
  }
}
function propsFrame(dt){
  // new props since the last frame: (re)build the meshes
  for (const k in KM) { const km = KM[k]; if (km.dirty) { km.dirty = false; propMesh(k); if (km.mesh) { km.mesh.count = km.list.length; for (const p of km.list) if (p.ii >= 0) propMatrix(p); } } }
  // bending signs ease over
  for (const k in KM) for (const p of KM[k].list) if (p.state === 1 && Math.abs(p.bend - p.bendT) > 0.002) { p.bend = damp(p.bend, p.bendT, 9, dt); propMatrix(p); }
  // hydrant geysers
  for (let i = GEYSERS.length - 1; i >= 0; i--) {
    const g = GEYSERS[i]; g.t -= dt; if (g.t <= 0) { GEYSERS.splice(i, 1); continue; }
    if (!HX.emit || !near(g.x, g.z, 90)) continue;
    const n = low() ? 2 : 5, pv = new T.Vector3(), vv = new T.Vector3(), k = Math.min(1, g.t / 3);
    for (let j = 0; j < n; j++) { pv.set(g.x + rnd(-0.1, 0.1), 0.5, g.z + rnd(-0.1, 0.1)); vv.set(rnd(-0.9, 0.9), rnd(8, 12) * k + 2, rnd(-0.9, 0.9)); HX.emit(pv, vv, pickA([0xd8f0ff, 0xffffff, 0xb8e0f6]), rnd(0.1, 0.2), rnd(1.0, 1.5), -9, 0.2); }
    g.sT -= dt; if (g.sT <= 0) { g.sT = 0.9; SND.prop('water', 0.5 * k, g.x, g.z); }
  }
}

// ================================================================ people against vehicles (and props)
function bodyVsCars(pos, onHit){
  const cars = HX.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i]; if (c.pos.y < -0.8 || ((c.air || c.carried) && c.pos.y > 0.6)) continue;      // (not an aircraft overhead)
    const S = c.ph ? c.ph.S : statsFor(c), R = S.R + 0.6;
    const dx = pos.x - c.pos.x, dz = pos.z - c.pos.z;
    if (dx > R || dx < -R || dz > R || dz < -R) continue;
    const fx = -Math.sin(c.h), fz = -Math.cos(c.h), rx = Math.cos(c.h), rz = -Math.sin(c.h);
    let lf = dx * fx + dz * fz, lr = dx * rx + dz * rz;
    const r = 0.45, ef = S.hl + r - Math.abs(lf), er = S.hw + r - Math.abs(lr);
    if (ef <= 0 || er <= 0) continue;
    if (ef < er) lf = sgn(lf) * (S.hl + r); else lr = sgn(lr) * (S.hw + r);
    pos.x = c.pos.x + fx * lf + rx * lr; pos.z = c.pos.z + fz * lf + rz * lr;
    if (onHit && Math.abs(c.speed || 0) > 7) onHit(c);
  }
  propsPush(pos, 0.42);
}

// ================================================================ a jacked driver runs off (unless the life module does it)
const RUNNERS = [];
function bail(ev){
  if (!ev || !ev.car || (window.HeistLife && typeof window.HeistLife.carjack === 'function')) return;
  const c = ev.car; if (c.kind === 'police') return;
  if (!HX.buildCritter || !HX.CHARS || !near(c.pos.x, c.pos.z, 80)) return;
  try {
    const kinds = ['panda', 'bear', 'cat', 'duck', 'jack', 'shepherd'];
    const pal = HX.PALS[Math.floor(Math.random() * 2)];
    const m = HX.buildCritter(pickA(kinds), pal);
    if (m.gunRig) m.gunRig.visible = false;
    const x = ev.pos ? ev.pos.x : c.pos.x, z = ev.pos ? ev.pos.z : c.pos.z;
    m.group.position.set(x, 0, z); HX.scene.add(m.group);
    const a = Math.atan2(x - c.pos.x, z - c.pos.z) + rnd(-0.4, 0.4);
    RUNNERS.push({ m, x, z, dx: Math.sin(a), dz: Math.cos(a), t: 0, ph: 0 });
    if (HX.tone) { HX.tone(700, 0.18, { type: 'sawtooth', vol: 0.05, slide: 1100 }); HX.tone(900, 0.2, { type: 'sawtooth', vol: 0.04, slide: 500, delay: 0.2 }); }
  } catch (e) { console.warn('bail', e); }
}
function runners(dt){
  for (let i = RUNNERS.length - 1; i >= 0; i--) {
    const r = RUNNERS[i]; r.t += dt; r.ph += dt * 16;
    const p = { x: r.x + r.dx * 8 * dt, z: r.z + r.dz * 8 * dt };
    if (HX.pushOut) HX.pushOut(p, 0.4, 0);
    r.x = p.x; r.z = p.z;
    r.m.group.position.set(r.x, Math.abs(Math.sin(r.ph)) * 0.12, r.z); r.m.group.rotation.y = Math.atan2(-r.dx, -r.dz) + Math.PI;
    if (r.m.feet) r.m.feet.forEach((f, k) => { f.position.z = -0.06 + Math.sin(r.ph + k * Math.PI) * 0.22; });
    if (r.m.body) r.m.body.rotation.x = -0.15;
    if (r.t > 6) { r.m.group.parent && r.m.group.parent.remove(r.m.group); RUNNERS.splice(i, 1); }
  }
}

// ================================================================ shots through the glass: cracks, and the driver
// (the core says where on the car a bullet landed and whether it went through the cabin's glass: 'carshot' on the page
//  that fired, 'driverhit' on the host, which decides)
let crackTex = null, crackMat = null, crackGeo = null;
function crackMaterial(){
  if (crackMat) return crackMat;
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d');
  x.translate(64, 64); x.strokeStyle = 'rgba(255,255,255,0.95)'; x.lineCap = 'round';
  for (let i = 0; i < 11; i++) {                      // rays out from the hole, kinking as they go
    let a = i / 11 * Math.PI * 2 + rnd(-0.2, 0.2), r = 3, px = 0, py = 0; x.lineWidth = 1.6; x.beginPath(); x.moveTo(0, 0);
    while (r < 60) { r += rnd(6, 14); a += rnd(-0.35, 0.35); const nx = Math.cos(a) * r, ny = Math.sin(a) * r; x.lineTo(nx, ny); px = nx; py = ny; }
    x.stroke(); void px; void py;
  }
  for (const r of [10, 22, 36]) { x.lineWidth = 1; x.beginPath(); for (let k = 0; k <= 14; k++) { const a = k / 14 * Math.PI * 2, rr2 = r + rnd(-3, 3); if (k) x.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); else x.moveTo(Math.cos(a) * rr2, Math.sin(a) * rr2); } x.stroke(); }
  x.fillStyle = 'rgba(30,30,30,0.9)'; x.beginPath(); x.arc(0, 0, 3.5, 0, Math.PI * 2); x.fill();
  crackTex = new T.CanvasTexture(cv);
  crackMat = new T.MeshBasicMaterial({ map: crackTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: T.DoubleSide });
  crackGeo = new T.PlaneGeometry(0.55, 0.55);
  return crackMat;
}
function onCarShot(ev){
  if (!ev || !ev.car || !ev.glass || !ev.car.v || !ev.pos) return;
  const c = ev.car, body = c.v.body || c.v.group; if (!body) return;
  c._cracks = c._cracks || [];
  if (c._cracks.length >= 4 || !near(c.pos.x, c.pos.z, 90)) return;
  try {
    const m = new T.Mesh(crackGeo || (crackMaterial(), crackGeo), crackMaterial());
    body.updateMatrixWorld(true);
    const wp = ev.pos.clone(), look = ev.pos.clone().addScaledVector(ev.dir, -1);
    body.add(m); m.position.copy(body.worldToLocal(wp.clone())); m.lookAt(look); m.rotateZ(rnd(0, Math.PI * 2));
    m.renderOrder = 3; c._cracks.push(m);
    if (HX.tone && near(c.pos.x, c.pos.z, 40)) HX.tone(2400, 0.05, { type: 'square', vol: 0.03, slide: 1400 });
  } catch (e) { /* a crack is only looks */ }
}
const DEADD = new Set();
function onDriverHit(ev){
  if (!G().host || !ev || !ev.car) return;
  const c = ev.car;
  if (c.seats && c.seats[0] !== null && c.seats[0] !== undefined) return;        // a player's at the wheel: their own health
  if (!c.ai || c.ai.driverDead || c.wreck) return;
  // a police car has a crew: the driver goes first, the car rolls on when nobody's left at the wheel
  if (c.ai.pol && c.crew > 1 && Math.random() < 0.5) { c.crew--; HX.fire('driverdown', { car: c, by: ev.by, cop: true, still: true }); return; }
  c.ai.driverDead = true; if (c.ai.pol) c.crew = 0;
  c.siren = false; DEADD.add(c.id);
  if (c.v && c.v.bike) { c.fallen = true; }
  HX.fire('driverdown', { car: c, by: ev.by, cop: !!c.ai.pol });
}
// ---------------- riders and drivers in the traffic near you (the players sit in their own seats)
const RIDERS = new Map(), RPOOL = [];
const RKINDS = ['panda', 'bear', 'cat', 'duck', 'jack', 'shepherd'];
function riderFor(c){
  let r = RIDERS.get(c);
  if (r) return r;
  const m = RPOOL.pop() || (() => { const mm = HX.buildCritter(pickA(RKINDS), HX.PALS[Math.floor(Math.random() * HX.PALS.length)]); if (mm.gunRig) mm.gunRig.visible = false; return mm; })();
  const seats = (c.v && c.v.seats) || HX.SEATS;
  const body = c.v.body || c.v.group;
  body.add(m.group); m.group.position.copy(seats[0]); m.group.rotation.set(0, 0, 0); m.group.visible = true;
  r = { m, c }; RIDERS.set(c, r);
  return r;
}
function dropRider(c){
  const r = RIDERS.get(c); if (!r) return;
  RIDERS.delete(c);
  if (r.m.group.parent) r.m.group.parent.remove(r.m.group);
  r.m.group.rotation.set(0, 0, 0);
  if (RPOOL.length < 16) RPOOL.push(r.m);
}
let riderT = 0;
function npcRiders(dt){
  if (!HX.buildCritter || !HX.PALS) return;
  riderT -= dt;
  if (riderT <= 0) {
    riderT = 0.5;
    // who gets one: AI vehicles near a camera, bikes first (you'd see an empty bike), then cars
    const lowQ = low(), cand = [];
    for (const c of HX.cars) {
      const player = c.seats && c.seats.some((q) => q !== null && q !== undefined);
      const driven = c.ai && !c.vspot && c.ai.mode !== 'parked' && c.ai.mode !== 'idle' && c.ai.mode !== 'block' && !(c.ai.pol && c.crew <= 0 && !c.ai.driverDead);
      if (player || !driven || c.wreck || !c.v || c.air || c.carried) { if (RIDERS.has(c)) dropRider(c); continue; }
      const d = nearestCamD(c.pos.x, c.pos.z);
      if (d > (c.v.bike ? 90 : 55)) { if (RIDERS.has(c)) dropRider(c); continue; }
      cand.push([d - (c.v.bike ? 1000 : 0), c]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    const maxN = lowQ ? 5 : 12;
    cand.forEach(([, c], i) => { if (i < maxN) riderFor(c); else if (RIDERS.has(c)) dropRider(c); });
    for (const c of [...RIDERS.keys()]) if (HX.cars.indexOf(c) < 0) dropRider(c);
  }
  // pose them: sitting, leaning on a bike, slumped when shot
  for (const [c, r] of RIDERS) {
    const m = r.m, vt = c.v.vtype;
    m.body.position.y = 0;
    if (c.v.bike) {
      const lean = vt === 'chopper' ? 0.08 : vt === 'scooter' ? 0.02 : -0.32;
      m.body.rotation.x = lean;
      if (m.feet) m.feet.forEach((ft, i) => { const sg = i ? 1 : -1; if (vt === 'scooter') ft.position.set(0.14 * sg, -0.24, -0.34); else if (vt === 'chopper') ft.position.set(0.3 * sg, -0.12, -0.62); else ft.position.set(0.26 * sg, -0.12, -0.06); });
    } else {
      m.body.rotation.x = 0;
      if (m.feet) m.feet.forEach((ft) => { ft.position.z = -0.3; ft.position.y = 0.15; });
    }
    if (c.ai && c.ai.driverDead) { m.group.rotation.x = c.v.bike ? 1.2 : 0.55; m.group.rotation.z = c.v.bike ? 0.4 : 0.25; }
  }
}

// ================================================================ the module
function init(hx){
  HX = hx; T = HX.THREE;
  _w = new T.Vector3(); _m4 = new T.Matrix4(); _sc = new T.Vector3(); _qd = new T.Quaternion(); ZERO_M = new T.Matrix4().makeScale(0, 0, 0);
  _pq.q = new T.Quaternion(); _pq.q2 = new T.Quaternion(); _pq.p = new T.Vector3(); _pq.s = new T.Vector3(); _pq.ax = new T.Vector3(); _off.v = new T.Vector3();
  const VEH = HX.VEH;
  VEH.drive = drive; VEH.collide = collide; VEH.bodyVsCars = bodyVsCars; VEH.populate = populate;
  VEH.steer = steer; VEH.follow = follow; VEH.stats = statsFor; VEH.honk = honk; VEH.phys = phys; VEH.sound = true;
  VEH.hasRider = (c) => RIDERS.has(c);
  VEH.seenAt = (x, z) => losV1 ? seen(x, z) : true;        // can a camera see this spot? (true when unsure)
  VEH.cruise = (c, dt) => cruise(c, dt);
  VEH.spots = () => spotsList();
  VEH.vel = (c) => { const P = phys(c); return { x: P.vx, z: P.vz, w: P.w }; };
  VEH.push = (c, ix, iz) => { if (c.remote) return; const P = phys(c); P.vx += ix / P.S.m; P.vz += iz / P.S.m; };
  // the people pushers other modules reach through HX use ours too
  HX.bodyVsCars = bodyVsCars; HX.driveCar = drive; HX.carsVsCars = collide;
  HX.aiSteer = (c, tx, tz, maxSpd) => steer(c, tx, tz, maxSpd, 1 / 60);
  HX.aiFollow = follow;
  HX.props = { add: addProp, remove: removeProp, kinds: Object.keys(PK), list: PSET.all, near: (x, z, r) => propsNear(x, z, r).slice(), break: (h, dirx, dirz, spd) => { const ps = h.segs || [h]; for (const p of ps) if (p.state < 2) breakProp(p, (dirx || 0) * (spd || 8), (dirz || 1) * (spd || 8), spd || 8, null, p.x, p.z); } };
  HX.on('carjack', bail);
  HX.on('carshot', onCarShot); HX.on('driverhit', onDriverHit);
  HX.on('menu', () => { for (const b of BODIES.slice()) if (b.kind !== 'prop') dropBody(b); GEYSERS.length = 0; });
  window.addEventListener('keydown', hornKey);
}
function ready(){ for (const k in KM) propMesh(k); }
function frame(hx, dt){
  const t0 = now();
  dt = Math.min(dt || 0, 0.05);
  if (!(dt > 0)) return;
  try { propsFrame(dt); } catch (e) { console.warn('props frame', e); }
  try { stepBodies(dt); } catch (e) { console.warn('debris', e); }
  const g = G();
  if (g.phase === 'play') {
    for (const c of HX.cars) carFx(c, dt);
    poseRiders(dt);
    try { npcRiders(dt); } catch (e) { if (!npcRiders.err) { npcRiders.err = 1; console.warn('riders', e); } }
    runners(dt);
    if (Math.random() < dt * 2) repairProps();
  }
  try { SND.tick(dt); } catch (e) {}
  PERF.frame += now() - t0;
}
// online: the host tells the other page which props broke (they're numbered the same on both: the city is seeded),
// and who got thrown off a bike
function netWrite(hx, x){
  const t = HX.time;
  while (BROKE.length && t - BROKE[0][3] > 1.6) BROKE.shift();
  if (BROKE.length) x.pb = BROKE.map(b => [b[0], b[1], b[2]]);
  if (DEADD.size) { const ids = []; for (const id of DEADD) { const c = HX.cars.find((q) => q.id === id); if (c) ids.push(id); else DEADD.delete(id); } if (ids.length) x.dd = ids; }
  while (THROWN.length && t - THROWN[0][4] > 1) THROWN.shift();
  if (THROWN.length) x.th = THROWN.map(a => a.slice(0, 4));
}
const seenThrow = new Set();
function netRead(hx, x){
  if (Array.isArray(x.dd)) for (const id of x.dd) { const c = HX.cars.find((q) => q.id === id); if (c) { c.ai = c.ai || {}; c.ai.driverDead = true; } }
  if (Array.isArray(x.pb)) for (const [id, deg, sp] of x.pb) {
    const p = PROPS[id | 0]; if (!p || p.state >= 2) continue;
    const a = (+deg || 0) / 57.3, s = Math.max(3, +sp || 6);
    breakProp(p, Math.sin(a) * s, Math.cos(a) * s, s, null, p.x, p.z, true);
  }
  if (Array.isArray(x.th)) for (const a of x.th) {
    const key = a.join(',');
    if (seenThrow.has(key)) continue; seenThrow.add(key); if (seenThrow.size > 50) seenThrow.clear();
    const p = G().players[a[0] | 0]; if (!isLocalP(p)) continue;
    setTimeout(() => { if (!p.car) { p.vel.set(+a[1] || 0, +a[3 - 1] || 5, +a[3] || 0); p.onGround = false; p.tumbleT = 1.1; p.tumbleA = 0; } }, 30);
  }
}
window.HeistVehicles = {
  init, ready, frame, netWrite, netRead,
  // for tests and tuning
  debug: { PERF, PROPS, BODIES, STATS, BASE, KM, GEYSERS, phys, statsFor, breakProp, propsNear, spotsList, resetPerf(){ for (const k in PERF) PERF[k] = 0; } }
};
})();
