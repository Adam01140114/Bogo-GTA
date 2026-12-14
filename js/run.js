/* Bogo GTA: the escape run (js/run.js) - window.HeistRun = { init, frame, netWrite, netRead }
 *
 * Smashy Road-style: there's no losing them. From the first second the police are after you; survive as long as
 * you can while it gets crazier. Points every second (more the higher the level), and for driving like a maniac:
 * near misses at speed, smashing street furniture, big crashes, cop cars wrecked (chained into combos). The score
 * climbs through ten wanted levels (js/police.js turns them into stars, more units, the helicopter, roadblocks and
 * spikes; js/chaos.js brings SWAT, special forces, the army, tanks, a gunship and airstrikes); a run ends busted or
 * with everyone down. The best is kept in the browser.
 * HX.RUN: { active, level, score, t, hud(), summary(), start(), stop() }.
 */
(function () {
'use strict';
let HX = null;
// Score to reach each level. The gaps widen as you climb: a level is meant to be lived in, long enough that
// the company it brings becomes the thing you are dealing with, not a stage you pass through. On survival
// points alone that is roughly 110 s to level 2 and 75-90 s a level after, less when you drive like a maniac.
const LV = [0, 220, 560, 1020, 1620, 2400, 3400, 4700, 6400, 8600];
const PPS = [2, 3, 5, 7, 10, 13, 17, 22, 28, 40];                       // points a second at each level
const MAXLV = 10;                                                       // and the stars on the HUD
const NAMES = ['Patrol cars', 'Backup', 'The helicopter', 'Roadblocks', 'Spike strips', 'SWAT', 'Special forces', 'The army', 'Tanks and gunships', 'Total war'];
const SUBS = ['Patrol cars', 'Backup', 'The helicopter', 'Roadblocks', 'Spike strips', 'SWAT: armoured trucks that ram', 'Special forces: black SUVs, and they shoot',
  'The army: jeeps with guns, mines on the road', 'Tanks and a gunship: shells and rockets', 'Total war: airstrikes. Good luck'];
// wrecking the heavier units is worth more
const WRECK = { swat: [250, 'SWAT truck wrecked'], suv: [200, 'Special forces down'], jeep: [200, 'Army jeep wrecked'], tank: [600, 'Tank destroyed!'] };
const BEST = 'bogo-escape-best';
const R = { active: false, t: 0, score: 0, scoreF: 0, level: 1, best: 0, newBest: false, wrecked: 0, smashed: 0, near: 0, crashes: 0, combo: 0, comboT: 0, nearCd: new Map(), wreckSeen: new Set(), pops: [], el: null };
const fmt = (n) => Math.round(n).toLocaleString('en-US');
// (one best per difficulty: Classic keeps the old key)
const bestKey = () => { const m = HX && HX.WANTED ? HX.WANTED.mode : 'classic'; return m === 'classic' ? BEST : BEST + '-' + m; };
function loadBest(){ try { return +localStorage.getItem(bestKey()) || 0; } catch (e) { return 0; } }
function saveBest(v){ try { localStorage.setItem(bestKey(), String(Math.round(v))); } catch (e) { /* private mode */ } }
const local = () => HX.G.players.filter((p) => !p.remote && !p.bot);
const drivers = () => HX.G.players.filter((p) => !p.bot);          // (both players online: the score is shared)
// points with a combo: things in quick succession multiply (o.plain: just the points, no combo; o.silent: no pop)
function award(pts, label, at, o){
  if (!R.active) return;
  if (o && o.plain) { R.scoreF += pts; if (!o.silent) pop('+' + Math.round(pts) + ' ' + label); return; }
  R.combo = R.comboT > 0 ? Math.min(R.combo + 1, 8) : 1; R.comboT = 3;
  const k = 1 + (R.combo - 1) * 0.5, got = Math.round(pts * k);
  R.scoreF += got;
  pop('+' + got + ' ' + label + (R.combo > 1 ? '  x' + k.toFixed(1) : ''));
}
function pop(text){
  if (!R.el) return;
  R.pops.push({ text, t: 0 }); if (R.pops.length > 4) R.pops.shift();
}
function hudText(){
  // (the level itself is the row of stars top-right: index.html hudTick)
  const mm = Math.floor(R.t / 60), ss = String(Math.floor(R.t % 60)).padStart(2, '0');
  return mm + ':' + ss + ' · ' + fmt(R.score) + ' pts';
}
function start(){
  R.active = true; R.t = 0; R.score = 0; R.scoreF = 0; R.level = 1; R.newBest = false; R.wrecked = 0; R.smashed = 0; R.near = 0; R.crashes = 0;
  R.combo = 0; R.comboT = 0; R.nearCd.clear(); R.wreckSeen.clear(); R.pops.length = 0; R.best = loadBest();
}
function stop(){
  if (!R.active) return;
  R.active = false; R.score = Math.round(R.scoreF);
  if (R.score > R.best) { R.best = R.score; R.newBest = true; saveBest(R.score); }
}
function levelUp(lv){
  R.level = lv;
  try { HX.fire('level', lv); } catch (e) { /* nothing */ }
  // (js/wanted.js presents a level itself: its card, its sting)
  if (!HX.WANTED) { for (const p of local()) { try { HX.toastFor(p, 'Wanted level ' + lv, SUBS[lv - 1]); } catch (e) { /* nothing */ } } }
  try { if (HX.sfx && HX.sfx.wave && !HX.WANTED) HX.sfx.wave(); } catch (e) { /* nothing */ }
}
function tick(dt){
  const G = HX.G;
  if (!R.active || G.phase !== 'play' || G.paused) return;
  R.t += dt;
  R.scoreF += PPS[R.level - 1] * dt;
  R.comboT -= dt; if (R.comboT <= 0) R.combo = 0;
  // near misses: past another car at speed, close, without touching it
  for (const p of drivers()) {
    const c = p.car; if (!c || p.seat !== 0 || Math.abs(c.speed) < 14) continue;
    for (const o of HX.cars) {
      if (o === c || o.air || o.carried) continue;
      const dx = o.pos.x - c.pos.x, dz = o.pos.z - c.pos.z, d = Math.hypot(dx, dz); if (d > 7) continue;
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h), side = Math.abs(dx * fz - dz * fx), along = dx * fx + dz * fz;
      const k = c.id + ':' + o.id;
      if (side < 3.4 && side > 1.9 && Math.abs(along) < 2.2 && !R.nearCd.has(k) && !(c.ph && c.ph.crashT > 0)) { R.nearCd.set(k, R.t); R.near++; award(o.siren ? 35 : 15, o.siren ? 'Close call with the cops' : 'Near miss', o.pos); HX.fire('nearmiss', { car: c, other: o }); }
    }
  }
  for (const [k, t] of R.nearCd) if (R.t - t > 4) R.nearCd.delete(k);
  // cop cars wrecked
  for (const o of HX.cars) if (o.wreck && (o.kind === 'police' || o.kind === 'patrol' || o.svc === 'police') && !R.wreckSeen.has(o.id)) { R.wreckSeen.add(o.id); R.wrecked++; const w = WRECK[o.v && o.v.vtype] || [150, 'Cop car wrecked']; award(w[0], w[1], o.pos); }
  R.score = Math.round(R.scoreF);
  // the level: the wanted director's (its heat: time and play, js/wanted.js); without it, the score's
  let lv = 1;
  if (HX.WANTED && HX.WANTED.on) lv = HX.WANTED.level;
  else for (let k = 0; k < LV.length; k++) if (R.score >= LV[k]) lv = k + 1;
  if (lv > R.level) levelUp(lv);
  // the pop-ups
  for (const q of R.pops) q.t += dt;
  while (R.pops.length && R.pops[0].t > 2.2) R.pops.shift();
}
function draw(){
  if (!R.el) return;
  const G = HX.G, on = R.active && G.phase === 'play' && !G.paused;
  R.el.style.display = on && R.pops.length ? 'block' : 'none';
  if (!on) return;
  R.el.innerHTML = R.pops.map((q) => '<div style="opacity:' + Math.max(0, Math.min(1, (2.2 - q.t) * 2)).toFixed(2) + ';transform:translateY(' + (-q.t * 10).toFixed(0) + 'px)">' + q.text + '</div>').join('');
}

window.HeistRun = {
  init(hx){
    HX = hx;
    R.best = loadBest();
    const el = document.createElement('div');
    el.id = 'runPop';
    el.style.cssText = 'position:fixed;left:50%;top:62px;transform:translateX(-50%);pointer-events:none;z-index:30;text-align:center;font:800 17px/1.35 system-ui,sans-serif;color:#ffe08a;text-shadow:0 2px 0 #1b1408,0 0 8px rgba(0,0,0,.6);display:none';
    document.body.appendChild(el); R.el = el;
    HX.RUN = {
      get active(){ return R.active; }, get level(){ return R.level; }, get score(){ return R.score; }, get t(){ return R.t; }, LV, PPS, NAMES, SUBS, MAXLV,
      get combo(){ return R.combo; }, get comboT(){ return Math.max(0, R.comboT); },
      hud: hudText, start, stop, award, pop,
      summary: () => ({ score: R.score, best: R.best, newBest: R.newBest, t: R.t, level: R.level, wrecked: R.wrecked, smashed: R.smashed, near: R.near, crashes: R.crashes }),
      debugAdd(n){ R.scoreF += n; if (HX.WANTED && HX.WANTED.on) HX.WANTED.debugScore(Math.round(R.scoreF)); }
    };
    HX.on('propbreak', (d) => { if (!R.active || !d || !d.by) return; const p = local().find((q) => q.car && q.car === d.by); if (p) { R.smashed++; if (!HX.DESTR) award(10, 'Smash', d.pos); } });     /* (js/destruct.js scores smashes when it's there) */
    HX.on('crash', (d) => {
      if (!R.active || !d || d.impact < 14) return;
      // (the host's own copy of a crash with the other player's car is a shadow of it: that page reports the real one)
      if (HX.G.host && !d.remote && ((d.a && d.a.remote) || (d.b && d.b.remote))) return;
      const ps = HX.G.host ? drivers() : local();
      const mine = ps.some((p) => p.car && (p.car === d.a || p.car === d.b)); if (!mine) return;
      const other = ps.some((p) => p.car === d.a) ? d.b : d.a;
      // who drove into whom: only your own ramming pays. Otherwise a police PIT landing on you scored
      // "Rammed a cop", and a chase good enough to catch you paid you to be caught.
      const mycar = ps.find((p) => p.car === d.a || p.car === d.b), c = mycar && mycar.car;
      let aggressor = true;
      if (c && other) {
        const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
        const dx = other.pos.x - c.pos.x, dz = other.pos.z - c.pos.z, dd = Math.hypot(dx, dz) || 1;
        const into = (dx * fx + dz * fz) / dd;                  // 1 = they are straight ahead of you
        aggressor = Math.abs(c.speed) > 9 && into > 0.25;
      }
      R.crashes++;
      if (other && other.siren) { if (aggressor) award(60, 'Rammed a cop', d.pos); }
      else award(25, 'Big hit', d.pos);
    });
    HX.on('menu', () => { R.active = false; });
  },
  frame(hx, dt){ if (!HX) return; try { if (HX.G && HX.G.host) tick(dt || 0); draw(); } catch (e) { if (!R.err) { R.err = 1; console.error('HeistRun', e); } } },
  netWrite(hx, x){ if (HX.G.host && R.active) x.run = [Math.round(R.scoreF), R.level, Math.round(R.t * 10) / 10, R.combo, Math.round(Math.max(0, R.comboT) * 10) / 10]; },
  netRead(hx, x){ if (HX.G.host || !Array.isArray(x.run)) return; const [s, lv, t, cb, ct] = x.run; R.active = true; R.scoreF = s; R.score = s; R.t = t; R.combo = cb | 0; R.comboT = +ct || 0; if (lv > R.level) levelUp(lv); R.level = lv; }
};
})();
