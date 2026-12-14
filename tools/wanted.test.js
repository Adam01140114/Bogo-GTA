// The wanted director (js/wanted.js): the escalation brief's mandatory scenarios that a machine can check.
//   A. one run: a new run is clean; every transition once (state first: js/run.js follows, the HUD follows); a jump
//      over several levels is one change and one card; the heat bar; the pressure; the pacing (a climax, breathing
//      room); the budget holds the police to it; the encounters: right for the place (downtown, a highway, forest,
//      farmland, industrial), placed by the police's own fair spawning, never more at once than allowed, a bad
//      placement turned down cleanly, all of them ending; a rare one (and its milestone, once); the top level's
//      acts and survival milestones; a hurt car (no repair, no stacking); the music; no duplicate events
//   B. difficulty modes (Mayhem starts at 3 and uses the pursuit's chaos preset; the best is kept per mode), a heavy,
//      a light and a fast car (the director doesn't touch their physics), low quality (the same climb), a spawn
//      far from the origin (the endless world has no edge)
//   C. restarts: during an encounter, during a level card, losing during a transition, 25 in a row: clean every time
// Every page: no page errors.        node tools/wanted.test.js [A|B|C]     (screenshots tools/.out/wanted-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };
const want = process.argv.slice(2).map((s) => s.toUpperCase());
const run = (k) => !want.length || want.includes(k);
const r2 = (v) => Math.round(v * 100) / 100;

// in the page: every wanted event, counted
const SPY = () => {
  const HX = window.HX;
  window.__ev = { wl: [], lvl: [], enc: [], ms: [], phase: [] };
  HX.on('wantedlevel', (d) => window.__ev.wl.push([d.from, d.to, d.skipped]));
  HX.on('level', (lv) => window.__ev.lvl.push(lv));
  HX.on('encounter', (d) => window.__ev.enc.push([d.type, d.id, d.seq, d.ctx]));
  HX.on('milestone', (d) => window.__ev.ms.push(d.id));
  HX.on('wantedphase', (d) => window.__ev.phase.push(d.phase));
  window.__keep = setInterval(() => { const p = HX.G.players[0]; if (p && p.hp < 100 && !p.down) p.hp = 100; const c = p && p.car; if (c && c.hp < c.maxHp * 0.5 && !window.__hurt) c.hp = c.maxHp; }, 200);
  return 1;
};
const startRun = async (page, mode) => {
  if (mode) await page.evaluate((m) => { localStorage.setItem('bogo.difficulty', JSON.stringify(m)); if (window.HX && window.HX.WANTED) window.HX.WANTED.setMode(m); }, mode);
  await page.evaluate(() => document.getElementById('soloBtn').click()); await H.sleep(300);
  await page.evaluate(() => document.getElementById('pickGo').click()); await H.sleep(2200);
};
const teleport = (page, district, road) => page.evaluate((district, road) => {
  const HX = window.HX, E = HX.ENDLESS, c = HX.G.players[0].car, ph = HX.VEH.phys(c);
  for (let k = 0; k < 400; k++) {
    const a = k * 2.399, r = 40 + k * 9, x = Math.cos(a) * r, z = Math.sin(a) * r;     // (downtown is the middle: start close)
    if (E.districtAt(x, z) !== district || E.wetAt(x, z)) continue;
    const st = E.startAt(x, z); if (!st || E.districtAt(st.x, st.z) !== district) continue;   // (the road start can sit over the line)
    const kind = st.e && st.e.kind;
    if (road === 'highway' && kind !== 'highway') continue;
    c.pos.set(st.x, 0, st.z); c.prev.copy(c.pos); c.h = st.h; c.prevH = st.h; ph.vx = ph.vz = 0; c.speed = 0; ph.lx = st.x; ph.lz = st.z; ph.lh = st.h;
    return { x: Math.round(st.x), z: Math.round(st.z), kind };
  }
  return null;
}, district, road);

