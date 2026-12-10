// Acorn Speedway: race cars in the pits to steal, AI racers lapping, and a race (shortened to one lap): stop on the
// grid, the countdown, the laps, positions, the finish; the lap timer outside a race.   node tools/race.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
    const has = await ev(() => !!(window.HX.race && window.HX.race.track && window.HX.race.track.len));
    check('the speedway is there (a closed track)', has, await ev(() => window.HX.race ? Math.round(window.HX.race.track.len) + ' m' : 'no HX.race'));
    // to the pits on foot: race cars parked in the boxes
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(700, 0, 104); });
    await H.sleep(5000);
    const pits = await ev(() => window.HX.cars.filter((c) => c.vspot && c.vspot.kind === 'pit').map((c) => c.model));
    check('race cars parked in the pit boxes', pits.length >= 4 && pits.every((m) => /^race:racer/.test(m)), pits);
    const racers = await ev(() => window.HX.race.racers.map((c) => ({ n: c.raceNum, sp: Math.round(c.speed) })));
    check('AI racers out on the track', racers.length >= 4, racers);
    await H.sleep(4000);
    const moving = await ev(() => window.HX.race.racers.map((c) => Math.round(Math.abs(c.speed))));
    check('the racers are lapping at speed', moving.filter((v) => v > 15).length >= 3, moving);
    await H.shot(page, 'race-01-pits');
    // steal a pit car
    const pc = await ev(() => { const HX = window.HX, me = HX.G.players[0].pos; const c = HX.cars.filter((o) => o.vspot && o.vspot.kind === 'pit').sort((a, b) => a.pos.distanceTo(me) - b.pos.distanceTo(me))[0]; return c ? { id: c.id, x: c.pos.x, z: c.pos.z } : null; });
    if (pc) { await ev((c) => window.HX.G.players[0].pos.set(c.x - 2.2, 0, c.z + 0.4), pc); await H.sleep(300); await ev(() => window.__AP.act(250)); await H.sleep(800); }
    const inRacer = await ev(() => { const c = window.HX.G.players[0].car; return c ? c.model : null; });
    check('steal a race car from the pits', /^race:racer/.test(inRacer || ''), inRacer);
    // a one-lap race: onto the grid, stop, wait for the countdown
    await ev(() => { window.HX.race.track.laps = 1; const c = window.HX.G.players[0].car; c.pos.set(672, 0, 80); c.h = -Math.PI / 2; c.speed = 0; c.ph = null; });
    let st = ''; for (let i = 0; i < 20 && st !== 'countdown'; i++) { await H.sleep(250); st = await ev(() => window.HX.race.state.st); }
    check('stop on the grid: the race starts (countdown)', st === 'countdown', st);
    await H.sleep(600);
    const big = await ev(() => document.getElementById('raceBig').textContent);
    await H.shot(page, 'race-02-grid');
    for (let i = 0; i < 20 && st !== 'racing'; i++) { await H.sleep(250); st = await ev(() => window.HX.race.state.st); }
    check('3-2-1-GO, then racing', st === 'racing' && /^[123]$/.test(big), { st, big });
    // drive the lap along the track's own points
    const way = await ev(() => { const R = window.HX.race.track, out = []; for (let k = 1; k <= 24; k++) { const s = R.s0 + R.len * k / 24; let lo = 0; while (lo < R.n - 1 && R.cum[lo + 1] <= ((s % R.len) + R.len) % R.len) lo++; out.push([R.pts[lo].x, R.pts[lo].z]); } return out; });
    for (const [x, z] of way) {
      if ((await ev(() => window.HX.race.state.st)) !== 'racing') break;
      await ev((x, z) => window.__AP.driveTo(x, z, { vmax: 45, arrive: 16, timeout: 25000, through: true, lane: 0 }), x, z);
    }
    for (let i = 0; i < 40 && (await ev(() => window.HX.race.state.st)) === 'racing'; i++) {
      const c = await ev(() => { const c = window.HX.G.players[0].car; return c ? [c.pos.x, c.pos.z] : null; });
      await ev(() => window.__AP.driveTo(720, 80, { vmax: 40, arrive: 10, timeout: 8000, through: true, lane: 0 }));
      void c;
    }
    await ev(() => window.__AP.clear());
    const res = await ev(() => window.HX.race.state);
    check('the race ends with a result (position and time)', res.st === 'done' && res.result && !res.result.abandoned && res.result.pos >= 1, res.result);
    await H.shot(page, 'race-03-finish');
    console.log('  race panel:', await ev(() => document.getElementById('raceHud').textContent));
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
