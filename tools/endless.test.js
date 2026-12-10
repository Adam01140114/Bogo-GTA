// The escape game on the endless world (js/endless.js, js/run.js):
//   1. the menu, a run starting straight in the car on a town street, the police coming
//   2. the world: the same for the same seed, made as you drive (chunks built and thrown away, the road graph and
//      the colliders and props staying bounded), water you sink in and bridges you don't, far away too
//   3. the run: the score climbs, the levels raise the stars and the police, busted ends it, Run again is a new world
//   node tools/endless.test.js            (screenshots in tools/.out/endless-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const ap = (name, ...a) => page.evaluate((name, a) => window.__AP[name](...a), name, a);
  const stats = () => ev(() => { const HX = window.HX, p = HX.G.players[0], c = p.car || p, E = window.HeistEndless.stats;
    return { phase: HX.G.phase, step: HX.G.step, stars: HX.G.stars, at: [Math.round(c.pos.x), Math.round(c.pos.z)], d: HX.ENDLESS.districtAt(c.pos.x, c.pos.z), nodes: HX.roads.nodes.length, edges: HX.roads.edges.length,
      boxes: HX.boxes.length, props: HX.props.list().filter((q) => !q.gone).length, look: E.look, built: E.built, dropped: E.dropped, ms: E.ms, cops: HX.cars.filter((o) => (o.kind === 'police' || o.kind === 'patrol') && !o.wreck).length }; });
  // put the car on a road near (x, z) (streams the world there first)
  const place = (x, z) => ev((x, z) => { const HX = window.HX, p = HX.G.players[0];
    if (!p.car) { let g = HX.G.car; if (!g || g.wreck || HX.cars.indexOf(g) < 0) { g = HX.makeCar('getaway', p.pos.x, p.pos.z, 0); HX.G.car = g; } HX.seatPlayer(p, g, 0); }
    const c = p.car; c.pos.set(x, 0, z); c.prev.copy(c.pos); c.ph = null;
    const s = HX.ENDLESS.startAt(x, z); if (!s) return null; c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; c.speed = 0; p.yaw = s.h; HX.ENDLESS.stream(); return [Math.round(s.x), Math.round(s.z), s.e.kind]; }, x, z);
  try {
    // ---------------------------------------------------------------- 1. the menu and the start
    const menu = await ev(() => document.querySelector('#menuScr h1').textContent + ' | ' + document.getElementById('pickGo').textContent);
    check('the menu: Bogo GTA, start the escape', /Bogo GTA/.test(menu) && /escape/i.test(menu), menu);
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(1800);
    const s0 = await stats();
    check('a run starts straight away: in the car, on a town street, wanted', s0.phase === 'play' && s0.step === 'run' && s0.stars >= 1 && /downtown|city|suburb/.test(s0.d) && await ev(() => !!window.HX.G.players[0].car), s0);
    const onRoad = await ev(() => { const HX = window.HX, c = HX.G.players[0].car; return !!HX.ENDLESS.roadAt(c.pos.x, c.pos.z, 0.5); });
    check('...on the road (not in a building)', onRoad);
    await H.shot(page, 'endless-1-start');

    // ---------------------------------------------------------------- 2. the world
    const sig = (seed) => ev((seed) => { const HX = window.HX; HX.ENDLESS.setSeed(seed); HX.ENDLESS.stream(); const pts = []; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const st = HX.ENDLESS.edgeStyle(i, j, 0), p = HX.ENDLESS.latPos(i, j); pts.push(st ? st.style : '-', Math.round(p.x), Math.round(p.z), HX.ENDLESS.districtAt(i * 64 + 32, j * 64 + 32)); } return pts.join(','); }, seed);
    const a1 = await sig(777), a2 = await sig(778), a3 = await sig(777);
    check('the same seed makes the same world (and another seed another)', a1 === a3 && a1 !== a2);
    await ev(() => { window.HX.ENDLESS.setSeed(4242); }); await place(0, 0); await H.sleep(1500);
    // drive round with the autopilot: chunks come and go, the graph stays bounded
    const legs = [[260, 120], [520, 420], [380, 760]], seen = new Set(), sizes = [];
    await ev(() => { window.HX.RUN.stop(); window.HX.G.stars = 0; window.HeistPolice && window.HeistPolice.debug && window.HeistPolice.debug.clear && window.HeistPolice.debug.clear(); });
    for (const [x, z] of legs) {
      await Promise.race([ap('driveTo', x, z, { vmax: 26, arrive: 30, timeout: 35000 }), H.sleep(37000)]);
      const s = await stats(); seen.add(s.d); sizes.push(s);
    }
    const last = sizes[sizes.length - 1];
    check('driving round: chunks built and thrown away as you go', last.built > s0.built + 10 && last.dropped > 5, { built: last.built, dropped: last.dropped, look: last.look });
    check('...the road graph, colliders and props stay bounded', sizes.every((s) => s.nodes < 9000 && s.boxes < 6000 && s.props < 4000), sizes.map((s) => [s.nodes, s.boxes, s.props]));
    check('...each chunk is quick to build (< 6 ms on average)', last.ms < 6, last.ms);
    const fps = await H.fps(page, 2000);
    check('...and the game runs smoothly', fps >= 40, fps);
    // far away: the world is made there too
    const far = await place(6400, -5100); await H.sleep(2500);
    const sf = await stats();
    check('6 km away there is still a world (roads, ground, things)', !!far && sf.look > 10 && sf.edges > 50, { far, look: sf.look, edges: sf.edges, d: sf.d });
    await H.shot(page, 'endless-2-far');
    // water: somewhere wet sinks a car; a bridge over it doesn't
    const wet = await ev(() => { const HX = window.HX, E = HX.ENDLESS, p = HX.G.players[0].car.pos;
      for (let r = 50; r < 1400; r += 25) for (let a = 0; a < 6.28; a += 0.2) { const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r; if (E.wetAt(x, z)) return [Math.round(x), Math.round(z)]; } return null; });
    if (wet) {
      await place(wet[0], wet[1]); await H.sleep(1500);
      const w = await ev((x, z) => { const HX = window.HX; let bridge = null; for (const e of HX.roads.edges) if (e.bridge) { bridge = [Math.round((e.a.x + e.b.x) / 2), Math.round((e.a.z + e.b.z) / 2)]; break; } return { sinks: HX.waterAt(x, z) || !!HX.ENDLESS.roadAt(x, z, 0), bridge, onBridge: bridge ? HX.waterAt(bridge[0], bridge[1]) : null }; }, wet[0], wet[1]);
      check('water sinks you; a bridge over it holds you up', w.sinks && (!w.bridge || w.onBridge === false), w);
      if (w.bridge) { await place(w.bridge[0], w.bridge[1]); await H.sleep(1500); await H.shot(page, 'endless-3-bridge'); }
    } else check('there is water somewhere near', false);

    // ---------------------------------------------------------------- 3. the run
    await place(0, 0);
    await page.evaluate(() => { const b = document.querySelector('#endBtns button'); if (b) b.click(); });
    await ev(() => { const HX = window.HX; HX.G.phase = 'play'; HX.RUN.start(); HX.G.step = 'run'; HX.G.stars = 1; });
    await H.sleep(4000);
    const r1 = await ev(() => ({ score: window.HX.RUN.score, level: window.HX.RUN.level }));
    check('the score climbs while you survive', r1.score > 5, r1);
    let cops = 0; for (let k = 0; k < 15 && cops < 1; k++) { await H.sleep(2000); cops = (await stats()).cops; }
    check('the police come after you', cops >= 1, cops);
    await ev(() => window.HX.RUN.debugAdd(1450)); await H.sleep(9000);
    const r2 = await stats(), lv = await ev(() => window.HX.RUN.level);
    check('higher levels: 5 stars and more police', lv >= 7 && r2.stars === 5 && r2.cops >= 3, { level: lv, stars: r2.stars, cops: r2.cops });
    await H.shot(page, 'endless-4-chase');
    await ev(() => window.HX.fail('busted')); await H.sleep(1200);
    const end = await ev(() => ({ title: document.getElementById('endTitle').textContent, stats: document.getElementById('endStats').innerText, btn: [...document.querySelectorAll('#endBtns button')].map((b) => b.textContent) }));
    check('busted: the end screen shows the score and Run again', end.title === 'Busted!' && /Score/.test(end.stats) && end.btn[0] === 'Run again', end);
    const seed0 = await ev(() => window.HX.ENDLESS.seed);
    await page.evaluate(() => document.querySelector('#endBtns button').click()); await H.sleep(2500);
    const s3 = await stats(), seed1 = await ev(() => window.HX.ENDLESS.seed), sc = await ev(() => window.HX.RUN.score);
    check('Run again: a new world, a new run', s3.phase === 'play' && s3.step === 'run' && seed1 !== seed0 && sc < 50, { seed0, seed1, score: sc, at: s3.at });
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    check('no page errors', !errs.length, errs.slice(0, 5));
  } catch (e) { fails++; console.log('  FAIL threw', e && e.stack || e); }
  await t.close();
  console.log(fails ? `\n${fails} failed` : '\nall ok');
  process.exit(fails ? 1 : 0);
})();
