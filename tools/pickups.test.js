// Pickups and ramps in the escape run (js/pickups.js, with js/chaos.js hops() and js/vehicles.js in the air):
//   1. ramps: kickers down the middle of town streets, avenues and highways round you, none over water
//   2. a jump: up the ramp and off at speed, a long flight with the nose following it, a landing that doesn't hurt,
//      points for big air, slow motion while it rises; over a police car without touching it ("Flew over the
//      cops"); at a crawl the car just rolls over the ramp
//   3. in the air: no sinking over water (it sinks where it comes down)
//   4. power-ups on the roads round you, mostly ahead; more repairs when the car is hurt; far ones go away
//   5. each one: repair (health back), nitro (a shove, past the car's top speed, flames, a wider view), shield (no
//      damage from crashes, guns or explosions; a ram hurts the other car), cash; a trail of bundles and its bonus;
//      on foot: repair heals you, nitro waits for a car; the timers on the HUD
//   6. a new run clears it all
//   7. online: the same ramps on both pages, the same pickups; the other player's nitro and jump
//   node tools/pickups.test.js            (screenshots in tools/.out/pickups-*.png)
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start({ query: '?seed=4242' }); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const until = async (fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev(fn, ...a); if (v) return v; await H.sleep(200); } return null; };
  // the car at d m before ramp r (index into the ramps round you, or a key), pointing at it, at speed v
  const atRamp = (k, d, v) => ev((k, d, v) => {
    const HX = window.HX, P = HX.PICKUPS, c = HX.G.players[0].car, r = typeof k === 'string' ? P.ramps.find((q) => q.key === k) : P.ramps[k];
    c.hopY = 0; c.hopV = 0; c.rampK = null; c.pos.set(r.x - r.ux * d, 0, r.z - r.uz * d); c.prev.copy(c.pos); c.h = Math.atan2(-r.ux, -r.uz); c.prevH = c.h;
    const ph = window.HeistVehicles.debug.phys(c); ph.vx = r.ux * v; ph.vz = r.uz * v; ph.w = 0; c.speed = v; ph.sp = v;
    return { key: r.key, x: r.x, z: r.z, ux: r.ux, uz: r.uz, style: r.e.style };
  }, k, d, v);
  // record a flight: height, the nose, distance from the ramp, the slow motion
  const watch = (r) => ev((r) => { const HX = window.HX, c = HX.G.players[0].car; window.__fl = { maxY: 0, maxP: 0, minP: 0, minTs: 1, air: 0, x0: r.x, z0: r.z, landD: 0, landed: false, hp0: c.hp };
    clearInterval(window.__fi); window.__fi = setInterval(() => { const f = window.__fl, g = c.v.group;
      f.maxY = Math.max(f.maxY, c.hopY || 0); if (c.hopY > 0.5) { f.maxP = Math.max(f.maxP, g.rotation.x); f.minP = Math.min(f.minP, g.rotation.x); f.air = 1; }
      f.minTs = Math.min(f.minTs, HX.timeScale === undefined ? 1 : HX.timeScale);
      if (f.air && !f.landed && !(c.hopY > 0)) { f.landed = true; f.landD = Math.hypot(c.pos.x - f.x0, c.pos.z - f.z0); } }, 16); }, r);
  try {
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo'); await H.sleep(3000);
    await ev(() => { const HX = window.HX; HX.setTimeOfDay && HX.setTimeOfDay(14, Infinity); window.__keepP = setInterval(() => { const p = HX.G.players[0]; if (p.hp < 100 && !p.down) p.hp = 100; }, 300); });

    // ---------------------------------------------------------------- 1. ramps
    await until(() => window.HX.PICKUPS.ramps.length >= 4, 10000);
    const rp = await ev(() => { const HX = window.HX, P = HX.PICKUPS;
      return P.ramps.map((r) => { const e = r.e, ax = e.a.x, az = e.a.z, dx = e.b.x - ax, dz = e.b.z - az, L2 = dx * dx + dz * dz, tt = ((r.x - ax) * dx + (r.z - az) * dz) / L2;
        return { style: e.style, off: Math.hypot(ax + dx * tt - r.x, az + dz * tt - r.z), t: tt, wet: [0, 20, -20].some((k) => HX.waterAt(r.x + r.ux * k, r.z + r.uz * k)), lane: e.lane, len: e.len }; }); });
    check('ramps on the roads round you', rp.length >= 4, rp.length);
    check('...only on town streets, avenues and highways (long straight ones)', rp.every((r) => ['st', 'av', 'hw'].includes(r.style) && r.len >= 40), [...new Set(rp.map((r) => r.style))]);
    check('...down the middle of the road, between the lanes (traffic passes either side), not at a crossing', rp.every((r) => r.off < 0.05 && r.t > 0.3 && r.t < 0.7 && r.lane - 1.3 > 1.4), rp.slice(0, 3));
    check('...none over water', rp.every((r) => !r.wet));

    // ---------------------------------------------------------------- 2. a jump
    // (staged: no traffic, and the police units sent home as they come, so nothing else dents the car)
    await ev(() => { const HX = window.HX; HX.VEH.noSpawn = true; for (const c of HX.cars.slice()) if (!HX.G.players.some((p) => p.car === c)) HX.removeCar(c); HX.PICKUPS.clear();
      window.__noCops = setInterval(() => { for (const c of HX.cars.slice()) if (c.ai && c.ai.pol) HX.removeCar(c); for (const n of HX.npcs.slice()) if (n.type !== 'civ' && /cop|swat|soldier/.test(n.type)) HX.removeNpc(n); }, 150); });
    const r0 = await atRamp(0, 30, 31);
    await watch(r0);
    const sc0 = await ev(() => window.HX.RUN.score);
    await page.keyboard.down('KeyW');
    const fl = await until(() => window.__fl.landed && window.__fl, 9000);
    await page.keyboard.up('KeyW');
    const sc1 = await ev(() => window.HX.RUN.score);
    const st1 = await ev(() => Object.assign({}, window.HX.PICKUPS.stats, { hp: window.HX.G.players[0].car.hp, ts: window.HX.timeScale }));
    check('a jump: up the ramp at 31 m/s and off it, flying high', fl && fl.maxY > 3.5, fl && fl.maxY.toFixed(2));
    check('...a long way (30-70 m past the ramp) before it comes down', fl && fl.landD > 30 && fl.landD < 70, fl && Math.round(fl.landD));
    check('...the nose up off the lip and down for the landing', fl && fl.maxP > 0.12 && fl.minP < -0.12, fl && [fl.maxP.toFixed(2), fl.minP.toFixed(2)]);
    check('...the landing doesn\'t hurt the car', st1.hp === fl.hp0, [fl.hp0, st1.hp]);
    check('...points for big air', st1.jumps >= 1 && st1.bestAir > 0.9 && sc1 - sc0 >= 60, { jumps: st1.jumps, air: st1.bestAir, pts: sc1 - sc0 });
    check('...slow motion while it rises, normal again after', fl && fl.minTs < 0.6 && st1.ts === 1, { min: fl && fl.minTs, now: st1.ts });
    await H.sleep(500);
    // over a police car parked in line past the ramp
    const cop = await ev((r) => { const HX = window.HX, c = HX.makeCar('police', r.x + r.ux * 22, r.z + r.uz * 22, Math.atan2(r.uz, -r.ux)); c.siren = true; window.__cop = c; return { hp: c.hp }; }, r0);
    await atRamp(r0.key, 30, 31); await watch(r0);
    await H.sleep(200);
    const over0 = await ev(() => window.HX.PICKUPS.stats.over);
    await page.keyboard.down('KeyW');
    const fl2 = await until(() => window.__fl.landed && window.__fl, 9000);
    await page.keyboard.up('KeyW');
    const ov = await ev(() => ({ over: window.HX.PICKUPS.stats.over, copHp: window.__cop.hp, hp: window.HX.G.players[0].car.hp, crashed: window.__cop.ph ? window.__cop.ph.crashT : 0 }));
    check('over a police car in the way: no crash, both untouched', fl2 && ov.copHp === cop.hp && ov.hp === fl2.hp0, { cop: [cop.hp, ov.copHp], car: [fl2 && fl2.hp0, ov.hp] });
    check('..."Flew over the cops"', ov.over > over0, ov.over);
    await ev(() => window.HX.removeCar(window.__cop));
    // at a crawl: over the top and down, no take-off
    const l0 = await ev(() => window.HX.PICKUPS.stats.launches);
    await atRamp(r0.key, 7.5, 6); await watch(r0);
    await ev(() => { window.__crawl = 0; clearInterval(window.__ci); window.__ci = setInterval(() => { window.__crawl = Math.max(window.__crawl, window.HX.G.players[0].car.pos.y); }, 16); });
    await H.sleep(3400);
    const cr = await ev(() => { clearInterval(window.__ci); const c = window.HX.G.players[0].car; return { y: window.__crawl, launches: window.HX.PICKUPS.stats.launches, now: c.pos.y, sp: c.speed }; });
    check('at a crawl the car rolls over the ramp (up to its top) without taking off', cr.y > 0.9 && cr.y < 1.4 && cr.launches === l0 && cr.now === 0, cr);

    // ---------------------------------------------------------------- 3. in the air over water
    const cands = await ev(() => { const HX = window.HX, o = HX.G.players[0].car.pos, out = [];
      for (let r = 100; r < 2500 && out.length < 12; r += 25) for (let a = 0; a < 6.28 && out.length < 12; a += 0.1) { const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
        if ([[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]].every(([dx, dz]) => HX.ENDLESS.wetAt(x + dx, z + dz))) out.push({ x, z }); }
      return out; });
    let wetDone = false;
    for (const w of cands) {
      // (in the air from the start: it mustn't touch the water before the check)
      const ok = await ev((w) => { const HX = window.HX, c = HX.G.players[0].car, ph = window.HeistVehicles.debug.phys(c); c.pos.set(w.x, 4, w.z); c.prev.copy(c.pos); ph.vx = ph.vz = 0; ph.sink = 0; c.speed = 0;
        c.hopY = 4; c.hopV = 6; c.hopRamp = true; c.hopG = 17; c.hopAir = 0; HX.ENDLESS.stream(); return HX.waterAt(w.x, w.z); }, w);
      if (!ok) continue;
      await H.sleep(450);
      const a1 = await ev(() => { const c = window.HX.G.players[0].car; return { y: c.hopY, sink: c.ph.sink, wet: window.HX.waterAt(c.pos.x, c.pos.z) }; });
      const a2 = await until(() => { const c = window.HX.G.players[0].car; return c.ph.sink > 0.3 ? { sink: c.ph.sink, y: c.pos.y } : 0; }, 5000);
      check('in the air over water the car doesn\'t sink...', a1.y > 1 && a1.sink === 0 && a1.wet, a1);
      check('...it goes in where it comes down', !!a2, a2);
      wetDone = true; break;
    }
    if (!wetDone) check('in the air over water (no open water found near the start)', false, cands.length);
    // a fresh car back on a road
    await ev(() => { const HX = window.HX, p = HX.G.players[0], s = HX.ENDLESS.startAt(0, 0), old = p.car; HX.unseatPlayer(p); const c = HX.makeCar('getaway', s.x, s.z, s.h); HX.seatPlayer(p, c, 0); if (old) HX.removeCar(old); HX.G.car = c; });
    await H.sleep(800);

    // ---------------------------------------------------------------- 4. power-ups round you
    await ev(() => { const HX = window.HX; HX.PICKUPS.clear(); HX.RUN.start(); HX.G.step = 'run'; });
    await H.sleep(4000);
    const pk = await ev(() => { const HX = window.HX, P = HX.PICKUPS, c = HX.G.players[0].car, fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      const pw = P.list.filter((i) => i.kind !== 'bill');
      return { n: pw.length, kinds: pw.map((i) => i.kind), bills: P.list.filter((i) => i.kind === 'bill').length, d: pw.map((i) => Math.round(Math.hypot(i.x - c.pos.x, i.z - c.pos.z))),
        onRoad: P.list.every((i) => !!HX.ENDLESS.roadAt(i.x, i.z, 0.5)) }; });
    check('power-ups on the roads round you (4+), 70-300 m off', pk.n >= 4 && pk.d.every((d) => d >= 60 && d <= 320), pk);
    check('...trails of cash bundles too, everything on a road', pk.bills >= 6 && pk.onRoad, { bills: pk.bills, onRoad: pk.onRoad });
    const mix = await ev(() => { const HX = window.HX, P = HX.PICKUPS, c = HX.G.players[0].car, saved = P.list.splice(0), n = { full: 0, hurt: 0 };
      c.hp = c.maxHp; for (let i = 0; i < 600; i++) if (P.debug.chooseKind() === 'repair') n.full++;
      c.hp = c.maxHp * 0.2; for (let i = 0; i < 600; i++) if (P.debug.chooseKind() === 'repair') n.hurt++;
      c.hp = c.maxHp; P.list.push(...saved); return n; });
    check('more repairs when the car is hurt (out of 600: full health vs 20%)', mix.hurt > mix.full * 2.5 && mix.hurt > 300, mix);
    // drive off 700 m: the old ones go
    const ids0 = await ev(() => window.HX.PICKUPS.list.map((i) => i.id));
    await ev(() => { const HX = window.HX, c = HX.G.players[0].car, s = HX.ENDLESS.startAt(c.pos.x + 700, c.pos.z + 300); c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; });
    const gone = await until((ids) => { const now = new Set(window.HX.PICKUPS.list.map((i) => i.id)); return ids.every((i) => !now.has(i)) && window.HX.PICKUPS.list.length > 0; }, 12000, ids0);
    check('...far behind, they go (and new ones come)', !!gone);

    // ---------------------------------------------------------------- 5. each one
    await ev(() => { const HX = window.HX; HX.PICKUPS.clear(); });
    const give = (kind) => ev((kind) => { const HX = window.HX, P = HX.PICKUPS, c = HX.G.players[0].car; P.place(kind, c.pos.x, c.pos.z); }, kind);
    // repair
    await ev(() => { const c = window.HX.G.players[0].car; c.hp = 200; });
    await give('repair'); await H.sleep(400);
    const rep = await ev(() => { const HX = window.HX, c = HX.G.players[0].car; return { hp: c.hp, max: c.maxHp, taken: HX.PICKUPS.stats.taken.repair }; });
    check('repair: drive through it, half the car\'s health back (200 of 600 -> 530)', rep.hp >= 520 && rep.taken >= 1, rep);
    // nitro: the shove, past the top speed, the flames, the wider view
    const s0 = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, s = HX.ENDLESS.startAt(c.pos.x, c.pos.z), ph = window.HeistVehicles.debug.phys(c);
      c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; ph.vx = -Math.sin(s.h) * 20; ph.vz = -Math.cos(s.h) * 20; c.speed = 20; ph.sp = 20; return c.speed; });
    await ev(() => { const HX = window.HX, c = HX.G.players[0].car; window.__sp = []; clearInterval(window.__si); window.__si = setInterval(() => window.__sp.push(c.speed), 16); HX.PICKUPS.place('nitro', c.pos.x, c.pos.z); });
    await H.sleep(350);
    const ni = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, f = window.HeistPickups.state.fx.get(c), p = HX.G.players[0];
      return { t: c.nitroT, max: Math.max(...window.__sp), flames: !!(f && f.flames[0][0].visible), fov: p.cam.fov, chip: (p.hud.el.querySelector('.pkChips') || {}).textContent || '' }; });
    check('nitro: six seconds of it, a shove forward (+7 m/s)', ni.t > 5 && ni.max > s0 + 5, { t: ni.t, from: s0, to: ni.max });
    check('...blue flames out of the back, a wider view, NITRO on the HUD', ni.flames && ni.fov > 72 && /NITRO/.test(ni.chip), { fov: ni.fov, chip: ni.chip });
    await H.shot(page, 'pickups-2-nitro');
    await ev(() => clearInterval(window.__si));
    const top = {};
    for (const nos of [false, true]) {
      await ev((nos) => { const HX = window.HX, c = HX.G.players[0].car, s = HX.ENDLESS.startAt(c.pos.x, c.pos.z), ph = window.HeistVehicles.debug.phys(c);
        c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; ph.vx = -Math.sin(s.h) * 44; ph.vz = -Math.cos(s.h) * 44; ph.w = 0; c.speed = 44; ph.sp = 44; c.steer = 0; c.nitroT = nos ? 6 : 0; c.nitroNew = false;
        window.__top = 0; clearInterval(window.__ti); window.__ti = setInterval(() => { window.__top = Math.max(window.__top, c.speed); }, 16); }, nos);
      await page.keyboard.down('KeyW'); await H.sleep(1000); await page.keyboard.up('KeyW');
      top[nos ? 'nitro' : 'plain'] = await ev(() => { clearInterval(window.__ti); return window.__top; });
    }
    top.vmax = 44;
    check('...and far past the car\'s top speed (44) while it lasts', top.nitro > 49 && top.plain <= top.vmax + 1, top);
    await ev(() => { const HX = window.HX, c = HX.G.players[0].car, s = HX.ENDLESS.startAt(c.pos.x, c.pos.z), ph = window.HeistVehicles.debug.phys(c); c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; ph.vx = ph.vz = 0; c.speed = 0; c.nitroT = 0; });
    await H.sleep(400);
    // shield
    await give('shield'); await H.sleep(400);
    const sh = await ev(() => { const HX = window.HX, c = HX.G.players[0].car, hp0 = c.hp, p = HX.G.players[0];
      HX.carHurt(c, 150); const a = c.hp;
      HX.CHAOS.boom(c.pos.x + 2, 0.5, c.pos.z + 2, 6.5, 190); const b = c.hp;
      const ph0 = p.hp; HX.hurtPlayer(p, 30); const f = window.HeistPickups.state.fx.get(c);
      return { t: c.shieldT, hp0, a, b, php: [ph0, p.hp], bubble: !!(f && f.bubble.visible), chip: (p.hud.el.querySelector('.pkChips') || {}).textContent || '' }; });
    check('shield: ten seconds of it, a bubble round the car, SHIELD on the HUD', sh.t > 9 && sh.bubble && /SHIELD/.test(sh.chip), { t: sh.t, chip: sh.chip });
    check('...nothing hurts the car: a 150 hit, a tank shell next to it', sh.a === sh.hp0 && sh.b === sh.hp0, [sh.hp0, sh.a, sh.b]);
    check('...nor the crew inside', sh.php[0] === sh.php[1], sh.php);
    await H.shot(page, 'pickups-3-shield');
    const bash = await ev(() => new Promise((res) => { const HX = window.HX, c = HX.G.players[0].car, ph = window.HeistVehicles.debug.phys(c), fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      const cop = HX.makeCar('police', c.pos.x + fx * 14, c.pos.z + fz * 14, c.h + Math.PI / 2); const hp0 = cop.hp, me0 = c.hp; const b0 = HX.PICKUPS.stats.bashes;
      ph.vx = fx * 22; ph.vz = fz * 22; c.speed = 22;
      setTimeout(() => { const r = { cop: [hp0, cop.hp, cop.wreck], me: [me0, c.hp], bashes: HX.PICKUPS.stats.bashes - b0 }; HX.removeCar(cop); res(r); }, 1500); }));
    check('...a ram with the shield up hurts the other car all the more (and not yours)', bash.bashes >= 1 && bash.cop[0] - bash.cop[1] > 100 && bash.me[0] === bash.me[1], bash);
    await ev(() => { const c = window.HX.G.players[0].car; c.shieldT = 0; });
    // cash
    const c0 = await ev(() => window.HX.RUN.score);
    await give('cash'); await H.sleep(400);
    const c1 = await ev(() => window.HX.RUN.score);
    check('cash: a bag of points (50 on level 1)', c1 - c0 >= 48, c1 - c0);
    // a trail of bundles in front of the car, straight through it
    const tr = await ev(() => { const HX = window.HX, P = HX.PICKUPS, c = HX.G.players[0].car, s = HX.ENDLESS.startAt(0, 0), ph = window.HeistVehicles.debug.phys(c);      // (the run's start: a straight town street)
      c.pos.set(s.x, 0, s.z); c.prev.copy(c.pos); c.h = s.h; c.prevH = s.h; const fx = -Math.sin(s.h), fz = -Math.cos(s.h); ph.vx = fx * 14; ph.vz = fz * 14; c.speed = 14; ph.w = 0;
      const S = window.HeistPickups.state, id = ++S.trail; S.trails.set(id, { n: 6, by: new Map() });
      for (let k = 0; k < 6; k++) P.place('bill', s.x + fx * (8 + k * 5), s.z + fz * (8 + k * 5)).trail = id;
      window.__tl = []; clearInterval(window.__tli); window.__tli = setInterval(() => { if (window.__tl.length < 30) window.__tl.push([+(c.pos.x - s.x).toFixed(1), +(c.pos.z - s.z).toFixed(1), Math.round(c.speed), +(c.pos.y || 0).toFixed(1), c.wreck ? 1 : 0, HX.G.players[0].car === c ? 1 : 0]); }, 100);
      return { score: HX.RUN.score, bills: HX.PICKUPS.stats.taken.bill, at: [s.x, s.z], dir: [fx, fz], hop: c.hopY || 0, phase: HX.G.phase, step: HX.G.step, run: HX.RUN.active }; });
    await page.keyboard.down('KeyW'); await H.sleep(2600); await page.keyboard.up('KeyW');
    const tr2 = await ev(() => ({ score: window.HX.RUN.score, bills: window.HX.PICKUPS.stats.taken.bill, pops: [...document.querySelectorAll('#runPop div')].map((d) => d.textContent) }));
    check('a trail of cash: all six bundles, points for each and a bonus for the lot', tr2.bills - tr.bills === 6 && tr2.score - tr.score >= 42 + 35, { bills: tr2.bills - tr.bills, pts: tr2.score - tr.score, pops: tr2.pops });
    if (tr2.bills - tr.bills !== 6) console.log('   (the car: x, z from the start, speed, height, wrecked, still yours)', JSON.stringify(tr), JSON.stringify(await ev(() => { clearInterval(window.__tli); return window.__tl; })));
    // on foot
    const foot = await ev(() => new Promise((res) => { const HX = window.HX, p = HX.G.players[0]; clearInterval(window.__keepP); HX.unseatPlayer(p); p.hp = 40;
      setTimeout(() => { const P = HX.PICKUPS, n = P.place('nitro', p.pos.x, p.pos.z), r = P.place('repair', p.pos.x + 0.3, p.pos.z);
        setTimeout(() => res({ hp: p.hp, nitroLeft: P.list.includes(n), repairLeft: P.list.includes(r) }), 600); }, 300); }));
    check('on foot: repair patches you up (40 -> 90); nitro waits for a car', foot.hp >= 89 && !foot.repairLeft && foot.nitroLeft, foot);
    const chipGone = await ev(() => { const p = window.HX.G.players[0], el = p.hud.el.querySelector('.pkChips'); return !el || el.style.display === 'none'; });
    check('...no timers on the HUD when none is running', chipGone);

    // ---------------------------------------------------------------- 6. a new run clears it all
    await ev(() => { const HX = window.HX; HX.fire('start'); });
    const clr = await ev(() => ({ n: window.HX.PICKUPS.list.length, fx: window.window.HeistPickups.state.fx.size, t: window.HX.cars.some((c) => c.nitroT > 0 || c.shieldT > 0) }));
    check('a new run clears the pickups and the timers', clr.n === 0 && clr.fx === 0 && !clr.t, clr);
    check('no errors (one page)', t.errors.length === 0, t.errors.slice(0, 5));
  } catch (e) { check('the solo part ran', false, String(e && e.stack || e)); }
  await t.close();

  // ---------------------------------------------------------------- 7. online
  const o = await H.start({ query: '?seed=4242', w: 800, h: 450 });
  try {
    const A = o.page, B = await o.second({ query: '?seed=4242', w: 800, h: 450 });
    const ev2 = (pg, fn, ...a) => pg.evaluate(fn, ...a);
    const until2 = async (pg, fn, ms, ...a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await ev2(pg, fn, ...a); if (v) return v; await H.sleep(250); } return null; };
    await ev2(A, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev2(A, () => document.getElementById('netCreate').click());
    const code = await until2(A, () => document.getElementById('netCodeShow').textContent, 30000);
    await ev2(B, () => document.getElementById('onlineBtn').click()); await H.sleep(500);
    await ev2(B, (c) => { document.getElementById('netCode').value = c; document.getElementById('netJoin').click(); }, code);
    await until2(B, () => document.querySelectorAll('#netChars .ch').length, 60000);
    await ev2(B, () => document.querySelectorAll('#netChars .ch')[3].click());
    await until2(A, () => !document.getElementById('netGo').disabled, 20000);
    await ev2(A, () => document.getElementById('netGo').click());
    const go = await until2(B, () => window.HX.G.phase === 'play' && window.HX.G.step === 'run' && window.HX.G.players.some((p) => !p.remote && p.car), 30000);
    check('online: the escape starts on both pages', !!go);
    await H.sleep(2500);
    // the same ramps (pure functions of the seed and the roads): compare round the same spot on both pages
    // (round the host's car, 350 m: both pages have the roads there)
    const at = await ev2(A, () => { const c = window.HX.G.players.find((p) => !p.remote).car; return { x: c.pos.x, z: c.pos.z }; });
    const rk = (pg) => ev2(pg, (o2) => window.HX.PICKUPS.ramps.filter((r) => Math.hypot(r.x - o2.x, r.z - o2.z) < 350).map((r) => r.key).sort(), at);
    const ka = await rk(A), kb = await rk(B);
    const same = kb.filter((k) => ka.includes(k)).length;
    check('online: the same ramps on both pages', ka.length >= 2 && same >= Math.min(ka.length, kb.length) - 1, { host: ka.length, guest: kb.length, same });
    const pl = await until2(B, () => { const L = window.HX.PICKUPS.list; return L.length >= 6 ? L.map((i) => i.id + i.kind).sort() : 0; }, 15000);
    const pa = await ev2(A, () => window.HX.PICKUPS.list.map((i) => i.id + i.kind).sort());
    check('online: the other page sees the same pickups', pl && pl.filter((k) => pa.includes(k)).length >= pl.length - 2, { host: pa.length, guest: pl && pl.length });
    // the guest drives through a nitro the host puts at its car
    await ev2(A, () => { const HX = window.HX, g = HX.G.players.find((p) => p.remote), c = g.car; HX.PICKUPS.place('nitro', c.pos.x, c.pos.z); });
    const gn = await until2(B, () => { const HX = window.HX, me = HX.G.players.find((p) => !p.remote); return me.car && me.car.nitroT > 3 ? { t: me.car.nitroT, toast: me.toasts.length + (me.hud.toast && !me.hud.toast.hidden ? 1 : 0) } : 0; }, 6000);
    check('online: the other player drives through a nitro: their car gets it', !!gn, gn);
    // the guest at the wheel of a car of their own, off a ramp: it flies on their page, and the host sees it fly
    await ev2(A, () => { const HX = window.HX, g = HX.G.players.find((p) => p.remote), me = HX.G.players.find((p) => !p.remote), m = me.car;
      const c = HX.makeCar('getaway', m.pos.x - Math.cos(m.h) * 6, m.pos.z + Math.sin(m.h) * 6, m.h); HX.seatPlayer(g, c, 0); });
    const own = await until2(B, () => { const HX = window.HX, me = HX.G.players.find((p) => !p.remote); return me.car && me.seat === 0 && !me.car.remote; }, 8000);
    check('online: the other player takes the wheel of a car of their own', !!own);
    await ev2(A, () => { window.__seen = 0; clearInterval(window.__wi); window.__wi = setInterval(() => { const HX = window.HX, g = HX.G.players.find((p) => p.remote); if (g && g.car) window.__seen = Math.max(window.__seen, g.car.hopY || 0); }, 16); });
    await H.sleep(800);
    const gr = await ev2(B, () => { const r = window.HX.PICKUPS.ramps[0]; return { x: r.x, z: r.z, key: r.key }; });
    await ev2(A, (r) => { const HX = window.HX; for (const c of HX.cars.slice()) if (!HX.G.players.some((p) => p.car === c) && Math.hypot(c.pos.x - r.x, c.pos.z - r.z) < 90) HX.removeCar(c); }, gr);
    await H.sleep(400);
    await ev2(B, (k) => { const HX = window.HX, me = HX.G.players.find((p) => !p.remote), c = me.car, r = HX.PICKUPS.ramps.find((q) => q.key === k);
      c.nitroT = 0; c.pos.set(r.x - r.ux * 30, 0, r.z - r.uz * 30); c.prev.copy(c.pos); c.h = Math.atan2(-r.ux, -r.uz); c.prevH = c.h;
      const ph = window.HeistVehicles.debug.phys(c); ph.vx = r.ux * 31; ph.vz = r.uz * 31; ph.w = 0; c.speed = 31; window.__gy = 0; window.__glog = []; clearInterval(window.__wi);
      window.__wi = setInterval(() => { window.__gy = Math.max(window.__gy, c.hopY || 0); if (window.__glog.length < 40) window.__glog.push([Math.round(Math.hypot(c.pos.x - r.x, c.pos.z - r.z)), Math.round(c.speed), +(c.hopY || 0).toFixed(1)]); }, 80); }, gr.key);
    await B.keyboard.down('KeyW'); await H.sleep(3200); await B.keyboard.up('KeyW');
    const gy = await ev2(B, () => window.__gy), hy = await ev2(A, () => window.__seen);
    if (!(gy > 3)) console.log('   (the guest\'s car: metres from the ramp, speed, height)', JSON.stringify(await ev2(B, () => window.__glog)));
    check('online: the other player jumps a ramp: flies on their page, and on the host\'s', gy > 3 && hy > 2, { guest: gy, host: hy });
    await H.shot(B, 'pickups-4-online-guest');
    check('online: no errors on either page', o.errors.length === 0, o.errors.slice(0, 5));
  } catch (e) { check('the online part ran', false, String(e && e.stack || e)); }
  finally { await o.close(); }
  console.log(fails ? fails + ' FAILED' : 'ALL OK');
  process.exit(fails ? 1 : 0);
})();
