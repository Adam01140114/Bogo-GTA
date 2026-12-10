// Arriving at the bank counts however you come: parked anywhere near it (not just the one spot), on foot from home,
// or in a stolen car (which then becomes the getaway car); then inside, the hold-up and the vault prompt.
//   node tools/bank.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const step = () => ev(() => window.HX.G.step);
  const waitStep = async (want, ms = 4000) => { let s = ''; for (let i = 0; i < ms / 100; i++) { s = await step(); if (s === want) break; await H.sleep(100); } return s; };
  const fresh = async () => { await ev(() => { window.HX.checkpoint('A'); }); await H.sleep(800); for (let i = 0; i < 60 && (await step()) === 'intro'; i++) { await ev(() => { if (window.HX.Cinema && window.HX.Cinema.skip) window.HX.Cinema.skip(); }); await H.sleep(150); } await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); }); };
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
    // 1. the getaway car parked on the street 28 m from the bank's car park, then walk in
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; HX.seatPlayer(p, HX.G.car, 0); });
    check('in the car: drive to the bank', await waitStep('drive') === 'drive', await step());
    await ev(() => { const c = window.HX.G.car; c.pos.set(70, 0, -60); c.prev.copy(c.pos); c.h = 0; c.speed = 0; c.ph = null; });
    check('parked on the street near the bank (not the marked spot): go inside', await waitStep('enter') === 'enter', await step());
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; HX.unseatPlayer(p); p.pos.set(84, 0, -32); p.prev.copy(p.pos); });
    check('walk inside: hold up the teller', await waitStep('holdup') === 'holdup', await step());
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; p.pos.set(88, 0, -34); p.prev.copy(p.pos); });
    await H.sleep(500); await ev(() => window.__AP.set(3, 1)); await H.sleep(500); await ev(() => window.__AP.set(3, 0));
    check('hands up: now the vault', await waitStep('vault') === 'vault', await step());
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; p.pos.set(90.2, 0, -32); p.prev.copy(p.pos); });
    await H.sleep(300);
    const prompt = await ev(() => { const el = document.querySelector('.prompt, #prompt, [data-prompt]'); return { step: window.HX.G.step, text: el ? el.textContent : null }; });
    await ev(() => window.__AP.set(3, 1)); await H.sleep(2500); await ev(() => window.__AP.set(3, 0));
    const v = await ev(() => window.HX.G.vault);
    check('at the vault door, holding act cracks it', v > 0.1, { vault: Math.round(v * 100) / 100, prompt });

    // 2. on foot straight from home, never getting in the car
    await fresh();
    check('back home (checkpoint A): get in the car', await step() === 'car', await step());
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(66, 0, -34); p.prev.copy(p.pos); });
    check('walk to the bank on foot: go inside', await waitStep('enter') === 'enter', await step());

    // 3. a stolen car parked round the corner: it's the getaway car now
    await fresh();
    const stolen = await ev(() => { const HX = window.HX, p = HX.G.players[0], g = HX.G.car; HX.seatPlayer(p, g, 0); return true; });
    await waitStep('drive');
    const id = await ev(() => { const HX = window.HX, p = HX.G.players[0]; HX.unseatPlayer(p); const c = HX.makeCar('traffic', 0, 0, 0); HX.seatPlayer(p, c, 0); c.pos.set(55, 0, -60); c.prev.copy(c.pos); c.speed = 0; c.ph = null; return c.id; });
    const s3 = await waitStep('enter');
    const isGetaway = await ev((id) => window.HX.G.car.id === id, id);
    check('in a stolen car parked near: go inside, and that car is the getaway car', s3 === 'enter' && isGetaway, { step: s3, isGetaway, stolen });
    // 4. far away it doesn't count
    await fresh();
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; HX.seatPlayer(p, HX.G.car, 0); });
    await waitStep('drive');
    await ev(() => { const c = window.HX.G.car; c.pos.set(0, 0, -120); c.prev.copy(c.pos); c.speed = 0; c.ph = null; });
    await H.sleep(800);
    check('stopped a block away (100 m): still "drive to the bank"', await step() === 'drive', await step());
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
