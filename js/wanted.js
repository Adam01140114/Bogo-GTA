// Bogo GTA: the wanted director. window.HeistWanted (HX.WANTED) decides what the escape run turns into and when;
// the existing systems still do all of it (see WANTED.md):
//  - heat: a continuous value (0..9 while climbing; the level is floor(heat) + 1, ten levels); it rises with time
//    (most of it, so a careful driver climbs too) and with play (near misses, takedowns, smashing, jumps, big
//    crashes, surviving an encounter), each source capped over ten seconds so nothing can be farmed
//  - the level: js/run.js reads it (HX.RUN.level) and everything already follows that (js/police.js: speed,
//    roles, how many; js/chaos.js: which units; js/pursuit.js: the wave)
//  - the budget: what the police on you cost (a patrol car 1, a SWAT truck 3, a tank 5...) against what the level
//    allows; js/police.js asks (want()) before it adds one, js/chaos.js asks (pick()) which kind fits
//  - encounters: structured chances picked for where you are (downtown, the suburbs, farmland, forest, industrial,
//    a highway), placed by the police's own fair spawning, with cooldowns, a cost and a clean-up; rare ones
//    (the Juggernaut, the Pocket Rocket, the Dozer, the Ice Cream Patrol) now and then from level 5-6
//  - pressure: how intense it is right now (units close, hits, damage, boxed in), separate from the level;
//    pacing: anticipation, action, climax, breathing room, renewed pressure; it never touches your car
//  - presentation: the heat bar under the stars, the level card, a sting, the radio, the music (generated, in
//    layers that follow the level and the pressure), milestones, the end screen; difficulty modes; the F8 panel;
//    local telemetry (localStorage only)
(function(){
'use strict';

let HX = null, T = null;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;
const now = () => performance.now();
const LS = (() => { try { return window.localStorage; } catch (e) { return null; } })();
const lsGet = (k, d) => { try { const v = LS && LS.getItem(k); return v === null || v === undefined ? d : JSON.parse(v); } catch (e) { return d; } };
const lsSet = (k, v) => { try { if (LS) LS.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } };
// gameplay randomness (encounters, picks) is its own seeded stream: a cosmetic effect never moves it
function mulberry(a){ return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ================================================================ configuration (seconds, levels, budget points)
const CFG = {
  version: 1,
  levels: 10,
  // when each level arrives on time alone with "classic" (s). Play brings them sooner: the time share is the part
  // of the heat that comes from time, so a run with no near misses at all takes 1/timeShare as long
  arrive: [0, 25, 60, 100, 145, 195, 250, 310, 375, 450],
  timeShare: 0.8,
  // heat from play, in levels (a level is 1.0): and at most this much per source, and in all, every 10 s
  play: { nearMiss: 0.03, closeCall: 0.05, takedown: 0.12, smash: 0.012, smashBig: 0.03, bigCrash: 0.03, jump: 0.04, encounter: 0.1, fast: 0.004 },
  playCap: { each: 0.12, all: 0.25, window: 10 },
  // the budget each level allows (classic), and what each kind costs (the aircraft too)
  budget: [3, 5, 8, 11, 15, 22, 28, 36, 48, 60],
  cost: { police: 1, pbike: 1, inter: 2, suv: 2, swat: 3, jeep: 3, tank: 5, heli: 4, ship: 6, juggernaut: 6, pocket: 2, dozer: 5, icecop: 3 },
  // where a kind fits (multipliers on js/chaos.js's own mix for the level) and when a substitution may happen
  context: {
    downtown: { pbike: 1.5, swat: 0.6, tank: 0.6, jeep: 0.7 }, city: { pbike: 1.3 },
    suburb: { inter: 1.2 }, industrial: { swat: 1.5, jeep: 1.2 }, farm: { jeep: 1.8, suv: 1.4, pbike: 0.6, inter: 1.3 }, forest: { jeep: 1.8, suv: 1.5, pbike: 0.5 },
    highway: { inter: 2.2, suv: 1.4, pbike: 0.7, swat: 0.8 }
  },
  // encounters: the gap between them by level (s, classic), how many at once (by level), and when they hold off
  encGap: [30, 26, 22, 20, 18, 16, 15, 14, 13, 12],
  encMax: [1, 1, 1, 1, 2, 2, 2, 2, 3, 3],
  encHoldPressure: 0.7,       // no new encounter while the pressure is over this
  rareMul: 1,                 // rare encounter weights (x; Mayhem raises it)
  // pressure: what counts (weights) and the bands
  pressure: { units: 0.38, close: 0.15, hits: 0.2, damage: 0.15, boxed: 0.15, encounters: 0.06, high: 0.75, low: 0.35, rise: 2.2, fall: 0.6 },
  // pacing: a climax (a takedown, a rollover, a blast close by, sustained top pressure) is followed by breathing
  // room (s), when the budget shrinks (x) and nothing new is started; anticipation is the last share of a level
  pacing: { breathe: [6, 10], breatheBudget: 0.65, highFor: 7, climaxHold: 2.5, anticipate: 0.86, lowHpGap: 1.6 },
  // past the top: a new act every so long (s), a little more budget each (bounded), and different leanings
  postMax: { every: 75, budgetStep: 3, budgetMax: 9 },
  // the stars-and-points milestones
  milestones: { firstLevels: [3, 6, 10], maxFor: [60, 180, 300], points: { level: 150, max: 300, record: 250, rare: 200 } },
  card: { hold: 2.4 },
  music: { volume: 0.2, tempo: [100, 104, 110, 114, 118, 122, 126, 130, 134, 140] }
};
// difficulty modes: heat speed, budget, encounter frequency, rare weight, the pursuit preset (js/pursuit.js), the
// level a run starts at
const MODES = {
  relaxed:  { name: 'Relaxed', heat: 0.7, budget: 0.8, enc: 0.7, rare: 1, pursuit: 'relaxed', start: 0, desc: 'Slower climb, fewer surprises' },
  classic:  { name: 'Classic', heat: 1, budget: 1, enc: 1, rare: 1, pursuit: 'arcade', start: 0, desc: 'The intended run' },
  hardcore: { name: 'Hardcore', heat: 1.3, budget: 1.15, enc: 1.25, rare: 1.2, pursuit: 'hard', start: 0, desc: 'Faster, harder, less breathing room' },
  mayhem:   { name: 'Mayhem', heat: 1.8, budget: 1.3, enc: 1.6, rare: 3, pursuit: 'chaos', start: 2, desc: 'Straight into the madness' }
};
// the ten chapters (what the level brings; js/chaos.js and js/police.js do the bringing)
const CHAPTERS = [
  ['Local trouble', 'A couple of patrol cars'], ['Growing attention', 'Backup and bikes'], ['Major pursuit', 'Air support, faster units'],
  ['Citywide emergency', 'Interceptors and roadblocks'], ['Extreme pursuit', 'Spike strips, heavy hitters'], ['SWAT', 'Armoured trucks that ram'],
  ['Special forces', 'Black SUVs, and they shoot'], ['The army', 'Jeeps with guns, mines on the road'], ['Tanks and gunships', 'Shells and rockets'],
  ['Absolute mayhem', 'Everything. Good luck']
];
const ACTS = [
  ['Act II: Heavy metal', { heavy: 2, convoy: 2, dozer: 3, juggernaut: 2 }], ['Act III: Air superiority', { air: 3, interceptors: 1.5 }],
  ['Act IV: Roadblock city', { roadblock: 3, spikes: 2, construction: 2 }], ['Act V: Prototypes', { juggernaut: 4, pocket: 4, dozer: 3, icecop: 3 }],
  ['Act VI: Swarm', { bikeSwarm: 3, patrolPair: 2, ambush: 2 }]
];

// ================================================================ state
const W = {
  on: false, heat: 0, level: 1, maxLevel: 1, t: 0, levelT: 0, frozen: false, mode: 'classic', seed: 0, rng: Math.random,
  pressure: 0, pRaw: 0, pTerms: {}, highT: 0, phase: 'build', phaseT: 0, breatheUntil: -1, climaxT: -99, anticipated: 0,
  play: [], hits: [], arrivals: [], timeAt: [], enc: [], encT: 0, encSeq: 0, cool: {}, history: [], rejected: {}, lastReject: '',
  maxT: 0, act: 0, actT: 0, budgetOverride: 0, encOff: false, ctx: { district: '?', road: '?', t: -9 },
  run: null, msRun: new Set(), err: 0, seenRare: new Set(), stats: { transitions: 0, encStarted: 0, encDone: 0, encCancelled: 0, breathers: 0, climaxes: 0 }
};
const mode = () => MODES[W.mode] || MODES.classic;
const G = () => HX.G;
const running = () => !!(HX.RUN && HX.RUN.active && G() && G().step === 'run');
const me = () => { const g = G(); return g ? g.players.find((p) => !p.remote && !p.bot && !p.down) || g.players.find((p) => !p.bot) || g.players[0] : null; };
const myCar = () => { const p = me(); return p ? p.car || null : null; };
const focusPos = () => { const p = me(); return p ? (p.car ? p.car.pos : p.pos) : null; };
const polUnits = () => HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave' && c.ai.mode !== 'patrol');
const vt = (c) => (c && c.v && c.v.vtype) || 'police';
const isMine = (car) => !!(car && car.seats && car.seats.some((i) => i !== null && i !== undefined && G().players[i] && !G().players[i].bot));

// ================================================================ heat
// the rate on time alone at the level the heat is in now (levels a second)
function timeRate(){
  const L = clamp(Math.floor(W.heat), 0, CFG.levels - 2), a = CFG.arrive;
  return CFG.timeShare / Math.max(5, a[L + 1] - a[L]) * mode().heat;
}
// heat from play, capped: per source and all together, over the window
function gain(src, amt){
  if (!W.on || W.frozen || !(amt > 0) || !G().host) return 0;
  const t = W.t, win = CFG.playCap.window;
  while (W.play.length && t - W.play[0][0] > win) W.play.shift();
  let mine = 0, all = 0; for (const [, s, a] of W.play) { all += a; if (s === src) mine += a; }
  const got = Math.max(0, Math.min(amt * mode().heat, CFG.playCap.each - mine, CFG.playCap.all - all));
  if (got <= 0) return 0;
  W.play.push([t, src, got]);
  addHeat(got, src);
  return got;
}
function addHeat(h, why){
  if (W.level >= CFG.levels) { W.heat = Math.max(W.heat, CFG.levels - 1); return; }
  W.heat = clamp(W.heat + h, 0, CFG.levels - 1);
  levelCheck(why);
}
// the level follows the heat: once per level crossed (state first, then the presentation); a jump over several
// is one change (from, to) and one card that says so
function levelCheck(why){
  const lv = clamp(Math.floor(W.heat + 1e-9) + 1, 1, CFG.levels);
  if (lv <= W.level) return;
  const from = W.level;
  W.level = lv; W.maxLevel = Math.max(W.maxLevel, lv); W.levelT = 0; W.anticipated = 0;
  for (let k = from + 1; k <= lv; k++) W.arrivals[k] = W.t;
  W.stats.transitions++;
  if (W.run) W.run.levels.push([Math.round(W.t * 10) / 10, lv]);
  try { HX.fire('wantedlevel', { from, to: lv, heat: W.heat, why: why || 'time', skipped: lv - from - 1 }); } catch (e) { /* listeners never stop it */ }
  present(from, lv, why);
  if (why !== 'start') milestoneLevel(lv);           // (Mayhem's starting level is no achievement)
}
function debugScore(score){
  // (js/run.js debugAdd: the tests ask for a level by score; the old score table says which)
  const LV = HX.RUN && HX.RUN.LV || [0]; let lv = 1; for (let k = 0; k < LV.length; k++) if (score >= LV[k]) lv = k + 1;
  setLevel(lv);
}
function setLevel(lv){ lv = clamp(lv | 0, 1, CFG.levels); if (lv <= W.level) { W.heat = Math.max(W.heat, lv - 1); return; } W.heat = Math.max(W.heat, lv - 1); levelCheck('set'); }

// ================================================================ pressure: how intense it is right now (0..1)
function pressureTick(dt){
  const car = myCar(), P = CFG.pressure, pos = focusPos(); if (!pos) return;
  let u = 0, closest = 1e9;
  const MASS = { swat: 1.6, tank: 2.2, jeep: 1.3, suv: 1.2, juggernaut: 2, dozer: 1.8, pbike: 0.6, pocket: 0.8 };
  for (const c of HX.cars) {
    if (!(c.ai && c.ai.pol) || c.wreck || c.ai.mode === 'leave') continue;
    const d = hyp(c.pos.x - pos.x, c.pos.z - pos.z); if (d > 75) continue;
    u += (1 - d / 75) * (MASS[vt(c)] || 1); closest = Math.min(closest, d);
  }
  while (W.hits.length && W.t - W.hits[0] > 4) W.hits.shift();
  const hp01 = car && car.maxHp ? clamp(car.hp / car.maxHp, 0, 1) : 1;
  const spd = car ? Math.abs(car.speed || 0) : 5;
  W.slowT = spd < 4 && u > 0.6 ? (W.slowT || 0) + dt : 0;
  const air = (HX.CHAOS && HX.CHAOS.air ? HX.CHAOS.air.length : 0) + (HX.POL && HX.POL.state && HX.POL.state.heli ? 1 : 0);
  const terms = {
    units: Math.min(1, u / 4.5) * P.units,
    close: (closest < 14 ? 1 - closest / 14 : 0) * P.close,
    hits: Math.min(1, W.hits.length / 3) * P.hits,
    damage: (1 - hp01) * P.damage,
    boxed: Math.min(1, W.slowT / 2) * P.boxed,
    encounters: Math.min(1, (W.enc.length + air * 0.5) / 3) * P.encounters
  };
  let raw = 0; for (const k in terms) raw += terms[k];
  W.pTerms = terms; W.pRaw = clamp(raw, 0, 1);
  const k = W.pRaw > W.pressure ? P.rise : P.fall;
  W.pressure += (W.pRaw - W.pressure) * (1 - Math.exp(-k * dt));
}

// ================================================================ pacing
function pacingTick(dt){
  const P = CFG.pacing, t = W.t;
  W.phaseT += dt;
  if (W.pressure > CFG.pressure.high) W.highT += dt; else W.highT = Math.max(0, W.highT - dt * 2);
  // sustained top pressure is a climax too
  if (W.highT > P.highFor && W.phase !== 'climax' && W.phase !== 'breathe') climax('pressure');
  if (W.phase === 'climax' && t - W.climaxT > P.climaxHold) setPhase('breathe');
  if (W.phase === 'breathe' && t > W.breatheUntil) setPhase('renew');
  if (W.phase === 'renew' && W.phaseT > 10) setPhase('build');
  if (W.phase === 'build' && (W.pressure > 0.45 || W.enc.length)) setPhase('action');
  if (W.phase === 'action' && W.pressure < 0.3 && !W.enc.length && W.phaseT > 4) setPhase('build');
  // anticipation: the last stretch of a level (the bar fills and pulses, the radio, a riser in the music)
  const frac = W.heat - Math.floor(W.heat);
  if (W.level < CFG.levels && frac > P.anticipate && W.anticipated < W.level) { W.anticipated = W.level; try { HX.fire('wantedsoon', { level: W.level + 1 }); } catch (e) { /* nothing */ } radio('soon'); Music.riser(); }
}
function setPhase(p){
  if (W.phase === p) return;
  W.phase = p; W.phaseT = 0;
  if (p === 'breathe') { const r = CFG.pacing.breathe; W.breatheUntil = W.t + r[0] + W.rng() * (r[1] - r[0]); W.stats.breathers++; if (W.run) W.run.breathers++; }
  try { HX.fire('wantedphase', { phase: p }); } catch (e) { /* nothing */ }
}
function climax(why){
  if (W.phase === 'breathe' || W.t - W.climaxT < 12) return;
  W.climaxT = W.t; W.stats.climaxes++; if (W.run) W.run.climaxes.push([Math.round(W.t), why]);
  setPhase('climax');
}

// ================================================================ the budget
const costOf = (c) => CFG.cost[vt(c)] !== undefined ? CFG.cost[vt(c)] : 1;
function budget(){
  const L = W.level, b = CFG.budget[L - 1] * mode().budget;
  const post = L >= CFG.levels ? Math.min(CFG.postMax.budgetMax, W.act * CFG.postMax.budgetStep) : 0;
  const breathe = W.phase === 'breathe' ? CFG.pacing.breatheBudget : 1;
  return W.budgetOverride || (b + post) * breathe;
}
function used(units){
  let u = 0; for (const c of units || polUnits()) u += costOf(c);
  if (HX.POL && HX.POL.state && HX.POL.state.heli) u += CFG.cost.heli;
  if (HX.CHAOS && HX.CHAOS.air) u += HX.CHAOS.air.length * CFG.cost.ship;
  return u;
}
// js/police.js: how many units it may keep (its own target, held to what the budget can pay for)
function want(units, target){
  if (!W.on) return target;
  const left = budget() - used(units);
  if (left < 1) { reject('budget'); return Math.min(target, units.length); }
  return target;
}
// js/chaos.js: which kind to send. Its own choice for the level stands, unless the place or the budget argues: the
// level's mix (js/chaos.js MIX) is re-weighted for where you are (a highway: interceptors, from level 3; farmland
// and forest: jeeps and SUVs; downtown: bikes) and for what's left in the budget, and the choice is kept with
// the odds the place gives it, otherwise drawn again from the re-weighted mix
const keyOfKind = (kind) => { const n = kind.split(':')[1] || 'police'; return n === 'bike' ? 'pbike' : n; };
const kindOfKey = (k) => k === 'police' ? 'police' : k === 'pbike' ? 'police:bike' : 'police:' + k;
function pick(units, kind){
  if (!W.on || W.pickOff) return kind;
  const key = keyOfKind(kind); if (key === 'tank') return kind;
  const lv = W.level, M = HX.CHAOS && HX.CHAOS.MIX ? HX.CHAOS.MIX[Math.min(10, lv)] || [] : [];
  let pol = 1; const mix = []; for (const [k, w] of M) { mix.push([k, w]); pol -= w; } if (pol > 0.01) mix.push(['police', pol]);
  const ctx = context(), cm = Object.assign({}, CFG.context[ctx.district] || {}, ctx.road === 'highway' ? CFG.context.highway : {});
  if (ctx.road === 'highway' && lv >= 3 && !mix.some(([k]) => k === 'inter')) mix.push(['inter', 0.25]);
  // (a heavier unit may go up to 2 over what's left: otherwise the cheap patrol cars fill every gap first and the
  //  level's SWAT trucks and jeeps never fit - the full suite caught level 6 sending no SWAT at all)
  const left = budget() - used(units), fits = (k) => (CFG.cost[k] || 1) <= Math.max(1, left) + (left >= 1 ? 2 : 0) + 0.01;
  const ws = mix.map(([k, w]) => [k, fits(k) ? w * (cm[k] || 1) : 0]);
  const tw = ws.reduce((a, it) => a + it[1], 0);
  if (tw <= 0) return 'police';
  const own = ws.find(([k]) => k === key), base = mix.find(([k]) => k === key);
  const keep = own && base ? Math.min(1, (own[1] / tw) / Math.max(0.01, base[1])) : 0;
  if (keep > 0 && W.rng() < keep) return kind;
  let r = W.rng() * tw; for (const [k, w] of ws) { r -= w; if (r <= 0) { if (k !== key) W.history.push([Math.round(W.t), 'swap ' + key + '>' + k + ' (' + ctx.district + '/' + ctx.road + ')']); return kindOfKey(k); } }
  return kind;
}
function reject(why){ W.rejected[why] = (W.rejected[why] || 0) + 1; W.lastReject = why; }

// ================================================================ where you are
function context(){
  if (W.t - W.ctx.t < 1) return W.ctx;
  const pos = focusPos(); W.ctx.t = W.t;
  if (!pos) return W.ctx;
  let district = 'city', road = 'off';
  try { if (HX.ENDLESS) district = HX.ENDLESS.districtAt(pos.x, pos.z); } catch (e) { /* the classic world */ }
  try {
    if (HX.roads && HX.roads.nearestRoad) { const r = HX.roads.nearestRoad(pos.x, pos.z); if (r && r.d < (r.e.half || 7) + 4) road = r.e.kind === 'highway' || (r.e.speed || 0) >= 20 ? 'highway' : r.e.kind || 'street'; }
  } catch (e) { /* no roads yet */ }
  W.ctx.district = district; W.ctx.road = road;
  return W.ctx;
}
const TOWN = (c) => c.district === 'downtown' || c.district === 'city' || c.district === 'suburb';
const OPEN = (c) => c.district === 'farm' || c.district === 'forest';
const FAST = (c) => c.road === 'highway' || c.road === 'country';

// ================================================================ special units (rare, from level 5-6)
// each is a police unit of an existing kind (its AI, siren, crew), changed: a body, a size, its own physics
// (js/vehicles.js STATS: juggernaut, pocket, dozer, icecop) - a different problem, never just a stronger one
const SPECIAL = {
  // a monster cruiser: an armoured truck half as big again. Heavy, tall, slowish; shoves everything; can tip
  juggernaut: { base: 'police:swat', scale: 1.35, name: 'The Juggernaut', line: 'Control, is that... the Juggernaut? Who signed that out?' },
  // a tiny, very fast patrol car: catches anything, bounces off everything
  pocket: { base: 'police', scale: 0.62, name: 'The Pocket Rocket', line: 'Pocket units deployed. Do not laugh at them, they hate that.' },
  // the industrial unit: a truck with a plough. Barely 22 m/s and nothing stops it
  dozer: { base: 'traffic:truck:0', scale: 1, name: 'The Dozer', blade: true, line: 'Dispatch, the public works unit is joining. With the plough.' },
  // the ice cream van, requisitioned and souped up. With the jingle
  icecop: { base: 'traffic:icecream:0', scale: 1, name: 'The Ice Cream Patrol', bar: true, jingle: true, line: 'Unit 99, the ice cream van is NOT a pursuit vehicle. Oh, it is now.' }
};
function makeSpecial(c, key){
  const S0 = SPECIAL[key]; if (!c || !S0 || !c.v) return c;
  const v = c.v, s = S0.scale;
  if (s !== 1) { v.group.scale.setScalar(s); const d = v.dims || { hl: 2.3, hw: 1.0 }; v.dims = { hl: +(d.hl * s).toFixed(2), hw: +(d.hw * s).toFixed(2) }; }
  if (S0.blade) {
    const m = new T.MeshStandardMaterial({ color: new T.Color(0xf2c230).convertSRGBToLinear(), roughness: 0.6, flatShading: true });
    const blade = new T.Mesh(new T.BoxGeometry(2.9, 1.1, 0.25), m); blade.position.set(0, 0.75, -(v.dims ? v.dims.hl : 3.7) - 0.45); blade.rotation.x = -0.25; blade.castShadow = true; v.body.add(blade);
    const arm = new T.Mesh(new T.BoxGeometry(1.2, 0.18, 0.9), new T.MeshStandardMaterial({ color: 0x2a2c30 })); arm.position.set(0, 0.55, -(v.dims ? v.dims.hl : 3.7) - 0.05); v.body.add(arm);
    const d = v.dims || { hl: 3.7, hw: 1.22 }; v.dims = { hl: d.hl + 0.55, hw: Math.max(d.hw, 1.45) };
  }
  if (S0.bar || S0.blade) {
    // a light bar (red and blue, with the siren flash the police cars have)
    const y = S0.blade ? 3.2 : 2.85;
    const r = new T.Mesh(new T.BoxGeometry(0.55, 0.16, 0.3), new T.MeshBasicMaterial({ color: 0xff2a2a })), b = new T.Mesh(new T.BoxGeometry(0.55, 0.16, 0.3), new T.MeshBasicMaterial({ color: 0x2a5aff }));
    r.position.set(-0.32, y, 0.2); b.position.set(0.32, y, 0.2); v.body.add(r); v.body.add(b);
    c._bar = [r, b];
  }
  v.vtype = key; c.special = key; c.ph = null;           // (physics from its own stats, next tick)
  c.svc = 'police';
  return c;
}
function specialFrame(dt){
  for (const c of HX.cars) {
    if (!c.special) continue;
    if (c._bar) { const on = Math.floor(W.t * 6) % 2 === 0; c._bar[0].visible = on; c._bar[1].visible = !on; }
    if (SPECIAL[c.special].jingle && !c.wreck) { c._jT = (c._jT || 0) - dt; const pos = focusPos(); if (c._jT <= 0 && pos && hyp(c.pos.x - pos.x, c.pos.z - pos.z) < 70) { c._jT = 3.2; jingle(c); } }
  }
}
function jingle(c){
  if (!HX.tone) return;
  const n = [659, 784, 880, 784, 659, 587, 659];
  n.forEach((f, i) => HX.tone(f, 0.16, { type: 'triangle', vol: 0.05, delay: i * 0.17 }));
}

// ================================================================ encounters
// { id, name, min, weight, cost, cool (s), ok(ctx) -> weight multiplier (0: not here), start(ctx) -> { units, props } | null, rare }
function placeUnits(list, o){
  const P = window.HeistPolice && window.HeistPolice.debug && window.HeistPolice.debug.place;
  if (!P) return [];
  const out = [];
  for (const k of list) { const c = P(k, o); if (c) out.push(c); }
  return out;
}
const lvKind = (a, b, c) => W.level >= 8 ? a : W.level >= 7 ? b : c;
const ENC = [
  { id: 'patrolPair', name: 'Patrol pair', min: 1, weight: 3, cost: 2, cool: 20, ok: () => 1,
    start: () => ({ units: placeUnits(['police', 'police'], { ahead: true, dmin: 90, dmax: 210 }) }), line: 'Two units coming at them head on.' },
  { id: 'bikeSwarm', name: 'Bike swarm', min: 2, weight: 2, cost: 3, cool: 40, ok: (c) => TOWN(c) ? 1.4 : 0.6,
    start: () => ({ units: placeUnits(['police:bike', 'police:bike', 'police:bike'], { ahead: false, dmin: 95, dmax: 200 }) }), line: 'Bike units, swarm them. Go.' },
  { id: 'construction', name: 'Roadworks', min: 2, weight: 1.6, cost: 1, cool: 45, ok: (c) => c.road === 'off' ? 0 : TOWN(c) || c.district === 'industrial' ? 1.2 : 0.6, start: construction, line: 'Works crew on the road ahead, units go round.' },
  { id: 'interceptors', name: 'Interceptors', min: 3, weight: 2.5, cost: 4, cool: 45, ok: (c) => FAST(c) ? 2 : c.district === 'downtown' ? 0.2 : 0.7,
    start: () => ({ units: placeUnits(['police:inter', 'police:inter'], { ahead: false, dmin: 110, dmax: 230 }) }), line: 'Highway units on it. Nobody outruns those.' },
  { id: 'air', name: 'Air support', min: 3, weight: 1.2, cost: 4, cool: 90, ok: () => HX.POL && HX.POL.state && !HX.POL.state.heli ? 1 : 0,
    start: () => { const D = window.HeistPolice && window.HeistPolice.debug; if (D && D.heli) D.heli(); return { units: [], air: true }; }, line: 'Air support inbound.' },
  { id: 'roadblock', name: 'Roadblock', min: 4, weight: 2, cost: 3, cool: 40, ok: (c) => c.road === 'off' ? 0 : 1,
    start: () => { const D = window.HeistPolice && window.HeistPolice.debug, S = HX.POL && HX.POL.state, n0 = S ? S.blocks.length : 0; if (D && D.block) D.block(false); return S && S.blocks.length > n0 ? { units: [], block: true } : null; }, line: 'Roadblock up ahead. Box them in.' },
  { id: 'ambush', name: 'Ambush', min: 4, weight: 2, cost: 4, cool: 45, ok: (c) => c.district === 'downtown' || c.district === 'city' ? 1.6 : 0.6,
    start: () => ({ units: placeUnits([lvKind('police:suv', 'police:suv', 'police'), 'police'], { ahead: true, dmin: 70, dmax: 140 }) }), line: 'Units in position at the next junction.' },
  { id: 'offroad', name: 'Off-road unit', min: 4, weight: 1.5, cost: 4, cool: 50, ok: (c) => OPEN(c) ? 2.5 : c.district === 'downtown' ? 0 : 0.3,
    start: () => ({ units: placeUnits([lvKind('police:jeep', 'police:suv', 'police:bike'), lvKind('police:jeep', 'police:suv', 'police')], { ahead: true, dmin: 100, dmax: 220 }) }), line: 'They are going cross country. Send something that can follow.' },
  { id: 'spikes', name: 'Spike strip', min: 5, weight: 1.5, cost: 2, cool: 45, ok: (c) => c.road === 'off' ? 0 : 1,
    start: () => { const D = window.HeistPolice && window.HeistPolice.debug, S = HX.POL && HX.POL.state, n0 = S ? S.blocks.length : 0; if (D && D.block) D.block(true); return S && S.blocks.length > n0 ? { units: [], block: true } : null; }, line: 'Stingers down. Steer them onto it.' },
  { id: 'heavy', name: 'Heavy hitter', min: 5, weight: 1.8, cost: 5, cool: 50, ok: (c) => c.district === 'industrial' ? 1.6 : c.district === 'downtown' ? 0.5 : 1,
    start: () => ({ units: placeUnits([W.level >= 8 ? 'police:jeep' : 'police:swat'], { ahead: true, dmin: 110, dmax: 220 }) }), line: 'Heavy unit rolling. Stay out of its way.' },
  { id: 'convoy', name: 'Convoy', min: 6, weight: 1.2, cost: 8, cool: 90, ok: (c) => FAST(c) || c.road === 'street' ? (FAST(c) ? 1.6 : 0.8) : 0,
    start: () => ({ units: placeUnits(['police:swat', 'police', lvKind('police:suv', 'police:suv', 'police:inter'), 'police'], { ahead: true, dmin: 130, dmax: 260 }) }), line: 'Convoy inbound, four units. Make a wall.' },
  // the rare ones
  { id: 'pocket', name: 'The Pocket Rocket', rare: true, min: 5, weight: 0.45, cost: 4, cool: 240, ok: (c) => TOWN(c) ? 1.3 : 0.7, start: () => special('pocket', 2) },
  { id: 'juggernaut', name: 'The Juggernaut', rare: true, min: 6, weight: 0.35, cost: 6, cool: 240, ok: (c) => c.district === 'downtown' ? 0.4 : 1.2, start: () => special('juggernaut', 1) },
  { id: 'dozer', name: 'The Dozer', rare: true, min: 6, weight: 0.4, cost: 5, cool: 240, ok: (c) => c.district === 'industrial' ? 3 : c.district === 'downtown' ? 0.3 : 0.6, start: () => special('dozer', 1) },
  { id: 'icecop', name: 'The Ice Cream Patrol', rare: true, min: 6, weight: 0.3, cost: 3, cool: 300, ok: (c) => c.district === 'suburb' || c.district === 'city' ? 1.6 : 0.5, start: () => special('icecop', 1) }
];
const ENC_BY = Object.fromEntries(ENC.map((e) => [e.id, e]));
function special(key, n){
  const S0 = SPECIAL[key], list = []; for (let k = 0; k < n; k++) list.push(S0.base);
  const units = placeUnits(list, { ahead: true, dmin: 110, dmax: 230 });
  for (const c of units) makeSpecial(c, key);
  if (units.length) radioRaw(S0.line);
  return { units };
}
// a stretch of roadworks on your road ahead: cones, barriers, jersey barriers, a skip and crates (all of it the
// destruction system's props: it moves and breaks by the usual rules), clearly marked from a distance
function construction(){
  const car = myCar(); if (!car || !HX.props || !HX.roads || !HX.roads.nearestRoad) return null;
  const sp = Math.max(8, Math.abs(car.speed || 0)), fx = -Math.sin(car.h), fz = -Math.cos(car.h);
  const ax = car.pos.x + fx * Math.max(110, sp * 4.5), az = car.pos.z + fz * Math.max(110, sp * 4.5);
  const r = HX.roads.nearestRoad(ax, az); if (!r || r.d > 20) return null;
  const e = r.e, ux = (e.b.x - e.a.x) / e.len, uz = (e.b.z - e.a.z) / e.len, half = e.half || 7, lane = e.lane || 3.5;
  // the near lane closes: a taper of cones, a barrier line, the works themselves
  const s = (ux * fx + uz * fz) >= 0 ? 1 : -1, dx = ux * s, dz = uz * s, rx = -dz, rz = dx, side = -1;
  const P = (along, lat) => [r.x + dx * along + rx * lat * side, r.z + dz * along + rz * lat * side];
  const props = [], add = (k, a, l, yaw, o) => { const [x, z] = P(a, l); if (HX.ENDLESS && HX.ENDLESS.wetAt(x, z)) return; const h = HX.props.add(k, x, z, yaw, o || {}); if (h) props.push(h); };
  const yaw = Math.atan2(dx, dz);
  for (let i = 0; i < 6; i++) add('cone', -18 + i * 3, half - 0.6 - i * (lane / 6), 0);
  for (let i = 0; i < 3; i++) add('barrier', -1 + i * 1.8, lane * 0.55, yaw + Math.PI / 2);
  add('jersey', 6, lane * 0.6, yaw); add('jersey', 9.2, lane * 0.6, yaw);
  add('dumpster', 14, lane * 0.7, yaw + Math.PI / 2); add('crates', 18, lane * 0.4, yaw); add('boxes', 20.5, lane * 0.9, yaw);
  if (W.level >= 6 && W.rng() < 0.6) add('redBarrel', 16, lane * 0.95, 0);
  for (let i = 0; i < 4; i++) add('cone', 22 + i * 3, lane * 0.1, 0);
  if (props.length < 6) { for (const h of props) HX.props.remove(h); return null; }
  return { units: [], props, at: { x: r.x, z: r.z } };
}
function encTick(dt){
  // the ones on the go: done when their units are gone (wrecked, left, far behind) or their time is up
  const pos = focusPos();
  for (let i = W.enc.length - 1; i >= 0; i--) {
    const e = W.enc[i]; e.age += dt;
    const live = e.units.filter((c) => HX.cars.includes(c) && !c.wreck);
    const far = pos && e.at ? hyp(pos.x - e.at.x, pos.z - e.at.z) > 320 : false;
    const done = e.units.length ? !live.length || live.every((c) => pos && hyp(c.pos.x - pos.x, c.pos.z - pos.z) > 260) : e.props ? far || e.age > 120 : e.age > 25;
    if (done || e.age > 150) endEncounter(i, done ? 'done' : 'timeout');
  }
  if (!W.on || !G().host || W.encOff) return;
  W.encT -= dt * mode().enc;
  if (W.encT > 0) return;
  W.encT = 1;
  const why = holdReason();
  if (why) { reject('hold:' + why); return; }
  if (!tryEncounter()) W.encT = 3;
}
function holdReason(){
  if (W.phase === 'breathe' || W.phase === 'climax') return W.phase;
  if (W.pressure > CFG.encHoldPressure) return 'pressure';
  if (W.enc.length >= CFG.encMax[W.level - 1]) return 'max-active';
  const gap = CFG.encGap[W.level - 1] * (lowHp() ? CFG.pacing.lowHpGap : 1) * (W.phase === 'renew' ? 0.5 : 1);
  if (W.t - (W.lastEncT || -999) < gap) return 'gap';
  if (W.t < 6) return 'opening';
  return '';
}
const lowHp = () => { const c = myCar(); return !!(c && c.maxHp && c.hp / c.maxHp < 0.3); };
function eligible(ctx, all){
  // (all: the place's weights alone, cooldowns and the budget aside - what F8 and the tests compare between places)
  const left = all ? 1e9 : budget() - used();
  const actW = W.level >= CFG.levels && W.act > 0 ? ACTS[(W.act - 1) % ACTS.length][1] : {};
  const list = [];
  for (const e of ENC) {
    if (W.level < Math.max(1, e.min - (mode().start > 0 && e.rare ? 1 : 0))) continue;
    if (!all && W.t - (W.cool[e.id] || -999) < e.cool) { continue; }
    if (e.cost > left + 0.01) { continue; }
    if (!all && lowHp() && (e.cost >= 5 || e.rare) && W.enc.length) continue;
    const m = e.ok(ctx); if (!(m > 0)) continue;
    const w = e.weight * m * (e.rare ? CFG.rareMul * mode().rare : 1) * (actW[e.id] || 1) * (!all && W.enc.some((x) => x.id === e.id) ? 0.2 : 1);
    list.push([e, w]);
  }
  return list;
}
function tryEncounter(forceId){
  const ctx = context();
  let list = forceId ? [[ENC_BY[forceId], 1]] : eligible(ctx);
  if (!list.length || !list[0][0]) { reject('none-eligible'); return false; }
  for (let tries = 0; tries < 3 && list.length; tries++) {
    let tw = 0; for (const [, w] of list) tw += w;
    let r = W.rng() * tw, pick = list[0];
    for (const it of list) { r -= it[1]; if (r <= 0) { pick = it; break; } }
    const e = pick[0];
    let res = null; try { res = e.start(ctx); } catch (er) { console.warn('wanted encounter ' + e.id, er); }
    if (res && ((res.units && res.units.length) || res.props || res.air || res.block)) { beginEncounter(e, res, ctx); return true; }
    reject('placement:' + e.id);
    W.cool[e.id] = W.t - e.cool + 8;                   // (try it again a little later, not straight away)
    list = list.filter((x) => x !== pick);
  }
  return false;
}
function beginEncounter(e, res, ctx){
  const pos = focusPos();
  const it = { id: e.id, name: e.name, seq: ++W.encSeq, units: res.units || [], props: res.props || null, at: res.at || (pos ? { x: pos.x, z: pos.z } : null), age: 0, level: W.level, ctx: ctx.district + '/' + ctx.road, rare: !!e.rare };
  for (const c of it.units) { c.ai.enc = it.seq; }
  W.enc.push(it); W.cool[e.id] = W.t; W.lastEncT = W.t;
  W.stats.encStarted++;
  W.history.push([Math.round(W.t), 'start ' + e.id + ' (' + it.ctx + ')']); if (W.history.length > 60) W.history.shift();
  if (W.run) { W.run.enc[e.id] = (W.run.enc[e.id] || 0) + 1; }
  if (e.line && !e.rare) radioRaw(e.line);
  if (e.rare) rareFound(e);
  try { HX.fire('encounter', { type: 'start', id: e.id, name: e.name, seq: it.seq, rare: !!e.rare, ctx: it.ctx, units: it.units.length }); } catch (er) { /* nothing */ }
}
function endEncounter(i, how){
  const e = W.enc[i]; W.enc.splice(i, 1);
  if (e.props) for (const h of e.props) { try { HX.props.remove(h); } catch (er) { /* gone already */ } }
  if (how === 'done') { W.stats.encDone++; if (running() && e.units.length) gain('encounter', CFG.play.encounter); }
  else W.stats.encCancelled++;
  W.history.push([Math.round(W.t), how + ' ' + e.id]);
  try { HX.fire('encounter', { type: how === 'done' ? 'complete' : 'cancel', id: e.id, seq: e.seq }); } catch (er) { /* nothing */ }
}
function clearEncounters(){ while (W.enc.length) endEncounter(W.enc.length - 1, 'cancel'); }

// ================================================================ past the top: acts
function postMaxTick(dt){
  if (W.level < CFG.levels) return;
  W.maxT += dt; W.actT += dt;
  if (W.actT >= CFG.postMax.every) {
    W.actT = 0; W.act++;
    const a = ACTS[(W.act - 1) % ACTS.length];
    card('★ ' + a[0], 'The chase changes shape. It does not let up.', true);
    radio('act');
    try { HX.fire('wantedact', { act: W.act, name: a[0] }); } catch (e) { /* nothing */ }
  }
  for (const s of CFG.milestones.maxFor) if (W.maxT >= s) milestone('max' + s, 'Survived ' + (s >= 60 ? s / 60 + ' min' : s + ' s') + ' at the top level', CFG.milestones.points.max);
}

// ================================================================ milestones (once a run; "first ever" kept in the browser)
function msKey(){ return 'bogo.wanted.ms.' + W.mode; }
function milestone(id, text, pts, first){
  if (W.msRun.has(id)) return false;
  W.msRun.add(id);
  const all = lsGet(msKey(), {}), isFirst = !all[id];
  if (isFirst) { all[id] = Date.now(); lsSet(msKey(), all); }
  if (W.run) W.run.ms.push(id);
  if (HX.RUN && HX.RUN.active && pts) HX.RUN.award(pts, 'Milestone', null, { plain: true, silent: true });
  toast((isFirst || first ? 'FIRST TIME: ' : '') + text + (pts ? '  +' + pts : ''));
  try { HX.fire('milestone', { id, text, first: isFirst }); } catch (e) { /* nothing */ }
  return true;
}
function milestoneLevel(lv){
  for (const L of CFG.milestones.firstLevels) if (lv >= L) milestone('level' + L, 'Reached wanted level ' + L, CFG.milestones.points.level);
}
function rareFound(e){
  const seen = lsGet('bogo.wanted.rare', {}), first = !seen[e.id];
  if (first) { seen[e.id] = Date.now(); lsSet('bogo.wanted.rare', seen); }
  W.seenRare.add(e.id);
  card('RARE  ' + e.name, first ? 'Never seen this one before' : 'It\'s back', true);
  if (first) milestone('rare:' + e.id, 'Discovered ' + e.name, CFG.milestones.points.rare, true);
}

// ================================================================ presentation: the card, the bar, toasts, the radio
let UI = null;
function uiInit(){
  if (UI) return UI;
  const st = document.createElement('style');
  st.textContent =
    '#wdCard{position:fixed;left:50%;top:92px;transform:translate(-50%,-10px);z-index:31;pointer-events:none;text-align:center;opacity:0;transition:opacity .25s,transform .35s;font:800 22px/1.2 system-ui,sans-serif;color:#fff3d6;text-shadow:0 2px 0 #1b1408,0 0 14px rgba(0,0,0,.55)}' +
    '#wdCard.on{opacity:1;transform:translate(-50%,0)}#wdCard small{display:block;font:600 14px system-ui,sans-serif;color:#ffe08a;margin-top:2px}#wdCard.rare{color:#9ff0ff}#wdCard.rare small{color:#d8f8ff}' +
    '#wdToast{position:fixed;left:50%;bottom:118px;transform:translateX(-50%);z-index:31;pointer-events:none;font:700 14px system-ui,sans-serif;color:#ffe08a;background:rgba(20,16,10,.55);padding:5px 12px;border-radius:10px;opacity:0;transition:opacity .3s}#wdToast.on{opacity:1}' +
    '.wdBar{position:absolute;right:16px;top:40px;width:176px;height:5px;border-radius:3px;background:rgba(0,0,0,.35);overflow:hidden;pointer-events:none}' +
    '.wdBar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#ffd23f,#ff8a3c);transition:width .25s}.wdBar.hot i{background:linear-gradient(90deg,#ff8a3c,#ff3a2a)}.wdBar.soon i{animation:wdPulse .5s ease-in-out infinite alternate}' +
    '.wdBar.max i{width:100%!important;background:linear-gradient(90deg,#ff3a2a,#ff9a3c,#ff3a2a);background-size:200% 100%;animation:wdFlow 1.2s linear infinite}' +
    '.wdRec{position:absolute;right:16px;top:48px;font:600 11px system-ui,sans-serif;color:rgba(255,240,210,.7);pointer-events:none;text-shadow:0 1px 0 #000}' +
    '.wdGlow{position:absolute;right:6px;top:2px;width:200px;height:40px;border-radius:20px;pointer-events:none;background:radial-gradient(closest-side,rgba(255,60,40,.45),rgba(255,60,40,0));opacity:0;transition:opacity .4s}' +
    'body.touch .wdBar{top:90px;width:130px}body.touch .wdRec{top:98px}body.touch .wdGlow{top:56px}.right .wdBar,.right .wdRec{right:16px}' +
    '@keyframes wdPulse{from{filter:brightness(1)}to{filter:brightness(1.8)}}@keyframes wdFlow{from{background-position:0 0}to{background-position:200% 0}}' +
    '#wdEnd{margin-top:8px;display:grid;gap:3px;font-size:14px}#wdEnd b{color:#ffe08a}' +
    '.wdModes{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:10px 0 2px}.wdModes button{font-size:13px;padding:6px 10px}.wdModes button.on{background:var(--cream,#f6ecd8);color:#2a2520}.wdModeDesc{font-size:12px;opacity:.75;text-align:center}' +
    '#wdDbg{position:fixed;left:8px;bottom:8px;z-index:61;background:rgba(10,12,16,.88);color:#e8f0e0;font:11px/1.35 ui-monospace,Menlo,monospace;padding:8px 10px;border-radius:8px;max-width:520px;white-space:pre-wrap}#wdDbg button,#wdDbg select{font:11px system-ui;margin:2px}';
  document.head.appendChild(st);
  const cardEl = document.createElement('div'); cardEl.id = 'wdCard'; document.body.appendChild(cardEl);
  const toastEl = document.createElement('div'); toastEl.id = 'wdToast'; document.body.appendChild(toastEl);
  UI = { card: cardEl, toast: toastEl, cardT: 0, toastT: 0, bars: new Map(), toasts: [] };
  return UI;
}
function card(title, sub, rare){
  const U = uiInit(); U.card.innerHTML = title + (sub ? '<small>' + sub + '</small>' : ''); U.card.className = 'on' + (rare ? ' rare' : ''); U.cardT = CFG.card.hold;
}
function toast(text){ const U = uiInit(); U.toasts.push(text); if (U.toasts.length > 4) U.toasts.shift(); }
// a level change: the card (a jump over several says so), a sting, the radio (js/radio.js's own 'level' line comes
// from js/run.js's event), the music moves up
function present(from, to, why){
  const ch = CHAPTERS[to - 1] || ['Wanted level ' + to, ''];
  card('★ ' + to + '  ' + ch[0], (why === 'start' ? mode().name + ': straight in.  ' : to - from > 1 ? 'Straight past ' + (from + 1) + (to - from > 2 ? '-' + (to - 1) : '') + '!  ' : '') + ch[1]);
  Music.sting(to);
}
function hudTick(dt){
  const U = uiInit();
  if (U.cardT > 0) { U.cardT -= dt; if (U.cardT <= 0) U.card.className = U.card.className.replace('on', '').trim(); }
  if (U.toastT > 0) { U.toastT -= dt; if (U.toastT <= 0) U.toast.className = ''; }
  else if (U.toasts.length) { U.toast.textContent = U.toasts.shift(); U.toast.className = 'on'; U.toastT = 2.6; }
  const g = G(), inRun = g.step === 'run' && HX.RUN && HX.RUN.active && g.phase === 'play';
  const lv = HX.RUN ? HX.RUN.level | 0 : 1, heat = g.host ? W.heat : (W.netHeat !== undefined ? W.netHeat : lv - 1);
  const rec = W.recLevel || 0;
  for (const p of g.players) {
    if (p.remote || p.bot || !p.hud || !p.hud.el) continue;
    let b = U.bars.get(p);
    if (!b) {
      const el = document.createElement('div'); el.className = 'wdBar'; el.innerHTML = '<i></i>';
      const rc = document.createElement('div'); rc.className = 'wdRec';
      const gl = document.createElement('div'); gl.className = 'wdGlow';
      p.hud.el.appendChild(gl); p.hud.el.appendChild(el); p.hud.el.appendChild(rc); b = { el, i: el.firstChild, rc, gl, sig: '' }; U.bars.set(p, b);
    }
    b.el.style.display = b.rc.style.display = b.gl.style.display = inRun ? '' : 'none';
    if (!inRun) continue;
    const frac = lv >= CFG.levels ? 1 : clamp(heat - (lv - 1), 0, 1);
    const cls = 'wdBar' + (lv >= 6 ? ' hot' : '') + (lv >= CFG.levels ? ' max' : '') + (frac > CFG.pacing.anticipate && lv < CFG.levels ? ' soon' : '');
    const sig = cls + Math.round(frac * 100) + ':' + rec + ':' + Math.round((g.host ? W.pressure : W.netP || 0) * 10);
    if (sig === b.sig) continue; b.sig = sig;
    b.el.className = cls; b.i.style.width = (frac * 100).toFixed(1) + '%';
    b.rc.textContent = rec > lv ? 'record ★' + rec : '';
    b.gl.style.opacity = clamp(((g.host ? W.pressure : W.netP || 0) - 0.45) * 1.6, 0, 0.85).toFixed(2);
  }
}
function radio(kind){ const R = window.HeistRadio; if (R && R.say) { try { R.say(kind, true); } catch (e) { /* nothing */ } } }
function radioRaw(text){ const R = window.HeistRadio; if (R && R.sayLine) { try { R.sayLine(text); } catch (e) { /* nothing */ } } }

// ================================================================ music: generated, in layers (no files)
// A minor loop (Am F C G), sixteen steps a bar. Layers come in with the level: a pad and a bass, then hats, then
// the kick and snare, then an arpeggio, then stabs, and at the top its own lead. Breathing room thins it out;
// the pressure opens the filter and adds hats. Levelling up plays a sting; the run ending, a falling cadence.
const Music = (() => {
  let ctx = null, out = null, filt = null, on = true, step = 0, nextT = 0, timer = null, lv = 1, pr = 0, breathe = false, bars = 0, enabled = true;
  const CH = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];            // Am F C G (midi)
  const LEAD = [76, 74, 72, 71, 72, 74, 76, 79, 77, 76, 74, 72, 74, 71, 72, 69];
  const f = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function ready(){
    const AC = HX.AC; if (!AC || !AC.ctx || !AC.master) return false;
    if (ctx) return true;
    ctx = AC.ctx; out = ctx.createGain(); out.gain.value = 0;
    filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 2400; filt.Q.value = 0.7;
    out.connect(filt); filt.connect(AC.master);
    return true;
  }
  function note(m, t, d, type, vol, dest){
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f(m);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + d);
    o.connect(g); g.connect(dest || out); o.start(t); o.stop(t + d + 0.05);
  }
  function noise(t, d, vol, freq, type){
    const AC = HX.AC; if (!AC.noise) return;
    const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = AC.noise; b.type = type || 'highpass'; b.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + d); s.connect(b); b.connect(g); g.connect(out); s.start(t, Math.random() * 0.5); s.stop(t + d + 0.02);
  }
  function kick(t, vol){ const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.22); o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.25); }
  function schedule(){
    if (!ctx) return;
    const bpm = CFG.music.tempo[clamp(lv, 1, 10) - 1] + (pr > 0.7 ? 4 : 0), sd = 60 / bpm / 4;
    while (nextT < ctx.currentTime + 0.18) {
      const t = nextT, s = step % 16, ch = CH[Math.floor(step / 16) % 4], thin = breathe;
      // pad (early and breathing): the chord, softly
      if (s === 0 && (lv <= 3 || thin)) for (const m of ch) note(m, t, sd * 15, 'triangle', 0.035);
      // bass: quarters early, eighths from 3, sixteenths-ish drive from 8
      if ((lv < 3 ? s % 4 === 0 : lv < 8 ? s % 2 === 0 : s % 2 === 0 || s % 4 === 3)) note(ch[0] - 24, t, sd * 1.8, 'sawtooth', 0.07);
      // hats from 2 (more with the pressure)
      if (lv >= 2 && (s % 2 === 0 || (pr > 0.55 && !thin))) noise(t, 0.04, s % 4 === 2 ? 0.05 : 0.03, 7000);
      // kick and snare from 3 (thin: kick only)
      if (lv >= 3) { if (s === 0 || s === 8 || (lv >= 5 && !thin && (s === 4 || s === 12))) kick(t, 0.32); if (!thin && (s === 4 || s === 12)) noise(t, 0.14, 0.12, 1800, 'bandpass'); }
      // arpeggio from 5
      if (lv >= 5 && !thin) note(ch[s % 3] + (lv >= 8 ? 24 : 12), t, sd * 0.9, 'square', 0.022);
      // stabs from 8
      if (lv >= 8 && !thin && (s === 0 || s === 6 || s === 10)) for (const m of ch) note(m + 12, t, sd * 1.5, 'sawtooth', 0.02);
      // the top level's own lead
      if (lv >= 10 && !thin && s % 2 === 0) note(LEAD[(s / 2 + (Math.floor(step / 16) % 2) * 8) % 16], t, sd * 1.8, 'square', 0.03);
      nextT += sd; step++; if (s === 15) bars++;
    }
  }
  return {
    get on(){ return on && enabled; }, set enabled(v){ enabled = !!v; lsSet('bogo.music', enabled); if (out && !enabled) out.gain.setTargetAtTime(0, ctx.currentTime, 0.2); }, get enabled(){ return enabled; },
    init(){ enabled = lsGet('bogo.music', true) !== false; },
    start(){ if (!enabled || !ready()) return; step = 0; bars = 0; nextT = ctx.currentTime + 0.1; out.gain.setTargetAtTime(CFG.music.volume, ctx.currentTime, 0.6); if (!timer) timer = setInterval(() => { try { schedule(); } catch (e) { /* audio never stops the game */ } }, 50); },
    stop(fade){ if (timer) { clearInterval(timer); timer = null; } if (out && ctx) out.gain.setTargetAtTime(0, ctx.currentTime, fade || 0.3); },
    set(level, pressure, br){
      lv = level; pr = pressure; breathe = br;
      const fq = breathe ? 900 : Math.round((1800 + pressure * 3000 + level * 120) / 100) * 100;
      if (filt && ctx && fq !== this._fq) { this._fq = fq; filt.frequency.setTargetAtTime(fq, ctx.currentTime, 0.5); }
    },
    sting(level){ if (!enabled || !ready()) return; const t = ctx.currentTime + 0.02, base = 57 + (level >= 6 ? 3 : 0); [0, 4, 7, 12, 16].forEach((d, i) => note(base + d, t + i * 0.07, 0.4, 'square', 0.05, filt)); noise(t + 0.35, 0.6, 0.08, 4000); },
    riser(){ if (!enabled || !ready()) return; const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(900, t + 1.6); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.03, t + 1.4); g.gain.exponentialRampToValueAtTime(0.0008, t + 1.7); o.connect(g); g.connect(filt); o.start(t); o.stop(t + 1.8); },
    end(good){ if (!ready()) return; this.stop(0.15); if (!enabled) return; const t = ctx.currentTime + 0.1; (good ? [69, 72, 76, 81] : [76, 72, 69, 64, 57]).forEach((m, i) => note(m, t + i * 0.16, 0.7, 'triangle', 0.06, filt)); },
    get state(){ return { lv, pr, breathe, bars, running: !!timer }; }
  };
})();

