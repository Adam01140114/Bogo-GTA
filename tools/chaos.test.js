// The escape run's crazier levels (js/chaos.js, with js/police.js and js/run.js):
//   1. the new units: SWAT truck, special forces SUV, army jeep (a gun that turns), tank (a turret); heavy, tough
//   2. which units each level sends (police cars to 5; SWAT at 6, SUVs at 7, jeeps at 8, tanks at 9-10), the old
//      ones dropping back as the levels move on
//   3. a live run from level 6 to 10 with the autopilot driving (the car kept alive; the damage counted): the guns
//      fire, mines go down on the roads ahead and blow up, a tank fires its cannon, the gunship fires rockets, an
//      airstrike bombs a line down the road, the sky goes red at total war, it all stays smooth
//   4. explosions: cars hurt, thrown and hopping, street furniture broken, people knocked down, a close shave scores;
//      a wrecked tank is worth 600; a new run clears it all
//   5. online: the other page sees the heavy units, the mines, the aircraft and the explosions
//   node tools/chaos.test.js            (screenshots in tools/.out/chaos-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const until = async (fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(fn, ...a); if (v) return v; await H.sleep(300); } return null; };
  const units = () => ev(() => { const n = {}; for (const c of window.HX.cars) if (c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave') { const k = c.v.vtype; n[k] = (n[k] || 0) + 1; } return n; });
  const stats = () => ev(() => Object.assign({}, window.HX.CHAOS.stats));
  const goLevel = (lv) => ev((lv) => { const HX = window.HX; HX.RUN.debugAdd(Math.max(0, HX.RUN.LV[lv - 1] - HX.RUN.score + 5)); return HX.RUN.level; }, lv);
  // a run that has ended cannot be acted on; restart it and put the level back where the section needs it
  const reviveRun = async (lv) => {
    const live = await ev(() => window.HX.G.phase === 'play' && window.HX.RUN.active && !!window.HX.G.players[0].car);
    if (live) return false;
    await page.reload({ waitUntil: 'domcontentloaded' }); await H.sleep(1200);
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(2500);
    if (lv) { await goLevel(lv); await H.sleep(900); }
    return true;
  };
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(2500);

    // ---------------------------------------------------------------- 1. the units
    const u = await ev(() => { const HX = window.HX, me = HX.G.players[0].car, out = {};
      for (const k of ['swat', 'suv', 'jeep', 'tank']) { const c = HX.makeCar('police:' + k, me.pos.x + 400, me.pos.z + 400, 0); const S = window.HeistVehicles.debug.statsFor(c);
        out[k] = { model: c.model, kind: c.kind, hp: c.hp, turret: !!c.v.turret, m: S.m, vmax: S.vmax, lights: !!c.v.red }; HX.removeCar(c); }
      return out; });
    check('four new units: SWAT truck, special forces SUV, army jeep, tank (all police to the game)', ['swat', 'suv', 'jeep', 'tank'].every((k) => u[k].model === 'police:' + k && u[k].kind === 'police'), Object.keys(u).map((k) => u[k].model));
    check('...tougher than a police car (220): SWAT 900, SUV 420, jeep 520, tank 4200', u.swat.hp === 900 && u.suv.hp === 420 && u.jeep.hp === 520 && u.tank.hp === 4200, [u.swat.hp, u.suv.hp, u.jeep.hp, u.tank.hp]);
    check('...the jeep\'s gun and the tank\'s turret turn; SWAT and the SUV have flashing lights', u.jeep.turret && u.tank.turret && !u.swat.turret && u.swat.lights && u.suv.lights, u);
    check('...the tank is very heavy and slow, the SUV fast (faster than the getaway car\'s 44)', u.tank.m > 30000 && u.tank.vmax < 25 && u.suv.vmax > 44 && u.swat.m > 4000, { tank: [u.tank.m, u.tank.vmax], suv: u.suv.vmax, swat: u.swat.m });

    // ---------------------------------------------------------------- 2. which units each level sends
    const mix = {};
    for (const lv of [5, 6, 7, 8, 9, 10]) {
      await goLevel(lv); await H.sleep(400);       // (the level moves up on the game's next step)
      mix[lv] = await ev(() => { const HX = window.HX;
        const n = {}, fake = [];
        if (HX.WANTED) HX.WANTED.pickOff = true;           // (this is js/chaos.js's own mix: the director's swaps for the place are js/wanted.js's test)
        window.HeistChaos.state.tankT = 0;
        for (let i = 0; i < 300; i++) { const k = HX.CHAOS.unitFor(fake).replace('police:', ''); n[k] = (n[k] || 0) + 1; if (k === 'tank') { fake.push({ v: { vtype: 'tank' } }); window.HeistChaos.state.tankT = 0; } }
        if (HX.WANTED) HX.WANTED.pickOff = false;
        return n; });
    }
    // the light road units carry levels 1-5 - patrol cars, bikes and interceptors; the heavy ones start at 6
    const heavy5 = ['swat', 'suv', 'jeep', 'tank'].filter((k) => mix[5][k]);
    check('levels 1-5: nothing heavy yet', heavy5.length === 0, { mix: mix[5], heavy: heavy5 });
    check('...and the patrol car is still the backbone of them', mix[5].police > mix[5].bike && mix[5].police > (mix[5].inter || 0), mix[5]);
    check('level 6: SWAT trucks join them', mix[6].swat > 100 && !mix[6].suv && !mix[6].jeep, mix[6]);
    check('level 7: special forces SUVs', mix[7].suv > 80 && !mix[7].jeep, mix[7]);
    check('level 8: the army\'s jeeps take over (no more police cars)', mix[8].jeep > 150 && !mix[8].swat && !mix[8].tank && !mix[8].police, mix[8]);
    check('level 9: a tank (one at a time); level 10: two', mix[9].tank === 1 && mix[10].tank === 2 && mix[9].jeep > 80, { 9: mix[9], 10: mix[10] });
    await ev(() => { window.HX.CHAOS.clear(); });

    // ---------------------------------------------------------------- 3. a live run through levels 6-10
    // (the getaway car is topped up and the damage it takes counted, so the run lasts; the autopilot drives away)
    await ev(() => { const HX = window.HX; HX.RUN.start(); HX.G.step = 'run'; if (HX.WANTED && HX.WANTED.restart) { HX.WANTED.restart(); HX.WANTED.encOff = true; }   /* (js/chaos.js's own units and weapons here: the director's encounters - spikes, roadblocks - have js/wanted.js's test) */ window.__dmg = { car: 0 };
      window.__keep = setInterval(() => { const p = HX.G.players[0], c = p.car; if (c && c.hp < c.maxHp) { window.__dmg.car += c.maxHp - c.hp; c.hp = c.maxHp; } if (p.hp < 100 && !p.down) p.hp = 100; }, 200); });
    ev(() => window.__AP.escape(600000)).catch(() => {});
    await goLevel(6);
    const swat = await until(() => window.HX.cars.some((c) => c.ai && c.ai.pol && !c.wreck && c.v.vtype === 'swat'), 30000);
    check('level 6: SWAT trucks come after you', !!swat);
    const swatRam = await until(() => window.HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.v.vtype === 'swat').every((c) => c.ai.role === 'ram' || c.ai.mode !== 'chase'), 5000);
    check('...and they ram', swatRam);
    await H.shot(page, 'chaos-1-swat');
    await goLevel(7);
    const fired = await until(() => window.HX.CHAOS.stats.bullets > 0, 40000);
    check('level 7: special forces SUVs, shooting from the window', !!fired && (await units()).suv > 0, await units());
    await goLevel(8);
    const s8 = await until(() => { const HX = window.HX; return HX.CHAOS.mines.length >= 3 && HX.cars.some((c) => c.ai && c.ai.pol && c.v.vtype === 'jeep' && c.gun) ? 1 : 0; }, 40000);
    const mines = await ev(() => window.HX.CHAOS.mines.map((m) => !!window.HX.ENDLESS.roadAt(m.x, m.z, 1.5)));
    check('level 8: army jeeps with guns, and mines on the road ahead', !!s8 && mines.length >= 3 && mines.filter(Boolean).length >= mines.length - 1, { mines: mines.length, onRoad: mines.filter(Boolean).length, units: await units() });
    const swatGone = await until(() => !window.HX.cars.some((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave' && c.v.vtype === 'swat'), 40000);
    check('...the SWAT trucks drop back as the army takes over', !!swatGone, await units());
    const army = await until(() => { let n = 0, j = 0; for (const c of window.HX.cars) if (c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'leave') { n++; if (c.v.vtype === 'jeep' || c.v.vtype === 'suv') j++; } return n >= 4 && j / n > 0.6 ? 1 : 0; }, 40000);
    check('...and the police cars hand over to the army', !!army, await units());
    const boomed = await until(() => window.HX.CHAOS.stats.minesHit > 0, 60000);
    check('...a mine goes off under a car', !!boomed, await stats());
    await H.shot(page, 'chaos-2-army');
    // a tank coming the other way, 60 m ahead of us
    await goLevel(9);
    // (a tank parked in plain view ahead of the car, put back there every few seconds while the autopilot drives on)
    const placeTank = () => ev(() => { const HX = window.HX, p = HX.G.players[0], c = p.car; if (!c) return null;
      for (const d of [45, 35, 55, 28]) {
        const r = HX.roads.nearestRoad(c.pos.x - Math.sin(c.h) * d, c.pos.z - Math.cos(c.h) * d); if (!r) continue;
        if (!HX.los(new HX.V3(r.x, 2.2, r.z), new HX.V3(c.pos.x, 1.2, c.pos.z)) || Math.hypot(r.x - c.pos.x, r.z - c.pos.z) < 20) continue;
        let u = window.__tank; if (!u || u.wreck || HX.cars.indexOf(u) < 0) { u = HX.makeCar('police:tank', r.x, r.z, 0); u.crew = 0; u.ai = { pol: true, mode: 'block', t: 0, role: 'tank' }; window.__tank = u; }
        u.pos.set(r.x, 0, r.z); u.prev.copy(u.pos); u.h = Math.atan2(-(c.pos.x - r.x), -(c.pos.z - r.z)) + 0.6; u.prevH = u.h; u.ph = null; return u.id;
      }
      return null; });
    let tank = null, shell = null;
    await ev(() => { window.__yaw = 0; clearInterval(window.__yawIv); window.__yawIv = setInterval(() => { const u = window.__tank; if (u && u.gun) window.__yaw = Math.max(window.__yaw, Math.abs(u.gun.yaw)); }, 50); });
    const sh0 = await ev(() => window.HX.CHAOS.stats.shells);   // (other tanks may have fired already: count from here)
    for (let k = 0; k < 8 && !shell; k++) { tank = (await placeTank()) || tank; shell = await until((sh0) => window.HX.CHAOS.stats.shells > sh0, 4000, sh0); }
    await H.sleep(600);
    await ev(() => clearInterval(window.__yawIv));
    check('level 9: a tank turns its turret and fires its cannon', !!tank && !!shell && (await ev(() => window.__yaw)) > 0.2, await ev(() => ({ shells: window.HX.CHAOS.stats.shells, maxYaw: +window.__yaw.toFixed(3) })));
    await ev(() => { if (window.__tank) window.__tank.ai.mode = 'chase'; });
    const ship = await until(() => window.HX.CHAOS.air.some((a) => a.kind === 'ship') && window.HX.CHAOS.stats.rockets > 0, 45000);
    check('...a gunship comes and fires rockets', !!ship, await stats());
    await H.shot(page, 'chaos-3-tank');
    const b0 = (await stats()).booms;
    const launched = await ev(() => window.HX.CHAOS.debug.strike(false) || !!window.HX.CHAOS.strike);
    await H.sleep(5200); await H.shot(page, 'chaos-4-strike');
    const bombs = await until((b0) => window.HX.CHAOS.stats.bombs >= 8 && window.HX.CHAOS.stats.booms >= b0 + 6, 15000, b0);
    check('...an airstrike: a jet bombs a line down your road', launched && !!bombs, await stats());
    await goLevel(10);
    await H.sleep(6000);
    const war = await ev(() => { const v = document.getElementById('chaosVig'); return { vig: v.style.display === 'block' && +v.style.opacity > 0.3, ships: window.HX.CHAOS.air.filter((a) => a.kind === 'ship').length, lv: window.HX.RUN.level }; });
    check('level 10, total war: the sky goes red', war.lv === 10 && war.vig, war);
    const ships2 = await until(() => window.HX.CHAOS.air.filter((a) => a.kind === 'ship').length >= 2, 30000);
    check('...two gunships', !!ships2);
    await H.shot(page, 'chaos-5-war');
    const fps = await H.fps(page, 3000);
    check('...and it all stays smooth', fps >= 40, fps);
    const dmg = await ev(() => window.__dmg.car);
    console.log('       (damage the getaway car took from level 6 to 10 with the autopilot driving: ' + Math.round(dmg) + ')');
    await ev(() => clearInterval(window.__keep));

    // ---------------------------------------------------------------- 4. explosions
    await ev(() => { const HX = window.HX; HX.RUN.stop(); HX.CHAOS.clear(); HX.G.stars = 0; for (const c of HX.cars.slice()) if (c.ai && c.ai.pol) HX.removeCar(c); });
    await H.sleep(3500);       // (the autopilot gives up once the stars are gone)
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (!p.car) { const g = HX.makeCar('getaway', p.pos.x, p.pos.z, 0); HX.G.car = g; HX.seatPlayer(p, g, 0); } const c = p.car; c.hp = c.maxHp; c.speed = 0; if (c.ph) { c.ph.vx = c.ph.vz = c.ph.w = 0; } });
    const bx = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, x = c.pos.x - Math.sin(c.h) * 30, z = c.pos.z - Math.cos(c.h) * 30;
      const v = HX.makeCar('traffic:sedan', x + 1.5, z, 0.3); v.ai = null; const n = HX.makeNpc('cop', x - 2, z + 1, 0);
      const props = HX.props.near(x, z, 5).filter((q) => q.state === 0).length;
      window.__b = { v, n, x, z, props, hp: v.hp };
      return { x, z, props }; });
    await H.sleep(200);
    await ev(() => {
      const b = window.__b; b.maxY = 0;
      const t0 = performance.now();
      const watch = () => { b.maxY = Math.max(b.maxY, b.v.pos.y); if (performance.now() - t0 < 900) requestAnimationFrame(watch); };
      window.HX.CHAOS.boom(b.x, 0.5, b.z, 6.5, 190);
      requestAnimationFrame(watch);
    });
    await H.sleep(1000);
    const maxY = await ev(() => window.__b.maxY);
    const after = await ev(() => { const HX = window.HX, b = window.__b; return { hp: b.v.hp, was: b.hp, moved: Math.hypot(b.v.pos.x - b.x - 1.5, b.v.pos.z - b.z), cop: b.n.dead, scorch: HX.CHAOS.stats.booms > 0 }; });
    check('an explosion hurts a car, throws it and makes it hop', after.hp < after.was - 60 && maxY > 0.3, { hp: Math.round(after.hp), was: after.was, hop: Math.round(maxY * 100) / 100 });
    check('...and knocks down someone standing next to it', after.cop, after);
    await H.sleep(1500);
    const landed = await ev(() => window.__b.v.pos.y);
    check('...the car comes back down', landed <= 0.3, landed);
    // a close shave scores
    await reviveRun(9);
    await ev(() => { const HX = window.HX; HX.RUN.start(); HX.G.step = 'run'; if (HX.WANTED && HX.WANTED.restart) { HX.WANTED.restart(); HX.WANTED.encOff = true; }   /* (js/chaos.js's own units and weapons here: the director's encounters - spikes, roadblocks - have js/wanted.js's test) */ HX.CHAOS.clear(); });
    await H.sleep(1400);
    const s0 = await ev(() => window.HX.RUN.score);
    await ev(() => { const HX = window.HX, p = HX.G.players[0], c = p.car || p; HX.CHAOS.boom(c.pos.x + Math.cos(c.h || 0) * 11, 0.5, c.pos.z - Math.sin(c.h || 0) * 11, 5.5, 120); });
    await H.sleep(400);
    const s1 = await ev(() => window.HX.RUN.score);
    check('a blast that just misses you scores a close shave', s1 - s0 >= 25, { before: s0, after: s1 });
    // the crew can shoot a gunship down: it crashes and blows up, and that's worth 500
    await reviveRun(9);
    const shotAt = await ev(() => { const HX = window.HX, p = HX.G.players[0]; HX.CHAOS.debug.ship(); const sh = HX.CHAOS.air[HX.CHAOS.air.length - 1];
      // (close and high up, so no building stands in the way: shots don't go through buildings)
      p.pitch = 0.9; const yaw = p.car && p.seat === 0 ? p.car.h + (p.camOff || 0) : p.yaw, cp = Math.cos(p.pitch), o = p.cam.position;
      sh.pos.set(o.x - Math.sin(yaw) * cp * 16, o.y + Math.sin(p.pitch) * 16, o.z - Math.cos(yaw) * cp * 16);
      const hp0 = sh.hp; for (let i = 0; i < 3; i++) HX.fire('shot', { pos: p.pos, by: p }); return { hp0, hp: sh.hp }; });
    check('the crew\'s shots hit a gunship', shotAt.hp < shotAt.hp0, shotAt);
    const g0 = await ev(() => ({ score: window.HX.RUN.score, booms: window.HX.CHAOS.stats.booms }));
    await ev(() => { const A = window.HX.CHAOS.air; window.__ship = A.find((a) => a.kind === 'ship' && a.state !== 'down'); return window.HX.CHAOS.debug.downShip(); });
    // (that ship: at level 9-10 another one may come in meanwhile)
    const crashed = await until((g0) => window.HX.CHAOS.stats.booms > g0.booms && window.HX.CHAOS.air.indexOf(window.__ship) < 0 ? { gain: window.HX.RUN.score - g0.score } : 0, 15000, g0);
    check('...shot down, it falls and blows up where it lands (+500)', !!crashed && crashed.gain >= 500, crashed);
    // a wrecked tank is worth 600
    const w0 = await ev(() => window.HX.RUN.score);
    await ev(() => { const HX = window.HX, c = HX.G.players[0].car, u = HX.makeCar('police:tank', c.pos.x + 300, c.pos.z + 300, 0); u.ai = { pol: true, mode: 'block', t: 0 }; u.crew = 0; HX.carHurt(u, 5000); });
    await H.sleep(500);
    const w1 = await ev(() => window.HX.RUN.score);
    check('destroying a tank is worth 600', w1 - w0 >= 600, { gain: w1 - w0 });
    // a new run clears the mines, shells and aircraft
    await goLevel(9); await H.sleep(500); await ev(() => { const HX = window.HX, c = HX.G.players[0].car; HX.CHAOS.debug.mine(c.pos.x + 50, c.pos.z); HX.CHAOS.debug.ship(); });
    await H.sleep(500);
    await ev(() => window.HX.fire('start'));
    const clean = await ev(() => ({ mines: window.HX.CHAOS.mines.length, air: window.HX.CHAOS.air.length, shots: window.HX.CHAOS.shots.length }));
    check('a new run starts clean (no mines, aircraft or shells left over)', clean.mines === 0 && clean.air === 0 && clean.shots === 0, clean);
    check('no errors on the page', t.errors.length === 0, t.errors.slice(0, 5));
  } catch (e) { check('the test ran', false, String(e && e.stack || e)); }
  finally { await t.close(); }

  // ---------------------------------------------------------------- 5. online
  const o = await H.start({ query: '?seed=4242', w: 800, h: 450 });
  try {
    const A = o.page, B = await o.second({ query: '?seed=4242', w: 800, h: 450 });
    const ev2 = (pg, fn, ...a) => pg.evaluate(fn, ...a);
    const until2 = async (pg, fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev2(pg, fn, ...a); if (v) return v; await H.sleep(300); } return null; };
    await ev2(A, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev2(A, () => document.getElementById('netCreate').click());
    const code = await until2(A, () => document.getElementById('netCodeShow').textContent, 30000);
    await ev2(B, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev2(B, (c) => { document.getElementById('netCode').value = c; document.getElementById('netJoin').click(); }, code);
    await until2(B, () => document.querySelectorAll('#netChars .ch').length, 60000);
    await ev2(B, () => document.querySelectorAll('#netChars .ch')[3].click());
    await until2(A, () => !document.getElementById('netGo').disabled, 20000);
    await ev2(A, () => document.getElementById('netGo').click());
    const go = await until2(B, () => window.HX.G.phase === 'play' && window.HX.G.step === 'run', 30000);
    check('online: the escape starts on both pages', !!go);
    // level 9 from the table, not a baked-in score: the thresholds in js/run.js are tuning, and a
    // literal here quietly stopped testing anything when they changed
    await ev2(A, () => { const HX = window.HX; HX.RUN.debugAdd(Math.max(0, HX.RUN.LV[8] - HX.RUN.score + 5)); window.__keep = setInterval(() => { for (const p of HX.G.players) { if (p.car) p.car.hp = p.car.maxHp; } }, 200); });
    await H.sleep(800);       // (level 9 on the host's next step; mines only stay from level 8)
    await ev2(A, () => { const HX = window.HX, c = HX.G.players[0].car || HX.G.players[0]; for (let i = 0; i < 8; i++) HX.CHAOS.debug.mine(c.pos.x + 30 + i * 9, c.pos.z + 34); HX.CHAOS.debug.ship(); });
    await H.sleep(1500);
    await ev2(A, () => { const HX = window.HX, c = HX.G.players[0].car || HX.G.players[0]; HX.CHAOS.boom(c.pos.x + 25, 0.5, c.pos.z + 25, 6, 50); });
    const seen = await until2(B, () => { const C = window.HeistChaos.state; return C.net.mines.size >= 3 && C.net.air.size >= 1 && C.net.seen > 0 ? { mines: C.net.mines.size, air: C.net.air.size, booms: C.net.seen } : 0; }, 15000);
    check('online: the other page sees the mines, the gunship and the explosions', !!seen, seen);
    const heavy = await until2(B, () => window.HX.cars.some((c) => /^police:(jeep|suv|tank)$/.test(c.model)) ? window.HX.cars.filter((c) => /^police:/.test(c.model)).map((c) => c.model).join(',') : 0, 40000);
    check('online: ...and the heavy units', !!heavy, heavy);
    await H.shot(B, 'chaos-6-online-guest');
    check('online: no errors on either page', o.errors.length === 0, o.errors.slice(0, 5));
  } catch (e) { check('the online part ran', false, String(e && e.stack || e)); }
  finally { await o.close(); }
  console.log(fails ? fails + ' FAILED' : 'ALL OK');
  process.exit(fails ? 1 : 0);
})();
