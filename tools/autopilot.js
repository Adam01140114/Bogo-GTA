// Test-only autopilot, injected into the page by tools/harness.js (page.evaluateOnNewDocument).
// A fake standard gamepad (navigator.getGamepads) that the game reads like a real one, and helpers that drive it:
//   __AP.driveTo(x, z, {vmax, arrive, timeout})  follow the road graph to (x, z) in the player's car; resolves with a log
//   __AP.walkTo(x, z, {timeout, stop, sprint})     walk the player there (straight line; pass waypoints for indoors)
//   __AP.act(ms)                                   press (and hold for ms) the act button (Y)
// Everything it does goes through the game's normal input path (readPad), so it tests what a player can do.
(() => {
  const btn = () => ({ pressed: false, touched: false, value: 0 });
  const pad = { id: 'Test pad (standard)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn), vibrationActuator: null };
  navigator.getGamepads = () => [pad, null, null, null];
  const set = (k, v) => { pad.buttons[k].value = v; pad.buttons[k].pressed = v > 0.5; pad.buttons[k].touched = v > 0; };
  const clear = () => { pad.axes.fill(0); for (let k = 0; k < pad.buttons.length; k++) set(k, 0); };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const me = () => window.HX.G.players[0];

  // a point L metres along the polyline pts (from its start), plus the bend coming up and its distance
  function along(pts, L) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], seg = Math.hypot(b.x - a.x, b.z - a.z);
      if (L <= seg || i === pts.length - 2) { const t = seg ? Math.min(1, L / seg) : 1; return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: (b.x - a.x) / (seg || 1), dz: (b.z - a.z) / (seg || 1) }; }
      L -= seg;
    }
    const e = pts[pts.length - 1]; return { x: e.x, z: e.z, dx: 0, dz: -1 };
  }
  function nextBend(pts) {
    let d = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      d += Math.hypot(b.x - a.x, b.z - a.z);
      const t1 = Math.atan2(b.x - a.x, b.z - a.z), t2 = Math.atan2(c.x - b.x, c.z - b.z), ang = Math.abs(wrap(t2 - t1));
      if (ang > 0.35) return { d, ang };
    }
    return { d: 1e9, ang: 0 };
  }

  async function driveTo(tx, tz, o = {}) {
    const HX = window.HX, vmax = o.vmax || 20, arrive = o.arrive || 7, timeout = o.timeout || 120000, lane = o.lane === undefined ? 3.2 : o.lane;
    const log = { stalls: [], crashes: 0, maxSpeed: 0, t: 0, ok: false };
    const t0 = performance.now(); let route = null, rT = 0, stallT = 0, backT = 0, backSteer = 0, lastHp = null;
    clear();
    for (;;) {
      await sleep(16);
      const p = me(), c = p.car;
      if (!c) { log.err = 'not in a car'; break; }
      const now = performance.now(); log.t = (now - t0) / 1000;
      if (now - t0 > timeout) { log.err = 'timeout'; break; }
      if (lastHp !== null && c.hp < lastHp - 2) log.crashes++;
      lastHp = c.hp;
      const dist = Math.hypot(tx - c.pos.x, tz - c.pos.z);
      log.maxSpeed = Math.max(log.maxSpeed, Math.abs(c.speed));
      if (dist < arrive && o.through) { log.ok = true; break; }
      if (dist < arrive) { set(7, 0); set(6, 1); pad.axes[0] = 0; if (Math.abs(c.speed) < 1) { log.ok = true; break; } continue; }
      if (!route || now - rT > 2000) {
        rT = now;
        const nodes = dist > 30 ? HX.roads.route(c.pos.x, c.pos.z, tx, tz) : [];
        route = [{ x: c.pos.x, z: c.pos.z }, ...nodes.map((n) => ({ x: n.x, z: n.z })), { x: tx, z: tz }];
      }
      route[0] = { x: c.pos.x, z: c.pos.z };
      while (route.length > 2 && Math.hypot(route[1].x - c.pos.x, route[1].z - c.pos.z) < 6) route.splice(1, 1);
      const spd = Math.abs(c.speed);
      const look = along(route, 7 + spd * 0.55);
      const off = dist > 25 ? lane : 0;                 // keep right (right of travel = (-dz, dx))
      let ax = look.x - look.dz * off, az = look.z + look.dx * off;
      // something in the way (a car, a cop or anyone on foot): swerve to the side it isn't on, and slow down
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h), rx = Math.cos(c.h), rz = -Math.sin(c.h);
      let block = null;
      const ahead = (px, pz, w) => { const dx = px - c.pos.x, dz = pz - c.pos.z, along = dx * fx + dz * fz, side = dx * rx + dz * rz; if (along > 1.5 && along < 5 + spd * 1.3 && Math.abs(side) < w && (!block || along < block.along)) block = { along, side }; };
      for (const o of HX.cars) if (o !== c && !o.remote) ahead(o.pos.x, o.pos.z, 2.6);
      for (const n of HX.npcs) if (!n.dead) ahead(n.pos.x, n.pos.z, 1.8);
      if (block) { const sw = block.side > 0 ? -1 : 1; ax += rx * sw * 4; az += rz * sw * 4; log.swerves = (log.swerves || 0) + 1; }
      const hd = Math.atan2(-(ax - c.pos.x), -(az - c.pos.z));
      const e = wrap(hd - c.h);
      const bend = nextBend(route);
      let want = vmax;
      if (bend.d < 40) want = Math.min(want, 6 + (bend.d / 40) * (vmax - 6) * (bend.ang < 1 ? 1 : 0.6));
      if (!o.through) want = Math.min(want, 4 + dist * 0.5);
      if (Math.abs(e) > 0.6) want = Math.min(want, 6);
      if (block) want = Math.min(want, 4 + block.along * 0.6);
      // stuck: throttle on, not moving -> back up with the wheel the other way
      if (backT > 0) { backT -= 16; pad.axes[0] = backSteer; set(7, 0); set(6, 1); continue; }
      if (spd < 0.6 && log.t > 1.5) stallT += 16; else stallT = 0;
      if (stallT > 1200) {
        stallT = 0; backT = 1400 + 300 * (log.stalls.length % 3); backSteer = (e > 0 ? 1 : -1) * (log.stalls.length % 2 ? -1 : 1);   // the other way each time
        const near = (HX.boxesNear ? HX.boxesNear(c.pos.x, c.pos.z, 6) : []).filter((b) => !b.camOnly && Math.max(b.x0 - c.pos.x, c.pos.x - b.x1, b.z0 - c.pos.z, c.pos.z - b.z1) < 3.5)
          .map((b) => [b.x0, b.x1, b.z0, b.z1, b.y1].map((v) => Math.round(v * 10) / 10));
        const cars = HX.cars.filter((o2) => o2 !== c && o2.pos.distanceTo(c.pos) < 6).map((o2) => o2.kind + '@' + Math.round(o2.pos.x) + ',' + Math.round(o2.pos.z));
        log.stalls.push({ at: [Math.round(c.pos.x * 10) / 10, Math.round(c.pos.z * 10) / 10], h: Math.round(c.h * 100) / 100, boxes: near, cars });
        if (log.stalls.length > 6) { log.err = 'stuck'; break; }
        continue;
      }
      pad.axes[0] = clamp(-2.4 * e, -1, 1);
      if (Math.abs(pad.axes[0]) < 0.17 && Math.abs(e) > 0.03) pad.axes[0] = Math.sign(pad.axes[0] || -e) * 0.17;
      const diff = want - c.speed;
      set(7, diff > 0 ? clamp(diff / 4, 0.2, 1) : 0);
      set(6, diff < -1.5 ? clamp(-diff / 6, 0.2, 1) : 0);
    }
    if (!o.through) clear();
    const c = me().car;
    log.end = c ? [Math.round(c.pos.x * 10) / 10, Math.round(c.pos.z * 10) / 10] : null;
    return log;
  }

  async function walkTo(tx, tz, o = {}) {
    const stop = o.stop || 0.8, timeout = o.timeout || 30000, t0 = performance.now();
    clear();
    let best = 1e9, bestT = t0;
    for (;;) {
      await sleep(16);
      const p = me();
      if (p.car) return { ok: false, err: 'in a car' };
      const dx = tx - p.pos.x, dz = tz - p.pos.z, d = Math.hypot(dx, dz);
      if (d < stop) { clear(); return { ok: true, at: [p.pos.x, p.pos.z] }; }
      if (d < best - 0.2) { best = d; bestT = performance.now(); }
      if (performance.now() - bestT > 4000 || performance.now() - t0 > timeout) { clear(); return { ok: false, err: 'blocked', at: [Math.round(p.pos.x * 10) / 10, Math.round(p.pos.z * 10) / 10], d: Math.round(d * 10) / 10 }; }
      const wx = dx / d, wz = dz / d, sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
      const mx = cy * wx - sy * wz, my = -sy * wx - cy * wz;
      pad.axes[0] = mx; pad.axes[1] = -my;
      set(10, o.sprint !== false && d > 5 ? 1 : 0);
    }
  }
  async function walkPath(pts, o = {}) { for (const [x, z] of pts) { const r = await walkTo(x, z, o); if (!r.ok) return r; } return { ok: true }; }

  // lose the cops like a player would: keep heading for a road point beyond the search circle, away from its
  // centre (and from the nearest police car), re-planning every leg; stops when the stars are gone or after ms
  async function escape(ms = 360000) {
    const HX = window.HX, t0 = performance.now(), legs = [];
    while (performance.now() - t0 < ms && HX.G.stars > 0 && HX.G.phase === 'play') {
      const c = me().car; if (!c) return { ok: false, err: 'not in a car', legs };
      const st = window.HeistPolice && window.HeistPolice.state, C = st && st.circle;
      let dx = 0, dz = 0;
      if (C) { dx = c.pos.x - C.x; dz = c.pos.z - C.z; }
      let pol = null, pd = 1e9;
      for (const o of HX.cars) if (o.kind === 'police' && !o.wreck) { const d = o.pos.distanceTo(c.pos); if (d < pd) { pd = d; pol = o; } }
      if (pol && pd < 120) { dx += (c.pos.x - pol.pos.x) * 0.6; dz += (c.pos.z - pol.pos.z) * 0.6; }
      if (Math.hypot(dx, dz) < 1) { dx = -Math.sin(c.h); dz = -Math.cos(c.h); }
      const lastStuck = legs.length && legs[legs.length - 1].err === 'stuck';
      if (lastStuck) { dx = Math.sin(c.h); dz = Math.cos(c.h); }     // boxed in: back out the way we came
      const l = Math.hypot(dx, dz); dx /= l; dz /= l;
      const R = C ? C.r : 200;
      let best = null, bs = -1e9;
      for (const n of HX.roads.nodes) {
        const ox = n.x - c.pos.x, oz = n.z - c.pos.z, d = Math.hypot(ox, oz);
        if (d < (lastStuck ? 30 : 140) || d > 420) continue;
        const along = (ox * dx + oz * dz) / d;
        if (along < 0.2) continue;
        const out = C ? Math.hypot(n.x - C.x, n.z - C.z) - R : 0;
        const sc = along * 100 + Math.min(out, 150) * 0.6 + Math.random() * 25;
        if (sc > bs) { bs = sc; best = n; }
      }
      if (!best) best = HX.roads.nodes[Math.floor(Math.random() * HX.roads.nodes.length)];
      const r = await driveTo(best.x, best.z, { vmax: 42, arrive: 18, timeout: 45000, through: true });
      legs.push({ to: [Math.round(best.x), Math.round(best.z)], ok: r.ok, err: r.err, t: Math.round(r.t), stalls: r.stalls.length, crashes: r.crashes, stars: HX.G.stars, seen: st && st.seenBy });
      if (r.err === 'not in a car' || HX.G.phase !== 'play') break;
    }
    clear();
    return { ok: HX.G.stars === 0, t: Math.round((performance.now() - t0) / 1000), legs };
  }

  async function act(ms = 250) { set(3, 1); await sleep(ms); set(3, 0); await sleep(120); }

  window.__AP = { pad, set, clear, driveTo, walkTo, walkPath, act, escape };
})();
