// Juice in the escape run (js/juice.js, with js/run.js and js/pickups.js):
//   1. a big crash shakes the camera and stops the game for a blink of slow motion; a small bump doesn't
//   2. a takedown: a police car you ram is wrecked: "TAKEDOWN!", slow motion, +50
//   3. your own car wrecked: a long slow motion and a big shake
//   4. the combo meter (three things in a row: "COMBO x2.0", gone when the chain runs out)
//   5. speed lines at full speed and on nitro (none when slow); a whoosh on a near miss
//   6. online: no slow motion on either page (one clock), the guest's takedown on both
//   node tools/juice.test.js            (screenshots in tools/.out/juice-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const until = async (fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(fn, ...a); if (v) return v; await H.sleep(150); } return null; };
  // the car on the run's start street at speed v, a car of model m parked d m ahead in its lane (or none); a recorder
  // of the slow motion and the shake
  const stage = (v, m, d, side) => ev((v, m, d, side) => {
    const HX = window.HX, p = HX.G.players[0], c = p.car, s = HX.ENDLESS.startAt(0, 0), ph = window.HeistVehicles.debug.phys(c), fx = -Math.sin(s.h), fz = -Math.cos(s.h);
    for (const o of HX.cars.slice()) if (o !== c && !o.__keep) HX.removeCar(o);
    c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; ph.vx = fx * v; ph.vz = fz * v; ph.w = 0; c.speed = v; ph.sp = v; c.steer = 0; c.hp = c.maxHp;
    let o = null;
    if (m) { o = HX.makeCar(m, s.x + fx * d + fz * (side || 0), s.z + fz * d - fx * (side || 0), s.h); window.__o = o; }
    window.__rec = { minTs: 1, maxShake: 0 }; clearInterval(window.__ri);
    window.__ri = setInterval(() => { const r = window.__rec; r.minTs = Math.min(r.minTs, HX.timeScale); r.maxShake = Math.max(r.maxShake, p.shake || 0); }, 10);
    return { hp: o ? o.hp : 0 };
  }, v, m, d, side || 0);
  const rec = () => ev(() => Object.assign({ ts: window.HX.timeScale }, window.__rec));
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(3000);
    await ev(() => { const HX = window.HX; HX.setTimeOfDay && HX.setTimeOfDay(14, Infinity); HX.VEH.noSpawn = true;
      window.__keepP = setInterval(() => { const p = HX.G.players[0]; if (p.hp < 100 && !p.down) p.hp = 100; }, 300);
      window.__noCops = setInterval(() => { for (const c of HX.cars.slice()) if (c.ai && c.ai.pol) HX.removeCar(c); for (const n of HX.npcs.slice()) if (/cop|swat|soldier/.test(n.type)) HX.removeNpc(n); }, 150);
      HX.PICKUPS.noSpawn = true; HX.PICKUPS.clear(); });

    // ---------------------------------------------------------------- 1. crashes
    await stage(30, 'police:swat', 22);
    await page.keyboard.down('KeyW'); await H.sleep(1400); await page.keyboard.up('KeyW');
    const big = await rec(); const st1 = await ev(() => Object.assign({}, window.HX.JUICE.stats));
    check('a big crash (30 m/s into a SWAT truck): the camera shakes hard', big.maxShake > 0.45, big.maxShake);
    check('...and the game stops for a blink (slow motion, then normal again)', big.minTs < 0.5 && st1.hitstops >= 1, { min: big.minTs, hitstops: st1.hitstops });
    await H.sleep(800);
    check('...back to normal speed', (await rec()).ts === 1);
    await H.sleep(3200);         // (the blink has a cooldown)
    await stage(7, 'traffic', 9);
    await page.keyboard.down('KeyW'); await H.sleep(1500); await page.keyboard.up('KeyW');
    const small = await rec(); const st2 = await ev(() => Object.assign({}, window.HX.JUICE.stats));
    check('a little bump: hardly a shake, no slow motion', small.maxShake < 0.3 && small.minTs === 1 && st2.hitstops === st1.hitstops, small);

    // ---------------------------------------------------------------- 2. a takedown
    await H.sleep(3600);
    const sc0 = await ev(() => window.HX.RUN.score);
    await stage(28, 'police', 24);
    await ev(() => { window.__o.hp = 25; });
    await page.keyboard.down('KeyW'); await H.sleep(1500); await page.keyboard.up('KeyW');
    const td = await ev(() => { const HX = window.HX, p = HX.G.players[0], b = p.hud.el.querySelector('.jBanner');
      return { wreck: window.__o.wreck, n: HX.JUICE.stats.takedowns, banner: b ? b.textContent : '', go: !!(b && b.classList.contains('go')), pops: [...document.querySelectorAll('#runPop div')].map((d) => d.textContent) }; });
    await H.shot(page, 'juice-1-takedown');
    const td2 = await rec(); const sc1 = await ev(() => window.HX.RUN.score);
    check('a takedown: ram a police car until it\'s wrecked: "TAKEDOWN!" across the view', td.wreck && td.n >= 1 && td.banner === 'TAKEDOWN!' && td.go, td);
    check('...slow motion while it burns', td2.minTs <= 0.35, td2.minTs);
    check('...and +50 for it', td.pops.some((s) => /Takedown/.test(s)) && sc1 - sc0 >= 50, { pops: td.pops, pts: sc1 - sc0 });
    // a police car wrecked by something else is no takedown
    const n0 = await ev(() => window.HX.JUICE.stats.takedowns);
    await ev(() => { const HX = window.HX, c = HX.G.players[0].car, o = HX.makeCar('police', c.pos.x + 60, c.pos.z + 60, 0); HX.carHurt(o, 9999); });
    await H.sleep(400);
    check('...a police car wrecked by something else isn\'t one', (await ev(() => window.HX.JUICE.stats.takedowns)) === n0);

    // ---------------------------------------------------------------- 3. your car wrecked
    await H.sleep(1500);
    await stage(0);
    await ev(() => { const HX = window.HX, c = HX.G.players[0].car; HX.carHurt(c, c.hp + 10); });
    await H.sleep(500);
    const wr = await rec(); const st3 = await ev(() => Object.assign({}, window.HX.JUICE.stats));
    // (the burnt material: the one most of the car's own meshes now share)
    const burnt = await ev(() => { const HX = window.HX, p = HX.G.players[0], c = p.car, mine = new Set(), use = new Map();
      p.m.group.traverse((o) => { if (o.isMesh) mine.add(o); });
      c.v.group.traverse((o) => { if (o.isMesh && !mine.has(o)) use.set(o.material, (use.get(o.material) || 0) + 1); });
      const bm = [...use.entries()].sort((a, b) => b[1] - a[1])[0][0]; let n = 0;
      for (const o of mine) if (o.material === bm) n++;
      return { carBurnt: use.get(bm), squirrelBurnt: n, squirrel: mine.size, inCar: p.car === c }; });
    check('...the car burns, the squirrel in it doesn\'t', burnt.carBurnt > 10 && burnt.squirrel > 0 && burnt.squirrelBurnt === 0 && burnt.inCar, burnt);
    check('your car wrecked: a long slow motion and a big shake', wr.minTs <= 0.3 && wr.ts < 0.6 && wr.maxShake > 0.8 && st3.wrecks >= 1, wr);
    await H.sleep(2200);
    check('...then normal again', (await rec()).ts === 1);
    await ev(() => { const HX = window.HX, p = HX.G.players[0], s = HX.ENDLESS.startAt(0, 0), old = p.car; HX.unseatPlayer(p); const c = HX.makeCar('getaway', s.x, s.z, s.h); HX.seatPlayer(p, c, 0); if (old) HX.removeCar(old); HX.G.car = c; });
    await H.sleep(600);

    // ---------------------------------------------------------------- 4. the combo meter
    await ev(() => { const R = window.HX.RUN; R.award(10, 'one'); R.award(10, 'two'); R.award(10, 'three'); });
    await H.sleep(250);
    const cm = await ev(() => { const el = window.HX.G.players[0].hud.el.querySelector('.jCombo'); return el ? { show: el.style.display, text: el.textContent, bar: el.querySelector('u').style.width } : null; });
    check('the combo meter: three in a row, "COMBO x2.0" and the time left', cm && cm.show === 'block' && /COMBO ×2\.0/.test(cm.text) && parseInt(cm.bar, 10) > 70, cm);
    await H.shot(page, 'juice-2-combo');
    await H.sleep(3300);
    check('...gone when the chain runs out', (await ev(() => window.HX.G.players[0].hud.el.querySelector('.jCombo').style.display)) === 'none');

    // ---------------------------------------------------------------- 5. speed lines, a near miss
    const lines = async () => ev(() => { const cv = window.HX.G.players[0].hud.el.querySelector('.jLines'); if (!cv || cv.style.display !== 'block') return 0;
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
    await stage(44);
    await page.keyboard.down('KeyW'); await H.sleep(300);
    const fast = await lines(); await H.shot(page, 'juice-3-speed');
    await page.keyboard.up('KeyW');
    await stage(10); await H.sleep(300);
    const slowL = await lines();
    check('speed lines at full speed (44 m/s), none at 10', fast > 200 && slowL === 0, { fast, slow: slowL });
    await stage(18); await ev(() => { window.HX.G.players[0].car.nitroT = 5; });
    await H.sleep(300);
    const nos = await lines();
    check('...and on nitro', nos > 200, nos);
    await ev(() => { window.HX.G.players[0].car.nitroT = 0; });
    const nm0 = await ev(() => ({ near: window.HX.RUN.summary().near, w: window.HX.JUICE.stats.nearWhoosh }));
    await stage(26, 'traffic', 16, 2.7);
    await page.keyboard.down('KeyW'); await H.sleep(1200); await page.keyboard.up('KeyW');
    const nm1 = await ev(() => ({ near: window.HX.RUN.summary().near, w: window.HX.JUICE.stats.nearWhoosh }));
    check('a near miss: a whoosh with the points', nm1.near > nm0.near && nm1.w > nm0.w, { before: nm0, after: nm1 });
    check('no errors (one page)', t.errors.length === 0, t.errors.slice(0, 5));
  } catch (e) { check('the solo part ran', false, String(e && e.stack || e)); }
  await t.close();

  // ---------------------------------------------------------------- 6. online
  const o = await H.start({ query: '?seed=4242', w: 800, h: 450 });
  try {
    const A = o.page, B = await o.second({ query: '?seed=4242', w: 800, h: 450 });
    const ev2 = (pg, fn, ...a) => pg.evaluate(fn, ...a);
    const until2 = async (pg, fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev2(pg, fn, ...a); if (v) return v; await H.sleep(250); } return null; };
    await ev2(A, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev2(A, () => document.getElementById('netCreate').click());
    const code = await until2(A, () => document.getElementById('netCodeShow').textContent, 30000);
    await ev2(B, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev2(B, (c) => { document.getElementById('netCode').value = c; document.getElementById('netJoin').click(); }, code);
    await until2(B, () => document.querySelectorAll('#netChars .ch').length, 60000);
    await ev2(B, () => document.querySelectorAll('#netChars .ch')[3].click());
    await until2(A, () => !document.getElementById('netGo').disabled, 20000);
    await ev2(A, () => document.getElementById('netGo').click());
    const go = await until2(B, () => window.HX.G.phase === 'play' && window.HX.G.step === 'run' && window.HX.G.players.some((p) => !p.remote && p.car), 30000);
    check('online: the escape starts on both pages', !!go);
    await H.sleep(2000);
    for (const pg of [A, B]) await ev2(pg, () => { window.__minTs = 1; clearInterval(window.__mi); window.__mi = setInterval(() => { window.__minTs = Math.min(window.__minTs, window.HX.timeScale); }, 10); });
    // the guest at the wheel of its own car, a weak police car in front of it
    await ev2(A, () => { const HX = window.HX, g = HX.G.players.find((p) => p.remote), me = HX.G.players.find((p) => !p.remote), m = me.car;
      const c = HX.makeCar('getaway', m.pos.x - Math.cos(m.h) * 6, m.pos.z + Math.sin(m.h) * 6, m.h); HX.seatPlayer(g, c, 0); });
    await until2(B, () => { const HX = window.HX, me = HX.G.players.find((p) => !p.remote); return me.car && me.seat === 0 && !me.car.remote; }, 8000);
    await H.sleep(800);
    const sp = await ev2(B, () => { const HX = window.HX, me = HX.G.players.find((p) => !p.remote), c = me.car, s = HX.ENDLESS.startAt(c.pos.x + 200, c.pos.z + 200), ph = window.HeistVehicles.debug.phys(c);
      c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; ph.vx = ph.vz = 0; ph.w = 0; c.speed = 0; return { x: s.x, z: s.z, h: s.h }; });
    await H.sleep(900);
    const sc0 = await ev2(A, (s) => { const HX = window.HX, fx = -Math.sin(s.h), fz = -Math.cos(s.h);
      for (const c of HX.cars.slice()) if (!HX.G.players.some((p) => p.car === c) && Math.hypot(c.pos.x - s.x, c.pos.z - s.z) < 90) HX.removeCar(c);
      const o2 = HX.makeCar('police', s.x + fx * 26, s.z + fz * 26, s.h); o2.hp = 25; window.__o = o2; return HX.RUN.score; }, sp);
    await H.sleep(700);
    await ev2(B, () => { const HX = window.HX, c = HX.G.players.find((p) => !p.remote).car, ph = window.HeistVehicles.debug.phys(c); ph.vx = -Math.sin(c.h) * 26; ph.vz = -Math.cos(c.h) * 26; c.speed = 26;
      window.__gl = []; clearInterval(window.__gi); window.__gi = setInterval(() => { if (window.__gl.length > 30) return; const cop = HX.cars.filter((o) => o.kind === 'police').sort((a, b) => Math.hypot(a.pos.x - c.pos.x, a.pos.z - c.pos.z) - Math.hypot(b.pos.x - c.pos.x, b.pos.z - c.pos.z))[0];
        window.__gl.push([Math.round(c.speed), cop ? +Math.hypot(cop.pos.x - c.pos.x, cop.pos.z - c.pos.z).toFixed(1) : -1, cop ? (cop.wreck ? 'W' : cop.id) : '-', c.remote ? 'R' : 'L']); }, 100); });
    await B.keyboard.down('KeyW'); await H.sleep(1600); await B.keyboard.up('KeyW');
    const gB = await until2(B, () => { const b = window.HX.G.players.find((p) => !p.remote).hud.el.querySelector('.jBanner'); return b && b.classList.contains('go') ? b.textContent : 0; }, 3000);
    const hA = await ev2(A, () => ({ wreck: window.__o.wreck, n: window.HX.JUICE.stats.takedowns, score: window.HX.RUN.score }));
    if (!(gB === 'TAKEDOWN!' && hA.wreck)) console.log('   (the guest\'s car: speed, metres to the nearest police car, its id, ours to move)', JSON.stringify(await ev2(B, () => window.__gl)), JSON.stringify(await ev2(A, () => ({ cop: window.__o.id, at: [Math.round(window.__o.pos.x), Math.round(window.__o.pos.z)], alive: window.HX.cars.includes(window.__o) }))), JSON.stringify(sp));
    check('online: the other player\'s takedown: the banner on their page, the points on the host\'s', gB === 'TAKEDOWN!' && hA.wreck && hA.n >= 1 && hA.score - sc0 >= 50, { guest: gB, host: hA, pts: hA.score - sc0 });
    await H.shot(B, 'juice-4-online-guest');
    const tsA = await ev2(A, () => window.__minTs), tsB = await ev2(B, () => window.__minTs);
    check('online: no slow motion on either page (they share one clock)', tsA === 1 && tsB === 1, { host: tsA, guest: tsB });
    check('online: no errors on either page', o.errors.length === 0, o.errors.slice(0, 5));
  } catch (e) { check('the online part ran', false, String(e && e.stack || e)); }
  finally { await o.close(); }
  console.log(fails ? fails + ' FAILED' : 'ALL OK');
  process.exit(fails ? 1 : 0);
})();
