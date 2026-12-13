// How long a run lasts with the autopilot driving, and what the chase looks like while it does.
// Used to compare tunings: node tools/survive.test.js
'use strict';
const H = require('./harness');
(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(2500);
    const near = [], spd = [];
    let t0 = Date.now(), ended = 0, lv = 1;
    for (let k = 0; k < 40 && !ended; k++) {
      await ev(() => window.__AP.escape(6000));
      const s = await ev(() => {
        const HX = window.HX, c = HX.G.players[0] && HX.G.players[0].car;
        let n = 1e9;
        if (c) for (const o of HX.cars) if (o.ai && o.ai.pol && !o.wreck && o.ai.mode !== 'leave' && o.ai.mode !== 'patrol') n = Math.min(n, Math.hypot(o.pos.x - c.pos.x, o.pos.z - c.pos.z));
        return { phase: HX.G.phase, lv: HX.RUN.level, t: Math.round(HX.RUN.t), near: Math.round(n), spd: c ? Math.round(Math.abs(c.speed)) : 0 };
      });
      lv = s.lv;
      if (s.near < 1e8) near.push(s.near);
      spd.push(s.spd);
      if (s.phase !== 'play') { ended = s.t; break; }
    }
    const avg = (a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : -1;
    console.log(JSON.stringify({ survived: ended || 'still going at ' + Math.round((Date.now() - t0) / 1000) + 's', level: lv, avgNear: avg(near), avgSpeed: avg(spd), nearSamples: near.slice(0, 12) }));
  } finally { await t.close(); }
})();
