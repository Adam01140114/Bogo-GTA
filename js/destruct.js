// Bogo GTA: destruction. window.HeistDestruct (HX.DESTR) is everything about hitting things that isn't the raw
// physics (js/vehicles.js owns that: props, debris bodies, impulses). See DESTRUCTION.md for the whole system.
//  - CFG: the one place for the numbers (units in the comments), QUALITY: the cosmetic presets (low..ultra; never
//    gameplay: what breaks, how hard, scoring and the solid-debris budget are the same on every preset)
//  - MAT: materials (wood, glass, metal, plastic, concrete, veg, cardboard): their sounds, dust and bits
//  - impact(): every collision worth knowing about, normalised (its energy, a severity), de-duplicated, counted,
//    and turned into effects scaled by severity and material (sparks, dust, leaves, a flash, a sound, a shake)
//  - onProp(): a prop changed state (bent, glass gone, felled, shoved, flattened, broken): effects, points,
//    explosive drums, the chain-reaction count
//  - the run's memory (records by a prop's stable key): a fence broken stays broken when its chunk comes back;
//    cleared when the world is reseeded for a new run
//  - vehicles: damage zones (front, rear, sides, wheels, roof) on top of the one hp; what they do to the car (a
//    little top speed and pull, never undriveable), how they look (smoke where it's hurt), the HUD's little car
//  - rollovers: a hard enough side hit tips a car onto two wheels, over onto its side or its roof (and on again);
//    it slides to a stop and rights itself (players after a moment, everyone else a bit later)
//  - tyre marks and off-road dust; the settings (detail, motion); the debug overlay (F10 or ?debug=destruct);
//    the playground (?playground)
(function(){
'use strict';

let HX = null, T = null;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rnd = (a, b) => a + Math.random() * (b - a);
const pickA = (a) => a[Math.floor(Math.random() * a.length)];
const hyp = Math.hypot;
const now = () => performance.now();

// ================================================================ configuration (units: m, s, kg, J)
const CFG = {
  // x every prop kind's break energy (1 = as tuned in js/vehicles.js PK; the playground has a slider)
  thrScale: 1,
  // severity by a hit's energy E = 0.5 x reduced mass x closing speed^2. For a 1300 kg car into a wall:
  // moderate from ~3 m/s, severe from ~9 m/s, extreme from ~20 m/s
  sev: { moderate: 6000, severe: 50000, extreme: 250000 },
  // the same two things make one event per this long (leaning on a wall is not a hit every tick), s
  cooldown: 0.35,
  // chain reactions: how many generations deep debris may break things (the player's hit is 0), how many chain
  // breaks a second at most, explosive drums: at most this many booms in this many seconds (the rest fizzle)
  chain: { maxGen: 3, perSec: 14, boomMax: 4, boomWindow: 4 },
  // solid debris in the world at once (gameplay: the same on every quality preset)
  budget: { solids: 48 },
  car: {
    zoneK: 0.0042,        // zone damage per (m/s of speed change)^2, before the vehicle's armour
    wheelNear: 0.55,      // a hit this close to a corner (share of the half length / width) reaches that wheel
    engineAt: 0.5,        // front damage from which the engine suffers ...
    vmaxLoss: 0.12,       // ... down to this much less top speed at full front damage
    accLoss: 0.2,         // ... and this much less pull
    pullMax: 0.035,       // a bent wheel pulls the steering this much (share of full lock) at worst
    gripLoss: 0.08,       // ... and this much less grip
    // armour: zone damage multiplier by vehicle type (heavier and armoured take less; a sports car more)
    armour: { getaway: 0.85, police: 0.8, inter: 0.85, swat: 0.35, suv: 0.6, jeep: 0.55, tank: 0.04, bus: 0.45, truck: 0.45, tow: 0.45, van: 0.75, icecream: 0.8, ambulance: 0.7, pickup: 0.7, sports: 1.25, racer: 1.3, hatch: 1.15, sedan: 1, taxi: 1 }
  },
  tip: {
    from: 4,              // m/s of sideways speed change before a hit starts to roll a car
    k: 0.37,              // roll rate (rad/s) per m/s over that
    rideUp: 0.35,         // rad: past this the car is "tipped" (no grip to drive with)
    rightAfter: { player: 1.1, ai: 2.6 },     // s at rest on its side or roof before it rights itself
    landHurt: 10          // hp lost landing on the roof (more with a harder fall)
  },
  launch: { dv: 15, ratio: 2.5, maxV: 5.5 },  // a light car hit this hard by one this much heavier leaves the ground
  points: { A: 5, B: 10, C: 0, D: 25, tree: 30, chain: 15, debrisTakedown: 60, rollover: 40, kaboom: 20, decay: 0.6, decayT: 6 }
};
// cosmetic presets: bits (instanced chunks), light physical bodies (car parts, crates, cones), how many bits each
// break throws (x), how long they stay (x), particle effects (x), tyre marks
const QUALITY = {
  low:    { chunks: 60,  parts: 40,  chunkMul: 0.5, lifeMul: 0.6,  fx: 0.5, marks: 0 },
  medium: { chunks: 120, parts: 80,  chunkMul: 0.8, lifeMul: 0.85, fx: 0.8, marks: 240 },
  high:   { chunks: 200, parts: 140, chunkMul: 1,   lifeMul: 1,    fx: 1,   marks: 480 },
  ultra:  { chunks: 240, parts: 220, chunkMul: 1.4, lifeMul: 1.5,  fx: 1.3, marks: 800 }
};
// materials: what a hit sounds like and what comes off it
const MAT = {
  wood:      { dust: [0xc8a878, 0xa88a5a, 0xd8c098], snd: 'wood' },
  glass:     { dust: [0xd8ecf6, 0xffffff, 0x9ec8dc], snd: 'glass', glint: true },
  metal:     { dust: [0x9aa0a8, 0x6a6e76], snd: 'metal', sparks: true },
  plastic:   { dust: [0xf4f4f0, 0xd8342a], snd: 'plastic' },
  concrete:  { dust: [0xcac5bb, 0xb0aa9e, 0xd8d2c4], snd: 'concrete', puff: true },
  veg:       { dust: [0x5fa843, 0x4f9a3a, 0x7ac043, 0x3f7a2a], snd: 'leaves', leaves: true },
  cardboard: { dust: [0xc89a62, 0xe8d8b8], snd: 'cardboard' },
  body:      { dust: [0x9aa0a8], snd: 'metal', sparks: true }
};

const S = {
  q: 'high', motion: true, debug: false, pg: null,
  rec: new Map(), seed: null,
  stats: { events: 0, filtered: 0, sevSum: 0, sevN: 0, breaks: 0, chainBreaks: 0, booms: 0, fizzles: 0, nan: 0, trimmed: 0, trimmedSolid: 0, tips: 0, rolls: 0, launches: 0, dup: 0 },
  win: [],                // [time, kind] of recent events (per-second rates)
  pairT: new Map(),       // pair key -> last time (the cooldown)
  chainT: [], boomT: [],
  fires: [],              // explosive drums burning down
  marks: null, flash: null, lines: null, contacts: [],
  scoreKind: new Map(), scored: new Set(),
  fxMs: 0, ft: [], lastF: 0, hud: new Map(), sndT: [], err: 0, sevMax: {}
};
const qv = (k) => (QUALITY[S.q] || QUALITY.high)[k];
const sevOf = (E) => E >= CFG.sev.extreme ? 3 : E >= CFG.sev.severe ? 2 : E >= CFG.sev.moderate ? 1 : 0;
const SEVN = ['minor', 'moderate', 'severe', 'extreme'];
const G = () => HX.G;
const localDriver = (car) => car && G().players.find((p) => p.car === car && p.seat === 0 && !p.remote && !p.bot);
const isPlayerCar = (car) => !!(car && car.seats && car.seats.some((i) => i !== null && i !== undefined && G().players[i] && !G().players[i].bot));
const camD = (x, z) => { let d = 1e9; for (const v of HX.views || []) { const p = v.p && (v.p.car ? v.p.car.pos : v.p.pos); if (p) d = Math.min(d, hyp(p.x - x, p.z - z)); } return d; };
let V1 = null, V2 = null;

// ================================================================ the run's memory
function recordOf(key){
  const sd = HX.ENDLESS ? HX.ENDLESS.seed : 0;
  if (S.seed !== sd) { S.rec.clear(); S.seed = sd; }
  return S.rec.get(key) || null;
}
function save(key, r){ r.t = HX.time; S.rec.set(key, r); }
function resetRun(){ S.rec.clear(); S.seed = HX.ENDLESS ? HX.ENDLESS.seed : 0; S.scored.clear(); S.scoreKind.clear(); S.fires.length = 0; S.chainT.length = 0; S.boomT.length = 0; }

// ================================================================ sounds: each material its own, a little different every time
function sound(mat, v, x, z){
  if (!HX.noise || !HX.tone || !HX.AC || !HX.AC.ctx) return;
  const d = camD(x, z); if (d > 70) return;
  // a few at a time: in a pile-up the quiet ones are dropped
  const t = now(); while (S.sndT.length && t - S.sndT[0] > 120) S.sndT.shift();
  const k = (1 - d / 70) * clamp(v, 0.25, 1.2);
  if (S.sndT.length >= 5 && k < 0.6) return;
  S.sndT.push(t);
  const p = rnd(0.88, 1.14);
  const M = MAT[mat] ? MAT[mat].snd : mat;
  if (M === 'wood') { HX.noise(0.2 * p, { vol: 0.28 * k, freq: 520 * p, type: 'lowpass' }); HX.tone(140 * p, 0.12, { type: 'square', vol: 0.05 * k, slide: 80 }); HX.noise(0.07, { vol: 0.16 * k, freq: 1900 * p, type: 'bandpass', q: 2, delay: 0.05 }); HX.noise(0.05, { vol: 0.1 * k, freq: 2600 * p, type: 'bandpass', q: 3, delay: 0.11 }); }
  else if (M === 'metal') { HX.tone(rnd(240, 420), 0.4, { type: 'triangle', vol: 0.1 * k, slide: rnd(140, 220) }); HX.tone(rnd(900, 1500), 0.3, { type: 'sine', vol: 0.045 * k }); HX.tone(rnd(1800, 2600), 0.18, { type: 'sine', vol: 0.02 * k, delay: 0.02 }); HX.noise(0.12, { vol: 0.15 * k, freq: 2100 * p, type: 'bandpass' }); }
  else if (M === 'glass') { HX.noise(0.32, { vol: 0.13 * k, freq: 5200 * p, type: 'highpass' }); for (let i = 0; i < 3; i++) HX.tone(rnd(2400, 4200), 0.07, { type: 'triangle', vol: 0.03 * k, delay: 0.04 + i * rnd(0.04, 0.08) }); }
  else if (M === 'concrete') { HX.noise(0.3 * p, { vol: 0.32 * k, freq: 300 * p, type: 'lowpass' }); HX.tone(62 * p, 0.25, { type: 'sine', vol: 0.12 * k, slide: 35 }); HX.noise(0.4, { vol: 0.06 * k, freq: 1400, type: 'bandpass', q: 0.7, delay: 0.08 }); }
  else if (M === 'leaves') { HX.noise(0.45 * p, { vol: 0.12 * k, freq: 3200 * p, type: 'bandpass', q: 0.6 }); HX.noise(0.12, { vol: 0.1 * k, freq: 700, type: 'lowpass' }); }
  else if (M === 'cardboard') { HX.noise(0.14 * p, { vol: 0.16 * k, freq: 900 * p, type: 'bandpass', q: 1.2 }); HX.tone(110 * p, 0.08, { type: 'triangle', vol: 0.06 * k, slide: 60 }); }
  else if (M === 'water') { HX.noise(1.2, { vol: 0.2 * k, freq: 1800, type: 'bandpass', q: 0.6 }); HX.tone(180, 0.2, { type: 'triangle', vol: 0.06 * k, slide: 90 }); }
  else { HX.tone(rnd(200, 290), 0.12, { type: 'triangle', vol: 0.08 * k, slide: 120 }); HX.noise(0.1, { vol: 0.15 * k, freq: 900 * p, type: 'bandpass' }); }
}

// ================================================================ effects
function puff(x, y, z, cols, n, spd, size, life){
  if (!HX.emit) return;
  n = Math.round(n * qv('fx')); if (n <= 0) return;
  V1.set(x, y, z);
  for (let i = 0; i < n; i++) { V2.set(rnd(-1, 1) * spd, rnd(0.4, 1.2) * spd, rnd(-1, 1) * spd); HX.emit(V1, V2, pickA(cols), size * rnd(0.7, 1.3), life * rnd(0.7, 1.3), 0.4, 1.6); }
}
function bits(x, y, z, cols, n, spd, dx, dz){
  if (!HX.emit) return;
  n = Math.round(n * qv('fx')); if (n <= 0) return;
  V1.set(x, y, z);
  for (let i = 0; i < n; i++) { V2.set((dx || 0) * spd * 0.5 + rnd(-1, 1) * spd, rnd(1.5, 4), (dz || 0) * spd * 0.5 + rnd(-1, 1) * spd); HX.emit(V1, V2, pickA(cols), rnd(0.04, 0.09), rnd(0.6, 1.4), -11, 0.4); }
}
function sparksAt(x, y, z, n, spd){
  if (!HX.emit) return;
  n = Math.round(n * qv('fx')); V1.set(x, y, z);
  for (let i = 0; i < n; i++) { V2.set(rnd(-1, 1) * 3, rnd(1, 4), rnd(-1, 1) * 3).multiplyScalar(0.4 + Math.min(1, spd / 20)); HX.emit(V1, V2, pickA([0xffe08a, 0xffc040, 0xfff4c0]), rnd(0.03, 0.06), rnd(0.2, 0.45), -12, 0.5); }
}
function leaves(x, y, z, n, spread){ bits(x, y, z, MAT.veg.dust, n, spread || 2.5); }
// a contact flash for the extreme ones: a bright sprite that blooms and goes
function flash(x, y, z, s){
  if (!S.motion || !HX.scene) return;
  if (!S.flash) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,240,1)'); gr.addColorStop(0.35, 'rgba(255,220,140,.7)'); gr.addColorStop(1, 'rgba(255,200,120,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const tx = new T.CanvasTexture(c);
    const m = new T.Sprite(new T.SpriteMaterial({ map: tx, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
    m.visible = false; HX.scene.add(m); S.flash = { m, t: 0, s: 1 };
  }
  S.flash.m.position.set(x, y, z); S.flash.t = 0.18; S.flash.s = s; S.flash.m.visible = true;
}
function shakeFor(car, amt){
  const p = localDriver(car); if (!p) return;
  rumble(p, Math.min(1, amt * 1.8));
  if (!S.motion) amt *= 0.25;
  p.shake = Math.max(p.shake || 0, amt);
}
// the driver's own gamepad (the core's player.padUsed), a short dual rumble; not too often
function rumble(p, k){
  if (!S.motion || !(k > 0.05) || p.padUsed === undefined || !navigator.getGamepads) return;
  const t = now(); if (t - (p._rumT || 0) < 150) return; p._rumT = t;
  try { const g = navigator.getGamepads()[p.padUsed], a = g && g.vibrationActuator; if (a && a.playEffect) a.playEffect('dual-rumble', { duration: 90 + k * 160, strongMagnitude: k, weakMagnitude: k * 0.6 }); } catch (e) { /* no haptics */ }
}

// ================================================================ collisions, normalised
// type: car-prop | car-debris | debris-debris | debris-wall | car-car | car-wall; a, b: the two (b may be a prop,
// a body, a box or a car); (px, pz) the contact, (nx, nz) its normal; vn the closing speed, E the energy
function keyOf(o){ return o ? (o.key || o.id || (o.prop && o.prop.key) || (o.__k || (o.__k = 'o' + (++keyOf.n)))) : '-'; }
keyOf.n = 0;
function impact(type, a, b, px, pz, nx, nz, vn, E, mat){
  const t0 = now();
  try {
    const t = HX.time, k = type + ':' + keyOf(a) + ':' + keyOf(b), last = S.pairT.get(k);
    if (last !== undefined && t - last < CFG.cooldown) { S.stats.filtered++; return -1; }
    S.pairT.set(k, t);
    if (S.pairT.size > 400) { for (const [kk, tt] of S.pairT) if (t - tt > 2) S.pairT.delete(kk); }
    const sev = sevOf(E);
    S.sevMax[type] = Math.max(S.sevMax[type] || 0, sev);
    S.stats.events++; S.stats.sevSum += sev; S.stats.sevN++;
    S.win.push([t, 'hit']);
    if (S.debug) { S.contacts.push({ x: px, z: pz, nx, nz, t, sev }); if (S.contacts.length > 40) S.contacts.shift(); }
    HX.fire('impact', { type, a, b, sev, vn, E, x: px, z: pz });
    if (camD(px, pz) > 80) return sev;
    const M = MAT[mat] || MAT.wood, y = 0.6;
    // the feedback grows with the severity: a nudge is a sound; a big one throws bits, dust and sparks
    if (sev >= 1) sound(mat, 0.35 + sev * 0.25, px, pz);
    if (M.sparks && sev >= 1) sparksAt(px, y, pz, 3 + sev * 4, vn);
    if (M.puff && sev >= 1) puff(px, 0.5, pz, M.dust, 3 + sev * 4, 0.9, 0.35, 1.4);
    if (M.leaves && sev >= 1) leaves(px, 2.4, pz, 6 + sev * 6, 2 + sev);
    if (!M.puff && !M.leaves && sev >= 2) bits(px, y, pz, M.dust, 4 + sev * 3, 2, -nx, -nz);
    if (sev >= 3) flash(px, 0.9, pz, 2.4);
    const car = a && a.ph ? a : b && b.ph ? b : null;
    if (car && sev >= 2 && type !== 'car-car') shakeFor(car, 0.12 + (sev - 2) * 0.2);
    return sev;
  } finally { S.fxMs += now() - t0; }
}

// ================================================================ props changing state (effects, points, drums)
function onProp(p, from, to, o){
  const t0 = now();
  try {
    const K = p.K, M = MAT[K.mat] || MAT.wood, loud = o.loud, sp = hyp(o.vx || 0, o.vz || 0) || 1, dx = (o.vx || 0) / sp, dz = (o.vz || 0) / sp;
    if (to !== from) { S.stats.breaks++; S.win.push([HX.time, 'break']); if (o.gen > 0) { S.stats.chainBreaks++; S.chainT.push(HX.time); } }
    if (loud && !o.fromNet) {
      if (o.squash) { leaves(p.x, 0.8, p.z, 10, 2); sound('leaves', 0.6, p.x, p.z); }
      else if (K.mode === 'tree' && to === 2) { leaves(p.x, 3.5 * (p.sc || 1), p.z, 26, 3.5); puff(p.x, 0.4, p.z, [0x8a6a48, 0xa88a5a], 5, 0.8, 0.3, 1.2); sound('wood', 1.1, p.x, p.z); setTimeout(() => sound('leaves', 1, p.x, p.z), 450); }
      else if (K.mode === 'tree' && o.damage) leaves(p.x, 3 * (p.sc || 1), p.z, 8, 2.2);
      else if (o.loose) { if (M.puff) puff(p.x, 0.3, p.z, M.dust, 4, 0.6, 0.3, 1.0); }
      else if (to > from && M.puff) puff(p.x, 0.5, p.z, M.dust, 8, 1.1, 0.4, 1.6);
      if (to > from && M.sparks && (o.veq || 0) > 8) sparksAt(p.x, 0.5, p.z, 8, o.veq);
      if (to > from && (o.veq || 0) > 14 && to >= 2) flash(p.x, 1, p.z, 2);
    }
    // explosive drums catch when they're knocked loose
    if (K.explode && to >= 2 && from < 2) ignite(p, o.by);
    // points (the escape run, the player's doing, once per thing; the same kind again soon is worth less)
    if (to > from && !o.fromNet) score(p, from, to, o);
    if (to !== from) HX.fire('destruct', { p, kind: p.kind, from, to, by: o.by || null, gen: o.gen || 0, mat: K.mat, cat: K.cat, pos: { x: p.x, z: p.z } });
  } finally { S.fxMs += now() - t0; }
}
function score(p, from, to, o){
  const R = HX.RUN; if (!R || !R.active || !R.award) return;
  const by = o.by; if (!isPlayerCar(by)) return;
  const K = p.K, key = (p.parent ? p.parent.key || p.key : p.key) + ':' + to;
  if (S.scored.has(key)) return; S.scored.add(key);
  let pts = K.mode === 'tree' ? CFG.points.tree : CFG.points[K.cat] || 0, label = K.mode === 'tree' ? 'Timber!' : K.cat === 'D' ? (to >= 2 ? 'Demolished' : 'Wrecked it') : K.cat === 'B' ? 'Smash' : 'Smash';
  if (o.squash) { pts = 2; label = 'Hedge trimmer'; }
  if (o.loose) return;                     // shoving a dumpster isn't worth points on its own (what it hits is)
  if (o.gen > 0) { pts += CFG.points.chain; label = 'Chain reaction'; }
  // the same kind again within a few seconds is worth less (no farming a row of cones)
  const kk = p.kind, prev = S.scoreKind.get(kk), t = HX.time;
  let n = prev && t - prev.t < CFG.points.decayT ? prev.n + 1 : 0;
  S.scoreKind.set(kk, { n, t });
  pts = Math.round(pts * Math.pow(CFG.points.decay, n));
  if (pts < 1) return;
  R.award(pts, label, new T.Vector3(p.x, 1, p.z), n > 0 ? { plain: true, silent: n > 2 } : undefined);
}
function chainOk(b){
  const t = HX.time; while (S.chainT.length && t - S.chainT[0] > 1) S.chainT.shift();
  return S.chainT.length < CFG.chain.perSec;
}

// ================================================================ explosive drums
function ignite(p, by){
  if (S.fires.some((f) => f.p === p)) return;
  S.fires.push({ p, by: by || null, t: rnd(0.9, 1.3), sT: 0 });
}
function firesTick(dt){
  for (let i = S.fires.length - 1; i >= 0; i--) {
    const f = S.fires[i], b = f.p.body, x = b ? b.p.x : f.p.x, z = b ? b.p.z : f.p.z, y = b ? b.p.y : 0.5;
    f.t -= dt; f.sT -= dt;
    if (f.sT <= 0 && camD(x, z) < 80) {
      f.sT = 0.05;
      if (HX.emit) { V1.set(x, y + 0.4, z); V2.set(rnd(-0.5, 0.5), rnd(1.5, 3), rnd(-0.5, 0.5)); HX.emit(V1, V2, pickA([0xff8a3c, 0xffd27a, 0xff5a1c]), rnd(0.12, 0.22), rnd(0.3, 0.5), 2, 1.2); }
      if (Math.random() < 0.3) sparksAt(x, y + 0.3, z, 2, 6);
      if (Math.random() < 0.15) HX.noise && HX.noise(0.2, { vol: 0.05, freq: 6000, type: 'highpass' });
    }
    if (f.t > 0) continue;
    S.fires.splice(i, 1);
    const t = HX.time; while (S.boomT.length && t - S.boomT[0] > CFG.chain.boomWindow) S.boomT.shift();
    if (b && HX.props.dropBody) HX.props.dropBody(b);
    if (S.boomT.length >= CFG.chain.boomMax) { S.stats.fizzles++; puff(x, 0.6, z, [0x3a3634, 0x5a5652], 10, 1, 0.5, 2); continue; }
    S.boomT.push(t); S.stats.booms++;
    if (HX.CHAOS && HX.CHAOS.boom) HX.CHAOS.boom(x, Math.max(0.5, y), z, 5.5, 42, {});
    else { flash(x, 1, z, 4); puff(x, 1, z, [0xff8a3c, 0xffd27a, 0x3a3634], 30, 3, 0.6, 1.4); if (HX.props) for (const q of HX.props.near(x, z, 4.5)) { const ddx = q.x - x, ddz = q.z - z, dd = hyp(ddx, ddz) || 1; HX.props.break(q, ddx / dd, ddz / dd, 16); } }
    if (f.by && isPlayerCar(f.by) && HX.RUN && HX.RUN.active) HX.RUN.award(CFG.points.kaboom, 'Kaboom', new T.Vector3(x, 1, z));
  }
}

// ================================================================ vehicles: damage zones, launches, tipping
const ZONES = ['f', 'b', 'l', 'r', 'roof'];
function zonesOf(c){ return c.dz || (c.dz = { f: 0, b: 0, l: 0, r: 0, roof: 0, w: [0, 0, 0, 0], stage: 1, hp0: c.hp }); }
function vtype(c){ return (c.v && c.v.vtype) || (c.ph && c.ph.S && c.ph.S.vt) || 'sedan'; }
// a hit on a car (from js/vehicles.js processHit): local hit point (lx right, lz back), the push direction in
function carHit(c, P, H, lx, lz, inx, inz){
  const S0 = P.S; if (!S0 || S0.bike) return;
  const dv = H.dv, Z = zonesOf(c), arm = CFG.car.armour[vtype(c)] !== undefined ? CFG.car.armour[vtype(c)] : 1;
  const fz = -lz / S0.hl, fx = lx / S0.hw;
  const amt = dv * dv * CFG.car.zoneK * arm;
  if (amt > 0.005) {
    const zone = Math.abs(fz) * S0.hl > Math.abs(fx) * S0.hw * 1.2 ? (fz > 0 ? 'f' : 'b') : (fx > 0 ? 'r' : 'l');
    Z[zone] = Math.min(1, Z[zone] + amt);
    const near = CFG.car.wheelNear;
    if (Math.abs(fz) > near && Math.abs(fx) > near) { const wi = (fz > 0 ? 0 : 2) + (fx > 0 ? 1 : 0); Z.w[wi] = Math.min(1, Z.w[wi] + amt * 0.8); }
    applyZones(c);
  }
  // what it hit (the world's solid things: a building, a wall, a forest tree): counted, its dust or its leaves
  if (H.kind === 'wall') {
    const b = H.box, small = !!(b && b.x1 - b.x0 < 1.2 && b.z1 - b.z0 < 1.2), vi = H.impact || dv;
    impact('car-wall', c, b || null, H.px, H.pz, H.inx, H.inz, vi, 0.5 * S0.m * vi * vi, small ? 'veg' : 'concrete');
    if (small && dv > 4 && camD(H.px, H.pz) < 70) sound('wood', 0.8, H.px, H.pz);
  }
  // sideways: it rolls (onto two wheels for a moment, or right over)
  if (!c.remote) {
    const cs = Math.cos(c.h), sn = Math.sin(c.h);
    // the push on the car, in its own frame: against the normal that hit it
    const pushX = -inx, lat = Math.abs(pushX) * dv;
    if (lat > CFG.tip.from && !(c.hopY > 0.3)) tipKick(c, S0, Math.sign(pushX) * (lat - CFG.tip.from) * CFG.tip.k);
    // a light car hit very hard by a much heavier one leaves the ground
    const o = H.other;
    if (o && o.ph && o.ph.S && dv > CFG.launch.dv && o.ph.S.m / S0.m > CFG.launch.ratio && !(c.hopY > 0.2) && !(c.hopV > 0)) {
      c.hopV = Math.min(CFG.launch.maxV, dv * 0.22); c.hopSpinX = rnd(-1, 1); c.hopSpinZ = Math.sign(pushX || 1) * rnd(0.6, 1.2); S.stats.launches++;
      void cs; void sn;
    }
  }
  // remember who threw debris at it (a debris takedown)
  if (H.kind === 'debris' && H.by) c._debrisBy = { by: H.by, t: HX.time };
}
// the mechanical side of the zones: a hurt engine pulls less and tops out lower; a bent wheel pulls and grips less
function applyZones(c){
  const Z = c.dz; if (!Z) return;
  const C = CFG.car, f = Math.max(0, (Z.f - C.engineAt) / (1 - C.engineAt));
  c.dmgV = 1 - C.vmaxLoss * f; c.dmgA = 1 - C.accLoss * f;
  const wl = Math.max(Z.w[0], Z.w[2]), wr = Math.max(Z.w[1], Z.w[3]), wmax = Math.max(wl, wr);
  // (a pull towards the bent side; players only feel half of it: it's a game)
  const pk = isPlayerCar(c) ? 0.5 : 1;
  c.pull = (Math.max(0, wr - 0.5) - Math.max(0, wl - 0.5)) * 2 * C.pullMax * pk;
  c.dmgGrip = 1 - C.gripLoss * Math.max(0, (wmax - 0.4) / 0.6);
}
// the stage everyone can read: 1 pristine .. 6 disabled (from the hp, the zones add a little)
function stageOf(c){
  if (c.wreck) return 6;
  const f = c.maxHp ? c.hp / c.maxHp : 1, Z = c.dz, zm = Z ? Math.max(Z.f, Z.b, Z.l, Z.r) : 0;
  const k = Math.min(f, 1 - zm * 0.5);
  return k > 0.9 ? 1 : k > 0.7 ? 2 : k > 0.45 ? 3 : k > 0.22 ? 4 : 5;
}
// repairs fix the zones with the hp: in proportion to what came back, and all of it at full health (a car as good
// as new has nothing bent)
function healTick(c){
  const Z = c.dz; if (!Z) return;
  if (c.hp > Z.hp0 + 0.5) {
    const k = c.hp >= c.maxHp - 0.5 ? 0 : clamp(1 - (c.hp - Z.hp0) / c.maxHp * 1.6, 0, 1);
    for (const z of ZONES) Z[z] *= k; for (let i = 0; i < 4; i++) Z.w[i] *= k; applyZones(c);
  }
  Z.hp0 = c.hp;
}
// a car's own smoke where it's hurt (the front: the engine; the back: the exhaust), sparks under a dying one
function zoneFx(c, dt){
  const Z = c.dz; if (!Z || c.wreck || !HX.emit || (c.pos.y || 0) < -0.3) return;
  if (camD(c.pos.x, c.pos.z) > 70) return;
  Z.fxT = (Z.fxT || 0) - dt; if (Z.fxT > 0) return;
  const st = stageOf(c), S0 = c.ph && c.ph.S; if (!S0) return;
  const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
  if (Z.f > 0.4) { Z.fxT = 0.35 / Z.f / qv('fx'); V1.set(c.pos.x + fx * S0.hl * 0.75 + rnd(-0.3, 0.3), 1.05, c.pos.z + fz * S0.hl * 0.75 + rnd(-0.3, 0.3)); V2.set(rnd(-0.3, 0.3), rnd(1, 2), rnd(-0.3, 0.3)); HX.emit(V1, V2, Z.f > 0.75 ? pickA([0x5a5652, 0x6a6662]) : pickA([0xb4b0a8, 0xc8c4bc]), rnd(0.2, 0.32), rnd(0.9, 1.4), 0.7, 0.6); }
  else Z.fxT = 0.4;
  if (Z.b > 0.6 && Math.random() < 0.25) { V1.set(c.pos.x - fx * S0.hl, 0.45, c.pos.z - fz * S0.hl); V2.set(-fx * 1.5, rnd(0.3, 0.8), -fz * 1.5); HX.emit(V1, V2, pickA([0x4a4644, 0x5a5652]), rnd(0.15, 0.25), rnd(0.6, 1), 0.5, 0.8); }
  if (st >= 5 && Math.abs(c.speed || 0) > 5 && Math.random() < 0.5) sparksAt(c.pos.x, 0.15, c.pos.z, 2, Math.abs(c.speed));
}

// ---- rollovers: a roll angle r (+: over onto the right side) and rate w, about the lower edge
// The car's cross-section is a box (half width hw, height H, centre of mass cgH up); gravity turns it about the
// corner it stands on (back down below the tipping angle, on over past it); sliding sideways while tipped keeps
// it rolling; at rest on its side or roof it rights itself after a moment.
function tipKick(c, S0, w){
  const t = c.tip || (c.tip = { r: 0, w: 0, restT: 0, over: false, rights: 0, right: null });
  if (t.right) return;
  t.w += w; S.stats.tips++;
}
function carH(c){ const S0 = c.ph && c.ph.S; return S0 ? Math.max(1.2, Math.min(3.4, S0.cgH * 2.4)) : 1.5; }
// the cross-section corners about the centre of mass, turned by r: the lowest is the pivot; when the two lowest
// are level and either side of the centre it stands on that face (no turning force)
const LC = { x: 0, y: 0, face: false };
function lowCorner(S0, H, r){
  const cs = Math.cos(r), sn = Math.sin(r), hw = S0.hw, cg = S0.cgH;
  let y0 = 1e9, x0 = 0, y1 = 1e9, x1 = 0;
  for (let i = 0; i < 4; i++) {
    const x = i === 0 || i === 3 ? -hw : hw, y = i < 2 ? -cg : H - cg;
    const xx = x * cs + y * sn, yy = -x * sn + y * cs;
    if (yy < y0) { y1 = y0; x1 = x0; y0 = yy; x0 = xx; } else if (yy < y1) { y1 = yy; x1 = xx; }
  }
  LC.x = x0; LC.y = y0; LC.face = y1 - y0 < 0.02 && x0 * x1 < 0;
  return LC;
}
const wrapPI = (r) => { r = (r + Math.PI) % TAU; if (r < 0) r += TAU; return r - Math.PI; };
const QT = Math.PI / 2;
function tipTick(c, dt){
  const t = c.tip; if (!t) return;
  const S0 = c.ph && c.ph.S; if (!S0 || S0.bike) { c.tip = null; return; }
  if (c.air || c.carried) return;
  // righting itself: a short roll back onto its wheels (with a hop), not physics
  if (t.right) {
    const R = t.right; R.k = Math.min(1, R.k + dt / 0.75);
    const e = R.k * R.k * (3 - 2 * R.k);
    t.r = R.from + (R.to - R.from) * e; t.w = 0;
    if (R.k >= 1) { c.tip = null; c.tipped = false; endPose(c); }
    return;
  }
  const H = carH(c), k2 = (S0.hw * S0.hw + S0.cgH * S0.cgH) * 1.33;
  // sideways slide (in the car's frame) keeps a tipped car rolling the way it slides
  const P = c.ph, rx = Math.cos(c.h), rz = -Math.sin(c.h), vlat = P ? P.vx * rx + P.vz * rz : 0;
  const steps = Math.max(1, Math.ceil(dt / 0.008)), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const L = lowCorner(S0, H, t.r);
    let a = 0;
    if (L.face) t.w *= Math.exp(-4 * h);
    else a = -L.x * 9.8 / k2;                                   // gravity about the corner it stands on
    if (Math.abs(wrapPI(t.r)) > 0.25) a += (vlat / 1.1 - t.w) * 2.2;     // rolling along with the slide
    t.w += a * h; t.w *= Math.exp(-0.2 * h);
    const r0 = t.r; t.r += t.w * h;
    // a quarter turn: it comes down on the next face (wheels, a side, the roof): it lands there or rolls on
    const k0 = Math.floor(r0 / QT + 1e-9), k1 = Math.floor(t.r / QT + 1e-9);
    if (k0 !== k1) {
      const q = Math.max(k0, k1), hard = Math.abs(t.w);
      if (hard > 1) landHit(c, t, q, hard);
      if (hard < 2.4) { t.r = q * QT; t.w = hard > 0.8 ? -t.w * 0.18 : 0; }
      else t.w *= 0.72;
    }
  }
  // upright and still: done
  const up = wrapPI(t.r);
  if (Math.abs(up) < 0.02 && Math.abs(t.w) < 0.3) {
    if (t.over && isPlayerCar(c) && HX.RUN && HX.RUN.active && HX.time - (c._rollScoredT || -99) > 10) { c._rollScoredT = HX.time; HX.RUN.award(CFG.points.rollover, 'Rollover!', c.pos); }
    c.tip = null; c.tipped = false; endPose(c); return;
  }
  if (Math.abs(up) > QT - 0.1 && !t.over) { t.over = true; S.stats.rolls++; }
  c.tipped = Math.abs(up) > CFG.tip.rideUp;
  // at rest on its side or roof: it rights itself after a moment
  const spd = Math.abs(c.speed || 0);
  t.restT = c.tipped && Math.abs(t.w) < 0.05 && spd < 2 ? t.restT + dt : 0;
  const wait = isPlayerCar(c) ? CFG.tip.rightAfter.player : CFG.tip.rightAfter.ai;
  if (t.restT > wait && !c.wreck) {
    t.restT = 0; t.rights++;
    t.right = { from: t.r, to: t.r - up, k: 0 };
    if (!(c.hopV > 0) && !(c.hopY > 0)) c.hopV = 3.2;
    if (camD(c.pos.x, c.pos.z) < 60) { puff(c.pos.x, 0.3, c.pos.z, [0xcbbd9e, 0x8a8478], 8, 1, 0.35, 1); sound('metal', 0.5, c.pos.x, c.pos.z); }
  }
}
function landHit(c, t, q, hard){
  if (camD(c.pos.x, c.pos.z) < 70) { sparksAt(c.pos.x, 0.2, c.pos.z, 6, 10); puff(c.pos.x, 0.3, c.pos.z, [0xcbbd9e, 0x8a8478, 0x55585f], 6, 1, 0.35, 1); sound('metal', 0.5 + hard * 0.15, c.pos.x, c.pos.z); }
  const face = ((q % 4) + 4) % 4;
  if (face === 2) { const Z = zonesOf(c); Z.roof = Math.min(1, Z.roof + 0.2 * hard); }
  if (G().host && HX.carHurt && face !== 0) HX.carHurt(c, CFG.tip.landHurt * (0.5 + hard * 0.2) * (face === 2 ? 1 : 0.6));
}
// the pose: the car turned about its length, lifted so its lowest corner is on the ground and its centre over its spot
function posePose(c, r){
  const g = c.v && c.v.group; if (!g) return;
  const S0 = c.ph && c.ph.S; if (!S0) return;
  if (g.rotation.order !== 'YXZ') g.rotation.order = 'YXZ';
  const H = carH(c), cgy = -lowCorner(S0, H, r).y;
  const off = -S0.cgH * Math.sin(r), up = cgy - S0.cgH * Math.cos(r);
  const rx = Math.cos(c.h), rz = -Math.sin(c.h);
  g.position.x += rx * off; g.position.z += rz * off; g.position.y += up;
  g.rotation.z = -r;
  c._posed = true;
}
function endPose(c){ const g = c.v && c.v.group; if (g && c._posed) { g.rotation.z = 0; c._posed = false; } }

// ================================================================ tyre marks, off-road dust
function marksInit(){
  const n = qv('marks'); if (!n || S.marks || !HX.scene) return;
  const g = new T.PlaneGeometry(0.24, 0.5); g.rotateX(-Math.PI / 2);
  const m = new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false });
  const im = new T.InstancedMesh(g, m, n); im.frustumCulled = false; im.renderOrder = 1;
  const Z = new T.Matrix4().makeScale(0, 0, 0), col = new T.Color(0x222224);
  for (let i = 0; i < n; i++) { im.setMatrixAt(i, Z); im.setColorAt(i, col); }
  HX.scene.add(im);
  S.marks = { im, n, i: 0, m4: new T.Matrix4(), q: new T.Quaternion(), p: new T.Vector3(), s: new T.Vector3(1, 1, 1), c: new T.Color(), ax: new T.Vector3(0, 1, 0) };
}
function surfaceAt(c){
  // (asked a few times a second per car, not every frame)
  if (c._surfT > HX.time) return c._surf || 'road';
  c._surfT = HX.time + 0.3;
  let s = 'road';
  try {
    const E = HX.ENDLESS;
    if (E && !E.roadAt(c.pos.x, c.pos.z, 0.6)) { const d = E.districtAt(c.pos.x, c.pos.z); s = d === 'farm' || d === 'forest' ? 'dirt' : d === 'suburb' ? 'grass' : 'pave'; }
  } catch (e) { s = 'road'; }
  return (c._surf = s);
}
const MARKCOL = { road: 0x1c1c1e, pave: 0x2a2a2c, dirt: 0x4a3a28, grass: 0x3d5a2a };
function marksTick(dt){
  for (const c of HX.cars) {
    if (c.air || c.wreck || c.tipped || (c.pos.y || 0) > 0.05 || (c.pos.y || 0) < -0.1 || !c.ph || c.ph.S.bike) continue;
    const spd = Math.abs(c.speed || 0); if (spd < 3) { c._mk = null; continue; }
    if (camD(c.pos.x, c.pos.z) > 70) continue;
    const surf = surfaceAt(c), off = surf === 'dirt' || surf === 'grass';
    const skid = c.skid || 0;
    // dust and grass off the road
    if (off && spd > 6 && HX.emit && Math.random() < dt * spd * 0.5 * qv('fx')) {
      const S0 = c.ph.S, fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      V1.set(c.pos.x - fx * S0.hl * 0.8 + rnd(-0.6, 0.6), 0.2, c.pos.z - fz * S0.hl * 0.8 + rnd(-0.6, 0.6)); V2.set(-fx * 1.2 + rnd(-0.5, 0.5), rnd(0.5, 1.4), -fz * 1.2 + rnd(-0.5, 0.5));
      HX.emit(V1, V2, surf === 'grass' ? pickA([0x5fa843, 0x7ac043, 0x8a7a5a]) : pickA([0xb8a47e, 0xa8946e, 0xc8b48e]), rnd(0.12, 0.26), rnd(0.6, 1.2), surf === 'grass' ? -6 : 0.3, 1.2);
    }
    if (!S.marks) continue;
    if (!(skid > 0.45 || (off && spd > 5))) { c._mk = null; continue; }
    const S0 = c.ph.S, fx = -Math.sin(c.h), fz = -Math.cos(c.h), rx = Math.cos(c.h), rz = -Math.sin(c.h);
    const bx = c.pos.x - fx * S0.b * 0.95, bz = c.pos.z - fz * S0.b * 0.95;
    if (c._mk && hyp(bx - c._mk.x, bz - c._mk.z) < 0.45) continue;
    c._mk = { x: bx, z: bz };
    const M = S.marks; M.c.setHex(MARKCOL[surf] || MARKCOL.road);
    for (const s of [-1, 1]) {
      M.p.set(bx + rx * S0.hw * 0.8 * s, 0.03, bz + rz * S0.hw * 0.8 * s); M.q.setFromAxisAngle(M.ax, c.h);
      M.m4.compose(M.p, M.q, M.s); M.im.setMatrixAt(M.i, M.m4); M.im.setColorAt(M.i, M.c); M.i = (M.i + 1) % M.n;
    }
    M.im.instanceMatrix.needsUpdate = true; if (M.im.instanceColor) M.im.instanceColor.needsUpdate = true;
  }
}

// ================================================================ the HUD: your car, zone by zone
function hudTick(){
  for (const p of G().players) {
    if (p.remote || p.bot || !p.hud || !p.hud.el) continue;
    let h = S.hud.get(p);
    if (!h) {
      const cv = document.createElement('canvas'); cv.width = 44; cv.height = 68; cv.className = 'dmgCar'; cv.title = 'Your car: where it is hurt';
      p.hud.el.appendChild(cv); h = { cv, x: cv.getContext('2d'), sig: '' }; S.hud.set(p, h);
    }
    const c = p.car, show = !!(c && !c.v.bike && G().phase === 'play');
    h.cv.style.display = show ? '' : 'none'; if (!show) continue;
    const Z = zonesOf(c), st = stageOf(c);
    const sig = [Z.f, Z.b, Z.l, Z.r, Z.roof, ...Z.w].map((v) => Math.round(v * 10)).join(',') + st;
    if (sig === h.sig) continue; h.sig = sig;
    const x = h.x, col = (v) => { const k = clamp(v, 0, 1); return `rgb(${Math.round(90 + 165 * k)},${Math.round(200 - 150 * k)},${Math.round(90 - 40 * k)})`; };
    x.clearRect(0, 0, 44, 68);
    x.fillStyle = 'rgba(20,22,26,.55)'; x.fillRect(0, 0, 44, 68);
    x.fillStyle = col(Z.f); x.fillRect(12, 6, 20, 12);
    x.fillStyle = col(Z.b); x.fillRect(12, 50, 20, 12);
    x.fillStyle = col(Z.l); x.fillRect(8, 18, 6, 32);
    x.fillStyle = col(Z.r); x.fillRect(30, 18, 6, 32);
    x.fillStyle = col(Math.max(Z.roof, st >= 5 ? 0.8 : 0)); x.fillRect(15, 22, 14, 24);
    x.fillStyle = '#1c1e22'; for (const [wx, wy, i] of [[4, 12, 0], [35, 12, 1], [4, 46, 2], [35, 46, 3]]) { x.fillStyle = Z.w[i] > 0.5 ? col(Z.w[i]) : '#1c1e22'; x.fillRect(wx, wy, 5, 10); }
  }
}

// ================================================================ settings: detail and motion (the pause screen)
function settingsInit(){
  try {
    const qs = new URLSearchParams(location.search), ls = window.localStorage;
    const q0 = qs.get('dq') || (ls && ls.getItem('bogo.destruct.q')) || (HX.quality === 'low' ? 'low' : 'high');
    S.q = QUALITY[q0] ? q0 : 'high';
    S.motion = !((ls && ls.getItem('bogo.motion')) === 'reduced' || qs.get('motion') === 'reduced');
    S.debug = qs.get('debug') === 'destruct';
    const card = document.querySelector('#pauseScr .card'); if (!card || card.querySelector('.dsSet')) return;
    const row = document.createElement('div'); row.className = 'dsSet';
    row.innerHTML = '<div class="dsRow"><span>Destruction detail</span>' + Object.keys(QUALITY).map((k) => `<button class="btn ghost dsQ" data-q="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('') + '</div>' +
      '<div class="dsRow"><span>Shake and slow motion</span><button class="btn ghost dsM" data-m="on">Full</button><button class="btn ghost dsM" data-m="reduced">Reduced</button></div>';
    card.appendChild(row);
    const paint = () => { row.querySelectorAll('.dsQ').forEach((b) => b.classList.toggle('on', b.dataset.q === S.q)); row.querySelectorAll('.dsM').forEach((b) => b.classList.toggle('on', (b.dataset.m === 'on') === S.motion)); };
    row.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.q) setQuality(b.dataset.q);
      if (b.dataset.m) { S.motion = b.dataset.m === 'on'; try { ls.setItem('bogo.motion', S.motion ? 'on' : 'reduced'); } catch (er) { /* private mode */ } }
      paint();
    });
    paint();
    const st = document.createElement('style');
    st.textContent = '.dsSet{margin-top:14px;display:grid;gap:8px}.dsRow{display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center}.dsRow span{font-size:14px;opacity:.8;margin-right:6px}' +
      '.dsRow .btn{font-size:13px;padding:6px 10px}.dsRow .btn.on{background:var(--cream,#f6ecd8);color:#2a2520}' +
      '.dmgCar{position:absolute;left:232px;bottom:14px;width:44px;height:68px;border-radius:8px;pointer-events:none}body.touch .dmgCar{bottom:auto;top:132px;left:170px}.right .dmgCar{left:auto;right:232px}' +
      '#dsDbg{position:fixed;right:8px;top:8px;z-index:60;background:rgba(12,14,18,.84);color:#e8f0e0;font:11px/1.35 ui-monospace,Menlo,monospace;padding:8px 10px;border-radius:8px;white-space:pre;pointer-events:none;max-width:calc(100vw - 260px);overflow:hidden}' +
      '#dsPg{position:fixed;left:8px;top:8px;z-index:60;background:rgba(12,14,18,.86);color:#f4efe4;font:12px system-ui;padding:10px;border-radius:10px;display:grid;gap:6px;width:230px}#dsPg button,#dsPg select{font:12px system-ui}#dsPg label{display:flex;justify-content:space-between;gap:6px;align-items:center}';
    document.head.appendChild(st);
  } catch (e) { console.warn('destruct settings', e); }
}
function setQuality(q){
  if (!QUALITY[q]) return;
  S.q = q; try { localStorage.setItem('bogo.destruct.q', q); } catch (e) { /* private mode */ }
  if (S.marks && S.marks.n !== qv('marks')) { HX.scene.remove(S.marks.im); S.marks.im.dispose && S.marks.im.dispose(); S.marks = null; }
  marksInit();
}
// motion: reduced keeps the shake small and the slow motion gentle (js/juice.js asks HX.SLOW)
function motionInit(){
  if (!HX.SLOW || HX.SLOW.__ds) return;
  const orig = HX.SLOW.set.bind(HX.SLOW);
  HX.SLOW.set = (id, k) => orig(id, S.motion ? k : Math.max(k, 0.88));
  HX.SLOW.__ds = true;
}

// ================================================================ debug overlay (F10, or ?debug=destruct)
function debugTick(dt){
  // frame times (always kept: the overlay and the tests read them)
  const t = now(); if (S.lastF) { S.ft.push(t - S.lastF); if (S.ft.length > 600) S.ft.shift(); } S.lastF = t;
  if (!S.debug) { const el = document.getElementById('dsDbg'); if (el) el.remove(); if (S.lines) S.lines.visible = false; return; }
  S.dbgT = (S.dbgT || 0) - dt; if (S.dbgT > 0) return; S.dbgT = 0.25;
  let el = document.getElementById('dsDbg'); if (!el) { el = document.createElement('div'); el.id = 'dsDbg'; document.body.appendChild(el); }
  const st = report(), p = G().players.find((q) => !q.remote && !q.bot), c = p && p.car, Z = c && c.dz;
  el.textContent = [
    'DESTRUCTION  (F10)   quality ' + S.q + (S.motion ? '' : ', motion reduced'),
    `fps ${st.fps}   frame ms p50 ${st.ft.p50}  p95 ${st.ft.p95}  p99 ${st.ft.p99}`,
    `bodies ${st.bodies} (asleep ${st.asleep})  solid ${st.solids}/${CFG.budget.solids}  parts ${st.parts}/${qv('parts')}  bits ${st.chunks}/${qv('chunks')}`,
    `props ${st.props}  broken ${st.broken}  records ${st.records}   soft boxes ${st.soft}`,
    `hits/s ${st.hitsPerSec}  filtered ${S.stats.filtered}  avg severity ${st.avgSev}`,
    `breaks/s ${st.breaksPerSec}  chain ${S.stats.chainBreaks}  booms ${S.stats.booms} (fizzled ${S.stats.fizzles})`,
    `tips ${S.stats.tips}  rollovers ${S.stats.rolls}  launches ${S.stats.launches}  NaN ${S.stats.nan}  trimmed ${S.stats.trimmed}/${S.stats.trimmedSolid}`,
    `physics ms/frame ${st.physMs}  effects ms/frame ${st.fxMs}` + (st.mem ? `  heap ${st.mem} MB` : ''),
    c ? `your car: stage ${stageOf(c)}  hp ${Math.round(c.hp)}/${c.maxHp}` + (Z ? `  F ${Z.f.toFixed(2)} B ${Z.b.toFixed(2)} L ${Z.l.toFixed(2)} R ${Z.r.toFixed(2)} roof ${Z.roof.toFixed(2)}  wheels ${Z.w.map((v) => v.toFixed(1)).join('/')}` : '') + (c.tip ? `  roll ${(c.tip.r * 57.3).toFixed(0)}°` : '') : '',
    nearestInfo(c)
  ].join('\n');
  drawShapes(c);
}
function nearestInfo(c){
  if (!c || !HX.props) return '';
  let best = null, bd = 1e9;
  for (const p of HX.props.near(c.pos.x, c.pos.z, 12)) { const d = hyp(p.x - c.pos.x, p.z - c.pos.z); if (d < bd) { bd = d; best = p; } }
  if (!best) return '';
  const K = best.K;
  return `nearest: ${best.kind} (${K.cat}, ${K.mat}, ${K.m} kg, ${K.mode === 'heavy' ? 'movable' : K.pass ? 'no obstacle' : 'breaks at ' + Math.round(650 * K.brk * K.brk * CFG.thrScale / 1000) + ' kJ'})  state ${best.state}  damage ${best.dmg.toFixed(2)}`;
}
function drawShapes(c){
  if (!c) return;
  if (!S.lines) { S.lines = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, toneMapped: false })); S.lines.frustumCulled = false; S.lines.renderOrder = 9; HX.scene.add(S.lines); }
  const P = [], C = [], col = (h) => { const k = new T.Color(h); return [k.r, k.g, k.b]; };
  const seg = (x0, y0, z0, x1, y1, z1, h) => { P.push(x0, y0, z0, x1, y1, z1); const k = col(h); C.push(...k, ...k); };
  const rect = (x, z, fx, fz, rx, rz, hl, hw, y, h) => { const pts = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [x + fx * hl * a + rx * hw * b, z + fz * hl * a + rz * hw * b]); for (let i = 0; i < 4; i++) { const p = pts[i], q = pts[(i + 1) % 4]; seg(p[0], y, p[1], q[0], y, q[1], h); } };
  const CATC = { A: 0x6ad0ff, B: 0xffd04a, C: 0xff8a3c, D: 0xff4ad0 };
  for (const p of HX.props.near(c.pos.x, c.pos.z, 40)) {
    if (p.state >= 2) continue; const h = CATC[p.K.cat] || 0xffffff;
    if (p.K.s === 'c') { for (let i = 0; i < 8; i++) { const a0 = i / 8 * TAU, a1 = (i + 1) / 8 * TAU; seg(p.x + Math.cos(a0) * p.r, 0.3, p.z + Math.sin(a0) * p.r, p.x + Math.cos(a1) * p.r, 0.3, p.z + Math.sin(a1) * p.r, h); } }
    else rect(p.x, p.z, p.sn, p.cs, p.cs, -p.sn, p.hl, p.hw, 0.3, h);
  }
  for (const b of HX.props.solids()) { const o = b.bb; if (!o) continue; rect(o.x, o.z, o.fx, o.fz, o.rx, o.rz, o.hl, o.hw, Math.max(0.2, o.bot + 0.1), b.asleep ? 0x6a6a6a : 0x7aff7a); }
  // cars: their box and centre of mass
  for (const o of HX.cars) { if (!o.ph || hyp(o.pos.x - c.pos.x, o.pos.z - c.pos.z) > 60) continue; const S0 = o.ph.S, fx = -Math.sin(o.h), fz = -Math.cos(o.h); rect(o.pos.x, o.pos.z, fx, fz, -fz, fx, S0.hl, S0.hw, 0.15, 0xffffff); seg(o.pos.x, 0, o.pos.z, o.pos.x, S0.cgH * 2, o.pos.z, 0xff3030); }
  // recent contacts: their normals, coloured by severity
  const SC = [0x9aa0a8, 0xffd04a, 0xff8a3c, 0xff2a2a];
  for (const k of S.contacts) { if (HX.time - k.t > 2.5) continue; seg(k.x, 0.6, k.z, k.x + k.nx * 1.5, 0.6, k.z + k.nz * 1.5, SC[k.sev]); seg(k.x, 0.1, k.z, k.x, 1.4, k.z, SC[k.sev]); }
  const g = S.lines.geometry; g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('color', new T.Float32BufferAttribute(C, 3)); g.computeBoundingSphere();
  S.lines.visible = true;
}
function pct(a, k){ if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(s.length * k))].toFixed(1); }
function report(){
  const t = HX.time; while (S.win.length && t - S.win[0][0] > 4) S.win.shift();
  const B = HX.props ? HX.props.bodies() : [], SOL = HX.props ? HX.props.solids() : [], PR = HX.props ? HX.props.list() : [];
  const PERF = window.HeistVehicles && window.HeistVehicles.debug ? window.HeistVehicles.debug.PERF : null;
  const ft = S.ft.slice(-300);
  let broken = 0; for (const p of PR) if (p.state > 0) broken++;
  return {
    q: S.q, fps: ft.length ? Math.round(1000 / (ft.reduce((a, b) => a + b, 0) / ft.length)) : 0,
    ft: { p50: pct(ft, 0.5), p95: pct(ft, 0.95), p99: pct(ft, 0.99), max: pct(ft, 1) },
    bodies: B.length, asleep: B.filter((b) => b.asleep).length, solids: SOL.length, parts: B.filter((b) => !b.solid && b.kind !== 'chunk').length, chunks: B.filter((b) => b.kind === 'chunk').length,
    props: PR.length, broken, records: S.rec.size, soft: SOL.filter((b) => b.soft).length,
    hitsPerSec: +(S.win.filter((w) => w[1] === 'hit').length / 4).toFixed(1), breaksPerSec: +(S.win.filter((w) => w[1] === 'break').length / 4).toFixed(1),
    avgSev: S.stats.sevN ? +(S.stats.sevSum / S.stats.sevN).toFixed(2) : 0,
    physMs: PERF && PERF.n ? +((PERF.collide) / PERF.n).toFixed(2) : 0, fxMs: +(S.fxMs / Math.max(1, S.fxN || 1)).toFixed(3),
    mem: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0,
    stats: Object.assign({}, S.stats)
  };
}

// ================================================================ the playground (?playground): rows of things to drive into
const PG_CENTRE = { x: 0, z: 2200 };           // (moved to open, dry farm or forest land when the run starts: pgFind)
const PG_HALF = 115;
const LANES = [
  ['Cones', [['cone', -1.5, 0], ['cone', 0, 0], ['cone', 1.5, 0], ['cone', -0.75, 3], ['cone', 0.75, 3]]],
  ['Picket fence (3 lines)', [['fence', 0, 0, { len: 8 }], ['fence', 0, 5, { len: 8 }], ['fence', 0, 10, { len: 8 }]]],
  ['Concrete wall (indestructible)', [['WALL', 0, 2]]],
  ['Bus shelter (glass)', [['busStop', 0, 0, null, Math.PI]]],
  ['Cardboard boxes', [['boxes', -1.2, 0], ['boxes', 1.2, 1.5], ['boxes', 0, 4]]],
  ['Crate stacks', [['crates', -0.8, 0], ['crates', 1, 3]]],
  ['Jersey barriers', [['jersey', 0, 0], ['jersey', 0, 3]]],
  ['Dumpsters', [['dumpster', -1, 0], ['dumpster', 1.4, 4, null, 0.5]]],
  ['Trees: sapling, bush, tree, pine', [['sapling', -2, 0], ['bush', 2, 0], ['tree', -1, 9, { s: 1 }], ['pine', 1.5, 18, { s: 1 }]]],
  ['Parked cars', [['CAR:traffic:sedan:0', 0, 0, null, Math.PI / 2], ['CAR:traffic:van:0', 0, 6, null, Math.PI / 2]]],
  ['Shed and billboard', [['shed', 0, 0, null, Math.PI], ['billboard', 0, 12]]],
  ['Red drums (they go up)', [['redBarrel', -0.6, 0], ['redBarrel', 0.6, 0.4], ['barrel', 0, 1.6], ['redBarrel', 1.8, 4], ['redBarrel', -1.8, 4.5]]],
  ['Farm and chain-link fences', [['rail', 0, 0, { len: 9.6 }], ['chainlink', 0, 6, { len: 10 }]]],
  ['Street furniture', [['lamp', -1.2, 0], ['hydrant', 1.2, 0], ['bench', 0, 4], ['planter', -1.5, 8], ['stall', 1.5, 9, null, Math.PI], ['mailbox', 0, 13]]]
];
const PG_MODELS = [['getaway', 'Getaway (balanced)'], ['traffic:hatch:0', 'Hatchback (light)'], ['traffic:sports:0', 'Sports car (fast, fragile)'], ['traffic:pickup:0', 'Pickup'], ['traffic:van:0', 'Van (tall: tips)'], ['traffic:bus:0', 'Bus (heavy)'], ['traffic:truck:0', 'Truck'], ['police:swat', 'Armoured truck'], ['police:tank', 'Tank'], ['police', 'Police car']];
const laneX = (i) => PG_CENTRE.x - PG_HALF + 10 + i * 15;
const laneStart = () => PG_CENTRE.z + 65;                 // they drive north (-z), 45 m to the first thing
const laneObj = () => PG_CENTRE.z + 20;
// open country for it: no town, no water anywhere in its square (the run's world decides where that is)
function pgFind(){
  const E = HX.ENDLESS; if (!E) return false;
  for (let k = 0; k < 96; k++) {
    const a = k * 2.39996, rr = 1700 + (k % 12) * 140, x = Math.round(Math.cos(a) * rr), z = Math.round(Math.sin(a) * rr);
    let ok = true;
    for (let i = -2; i <= 2 && ok; i++) for (let j = -2; j <= 2 && ok; j++) {
      const px = x + i * PG_HALF / 2, pz = z + j * PG_HALF / 2, d = E.districtAt(px, pz);
      if (E.wetAt(px, pz) || d === 'downtown' || d === 'city' || d === 'industrial') ok = false;
    }
    if (ok) { PG_CENTRE.x = x; PG_CENTRE.z = z; return true; }
  }
  return false;
}
function pgReserve(){
  // the endless world leaves the playground's square empty (js/endless.js keepClear)
  if (HX.ENDLESS && HX.ENDLESS.keepClear) HX.ENDLESS.keepClear({ x0: PG_CENTRE.x - PG_HALF, x1: PG_CENTRE.x + PG_HALF, z0: PG_CENTRE.z - PG_HALF, z1: PG_CENTRE.z + PG_HALF });
}
function pgBuild(){
  const pg = S.pg; pgClear();
  pg.things = []; pg.boxes = []; pg.cars = [];
  LANES.forEach(([name, list], i) => {
    const x0 = laneX(i), z0 = laneObj();
    for (const [kind, dx, dz, opts, yaw] of list) {
      const x = x0 + dx, z = z0 - dz;
      if (kind === 'WALL') { const b = HX.addBox(x - 4, x + 4, z - 0.5, z + 0.5, 1.6, 0); pg.boxes.push(b); continue; }
      if (kind.startsWith('CAR:')) { const c = HX.makeCar(kind.slice(4), x, z, yaw || 0); c.__pg = true; pg.cars.push(c); continue; }
      const h = HX.props.add(kind, x, z, yaw || 0, opts || {}); if (h) pg.things.push(h);
    }
  });
  // a wall of buildings' worth for the solids to meet, at the far end
  pg.boxes.push(HX.addBox(PG_CENTRE.x - PG_HALF, PG_CENTRE.x + PG_HALF, PG_CENTRE.z - PG_HALF - 2, PG_CENTRE.z - PG_HALF, 4, 0));
}
function pgClear(){
  const pg = S.pg; if (!pg) return;
  for (const h of pg.things || []) HX.props.remove(h);
  for (const b of pg.boxes || []) HX.removeBox(b);
  for (const c of pg.cars || []) if (HX.cars.includes(c)) HX.removeCar(c);
  for (const b of HX.props.bodies().slice()) { const d = hyp(b.p.x - PG_CENTRE.x, b.p.z - PG_CENTRE.z); if (d < PG_HALF * 1.5) HX.props.dropBody(b); }
  pg.things = []; pg.boxes = []; pg.cars = [];
}
// put the player's car (of this model) at the start of lane i, at speed v (m/s), heading into the lane; o: { d: metres
// before the lane's first thing (45), dx: to the side, h: heading (0 = up the lane) }
function pgLaunch(i, v, model, o){
  o = o || {};
  const p = G().players.find((q) => !q.remote && !q.bot); if (!p) return null;
  let c = p.car;
  if (model && (!c || c.model !== model)) {
    const old = c; if (old) HX.unseatPlayer(p);
    c = HX.makeCar(model, laneX(i), laneStart(), 0); HX.seatPlayer(p, c, 0); G().car = c;
    if (old && old !== c) HX.removeCar(old);
  }
  const h = o.h || 0;
  c.pos.set(laneX(i) + (o.dx || 0), 0, laneObj() + (o.d === undefined ? 45 : o.d)); c.prev.copy(c.pos); c.h = h; c.prevH = h; c.speed = v; c.steer = 0; c.wreck = false; c.hp = c.maxHp; c.dz = null; c.tip = null; c.tipped = false; endPose(c);
  c.dmgV = c.dmgA = c.dmgGrip = 1; c.pull = 0; c.hopV = 0; c.hopY = 0; c.pos.y = 0;
  const ph = HX.VEH.phys ? HX.VEH.phys(c) : null; if (ph) { ph.vx = -Math.sin(h) * v; ph.vz = -Math.cos(h) * v; ph.w = 0; ph.sp = v; ph.lx = c.pos.x; ph.lz = c.pos.z; ph.lh = h; }
  return c;
}
function pgPanel(){
  if (document.getElementById('dsPg')) return;
  const el = document.createElement('div'); el.id = 'dsPg';
  el.innerHTML = '<b>Destruction playground</b>' +
    '<label>Vehicle <select id="pgCar">' + PG_MODELS.map(([m, n]) => `<option value="${m}">${n}</option>`).join('') + '</select></label>' +
    '<label>Lane <select id="pgLane">' + LANES.map(([n], i) => `<option value="${i}">${i + 1}. ${n}</option>`).join('') + '</select></label>' +
    '<label>Speed <input id="pgSpd" type="range" min="3" max="50" value="20"><span id="pgSpdV">20</span></label>' +
    '<label>Break thresholds x <input id="pgThr" type="range" min="0.4" max="2.5" step="0.1" value="1"><span id="pgThrV">1.0</span></label>' +
    '<div style="display:flex;gap:4px;flex-wrap:wrap"><button id="pgGo">Launch</button><button id="pgJump">Jump</button><button id="pgReset">Reset objects</button><button id="pgDbg">Debug</button><button id="pgFx">Effects</button><button id="pgStress">Stress</button></div>' +
    '<div id="pgInfo" style="opacity:.8"></div>';
  document.body.appendChild(el);
  const $ = (id) => el.querySelector('#' + id);
  $('pgSpd').oninput = () => { $('pgSpdV').textContent = $('pgSpd').value; };
  $('pgThr').oninput = () => { CFG.thrScale = +$('pgThr').value; $('pgThrV').textContent = (+$('pgThr').value).toFixed(1); };
  $('pgGo').onclick = () => pgLaunch(+$('pgLane').value, +$('pgSpd').value, $('pgCar').value);
  $('pgJump').onclick = () => { const p = G().players.find((q) => !q.remote && !q.bot); if (p && p.car) { p.car.hopV = 6.5; p.car.hopRamp = true; p.car.hopG = 17; } };
  $('pgReset').onclick = () => pgBuild();
  $('pgDbg').onclick = () => { S.debug = !S.debug; };
  $('pgFx').onclick = () => { S.fxOff = !S.fxOff; $('pgFx').textContent = S.fxOff ? 'Effects: off' : 'Effects'; };
  $('pgStress').onclick = () => pgStress();
}
// stress: a heap of crates, boxes, cones and drums, and six cars driven into it
function pgStress(){
  const x0 = PG_CENTRE.x, z0 = PG_CENTRE.z - 40, pg = S.pg;
  for (let i = 0; i < 60; i++) { const k = pickA(['boxes', 'crates', 'cone', 'barrel', 'crate', 'bin', 'jersey', 'dumpster']); const h = HX.props.add(k, x0 + rnd(-14, 14), z0 + rnd(-10, 10), rnd(0, TAU)); if (h) pg.things.push(h); }
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, c = HX.makeCar(pickA(['traffic:sedan:0', 'traffic:van:0', 'traffic:pickup:0', 'traffic:bus:0']), x0 + Math.cos(a) * 45, z0 + Math.sin(a) * 45, Math.atan2(Math.cos(a), Math.sin(a))); c.__pg = true; pg.cars.push(c); const ph = HX.VEH.phys(c); ph.vx = -Math.cos(a) * 24; ph.vz = -Math.sin(a) * 24; c.speed = 24; }
}
function pgTick(){
  const pg = S.pg; if (!pg) return;
  // nobody else: no police, no traffic, no pickups (the lanes are for testing)
  if (HX.VEH) HX.VEH.noSpawn = true; if (HX.PICKUPS) HX.PICKUPS.noSpawn = true;
  for (const c of HX.cars.slice()) if (c.ai && c.ai.pol && !c.__pg) HX.removeCar(c);
  for (const n of HX.npcs.slice()) if (/cop|swat|soldier/.test(n.type)) HX.removeNpc(n);
  if (G().stars) G().stars = 0;
  const info = document.getElementById('pgInfo');
  if (info) { const r = report(); info.textContent = `bodies ${r.bodies}  solids ${r.solids}  breaks ${S.stats.breaks}  fps ${r.fps}`; }
}
function pgStart(){
  if (!S.pg || G().step !== 'run') return;
  if (!S.pg.placed) { S.pg.placed = true; pgFind(); pgReserve(); }
  if (!S.pg.built) { S.pg.built = true; pgBuild(); pgPanel(); pgLaunch(0, 0, null); }
}

// ================================================================ network: a tipped car's roll for the other page
function netWrite(hx, x){
  const a = []; for (const c of HX.cars) if (!c.remote && c.tip && Math.abs(c.tip.r) > 0.05) a.push([c.id, Math.round(c.tip.r * 100) / 100]);
  if (a.length) x.tp = a;
}
function netRead(hx, x){
  const m = new Map(Array.isArray(x.tp) ? x.tp : []);
  for (const c of HX.cars) if (c.remote) c.tipR = m.has(c.id) ? +m.get(c.id) || 0 : 0;
}

// ================================================================ module
window.HeistDestruct = {
  init(hx){
    HX = hx; T = HX.THREE; V1 = new T.Vector3(); V2 = new T.Vector3();
    HX.DESTR = {
      CFG, QUALITY, MAT, stats: S.stats, get quality(){ return S.q; }, setQuality, get motion(){ return S.motion; }, set motion(v){ S.motion = !!v; },
      q: qv, sev: sevOf, SEVN, impact, onProp, sound, chainOk, recordOf, save, resetRun, carHit, stageOf, zonesOf, applyZones, report,
      get records(){ return S.rec; }, get debug(){ return S.debug; }, set debug(v){ S.debug = !!v; },
      tipKick: (c, w) => { const S0 = c.ph && c.ph.S; if (S0) tipKick(c, S0, w); },
      pg: { lanes: LANES, start: laneStart, objZ: laneObj, laneX, launch: pgLaunch, build: pgBuild, clear: pgClear, stress: pgStress, centre: PG_CENTRE, half: PG_HALF, get on(){ return !!S.pg; } },
      get fires(){ return S.fires.length; }, get sevMax(){ return S.sevMax; }
    };
    S.pg = new URLSearchParams(location.search).has('playground') ? { built: false, placed: false } : null;
    settingsInit();
    window.addEventListener('keydown', (e) => { if (e.code === 'F10') { S.debug = !S.debug; e.preventDefault(); } });
    // a crash between cars: its severity (js/juice.js already shakes and freezes the big ones for the player)
    HX.on('crash', (ev) => {
      if (!ev || !ev.a || !ev.b) return;
      const ma = ev.a.ph ? ev.a.ph.S.m : 1500, mb = ev.b.ph ? ev.b.ph.S.m : 1500, mu = ma * mb / (ma + mb), E = 0.5 * mu * ev.impact * ev.impact;
      const sev = impact('car-car', ev.a, ev.b, ev.pos.x, ev.pos.z, 0, 0, ev.impact, E, 'body');
      if (sev >= 2 && camD(ev.pos.x, ev.pos.z) < 60) { bits(ev.pos.x, 0.8, ev.pos.z, [0xd8dadc, 0x55585f, 0x2a2c30], 4 + sev * 3, 2.5); if (sev >= 3) { sparksAt(ev.pos.x, 0.6, ev.pos.z, 14, ev.impact); flash(ev.pos.x, 0.9, ev.pos.z, 2.6); } }
    });
    // an explosion throws debris and rolls cars
    HX.on('boom', (ev) => {
      if (!ev || !ev.pos) return;
      const x = ev.pos.x, z = ev.pos.z;
      if (HX.props && HX.props.blast) HX.props.blast(x, z, 10, 9);
      for (const c of HX.cars) { if (c.remote || c.air || !c.ph || c.ph.S.bike) continue; const dx = c.pos.x - x, dz = c.pos.z - z, d = hyp(dx, dz); if (d > 8) continue; const rx = Math.cos(c.h), rz = -Math.sin(c.h), side = (dx * rx + dz * rz) / (d || 1); tipKick(c, c.ph.S, side * (1 - d / 8) * 3.2 * Math.min(1, 2000 / c.ph.S.m)); }
    });
    // hard landings off a ramp: a crooked one rolls the car a little; a very hard one hurts
    HX.on('land', (ev) => {
      const c = ev && ev.c; if (!c || c.remote || !c.ph || c.ph.S.bike) return;
      const roll = ev.ramp ? (c.steer || 0) * 0.12 : 0;
      if (ev.hard > 9 && Math.abs(roll) > 0.06) tipKick(c, c.ph.S, -Math.sign(roll) * Math.min(2.4, (ev.hard - 9) * 0.25 + Math.abs(roll) * 4));
      // (off a ramp a landing never hurts: jumping is the fun; thrown by a blast, a very hard landing does)
      if (!ev.ramp && ev.hard > 13 && G().host && HX.carHurt) HX.carHurt(c, (ev.hard - 13) * 3);
    });
    // a run starts: the run's memory is the world's (cleared when it was reseeded); the points' bookkeeping too
    HX.on('start', () => { S.scored.clear(); S.scoreKind.clear(); S.fires.length = 0; for (const c of HX.cars) { c.tip = null; c.tipped = false; } if (S.pg) S.pg.built = false; });
    HX.on('menu', () => { S.fires.length = 0; });
  },
  ready(hx){ motionInit(); marksInit(); },
  frame(hx, dt){
    dt = Math.min(dt || 0, 0.05);
    const g = G(); if (!g) return;
    const ts = g.paused ? 0 : clamp(HX.timeScale === undefined ? 1 : HX.timeScale, 0, 1), sdt = dt * ts;
    try {
      debugTick(dt);
      if (S.flash) { S.flash.t -= dt; const f = S.flash; f.m.visible = f.t > 0; if (f.t > 0) f.m.scale.setScalar(f.s * (1.4 - f.t * 2.5)); }
      if (g.phase !== 'play') return;
      const t0 = now();
      if (S.pg) { pgStart(); pgTick(); }
      if (sdt > 0) {
        firesTick(sdt);
        for (const c of HX.cars) {
          if (c.tip) tipTick(c, sdt);
          if (c.dz) { healTick(c); zoneFx(c, sdt); }
          // a debris takedown: a police car wrecked by debris you set moving
          if (c.wreck && c._debrisBy && !c._dtk && HX.time - c._debrisBy.t < 2.5 && c.ai && c.ai.pol && isPlayerCar(c._debrisBy.by) && HX.RUN && HX.RUN.active) { c._dtk = true; HX.RUN.award(CFG.points.debrisTakedown, 'Debris takedown', c.pos); }
        }
        if (!S.fxOff) marksTick(sdt);
      }
      // poses (after everything else has placed the models this frame)
      for (const c of HX.cars) {
        const r = c.remote ? c.tipR || 0 : c.tip ? c.tip.r : 0;
        if (Math.abs(r) > 0.004) posePose(c, r); else if (c._posed) endPose(c);
      }
      // reduced motion: the camera shakes less
      if (!S.motion) for (const p of g.players) if (p.shake > 0.12) p.shake = 0.12;
      hudTick();
      S.fxMs += now() - t0; S.fxN = (S.fxN || 0) + 1;
      if (S.fxN > 600) { S.fxMs /= 2; S.fxN /= 2; }
    } catch (e) { if (S.err++ < 5) console.error('HeistDestruct ' + (e && e.stack || e)); }
  },
  netWrite, netRead,
  debug: { S, CFG, QUALITY, report, LANES }
};
})();
