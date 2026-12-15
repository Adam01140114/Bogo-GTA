#!/usr/bin/env node
// Bogo GTA: the world's regions (js/endless.js, WORLD.md) - desert, snow, the coast and the sea
//   A. the world inspector over 100 seeds, in the page: every seed passes (start temperate and dry, no road into the
//      sea); every region within 5 km of the start on every seed, within 3 km on most; the same seed gives the same
//      world (twice, and after another seed in between)
//   B. a run, visiting each region on seed 4242: the desert (cacti, red rock buttes), the snow (frosted pines),
//      the coast (beach parasols, the sea, a road ending at an overlook); nothing placed in the water, no road of
//      the loaded graph in the sea; a cactus and a parasol break; frame times; top-view screenshots of each
//   Every page: no page errors.            node tools/world.test.js        (screenshots tools/.out/world-*.png)
'use strict';
const H = require('./harness');

(async () => {
  const t = await H.start({ query: '?world=4242', view: 'top' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  let fails = 0;
  const check = (name, ok, info) => { console.log((ok ? '  ok   ' : '  FAIL ') + name + (info !== undefined ? ' ' + JSON.stringify(info) : '')); if (!ok) fails++; };
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(2500);
    await ev(() => { if (window.HX.setTimeOfDay) window.HX.setTimeOfDay(13, Infinity); return 1; });   // (midday: the colours as they are)

    console.log('A. 100 seeds');
    const A = await ev(() => {
      const W = window.HX.ENDLESS, rows = [];
      for (let s = 1; s <= 100; s++) rows.push(W.inspect(s * 7919 % 1000003, 6000, 96));
      const within = (k, d) => rows.filter((r) => r.first[k] !== undefined && r.first[k] <= d).length;
      const avg = (k) => Math.round(rows.reduce((a, r) => a + (r.share[k] || 0), 0) / rows.length * 10) / 10;
      const again = JSON.stringify(W.inspect(4242, 3000, 128)), other = W.inspect(77, 3000, 128), again2 = JSON.stringify(W.inspect(4242, 3000, 128));
      return { bad: rows.filter((r) => r.bad.length).map((r) => [r.seed, r.bad]), share: { temperate: avg('temperate'), desert: avg('desert'), snow: avg('snow'), beach: avg('beach'), sea: avg('sea') },
        w5: ['desert', 'snow', 'beach', 'sea'].map((k) => within(k, 5000)), w3: ['desert', 'snow', 'beach', 'sea'].map((k) => within(k, 3000)),
        same: again === again2, differs: JSON.stringify(other) !== again };
    });
    check('every one of 100 seeds passes (the start temperate and dry, no road into the sea)', A.bad.length === 0, A.bad.slice(0, 5));
    check('...each region (desert, snow, beach, sea) within 5 km of the start on every seed', A.w5.every((n) => n === 100), A.w5);
    check('...within 3 km on most (at least 85 of 100)', A.w3.every((n) => n >= 85), A.w3);
    check('...and none of them takes over (temperate land the most, each region 8-30%)', A.share.temperate > A.share.desert && ['desert', 'snow', 'sea'].every((k) => A.share[k] >= 8 && A.share[k] <= 30), A.share);
    check('the same seed gives the same world (twice, with another in between); another seed a different one', A.same && A.differs);

    console.log('B. the regions on seed 4242');
    const seed = await ev(() => window.HX.ENDLESS.seed);
    check('?world=4242: the run is on that world', seed === 4242, seed);
    const found = await ev(() => {
      const W = window.HX.ENDLESS, out = {};
      // the nearest point of each region with a road at it (a spiral out from the start, pure functions only)
      for (let k = 0; k < 6000 && Object.keys(out).length < 3; k++) {
        const a = k * 2.399, r = 300 + k * 1.6, x = Math.cos(a) * r, z = Math.sin(a) * r, b = W.biomeAt(x, z);
        const want = b === 'desert' || b === 'snow' ? b : b === 'beach' ? 'coast' : null;
        if (!want || out[want]) continue;
        // (well inside the region, not at its fading edge; the desert's badlands where there are some)
        if ((b === 'desert' || b === 'snow') && W.biomeW(x, z)[b] < 0.95) continue;
        if (b === 'desert' && k < 5000 && W.cellDistrict(Math.floor(x / W.L), Math.floor(z / W.L)) !== 'forest') continue;
        if (b === 'beach' && ![0, 1, 2, 3, 4, 5, 6, 7].some((q) => W.seaAt(x + Math.cos(q * 0.785) * 70, z + Math.sin(q * 0.785) * 70))) continue;   // (the sea in view)
        const i = Math.round(x / W.L), j = Math.round(z / W.L), p = W.latPos(i, j);
        if (W.biomeAt(p.x, p.z) !== b) continue;
        if (![W.edgeStyle(i, j, 0), W.edgeStyle(i, j, 1), W.edgeStyle(i - 1, j, 0), W.edgeStyle(i, j - 1, 1)].some(Boolean)) continue;
        out[want] = { x: Math.round(p.x), z: Math.round(p.z) };
      }
      return out;
    });
    check('seed 4242 has a desert, snow and a coast with roads', !!(found.desert && found.snow && found.coast), found);
    // (the car topped up: a gas station's pumps go up when you drive in, and the test teleports into things)
    await ev(() => { const HX = window.HX; window.__keep = setInterval(() => { const p = HX.G.players[0], c = p.car; if (c && c.hp < c.maxHp) c.hp = c.maxHp; if (p.hp < 100 && !p.down) p.hp = 100; }, 150); return 1; });
    const place = (x, z, h) => { const HX = window.HX, p = HX.G.players[0], c = p.car;
      if (!c) { p.pos.set(x, 0, z); return; }
      const ph = HX.VEH.phys(c); c.pos.set(x, 0, z); c.prev.copy(c.pos); if (h !== undefined) { c.h = c.prevH = h; ph.lh = h; } ph.vx = ph.vz = 0; c.speed = 0; ph.lx = x; ph.lz = z; };
    await ev((src) => { window.__place = eval('(' + src + ')'); return 1; }, place.toString());
    const goTo = async (at) => {
      await ev((at) => { const HX = window.HX; for (const o of HX.cars.slice()) if (o.ai && o.ai.pol) HX.removeCar(o); window.__place(at.x, at.z); return 1; }, at);
      await H.sleep(2500);
      await ev((at) => { const HX = window.HX, st = HX.ENDLESS.startAt(at.x, at.z);
        if (st) window.__place(st.x, st.z, st.h);
        if (HX.WANTED) HX.WANTED.frozen = true; return 1; }, at);
      await H.sleep(4500);
    };
    const look = () => ev(() => {
      const HX = window.HX, W = HX.ENDLESS, c = HX.G.players[0].car, near = HX.props.list().filter((p) => p.state === 0 && Math.hypot(p.x - c.pos.x, p.z - c.pos.z) < 260);
      const n = {}; for (const p of near) n[p.kind] = (n[p.kind] || 0) + 1;
      const wet = near.filter((p) => W.wetAt(p.x, p.z)).map((p) => p.kind);
      let seaEdges = 0; for (const e of HX.roads.edges) { for (const t of [0.25, 0.5, 0.75]) if (W.seaAt(e.a.x + (e.b.x - e.a.x) * t, e.a.z + (e.b.z - e.a.z) * t)) { seaEdges++; break; } }
      // (trees by the region where each stands: the view takes in the region's edge too)
      const trees = {}; for (const p of near) if (p.kind === 'tree' || p.kind === 'pine' || p.kind === 'cactus') { const k = W.biomeAt(p.x, p.z) + ':' + p.kind; trees[k] = (trees[k] || 0) + 1; }
      return { here: W.biomeAt(c.pos.x, c.pos.z), n, trees, wet, seaEdges, overlooks: W.E.stats.overlooks || 0 };
    });
    const frames = () => ev(() => new Promise((res) => { const ts = []; let last = performance.now(); const f = () => { const n = performance.now(); ts.push(n - last); last = n; if (ts.length < 120) requestAnimationFrame(f); else { ts.sort((a, b) => a - b); res({ p50: Math.round(ts[60] * 10) / 10, p95: Math.round(ts[114] * 10) / 10 }); } }; requestAnimationFrame(f); }));

    await goTo(found.desert); const d = await look(), fd = await frames(); await H.shot(page, 'world-desert');
    check('the desert: cacti by the roads and in the badlands, no other trees in it', d.here === 'desert' && (d.n.cactus || 0) >= 3 && !d.trees['desert:tree'] && !d.trees['desert:pine'], d.trees);
    await goTo(found.snow); const s = await look(), fs = await frames(); await H.shot(page, 'world-snow');
    check('the snow: only frosted pines grow in it', s.here === 'snow' && (s.trees['snow:pine'] || 0) >= 1 && !s.trees['snow:tree'] && !s.trees['snow:cactus'], s.trees);
    await goTo(found.coast); const c = await look(), fc = await frames(); await H.shot(page, 'world-coast');
    check('the coast: beach parasols, no trees on the beach, a road ending at an overlook', (c.n.parasol || 0) >= 3 && !Object.keys(c.trees).some((k) => /^beach:/.test(k)) && c.overlooks >= 1, { parasol: c.n.parasol, trees: c.trees, overlooks: c.overlooks });
    check('nothing placed in the water anywhere visited', !d.wet.length && !s.wet.length && !c.wet.length, { d: d.wet, s: s.wet, c: c.wet });
    check('no road of the loaded graph runs into the sea', c.seaEdges === 0 && d.seaEdges === 0, c.seaEdges);
    check('frame times in each region (p95 under 40 ms here)', [fd, fs, fc].every((f) => f.p95 < 40), { desert: fd, snow: fs, coast: fc });

    // a cactus and a parasol break like everything else
    const br = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, out = {};
      for (const k of ['parasol', 'cactus']) { const p = HX.props.list().filter((q) => q.kind === k && q.state === 0).sort((a, b) => Math.hypot(a.x - c.pos.x, a.z - c.pos.z) - Math.hypot(b.x - c.pos.x, b.z - c.pos.z))[0];
        if (p) { HX.props.break(p, 1, 0, 25); out[k] = p.state; } }
      return out; });
    check('a beach parasol breaks', br.parasol > 0, br);
    // ---------------------------------------------------------------- C. landmarks and the horizon
    console.log('C. landmarks and the horizon');
    const LA = await ev(() => { const W = window.HX.ENDLESS, all = {}; let bad = [];
      for (let s = 1; s <= 100; s++) { const r = W.inspect(s * 7919 % 1000003, 6000, 192); for (const k in r.landmarks) all[k] = (all[k] || 0) + r.landmarks[k]; bad = bad.concat(r.bad); }
      return { all, bad: bad.slice(0, 5) }; });
    const TY = ['lighthouse', 'diner', 'gas', 'windmills', 'observatory', 'stadium', 'waterTower', 'cabin', 'ufo', 'acorn'];
    check('100 seeds: every landmark type turns up, none in the water, no id twice', TY.every((k) => LA.all[k] > 0) && !LA.bad.length, LA);
    check('...the rare ones are rare (the crash site and the giant acorn fewer than gas stations)', LA.all.ufo < LA.all.gas && LA.all.acorn < LA.all.gas, { ufo: LA.all.ufo, acorn: LA.all.acorn, gas: LA.all.gas });
    // the nearest few landmarks on this world, visited
    const near = await ev(() => { const W = window.HX.ENDLESS, out = [];
      for (let I = -4; I <= 4; I++) for (let J = -4; J <= 4; J++) { const lm = W.landmarkOf(I, J); if (lm) out.push(lm); }
      out.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)); const seen = new Set(), pick = [];
      for (const lm of out) { if (seen.has(lm.type)) continue; seen.add(lm.type); pick.push(lm); if (pick.length >= 3) break; }
      return pick; });
    check('this world has landmarks near the start', near.length >= 3, near.map((l) => [l.type, Math.round(Math.hypot(l.x, l.z))]));
    let shot = 0;
    for (const lm of near) {
      await goTo({ x: lm.x + 70, z: lm.z + 70 });
      const s0 = await ev((lm) => ({ live: window.HX.LANDMARKS.live.has(lm.id), score: window.HX.RUN.score, run: window.HX.LANDMARKS.run.has(lm.id) }), lm);
      await ev((lm) => { window.__place(lm.x + 30, lm.z); return 1; }, lm);     // (the cell's edge: its road)
      await H.sleep(1500);
      const s1 = await ev((lm) => { const HX = window.HX, c = HX.G.players[0].car || HX.G.players[0]; return { d: Math.round(Math.hypot(c.pos.x - lm.x, c.pos.z - lm.z)), run: HX.LANDMARKS.run.has(lm.id), score: HX.RUN.score }; }, lm);
      check(`${lm.type}: built with its chunk, and discovered when you drive up to it (+points)`, s0.live && !s0.run && s1.run && s1.score > s0.score, { s0, s1 });
      if (shot++ === 0) await H.shot(page, 'world-landmark-' + lm.type);
    }
    // windmill blades turn; a dropped chunk takes its landmark with it
    const spin = await ev(() => new Promise((res) => { const A = window.HX.LANDMARKS.LM.anim.filter((a) => a.kind === 'spin'); if (!A.length) return res(null); const r0 = A[0].mesh.rotation.z; setTimeout(() => res(A[0].mesh.rotation.z - r0), 1000); }));
    check('windmill blades turn (when there are windmills in view)', spin === null || Math.abs(spin) > 0.2, spin);
    await goTo({ x: near[0].x + 2600, z: near[0].z });
    const gone = await ev((id) => ({ live: window.HX.LANDMARKS.live.has(id), anim: window.HX.LANDMARKS.LM.anim.filter((a) => a.id === id).length }), near[0].id);
    check('...and when its chunk goes, the landmark goes from the live list (and its moving parts with it)', !gone.live && !gone.anim, gone);
    // the horizon: a ring of mountains round the camera, by region; in the chase view you see it
    const hz = await ev(() => { const m = window.HX.scene.getObjectByName('endless-horizon'); if (!m) return null; const P = m.geometry.attributes.position; let max = 0, any = 0; for (let i = 0; i < P.count; i++) { const y = P.getY(i); if (y > max) max = y; if (y > 5) any++; } return { max: Math.round(max), any, vis: m.visible }; });
    check('the horizon: mountains round the camera (hills at least 8 m), drawn', hz && hz.max > 8 && hz.any > 10 && hz.vis, hz);
    await page.mouse.click(640, 360, { button: 'right' }); await H.sleep(2500); await H.shot(page, 'world-horizon');
    await page.mouse.click(640, 360, { button: 'right' }); await H.sleep(1500);

    // every instanced mesh's colour buffer covers all the instances it can hold (three r128 sized it from the count
    // at the first colour: too short, and WebGL skipped the whole draw - the parasols were invisible, only shadows)
    const short = await ev(() => { const out = []; window.HX.scene.traverse((o) => { if (o.isInstancedMesh && o.instanceColor && o.instanceColor.count < o.instanceMatrix.count) out.push([o.instanceColor.count, o.instanceMatrix.count]); }); return out; });
    check('every prop mesh\'s colour buffer covers its capacity (none drawn as shadows only)', !short.length, short.slice(0, 5));
    check('no page errors', !t.errors.length, t.errors.slice(0, 5));
  } catch (e) { console.log('  FAIL threw', e && e.stack || e); fails++; }
  await t.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
  process.exit(fails ? 1 : 0);
})();
