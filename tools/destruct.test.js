// Destruction (js/destruct.js, the props and debris in js/vehicles.js): the mandatory scenarios of the destruction
// brief, repeatable. Three pages:
//   A. the playground (?playground): controlled hits, lane by lane: cones, fences, a wall, heavy against light,
//      light against heavy, an oblique hit, crates, a dumpster, a pile-up, rollovers, a jump, loose parts, a bus
//      shelter in two steps, a chain reaction, leaning on a tree, the ultra and low presets, budgets
//   B. the endless world: a broken fence and a felled tree are still there after their chunk is dropped and built
//      again; traffic brakes for debris in its lane and gets going again; the police meet debris; the top wanted
//      level with things breaking; the police's view is blocked by resting debris
//   C. 25 runs in a row: each starts clean (no debris, the run's memory empty), no errors, the heap doesn't run away
// Every page: no page errors, no bad numbers (NaN), no duplicate state changes, budgets never exceeded.
//   node tools/destruct.test.js [A|B|C ...]       (screenshots in tools/.out/destruct-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };
const want = process.argv.slice(2).map((s) => s.toUpperCase());
const run = (k) => !want.length || want.includes(k);
const r1 = (v) => Math.round(v * 10) / 10;

// in the page: a recorder (speeds, the car's furthest point, roll), transitions per prop, budgets
const RECORDER = () => {
  const HX = window.HX;
  window.__tr = new WeakMap(); window.__dup = []; window.__lands = 0; window.__budget = { over: [], max: {} };
  HX.on('destruct', (d) => { const m = window.__tr.get(d.p) || new Set(), k = d.from + '>' + d.to; if (m.has(k)) window.__dup.push(d.p.key + ' ' + k); m.add(k); window.__tr.set(d.p, m); });
  HX.on('land', () => { window.__lands++; });
  window.__rec = null;
  window.__ri = setInterval(() => {
    const c = HX.G.players[0] && HX.G.players[0].car; const r = window.__rec;
    if (r && c) { const s = Math.abs(c.speed); r.minS = Math.min(r.minS, s); r.maxS = Math.max(r.maxS, s); r.minZ = Math.min(r.minZ, c.pos.z); r.maxR = Math.max(r.maxR, c.tip ? Math.abs(c.tip.r) : 0); r.tippedW = r.tippedW || false; if (r.watch) { const o = r.watch; r.maxWR = Math.max(r.maxWR || 0, o.tip ? Math.abs(o.tip.r) : 0); } }
    const B = HX.props.bodies(), D = HX.DESTR, parts = B.filter((b) => !b.solid && b.kind !== 'chunk').length, chunks = B.filter((b) => b.kind === 'chunk').length, sol = HX.props.solids().length;
    const M = window.__budget.max; M.parts = Math.max(M.parts || 0, parts); M.chunks = Math.max(M.chunks || 0, chunks); M.solids = Math.max(M.solids || 0, sol);
    if (parts > D.q('parts') + 2) window.__budget.over.push('parts ' + parts);
    if (chunks > D.q('chunks')) window.__budget.over.push('chunks ' + chunks);
    for (const b of B) { if (!isFinite(b.p.x + b.p.y + b.p.z + b.v.x + b.v.y + b.v.z)) window.__budget.over.push('nan body'); }
    for (const o of HX.cars) if (!isFinite(o.pos.x + o.pos.z + o.speed + o.h)) window.__budget.over.push('nan car ' + o.id);
  }, 16);
};

