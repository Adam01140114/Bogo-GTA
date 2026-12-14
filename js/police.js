// Squirrel Heist: the police. window.HeistPolice = { init, ready, frame, hud, minimap, netWrite, netRead }.
//
// GTA-style wanted level (0-5 stars, G.stars) driven by "heat" from crimes, a search circle on the radar
// (centred on the crew while any cop sees them, left behind where they were last seen once nobody does),
// escape = leave the circle and stay unseen for a few seconds. Police cars spawn out of sight on the road
// network, search the circle, and once they see you pursue with lead, PIT manoeuvres, rams, interceptions,
// boxing-in and get out to fight when you stop. 3+ stars: a helicopter with a huge view from above (but not
// under cover / indoors). 4+: roadblocks across your route; 5: spike strips.
// The host runs all of it (it replaces HX.POL.tick); the other online page draws what netWrite sends.
(function(){
'use strict';
let HX = null, THREE = null, V3 = null;
let PUR = null, CFG = null;        // js/pursuit.js: the tunables, personalities, recovery and pacing
const TAU = Math.PI * 2;
const R_STARS = [0, 120, 170, 230, 300, 380];   // search circle radius by stars (m)
const ESC_T = [0, 3, 4.5, 6, 8, 10];            // seconds outside the circle, unseen, to lose them
const HEAT = [0, 1, 25, 60, 130, 240];          // heat needed for each star
const WANT = [0, 2, 3, 4, 5, 6];                // police cars by stars (the heist: losing them is the point)
const RUN_WANT = [0, 2, 3, 4, 6, 7];            // ...and in the escape run, where it is not (plus `extra` past level 4)
const AMB = 2;                                  // patrol cars cruising with no stars
const HELI_VIS = [0, 0, 0, 62, 72, 82];         // the helicopter's view radius (horizontal m)
const CAR_VIS = [0, 55, 58, 62, 70, 80];        // a police car's view ahead by stars (m; 32 behind): hotter, sharper
const HELI_HP = 700;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const hyp = Math.hypot;

const S = {
  heat: 0, hotT: -99, circle: null, seen: false, seenT: -99, seenBy: '', unseenT: 0, escT: 0, escNeed: 0,
  disguise: false, disguiseCar: null, idT: 0, visT: 0, spawnT: 3, cleanT: 1, roleT: 0, rbT: 6, pitGap: 0,
  heli: null, heliCD: 0, blocks: [], blockSeq: 0, strips: [], stripMeshes: new Map(),
  focus: null, fvel: null, fprev: null, focusCar: null,
  crewShotT: -99, shotCd: 0, seenCars: null, phase: '', remoteShots: new Map(),
  stats: { kinds: {}, pit: 0, pitHit: 0, rams: 0, crimes: 0, blocks: 0, strips: 0, pops: 0, spawned: 0, heli: 0, heliDown: 0, unloads: 0, cleared: 0, visChecks: 0, visMs: 0 },
  log: [], audio: null, guest: { e: 0 },
  runLv: 0, openWant: 0, openT: 0, openTries: 0,          // the escape run: level, and the cars that open it
  bigT: -99, polList: null                                // when something big last happened; the pack, once a tick
};
function log(type, info){
  const G = HX.G;
  S.log.push(Object.assign({ t: Math.round((G.missionT || 0) * 10) / 10, type }, info || {}));
  if (S.log.length > 80) S.log.shift();
}
const G_ = () => HX.G;
const crewIn = (c) => c && c.seats && c.seats.some(s => s !== null && s !== undefined);
const polCar = (c) => c && c.ai && c.ai.pol;
const fwdX = (c) => -Math.sin(c.h), fwdZ = (c) => -Math.cos(c.h);
const eyeOf = (p, out) => out.set(p.pos.x, (p.pos.y || 0) + (p.car ? 1.0 : 1.2), p.pos.z);
function indoors(pos){
  const R = HX.roofs || [];
  for (const r of R) if (pos.x > r.x0 && pos.x < r.x1 && pos.z > r.z0 && pos.z < r.z1) return true;
  return false;
}
function covered(pos){
  if (typeof HX.coverAt !== 'function') return false;
  try { return !!HX.coverAt(pos.x, pos.z); } catch (e) { return false; }
}
const tail = () => HX.G.missionT - HX.G.lastSeen < 3.5;
const starsFor = (h) => { let s = 0; for (let k = 1; k <= 5; k++) if (h >= HEAT[k]) s = k; return s; };
const lowQ = () => HX.quality === 'low';

// ---------------------------------------------------------------- driving helpers
// (the vehicle module's physics-aware steering if it's there, the core's simple one if not)
function steerTo(c, tx, tz, spd, dt){
  const V = HX.VEH;
  if (V && typeof V.steer === 'function') { const s = V.steer(c, tx, tz, spd, dt) || {}; return { thr: +s.thr || 0, steer: +s.steer || 0, hand: !!s.hand }; }
  const s = HX.aiSteer(c, tx, tz, spd); return { thr: s.thr, steer: s.steer, hand: false };
}
function followTo(c, tx, tz, spd, dt){
  const V = HX.VEH;
  if (V && typeof V.follow === 'function') { const s = V.follow(c, tx, tz, spd, dt) || {}; return { thr: +s.thr || 0, steer: +s.steer || 0, hand: !!s.hand }; }
  const s = HX.aiFollow(c, tx, tz, spd, dt); return { thr: s.thr, steer: s.steer, hand: false };
}
// Kept as the call sites' name for "this one especially might get wedged"; the work is the staged ladder in
// js/pursuit.js, applied to every police car in drive() rather than only the ones that remembered to ask.
function unstick(c, s, dt){
  if (PUR) return s;
  const ai = c.ai;
  if (ai.urev > 0) { ai.urev -= dt; return { thr: -1, steer: -s.steer || 0.6, hand: false }; }
  if (Math.abs(c.speed) < 1.5 && s.thr > 0.2) { ai.ustuck = (ai.ustuck || 0) + dt; if (ai.ustuck > 1.1) { ai.urev = 1.0; ai.ustuck = 0; } }
  else ai.ustuck = 0;
  return s;
}
function drive(c, s, dt){
  // One funnel for every police steering decision, so three things are true of all of them: a car that is
  // stuck works its way out (js/pursuit.js recover), a pack spreads across the road instead of stacking on
  // one point (separate), and no two officers drive the same line (apply, from their personality).
  if (PUR && c.ai && !s.hand && !c.wreck) {
    // order matters: recovery reads the raw intent (easing it first would hide that the car is trying to
    // move and stop the stuck timer ever starting), and easing goes last so it can only ever lift off
    const r = PUR.recover(c, s, dt);
    const recovering = r !== s;
    s = r;
    if (S.polList && S.polList.length > 1) s = PUR.separate(c, S.polList, s);
    s = PUR.apply(c.ai.copDrv, s, dt, HX.G.missionT || 0);
    if (!recovering) s = PUR.easeForObstacle(c, s, dt);   // a car digging itself out is not lifting off
  }
  const thr = s.thr, steer = clamp(s.steer, -1, 1), hand = !!s.hand;
  HX.VEH.drive(c, thr, steer, hand, dt);
  // without the vehicle module the core caps every car at 32 m/s: interceptors get a little extra
  if (!(HX.VEH && HX.VEH.steer) && !c.wreck && thr > 0.3 && c.speed > 28) {
    const ex = c.speed * ((c.maxSpdMul || 1) - 1) * dt;
    if (ex > 0) { c.pos.x += fwdX(c) * ex; c.pos.z += fwdZ(c) * ex; }
  }
}
const BRAKE = { thr: 0, steer: 0, hand: true };

// ---------------------------------------------------------------- what the police can see
let vA, vB, vE;
// can the police see this player right now? → { who, d } or null. honours the car-swap disguise unless `plain`
function canSee(p, night){
  const G = HX.G, nf = 1 - 0.25 * night;
  const e = eyeOf(p, vE);
  const indoor = !p.car && indoors(p.pos), cov = covered(p.pos);
  let best = null;
  // cops on foot
  for (const n of HX.npcs) {
    if (n.dead || n.type !== 'cop') continue;
    const d = hyp(n.pos.x - p.pos.x, n.pos.z - p.pos.z);
    if (d > 46 * nf) continue;
    if (HX.los(vA.set(n.pos.x, 1.2, n.pos.z), e)) { best = { who: 'foot', d }; break; }
  }
  // police cars: further ahead than behind; a parked roadblock looks both ways
  if (!best) for (const c of HX.cars) {
    if (!polCar(c) || c.wreck || (c.crew <= 0 && c.ai.mode !== 'block')) continue;
    const dx = p.pos.x - c.pos.x, dz = p.pos.z - c.pos.z, d = hyp(dx, dz);
    if (d > 95) continue;
    const cos = (dx * fwdX(c) + dz * fwdZ(c)) / (d || 1);
    const r = (c.ai.mode === 'block' ? 70 : cos > 0.34 ? CAR_VIS[Math.max(1, G.stars)] : 32) * nf;
    if (d > r) continue;
    if (HX.los(vA.set(c.pos.x, 1.45, c.pos.z), e)) { best = { who: 'car', d }; break; }
  }
  // the helicopter: a huge radius from above, unless you're under cover or indoors
  const h = S.heli;
  if (!best && h && h.state === 'fly' && !indoor && !cov) {
    const d = hyp(h.pos.x - p.pos.x, h.pos.z - p.pos.z);
    if (d < HELI_VIS[Math.max(3, G.stars)] && HX.los(vA.set(h.pos.x, h.pos.y - 1.8, h.pos.z), e)) best = { who: 'heli', d };
  }
  return best;
}
function vision(){
  const G = HX.G, t0 = performance.now();
  S.stats.visChecks++;
  const night = clamp(+HX.night || 0, 0, 1);
  let seen = null, by = '', would = false;
  for (const p of G.players) {
    if (p.down) continue;
    const r = canSee(p, night);
    if (!r) continue;
    // a car swap they didn't see: they're looking for the old car, so it takes a close look (or a long one)
    const disg = S.disguise && p.car && p.car === S.disguiseCar;
    if (disg && r.d > (r.who === 'heli' ? 26 : 24)) { would = true; continue; }
    seen = p; by = r.who; break;
  }
  // fresh stars: dispatch knows where they are for a few seconds (GTA's grace period works the other way round)
  if (!seen && G.stars > 0 && G.missionT < S.hotT) {
    const p = G.players.find(q => !q.down);
    if (p) { seen = p; by = 'radio'; }
  }
  if (!seen && would) { S.idT += 0.12; if (S.idT > 2.4) { S.disguise = false; log('identified'); } }
  else S.idT = Math.max(0, S.idT - 0.06);
  if (seen) {
    if (S.disguise) { S.disguise = false; log('identified'); }
    S.seenBy = by;
    if (G.stars > 0) markSeen(seen.car ? seen.car.pos : seen.pos);
  }
  S.stats.visMs += performance.now() - t0;
}
function markSeen(pos){
  const G = HX.G;
  G.lastSeen = G.missionT; G.lastKnown.set(pos.x, 0, pos.z);
  S.seenT = G.missionT; S.seen = true; S.unseenT = 0; S.escT = 0;
  if (G.stars > 0) S.circle = { x: pos.x, z: pos.z, r: R_STARS[G.stars] };
}
// is anything police-y within r of a point (they'd hear a gunshot)?
function unitNear(pos, r){
  for (const n of HX.npcs) if (!n.dead && n.type === 'cop' && hyp(n.pos.x - pos.x, n.pos.z - pos.z) < r) return true;
  for (const c of HX.cars) if (polCar(c) && !c.wreck && c.crew > 0 && hyp(c.pos.x - pos.x, c.pos.z - pos.z) < r) return true;
  const h = S.heli; if (h && h.state === 'fly' && hyp(h.pos.x - pos.x, h.pos.z - pos.z) < r * 1.2) return true;
  return false;
}
// people around who'd phone it in (guards, tellers, people on the street)
function civiliansNear(pos, r){
  let n = 0;
  for (const q of HX.npcs) if (!q.dead && q.type !== 'cop' && hyp(q.pos.x - pos.x, q.pos.z - pos.z) < r) n++;
  const L = window.HeistLife && window.HeistLife.peds;
  if (L) for (const q of L) if (q && q.active && q.pos && hyp(q.pos.x - pos.x, q.pos.z - pos.z) < r) n++;
  return n;
}
// who's a witness to a crime: 'seen' (the police see the crew now), 'heard', 'report' (a civilian calls it in), or null
function witness(p, pos, hearR, reportChance){
  const night = clamp(+HX.night || 0, 0, 1);
  if (p && !p.down && canSee(p, night)) return 'seen';
  if (hearR && unitNear(pos, hearR)) return 'heard';
  if (reportChance && civiliansNear(pos, 32) && Math.random() < reportChance) return 'report';
  return null;
}
// a player can see this spot (spawning and despawning happen out of sight)
function inSight(x, z, maxD){
  vB.set(x, 1.4, z);
  for (const p of HX.G.players) {
    const d = hyp(p.pos.x - x, p.pos.z - z);
    if (d < 28) return true;
    if (d < maxD && HX.los(eyeOf(p, vA), vB)) return true;
  }
  for (const v of HX.G.views || []) { const cp = v.p.cam.position; if (hyp(cp.x - x, cp.z - z) < maxD && HX.los(cp, vB)) return true; }
  return false;
}
const nearestPlayerD = (pos) => { let b = Infinity; for (const p of HX.G.players) b = Math.min(b, hyp(p.pos.x - pos.x, p.pos.z - pos.z)); return b; };

// ---------------------------------------------------------------- crimes → stars
// the AI partner (solo) fights on its own: what it does can't take the wanted level past a robbery's 3 stars
// (the player's own crimes, and a human partner's, count in full)
let BY = null;
const byBot = (p) => !!(p && p.bot);
function crime(kind, pos, amt, minStars, cap, how){
  const G = HX.G, by = BY;
  BY = null;
  if (!G.host || G.phase !== 'play' || G.step === 'intro' || !how) return;
  if (byBot(by)) { cap = Math.min(cap, 3); minStars = Math.min(minStars, 3); }
  const before = G.stars;
  let h = S.heat + amt * (before >= 4 ? 0.6 : 1);
  h = Math.max(h, HEAT[minStars]);
  if (cap < 5 && h > HEAT[cap + 1] - 1) h = Math.max(S.heat, HEAT[cap + 1] - 1);
  S.heat = Math.max(S.heat, h);
  const st = Math.min(5, Math.max(before, starsFor(S.heat)));
  G.stars = st;
  S.stats.crimes++; S.stats.kinds[kind] = (S.stats.kinds[kind] || 0) + 1; log('crime', { kind, how, stars: st, heat: Math.round(S.heat) });
  if (how === 'seen') markSeen(pos);
  else if (before === 0 || !S.seen) {
    // they know roughly where: the search starts there
    G.lastKnown.set(pos.x, 0, pos.z); S.unseenT = 0; S.escT = 0;
    S.circle = { x: pos.x, z: pos.z, r: R_STARS[st] };
  }
  if (st > before) starsUp(before, st);
}
function starsUp(a, b){
  const G = HX.G;
  S.hotT = Math.max(S.hotT, G.missionT + 3 + 1.5 * b);
  if (a === 0) S.spawnT = Math.min(S.spawnT, 2);
  if (b >= 3 && a < 3) S.heliCD = Math.min(S.heliCD, 4);
  for (const n of HX.npcs) if (n.type === 'cop' && !n.dead) n.hostile = true;
  if (S.circle) S.circle.r = Math.max(S.circle.r, R_STARS[b]);
  log('stars', { from: a, to: b });
}
function clearWanted(why){
  const G = HX.G;
  S.heat = 0; G.stars = 0; S.circle = null; S.escT = 0; S.disguise = false; S.seen = false; S.idT = 0;
  for (const c of HX.cars) if (polCar(c) && !c.wreck && c.ai.mode !== 'leave') setLeave(c);
  for (const b of S.blocks.slice()) dissolve(b, true);
  if (S.heli && S.heli.state === 'fly') heliLeave();
  for (const n of HX.npcs) if (n.type === 'cop') n.hostile = false;
  S.stats.cleared++; log('cleared', { why: why || 'escaped' });
  if (G.step !== 'lose' && why !== 'reset') {
    for (const p of G.players) if (!p.remote && !p.bot) HX.toastFor(p, 'You lost the cops', 'Wanted level cleared');
    if (HX.sfx && HX.sfx.clear) HX.sfx.clear();
  }
}
// someone in the crew did it (a hit with no shooter: was it one of the crew's cars?)
function crewOf(by, pos){
  const G = HX.G;
  if (by && G.players.indexOf(by) >= 0) return by;
  if (by) return null;
  for (const c of HX.cars) if (crewIn(c) && hyp(c.pos.x - pos.x, c.pos.z - pos.z) < 9) { const i = c.seats.find(s => s !== null && s !== undefined); return G.players[i] || G.players[0]; }
  return null;
}
function onShot(d){
  const G = HX.G;
  if (!G.host || !d || !d.by || G.players.indexOf(d.by) < 0) return;
  const p = d.by;
  S.crewShotT = G.missionT;
  heliShotTest(p);
  if (S.shotCd > 0) return;
  S.shotCd = 1.2;
  BY = p;
  crime('shot', p.car ? p.car.pos : p.pos, 4, 1, 2, witness(p, p.pos, 65, 0.7));
}
function onNpcHit(d){
  const G = HX.G; if (!G.host || !d || !d.npc) return;
  const n = d.npc, who = crewOf(d.by, n.pos); if (!who) return;
  const at = who.car ? who.car.pos : who.pos;
  BY = who;
  if (n.type === 'cop') crime('hitcop', at, 3, 2, 3, 'seen');
  else if (n.type === 'guard') crime('hitguard', at, 4, 1, 3, 'seen');
  else crime('hurt', at, 8, 1, 2, witness(who, n.pos, 50, 0.8));
}
function onNpcDown(d){
  const G = HX.G; if (!G.host || !d || !d.npc) return;
  const n = d.npc, who = crewOf(d.by, n.pos); if (!who) return;
  const at = who.car ? who.car.pos : who.pos;
  BY = who;
  if (n.type === 'cop') crime('killcop', at, 30, 2, 5, 'seen');
  else crime('kill', at, 20, 2, 4, witness(who, n.pos, 60, 0.85) || 'report');
}
function onCarjack(d){
  const G = HX.G; if (!G.host || !d || !d.car) return;
  const c = d.car, p = d.by;
  if (c.kind === 'police' || c.kind === 'patrol' || c.svc === 'police' || polCar(c)) {
    // a patrol car (kind 'patrol', see driveUnit): the core only unloads 'police' cars itself
    if (c.kind !== 'police' && c.crew > 0) HX.unloadCops(c);
    c.kind = 'police';
    crime('jackcop', d.pos || c.pos, 25, 2, 5, 'seen');
  } else crime('carjack', c.pos, 10, 1, 2, witness(p, c.pos, 0, 0.35));
}
function onRide(d){
  const G = HX.G; if (!G.host || !d || !d.car) return;
  // swapped rides where nobody could see: GTA rules, they're looking for the old car now
  if (G.stars > 0 && G.missionT - S.seenT > 1 && !unitNear(d.car.pos, 40)) {
    S.disguise = true; S.disguiseCar = d.car; S.idT = 0; log('disguise', { car: d.car.id });
    for (const p of G.players) if (!p.remote && !p.bot) if (!running()) HX.toastFor(p, 'Fresh wheels', "They're still looking for your old car");
  }
}
function onAlarm(){
  const G = HX.G; if (!G.host) return;
  S.heat = Math.max(S.heat, HEAT[3]);
  G.stars = Math.max(G.stars, 3);
  markSeen(HX.BANK.door || G.lastKnown);
  S.hotT = G.missionT + 6;
  S.spawnT = Math.min(S.spawnT, 3); S.heliCD = Math.min(S.heliCD, 10);
  log('alarm');
}
// rams: the crew's car closing on a police car faster than the police car on it (their PITs don't count)
function ramCheck(cc, c){
  const G = HX.G;
  if (!G.host || !polCar(c) || c.wreck || (c._ramCd || 0) > G.missionT) return;
  if (c.ai.pit && c.ai.pit.phase === 'hit') return;
  const dx = c.pos.x - cc.pos.x, dz = c.pos.z - cc.pos.z, d = hyp(dx, dz) || 1, nx = dx / d, nz = dz / d;
  const crew = (fwdX(cc) * nx + fwdZ(cc) * nz) * cc.speed, cop = -(fwdX(c) * nx + fwdZ(c) * nz) * c.speed;
  if (crew < 5 || crew < cop + 1.5) return;
  c._ramCd = G.missionT + 2; c._crewRamT = G.missionT;
  S.stats.rams++;
  crime('ram', cc.pos, 8, 1, 3, 'seen');
}
function onCrash(d){
  if (!d || !d.a || !d.b) return;
  if (crewIn(d.a) && polCar(d.b)) ramCheck(d.a, d.b);
  else if (crewIn(d.b) && polCar(d.a)) ramCheck(d.b, d.a);
}
function ramTick(){
  for (const cc of HX.cars) {
    if (!crewIn(cc) || cc.wreck || Math.abs(cc.speed) < 5) continue;
    for (const c of HX.cars) if (c !== cc && polCar(c) && !c.wreck && Math.abs(c.pos.x - cc.pos.x) < 5.4 && Math.abs(c.pos.z - cc.pos.z) < 5.4 && hyp(c.pos.x - cc.pos.x, c.pos.z - cc.pos.z) < 5.2) ramCheck(cc, c);
  }
}
function wreckTick(){
  const G = HX.G;
  for (const c of HX.cars) {
    if (c.kind !== 'police' && c.kind !== 'patrol') continue;
    if (!c.wreck || c._polWreck) continue;
    c._polWreck = true;
    S.bigT = G.missionT;                 // the pacing director counts this as something happening
    // only the crew's doing counts: rammed by them just now, or shot up. Cops who wreck themselves
    // chasing (PITs, rams into walls) don't put more stars on the crew.
    const rammed = G.missionT - (c._crewRamT === undefined ? -99 : c._crewRamT) < 3;
    const shot = G.missionT - S.crewShotT < 2.5 && nearestPlayerD(c.pos) < 90;
    if (rammed || shot) crime('wreckcop', c.pos, 25, 2, 5, 'seen');
  }
}

// ---------------------------------------------------------------- the crew
function updateCrew(dt){
  const G = HX.G;
  let car = null;
  for (const p of G.players) if (!p.down && p.car && crewIn(p.car)) { car = p.car; break; }
  if (!car && G.car && crewIn(G.car)) car = G.car;
  const p0 = G.players.find(q => !q.down) || G.players[0];
  const fp = car ? car.pos : p0.pos;
  S.focusCar = car;
  if (!S.focus) { S.focus = new V3(fp.x, 0, fp.z); S.fprev = new V3(fp.x, 0, fp.z); S.fvel = new V3(); }
  S.focus.set(fp.x, 0, fp.z);
  if (car) S.fvel.set(fwdX(car) * car.speed, 0, fwdZ(car) * car.speed);
  else if (dt > 0) { const vx = (fp.x - S.fprev.x) / dt, vz = (fp.z - S.fprev.z) / dt; if (hyp(vx, vz) < 40) S.fvel.set(vx, 0, vz); }
  S.fprev.copy(S.focus);
}
function wantedTick(dt){
  const G = HX.G, st = G.stars;
  S.seen = G.missionT - S.seenT < 0.5;
  if (st <= 0) { S.circle = null; S.escT = 0; return; }
  if (!S.circle) S.circle = { x: G.lastKnown.x, z: G.lastKnown.z, r: R_STARS[st] };
  const base = R_STARS[st];
  S.escNeed = ESC_T[st] + (S.heli && S.heli.state === 'fly' ? 2 : 0);
  if (S.seen) { S.unseenT = 0; S.escT = 0; S.circle.r = base; return; }
  S.unseenT += dt;
  // the search slowly narrows the longer they don't find anything
  S.circle.r = base * (1 - 0.3 * Math.min(1, S.unseenT / 45));
  let out = true;
  for (const p of G.players) if (!p.down && hyp(p.pos.x - S.circle.x, p.pos.z - S.circle.z) < S.circle.r) { out = false; break; }
  if (out) S.escT += dt; else S.escT = Math.max(0, S.escT - dt * 0.5);
  if (S.escT >= S.escNeed) clearWanted('escaped');
}
// the escape run (js/run.js): no losing them; the stars follow the run's level (1-5; past 5, more and more cars)
const running = () => !!(HX.RUN && HX.RUN.active && HX.G.step === 'run');
function escapeWanted(){
  if (!running()) return;
  const G = HX.G, lv = Math.max(1, HX.RUN.level), st = Math.min(5, lv);
  if (G.stars !== st) G.stars = st;
  // the stars stop at 5 but the run does not: every level still winds the chase up (tune, roles, how many)
  if (S.runLv !== lv) { S.runLv = lv; retuneAll(); }
  S.heat = Math.max(S.heat, HEAT[st]);
  const p = G.players.find((q) => !q.down) || G.players[0]; if (!p) return;
  markSeen(p.car ? p.car.pos : p.pos);
}
// the core (or a checkpoint) set the stars itself: catch up
function syncStars(){
  const G = HX.G;
  if (G.stars > starsFor(S.heat)) { S.heat = HEAT[G.stars]; if (!S.circle) { S.circle = { x: G.lastKnown.x, z: G.lastKnown.z, r: R_STARS[G.stars] }; S.seenT = G.missionT; } }
  if (G.stars === 0 && S.heat > 0) { S.heat = 0; S.circle = null; }
}

// ---------------------------------------------------------------- spawning
function polCars(){ const a = []; for (const c of HX.cars) if (polCar(c)) a.push(c); return a; }
function spawnPoint(f, dmin, dmax, ahead){
  const N = HX.roads && HX.roads.nodes || HX.NODES || [];
  if (!N.length) return null;
  let best = null, bs = -1e9;
  for (let pass = 0; pass < 2 && !best; pass++) {
    const tries = pass ? N.length : Math.min(60, N.length);
    for (let k = 0; k < tries; k++) {
      const n = pass ? N[k] : N[Math.floor(Math.random() * N.length)];
      if (!n.links || !n.links.length) continue;
      const dx = n.x - f.x, dz = n.z - f.z, d = hyp(dx, dz);
      if (d < dmin || d > dmax * (pass ? 1.6 : 1)) { if (PUR && pass) PUR.reject('distance'); continue; }
      if (!HX.ENDLESS && (Math.abs(n.x) > 1090 || Math.abs(n.z) > 1090)) { if (PUR && pass) PUR.reject('off-world'); continue; }      // (the endless world has no edge)
      let sc = Math.random();
      if (ahead) sc += (dx * ahead.x + dz * ahead.z) / d;
      if (sc <= bs) continue;
      if (inSight(n.x, n.z, CFG ? CFG.spawnSightGuard : 170)) { if (PUR && pass) PUR.reject('in-view'); continue; }
      bs = sc; best = n;
    }
  }
  return best;
}
// put a unit on the road at node n, in the right-hand lane of the link heading most towards the crew
function placeAt(n, kind, mode, tank){
  const G = HX.G;
  let L = null, bd = -2;
  for (const l of n.links) { const m = l.n, len = hyp(m.x - n.x, m.z - n.z) || 1, dot = ((m.x - n.x) * (S.focus.x - n.x) + (m.z - n.z) * (S.focus.z - n.z)) / len / (hyp(S.focus.x - n.x, S.focus.z - n.z) || 1); if (dot > bd) { bd = dot; L = { m, len, e: l.e }; } }
  if (!L) return null;
  const ux = (L.m.x - n.x) / L.len, uz = (L.m.z - n.z) / L.len, off = Math.min(10, L.len * 0.4), lane = L.e && L.e.lane || 3.5;
  const x = n.x + ux * off - uz * lane, z = n.z + uz * off + ux * lane;
  for (const o of HX.cars) if (hyp(o.pos.x - x, o.pos.z - z) < (tank ? 10 : 7)) { if (PUR) PUR.reject('occupied'); return null; }
  const c = HX.makeCar(kind, x, z, Math.atan2(-ux, -uz));
  c.crew = HX.CHAOS ? HX.CHAOS.crewFor(c) : 2;
  // NB: not ai.drv - that name belongs to js/traffic.js, which drives patrol cars and would read this
  // object as its own driver (it did, and crashed on D.p.look).
  c.ai = { pol: true, mode, t: 0, role: 'chase', copDrv: PUR ? PUR.driver() : null };
  tune(c);
  c.siren = G.stars > 0 && mode !== 'patrol';
  if (mode === 'patrol') c.kind = 'patrol';
  S.stats.spawned++;
  return c;
}
// A chase car dropped in close behind you, in your mirror rather than somewhere off the map.
// The ordinary spawner refuses anywhere you can see (spawnPoint's inSight) and starts them 95 m out, which
// is right when the police are meant to arrive - and wrong for the opening of a run, where the whole point
// is that they are already there.
function spawnBehind(tc, dist){
  const N = HX.roads && HX.roads.nodes || HX.NODES || [];
  if (!N.length || !tc) return null;
  const bx = fwdX(tc), bz = fwdZ(tc);
  let best = null, bs = -1e9;
  for (const n of N) {
    if (!n.links || !n.links.length) continue;
    const dx = n.x - tc.pos.x, dz = n.z - tc.pos.z, d = hyp(dx, dz) || 1;
    if (d < dist * 0.55 || d > dist * 2.0) continue;
    if (Math.abs(n.x) > 1090 || Math.abs(n.z) > 1090) continue;
    const behind = -(dx * bx + dz * bz) / d;                  // 1 = straight back down the road
    if (behind < 0.3) continue;
    const sc = behind * 2 - Math.abs(d - dist) / 40 + Math.random() * 0.3;
    if (sc > bs) { bs = sc; best = n; }
  }
  return best ? placeAt(best, 'police', 'chase', false) : null;
}
// The run opens with the police already on you: 1-3 cars in the mirror the moment the car starts, rather
// than the old "they're on their way" - which, with the ordinary spawner refusing anywhere you can see,
// meant the first stretch of every run was an empty road.
function escapeOpening(){
  if (!running()) return 0;
  const G = HX.G, p = G.players.find((q) => !q.down) || G.players[0];
  const tc = p && p.car; if (!tc) return 0;
  // the focus is set by focusTick on the first tick; on the very first frame of a run it may not be yet
  if (!S.focus) { S.focus = new V3(tc.pos.x, 0, tc.pos.z); S.fprev = new V3(tc.pos.x, 0, tc.pos.z); S.fvel = new V3(); }
  let made = 0;
  for (let k = 0; k < S.openWant * 5 && made < S.openWant; k++) if (spawnBehind(tc, CFG.openingDist + made * 18 + rand(0, 16))) made++;
  return made;
}
// keep trying for a few seconds: the endless world builds its roads around you, so the graph a chase car
// needs may not be there on the very first frame
function openingTick(dt){
  if (!S.openWant) return;
  if (!running()) { S.openWant = 0; return; }
  S.openT -= dt;
  if (S.openT > 0) return;
  S.openT = 0.25;
  const made = escapeOpening();
  S.openWant -= made;
  S.openTries = (S.openTries || 0) + 1;
  if (S.openWant <= 0 || S.openTries > CFG.openingTries) { S.openWant = 0; S.openTries = 0; }
}
function spawnUnit(mode, units){
  const f = mode === 'search' && S.circle ? S.circle : S.focus;
  // the escape run's higher levels send heavier units (js/chaos.js says which): a tank comes the other way, from ahead
  const kind = mode !== 'patrol' && HX.CHAOS ? HX.CHAOS.unitFor(units || polCars().filter(c => !c.wreck)) : 'police', tank = kind === 'police:tank';
  const sp = hyp(S.fvel.x, S.fvel.z);
  const ahead = sp > 3 && (tank || (mode === 'chase' && sp > 8 && Math.random() < 0.6)) ? { x: S.fvel.x / sp, z: S.fvel.z / sp } : null;
  const n = mode === 'patrol' ? spawnPoint(S.focus, 160, 320, null) : tank ? spawnPoint(S.focus, 140, 240, ahead) : spawnPoint(f, 95, 230, ahead);
  if (!n) return null;
  return placeAt(n, kind, mode, tank);
}
function tune(c){
  const st = HX.G.stars, lv = running() ? HX.RUN.level : 0;
  // interceptors: a touch more top speed and grip than a civilian car (the vehicle module honours these)
  // (the getaway car is 44 m/s and 1.5 grip, the fastest thing on the road; a police car 42 m/s and 1.5)
  //
  // In the heist, losing them is the point, so they stay a shade slower and it's driving and line of sight
  // that shake them: 5 stars is about 44 m/s, level with you.
  //
  // In the escape run there is no losing them, so a car you simply out-run is no threat at all - the chase
  // becomes a straight line and the level stops mattering. Here they close the gap instead: level with you
  // by level 3, quicker from level 4, and by 10 they are faster than anything you can steal (48 m/s) and
  // grip hard enough to stay with you through corners. Pressure comes from the chase, not from the spawner.
  const k = lv || st;
  const sp = lv ? CFG.runSpeedPerLevel : CFG.heistSpeedPerStar, gp = lv ? CFG.runGripPerLevel : CFG.heistGripPerStar;
  c.maxSpdMul = 1.0 + sp * k;
  c.gripMul = 1.0 + gp * k;
  c.polBaseSpd = c.maxSpdMul;              // pursue() re-reads this instead of recomputing the old formula
  c.polBaseGrip = c.gripMul;               // ...and driveUnit scales this one by what is under the wheels
}
// the level moved on: every car already out there gets the new pace, or only the next spawns would feel it
function retuneAll(){
  for (const c of polCars()) if (!c.wreck && c.ai && c.ai.mode !== 'leave') tune(c);
}
// What the chase currently looks like, for the pacing director (js/pursuit.js): how hurt the car is, how
// many of them are on top of you, and how long since anything big happened.
function situation(){
  const G = HX.G, p = G.players.find((q) => !q.down) || G.players[0];
  const car = p && p.car;
  let near = 0;
  if (car) for (const c of (S.polList || [])) {
    if (c.wreck || !c.ai || c.ai.mode === 'patrol' || c.ai.mode === 'leave') continue;
    if (hyp(c.pos.x - car.pos.x, c.pos.z - car.pos.z) < 60) near++;
  }
  return {
    level: running() ? HX.RUN.level : G.stars,
    hp01: car && car.maxHp ? clamp(car.hp / car.maxHp, 0, 1) : 1,
    nearUnits: near,
    sinceBig: G.missionT - (S.bigT || -99),
  };
}
function spawnTick(dt){
  const G = HX.G;
  S.spawnT -= dt;
  if (S.spawnT > 0) return;
  const st = G.stars, run = running(), lv = run ? HX.RUN.level : 0;
  const gap = run ? (lv >= 3 ? CFG.spawnGapRun : CFG.spawnGapRunEarly) : st >= 3 ? CFG.spawnGapHeist : st > 0 ? [2.2, 4] : [4, 8];
  S.spawnT = rand(gap[0], gap[1]) * (PUR ? PUR.spawnScale() : 1);
  if (G.step === 'intro' || (HX.cine && HX.cine.freezeWorld)) return;
  const units = polCars().filter(c => !c.wreck && c.ai.mode !== 'leave' && c.ai.mode !== 'block' && !(c.ai.mode === 'parked' && c.crew <= 0 && c.ai.abandoned));
  const extra = run ? Math.round(Math.max(0, lv - 4) * CFG.unitsPerLevelOver4) : 0;
  const table = run ? CFG.unitsByStar : CFG.heistUnitsByStar;
  let want = st > 0 ? Math.max(1, (table[st] || 2) - (lowQ() ? 1 : 0)) + extra : (lowQ() ? 1 : AMB);
  // the pacing wave decides how many of them may be on you right now (js/pursuit.js); it never ends the chase
  if (run && PUR) want = Math.max(1, Math.round(want * PUR.unitScale()));
  want = Math.min(want, CFG.maxUnits);
  // the wanted director (js/wanted.js) holds it to what the level's budget pays for
  if (run && HX.WANTED && HX.WANTED.want) want = HX.WANTED.want(units, want);
  // The escape run moved on a level: units of the old mix (js/chaos.js says which) drop back to make room.
  // One a cycle was enough when a full fleet was six cars; the fleet is bigger now, and at that rate level 8
  // still had SWAT trucks in it long after the army had taken over. A fleet already at strength clears two.
  if (running() && HX.CHAOS && HX.CHAOS.retire) {
    const rounds = units.length >= want ? 2 : 1;
    for (let k = 0; k < rounds; k++) {
      const old = HX.CHAOS.retire(units, units.length >= want - 1);
      if (!old) break;
      setLeave(old); units.splice(units.indexOf(old), 1);
    }
  }
  let moving = 0; for (const c of HX.cars) if (!c.vspot) moving++;        // (parked cars don't count: the endless world has lots)
  if (units.length >= want) { if (PUR) PUR.reject('at-strength'); return; }
  if (moving >= (lowQ() ? 24 : CFG.maxMovingCars) + extra) { if (PUR) PUR.reject('car-budget'); return; }
  if (PUR) PUR.TEL.spawnTried++;
  const made = spawnUnit(st > 0 ? (tail() ? 'chase' : 'search') : 'patrol', units);
  if (PUR) { if (made) PUR.TEL.spawnOk++; else PUR.reject('no-valid-point'); }
}
function setLeave(c){
  const ai = c.ai;
  ai.mode = 'leave'; ai.route = null; ai.t = 0; c.siren = false;
  const N = HX.roads.nodes, f = S.focus || c.pos;
  const far = N.filter(n => n.links.length && hyp(n.x - f.x, n.z - f.z) > 220 && hyp(n.x - f.x, n.z - f.z) < 420);
  ai.goal = far.length ? pick(far) : pick(N);
}
function cleanup(){
  const G = HX.G, st = G.stars;
  for (const c of HX.cars.slice()) {
    if (!polCar(c)) continue;
    const dP = nearestPlayerD(c.pos), ai = c.ai;
    if (c.wreck) { ai.wt = (ai.wt || 0) + 1; if (ai.wt > 20 && dP > 90 && !inSight(c.pos.x, c.pos.z, 160)) HX.removeCar(c); continue; }
    if (ai.mode === 'block') continue;
    // the last stage of the ladder (js/pursuit.js): out of sight, long past helping itself
    if (PUR && PUR.recyclable(c, dP, inSight(c.pos.x, c.pos.z, 220))) { PUR.TEL.recycled++; HX.removeCar(c); continue; }
    const far = ai.mode === 'leave' ? 160 : st > 0 ? 440 : 380;
    if (dP > far && !inSight(c.pos.x, c.pos.z, 220)) HX.removeCar(c);
    else if (ai.mode === 'leave' && ai.t > 60 && dP > 100 && !inSight(c.pos.x, c.pos.z, 220)) HX.removeCar(c);
  }
  let cops = 0;
  for (const n of HX.npcs.slice()) {
    if (n.type !== 'cop') continue;
    if (n.dead) continue;
    cops++;
    const dP = nearestPlayerD(n.pos);
    if (st === 0) n.hostile = false;
    if (dP > (st ? 240 : 90) && !inSight(n.pos.x, n.pos.z, 200)) { HX.removeNpc(n); cops--; }
  }
  // too many cops on foot: the farthest unseen ones go
  if (cops > 16) {
    const list = HX.npcs.filter(n => n.type === 'cop' && !n.dead).sort((a, b) => nearestPlayerD(b.pos) - nearestPlayerD(a.pos));
    for (const n of list) { if (cops <= 16) break; if (!inSight(n.pos.x, n.pos.z, 150)) { HX.removeNpc(n); cops--; } }
  }
}

// ---------------------------------------------------------------- police driving
// the player a unit goes after: the nearest one up (prefer the car)
function targetOf(c){
  let best = null, bd = Infinity;
  for (const p of HX.G.players) { if (p.down) continue; const d = hyp(p.pos.x - c.pos.x, p.pos.z - c.pos.z) - (p.car ? 4 : 0); if (d < bd) { bd = d; best = p; } }
  return best;
}
function losTo(c, x, z, dt){
  const ai = c.ai; ai.losT = (ai.losT || 0) - dt;
  if (ai.losT <= 0) { ai.losT = 0.25; ai.losOK = HX.los(vA.set(c.pos.x, 1.0, c.pos.z), vB.set(x, 1.0, z)); }
  return ai.losOK;
}
function assignRoles(){
  const G = HX.G, st = G.stars, tc = S.focusCar;
  if (!tc) return;
  // the heavy units have one job each: a SWAT truck rams, a tank (js/chaos.js aims its gun) just comes at you
  // one job each for the vehicles that only have one: a SWAT truck rams, a tank (js/chaos.js aims its gun)
  // just comes at you, and a 300 kg bike does neither - it keeps up and cuts in, because a bike that PITs a
  // car is a bike that is now scenery
  for (const c of polCars()) {
    const k = c.v && c.v.vtype;
    const r = k === 'swat' ? 'ram' : k === 'tank' ? 'tank' : k === 'pbike' ? 'intercept' : null;
    if (r && c.ai.role !== r) { c.ai.role = r; c.ai.pit = null; }
  }
  const list = polCars().filter(c => !c.wreck && c.ai.mode === 'chase' && !(c.v && (c.v.vtype === 'swat' || c.v.vtype === 'tank' || c.v.vtype === 'pbike'))).sort((a, b) => hyp(a.pos.x - tc.pos.x, a.pos.z - tc.pos.z) - hyp(b.pos.x - tc.pos.x, b.pos.z - tc.pos.z));
  // the escape run keeps winding up past 5 stars, so the roles follow its level rather than the stars
  const a = running() ? HX.RUN.level : st;
  list.forEach((c, i) => {
    let r = 'chase';
    // In the heist, 3 stars (a robbery) is where the lead car starts PITting and one cuts you off.
    // In the run they mean business from the start: trailing you in a line is not a chase, and it is
    // what made level 1 feel like nothing. Someone is always trying to end it - cutting you off from
    // level 1, PITting from 2, ramming from 3 - and the deeper the level the more of them at once.
    if (i === 0 && a >= CFG.rolePit) r = 'pit';
    else if (i === 1 && a >= CFG.roleIntercept) r = 'intercept';
    else if (i === 2 && a >= CFG.roleRam) r = 'ram';
    else if (i === 3 && a >= CFG.roleRam) r = 'intercept';
    else if (i === 4 && a >= CFG.rolePit + 2) r = 'pit';
    else if (i === 5 && a >= CFG.roleRam + 2) r = 'ram';
    if (c.ai.role !== r) { c.ai.role = r; c.ai.pit = null; }
  });
}
function unload(c){
  const before = HX.npcs.length;
  HX.unloadCops(c);
  c.ai.out = HX.npcs.slice(before);
  for (const n of c.ai.out) n.pol = true;
  c.ai.mode = 'parked'; c.ai.parkT = 0; c.ai.awayT = 0;
  S.stats.unloads++;
}
function driveUnit(c, dt){
  const G = HX.G, ai = c.ai, st = G.stars;
  ai.t = (ai.t || 0) + dt;
  // what this vehicle keeps of its grip once it is off the road (js/pursuit.js): a sedan scrabbles, the
  // army's jeep barely notices, so leaving the road is a real choice rather than a free escape
  if (PUR && c.polBaseGrip !== undefined) c.gripMul = PUR.gripFor(c, c.polBaseGrip, dt);
  if (c.wreck) { drive(c, BRAKE, dt); return; }
  // a patrol car with no stars is kind 'patrol' (the AI partner only shoots at 'police' cars)
  const calm = st === 0 || ai.mode === 'leave';
  c.kind = calm ? 'patrol' : 'police';
  if (st === 0 && ai.mode !== 'patrol' && ai.mode !== 'leave') setLeave(c);
  if (st > 0 && ai.mode === 'patrol') { ai.mode = tail() ? 'chase' : 'search'; ai.goal = null; tune(c); }
  if (st > 0 && (ai.mode === 'search' || ai.mode === 'chase')) ai.mode = tail() ? 'chase' : 'search';
  c.siren = st > 0 && !calm;
  switch (ai.mode) {
    case 'patrol': {
      // off duty: a calm driver who keeps to the lanes and the rules like everyone else (js/traffic.js); the
      // police tactics below take over the moment there's someone to chase
      if (HX.TRAFFIC && HX.TRAFFIC.drive) { c.__temper = 'calm'; HX.TRAFFIC.drive(c, dt); return; }
      if (!ai.goal || hyp(ai.goal.x - c.pos.x, ai.goal.z - c.pos.z) < 15 || ai.t > 45) {
        const N = HX.roads.nodes, f = S.focus;
        const near = N.filter(n => n.links.length && hyp(n.x - f.x, n.z - f.z) < 260);
        ai.goal = near.length ? pick(near) : pick(N); ai.t = 0; ai.route = null;
      }
      drive(c, followTo(c, ai.goal.x, ai.goal.z, 13, dt), dt);
      return;
    }
    case 'leave': {
      if (!ai.goal) setLeave(c);
      drive(c, followTo(c, ai.goal.x, ai.goal.z, 16, dt), dt);
      return;
    }
    case 'block': drive(c, BRAKE, dt); return;
    case 'parked': return parked(c, dt);
    case 'search': {
      const C = S.circle || { x: G.lastKnown.x, z: G.lastKnown.z, r: 120 };
      if (!ai.goal || hyp(ai.goal.x - c.pos.x, ai.goal.z - c.pos.z) < 14 || ai.t > 22) {
        // first where they were last seen, then the streets around it
        if (!ai.goal || ai.searchN === undefined) { ai.goal = { x: G.lastKnown.x, z: G.lastKnown.z }; ai.searchN = 0; }
        else {
          const N = HX.roads.nodes.filter(n => n.links.length && hyp(n.x - C.x, n.z - C.z) < C.r * 0.85);
          ai.goal = N.length ? pick(N) : { x: C.x + rand(-C.r, C.r) * 0.5, z: C.z + rand(-C.r, C.r) * 0.5 };
          ai.searchN++;
        }
        ai.t = 0; ai.route = null;
      }
      drive(c, followTo(c, ai.goal.x, ai.goal.z, 22, dt), dt);
      return;
    }
    case 'chase': return pursue(c, dt);
  }
  drive(c, BRAKE, dt);
}
function parked(c, dt){
  const ai = c.ai;
  drive(c, BRAKE, dt);
  ai.parkT += dt;
  const T = targetOf(c), d = T ? hyp(T.pos.x - c.pos.x, T.pos.z - c.pos.z) : 999;
  ai.awayT = d > 45 ? ai.awayT + dt : 0;
  // the crew got away from them: whoever's still standing gets back in and the chase is on again
  if (ai.awayT > 2.5 && ai.parkT > 4) {
    let back = 0;
    for (const n of (ai.out || [])) { if (!n.dead && HX.npcs.indexOf(n) >= 0 && hyp(n.pos.x - c.pos.x, n.pos.z - c.pos.z) < 32) { HX.removeNpc(n); back++; } }
    ai.out = [];
    if (back) { c.crew = back; ai.mode = tail() ? 'chase' : 'search'; ai.goal = null; ai.route = null; log('reboard', { id: c.id, n: back }); }
    else ai.abandoned = true;
  }
}
function pursue(c, dt){
  const G = HX.G, ai = c.ai, st = G.stars;
  const T = targetOf(c);
  if (!T) { drive(c, BRAKE, dt); return; }
  // Rubber band (out of sight, far behind): GTA's cops always catch up a bit, and only when nobody can see
  // the crew - a straight chase should be won by driving well.
  // This used to recompute the whole multiplier from stars, which quietly threw away everything tune() had
  // just worked out, so the escape run's faster police were only ever faster until their next frame.
  const band = !S.seen && hyp(T.pos.x - c.pos.x, T.pos.z - c.pos.z) > CFG.rubberBandAfter ? CFG.rubberBand : 0;
  c.maxSpdMul = (c.polBaseSpd || 1.0 + CFG.heistSpeedPerStar * st) + band;
  if (!T.car) {
    // indoors (the bank, the house): they don't drive into the car park or onto the pavement; they pull up at the
    // kerb of the nearest street, each a little up or down it (not across the car park's way out), and get out there
    if (indoors(T.pos) && HX.roads.nearestRoad) {
      if (!ai.curb || G.missionT - (ai.curbAt || -9) > 2) {
        ai.curbAt = G.missionT;
        if (ai.curbOff === undefined) ai.curbOff = (c.id % 2 ? 1 : -1) * rand(12, 22);
        const r = HX.roads.nearestRoad(T.pos.x, T.pos.z);
        if (r && r.e) {
          const e = r.e, len = hyp(e.b.x - e.a.x, e.b.z - e.a.z) || 1, ux = (e.b.x - e.a.x) / len, uz = (e.b.z - e.a.z) / len;
          const nx = -uz, nz = ux, side = (T.pos.x - r.x) * nx + (T.pos.z - r.z) * nz >= 0 ? 1 : -1, off = (e.half || 7) - 2.2;
          ai.curb = { x: r.x + nx * side * off + ux * ai.curbOff, z: r.z + nz * side * off + uz * ai.curbOff };
        }
      }
      const cb = ai.curb;
      if (cb) {
        const dc = hyp(cb.x - c.pos.x, cb.z - c.pos.z);
        if (dc < 6 && c.crew > 0) { drive(c, BRAKE, dt); if (Math.abs(c.speed) < 3) unload(c); return; }
        drive(c, unstick(c, followTo(c, cb.x, cb.z, dc < 30 ? 11 : 30, dt), dt), dt);
        return;
      }
    }
    ai.curb = null;
    // on foot: drive up, stop, get out shooting
    const d = hyp(T.pos.x - c.pos.x, T.pos.z - c.pos.z);
    if (d < 17 && c.crew > 0) { drive(c, BRAKE, dt); if (Math.abs(c.speed) < 3) unload(c); return; }
    const s = d < 45 && losTo(c, T.pos.x, T.pos.z, dt) ? unstick(c, steerTo(c, T.pos.x, T.pos.z, d < 25 ? 12 : 30, dt), dt) : followTo(c, T.pos.x, T.pos.z, 30, dt);
    drive(c, s, dt);
    return;
  }
  const tc = T.car, fx = fwdX(tc), fz = fwdZ(tc), rx = Math.cos(tc.h), rz = -Math.sin(tc.h);
  // during a breather the police work from the last place they saw you rather than from where you are, so a
  // unit coming from a distance arrives somewhere you have already left (js/pursuit.js believedPos)
  const believe = PUR && running() ? PUR.believedPos(tc) : null;
  const vx = fx * tc.speed, vz = fz * tc.speed, tsp = Math.abs(tc.speed);
  const dx = c.pos.x - tc.pos.x, dz = c.pos.z - tc.pos.z, d = hyp(dx, dz);
  const along = dx * fx + dz * fz, side = dx * rx + dz * rz, hdiff = Math.abs(wrap(c.h - tc.h));
  const see = d < 60 && losTo(c, tc.pos.x, tc.pos.z, dt);
  // stopped: box them in, then get out
  // stopped: box them in, then get out (after a couple of seconds: time to back out of a jam first)
  if (tsp >= 3) tc._polSlowAt = null; else if (tc._polSlowAt == null) tc._polSlowAt = G.missionT;
  if (tsp < 3 && d < 15 && c.crew > 0) { drive(c, BRAKE, dt); if (Math.abs(c.speed) < 2.5 && G.missionT - tc._polSlowAt > 2.2) unload(c); return; }
  if (tsp < 7 && d < 35) {
    // park across them: the closest takes the front, the others the sides
    const slot = ai.role === 'pit' ? 6.5 : 0, sd = ai.role === 'pit' ? 0 : (side >= 0 ? 4 : -4);
    const gx = tc.pos.x + fx * slot + rx * sd, gz = tc.pos.z + fz * slot + rz * sd;
    drive(c, unstick(c, steerTo(c, gx, gz, clamp(d * 0.8, 4, 22), dt), dt), dt);
    return;
  }
  let s = null;
  // PIT: line up at their rear quarter matching speed, then steer into it
  if (ai.role === 'pit' && see && d < 45 && tsp > 7) {
    const P = ai.pit || (ai.pit = { phase: 'setup', t: 0, cd: 0 });
    P.cd -= dt;
    const sideSign = side >= 0 ? 1 : -1;
    if (P.phase === 'hit') {
      P.t -= dt;
      s = { thr: 1, steer: -sideSign * 0.85, hand: false };
      if (!P.done && d < 3.9) {
        P.done = true; S.stats.pitHit++; S.bigT = G.missionT;
        spinCar(tc, sideSign);
        c.speed *= 0.85;
        log('pit-contact', { id: c.id, car: tc.id });
        HX.fire('pit', { by: c, car: tc });
      }
      if (P.t <= 0) { P.phase = 'setup'; P.cd = 7; }
    } else {
      const gx = tc.pos.x - fx * 1.2 + rx * sideSign * 2.7 + vx * 0.3, gz = tc.pos.z - fz * 1.2 + rz * sideSign * 2.7 + vz * 0.3;
      s = steerTo(c, gx, gz, tsp + clamp(d * 0.5, 2, 12), dt);
      if (P.cd <= 0 && S.pitGap <= 0 && along > -5 && along < 0.9 && Math.abs(side) > 1.3 && Math.abs(side) < 4.3 && hdiff < 0.5 && c.speed > tsp * 0.85) {
        P.phase = 'hit'; P.t = 0.65; P.done = false; S.pitGap = st >= 4 ? 5 : 9;      // one PIT at a time, a breather between
        S.stats.pit++; log('pit', { id: c.id, car: tc.id, side: sideSign, speed: Math.round(tsp) });
      }
    }
  } else if (ai.role === 'ram' && see && d < 32) {
    s = steerTo(c, tc.pos.x + vx * 0.25, tc.pos.z + vz * 0.25, 45, dt);
    s.thr = 1;
  } else if (ai.role === 'intercept' && !(see && d < 40)) {
    // cut them off: where they'll be in a few seconds, by the roads (parallel streets, corners)
    const lead = clamp(d / 26, 1.5, 4.5);
    let px = tc.pos.x + vx * lead, pz = tc.pos.z + vz * lead;
    if (HX.roads.nearestRoad) { const r = HX.roads.nearestRoad(px, pz); if (r) { px = r.x; pz = r.z; } }
    s = followTo(c, px, pz, 45, dt);
  } else if (ai.role === 'intercept' && along > 8 && hdiff > 2.3) {
    // ahead of them, facing them: block the lane head-on
    s = steerTo(c, tc.pos.x + fx * 3, tc.pos.z + fz * 3, clamp(d * 0.5, 6, 20), dt);
  }
  if (!s) {
    // Plain pursuit. Aiming at where they are now makes a tail that swings in behind and then saws about as
    // they corner; js/pursuit.js predicts a point this car can actually reach, offset onto each driver's own
    // line so a pack arrives spread out rather than all through the same gap.
    let gx, gz;
    if (believe && PUR.searching() && d > 50) { gx = believe.x; gz = believe.z; }
    else if (PUR) { const q = PUR.predict(c, tc, ai.copDrv, d); gx = q.x; gz = q.z; }
    else { const lead = clamp(d / 35, 0.15, 1.4); gx = tc.pos.x + vx * lead; gz = tc.pos.z + vz * lead; }
    s = see && d < 55 ? steerTo(c, gx, gz, 45, dt) : followTo(c, gx, gz, 45, dt);
    // right behind: shove them
    if (see && d < 9 && along < 0) s.thr = 1;
  }
  if (see && d < 55) s = unstick(c, s, dt);
  drive(c, s, dt);
}
// a PIT landed: swing the target's tail out
function spinCar(tc, sideSign){
  if (tc.remote) return;   // another page moves it (its own collisions still bite)
  const amt = 0.85 * (0.8 + Math.random() * 0.4);
  if (typeof tc.av === 'number') tc.av += -sideSign * amt * 4;
  else if (typeof tc.yawRate === 'number') tc.yawRate += -sideSign * amt * 4;
  else tc._polSpin = { left: 0.35, rate: -sideSign * amt / 0.35 };
  if (tc.vel && tc.vel.isVector3) tc.vel.multiplyScalar(0.7); else tc.speed *= 0.62;
}
function spinTick(dt){
  for (const c of HX.cars) {
    const sp = c._polSpin; if (!sp) continue;
    const k = Math.min(dt, sp.left);
    c.h += sp.rate * k; sp.left -= k;
    if (sp.left <= 0) c._polSpin = null;
  }
}

// ---------------------------------------------------------------- roadblocks and spike strips
function blocksTick(dt){
  const G = HX.G, st = G.stars;
  S.rbT -= dt;
  const tc = S.focusCar;
  const easing = PUR && running() && PUR.searching();
  if (!easing && st >= 4 && S.rbT <= 0 && tail() && tc && Math.abs(tc.speed) > 10 && S.blocks.length < 2 && HX.cars.length < (lowQ() ? 24 : 34)) {
    S.rbT = placeBlock(st >= 5) ? (st >= 5 ? rand(14, 20) : rand(20, 28)) : 3;
  }
  for (const b of S.blocks.slice()) {
    b.t += dt;
    const f = S.focus, s = (f.x - b.x) * b.ux + (f.z - b.z) * b.uz;   // > 0: still on the way in
    b.pastT = s < -35 ? b.pastT + dt : 0;
    if (b.t > 75 || b.pastT > 5 || hyp(f.x - b.x, f.z - b.z) > 320) dissolve(b, false);
  }
}
function placeBlock(strip){
  const f = S.focus, sp = hyp(S.fvel.x, S.fvel.z); if (sp < 1) return false;
  const dx0 = S.fvel.x / sp, dz0 = S.fvel.z / sp;
  // nodes on the road ahead, best first; the first one with a stretch of road leading back towards them
  // (a side road's node can score best and have no such link: try the next)
  const cands = [];
  for (const n of HX.roads.nodes) {
    if (!n.links.length) continue;
    const dx = n.x - f.x, dz = n.z - f.z, d = hyp(dx, dz);
    if (d < 120 || d > 240) continue;
    const cos = (dx * dx0 + dz * dz0) / d; if (cos < 0.9) continue;
    cands.push([d * (1.4 - cos), n]);
  }
  cands.sort((a, b) => a[0] - b[0]);
  let best = null, L = null;
  for (const [, n] of cands.slice(0, 12)) {
    let bd = 0.6, l2 = null;
    for (const l of n.links) { const m = l.n, len = hyp(m.x - n.x, m.z - n.z) || 1, ux = (m.x - n.x) / len, uz = (m.z - n.z) / len, back = -(ux * dx0 + uz * dz0); if (back > bd) { bd = back; l2 = { m, ux, uz, len, e: l.e }; } }
    // (the world's roads have a node every ~15 m, the town's every 60: any link along the road will do)
    if (l2 && l2.len >= 8) { best = n; L = l2; break; }
  }
  if (!best) return false;
  const off = Math.min(14, L.len * 0.3), cx = best.x + L.ux * off, cz = best.z + L.uz * off;
  const half = L.e && L.e.half || 7, wx = -L.uz, wz = L.ux;
  // clear the spot of traffic first
  for (const o of HX.cars.slice()) if (!crewIn(o) && !polCar(o) && o.ai && hyp(o.pos.x - cx, o.pos.z - cz) < 16) HX.removeCar(o);
  const b = { id: ++S.blockSeq, x: cx, z: cz, ux: L.ux, uz: L.uz, half, cars: [], cops: [], strip: null, t: 0, pastT: 0 };
  for (const s of [-1, 1]) {
    // nose-in towards the centre line, turned a little towards the oncoming crew: a narrow gap in the middle
    const a = 0.5, fx = -wx * s * Math.cos(a) + L.ux * Math.sin(a), fz = -wz * s * Math.cos(a) + L.uz * Math.sin(a);
    // (the escape run's higher levels: SWAT trucks, then the army's jeeps)
    const lv = running() ? HX.RUN.level : 0, bk = lv >= 8 ? 'police:jeep' : lv >= 6 ? 'police:swat' : 'police';
    const c = HX.makeCar(bk, cx + wx * s * Math.min(2.9, half * 0.42), cz + wz * s * Math.min(2.9, half * 0.42), Math.atan2(-fx, -fz));
    c.crew = 0; c.siren = true; c.ai = { pol: true, mode: 'block', blk: b.id, t: 0 }; tune(c);
    b.cars.push(c);
  }
  for (const s of [-1, 1]) {
    const n = HX.makeNpc('cop', cx - L.ux * 4 + wx * s * (half * 0.55), cz - L.uz * 4 + wz * s * (half * 0.55), Math.atan2(-L.ux, -L.uz));
    HX.pushOut(n.pos, 0.45, 0); n.pol = true; b.cops.push(n);
  }
  if (strip) {
    b.strip = { id: b.id, x: cx + L.ux * 19, z: cz + L.uz * 19, ux: L.ux, uz: L.uz, len: Math.max(6, half * 2 - 2.5) };
    S.stats.strips++;
  }
  S.blocks.push(b); S.stats.blocks++;
  log('roadblock', { id: b.id, x: Math.round(cx), z: Math.round(cz), strip: !!strip, dist: Math.round(hyp(cx - f.x, cz - f.z)) });
  return true;
}
function dissolve(b, calm){
  const i = S.blocks.indexOf(b); if (i >= 0) S.blocks.splice(i, 1);
  for (const c of b.cars) {
    if (HX.cars.indexOf(c) < 0 || !polCar(c) || c.wreck) continue;
    c.crew = Math.max(c.crew, 1);
    if (calm || HX.G.stars === 0) setLeave(c); else { c.ai.mode = tail() ? 'chase' : 'search'; c.ai.goal = null; }
  }
}
// every page: the strips it knows about, and its own cars running over them
function stripList(){ return HX.G.host ? S.blocks.filter(b => b.strip).map(b => b.strip) : S.strips; }
function spikeCheck(){
  const L = stripList();
  for (const c of HX.cars) {
    if (!crewIn(c)) { c._spp = null; continue; }
    const pp = c._spp || (c._spp = { x: c.pos.x, z: c.pos.z });
    if (!c.popped) for (const s of L) {
      const wx = -s.uz, wz = s.ux;
      const a0 = (pp.x - s.x) * s.ux + (pp.z - s.z) * s.uz, a1 = (c.pos.x - s.x) * s.ux + (c.pos.z - s.z) * s.uz;
      const b1 = (c.pos.x - s.x) * wx + (c.pos.z - s.z) * wz;
      if (Math.abs(b1) < s.len / 2 + 0.4 && (Math.abs(a1) < 0.9 || (a0 > 0) !== (a1 > 0)) && Math.abs(a1) < 6) { pop(c); break; }
    }
    pp.x = c.pos.x; pp.z = c.pos.z;
  }
}
function pop(c){
  if (c.popped) return;
  c.popped = true; c.gripMul = 0.5; c.maxSpdMul = 0.62;
  S.stats.pops++; log('pop', { car: c.id });
  flatten(c);
  if (HX.nearAnyView(c.pos, 40)) { HX.noise(0.6, { vol: 0.4, freq: 2600, type: 'highpass' }); HX.tone(300, 0.4, { type: 'sawtooth', vol: 0.05, slide: 120 }); }
  for (const p of HX.G.players) if (p.car === c && !p.remote && !p.bot) HX.toastFor(p, 'Spike strip!', 'Your tyres are shredded: find another ride');
}
function flatten(c){
  const W = c.v && c.v.wheels; if (!W || c._flat) return;
  c._flat = true;
  for (const w of W) { w.scale.y = 0.78; w.position.y -= 0.07; }
}
// popped tyres without the vehicle module: slow and wobbly; sparks off the rims either way
function poppedTick(dt){
  const fallback = !(HX.VEH && HX.VEH.steer);
  for (const c of HX.cars) {
    if (!c.popped) continue;
    if (!c._flat) flatten(c);
    if (fallback && !c.remote && !c.wreck) {
      c.speed = clamp(c.speed, -8, 19);
      c.h += (Math.random() - 0.5) * 0.012 * Math.abs(c.speed) / 19;
    }
    if (Math.abs(c.speed) > 6 && Math.random() < dt * 14 && HX.nearAnyView(c.pos, 70)) {
      const k = Math.random() < 0.5 ? 1 : -1;
      vA.set(c.pos.x + Math.cos(c.h) * 0.9 * k - Math.sin(c.h) * 1.3, 0.15, c.pos.z - Math.sin(c.h) * 0.9 * k - Math.cos(c.h) * 1.3);
      HX.emit(vA, vB.set(rand(-2, 2), rand(1, 3), rand(-2, 2)), pick([0xffd27a, 0xffffff, 0xff9a3c]), 0.05, 0.3, -12, 1);
    }
  }
}
let stripMats = null;
function stripMesh(s){
  const T = THREE;
  if (!stripMats) stripMats = { base: new T.MeshStandardMaterial({ color: 0x2a2b30, roughness: 0.7, flatShading: true }), teeth: new T.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.3, metalness: 0.6, flatShading: true }), band: new T.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6, flatShading: true }) };
  const g = new T.Group();
  const base = new T.Mesh(new T.BoxGeometry(s.len, 0.07, 0.55), stripMats.base); base.position.y = 0.06; g.add(base);
  // yellow end caps
  for (const k of [-1, 1]) { const m = new T.Mesh(new T.BoxGeometry(0.4, 0.1, 0.62), stripMats.band); m.position.set(k * (s.len / 2 - 0.2), 0.07, 0); g.add(m); }
  // the teeth: one merged geometry of little pyramids
  const parts = [], cone = new T.ConeGeometry(0.06, 0.16, 4), n = Math.floor(s.len / 0.22), M4 = new T.Matrix4();
  for (let i = 0; i < n; i++) for (const zz of [-0.13, 0.13]) parts.push([cone, M4.clone().makeTranslation(-s.len / 2 + 0.3 + i * 0.22 + (zz > 0 ? 0.11 : 0), 0.17, zz)]);
  g.add(new T.Mesh(mergeGeos(parts), stripMats.teeth));
  g.position.set(s.x, 0, s.z);
  // the strip lies across the road
  g.rotation.y = Math.atan2(-s.ux, -s.uz) + Math.PI / 2;
  g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
  HX.scene.add(g);
  return g;
}
function stripsSync(){
  const L = stripList(), keep = new Set();
  for (const s of L) { keep.add(s.id); if (!S.stripMeshes.has(s.id)) S.stripMeshes.set(s.id, stripMesh(s)); }
  for (const [id, m] of S.stripMeshes) if (!keep.has(id)) { HX.scene.remove(m); m.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); S.stripMeshes.delete(id); }
}
function mergeGeos(list){
  const pos = [], nor = [];
  for (const [g0, m] of list) {
    const g = g0.index ? g0.toNonIndexed() : g0.clone();
    g.applyMatrix4(m);
    const P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------- the helicopter
let heliKit = null;
function mat(x, y, z, rx, ry, rz, sx, sy, sz){
  const m = new THREE.Matrix4();
  m.compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new V3(sx || 1, sy || 1, sz || 1));
  return m;
}
function buildHeliKit(){
  const T = THREE;
  const std = (c, o) => new T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.55, metalness: 0.1, flatShading: true }, o || {}));
  const navy = std(0x1e2b4a), white = std(0xf1efe8), dark = std(0x25272c, { roughness: 0.7 }), glass = std(0x24405e, { roughness: 0.12, metalness: 0.5 }), blade = std(0x2c2e33, { roughness: 0.6 });
  const ball = new T.SphereGeometry(1, 10, 7), box = new T.BoxGeometry(1, 1, 1), cyl = (a, b, h, s) => new T.CylinderGeometry(a, b, h, s || 7);
  const geo = {
    navy: mergeGeos([
      [ball, mat(0, 0.05, 0, 0, 0, 0, 1.45, 1.25, 2.25)],
      [cyl(0.2, 0.42, 4.4), mat(0, 0.45, 3.35, Math.PI / 2 + 0.06, 0, 0)],
      [box, mat(0, 1.08, 5.35, -0.3, 0, 0, 0.14, 1.5, 0.85)],
      [box, mat(0, 1.18, 0.35, 0, 0, 0, 1.0, 0.5, 1.9)]
    ]),
    white: mergeGeos([
      [ball, mat(0, -0.42, 0.05, 0, 0, 0, 1.5, 0.72, 2.15)],
      [box, mat(0, 0.55, 4.85, 0, 0, 0, 1.9, 0.08, 0.5)],
      [box, mat(0, 1.75, 5.55, -0.3, 0, 0, 0.16, 0.35, 0.5)]
    ]),
    dark: mergeGeos([
      [cyl(0.12, 0.16, 0.55), mat(0, 1.6, -0.1)],
      [cyl(0.26, 0.26, 0.22, 8), mat(0, 1.92, -0.1)],
      [cyl(0.07, 0.07, 3.7, 6), mat(-1.05, -1.48, 0.1, Math.PI / 2, 0, 0)],
      [cyl(0.07, 0.07, 3.7, 6), mat(1.05, -1.48, 0.1, Math.PI / 2, 0, 0)],
      [box, mat(-0.95, -1.12, -0.75, 0, 0, 0.22, 0.09, 0.75, 0.09)], [box, mat(0.95, -1.12, -0.75, 0, 0, -0.22, 0.09, 0.75, 0.09)],
      [box, mat(-0.95, -1.12, 0.95, 0, 0, 0.22, 0.09, 0.75, 0.09)], [box, mat(0.95, -1.12, 0.95, 0, 0, -0.22, 0.09, 0.75, 0.09)],
      [cyl(0.2, 0.26, 0.34, 8), mat(0, -1.2, -1.55)]
    ]),
    glass: mergeGeos([[ball, mat(0, 0.28, -1.28, 0, 0, 0, 1.12, 0.84, 1.25)]]),
    rotor: mergeGeos([0, 1, 2, 3].map(k => [box, new T.Matrix4().makeRotationY(k * Math.PI / 2).multiply(mat(2.75, 0, 0, 0, 0, 0, 5.3, 0.06, 0.34))])),
    tail: mergeGeos([[box, mat(0, 0, 0, 0, 0, 0, 0.05, 1.35, 0.16)], [box, mat(0, 0, 0, Math.PI / 2, 0, 0, 0.05, 1.35, 0.16)]]),
    disc: new T.CircleGeometry(5.6, 28).rotateX(-Math.PI / 2),
    light: new T.BoxGeometry(0.24, 0.12, 0.24)
  };
  // the word on the tail boom
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 48; const x = cv.getContext('2d');
  x.fillStyle = '#1e2b4a'; x.fillRect(0, 0, 256, 48); x.fillStyle = '#f1efe8'; x.font = 'bold 34px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('ACORN PD', 128, 26);
  const tex = new T.CanvasTexture(cv); tex.encoding = T.sRGBEncoding;
  const mats = { navy, white, dark, glass, blade,
    disc: new T.MeshBasicMaterial({ color: 0x1d1f24, transparent: true, opacity: 0.16, depthWrite: false, side: T.DoubleSide }),
    word: new T.MeshStandardMaterial({ map: tex, roughness: 0.6, flatShading: true }),
    beam: new T.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.1, depthWrite: false, blending: T.AdditiveBlending, side: T.FrontSide, fog: true, alphaMap: beamFade() }),
    pool: null };
  // the searchlight's pool on the ground: a soft radial sprite-ish decal
  const pc = document.createElement('canvas'); pc.width = pc.height = 128; const px = pc.getContext('2d');
  const gr = px.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,248,215,1)'); gr.addColorStop(0.55, 'rgba(255,240,190,.55)'); gr.addColorStop(1, 'rgba(255,230,170,0)');
  px.fillStyle = gr; px.fillRect(0, 0, 128, 128);
  mats.pool = new T.MeshBasicMaterial({ map: new T.CanvasTexture(pc), transparent: true, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false });
  const beamGeo = new T.ConeGeometry(1, 1, 18, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  heliKit = { geo, mats, beamGeo, poolGeo: new T.CircleGeometry(1, 28).rotateX(-Math.PI / 2), word: new T.PlaneGeometry(2.1, 0.38) };
}
function makeHeli(x, y, z){
  if (!heliKit) buildHeliKit();
  const T = THREE, K = heliKit, g = new T.Group(), tilt = new T.Group(); g.add(tilt);
  const add = (geo, m, parent) => { const o = new T.Mesh(geo, m); o.castShadow = true; (parent || tilt).add(o); return o; };
  add(K.geo.navy, K.mats.navy); add(K.geo.white, K.mats.white); add(K.geo.dark, K.mats.dark); add(K.geo.glass, K.mats.glass);
  for (const s of [-1, 1]) { const w = add(K.word, K.mats.word); w.position.set(s * 0.37, 0.47, 3.2); w.rotation.y = s * Math.PI / 2; w.rotation.x = -0.06 * s; w.castShadow = false; }
  const rotor = new T.Group(); rotor.position.set(0, 2.0, -0.1); tilt.add(rotor);
  add(K.geo.rotor, K.mats.blade, rotor);
  const disc = new T.Mesh(K.geo.disc, K.mats.disc); disc.position.y = 0.02; tilt.add(disc); disc.position.copy(rotor.position);
  const trotor = new T.Group(); trotor.position.set(0.24, 1.15, 5.55); tilt.add(trotor);
  add(K.geo.tail, K.mats.blade, trotor);
  const red = new T.MeshBasicMaterial({ color: 0xff2a2a }), blue = new T.MeshBasicMaterial({ color: 0x2a5aff }), strobe = new T.MeshBasicMaterial({ color: 0xffffff });
  const lr = add(K.geo.light, red), lb = add(K.geo.light, blue), ls = add(K.geo.light, strobe);
  lr.position.set(-0.5, 1.48, 1.1); lb.position.set(0.5, 1.48, 1.1); ls.position.set(0, 1.95, 5.6); ls.scale.setScalar(0.6);
  g.position.set(x, y, z);
  HX.scene.add(g);
  const beam = new T.Mesh(K.beamGeo, K.mats.beam); beam.visible = false; beam.frustumCulled = false; HX.scene.add(beam);
  const pool = new T.Mesh(K.poolGeo, K.mats.pool); pool.visible = false; HX.scene.add(pool);
  return { g, tilt, rotor, trotor, red, blue, strobe, beam, pool, rot: 0 };
}
// the searchlight's falloff along the beam (the cone's v runs base 0 -> tip 1: bright at the lamp, faint on the ground)
function beamFade(){
  const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 64, 0, 0); g.addColorStop(0, 'rgb(40,40,40)'); g.addColorStop(0.6, 'rgb(150,150,150)'); g.addColorStop(1, 'rgb(255,255,255)');
  x.fillStyle = g; x.fillRect(0, 0, 4, 64);
  return new THREE.CanvasTexture(c);
}
function spawnHeli(){
  const G = HX.G, C = S.circle || S.focus, a = rand(0, TAU);
  const x = clamp(C.x + Math.cos(a) * 380, -1080, 1080), z = clamp(C.z + Math.sin(a) * 380, -1080, 1080);
  const h = { pos: new V3(x, 70, z), vel: new V3(), yaw: Math.atan2(-(C.x - x), -(C.z - z)), pitch: 0, roll: 0, hp: HELI_HP, state: 'fly', t: 0,
    goal: null, aim: new V3(C.x, 0, C.z), orbit: rand(0, TAU), gunT: 2, roofT: 0, roofY: 0, vis: null, fallV: 0 };
  h.vis = makeHeli(x, 70, z);
  S.heli = h; S.stats.heli++;
  log('heli', { x: Math.round(x), z: Math.round(z) });
  for (const p of G.players) if (!p.remote && !p.bot) HX.toastFor(p, 'Police helicopter inbound', running() ? 'Keep moving!' : 'Lose it under bridges, in tunnels, or indoors');
}
function heliLeave(){
  const h = S.heli; if (!h) return;
  h.state = 'leave';
  const f = S.focus || h.pos, a = Math.atan2(h.pos.z - f.z, h.pos.x - f.x);
  h.goal = new V3(f.x + Math.cos(a) * 700, 0, f.z + Math.sin(a) * 700);
}
function removeHeli(){
  const h = S.heli; if (!h) return;
  if (h.vis) { HX.scene.remove(h.vis.g); HX.scene.remove(h.vis.beam); HX.scene.remove(h.vis.pool); }
  S.heli = null;
  audioStop();
}
function heliTick(dt){
  const G = HX.G, st = G.stars;
  const easing = PUR && running() && PUR.searching();
  if (!S.heli) {
    S.heliCD -= dt;
    if (st >= 3 && S.heliCD <= 0 && G.step !== 'intro' && !easing) spawnHeli();
    return;
  }
  const h = S.heli; h.t += dt;
  if (h.state === 'down') return heliFall(dt);
  if (st < 3 && h.state === 'fly') heliLeave();
  // during a breather it hunts where they last saw you, like everyone else, instead of sitting over your roof
  const believed = easing && S.focusCar && PUR ? PUR.believedPos(S.focusCar) : null;
  const f = believed || S.focus;
  let tx, tz, spd, alt;
  const chasing = G.missionT - G.lastSeen < 2.5;
  if (h.state === 'leave') {
    tx = h.goal.x; tz = h.goal.z; spd = 32; alt = 75;
    if (nearestPlayerD(h.pos) > 560) { removeHeli(); return; }
  } else if (chasing) {
    // over them, circling a little, a bit ahead of where they're going
    h.orbit += dt * 0.35;
    tx = G.lastKnown.x + S.fvel.x * 1.1 + Math.cos(h.orbit) * 20; tz = G.lastKnown.z + S.fvel.z * 1.1 + Math.sin(h.orbit) * 20;
    spd = 24; alt = 36;          // a car flat out on a highway (35+ m/s) can leave it behind
  } else {
    // sweeping the search area
    const C = S.circle || { x: G.lastKnown.x, z: G.lastKnown.z, r: 150 };
    if (!h.goal || hyp(h.goal.x - h.pos.x, h.goal.z - h.pos.z) < 22 || h.goalT > 14) {
      const a = rand(0, TAU), r = Math.sqrt(Math.random()) * C.r * 0.75;
      h.goal = new V3(C.x + Math.cos(a) * r, 0, C.z + Math.sin(a) * r); h.goalT = 0;
    }
    h.goalT = (h.goalT || 0) + dt;
    tx = h.goal.x; tz = h.goal.z; spd = 18; alt = 50;
  }
  // stay well over the roofs
  h.roofT -= dt;
  if (h.roofT <= 0) { h.roofT = 0.3; vA.set(h.pos.x + h.vel.x * 0.8, 200, h.pos.z + h.vel.z * 0.8); vB.set(0, -1, 0); h.roofY = 200 - HX.rayWorld(vA, vB, 200); }
  alt = Math.max(alt, h.roofY + 14);
  const dx = tx - h.pos.x, dz = tz - h.pos.z, d = hyp(dx, dz) || 1;
  const want = Math.min(spd, d * 0.7), wx = dx / d * want, wz = dz / d * want;
  const ax = clamp(wx - h.vel.x, -9 * dt, 9 * dt), az = clamp(wz - h.vel.z, -9 * dt, 9 * dt);
  h.vel.x += ax; h.vel.z += az;
  h.pos.x += h.vel.x * dt; h.pos.z += h.vel.z * dt;
  h.pos.y += clamp(alt - h.pos.y, -6 * dt, 6 * dt);
  const sp = hyp(h.vel.x, h.vel.z);
  // nose into the wind when moving; looking at them when hovering
  const wantYaw = sp > 4 ? Math.atan2(-h.vel.x, -h.vel.z) : Math.atan2(-(f.x - h.pos.x), -(f.z - h.pos.z));
  h.yaw += clamp(wrap(wantYaw - h.yaw), -1.4 * dt, 1.4 * dt);
  const fwd = h.vel.x * -Math.sin(h.yaw) + h.vel.z * -Math.cos(h.yaw), lat = h.vel.x * Math.cos(h.yaw) + h.vel.z * -Math.sin(h.yaw);
  h.pitch += (clamp(-fwd * 0.012, -0.35, 0.35) - h.pitch) * Math.min(1, dt * 3);
  h.roll += (clamp(-lat * 0.02, -0.3, 0.3) - h.roll) * Math.min(1, dt * 3);
  // the searchlight: on them when it sees them, sweeping otherwise
  const sees = S.seen && S.seenBy === 'heli';
  let lx, lz;
  if (chasing && h.state === 'fly') { lx = f.x; lz = f.z; }
  else { lx = h.pos.x + Math.cos(h.t * 0.7) * 16 - Math.sin(h.yaw) * 10; lz = h.pos.z + Math.sin(h.t * 1.1) * 13 - Math.cos(h.yaw) * 10; }
  h.aim.x += (lx - h.aim.x) * Math.min(1, dt * 3); h.aim.z += (lz - h.aim.z) * Math.min(1, dt * 3);
  // 5 stars: a marksman leans out of the door
  if (sees && st >= 5 && h.state === 'fly') {
    h.gunT -= dt;
    if (h.gunT <= 0) {
      h.gunT = rand(1.8, 2.8);
      const p = G.players.filter(q => !q.down).sort((a, b) => hyp(a.pos.x - h.pos.x, a.pos.z - h.pos.z) - hyp(b.pos.x - h.pos.x, b.pos.z - h.pos.z))[0];
      if (p && hyp(p.pos.x - h.pos.x, p.pos.z - h.pos.z) < 70) {
        const hit = Math.random() < 0.3;
        eyeOf(p, vB); if (!hit) { vB.x += rand(-2, 2); vB.z += rand(-2, 2); vB.y -= 0.8; }
        HX.tracer(vA.set(h.pos.x, h.pos.y - 1, h.pos.z), vB);
        if (HX.nearAnyView(p.pos, 60)) HX.tone(300, 0.08, { type: 'square', vol: 0.05, slide: 120 });
        if (hit) HX.hurtPlayer(p, 6, h.pos);
      }
    }
  }
}
function heliFall(dt){
  const h = S.heli;
  if (h.pilot) {
    // nobody at the controls: it noses over and dives the way it was going, rolling over, a trail of smoke and fire
    h.fallV += 5.2 * dt;
    h.pos.y -= h.fallV * dt; h.pos.x += h.vel.x * dt; h.pos.z += h.vel.z * dt;
    h.yaw += dt * 0.35; h.roll = Math.min(0.9, (h.roll || 0) + dt * 0.35); h.pitch = Math.min(0.7, (h.pitch || 0) + dt * 0.5);
    if (Math.random() < dt * 40) { vA.set(h.pos.x, h.pos.y + 0.5, h.pos.z); HX.emit(vA, vB.set(rand(-0.6, 0.6), rand(0.5, 1.5), rand(-0.6, 0.6)), pick([0xff8a3c, 0xffd27a, 0x333333, 0x2a2826]), rand(0.6, 1.1), rand(1.2, 2.2), 1.0, 0.5); }
  } else {
    h.fallV += 13 * dt;
    h.pos.y -= h.fallV * dt; h.pos.x += h.vel.x * dt; h.pos.z += h.vel.z * dt;
    h.vel.multiplyScalar(1 - dt * 0.4);
    h.yaw += dt * 5; h.roll = Math.sin(h.t * 3) * 0.4; h.pitch = 0.3;
  }
  const groundY = h.roofY || 0;
  if (h.pos.y > groundY + 1.2) return;
  // a pilot's crash: the big one (js/chaos.js's explosion: it throws and wrecks what's round it), a moment of slow
  // motion, a big shake
  if (h.pilot) {
    const x = h.pos.x, z = h.pos.z;
    if (HX.CHAOS && HX.CHAOS.boom) HX.CHAOS.boom(x, groundY + 1, z, 12, 230, { big: true });
    vA.set(x, groundY + 1.5, z);
    HX.burst(vA, 90, [0xffd27a, 0xff8a3c, 0xff5a1c, 0x55585f, 0x222222], 16, 0.22, 1.6, -9, 0.9);
    if (HX.shake) HX.shake(x, z, 1.5, 140);
    if (HX.SLOW && !HX.G.net) { HX.SLOW.set('heli', 0.3); setTimeout(() => { try { HX.SLOW.set('heli', 1); } catch (e) { /* nothing */ } }, 1100); }
    if (HX.RUN && HX.RUN.active && HX.RUN.award) HX.RUN.award(200, 'Chopper wreck', vA);
  }
  // the crash
  vA.set(h.pos.x, groundY + 1, h.pos.z);
  HX.burst(vA, 60, [0xffd27a, 0xff8a3c, 0x55585f, 0x222222], 12, 0.18, 1.3, -10, 0.9);
  if (HX.nearAnyView(vA, 200)) HX.sfx.boom();
  HX.fire('boom', { pos: vA.clone() });
  for (const n of HX.npcs) if (!n.dead && hyp(n.pos.x - vA.x, n.pos.z - vA.z) < 8) HX.hitNpc(n, 90, false, undefined);
  for (const p of HX.G.players) if (hyp(p.pos.x - vA.x, p.pos.z - vA.z) < 8) HX.hurtPlayer(p, 35, vA);
  log('heli-crash');
  removeHeli();
  S.heliCD = 60;
}
function heliHurt(d, at){
  const h = S.heli; if (!h || h.state === 'down') return;
  h.hp -= d;
  HX.burst(at, 4, [0xffd27a, 0xc8ccd2], 4, 0.06, 0.3, -14, 0.3);
  if (h.hp <= 0) {
    h.hp = 0; h.state = 'down'; h.fallV = 0; S.stats.heliDown++;
    log('heli-down');
    crime('heli', S.focus, 40, 4, 5, 'seen');
    for (const p of HX.G.players) if (!p.remote && !p.bot) HX.toastFor(p, 'Chopper down!', 'They will send another');
    if (HX.RUN && HX.RUN.active && HX.RUN.award) HX.RUN.award(300, 'Chopper down!', h.pos);
  }
}
// a shot through the cockpit: the pilot's hit. It noses over and comes down in a long dive, smoking, and goes up
// in a big explosion where it lands (heliFall); the shot that did it is worth the most points in the game
function heliPilot(p, at){
  const h = S.heli; if (!h || h.state === 'down') return;
  h.hp = 0; h.state = 'down'; h.pilot = true; h.fallV = 0; S.stats.heliDown++; S.stats.pilot = (S.stats.pilot || 0) + 1;
  // (a crash landing, not a drop: it comes down where you'll see it, about 20 m off your road ahead of where you'll
  // be when it lands; with nobody to watch, the way it was flying)
  const car = p.car || S.focusCar, t = Math.sqrt(2 * Math.max(6, h.pos.y - (h.roofY || 0)) / 5.2);
  if (car) {
    const fx = -Math.sin(car.h), fz = -Math.cos(car.h), sx = Math.cos(car.h), sz = -Math.sin(car.h), sp = car.speed || 0;
    const side = ((h.pos.x - car.pos.x) * sx + (h.pos.z - car.pos.z) * sz) >= 0 ? 1 : -1, ahead = sp * t * 0.85 + 16;
    let vx = (car.pos.x + fx * ahead + sx * side * 20 - h.pos.x) / t, vz = (car.pos.z + fz * ahead + sz * side * 20 - h.pos.z) / t;
    const vl = hyp(vx, vz); if (vl > 34) { vx *= 34 / vl; vz *= 34 / vl; }
    h.vel.set(vx, 0, vz); h.yaw = Math.atan2(-vx, -vz);
  } else { const sp = Math.max(16, hyp(h.vel.x, h.vel.z)); h.vel.set(-Math.sin(h.yaw) * sp, 0, -Math.cos(h.yaw) * sp); }
  HX.burst(at, 18, [0xe8f4ff, 0xffffff, 0xffd27a, 0xc8ccd2], 6, 0.07, 0.6, -14, 0.4);
  log('heli-pilot');
  crime('heli', S.focus, 40, 4, 5, 'seen');
  for (const q of HX.G.players) if (!q.remote && !q.bot) HX.toastFor(q, 'Pilot down!', 'Watch it come down');
  if (HX.RUN && HX.RUN.active && HX.RUN.award) HX.RUN.award(500, 'Pilot down!', h.pos);
  if (!p.remote && !p.bot && HX.sfx && HX.sfx.hit) { HX.sfx.hit(true); p.hitT = 0.2; }
  try { HX.fire('helipilot', { by: p, pos: h.pos.clone() }); } catch (e) { /* nothing */ }
}
// a crew shot (from this page, the AI partner, or the other page's player): did it hit the helicopter?
function heliShotTest(p){
  const h = S.heli; if (!h || h.state === 'down' || !h.vis) return;
  // the shot's own ray (this page's player: index.html playerShoot keeps it; from the top view it starts at your
  // car, aimed at the crosshair); otherwise the old guess from where they look
  let dir, o;
  if (!p.remote && !p.bot && p.shotD && p.shotT > (HX.time || 0) - 0.12) { o = vE.copy(p.shotO); dir = vB.copy(p.shotD); }
  else {
    const yaw = p.car && p.seat === 0 ? p.car.h + (p.camOff || 0) : p.yaw, cp = Math.cos(p.pitch || 0);
    dir = vB.set(-Math.sin(yaw) * cp, Math.sin(p.pitch || 0), -Math.cos(yaw) * cp);
    o = p.bot || p.remote || !p.cam ? eyeOf(p, vE) : vE.copy(p.cam.position);
  }
  const cx = h.pos.x - o.x, cy = h.pos.y + 0.2 - o.y, cz = h.pos.z - o.z;
  const tca = cx * dir.x + cy * dir.y + cz * dir.z; if (tca < 0 || tca > 220) return;
  const d2 = cx * cx + cy * cy + cz * cz - tca * tca; if (d2 > 3.3 * 3.3) return;
  if (HX.rayWorld(o, dir, tca) < tca - 1.5) return;
  // the pilot: through the cockpit's glass (1.3 m ahead of the middle, a little up): one shot brings it down
  const kx = h.pos.x - Math.sin(h.yaw) * 1.28 - o.x, ky = h.pos.y + 0.28 - o.y, kz = h.pos.z - Math.cos(h.yaw) * 1.28 - o.z;
  const kt = kx * dir.x + ky * dir.y + kz * dir.z;
  if (kt > 0 && kx * kx + ky * ky + kz * kz - kt * kt < 0.95 * 0.95) { heliPilot(p, vA.copy(o).addScaledVector(dir, kt)); return; }
  const W = HX.WEAPONS, CARRY = HX.CARRY || [0, 5, 1], w = W && W[CARRY[p.gi | 0]] || { dmg: 10, pellets: 1 };
  const hp = vA.copy(o).addScaledVector(dir, tca - 1);
  heliHurt((w.dmg || 10) * (w.pellets > 1 ? Math.ceil(w.pellets * 0.6) : 1), hp);
  if (!p.remote && !p.bot && HX.sfx && HX.sfx.hit) { HX.sfx.hit(false); p.hitT = 0.12; }
}
// the other page's player's shots reach the host only as a count: test each new one
function remoteShots(){
  for (const p of HX.G.players) {
    if (!p.remote || !p.net) continue;
    const was = S.remoteShots.get(p.idx) || 0, now = p.net.shots | 0;
    if (now > was && was > 0) for (let k = 0; k < Math.min(now - was, 4); k++) { S.crewShotT = HX.G.missionT; heliShotTest(p); }
    S.remoteShots.set(p.idx, now);
  }
}
// both pages: the helicopter's look and sound
function heliVisual(dt){
  const h = S.heli; if (!h || !h.vis) { audioStop(); return; }
  const V = h.vis, t = HX.time;
  if (!HX.G.host && h.net) {
    // the other page: chase the host's snapshots
    const k = 1 - Math.exp(-6 * dt);
    h.pos.x += (h.net.x + h.net.vx * 0.1 - h.pos.x) * k; h.pos.y += (h.net.y - h.pos.y) * k; h.pos.z += (h.net.z + h.net.vz * 0.1 - h.pos.z) * k;
    h.yaw += wrap(h.net.yaw - h.yaw) * k;
    h.aim.x += (h.net.ax - h.aim.x) * k; h.aim.z += (h.net.az - h.aim.z) * k;
    const fwd = h.net.vx * -Math.sin(h.yaw) + h.net.vz * -Math.cos(h.yaw);
    h.pitch += (clamp(-fwd * 0.012, -0.35, 0.35) - h.pitch) * k;
    if (h.state === 'down') { h.roll = Math.sin(t * 3) * 0.4; }
  }
  V.g.position.copy(h.pos); V.g.rotation.y = h.yaw;
  V.tilt.rotation.x = h.pitch; V.tilt.rotation.z = h.roll;
  V.rot += dt * (h.state === 'down' ? 16 : 31);
  V.rotor.rotation.y = V.rot; V.trotor.rotation.x = V.rot * 1.6;
  const ph = Math.floor(t * 5) % 2;
  V.red.color.setHex(ph ? 0xff2a2a : 0x3a0a0a); V.blue.color.setHex(ph ? 0x0a1440 : 0x2a5aff);
  V.strobe.color.setHex(Math.floor(t * 1.5 * 4) % 4 === 0 ? 0xffffff : 0x303030);
  // the searchlight at night: a faint cone and a pool of light on the ground (no real light)
  // (it fades with the camera's distance like a real beam in haze: gone past ~220 m, full under 70 m)
  const night = clamp(+HX.night || 0, 0, 1), camD = nearestViewD(h.pos), far = clamp(1 - (camD - 70) / 150, 0, 1);
  const lit = night > 0.25 && h.state !== 'down' && far > 0.01;
  V.beam.visible = V.pool.visible = lit;
  if (lit) {
    vA.set(h.pos.x - Math.sin(h.yaw) * 1.5, h.pos.y - 1.3, h.pos.z - Math.cos(h.yaw) * 1.5);
    const len = hyp(h.aim.x - vA.x, -vA.y, h.aim.z - vA.z);
    V.beam.position.copy(vA); V.beam.lookAt(h.aim.x, 0, h.aim.z); V.beam.scale.set(3.6, 3.6, len);
    heliKit.mats.beam.opacity = (0.025 + 0.045 * night) * far * far;
    V.pool.position.set(h.aim.x, 0.09, h.aim.z); V.pool.scale.setScalar(5.5);
    heliKit.mats.pool.opacity = (0.3 + 0.35 * night) * far;
  }
  // rotor wash: dust kicked up when it's low and near
  const nearV = nearestViewD(h.pos);
  const ground = h.roofY || 0, low = h.pos.y - ground;
  if (low < 40 && nearV < 150 && h.state !== 'down' && Math.random() < dt * 22 * (1 - low / 40)) {
    const a = rand(0, TAU), r = rand(3, 10);
    vA.set(h.pos.x + Math.cos(a) * r, ground + 0.3, h.pos.z + Math.sin(a) * r);
    HX.emit(vA, vB.set(Math.cos(a) * rand(4, 8), rand(0.5, 1.5), Math.sin(a) * rand(4, 8)), pick([0xcbb48a, 0xb9a47c, 0xd8c8a0]), rand(0.3, 0.6), rand(0.8, 1.4), 0.6, 0.6);
  }
  // smoke when hurt (the other page doesn't know hp exactly: the host sends it)
  if (h.hp < HELI_HP * 0.35 && Math.random() < dt * 14) {
    vA.set(h.pos.x + Math.sin(h.yaw) * 1.5, h.pos.y + 1.2, h.pos.z + Math.cos(h.yaw) * 1.5);
    HX.emit(vA, vB.set(rand(-0.5, 0.5), rand(1, 2), rand(-0.5, 0.5)), h.state === 'down' ? pick([0xff8a3c, 0x333333]) : 0x555555, rand(0.4, 0.7), rand(1, 1.6), 1.2, 0.4);
  }
  audioTick(nearV, h);
}
function nearestViewD(pos){
  let b = Infinity;
  for (const v of HX.G.views || []) { const c = v.p.cam.position; b = Math.min(b, hyp(c.x - pos.x, c.y - pos.y, c.z - pos.z)); }
  return b;
}
// rotor sound: looped noise, low-passed, chopped by an LFO (blade slap), plus a little turbine whine
function audioTick(d, h){
  const AC = HX.AC; if (!AC || !AC.ctx || !AC.noise) return;
  const ctx = AC.ctx;
  if (!S.audio) {
    try {
      const src = ctx.createBufferSource(); src.buffer = AC.noise; src.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 0.8;
      const chop = ctx.createGain(); chop.gain.value = 0.5;
      const lfo = ctx.createOscillator(); lfo.type = 'triangle'; lfo.frequency.value = 12.5;
      const lfoG = ctx.createGain(); lfoG.gain.value = 0.48; lfo.connect(lfoG); lfoG.connect(chop.gain);
      const whine = ctx.createOscillator(); whine.type = 'sawtooth'; whine.frequency.value = 430;
      const whG = ctx.createGain(); whG.gain.value = 0.012;
      const vol = ctx.createGain(); vol.gain.value = 0;
      src.connect(lp); lp.connect(chop); chop.connect(vol); whine.connect(whG); whG.connect(vol); vol.connect(AC.master);
      src.start(); lfo.start(); whine.start();
      S.audio = { src, lfo, whine, vol, lp };
    } catch (e) { S.audio = null; return; }
  }
  const G = HX.G, A = S.audio;
  const v = G.paused || G.phase === 'menu' ? 0 : 0.55 * Math.pow(clamp(1 - d / 280, 0, 1), 1.6);
  A.vol.gain.setTargetAtTime(v, ctx.currentTime, 0.15);
  A.lfo.frequency.setTargetAtTime(h.state === 'down' ? 7 : 12.5, ctx.currentTime, 0.3);
  A.lp.frequency.setTargetAtTime(280 + clamp(1 - d / 150, 0, 1) * 300, ctx.currentTime, 0.2);
}
function audioStop(){
  const A = S.audio; if (!A) return; S.audio = null;
  try { const t = HX.AC.ctx.currentTime; A.vol.gain.setTargetAtTime(0, t, 0.1); A.src.stop(t + 0.6); A.lfo.stop(t + 0.6); A.whine.stop(t + 0.6); setTimeout(() => { try { A.vol.disconnect(); } catch (e) {} }, 900); } catch (e) {}
}

