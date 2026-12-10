// Sounds, measured (the tests run muted, so nobody hears them): every node that reaches the speakers is also tapped by
// an analyser; we read how loud the mix is while idling, driving (engine), crashing, shooting, with sirens about and
// during a cutscene (music).   node tools/sounds.test.js
'use strict';
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };
const TAP = `(() => {
  // every sound started (one-shots: crashes, shots, horns...)
  window.__STARTS = [];
  const st = AudioScheduledSourceNode.prototype.start;
  AudioScheduledSourceNode.prototype.start = function (...a) { window.__STARTS.push({ t: performance.now(), k: this.constructor.name }); return st.apply(this, a); };
  const orig = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dst, ...a) {
    const ctx = this.context;
    if (dst === ctx.destination) {
      if (!ctx.__an) { ctx.__an = ctx.createAnalyser(); ctx.__an.fftSize = 2048; (window.__ACS = window.__ACS || []).push(ctx); window.__AC = window.__AC || ctx; }
      try { orig.call(this, ctx.__an); } catch (e) {}
    }
    return orig.call(this, dst, ...a);
  };
})();`;

(async () => {
  const t = await H.start(); const { page } = t;
  await page.evaluateOnNewDocument(TAP);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.HX && window.HX.G && !document.getElementById('loading'), { timeout: 180000 });
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  // loudness (RMS of the mix) over ms
  // (every audio context the game made: effects and music may each have their own)
  const loud = (ms = 1200) => ev((ms) => new Promise((res) => {
    const ctxs = window.__ACS || []; if (!ctxs.length) return res({ none: true });
    const bufs = ctxs.map((c) => new Float32Array(c.__an.fftSize)); let sum = 0, n = 0, peak = 0; const t0 = performance.now();
    const f = () => { let s = 0, m = 0; ctxs.forEach((c, i) => { c.__an.getFloatTimeDomainData(bufs[i]); }); for (let k = 0; k < bufs[0].length; k++) { let v = 0; for (const b of bufs) v += b[k] || 0; s += v * v; peak = Math.max(peak, Math.abs(v)); m++; } sum += s / m; n++; if (performance.now() - t0 < ms) setTimeout(f, 20); else res({ rms: Math.round(Math.sqrt(sum / n) * 1000) / 1000, peak: Math.round(peak * 1000) / 1000, ctxs: ctxs.length }); };
    f();
  }), ms);
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
    const ctx = await ev(() => window.__ACS ? window.__ACS.map((c) => c.state).join(',') : 'no audio context');
    check('the game\'s audio is running', /running/.test(ctx) && !/suspended/.test(ctx), ctx);
    // standing at home
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(-86, 0, 74); });
    const idle = await loud(1500);
    // driving on the street, full throttle: the engine
    await ev(() => { const HX = window.HX, p = HX.G.players[0], c = HX.G.car; HX.seatPlayer(p, c, 0); c.pos.set(-110, 0, 64); c.h = -Math.PI / 2; c.speed = 0; c.ph = null; window.__AP.set(7, 1); });
    await H.sleep(600);
    const engine = await loud(1800);
    await ev(() => window.__AP.clear());
    check('the engine is heard while driving (louder than standing about)', engine.rms > 0.01 && engine.rms > idle.rms * 1.3, { idle, engine });
    // a crash into a wall
    await ev(() => { const c = window.HX.G.players[0].car; c.pos.set(50, 0, -32); c.h = -Math.PI / 2; c.speed = 24; c.ph = null; window.__AP.set(7, 1); });
    const n0 = await ev(() => window.__STARTS.length);
    const before = await ev(() => { const t = performance.now(); return window.__STARTS.filter((e) => e.t > t - 1500).length; });
    const crash = await loud(1500);
    await ev(() => window.__AP.clear());
    const n1 = await ev(() => window.__STARTS.length);
    // (the master has a limiter: peaks can't show it; count the sounds that start instead)
    check('a crash starts its sounds (more one-shots than the engine alone)', n1 - n0 > before + 2, { startsDuringCrash: n1 - n0, startsBeforeWhileDriving: before, crash });
    // a gunshot on foot
    // (crashing at the bank counts as arriving there: its cutscene locks the controls; skip it)
    await ev(() => { const HX = window.HX; for (let i = 0; i < 5 && HX.cine; i++) if (HX.Cinema && HX.Cinema.skip) HX.Cinema.skip(); const p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(-30, 0, 58); });
    for (let i = 0; i < 40 && (await ev(() => !!(window.HX.cine && window.HX.cine.lockInput))); i++) await H.sleep(250);
    await H.sleep(1000);
    const q0 = await ev(() => window.__STARTS.length);
    const quiet = await loud(800);
    const q1 = await ev(() => window.__STARTS.length);
    const am0 = await ev(() => { const p = window.HX.G.players[0]; return { ammo: p.ammo.slice(), car: !!p.car, gi: p.gi }; });
    await ev(() => window.__AP.set(7, 1));
    const shot = await loud(800);
    const am1 = await ev(() => window.HX.G.players[0].ammo.slice());
    await ev(() => window.__AP.set(7, 0));
    const q2 = await ev(() => window.__STARTS.length);
    // (the street can be busy with its own one-shots; shots fired and a clearly louder, peakier mix count too)
    const fired = am0.ammo[am0.gi] - am1[am0.gi];
    check('shooting starts its sounds and the mix gets louder', (q2 - q1 > (q1 - q0) + 1 || (fired >= 3 && shot.peak > quiet.peak * 1.5)) && shot.rms > quiet.rms, { startsQuiet: q1 - q0, startsShooting: q2 - q1, ammo: [am0, am1], quiet, shot });
    // sirens: police chasing (3 stars)
    await ev(() => { const HX = window.HX, p = HX.G.players[0], c = HX.G.car; HX.seatPlayer(p, c, 0); c.pos.set(-60, 0, -60); c.speed = 0; c.ph = null; window.HeistPolice.debug.setStars(3); window.HeistPolice.debug.unit('chase'); window.HeistPolice.debug.unit('chase'); });
    let siren = null;
    for (let i = 0; i < 40; i++) { await H.sleep(1000); const near = await ev(() => { const HX = window.HX, me = HX.G.players[0].car.pos; return HX.cars.some((c) => c.kind === 'police' && c.siren && c.pos.distanceTo(me) < 60); }); if (near) { siren = await loud(1500); break; } }
    check('police sirens are heard when they close in', siren && siren.rms > 0.01, siren || 'no police car came within 60 m in 40 s');
    await ev(() => window.HeistPolice.debug.clear());
    // music in a cutscene
    const hasVault = await ev(() => !!(window.HX.Cinema && window.HX.Cinema.scenes && window.HX.Cinema.scenes.vault));
    if (hasVault) { await ev(() => window.HX.Cinema.play(window.HX.Cinema.scenes.vault())); await H.sleep(800); const music = await loud(2000); check('a cutscene has music', music.rms > 0.01, music); await ev(() => { if (window.HX.Cinema.skip) window.HX.Cinema.skip(); }); }
  } catch (e) { fails++; console.log('ERROR', e.stack); }
  finally {
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    console.log('page errors:', errs.length ? errs.slice(0, 10) : 'none');
    if (errs.length) fails++;
    console.log(fails ? `${fails} FAILED` : 'ALL OK');
    process.exitCode = fails ? 1 : 0;
    await t.close();
  }
})();
