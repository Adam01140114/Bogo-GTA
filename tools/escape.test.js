// The getaway from checkpoint B (at the bank with the cash, 3 stars): drive away along Route 9 and lose the cops.
// Logs the driver's and partner's state at every stall.  node tools/escape.test.js
'use strict';
const H = require('./harness');
(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  try {
    await H.solo(page);
    await ev(() => window.HX.checkpoint('B'));
    await H.sleep(1500);
    const wait = Number(process.env.WAIT || 0);
    if (wait) { console.log('waiting', wait, 's for the police'); await H.sleep(wait * 1000); }
    console.log('start', JSON.stringify(await H.state(page)), 'police', await ev(() => window.HX.cars.filter((c) => c.kind === 'police').length));
    const r = await ev(() => window.__AP.escape(420000));
    for (const L of r.legs) console.log('leg', JSON.stringify(L));
    console.log('escape', r.ok ? 'LOST THEM' : 'not lost', r.t + 's');
    for (let i = 0; i < 60 && (await ev(() => window.HX.G.step)) === 'lose'; i++) await H.sleep(500);
    console.log('crime kinds', JSON.stringify(await ev(() => { const k = {}; for (const e of window.HeistPolice.log) if (e.type === 'crime') k[e.kind] = (k[e.kind] || 0) + 1; return k; })));
    console.log('end step', await ev(() => window.HX.G.step), 'stats', JSON.stringify(await ev(() => window.HeistPolice && window.HeistPolice.stats)));
    await H.shot(page, 'escape-end');
  } finally { console.log('errors', JSON.stringify(t.errors.slice(0, 8))); await t.close(); }
})();
