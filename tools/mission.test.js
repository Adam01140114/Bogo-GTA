// Plays Mission 1 solo end to end with every module loaded, through the game's own input path (a fake gamepad
// driven by tools/autopilot.js): house -> car -> bank -> teller -> vault -> bags -> car -> lose the cops -> home -> safe.
//   node tools/mission.test.js            (screenshots in tools/.out/mission-*.png)
// Exit code 0 only if the mission completes with no page errors.
'use strict';
const H = require('./harness');

const HOME = { drive: [-84, 70], safe: [-91.3, 86.1] };
const BANK = { lot: [70.5, -32], door: [77, -32], teller: [89.3, -34], vault: [91.2, -32] };

(async () => {
  const t = await H.start();
  const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const ap = (name, ...a) => page.evaluate((name, a) => window.__AP[name](...a), name, a);
  const step = () => ev(() => window.HX.G.step);
  const say = async (msg) => { const s = await H.state(page); console.log(`[${s.step}] ${msg}`, JSON.stringify({ pos: s.pos, car: s.car && s.car.pos, stars: s.stars })); };
  // cutscenes lock the controls; let them play out (they end on their own)
  const noCine = async (ms = 40000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (!(await ev(() => !!(window.HX.cine && window.HX.cine.lockInput)))) return; await H.sleep(250); } await fail('cutscene never ended'); };
  const fail = async (msg) => { await H.shot(page, 'mission-fail'); throw new Error(msg); };
  const until = async (fn, ms, what) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn)) return true; await H.sleep(250); } await fail('timed out waiting for ' + what); };
  try {
    console.log('after intro:', await H.solo(page));
    // (midday: this tests the mission, not the evening rush's traffic; js/traffic.js density follows the clock)
    await page.evaluate(() => { if (window.HX.setTimeOfDay) window.HX.setTimeOfDay(12.5, Infinity); });
    await H.sleep(800);
    await H.shot(page, 'mission-01-home');
    console.log('perf at home', JSON.stringify(await H.perf(page)), 'fps', await H.fps(page));

    // 1. out of the house to the getaway car
    let r = await ap('walkPath', [[-85, 79], [-85, 74], [-86.6, 71]]);
    if (!r.ok) await fail('walk to the car: ' + JSON.stringify(r));
    await ap('act');
    await until(() => !!window.HX.G.players[0].car, 4000, 'getting in');
    await until(() => window.HX.G.step === 'drive', 20000, 'the partner to get in');
    await say('in the car');

    // 2. drive to the bank
    r = await ap('driveTo', BANK.lot[0], BANK.lot[1], { vmax: 20, arrive: 8, timeout: 150000 });
    console.log('drive to bank:', JSON.stringify(r));
    await H.shot(page, 'mission-02-bank');
    if (!r.ok) await fail('could not drive to the bank');
    await until(() => window.HX.G.step === 'enter', 8000, 'step enter');

    // 3. into the bank, hold up the teller
    await noCine();
    await ap('act'); await until(() => !window.HX.G.players[0].car, 4000, 'getting out');
    r = await ap('walkPath', [[75, -32], [80, -32], [85.7, -34]], { sprint: false, stop: 0.5 });
    if (!r.ok) await fail('walk to the teller: ' + JSON.stringify(r));
    await until(() => window.HX.G.step === 'holdup', 5000, 'step holdup');
    await ap('act');
    await until(() => window.HX.G.step === 'vault', 5000, 'step vault (alarm)');
    await say('alarm ringing');
    await H.shot(page, 'mission-03-holdup');

    // 4. the vault: find a way to it, hold act
    const vaultPath = await ev(() => { const B = window.HX.BANK; return [B.vault.x, B.vault.z]; });
    r = await ap('walkTo', vaultPath[0] - 1.6, vaultPath[1], { sprint: false, stop: 0.6 });
    if (!r.ok) {
      // around the counter's end
      r = await ap('walkPath', [[85, -27], [90, -27], [vaultPath[0] - 1.4, vaultPath[1]]], { sprint: false, stop: 0.6 });
      if (!r.ok) await fail('walk to the vault: ' + JSON.stringify(r));
    }
    await noCine();
    await ev(() => { window.__AP.set(3, 1); });
    await until(() => window.HX.G.step === 'escape', 30000, 'the vault to open');
    await ev(() => { window.__AP.set(3, 0); });
    await say('vault open');
    await H.shot(page, 'mission-04-vault');

    // 5. the bags
    await noCine();
    const bags = await ev(() => window.HX.BANK.bags);
    await ap('walkPath', [[90.6, -32], [94, -32]], { sprint: false, stop: 0.6 });     // through the vault door
    for (const [x, z] of bags) { r = await ap('walkTo', x, z, { sprint: false, stop: 0.7 }); if (!r.ok) console.log('bag blocked', x, z, JSON.stringify(r)); }
    const got = await ev(() => window.HX.G.bags.filter(Boolean).length);
    console.log('bags taken', got);
    if (!got) await fail('no bags');

    // 6. back to the car
    r = await ap('walkPath', [[95, -32], [90.6, -32], [90.6, -26.6], [84, -26.6], [79.5, -32]], { stop: 0.6 });
    if (!r.ok) await fail('walk out: ' + JSON.stringify(r));
    await ap('walkPath', [[77.2, -32], [74.5, -32]], { stop: 0.7 });          // out through the sliding doors
    // to the car (either side; it may have been shoved about while we were inside)
    for (let k = 0; k < 4 && !(await ev(() => !!window.HX.G.players[0].car)); k++) {
      const carAt = await ev(() => { const c = window.HX.G.car; return [c.pos.x, c.pos.z, c.h]; });
      const sd = k % 2 ? -1 : 1, rx = Math.cos(carAt[2]), rz = -Math.sin(carAt[2]);
      r = await ap('walkTo', carAt[0] + rx * 2.2 * sd, carAt[1] + rz * 2.2 * sd, { stop: 1.0 });
      await ap('act'); await H.sleep(900);
    }
    if (!(await ev(() => !!window.HX.G.players[0].car))) console.log('not in the car yet:', JSON.stringify(await ev((r) => { const HX = window.HX, p = HX.G.players[0], c = HX.G.car;
      return { p: [+p.pos.x.toFixed(1), +p.pos.z.toFixed(1)], hp: Math.round(p.hp), down: !!p.down, car: [+c.pos.x.toFixed(1), +c.pos.z.toFixed(1)], d: +Math.hypot(c.pos.x - p.pos.x, c.pos.z - p.pos.z).toFixed(1),
        wreck: !!c.wreck, carHp: Math.round(c.hp), seats: c.seats, near: HX.carNear ? (HX.carNear(p) || {}).id : null, carId: c.id, prompt: (p.hud && p.hud.el.querySelector('.prompt') || {}).textContent || '', stars: HX.G.stars,
        cops: HX.npcs.filter((n) => !n.dead && Math.hypot(n.pos.x - p.pos.x, n.pos.z - p.pos.z) < 12).length, walk: r }; }, r)));
    await until(() => !!window.HX.G.players[0].car, 5000, 'getting in with the cash');
    await until(() => window.HX.G.step === 'lose', 25000, 'step lose');
    await say('escaping');
    await H.shot(page, 'mission-05-escape');

    // 7. lose the cops: get out of the search circle and stay out of sight
    // first ease off the bank's forecourt onto the street (like a player would before flooring it)
    r = await ap('driveTo', 63, -32, { vmax: 7, arrive: 3.5, timeout: 15000, through: true });
    console.log('onto the street:', r.ok ? 'ok' : r.err, Math.round(r.t) + 's', 'stalls', r.stalls.length);
    // (like a player: if the crew is wiped out, "Retry from the getaway" and go again)
    for (let attempt = 1; attempt <= 3; attempt++) {
      r = await ap('escape', 420000);
      for (const L of r.legs) console.log('leg', JSON.stringify(L));
      console.log(`escape try ${attempt}:`, r.ok ? 'LOST THEM' : 'not lost', r.t + 's');
      if ((await step()) !== 'lose') break;
      if (attempt < 3) { console.log('   retry from the getaway (checkpoint B)'); await ev(() => window.HX.checkpoint('B')); await H.sleep(1500); }
    }
    for (let i = 0; i < 120 && (await step()) === 'lose'; i++) await H.sleep(500);
    console.log('police stats', JSON.stringify(await ev(() => window.HeistPolice && window.HeistPolice.stats)));
    console.log('police log', JSON.stringify(await ev(() => window.HeistPolice && window.HeistPolice.log.slice(-25))));
    if ((await step()) !== 'home') await fail('never lost the cops');
    await say('lost them');

    // 8. home and stash
    r = await ap('driveTo', HOME.drive[0], HOME.drive[1], { vmax: 22, arrive: 6, timeout: 150000 });
    console.log('drive home:', JSON.stringify(r));
    await until(() => window.HX.G.step === 'stash', 10000, 'step stash');
    await noCine();
    await ap('act'); await until(() => !window.HX.G.players[0].car, 4000, 'getting out at home');
    r = await ap('walkPath', [[-81.2, 71], [-85, 74], [-85, 79], [-94.2, 79.5], [-94.2, 84], [HOME.safe[0] - 0.6, HOME.safe[1] - 0.8]], { sprint: false, stop: 0.6 });     // round the parked car's nose
    if (!r.ok) await fail('walk to the safe: ' + JSON.stringify(r));
    await ap('act');
    await until(() => window.HX.G.phase === 'done', 8000, 'mission done');
    await H.sleep(1500);
    await H.shot(page, 'mission-06-done');
    console.log('MISSION COMPLETE in', Math.round(await ev(() => window.HX.G.missionT)), 's of game time');
  } catch (e) {
    console.log('FAILED:', e.message);
    process.exitCode = 1;
  } finally {
    console.log('page errors:', t.errors.length ? t.errors.slice(0, 15) : 'none');
    if (t.errors.some((e) => !/Failed to load resource/.test(e))) process.exitCode = 1;
    await t.close();
  }
})();
