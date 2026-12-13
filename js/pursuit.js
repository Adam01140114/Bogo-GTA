/* Bogo GTA: the pursuit brain (js/pursuit.js) - window.HeistPursuit = { init, frame, CFG, ... }
 *
 * js/police.js drives the cars and owns the wanted level. This holds the parts of the chase that are about
 * how it *feels* rather than how it steers, so they live in one place instead of as constants scattered
 * through 1400 lines:
 *
 *   CFG         every tunable, with presets (relaxed / arcade / hard / chaos / stress)
 *   driver()    a personality per officer, from bounded ranges - nobody is the perfect driver
 *   recover()   the staged ladder out of being stuck, so nothing sits revving at a wall forever
 *   pacing()    waves: a pursuit that is loud, then lets you breathe, then comes back louder
 *   near()      the cheap spatial question "what is around this car", shared and cached per tick
 *   telemetry   what the debug overlay reads (js/police.js fills it in as it goes)
 *
 * Nothing here steers a car. police.js asks it questions and applies the answers, so this module can be
 * tuned, tested and read on its own.
 */
(function () {
'use strict';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;
let HX = null;
let rayA = null, rayB = null;        // scratch for the obstacle probe: allocating per call would churn

// ================================================================ configuration (section 26)
// One place for every number the chase is made of. Presets below change the feel without touching code.
const BASE = {
  // how many, and how often they arrive
  unitsByStar:      [0, 2, 3, 4, 6, 7],   // in the escape run, by star (1-5)
  unitsPerLevelOver4: 1.6,                // ...plus this many per level past 4
  heistUnitsByStar: [0, 2, 3, 4, 5, 6],   // the heist keeps its own, gentler table
  maxUnits:         16,                   // hard ceiling, whatever the level says
  maxMovingCars:    34,                   // the world's budget for cars that are not parked
  spawnGapRun:      [0.9, 1.8],           // seconds between reinforcements in a run (level 3+)
  spawnGapRunEarly: [1.5, 2.6],
  spawnGapHeist:    [1.4, 2.6],
  spawnMinDist:     95,                   // never closer than this, except the opening
  spawnMaxDist:     230,
  spawnSightGuard:  170,                  // never within this far of the camera's view
  openingUnits:     [1, 3],               // the run opens with this many already behind you
  openingDist:      38,                   // ...this far back
  openingTries:     24,

  // speed and grip, as a multiple of a civilian car, by level
  runSpeedPerLevel: 0.013,
  runGripPerLevel:  0.018,
  heistSpeedPerStar: 0.01,
  heistGripPerStar:  0.01,
  rubberBand:       0.10,                 // out of sight and far behind: catch up a little
  rubberBandAfter:  140,

  // when each role starts (escape-run level, or heist stars)
  roleIntercept:    2,
  rolePit:          3,
  roleRam:          4,
  pitGapHot:        5,                    // seconds between PITs across the whole force
  pitGapCold:       9,

  // personalities (section 10): bounded ranges, rolled once per driver
  driver: {
    aggression:   [0.55, 1.25],           // how hard they push, how close they sit
    reaction:     [0.10, 0.40],           // seconds before they act on something new
    precision:    [0.70, 1.05],           // steering accuracy
    braking:      [0.70, 1.20],           // confidence braking into a corner
    patience:     [0.60, 1.40],           // how long before they try something else
    recovery:     [0.70, 1.30],           // how quickly they sort themselves out
    gap:          [5, 16],                // preferred following distance (m)
  },
  // how common each sort of driver is; they shade the ranges above
  archetypes: [
    ['steady',     0.34],                 // unremarkable, competent
    ['aggressive', 0.26],                 // pushes, sometimes too hard
    ['veteran',    0.18],                 // smooth, recovers well
    ['reckless',   0.14],                 // overcooks corners; the comedy
    ['cautious',   0.08],                 // brakes early, hangs back
  ],

  // stuck detection and the ladder out of it (section 18)
  stuckSpeed:       1.6,                  // m/s that counts as "not really moving"
  stuckAfter:       1.1,                  // ...for this long, while asking for throttle
  reverseFor:       1.0,                  // stage 3: back up this long
  stageCooldown:    1.4,
  maxRecoverStages: 6,
  recycleAfter:     9,                    // seconds stuck, out of sight, before recycling the car
  rolloverTilt:     0.9,                  // radians of roll that counts as on its roof

  // separation, so they do not stack on one point (section 17)
  separation:       7.5,                  // start pushing apart inside this
  separationForce:  0.55,

  // pacing: a chase that breathes (section 13)
  pacing: {
    on:           true,
    pushFor:      [26, 40],               // seconds of pressure
    easeFor:      [7, 13],                // ...then this long to breathe
    easeUnits:    0.55,                   // units kept during a breather, as a share
    easeSpawnMul: 2.2,                    // reinforcements slow down
    minLevel:     2,                      // level 1 is already gentle
  },

  // what the player is allowed to be hit by
  maxSimultaneousPit: 1,
  telemetry:        true,
};

const PRESETS = {
  relaxed: { unitsByStar: [0, 1, 2, 3, 4, 5], runSpeedPerLevel: 0.008, roleRam: 6, pacing: { easeFor: [12, 18] } },
  arcade:  {},                                                          // the production default
  hard:    { unitsByStar: [0, 3, 4, 6, 7, 9], runSpeedPerLevel: 0.017, rolePit: 2, roleIntercept: 1 },
  chaos:   { unitsByStar: [0, 4, 6, 8, 10, 12], maxUnits: 22, runSpeedPerLevel: 0.02, rolePit: 1, roleIntercept: 1, roleRam: 2, pacing: { on: false } },
  stress:  { unitsByStar: [0, 6, 8, 10, 12, 14], maxUnits: 26, spawnGapRun: [0.4, 0.8], pacing: { on: false } },
};

const CFG = JSON.parse(JSON.stringify(BASE));
CFG.preset = 'arcade';
function applyPreset(name){
  const p = PRESETS[name]; if (!p) return false;
  const fresh = JSON.parse(JSON.stringify(BASE));
  for (const k in fresh) CFG[k] = fresh[k];
  const merge = (dst, src) => { for (const k in src) { if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) merge(dst[k] || (dst[k] = {}), src[k]); else dst[k] = src[k]; } };
  merge(CFG, p);
  CFG.preset = name;
  return true;
}

// ================================================================ telemetry (section 28)
const TEL = {
  spawnTried: 0, spawnOk: 0, spawnRejected: {},      // why a spawn was turned down
  stuck: 0, recovered: 0, recycled: 0, stages: {},
  stuckOpen: 0,            // episodes still in progress right now
  stuckWorstT: 0,          // the longest any one car has taken to get itself out
  stuckOver8: 0,           // ...and how many took longer than the 8 s target
  pitTried: 0, pitHit: 0, rams: 0, p2p: 0,            // police-on-police contacts
  aiMs: 0, aiSamples: 0, aiPeak: 0,
  wave: 'push', waveT: 0,
};
const reject = (why) => { TEL.spawnRejected[why] = (TEL.spawnRejected[why] || 0) + 1; };

// ================================================================ personalities (section 10)
const rnd = (a, b) => a + Math.random() * (b - a);
// a bounded roll, pulled toward the middle so most officers are ordinary and the extremes are rare
const roll = ([a, b]) => { const u = (Math.random() + Math.random()) / 2; return a + (b - a) * u; };

function archetype(){
  let r = Math.random(), acc = 0;
  for (const [name, w] of CFG.archetypes) { acc += w; if (r <= acc) return name; }
  return 'steady';
}
// shades applied to the rolled values, so an archetype reads in the driving rather than just in a label
const SHADE = {
  steady:     { aggression: 1.00, precision: 1.00, braking: 1.00, patience: 1.00, recovery: 1.00, gap: 1.00 },
  aggressive: { aggression: 1.28, precision: 0.94, braking: 0.85, patience: 0.75, recovery: 1.00, gap: 0.6 },
  veteran:    { aggression: 1.08, precision: 1.12, braking: 1.15, patience: 1.25, recovery: 1.35, gap: 0.85 },
  reckless:   { aggression: 1.35, precision: 0.80, braking: 0.70, patience: 0.6, recovery: 0.8, gap: 0.5 },
  cautious:   { aggression: 0.72, precision: 1.06, braking: 1.25, patience: 1.3, recovery: 1.1, gap: 1.5 },
};
function driver(){
  const kind = archetype(), sh = SHADE[kind] || SHADE.steady, D = CFG.driver;
  const d = {
    kind,
    aggression: clamp(roll(D.aggression) * sh.aggression, 0.4, 1.8),
    reaction:   clamp(roll(D.reaction) / (sh.recovery || 1), 0.05, 0.6),
    precision:  clamp(roll(D.precision) * sh.precision, 0.6, 1.15),
    braking:    clamp(roll(D.braking) * sh.braking, 0.5, 1.4),
    patience:   clamp(roll(D.patience) * sh.patience, 0.4, 1.8),
    recovery:   clamp(roll(D.recovery) * sh.recovery, 0.5, 1.6),
    gap:        clamp(roll(D.gap) * sh.gap, 3, 26),
    // a wobble each driver carries, so two cars on the same line do not trace the same arc
    bias:       rnd(-1, 1),
    phase:      rnd(0, 6.28),
  };
  return d;
}
// the steering a driver actually produces: their precision smears it, their aggression leans on the throttle
function apply(d, s, dt, t){
  if (!d) return s;
  const slop = (1 - d.precision) * 0.55;
  const wobble = slop ? Math.sin(t * 1.7 + d.phase) * slop * 0.5 + d.bias * slop * 0.35 : 0;
  return {
    thr: clamp(s.thr > 0 ? s.thr * (0.82 + d.aggression * 0.22) : s.thr, -1, 1),
    steer: clamp(s.steer * (0.9 + d.precision * 0.15) + wobble, -1, 1),
    hand: s.hand,
  };
}

// ================================================================ stuck detection and recovery (section 18)
// Stage 1 re-aims, 2 steers the other way, 3 reverses, 4 re-routes, 5 drops the role, 6 recycles the car.
// Each stage gets a go before the next; the whole thing resets the moment the car is moving again.
function recover(c, s, dt, ctx){
  const ai = c.ai, R = ai.rec || (ai.rec = { stage: 0, t: 0, cd: 0, stuckT: 0, revT: 0, total: 0 });
  const d = ai.copDrv, pat = d ? d.patience : 1, rec = d ? d.recovery : 1;
  const wantsToMove = s.thr > 0.2;
  const moving = Math.abs(c.speed) > CFG.stuckSpeed;
  const rolled = Math.abs(c.roll || 0) > CFG.rolloverTilt || Math.abs(c.tilt || 0) > CFG.rolloverTilt;

  R.cd -= dt;
  if (moving && !rolled) {
    if (R.stage) {
      TEL.recovered++; TEL.stuckOpen = Math.max(0, TEL.stuckOpen - 1);
      if (R.total > TEL.stuckWorstT) TEL.stuckWorstT = Math.round(R.total * 10) / 10;
      if (R.total > 8) TEL.stuckOver8++;
    }
    R.stuckT = 0; R.stage = 0; R.revT = 0; R.total = 0;
    return s;
  }
  if (!wantsToMove && !rolled) { R.stuckT = 0; return s; }

  R.stuckT += dt; R.total += dt;
  if (R.stuckT < CFG.stuckAfter * pat && !rolled) return s;

  // still here: step up a stage, but not faster than the cooldown
  if (R.cd <= 0 && R.stage < CFG.maxRecoverStages) {
    R.stage++; R.cd = CFG.stageCooldown / rec;
    TEL.stages[R.stage] = (TEL.stages[R.stage] || 0) + 1;
    if (R.stage === 1) { TEL.stuck++; TEL.stuckOpen++; }
    if (R.stage === 3) R.revT = CFG.reverseFor * (0.8 + Math.random() * 0.5);
    if (R.stage === 4) { ai.route = null; ai.goal = null; }                  // make the navigator think again
    if (R.stage === 5 && ai.role && ai.role !== 'chase') ai.role = 'chase';  // stop trying to PIT from a wall
  }
  if (R.revT > 0) {
    R.revT -= dt;
    // back out turning away from whatever is in front
    const away = (ai.rec.side || (ai.rec.side = Math.random() < 0.5 ? -1 : 1));
    return { thr: -1, steer: away * 0.75, hand: false };
  }
  if (R.stage >= 2) {
    // try a different line rather than the same one harder
    const away = (R.stage % 2 ? 1 : -1);
    return { thr: 0.65, steer: clamp(s.steer + away * 0.8, -1, 1), hand: false };
  }
  return s;
}
// may this car be quietly recycled? (stuck a long time, far away, nobody looking)
function recyclable(c, dist, inView){
  const R = c.ai && c.ai.rec;
  const yes = !!(R && R.stage >= CFG.maxRecoverStages && R.total > CFG.recycleAfter && dist > 90 && !inView);
  if (yes) {
    TEL.stuckOpen = Math.max(0, TEL.stuckOpen - 1);
    if (R.total > TEL.stuckWorstT) TEL.stuckWorstT = Math.round(R.total * 10) / 10;
  }
  return yes;
}

// ================================================================ prediction (section 7)
// Chasing the exact spot a car is in right now produces a tail that swings in behind and then saws left and
// right as the target corners. Aim instead at where they can be reached, bounded by what this car can
// actually do, and give each driver their own line into it so a pack does not converge on one point.
function predict(c, tc, d, dist){
  const tvx = -Math.sin(tc.h) * tc.speed, tvz = -Math.cos(tc.h) * tc.speed;
  const myS = Math.max(6, Math.abs(c.speed));
  // time to reach them at the speed this car is actually doing, capped so nobody aims at next week
  let lead = clamp(dist / myS, 0.15, 2.2);
  // a cautious driver hangs back, an aggressive one cuts the corner
  if (d) lead *= clamp(0.75 + d.aggression * 0.3, 0.6, 1.35);
  // their own line: offset across the target's path, steady per driver rather than jittering
  const rx = Math.cos(tc.h), rz = -Math.sin(tc.h);
  const off = d ? d.bias * Math.min(3.2, d.gap * 0.22) : 0;
  return { x: tc.pos.x + tvx * lead + rx * off, z: tc.pos.z + tvz * lead + rz * off, lead };
}

// ================================================================ what is in the way (section 6)
// One short ray up the road ahead, a few times a second rather than every frame. It does not identify what
// it hit - the question is only "is there something solid close in front", which is what decides whether
// flooring it is a good idea. Anything the car can break (a fence, a bin) is not in the collision world
// this asks, so it correctly reads as clear road.
function probe(c, dt){
  const P = c.ai.pr || (c.ai.pr = { t: 0, blocked: false, d: 99 });
  P.t -= dt;
  if (P.t > 0) return P;
  P.t = 0.22;
  const spd = Math.abs(c.speed);
  const reach = clamp(6 + spd * 0.55, 7, 26);
  const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
  try {
    if (!rayA && HX.V3) { rayA = new HX.V3(); rayB = new HX.V3(); }
    if (!rayA || !HX.los) { P.blocked = false; return P; }
    rayA.set(c.pos.x + fx * 1.8, 1.0, c.pos.z + fz * 1.8);
    rayB.set(c.pos.x + fx * reach, 1.0, c.pos.z + fz * reach);
    P.blocked = !HX.los(rayA, rayB);
    P.d = P.blocked ? reach : 99;
  } catch (e) { P.blocked = false; }
  return P;
}
// ease off when something solid is close ahead, by how confident this driver is on the brakes
function easeForObstacle(c, s, dt){
  const P = probe(c, dt);
  if (!P.blocked) return s;
  const d = c.ai.copDrv, conf = d ? d.braking : 1;
  // a cautious driver lifts early and fully; a reckless one barely lifts, and sometimes wears it
  const keep = clamp(0.55 / conf, 0.15, 0.95);
  return { thr: s.thr > 0 ? s.thr * keep : s.thr, steer: s.steer, hand: s.hand };
}

// ================================================================ off the road (sections 7 and 11)
// The physics has no notion of what is under a car - grip is the same on tarmac and in a field, for the
// player too, and changing that would touch every vehicle in the game. The police have their own grip
// multiplier though, so this is the honest half: how much of it each kind keeps once it leaves the road.
// A patrol sedan scrabbles, a bike is worse, the army's jeep barely notices.
const OFFROAD = { police: 0.70, inter: 0.60, pbike: 0.58, suv: 0.94, jeep: 0.97, swat: 0.80, tank: 0.92 };
const OFFROAD_AT = 7;        // metres from the nearest road before any of this applies

// How far off the road this car is, asked a couple of times a second rather than every frame.
function offRoad(c, dt){
  const O = c.ai.off || (c.ai.off = { t: 0, d: 0 });
  O.t -= dt;
  if (O.t > 0) return O.d;
  O.t = 0.4;
  try {
    const r = HX.roads && HX.roads.nearestRoad ? HX.roads.nearestRoad(c.pos.x, c.pos.z) : null;
    O.d = r ? hyp(c.pos.x - r.x, c.pos.z - r.z) : 0;
  } catch (e) { O.d = 0; }
  return O.d;
}
// the grip multiplier this car should have right now, given where it is
function gripFor(c, base, dt){
  const d = offRoad(c, dt);
  if (d < OFFROAD_AT) return base;
  const k = OFFROAD[(c.v && c.v.vtype) || 'police'];
  if (k === undefined || k >= 1) return base;
  // eases in over the first few metres rather than switching at a line
  const t = clamp((d - OFFROAD_AT) / 10, 0, 1);
  return base * (1 - (1 - k) * t);
}

// ================================================================ separation (section 17)
// a nudge away from whoever is too close, so a pack spreads over the road instead of stacking on one point
function separate(c, others, s){
  let ax = 0, az = 0, n = 0;
  for (const o of others) {
    if (o === c || o.wreck) continue;
    const dx = c.pos.x - o.pos.x, dz = c.pos.z - o.pos.z, d = hyp(dx, dz);
    if (d > CFG.separation || d < 0.001) continue;
    const w = (CFG.separation - d) / CFG.separation;
    ax += dx / d * w; az += dz / d * w; n++;
  }
  if (!n) return s;
  // turn the push into steering, in the car's own frame
  const rx = Math.cos(c.h), rz = -Math.sin(c.h);
  const lat = (ax * rx + az * rz) / n;
  return { thr: s.thr, steer: clamp(s.steer + lat * CFG.separationForce, -1, 1), hand: s.hand };
}

// ================================================================ pacing (section 13)
// A chase that is flat out forever stops reading as a chase. This runs waves: pressure, a breather, then
// back harder. It never ends the pursuit and never touches the player's controls - it only decides how
// many units the director is allowed to keep on you, and how fast replacements arrive.
const W = { wave: 'push', t: 0, next: 0, known: null };
// `sit` is what the chase currently looks like: { level, hp01, nearUnits, sinceBig }. A timer alone gives
// the same rhythm whatever is happening, so this lets the situation bring the next change forward - never
// push it back, because a breather you have earned should not be taken away.
function pacingTick(dt, sit){
  const P = CFG.pacing, level = (sit && sit.level) || 0;
  if (!P.on || level < P.minLevel) { W.wave = 'push'; W.t = 0; TEL.wave = 'push'; TEL.waveT = 0; return; }
  W.t += dt;

  let want = W.next;
  if (sit) {
    if (W.wave === 'push') {
      // a hurt car, a crowd, or something big that just happened: let them breathe sooner
      let urge = 0;
      if (sit.hp01 < 0.35) urge += 0.35;
      else if (sit.hp01 < 0.6) urge += 0.15;
      if (sit.nearUnits >= 5) urge += 0.2;
      if (sit.sinceBig < 3) urge += 0.25;
      want = W.next * clamp(1 - urge, 0.35, 1);
    } else if (sit.hp01 > 0.75 && sit.sinceBig > 6) {
      want = W.next * 0.7;       // healthy again and nothing has happened: back to it
    }
  }

  if (W.t >= want) {
    W.wave = W.wave === 'push' ? 'ease' : 'push';
    const r = W.wave === 'push' ? P.pushFor : P.easeFor;
    W.next = rnd(r[0], r[1]);
    W.t = 0;
    if (W.wave === 'push') W.known = null;        // they have you again
  }
  TEL.wave = W.wave; TEL.waveT = Math.round(Math.max(0, want - W.t) * 10) / 10;
}
// Where the police believe you are (section 15). While they are pushing, that is wherever you actually are -
// the run's premise is that they are on you. During a breather it freezes at the last place they saw you,
// so units arriving from a distance converge on somewhere you have already left. It is the difference
// between a chase letting up and a chase pretending to.
function believedPos(tc){
  if (W.wave === 'push' || !W.known) W.known = { x: tc.pos.x, z: tc.pos.z };
  return W.known;
}
const searching = () => W.wave === 'ease' && !!W.known;
const easing = () => W.wave === 'ease';
const unitScale = () => easing() ? CFG.pacing.easeUnits : 1;
const spawnScale = () => easing() ? CFG.pacing.easeSpawnMul : 1;

window.HeistPursuit = {
  init(hx){ HX = hx; hx.PURSUIT = this; },
  frame(){},
  CFG, PRESETS, applyPreset,
  driver, apply, recover, recyclable, separate, predict, probe, easeForObstacle,
  gripFor, offRoad, believedPos, searching,
  pacingTick, easing, unitScale, spawnScale,
  TEL, reject,
  resetTelemetry(){
    TEL.spawnTried = TEL.spawnOk = TEL.stuck = TEL.recovered = TEL.recycled = 0;
    TEL.pitTried = TEL.pitHit = TEL.rams = TEL.p2p = 0;
    TEL.aiMs = TEL.aiSamples = TEL.aiPeak = 0;
    TEL.spawnRejected = {}; TEL.stages = {};
  },
};
})();