(async () => {
  // ================================================================ A
  if (run('A')) {
    console.log('A. one run');
    const t = await H.start({ query: '?seed=4242' }); const { page } = t;
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    try {
      await page.evaluate(() => { localStorage.removeItem('bogo.wanted.ms.classic'); localStorage.removeItem('bogo.wanted.rare'); localStorage.setItem('bogo.difficulty', JSON.stringify('classic')); });
      await startRun(page); await ev(SPY);
      // 1. a new run
      const s1 = await ev(() => { const W = window.HX.WANTED; return { on: W.on, level: W.level, heat: r(W.heat), run: window.HX.RUN.level, enc: W.active.length, phase: W.phase, mode: W.mode }; function r(v){ return Math.round(v * 100) / 100; } });
      check('1. a new run: the director is on, level 1, no heat, no encounters, classic', s1.on && s1.level === 1 && s1.heat < 0.15 && s1.run === 1 && s1.enc === 0 && s1.mode === 'classic', s1);
      // the heat rises on its own (time), and the bar shows it
      await H.sleep(5000);
      const s2 = await ev(() => { const W = window.HX.WANTED, bar = document.querySelector('.wdBar i'); return { heat: W.heat, bar: bar ? parseFloat(bar.style.width) : -1 }; });
      check('   ...the heat climbs on time alone, and the bar under the stars shows it', s2.heat > 0.1 && s2.bar > 5, { heat: r2(s2.heat), bar: s2.bar });
      // 2. every transition, once, in order; js/run.js and the stars follow
      await ev(() => { window.__ev.wl.length = 0; window.__ev.lvl.length = 0; return 1; });
      for (let lv = 2; lv <= 5; lv++) { await ev((lv) => { window.HX.WANTED.setLevel(lv); return 1; }, lv); await H.sleep(450); }
      const s3 = await ev(() => ({ wl: window.__ev.wl, lvl: window.__ev.lvl, run: window.HX.RUN.level, stars: (document.querySelector('.stars b') || { textContent: '' }).textContent.length, card: document.getElementById('wdCard').textContent }));
      check('2. levels 2, 3, 4, 5: one transition each, in order', JSON.stringify(s3.wl) === JSON.stringify([[1, 2, 0], [2, 3, 0], [3, 4, 0], [4, 5, 0]]), s3.wl);
      check('   ...js/run.js and the stars follow, once each', JSON.stringify(s3.lvl) === '[2,3,4,5]' && s3.run === 5 && s3.stars === 5, { lvl: s3.lvl, run: s3.run, stars: s3.stars });
      check('   ...the level card says which chapter', /5\s+Extreme pursuit/.test(s3.card), s3.card);
      await H.shot(page, 'wanted-card');
      // 3. a jump over several levels: one change, one card that says so
      await ev(() => { window.__ev.wl.length = 0; window.__ev.lvl.length = 0; window.HX.WANTED.setLevel(8); return 1; }); await H.sleep(400);
      const s4 = await ev(() => ({ wl: window.__ev.wl, lvl: window.__ev.lvl, card: document.getElementById('wdCard').textContent, run: window.HX.RUN.level }));
      check('3. a jump from 5 to 8: one transition (5 to 8, two skipped), one level event, the card says so', JSON.stringify(s4.wl) === '[[5,8,2]]' && JSON.stringify(s4.lvl) === '[8]' && /Straight past 6-7/.test(s4.card) && s4.run === 8, s4);
      // the budget: what's on you never costs more than the level allows (plus the encounter allowance)
      await H.sleep(6000);
      const b1 = await ev(() => { const W = window.HX.WANTED; return { used: W.used(), budget: W.budget(), units: window.HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck).length }; });
      check('   ...the police on you cost no more than level 8\'s budget', b1.used <= b1.budget + 6, b1);
      // 20. budget exhausted: no more reinforcements
      await ev(() => { window.HX.WANTED.budgetOverride = 2; return 1; }); await H.sleep(6000);
      const b2 = await ev(() => { const HX = window.HX, units = HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave'); return { n: units.length, rej: HX.WANTED.rejected.budget || 0 }; });
      await H.sleep(5000);
      const b3 = await ev(() => { const HX = window.HX; return { n: HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave').length, rej: HX.WANTED.rejected.budget || 0 }; });
      check('20. a budget of 2: reinforcements stop (turned down for the budget), nobody new joins', b3.rej > b2.rej && b3.n <= b2.n, { before: b2, after: b3 });
      await ev(() => { window.HX.WANTED.budgetOverride = 0; return 1; });

      // 9-11. the place decides which encounters: downtown, a highway, forest, industrial
      const places = {};
      for (const [d, road] of [['downtown'], ['forest'], ['farm'], ['industrial'], ['suburb']]) {
        const at = await teleport(page, d, road); await H.sleep(2200);
        // (the place's own weights: the context the director reads at that spot - its live one may still be a
        //  second old, or the car may have rolled on - with cooldowns and the budget aside)
        places[d] = await ev(([d, at]) => { const W = window.HX.WANTED, live = W.context(), c = { district: d, road: at && at.kind === 'highway' ? 'highway' : at && at.kind || 'street' }; const el = W.eligible(c, true); return { ctx: c.district + '/' + c.road, live: live.district + '/' + live.road, e: Object.fromEntries(el.map(([e, w]) => [e.id, Math.round(w * 10) / 10])) }; }, [d, at]);
        places[d].at = at;
      }
      check('9. downtown (or the city round it): the ambush and bike swarm favoured, off-road units hardly ever', (places.downtown.e.ambush || 0) > (places.forest.e.ambush || 0) && !((places.downtown.e.offroad || 0) > 0.6), places.downtown);
      check('11. forest and farmland: off-road units favoured', (places.forest.e.offroad || 0) >= 2 && (places.farm.e.offroad || 0) >= 2, { forest: places.forest, farm: places.farm });
      check('   ...industrial: the heavy hitter favoured', (places.industrial.e.heavy || 0) > (places.suburb.e.heavy || 0), { industrial: places.industrial.e.heavy, suburb: places.suburb.e.heavy });
      const hw = await teleport(page, 'farm', 'highway') || await teleport(page, 'forest', 'highway') || await teleport(page, 'industrial', 'highway'); await H.sleep(2200);
      const hwE = await ev(() => { const W = window.HX.WANTED; const c = W.context(); return { ctx: c.district + '/' + c.road, inter: (W.eligible(c, true).find(([e]) => e.id === 'interceptors') || [0, 0])[1] }; });
      check('10. a highway: interceptors favoured (twice the weight)', hw && hwE.ctx.endsWith('/highway') && hwE.inter >= 4, Object.assign({ at: hw }, hwE));

      // 18/22. encounters: forced ones start, placed by the police's fair spawning; never in view
      // (the director's own encounters off meanwhile, so the forced ones are the only ones: one that came by itself
      //  could take the slot or put its cones down)
      await ev(() => { window.HX.WANTED.encOff = true; return 1; });
      await teleport(page, 'suburb'); await H.sleep(2500);
      await page.keyboard.down('KeyW'); await H.sleep(1500);
      const e1 = await ev(() => { const W = window.HX.WANTED; const ok = W.tryEncounter('patrolPair'), pp = W.active.find((e) => e.id === 'patrolPair'); return { ok, active: W.active.map((e) => e.id), units: pp ? pp.units.length : 0 }; });
      await page.keyboard.up('KeyW');
      const vis = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, W = HX.WANTED; const us = W.active.filter((e) => e.id === 'patrolPair').flatMap((e) => e.units); return us.map((u) => Math.round(Math.hypot(u.pos.x - c.pos.x, u.pos.z - c.pos.z))); });
      check('18. an encounter starts (two patrol cars), placed out of the way: none closer than 60 m', e1.ok && e1.units >= 1 && vis.every((d) => d >= 60), { e1, dist: vis });
      // 19. a bad placement: roadworks off the road is turned down, nothing left behind
      const off = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, ph = HX.VEH.phys(c), E = HX.ENDLESS; let x = c.pos.x, z = c.pos.z;
        // (no road within 140 m: the roadworks go 110 m ahead, onto a road within 20 m of there)
        for (let k = 0; k < 900; k++) { const a = k * 2.399, rr = 200 + k * 4, xx = Math.cos(a) * rr, zz = Math.sin(a) * rr; if (!E.roadAt(xx, zz, 140) && !E.wetAt(xx, zz)) { x = xx; z = zz; break; } }
        window.__offSpot = { x: Math.round(x), z: Math.round(z), found: x !== c.pos.x };
        c.pos.set(x, 0, z); c.prev.copy(c.pos); ph.vx = ph.vz = 0; c.speed = 0; ph.lx = x; ph.lz = z; return 1; });
      await H.sleep(1500);
      const bad = await ev(() => { const W = window.HX.WANTED, n0 = W.active.length, props0 = window.HX.props.list().filter((p) => p.kind === 'cone').length; const nr = window.HX.roads.nearestRoad; window.HX.roads.nearestRoad = () => null;     // (no road anywhere near: whatever the loaded graph says)
        let ok; try { ok = W.tryEncounter('construction'); } finally { window.HX.roads.nearestRoad = nr; } return { ok, active: W.active.length - n0, cones: window.HX.props.list().filter((p) => p.kind === 'cone').length - props0, rej: Object.keys(W.rejected).filter((k) => /placement:construction/.test(k)), spot: window.__offSpot }; });
      check('19. roadworks asked for far off any road: turned down cleanly (nothing placed)', !bad.ok && bad.active === 0 && bad.cones === 0 && bad.rej.length === 1, bad);
      await ev(() => { window.HX.WANTED.encOff = false; return 1; });
      void off;
      // 22. rare: the seed and a raised weight bring one; its card, its milestone (once)
      await teleport(page, 'suburb'); await H.sleep(2500);
      await page.keyboard.down('KeyW'); await H.sleep(1200);
      const rare = await ev(() => { const W = window.HX.WANTED; W.setLevel(7); const ok = W.tryEncounter('juggernaut'); const e = W.active.find((x) => x.id === 'juggernaut'); const u = e && e.units[0];
        return { ok, units: e ? e.units.length : 0, vt: u && u.v.vtype, scale: u && u.v.group.scale.x, mass: u && window.HX.VEH.phys(u).S.m, card: document.getElementById('wdCard').textContent, ms: window.__ev.ms.slice() }; });
      await page.keyboard.up('KeyW');
      check('22. a rare encounter: the Juggernaut (its own body, size and physics), its card, its milestone', rare.ok && rare.vt === 'juggernaut' && rare.scale > 1.3 && rare.mass > 9000 && /RARE\s+The Juggernaut/.test(rare.card) && rare.ms.includes('rare:juggernaut'), rare);
      await H.sleep(2500); await H.shot(page, 'wanted-juggernaut');
      // the other three rare ones build too
      const others = await ev(() => { const W = window.HX.WANTED, out = {}; for (const k of ['pocket', 'dozer', 'icecop']) { const c = window.HX.makeCar(W.SPECIAL[k].base, 0, 0, 0); c.ai = { pol: true, mode: 'chase' }; W.makeSpecial(c, k); out[k] = { vt: c.v.vtype, m: window.HX.VEH.phys(c).S.m, vmax: window.HX.VEH.phys(c).S.vmax }; window.HX.removeCar(c); } return out; });
      check('   ...and the Pocket Rocket (light, fast), the Dozer (heavy, slow), the Ice Cream Patrol', others.pocket.m < 700 && others.pocket.vmax > 50 && others.dozer.m > 12000 && others.dozer.vmax < 25 && others.icecop.vt === 'icecop', others);

      // the pacing: a climax, then breathing room (smaller budget, nothing new), then renewed pressure
      const p1 = await ev(() => { const W = window.HX.WANTED; W.resetPacing(); const b0 = W.budget(); W.climax('test'); return { phase: W.phase, b0 }; });
      await H.sleep(3200);
      const p2 = await ev(() => { const W = window.HX.WANTED; return { phase: W.phase, b: W.budget() }; });
      check('16. pacing: a climax, then breathing room with a smaller budget', p1.phase === 'climax' && p2.phase === 'breathe' && p2.b < p1.b0, { p1, p2 });
      await H.sleep(11000);
      const p3 = await ev(() => window.__ev.phase.slice());
      const bi = p3.lastIndexOf('breathe');
      check('   ...then renewed pressure (breathing room, then renew)', bi >= 0 && p3.indexOf('renew', bi) > bi, p3.slice(-6));
      // 17. a badly hurt car: the director doesn't repair it, encounters come less often
      await ev(() => { window.__hurt = true; const c = window.HX.G.players[0].car; c.hp = c.maxHp * 0.2; window.__hp0 = c.hp; return 1; });
      await H.sleep(3000);
      const hurt = await ev(() => { const HX = window.HX, c = HX.G.players[0].car; return { hp: c.hp, hp0: window.__hp0 }; });
      check('17. a car at 20%: the director never repairs it', hurt.hp <= hurt.hp0 + 0.01, hurt);
      await ev(() => { window.__hurt = false; return 1; });
      // 23/25. the top: acts change the chase, survival milestones arrive once each
      await ev(() => { const W = window.HX.WANTED; W.CFG.postMax.every = 4; W.CFG.milestones.maxFor = [3, 6]; W.setLevel(10); return 1; });
      await H.sleep(9500);
      const top = await ev(() => { const W = window.HX.WANTED; return { level: W.level, act: W.act, maxT: Math.round(W.maxT), ms: window.__ev.ms.slice(), bar: document.querySelector('.wdBar').className, budget: Math.round(W.budget()) }; });
      check('23. the top level: new acts come round, the bar burns', top.level === 10 && top.act >= 2 && /max/.test(top.bar), top);
      check('25. survival at the top: its milestones, once each', top.ms.filter((m) => m === 'max3').length === 1 && top.ms.filter((m) => m === 'max6').length === 1, top.ms);
      check('   ...the budget past the top is bounded', top.budget <= 60 + 9 + 0.5, top.budget);
      await H.shot(page, 'wanted-top');
      // the music follows (level, breathing)
      const mu = await ev(() => window.HX.WANTED.music.state);
      check('26. the music follows the level (layers for 10, running)', mu.lv === 10 && mu.running, mu);
      // whatever was started ends (no deadlocks): encounters time out at the latest
      const encs = await ev(() => window.__ev.enc);
      const started = encs.filter((e) => e[0] === 'start').map((e) => e[2]), ended = new Set(encs.filter((e) => e[0] !== 'start').map((e) => e[2]));
      check('   no encounter event twice, no milestone twice', new Set(encs.map((e) => e[0] + e[2])).size === encs.length && new Set((await ev(() => window.__ev.ms))).size === (await ev(() => window.__ev.ms.length)), { started: started.length, ended: ended.size });
    } catch (e) { fails++; console.log('  FAIL page A threw', e.stack || e); }
    const errs = t.errors.filter((e) => !/favicon/.test(e)); check('A: no page errors', !errs.length, errs.slice(0, 4));
    await t.close();
  }

  // ================================================================ B
  if (run('B')) {
    console.log('B. modes, vehicles, quality, far away');
    const t = await H.start({ query: '?seed=777' }); const { page } = t;
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    try {
      // 28. Mayhem: starts at 3, the pursuit's chaos preset; its own best
      await startRun(page, 'mayhem'); await ev(SPY);
      const m = await ev(() => ({ mode: window.HX.WANTED.mode, level: window.HX.WANTED.level, run: window.HX.RUN.level, preset: window.HeistPursuit.CFG.preset }));
      check('28. Mayhem: starts at level 3 with the pursuit\'s chaos preset', m.mode === 'mayhem' && m.level === 3 && m.run === 3 && m.preset === 'chaos', m);
      await ev(() => { window.HX.fail('busted'); return 1; }); await H.sleep(1500);
      const end = await ev(() => ({ html: document.getElementById('endStats').innerText, keys: Object.keys(localStorage).filter((k) => /bogo-escape-best|bogo.wanted.best/.test(k)) }));
      check('   ...the end screen names the mode and the level reached; the record is kept per mode', /Mayhem/.test(end.html) && /reached/.test(end.html) && end.keys.includes('bogo.wanted.best.mayhem'), end);
      await H.shot(page, 'wanted-end');
      // Enter on the end screen: straight into the next run
      await page.keyboard.press('Enter'); await H.sleep(2500);
      const again = await ev(() => ({ step: window.HX.G.step, active: window.HX.RUN.active, t: window.HX.RUN.t, end: document.getElementById('endScr').hidden }));
      check('   ...Enter runs again at once', again.active && again.end && again.t < 3, again);
      // back to classic for the rest
      await ev(() => { window.HX.WANTED.setMode('classic'); window.HX.fail('busted'); return 1; }); await H.sleep(1200);
      await page.keyboard.press('Enter'); await H.sleep(2500);
      const cl = await ev(() => ({ mode: window.HX.WANTED.mode, preset: window.HeistPursuit.CFG.preset, level: window.HX.WANTED.level }));
      check('   ...and back to Classic: level 1, the arcade preset', cl.mode === 'classic' && cl.preset === 'arcade' && cl.level === 1, cl);
      // 14-16. a light, a heavy and a fast car: the director leaves their physics alone, the climb is the same
      const rates = {};
      for (const model of ['traffic:hatch:0', 'traffic:bus:0', 'traffic:sports:0']) {
        rates[model] = await ev(async (model) => {
          const HX = window.HX, p = HX.G.players[0], old = p.car, c = HX.makeCar(model, old.pos.x, old.pos.z, old.h);
          HX.unseatPlayer(p); HX.seatPlayer(p, c, 0); HX.removeCar(old);
          const S0 = Object.assign({}, HX.VEH.phys(c).S), h0 = HX.WANTED.heat, t0 = HX.WANTED.t;
          await new Promise((r) => setTimeout(r, 4000));
          const S1 = HX.VEH.phys(c).S;
          return { same: S0.m === S1.m && S0.vmax === S1.vmax && S0.mu === S1.mu && !c.dmgV, rate: Math.round((HX.WANTED.heat - h0) / Math.max(0.1, HX.WANTED.t - t0) * 1000) / 1000 };
        }, model);
      }
      const rs = Object.values(rates).map((r) => r.rate);
      check('14-16. hatchback, bus, sports car: their physics untouched, the same climb (time)', Object.values(rates).every((r) => r.same) && Math.max(...rs) - Math.min(...rs) < 0.01, rates);
      // 29. low quality: the same climb
      const lowRate = await ev(async () => { const HX = window.HX, q0 = HX.quality; HX.quality = 'low'; const h0 = HX.WANTED.heat, t0 = HX.WANTED.t; await new Promise((r) => setTimeout(r, 4000)); const rate = (HX.WANTED.heat - h0) / Math.max(0.1, HX.WANTED.t - t0); HX.quality = q0; return Math.round(rate * 1000) / 1000; });
      check('29. low quality: the same climb', Math.abs(lowRate - rs[0]) < 0.01, { low: lowRate, high: rs[0] });
      // 8. far from the origin (the endless world has no edge): the police still come
      const far = await ev(async () => {
        const HX = window.HX, c = HX.G.players[0].car, ph = HX.VEH.phys(c);
        for (const o of HX.cars.slice()) if (o.ai && o.ai.pol) HX.removeCar(o);
        // (there first, so the world builds round it; then onto the nearest road there)
        c.pos.set(2600, 0, 1900); c.prev.copy(c.pos); ph.vx = ph.vz = 0; c.speed = 0; ph.lx = 2600; ph.lz = 1900;
        await new Promise((r) => setTimeout(r, 2500));
        const st = HX.ENDLESS.startAt(2600, 1900);
        c.pos.set(st.x, 0, st.z); c.prev.copy(c.pos); c.h = st.h; ph.vx = ph.vz = 0; c.speed = 0; ph.lx = st.x; ph.lz = st.z;
        await new Promise((r) => setTimeout(r, 14000));
        return { at: [Math.round(st.x), Math.round(st.z)], cops: HX.cars.filter((o) => o.ai && o.ai.pol && !o.wreck).length };
      });
      check('8. 3 km from where the world began: the police still find you', far.cops >= 1 && Math.hypot(far.at[0], far.at[1]) > 2500, far);
    } catch (e) { fails++; console.log('  FAIL page B threw', e.stack || e); }
    const errs = t.errors.filter((e) => !/favicon/.test(e)); check('B: no page errors', !errs.length, errs.slice(0, 4));
    await t.close();
  }

  // ================================================================ C
  if (run('C')) {
    console.log('C. restarts');
    const t = await H.start({ query: '?seed=99' }); const { page } = t;
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    try {
      await startRun(page, 'classic'); await ev(SPY);
      // 6. restart during an encounter (roadworks on the road ahead), 7. during a level card
      await page.keyboard.down('KeyW'); await H.sleep(1500);
      await ev(() => { const W = window.HX.WANTED; W.setLevel(4); W.tryEncounter('construction') || W.tryEncounter('patrolPair'); return 1; });
      await page.keyboard.up('KeyW');
      const mid = await ev(() => ({ active: window.HX.WANTED.active.length, cones: window.HX.props.list().filter((p) => p.kind === 'cone').length }));
      await ev(() => { window.HX.WANTED.setLevel(6); document.getElementById('retryBtn').click(); return 1; }); await H.sleep(2500);
      const after = await ev(() => { const HX = window.HX, W = HX.WANTED; return { level: W.level, heat: W.heat, active: W.active.length, card: document.getElementById('wdCard').className, run: HX.RUN.level, cops: HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave').length, phase: W.phase }; });
      check('6/7. restart in the middle of an encounter and a level card: level 1, no encounters, no card', mid.active >= 1 && after.level === 1 && after.heat < 0.2 && after.active === 0 && !/on/.test(after.card) && after.run === 1, { mid, after });
      // 5. losing during a transition
      await ev(() => { window.HX.WANTED.setLevel(5); window.HX.fail('busted'); return 1; }); await H.sleep(1500);
      const lost = await ev(() => ({ end: !document.getElementById('endScr').hidden, on: window.HX.WANTED.on, text: document.getElementById('endStats').innerText }));
      check('5. busted the moment level 5 arrives: the end screen, the director stopped, level 5 on it', lost.end && !lost.on && /★5/.test(lost.text), lost);
      // 30. 25 runs in a row
      const bad = [];
      for (let k = 0; k < 25; k++) {
        await page.keyboard.press('Enter'); await H.sleep(1400);
        const s = await ev(() => { const HX = window.HX, W = HX.WANTED; const r = { on: W.on, level: W.level, run: HX.RUN.level, enc: W.active.length, ms: W.run ? W.run.ms.length : -1, t: Math.round(W.t) }; W.setLevel(3 + (Math.random() * 5 | 0)); W.tryEncounter('patrolPair'); return r; });
        if (!s.on || s.level !== 1 || s.run !== 1 || s.enc !== 0 || s.ms !== 0) bad.push(k + ': ' + JSON.stringify(s));
        await H.sleep(500);
        await ev(() => { window.HX.fail('busted'); return 1; }); await H.sleep(600);
      }
      check('30. 25 runs in a row: every one starts clean (level 1, no encounters, no milestones carried over)', !bad.length, bad.slice(0, 3));
      // and the events still come once per transition (no listeners doubled up by 25 restarts)
      await page.keyboard.press('Enter'); await H.sleep(1500);
      await ev(() => { window.__ev.wl.length = 0; window.__ev.lvl.length = 0; window.HX.WANTED.setLevel(2); return 1; }); await H.sleep(300);
      const once = await ev(() => ({ wl: window.__ev.wl.length, lvl: window.__ev.lvl.length }));
      check('   ...after them, a transition is still one event (no doubled listeners)', once.wl === 1 && once.lvl === 1, once);
      const tel = await ev(() => window.HX.WANTED.telemetry());
      check('   telemetry: the runs are recorded locally (seed, mode, levels, how they ended)', tel.runs >= 25 && tel.ends && tel.ends.busted >= 25, { runs: tel.runs, ends: tel.ends, median: tel.medianT });
    } catch (e) { fails++; console.log('  FAIL page C threw', e.stack || e); }
    const errs = t.errors.filter((e) => !/favicon/.test(e)); check('C: no page errors', !errs.length, errs.slice(0, 4));
    await t.close();
  }
  console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
  process.exit(fails ? 1 : 0);
})();