// ================================================================ difficulty modes: the pick screen and the pause screen
function modesUi(){
  const mk = (where) => {
    const host = document.querySelector(where); if (!host || host.querySelector('.wdModes')) return;
    const row = document.createElement('div'); row.className = 'wdModes';
    row.innerHTML = Object.keys(MODES).map((k) => `<button class="btn ghost" data-mode="${k}">${MODES[k].name}</button>`).join('');
    const desc = document.createElement('div'); desc.className = 'wdModeDesc';
    const btns = host.querySelector('.btns');           // (above the buttons, where it's seen before Go)
    if (btns) { host.insertBefore(row, btns); host.insertBefore(desc, btns); } else { host.appendChild(row); host.appendChild(desc); }
    const paint = () => { row.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === W.mode)); desc.textContent = 'Difficulty: ' + mode().name + ' - ' + mode().desc + (where.indexOf('pause') >= 0 ? ' (next run)' : ''); };
    row.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; setMode(b.dataset.mode, where.indexOf('pause') >= 0); for (const f of MODES_PAINT) f(); });
    MODES_PAINT.push(paint); paint();
  };
  mk('#pickScr .card'); mk('#pauseScr .card');
}
const MODES_PAINT = [];
function setMode(m, later){ if (!MODES[m]) return; W.modeNext = m; lsSet('bogo.difficulty', m); if (!later || !running()) W.mode = m; }