// ---------------------------------------------------------------- resets
function hardReset(){
  S.heat = 0; S.hotT = -99; S.circle = null; S.seen = false; S.seenT = -99; S.escT = 0; S.unseenT = 0; S.disguise = false; S.idT = 0;
  S.blocks.length = 0; S.strips = []; S.spawnT = 3; S.rbT = 6; S.heliCD = 0; S.pitGap = 0; S.focus = null;
  S.runLv = 0; S.openWant = 0; S.openT = 0; S.openTries = 0; S.bigT = -99;
  removeHeli(); stripsSync();
}
function detectReset(){
  const G = HX.G, c = G.car;
  // the core's resetTo makes a fresh getaway car (id 0): everything we had is gone
  if (c && c.kind === 'getaway' && !S.seenCars.has(c)) {
    S.seenCars.add(c);
    if (S.hadGetaway) { hardReset(); log('reset'); }
    S.hadGetaway = true;
  }
}

// ---------------------------------------------------------------- the host's tick (replaces HX.POL.tick)
function tick(dt){
  const G = HX.G;
  // the debug overlay can hold the AI still to look at a situation (js/pursuitdebug.js); cars still brake
  if (HeistPolice.aiPaused) { for (const c of HX.cars) if (polCar(c)) drive(c, BRAKE, dt); return; }
  detectReset();
  if (G.phase !== 'play') { for (const c of HX.cars) if (polCar(c)) drive(c, BRAKE, dt); return; }
  const aiT0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
  escapeWanted();
  openingTick(dt);
  if (PUR) PUR.pacingTick(dt, situation());
  S.polList = polCars();                 // one pass, shared by separation and the overlay
  syncStars();
  updateCrew(dt);
  S.shotCd -= dt; S.pitGap -= dt;
  S.visT -= dt; if (S.visT <= 0) { S.visT = 0.12; vision(); }
  ramTick(); wreckTick(); remoteShots();
  wantedTick(dt);
  heliTick(dt);
  spawnTick(dt);
  if (G.stars >= 4) blocksTick(dt); else if (S.blocks.length) for (const b of S.blocks.slice()) dissolve(b, G.stars === 0);
  S.roleT -= dt; if (S.roleT <= 0) { S.roleT = 0.5; assignRoles(); }
  for (const c of HX.cars.slice()) if (polCar(c)) driveUnit(c, dt);
  spinTick(dt);
  bustTick(dt);
  S.cleanT -= dt; if (S.cleanT <= 0) { S.cleanT = 1; cleanup(); }
  // what the AI cost this frame, for the overlay and the acceptance targets
  if (PUR && aiT0) {
    const ms = performance.now() - aiT0, T = PUR.TEL;
    T.aiMs += ms; T.aiSamples++; if (ms > T.aiPeak) T.aiPeak = ms;
  }
}

