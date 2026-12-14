// the views, the ramps, shooting the helicopter. node cam.js <repo>
const H = require('./harness');
(async () => {
  const t = await H.start({ query: '?seed=4242', view: 'top' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const out = {};
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(3500);
    await ev(() => { const HX = window.HX; HX.setTimeOfDay && HX.setTimeOfDay(14, Infinity); window.__keep = setInterval(() => { const p = HX.G.players[0]; p.hp = 100; if (p.car) p.car.hp = p.car.maxHp; for (const c of HX.cars.slice()) if (c.ai && c.ai.pol && !c.__keep) HX.removeCar(c); }, 150); return 1; });
    out.start = await ev(() => { const p = window.HX.G.players[0]; return { view: p.view, viewW: p.viewW, camY: Math.round(p.cam.position.y), fov: Math.round(p.cam.fov) }; });
    await H.shot(page, 'cam-top');
    // a ramp: the nearest, the car parked 25 m before it
    out.ramp = await ev(() => { const HX = window.HX, P = HX.PICKUPS, c = HX.G.players[0].car, ph = HX.VEH.phys(c); const R = P.ramps || [];
      let best = null, bd = 1e9; for (const r of R) { const d = Math.hypot(r.x - c.pos.x, r.z - c.pos.z); if (d < bd) { bd = d; best = r; } }
      if (!best) return { n: R.length };
      const ux = best.ux || Math.sin(best.h || 0), uz = best.uz || Math.cos(best.h || 0);
      c.pos.set(best.x - ux * 22, 0, best.z - uz * 22); c.prev.copy(c.pos); c.h = Math.atan2(-ux, -uz); c.prevH = c.h; ph.vx = ph.vz = 0; c.speed = 0; ph.lx = c.pos.x; ph.lz = c.pos.z; ph.lh = c.h;
      return { n: R.length, at: [Math.round(best.x), Math.round(best.z)] }; });
    await H.sleep(1500); await H.shot(page, 'cam-ramp-top');
    // right-click: the chase view, gliding
    await page.mouse.click(640, 360, { button: 'right' }); await H.sleep(350);
    out.mid = await ev(() => { const p = window.HX.G.players[0]; return { view: p.view, viewW: +p.viewW.toFixed(2), camY: Math.round(p.cam.position.y) }; });
    await H.shot(page, 'cam-blend');
    await H.sleep(900);
    out.chase = await ev(() => { const p = window.HX.G.players[0]; return { view: p.view, viewW: p.viewW, camY: +p.cam.position.y.toFixed(1), fov: Math.round(p.cam.fov) }; });
    await H.shot(page, 'cam-ramp-chase');
    // back to the top, then the helicopter: put the crosshair on its cockpit and fire
    await page.mouse.click(640, 360, { button: 'right' }); await H.sleep(1200);
    await ev(() => { window.HX.RUN.debugAdd(800); return 1; }); await H.sleep(1500); await ev(() => { window.HeistPolice.debug.heli(); return 1; });
    let heli = null;
    for (let k = 0; k < 40 && !heli; k++) { await H.sleep(500); heli = await ev(() => { const h = window.HX.POL.state.heli; return h && h.vis && h.state === 'fly' && h.pos.y > 30 ? { y: Math.round(h.pos.y) } : null; }); }
    out.heli = heli;
    const aim = async () => ev(() => { const HX = window.HX, p = HX.G.players[0], h = HX.POL.state.heli; if (!h) return null;
      const v = new HX.V3(h.pos.x - Math.sin(h.yaw) * 1.28, h.pos.y + 0.28, h.pos.z - Math.cos(h.yaw) * 1.28).project(p.cam);
      p.cur.x = Math.max(-0.96, Math.min(0.96, v.x)); p.cur.y = Math.max(-0.94, Math.min(0.94, v.y)); return { x: +v.x.toFixed(2), y: +v.y.toFixed(2), state: h.state }; });
    let shot = null;
    for (let k = 0; k < 80; k++) { const on = await ev(() => { const HX = window.HX, p = HX.G.players[0], h = HX.POL.state.heli; if (!h) return false; const v = new HX.V3(h.pos.x, h.pos.y, h.pos.z).project(p.cam); return Math.abs(v.x) < 0.85 && Math.abs(v.y) < 0.85; }); if (!on) { await H.sleep(400); continue; } const a = await aim(); if (!a) break; await page.mouse.down(); await H.sleep(60); await aim(); await H.sleep(60); await page.mouse.up(); shot = await ev(() => { const h = window.HX.POL.state.heli; return h ? { state: h.state, pilot: !!h.pilot, hp: Math.round(h.hp) } : { gone: true }; }); if (shot.state === 'down' || shot.gone) break; }
    out.shot = shot;
    await H.shot(page, 'cam-heli-hit'); await H.sleep(1500); await H.shot(page, 'cam-heli-dive');
    let crashed = null; for (let k = 0; k < 30 && !crashed && shot; k++) { await H.sleep(400); crashed = await ev(() => !window.HX.POL.state.heli ? { pilotStat: window.HX.POL.state.stats.pilot || 0, booms: window.HX.CHAOS ? window.HX.CHAOS.stats.booms : -1, score: window.HX.RUN.score } : null); if (crashed) { await H.sleep(250); await H.shot(page, 'cam-heli-crash'); } }
    out.crash = crashed;
    out.errors = t.errors.filter((e) => !/favicon/.test(e)).slice(0, 4);
  } catch (e) { out.err = String(e.stack || e); }
  console.log(JSON.stringify(out, null, 0));
  const ok = (n, c) => { console.log((c ? '  ok   ' : '  FAIL ') + n); if (!c) process.exitCode = 1; };
  ok('a run starts in the top view, high up', out.start && out.start.view === 'top' && out.start.camY > 100);
  ok('right-click glides to the chase view (half way, then behind the car)', out.mid && out.mid.viewW > 0.2 && out.mid.viewW < 0.8 && out.chase && out.chase.viewW === 0 && out.chase.camY < 6);
  ok('the helicopter\'s pilot shot from the top view brings it down, and it crashes', out.shot && out.shot.pilot && out.crash && out.crash.pilotStat === 1);
  ok('no page errors', out.errors && !out.errors.length);
  console.log(process.exitCode ? '\nFAILED' : '\nALL OK');
  await t.close();
})();
// (checks on what cam.js printed: run with node tools/camera.test.js; the JSON line is the result. The camera:
//  starts in the top view, right-click glides to the chase view; the helicopter's pilot shot, its crash; no errors)
