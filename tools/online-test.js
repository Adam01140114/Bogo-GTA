// Online duo: one page makes a room, another (its own browser, like a second computer) joins it; the two must stay
// in step: the lobby, the guest skipping the opening, the guest driving (the host's car follows), the alarm, the
// police and their helicopter on the guest's page, the big world built on both.   node tools/online-test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start({ w: 800, h: 450 });
  const A = t.page, B = await t.second({ w: 800, h: 450 });
  const ev = (pg, fn, ...a) => pg.evaluate(fn, ...a);
  const until = async (pg, fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(pg, fn, ...a); if (v) return v; await H.sleep(250); } return null; };
  try {
    // the room
    await ev(A, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev(A, () => document.getElementById('netCreate').click());
    const code = await until(A, () => document.getElementById('netCodeShow').textContent, 30000);
    check('the host gets a 4-letter room code', /^[A-Z]{4}$/.test(code || ''), code);
    await ev(B, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev(B, (c) => { document.getElementById('netCode').value = c; document.getElementById('netJoin').click(); }, code);
    const joined = await until(B, () => document.querySelectorAll('#netChars .ch').length, 60000);
    check('the guest joins with the code', !!joined, joined);
    await ev(B, () => document.querySelectorAll('#netChars .ch')[3].click());
    const lobby = await until(A, () => /Partner:/.test(document.getElementById('netWho').textContent) && !document.getElementById('netGo').disabled ? document.getElementById('netWho').textContent : 0, 20000);
    check('the host sees the guest\'s pick and can start', !!lobby, lobby);
    await ev(A, () => document.getElementById('netGo').click());
    const started = await until(B, () => window.HX.G.phase === 'play' ? window.HX.G.players.map((p) => p.ctrl).join('/') : 0, 30000);
    check('the game starts on the guest\'s page (host remote, guest local)', started === 'remote/local', started);
    // the guest skips the opening for both
    await H.sleep(2500);
    for (let i = 0; i < 120 && (await ev(A, () => window.HX.G.step)) === 'intro'; i++) { await B.keyboard.down('Enter'); await H.sleep(100); await B.keyboard.up('Enter'); await H.sleep(150); }
    const steps = [await ev(A, () => window.HX.G.step), await ev(B, () => window.HX.G.step)];
    check('the guest skipping the opening ends it for the host too', steps[0] === 'car' && steps[1] === 'car', steps);
    // the big world on both pages
    const built = [await ev(A, () => !!(window.HeistWorldLook && window.HeistWorldLook.stats.meshes)), await ev(B, () => !!(window.HeistWorldLook && window.HeistWorldLook.stats.meshes))];
    check('the big world is built on both pages', built[0] && built[1], built);

    // the guest gets in first (drives), the host rides
    await ev(B, () => { window.HX.G.players[1].pos.set(-86.8, 0, 70.5); }); await H.sleep(1200);
    await B.keyboard.down('KeyE'); await H.sleep(150); await B.keyboard.up('KeyE');
    const gs = await until(A, () => window.HX.G.car.seats[0] === 1 ? 'guest drives' : 0, 6000);
    check('the host sees the guest take the wheel', !!gs, gs);
    await ev(A, () => { window.HX.G.players[0].pos.set(-81.2, 0, 70.5); }); await H.sleep(900);
    await A.keyboard.down('KeyE'); await H.sleep(150); await A.keyboard.up('KeyE');
    const dr = await until(B, () => window.HX.G.step === 'drive' ? 'drive' : 0, 20000);
    check('both in: the mission moves on for the guest too', !!dr, dr);
    // the guest drives; the host's copy of the car follows it closely
    const c0 = await ev(A, () => [window.HX.G.car.pos.x, window.HX.G.car.pos.z]);
    await B.keyboard.down('KeyW'); await H.sleep(2200); await B.keyboard.down('KeyD'); await H.sleep(600); await B.keyboard.up('KeyD'); await H.sleep(400); await B.keyboard.up('KeyW'); await H.sleep(1500);
    const cA = await ev(A, () => [window.HX.G.car.pos.x, window.HX.G.car.pos.z]), cB = await ev(B, () => [window.HX.G.car.pos.x, window.HX.G.car.pos.z]);
    const moved = Math.hypot(cA[0] - c0[0], cA[1] - c0[1]), apart = Math.hypot(cA[0] - cB[0], cA[1] - cB[1]);
    check('the guest drives: the host\'s car moves with it (under 1.5 m apart)', moved > 8 && apart < 1.5, { moved: Math.round(moved * 10) / 10, apart: Math.round(apart * 100) / 100 });

    // the alarm on the host: the guest sees the stars, the police cars and the helicopter
    await ev(A, () => { window.__heist.alarm(); window.HX.G.policeT = 0; });
    const st = await until(B, () => window.HX.G.alarm && window.HX.G.stars >= 3 ? window.HX.G.stars : 0, 20000);
    check('the guest sees the stars', !!st, st);
    const pol = await until(B, () => { const n = window.HX.cars.filter((c) => c.kind === 'police').length; return n ? n : 0; }, 40000);
    check('the guest sees police cars arrive', !!pol, pol);
    const heli = await until(B, () => { const s = window.HeistPolice && window.HeistPolice.state; return s && s.heli ? 'heli' : 0; }, 40000);
    check('the guest sees the helicopter', !!heli, heli);
    const circle = await ev(B, () => { const s = window.HeistPolice.state; return s.circle ? [Math.round(s.circle.x), Math.round(s.circle.z), Math.round(s.circle.r)] : null; });
    check('the guest\'s radar has the search circle', !!circle, circle);
    await H.shot(A, 'online-host'); await H.shot(B, 'online-guest');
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