// ---------------------------------------------------------------- busted (GTA): a cop gets hold of you
// On foot: a cop within 2.2 m while you stand, walk slowly and don't shoot. In a car: stopped for 1.5 s with an
// officer at the door. The bar fills over BUST_T; run, drive off or shoot and it drains. Players only (not the AI partner).
const BUST_T = 2.4;
function bustTick(dt){
  const G = HX.G;
  const off = !(G.stars > 0) || G.phase !== 'play' || (HX.cine && HX.cine.lockInput);
  for (const p of G.players) {
    if (off || p.bot || p.down) { p._bust = 0; continue; }
    let grab = false;
    if (p.car) {
      const c = p.car;
      c._stopT = Math.abs(c.speed) < 0.8 ? (c._stopT || 0) + dt / Math.max(1, c.seats.filter((q) => q !== null && q !== undefined).length) : 0;
      if (c._stopT > 1.5) for (const n of HX.npcs) if (!n.dead && n.type === 'cop' && hyp(n.pos.x - c.pos.x, n.pos.z - c.pos.z) < 3.6) { grab = true; break; }
    } else {
      const sp = hyp(p.vel.x, p.vel.z), shooting = (p.shots || 0) !== (p._bustShots || 0);
      p._bustShots = p.shots || 0;
      if (sp < 3.2 && !shooting) for (const n of HX.npcs) if (!n.dead && n.type === 'cop' && hyp(n.pos.x - p.pos.x, n.pos.z - p.pos.z) < 2.2) { grab = true; break; }
    }
    p._bust = grab ? (p._bust || 0) + dt : Math.max(0, (p._bust || 0) - dt * 1.5);
    if (p._bust >= BUST_T) {
      p._bust = 0; S.stats.busted = (S.stats.busted || 0) + 1; log('busted', { p: p.idx });
      if (typeof HX.fail === 'function') HX.fail('busted');
      return;
    }
  }
}

