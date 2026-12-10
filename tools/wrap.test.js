// The world wraps round (js/wrap.js): drive east over the Bay Causeway and come out on Westgate Pass, west back
// again, north up North Road to come out on South Road; walk over a seam; a police car chasing you comes along;
// the scenery carries on across each seam (ghosts), and there's no wall.   node tools/wrap.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const carAt = (x, z, h, sp) => ev((x, z, h, sp) => { const HX = window.HX, p = HX.G.players[0]; if (!p.car) HX.seatPlayer(p, HX.G.car, 0); const c = p.car; c.pos.set(x, 0, z); c.prev.copy(c.pos); c.h = h; c.speed = sp || 0; c.ph = null; p.yaw = h; p.camOff = 0; }, x, z, h, sp);
  const st = () => ev(() => { const p = window.HX.G.players[0], q = p.car ? p.car.pos : p.pos; return { x: Math.round(q.x), z: Math.round(q.z), sp: p.car ? Math.round(p.car.speed) : 0, region: window.HX.world.regionAt(q.x, q.z) }; });
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
    const w = await ev(() => { const s = window.HeistWrap && window.HeistWrap.stats; return s ? { ghosts: s.ghosts.length, boxes: s.boxes, on: window.HX.wrap.on } : null; });
    check('the world wraps: scenery and colliders copied across the seams', w && w.on && w.ghosts > 40 && w.boxes > 4, w);

    // east over the Bay Causeway
    await carAt(1020, 0, -Math.PI / 2); await H.sleep(2500);
    await H.shot(page, 'wrap-01-causeway-east');
    const shownE = await ev(() => window.HeistWrap.stats.shown);
    check('looking over the east seam: the far side is drawn (ghosts shown)', shownE > 5, { shown: shownE });
    await carAt(1060, 0, -Math.PI / 2, 22);
    await ev(() => window.__AP.set(7, 1));
    let s = null; for (let i = 0; i < 30; i++) { await H.sleep(150); s = await st(); if (s.x < 0) break; }
    await H.sleep(900); s = await st();
    await ev(() => window.__AP.set(7, 0));
    check('drive east off the edge: out on Westgate Pass, still going', s.x < -1000 && Math.abs(s.z) < 12 && s.sp > 8, s);
    await H.shot(page, 'wrap-02-westgate');
    // and back west
    await carAt(-1060, 0, Math.PI / 2, 22);
    await ev(() => window.__AP.set(7, 1));
    for (let i = 0; i < 30; i++) { await H.sleep(150); s = await st(); if (s.x > 0) break; }
    await H.sleep(600); s = await st();
    await ev(() => window.__AP.set(7, 0));
    check('and west off the other edge: back on the causeway', s.x > 1000 && Math.abs(s.z) < 12, s);
    // north up North Road, out on South Road
    await carAt(150, -1030, 0); await H.sleep(2000);
    await H.shot(page, 'wrap-03-north-pass');
    await carAt(150, -1070, 0, 20);
    await ev(() => window.__AP.set(7, 1));
    for (let i = 0; i < 30; i++) { await H.sleep(150); s = await st(); if (s.z > 0) break; }
    await H.sleep(600); s = await st();
    await ev(() => window.__AP.set(7, 0));
    check('north off the edge: out at the south end of South Road', s.z > 1000 && Math.abs(s.x - 150) < 14, s);
    await H.shot(page, 'wrap-04-south-road');

    // a police car on your tail comes along
    await carAt(1050, 0, -Math.PI / 2, 20);
    const cop = await ev(() => { const HX = window.HX, c = HX.makeCar('police', 1032, 0, -Math.PI / 2); c.speed = 20; c.ai = null; return c.id; });
    await ev(() => window.__AP.set(7, 1));
    for (let i = 0; i < 30; i++) { await H.sleep(150); s = await st(); if (s.x < 0) break; }
    await ev(() => window.__AP.set(7, 0));
    const gap = await ev((id) => { const HX = window.HX, c = HX.cars.find((o) => o.id === id), me = HX.G.players[0].car; return c ? Math.round(Math.hypot(c.pos.x - me.pos.x, c.pos.z - me.pos.z)) : -1; }, cop);
    check('a police car right behind you comes over the seam with you', gap >= 0 && gap < 80, { gap, me: s });

    // on foot
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(1098, 0, 2); p.prev.copy(p.pos); p.yaw = -Math.PI / 2; });
    await H.sleep(300);
    await page.keyboard.down('KeyW'); await H.sleep(1200); await page.keyboard.up('KeyW');
    s = await st();
    check('walk over the seam on foot', s.x < -1090 && s.x > -1110, s);
    // the radar near the seam: no errors, the map carries on
    await H.sleep(500);
    await H.shot(page, 'wrap-05-on-foot');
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
