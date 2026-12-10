// Split screen: player 1 on the keyboard, player 2 on a controller (tools/autopilot.js's fake pad): two views, both
// move, both get in the car and the mission moves on; draw calls and fps with two views.  node tools/split.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  try {
    await page.click('#splitBtn'); await H.sleep(500);
    const canGo = await ev(() => !document.getElementById('pickGo').disabled);
    check('with a controller connected, split screen can start', canGo, await ev(() => document.getElementById('pickNote').textContent));
    await page.click('#pickGo');
    for (let i = 0; i < 300 && (await ev(() => window.HX.G.step)) === 'intro'; i++) { await page.keyboard.down('Enter'); await H.sleep(80); await page.keyboard.up('Enter'); await H.sleep(80); }
    const views = await ev(() => ({ views: window.HX.G.views.length, ctrl: window.HX.G.players.map((p) => p.ctrl) }));
    check('two views, player 1 local (keyboard), player 2 on the pad', views.views === 2 && views.ctrl[0] === 'local' && views.ctrl[1] === 'pad', views);
    // each player moves with their own controls
    const p0 = await ev(() => window.HX.G.players.map((p) => [p.pos.x, p.pos.z]));
    await page.keyboard.down('KeyW'); await ev(() => { window.__AP.pad.axes[1] = -1; });
    await H.sleep(1200);
    await page.keyboard.up('KeyW'); await ev(() => window.__AP.clear());
    const p1 = await ev(() => window.HX.G.players.map((p) => [p.pos.x, p.pos.z]));
    const d = p0.map((a, i) => Math.round(Math.hypot(p1[i][0] - a[0], p1[i][1] - a[1]) * 10) / 10);
    check('player 1 (keys) and player 2 (pad) both walk', d[0] > 1 && d[1] > 1, d);
    // both to the car: player 1 with E, player 2 with the pad's Y
    await ev(() => { const P = window.HX.G.players; P[0].pos.set(-86.6, 0, 70.6); P[1].pos.set(-81.4, 0, 70.6); });
    await H.sleep(500);
    await page.keyboard.down('KeyE'); await H.sleep(150); await page.keyboard.up('KeyE');
    await H.sleep(400);
    await ev(() => window.__AP.act(250));
    await H.sleep(800);
    const st = await ev(() => ({ step: window.HX.G.step, seats: window.HX.G.car.seats.slice() }));
    check('both in the car: the mission moves on to the drive', st.step === 'drive', st);
    // two on a motorcycle: player 1 drives, player 2 rides behind (inline seats)
    await ev(() => { const HX = window.HX, G = HX.G, [a, b] = G.players; for (const q of [a, b]) if (q.car) HX.unseatPlayer(q);
      const bike = HX.makeCar('bike:sport', -30, 60, -Math.PI / 2); HX.seatPlayer(a, bike, 0); HX.seatPlayer(b, bike, 1); });
    await H.sleep(800);
    const two = await ev(() => { const G = window.HX.G, c = G.players[0].car; return c ? { seats: c.seats.slice(), bike: !!(c.v && c.v.bike), partnerOn: G.players[1].car === c } : null; });
    check('two ride a motorcycle (inline seats)', two && two.bike && two.partnerOn, two);
    await H.shot(page, 'split-two-on-a-bike');
    await ev(() => { const HX = window.HX, G = HX.G; for (const q of G.players) if (q.car) HX.unseatPlayer(q); HX.seatPlayer(G.players[0], G.car, 0); HX.seatPlayer(G.players[1], G.car, 1); });
    await H.sleep(1500);
    const pf = await H.perf(page), fps = await H.fps(page, 2000);
    console.log('  split screen at home: calls', pf.calls, 'tris', pf.tris, 'fps', fps);
    check('two views still run smoothly (40+ fps)', fps >= 40, { fps });
    await H.shot(page, 'split-home');
  } catch (e) { fails++; console.log('ERROR', e.stack); }
  finally {
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    console.log('page errors:', errs.length ? errs.slice(0, 10) : 'none');
    if (errs.length) fails++;
    console.log(fails ? `${fails} FAILED` : 'ALL OK');
    process.exitCode = fails ? 1 : 0;
    await t.close();
  }
})();