// ================================================================ the end of a run: the screen, the record, telemetry
function endHtml(){
  if (W.on) runEnd();
  if (!W.run) return '';
  const r = W.run, rec = lsGet('bogo.wanted.best.' + W.mode, { level: 0, t: 0 });
  const enc = Object.entries(r.enc).map(([id, n]) => (ENC_BY[id] ? ENC_BY[id].name : id) + (n > 1 ? ' x' + n : '') + (ENC_BY[id] && ENC_BY[id].rare ? ' (rare!)' : '')).join(', ');
  const D = HX.DESTR && HX.DESTR.stats;
  const mm = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  return '<div id="wdEnd">' +
    '<span>' + mode().name + ' · reached <b>★' + W.maxLevel + ' ' + (CHAPTERS[W.maxLevel - 1] || [''])[0] + '</b>' + (r.newLevelRecord ? ' <b>(a new record!)</b>' : rec.level ? ' · record ★' + rec.level : '') + '</span>' +
    (W.maxT > 1 ? '<span>Time at the top level: <b>' + mm(W.maxT) + '</b>' + (W.act ? ' · up to ' + ACTS[(W.act - 1) % ACTS.length][0].split(':')[0] : '') + '</span>' : '') +
    (r.levels.length ? '<span>Levels: ' + r.levels.slice(0, 10).map(([t, l]) => '★' + l + ' ' + mm(t)).join(' · ') + '</span>' : '') +
    (enc ? '<span>Encounters: ' + enc + '</span>' : '') +
    (r.ms.length ? '<span>Milestones: ' + r.ms.length + '</span>' : '') +
    (D ? '<span>Things broken: ' + D.breaks + (D.rolls ? ' · rollovers: ' + D.rolls : '') + (D.booms ? ' · drums gone up: ' + D.booms : '') + '</span>' : '') +
    '<span style="opacity:.75">Enter or R: run again</span></div>';
}
function runStart(){
  W.mode = W.modeNext || lsGet('bogo.difficulty', 'classic'); if (!MODES[W.mode]) W.mode = 'classic';
  W.on = true; W.t = 0; W.levelT = 0; W.heat = mode().start; W.level = 1; W.maxLevel = 1; W.frozen = false; W.pressure = 0; W.pRaw = 0; W.highT = 0;
  W.phase = 'build'; W.phaseT = 0; W.breatheUntil = -1; W.climaxT = -99; W.anticipated = 0; W.play.length = 0; W.hits.length = 0;
  W.arrivals = [0, 0]; W.timeAt = new Array(CFG.levels + 1).fill(0); clearEncounters(); W.encT = 4; W.lastEncT = -999; W.cool = {}; W.history.length = 0; W.rejected = {};
  W.maxT = 0; W.act = 0; W.actT = 0; W.msRun.clear(); W.seenRare.clear(); W.budgetOverride = 0; W.wrecked0 = 0; W.rolled = false;
  W.recLevel = lsGet('bogo.wanted.best.' + W.mode, { level: 0 }).level || 0;
  const qs = new URLSearchParams(location.search);
  W.seed = +(qs.get('encseed') || 0) || ((G().runSeed || 1) * 2654435761 ^ W.mode.length * 97) >>> 0;
  W.rng = mulberry(W.seed);
  W.run = { at: Date.now(), seed: G().runSeed || 0, encSeed: W.seed, mode: W.mode, cfg: CFG.version, vehicle: (myCar() && myCar().model) || '?', levels: [], enc: {}, ms: [], breathers: 0, climaxes: [], highP: 0, fps: {}, hits: 0, end: null };
  // the pursuit's own preset follows the difficulty (js/pursuit.js)
  const PU = window.HeistPursuit; if (PU && PU.applyPreset) { try { PU.applyPreset(mode().pursuit); } catch (e) { /* nothing */ } }
  if (W.heat > 0) levelCheck('start');
  Music.start();
  if (UI) { UI.card.className = ''; UI.cardT = 0; UI.toasts.length = 0; }
}
function runEnd(why){
  if (!W.on) return;
  W.on = false; clearEncounters();
  const r = W.run; if (!r) return;
  r.end = { t: Math.round(W.t), why: why || (G().fail || '?'), level: W.maxLevel, maxT: Math.round(W.maxT), pressure: Math.round(W.pressure * 100) / 100, phase: W.phase, lastEnc: W.history.length ? W.history[W.history.length - 1][1] : '' };
  const rec = lsGet('bogo.wanted.best.' + W.mode, { level: 0, t: 0 });
  if (W.maxLevel > (rec.level || 0) || (W.maxLevel === rec.level && W.t > (rec.t || 0))) { r.newLevelRecord = W.maxLevel > (rec.level || 0); lsSet('bogo.wanted.best.' + W.mode, { level: W.maxLevel, t: Math.round(W.t) }); }
  const all = lsGet('bogo.telemetry', []); all.push(r); while (all.length > 60) all.shift(); lsSet('bogo.telemetry', all);
  Music.end(W.maxLevel >= 6);
  try { HX.fire('wantedend', { level: W.maxLevel, t: W.t, why: r.end.why }); } catch (e) { /* nothing */ }
}
function telemetrySummary(){
  const all = lsGet('bogo.telemetry', []).filter((r) => r.end);
  if (!all.length) return { runs: 0 };
  const ts = all.map((r) => r.end.t).sort((a, b) => a - b), lv = {}, enc = {}, why = {};
  const arr = new Array(CFG.levels + 1).fill(0).map(() => []);
  for (const r of all) { lv[r.end.level] = (lv[r.end.level] || 0) + 1; why[r.end.why] = (why[r.end.why] || 0) + 1; for (const k in r.enc) enc[k] = (enc[k] || 0) + r.enc[k]; for (const [t, l] of r.levels) arr[l].push(t); }
  return { runs: all.length, avgT: Math.round(ts.reduce((a, b) => a + b, 0) / ts.length), medianT: ts[Math.floor(ts.length / 2)], maxLevels: lv, ends: why, encounters: enc, arrive: arr.map((a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null) };
}

// ================================================================ the F8 panel (development)
function debugTick(dt){
  if (!W.debug) { const el = document.getElementById('wdDbg'); if (el) el.remove(); return; }
  W.dbgT = (W.dbgT || 0) - dt; if (W.dbgT > 0) return; W.dbgT = 0.3;
  let el = document.getElementById('wdDbg');
  if (!el) {
    el = document.createElement('div'); el.id = 'wdDbg';
    el.innerHTML = '<div id="wdDbgT"></div><div>' +
      '<button data-a="lv+">level +</button><button data-a="heat">heat +0.5</button><button data-a="freeze">freeze</button>' +
      '<button data-a="breathe">breathe</button><button data-a="encoff">encounters on/off</button><button data-a="budget">budget x2</button><button data-a="stress">max stress</button><button data-a="sweep">1-10 sweep</button><button data-a="reset">reset run</button>' +
      '<select id="wdEnc">' + ENC.map((e) => `<option value="${e.id}">${e.name}</option>`).join('') + '</select><button data-a="force">force</button>' +
      '<select id="wdMode">' + Object.keys(MODES).map((k) => `<option value="${k}">${MODES[k].name}</option>`).join('') + '</select><button data-a="mode">set mode (next run)</button>' +
      '<input id="wdSeed" size="8" placeholder="enc seed"><button data-a="seed">seed</button><button data-a="tel">telemetry</button></div>';
    document.body.appendChild(el);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; const a = b.dataset.a;
      if (a === 'lv+') setLevel(W.level + 1);
      if (a === 'heat') addHeat(0.5, 'debug'); if (a === 'freeze') W.frozen = !W.frozen; if (a === 'breathe') climax('debug');
      if (a === 'encoff') W.encOff = !W.encOff; if (a === 'budget') W.budgetOverride = W.budgetOverride ? 0 : budget() * 2;
      if (a === 'force') tryEncounter(el.querySelector('#wdEnc').value); if (a === 'mode') setMode(el.querySelector('#wdMode').value, true);
      if (a === 'seed') { const s = +el.querySelector('#wdSeed').value; if (s) { W.seed = s; W.rng = mulberry(s); } }
      if (a === 'stress') { setLevel(10); W.budgetOverride = 90; for (const e2 of ['convoy', 'juggernaut', 'heavy', 'interceptors']) tryEncounter(e2); }
      if (a === 'sweep') { let k = W.level; const iv = setInterval(() => { if (k >= 10) { clearInterval(iv); return; } setLevel(++k); }, 1200); }
      if (a === 'reset') { const b2 = document.getElementById('retryBtn'); if (HX.retryRun) HX.retryRun(); else if (b2) b2.click(); }
      if (a === 'tel') console.log('wanted telemetry', JSON.stringify(telemetrySummary()), lsGet('bogo.telemetry', []));
    });
  }
  const D = HX.DESTR && HX.DESTR.report ? HX.DESTR.report() : null, units = polUnits(), car = myCar(), PU = window.HeistPursuit;
  const elig = eligible(context()).map(([e, w]) => e.id + ':' + w.toFixed(1)).join(' ');
  const rej = Object.entries(W.rejected).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => k + ' ' + n).join(', ');
  const nextIn = W.level >= CFG.levels ? '-' : Math.round((Math.ceil(W.heat + 1e-6) - W.heat) / Math.max(1e-4, timeRate())) + ' s';
  el.querySelector('#wdDbgT').textContent = [
    `WANTED (F8)  ${mode().name}  seed ${W.seed}  ${W.frozen ? 'FROZEN ' : ''}${W.encOff ? 'ENCOUNTERS OFF' : ''}`,
    `level ${W.level} (max ${W.maxLevel})  heat ${W.heat.toFixed(2)}  next on time alone ~${nextIn}  at this level ${Math.round(W.levelT)} s  ${W.level >= 10 ? 'act ' + W.act + ' at top ' + Math.round(W.maxT) + ' s' : ''}`,
    `pressure ${W.pressure.toFixed(2)} (raw ${W.pRaw.toFixed(2)}: ${Object.entries(W.pTerms).map(([k, v]) => k + ' ' + v.toFixed(2)).join(' ')})`,
    `phase ${W.phase} ${Math.round(W.phaseT)} s${W.phase === 'breathe' ? ' (until ' + Math.round(W.breatheUntil - W.t) + ' s)' : ''}  pursuit wave ${PU && PU.TEL ? PU.TEL.wave : '?'}`,
    `budget ${used(units).toFixed(0)}/${budget().toFixed(0)}  units ${units.length} (${Object.entries(units.reduce((m, c) => (m[vt(c)] = (m[vt(c)] || 0) + 1, m), {})).map(([k, n]) => k + ' ' + n).join(', ')})`,
    `place ${W.ctx.district}/${W.ctx.road}  active: ${W.enc.map((e) => e.id + '(' + Math.round(e.age) + 's)').join(' ') || '-'}`,
    `eligible: ${elig || '-'}`, `rejected: ${rej || '-'}`,
    `cooldowns: ${Object.entries(W.cool).map(([k, t]) => { const left = Math.round(ENC_BY[k].cool - (W.t - t)); return left > 0 ? k + ' ' + left : ''; }).filter(Boolean).join(' ') || '-'}`,
    `car ${car ? Math.round(car.hp) + '/' + car.maxHp + ' ' + Math.abs(car.speed).toFixed(0) + ' m/s ' + (car.model || '') : '-'}  bodies ${D ? D.bodies : '?'}  fps ${D ? D.fps + ' (p95 ' + D.ft.p95 + ' ms)' : '?'}  AI ms ${PU && PU.TEL && PU.TEL.aiSamples ? (PU.TEL.aiMs / PU.TEL.aiSamples).toFixed(2) : '?'}`,
    `history: ${W.history.slice(-5).map(([t, s]) => t + 's ' + s).join(' | ')}`
  ].join('\n');
}

