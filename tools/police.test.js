// The GTA-style police, piece by piece: crimes give stars, the search circle (on the radar; re-centres while you're
// seen, stays put when you're not; leave it and stay unseen to lose them), the helicopter at 3 stars (blind under
// cover and indoors), roadblocks at 4, spike strips at 5 that pop tyres, and everyone going home when the stars clear.
//   node tools/police.test.js     (screenshots tools/.out/pol-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const S = () => ev(() => { const s = window.HeistPolice.state, G = window.HX.G; return { stars: G.stars, seen: s.seen, by: s.seenBy, circle: s.circle && { x: Math.round(s.circle.x), z: Math.round(s.circle.z), r: Math.round(s.circle.r) }, escT: Math.round(s.escT * 10) / 10, escNeed: s.escNeed, heli: s.heli && s.heli.state, blocks: s.blocks.length, strips: s.blocks.filter((b) => b.strip).length }; });
  // no police near: remove every police car and cop (to test what the others see)
  const noPolice = () => ev(() => { const HX = window.HX; for (const c of HX.cars.slice()) if (c.kind === 'police' || c.kind === 'patrol' || (c.ai && c.ai.pol)) HX.removeCar(c); for (const n of HX.npcs.slice()) if (n.type === 'cop') HX.removeNpc(n); });
  const carAt = (x, z, h) => ev((x, z, h) => { const HX = window.HX, p = HX.G.players[0]; const c = HX.cars.find((o) => o.kind === 'getaway'); if (p.car !== c) { if (p.car) HX.unseatPlayer(p); HX.seatPlayer(p, c, 0); } c.pos.set(x, 0, z); c.h = h; c.speed = 0; c.ph = null; }, x, z, h);
  try {
    await H.solo(page);
    await ev(() => window.HeistPolice.debug.clear());
    await H.sleep(500);

    // 1. a crime with a cop watching: shooting on the street next to one
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; p.pos.set(-30, 0, 58); HX.makeNpc('cop', -22, 58, Math.PI / 2); });
    await H.sleep(300);
    await ev(() => window.__AP.set(7, 1)); await H.sleep(700); await ev(() => window.__AP.set(7, 0));
    await H.sleep(500);
    let s = await S();
    check('shooting in front of a cop gives stars and a search circle round you', s.stars >= 1 && s.circle && Math.hypot(s.circle.x + 30, s.circle.z - 58) < 15, s);

    // 2. the circle on the radar, re-centred while seen, left behind when hidden
    await ev(() => window.HeistPolice.debug.setStars(2));
    await carAt(-60, -60, 0);
    await H.sleep(400);
    await H.shot(page, 'pol-01-radar');
    s = await S();
    const c0 = s.circle;
    check('seen (dispatch has you): the circle is centred on you', c0 && Math.hypot(c0.x + 60, c0.z + 60) < 20, s);
    await noPolice();
    await ev(() => { window.HeistPolice.state.hotT = -99; });     // no more 'radio' grace: only real sight counts
    await carAt(-60, -140, 0);                                   // 80 m on, nobody looking
    await H.sleep(1500);
    s = await S();
    check('unseen: the circle stays where they last saw you', s.circle && Math.hypot(s.circle.x - c0.x, s.circle.z - c0.z) < 25 && !s.seen, s);
    check('still inside the circle: no escape clock', s.escT === 0, s);
    // out of the circle and out of sight: the stars go
    await carAt(-420, -30, Math.PI / 2);
    let cleared = false; for (let i = 0; i < 30 && !cleared; i++) { await H.sleep(500); cleared = (await S()).stars === 0; }
    check('leave the circle unseen for a few seconds: lost them', cleared, await S());

    // 3. the helicopter at 3 stars: sees a long way in the open, nothing under cover
    await ev(() => window.HeistPolice.debug.setStars(3));
    await ev(() => window.HeistPolice.debug.heli());
    await carAt(-560, 0, Math.PI / 2);                          // Route 9 just east of the tunnel
    let heliUp = false; for (let i = 0; i < 40 && !heliUp; i++) { await H.sleep(300); heliUp = (await S()).heli === 'fly'; }
    check('3 stars: a helicopter comes', heliUp, await S());
    // bring it overhead, no cars or cops anywhere near
    await noPolice();
    await ev(() => { const s = window.HeistPolice.state, h = s.heli; if (h) { h.pos.set(-560, 40, 10); h.vel.set(0, 0, 0); } s.hotT = -99; });
    await H.sleep(900);
    s = await S();
    check('in the open under the helicopter: it sees you', s.seen && s.by === 'heli', s);
    await H.shot(page, 'pol-02-heli');
    await carAt(-640, 0, Math.PI / 2);                          // inside the tunnel under Acorn Ridge
    await ev(() => { const s = window.HeistPolice.state, h = s.heli; if (h) { h.pos.set(-640, 45, 8); h.vel.set(0, 0, 0); } });
    await H.sleep(1500);
    s = await S();
    check('in the tunnel: the helicopter can\'t see you', !(s.seen && s.by === 'heli'), s);
    await H.shot(page, 'pol-03-tunnel');
    // on foot inside the bank: hidden from it too
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(85, 0, -27); const h = window.HeistPolice.state.heli; if (h) { h.pos.set(84, 45, -28); h.vel.set(0, 0, 0); } });
    await noPolice();
    await H.sleep(1500);
    s = await S();
    check('indoors: the helicopter can\'t see you', !(s.seen && s.by === 'heli'), s);

    // 4. roadblocks at 4 stars, spike strips at 5 (they pop tyres)
    await ev(() => window.HeistPolice.debug.setStars(4));
    // (a roadblock goes up on the road ahead of where the crew is heading: drive west along Route 9 first;
    //  the traffic there is cleared: drivers rightly stop for a car coming at them on their side of the road)
    // (the indoors check stood us in the bank: that's arriving at it, and its cutscene holds the controls: skip it)
    await ev(() => { const HX = window.HX; for (let i = 0; i < 5 && HX.cine; i++) if (HX.Cinema && HX.Cinema.skip) HX.Cinema.skip(); });
    for (let i = 0; i < 30 && (await ev(() => !!(window.HX.cine && window.HX.cine.lockInput))); i++) await H.sleep(200);
    await ev(() => { const HX = window.HX; for (const c of HX.cars.slice()) if (c.ai && c.ai.mode === 'cruise' && Math.hypot(c.pos.x + 300, c.pos.z) < 260) HX.removeCar(c); });
    await carAt(-214, 4.5, Math.PI / 2);
    await ev(() => window.__AP.set(7, 1)); await H.sleep(1800);
    await ev(() => window.HeistPolice.debug.block(false));
    await ev(() => window.__AP.clear());
    await H.sleep(600);
    s = await S();
    check('4 stars: a roadblock goes up across the road ahead', s.blocks >= 1, s);
    await H.shot(page, 'pol-04-roadblock');
    await ev(() => window.HeistPolice.debug.setStars(5));
    await carAt(-214, 4.5, Math.PI / 2);
    await ev(() => window.__AP.set(7, 1)); await H.sleep(1800);
    const strip = await ev(() => { window.HeistPolice.debug.block(true); window.__AP.clear(); const s = window.HeistPolice.state; const b = s.blocks.filter((q) => q.strip).pop(); return b ? { x: b.strip.x, z: b.strip.z } : null; });
    check('5 stars: a spike strip goes down', !!strip, { strip });
    if (strip) {
      // drive over it
      await ev((st) => { const HX = window.HX, c = HX.G.players[0].car; const dx = st.x - c.pos.x, dz = st.z - c.pos.z, d = Math.hypot(dx, dz); c.pos.set(st.x - dx / d * 25, 0, st.z - dz / d * 25); c.h = Math.atan2(dx, dz) + Math.PI; c.speed = 18; c.ph = null; window.__AP.set(7, 0.6); }, strip);
      let popped = false; for (let i = 0; i < 25 && !popped; i++) { await H.sleep(120); popped = await ev(() => !!window.HX.G.players[0].car.popped); }
      await ev(() => window.__AP.clear());
      check('driving over the spike strip pops the tyres', popped, await ev(() => { const c = window.HX.G.players[0].car; return { popped: !!c.popped, grip: c.gripMul, top: c.maxSpdMul }; }));
      await H.shot(page, 'pol-05-spikes');
    }

    // 5. clearing the stars: the police and the helicopter leave
    await ev(() => window.HeistPolice.debug.unit('chase'));
    await H.sleep(500);
    await ev(() => window.HeistPolice.debug.clear());
    await H.sleep(800);
    const leaving = await ev(() => { const HX = window.HX, s = window.HeistPolice.state; const pol = HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'patrol'); /* (an ordinary patrol carries on patrolling) */ return { cars: pol.length, leaving: pol.filter((c) => c.ai.mode === 'leave').length, heli: s.heli && s.heli.state, blocks: s.blocks.length }; });
    check('stars cleared: police cars head off, the helicopter leaves, roadblocks go', leaving.leaving === leaving.cars && (!leaving.heli || leaving.heli !== 'fly') && leaving.blocks === 0, leaving);

    // 6. busted: standing still next to a cop while wanted; running away first drains the bar
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(-30, 0, 58); p.hp = 100; window.HeistPolice.debug.setStars(2); });
    await noPolice();
    await ev(() => { const HX = window.HX, n = HX.makeNpc('cop', -28.6, 58, Math.PI / 2); n.hostile = false; });
    await H.sleep(1200);
    const mid = await ev(() => ({ bust: Math.round((window.HX.G.players[0]._bust || 0) * 100) / 100, bar: !document.querySelector('.view .prog').hidden && document.querySelector('.view .prog').className, text: document.querySelector('.view .prog div') && document.querySelector('.view .prog div').textContent }));
    check('a cop next to you while you stand still: the "Getting busted" bar fills', mid.bust > 0.3 && /bust/.test(mid.bar || ''), mid);
    await page.keyboard.down('KeyS'); await page.keyboard.down('ShiftLeft'); await H.sleep(1400); await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyS');
    const ran = await ev(() => ({ bust: Math.round((window.HX.G.players[0]._bust || 0) * 100) / 100, phase: window.HX.G.phase }));
    check('running off breaks free (the bar drains)', ran.phase === 'play' && ran.bust < mid.bust, ran);
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; for (const n of HX.npcs) if (n.type === 'cop' && !n.dead) n.pos.set(p.pos.x + 1.4, 0, p.pos.z); });
    let busted = null; for (let i = 0; i < 30 && !busted; i++) { await H.sleep(200); busted = await ev(() => window.HX.G.phase === 'fail' ? window.HX.G.fail + ' / ' + document.getElementById('endTitle').textContent : null); }
    check('stay put and you\'re busted (the mission fails: "Busted!")', /busted \/ Busted!/.test(busted || ''), busted);
    await H.shot(page, 'pol-06-busted');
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
