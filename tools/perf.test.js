// Performance round the world, desktop ('high') and a phone ('low', touch emulated): draw calls, triangles, fps at
// home, downtown, the bridge, the docks, the countryside, Oakridge.  node tools/perf.test.js
// (fps here is this machine's GPU; the calls and triangles are what matter for slower ones)
// Fails (exit 1) over the budgets in QUALITY.md: desktop 400 calls / 650k triangles, phone 250 / 400k, or page errors.
'use strict';
const H = require('./harness');
const PLACES = [['home', -84, 70, 0], ['downtown', 0, -60, 0], ['bridge', 455, 3, -Math.PI / 2], ['docks', 556, -250, 0], ['country', -380, -24, Math.PI / 2], ['oakridge', 0, -400, 0],
  ['speedway', 575, 200, -Math.PI / 2], ['airport', -146, 690, Math.PI * 0.85], ['causeway', 1040, 0, -Math.PI / 2], ['lake', -930, 420, Math.PI * 0.75]];
const BUDGET = { 'desktop high': { calls: 400, tris: 650000 }, 'phone low': { calls: 250, tris: 400000 } };
let over = 0;
(async () => {
  for (const [label, opts] of [['desktop high', {}], ['phone low', { device: 'iPhone 13' }]]) {
    const t = await H.start(opts); const { page } = t;
    try {
      const q = await page.evaluate(() => window.HX.quality);
      await page.click('#soloBtn').catch(() => page.evaluate(() => document.getElementById('soloBtn').click())); await H.sleep(400);
      await page.evaluate(() => document.getElementById('pickGo').click());
      for (let i = 0; i < 300 && (await page.evaluate(() => window.HX.G.step)) === 'intro'; i++) { await page.evaluate(() => { const HX = window.HX; if (HX.Cinema && HX.Cinema.skip) HX.Cinema.skip(); }); await page.keyboard.down('Enter'); await H.sleep(80); await page.keyboard.up('Enter'); await H.sleep(80); }
      await page.evaluate(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
      console.log(`${label} (quality ${q})`);
      for (const [name, x, z, h] of PLACES) {
        await page.evaluate((x, z, h) => { const HX = window.HX, p = HX.G.players[0], c = HX.G.car; if (p.car !== c) { if (p.car) HX.unseatPlayer(p); HX.seatPlayer(p, c, 0); } c.pos.set(x, 0, z); c.h = h; c.speed = 0; c.ph = null; p.yaw = h; }, x, z, h);
        await H.sleep(2500);
        const pf = await H.perf(page), fps = await H.fps(page, 1500);
        const B = BUDGET[label], bad = pf.calls > B.calls || pf.tris > B.tris; if (bad) over++;
        console.log(`   ${name.padEnd(9)} calls ${String(pf.calls).padStart(4)}  tris ${String(pf.tris).padStart(7)}  fps ${fps}${bad ? '   OVER BUDGET (' + B.calls + ' calls / ' + B.tris + ' tris)' : ''}`);
      }
      const errs = t.errors.filter((e) => !/favicon/.test(e));
      console.log('   page errors:', errs.length ? errs.slice(0, 6) : 'none'); if (errs.length) over++;
      await H.shot(page, 'perf-' + label.replace(/\W+/g, '-'));
    } finally { await t.close(); }
  }
  console.log(over ? `${over} OVER BUDGET` : 'ALL OK (inside the budgets)');
  process.exitCode = over ? 1 : 0;
})();
