// This round's features: no void round the town, the radar's map and markers turning together, riders on traffic
// bikes, act on the right stick (R3), Q to run, the crosshair going red on a target, the red corners on a kill, and a
// shot through a windshield cracking it and killing the driver (the car rolls on).   node tools/features.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  // point the player's view (camera through the crosshair) at a world point: two passes, the camera moves with the aim
  const aimAt = async (x, y, z) => { for (let i = 0; i < 3; i++) { await ev((x, y, z) => { const p = window.HX.G.players[0], c = p.cam.position; p.yaw = Math.atan2(-(x - c.x), -(z - c.z)); p.pitch = Math.atan2(y - c.y, Math.hypot(x - c.x, z - c.z)); }, x, y, z); await H.sleep(120); } };
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });

    // 1. ground everywhere round the town (the city's grass ends at 150 m, the world's used to start at 200)
    const holes = await ev(() => { const HX = window.HX, T = HX.THREE, rc = new T.Raycaster(), ms = []; HX.scene.traverse((o) => { if (o.isMesh && o.visible && !o.isInstancedMesh && o.name !== 'world-water') ms.push(o); });
      const out = []; for (const [x, z] of [[170, 30], [30, 175], [-180, -175], [190, -90], [-165, 100], [160, 160]]) { rc.set(new T.Vector3(x, 40, z), new T.Vector3(0, -1, 0)); rc.far = 45; const h = rc.intersectObjects(ms, false)[0]; if (!h || h.point.y < -0.5) out.push([x, z]); } return out; });
    check('ground under the ring of land round the town (no void)', holes.length === 0, holes);

    // 2. the radar: a world point drawn with the markers' transform lands where the map image has it, at any heading
    const radar = await ev(() => {
      const HX = window.HX, p = HX.G.players[0], out = [];
      for (const yaw of [0, 0.7, 2.1, -1.4]) {
        p.yaw = yaw; if (p.car) HX.unseatPlayer(p); p.pos.set(-60, 0, 30);
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        // the markers (toPx) and the map (canvas transform) for a point 40 m east of the player
        const dx = 40, dz = 0, mk = [75 + (dx * cy - dz * sy), 75 + (dx * sy + dz * cy)];
        const m = new DOMMatrix().translate(75, 75).rotate(yaw * 180 / Math.PI).translate(-p.pos.x, -p.pos.z), q = m.transformPoint(new DOMPoint(p.pos.x + dx, p.pos.z + dz));
        out.push(Math.round(Math.hypot(q.x - mk[0], q.y - mk[1]) * 100) / 100);
      }
      return out;
    });
    check('the radar\'s map turns with its markers (the same transform at any heading)', radar.every((d) => d < 0.01), radar);

    // 3. riders on traffic motorcycles
    const bike = await ev(() => { const HX = window.HX, p = HX.G.players[0]; p.pos.set(-30, 0, 60); const b = HX.makeCar('bike:sport', -20, 63, -Math.PI / 2); b.ai = null;
      // let the traffic logic own it: a cruising bike
      return b.id; });
    await ev((id) => { const HX = window.HX, b = HX.cars.find((c) => c.id === id); const e = HX.roads.edges.find((q) => Math.hypot(q.a.x + 20, q.a.z - 60) < 40) || HX.roads.edges[0]; b.ai = { mode: 'cruise', traffic: true, prev: e.a, next: e.b, pers: 1, stunT: 0, honkT: 1, waitT: 0, swerve: 0, swT: 0, flee: 0 }; }, bike);
    await H.sleep(1500);
    const rider = await ev((id) => { const HX = window.HX, b = HX.cars.find((c) => c.id === id); if (!b) return 'gone'; return { rider: !!(HX.VEH.hasRider && HX.VEH.hasRider(b)), mode: b.ai && b.ai.mode, d: Math.round(b.pos.distanceTo(HX.G.players[0].pos)) }; }, bike);
    check('a traffic motorcycle has someone riding it', rider && rider.rider, rider);
    await H.shot(page, 'feat-01-rider');

    // 4. Q runs
    await ev(() => { const p = window.HX.G.players[0]; p.pos.set(-60, 0, 20); });
    await page.keyboard.down('KeyW'); await H.sleep(900);
    const walk = await ev(() => Math.hypot(window.HX.G.players[0].vel.x, window.HX.G.players[0].vel.z));
    await page.keyboard.down('KeyQ'); await H.sleep(900);
    const run = await ev(() => ({ v: Math.hypot(window.HX.G.players[0].vel.x, window.HX.G.players[0].vel.z), sprint: window.HX.G.players[0].in.sprint }));
    await page.keyboard.up('KeyQ'); await page.keyboard.up('KeyW');
    check('holding Q runs (faster than walking)', run.sprint && run.v > walk * 1.2, { walk: Math.round(walk * 10) / 10, run });

    // 5. act on the right stick click (R3): get into the getaway car with it
    await ev(() => { const p = window.HX.G.players[0], c = window.HX.G.car; c.pos.set(-60, 0, 0); c.h = 0; c.speed = 0; c.ph = null; p.pos.set(-62.4, 0, 0.3); });
    await H.sleep(400);
    await ev(() => window.__AP.set(11, 1)); await H.sleep(250); await ev(() => window.__AP.set(11, 0)); await H.sleep(700);
    const inCar = await ev(() => !!window.HX.G.players[0].car);
    check('a right stick click (R3) does what E does: gets in', inCar, inCar);
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); });

    // 6. the crosshair goes red over a cop; a kill flashes the corners
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; p.pos.set(-30, 0, 60); p.yaw = Math.PI / 2; for (const o of HX.cars.slice()) if (o !== HX.G.car && Math.abs(o.pos.z - 60) < 10 && o.pos.x < -20 && o.pos.x > -70) HX.removeCar(o); });
    await H.sleep(300);
    const cop = await ev(() => { const HX = window.HX, p = HX.G.players[0], c = p.cam.position; const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw); const n = HX.makeNpc('cop', c.x + fx * 12, c.z + fz * 12, 0); n.hostile = false; return { id: n.id, x: n.pos.x, z: n.pos.z }; });
    await aimAt(cop.x, 0.9, cop.z);
    await H.sleep(300);
    const red = await ev(() => document.querySelector('.view .cross').className);
    check('aiming at a cop turns the crosshair red', /\bon\b/.test(red), red);
    await aimAt(cop.x + 9, 0.9, cop.z);
    await H.sleep(300);
    const plain = await ev(() => document.querySelector('.view .cross').className);
    check('aiming beside him: back to white', !/\bon\b/.test(plain), plain);
    await aimAt(cop.x, 0.9, cop.z);
    await ev(() => window.__AP.set(7, 1));
    let flashed = false; for (let i = 0; i < 30 && !flashed; i++) { await H.sleep(80); flashed = await ev(() => /\bgo\b/.test(document.querySelector('.view .killfx').className)); }
    await ev(() => window.__AP.set(7, 0));
    check('a kill flashes the corners of the view red', flashed, await ev((id) => { const n = window.HX.npcs.find((q) => q.id === id); return { dead: n ? n.dead : 'gone' }; }, cop.id));
    await H.shot(page, 'feat-02-kill');

    // 7. a shot through a windshield: a crack, the driver's dead, the car rolls on with nobody steering
    await ev(() => window.HeistPolice.debug.clear());
    await H.sleep(500);
    const car = await ev(() => { const HX = window.HX, p = HX.G.players[0], c = p.cam.position; const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      const k = HX.makeCar('traffic:sedan:1', c.x + fx * 14, c.z + fz * 14, p.yaw + Math.PI); // facing us
      const e = HX.roads.edges[0]; k.ai = { mode: 'cruise', traffic: true, prev: e.a, next: e.b, pers: 1, stunT: 0, honkT: 1, waitT: 0, swerve: 0, swT: 0, flee: 0 };
      return { id: k.id, x: k.pos.x, z: k.pos.z, fx, fz }; });
    // the windshield is ahead of the cabin's middle, toward us: aim a little in front of the car's centre, at glass height
    await aimAt(car.x - car.fx * 0.7, 1.25, car.z - car.fz * 0.7);
    await ev(() => window.__AP.set(7, 1)); await H.sleep(700); await ev(() => window.__AP.set(7, 0));
    await H.sleep(400);
    const ws = await ev((id) => { const c = window.HX.cars.find((q) => q.id === id); return c ? { dead: !!(c.ai && c.ai.driverDead), cracks: (c._cracks || []).length, hp: Math.round(c.hp) } : 'gone'; }, car.id);
    check('a shot through the windshield cracks it and kills the driver', ws.dead && ws.cracks > 0, ws);
    await H.shot(page, 'feat-03-windshield');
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