// ---------------------------------------------------------------- the radar
function minimap(HX_, x, toPx, p, R){
  const G = HX.G, sc = 75 / R, t = HX.time;
  // the search area
  if (S.circle && G.stars > 0 && !running()) {        // (no search area in the escape run: they always know)
    const [cx, cy] = toPx(S.circle.x, S.circle.z), r = S.circle.r * sc;
    const ph = Math.floor(t * (S.seen ? 5 : 2)) % 2, a = S.seen ? 0.34 : 0.18;
    x.fillStyle = ph ? 'rgba(255,50,50,' + a + ')' : 'rgba(50,100,255,' + a + ')';
    x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill();
    x.lineWidth = S.seen ? 2.5 : 1.5; x.strokeStyle = ph ? 'rgba(255,90,90,.9)' : 'rgba(90,140,255,.9)'; x.stroke();
  }
  // police vision cones (faint) and patrol blips (the core draws the flashing police dots)
  for (const c of HX.cars) {
    if ((c.kind !== 'police' && c.kind !== 'patrol') || c.wreck || crewIn(c)) continue;
    const [px, py] = toPx(c.pos.x, c.pos.z);
    if (hyp(px - 75, py - 75) > 75) continue;
    const mode = c.ai && c.ai.mode;
    if (mode !== 'block' && (G.stars > 0 || c.kind === 'patrol')) {
      const vr = c.kind === 'patrol' ? CAR_VIS[1] : CAR_VIS[Math.max(1, G.stars)];   // what it really sees (canSee)
      const rr = vr * sc, a0 = -c.h - Math.PI / 2;   // world angle of the car's forward in (x, z)
      x.fillStyle = c.kind === 'patrol' ? 'rgba(160,190,255,.13)' : 'rgba(255,255,255,.11)';
      x.beginPath(); x.moveTo(px, py);
      for (let k = 0; k <= 6; k++) { const a = a0 - 1.22 + k * 2.44 / 6; const [qx, qy] = toPx(c.pos.x + Math.cos(a) * vr, c.pos.z + Math.sin(a) * vr); x.lineTo(qx, qy); }
      x.closePath(); x.fill();
      void rr;
    }
    if (c.kind === 'patrol') { x.fillStyle = '#9db4ff'; x.beginPath(); x.arc(px, py, 3, 0, TAU); x.fill(); }
  }
  // roadblocks and spike strips
  for (const b of (G.host ? S.blocks : S.netBlocks || [])) {
    const wx = -b.uz, wz = b.ux, hw = (b.half || 7);
    const [ax, ay] = toPx(b.x - wx * hw, b.z - wz * hw), [bx, by] = toPx(b.x + wx * hw, b.z + wz * hw);
    x.strokeStyle = Math.floor(t * 4) % 2 ? '#ff3a3a' : '#ffffff'; x.lineWidth = 3; x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
  }
  for (const s of stripList()) {
    const wx = -s.uz, wz = s.ux, hl = s.len / 2;
    const [ax, ay] = toPx(s.x - wx * hl, s.z - wz * hl), [bx, by] = toPx(s.x + wx * hl, s.z + wz * hl);
    x.strokeStyle = '#ffd23f'; x.lineWidth = 2; x.setLineDash([2, 2]); x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke(); x.setLineDash([]);
  }
  // the helicopter and what it can see
  const h = S.heli;
  if (h && h.state !== 'down') {
    let [hx, hy] = toPx(h.pos.x, h.pos.z);
    if (h.state === 'fly') {
      const vr = HELI_VIS[Math.max(3, G.stars)] * sc;
      x.fillStyle = S.seen && S.seenBy === 'heli' ? 'rgba(255,240,150,.28)' : 'rgba(255,240,150,.14)';
      x.beginPath(); x.arc(hx, hy, vr, 0, TAU); x.fill();
      x.strokeStyle = 'rgba(255,240,150,.7)'; x.lineWidth = 1; x.setLineDash([3, 3]); x.stroke(); x.setLineDash([]);
    }
    const dd = hyp(hx - 75, hy - 75); if (dd > 68) { hx = 75 + (hx - 75) / dd * 66; hy = 75 + (hy - 75) / dd * 66; }
    x.fillStyle = '#10131a'; x.beginPath(); x.arc(hx, hy, 5.5, 0, TAU); x.fill();
    x.strokeStyle = Math.floor(t * 6) % 2 ? '#ff4040' : '#5080ff'; x.lineWidth = 1.5; x.stroke();
    const ra = t * 9; x.strokeStyle = '#fff'; x.lineWidth = 1.3; x.beginPath();
    x.moveTo(hx + Math.cos(ra) * 5, hy + Math.sin(ra) * 5); x.lineTo(hx - Math.cos(ra) * 5, hy - Math.sin(ra) * 5);
    x.moveTo(hx + Math.cos(ra + 1.57) * 5, hy + Math.sin(ra + 1.57) * 5); x.lineTo(hx - Math.cos(ra + 1.57) * 5, hy - Math.sin(ra + 1.57) * 5); x.stroke();
  }
}

