/* Bogo GTA: the crazier levels of the escape run (js/chaos.js) - window.HeistChaos = { init, ready, frame, minimap, netWrite, netRead }
 *
 * Wanted levels 6-10 (js/run.js) bring heavier and heavier company, all after you at once:
 *   6 SWAT           armoured trucks (900 hp, 5.4 t) that ram; four officers jump out when you stop
 *   7 special forces fast black SUVs (46 m/s) with a gunman at the window
 *   8 the army       jeeps with a machine gun that turns to follow you; landmines on the road ahead
 *   9 tanks          a tank coming the other way, turret tracking you, a shell every few seconds; a gunship firing
 *                    rockets; the odd airstrike along your road
 *  10 total war      two tanks, two gunships, airstrikes and carpet-bombing runs every few seconds, the sky on fire
 * js/police.js asks unitFor() which vehicle each new unit is (and drives them all with its pursuit tactics); this
 * module adds what the units do on top: the guns, the cannon, the mines, the aircraft and the bombs.
 * HX.CHAOS.boom(x, y, z, r, dmg) is the one explosion: it hurts and throws cars (they hop), knocks people down,
 * breaks street furniture, shakes the camera and leaves a scorch mark; a near miss scores a "Close shave".
 * The host runs all of it; netWrite sends mines, aircraft, shells, explosions and tracers to the other page.
 */
