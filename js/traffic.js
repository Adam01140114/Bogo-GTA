/* Squirrel Heist: the drivers (js/traffic.js) - window.HeistTraffic = { init, ready, frame }
 *
 * Every traffic car has a driver with a personality who looks round and decides, instead of a car crawling along
 * its lane and stopping for whatever is in front of it. js/vehicles.js still owns the physics, the road graph's
 * lanes, spawning and parking; it hands each traffic car to HX.TRAFFIC.drive(c, dt) every tick.
 *
 * Each driver, a few times a second, looks along the path it's about to take (its lane, through the next crossing
 * and out the other side) and sees: the car or person in its way (and how long that's been standing still), cars
 * coming the other way, cars crossing ahead (where they'll be, not just where they are), police with sirens behind
 * or ahead, someone driving at it the wrong way or coming up fast, and anything solid in the road.
 * Then it picks what to do:
 *   drive / follow     keep a time gap to the car in front that suits its temper, slow for turns
 *   stop line          red lights in town; at the country crossings the minor road stops (a stop sign) and gives
 *                      way to the main road; equal roads go first come, first served (the right goes first on a tie)
 *   don't block it     never into a crossing it can't get out of (its way out is jammed)
 *   blocked            what's in front has stopped: is it queueing (a red light, a crossing, a queue that moves) or
 *                      stuck (parked in the lane, a wreck, an abandoned car, you)? Waiting while it's queueing;
 *                      when stuck, after its patience runs out: honk, then
 *   overtake           when the other lane is clear far enough for the pass (cars coming, their speed, how long the
 *                      pass takes), indicate, go round, back in when clear; abandon it if someone appears
 *   reverse            too close to swing out: back up a little first
 *   turn round         the road's blocked both ways for too long: a three-point turn, and away another way
 *   pull over          a siren behind: slow and move to the kerb until it's gone by; stay out of crossings it's using
 *   evade              someone coming straight at it on its side of the road: brake hard, swerve for the kerb, honk
 *   make room          someone coming up fast behind: keep right
 * Deadlocks: once a second the drivers that have stood still a while are checked for who is waiting on whom. A
 * ring (A waits for B waits for ... A) is broken by one of them backing up and letting the others go; a queue
 * held up by a crossing that's jammed takes another way out. Last resort: a car stuck over a minute, well out of
 * sight of every camera, is quietly taken away (never one you can see).
 * Personalities: calm, impatient, timid (learner), confident, and commercial (vans, trucks, buses: slow off the
 * line, wide berth, patient).  Optional: without this file traffic drives the old way (vehicles.js cruise()).
 */
