// Acorn Airport: planes and helicopters on their stands; a plane takes off down the runway and climbs, turns; a
// helicopter lifts off, hovers and lands; a dive into the ground wrecks it.   node tools/air.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const st = () => ev(() => { const c = window.HX.G.players[0].car; return c ? { y: Math.round(c.pos.y * 10) / 10, v: Math.round(c.speed * 10) / 10, x: Math.round(c.pos.x), z: Math.round(c.pos.z), h: Math.round(c.h * 100) / 100, wreck: !!c.wreck, air: c.air, ground: c.fl && c.fl.ground } : null; });
  const keys = async (down, ms) => { for (const k of down) await page.keyboard.down(k); await H.sleep(ms); for (const k of down) await page.keyboard.up(k); };
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(-250, 0, 740); });
    await H.sleep(4500);
    const stock = await ev(() => window.HX.cars.filter((c) => c.air).map((c) => c.air + '@' + Math.round(c.pos.x) + ',' + Math.round(c.pos.z)));
    check('the airport has planes and helicopters on their stands', stock.filter((s) => /^plane/.test(s)).length >= 1 && stock.filter((s) => /^heli/.test(s)).length >= 1, stock);
    await H.shot(page, 'air-01-apron');

    // a plane: onto the runway's start, then throttle up and pull up
    const plane = await ev(() => { const HX = window.HX, p = HX.G.players[0], c = HX.cars.find((o) => o.air === 'plane' && !o.wreck); if (!c) return null; c.pos.set(-560, 0, 880); c.h = -Math.PI / 2; c.speed = 0; c.fl = null; HX.seatPlayer(p, c, 0); return c.id; });
    check('get into a plane', !!plane && (await st()).air === 'plane', await st());
    await page.keyboard.down('KeyW'); await H.sleep(3500);
    const roll = await st();
    await page.keyboard.down('Space'); await H.sleep(3500); await page.keyboard.up('Space');
    const up = await st();
    check('the plane runs down the runway and lifts off', roll.v > 15 && up.y > 8 && !up.ground, { roll, up });
    await keys(['KeyA'], 1500);
    const turned = await st();
    check('it banks and turns in the air', Math.abs(turned.h - up.h) > 0.4 && turned.y > 5, { before: up.h, after: turned.h, y: turned.y });
    await H.shot(page, 'air-02-plane');
    await page.keyboard.up('KeyW');
    // a dive into the ground: wrecked, thrown out
    await page.keyboard.down('ShiftLeft'); let crashed = false;
    for (let i = 0; i < 60 && !crashed; i++) { await H.sleep(150); crashed = await ev((id) => { const c = window.HX.cars.find((o) => o.id === id); return !!(c && c.wreck); }, plane); }
    await page.keyboard.up('ShiftLeft');
    check('dive it into the ground: wrecked, the pilot thrown out', crashed && !(await ev(() => !!window.HX.G.players[0].car)), { crashed });
    await H.shot(page, 'air-03-crash');

    // a helicopter: lift off, hover, come down gently
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; p.hp = 100; p.down = false; if (p.car) HX.unseatPlayer(p); p.pos.set(-200, 0, 762); });
    await H.sleep(2500);
    const heli = await ev(() => { const HX = window.HX, p = HX.G.players[0], c = HX.cars.filter((o) => o.air === 'heli' && !o.wreck).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0]; if (!c) return null; HX.seatPlayer(p, c, 0); return c.id; });
    check('get into a helicopter', !!heli && (await st()).air === 'heli', await st());
    await H.sleep(2000);                                          // the rotor spins up
    await keys(['Space'], 2500);
    const hov = await st();
    check('it climbs straight up', hov.y > 8, hov);
    await keys(['KeyW'], 2000);
    const flew = await st();
    check('leans forward and flies', Math.hypot(flew.x - hov.x, flew.z - hov.z) > 20, { from: [hov.x, hov.z], to: [flew.x, flew.z], y: flew.y });
    await H.shot(page, 'air-04-heli');
    await keys(['ShiftLeft'], 600);
    let landed = null; for (let i = 0; i < 40; i++) { await H.sleep(250); const s = await st(); if (s && s.y < 0.05) { landed = s; break; } await page.keyboard.down('ShiftLeft'); await H.sleep(120); await page.keyboard.up('ShiftLeft'); }
    check('comes back down and lands in one piece', landed && !landed.wreck, landed || await st());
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