(function () {
'use strict';
let HX = null, T = null, V3 = null;
const TAU = Math.PI * 2, hyp = Math.hypot;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const r1 = (v) => Math.round(v * 10) / 10;

// Which vehicle each new unit is, by level (the rest are police cars); tanks are counted rather than mixed in.
// Levels 1-5 used to be the same patrol car over and over, so the first half of a run had no variety at all
// beyond how many of them there were. Police bikes come in from level 2: fastest thing the police own
// (50 m/s), lightest (300 kg), and they go down in one good hit - pressure that you can actually answer.
const MIX = {
  2: [['pbike', 0.25]], 3: [['pbike', 0.3]], 4: [['pbike', 0.25], ['inter', 0.2]], 5: [['pbike', 0.2], ['inter', 0.3]],
  6: [['pbike', 0.12], ['inter', 0.2], ['swat', 0.42]], 7: [['inter', 0.15], ['swat', 0.3], ['suv', 0.35]],
  8: [['suv', 0.35], ['jeep', 0.65]], 9: [['jeep', 0.6], ['suv', 0.4]], 10: [['jeep', 0.55], ['suv', 0.45]]
};
// a MIX key is the vehicle's vtype; most map straight to a kind, the bike has its own name in js/cars.js
const KIND = { pbike: 'police:bike' };
const TANKS = { 9: 1, 10: 2 }, SHIPS = { 9: 1, 10: 2 };
const CREW = { swat: 4, suv: 2, jeep: 2, tank: 0, pbike: 1, inter: 2 };
// what blows up: radius (m) and damage at the centre (the getaway car has 600)
const BOOM = { shell: [6.5, 190], rocket: [5.5, 120], bomb: [8, 220], mine: [6.5, 170] };
const SHELL_V = 75, ROCKET_V = 62, G9 = 24, SHIP_HP = 600;

const C = {
  mines: [], shots: [], air: [], fx: [], scorch: [], si: 0, seq: 0, sid: 0, mid: 0, aid: 0,
  mineT: 2, shipT: 3, strikeT: 14, tankT: 0, strike: null, flare: null, shaveT: 0, lv: 0,
  out: { b: [], t: [] }, rs: new Map(), flash: null, flashK: 0, vig: null, vigA: 0, puffs: [], fires: [], pi: 0, fi: 0, retireT: 0,
  net: { mines: new Map(), shots: new Map(), air: new Map(), seen: 0 },
  stats: { booms: 0, shells: 0, rockets: 0, bombs: 0, mines: 0, minesHit: 0, bullets: 0, hits: 0, strikes: 0, ships: 0, shaves: 0 }
};
const MAT = {}, GEO = {};
let vA, vB, vC;

const running = () => !!(HX.RUN && HX.RUN.active && HX.G.step === 'run');
const level = () => running() ? HX.RUN.level : 0;
const vt = (c) => c && c.v && c.v.vtype;
const unit = (c) => c && c.ai && c.ai.pol && !c.wreck;
const quiet = () => HX.quality === 'low';
// the nearest player still up: { p, pos, vx, vz } (in a car: the car)
function targetNear(x, z){
  let best = null, bd = Infinity;
  for (const p of HX.G.players) {
    if (p.down) continue;
    const o = p.car || p, d = hyp(o.pos.x - x, o.pos.z - z);
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return null;
  const o = best.car || best;
  let vx = 0, vz = 0;
  if (best.car) { vx = -Math.sin(o.h) * o.speed; vz = -Math.cos(o.h) * o.speed; if (o.ph) { vx = o.ph.vx; vz = o.ph.vz; } }
  else if (best.vel) { vx = best.vel.x; vz = best.vel.z; }
  return { p: best, o, pos: o.pos, vx, vz, d: bd };
}
// a point in a car's frame (x right, y up, z back) to the world
function carPt(c, lx, ly, lz, out){ const cs = Math.cos(c.h), sn = Math.sin(c.h); return out.set(c.pos.x + lx * cs + lz * sn, (c.pos.y || 0) + ly, c.pos.z - lx * sn + lz * cs); }

// ================================================================ the units (js/police.js asks)
function unitFor(units){
  const lv = level();
  const mix = MIX[Math.min(10, lv)];
  if (!mix) return 'police';
  const n = (m) => { let k = 0; for (const c of units) if (vt(c) === m) k++; return k; };
  if (n('tank') < (TANKS[lv] || 0) && C.tankT <= 0) { C.tankT = 18; return 'police:tank'; }
  let r = Math.random(), kind = 'police';
  for (const [k, w] of mix) { r -= w; if (r < 0) { kind = KIND[k] || ('police:' + k); break; } }
  // the wanted director (js/wanted.js) may swap it for one that suits the place or fits the budget better
  return HX.WANTED && HX.WANTED.pick ? HX.WANTED.pick(units, kind) : kind;
}
const crewFor = (c) => { const k = vt(c); return CREW[k] !== undefined ? CREW[k] : 2; };
// the level has moved on and the units on your tail are the old mix (police cars from the early levels keep every
// slot otherwise): the kind there's most too much of drops back, the one furthest away first (js/police.js, at most
// one every couple of seconds); from level 8 the army takes over from the police altogether
function retire(units, full){
  // (an encounter's units, and the special ones, are the wanted director's: they are not the level's mix)
  units = units.filter((c) => !(c.ai && c.ai.enc) && !c.special);
  const lv = level(); if (!MIX[Math.min(10, lv)] || !units.length) return null;
  const share = { police: 1 }, n = {};
  for (const [k, w] of MIX[Math.min(10, lv)]) { share[k] = w; share.police -= w; }
  for (const c of units) { const k = vt(c); n[k] = (n[k] || 0) + 1; }
  let worst = null, over = 0.18;
  for (const k in n) {
    if (k === 'tank') { if (n[k] > (TANKS[lv] || 0)) { worst = k; over = 9; } continue; }
    // a kind this level doesn't send at all goes whenever it's there (a new one takes its place); one there's merely
    // too much of only when every slot is taken
    const sh = share[k] || 0;
    if (sh <= 0.01) { if (over < 1) { over = 1; worst = k; } continue; }
    const o = n[k] / units.length - sh;
    if (full && units.length >= 3 && o > over) { over = o; worst = k; }
  }
  if (!worst) return null;
  const T2 = targetNear(0, 0), f = T2 ? T2.pos : { x: 0, z: 0 };
  let best = null, bd = -1;
  for (const c of units) { if (vt(c) !== worst) continue; const d = hyp(c.pos.x - f.x, c.pos.z - f.z); if (d > bd) { bd = d; best = c; } }
  return best;
}

// ================================================================ explosions
// the effects (the host's): damage, throwing cars, people, street furniture, points
function boom(x, y, z, r, dmg, o){
  o = o || {};
  const G = HX.G;
  boomFx(x, y, z, r, !!o.big);
  C.stats.booms++;
  if (G.net && G.host) C.out.b.push([++C.seq, r1(x), r1(y), r1(z), r1(r), o.big ? 1 : 0]);
  if (!G.host) return;
  for (const c of HX.cars) {
    if (c.air || c.carried || (c.pos.y || 0) < -0.5) continue;
    const d = hyp(c.pos.x - x, c.pos.z - z), R = r + 1.6; if (d > R) continue;
    const k = clamp(1 - d / R, 0, 1);
    HX.carHurt(c, dmg * (0.2 + 0.8 * k * k));
    kick(c, x, z, k);
  }
  for (const p of G.players) { if (p.car || p.down) continue; const d = hyp(p.pos.x - x, p.pos.z - z); if (d < r) HX.hurtPlayer(p, 12 + 70 * (1 - d / r), vA.set(x, 0, z)); }
  for (const n of HX.npcs) { if (n.dead) continue; const d = hyp(n.pos.x - x, n.pos.z - z); if (d < r) HX.hitNpc(n, 40 + 120 * (1 - d / r), false, null); }
  if (HX.props && HX.props.near) {
    for (const q of HX.props.near(x, z, r * 0.8)) {
      if (q.gone || q.state >= 2) continue;
      const dx = q.x - x, dz = q.z - z, d = hyp(dx, dz) || 1;
      try { HX.props.break(q, dx / d, dz / d, 16); } catch (e) { /* a prop that can't break */ }
    }
  }
  // a close shave: it went off near you and you kept going
  if (C.shaveT <= 0 && HX.RUN && HX.RUN.active) for (const p of G.players) {
    if (!p.car || p.down || p.seat !== 0) continue;
    const d = hyp(p.car.pos.x - x, p.car.pos.z - z);
    if (d > r + 1.6 && d < r * 2.6 + 3) { C.shaveT = 1.2; C.stats.shaves++; HX.RUN.award(25, 'Close shave', p.car.pos); break; }
  }
  HX.fire('boom', { pos: new V3(x, y, z) });
}
// a blast throws a car: away from it, spinning, up in the air (heavier ones less); the page driving it does the throwing
function kick(c, x, z, k){
  if (c.remote) return;
  const dx = c.pos.x - x, dz = c.pos.z - z, d = hyp(dx, dz) || 1;
  const m = c.ph && c.ph.S ? c.ph.S.m : 1500, f = clamp(Math.sqrt(1500 / m), 0.06, 1.15);
  const dv = 15 * k * f;
  if (c.ph) { c.ph.vx += dx / d * dv; c.ph.vz += dz / d * dv; c.ph.w += rand(-3.2, 3.2) * k * f; }
  else c.speed *= 1 - 0.5 * k;
}
// the look and sound of it (every page)
function boomFx(x, y, z, r, big){
  const pos = vA.set(x, Math.max(0.4, y), z);
  // a flash, a ball of fire that billows out, black smoke rolling up after it, a few bits flying
  const f = fireball(); if (f) { f.m.position.copy(pos); f.t = 0; f.r = r * (big ? 1.25 : 1.05); f.m.visible = true; }
  if (C.flash) { C.flash.position.set(x, Math.max(2, y + 2), z); C.flashK = big ? 3.5 : 2.5; }
  const k = r / 6, nf = quiet() ? 4 : 9, ns = quiet() ? 5 : 12;
  for (let i = 0; i < nf; i++) { const a = rand(0, TAU), q = rand(0.2, 1); fire(pos.x + Math.cos(a) * q * r * 0.3, pos.y + rand(0, 1), pos.z + Math.sin(a) * q * r * 0.3, Math.cos(a) * q * 7 * k, rand(1, 5), Math.sin(a) * q * 7 * k, 1.2 * k, 3.6 * k, rand(0.45, 0.75)); }
  for (let i = 0; i < ns; i++) { const a = rand(0, TAU), q = rand(0, 1); puff(pos.x + Math.cos(a) * q * r * 0.35, pos.y + rand(0.3, 1.8), pos.z + Math.sin(a) * q * r * 0.35, Math.cos(a) * q * 2.5, rand(1.5, 3.8), Math.sin(a) * q * 2.5, 1.8 * k, rand(5, 8) * k, rand(2.6, 4), i % 3 === 0 ? 0x57524c : i % 3 === 1 ? 0x3e3a36 : 0x2a2826, 0.95, 0.15 + i * 0.03); }
  HX.burst(pos, quiet() ? 10 : 20, [0xffd27a, 0xff8a3c, 0x3a3836, 0x26221f], 9, 0.12, 0.9, -12, 0.9);
  if (y < 1.5) scorch(x, z, r * 0.55);
  // the cars nearby jump (every page shows it; the one driving it also throws it: kick)
  for (const c of HX.cars) {
    if (c.air || c.carried) continue;
    const d = hyp(c.pos.x - x, c.pos.z - z), R = r + 1.6; if (d > R) continue;
    const m = c.ph && c.ph.S ? c.ph.S.m : 1500, k = (1 - d / R) * clamp(Math.sqrt(1500 / m), 0.05, 1.1);
    const up = 8.5 * k; if (up > 1.2 && up > (c.hopV || 0)) { c.hopV = up; c.hopSpinX = rand(-1, 1) * k * 2.2; c.hopSpinZ = rand(-1, 1) * k * 3; }
  }
  // the bang (quieter further off) and the shake
  const nearD = nearestView(x, z);
  if (nearD < 90) HX.sfx.boom();
  else if (nearD < 260) { HX.noise(0.8, { vol: 0.4 * (1 - nearD / 260), freq: 180, type: 'lowpass' }); HX.tone(60, 0.5, { type: 'sine', vol: 0.25 * (1 - nearD / 260), slide: 30 }); }
  if (HX.shake) HX.shake(x, z, big ? 1.3 : 0.9, r * 9);
}
function nearestView(x, z){
  let b = Infinity;
  for (const v of HX.G.views || []) { const p = v.p && v.p.pos; if (p) b = Math.min(b, hyp(p.x - x, p.z - z)); }
  return b;
}
// pooled fireballs and scorch marks
function fireball(){
  for (const f of C.fx) if (!f.m.visible) return f;
  if (C.fx.length >= 14) return null;
  const m = new T.Sprite(new T.SpriteMaterial({ map: MAT.glowTex, color: 0xffb050, transparent: true, opacity: 1, blending: T.AdditiveBlending, depthWrite: false }));
  m.visible = false; HX.scene.add(m);
  const f = { m, t: 0, r: 1 }; C.fx.push(f); return f;
}
// soft puffs: smoke (dark, rolling up, growing, fading) and fire (bright, quick); pooled sprites
function puffSprite(add){
  const m = new T.Sprite(new T.SpriteMaterial({ map: MAT.puffTex, color: 0x333333, transparent: true, opacity: 0, depthWrite: false, blending: add ? T.AdditiveBlending : T.NormalBlending }));
  m.visible = false; m.renderOrder = add ? 3 : 2; HX.scene.add(m);
  return { m, v: new V3(), t: 0, life: 1, s0: 1, s1: 2, a: 1, delay: 0, spin: 0 };
}
function puff(x, y, z, vx, vy, vz, s0, s1, life, hex, alpha, delay){
  const N = quiet() ? 40 : 110;
  let q = C.puffs[C.pi % N]; if (!q) q = C.puffs[C.pi % N] = puffSprite(false);
  C.pi++;
  q.m.position.set(x, y, z); q.v.set(vx, vy, vz); q.t = -(delay || 0); q.life = life; q.s0 = s0; q.s1 = s1; q.a = alpha; q.m.material.color.setHex(hex);
  q.m.material.rotation = rand(0, TAU); q.spin = rand(-0.6, 0.6); q.m.visible = true; q.m.material.opacity = 0; q.m.scale.setScalar(s0);
}
function fire(x, y, z, vx, vy, vz, s0, s1, life){
  const N = quiet() ? 24 : 60;
  let q = C.fires[C.fi % N]; if (!q) { q = C.fires[C.fi % N] = puffSprite(false); q.m.renderOrder = 3; }
  C.fi++;
  q.m.position.set(x, y, z); q.v.set(vx, vy, vz); q.t = 0; q.life = life; q.s0 = s0; q.s1 = s1; q.a = 1;
  q.m.material.rotation = rand(0, TAU); q.spin = rand(-2, 2); q.m.visible = true; q.m.scale.setScalar(s0);
}
function puffsTick(dt){
  for (const q of C.puffs) {
    if (!q || !q.m.visible) continue;
    q.t += dt; if (q.t < 0) continue;
    const a = q.t / q.life; if (a >= 1) { q.m.visible = false; continue; }
    q.v.multiplyScalar(Math.exp(-1.1 * dt)); q.v.y += 0.5 * dt;
    q.m.position.addScaledVector(q.v, dt);
    q.m.scale.setScalar(q.s0 + (q.s1 - q.s0) * (1 - (1 - a) * (1 - a)));
    q.m.material.opacity = q.a * Math.min(1, q.t * 5) * Math.pow(1 - a, 1.2);
    q.m.material.rotation += q.spin * dt;
  }
  for (const q of C.fires) {
    if (!q || !q.m.visible) continue;
    q.t += dt;
    const a = q.t / q.life; if (a >= 1) { q.m.visible = false; continue; }
    q.v.multiplyScalar(Math.exp(-3 * dt)); q.v.y += 2 * dt;
    q.m.position.addScaledVector(q.v, dt);
    q.m.scale.setScalar(q.s0 + (q.s1 - q.s0) * Math.sqrt(a));
    q.m.material.color.setHex(a < 0.18 ? 0xfff2b0 : a < 0.4 ? 0xffb030 : a < 0.7 ? 0xe05a14 : 0x6a2a10);
    q.m.material.opacity = Math.pow(1 - a, 0.7);
    q.m.material.rotation += q.spin * dt;
  }
}
function scorch(x, z, r){
  let s = C.scorch[C.si % 24];
  if (!s) {
    const m = new T.Mesh(GEO.disc, new T.MeshBasicMaterial({ map: MAT.scorchTex, color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.rotation.x = -Math.PI / 2; m.renderOrder = 1; HX.scene.add(m);
    s = C.scorch[C.si % 24] = { m, t: 0 };
  }
  C.si++;
  s.m.position.set(x, 0.05, z); s.m.scale.setScalar(Math.max(1.5, r)); s.m.rotation.z = rand(0, TAU); s.t = 0; s.m.material.opacity = 0.82; s.m.visible = true;
}
function fxTick(dt){
  for (const f of C.fx) {
    if (!f.m.visible) continue;
    f.t += dt;
    const a = f.t / 0.4; if (a >= 1) { f.m.visible = false; continue; }
    f.m.scale.setScalar(f.r * 1.5 * (0.4 + 0.8 * Math.sqrt(a)));
    f.m.material.opacity = 0.85 * (1 - a) * (1 - a);
    f.m.material.color.setHex(a < 0.25 ? 0xfff0c0 : a < 0.5 ? 0xffa040 : 0xc0401a);
    f.m.position.y += dt * 3;
  }
  for (const s of C.scorch) { if (!s || !s.m.visible) continue; s.t += dt; if (s.t > 40) s.m.visible = false; else if (s.t > 25) s.m.material.opacity = 0.82 * (40 - s.t) / 15; }
  if (C.flash) { C.flashK = Math.max(0, C.flashK - dt * 30); C.flash.intensity = C.flashK; }
  C.shaveT -= dt;
  puffsTick(dt);
}
// hops: a blast or a mine throws a car up; it tumbles a little and lands with a thump (cars keep driving in 2D
// underneath: js/vehicles.js gives a car in the air no grip and lets it pass over other cars, low walls and water).
// A ramp (js/pickups.js) launches one too: c.hopRamp, its own gravity c.hopG, the nose following the flight.
// Landing fires 'land' { c, air (s), hard (m/s down), ramp }.
function hops(dt){
  for (const c of HX.cars) {
    if (!c.hopV && !c.hopY) continue;
    const g9 = c.hopG || G9;
    c.hopY = (c.hopY || 0) + c.hopV * dt; c.hopV -= g9 * dt; c.hopAir = (c.hopAir || 0) + dt;
    const g = c.v.group;
    if (g.rotation.order !== 'YXZ') g.rotation.order = 'YXZ';          // (pitch and roll about the car's own axes)
    if (c.hopY <= 0 && c.hopV < 0) {
      const hard = -c.hopV, ramp = !!c.hopRamp, air = c.hopAir;
      c.hopY = 0; c.hopV = 0; c.pos.y = 0; c.prev.y = 0; g.position.y = 0; g.rotation.x = 0; g.rotation.z = 0;
      c.hopRamp = false; c.hopG = 0; c.hopAir = 0;
      if (hard > 5 && nearestView(c.pos.x, c.pos.z) < 70) {
        HX.sfx.crash && HX.sfx.crash(hard * (ramp ? 1.1 : 1.5));
        HX.burst(vA.set(c.pos.x, 0.3, c.pos.z), ramp ? 16 : 12, [0xcbbd9e, 0x8a8478, 0x55585f], 4, 0.1, 0.6, -12, 0.5);
        if (ramp && HX.shake) HX.shake(c.pos.x, c.pos.z, Math.min(0.7, hard * 0.04), 30);
      }
      try { HX.fire('land', { c, air, hard, ramp }); } catch (e) { /* nothing */ }
      continue;
    }
    c.pos.y = c.hopY; c.prev.y = c.hopY; g.position.y = c.hopY;
    if (c.hopRamp) {
      // the nose follows the flight (up off the lip, down for the landing); a slight roll with the stick
      const sp = Math.max(6, Math.abs(c.speed || 0)), want = clamp(Math.atan2(c.hopV, sp) * 0.9, -0.5, 0.45) * (c.speed < 0 ? -1 : 1);
      g.rotation.x += (want - g.rotation.x) * Math.min(1, dt * 8);
      g.rotation.z += ((c.steer || 0) * 0.12 - g.rotation.z) * Math.min(1, dt * 4);
      continue;
    }
    const air = Math.min(1, c.hopY / 1.5);
    g.rotation.x = (c.hopSpinX || 0) * air * 0.35; g.rotation.z = (c.hopSpinZ || 0) * air * 0.35;
  }
}

// ================================================================ guns: special forces at the window, the jeeps' machine guns
function guns(dt){
  for (const c of HX.cars) {
    if (!unit(c)) continue;
    const k = vt(c);
    if (k === 'tank') { cannon(c, dt); continue; }
    if ((k !== 'suv' && k !== 'jeep') || c.crew <= 0 || c.ai.mode === 'leave') continue;
    const T2 = targetNear(c.pos.x, c.pos.z); if (!T2) continue;
    const g = c.gun || (c.gun = { t: rand(1.2, 2.6), burst: 0, bt: 0, yaw: 0, side: 1 });
    const jeep = k === 'jeep';
    if (jeep && c.v.turret) {
      const want = wrap(Math.atan2(-(T2.pos.x - c.pos.x), -(T2.pos.z - c.pos.z)) - c.h);
      g.yaw += clamp(wrap(want - g.yaw), -3.5 * dt, 3.5 * dt);
      c.v.turret.rotation.y = g.yaw;
    }
    if (g.burst > 0) {
      g.bt -= dt;
      if (g.bt <= 0) { g.bt = jeep ? 0.09 : 0.13; g.burst--; bullet(c, T2, jeep); }
      continue;
    }
    g.t -= dt;
    if (g.t > 0) continue;
    const range = jeep ? 58 : 48;
    if (T2.d > range || T2.d < 3) { g.t = 0.4; continue; }
    if (jeep && Math.abs(wrap(Math.atan2(-(T2.pos.x - c.pos.x), -(T2.pos.z - c.pos.z)) - c.h - g.yaw)) > 0.25) { g.t = 0.15; continue; }
    if (!HX.los(vA.set(c.pos.x, 1.6, c.pos.z), vB.set(T2.pos.x, 1.0, T2.pos.z))) { g.t = 0.5; continue; }
    g.burst = jeep ? 7 : 3; g.bt = 0; g.t = jeep ? rand(1.4, 2.2) : rand(2.0, 3.0);
    // the gunman leans out of the window on their side
    const lx = (T2.pos.x - c.pos.x) * Math.cos(c.h) - (T2.pos.z - c.pos.z) * Math.sin(c.h);
    g.side = lx >= 0 ? 1 : -1;
  }
}
function muzzleOf(c, out){
  const v = c.v, g = c.gun || { yaw: 0, side: 1 };
  if (v.turret && v.muzzle) {
    const m = v.muzzle, cy = Math.cos(g.yaw), sy = Math.sin(g.yaw);
    return carPt(c, v.turret.position.x + m.x * cy + m.z * sy, v.turret.position.y + m.y, v.turret.position.z - m.x * sy + m.z * cy, out);
  }
  return carPt(c, g.side * 1.15, 1.55, -0.2, out);
}
function bullet(c, T2, jeep){
  const from = muzzleOf(c, vA), sp = hyp(T2.vx, T2.vz);
  const p = (jeep ? 0.36 : 0.3) * (1 - 0.5 * clamp(sp / 40, 0, 1)) * (1 - 0.45 * clamp(T2.d / 60, 0, 1));
  const hit = Math.random() < p;
  vB.set(T2.pos.x, T2.p.car ? 0.9 : 1.2, T2.pos.z);
  if (!hit) { vB.x += rand(-2.6, 2.6); vB.z += rand(-2.6, 2.6); vB.y = rand(0.05, 1.8); }
  tracer(from, vB);
  HX.burst(from, 3, [0xfff0b0, 0xffb040], 3, 0.06, 0.08, 0, 0.1);
  const nd = nearestView(from.x, from.z);
  if (nd < 80) HX.noise(0.05, { vol: 0.22 * (1 - nd / 80), freq: jeep ? 1600 : 2600, type: 'highpass' });
  C.stats.bullets++;
  if (!hit) return;
  C.stats.hits++;
  if (T2.p.car) { HX.carHurt(T2.p.car, jeep ? 6 : 5); HX.burst(vB, 4, [0xffd27a, 0xc8ccd2], 3, 0.05, 0.25, -14, 0.4); }
  else HX.hurtPlayer(T2.p, jeep ? 7 : 5, from);
}
function tracer(a, b){
  HX.tracer(a, b);
  if (HX.G.net && HX.G.host) C.out.t.push([r1(a.x), r1(a.y), r1(a.z), r1(b.x), r1(b.y), r1(b.z)]);
}

// ================================================================ the tank's cannon
function cannon(c, dt){
  const v = c.v; if (!v.turret) return;
  const T2 = targetNear(c.pos.x, c.pos.z); if (!T2) return;
  const g = c.gun || (c.gun = { t: rand(2.5, 4), yaw: 0 });
  const lead = T2.d / SHELL_V, ax = T2.pos.x + T2.vx * lead, az = T2.pos.z + T2.vz * lead;
  const want = wrap(Math.atan2(-(ax - c.pos.x), -(az - c.pos.z)) - c.h);
  g.yaw += clamp(wrap(want - g.yaw), -1.6 * dt, 1.6 * dt);
  v.turret.rotation.y = g.yaw;
  g.t -= dt;
  if (g.t > 0 || T2.d > 150 || T2.d < 12 || Math.abs(wrap(want - g.yaw)) > 0.09) return;
  if (!HX.los(vA.set(c.pos.x, 2.2, c.pos.z), vB.set(T2.pos.x, 1.2, T2.pos.z))) { g.t = 0.5; return; }
  g.t = rand(3.6, 5.0) * (level() >= 10 ? 0.8 : 1);
  const from = muzzleOf(c, vC).clone(), a = c.h + g.yaw;
  const dy = (1.0 - from.y) / Math.max(1, T2.d) * SHELL_V;
  shoot('shell', from, new V3(-Math.sin(a) * SHELL_V, dy, -Math.cos(a) * SHELL_V), c);
  // the blast at the muzzle, the recoil
  for (let i = 0; i < 3; i++) fire(from.x, from.y, from.z, -Math.sin(a) * rand(6, 14), rand(0, 1), -Math.cos(a) * rand(6, 14), 0.6, 2.2, 0.3);
  for (let i = 0; i < 6; i++) puff(from.x, from.y, from.z, -Math.sin(a) * rand(2, 7) + rand(-1.5, 1.5), rand(0.3, 1.5), -Math.cos(a) * rand(2, 7) + rand(-1.5, 1.5), 0.8, rand(2.5, 4), rand(1.4, 2.2), 0xb8b2a8, 0.6, 0);
  const nd = nearestView(from.x, from.z);
  if (nd < 200) { HX.noise(0.5, { vol: 0.6 * (1 - nd / 200), freq: 300, type: 'lowpass' }); HX.tone(90, 0.35, { type: 'triangle', vol: 0.3 * (1 - nd / 200), slide: 40 }); }
  if (HX.shake) HX.shake(from.x, from.z, 0.4, 60);
  C.stats.shells++;
}

// ================================================================ shells, rockets and bombs in flight
function shoot(kind, from, vel, owner){
  const s = { id: ++C.sid, kind, pos: from, vel, t: 0, owner, m: shotMesh(kind), trailT: 0 };
  s.m.position.copy(from); HX.scene.add(s.m);
  C.shots.push(s);
  return s;
}
function shotMesh(kind){
  if (kind === 'bomb') { const g = new T.Group(); g.add(new T.Mesh(GEO.bomb, MAT.bomb)); g.add(new T.Mesh(GEO.fins, MAT.bomb)); return g; }
  if (kind === 'rocket') { const g = new T.Group(); g.add(new T.Mesh(GEO.rocket, MAT.grey)); const fl = new T.Mesh(GEO.flame, MAT.flame); fl.position.z = -0.75; g.add(fl); return g; }
  return new T.Mesh(GEO.shell, MAT.shell);
}
function dropShot(s){ HX.scene.remove(s.m); const i = C.shots.indexOf(s); if (i >= 0) C.shots.splice(i, 1); }
function shotsTick(dt){
  const host = HX.G.host;
  for (const s of C.shots.slice()) {
    s.t += dt;
    const ox = s.pos.x, oy = s.pos.y, oz = s.pos.z;
    if (s.kind === 'bomb') { s.vel.y -= G9 * dt; s.vel.x *= Math.exp(-0.6 * dt); s.vel.z *= Math.exp(-0.6 * dt); }
    else if (s.kind === 'shell') s.vel.y -= 1.5 * dt;
    s.pos.addScaledVector(s.vel, dt);
    s.m.position.copy(s.pos); vB.copy(s.pos).add(s.vel); s.m.lookAt(vB);
    // trails
    s.trailT -= dt;
    if (s.trailT <= 0 && HX.emit && nearestView(s.pos.x, s.pos.z) < 160) {
      s.trailT = s.kind === 'rocket' ? 0.02 : 0.05;
      if (s.kind === 'rocket') puff(s.pos.x, s.pos.y, s.pos.z, rand(-0.4, 0.4), rand(0.2, 0.6), rand(-0.4, 0.4), 0.35, rand(1.4, 2.2), rand(1.0, 1.6), 0xe4e0d8, 0.55, 0);
      else if (s.kind === 'shell') puff(s.pos.x, s.pos.y, s.pos.z, 0, 0.2, 0, 0.15, 0.6, 0.4, 0xe8e4dc, 0.4, 0);
    }
    if (!host) continue;
    // what it hits: the ground, a building, a car, someone on foot
    const step = hyp(s.pos.x - ox, s.pos.y - oy, s.pos.z - oz) || 0.001;
    let hit = s.pos.y <= 0.25;
    if (!hit) {
      vA.set(ox, oy, oz); vB.set((s.pos.x - ox) / step, (s.pos.y - oy) / step, (s.pos.z - oz) / step);
      const t = HX.rayWorld(vA, vB, step);
      if (t < step) { s.pos.set(ox + vB.x * t, oy + vB.y * t, oz + vB.z * t); hit = true; }
    }
    if (!hit && s.pos.y < 3.2) for (const c of HX.cars) {
      if (c === s.owner || c.air || c.carried || c.wreck && s.kind !== 'bomb') continue;
      const R = c.ph && c.ph.S ? Math.max(1.3, c.ph.S.hw + 0.4) : 1.5;
      if (segDist(ox, oz, s.pos.x, s.pos.z, c.pos.x, c.pos.z) < R) { hit = true; break; }
    }
    if (!hit) for (const p of HX.G.players) if (!p.car && !p.down && s.pos.y < 2.2 && hyp(p.pos.x - s.pos.x, p.pos.z - s.pos.z) < 1.0) { hit = true; break; }
    if (!hit && s.t > (s.kind === 'bomb' ? 8 : 3.2)) hit = true;
    if (hit) { const B = BOOM[s.kind]; dropShot(s); boom(s.pos.x, Math.max(0.3, s.pos.y), s.pos.z, B[0], B[1], { big: s.kind === 'bomb' }); }
  }
}
function segDist(ax, az, bx, bz, px, pz){
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
  const t = L > 1e-6 ? clamp(((px - ax) * dx + (pz - az) * dz) / L, 0, 1) : 0;
  return hyp(ax + dx * t - px, az + dz * t - pz);
}

// ================================================================ landmines on the road ahead (level 8+)
function minesTick(dt){
  const lv = level(), host = HX.G.host;
  const blink = Math.floor(HX.time * 5) % 2 === 0;
  MAT.mineLight.color.setHex(blink ? 0xff2a1a : 0x401008);
  if (MAT.mineGlow) MAT.mineGlow.opacity = blink ? 0.9 : 0.15;
  if (!host) return;
  if (lv >= 8) {
    C.mineT -= dt;
    const max = lv >= 10 ? 18 : lv >= 9 ? 14 : 10;
    if (C.mineT <= 0 && C.mines.length < max) { C.mineT = lv >= 10 ? 0.9 : lv >= 9 ? 1.2 : 1.6; placeMine(); }
  }
  for (const m of C.mines.slice()) {
    m.t += dt;
    let far = true;
    for (const p of HX.G.players) if (hyp(p.pos.x - m.x, p.pos.z - m.z) < 240) { far = false; break; }
    if (far || lv < 8) { dropMine(m); continue; }
    if (m.t < 0.6) continue;           // (armed a moment after it's down)
    let go = false;
    for (const c of HX.cars) {
      if (c.air || c.carried || (c.pos.y || 0) > 1.2) continue;
      const R = c.ph && c.ph.S ? c.ph.S.hw + 0.5 : 1.5;
      if (Math.abs(c.pos.x - m.x) < 4 && Math.abs(c.pos.z - m.z) < 4 && inCar(c, m.x, m.z, R)) { go = true; break; }
    }
    if (!go) for (const p of HX.G.players) if (!p.car && !p.down && hyp(p.pos.x - m.x, p.pos.z - m.z) < 0.9) { go = true; break; }
    if (!go) for (const n of HX.npcs) if (!n.dead && hyp(n.pos.x - m.x, n.pos.z - m.z) < 0.8) { go = true; break; }
    if (go) { dropMine(m); C.stats.minesHit++; boom(m.x, 0.4, m.z, BOOM.mine[0], BOOM.mine[1]); }
  }
}
// is (x, z) under the car's footprint (its box grown by pad sideways)?
function inCar(c, x, z, pad){
  const dx = x - c.pos.x, dz = z - c.pos.z, fx = -Math.sin(c.h), fz = -Math.cos(c.h);
  const hl = c.ph && c.ph.S ? c.ph.S.hl : 2.3;
  return Math.abs(dx * fx + dz * fz) < hl + 0.3 && Math.abs(dx * fz - dz * fx) < pad;
}
function placeMine(){
  const T2 = targetNear(0, 0); if (!T2) return;
  const lead = HX.G.players.filter((p) => !p.down);
  const p = lead[Math.floor(Math.random() * lead.length)] || T2.p, o = p.car || p;
  let dx, dz;
  const vx = p.car ? -Math.sin(o.h) * o.speed : (p.vel ? p.vel.x : 0), vz = p.car ? -Math.cos(o.h) * o.speed : (p.vel ? p.vel.z : 0), sp = hyp(vx, vz);
  if (sp > 5) { dx = vx / sp; dz = vz / sp; } else { const a = rand(0, TAU); dx = Math.cos(a); dz = Math.sin(a); }
  const d = sp > 5 ? rand(42, 80) + sp * 0.4 : rand(25, 50);
  const ax = o.pos.x + dx * d + rand(-12, 12), az = o.pos.z + dz * d + rand(-12, 12);
  const r = HX.roads.nearestRoad ? HX.roads.nearestRoad(ax, az) : null; if (!r || !r.e) return;
  const e = r.e, len = hyp(e.b.x - e.a.x, e.b.z - e.a.z) || 1, nx = -(e.b.z - e.a.z) / len, nz = (e.b.x - e.a.x) / len;
  const half = Math.max(2, (e.half || 6) - 1.2), off = rand(-half, half);
  const x = r.x + nx * off, z = r.z + nz * off;
  if (hyp(x - o.pos.x, z - o.pos.z) < 20) return;
  for (const m of C.mines) if (hyp(m.x - x, m.z - z) < 7) return;
  for (const c of HX.cars) if (hyp(c.pos.x - x, c.pos.z - z) < 4) return;
  addMine(++C.mid, x, z);
  C.stats.mines++;
}
function addMine(id, x, z){
  const g = new T.Group(); g.position.set(x, 0, z);
  g.add(new T.Mesh(GEO.mine, MAT.mine));
  const top = new T.Mesh(GEO.mineTop, MAT.mineTop); top.position.y = 0.13; g.add(top);
  const l = new T.Mesh(GEO.mineLight, MAT.mineLight); l.position.y = 0.2; g.add(l);
  if (MAT.mineGlow) { const s = new T.Sprite(MAT.mineGlow); s.scale.set(1.6, 1.6, 1); s.position.y = 0.3; g.add(s); }
  HX.scene.add(g);
  const m = { id, x, z, t: 0, g };
  C.mines.push(m);
  return m;
}
function dropMine(m){ HX.scene.remove(m.g); const i = C.mines.indexOf(m); if (i >= 0) C.mines.splice(i, 1); }

// ================================================================ the gunship (level 9+)
function shipsTick(dt){
  const lv = level(), want = SHIPS[lv] || 0;
  let n = 0; for (const a of C.air) if (a.kind === 'ship' && a.state !== 'down') n++;
  if (n < want) { C.shipT -= dt; if (C.shipT <= 0) { C.shipT = 12; spawnShip(); } }
  for (const s of C.air.slice()) if (s.kind === 'ship') shipTick(s, dt, want);
}
function spawnShip(){
  const T2 = targetNear(0, 0); if (!T2) return;
  const a = rand(0, TAU), x = T2.pos.x + Math.cos(a) * 320, z = T2.pos.z + Math.sin(a) * 320;
  const s = { id: ++C.aid, kind: 'ship', pos: new V3(x, 55, z), vel: new V3(), yaw: 0, pitch: 0, roll: 0, t: 0, hp: SHIP_HP, fallV: 0, fireT: rand(3, 5), salvo: 0, salvoT: 0, gunT: rand(2, 3), burst: 0, bt: 0,
    side: Math.random() < 0.5 ? -1 : 1, sideT: rand(7, 11), roofT: 0, roofY: 0, state: 'fly', vis: makeShip() };
  C.air.push(s); C.stats.ships++;
  for (const p of HX.G.players) if (!p.remote && !p.bot) HX.toastFor(p, 'Gunship inbound!', 'Rockets: keep moving and keep turning');
}
function shipTick(s, dt, want){
  s.t += dt;
  if (s.state === 'down') return shipFall(s, dt);
  const T2 = targetNear(s.pos.x, s.pos.z);
  if (!T2 || want === 0) s.state = 'leave';
  let gx, gz, alt;
  if (s.state === 'leave') {
    const f = T2 ? T2.pos : s.pos, a = Math.atan2(s.pos.z - f.z, s.pos.x - f.x);
    gx = s.pos.x + Math.cos(a) * 200; gz = s.pos.z + Math.sin(a) * 200; alt = 70;
    if (!T2 || hyp(s.pos.x - T2.pos.x, s.pos.z - T2.pos.z) > 500) { removeAir(s); return; }
  } else {
    // off to one side and a little ahead of them, swapping sides now and then
    s.sideT -= dt; if (s.sideT <= 0) { s.sideT = rand(7, 12); s.side = -s.side; }
    const sp = hyp(T2.vx, T2.vz), dx = sp > 3 ? T2.vx / sp : -Math.sin(T2.o.h || 0), dz = sp > 3 ? T2.vz / sp : -Math.cos(T2.o.h || 0);
    gx = T2.pos.x + dx * (14 + sp * 0.7) - dz * s.side * 32; gz = T2.pos.z + dz * (14 + sp * 0.7) + dx * s.side * 32; alt = 26;
  }
  s.roofT -= dt;
  if (s.roofT <= 0) { s.roofT = 0.3; vA.set(s.pos.x + s.vel.x * 0.8, 220, s.pos.z + s.vel.z * 0.8); vB.set(0, -1, 0); s.roofY = 220 - HX.rayWorld(vA, vB, 220); }
  alt = Math.max(alt, s.roofY + 12);
  const dx = gx - s.pos.x, dz = gz - s.pos.z, d = hyp(dx, dz) || 1, want2 = Math.min(54, d * 1.3);
  const ax = clamp(dx / d * want2 - s.vel.x, -20 * dt, 20 * dt), az = clamp(dz / d * want2 - s.vel.z, -20 * dt, 20 * dt);
  s.vel.x += ax; s.vel.z += az;
  s.pos.x += s.vel.x * dt; s.pos.z += s.vel.z * dt; s.pos.y += clamp(alt - s.pos.y, -9 * dt, 9 * dt);
  // nose on the target; lean with the flying
  const face = T2 && s.state !== 'leave' ? Math.atan2(-(T2.pos.x - s.pos.x), -(T2.pos.z - s.pos.z)) : Math.atan2(-s.vel.x, -s.vel.z);
  s.yaw += clamp(wrap(face - s.yaw), -2 * dt, 2 * dt);
  const fwd = s.vel.x * -Math.sin(s.yaw) + s.vel.z * -Math.cos(s.yaw), lat = s.vel.x * Math.cos(s.yaw) + s.vel.z * -Math.sin(s.yaw);
  s.pitch += (clamp(-fwd * 0.012, -0.35, 0.35) - s.pitch) * Math.min(1, dt * 3);
  s.roll += (clamp(-lat * 0.02, -0.4, 0.4) - s.roll) * Math.min(1, dt * 3);
  if (s.state === 'leave' || !T2) return;
  const d3 = hyp(T2.pos.x - s.pos.x, T2.pos.z - s.pos.z);
  // rockets: a salvo every few seconds, aimed where they'll be
  s.fireT -= dt;
  if (s.fireT <= 0 && s.salvo === 0) {
    if (d3 < 130 && HX.los(vA.set(s.pos.x, s.pos.y - 2, s.pos.z), vB.set(T2.pos.x, 1.2, T2.pos.z))) { s.salvo = 2; s.salvoT = 0; s.fireT = rand(5.5, 7.5); }
    else s.fireT = 0.6;
  }
  if (s.salvo > 0) {
    s.salvoT -= dt;
    if (s.salvoT <= 0) {
      s.salvoT = 0.24; s.salvo--;
      const side = s.salvo % 2 ? 1 : -1, cs = Math.cos(s.yaw), sn = Math.sin(s.yaw);
      const from = new V3(s.pos.x + side * 1.6 * cs, s.pos.y - 0.8, s.pos.z - side * 1.6 * sn);
      const dd = hyp(T2.pos.x - from.x, T2.pos.z - from.z), tof = dd / ROCKET_V;
      const tx = T2.pos.x + T2.vx * tof + rand(-2.5, 2.5), tz = T2.pos.z + T2.vz * tof + rand(-2.5, 2.5);
      const v = new V3(tx - from.x, 0.5 - from.y, tz - from.z); v.setLength(ROCKET_V);
      shoot('rocket', from, v, null);
      C.stats.rockets++;
      const nd = nearestView(from.x, from.z);
      if (nd < 150) HX.noise(0.5, { vol: 0.35 * (1 - nd / 150), freq: 900, type: 'bandpass' });
    }
  }
  // the chin gun between salvos
  s.gunT -= dt;
  if (s.burst > 0) { s.bt -= dt; if (s.bt <= 0) { s.bt = 0.08; s.burst--; shipGun(s, T2); } }
  else if (s.gunT <= 0) { s.gunT = rand(2.2, 3.4); if (d3 < 90) { s.burst = 8; s.bt = 0; } }
}
// shot down: it spins down trailing smoke and blows up where it lands
function shipFall(s, dt){
  s.fallV += 14 * dt;
  s.pos.y -= s.fallV * dt; s.pos.x += s.vel.x * dt; s.pos.z += s.vel.z * dt; s.vel.multiplyScalar(Math.exp(-0.5 * dt));
  s.yaw += dt * 5; s.roll = Math.sin(s.t * 3) * 0.45; s.pitch = 0.3;
  s.smokeT = (s.smokeT || 0) - dt;
  if (s.smokeT <= 0) { s.smokeT = 0.05; puff(s.pos.x, s.pos.y, s.pos.z, rand(-1, 1), 1, rand(-1, 1), 0.8, 3.5, 2.2, 0x2a2826, 0.9, 0); if (Math.random() < 0.5) fire(s.pos.x, s.pos.y, s.pos.z, 0, 0, 0, 0.6, 1.6, 0.35); }
  if (s.pos.y > (s.roofY || 0) + 1) return;
  removeAir(s);
  C.shipT = 20;
  boom(s.pos.x, Math.max(0.5, s.roofY || 0), s.pos.z, 9, 220, { big: true });
}
function shipHurt(s, d, at, p){
  if (s.state === 'down') return;
  s.hp -= d;
  HX.burst(at, 5, [0xffd27a, 0xc8ccd2], 4, 0.06, 0.3, -14, 0.3);
  if (s.hp > 0) return;
  s.hp = 0; s.state = 'down'; s.fallV = 0; C.stats.shipsDown = (C.stats.shipsDown || 0) + 1;
  for (const q of HX.G.players) if (!q.remote && !q.bot) HX.toastFor(q, 'Gunship down!', 'They will send another');
  if (HX.RUN && HX.RUN.active) HX.RUN.award(500, 'Gunship down!', s.pos);
  void p;
}
// a crew shot (this page's, or the other page's arriving as a count): did it hit a gunship? (like the police helicopter)
function shipShotTest(p){
  if (!C.air.length) return;
  let dir, o;
  // (the shot's own ray when this page fired it: index.html playerShoot; the top view aims from the car)
  if (!p.remote && !p.bot && p.shotD && p.shotT > (HX.time || 0) - 0.12) { o = vA.copy(p.shotO); dir = vB.copy(p.shotD); }
  else {
    const yaw = p.car && p.seat === 0 ? p.car.h + (p.camOff || 0) : p.yaw, cp = Math.cos(p.pitch || 0);
    dir = vB.set(-Math.sin(yaw) * cp, Math.sin(p.pitch || 0), -Math.cos(yaw) * cp);
    o = p.bot || p.remote || !p.cam ? vA.set(p.pos.x, (p.pos.y || 0) + (p.car ? 1.0 : 1.2), p.pos.z) : vA.copy(p.cam.position);
  }
  for (const s of C.air) {
    if (s.kind !== 'ship' || s.state === 'down') continue;
    const cx = s.pos.x - o.x, cy = s.pos.y - o.y, cz = s.pos.z - o.z;
    const tca = cx * dir.x + cy * dir.y + cz * dir.z; if (tca < 0 || tca > 220) continue;
    if (cx * cx + cy * cy + cz * cz - tca * tca > 3.6 * 3.6) continue;
    if (HX.rayWorld(o, dir, tca) < tca - 2) continue;
    const W = HX.WEAPONS, CARRY = HX.CARRY || [0, 5, 1], w = W && W[CARRY[p.gi | 0]] || { dmg: 10, pellets: 1 };
    shipHurt(s, (w.dmg || 10) * (w.pellets > 1 ? Math.ceil(w.pellets * 0.6) : 1), vC.copy(o).addScaledVector(dir, tca - 1), p);
    if (!p.remote && !p.bot && HX.sfx && HX.sfx.hit) { HX.sfx.hit(false); p.hitT = 0.12; }
    return;
  }
}
function remoteShots(){
  for (const p of HX.G.players) {
    if (!p.remote || !p.net) continue;
    const was = C.rs.get(p.idx) || 0, now = p.net.shots | 0;
    if (now > was && was > 0) for (let k = 0; k < Math.min(now - was, 4); k++) shipShotTest(p);
    C.rs.set(p.idx, now);
  }
}
function shipGun(s, T2){
  vA.set(s.pos.x - Math.sin(s.yaw) * 2, s.pos.y - 1.4, s.pos.z - Math.cos(s.yaw) * 2);
  const sp = hyp(T2.vx, T2.vz), hit = Math.random() < 0.26 * (1 - 0.5 * clamp(sp / 40, 0, 1));
  vB.set(T2.pos.x, 0.8, T2.pos.z); if (!hit) { vB.x += rand(-3, 3); vB.z += rand(-3, 3); vB.y = 0.05; }
  tracer(vA, vB);
  const nd = nearestView(vA.x, vA.z); if (nd < 100) HX.noise(0.04, { vol: 0.18 * (1 - nd / 100), freq: 1400, type: 'highpass' });
  if (!hit) { if (HX.emit && Math.random() < 0.5) HX.emit(vB, vC.set(0, 1.2, 0), 0xcbbd9e, 0.25, 0.4, 1.5, 1); return; }
  if (T2.p.car) HX.carHurt(T2.p.car, 4); else HX.hurtPlayer(T2.p, 5, vA);
}

// ================================================================ airstrikes (level 9+): a jet (or at 10 a bomber) bombs a line down your road
function strikesTick(dt){
  const lv = level();
  if (C.strike) return strikeRun(dt);
  if (lv < 9) return;
  C.strikeT -= dt; if (C.strikeT > 0) return;
  C.strikeT = lv >= 10 ? rand(12, 17) : rand(26, 34);
  if (!launchStrike(lv >= 10 && Math.random() < 0.5)) C.strikeT = 4;
}
function launchStrike(bomber){
  const ps = HX.G.players.filter((p) => !p.down && p.car); if (!ps.length) return false;
  const p = ps[Math.floor(Math.random() * ps.length)], o = p.car;
  const vx = o.ph ? o.ph.vx : -Math.sin(o.h) * o.speed, vz = o.ph ? o.ph.vz : -Math.cos(o.h) * o.speed, sp = hyp(vx, vz);
  const dx = sp > 4 ? vx / sp : -Math.sin(o.h), dz = sp > 4 ? vz / sp : -Math.cos(o.h), vp = Math.max(0, vx * dx + vz * dz);
  const JV = bomber ? 72 : 118, BACK = bomber ? 300 : 430, FALL = bomber ? 1.9 : 1.45;
  // where they'll be when the first bombs land, if they keep going: the line is laid there
  const s0 = vp * (BACK / JV + FALL) / Math.max(0.25, 1 - vp / JV);
  const n = bomber ? 16 : 8, gap = bomber ? 7 : 10, k0 = bomber ? -5 : -3, targets = [];
  for (let k = 0; k < n; k++) targets.push({ s: s0 + (k + k0) * gap, lat: bomber ? (k % 2 ? 3.5 : -3.5) : rand(-1.5, 1.5) });
  C.strike = { kind: bomber ? 'bomber' : 'jet', ox: o.pos.x, oz: o.pos.z, dx, dz, s: -BACK, v: JV, alt: bomber ? 70 : 48, targets, next: 0, t: 0, id: ++C.aid, vis: makePlane(bomber), whoosh: false };
  C.stats.strikes++;
  const cx = o.pos.x + dx * s0, cz = o.pos.z + dz * s0;
  C.flare = { x: cx, z: cz, t: 0 };
  for (const q of HX.G.players) if (!q.remote && !q.bot) HX.toastFor(q, bomber ? 'Carpet bombing!' : 'Airstrike!', 'Get off this road!');
  const nd = nearestView(o.pos.x, o.pos.z);
  if (nd < 120) for (let i = 0; i < 3; i++) HX.tone(880, 0.18, { type: 'square', vol: 0.07, delay: i * 0.32 });
  return true;
}
function strikeRun(dt){
  const S = C.strike;
  S.t += dt; S.s += S.v * dt;
  const x = S.ox + S.dx * S.s, z = S.oz + S.dz * S.s;
  if (S.vis) { S.vis.position.set(x, S.alt, z); S.vis.rotation.set(0, Math.atan2(-S.dx, -S.dz), 0); }
  // the roar as it goes over
  if (!S.whoosh && nearestView(x, z) < 180) { S.whoosh = true; HX.noise(2.2, { vol: 0.5, freq: 420, type: 'lowpass' }); HX.noise(1.4, { vol: 0.25, freq: 2400, type: 'bandpass', delay: 0.4 }); }
  if (HX.G.host) {
    while (S.next < S.targets.length && S.s >= S.targets[S.next].s) {
      const q = S.targets[S.next++], nx = -S.dz, nz = S.dx;
      const bx = S.ox + S.dx * q.s + nx * q.lat, bz = S.oz + S.dz * q.s + nz * q.lat;
      shoot('bomb', new V3(bx, S.alt - 2, bz), new V3(S.dx * 6, -14, S.dz * 6), null);
      C.stats.bombs++;
    }
  }
  if (S.s > 900 || S.t > 20) { if (S.vis) HX.scene.remove(S.vis); C.strike = null; }
}
// the red flare where the bombs will fall
function flareTick(dt){
  const f = C.flare; if (!f) return;
  f.t += dt; if (f.t > 6) { C.flare = null; return; }
  f.pt = (f.pt || 0) - dt;
  if (f.pt <= 0) { f.pt = 0.12; puff(f.x + rand(-0.3, 0.3), 0.4, f.z + rand(-0.3, 0.3), rand(-0.4, 0.4), rand(2.5, 3.5), rand(-0.4, 0.4), 0.5, rand(2.5, 3.5), rand(2.2, 3), Math.random() < 0.7 ? 0xff3a2a : 0xff7a5a, 0.75, 0); fire(f.x, 0.3, f.z, 0, 1, 0, 0.3, 0.6, 0.3); }
}

// ================================================================ models: the gunship, the jet, the bomber
function box(w, h, d, mat, x, y, z, parent, rx, ry, rz){ const m = new T.Mesh(GEO.box, mat); m.scale.set(w, h, d); m.position.set(x || 0, y || 0, z || 0); m.rotation.set(rx || 0, ry || 0, rz || 0); m.castShadow = true; parent.add(m); return m; }
function makeShip(){
  const g = new T.Group(), body = new T.Group(); g.add(body);
  box(1.3, 1.5, 6.0, MAT.olive, 0, 0, 0, body);                          // the fuselage
  box(1.0, 0.9, 1.6, MAT.glass, 0, 0.75, -2.0, body, -0.25);             // the gunner's canopy
  box(1.0, 0.9, 1.5, MAT.glass, 0, 1.05, -0.4, body, -0.2);              // the pilot's, higher
  box(0.5, 0.6, 7.0, MAT.olive, 0, 0.35, 6.0, body);                     // the tail boom
  box(0.15, 2.2, 1.4, MAT.olive, 0, 1.4, 9.2, body, 0.35);               // the fin
  box(3.2, 0.1, 0.8, MAT.olive, 0, 0.6, 8.6, body);                      // the tailplane
  box(4.6, 0.18, 1.1, MAT.dark, 0, -0.1, 0.3, body);                     // stub wings
  for (const s of [-1, 1]) { const pod = new T.Mesh(GEO.pod, MAT.dark); pod.position.set(s * 1.9, -0.5, 0.3); pod.rotation.x = Math.PI / 2; body.add(pod); }
  box(0.3, 0.3, 1.4, MAT.dark, 0, -1.0, -2.6, body);                     // the chin gun
  for (const s of [-1, 1]) box(0.12, 0.8, 0.12, MAT.dark, s * 0.6, -1.1, -1.0, body), box(0.12, 0.12, 3.2, MAT.dark, s * 0.6, -1.5, 0.2, body);   // skids
  box(0.9, 0.5, 1.8, MAT.dark, 0, 1.0, 0.8, body);                       // the engines
  const rotor = new T.Group(); rotor.position.set(0, 1.55, 0.6); body.add(rotor);
  const disc = new T.Mesh(GEO.disc, MAT.rotor); disc.rotation.x = -Math.PI / 2; disc.scale.setScalar(7.5); rotor.add(disc);
  for (let i = 0; i < 2; i++) box(15, 0.06, 0.45, MAT.dark, 0, 0.02, 0, rotor, 0, i * Math.PI / 2, 0);
  const tail = new T.Group(); tail.position.set(0.35, 1.4, 9.4); body.add(tail);
  box(0.06, 2.4, 0.3, MAT.dark, 0, 0, 0, tail); box(0.06, 0.3, 2.4, MAT.dark, 0, 0, 0, tail);
  HX.scene.add(g);
  return { g, body, rotor, tail };
}
function makePlane(bomber){
  const g = new T.Group(), k = bomber ? 1.9 : 1;
  const mat = bomber ? MAT.grey : MAT.jet;
  box(1.4 * k, 1.4 * k, 14 * k, mat, 0, 0, 0, g);                                       // fuselage
  box(1.0 * k, 0.7 * k, 2.4 * k, MAT.glass, 0, 0.8 * k, -4.0 * k, g);                  // canopy
  if (bomber) {
    box(34, 0.4, 4.2, mat, 0, 0, -0.5, g);                                              // straight wings
    for (const s of [-1, 1]) for (const e of [5, 10]) box(1.0, 1.0, 3.0, MAT.dark, s * e, -0.7, -1.4, g);
    box(12, 0.3, 2.6, mat, 0, 0.6, 12, g);
    box(0.3, 4.5, 3.0, mat, 0, 2.6, 12.5, g);
  } else {
    // swept wings as two angled boxes, twin fins, the engine glow
    for (const s of [-1, 1]) box(7.5, 0.25, 3.2, mat, s * 3.6, 0, 1.0, g, 0, s * 0.45, 0);
    for (const s of [-1, 1]) box(3.0, 0.2, 1.8, mat, s * 1.6, 0, 6.2, g, 0, s * 0.4, 0);
    for (const s of [-1, 1]) box(0.2, 2.6, 2.2, mat, s * 0.8, 1.4, 5.8, g, 0, 0, s * 0.25);
    const glow = new T.Mesh(GEO.flame, MAT.flame); glow.position.set(0, 0, 7.4); glow.rotation.y = Math.PI; glow.scale.set(1.3, 1.3, 1.6); g.add(glow);
  }
  HX.scene.add(g);
  return g;
}
function shipVisual(s, dt){
  const v = s.vis; if (!v) return;
  v.g.position.copy(s.pos);
  v.g.rotation.set(0, s.yaw, 0); v.body.rotation.set(s.pitch, 0, s.roll);
  v.rotor.rotation.y += dt * 24; v.tail.rotation.x += dt * 30;
}
function removeAir(s){ if (s.vis) HX.scene.remove(s.vis.g); const i = C.air.indexOf(s); if (i >= 0) C.air.splice(i, 1); }

// ================================================================ the sky on fire (level 10), the end of a run
function vignette(dt){
  const lv = running() ? HX.RUN.level : 0, want = HX.G.phase === 'play' ? (lv >= 10 ? 1 : lv >= 9 ? 0.45 : 0) : 0;
  C.vigA += (want - C.vigA) * Math.min(1, dt * 1.5);
  if (!C.vig) return;
  const on = C.vigA > 0.01;
  C.vig.style.display = on ? 'block' : 'none';
  if (on) C.vig.style.opacity = (C.vigA * (0.75 + 0.25 * Math.sin(HX.time * 2.2))).toFixed(3);
}
function clearAll(){
  for (const m of C.mines.slice()) dropMine(m);
  for (const s of C.shots.slice()) dropShot(s);
  for (const a of C.air.slice()) removeAir(a);
  if (C.strike) { if (C.strike.vis) HX.scene.remove(C.strike.vis); C.strike = null; }
  C.flare = null;
  for (const q of C.puffs.concat(C.fires)) if (q) q.m.visible = false;
  for (const f of C.fx) f.m.visible = false;
  for (const q of C.scorch) if (q) q.m.visible = false;          // (a new run is a new world: no marks left floating on its roads)
  for (const [, m] of C.net.mines) HX.scene.remove(m.g); C.net.mines.clear();
  for (const [, s] of C.net.shots) HX.scene.remove(s.m); C.net.shots.clear();
  for (const [, a] of C.net.air) HX.scene.remove(a.g); C.net.air.clear();
  for (const c of HX.cars) if (c.hopY || c.hopV) { c.hopY = 0; c.hopV = 0; c.hopRamp = false; c.hopG = 0; c.hopAir = 0; c.pos.y = 0; c.prev.y = 0; c.v.group.position.y = 0; c.v.group.rotation.x = 0; c.v.group.rotation.z = 0; }
  C.mineT = 2; C.shipT = 3; C.strikeT = 14; C.tankT = 0; C.lv = 0;
}

// ================================================================ the radar
function minimap(HX_, x, toPx){
  const t = HX.time, host = HX.G.host;
  const mines = host ? C.mines : [...C.net.mines.values()];
  x.fillStyle = Math.floor(t * 5) % 2 ? '#ff3a2a' : '#7a1a10';
  for (const m of mines) { const [px, py] = toPx(m.x, m.z); if (hyp(px - 75, py - 75) > 72) continue; x.beginPath(); x.arc(px, py, 2.2, 0, TAU); x.fill(); }
  // tanks: an olive block with a barrel
  for (const c of HX.cars) {
    if (vt(c) !== 'tank' || c.wreck) continue;
    const [px, py] = toPx(c.pos.x, c.pos.z); if (hyp(px - 75, py - 75) > 72) continue;
    x.fillStyle = '#4a5530'; x.strokeStyle = '#ffffff'; x.lineWidth = 1; x.beginPath(); x.rect(px - 4, py - 4, 8, 8); x.fill(); x.stroke();
  }
  // gunships and planes
  const air = host ? C.air.map((a) => ({ x: a.pos.x, z: a.pos.z, kind: a.kind })) : [...C.net.air.values()].map((a) => ({ x: a.g.position.x, z: a.g.position.z, kind: a.kind }));
  if (C.strike && host) air.push({ x: C.strike.ox + C.strike.dx * C.strike.s, z: C.strike.oz + C.strike.dz * C.strike.s, kind: 'jet' });
  for (const a of air) {
    let [px, py] = toPx(a.x, a.z);
    const dd = hyp(px - 75, py - 75); if (dd > 68) { px = 75 + (px - 75) / dd * 66; py = 75 + (py - 75) / dd * 66; }
    x.fillStyle = a.kind === 'ship' ? '#2f3523' : '#5a6068'; x.strokeStyle = '#ff5a3a'; x.lineWidth = 1.5;
    x.beginPath(); x.moveTo(px, py - 6); x.lineTo(px + 5, py + 4); x.lineTo(px - 5, py + 4); x.closePath(); x.fill(); x.stroke();
  }
  // where the bombs will fall
  if (C.flare) {
    const [px, py] = toPx(C.flare.x, C.flare.z);
    x.strokeStyle = Math.floor(t * 6) % 2 ? '#ff2a1a' : '#ffd0c0'; x.lineWidth = 2;
    x.beginPath(); x.arc(px, py, 7, 0, TAU); x.stroke(); x.beginPath(); x.moveTo(px - 5, py - 5); x.lineTo(px + 5, py + 5); x.moveTo(px + 5, py - 5); x.lineTo(px - 5, py + 5); x.stroke();
  }
}

// ================================================================ online: the host sends it, the other page draws it
function netWrite(HX_, x){
  if (!HX.G.host) return;
  if (!C.mines.length && !C.shots.length && !C.air.length && !C.strike && !C.out.b.length && !C.out.t.length && !C.flare) return;
  const tu = [];
  for (const c of HX.cars) if (c.v && c.v.turret && c.gun) tu.push([c.id, Math.round(c.gun.yaw * 100) / 100]);
  const air = C.air.map((a) => [a.id, 0, r1(a.pos.x), r1(a.pos.y), r1(a.pos.z), Math.round(a.yaw * 100) / 100, Math.round(a.pitch * 100) / 100, Math.round(a.roll * 100) / 100, r1(a.vel.x), r1(a.vel.z)]);
  if (C.strike) { const S = C.strike; air.push([S.id, S.kind === 'bomber' ? 2 : 1, r1(S.ox + S.dx * S.s), S.alt, r1(S.oz + S.dz * S.s), Math.round(Math.atan2(-S.dx, -S.dz) * 100) / 100, 0, 0, r1(S.dx * S.v), r1(S.dz * S.v)]); }
  x.cz = {
    m: C.mines.map((m) => [m.id, r1(m.x), r1(m.z)]),
    s: C.shots.map((s) => [s.id, s.kind === 'bomb' ? 2 : s.kind === 'rocket' ? 1 : 0, r1(s.pos.x), r1(s.pos.y), r1(s.pos.z), r1(s.vel.x), r1(s.vel.y), r1(s.vel.z)]),
    a: air, b: C.out.b.splice(0), t: C.out.t.splice(0), tu, f: C.flare ? [r1(C.flare.x), r1(C.flare.z)] : 0
  };
}
function netRead(HX_, x){
  if (HX.G.host) return;
  const z = x.cz;
  if (!z) { if (C.net.mines.size || C.net.shots.size || C.net.air.size) clearAll(); return; }
  // mines
  const seenM = new Set();
  for (const [id, mx, mz] of z.m || []) { seenM.add(id); if (!C.net.mines.has(id)) { const m = addMine(id, mx, mz); C.mines.splice(C.mines.indexOf(m), 1); C.net.mines.set(id, m); } }
  for (const [id, m] of C.net.mines) if (!seenM.has(id)) { HX.scene.remove(m.g); C.net.mines.delete(id); }
  // shells, rockets, bombs: positions and velocities (moved on between messages)
  const seenS = new Set();
  for (const [id, k, sx, sy, sz, vx, vy, vz] of z.s || []) {
    seenS.add(id);
    let s = C.net.shots.get(id);
    if (!s) { const kind = k === 2 ? 'bomb' : k === 1 ? 'rocket' : 'shell'; s = { kind, m: shotMesh(kind), pos: new V3(), vel: new V3(), trailT: 0 }; HX.scene.add(s.m); C.net.shots.set(id, s); }
    s.pos.set(sx, sy, sz); s.vel.set(vx, vy, vz);
  }
  for (const [id, s] of C.net.shots) if (!seenS.has(id)) { HX.scene.remove(s.m); C.net.shots.delete(id); }
  // aircraft
  const seenA = new Set();
  for (const [id, k, ax, ay, az, yaw, pitch, roll, vx, vz] of z.a || []) {
    seenA.add(id);
    let a = C.net.air.get(id);
    if (!a) {
      if (k === 0) { const v = makeShip(); a = { kind: 'ship', g: v.g, ship: v }; }
      else a = { kind: k === 2 ? 'bomber' : 'jet', g: makePlane(k === 2) };
      a.pos = new V3(ax, ay, az); a.g.position.copy(a.pos); C.net.air.set(id, a);
    }
    a.pos.set(ax, ay, az); a.vx = vx; a.vz = vz; a.yaw = yaw; a.pitch = pitch; a.roll = roll;
  }
  for (const [id, a] of C.net.air) if (!seenA.has(id)) { HX.scene.remove(a.g); C.net.air.delete(id); }
  // explosions (each once) and tracers
  for (const [seq, bx, by, bz, r, big] of z.b || []) {
    if (seq <= C.net.seen) continue;
    C.net.seen = seq;
    boomFx(bx, by, bz, r, !!big);
    // throw our own car
    for (const p of HX.G.players) if (!p.remote && p.car && p.seat === 0) { const c = p.car, d = hyp(c.pos.x - bx, c.pos.z - bz), R = r + 1.6; if (d < R) kick(c, bx, bz, 1 - d / R); }
  }
  for (const [ax, ay, az, bx, by, bz] of z.t || []) HX.tracer(vA.set(ax, ay, az), vB.set(bx, by, bz));
  for (const [id, yaw] of z.tu || []) { const c = HX.cars.find((o) => o.id === id); if (c && c.v.turret) c.v.turret.rotation.y = yaw; }
  C.flare = z.f ? { x: z.f[0], z: z.f[1], t: 0 } : null;
}
// the other page: move what's in flight between messages
function guestTick(dt){
  for (const [, s] of C.net.shots) {
    if (s.kind === 'bomb') s.vel.y -= G9 * dt;
    s.pos.addScaledVector(s.vel, dt); s.m.position.copy(s.pos); vB.copy(s.pos).add(s.vel); s.m.lookAt(vB);
    if (s.kind === 'rocket' && Math.random() < 0.7) puff(s.pos.x, s.pos.y, s.pos.z, 0, 0.4, 0, 0.35, 1.8, 1.2, 0xe4e0d8, 0.55, 0);
  }
  for (const [, a] of C.net.air) {
    a.pos.x += (a.vx || 0) * dt; a.pos.z += (a.vz || 0) * dt;
    a.g.position.lerp(a.pos, Math.min(1, dt * 8));
    a.g.rotation.set(0, a.yaw || 0, 0);
    if (a.ship) { a.ship.body.rotation.set(a.pitch || 0, 0, a.roll || 0); a.ship.rotor.rotation.y += dt * 24; a.ship.tail.rotation.x += dt * 30; }
  }
}

// ================================================================ the module
function makeMats(){
  const std = (c, o) => new T.MeshStandardMaterial(Object.assign({ color: new T.Color(c).convertSRGBToLinear(), roughness: 0.75, metalness: 0.1, flatShading: true }, o || {}));
  MAT.olive = std(0x4a5530); MAT.dark = std(0x23251f); MAT.grey = std(0x7a8088, { metalness: 0.35, roughness: 0.5 }); MAT.jet = std(0x5a6068, { metalness: 0.4, roughness: 0.45 });
  MAT.glass = std(0x1a2430, { roughness: 0.1, metalness: 0.5 });
  MAT.rotor = new T.MeshBasicMaterial({ color: 0x15161a, transparent: true, opacity: 0.28, depthWrite: false, side: T.DoubleSide });
  MAT.mine = std(0x3e4a26); MAT.mineTop = std(0x2a2c24);
  MAT.mineLight = new T.MeshBasicMaterial({ color: 0xff2a1a });
  MAT.shell = new T.MeshBasicMaterial({ color: 0xffe9a0 });
  MAT.flame = new T.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9, blending: T.AdditiveBlending, depthWrite: false });
  MAT.bomb = std(0x3a3c36);
  // a soft round glow (the mines' light) and a burnt patch (scorch marks)
  const tex = (draw) => { const cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d'); draw(x); return new T.CanvasTexture(cv); };
  const glow = tex((x) => { const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); });
  MAT.mineGlow = new T.SpriteMaterial({ map: glow, color: 0xff3020, blending: T.AdditiveBlending, transparent: true, depthWrite: false });
  MAT.glowTex = glow;
  // a puff: a few soft blobs together, lumpy at the edge like real smoke
  MAT.puffTex = tex((x) => { x.clearRect(0, 0, 64, 64); for (const [cx, cy, r, a] of [[32, 34, 22, 0.9], [22, 28, 14, 0.7], [42, 27, 15, 0.7], [30, 20, 13, 0.6], [40, 40, 13, 0.6], [22, 40, 12, 0.6]]) { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, 'rgba(255,255,255,' + a + ')'); g.addColorStop(0.6, 'rgba(255,255,255,' + a * 0.5 + ')'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); } });
  MAT.scorchTex = tex((x) => { const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.55, 'rgba(255,255,255,.7)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); });
  GEO.box = new T.BoxGeometry(1, 1, 1);
  GEO.ball = new T.IcosahedronGeometry(1, 1);
  GEO.disc = new T.CircleGeometry(1, 20);
  GEO.mine = new T.CylinderGeometry(0.55, 0.62, 0.14, 14); GEO.mine.translate(0, 0.07, 0);
  GEO.mineTop = new T.CylinderGeometry(0.3, 0.34, 0.08, 12);
  GEO.mineLight = new T.SphereGeometry(0.1, 8, 6);
  GEO.shell = new T.CylinderGeometry(0.09, 0.09, 1.6, 6); GEO.shell.rotateX(Math.PI / 2);
  GEO.rocket = new T.CylinderGeometry(0.1, 0.1, 1.3, 6); GEO.rocket.rotateX(Math.PI / 2);
  GEO.flame = new T.ConeGeometry(0.22, 0.9, 6); GEO.flame.rotateX(-Math.PI / 2);
  GEO.bomb = new T.CylinderGeometry(0.22, 0.22, 1.4, 8); GEO.bomb.rotateX(Math.PI / 2);
  GEO.fins = new T.BoxGeometry(0.7, 0.7, 0.05); GEO.fins.translate(0, 0, -0.65);
  GEO.pod = new T.CylinderGeometry(0.28, 0.28, 1.4, 8);
}

window.HeistChaos = {
  init(hx){
    HX = hx; T = HX.THREE; V3 = T.Vector3;
    vA = new V3(); vB = new V3(); vC = new V3();
    makeMats();
    // one light for the flash of an explosion, always in the scene (so the number of lights never changes), dark until then
    if (!quiet()) { C.flash = new T.PointLight(0xffa050, 0, 36, 2); HX.scene.add(C.flash); }
    const vig = document.createElement('div');
    vig.id = 'chaosVig';
    vig.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4;display:none;background:radial-gradient(ellipse at center, rgba(255,80,20,0) 52%, rgba(255,70,20,.28) 80%, rgba(170,20,0,.5) 100%)';
    document.body.appendChild(vig); C.vig = vig;
    // a little camera shake, near where something happened (every local player)
    if (!HX.shake) HX.shake = (x, z, amt, r) => { for (const p of HX.G.players) { if (p.remote || p.bot) continue; const d = hyp(p.pos.x - x, p.pos.z - z); if (d < r) p.shake = Math.max(p.shake || 0, amt * (1 - d / r)); } };
    HX.CHAOS = {
      unitFor, crewFor, retire, MIX, boom: (x, y, z, r, dmg, o) => boom(x, y, z, r, dmg, o), clear: clearAll,
      fx: { puff, fire, glowTex: () => MAT.glowTex },
      get mines(){ return HX.G.host ? C.mines : [...C.net.mines.values()]; }, get air(){ return C.air; }, get shots(){ return C.shots; }, get strike(){ return C.strike; }, stats: C.stats,
      debug: { mine: (x, z) => addMine(++C.mid, x, z), ship: () => spawnShip(), downShip: () => { const s = C.air.find((a) => a.kind === 'ship' && a.state !== 'down'); if (s) shipHurt(s, 9999, s.pos, null); return !!s; }, strike: (bomber) => { if (C.strike) return false; return launchStrike(!!bomber); }, shoot: (c) => { if (c && c.gun) c.gun.t = 0; } }
    };
    HX.on('menu', () => clearAll());
    HX.on('shot', (d) => { if (HX.G.host && d && d.by && HX.G.players.indexOf(d.by) >= 0) shipShotTest(d.by); });
    HX.on('start', () => clearAll());
  },
  frame(hx, dt){
    if (!HX) return;
    try {
      const G = HX.G;
      vignette(dt || 0);
      if (G.phase === 'menu') return;
      fxTick(dt); hops(G.paused && !G.net ? 0 : dt * (HX.timeScale === undefined ? 1 : HX.timeScale)); flareTick(dt);      // (the hops on the game's clock: slow motion)
      if (G.phase !== 'play' || G.paused) return;
      if (!G.host) { guestTick(dt); minesTick(dt); return; }
      C.tankT -= dt;
      guns(dt); shotsTick(dt); minesTick(dt); shipsTick(dt); strikesTick(dt); remoteShots();
      for (const a of C.air) if (a.kind === 'ship') shipVisual(a, dt);
    } catch (e) { if (!C.err || C.err++ < 20) { C.err = C.err || 1; console.error('HeistChaos', e); } }
  },
  minimap, netWrite, netRead,
  get state(){ return C; }
};
})();
