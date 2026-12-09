// HANDOFF §5.2 "the getaway car gets stuck ~18 m north of the driveway": holding W straight out of the driveway
// crosses the street and hits the garden wall opposite (x -83.7..-83.0, z 30.4..49.4). This logs what the car touches
// when it stops, then checks the car can back out and drive on (it must: it was never wedged).  node tools/stuck-car.test.js
'use strict';
const H = require('./harness');

(async () => {
  const t = await H.start();
  const { page } = t;
  try {
    const t0 = Date.now();
    console.log('step after intro:', await H.solo(page), `(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    await page.evaluate(() => { const p = window.HX.G.players[0]; p.pos.set(-86.8, 0, 70.5); });
    await H.sleep(300);
    await H.tap(page, 'KeyE');
    await H.sleep(600);
    console.log('after E:', JSON.stringify(await H.state(page)));
    await page.keyboard.down('KeyW');
    let last = null, stallAt = null;
    for (let i = 0; i < 40; i++) {
      await H.sleep(250);
      const s = await H.state(page);
      if (i % 4 === 0) console.log((i / 4).toFixed(0) + 's', JSON.stringify(s.car));
      if (s.car && last && Math.hypot(s.car.pos[0] - last[0], s.car.pos[1] - last[1]) < 0.05 && i > 6) { stallAt = s.car.pos; break; }
      last = s.car && s.car.pos;
    }
    if (stallAt) {
      console.log('STALLED at', stallAt);
      const why = await page.evaluate(() => {
        const HX = window.HX, c = HX.G.players[0].car, r = (v) => Math.round(v * 100) / 100;
        const out = { ph: {}, boxes: [], cars: [], props: [] };
        if (c.ph) for (const k in c.ph) { const v = c.ph[k]; if (typeof v === 'number' || typeof v === 'boolean') out.ph[k] = typeof v === 'number' ? r(v) : v; }
        const near = HX.boxesNear ? HX.boxesNear(c.pos.x, c.pos.z, 6) : HX.boxes;
        for (const b of near || []) {
          const d = Math.max(b.x0 - c.pos.x, c.pos.x - b.x1, b.z0 - c.pos.z, c.pos.z - b.z1);
          if (d < 4) out.boxes.push({ x: [r(b.x0), r(b.x1)], z: [r(b.z0), r(b.z1)], y: [r(b.y0 || 0), r(b.y1)], camOnly: !!b.camOnly, tag: b.tag || b.kind || b.name || '', d: r(d) });
        }
        for (const o of HX.cars) if (o !== c && o.pos.distanceTo(c.pos) < 8) out.cars.push({ id: o.id, kind: o.kind, model: o.model, pos: [r(o.pos.x), r(o.pos.z)], d: r(o.pos.distanceTo(c.pos)) });
        const props = HX.props && (HX.props.list || HX.props.items || HX.props.all);
        if (props && props[Symbol.iterator]) for (const p of props) { const pp = p.pos || p.p || p; if (pp && pp.x !== undefined && Math.hypot(pp.x - c.pos.x, pp.z - c.pos.z) < 6) out.props.push({ kind: p.kind || p.type, pos: [r(pp.x), r(pp.z)], broken: !!p.broken }); }
        out.propsApi = HX.props ? Object.keys(HX.props) : null;
        out.v = { reach: c.v && c.v.reach, len: c.len, wid: c.wid, half: c.half };
        return out;
      });
      console.log(JSON.stringify(why, null, 1));
    } else console.log('no stall in 10 s');
    await page.keyboard.up('KeyW');
    // can it get away? reverse, then steer left with throttle
    await H.hold(page, 'KeyS', 1500); console.log('after reverse 1.5 s', JSON.stringify((await H.state(page)).car));
    await page.keyboard.down('KeyA'); await page.keyboard.down('KeyW'); await H.sleep(2000);
    console.log('after left+throttle 2 s', JSON.stringify((await H.state(page)).car));
    await page.keyboard.up('KeyA'); await H.sleep(2500);
    console.log('after throttle 2.5 s more', JSON.stringify((await H.state(page)).car));
    await page.keyboard.up('KeyW');
    await H.shot(page, 'stuck-car');
    // the real check: from the stop, can a player reverse out and drive off along the street?
    const back = await page.evaluate(() => window.__AP.driveTo(-30, 60, { vmax: 14, arrive: 8, timeout: 30000 }));
    console.log('drive on along the street:', back.ok ? 'OK' : 'FAILED', JSON.stringify(back));
    if (!back.ok) process.exitCode = 1;
    console.log('errors:', t.errors.length ? t.errors.slice(0, 10) : 'none');
  } finally { await t.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