// ---------------------------------------------------------------- the HUD's chase line
function hud(HX_, p){
  const G = HX.G;
  if (!(G.stars > 0)) return { seen: false, text: '' };
  const bust = clamp((p._bust || 0) / BUST_T, 0, 1);
  if (bust > 0) return { seen: true, text: 'Hands up! Get away!', bust };
  const seen = !!S.seen;
  if (running()) return { seen: true, text: '' };   // (the escape run: they always know; the HUD has the score)
  if (seen) return { seen: true, text: S.seenBy === 'heli' ? 'The chopper has eyes on you!' : S.seenBy === 'radio' ? 'Dispatch is tracking you!' : 'They can see you!' };
  const C = S.circle; if (!C) return { seen: false, text: 'Stay out of sight' };
  const fp = p.car ? p.car.pos : p.pos, d = hyp(fp.x - C.x, fp.z - C.z);
  if (d < C.r) return { seen: false, text: (S.disguise ? 'They lost your car · ' : '') + 'Leave the search area · ' + Math.max(1, Math.ceil(C.r - d)) + ' m' };
  return { seen: false, text: 'Hidden · ' + Math.max(0, Math.ceil(S.escNeed - S.escT)) + 's' };
}

// ---------------------------------------------------------------- online
const r1 = (v) => Math.round(v * 10) / 10;
function netWrite(HX_, x){
  const G = HX.G, h = S.heli;
  x.pol = {
    c: S.circle && G.stars > 0 ? [r1(S.circle.x), r1(S.circle.z), r1(S.circle.r)] : 0,
    s: S.seen ? (S.seenBy === 'heli' ? 2 : 1) : 0,
    e: [r1(S.escT), r1(S.escNeed)], d: S.disguise ? 1 : 0,
    h: h ? [r1(h.pos.x), r1(h.pos.y), r1(h.pos.z), Math.round(h.yaw * 100) / 100, r1(h.aim.x), r1(h.aim.z), h.state === 'fly' ? 0 : h.state === 'leave' ? 1 : 2, Math.round(h.hp), r1(h.vel.x), r1(h.vel.z), r1(h.roofY || 0)] : 0,
    b: S.blocks.map(b => [b.id, r1(b.x), r1(b.z), Math.round(b.ux * 1000) / 1000, Math.round(b.uz * 1000) / 1000, r1(b.half), b.strip ? 1 : 0]),
    k: HX.cars.filter(c => c.popped).map(c => c.id),
    bu: G.players.map((p) => Math.round((p._bust || 0) * 100) / 100),
    pa: HX.cars.filter(c => c.kind === 'patrol').map(c => c.id)
  };
}
function netRead(HX_, x){
  const w = x && x.pol; if (!w) return;
  const G = HX.G;
  S.circle = w.c ? { x: +w.c[0], z: +w.c[1], r: +w.c[2] } : null;
  S.seen = !!w.s; S.seenBy = w.s === 2 ? 'heli' : w.s ? 'car' : '';
  if (Array.isArray(w.bu)) G.players.forEach((p, i) => { p._bust = +w.bu[i] || 0; });
  if (Array.isArray(w.e)) { S.escT = +w.e[0] || 0; S.escNeed = +w.e[1] || 0; }
  S.disguise = !!w.d;
  // the helicopter
  if (w.h) {
    const [hx, hy, hz, yaw, ax, az, st, hp, vx, vz, ry] = w.h.map(Number);
    if (!S.heli) {
      S.heli = { pos: new V3(hx, hy, hz), vel: new V3(), yaw, pitch: 0, roll: 0, hp, state: 'fly', aim: new V3(ax, 0, az), roofY: ry, vis: makeHeli(hx, hy, hz), net: null };
    }
    const h = S.heli;
    h.net = { x: hx, y: hy, z: hz, yaw, ax, az, vx: vx || 0, vz: vz || 0 };
    h.state = st === 0 ? 'fly' : st === 1 ? 'leave' : 'down'; h.hp = hp; h.roofY = ry || 0;
  } else if (S.heli) removeHeli();
  // roadblocks (their cars are ordinary cars) and spike strips
  S.netBlocks = (w.b || []).map(a => ({ id: a[0], x: +a[1], z: +a[2], ux: +a[3], uz: +a[4], half: +a[5], strip: !!a[6] }));
  S.strips = S.netBlocks.filter(b => b.strip).map(b => ({ id: b.id, x: b.x + b.ux * 19, z: b.z + b.uz * 19, ux: b.ux, uz: b.uz, len: Math.max(6, b.half * 2 - 2.5) }));
  const pk = new Set(w.k || []), pa = new Set(w.pa || []);
  for (const c of HX.cars) {
    if (pk.has(c.id) && !c.popped) { c.popped = true; if (!c.remote) { c.gripMul = 0.5; c.maxSpdMul = 0.62; } flatten(c); }
    if (pa.has(c.id)) c.kind = 'patrol'; else if (c.kind === 'patrol') c.kind = 'police';
  }
  void G;
}

