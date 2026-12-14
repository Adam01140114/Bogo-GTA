// The long destruction session: drive the endless world for N minutes (default 30) with the police on, the
// autopilot heading somewhere new every so often, and things breaking all the time (props knocked over near the
// car, trees felled, drums lit, a stress heap now and then). Every minute: frame times, bodies, solids, records,
// props, the heap. Fails on page errors, bad numbers (NaN), a budget exceeded, or the heap running away.
//   node tools/destruct-soak.js [minutes] [max]  (a line a minute; screenshots tools/.out/soak-*.png)
// "max": the wanted director (js/wanted.js) is put at the top level and kept there (the brief's maximum-level test)
'use strict';
const H = require('./harness');
const MIN = +(process.argv[2] || 30), MAXLV = process.argv[3] === 'max';
(async () => {
  const t = await H.start({ query: '?seed=' + (1000 + Math.floor(Math.random() * 9000)) }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const cdp = await page.target().createCDPSession();
  let fails = 0; const rows = [];
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(4000);
    if (MAXLV) await ev(() => { window.__maxLv = true; if (window.HX.WANTED) window.HX.WANTED.setLevel(10); return 1; });
    await ev(() => {
      const HX = window.HX;
      // the player never dies (the session is about the world, not the run ending); runs restart if it ends anyway
      window.__keep = setInterval(() => { const p = HX.G.players[0]; if (p.hp < 100 && !p.down) p.hp = 100; const c = p.car; if (c && c.hp < c.maxHp * 0.4) c.hp = c.maxHp; }, 250);
      window.__over = []; window.__mx = { parts: 0, chunks: 0, solids: 0 };
      window.__bi = setInterval(() => { const B = HX.props.bodies(), D = HX.DESTR, parts = B.filter((b) => !b.solid && b.kind !== 'chunk').length, chunks = B.filter((b) => b.kind === 'chunk').length, s = HX.props.solids().length;
        const M = window.__mx; M.parts = Math.max(M.parts, parts); M.chunks = Math.max(M.chunks, chunks); M.solids = Math.max(M.solids, s);
        if (parts > D.q('parts') + 2 || chunks > D.q('chunks')) window.__over.push(parts + '/' + chunks);
        for (const b of B) if (!isFinite(b.p.x + b.p.y + b.p.z)) { window.__over.push('nan'); break; } }, 100);
      // mayhem: every few seconds break what's round the car, now and then a stress heap ahead of it
      window.__mayhem = setInterval(() => {
        if (HX.G.phase !== 'play') return; const c = HX.G.players[0].car; if (!c) return;
      if (window.__maxLv && HX.WANTED && HX.WANTED.on && HX.WANTED.level < 10) HX.WANTED.setLevel(10);
        let n = 0; for (const p of HX.props.near(c.pos.x, c.pos.z, 45)) { if (p.state === 0 && Math.random() < 0.35 && n < 10) { const dx = p.x - c.pos.x, dz = p.z - c.pos.z, d = Math.hypot(dx, dz) || 1; HX.props.break(p, dx / d, dz / d, 8 + Math.random() * 16); n++; } }
        if (Math.random() < 0.15) { const fx = -Math.sin(c.h), fz = -Math.cos(c.h); for (let i = 0; i < 14; i++) HX.props.add(['boxes', 'crates', 'cone', 'barrel', 'redBarrel', 'dumpster', 'jersey'][i % 7], c.pos.x + fx * (25 + Math.random() * 15) + (Math.random() - 0.5) * 8, c.pos.z + fz * (25 + Math.random() * 15) + (Math.random() - 0.5) * 8, Math.random() * 6.28); }
        if (Math.random() < 0.1) HX.DESTR.tipKick(c, (Math.random() - 0.5) * 9);
      }, 3000);
    });
    const t0 = Date.now(); let lastRow = t0, k = 0;
    while (Date.now() - t0 < MIN * 60000) {
      // a new destination (or a new run, if this one ended)
      const st = await ev(() => ({ phase: window.HX.G.phase, step: window.HX.G.step, end: !document.getElementById('endScr').hidden }));
      if (st.end || st.phase !== 'play') { await ev(() => { const b = document.querySelector('#endBtns button'); if (b) b.click(); }); await H.sleep(3000); continue; }
      await ev(async () => { const HX = window.HX, c = HX.G.players[0].car; if (!c) return; const a = Math.random() * 6.28, r = 250 + Math.random() * 350; try { await window.__AP.driveTo(c.pos.x + Math.cos(a) * r, c.pos.z + Math.sin(a) * r, { vmax: 32, timeout: 30000 }); } catch (e) { /* (a blocked route: pick another) */ } });
      if (Date.now() - lastRow > 60000) {
        lastRow = Date.now(); k++;
        await cdp.send('HeapProfiler.collectGarbage'); await H.sleep(200);
        const r = await ev(() => { const HX = window.HX, R = HX.DESTR.report(), W = HX.WANTED; return { min: 0, ft: R.ft, fps: R.fps, bodies: R.bodies, solids: R.solids, props: R.props, records: R.records, breaks: R.stats.breaks, booms: R.stats.booms, rolls: R.stats.rolls, nan: R.stats.nan, heap: Math.round(performance.memory.usedJSHeapSize / 1048576), cars: HX.cars.length, cops: HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck).length, level: HX.RUN.level, over: window.__over.length, max: window.__mx,
          enc: W ? W.stats.encStarted : 0, act: W ? W.act : 0, pressure: W ? Math.round(W.pressure * 100) / 100 : 0, budget: W ? Math.round(W.used()) + '/' + Math.round(W.budget()) : '' }; });
        r.min = k; rows.push(r);
        console.log(`${String(k).padStart(2)} min  fps ${r.fps}  ms p50 ${r.ft.p50} p95 ${r.ft.p95} p99 ${r.ft.p99}  bodies ${r.bodies} solids ${r.solids} props ${r.props} records ${r.records}  breaks ${r.breaks} booms ${r.booms} rolls ${r.rolls}  cars ${r.cars} cops ${r.cops} lv ${r.level} enc ${r.enc} act ${r.act} p ${r.pressure} budget ${r.budget}  heap ${r.heap} MB  nan ${r.nan} over ${r.over}`);
        if (k % 10 === 0) await H.shot(page, 'soak-' + k);
      }
    }
    const errs = t.errors.filter((e) => !/favicon/.test(e)), last = rows[rows.length - 1] || {}, first = rows[0] || {};
    const ok = (name, c, info) => { if (!c) fails++; console.log((c ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };
    ok(MIN + ' minutes: no page errors', !errs.length, errs.slice(0, 4));
    ok('no bad numbers, no budget exceeded', (last.nan || 0) === 0 && (last.over || 0) === 0, { nan: last.nan, over: last.over, max: last.max });
    ok('the heap stays bounded (first minute vs last, MB, after a GC)', (last.heap || 0) - (first.heap || 0) < 150, { first: first.heap, last: last.heap });
    ok('things kept breaking the whole time', (last.breaks || 0) > MIN * 20, { breaks: last.breaks, booms: last.booms, rolls: last.rolls });
  } catch (e) { fails++; console.log('  FAIL soak threw', e.stack || e); }
  console.log(fails ? `\n${fails} FAILED` : '\nALL OK');
  await t.close(); process.exit(fails ? 1 : 0);
})();
