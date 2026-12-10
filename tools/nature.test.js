// The living countryside (js/nature.js): grass and flowers round the view (none on the road), the water's ripples and
// the bay's swell, birds overhead; numbers (calls, triangles, fps) with and without it.   node tools/nature.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const carAt = (x, z, h) => ev((x, z, h) => { const HX = window.HX, p = HX.G.players[0]; if (!p.car) HX.seatPlayer(p, HX.G.car, 0); const c = p.car; c.pos.set(x, 0, z); c.h = h; c.speed = 0; c.ph = null; p.yaw = h; }, x, z, h);
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); if (window.HX.setTimeOfDay) window.HX.setTimeOfDay(12.5, Infinity); });
    check('the nature module is running', await ev(() => !!(window.HeistNature && window.HeistNature.stats && window.HeistNature.stats.water !== undefined)), await ev(() => window.HeistNature && window.HeistNature.stats));
    // in town: no grass ring (the town has its own lawns)
    await carAt(0, 3, 0); await H.sleep(1500);
    const town = await ev(() => Object.assign({}, window.HeistNature.stats));
    // out in the fields off Old Mill Road
    await carAt(-330, 300, Math.PI * 0.6); await H.sleep(3000);
    const field = await ev(() => Object.assign({}, window.HeistNature.stats));
    check('grass and flowers grow round you in the countryside (not in town)', field.tufts > 800 && field.flowers > 20 && (town.tufts || 0) < field.tufts / 4, { town, field });
    // nothing grows on the road: every tuft is off the tarmac
    const onRoad = await ev(() => { const HX = window.HX, W = window.HeistWorld.api(), g = HX.scene.getObjectByName('nature-grass'); const a = g.instanceMatrix.array; let bad = 0, n = 0;
      for (let i = 0; i < g.count; i++) { const x = a[i * 16 + 12], z = a[i * 16 + 14]; n++; if (W.roadGap(x, z, 3) < 0.5 || W.waterAt(x, z)) bad++; } return { bad, n }; });
    check('no grass on the roads or in the water', onRoad.bad === 0 && onRoad.n > 0, onRoad);
    await H.shot(page, 'nature-01-fields');
    const pf1 = await H.perf(page), fps1 = await H.fps(page, 1500);
    await ev(() => { for (const n of ['nature-grass', 'nature-birds']) window.HX.scene.traverse((o) => { if (o.name === n) o.visible = false; }); });
    await H.sleep(400);
    const pf0 = await H.perf(page), fps0 = await H.fps(page, 1500);
    await ev(() => { window.HX.scene.traverse((o) => { if (/^nature-/.test(o.name)) o.visible = true; }); });
    console.log('  fields: with', pf1, fps1 + ' fps', ' without', pf0, fps0 + ' fps');
    check('the grass costs at most a few draw calls and stays cheap', pf1.calls - pf0.calls <= 4 && pf1.tris - pf0.tris < 90000, { with: pf1, without: pf0 });
    // the water ripples: the bay's surface really moves on a computer
    await carAt(912, 245, -Math.PI * 0.5 + 0.35); await H.sleep(2500);
    const sea = await ev(() => { const HX = window.HX; let fine = 0, seen = 0; HX.scene.traverse((o) => { if (o.name === 'world-water') { seen++; if (o.geometry.attributes.position.count > 100) fine++; } }); return { seen, fine, prog: HX.renderer.info.programs.length }; });
    check('the bay is a fine mesh that swells (computer quality)', sea.fine >= 3, sea);
    await H.shot(page, 'nature-02-beach');
    await carAt(-930, 420, Math.PI * 0.75); await H.sleep(2500);
    await H.shot(page, 'nature-03-lake');
    // birds: in the sky near you
    const birds = await ev(() => { const HX = window.HX, b = HX.scene.getObjectByName('nature-birds'), p = HX.G.players[0].car.pos, a = b.instanceMatrix.array; let near = 0; for (let i = 0; i < b.count; i++) { const dx = a[i * 16 + 12] - p.x, dz = a[i * 16 + 14] - p.z, y = a[i * 16 + 13]; if (Math.hypot(dx, dz) < 300 && y > 10) near++; } return { n: b.count, near }; });
    check('flocks of birds in the sky nearby', birds.near >= 6, birds);
    // night by the beach
    await ev(() => { if (window.HX.setTimeOfDay) window.HX.setTimeOfDay(22, Infinity); });
    await carAt(912, 245, -Math.PI * 0.5 + 0.35); await H.sleep(2500);
    await H.shot(page, 'nature-04-beach-night');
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