// ---------------------------------------------------------------- the module
let origTick = null, errs = 0;
const HeistPolice = {
  init(hx){
    HX = hx; THREE = hx.THREE; V3 = hx.V3;
    PUR = hx.PURSUIT || window.HeistPursuit || null; CFG = PUR ? PUR.CFG : null;
    vA = new V3(); vB = new V3(); vE = new V3();
    S.seenCars = new WeakSet();
    origTick = HX.POL.tick;
    // the world wrapped round someone (js/wrap.js): what the police know about where you are comes along
    HX.on('wrap', (e) => { try {
      const G = HX.G, near = (x, z) => Math.hypot(x - e.x, z - e.z) < e.r + 200;
      if (G.lastKnown && near(G.lastKnown.x, G.lastKnown.z)) { G.lastKnown.x += e.dx; G.lastKnown.z += e.dz; }
      if (S.circle && near(S.circle.x, S.circle.z)) { S.circle.x += e.dx; S.circle.z += e.dz; }
      const h = S.heli; if (h && h.pos && near(h.pos.x, h.pos.z)) { h.pos.x += e.dx; h.pos.z += e.dz; if (h.aim) { h.aim.x += e.dx; h.aim.z += e.dz; } if (h.vis && h.vis.position) { h.vis.position.x += e.dx; h.vis.position.z += e.dz; } }
      for (const c of HX.cars) if (c.ai && c.kind === 'police') { c.ai.goal = null; c.ai.route = null; c.ai.curb = null; }
    } catch (err) { console.warn('HeistPolice wrap', err); } });
    HX.POL.tick = (dt) => {
      try { tick(dt); }
      catch (e) { console.error('HeistPolice.tick', e); if (++errs > 30) { console.warn('HeistPolice: falling back to the core police'); HX.POL.tick = origTick; } }
    };
    HX.POL.state = S;
    HX.on('shot', onShot); HX.on('npchit', onNpcHit); HX.on('npcdown', onNpcDown);
    HX.on('carjack', onCarjack); HX.on('ride', onRide); HX.on('alarm', onAlarm); HX.on('crash', onCrash);
    HX.on('start', () => {
      hardReset(); S.hadGetaway = false; S.seenCars = new WeakSet();
      // the escape run starts with them already behind you (openingTick places them once the roads exist)
      if (HX.G.step === 'run' && HX.G.host) {
        const r = CFG ? CFG.openingUnits : [1, 3];
        S.openWant = r[0] + Math.floor(Math.random() * (r[1] - r[0] + 1)); S.openT = 0; S.openTries = 0;
        if (PUR) PUR.resetTelemetry();
      }
    });
    HX.on('menu', () => { hardReset(); S.hadGetaway = false; S.seenCars = new WeakSet(); });
  },
  ready(){},
  frame(hx, dt){
    const G = HX.G;
    if (G.phase === 'menu') { if (S.heli) removeHeli(); return; }
    try {
      heliVisual(dt);
      stripsSync();
      spikeCheck();
      poppedTick(dt);
    } catch (e) { if (++errs < 40) console.error('HeistPolice.frame', e); }
  },
  hud, minimap, netWrite, netRead,
  // for tests and the console
  get state(){ return S; }, get stats(){ return S.stats; }, get log(){ return S.log; },
  debug: {
    crime: (k, amt, min, cap) => crime(k || 'debug', S.focus || HX.G.players[0].pos, amt || 0, min || 1, cap || 5, 'seen'),
    setStars(n){ const G = HX.G; S.heat = HEAT[n]; G.stars = n; if (n) { markSeen(S.focus || G.players[0].pos); S.hotT = G.missionT + 3 + 1.5 * n; } else clearWanted('debug'); },
    block: (strip) => placeBlock(!!strip), heli: () => spawnHeli(), clear: () => clearWanted('debug'), unit: (m) => spawnUnit(m || 'chase'),
    // a unit of this kind where the spawner's own rules allow (out of sight, at a distance): o.ahead true (ahead
    // of where they're going), false (behind), or unset; o.dmin/dmax (m); o.mode ('chase'). js/wanted.js's encounters
    place(kind, o){
      o = o || {}; if (!S.focus || !S.fvel) return null;
      const sp = hyp(S.fvel.x, S.fvel.z), dir = sp > 2 ? (o.ahead === true ? { x: S.fvel.x / sp, z: S.fvel.z / sp } : o.ahead === false ? { x: -S.fvel.x / sp, z: -S.fvel.z / sp } : null) : null;
      const n = spawnPoint(S.focus, o.dmin || 95, o.dmax || 230, dir); if (!n) return null;
      return placeAt(n, kind, o.mode || 'chase', kind === 'police:tank');
    }
  }
};
window.HeistPolice = HeistPolice;
})();