// ================================================================ events from the rest of the game (the heat from play)
function hookEvents(){
  HX.on('nearmiss', (d) => { if (d && isMine(d.car)) gain(d.other && d.other.siren ? 'closeCall' : 'nearMiss', d.other && d.other.siren ? CFG.play.closeCall : CFG.play.nearMiss); });
  HX.on('destruct', (d) => { if (!d || d.to <= d.from || !isMine(d.by)) return; gain('smash', d.cat === 'D' || d.kind === 'tree' ? CFG.play.smashBig : CFG.play.smash); });
  HX.on('land', (d) => { if (d && isMine(d.c) && d.air > 0.8) gain('jump', CFG.play.jump); });
  HX.on('crash', (d) => {
    if (!d) return; const mine = isMine(d.a) || isMine(d.b); if (!mine) return;
    W.hits.push(W.t); if (W.run) W.run.hits++;
    if (d.impact >= 14) gain('bigCrash', CFG.play.bigCrash);
    if (d.impact >= 26) climax('crash');
  });
  HX.on('boom', (ev) => { const pos = focusPos(); if (ev && ev.pos && pos && hyp(ev.pos.x - pos.x, ev.pos.z - pos.z) < 14) climax('blast'); });
  // a police car wrecked by you: a takedown (js/juice.js judges it; the core's wreck is the signal)
  HX.on('level', () => { /* (js/run.js's echo of our level: the radio listens to it) */ });
  HX.on('start', () => { if (G().step === 'run' && G().host) runStart(); else { W.on = false; Music.stop(); } });
  HX.on('menu', () => { runEnd('quit'); W.on = false; Music.stop(); clearEncounters(); });
}

