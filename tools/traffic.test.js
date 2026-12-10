// The drivers (js/traffic.js): staged scenes on Golden Acorn Way (a straight two-lane highway, x 230..345, z 0; the
// eastbound lane is z +4.5) and at the Shore Road crossing (868, 0), then a soak in ordinary traffic round town.
//   node tools/traffic.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  // a clean stage: no spawning, nobody else about, the player on foot somewhere out of the way
  const stage = (px, pz) => ev((px, pz) => {
    const HX = window.HX, p = HX.G.players[0]; HX.VEH.noSpawn = true;
    const P = window.HeistPolice; if (P && P.debug) P.debug.clear();
    if (p.car) HX.unseatPlayer(p); p.pos.set(px, 0, pz); p.prev.copy(p.pos);
    for (const c of HX.cars.slice()) if (c !== HX.G.car && !c.seats.some((s) => s !== null)) HX.removeCar(c);
    HX.G.car.pos.set(px + 40, 0, pz + 40); HX.G.car.prev.copy(HX.G.car.pos);
    for (const n of HX.npcs.slice()) if (n.type !== 'guard' && Math.hypot(n.pos.x - px, n.pos.z - pz) < 400 && HX.removeNpc) HX.removeNpc(n);
    window.__T = { ids: [], trail: {} };
  }, px, pz);
  const car = (x, z, h, sp, opt) => ev((x, z, h, sp, opt) => {
    const HX = window.HX, c = HX.makeCar((opt && opt.kind) || 'traffic', x, z, h);
    c.speed = sp || 0; c.ph = null;
    if (!(opt && opt.parked)) c.ai = { mode: 'cruise', traffic: true, pers: 1, stunT: 0, flee: 0, honkT: 9 };
    if (opt && opt.siren) c.siren = true;
    if (opt && opt.temper && c.ai) { c.ai.drv = null; c.__temper = opt.temper; }
    window.__T.ids.push(c.id); return c.id;
  }, x, z, h, sp, opt);
  const get = (id) => ev((id) => { const c = window.HX.cars.find((o) => o.id === id); return c ? { x: Math.round(c.pos.x * 10) / 10, z: Math.round(c.pos.z * 10) / 10, sp: Math.round(c.speed * 10) / 10, hp: Math.round(c.hp), max: c.maxHp, d: window.HX.TRAFFIC && window.HX.TRAFFIC.driverOf(c) } : null; }, id);
  // watch the cars for a while: biggest jump between samples (a teleport) and the worst hp
  const watch = async (ids, ms, done) => {
    // a jump: further between two looks than any car could drive in the game time between them (30 m/s + 3 m)
    let jump = 0, worst = 1, last = {}, lastT = null;
    for (let tt = 0; tt < ms; tt += 250) {
      const snap = await ev((ids) => ({ t: window.HX.time, all: ids.map((id) => { const c = window.HX.cars.find((o) => o.id === id); return c ? [c.pos.x, c.pos.z, c.hp / c.maxHp] : null; }) }), ids);
      const allow = lastT === null ? 99 : (snap.t - lastT) * 30 + 3; lastT = snap.t;
      snap.all.forEach((a, i) => { if (!a) return; const l = last[i]; if (l) { const d = Math.hypot(a[0] - l[0], a[1] - l[1]); if (d < 1500) jump = Math.max(jump, d - allow); } last[i] = a; worst = Math.min(worst, a[2]); });   // (a seam crossing is 2,200 m: not a teleport)
      if (done && await done()) break;
      await H.sleep(250);
    }
    return { jump: Math.round(jump * 10) / 10, worst: Math.round(worst * 100) / 100 };
  };
  const stats = () => ev(() => Object.assign({}, window.HX.TRAFFIC.stats));
  const logTail = async (name, ok) => { if (!ok) console.log('    log (' + name + '):', JSON.stringify(await ev(() => window.HX.TRAFFIC.log.slice(-10)))); };
  try {
    await H.solo(page);
    await page.evaluate(() => { if (window.HX.EVENTS) window.HX.EVENTS.auto = false; });   // (the events have their own test)
    check('the drivers are in charge of traffic', await ev(() => !!(window.HX.TRAFFIC && window.HX.TRAFFIC.drive)));

    // 1. a car parked in the eastbound lane; three cars come up behind it: they wait, then go round when it's clear
    await stage(290, 40);
    await car(300, 4.5, -Math.PI / 2, 0, { parked: true });
    const a = [await car(252, 4.5, -Math.PI / 2, 8), await car(238, 4.5, -Math.PI / 2, 8), await car(224, 4.5, -Math.PI / 2, 8)];
    const s0 = await stats();
    const w1 = await watch(a, 45000, async () => (await Promise.all(a.map(get))).every((q) => q && q.x > 312));
    const r1 = await Promise.all(a.map(get)), s1 = await stats();
    check('a car parked in the lane: all three behind it go round it', r1.every((q) => q && q.x > 312), { cars: r1.map((q) => q && [q.x, q.z]), overtakes: s1.overtakes - s0.overtakes }); await logTail('1', r1.every((q) => q && q.x > 312));
    // (a light bump now and then is allowed: drivers aren't perfect; a real crash costs a car over 20% of its health)
    check('...smoothly (no jumps) and without a real crash', w1.jump <= 0 && w1.worst > 0.8, w1);
    await H.shot(page, 'traffic-01-passing');

    // 2. the same, with cars coming the other way: the first waits for them, then goes
    await stage(290, 40);
    await car(300, 4.5, -Math.PI / 2, 0, { parked: true });
    const on = [await car(338, -4.5, Math.PI / 2, 9), await car(360, -4.5, Math.PI / 2, 9), await car(385, -4.5, Math.PI / 2, 9)];
    const b = [await car(262, 4.5, -Math.PI / 2, 6), await car(248, 4.5, -Math.PI / 2, 6)];
    const w2 = await watch(b.concat(on), 50000, async () => (await Promise.all(b.map(get))).every((q) => q && q.x > 312));
    const r2 = await Promise.all(b.map(get)), o2 = await Promise.all(on.map(get));
    check('with traffic coming the other way: they wait for a gap, then pass', r2.every((q) => q && q.x > 312), { east: r2.map((q) => q && [q.x, q.z]), west: o2.map((q) => q && [q.x, q.z]) }); await logTail('2', r2.every((q) => q && q.x > 312));
    check('...and no real crash', w2.worst > 0.8, w2);

    // 3. you, driving at a car the wrong way on its side of the road: it brakes and swerves for the kerb
    await stage(290, 40);
    const v3 = await car(250, 4.5, -Math.PI / 2, 10, { temper: 'calm' });
    await ev(() => { const HX = window.HX, p = HX.G.players[0], c = HX.G.car; c.pos.set(330, 0, 4.5); c.prev.copy(c.pos); c.h = Math.PI / 2; c.speed = 14; c.ph = null; HX.seatPlayer(p, c, 0); });
    await ev(() => window.__AP.set(7, 0.7));
    let ev3 = null; for (let i = 0; i < 24 && !ev3; i++) { await H.sleep(150); const q = await get(v3); if (q && q.d && (q.d.state === 'evade' || q.d.off > 0.7)) ev3 = q; }
    await ev(() => window.__AP.set(7, 0));
    check('you drive at it the wrong way: it brakes and moves over to the kerb', !!ev3, ev3 || await get(v3));

    // 4. a siren behind: pull over and let it by
    await stage(290, 40);
    const s4 = await stats();
    const slow = await car(262, 4.5, -Math.PI / 2, 7, { temper: 'calm' });
    const cop = await car(214, 4.5, -Math.PI / 2, 16, { kind: 'police', siren: true });
    let pulled = null; for (let i = 0; i < 40 && !pulled; i++) { await H.sleep(200); const q = await get(slow); if (q && q.d && q.d.state === 'pullover') pulled = q; }
    check('a siren coming up behind: it pulls over', !!pulled, pulled || { car: await get(slow), cop: await get(cop), stats: (await stats()).pullovers - s4.pullovers });

    // 5. the Shore Road crossing: four cars arrive together from four ways; everyone gets through, no crash
    await stage(840, 40);
    const J = { x: 868, z: 0 };
    const c5 = [await car(925, -4.5, Math.PI / 2, 9), await car(815, 4.5, -Math.PI / 2, 9), await car(866.5, -55, Math.PI, 7), await car(873.5, 55, 0, 7)];
    const start5 = await Promise.all(c5.map(get));
    const w5 = await watch(c5, 30000, async () => (await Promise.all(c5.map(get))).every((q, i) => q && Math.hypot(q.x - start5[i].x, q.z - start5[i].z) > 75));
    const r5 = await Promise.all(c5.map(get));
    check('four cars at a country crossing at once: all through it', r5.every((q, i) => q && Math.hypot(q.x - start5[i].x, q.z - start5[i].z) > 75), { moved: r5.map((q, i) => q && Math.round(Math.hypot(q.x - start5[i].x, q.z - start5[i].z))), st: r5.map((q) => q && q.d && q.d.state) });
    check('...without a real crash (or a jump)', w5.worst > 0.8 && w5.jump <= 0, w5);
    await H.shot(page, 'traffic-05-crossing');

    // 6. your car stopped in the lane, you in it: traffic goes round you
    await stage(290, 40);
    await ev(() => { const HX = window.HX, p = HX.G.players[0], c = HX.G.car; c.pos.set(300, 0, 4.5); c.prev.copy(c.pos); c.h = -Math.PI / 2; c.speed = 0; c.ph = null; HX.seatPlayer(p, c, 0); });
    const d6 = [await car(258, 4.5, -Math.PI / 2, 8), await car(244, 4.5, -Math.PI / 2, 8)];
    await watch(d6, 40000, async () => (await Promise.all(d6.map(get))).every((q) => q && q.x > 312));
    const r6 = await Promise.all(d6.map(get));
    check('your car stopped in the lane: traffic goes round you', r6.every((q) => q && q.x > 312), r6.map((q) => q && [q.x, q.z, q.d && q.d.state])); await logTail('6', r6.every((q) => q && q.x > 312));

    // 7. a soak in ordinary traffic round the town and the ring: nothing stands still for ever
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(150, 0, 150); p.prev.copy(p.pos); HX.VEH.noSpawn = false; });
    const s7 = await stats();
    let worstStill = 0, who = null, samples = 0, moving = 0;
    for (let i = 0; i < 90; i++) {
      await H.sleep(1000);
      const r = await ev(() => { const HX = window.HX; let w = 0, id = null, n = 0, mv = 0; for (const c of HX.cars) { if (!(c.ai && c.ai.drv) || c.evt || c.ai.drv.st === 'hold' || c.ai.drv.st === 'pullout') continue; n++; if (Math.abs(c.speed) > 1) mv++; const d = c.ai.drv; if (d.st !== 'stopline' && d.still > w) { w = d.still; id = [c.id, d.st, d.name, Math.round(c.pos.x), Math.round(c.pos.z), HX.TRAFFIC.driverOf(c)]; } } return { w, id, n, mv }; });
      if (r.w > worstStill) { worstStill = r.w; who = r.id; }
      samples += r.n; moving += r.mv;
    }
    const s7b = await stats();
    const diff = {}; for (const k in s7b) diff[k] = s7b[k] - s7[k];
    check('90 s of ordinary traffic: no car stands still more than 45 s (lights aside)', worstStill < 45, { worstStill: Math.round(worstStill), who, moving: Math.round(moving / Math.max(1, samples) * 100) + '%', did: diff });
    console.log('  log:', JSON.stringify(await ev(() => window.HX.TRAFFIC.log.slice(-8))));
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
