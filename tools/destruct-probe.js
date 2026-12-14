// A before/after probe for the destruction work: drive straight into a building, a tree, a hydrant and a parked
// car, and read what the car did; then frame times while driving through town. Prints one JSON line.
//   node tools/destruct-probe.js [label]
'use strict';
const H = require('./harness');
(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const out = { label: process.argv[2] || 'run', hits: {} };
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(3000);
    await ev(() => { const HX = window.HX; HX.setTimeOfDay && HX.setTimeOfDay(14, Infinity); HX.VEH.noSpawn = true;
      window.__keepP = setInterval(() => { const p = HX.G.players[0]; if (p.hp < 100 && !p.down) p.hp = 100; const c = p.car; if (c && c.hp < c.maxHp * 0.5) c.hp = c.maxHp; }, 300);
      window.__noCops = setInterval(() => { for (const c of HX.cars.slice()) if (c.ai && c.ai.pol) HX.removeCar(c); for (const n of HX.npcs.slice()) if (/cop|swat|soldier/.test(n.type)) HX.removeNpc(n); }, 150);
      if (HX.PICKUPS) { HX.PICKUPS.noSpawn = true; HX.PICKUPS.clear(); } });
    // aim the car at (tx, tz) from d metres away at v m/s; watch it for ms; report its speed and the hit
    const shoot = async (name, find, v, d) => {
      const r = await ev((find, v, d) => {
        const HX = window.HX, p = HX.G.players[0], c = p.car, ph = window.HeistVehicles.debug.phys(c);
        const T = eval('(' + find + ')')(HX, c);
        if (!T) return null;
        for (const o of HX.cars.slice()) if (o !== c) HX.removeCar(o);
        const ang = Math.atan2(-(T.x - c.pos.x), -(T.z - c.pos.z));
        const dx = Math.sin(ang), dz = Math.cos(ang);     // backwards from the target
        c.pos.set(T.x + dx * (d + (T.r || 0)), 0, T.z + dz * (d + (T.r || 0))); c.prev.copy(c.pos); c.h = ang; c.prevH = ang;
        const fx = -Math.sin(ang), fz = -Math.cos(ang); ph.vx = fx * v; ph.vz = fz * v; ph.w = 0; c.speed = v; c.steer = 0;
        window.__T = T; window.__hp0 = c.hp; window.__mx = 0;
        return { at: [Math.round(T.x), Math.round(T.z)], what: T.what };
      }, find.toString(), v, d);
      if (!r) { out.hits[name] = 'no target'; return; }
      await page.keyboard.down('KeyW'); await H.sleep(1600); await page.keyboard.up('KeyW');
      const s = await ev(() => { const HX = window.HX, c = HX.G.players[0].car; return { speed: +Math.abs(c.speed).toFixed(1), hpLost: Math.round(window.__hp0 - c.hp), wreck: !!c.wreck }; });
      out.hits[name] = Object.assign(r, s);
    };
    await shoot('building 30 m/s', (HX, c) => { let b = null, bd = 1e9; for (const q of HX.boxes) { if (q.off || q.x1 - q.x0 < 8 || q.z1 - q.z0 < 8 || q.y1 < 5) continue; const x = (q.x0 + q.x1) / 2, z = (q.z0 + q.z1) / 2, d = Math.hypot(x - c.pos.x, z - c.pos.z); if (d < bd) { bd = d; b = { x, z, r: Math.min(q.x1 - q.x0, q.z1 - q.z0) / 2, what: 'box ' + Math.round(q.x1 - q.x0) + 'x' + Math.round(q.z1 - q.z0) }; } } return b; }, 30, 22);
    await shoot('tree 18 m/s', (HX, c) => { let b = null, bd = 1e9; const ps = HX.props && HX.props.list ? HX.props.list().filter((p) => /tree|pine/i.test(p.kind) && !p.gone && p.state === 0) : [];
      for (const p of ps) { const d = Math.hypot(p.x - c.pos.x, p.z - c.pos.z); if (d < bd) { bd = d; b = { x: p.x, z: p.z, r: 0.4, what: 'prop ' + p.kind }; } }
      if (b) return b;
      for (const q of HX.boxes) { if (q.off || Math.abs(q.x1 - q.x0 - 0.6) > 0.15 || Math.abs(q.z1 - q.z0 - 0.6) > 0.15) continue; const x = (q.x0 + q.x1) / 2, z = (q.z0 + q.z1) / 2, d = Math.hypot(x - c.pos.x, z - c.pos.z); if (d < bd) { bd = d; b = { x, z, r: 0.3, what: 'static tree box' }; } } return b; }, 18, 18);
    await shoot('hydrant 12 m/s', (HX, c) => { let b = null, bd = 1e9; for (const p of HX.props.list()) { if (p.gone || p.state || p.kind !== 'hydrant') continue; const d = Math.hypot(p.x - c.pos.x, p.z - c.pos.z); if (d < bd) { bd = d; b = { x: p.x, z: p.z, r: 0.3, what: 'hydrant' }; } } return b; }, 12, 16);
    // frame times: drive the start street for 8 s
    const ft = await ev(async () => {
      const HX = window.HX, c = HX.G.players[0].car, s = HX.ENDLESS.startAt(0, 0), ph = window.HeistVehicles.debug.phys(c);
      c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; ph.vx = 0; ph.vz = 0; c.speed = 0;
      HX.VEH.noSpawn = false;
      await new Promise((r) => setTimeout(r, 1500));
      const d = []; let last = performance.now();
      await new Promise((res) => { const f = (now) => { d.push(now - last); last = now; if (d.length < 480) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      d.sort((a, b) => a - b); const q = (k) => +d[Math.min(d.length - 1, Math.floor(d.length * k))].toFixed(1);
      return { frames: d.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +d[d.length - 1].toFixed(1), cars: HX.cars.length, props: HX.props.list().filter((p) => !p.gone).length };
    });
    out.frameMs = ft;
    out.errors = t.errors.filter((e) => !/favicon/.test(e)).slice(0, 5);
  } catch (e) { out.err = String(e && e.stack || e); }
  console.log(JSON.stringify(out));
  await t.close();
})();
