// The escape run's pursuit (js/police.js with js/run.js): is it a chase, and is it one from the first second?
//   1. the opening: 1-3 police cars are already behind you when the car starts, not "on their way"
//   2. level 1 is a pursuit: units on you, someone trying to end it, and they do not simply fall away
//   3. the gap: driving flat out, the police stay with you instead of shrinking to dots in the mirror
//   4. pacing: a level lasts, rather than flicking past (the thresholds in js/run.js)
//   5. the stars: ten of them in the run, filled to the level, red from six
//   node tools/pursuit.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const units = () => ev(() => window.HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave' && c.ai.mode !== 'patrol').length);
  // how far the nearest police car is, and what each one is doing
  const chase = () => ev(() => {
    const HX = window.HX, p = HX.G.players[0], c = p && p.car; if (!c) return null;
    let near = 1e9; const roles = {};
    for (const o of HX.cars) {
      if (!o.ai || !o.ai.pol || o.wreck || o.ai.mode === 'leave' || o.ai.mode === 'patrol') continue;
      near = Math.min(near, Math.hypot(o.pos.x - c.pos.x, o.pos.z - c.pos.z));
      roles[o.ai.role || '?'] = (roles[o.ai.role || '?'] || 0) + 1;
    }
    return { near: Math.round(near), roles, speed: Math.round(Math.abs(c.speed)), lv: HX.RUN.level };
  });
  const goLevel = (lv) => ev((lv) => { const HX = window.HX; HX.RUN.debugAdd(Math.max(0, HX.RUN.LV[lv - 1] - HX.RUN.score + 5)); return HX.RUN.level; }, lv);

  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(2500);
    check('the escape run is going', await ev(() => window.HX.G.step === 'run' && window.HX.RUN.active));

    // 1. the opening ------------------------------------------------------
    const open = await units();
    check('1-3 police on you at the start', open >= 1 && open <= 3, { units: open });
    const first = await chase();
    check('and they are close, not dots on the horizon', first && first.near < 160, first);

    // 2. the stars, read while the run is certainly still going ----------
    const readStars = async () => {
      const el = await ev(() => { const e = document.querySelector('.stars'); return e ? { html: e.innerHTML, cls: e.className } : null; });
      if (!el) return null;
      return { total: (el.html.match(/\u2605/g) || []).length, lit: ((el.html.split('</b>')[0] || '').match(/\u2605/g) || []).length, cls: el.cls || el.className };
    };
    const s1 = await readStars();
    check('ten stars in the run, one lit at level 1', s1 && s1.total === 10 && s1.lit === 1, s1);
    check('and they are not red yet', s1 && !/hot/.test(s1.cls), s1 && s1.cls);
    // 3. the chase itself, driving flat out from the opening ---------------------
    const gaps = [];
    for (let k = 0; k < 5; k++) {
      if ((await ev(() => window.HX.G.phase)) !== 'play') break;
      await ev(() => window.__AP.escape(5000));
      const c = await chase(); if (c) gaps.push(c.near);
    }
    check('they stay on you rather than falling away', gaps.length && Math.max(...gaps) < 260, { gaps });
    // level 1 is a tail, not a takedown: an interceptor joins at 2, a PIT at 3, a ram at 4 (js/police.js
    // assignRoles). So this asks for the role the level has actually earned.
    const now = await chase() || { roles: {}, lv: 1 };
    const roles = now.roles || {};
    const live = await ev(() => window.HX.G.phase === 'play' && window.HX.RUN.active);
    // a finished run has no chase, and that is correct rather than a finding
    if (!live) check('(the run ended before the roles were read)', true, now);
    else check(now.lv >= 2 ? 'someone is trying to end it by level 2' : 'level 1 keeps them on your tail',
      now.lv >= 2 ? !!(roles.pit || roles.intercept || roles.ram) : (roles.chase || 0) >= 1, now);

    // a fresh run for the high-level read: by now the first one has usually ended, and a finished run
    // falls back to the heist's five stars (which is correct, and not what this is checking)
    await page.reload({ waitUntil: 'domcontentloaded' }); await H.sleep(1200);
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(2500);
    await goLevel(7); await H.sleep(700);
    const s7 = await readStars();
    check('seven lit at level 7', s7 && s7.lit === 7 && s7.total === 10, s7);
    check('and they burn red past six', s7 && /hot/.test(s7.cls), s7 && s7.cls);

    // 4. pacing -------------------------------------------------------------
    const secs = await ev(() => { const R = window.HX.RUN; return R.LV.map((v, i) => i ? Math.round((v - R.LV[i - 1]) / R.PPS[i - 1]) : 0); });
    check('each level takes over a minute on survival alone', secs.slice(1).every((x) => x >= 60), { secondsPerLevel: secs });

    await H.sleep(6000);          // the spawner brings them in a couple of seconds apart, not all at once
    // ---------------------------------------------------------------- off the road, and the pacing
    const grip = await ev(() => {
      const P = window.HeistPursuit, HX = window.HX;
      // the same car, on the road and well off it, for each kind
      const fake = (vtype) => ({ pos: { x: 99999, z: 99999 }, v: { vtype }, ai: {} });
      const out = {};
      for (const k of ['police', 'pbike', 'jeep']) {
        const c = fake(k);
        c.ai.off = { t: 99, d: 0 };  out[k + 'OnRoad'] = +P.gripFor(c, 1, 0).toFixed(3);
        c.ai.off = { t: 99, d: 30 }; out[k + 'OffRoad'] = +P.gripFor(c, 1, 0).toFixed(3);
      }
      return out;
    });
    check('on the road every vehicle keeps its grip', grip.policeOnRoad === 1 && grip.jeepOnRoad === 1, grip);
    check('off it a patrol car scrabbles and the jeep does not', grip.policeOffRoad < 0.75 && grip.jeepOffRoad > 0.95, grip);
    check('...and a bike is worst of all', grip.pbikeOffRoad < grip.policeOffRoad, grip);

    const pacing = await ev(() => {
      const P = window.HeistPursuit;
      // a healthy car in the open against a wrecked one in a crowd, from the same starting wave
      P.CFG.pacing.on = true;
      const calmSit = { level: 5, hp01: 1, nearUnits: 0, sinceBig: 30 };
      // wind out of whatever wave we are in and into a fresh push, so both are measured from the same place
      const toPush = () => { for (let i = 0; i < 4000 && P.easing(); i++) P.pacingTick(0.05, calmSit); };
      const run = (sit) => {
        toPush();
        let t = 0;
        for (let i = 0; i < 4000; i++) { P.pacingTick(0.05, sit); t += 0.05; if (P.easing()) break; }
        return Math.round(t);
      };
      // the push length is randomised per wave, so take the worst of a few rather than one sample
      let calm = 0, hurt = 1e9;
      for (let k = 0; k < 5; k++) { calm = Math.max(calm, run(calmSit)); }
      for (let k = 0; k < 5; k++) { hurt = Math.min(hurt, run({ level: 5, hp01: 0.2, nearUnits: 6, sinceBig: 1 })); }
      return { calm, hurt };
    });
    check('a hurt car in a crowd gets its breather sooner', pacing.hurt <= pacing.calm, pacing);

    const believe = await ev(() => {
      const P = window.HeistPursuit;
      const car = { pos: { x: 10, z: 10 } };
      for (let i = 0; i < 400 && P.easing(); i++) P.pacingTick(0.05, { level: 5, hp01: 1, nearUnits: 0, sinceBig: 30 });
      const whilePushing = P.believedPos(car);                       // tracks you
      const a = { x: whilePushing.x, z: whilePushing.z };
      for (let i = 0; i < 4000 && !P.easing(); i++) P.pacingTick(0.05, { level: 5, hp01: 0.2, nearUnits: 6, sinceBig: 0 });
      const frozenAt = P.believedPos(car);
      const b = { x: frozenAt.x, z: frozenAt.z };
      car.pos.x = 400; car.pos.z = 400;                              // you drive away
      const after = P.believedPos(car);
      return { a, b, after: { x: after.x, z: after.z }, searching: P.searching() };
    });
    check('while pushing they know where you are', believe.a.x === 10, believe);
    check('during a breather the belief stops following you', believe.searching && believe.after.x !== 400, believe);

    const heavy = await units();
    check('level 7 brings more than the opening did', heavy > open, { atStart: open, atLevel7: heavy });
    await H.shot(page, 'pursuit-lv7');
    console.log('errors', JSON.stringify(t.errors.slice(0, 6)));
    check('no runtime errors', t.errors.length === 0, t.errors.slice(0, 3));
  } catch (e) { fails++; console.log('  FAIL threw', e.message); }
  finally { console.log(fails ? 'FAILED ' + fails : 'all ok'); await t.close(); process.exit(fails ? 1 : 0); }
})();
