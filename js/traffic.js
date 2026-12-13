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
 * line, wide berth, patient); emergency (an ambulance or police car on a call: fast, through red lights slowly,
 * everyone pulls over for it).
 * Trips: most drivers are going somewhere: across town (a route over the road graph, not random turns), to a
 * kerb space to park (they pull in, the driver gets out and walks off), or a bus from stop to stop; parked cars
 * pull out now and then (indicate, wait for a gap, go). How busy the roads are, what's on them and how full the
 * parking is follow the clock (rush hours, the bakery trucks at dawn, taxis at night): density(), model(), parkFill().
 * Orders (js/events.js uses these): sendTo(c, x, z) drive to a point and stop at the kerb there; pullOver(c) stop at
 * the kerb just ahead; release(c) indicate and pull out; works: a lane closed with temporary lights (the closed side
 * goes round on its green); scenes: a crash or a stop at the kerb that everyone slows down to look at.
 * Optional: without this file traffic drives the old way (vehicles.js cruise()).
 */
(function () {
'use strict';
let HX = null, V = null;
const TR = { errs: 0, pass: 0, life: 2, stats: { overtakes: 0, aborts: 0, uturns: 0, reverses: 0, deadlocks: 0, pullovers: 0, evades: 0, recycled: 0, honks: 0, stopSigns: 0, boxWaits: 0, rerouted: 0,
  trips: 0, parked: 0, pullouts: 0, busStops: 0, arrived: 0, routes: 0, noRoute: 0, worksWaits: 0 }, log: [], works: [], scenes: [], busStops: [] };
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
  commercial: { speed: 0.86, headway: 1.9, gap: 3.6, accel: 0.55, patience: 7,   honk: 0.5,  overtake: 0.55, hesitate: 0.5, look: 1.2 },
  emergency:  { speed: 1.28, headway: 0.8, gap: 2.0, accel: 1.0,  patience: 0.5, honk: 0.15, overtake: 1.3, hesitate: 0,   look: 1.25 }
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
    // the way on: the next road of its route if it has one, otherwise any road but back
    let pick = null;
    if (ai.route) { const i = ai.route.indexOf(next); if (i >= 0 && i + 1 < ai.route.length && next.links.some((l) => l.n === ai.route[i + 1])) pick = ai.route[i + 1]; }
    if (!pick) { const opts = next.links.map((l) => l.n).filter((n) => n !== prev); pick = opts.length ? pickA(opts) : prev; }
    ai.after = pick; ai.afterOf = next;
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
    // (my line: round a bend my offset carries on, as the steering does; through a crossing the plain lane out)
    const lineLat = P.seg ? g.lane2 + (g.jn || D.st === 'overtake' ? 0 : D.off) : myLat, halfW = me.hw + hw + 0.12;
    const inLine = Math.abs(P.lat - lineLat) < halfW, willBe = Math.abs(latP - lineLat) < halfW && Math.abs(P.lat - lineLat) < halfW + 6;
    if (kind === 'car' && o.siren && !o.wreck && o.ai && Math.hypot(dx, dz) < 85) {
      // (one right behind me in my lane counts even standing: it's stuck behind me in a queue)
      if (P.s < 0 && (va > 2 || (P.s > -25 && Math.abs(P.lat - myLat) < 3))) out.siren = o; else if (P.s > 0 && P.s < 70) out.sirenAhead = o;
    }
    if (P.s > -hl - me.hl && P.s < look) {
      if (inLine || willBe) {
        const gap = P.s - me.hl - hl;
        if (gap < out.leadGap) { out.leadGap = gap; out.lead = o; out.leadV = Math.max(0, va); out.leadKind = kind; out.leadCross = !inLine; }
      }
      // standing at the kerb side of my lane, poking into it: I can squeeze past it (a nudge, not a stop)
      // (round a bend too: just past the end of this piece of road, on the next)
      const L0 = P.seg ? g.lane2 : g.lane;
      if (kind === 'car' && (!P.seg || !g.jn) && P.s > 0 && P.s < 35 && vmag < 0.5 && P.lat > L0 + 0.3 && P.lat - hw < L0 + me.hw + 0.25 && (!out.squeeze || P.s < out.squeeze.s))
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
      if (P.s > 0 && P.s < 55 && !P.seg && !(o.ai && o.ai.drv && o.ai.drv.st === 'works') && Math.abs(P.lat - myLat) < halfW + 1.2 && Math.abs(P.lat - g.lat) < halfW + 1.2 && va < -4 && faces < -0.5) { if (!out.wrongWay || P.s < out.wrongWay.s) out.wrongWay = { o, s: P.s, v: -va }; }
      // coming up fast behind in my lane
      if (P.s < 0 && P.s > -40 && Math.abs(P.lat - myLat) < halfW && va > spd + 7 && human(o)) out.fastBehind = o;
    }
  };
  for (const o of HX.cars) { if (o !== c && !o.air && !o.carried) consider(o, 'car'); }
  for (const n of HX.npcs) { if (!n.dead && !n.down && !n.inCar) consider(n, 'ped'); }
  for (const p of HX.G.players) { if (!p.car && !p.down) consider(p, 'ped'); }
  // the crossing ahead
  if (g.jn && g.dn < 50) {
    const node = c.ai.next, jR = g.jR;
    let inBox = null; const rivals = []; const myEta = (g.dn - jR) / Math.max(spd, 3);
    for (const o of HX.cars) {
      if (o === c || o.air || o.carried || o.wreck && Math.hypot(o.pos.x - node.x, o.pos.z - node.z) > jR) continue;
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
      if (o === c || o.air || o.carried) continue;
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
  const G0 = ai.goal, dsG = toGoal(ai, g), arriving = dsG !== null && dsG < 30 && dsG > -4;
  // coming up to roadworks on our side: the works logic below handles it (no overtaking the works van)
  let atWorks = false;
  for (const w of TR.works) { const wp = worksPos(w, ai, g); if (wp) { const Z = worksZone(w, wp.side); if (wp.S > Z.line - 40 && wp.S < Math.max(Z.back, Z.z1) + 6) atWorks = true; } }

  // a siren behind: slow and pull over to the kerb until it's by; one ahead: don't follow it into the crossing
  const onCall = c.siren && D.name === 'emergency';
  if (see.siren && !onCall) { D.sirenT = 2.5; }
  if (D.sirenT > 0) {
    D.sirenT -= dt;
    off = clamp(g.half - g.lane - V.phys(c).S.hw - 0.3, 0.6, 2.8); v = Math.min(v, see.siren && Math.hypot(see.siren.pos.x - c.pos.x, see.siren.pos.z - c.pos.z) < 22 ? 0 : 3);
    st = 'pullover'; if (D.st !== 'pullover') TR.stats.pullovers++;
  }
  // someone coming straight at me on my side: brake, swerve for the kerb, honk
  if (D.ignore && (HX.time > D.ignore.until || !see.wrongWay || see.wrongWay.o !== D.ignore.o)) { if (HX.time > D.ignore.until) D.ignore = null; }
  if (see.wrongWay && D.st !== 'overtake' && D.st !== 'works' && !(D.ignore && D.ignore.o === see.wrongWay.o) && see.wrongWay.s < 12 + see.wrongWay.v * 1.6) { if (D.st !== 'evade') { const w = see.wrongWay, wv = velOf(w.o); note('#' + c.id + ' evades #' + w.o.id + ' (' + (human(w.o) ? 'player, ' : '') + 'at ' + Math.round(w.s) + ' m, closing ' + Math.round(w.v) + ' m/s, its speed ' + Math.round(Math.hypot(wv.x, wv.z)) + ', heading ' + Math.round((w.o.h || 0) * 100) / 100 + ' vs ' + Math.round(Math.atan2(-g.ux, -g.uz) * 100) / 100 + ')'); } D.evadeOf = see.wrongWay.o; D.evadeT = 1.4; if (D.honkT <= 0) honk(c, D, 1); }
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
    if (onCall) {
      // on a call: through red lights and stop signs at a crawl, unless someone's in the crossing or about to be
      if (see.box || (see.cross && see.cross.some((r) => r.eta < 1.6))) { hold = true; why = 'box'; D.waits = see.box || see.cross[0].o; }
      else if (dStop < 12) v = Math.min(v, 6.5);
    } else if (HX.signal && ai.next.i !== undefined) {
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
  // (arriving: what's parked just beyond the spot isn't in the way; what's before it is)
  const beyond = arriving && see.lead && see.leadGap + 0.6 > dsG;
  if (lead && see.lead && see.leadGap < 12 && (see.leadV < 0.6) && st !== 'evade' && st !== 'stopline' && st !== 'yield' && st !== 'box' && !beyond && !atWorks) {
    const leadStill = lead.id === 'box' ? 99 : see.leadKind === 'ped' ? stillFor(lead) : stillFor(lead);
    // (a car pulled over for my own siren isn't queueing: it's waiting for me to go by)
    const isQueue = lead.ai && lead.ai.drv ? queueing(lead, 0) && !(onCall && lead.ai.drv.st === 'pullover') : false;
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
  if (lead && !atWorks && see.leadV > 0.6 && see.leadV < v * 0.55 && see.leadGap < 20 && P.overtake > 0.8 && (lead.ai ? !queueing(lead, 0) : true)) {
    D.slowT = (D.slowT || 0) + dt; if (D.slowT > P.patience * 1.5) { startPass(c, D, g, see); D.slowT = 0; }
  } else D.slowT = 0;

  // roadworks on this road. In the country: temporary lights at each end, the closed side goes round in the other
  // lane on its green. In town: the road narrows past the cones; the closed side gives way to what's coming.
  for (const w of TR.works) {
    const wp = worksPos(w, ai, g); if (!wp) continue;
    const side = wp.side, S = wp.S, Z = worksZone(w, side), me = V.phys(c).S;
    if (S < Z.line - 75 || S > Z.out + 4) continue;
    if (w.mode === 'lights') {
      // green, and nobody coming the other way still in the stretch (a driver looks, whatever the light says)
      const green = w.green === side && (D.wk === w || S > Z.line + 0.5 || !stretchBusy(w, side, c)), past = S > Z.line + 0.5;
      if (!past && !green && !onCall && D.wk !== w) {
        const d = Z.line - S, vs = d <= 0.5 ? 0 : Math.sqrt(2 * 3.5 * Math.max(0, d - 0.5)) * 0.9;
        if (vs < v) { v = vs; st = 'stopline'; if (D.st !== 'stopline') TR.stats.worksWaits++; }
      }
      if (S > Z.line - 30) v = Math.min(v, 8);
      // the closed side: over into the other lane once it's our turn and we'll be through the line before it changes
      // (or we're through it already), back after the cones
      const sure = past || onCall || D.wk === w || (green && Math.max(0, 12 - (w.phT || 0)) * Math.max(spd, 5) > Z.line - S + 4);
      if (side === 'A' && sure && S > Z.line - 25 && S < Z.back) { D.wk = w; off = Math.min(off, -2 * g.lane); st = st === 'drive' || st === 'follow' ? 'works' : st; }
      if (D.wk === w && S > Z.back + 8) D.wk = null;
    } else {
      if (S > Z.line - 20) v = Math.min(v, 6);
      if (side === 'A') {
        const into = S > Z.line - 0.5;
        if (!into && D.wk !== w && S > Z.line - 30) {
          // anything coming the other way that would meet us in the narrow bit? wait at the cones for it
          const need = Z.z1 + 3 - S, tP = need / 5 + 1.5;
          const busy = see.oncoming.some((k) => k.v > 1 && k.s > -4 && k.s - k.v * tP < need + 6);
          if (busy) { const d = Z.line - S, vs = d <= 0.5 ? 0 : Math.sqrt(2 * 3 * Math.max(0, d - 0.5)) * 0.9; if (vs < v) { v = vs; st = 'yield'; if (D.st !== 'yield') TR.stats.worksWaits++; } }
          else if (S > Z.line - 16) D.wk = w;
        }
        if (D.wk === w || into) { off = Math.min(off, (w.cone - me.hw - 0.3) - g.lane); if (st === 'drive' || st === 'follow') st = 'works'; }
        if (D.wk === w && S > Z.back + 8) D.wk = null;
      }
    }
  }
  if (D.st === 'works' && D.off < -1.2 && (st === 'drive' || st === 'follow')) st = 'works';     // still coming back over
  // a scene (a crash, a car stopped by the police, a breakdown): everyone slows down to have a look
  for (const sc of TR.scenes) {
    const dx = sc.x - c.pos.x, dz = sc.z - c.pos.z; if (dx * dx + dz * dz > 50 * 50) continue;
    const ah = dx * g.ux + dz * g.uz; if (ah > -6 && ah < 40) v = Math.min(v, sc.v || 6);
  }
  // the end of the trip: pull in to the kerb (indicating) and stop at the spot
  if (dsG !== null) {
    const ds = dsG;
    if (ds > -4 && ds < 60) {
      if (G0.lat !== undefined && G0.lat !== null && ds < 28 && !D.sq && kerbClear(c, g, ds)) off = G0.lat - g.lane;      // (not while still getting past something at the kerb)
      const vs = ds <= 0.4 ? 0 : Math.sqrt(2 * 2.4 * Math.max(0, ds - 0.4));
      // what's parked beyond the spot doesn't stop us short of it (we only need to get to the spot)
      if (arriving && see.lead && st !== 'evade' && st !== 'stopline' && (see.leadGap + 0.6 > ds)) v = Math.max(v, Math.min(vs, 5));
      if (vs < v) { v = vs; st = 'arrive'; }
      else if (ds < 28 && (st === 'drive' || st === 'follow' || st === 'blocked')) st = 'arrive';
    }
  }
  return { v, off, st };
}
// nothing standing at the kerb between me and the spot ds ahead (so I can pull in without hitting it)
function kerbClear(c, g, ds){
  const me = V.phys(c).S;
  for (const o of HX.cars) {
    if (o === c || o.air || o.carried) continue;
    const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z; if (dx * dx + dz * dz > (ds + 12) * (ds + 12)) continue;
    const P = onPath(c, g, o.pos.x, o.pos.z), lane = P.seg ? g.lane2 : g.lane;
    if (P.lat < lane + 0.6) continue;
    if (P.s > -(me.hl + hlOf(o) + 0.8) && P.s < ds - 0.5) return false;
  }
  return true;
}
// roadworks lie along a run of road (nodes n0..nk: one segment in town, several round the bends in the country);
// S is how far along it from n0 (side A, the closed lane's way) or from nk (side B, the other way)
function worksPos(w, ai, g){
  const i = w.idx.get(g.e); if (i === undefined) return null;
  if (ai.prev === w.nodes[i] && ai.next === w.nodes[i + 1]) return { side: 'A', S: w.cum[i] + g.along };
  if (ai.prev === w.nodes[i + 1] && ai.next === w.nodes[i]) return { side: 'B', S: w.total - w.cum[i + 1] + g.along };
  return null;
}
// anyone in the stretch who'd meet me there: going the other way on my way through (side A goes round in B's lane;
// side B meets anyone from A still round on its side)
function stretchBusy(w, side, me){
  if (!w.project) return false;
  const R = (w.s1 - w.s0) / 2 + Math.max(w.gapA, w.gapB) + 34;
  for (const o of HX.cars) {
    if (o === me || o.air || o.carried || (o.evt === w.ev && !o.ai)) continue;
    if (Math.abs(o.pos.x - w.mid.x) > R || Math.abs(o.pos.z - w.mid.z) > R) continue;
    const q = w.project(o.pos.x, o.pos.z); if (!q || q.d > w.half + 2) continue;
    const goingA = Math.cos(o.h - q.h) > 0;
    if (q.S < w.s0 - w.gapA - 26 || q.S > w.s1 + w.gapB + 2) continue;
    if (side === 'A' && !goingA && q.S < w.s1 + w.gapB - 1) return true;
    if (side === 'B' && goingA && q.lat < w.lane * 0.75) return true;
  }
  return false;
}
// where its lights (or give-way line) and cones are, along my way
function worksZone(w, side){
  if (side === 'A') return { line: w.s0 - w.gapA, z0: w.s0, z1: w.s1, back: w.s1 + 1, out: w.s1 + w.gapB };
  return { line: w.total - w.s1 - w.gapB, z0: w.total - w.s1, z1: w.total - w.s0, back: -1, out: w.total - w.s0 + w.gapA };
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

// ---------------------------------------------------------------- trips: where they're going
const wrapD = (d) => HX.wrap && HX.wrap.on ? HX.wrap.wrapX(d) : d;
// the quickest way over the road graph (time = length / speed, a little for each crossing), never straight back
// the way it came at the first crossing. Returns the nodes from start to goal, or null.
function routeFrom(start, prev, goal){
  if (!start || !goal) return null;
  if (start === goal) return [start];
  const g = new Map([[start, 0]]), from = new Map([[start, null]]), f = new Map(), open = [start], closed = new Set();
  const hh = (n) => Math.hypot(wrapD(n.x - goal.x), wrapD(n.z - goal.z)) / 30;
  f.set(start, hh(start));
  let k = 0;
  while (open.length && k++ < 6000) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (f.get(open[i]) < f.get(open[bi])) bi = i;
    const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (cur === goal) break;
    closed.add(cur);
    for (const l of cur.links) {
      const m = l.n; if (closed.has(m) || (cur === start && m === prev) || l.e.kind === 'track') continue;
      const cost = g.get(cur) + l.e.len / (l.e.speed || 11) + (cur.links.length >= 3 ? 1.5 : 0);
      if (!g.has(m) || cost < g.get(m)) { g.set(m, cost); f.set(m, cost + hh(m)); from.set(m, cur); if (!open.includes(m)) open.push(m); }
    }
  }
  if (!from.has(goal)) return null;
  const path = []; for (let n = goal; n; n = from.get(n)) path.unshift(n);
  return path;
}
// a point on the road as a trip's end: which way along which road (the side it's on: traffic keeps right), how
// far along, how far from the middle. prefH: the way to be facing (a kerb space's heading).
function roadPoint(x, z, prefH){
  const r = HX.roads.nearestRoad(x, z); if (!r || !r.e || r.e.kind === 'track') return null;
  const e = r.e, len = Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z) || 1, ux = (e.b.x - e.a.x) / len, uz = (e.b.z - e.a.z) / len;
  const px = wrapD(x - e.a.x), pz = wrapD(z - e.a.z), s = px * ux + pz * uz, lat = -px * uz + pz * ux;
  const fwd = prefH !== undefined && prefH !== null ? (-Math.sin(prefH) * ux - Math.cos(prefH) * uz) >= 0 : lat >= 0;
  return fwd ? { a: e.a, b: e.b, e, len, s, lat } : { a: e.b, b: e.a, e, len, s: len - s, lat: -lat };
}
// the kerb beside a road (how far from the middle a car of half-width hw stands when it pulls in)
const kerbLat = (e, hw) => Math.max((e.lane || 3.5) + 0.3, (e.half || 7) - hw - 0.35);
// is the kerb clear from s0 to s1 along a->b (nothing standing or parked there)?
function kerbFree(rp, s0, s1, me){
  const ux = (rp.b.x - rp.a.x) / rp.len, uz = (rp.b.z - rp.a.z) / rp.len;
  for (const o of HX.cars) {
    if (o === me || o.air || o.carried) continue;
    const px = wrapD(o.pos.x - rp.a.x), pz = wrapD(o.pos.z - rp.a.z), s = px * ux + pz * uz, lat = -px * uz + pz * ux;
    if (s > s0 - hlOf(o) && s < s1 + hlOf(o) && lat > (rp.e.lane || 3.5) + 0.8 && lat < (rp.e.half || 7) + 3) return false;
  }
  for (const w of TR.works) if (w.idx && w.idx.has(rp.e)) return false;
  return true;
}
// set a trip's end and plan the way there
function setGoal(c, goal){
  const ai = c.ai; ai.goal = goal; ai.route = null; ai.after = null; ai.afterOf = null;
  if (goal) { goal.t0 = HX.time; plan(c); }
}
function plan(c){
  const ai = c.ai, G0 = ai.goal; if (!G0 || !ai.next) return;
  if (G0.node) { ai.route = routeFrom(ai.next, ai.prev, G0.node); }
  else if (ai.prev === G0.a && ai.next === G0.b) { ai.route = [G0.b]; }
  else { const r = routeFrom(ai.next, ai.prev, G0.a); ai.route = r ? r.concat([G0.b]) : null; }
  ai.after = null; ai.afterOf = null;
  TR.stats.routes++;
  if (!ai.route) { TR.stats.noRoute++; note('#' + c.id + ' no way to its ' + (G0.kind || 'goal')); }
}
const nodesNear = (x, z, r0, r1) => HX.roads.nodes.filter((n) => { const d = Math.hypot(wrapD(n.x - x), wrapD(n.z - z)); return d > r0 && d < r1 && n.links && n.links.length && !n.links.every((l) => l.e.kind === 'track'); });
function hourNow(){ const h = HX.timeOfDay; return typeof h === 'number' && isFinite(h) ? h : 12; }
const rush = (h) => (h >= 7 && h < 9.5) || (h >= 16.5 && h < 19);
// across town: a crossing 350-700 m away, roughly the way it's heading (a flow, not a random walk)
function throughTrip(c){
  const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
  const opts = nodesNear(c.pos.x, c.pos.z, 300, 700).filter((n) => (wrapD(n.x - c.pos.x) * fx + wrapD(n.z - c.pos.z) * fz) / Math.max(1, Math.hypot(wrapD(n.x - c.pos.x), wrapD(n.z - c.pos.z))) > 0.2);
  if (!opts.length) return false;
  setGoal(c, { node: pickA(opts), kind: 'through' }); TR.stats.trips++;
  return !!c.ai.route;
}
// the kerb spaces (js/world.js's parkSpots 'kerb', or vehicles.js's own along the streets)
function kerbSpots(){ const all = HX.parkSpots && HX.parkSpots.length ? HX.parkSpots : (V.spots ? V.spots() : []); return all.filter((sp) => !sp.kind || sp.kind === 'kerb'); }
let KERB = null, KERBV = -1;
function kerbList(){ const v = HX.roads.net ? HX.roads.net.ver : 0; if (!KERB || KERBV !== v || !KERB.length) { KERB = kerbSpots(); KERBV = v; } return KERB; }
const spotTaken = (sp) => (sp.car && HX.cars.indexOf(sp.car) >= 0) || (sp.res && HX.cars.indexOf(sp.res) >= 0 && sp.res.ai && sp.res.ai.goal && sp.res.ai.goal.spot === sp);
// to the shops, home, work: a free kerb space 70-260 m away (with room behind it to pull in), then park there
function parkTrip(c){
  const S = V.phys(c).S; if (S.bike || S.m > 3000) return false;
  const list = kerbList(); if (!list.length) return false;
  for (let k = 0; k < 30; k++) {
    const sp = pickA(list), d = Math.hypot(wrapD(sp.x - c.pos.x), wrapD(sp.z - c.pos.z));
    if (d < 70 || d > 260 || spotTaken(sp) || spotBlocked(sp.x, sp.z)) continue;
    const rp = roadPoint(sp.x, sp.z, sp.h); if (!rp || rp.e.kind === 'highway') continue;
    if (sp.h !== undefined && Math.cos(sp.h - Math.atan2(-(rp.b.x - rp.a.x), -(rp.b.z - rp.a.z))) < 0.94) continue;   // (beside this road, not the one round the corner)
    const jA = rp.a.links.length >= 3 ? 22 : 8, jB = rp.b.links.length >= 3 ? 22 : 8;
    if (rp.s < jA + 10 || rp.s > rp.len - jB || rp.lat < (rp.e.lane || 3.5) || rp.lat > (rp.e.half || 7) + 1.5) continue;
    if (!kerbFree(rp, rp.s - 12, rp.s + 2.5, c)) continue;
    sp.res = c;
    setGoal(c, { a: rp.a, b: rp.b, s: rp.s, lat: rp.lat, stop: true, kind: 'park', spot: sp, cb: parked });
    if (!c.ai.route) { sp.res = null; c.ai.goal = null; continue; }
    TR.stats.trips++;
    return true;
  }
  return false;
}
// parked: it's a parked car now (vehicles.js keeps it like the others); the driver gets out and walks off
function parked(c){
  const sp = c.ai.goal && c.ai.goal.spot; if (!sp) return;
  if (sp.car && sp.car !== c && HX.cars.indexOf(sp.car) >= 0) { c.ai.goal = null; return; }
  c.ai = null; c.vspot = sp; sp.car = c; sp.res = null; c.blink = 0; TR.stats.parked++;
  note('#' + c.id + ' parked');
  const rx = -Math.cos(c.h), rz = Math.sin(c.h);         // its right (the kerb side)
  if (window.HeistLife && HeistLife.spawnAt) { try { HeistLife.spawnAt(c.pos.x + rx * 2.2, c.pos.z + rz * 2.2); } catch (e) {} }
}
// the bus: stop to stop
function busTrip(c){
  const stops = TR.busStops.length ? TR.busStops : (HX.props && HX.props.list ? HX.props.list() : []).filter((p) => p.kind === 'busStop');
  const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
  const opts = stops.filter((p) => { const dx = wrapD(p.x - c.pos.x), dz = wrapD(p.z - c.pos.z), d = Math.hypot(dx, dz); return d > 60 && d < 420 && (dx * fx + dz * fz) / d > -0.2; });
  for (let k = 0; k < 8 && opts.length; k++) {
    const p = pickA(opts), rp = p.a ? { a: p.a, b: p.b, e: p.e, len: p.e.len, s: p.s, lat: kerbLat(p.e, 1.3) } : roadPoint(p.x, p.z, null); if (!rp || rp.e.kind === 'highway') continue;
    if (rp.lat < 0) continue;
    const jA = rp.a.links.length >= 3 ? 24 : 8, jB = rp.b.links.length >= 3 ? 24 : 8;
    if (!p.a && (rp.s < jA + 12 || rp.s > rp.len - jB)) continue;
    setGoal(c, { a: rp.a, b: rp.b, s: rp.s + (p.a ? 0 : 2), lat: kerbLat(rp.e, V.phys(c).S.hw), stop: true, kind: 'bus', wait: rnd(6, 9), cb: (b) => { TR.stats.busStops++; holdFor(b, b.ai.goal.wait, () => busTrip(b) || throughTrip(b)); } });
    if (c.ai.route) { TR.stats.trips++; return true; }
  }
  return false;
}
// a new trip for a driver that has none (when spawned, after arriving): the mix follows the clock
function trip(c){
  const ai = c.ai; if (!ai || !ai.prev || !ai.next || c.evt) return;
  const vt = c.v && c.v.vtype, h = hourNow(), r = Math.random();
  if (vt === 'bus') { if (busTrip(c)) return; }
  const errand = h >= 7 && h < 21 ? 0.3 : 0.14, through = rush(h) ? 0.6 : 0.42;
  if (r < errand && parkTrip(c)) return;
  if (r < errand + through && throughTrip(c)) return;
  ai.goal = null; ai.route = null;                      // wandering: any way at each crossing
}
// ---------------------------------------------------------------- orders (js/events.js)
// stop where it is for a while, then carry on (a bus at its stop, a taxi picking up)
function holdFor(c, secs, then){ const D = c.ai.drv || (c.ai.drv = driver(c)); D.st = 'hold'; D.holdT = secs; D.holdThen = then || null; }
// drive to a point and stop at the kerb beside it (cb when there); opts.face: the way to face, opts.lat: how far out
function sendTo(c, x, z, opts){
  opts = opts || {};
  const rp = roadPoint(x, z, opts.face); if (!rp) return false;
  const D = c.ai.drv || (c.ai.drv = driver(c));
  if (D.st === 'hold' || D.st === 'pullout') D.st = 'drive';
  const lat = opts.lat !== undefined ? opts.lat : kerbLat(rp.e, V.phys(c).S.hw);
  setGoal(c, { a: rp.a, b: rp.b, s: clamp(rp.s, 4, rp.len - 4), lat, stop: true, kind: opts.kind || 'order', cb: opts.cb || null });
  return !!c.ai.route;
}
// stop at the kerb ahead where there's room (along the way it's going: round the bends, through the crossing it's
// already chosen); cb when stopped
function pullOver(c, opts){
  opts = opts || {};
  const ai = c.ai; if (!ai || !ai.prev || !ai.next) return false;
  const g = geo(c, ai), me = V.phys(c).S, need = (opts.room || 0) + me.hl;
  let a = ai.prev, b = ai.next, from = g.along + Math.max(opts.min || 18, Math.abs(c.speed) * 2.2), walked = -g.along;
  for (let k = 0; k < 16 && walked < 240; k++) {
    const e = HX.roads.edgeOf(a, b), len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    if (e && e.kind !== 'track' && !e.works) {
      const half = e.half || 7, jS = a.links.length >= 3 ? half + 4 : 0, jE = b.links.length >= 3 ? half + 5 : 0, past = b.links.length === 2 ? roomPast(a, b) : 0;
      const rp = { a, b, e, len };
      for (let s = Math.max(from, jS + me.hl + 1, 1.5); s <= len - Math.max(1, jE); s += 3) {
        if (len - jE - s + past < need) break;                    // not enough room before the next crossing
        if (!kerbFree(rp, s - me.hl - 4, s + need + 2, c)) continue;
        setGoal(c, { a, b, s, lat: opts.lat !== undefined ? opts.lat : kerbLat(e, me.hw), stop: true, kind: opts.kind || 'pullover', cb: opts.cb || null });
        if (!c.ai.route) { c.ai.goal = null; return false; }
        return true;
      }
    }
    walked += len; from = Math.max(0, from - len);
    const nx = nextAlong(ai, a, b); if (!nx) return false;
    a = b; b = nx;
  }
  return false;
}
// the node after b along the way it's going (round a bend; at a crossing, its route or the way it's chosen)
function nextAlong(ai, a, b){
  if (b.links.length === 2) { const l = b.links.find((q) => q.n !== a); return l ? l.n : null; }
  if (ai.route) { const i = ai.route.indexOf(b); if (i >= 0 && i + 1 < ai.route.length) return ai.route[i + 1]; }
  if (ai.afterOf === b && ai.after) return ai.after;
  return null;
}
// how far the road runs on past b (round the bends) before a crossing, up to 60 m
function roomPast(a, b){
  let d = 0, p = a, n = b;
  while (n.links.length === 2 && d < 60) { const l = n.links.find((q) => q.n !== p); if (!l) break; d += Math.hypot(l.n.x - n.x, l.n.z - n.z); p = n; n = l.n; }
  if (n.links.length >= 3) d -= 9;
  return Math.max(0, d);
}
// how far to the spot where the trip ends (along its route: the spot may be a bend or two ahead); null if not near
function toGoal(ai, g){
  const G0 = ai.goal; if (!G0 || !G0.stop || G0.done || !G0.a) return null;
  if (ai.prev === G0.a && ai.next === G0.b) return G0.s - g.along;
  if (!ai.route) return null;
  const i = ai.route.indexOf(ai.next); if (i < 0) return null;
  let d = g.dn;
  for (let k = i; k + 1 < ai.route.length && d < 100; k++) {
    const n0 = ai.route[k], n1 = ai.route[k + 1];
    if (n0 === G0.a && n1 === G0.b) return d + G0.s;
    d += Math.hypot(n1.x - n0.x, n1.z - n0.z);
  }
  return null;
}
// done here: indicate, wait for a gap in the traffic behind, pull out; then a new trip (or the one given)
function release(c, goal){
  const ai = c.ai; if (!ai) return;
  const D = ai.drv || (ai.drv = driver(c));
  D.st = 'pullout'; D.pullT = 0; c.blink = -1; ai.goal = null; ai.route = null; ai.after = null;
  if (ai.prev && ai.next) { const g = geo(c, ai); D.off = clamp(g.lat - g.lane, -2 * g.lane, g.half); }
  D.nextGoal = goal || null;
}
// is anything coming along my lane from behind that would hit me if I pulled out now?
function comingBehind(c, g){
  for (const o of HX.cars) {
    if (o === c || o.air || o.carried) continue;
    const dx = wrapD(o.pos.x - c.pos.x), dz = wrapD(o.pos.z - c.pos.z), s = dx * g.ux + dz * g.uz, lat = -dx * g.uz + dz * g.ux + (g.lat);
    if (s > 4 || s < -70 || lat < -0.5 || lat > g.half + 1) continue;
    const v = velOf(o), va = v.x * g.ux + v.z * g.uz;
    if (Math.hypot(v.x, v.z) < 0.6) continue;                 // parked behind, or queueing: not coming
    if (s > -12 || (va > 1 && -s / va < 4.5)) return true;
  }
  return false;
}
// a parked car near a player leaves now and then (fewer at night)
function pullOuts(){
  const h = hourNow(), rate = h >= 23 || h < 6 ? 0.04 : rush(h) ? 0.2 : 0.12;
  if (Math.random() > rate) return;
  const ps = HX.G.players; if (!ps.length) return;
  const cands = HX.cars.filter((o) => o.vspot && !o.ai && !o.wreck && !o.evt && !o.remote && (!o.vspot.kind || o.vspot.kind === 'kerb') && !o.seats.some((s) => s !== null) && !(o.v && o.v.bike));
  for (let k = 0; k < 6 && cands.length; k++) {
    const o = pickA(cands), d = Math.min(...ps.map((p) => { const q = p.car ? p.car.pos : p.pos; return Math.hypot(q.x - o.pos.x, q.z - o.pos.z); }));
    if (d < 25 || d > 170) continue;
    const rp = roadPoint(o.pos.x, o.pos.z, o.h); if (!rp || !rp.e || rp.e.kind === 'track') continue;
    // parked beside this road, on its own side, facing its way (not the road round the corner)
    if (rp.lat < (rp.e.lane || 3.5) + 0.4 || rp.lat > (rp.e.half || 7) + 2.5 || Math.cos(o.h - Math.atan2(-(rp.b.x - rp.a.x), -(rp.b.z - rp.a.z))) < 0.94) continue;
    if (!kerbFree(rp, rp.s + V.phys(o).S.hl + 0.5, rp.s + V.phys(o).S.hl + 6, o)) continue;   // room ahead to get out
    o.ai = { mode: 'cruise', traffic: true, prev: rp.a, next: rp.b, after: null, pers: rnd(0.85, 1.12), stunT: 0, honkT: rnd(0, 2), waitT: 0, swerve: 0, swT: 0, flee: 0 };
    o.ai.drv = driver(o); release(o, null); TR.stats.pullouts++;
    note('#' + o.id + ' pulls out of its space');
    return;
  }
}
// what's coming to where: density (how many cars), model (which), parkFill (how full the parking), crowd (people)
const curve = (K, h) => { for (let i = 1; i < K.length; i++) if (h <= K[i][0]) { const a = K[i - 1], b = K[i], t = (h - a[0]) / ((b[0] - a[0]) || 1); return a[1] + (b[1] - a[1]) * t; } return K[K.length - 1][1]; };
const DENS = [[0, 0.34], [4, 0.22], [5.5, 0.4], [7, 1.0], [8, 1.32], [9.3, 1.0], [12, 0.92], [15, 0.98], [16.8, 1.24], [17.8, 1.34], [19.2, 0.95], [21, 0.66], [23, 0.45], [24, 0.34]];
const CROWD = [[0, 0.22], [5, 0.18], [7, 0.6], [8.5, 1], [18, 1], [20, 0.8], [22, 0.45], [24, 0.22]];
const density = (h) => curve(DENS, h === undefined ? hourNow() : h);
const crowd = (h) => curve(CROWD, h === undefined ? hourNow() : h);
const MIX = [['sedan', 28], ['hatch', 20], ['taxi', 13], ['van', 12], ['pickup', 15], ['sports', 8], ['truck', 6], ['icecream', 3], ['bus', 3]];
function mixWeight(v, w, h){
  const night = h >= 22 || h < 5, dawn = h >= 4 && h < 8, day = h >= 9 && h < 17;
  if (v === 'taxi') return w * (night ? 2.4 : rush(h) ? 1.2 : 1);
  if (v === 'sports') return w * (night ? 1.7 : 1);
  if (v === 'truck') return w * (dawn ? 3 : night ? 0.4 : 1);          // Nutty Buns bakes at dawn
  if (v === 'van') return w * (day ? 1.5 : night ? 0.4 : 1);
  if (v === 'icecream') return w * (h >= 11 && h < 20 ? 2 : 0);
  if (v === 'bus') return w * (h >= 6 && h < 23.5 ? (rush(h) ? 2 : 1) : 0);
  if (v === 'sedan' || v === 'hatch') return w * (rush(h) ? 1.4 : 1);
  return w;
}
function model(h){
  h = h === undefined ? hourNow() : h;
  if (Math.random() < (h >= 22 || h < 5 ? 0.05 : 0.08)) return 'bike:' + pickA(['scooter', 'sport', 'chopper']);
  let t = 0; const ws = MIX.map(([v, w]) => { const x = mixWeight(v, w, h); t += x; return x; });
  let r = Math.random() * t; for (let i = 0; i < MIX.length; i++) { r -= ws[i]; if (r <= 0) return 'traffic:' + MIX[i][0]; }
  return 'traffic:sedan';
}
// how full a parking space's row is at this hour (homes at night, the shops, the school and the beach by day)
function parkFill(sp, h){
  h = h === undefined ? hourNow() : h;
  const a = String(sp.area || ''), k = sp.kind, night = h >= 21 || h < 6, day = h >= 9 && h < 18;
  if (k === 'pit') return 1;
  if (/Elementary/.test(a)) return h >= 7.5 && h < 16 ? 0.72 : 0.05;
  if (/Diner/.test(a)) return (h >= 7 && h < 10) || (h >= 11.5 && h < 14) || (h >= 18 && h < 21) ? 0.7 : night ? 0.12 : 0.35;
  if (/Beach/.test(a)) return h >= 10 && h < 19 ? 0.6 : 0.08;
  if (/Plaza/.test(a) || k === 'deck') return night ? 0.12 : day ? 0.6 : 0.35;
  if (k === 'lot') return night ? 0.18 : day ? 0.5 : 0.35;
  if (/Oakridge|Ring/.test(a)) return night ? 0.62 : day ? 0.32 : 0.45;
  if (/Port|Harbour/.test(a)) return night ? 0.15 : day ? 0.5 : 0.3;
  if (/Acornville/.test(a)) return night ? 0.3 : day ? 0.55 : 0.42;
  return 0.42;
}
// no parking where the roadworks or a scene are
function spotBlocked(x, z){
  for (const w of TR.works) { const q = w.mid; if (q && Math.hypot(q.x - x, q.z - z) < w.r) return true; }
  for (const sc of TR.scenes) if (Math.hypot(sc.x - x, sc.z - z) < (sc.r || 20)) return true;
  for (const b of TR.busStops) if (Math.abs(b.rx - x) < 12 && Math.abs(b.rz - z) < 12 && Math.hypot(b.rx - x, b.rz - z) < 11) return true;     // (the bus stops' kerb)
  return false;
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
    if (ai.stunT <= 0 && (D.st === 'hold' || D.st === 'pullout')) { note('#' + c.id + ' knocked while stopped: stays put'); if (ai.honkDue) honk(c, D, 0.8); ai.honkDue = false; return; }
    if (ai.stunT <= 0) { note('#' + c.id + ' knocked, carries on (' + D.st + ')'); if (ai.honkDue) honk(c, D, 0.8); ai.honkDue = false; if (Math.random() < 0.25 && c.hp < c.maxHp * 0.7) ai.flee = rnd(8, 15); const wasX = ai.next && ai.prev ? ai.next.x - ai.prev.x : 0, wasZ = ai.next && ai.prev ? ai.next.z - ai.prev.z : 0; relane(c, wasX || wasZ ? { x: wasX, z: wasZ } : null); D.st = 'drive'; if (ai.prev && ai.next) { const g0 = geo(c, ai); D.off = clamp(g0.lat - g0.lane, -2 * g0.lane, g0.half); } else D.off = 0; }
    return;
  }
  if (!ai.prev || !ai.next || !ai.prev.links) { relane(c); if (!ai.prev || !ai.next) { V.drive(c, 0, 0, true, dt); return; } }
  // stopped at the kerb on purpose (a bus stop, a breakdown, a delivery, pulled over by the police): stay put
  if (D.st === 'hold') {
    const sv = c.speed || 0; V.drive(c, sv > 0.3 ? -1 : sv < -0.3 ? 0.6 : 0, 0, Math.abs(sv) < 0.8, dt);
    if (D.holdT !== undefined && D.holdT !== null) { D.holdT -= dt; if (D.holdT <= 0) { const then = D.holdThen; D.holdT = null; D.holdThen = null; release(c, null); D.thenAfter = then || null; } }
    return;
  }
  if (D.st === 'pullout') {
    // indicating, waiting for a gap in the traffic behind; then out into the lane
    D.pullT += dt; c.blink = -1;
    const g0 = geo(c, ai);
    if (D.pullT > 1.4 && !comingBehind(c, g0)) {
      D.st = 'drive'; D.blinkT = 2; D.stT = 0;
      if (D.nextGoal) { setGoal(c, D.nextGoal); D.nextGoal = null; }
      else if (D.thenAfter) { const f = D.thenAfter; D.thenAfter = null; try { f(c); } catch (e) {} }
      else trip(c);
    } else { const sv = c.speed || 0; V.drive(c, sv > 0.3 ? -1 : 0, 0, true, dt); return; }
  }
  // off its route (a detour, a turn round, knocked onto another road): plan again
  if (ai.goal && !ai.goal.done && (!ai.route || (ai.route.indexOf(ai.next) < 0 && !(ai.prev === ai.goal.a && ai.next === ai.goal.b))) && HX.time - (D.routeAt || -9) > 1.5) { D.routeAt = HX.time; plan(c); }
  // a trip across town that's got there: find another (or wander)
  if (ai.goal && ai.goal.node && ai.prev === ai.goal.node) { TR.stats.arrived++; ai.goal = null; ai.route = null; trip(c); }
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
  // at the end of the trip: stopped at the spot
  const G1 = ai.goal, ds1 = toGoal(ai, g);
  if (ds1 !== null && ds1 < 1.6 && Math.abs(c.speed) < 0.5) {
    G1.done = true; D.st = 'hold'; D.holdT = null; c.blink = 0; TR.stats.arrived++;
    if (G1.cb) { try { G1.cb(c); } catch (e) { if (TR.errs++ < 5) console.error('HeistTraffic arrival', e); } }
    if (c.ai) V.drive(c, 0, 0, true, dt);
    return;
  }
  if (D.blinkT > 0) { D.blinkT -= dt; if (D.blinkT <= 0) c.blink = 0; }
  else if (D.st === 'pullover' || D.st === 'arrive') c.blink = 1;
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
  // (looking past the end of this piece of road: round a bend the offset carries on (going round roadworks, pulling
  // in to the kerb, passing); through a crossing it's the plain lane of the road out)
  if (tAlong < g.len - g.lane || D.st === 'overtake') { tx = ai.prev.x + g.ux * tAlong - g.uz * lat; tz = ai.prev.z + g.uz * tAlong + g.ux * lat; }
  else { const k = Math.max(0, tAlong - g.len + g.lane * 0.6), l2 = g.lane2 + (g.jn ? 0 : D.off); tx = ai.next.x + g.vx2 * k - g.vz2 * l2; tz = ai.next.z + g.vz2 * k + g.vx2 * l2; }
  const s = V.steer(c, tx, tz, v, dt, { noReverse: true, vCap: v });
  // wedged (against a kerb, a prop, a wall): wanting to go, nothing in front, not moving: back off with the wheel
  // turned the other way, then try again
  if (D.unstick > 0) { D.unstick -= dt; V.drive(c, -0.8, D.unstickS, false, dt); return; }
  if (v > 2 && spd < 0.5 && !(see.lead && see.leadGap < 7) && D.st !== 'stopline' && D.st !== 'yield' && D.st !== 'box') D.wedgeT = (D.wedgeT || 0) + dt;
  else D.wedgeT = 0;
  if (D.wedgeT > 2.5 && roomBehind(c) > 5) { D.wedgeT = 0; D.unstick = 1.0; D.unstickS = s.steer >= 0 ? -1 : 1; TR.stats.unwedged = (TR.stats.unwedged || 0) + 1; note('#' + c.id + ' unwedges (' + D.st + ', lat ' + Math.round(g.lat * 10) / 10 + ' off ' + Math.round(D.off * 10) / 10 + ', ' + (ai.goal ? ai.goal.kind : 'no goal') + (c.v ? ', ' + c.v.vtype : '') + ' at ' + Math.round(c.pos.x) + ',' + Math.round(c.pos.z) + ')'); }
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
    const D = c.ai.drv; if (D.still < 6 || D.revT > 0 || D.st === 'uturn' || D.st === 'stopline' || D.st === 'hold' || D.st === 'pullout') continue;
    // follow who waits for whom
    const seen = new Set([c]); let k = D.waits, n = 0, ring = false;
    while (k && n < 14) { if (seen.has(k)) { ring = k === c || seen.has(k); break; } seen.add(k); k = k.ai && k.ai.drv ? k.ai.drv.waits : null; n++; }
    if (ring && k) {
      // a ring: the one in it with the most room behind backs up and lets the others go
      const ringCars = []; let r = k, m = 0; do { ringCars.push(r); r = r.ai && r.ai.drv ? r.ai.drv.waits : null; m++; } while (r && r !== k && m < 14);
      const room = (o) => { const fx = -Math.sin(o.h), fz = -Math.cos(o.h); let best = 12; for (const q of HX.cars) { if (q === o) continue; const rx = q.pos.x - o.pos.x, rz = q.pos.z - o.pos.z, ah = rx * fx + rz * fz, sd = Math.abs(rx * fz - rz * fx); if (ah < 0 && sd < 2.4) best = Math.min(best, -ah); } return best; };
      const mover = ringCars.filter((o) => o.ai && o.ai.drv).sort((a, b) => room(b) - room(a))[0];
      // (the same stand-off again soon after: it backs up further each time)
      if (mover && mover.ai.drv.revT <= 0) { const MD = mover.ai.drv; MD.ringN = HX.time - (MD.ringAt || -99) < 20 ? (MD.ringN || 1) + 1 : 1; MD.ringAt = HX.time; MD.revT = Math.min(6, 1.6 * MD.ringN); MD.goT = 0; for (const o of ringCars) if (o !== mover && o.ai && o.ai.drv) o.ai.drv.goT = 3.5; TR.stats.deadlocks++; note('ring of ' + ringCars.length + ' broken by #' + mover.id); }
      continue;
    }
    // a queue at a jammed crossing for a long time: take another way out
    if (D.st === 'box' && D.still > 14) { c.ai.after = null; c.ai.afterOf = null; D.still = 0; TR.stats.rerouted++; }
  }
  // last resort: stuck a minute or more, nowhere near a camera: quietly taken away (never in view)
  for (const c of cars) {
    const D = c.ai.drv; if (D.still < 75 || c.evt || D.st === 'hold') continue;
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
    HX.TRAFFIC = { drive: (c, dt) => { try { drive(c, dt); } catch (e) { if (TR.errs++ < 5) console.error('HeistTraffic.drive ' + (e && e.message) + ' | ' + JSON.stringify({ id: c && c.id, kind: c && c.kind, vtype: c && c.v && c.v.vtype, pol: !!(c && c.ai && c.ai.pol), mode: c && c.ai && c.ai.mode, hasNext: !!(c && c.ai && c.ai.next), hasPrev: !!(c && c.ai && c.ai.prev) }) + ' | ' + (e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' ') : '')); V.drive(c, 0, 0, true, dt); } }, stats: TR.stats, log: TR.log, PERS,
      works: TR.works, scenes: TR.scenes, busStops: TR.busStops, worksPos, density, crowd, model, parkFill, trip, sendTo, pullOver, release, holdFor, roadPoint, routeFrom, kerbFree, kerbLat, spotBlocked, worksZone, hour: hourNow,
      driver: (c) => c.ai ? (c.ai.drv || (c.ai.drv = driver(c))) : null, setGoal, throughTrip, parkTrip, busTrip,
      driverOf: (c) => { if (!(c.ai && c.ai.drv)) return null; const D = c.ai.drv, s = D.seen || {}, l = s.lead;
        return { temper: D.name, state: D.st, goal: c.ai.goal ? c.ai.goal.kind || 'goal' : null, route: c.ai.route ? c.ai.route.length : 0, still: Math.round(D.still * 10) / 10, off: Math.round(D.off * 10) / 10, blockT: Math.round(D.blockT), noPass: Math.round(D.noPassT || 0),
          lead: l ? { id: l.id, kind: s.leadKind, gap: Math.round(s.leadGap * 10) / 10, st: l.ai && l.ai.drv ? l.ai.drv.st : l.ai ? l.ai.mode : 'none', still: Math.round(stillFor(l)), human: l.seats ? human(l) : false, at: l.pos ? [Math.round(l.pos.x), Math.round(l.pos.z)] : null } : null,
          oncoming: (s.oncoming || []).length, leftBlock: isFinite(s.leftBlock) ? Math.round(s.leftBlock) : null, box: s.box ? s.box.id : null, exitJam: !!s.exitJam }; } };
  },
  ready(){ V = HX.VEH; if (!V || !V.steer || !V.phys) { HX.TRAFFIC = null; console.warn('HeistTraffic: the vehicle module is missing; the old traffic drives'); } },
  frame(hx, dt){
    if (!HX.TRAFFIC || !HX.G || !HX.G.host) return;
    TR.pass -= dt;
    if (TR.pass <= 0) { TR.pass = 1; try { deadlockPass(); } catch (e) { if (TR.errs++ < 5) console.error('HeistTraffic.deadlocks', e); } }
    TR.life -= dt;
    if (TR.life <= 0 && !(V && V.noSpawn)) {
      TR.life = 2;
      try {
        pullOuts();
        // drivers without a trip (spawned by older code, knocked off theirs) get one now and then
        for (const c of HX.cars) if (c.ai && c.ai.mode === 'cruise' && c.ai.drv && !c.ai.goal && !c.evt && !c.ai.wander && c.ai.drv.st === 'drive' && Math.random() < 0.15) { c.ai.wander = HX.time; trip(c); }
        for (const c of HX.cars) if (c.ai && c.ai.wander && HX.time - c.ai.wander > 40) c.ai.wander = 0;
      } catch (e) { if (TR.errs++ < 5) console.error('HeistTraffic.life', e); }
    }
    // what isn't a traffic car (parked, abandoned, yours) stood still how long: for the drivers asking
    for (const c of HX.cars) if (!(c.ai && c.ai.drv)) c._trStill = Math.abs(c.speed || 0) < 0.4 ? (c._trStill || 0) + dt : 0;
    if (dt > 0) { const k = Math.min(1, dt * 8); for (const list of [HX.cars, HX.npcs, HX.G.players]) for (const o of list) { const q = o.pos; if (!q) continue; if (o._lpx !== undefined) { const vx = (q.x - o._lpx) / dt, vz = (q.z - o._lpz) / dt; if (Math.abs(vx) < 90 && Math.abs(vz) < 90) { o._tvx = (o._tvx || 0) + (vx - (o._tvx || 0)) * k; o._tvz = (o._tvz || 0) + (vz - (o._tvz || 0)) * k; } } o._lpx = q.x; o._lpz = q.z; } }
    for (const n of HX.npcs) n._trStill = n.vel && Math.hypot(n.vel.x, n.vel.z) < 0.3 ? (n._trStill || 0) + dt : 0;
  },
  get stats(){ return TR.stats; }
};
})();