(function () {
'use strict';
let HX = null, V = null;
const TR = { errs: 0, pass: 0, stats: { overtakes: 0, aborts: 0, uturns: 0, reverses: 0, deadlocks: 0, pullovers: 0, evades: 0, recycled: 0, honks: 0, stopSigns: 0, boxWaits: 0, rerouted: 0 }, log: [] };
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const rnd = (a, b) => a + Math.random() * (b - a);
const pickA = (a) => a[Math.floor(Math.random() * a.length)];
const approach = (v, t, d) => v < t ? Math.min(t, v + d) : Math.max(t, v - d);
const human = (c) => c.seats && c.seats.some((i) => i !== null && i !== undefined && HX.G.players[i] && !HX.G.players[i].bot);

// ---------------------------------------------------------------- tempers
const PERS = {
  calm:       { speed: 0.96, headway: 1.5, gap: 3.0, accel: 0.8,  patience: 6,   honk: 0.25, overtake: 0.7, hesitate: 0.4, look: 1.0 },
  impatient:  { speed: 1.1,  headway: 0.9, gap: 2.2, accel: 1.0,  patience: 2.5, honk: 1.0,  overtake: 1.0, hesitate: 0,   look: 0.8 },
  timid:      { speed: 0.84, headway: 2.1, gap: 3.6, accel: 0.55, patience: 9,   honk: 0.1,  overtake: 0.45, hesitate: 1.3, look: 1.3 },
  confident:  { speed: 1.03, headway: 1.1, gap: 2.5, accel: 0.95, patience: 3.5, honk: 0.4,  overtake: 0.95, hesitate: 0,  look: 1.0 },
  commercial: { speed: 0.86, headway: 1.9, gap: 3.6, accel: 0.55, patience: 7,   honk: 0.5,  overtake: 0.55, hesitate: 0.5, look: 1.2 }
};
function temperFor(c){
  const S = V.phys(c).S;
  if (S.m > 3500) return 'commercial';
  const r = Math.random();
  if (S.bike) return r < 0.5 ? 'confident' : 'impatient';
  return r < 0.34 ? 'calm' : r < 0.58 ? 'confident' : r < 0.8 ? 'impatient' : 'timid';
}
function driver(c){
  const name = PERS[c.__temper] ? c.__temper : temperFor(c);        // (tests can choose one)
  return { name, p: PERS[name], st: 'drive', stT: 0, pt: Math.random() * 0.2, off: 0, offT: 0, still: 0, waits: null, blockId: null, blockT: 0,
    honkT: rnd(1, 3), passT: 0, passOf: null, revT: 0, uturnT: 0, stopDone: null, yieldT: 0, goT: 0, evadeT: 0, sirenT: 0, makeRoom: 0,
    boxT: 0, seen: null, lastX: c.pos.x, lastZ: c.pos.z, jumpT: 0 };
}

// ---------------------------------------------------------------- the road under it
function geo(c, ai){
  const R = HX.roads, prev = ai.prev, next = ai.next;
  const e = R.edgeOf(prev, next), len = Math.hypot(next.x - prev.x, next.z - prev.z) || 1;
  const ux = (next.x - prev.x) / len, uz = (next.z - prev.z) / len, lane = e ? e.lane || 3.5 : 3.5, half = e ? e.half || 7 : 7;
  const ox = c.pos.x - prev.x, oz = c.pos.z - prev.z, along = ox * ux + oz * uz, lat = -ox * uz + oz * ux;   // lat: + is the right
  if (!ai.after || ai.afterOf !== next) {
    const opts = next.links.map((l) => l.n).filter((n) => n !== prev);
    ai.after = opts.length ? pickA(opts) : prev; ai.afterOf = next;
  }
  const after = ai.after, len2 = Math.hypot(after.x - next.x, after.z - next.z) || 1, vx2 = (after.x - next.x) / len2, vz2 = (after.z - next.z) / len2;
  const e2 = R.edgeOf(next, after), lane2 = e2 ? e2.lane || 3.5 : 3.5;
  const turn = wrap(Math.atan2(vx2, vz2) - Math.atan2(ux, uz));
  const jn = next.links.length >= 3, jR = jn ? Math.max(...next.links.map((l) => l.e.half || 7)) + 1.5 : 0;
  const cross = ux * vz2 - uz * vx2;            // > 0: turning right, < 0: turning left
  return { e, len, ux, uz, lane, half, along, lat, after, len2, vx2, vz2, e2, lane2, turn, cross, jn, jR, rank: e && e.rank !== undefined ? e.rank : 1, dn: len - along,
    px: prev.x, pz: prev.z, nx: next.x, nz: next.z };
}

// ---------------------------------------------------------------- looking round
// where o is relative to my path: s along it (from my nose's centre), lat across it (from the centre line, + right)
function onPath(c, g, x, z){
  // the stretch of my road up to the crossing
  const px = x - g.px, pz = z - g.pz, a = px * g.ux + pz * g.uz, lat = -px * g.uz + pz * g.ux;
  if (a <= g.len + 1) return { s: a - g.along, lat, seg: 0 };
  // beyond it: along the road I'll take out of it
  const qx = x - g.nx, qz = z - g.nz, s2 = qx * g.vx2 + qz * g.vz2, lat2 = -qx * g.vz2 + qz * g.vx2;
  if (s2 >= -2) return { s: g.dn + s2, lat: lat2, seg: 1 };
  return { s: a - g.along, lat, seg: 0 };
}
function hwOf(o){ return o.ph && o.ph.S ? o.ph.S.hw : o.pos && o.v ? 1.0 : 0.4; }
function hlOf(o){ return o.ph && o.ph.S ? o.ph.S.hl : o.pos && o.v ? 2.2 : 0.4; }
function velOf(o){
  // how it's actually moving (measured from where it's been: a car shoving against a wall has physics speed but goes nowhere)
  if (o._tvx !== undefined) return { x: o._tvx, z: o._tvz };
  if (o.ph && o.ph.vx !== undefined) return { x: o.ph.vx, z: o.ph.vz };
  if (o.vel) return { x: o.vel.x, z: o.vel.z };
  const s = o.speed || 0; return { x: -Math.sin(o.h || 0) * s, z: -Math.cos(o.h || 0) * s };
}
function perceive(c, D, g){
  const me = V.phys(c).S, spd = Math.abs(c.speed), look = (18 + spd * 3.2) * D.p.look;
  const myLat = g.lane + D.off, fx = g.ux, fz = g.uz;
  const out = { lead: null, leadGap: Infinity, leadV: 0, oncoming: [], leftBlock: Infinity, behindLeft: false, siren: null, sirenAhead: null,
    wrongWay: null, fastBehind: null, box: null, cross: null, exitJam: false, peds: null };
  const consider = (o, kind) => {
    const q = o.pos; if (!q) return;
    const dx = q.x - c.pos.x, dz = q.z - c.pos.z; if (dx * dx + dz * dz > (look + 40) * (look + 40)) return;
    const P = onPath(c, g, q.x, q.z), hw = kind === 'car' ? hwOf(o) : 0.45, hl = kind === 'car' ? hlOf(o) : 0.45;
    const v = kind === 'car' ? velOf(o) : (o.vel ? { x: o.vel.x, z: o.vel.z } : { x: 0, z: 0 });
    // its velocity along / across my road
    const dirx = P.seg ? g.vx2 : g.ux, dirz = P.seg ? g.vz2 : g.uz;
    const va = v.x * dirx + v.z * dirz, vc = -v.x * dirz + v.z * dirx, vmag = Math.hypot(v.x, v.z);
    // where it'll be when I get there (anticipation): how far across my lane it will have moved
    const tau = clamp(P.s / Math.max(spd, 4), 0, 2.2), latP = P.lat + vc * tau;
    const lineLat = P.seg ? g.lane2 : myLat, halfW = me.hw + hw + 0.12;
    const inLine = Math.abs(P.lat - lineLat) < halfW, willBe = Math.abs(latP - lineLat) < halfW && Math.abs(P.lat - lineLat) < halfW + 6;
    if (kind === 'car' && o.siren && !o.wreck && o.ai && Math.hypot(dx, dz) < 85) {
      if (P.s < 0 && va > 2) out.siren = o; else if (P.s > 0 && P.s < 70) out.sirenAhead = o;
    }
    if (P.s > -hl - me.hl && P.s < look) {
      if (inLine || willBe) {
        const gap = P.s - me.hl - hl;
        if (gap < out.leadGap) { out.leadGap = gap; out.lead = o; out.leadV = Math.max(0, va); out.leadKind = kind; out.leadCross = !inLine; }
      }
      // standing at the kerb side of my lane, poking into it: I can squeeze past it (a nudge, not a stop)
      if (kind === 'car' && !P.seg && P.s > 0 && P.s < 35 && vmag < 0.5 && P.lat > g.lane + 0.3 && P.lat - hw < g.lane + me.hw + 0.25 && (!out.squeeze || P.s < out.squeeze.s))
        out.squeeze = { o, s: P.s, lat: P.lat, hw, hl };
      // the other lane (for passing): what's in it, coming or standing
      if (!P.seg && P.lat < 0.3 && P.lat > -g.lane * 2 - 1.5) {
        if (va < -1) out.oncoming.push({ s: P.s, v: -va, o });
        else if (Math.abs(va) < 1 && P.s > 0) out.leftBlock = Math.min(out.leftBlock, P.s - hl);
      }
    }
    if (kind === 'car') {
      // someone already passing me on the left
      if (P.s > -16 && P.s < 6 && P.lat < 0.3 && P.lat > -g.lane * 2 - 1.5 && va > spd + 1) out.behindLeft = true;
      // straight at me on my side of the road, the wrong way
      const faces = Math.cos(wrap((o.h || 0) - Math.atan2(-dirx, -dirz)));
      if (P.s > 0 && P.s < 55 && !P.seg && Math.abs(P.lat - myLat) < halfW + 1.2 && Math.abs(P.lat - g.lat) < halfW + 1.2 && va < -4 && faces < -0.5) { if (!out.wrongWay || P.s < out.wrongWay.s) out.wrongWay = { o, s: P.s, v: -va }; }
      // coming up fast behind in my lane
      if (P.s < 0 && P.s > -40 && Math.abs(P.lat - myLat) < halfW && va > spd + 7 && human(o)) out.fastBehind = o;
    }
  };
  for (const o of HX.cars) { if (o !== c && !o.air) consider(o, 'car'); }
  for (const n of HX.npcs) { if (!n.dead && !n.down && !n.inCar) consider(n, 'ped'); }
  for (const p of HX.G.players) { if (!p.car && !p.down) consider(p, 'ped'); }
  // the crossing ahead
  if (g.jn && g.dn < 50) {
    const node = c.ai.next, jR = g.jR;
    let inBox = null; const rivals = []; const myEta = (g.dn - jR) / Math.max(spd, 3);
    for (const o of HX.cars) {
      if (o === c || o.air || o.wreck && Math.hypot(o.pos.x - node.x, o.pos.z - node.z) > jR) continue;
      const d = Math.hypot(o.pos.x - node.x, o.pos.z - node.z);
      if (d < jR) {
        // in the crossing: in my way unless it's ahead of me going my way out (that's just my leader)
        const v = velOf(o), sp = Math.hypot(v.x, v.z);
        const goingMyWay = sp > 1 && (v.x * g.vx2 + v.z * g.vz2) / sp > 0.7;
        if (!goingMyWay) inBox = o;
        continue;
      }
      if (d > jR + 150) continue;
      // coming at the crossing from another road
      const v = velOf(o), sp = Math.hypot(v.x, v.z); if (sp < 1) continue;
      const toN = ((node.x - o.pos.x) * v.x + (node.z - o.pos.z) * v.z) / sp; if (toN < d * 0.7) continue;     // not heading for it
      const fromMyRoad = Math.abs((o.pos.x - c.pos.x) * -g.uz + (o.pos.z - c.pos.z) * g.ux) < g.lane * 2 + 2 && ((o.pos.x - c.pos.x) * g.ux + (o.pos.z - c.pos.z) * g.uz) < g.dn + 2;
      if (fromMyRoad) continue;
      // straight at it from the other side: only in my way if I'm turning left across it
      if ((v.x * g.ux + v.z * g.uz) / sp < -0.7 && g.cross > -0.3) continue;
      const eta = (d - jR) / sp;
      if (eta < 8) rivals.push({ o, eta, opp: (v.x * g.ux + v.z * g.uz) / sp < -0.7, rank: o.ai && o.ai.prev && o.ai.next ? (HX.roads.edgeOf(o.ai.prev, o.ai.next) || {}).rank : 1, right: ((o.pos.x - node.x) * -g.uz + (o.pos.z - node.z) * g.ux) > 0 });
    }
    rivals.sort((a, b) => a.eta - b.eta);
    out.box = inBox; out.cross = rivals; out.myEta = myEta;
    // the way out: jammed just past the crossing?
    for (const o of HX.cars) {
      if (o === c || o.air) continue;
      const qx = o.pos.x - node.x, qz = o.pos.z - node.z, s2 = qx * g.vx2 + qz * g.vz2, l2 = -qx * g.vz2 + qz * g.vx2;
      if (s2 > jR - 2 && s2 < jR + me.hl * 2 + 5 && Math.abs(l2 - g.lane2) < g.lane2 + 0.5 && Math.abs(o.speed || 0) < 1.5) { out.exitJam = true; break; }
    }
  }
  // anything solid in the road (barriers, a roadblock's props): sample my line ahead
  if (HX.boxesNear) {
    for (let s = 5; s < Math.min(look, g.dn + 15); s += 4) {
      const x = c.pos.x + g.ux * s - g.uz * (myLat - g.lat), z = c.pos.z + g.uz * s + g.ux * (myLat - g.lat);
      let hit = false;
      for (const b of HX.boxesNear(x, z, 1.5)) if (!b.off && !b.ghost && (b.y1 === undefined || b.y1 > 0.3) && (b.x1 - b.x0) < 14 && (b.z1 - b.z0) < 14 && x > b.x0 - me.hw && x < b.x1 + me.hw && z > b.z0 - me.hw && z < b.z1 + me.hw) { hit = true; break; }
      if (hit) { const gap = s - me.hl - 0.5; if (gap < out.leadGap) { out.leadGap = gap; out.lead = { id: 'box', pos: { x, z }, speed: 0 }; out.leadV = 0; out.leadKind = 'box'; } break; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- is what's in front stuck, or just queueing?
function stillFor(o){ return o && o.ai && o.ai.drv ? o.ai.drv.still : o && o._trStill || 0; }
function queueing(o, depth){
  // a traffic car waiting at a light, a crossing or behind a queue that's waiting for those: that's congestion
  if (!o || !o.ai || !o.ai.drv || depth > 10) return false;
  const D = o.ai.drv;
  if (D.st === 'stopline' || D.st === 'yield' || D.st === 'box' || D.st === 'pullover') return true;
  if (D.st === 'overtake' || D.st === 'uturn' || D.revT > 0) return true;
  // waiting its own turn to get round something: wait behind it (for a while)
  if (D.st === 'blocked' && D.blockT < D.p.patience * 2 + 8) return true;
  if (D.st === 'follow' || D.st === 'blocked') { const l = D.leadRef; return l ? queueing(l, depth + 1) : false; }
  return false;
}

// ---------------------------------------------------------------- deciding
function decide(c, D, g, see, dt){
  const ai = c.ai, P = D.p, spd = Math.abs(c.speed);
  const base = (g.e ? g.e.speed || 11 : 11) * P.speed * (ai.pers || 1) * (ai.flee > 0 ? 1.35 : 1);
  // the turn coming up
  const at = Math.abs(g.turn), dNode = Math.max(0, g.dn - g.lane);
  // (a right-angle turn round a corner is taken at about 5 m/s; sharper ones slower)
  const vTurn = at < 0.3 ? base : at > 2.5 ? 3.5 : clamp(13 - at * 5.2, 5, base);
  let v = Math.min(base, Math.sqrt(vTurn * vTurn + 2 * 4 * dNode)), off = 0;
  D.leadRef = see.lead && see.lead.ai ? see.lead : null;
  D.waits = null;
  let st = 'drive';

  // a siren behind: slow and pull over to the kerb until it's by; one ahead: don't follow it into the crossing
  if (see.siren) { D.sirenT = 2.5; }
  if (D.sirenT > 0) {
    D.sirenT -= dt;
    off = clamp(g.half - g.lane - V.phys(c).S.hw - 0.3, 0.6, 2.8); v = Math.min(v, see.siren && Math.hypot(see.siren.pos.x - c.pos.x, see.siren.pos.z - c.pos.z) < 22 ? 0 : 3);
    st = 'pullover'; if (D.st !== 'pullover') TR.stats.pullovers++;
  }
  // someone coming straight at me on my side: brake, swerve for the kerb, honk
  if (D.ignore && (HX.time > D.ignore.until || !see.wrongWay || see.wrongWay.o !== D.ignore.o)) { if (HX.time > D.ignore.until) D.ignore = null; }
  if (see.wrongWay && D.st !== 'overtake' && !(D.ignore && D.ignore.o === see.wrongWay.o) && see.wrongWay.s < 12 + see.wrongWay.v * 1.6) { if (D.st !== 'evade') { const w = see.wrongWay, wv = velOf(w.o); note('#' + c.id + ' evades #' + w.o.id + ' (' + (human(w.o) ? 'player, ' : '') + 'at ' + Math.round(w.s) + ' m, closing ' + Math.round(w.v) + ' m/s, its speed ' + Math.round(Math.hypot(wv.x, wv.z)) + ', heading ' + Math.round((w.o.h || 0) * 100) / 100 + ' vs ' + Math.round(Math.atan2(-g.ux, -g.uz) * 100) / 100 + ')'); } D.evadeOf = see.wrongWay.o; D.evadeT = 1.4; if (D.honkT <= 0) honk(c, D, 1); }
  if (D.evadeT > 0) { D.evadeT -= dt; D.evadeFor = (D.evadeFor || 0) + dt; if (D.evadeFor > 4 && spd < 0.5) { D.evadeT = 0; D.evadeFor = 0; if (D.evadeOf) D.ignore = { o: D.evadeOf, until: HX.time + 15 }; } off = Math.max(off, clamp(g.half - g.lane - V.phys(c).S.hw, 0.8, 3)); v = Math.min(v, 1); st = 'evade'; if (D.st !== 'evade') TR.stats.evades++; }
  else D.evadeFor = 0;
  // someone fast behind me: keep right
  if (see.fastBehind && st === 'drive') off = Math.max(off, 1.0);

  // squeezing past something at the kerb: hold the nudge until it's behind us; wait if the other lane's busy
  if (see.squeeze && st !== 'evade') {
    const q = see.squeeze, need = (q.lat - q.hw - V.phys(c).S.hw - 0.25) - g.lane;
    if (need > -g.lane * 0.95 && (!D.sq || D.sq.o !== q.o)) D.sq = { o: q.o, off: Math.min(0, need), hl: q.hl };
  }
  if (D.sq) {
    const o = D.sq.o, rel = o.pos ? (o.pos.x - c.pos.x) * g.ux + (o.pos.z - c.pos.z) * g.uz : -99;
    if (rel < -(V.phys(c).S.hl + D.sq.hl + 1) || !o.pos || HX.cars.indexOf(o) < 0) D.sq = null;
    else {
      off = Math.min(off, D.sq.off); v = Math.min(v, 7);
      // pulling out into the other lane: only with nobody close coming
      if (D.sq.off < -0.3 * g.lane && see.oncoming.some((k) => k.s > -4 && k.s < 30 + k.v * 2.5)) { v = Math.min(v, Math.max(0, (rel - V.phys(c).S.hl - D.sq.hl - 3) * 0.6)); off = Math.max(off, -0.2); }
      if (see.lead === o) { see.lead = null; see.leadGap = Infinity; }
    }
  }
  // the car (or person, or barrier) in front: a time gap that suits the temper
  if (see.lead) {
    const gap = Math.max(0, see.leadGap), vl = see.leadV;
    const standing = see.leadV < 0.5 && !(see.lead.ai && see.lead.ai.drv && queueing(see.lead, 0)) && see.leadKind !== 'ped';
    const want = (standing ? Math.max(P.gap, 5.5) : P.gap) + spd * P.headway;
    let vf = vl + (gap - want) * 0.9;
    if (gap < (standing ? Math.max(P.gap, 5) : P.gap)) vf = Math.min(vf, 0);
    if (see.leadKind === 'ped') { vf = Math.min(vf, gap < 6 ? 0 : (gap - 6) * 0.8); if (gap < 14 && D.honkT <= 0 && spd > 2 && Math.random() < 0.3 * P.honk) honk(c, D, 0.5); }
    if (vf < v) { v = Math.max(0, vf); st = st === 'drive' ? 'follow' : st; }
    D.waits = see.lead;
  }

  // the crossing: lights in town; at the others the minor road stops, then gives way; never into a jammed one
  if (g.jn && st !== 'evade' && g.dn < 45 && g.dn > g.jR - 1.5) {
    const stopAt = g.jR + 0.5, dStop = g.dn - stopAt;
    let hold = false, why = null;
    if (HX.signal && ai.next.i !== undefined) {
      if (ai.flee <= 0 && dStop < 9 && dStop > -1 && !HX.signal(ai.next.i, ai.next.j, Math.abs(g.ux) > Math.abs(g.uz) ? 'x' : 'z')) { hold = true; why = 'light'; }
    } else {
      // a minor road onto a bigger one: stop at the line first (a stop sign)
      const minRank = Math.min(...ai.next.links.map((l) => l.e.rank !== undefined ? l.e.rank : 1));
      if (g.rank > minRank && D.stopDone !== ai.next) { if (dStop < 1.5 && spd < 0.6) { D.stopT = (D.stopT || 0) + dt; if (D.stopT > 0.7 + P.hesitate) { D.stopDone = ai.next; D.stopT = 0; TR.stats.stopSigns++; } } hold = true; why = 'stop'; }
      // give way: to whoever's in the crossing, to the main road, first come first served, the right on a tie
      if (!hold && see.box && D.goT <= 0) { hold = true; why = 'box'; D.waits = see.box; }
      if (!hold && see.cross && see.cross.length && D.goT <= 0) {
        const myE = see.myEta + P.hesitate * 0.5, gapNeed = (spd < 2 ? 5.5 : 4.5) + P.hesitate;
        for (const r of see.cross) {
          const theirRank = r.rank !== undefined ? r.rank : 1;
          if (r.opp && g.cross < -0.3) { if (r.eta < gapNeed) { hold = true; why = 'yield'; D.waits = r.o; break; } continue; }   // turning left: oncoming first
          const giveWay = theirRank < g.rank ? r.eta < gapNeed : theirRank > g.rank ? false : (r.eta < myE - 0.3 || (Math.abs(r.eta - myE) <= 0.3 && (r.right || (r.o.id < c.id))));
          if (giveWay && r.eta < 7) { hold = true; why = 'yield'; D.waits = r.o; break; }
        }
      }
    }
    // the way out is jammed: wait at the line rather than block the crossing
    if (!hold && see.exitJam && g.dn > g.jR - 1) { hold = true; why = 'boxjam'; }
    // a siren using the crossing
    if (!hold && see.sirenAhead) { const s = see.sirenAhead; if (Math.hypot(s.pos.x - ai.next.x, s.pos.z - ai.next.z) < 45) { hold = true; why = 'siren'; } }
    if (hold) {
      const vs = dStop <= 0.5 ? 0 : Math.sqrt(2 * 3.5 * P.look * Math.max(0, dStop - 0.5)) * 0.9;
      if (vs < v) { v = vs; st = why === 'light' || why === 'stop' ? 'stopline' : why === 'boxjam' ? 'box' : 'yield'; if (st === 'box' && D.st !== 'box') TR.stats.boxWaits++; }
      if (why === 'yield' || why === 'box') { D.yieldT += dt; if (D.yieldT > 5 + P.patience * 0.5 && stillFor(D.waits) > 3) { D.goT = 3; D.yieldT = 0; } }   // a give-way stand-off: go
    } else D.yieldT = Math.max(0, D.yieldT - dt);
  }
  if (D.goT > 0) D.goT -= dt;

  // blocked: what's in front has stopped. Queueing (a light, a crossing, a queue that'll move): wait. Stuck: pass.
  const lead = see.lead;
  if (lead && see.lead && see.leadGap < 12 && (see.leadV < 0.6) && st !== 'evade' && st !== 'stopline' && st !== 'yield' && st !== 'box') {
    const leadStill = lead.id === 'box' ? 99 : see.leadKind === 'ped' ? stillFor(lead) : stillFor(lead);
    const isQueue = lead.ai && lead.ai.drv ? queueing(lead, 0) : false;
    if (isQueue) D.blockT = Math.max(0, D.blockT - dt * 0.5); else if (spd < 0.8) D.blockT += dt; else D.blockT = Math.max(0, D.blockT - dt * 2);
    st = st === 'pullover' ? st : 'blocked';
    let tried = false;
    if (!isQueue && D.blockT > P.patience && leadStill > 2) {
      if (D.honkT <= 0 && Math.random() < 0.6 * P.honk + 0.1) honk(c, D, D.blockT > P.patience * 2 ? 1 : 0.6);
      // room to swing out? if not, back up a little first
      if (see.leadGap < 2.5 && D.revT <= 0 && D.st !== 'overtake' && D.revOf !== lead && roomBehind(c) > 6) { D.revT = 1.2; D.revOf = lead; TR.stats.reverses++; }
      else if (Math.random() < P.overtake + 0.3 || D.blockT > P.patience * 2) { tried = true; if (!startPass(c, D, g, see)) D.noPassT = (D.noPassT || 0) + dt; else D.noPassT = 0; }
    }
    if (!tried) D.noPassT = Math.max(0, (D.noPassT || 0) - dt * 0.25);
    // stuck for good (the way round has been shut a long while): turn round and go another way
    if (D.noPassT > 22 + P.patience && D.st !== 'overtake' && D.uturnT <= 0) { D.noPassT = 0; startUturn(c, D, g); }
  } else if (!lead || see.leadGap > 14) D.blockT = Math.max(0, D.blockT - dt);

  // a slow car in front I could pass (impatient and confident drivers)
  if (lead && see.leadV > 0.6 && see.leadV < v * 0.55 && see.leadGap < 20 && P.overtake > 0.8 && (lead.ai ? !queueing(lead, 0) : true)) {
    D.slowT = (D.slowT || 0) + dt; if (D.slowT > P.patience * 1.5) { startPass(c, D, g, see); D.slowT = 0; }
  } else D.slowT = 0;

  return { v, off, st };
}
// how far back the car can go before something's behind it
function roomBehind(o){ const fx = -Math.sin(o.h), fz = -Math.cos(o.h); let best = 12; for (const q of HX.cars) { if (q === o) continue; const rx = q.pos.x - o.pos.x, rz = q.pos.z - o.pos.z, ah = rx * fx + rz * fz, sd = Math.abs(rx * fz - rz * fx); if (ah < 0 && sd < 2.4) best = Math.min(best, -ah - hlOf(q) - hlOf(o)); } return best; }
// the length of what I'd be passing: the car in front and whatever it's queued behind (up to 60 m)
function chainLen(o){
  if (!o) return 3; if (o.id === 'box') return 3;
  let len = hlOf(o) * 2, k = o, n = 0;
  while (k && k.ai && k.ai.drv && k.ai.drv.seen && k.ai.drv.seen.lead && k.ai.drv.seen.leadGap < 8 && n < 6 && len < 60) { const l = k.ai.drv.seen.lead; len += Math.max(0, k.ai.drv.seen.leadGap) + (l.id === 'box' ? 3 : hlOf(l) * 2); k = l; n++; }
  return len;
}
function honk(c, D, vol){ if (D.honkT > 0) return; D.honkT = rnd(2.2, 4.5) / Math.max(0.3, D.p.honk); TR.stats.honks++; try { V.honk(c, vol); } catch (e) {} }
// can I pass? the other lane clear far enough for the whole pass, at the speeds coming
function passClear(c, D, g, see, extra){
  if (g.dn < 22 && g.jn) return false;                            // not through a crossing
  if (see.behindLeft) return false;
  const vPass = Math.min((g.e ? g.e.speed || 11 : 11), 10), rel = Math.max(2, vPass - (see.leadV || 0));
  const lenNeed = Math.max(0, see.leadGap) + chainLen(see.lead) + 10 + (extra || 0);
  const tPass = lenNeed / rel + 1.6;
  if (see.leftBlock < lenNeed) return false;
  for (const k of see.oncoming) if (k.s - k.v * tPass < vPass * tPass + 18 && k.s > -6) return false;
  return lenNeed < g.dn + (g.jn ? -g.jR - 4 : 30);
}
function startPass(c, D, g, see){
  if (D.st === 'overtake') return true;
  if (!passClear(c, D, g, see, 0)) return false;
  D.st = 'overtake'; D.stT = 0; D.passOf = see.lead; D.passT = 0.01; c.blink = -1; TR.stats.overtakes++;
  return true;
}
function startUturn(c, D, g){
  if (g.half < 4.2) return;
  note('#' + c.id + ' turns round (' + D.name + ', blocked ' + Math.round(D.blockT) + ' s)');
  D.st = 'uturn'; D.stT = 0; D.uturnT = 14; c.blink = -1; TR.stats.uturns++;
}

// ---------------------------------------------------------------- one car, one tick
function drive(c, dt){
  const ai = c.ai;
  if (c.wreck) { V.drive(c, 0, 0, true, dt); return; }
  if (ai.driverDead) { V.drive(c, 0, 0, false, dt); return; }
  const D = ai.drv || (ai.drv = driver(c));
  D.honkT -= dt;
  // stood still (anyone can ask: how long has that car been there?)
  D.still = Math.abs(c.speed) < 0.4 ? D.still + dt : 0;
  if (ai.stunT > 0) {
    // knocked: stop, collect yourself, give them a piece of your horn, then find the road again
    ai.stunT -= dt;
    V.drive(c, Math.abs(c.speed) > 1 ? -0.6 : 0, 0, Math.abs(c.speed) < 2, dt);
    if (ai.stunT <= 0) { note('#' + c.id + ' knocked, carries on (' + D.st + ')'); if (ai.honkDue) honk(c, D, 0.8); ai.honkDue = false; if (Math.random() < 0.25 && c.hp < c.maxHp * 0.7) ai.flee = rnd(8, 15); const wasX = ai.next && ai.prev ? ai.next.x - ai.prev.x : 0, wasZ = ai.next && ai.prev ? ai.next.z - ai.prev.z : 0; relane(c, wasX || wasZ ? { x: wasX, z: wasZ } : null); D.st = 'drive'; if (ai.prev && ai.next) { const g0 = geo(c, ai); D.off = clamp(g0.lat - g0.lane, -2 * g0.lane, g0.half); } else D.off = 0; }
    return;
  }
  if (!ai.prev || !ai.next || !ai.prev.links) { relane(c); if (!ai.prev || !ai.next) { V.drive(c, 0, 0, true, dt); return; } }
  let g = geo(c, ai);
  if ((Math.abs(g.lat - g.lane) > 16 || g.along < -25 || g.along > g.len + 25) && D.st !== 'uturn' && HX.time - (D.relaneAt || -9) > 1) {
    D.relaneAt = HX.time; note('#' + c.id + ' off its road (lat ' + Math.round(g.lat) + ', along ' + Math.round(g.along) + '): back to the nearest');
    relane(c); if (!ai.prev || !ai.next) { V.drive(c, 0, 0, true, dt); return; } g = geo(c, ai); D.off = 0; D.st = 'drive';
  }
  // on to the next road once through the crossing
  if (g.along > g.len - 1 || (g.along > g.len - g.lane * 1.6 && ((c.pos.x - ai.next.x) * g.vx2 + (c.pos.z - ai.next.z) * g.vz2) > -g.lane * 0.5)) {
    ai.prev = ai.next; ai.next = g.after; ai.after = null; D.stopDone = null; D.goT = 0;
    if (!ai.prev.links || !ai.next.links) { relane(c); return; }
    g = geo(c, ai);
    if (D.st === 'overtake') { D.st = 'drive'; c.blink = 0; }
    D.off = clamp(g.lat - g.lane, -2 * g.lane, Math.max(0, g.half - g.lane));
  }
  if (ai.flee > 0) ai.flee -= dt;
  D.stT += dt;

  // ---- manoeuvres that take over
  if (D.revT > 0) {
    // backing up to get room to pass (stops if something's behind)
    D.revT -= dt;
    let clearBehind = true; const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
    for (const o of HX.cars) { if (o === c) continue; const rx = o.pos.x - c.pos.x, rz = o.pos.z - c.pos.z, ah = rx * fx + rz * fz, sd = Math.abs(rx * fz - rz * fx); if (ah < 0 && ah > -8 && sd < 2.4) { clearBehind = false; break; } }
    V.drive(c, clearBehind ? -0.55 : 0, 0, !clearBehind, dt);
    if (!clearBehind) D.revT = 0;
    // backing out of a pass: far enough once what we were passing is ahead of us again
    if (D.revBack && D.revBack.pos && ((D.revBack.pos.x - c.pos.x) * -fx + (D.revBack.pos.z - c.pos.z) * -fz) < 0 && ((D.revBack.pos.x - c.pos.x) * fx + (D.revBack.pos.z - c.pos.z) * fz) > V.phys(c).S.hl + hlOf(D.revBack) + 2) { D.revT = 0; D.revBack = null; }
    if (D.revT <= 0) D.revBack = null;
    return;
  }
  if (D.st === 'uturn') {
    D.uturnT -= dt;
    // a three-point turn onto the other side, then away the way we came
    const back = Math.max(0, g.along - 7), tx = ai.prev.x + g.ux * back + g.uz * g.lane, tz = ai.prev.z + g.uz * back - g.ux * g.lane;
    const s = V.steer(c, tx, tz, 4, dt, { vCap: 4 });
    V.drive(c, s.thr, s.steer, false, dt);
    const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
    if (fx * g.ux + fz * g.uz < -0.75) { const p = ai.prev; ai.prev = ai.next; ai.next = p; ai.after = null; D.st = 'drive'; D.off = 0; D.blockT = 0; c.blink = 0; TR.stats.rerouted++; }
    else if (D.uturnT <= 0) { D.st = 'drive'; c.blink = 0; D.blockT = 0; }
    return;
  }

  // ---- look (a few times a second, staggered) and decide
  D.pt -= dt;
  if (D.pt <= 0 || !D.seen) { D.pt = 0.12 + Math.random() * 0.06; D.seen = perceive(c, D, g); }
  const see = D.seen;
  let { v, off, st } = decide(c, D, g, see, dt);

  if (D.st === 'overtake') {
    // round it in the other lane; back in once it's well behind; abandon it if someone's coming
    D.passT += dt;
    const passed = D.passOf && D.passOf.pos ? ((D.passOf.pos.x - c.pos.x) * g.ux + (D.passOf.pos.z - c.pos.z) * g.uz) < -(V.phys(c).S.hl + hlOf(D.passOf) + 4) : D.passT > 4;
    const spdNow = Math.abs(c.speed), me = V.phys(c).S;
    const coming = see.oncoming.filter((k) => k.v > 1 && k.s > -2);
    const danger = coming.some((k) => k.s - k.v * 1.8 < spdNow * 1.8 + 12);
    let finish = false;
    if (danger && !passed) {
      const ahead = D.passOf && D.passOf.pos ? ((D.passOf.pos.x - c.pos.x) * g.ux + (D.passOf.pos.z - c.pos.z) * g.uz) : 0;
      const toClear = ahead + me.hl + hlOf(D.passOf || {}) + 2, tMeet = Math.min(...coming.map((k) => k.s / (k.v + spdNow + 0.1)));
      if (toClear / Math.max(spdNow, 3) < tMeet * 0.55) finish = true;                     // clearly time: get on with it
      else if (ahead > me.hl + 2) { D.st = 'drive'; c.blink = 0; TR.stats.aborts++; note('#' + c.id + ' drops back behind'); }
      else { v = 0; off = -2 * g.lane; st = 'overtake'; }
    }
    // stuck alongside (someone stopped in front of us in their lane): back out behind it and try again later
    D.stallT = D.st === 'overtake' && !passed && spdNow < 0.3 ? (D.stallT || 0) + dt : 0;
    if (D.stallT > 3) { D.stallT = 0; D.st = 'drive'; c.blink = 0; D.revT = 2.5; D.revBack = D.passOf; TR.stats.aborts++; note('#' + c.id + ' backs out of a pass'); }
    if (D.st === 'overtake') {
      if (passed || D.passT > 14 || g.jn && g.dn < g.jR + 6) { D.st = 'drive'; c.blink = 1; D.blinkT = 1.5; D.blockT = 0; }
      else { off = -2 * g.lane; v = danger && !finish ? v : Math.min((g.e ? g.e.speed || 11 : 11), finish ? 13 : 10); st = 'overtake'; }
    }
  } else D.st = st;
  if (D.blinkT > 0) { D.blinkT -= dt; if (D.blinkT <= 0) c.blink = 0; }
  else if (D.st === 'pullover') c.blink = 1;
  else if (D.st !== 'overtake' && D.st !== 'uturn') c.blink = g.jn && g.dn < 32 && Math.abs(g.turn) > 0.5 ? (g.cross > 0 ? 1 : -1) : 0;
  if (D.uturnT > 0 && D.st !== 'uturn') D.uturnT -= dt;

  // swinging out round something close in front: crawl until we're clear of its corner
  if (D.st === 'overtake' && D.passOf && D.passOf.pos) {
    const me = V.phys(c).S, rx = D.passOf.pos.x - c.pos.x, rz = D.passOf.pos.z - c.pos.z, ra = rx * g.ux + rz * g.uz, rl = Math.abs(-rx * g.uz + rz * g.ux);
    if (ra > 0 && ra < me.hl + hlOf(D.passOf) + 4 && rl < me.hw + hwOf(D.passOf) + 0.4) v = Math.min(v, 1.8);
  }
  // ---- steer for the line (moving across smoothly) at the speed chosen
  D.off = approach(D.off, off, (D.st === 'overtake' || D.off < -g.lane ? 3.4 : 2.2) * dt);
  const lat = g.lane + D.off, spd = Math.abs(c.speed), lookA = 6 + spd * 0.55, tAlong = g.along + lookA;
  let tx, tz;
  if (tAlong < g.len - g.lane || D.st === 'overtake') { tx = ai.prev.x + g.ux * tAlong - g.uz * lat; tz = ai.prev.z + g.uz * tAlong + g.ux * lat; }
  else { const k = Math.max(0, tAlong - g.len + g.lane * 0.6); tx = ai.next.x + g.vx2 * k - g.vz2 * g.lane2; tz = ai.next.z + g.vz2 * k + g.vx2 * g.lane2; }
  const s = V.steer(c, tx, tz, v, dt, { noReverse: true, vCap: v });
  // wedged (against a kerb, a prop, a wall): wanting to go, nothing in front, not moving: back off with the wheel
  // turned the other way, then try again
  if (D.unstick > 0) { D.unstick -= dt; V.drive(c, -0.8, D.unstickS, false, dt); return; }
  if (v > 2 && spd < 0.5 && !(see.lead && see.leadGap < 7) && D.st !== 'stopline' && D.st !== 'yield' && D.st !== 'box') D.wedgeT = (D.wedgeT || 0) + dt;
  else D.wedgeT = 0;
  if (D.wedgeT > 2.5 && roomBehind(c) > 5) { D.wedgeT = 0; D.unstick = 1.0; D.unstickS = s.steer >= 0 ? -1 : 1; TR.stats.unwedged = (TR.stats.unwedged || 0) + 1; note('#' + c.id + ' unwedges'); }
  // gentle drivers ease on
  let thr = s.thr; if (thr > 0) thr *= D.p.accel + (1 - D.p.accel) * clamp(spd / 8, 0, 1);
  // stopping: brake against the way it's actually rolling ("brake" is reverse throttle: rolling backwards, that
  // would only speed it up backwards)
  const stop = v < 0.4, sv = c.speed || 0;
  V.drive(c, stop ? (sv > 0.5 ? -1 : sv < -0.5 ? 0.7 : 0) : (sv < -0.5 && thr < 0 ? 0.7 : thr), s.steer, stop && spd < 0.8, dt);
}
function relane(c, pref){
  const ai = c.ai, R = HX.roads; if (!R || !R.nearestRoad) return;
  const r = R.nearestRoad(c.pos.x, c.pos.z); if (!r || !r.e) { ai.prev = ai.next = null; return; }
  // which way along it: the way the car points, or (after a knock) the way it was going
  const e = r.e, fx = pref ? pref.x : -Math.sin(c.h), fz = pref ? pref.z : -Math.cos(c.h), ux = e.b.x - e.a.x, uz = e.b.z - e.a.z;
  if (ux * fx + uz * fz >= 0) { ai.prev = e.a; ai.next = e.b; } else { ai.prev = e.b; ai.next = e.a; }
  ai.after = null;
}

// ---------------------------------------------------------------- deadlocks (once a second)
function deadlockPass(){
  const cars = HX.cars.filter((c) => c.ai && c.ai.drv && c.ai.mode === 'cruise' && !c.wreck);
  for (const c of cars) {
    const D = c.ai.drv; if (D.still < 6 || D.revT > 0 || D.st === 'uturn' || D.st === 'stopline') continue;
    // follow who waits for whom
    const seen = new Set([c]); let k = D.waits, n = 0, ring = false;
    while (k && n < 14) { if (seen.has(k)) { ring = k === c || seen.has(k); break; } seen.add(k); k = k.ai && k.ai.drv ? k.ai.drv.waits : null; n++; }
    if (ring && k) {
      // a ring: the one in it with the most room behind backs up and lets the others go
      const ringCars = []; let r = k, m = 0; do { ringCars.push(r); r = r.ai && r.ai.drv ? r.ai.drv.waits : null; m++; } while (r && r !== k && m < 14);
      const room = (o) => { const fx = -Math.sin(o.h), fz = -Math.cos(o.h); let best = 12; for (const q of HX.cars) { if (q === o) continue; const rx = q.pos.x - o.pos.x, rz = q.pos.z - o.pos.z, ah = rx * fx + rz * fz, sd = Math.abs(rx * fz - rz * fx); if (ah < 0 && sd < 2.4) best = Math.min(best, -ah); } return best; };
      const mover = ringCars.filter((o) => o.ai && o.ai.drv).sort((a, b) => room(b) - room(a))[0];
      if (mover && mover.ai.drv.revT <= 0) { mover.ai.drv.revT = 1.6; mover.ai.drv.goT = 0; for (const o of ringCars) if (o !== mover && o.ai && o.ai.drv) o.ai.drv.goT = 3.5; TR.stats.deadlocks++; note('ring of ' + ringCars.length + ' broken by #' + mover.id); }
      continue;
    }
    // a queue at a jammed crossing for a long time: take another way out
    if (D.st === 'box' && D.still > 14) { c.ai.after = null; c.ai.afterOf = null; D.still = 0; TR.stats.rerouted++; }
  }
  // last resort: stuck a minute or more, nowhere near a camera: quietly taken away (never in view)
  for (const c of cars) {
    const D = c.ai.drv; if (D.still < 75) continue;
    let near = Infinity; for (const v of HX.G.views || []) { const p = v.p && v.p.cam; if (p) near = Math.min(near, Math.hypot(p.position.x - c.pos.x, p.position.z - c.pos.z)); }
    if (near < 90 || (V.seenAt ? V.seenAt(c.pos.x, c.pos.z) : true)) continue;
    if (c.seats.some((s) => s !== null)) continue;
    HX.removeCar(c); TR.stats.recycled++; note('recycled stuck #' + c.id);
  }
}
function note(s){ TR.log.push((Math.round(HX.time * 10) / 10) + ' ' + s); if (TR.log.length > 40) TR.log.shift(); }

window.HeistTraffic = {
  init(hx){
    HX = hx;
    HX.TRAFFIC = { drive: (c, dt) => { try { drive(c, dt); } catch (e) { if (TR.errs++ < 5) console.error('HeistTraffic.drive', e); V.drive(c, 0, 0, true, dt); } }, stats: TR.stats, log: TR.log, PERS,
      driverOf: (c) => { if (!(c.ai && c.ai.drv)) return null; const D = c.ai.drv, s = D.seen || {}, l = s.lead;
        return { temper: D.name, state: D.st, still: Math.round(D.still * 10) / 10, off: Math.round(D.off * 10) / 10, blockT: Math.round(D.blockT), noPass: Math.round(D.noPassT || 0),
          lead: l ? { id: l.id, kind: s.leadKind, gap: Math.round(s.leadGap * 10) / 10, st: l.ai && l.ai.drv ? l.ai.drv.st : l.ai ? l.ai.mode : 'none', still: Math.round(stillFor(l)), human: l.seats ? human(l) : false, at: l.pos ? [Math.round(l.pos.x), Math.round(l.pos.z)] : null } : null,
          oncoming: (s.oncoming || []).length, leftBlock: isFinite(s.leftBlock) ? Math.round(s.leftBlock) : null, box: s.box ? s.box.id : null, exitJam: !!s.exitJam }; } };
  },
  ready(){ V = HX.VEH; if (!V || !V.steer || !V.phys) { HX.TRAFFIC = null; console.warn('HeistTraffic: the vehicle module is missing; the old traffic drives'); } },
  frame(hx, dt){
    if (!HX.TRAFFIC || !HX.G || !HX.G.host) return;
    TR.pass -= dt;
    if (TR.pass <= 0) { TR.pass = 1; try { deadlockPass(); } catch (e) { if (TR.errs++ < 5) console.error('HeistTraffic.deadlocks', e); } }
    // what isn't a traffic car (parked, abandoned, yours) stood still how long: for the drivers asking
    for (const c of HX.cars) if (!(c.ai && c.ai.drv)) c._trStill = Math.abs(c.speed || 0) < 0.4 ? (c._trStill || 0) + dt : 0;
    if (dt > 0) { const k = Math.min(1, dt * 8); for (const list of [HX.cars, HX.npcs, HX.G.players]) for (const o of list) { const q = o.pos; if (!q) continue; if (o._lpx !== undefined) { const vx = (q.x - o._lpx) / dt, vz = (q.z - o._lpz) / dt; if (Math.abs(vx) < 90 && Math.abs(vz) < 90) { o._tvx = (o._tvx || 0) + (vx - (o._tvx || 0)) * k; o._tvz = (o._tvz || 0) + (vz - (o._tvz || 0)) * k; } } o._lpx = q.x; o._lpz = q.z; } }
    for (const n of HX.npcs) n._trStill = n.vel && Math.hypot(n.vel.x, n.vel.z) < 0.3 ? (n._trStill || 0) + dt : 0;
  },
  get stats(){ return TR.stats; }
};
})();