(async () => {
  // ================================================================ A. the playground
  if (run('A')) {
    console.log('A. the playground');
    const t = await H.start({ query: '?seed=4242&playground' }); const { page } = t;
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const launch = (i, v, model, o) => ev((i, v, m, o) => { const HX = window.HX; HX.DESTR.pg.launch(i, v, m, o); const c = HX.G.players[0].car; window.__rec = { minS: 1e9, maxS: 0, minZ: 1e9, maxR: 0, z0: c.pos.z, h0: c.h }; return true; }, i, v, model || 'getaway', o || {});
    const hold = async (ms, key) => { await page.keyboard.down(key || 'KeyW'); await H.sleep(ms); await page.keyboard.up(key || 'KeyW'); };
    const lane = (i) => ev((i) => { const HX = window.HX, D = HX.DESTR, x = D.pg.laneX(i);
      return HX.props.list().filter((p) => Math.abs(p.x - x) < 7 && Math.abs(p.z - D.pg.objZ()) < 25).map((p) => ({ kind: p.kind, state: p.state, x: p.x - x, z: p.z - D.pg.objZ(), lk: p.lk, key: p.key, b: p.body ? { x: p.body.p.x - x, z: p.body.p.z - D.pg.objZ(), y: p.body.p.y, solid: !!p.body.solid, asleep: p.body.asleep, up: p.body.q ? 1 - 2 * (p.body.q.x * p.body.q.x + p.body.q.z * p.body.q.z) : 1 } : null })); }, i);
    const car = () => ev(() => { const HX = window.HX, c = HX.G.players[0].car, D = HX.DESTR; return { x: c.pos.x - D.pg.laneX(0), z: c.pos.z - D.pg.objZ(), y: c.pos.y, speed: Math.abs(c.speed), h: c.h, hp: c.hp, maxHp: c.maxHp, gone: c.v && c.v.gone ? Object.keys(c.v.gone).filter((k) => c.v.gone[k]).length : 0, tip: c.tip ? c.tip.r : 0, tipped: !!c.tipped, dz: c.dz ? { f: c.dz.f, b: c.dz.b, l: c.dz.l, r: c.dz.r } : null, rec: window.__rec, model: c.model }; });
    const reset = () => ev(() => { window.HX.DESTR.pg.build(); return true; });
    try {
      await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(4500);
      await ev(RECORDER);
      const st0 = await ev(() => ({ pg: window.HX.DESTR.pg.on, centre: window.HX.DESTR.pg.centre, wet: window.HX.waterAt(window.HX.DESTR.pg.centre.x, window.HX.DESTR.pg.centre.z), d: window.HX.ENDLESS.districtAt(window.HX.DESTR.pg.centre.x, window.HX.DESTR.pg.centre.z) }));
      check('the playground is out in open country (dry, not town)', st0.pg && !st0.wet && st0.d !== 'downtown' && st0.d !== 'city', st0);
      await launch(0, 0); await H.sleep(1500);

      // 1. a low-speed cone
      await reset(); await launch(0, 8, 'getaway', { d: 6 }); await hold(1600);
      let c = await car(), L = await lane(0);
      const cone = L.find((p) => Math.abs(p.x) < 0.3 && Math.abs(p.z) < 0.3);
      check('1. a cone at 8 m/s goes flying', cone && cone.state >= 2, cone && cone.state);
      check('   ...and barely slows the car (light objects don\'t stop heavy ones)', c.rec.minS > 7.6, { min: r1(c.rec.minS) });

      // 2 + 7. three lines of picket fence at 13 m/s: a real way through
      await reset(); await launch(1, 13, 'getaway', { d: 6 }); await hold(2300);
      c = await car(); L = await lane(1);
      const inPath = L.filter((p) => Math.abs(p.x) < 1.3), broken = inPath.filter((p) => p.state >= 2);
      check('2/7. three fence lines at 13 m/s: every segment in the way broken', broken.length >= 6 && broken.length === inPath.length, { broken: broken.length, inPath: inPath.length });
      check('   ...the car is through all three (no invisible wall left behind)', c.z < -11 && c.speed > 5, { z: r1(c.z), speed: r1(c.speed) });
      check('   ...the segments beside the hole still stand', L.filter((p) => Math.abs(p.x) > 2.5 && p.state === 0).length >= 4);

      // 3 + 15. a high-speed hit on solid world geometry (the wall: indestructible)
      await reset(); await launch(2, 30, 'getaway', { d: 12 }); await H.sleep(1600);
      c = await car();
      const wall = await ev(() => { const HX = window.HX, D = HX.DESTR, x = D.pg.laneX(2), z = D.pg.objZ() - 2; const b = HX.boxesNear(x, z, 1).find((q) => Math.abs((q.x0 + q.x1) / 2 - x) < 0.5 && Math.abs((q.z0 + q.z1) / 2 - z) < 0.6); return { there: !!b && !b.off, sev: HX.DESTR.sevMax['car-wall'] || 0 }; });
      check('3. 30 m/s into a concrete wall: no tunnelling (the car never gets past it)', c.rec.minZ - (await ev(() => window.HX.DESTR.pg.objZ())) > -2.5, { minZ: r1(c.rec.minZ - (await ev(() => window.HX.DESTR.pg.objZ()))) });
      check('   ...the wall is still there (indestructible geometry stays)', wall.there);
      check('   ...it counts as an extreme impact', wall.sev === 3, wall);
      check('15. ...loose parts came off the car (and the front is badly hurt)', c.gone >= 1 && c.dz && c.dz.f > 0.6, { gone: c.gone, front: c.dz && r1(c.dz.f) });
      check('   ...the car lost hp, but survived', c.hp < c.maxHp && c.hp > 0, { hp: Math.round(c.hp) });

      // 4. heavy into light, compared with light into light: the parked sedan
      const park = async (model) => { await reset(); await launch(9, 15, model, { d: 12 }); await H.sleep(2600); const c2 = await car(); const p = await ev(() => { const HX = window.HX, D = HX.DESTR, x = D.pg.laneX(9); const o = HX.cars.find((q) => q.__pg && q.model.indexOf('sedan') > 0); return o ? { d: Math.hypot(o.pos.x - x, o.pos.z - D.pg.objZ()), hp: o.hp } : null; }); return { speed: c2.speed, moved: p ? p.d : 0 }; };
      const bus = await park('traffic:bus:0'), hatch = await park('traffic:hatch:0');
      check('4. a bus into a parked car shoves it much further than a hatchback does', bus.moved > hatch.moved * 1.5 && bus.moved > 4, { bus: r1(bus.moved), hatch: r1(hatch.moved) });
      check('   ...and keeps more of its speed', bus.speed > hatch.speed + 2, { bus: r1(bus.speed), hatch: r1(hatch.speed) });

      // 5. light into heavy: a hatchback against a jersey barrier, then a bus
      const jersey = async (model) => { await reset(); await launch(6, 14, model, { d: 8 }); await H.sleep(2400); const c2 = await car(); const L2 = await lane(6); const j = L2.find((p) => p.kind === 'jersey' && Math.abs(p.z) < 1.5); return { speed: c2.speed, minS: c2.rec.minS, moved: j && j.b ? Math.hypot(j.b.x, j.b.z) : 0 }; };
      const jh = await jersey('traffic:hatch:0'), jb = await jersey('traffic:bus:0');
      check('5. a hatchback at 14 m/s into a 950 kg concrete barrier loses most of its speed', jh.minS < 6, { min: r1(jh.minS) });
      check('   ...a bus at the same speed shoves it much further', jb.moved > jh.moved * 1.5 && jb.moved > 2, { hatch: r1(jh.moved), bus: r1(jb.moved) });

      // 6. an oblique hit: 30 degrees across a fence line
      await reset(); await launch(1, 14, 'getaway', { d: 6, dx: 3.4, h: 0.52 }); await H.sleep(1500);
      c = await car(); L = await lane(1);
      check('6. at 30 degrees through a fence: segments broken, the car keeps its line and speed', L.filter((p) => Math.abs(p.z) < 0.5 && p.state >= 2).length >= 1 && Math.abs(c.h - 0.52) < 0.35 && c.speed > 8, { broken: L.filter((p) => Math.abs(p.z) < 0.5 && p.state >= 2).length, dh: r1(c.h - 0.52), speed: r1(c.speed) });

      // 8. a stack of crates
      await reset(); const nb0 = await ev(() => window.HX.props.bodies().filter((b) => b.kind === 'part').length);
      await launch(5, 12, 'getaway', { d: 6, dx: -0.8 }); await H.sleep(1800);
      L = await lane(5); const nb1 = await ev(() => window.HX.props.bodies().filter((b) => b.kind === 'part').length);
      check('8. a crate stack comes apart in whole crates (tumbling bodies)', L.some((p) => p.kind === 'crates' && p.state === 3) && nb1 - nb0 >= 3, { crates: nb1 - nb0 });
      await H.shot(page, 'destruct-crates');

      // 9. a dumpster
      await reset(); await launch(7, 16, 'getaway', { d: 8, dx: -1 }); await hold(1500); await H.sleep(800);
      L = await lane(7); const dump = L.find((p) => p.kind === 'dumpster' && Math.abs(p.x + 1) < 1 && Math.abs(p.z) < 1.2);
      check('9. a dumpster at 16 m/s slides away (heavy and movable)', dump && dump.b && Math.hypot(dump.b.x + 1, dump.b.z) > 2, dump && dump.b && { moved: r1(Math.hypot(dump.b.x + 1, dump.b.z)), up: r1(dump.b.up) });
      await H.shot(page, 'destruct-dumpster');

      // 16. a structure in two steps: the bus shelter's glass, then the frame and roof
      await reset(); await launch(3, 9, 'getaway', { d: 6 }); await H.sleep(1500);
      L = await lane(3); const bs1 = L.find((p) => p.kind === 'busStop');
      check('16. a bus shelter hit at 9 m/s loses its glass and still stands', bs1 && bs1.state === 1 && bs1.lk === 'busStop~1', bs1 && { state: bs1.state, lk: bs1.lk });
      await H.shot(page, 'destruct-busstop-1');
      await launch(3, 9, 'getaway', { d: 6 }); await H.sleep(1800);
      L = await lane(3); const bs2 = L.find((p) => p.kind === 'busStop');
      const slab = await ev(() => { const HX = window.HX, D = HX.DESTR, x = D.pg.laneX(3); return HX.props.solids().some((b) => !b.prop && Math.hypot(b.p.x - x, b.p.z - D.pg.objZ()) < 12); });
      check('   ...a second hit brings the frame down, and its roof lands (solid debris)', bs2 && bs2.state === 3 && slab, bs2 && { state: bs2.state, slab });
      await H.shot(page, 'destruct-busstop-2');

      // 17. one thing breaks another: a dumpster shoved into a bench
      await reset();
      await ev(() => { const HX = window.HX, D = HX.DESTR, x = D.pg.laneX(4), z = D.pg.objZ(); window.__ch0 = HX.DESTR.stats.chainBreaks; HX.props.add('dumpster', x, z + 12, 0); HX.props.add('bench', x, z + 6, 0); HX.props.add('crate', x + 0.6, z + 3.5, 0); return true; });
      await launch(4, 22, 'getaway', { d: 22 }); await H.sleep(2200);
      const ch = await ev(() => window.HX.DESTR.stats.chainBreaks - window.__ch0);
      check('17. a dumpster sent sliding breaks what it meets (a chain reaction)', ch >= 1, { chainBreaks: ch });

      // 20. leaning on a tree: one contact, not a hit every tick; the tree stands
      await reset(); await launch(8, 3, 'getaway', { d: 3.5, dx: -1 }); await H.sleep(600);
      const e0 = await ev(() => window.HX.DESTR.stats.events);
      await hold(3000);
      L = await lane(8); const tr = L.find((p) => p.kind === 'tree');
      const e1 = await ev(() => window.HX.DESTR.stats.events);
      check('20. pushing on a tree at walking pace for 3 s: it stands, and it is one contact, not 180 hits', tr && tr.state === 0 && e1 - e0 <= 3, { tree: tr && tr.state, events: e1 - e0 });

      // 13. rollovers: a kick over (the physics of it), then a van hit side-on by a bus
      await reset(); await launch(12, 0, 'traffic:van:0', { d: 40 }); await H.sleep(500);
      await ev(() => { const HX = window.HX, c2 = HX.G.players[0].car; HX.DESTR.tipKick(c2, 7.5); return true; });
      await hold(1500); c = await car();
      check('13. a van given a big sideways kick rolls right over', c.rec.maxR > Math.PI / 2, { maxRoll: r1(c.rec.maxR * 57.3) + ' deg' });
      check('   ...and can\'t be driven while it\'s over', c.speed < 3, { speed: r1(c.speed) });
      await H.shot(page, 'destruct-rollover');
      await H.sleep(5500); c = await car();
      check('   ...then rights itself (back on its wheels, drivable)', !c.tipped && Math.abs(c.tip) < 0.05, { tipped: c.tipped, roll: r1(c.tip * 57.3) });
      await reset();
      await ev(() => { const HX = window.HX, D = HX.DESTR, x = D.pg.laneX(4), z = D.pg.objZ() + 18; window.__van = HX.makeCar('traffic:van:0', x, z, Math.PI / 2); window.__van.__pg = true; return true; });
      await launch(4, 24, 'traffic:bus:0', { d: 40 }); await ev(() => { window.__rec.watch = window.__van; return true; }); await H.sleep(2500);
      const vr = await ev(() => ({ maxR: window.__rec.maxWR || 0, stats: window.HX.DESTR.stats.tips }));
      check('   ...a van T-boned by a bus at 24 m/s goes up on its wheels at least', vr.maxR > 0.35, { maxRoll: r1(vr.maxR * 57.3) + ' deg' });
      await H.shot(page, 'destruct-tbone');

      // 14. airborne: a jump and its landing
      await reset(); await launch(12, 22, 'getaway', { d: 40 }); const l0 = await ev(() => window.__lands);
      await ev(() => { const c2 = window.HX.G.players[0].car; c2.hopV = 6.5; c2.hopRamp = true; c2.hopG = 17; return true; });
      await H.sleep(2400); c = await car(); const l1 = await ev(() => window.__lands);
      check('14. a jump lands (on the ground again, still driving)', l1 > l0 && Math.abs(c.y) < 0.05 && c.speed > 8, { lands: l1 - l0, y: r1(c.y), speed: r1(c.speed) });

      // 11/12. a pile-up: six cars into sixty things at once
      await reset(); await ev(() => { window.HX.DESTR.pg.stress(); return true; }); await H.sleep(7000);
      const pile = await ev(() => ({ nan: window.HX.DESTR.stats.nan, over: window.__budget.over.slice(0, 5), max: window.__budget.max, r: window.HX.DESTR.report() }));
      check('12. a six-car pile-up into sixty objects: no bad numbers, budgets kept', pile.nan === 0 && !pile.over.length, { nan: pile.nan, over: pile.over, max: pile.max });
      await H.shot(page, 'destruct-pileup');

      // 22. ultra, the most effects: stress twice and drums going up; budgets; frame times
      await ev(() => { window.HX.DESTR.setQuality('ultra'); window.HX.DESTR.pg.build(); window.HX.DESTR.pg.stress(); window.HX.DESTR.pg.stress(); return true; });
      await launch(11, 18, 'getaway', { d: 8 }); await H.sleep(6000);
      const ul = await ev(() => ({ over: window.__budget.over.slice(0, 5), max: window.__budget.max, booms: window.HX.DESTR.stats.booms, r: window.HX.DESTR.report() }));
      check('22. ultra with two stress heaps and the drums: budgets never exceeded', !ul.over.length && ul.max.solids <= 48 + 6, { max: ul.max, booms: ul.booms });
      console.log('       frame ms under stress (ultra): p50 ' + ul.r.ft.p50 + ' p95 ' + ul.r.ft.p95 + ' p99 ' + ul.r.ft.p99 + '  bodies ' + ul.r.bodies + ' solids ' + ul.r.solids);
      await H.shot(page, 'destruct-ultra');

      // 23. low: the same rules (a fence still breaks at the same speed), fewer bits
      await ev(() => { window.HX.DESTR.setQuality('low'); window.HX.DESTR.pg.build(); return true; });
      await H.sleep(1500); await launch(1, 13, 'getaway', { d: 6 }); await hold(2300);
      L = await lane(1); const lowB = await ev(() => ({ chunks: window.HX.props.bodies().filter((b) => b.kind === 'chunk').length, cap: window.HX.DESTR.q('chunks') }));
      check('23. low detail: the fences break just the same, with fewer bits', L.filter((p) => Math.abs(p.x) < 1.3 && p.state >= 2).length >= 6 && lowB.chunks <= lowB.cap, lowB);
      await ev(() => { window.HX.DESTR.setQuality('high'); return true; });

      const end = await ev(() => ({ dup: window.__dup.slice(0, 5), nan: window.HX.DESTR.stats.nan, over: window.__budget.over.slice(0, 5) }));
      check('A: no state change happened twice to the same thing', !end.dup.length, end.dup);
      check('A: no bad numbers, no budget exceeded', end.nan === 0 && !end.over.length, end);
    } catch (e) { fails++; console.log('  FAIL page A threw', e.stack || e); }
    const errs = t.errors.filter((e) => !/favicon/.test(e)); check('A: no page errors', !errs.length, errs.slice(0, 4));
    await t.close();
  }

  // ================================================================ B. the endless world: memory, traffic, police, the top level
  if (run('B')) {
    console.log('B. the endless world');
    const t = await H.start({ query: '?seed=4242' }); const { page } = t;
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    try {
      await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(4000);
      await ev(RECORDER);
      await ev(() => { const HX = window.HX; window.__keep = setInterval(() => { const p = HX.G.players[0]; if (p.hp < 100 && !p.down) p.hp = 100; const c = p.car; if (c && c.hp < c.maxHp * 0.6) c.hp = c.maxHp; }, 200); return true; });

      // 18/19. memory: break a fence (or a bench) and fell a tree near the start; go 1.5 km away (their chunk is
      // dropped), come back (built again): still broken, the tree where it fell
      const setup = await ev(async () => {
        const HX = window.HX, c = HX.G.players[0].car, E = HX.ENDLESS, ph0 = HX.VEH.phys(c);
        // to the suburbs (gardens: picket fences and trees)
        for (let k = 0; k < 80; k++) { const a = k * 2.4, r = 250 + k * 12, x = Math.cos(a) * r, z = Math.sin(a) * r; if (E.districtAt(x, z) === 'suburb' && !E.wetAt(x, z)) { const st = E.startAt(x, z); if (st) { c.pos.set(st.x, 0, st.z); c.prev.copy(c.pos); c.h = st.h; ph0.vx = ph0.vz = 0; c.speed = 0; ph0.lx = st.x; ph0.lz = st.z; } break; } }
        await new Promise((r) => setTimeout(r, 3500));
        const ps = HX.props.list().filter((p) => p.state === 0);
        const nearest = (k) => { let b = null, bd = 1e9; for (const p of ps) { if (p.kind !== k) continue; const d = Math.hypot(p.x - c.pos.x, p.z - c.pos.z); if (d < bd) { bd = d; b = p; } } return b; };
        const thing = nearest('fence') || nearest('bench') || nearest('busStop'), tree = nearest('tree') || nearest('pine');
        if (!thing || !tree) return null;
        HX.props.break(thing, 1, 0, 25); HX.props.break(tree, 0, 1, 22);
        await new Promise((r) => setTimeout(r, 6000));
        const b = tree.body;
        return { thing: thing.key, thingState: thing.state, tree: tree.key, treePose: b ? [b.p.x, b.p.z] : null, asleep: b ? b.asleep : null, soft: !!(b && b.soft) };
      });
      check('18. set-up: a ' + (setup && setup.thing.split('@')[0]) + ' broken and a tree felled near the start', setup && setup.thingState >= 2 && setup.treePose, setup);
      if (setup) {
        check('   ...the felled tree comes to rest and becomes an obstacle the drivers see', setup.asleep && setup.soft, { asleep: setup.asleep, soft: setup.soft });
        const away = await ev(async (s) => {
          const HX = window.HX, p = HX.G.players[0], c = p.car, x0 = c.pos.x, z0 = c.pos.z, ph = HX.VEH.phys(c);
          const go = (x, z) => { c.pos.set(x, 0, z); c.prev.copy(c.pos); ph.vx = ph.vz = 0; c.speed = 0; ph.lx = x; ph.lz = z; };
          const d0 = window.HeistEndless.stats.dropped;
          go(x0 + 1500, z0);
          for (let i = 0; i < 60 && (HX.props.byKey(s.thing) || HX.props.byKey(s.tree)); i++) await new Promise((r) => setTimeout(r, 250));
          const dropped = !HX.props.byKey(s.thing) && !HX.props.byKey(s.tree), dd = window.HeistEndless.stats.dropped - d0;
          go(x0, z0);
          for (let i = 0; i < 60 && !(HX.props.byKey(s.thing) && HX.props.byKey(s.tree)); i++) await new Promise((r) => setTimeout(r, 250));
          await new Promise((r) => setTimeout(r, 800));
          const th = HX.props.byKey(s.thing), tr = HX.props.byKey(s.tree), b = tr && tr.body;
          return { dropped, chunksDropped: dd, back: !!(th && tr), thing: th && th.state, tree: tr && tr.state, pose: b ? Math.hypot(b.p.x - s.treePose[0], b.p.z - s.treePose[1]) : null, records: HX.DESTR.records.size };
        }, setup);
        check('19. their chunk was dropped (the props were gone) and built again', away.dropped && away.back && away.chunksDropped > 0, away);
        check('   ...back again: still broken', away.thing >= 2, { state: away.thing });
        check('   ...and the tree lies where it fell', away.tree === 2 && away.pose !== null && away.pose < 0.5, { state: away.tree, off: away.pose === null ? null : r1(away.pose) });
      }

      // the police's eyes: resting debris blocks the line of sight (their obstacle probe), loose debris doesn't
      const los = await ev(async () => {
        const HX = window.HX, c = HX.G.players[0].car, x = c.pos.x + 40, z = c.pos.z + 40;
        const h = HX.props.add('dumpster', x, z, 0); HX.props.loosen(h);
        await new Promise((r) => setTimeout(r, 1500));
        const A = new HX.V3(x - 6, 1.0, z), B = new HX.V3(x + 6, 1.0, z);
        const blocked = !HX.los(A, B), soft = !!(h.body && h.body.soft);
        HX.props.remove(h);
        return { blocked, soft };
      });
      check('10. resting debris is in the police\'s view (their probe sees something solid)', los.blocked && los.soft, los);

      // 11. traffic meets debris in its lane: it brakes for it, and gets going again (no police meanwhile: sitting
      // still this long would get us busted)
      const tr = await ev(async () => {
        const HX = window.HX, me = HX.G.players[0].car;
        HX.VEH.noSpawn = false;
        window.__nc = setInterval(() => { for (const o of HX.cars.slice()) if (o.ai && o.ai.pol) HX.removeCar(o); for (const n of HX.npcs.slice()) if (/cop|swat|soldier/.test(n.type)) HX.removeNpc(n); HX.G.stars = 0; }, 150);
        let car = null;
        for (let k = 0; k < 40 && !car; k++) {
          for (const o of HX.cars) if (o.ai && !o.ai.pol && !o.remote && !o.wreck && Math.abs(o.speed) > 6 && Math.hypot(o.pos.x - me.pos.x, o.pos.z - me.pos.z) < 160 && !(o.v && o.v.bike)) { car = o; break; }
          if (!car) await new Promise((r) => setTimeout(r, 250));
        }
        if (!car) return null;
        // a jersey barrier across its lane 30 m ahead, at rest (where the road goes on straight)
        const fx = -Math.sin(car.h), fz = -Math.cos(car.h); let x = 0, z = 0;
        for (const d of [30, 26, 34, 22]) { x = car.pos.x + fx * d; z = car.pos.z + fz * d; if (HX.ENDLESS.roadAt(x, z, -1)) break; }
        const h = HX.props.add('jersey', x, z, car.h + Math.PI / 2); HX.props.loosen(h);
        const log = { hit: 0, hardHits: 0, minD: 1e9, vNear: 0, stopAt: null, movedAfter: 0, gone: false };
        const onImp = (e) => { if (e.type === 'car-debris' && e.a === car) { log.hit++; if (e.vn > 5) log.hardHits++; } };
        HX.on('impact', onImp);
        const t0 = performance.now();
        while (performance.now() - t0 < 40000) {
          await new Promise((r) => setTimeout(r, 100));
          if (!HX.cars.includes(car)) { log.gone = true; break; }
          const b = h.body; if (!b) break;
          const d = Math.hypot(car.pos.x - b.p.x, car.pos.z - b.p.z);
          if (d < log.minD) log.minD = d;
          if (d < 4.5) log.vNear = Math.max(log.vNear, Math.abs(car.speed));
          if (!log.stopAt && Math.abs(car.speed) < 0.5) log.stopAt = { x: car.pos.x, z: car.pos.z };
          if (log.stopAt) log.movedAfter = Math.max(log.movedAfter, Math.hypot(car.pos.x - log.stopAt.x, car.pos.z - log.stopAt.z));
        }
        HX.props.remove(h); clearInterval(window.__nc);
        return log;
      });
      if (!tr) check('11. found a traffic car to test', false);
      else {
        check('11. traffic never hits debris resting in its lane at speed (it brakes, goes round or turns off)', tr.hardHits === 0, { hits: tr.hit, hard: tr.hardHits, minD: r1(tr.minD), speedNear: r1(tr.vNear) });
        check('   ...and gets going again (round it, or turned away): no permanent jam', tr.gone || tr.movedAfter > 8 || !tr.stopAt, { movedAfterStop: r1(tr.movedAfter), gone: tr.gone, stopped: !!tr.stopAt });
      }

      // 21. the top wanted level, things breaking all round: nothing goes wrong (a fresh run if this one ended)
      if (!(await ev(() => window.HX.RUN.active))) { await ev(() => { const b = document.querySelector('#endBtns button'); if (b) b.click(); return true; }); await H.sleep(3500); }
      await ev(() => { const HX = window.HX; HX.RUN.debugAdd(5e6); return true; });
      await H.sleep(2500);
      const lv = await ev(() => window.HX.RUN.level);
      const drive = await ev(async () => {
        const HX = window.HX, c = HX.G.players[0].car, start = { x: c.pos.x, z: c.pos.z };
        const goal = { x: c.pos.x + 400, z: c.pos.z + 300 };
        let log = null; try { log = await window.__AP.driveTo(goal.x, goal.z, { vmax: 30, timeout: 25000 }); } catch (e) { log = String(e); }
        return { moved: Math.hypot(c.pos.x - start.x, c.pos.z - start.z), breaks: HX.DESTR.stats.breaks, nan: HX.DESTR.stats.nan, cops: HX.cars.filter((o) => o.ai && o.ai.pol).length };
      });
      check('21. level ' + lv + ' (the top), 25 s of driving through it with things breaking: no bad numbers', lv >= 9 && drive.nan === 0, drive);
      await H.shot(page, 'destruct-level10');
      const end = await ev(() => ({ dup: window.__dup.slice(0, 5), over: window.__budget.over.slice(0, 5) }));
      check('B: no duplicate state changes, budgets kept', !end.dup.length && !end.over.length, end);
    } catch (e) { fails++; console.log('  FAIL page B threw', e.stack || e); }
    const errs = t.errors.filter((e) => !/favicon/.test(e)); check('B: no page errors', !errs.length, errs.slice(0, 4));
    await t.close();
  }

  // ================================================================ C. 25 runs in a row
  if (run('C')) {
    console.log('C. 25 restarts');
    const t = await H.start({ query: '?seed=4242' }); const { page } = t;
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    try {
      const heap = [], bad = [];
      for (let k = 0; k < 25; k++) {
        await page.evaluate(() => document.getElementById('soloBtn').click()); await H.sleep(300);
        await page.evaluate(() => document.getElementById('pickGo').click()); await H.sleep(1800);
        const s = await ev(async () => {
          const HX = window.HX, c = HX.G.players[0].car;
          const clean = { bodies: HX.props.bodies().length, records: HX.DESTR.records.size, step: HX.G.step };
          // break a few things, fell a tree, tip the car: the next run must start clean anyway
          let n = 0; for (const p of HX.props.near(c.pos.x, c.pos.z, 80)) { if (p.state === 0 && n < 12) { HX.props.break(p, 1, 0, 20); n++; } }
          HX.DESTR.tipKick(c, 6);
          await new Promise((r) => setTimeout(r, 1200));
          return Object.assign(clean, { broke: n, mem: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0 });
        });
        heap.push(s.mem);
        if (s.step !== 'run' || s.bodies > 0 || s.records > 0) bad.push(k + ': ' + JSON.stringify(s));
        await page.evaluate(() => document.getElementById('quitBtn').click()); await H.sleep(700);
      }
      check('C. 25 runs in a row: each starts clean (no debris, nothing remembered from the last)', !bad.length, bad.slice(0, 3));
      check('   ...the heap doesn\'t run away (first vs last, MB)', heap[24] - heap[1] < 80, { first: heap[1], last: heap[24] });
    } catch (e) { fails++; console.log('  FAIL page C threw', e.stack || e); }
    const errs = t.errors.filter((e) => !/favicon/.test(e)); check('C: no page errors', !errs.length, errs.slice(0, 4));
    await t.close();
  }
  console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
  process.exit(fails ? 1 : 0);
})();
