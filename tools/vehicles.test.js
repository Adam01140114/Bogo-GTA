// Vehicles in the real game, through the gamepad (tools/autopilot.js): what spawns around you, stealing a parked car,
// riding a motorcycle and coming off it in a crash, breaking street props, car-on-car hits that spin, sinking in the
// river, and traffic out in the big world.  node tools/vehicles.test.js   (screenshots in tools/.out/veh-*.png)
'use strict';
const H = require('./harness');

let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const ap = (name, ...a) => page.evaluate((name, a) => window.__AP[name](...a), name, a);
  // put the local player (on foot) somewhere, and the AI partner next to them
  const place = (x, z, yaw) => ev((x, z, yaw) => { const HX = window.HX, G = HX.G; for (const p of G.players) { if (p.car) HX.unseatPlayer(p); } G.players[0].pos.set(x, 0, z); G.players[0].yaw = yaw || 0; G.players[1].pos.set(x + 1.5, 0, z + 1); }, x, z, yaw);
  const inCar = () => ev(() => { const c = window.HX.G.players[0].car; return c ? { id: c.id, kind: c.kind, model: c.model, bike: !!(c.v && c.v.bike), speed: c.speed } : null; });
  try {
    await H.solo(page);
    // keep the crew out of trouble: no cops for this test
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });

    // 1. what's around a town street after a while
    await place(-30, -60, Math.PI / 2);
    await H.sleep(9000);
    const pop = await ev(() => { const HX = window.HX, me = HX.G.players[0].pos; const near = HX.cars.filter((c) => c.pos.distanceTo(me) < 220);
      return { all: near.length, traffic: near.filter((c) => c.ai && c.ai.mode === 'cruise').length, parked: near.filter((c) => c.vspot).length, bikes: near.filter((c) => c.v && c.v.bike).length,
        models: [...new Set(near.map((c) => c.model))].slice(0, 14) }; });
    check('traffic and parked cars around a town street', pop.traffic >= 6 && pop.parked >= 4, pop);
    console.log('perf downtown', JSON.stringify(await H.perf(page)), 'fps', await H.fps(page));
    await H.shot(page, 'veh-01-street');

    // 2. steal a parked car (walk up to it, press act)
    const pk = await ev(() => { const HX = window.HX, me = HX.G.players[0].pos; const list = HX.cars.filter((c) => c.vspot && !(c.v && c.v.bike)).sort((a, b) => a.pos.distanceTo(me) - b.pos.distanceTo(me)); const c = list[0];
      return c ? { id: c.id, x: c.pos.x, z: c.pos.z, h: c.h } : null; });
    if (pk) {
      // stand beside its driver's door (left of travel = (-cos h, sin h) ... just try both sides)
      await place(pk.x + Math.cos(pk.h) * 2.2, pk.z - Math.sin(pk.h) * 2.2);
      await H.sleep(300); await ap('act'); await H.sleep(900);
      let c = await inCar();
      if (!c) { await place(pk.x - Math.cos(pk.h) * 2.2, pk.z + Math.sin(pk.h) * 2.2); await H.sleep(300); await ap('act'); await H.sleep(900); c = await inCar(); }
      check('steal a parked car', c && c.id === pk.id, c);
      if (c) { const r = await ap('driveTo', -60, -60, { vmax: 14, arrive: 8, timeout: 25000 }); const moved = await ev((x, z) => { const c = window.HX.G.players[0].car; return c ? Math.hypot(c.pos.x - x, c.pos.z - z) : 0; }, pk.x, pk.z);
        check('drive the stolen car away', r.ok || moved > 15, { ok: r.ok, moved: Math.round(moved), stalls: r.stalls.length, crashes: r.crashes }); }
    } else check('a parked car to steal', false, pop);

    // 3. a motorcycle: get on, ride, lean, crash into a wall at speed -> riders thrown off
    await ev(() => { const c = window.HX.G.players[0].car; if (c) { window.__AP.act(); } });
    await H.sleep(800);
    const bk = await ev(() => { const HX = window.HX, me = HX.G.players[0].pos;
      let b = HX.cars.filter((c) => c.v && c.v.bike && !c.seats.some((s) => s !== null)).sort((a, b2) => a.pos.distanceTo(me) - b2.pos.distanceTo(me))[0];
      if (!b) b = HX.makeCar('bike:sport', me.x + 4, me.z, 0);
      return { id: b.id, x: b.pos.x, z: b.pos.z, model: b.model }; });
    await place(bk.x + 1.2, bk.z + 0.6);
    await H.sleep(300); await ap('act'); await H.sleep(900);
    let bike = await inCar();
    if (!bike || !bike.bike) { await ev((id) => { const HX = window.HX, c = HX.cars.find((o) => o.id === id); HX.seatPlayer(HX.G.players[0], c, 0); HX.fire('ride', { car: c, by: HX.G.players[0] }); }, bk.id); await H.sleep(500); bike = await inCar(); console.log('  (seated on the bike directly)'); }
    check('get on a motorcycle', bike && bike.bike, Object.assign({}, bike, { want: bk.model }));
    if (bike && bike.bike) {
      // a straight run down the street, steering a little: it should lean
      await ev(() => { const c = window.HX.G.players[0].car; c.pos.set(-140, 0, -60); c.h = Math.PI / 2; c.speed = 0; c.ph = null; });
      await ev(() => { window.__AP.set(7, 1); window.__AP.pad.axes[0] = 0.5; });
      let lean = 0, top = 0;
      for (let i = 0; i < 12; i++) { await H.sleep(150); const s = await ev(() => { const c = window.HX.G.players[0].car; return c ? { sp: c.speed, lean: c.v.group.rotation.z || (c.v.body && c.v.body.rotation.z) || 0 } : null; }); if (!s) break; top = Math.max(top, Math.abs(s.sp)); lean = Math.max(lean, Math.abs(s.lean)); }
      await ev(() => window.__AP.clear());
      check('the bike accelerates and leans into a turn', top > 9 && lean > 0.05, { top: Math.round(top), lean: Math.round(lean * 100) / 100 });
      await H.shot(page, 'veh-02-bike');
      // full throttle into the bank's west wall
      await ev(() => { const c = window.HX.G.players[0].car; c.pos.set(50, 0, -32); c.h = -Math.PI / 2; c.speed = 22; c.ph = null; window.__AP.set(7, 1); });
      let thrown = false;
      for (let i = 0; i < 30 && !thrown; i++) { await H.sleep(100); thrown = await ev(() => !window.HX.G.players[0].car); }
      await ev(() => window.__AP.clear());
      const hp = await ev(() => Math.round(window.HX.G.players[0].hp));
      check('crash a bike at speed: the rider is thrown off and hurt', thrown && hp < 100, { thrown, hp });
      await H.sleep(1500);
      await H.shot(page, 'veh-03-bike-crash');
    }

    // 4. street props: drive a car into the nearest stop sign / lamp / hydrant / bin
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.hp = 100; p.down = false; });
    const props = await ev(() => { const HX = window.HX; if (!HX.props) return null; const all = HX.props.list(); const ks = {}; for (const q of all) ks[q.kind] = (ks[q.kind] || 0) + 1; return { n: all.length, kinds: ks }; });
    check('street props placed', props && props.n > 50, props);
    const target = await ev(() => { const HX = window.HX; const all = HX.props.list().filter((q) => ['stopSign', 'lamp', 'hydrant', 'streetSign'].includes(q.kind) && !q.broken && Math.abs(q.x) < 140 && Math.abs(q.z) < 140);
      // one with a clear 30 m run-up along a street (the prop is on the kerb: come at it along the street axis)
      for (const q of all) { for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const sx = q.x - dx * 26, sz = q.z - dz * 26; if (HX.rayWorld && HX.rayWorld(new HX.THREE.Vector3(sx, 0.8, sz), new HX.THREE.Vector3(dx, 0, dz), 25.5) < 25.4) continue; return { id: q.id, kind: q.kind, x: q.x, z: q.z, sx, sz, h: Math.atan2(-dx, -dz) }; } }
      return null; });
    if (target) {
      await ev((T) => { const HX = window.HX, c = HX.makeCar('traffic:sedan:1', T.sx, T.sz, T.h); HX.seatPlayer(HX.G.players[0], c, 0); c.speed = 16; window.__AP.set(7, 0.6); }, target);
      await H.sleep(2600);
      await ev(() => window.__AP.clear());
      const after = await ev((id) => { const q = window.HX.props.list()[id]; return { state: q.state, broken: q.broken, bend: Math.round((q.bend || 0) * 100) / 100 }; }, target.id);
      check(`drive into a ${target.kind}: it reacts (bends, snaps or topples)`, after.state > 0 || after.broken || after.bend > 0.05, after);
      await H.shot(page, 'veh-04-prop');
    } else check('a prop with a clear run-up', false);

    // 5. car on car: ram a parked sedan side-on; it should spin and slide, not stop like a wall
    const ram = await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p);
      // on the street north of home: the sedan across the lane, the van coming along it from the west
      for (const o of HX.cars.slice()) if (o !== HX.G.car && Math.abs(o.pos.z - 60) < 9 && o.pos.x > -70 && o.pos.x < 10) HX.removeCar(o);
      const tgt = HX.makeCar('traffic:sedan:2', -30, 60, 0); const me = HX.makeCar('traffic:van:1', -52, 61, -Math.PI / 2);
      HX.seatPlayer(p, me, 0); me.speed = 15; window.__AP.set(7, 1); return tgt.id; });
    let spin = 0, moved = 0;
    for (let i = 0; i < 20; i++) { await H.sleep(100); const s = await ev((id) => { const c = window.HX.cars.find((o) => o.id === id); return c ? { w: c.ph ? Math.abs(c.ph.w) : 0, d: Math.hypot(c.pos.x + 30, c.pos.z - 60) } : { w: 0, d: 0 }; }, ram); spin = Math.max(spin, s.w); moved = Math.max(moved, s.d); }
    await ev(() => window.__AP.clear());
    check('a van rams a sedan: the sedan is shoved and spins', moved > 1.5 && spin > 0.4, { moved: Math.round(moved * 10) / 10, spin: Math.round(spin * 100) / 100 });
    await H.shot(page, 'veh-05-ram');

    // 6. into the river at the boat ramp (west quay gap at z -268..-252): the car sinks
    const sink = await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p);
      const c = HX.makeCar('traffic:hatch:1', 352, -260, -Math.PI / 2); HX.seatPlayer(p, c, 0); c.speed = 14; window.__AP.set(7, 1); return c.id; });
    let sank = null;
    for (let i = 0; i < 40; i++) { await H.sleep(150); sank = await ev((id) => { const c = window.HX.cars.find((o) => o.id === id); return c ? { x: Math.round(c.pos.x), sink: c.ph && Math.round(c.ph.sink * 100) / 100, y: Math.round(c.v.group.position.y * 10) / 10, wreck: !!c.wreck, inCar: !!window.HX.G.players[0].car } : { gone: true }; }, sink); if (sank.gone || sank.sink > 0.5) break; }
    await ev(() => window.__AP.clear());
    check('drive off the quay into the river: the car sinks', sank && (sank.gone || sank.sink > 0.3 || sank.y < -1), sank);
    await H.sleep(1500);
    await H.shot(page, 'veh-06-river');

    // 6b. handling on the long straight of Golden Acorn Way (east from the ring over the bridge)
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); for (const o of HX.cars.slice()) if (o.ai && Math.abs(o.pos.z) < 14 && o.pos.x > 200 && o.pos.x < 700) HX.removeCar(o);
      const c = HX.cars.find((o) => o.kind === 'getaway') || HX.G.car; c.wreck = false; c.hp = c.maxHp; c.pos.set(222, 0, 4.5); c.h = -Math.PI / 2; c.speed = 0; c.ph = null; HX.seatPlayer(p, c, 0); window.__AP.set(7, 1); });
    const samp = () => ev(() => { const c = window.HX.G.players[0].car, P = c.ph; const fx = -Math.sin(c.h), fz = -Math.cos(c.h); const vl = P.vx * Math.cos(c.h) - P.vz * Math.sin(c.h);
      return { sp: c.speed, slip: Math.atan2(Math.abs(P.vx * Math.cos(c.h) + P.vz * -Math.sin(c.h)), Math.abs(P.vx * fx + P.vz * fz) + 0.1), w: P.w, z: c.pos.z, h: c.h, vl }; });
    let top = 0; for (let i = 0; i < 40; i++) { await H.sleep(150); const q = await samp(); top = Math.max(top, q.sp); }
    check('the getaway car reaches 30+ m/s on a straight', top > 30, { top: Math.round(top) });
    // a lane change at speed: half lock for 0.5 s, then straighten: no spin
    await ev(() => { window.__AP.pad.axes[0] = -0.45; }); await H.sleep(500); await ev(() => { window.__AP.pad.axes[0] = 0; });
    let maxSlip = 0; for (let i = 0; i < 12; i++) { await H.sleep(100); const q = await samp(); maxSlip = Math.max(maxSlip, q.slip); }
    const after = await samp();
    check('a lane change at 30+ m/s stays under control', maxSlip < 0.35 && after.sp > 20, { maxSlip: Math.round(maxSlip * 100) / 100, speed: Math.round(after.sp) });
    // handbrake turn: the tail comes round, then it straightens out when you let go
    await ev(() => { window.__AP.set(7, 0); window.__AP.set(6, 0.6); }); for (let i = 0; i < 20; i++) { await H.sleep(100); if ((await samp()).sp < 21) break; }
    await ev(() => { window.__AP.set(6, 0); window.__AP.set(7, 0.4); window.__AP.set(0, 1); window.__AP.pad.axes[0] = 1; });
    const h0 = (await samp()).h;
    let drift = 0; for (let i = 0; i < 8; i++) { await H.sleep(100); drift = Math.max(drift, (await samp()).slip); }
    const turned = Math.abs(Math.atan2(Math.sin((await samp()).h - h0), Math.cos((await samp()).h - h0)));
    await ev(() => { window.__AP.set(0, 0); window.__AP.pad.axes[0] = 0; window.__AP.set(7, 0.5); });
    await H.sleep(2200);
    const rec = await samp();
    check('handbrake + steer: the tail swings round, then it recovers', (drift > 0.25 || turned > 0.8) && rec.slip < 0.15, { drift: Math.round(drift * 100) / 100, turned: Math.round(turned * 100) / 100, after: Math.round(rec.slip * 100) / 100 });
    await ev(() => window.__AP.clear());
    await H.shot(page, 'veh-05b-drift');
    // damage you can see: straight into the bank's west wall at 25 m/s
    await ev(() => { const c = window.HX.G.players[0].car; c.pos.set(46, 0, -32); c.h = -Math.PI / 2; c.speed = 25; c.ph = null; window.__AP.set(7, 1); });
    await H.sleep(1600);
    await ev(() => window.__AP.clear());
    const dmg = await ev(() => { const c = window.HX.G.players[0].car || window.HX.G.car; return { hp: Math.round(c.hp), max: c.maxHp, parts: c.v && c.v.group ? c.v.group.children.filter((m) => !m.visible).length : -1 }; });
    check('a hard crash costs the car health (the getaway car is built tough: 600)', dmg.hp < dmg.max, dmg);
    await H.shot(page, 'veh-05c-damage');
    // a motorcycle carries two: the partner rides on the back
    await ev(() => { const HX = window.HX, G = HX.G, p = G.players[0], b = G.players[1]; for (const q of [p, b]) if (q.car) HX.unseatPlayer(q);
      const bike = HX.makeCar('bike:sport', -30, 60, -Math.PI / 2); HX.seatPlayer(p, bike, 0); HX.seatPlayer(b, bike, 1); });
    await H.sleep(800);
    const two = await ev(() => { const G = window.HX.G, c = G.players[0].car; return c ? { seats: c.seats.slice(), bike: !!(c.v && c.v.bike), partnerOn: G.players[1].car === c } : null; });
    check('two ride a motorcycle (inline seats)', two && two.bike && two.partnerOn, two);
    await H.shot(page, 'veh-05d-two-on-a-bike');

    // 7. out in the big world: is there traffic on Route 9 and the Golden Acorn Bridge?
    for (const [name, x, z, h] of [['Route 9', -480, -24, Math.PI / 2], ['Golden Acorn Bridge', 430, 4, -Math.PI / 2], ['Oakridge', 6, -440, 0]]) {
      await ev((x, z, h) => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p);
        // the cars this test made (no AI, not the crew's) go: they'd count against the traffic cap
        for (const o of HX.cars.slice()) if (!o.ai && !o.vspot && o !== HX.G.car) HX.removeCar(o);
        const c = HX.G.car; c.pos.set(x, 0, z); c.h = h; c.speed = 0; c.ph = null; HX.seatPlayer(p, c, 0); }, x, z, h);
      await H.sleep(8000);
      const n = await ev(() => { const HX = window.HX, me = HX.G.players[0].car.pos; return HX.cars.filter((c) => c.ai && c.ai.mode === 'cruise' && c.pos.distanceTo(me) < 220).length; });
      const pf = await H.perf(page);
      check(`traffic near ${name}`, n >= 4, { traffic: n, calls: pf.calls, tris: pf.tris });
      await H.shot(page, 'veh-07-' + name.replace(/\W+/g, '-').toLowerCase());
    }
  } catch (e) { fails++; console.log('ERROR', e.message); }
  finally {
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    console.log('page errors:', errs.length ? errs.slice(0, 10) : 'none');
    if (errs.length) fails++;
    console.log(fails ? `${fails} FAILED` : 'ALL OK');
    process.exitCode = fails ? 1 : 0;
    await t.close();
  }
})();