// ================================================================ network: the guest's bar and music
function netWrite(hx, x){ if (W.on && G().host) x.wd = [Math.round(W.heat * 100) / 100, Math.round(W.pressure * 100) / 100, W.phase === 'breathe' ? 1 : 0]; }
function netRead(hx, x){ if (G().host || !Array.isArray(x.wd)) return; W.netHeat = +x.wd[0] || 0; W.netP = +x.wd[1] || 0; W.netBreathe = !!x.wd[2]; }

// ================================================================ module
window.HeistWanted = {
  init(hx){
    HX = hx; T = HX.THREE;
    Music.init();
    const qs = new URLSearchParams(location.search);
    W.debug = qs.get('debug') === 'wanted';
    W.mode = lsGet('bogo.difficulty', 'classic'); if (!MODES[W.mode]) W.mode = 'classic'; W.modeNext = W.mode;
    if (qs.get('difficulty') && MODES[qs.get('difficulty')]) { W.mode = W.modeNext = qs.get('difficulty'); }
    HX.WANTED = {
      CFG, MODES, ENC, SPECIAL, CHAPTERS, ACTS,
      get on(){ return W.on; }, get level(){ return W.level; }, get heat(){ return W.heat; }, get maxLevel(){ return W.maxLevel; }, get pressure(){ return W.pressure; },
      get phase(){ return W.phase; }, get mode(){ return W.mode; }, get active(){ return W.enc.slice(); }, get stats(){ return W.stats; }, get rejected(){ return W.rejected; },
      get history(){ return W.history; }, get t(){ return W.t; }, get maxT(){ return W.maxT; }, get act(){ return W.act; }, get run(){ return W.run; }, get seed(){ return W.seed; },
      want, pick, budget, used, context, gain, addHeat, setLevel, setPhase, clearCool(){ W.cool = {}; }, resetPacing(){ W.climaxT = -999; setPhase('build'); }, restart: () => runStart(), debugScore, setMode, tryEncounter, eligible, climax, endHtml, telemetry: telemetrySummary, music: Music, makeSpecial,
      set pickOff(v){ W.pickOff = !!v; }, set frozen(v){ W.frozen = !!v; }, get frozen(){ return W.frozen; }, set encOff(v){ W.encOff = !!v; }, set budgetOverride(v){ W.budgetOverride = +v || 0; }, set debug(v){ W.debug = !!v; },
      seedRng(s){ W.seed = s >>> 0; W.rng = mulberry(W.seed); }
    };
    hookEvents();
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F8') { W.debug = !W.debug; e.preventDefault(); }
      // run again straight from the end screen
      const end = document.getElementById('endScr');
      if ((e.code === 'Enter' || e.code === 'KeyR') && end && !end.hidden && G() && G().step === 'run' && G().host) { const b = document.querySelector('#endBtns button'); if (b && /again/i.test(b.textContent)) { e.preventDefault(); b.click(); } }
    });
  },
  ready(hx){ try { modesUi(); } catch (e) { console.warn('wanted modes ui', e); } },
  frame(hx, dt){
    dt = Math.min(dt || 0, 0.1);
    const g = G(); if (!g) return;
    try {
      const play = g.phase === 'play' && !g.paused && g.step === 'run';
      const sdt = play ? dt * clamp(HX.timeScale === undefined ? 1 : HX.timeScale, 0, 1) : 0;
      if (W.on && !running() && g.phase !== 'play') runEnd();
      if (W.on && sdt > 0 && g.host) {
        W.t += sdt; W.levelT += sdt; W.timeAt[W.level] = (W.timeAt[W.level] || 0) + sdt;
        if (!W.frozen) addHeat(timeRate() * sdt, 'time');
        const car = myCar(); if (car && Math.abs(car.speed || 0) > 30) gain('fast', CFG.play.fast * sdt * 10);
        pressureTick(sdt); pacingTick(sdt); encTick(sdt); postMaxTick(sdt);
        const wr = HX.RUN && HX.RUN.summary ? HX.RUN.summary().wrecked : 0;
        if (wr > W.wrecked0) { W.wrecked0 = wr; gain('takedown', CFG.play.takedown); climax('takedown'); }
        if (car && car.tip && car.tip.over && !W.rolled) { W.rolled = true; climax('rollover'); } else if (car && !car.tip) W.rolled = false;
        if (W.run && W.pressure > CFG.pressure.high) W.run.highP += sdt;
        if (W.run && HX.DESTR && HX.DESTR.report && Math.random() < sdt) { const R = HX.DESTR.report(); (W.run.fps[W.level] = W.run.fps[W.level] || []).push(R.ft.p95); if (W.run.fps[W.level].length > 20) W.run.fps[W.level].shift(); }
      } else if (!g.host && play) { W.pressure = W.netP || 0; }
      if (play || W.on) { specialFrame(dt); Music.set(HX.RUN ? HX.RUN.level | 0 : 1, W.pressure, g.host ? W.phase === 'breathe' : !!W.netBreathe); }
      if (g.paused && Music.state.running) Music.set(1, 0, true);
      hudTick(dt); debugTick(dt);
    } catch (e) { if (W.err++ < 5) console.error('HeistWanted ' + (e && e.stack || e)); }
  },
  netWrite, netRead,
  debug: { W, CFG, Music, ENC, telemetry: telemetrySummary }
};
})();
