// Things happening on the roads (js/events.js) and traffic that's going somewhere and follows the clock (js/traffic.js):
//   1. the clock: how busy, what's on the roads, how full the parking, how many people about, at each hour
//   2. the events in ordinary traffic: a breakdown (towed away), a crash (police, maybe an ambulance), a delivery,
//      a police stop, an emergency run; each must get through its whole story
//   3. roadworks in town (the road narrows; the closed side gives way) and in the country (temporary lights),
//      staged with cars both ways: everyone gets through, no crashes, the lights take turns
//   4. a soak: ordinary play with events on: trips, parking, pulling out, a bus at its stops, no page errors
//   node tools/events.test.js            (screenshots in tools/.out/events-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  // look at a spot from the player's car (parked 24 m back, facing it)
  const look = (x, z, back, side) => ev((x, z, back, side) => {
    const HX = window.HX, p = HX.G.players[0];
    if (!p.car) HX.seatPlayer(p, HX.G.car, 0);
    const c = p.car, R = HX.roads.nearestRoad(x, z), e = R.e, ux = (e.b.x - e.a.x) / e.len, uz = (e.b.z - e.a.z) / e.len;
    const cx = x - ux * back - uz * (side || 0), cz = z - uz * back + ux * (side || 0);
    c.pos.set(cx, 0, cz); c.prev.copy(c.pos); c.h = Math.atan2(-(x - cx), -(z - cz)); c.prevH = c.h; c.speed = 0; c.ph = null; p.yaw = c.h;
  }, x, z, back || 24, side || 0);
  const home = { x: 0, z: 0 };
  const evLog = () => ev(() => window.HX.EVENTS.log.slice(-14));
  try {
    await H.solo(page);
    await H.sleep(1500);
    const p0 = await ev(() => { const p = window.HX.G.players[0], q = p.car ? p.car.pos : p.pos; return { x: q.x, z: q.z }; }); home.x = p0.x; home.z = p0.z;
    await ev(() => { window.HX.EVENTS.auto = false; });
    check('the events and the drivers are running', await ev(() => !!(window.HX.EVENTS && window.HX.TRAFFIC && window.HX.TRAFFIC.sendTo)));

    // ---------------------------------------------------------------- 1. the clock
    const clock = await ev(() => {
      const T = window.HX.TRAFFIC, mix = (h) => { const o = {}; for (let i = 0; i < 2000; i++) { const k = T.model(h).split(':')[1]; o[k] = (o[k] || 0) + 1; } return o; };
      const sp = (area, kind) => ({ area, kind });
      return { d3: T.density(3), d8: T.density(8), d13: T.density(13), d17: T.density(17.6), c3: T.crowd(3), c12: T.crowd(12), m3: mix(3), m5: mix(5), m14: mix(14), m8: mix(8),
        school: [T.parkFill(sp('Oakridge Elementary', 'lot'), 10), T.parkFill(sp('Oakridge Elementary', 'lot'), 22)], homes: [T.parkFill(sp('Oakridge', 'kerb'), 23), T.parkFill(sp('Oakridge', 'kerb'), 12)],
        stops: T.busStops.length };
    });
    check('rush hour is busy, the small hours nearly empty', clock.d8 > 1.2 && clock.d17 > 1.2 && clock.d3 < 0.4 && clock.d13 > 0.8, { d3: clock.d3, d8: clock.d8, d13: clock.d13, d17: clock.d17 });
    check('fewer people out at 3 a.m.', clock.c3 < 0.3 && clock.c12 > 0.9, { c3: clock.c3, c12: clock.c12 });
    check('no buses or ice cream at 3 a.m.; more taxis at night', !clock.m3.bus && !clock.m3.icecream && (clock.m3.taxi || 0) > (clock.m14.taxi || 0) * 1.6, { night: clock.m3, day: clock.m14 });
    check('the bakery trucks are out at dawn; buses in the rush', (clock.m5.truck || 0) > (clock.m14.truck || 0) * 2 && (clock.m8.bus || 0) > (clock.m14.bus || 0), { dawnTrucks: clock.m5.truck, dayTrucks: clock.m14.truck, rushBuses: clock.m8.bus, dayBuses: clock.m14.bus });
    check('the school car park fills by day, homes by night', clock.school[0] > clock.school[1] + 0.4 && clock.homes[0] > clock.homes[1] + 0.2, { school: clock.school, homes: clock.homes });
    check('Acorn Transit has stops round town', clock.stops >= 20, clock.stops);

    // ---------------------------------------------------------------- 2. the events in ordinary traffic
    const ids = {};
    for (const k of ['crash', 'breakdown', 'delivery', 'stop', 'emergency']) { let id = null; for (let i = 0; i < 25 && !id; i++) id = await ev((k) => window.HX.EVENTS.start(k, {}), k); ids[k] = id; }
    check('each kind of event finds somewhere to happen', Object.values(ids).every((v) => v), ids);
    const want = { crash: ['police on the scene', 'clearing up'], breakdown: ['broken down', 'tow truck', 'winching', 'towed away'], delivery: ['stopping', 'done, pulls out'], stop: ['following', 'let off with a warning'], emergency: ['on a call'] };
    const got = {}, shots = {}, tow = { worst: 0 };
    const t0 = await ev(() => window.HX.time);
    const s0 = await ev(() => Object.assign({}, window.HX.TRAFFIC.stats));
    for (let i = 0; i < 100; i++) {
      await H.sleep(2000);
      const st = await ev(() => ({ log: window.HX.EVENTS.log.slice(), list: window.HX.EVENTS.raw.map((e) => ({ id: e.id, kind: e.kind, phase: e.phase, x: e.x, z: e.z, car: e.car ? e.car.id : null, tow: e.tow ? e.tow.id : null })),
        carry: window.HX.EVENTS.raw.filter((e) => e.kind === 'breakdown' && e.phase === 'away' && e.car && e.car.carried && e.tow).map((e) => Math.hypot(e.car.pos.x - e.tow.pos.x, e.car.pos.z - e.tow.pos.z)) }));
      for (const k in want) for (const w of want[k]) if (!got[k + ':' + w] && st.log.some((l) => l.indexOf(k === 'stop' ? 'stop:' : k) >= 0 && l.indexOf(w) >= 0)) got[k + ':' + w] = Math.round((await ev(() => window.HX.time)) - t0);
      for (const d of st.carry) tow.worst = Math.max(tow.worst, d);
      // pictures: the tow loading, the crash with the police there, the courier, the stop
      const pic = async (name, e, back, side) => { if (shots[name] || !e) return; shots[name] = 1; const pos = await ev(() => { const p = window.HX.G.players[0], c = p.car; return c ? { x: c.pos.x, z: c.pos.z, h: c.h } : null; }); await look(e.x, e.z, back, side); await H.sleep(1400); await H.shot(page, 'events-' + name); await ev((q) => { const p = window.HX.G.players[0], c = p.car; if (c && q) { c.pos.set(q.x, 0, q.z); c.prev.copy(c.pos); c.h = q.h; c.prevH = q.h; c.ph = null; } }, pos); };
      await pic('1-tow-loading', st.list.find((e) => e.kind === 'breakdown' && e.phase === 'load'), 22, 4);
      await pic('2-crash-scene', st.list.find((e) => e.kind === 'crash' && e.phase === 'wait' && st.log.some((l) => /police on the scene/.test(l))), 26, -3);
      await pic('3-delivery', st.list.find((e) => e.kind === 'delivery' && e.phase === 'unload'), 20, 3);
      await pic('4-police-stop', st.list.find((e) => e.kind === 'stop' && e.phase === 'stopped'), 24, -2);
      const all = Object.keys(want).every((k) => want[k].every((w) => got[k + ':' + w] !== undefined));
      if (all) break;
    }
    const s1 = await ev(() => Object.assign({}, window.HX.TRAFFIC.stats));
    // (help comes from 150-300 m away through ordinary traffic and now and then doesn't get there in time: then the
    // story ends the other way, on its own: the crash clears up without the police, the car gets going again)
    const fallback = { crash: 'clearing up', breakdown: 'gets going again', delivery: 'never found a place' };
    const allLog = await ev(() => window.HX.EVENTS.log.slice());
    for (const k in want) {
      const miss = want[k].filter((w) => got[k + ':' + w] === undefined);
      const fb = fallback[k] && miss.length && allLog.some((l) => l.indexOf(k) >= 0 && l.indexOf(fallback[k]) >= 0);
      check(k + ': the whole story plays out' + (fb ? ' (help never came: it ended on its own)' : ''), !miss.length || fb, miss.length ? { missing: miss, log: (await evLog()) } : want[k].map((w) => w + ' @' + got[k + ':' + w] + 's'));
    }
    check('the towed car rides on the flatbed (never left behind)', tow.worst < 3, tow);
    check('traffic pulled over for the sirens', s1.pullovers > s0.pullovers, { pullovers: s1.pullovers - s0.pullovers });

    // ---------------------------------------------------------------- 3. roadworks, staged
    const stageWorks = async (kind) => ev((kind) => {
      const HX = window.HX, T = HX.TRAFFIC, E = HX.EVENTS, D = E.debug, p = HX.G.players[0];
      HX.VEH.noSpawn = true; E.auto = false;
      for (const e of E.raw.slice()) E.end(e.id);
      for (const c of HX.cars.slice()) if (c !== HX.G.car && !c.seats.some((s) => s !== null)) HX.removeCar(c);
      // a road of the kind, its middle near-ish the player (any will do)
      let at = null;
      if (kind === 'country') {
        const done = new Set();
        for (const e of HX.roads.edges) { if (e.kind !== 'country' || done.has(e)) continue; const n = D.chainOf(e), W = D.stretch(n, true); for (const k of W.idx.keys()) done.add(k); if (W.total > 260 && W.total < 900) { at = D.along(W, W.total / 2, 0); break; } }
      } else {
        const e = HX.roads.edges.find((e) => e.kind === 'street' && e.len > 55 && e.a.links.length >= 3 && e.b.links.length >= 3 && Math.hypot((e.a.x + e.b.x) / 2 - 90, (e.a.z + e.b.z) / 2 + 30) < 400);
        if (e) at = { x: (e.a.x + e.b.x) / 2, z: (e.a.z + e.b.z) / 2 };
      }
      if (!at) return null;
      if (p.car) HX.unseatPlayer(p);
      p.pos.set(at.x + 40, 0, at.z + 40); p.prev.copy(p.pos);
      const id = E.start('roadworks', { at, force: true, life: 999 });
      if (!id) return null;
      const w = T.works[T.works.length - 1];
      // cars both ways: three on the closed side, two the other way, coming up to it
      const put = (S, side, kind) => {
        const q = side === 'A' ? D.along(w, S, w.lane) : D.along(w, S, -w.lane), h = side === 'A' ? q.h : q.h + Math.PI;
        const c = HX.makeCar('traffic:' + kind, q.x, q.z, h);
        let i = 0; const SS = Math.max(0, Math.min(w.total - 0.01, S)); while (i < w.cum.length - 2 && SS > w.cum[i + 1]) i++;
        c.ai = { mode: 'cruise', traffic: true, prev: side === 'A' ? w.nodes[i] : w.nodes[i + 1], next: side === 'A' ? w.nodes[i + 1] : w.nodes[i], after: null, pers: 1, stunT: 0, honkT: 9, waitT: 0, swerve: 0, swT: 0, flee: 0 };
        c.__temper = 'calm'; T.driver(c); T.setGoal(c, { node: side === 'A' ? w.nodes[w.nodes.length - 1] : w.nodes[0], kind: 'test' });
        return c.id;
      };
      const A = [], B = [];
      if (w.mode === 'lights') {
        // (the country: the stretch runs 85 m past each light)
        for (const d of [30, 44, 58]) A.push(put(w.s0 - w.gapA - d, 'A', 'sedan'));
        for (const d of [30, 46]) B.push(put(w.s1 + w.gapB + d, 'B', d > 40 ? 'van' : 'hatch'));
      } else {
        // (in town the block's short: the closed side starts at the near crossing, the other side at the far one)
        A.push(put(2, 'A', 'sedan')); B.push(put(w.total - 2, 'B', 'hatch'));
      }
      window.__W = { w, A, B, mode: w.mode, id, mid: w.mid, greens: {} };
      return { mode: w.mode, A, B, mid: w.mid, s0: w.s0, s1: w.s1, total: w.total };
    }, kind);
    const runWorks = async (kind, ms) => {
      const info = await stageWorks(kind);
      check(kind + ' roadworks set up (' + (kind === 'country' ? 'temporary lights' : 'the road narrows') + ')', !!info, info);
      if (!info) return;
      const s0 = await ev(() => Object.assign({}, window.HX.TRAFFIC.stats));
      let worst = 1, through = null, shot = false, states = {};
      for (let tt = 0; tt < ms; tt += 500) {
        // (in town, a second pair half-way through)
        if (kind === 'town' && tt === 6000) await ev(() => { const W = window.__W, w = W.w, HX = window.HX, T = HX.TRAFFIC, D = HX.EVENTS.debug; const put = (S, side) => { const q = side === 'A' ? D.along(w, S, w.lane) : D.along(w, S, -w.lane), h = side === 'A' ? q.h : q.h + Math.PI, c = HX.makeCar('traffic:sedan', q.x, q.z, h); c.ai = { mode: 'cruise', traffic: true, prev: side === 'A' ? w.nodes[0] : w.nodes[1], next: side === 'A' ? w.nodes[1] : w.nodes[0], after: null, pers: 1, stunT: 0, honkT: 9, waitT: 0, swerve: 0, swT: 0, flee: 0 }; T.driver(c); T.setGoal(c, { node: side === 'A' ? w.nodes[1] : w.nodes[0], kind: 'test' }); return c.id; }; W.A.push(put(1, 'A')); W.B.push(put(w.total - 1, 'B')); });
        const st = await ev(() => {
          const W = window.__W, HX = window.HX, D = HX.EVENTS.debug, w = W.w;
          if (w.green) W.greens[w.green] = 1;
          const pos = (id) => { const c = HX.cars.find((o) => o.id === id); if (!c) return null; const q = D.project(w, c.pos.x, c.pos.z); return { S: q.S, d: q.d, hp: c.hp / c.maxHp, st: c.ai && c.ai.drv ? c.ai.drv.st : null }; };
          return { A: W.A.map(pos), B: W.B.map(pos), greens: Object.keys(W.greens), s0: w.s0, s1: w.s1, gapA: w.gapA, gapB: w.gapB, total: w.total };
        });
        for (const q of st.A.concat(st.B)) if (q) { worst = Math.min(worst, q.hp); states[q.st] = 1; }
        // through: the A cars past the far end of the cones, the B cars past the near end (or gone off the stretch's end)
        const aDone = st.A.every((q) => !q || q.S > st.s1 + 8 || q.d > 12), bDone = st.B.every((q) => !q || q.S < st.s0 - 8 || q.d > 12);
        if (!shot && tt > (kind === 'country' ? 9000 : 4000)) { shot = true; await look(info.mid.x, info.mid.z, kind === 'country' ? 42 : 30, 2); await H.sleep(1200); await H.shot(page, 'events-' + (kind === 'country' ? '6-roadworks-lights' : '5-roadworks-town')); await ev(() => { const HX = window.HX, p = HX.G.players[0], m = window.__W.mid; if (p.car) HX.unseatPlayer(p); const c = HX.G.car; c.pos.set(m.x + 46, 0, m.z + 46); c.prev.copy(c.pos); c.ph = null; p.pos.set(m.x + 40, 0, m.z + 40); p.prev.copy(p.pos); }); }
        if (aDone && bDone && tt > 8000) { through = tt; break; }
        await H.sleep(500);
      }
      const s1 = await ev(() => Object.assign({}, window.HX.TRAFFIC.stats)), greens = await ev(() => Object.keys(window.__W.greens));
      check(kind + ' roadworks: every car gets through, both ways', through !== null, { ms: through, states: Object.keys(states), log: through === null ? await ev(() => window.HX.TRAFFIC.log.slice(-8)) : undefined });
      check(kind + ' roadworks: no crashes', worst > 0.8, { worst: Math.round(worst * 100) / 100, evades: s1.evades - s0.evades });
      if (kind === 'country') check('the temporary lights take turns', greens.length === 2 && s1.worksWaits > s0.worksWaits, { greens, waits: s1.worksWaits - s0.worksWaits });
      else check('the closed side goes round the cones (and gives way)', !!states.works, Object.keys(states));
      await ev(() => { const W = window.__W, HX = window.HX; HX.EVENTS.end(W.id); });
    };
    await runWorks('town', 45000);
    await runWorks('country', 80000);

    // ---------------------------------------------------------------- 4. a soak: ordinary play, events on
    await ev((q) => { const HX = window.HX, p = HX.G.players[0]; HX.VEH.noSpawn = false; HX.EVENTS.auto = true; HX.setTimeOfDay(13, 150); /* midday: the roads busy */ if (p.car) HX.unseatPlayer(p); p.pos.set(q.x, 0, q.z); p.prev.copy(p.pos); }, home);
    // a bus, sent off on its round
    const bus = await ev(() => {
      const HX = window.HX, T = HX.TRAFFIC, p = HX.G.players[0];
      for (let k = 0; k < 40; k++) {
        const s = T.busStops[Math.floor(Math.random() * T.busStops.length)]; if (!s || Math.hypot(s.rx - p.pos.x, s.rz - p.pos.z) > 260) continue;
        // back along its road a block or so
        const ux = (s.b.x - s.a.x) / s.e.len, uz = (s.b.z - s.a.z) / s.e.len, x = s.a.x - ux * 4 + -uz * (s.e.lane || 3.5), z = s.a.z - uz * 4 + ux * (s.e.lane || 3.5);
        if (HX.cars.some((c) => Math.hypot(c.pos.x - x, c.pos.z - z) < 14)) continue;
        const c = HX.makeCar('traffic:bus:0', s.a.x + -uz * (s.e.lane || 3.5), s.a.z + ux * (s.e.lane || 3.5), Math.atan2(-ux, -uz));
        c.ai = { mode: 'cruise', traffic: true, prev: s.a, next: s.b, after: null, pers: 1, stunT: 0, honkT: 9, waitT: 0, swerve: 0, swT: 0, flee: 0 }; T.driver(c);
        T.setGoal(c, { a: s.a, b: s.b, s: s.s, lat: T.kerbLat(s.e, 1.3), stop: true, kind: 'bus', wait: 7, cb: (b) => { T.stats.busStops++; T.holdFor(b, 7, () => T.busTrip(b)); } });
        return c.id;
      }
      return null;
    });
    const k0 = await ev(() => Object.assign({}, window.HX.TRAFFIC.stats));
    const started0 = await ev(() => Object.values(window.HX.EVENTS.stats.started).reduce((a, b) => a + b, 0));
    let busStopped = false;
    for (let i = 0; i < 45; i++) {
      await H.sleep(2000);
      const b = await ev((id) => { const HX = window.HX, c = HX.cars.find((o) => o.id === id); return c ? { st: c.ai && c.ai.drv ? c.ai.drv.st : null, goal: c.ai && c.ai.goal ? c.ai.goal.kind : null } : null; }, bus);
      if (b && b.st === 'hold') { busStopped = true; if (!shots.bus) { shots.bus = 1; const q = await ev((id) => { const c = window.HX.cars.find((o) => o.id === id); return { x: c.pos.x, z: c.pos.z }; }, bus); await look(q.x, q.z, 22, -5); await H.sleep(1200); await H.shot(page, 'events-7-bus-stop'); await ev((q) => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(q.x, 0, q.z); p.prev.copy(p.pos); }, home); } }
    }
    const k1 = await ev(() => Object.assign({}, window.HX.TRAFFIC.stats));
    check('a bus stops at its stop', !!bus && busStopped, { bus, stops: k1.busStops - k0.busStops });
    check('drivers are going somewhere (routes, no dead ends)', k1.trips - k0.trips >= 8 && (k1.noRoute - k0.noRoute) <= 2, { trips: k1.trips - k0.trips, noRoute: k1.noRoute - k0.noRoute });
    const parking = await ev(() => window.HX.cars.filter((c) => c.ai && c.ai.goal && c.ai.goal.kind === 'park').length);
    check('cars park at the kerb (or are on their way to), and parked cars pull out', (k1.parked - k0.parked >= 1 || parking > 0) && k1.pullouts - k0.pullouts >= 1, { parked: k1.parked - k0.parked, onTheWay: parking, pullouts: k1.pullouts - k0.pullouts });
    const auto0 = started0; const autoN = await ev(() => Object.values(window.HX.EVENTS.stats.started).reduce((a, b) => a + b, 0));
    check('things happen by themselves', autoN - auto0 >= 2, { started: autoN - auto0, failed: await ev(() => window.HX.EVENTS.stats.failed) });
    // the roadworks at night (the lamps, the lights)
    const night = await ev(() => { const HX = window.HX; HX.setTimeOfDay(22.5, 60); HX.VEH.noSpawn = true; return true; });
    if (night) {
      const info = await stageWorks('country');
      if (info) { await H.sleep(3000); await look(info.mid.x, info.mid.z, 40, 2); await H.sleep(1500); await H.shot(page, 'events-8-roadworks-night'); }
    }
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    check('no page errors', !errs.length, errs.slice(0, 6));
  } catch (e) { fails++; console.log('  FAIL threw', e && e.stack || e); }
  await t.close();
  console.log(fails ? `\n${fails} failed` : '\nall ok');
  process.exit(fails ? 1 : 0);
})();
