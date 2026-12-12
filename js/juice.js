/* Bogo GTA: juice for the escape run (js/juice.js) - window.HeistJuice = { init, frame }
 *
 * The feel of the big moments, on top of what the other modules do:
 *  - a big crash shakes the camera (harder the harder the hit) and, if it's really big, the game stops for a blink
 *    (a moment of slow motion);
 *  - a takedown (a police car you rammed in the last couple of seconds is wrecked): "TAKEDOWN!" across your view,
 *    slow motion while it burns, +50;
 *  - your own car wrecked: a long slow motion and a big shake;
 *  - the combo meter (js/run.js chains points in quick succession): "COMBO x2.5" with the time left to keep it going;
 *  - speed lines streaming past at the edges of the view at full speed and on nitro;
 *  - a whoosh on a near miss.
 * Slow motion: every module asks HX.SLOW.set(id, k) (1 = none); the game runs at the slowest asked (never online:
 * both pages share one clock). js/pickups.js asks for its big jumps.
 */
(function () {
'use strict';
let HX = null;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const J = { req: new Map(), fx: [], hitBy: new Map(), seen: new Set(), mineSeen: new Set(), lines: new Map(), combo: new Map(), banner: new Map(),
  cd: 0, err: 0, stats: { shakes: 0, hitstops: 0, takedowns: 0, wrecks: 0, nearWhoosh: 0, slowMin: 1 } };

const G = () => HX.G;
const running = () => !!(HX.endless && HX.RUN && HX.RUN.active && G().step === 'run');
const isLocal = (p) => p && !p.remote && !p.bot;
// the local players in car c (the driver first)
const localsIn = (c) => G().players.filter((p) => isLocal(p) && p.car === c);
const isPol = (c) => c && (c.kind === 'police' || (c.ai && c.ai.pol) || c.svc === 'police');

// ================================================================ slow motion
// a moment: down to k for hold seconds (real time), then back to normal over ease seconds
function slow(k, hold, ease){
  if (G().net) return;
  J.fx.push({ k, hold, ease, t: 0 });
}
function slowTick(rdt){
  const g = G();
  let k = 1;
  for (let i = J.fx.length - 1; i >= 0; i--) {
    const f = J.fx[i]; f.t += rdt;
    if (f.t > f.hold + f.ease) { J.fx.splice(i, 1); continue; }
    const v = f.t <= f.hold ? f.k : f.k + (1 - f.k) * ((f.t - f.hold) / f.ease);
    k = Math.min(k, v);
  }
  J.req.set('fx', k);
  let m = 1;
  for (const v of J.req.values()) m = Math.min(m, v);
  if (g.net || g.phase !== 'play') { m = 1; if (g.phase !== 'play') { J.fx.length = 0; J.req.clear(); } }
  m = clamp(m, 0.2, 1);
  J.stats.slowMin = Math.min(J.stats.slowMin, m);
  HX.timeScale = m;
}

// ================================================================ the moments
function shake(p, amt){ if (p && isLocal(p)) { p.shake = Math.max(p.shake || 0, amt); J.stats.shakes++; } }
function onCrash(d){
  if (!d || !d.a || !d.b || !(d.impact > 0)) return;
  for (const [mine, other] of [[d.a, d.b], [d.b, d.a]]) {
    const ps = G().players.filter((p) => p.car === mine);
    if (!ps.length) continue;
    // remember who rammed which police car (for a takedown)
    if (isPol(other) && !J.seen.has(other.id) && d.impact > 8) J.hitBy.set(other.id, { t: HX.time, car: mine });      // (the hit that wrecks it counts)
    const loc = ps.filter(isLocal);
    if (!loc.length || d.impact < 12) continue;
    const amt = clamp((d.impact - 8) / 30, 0.12, 0.95);
    for (const p of loc) shake(p, amt);
    // a really big one: a blink of slow motion (not too often)
    if (d.impact >= 26 && J.cd <= 0) { J.cd = 3.5; J.stats.hitstops++; slow(0.3, 0.14, 0.22); }
  }
}
// police cars wrecked, and our own cars
function wrecksTick(){
  for (const c of HX.cars) {
    if (!c.wreck || J.seen.has(c.id)) continue;
    J.seen.add(c.id);
    const ps = G().players.filter((p) => p.car === c);
    if (ps.length) {
      // ours: the long slow motion
      J.stats.wrecks++;
      for (const p of ps.filter(isLocal)) shake(p, 1.1);
      if (ps.some(isLocal)) slow(0.25, 0.9, 0.6);
      continue;
    }
    if (!isPol(c)) continue;
    const h = J.hitBy.get(c.id);
    if (!h || HX.time - h.t > 2.5) continue;
    // a takedown
    J.stats.takedowns++;
    if (G().host && running() && HX.RUN) HX.RUN.award(50, 'Takedown!');
    const loc = G().players.filter((p) => isLocal(p) && p.car === h.car);
    if (loc.length) {
      for (const p of loc) { banner(p, 'TAKEDOWN!'); shake(p, 0.6); }
      slow(0.3, 0.55, 0.4);
      try { HX.tone(196, 0.5, { type: 'sawtooth', vol: 0.08, slide: 98 }); HX.noise(0.6, { vol: 0.3, freq: 300, type: 'lowpass' }); } catch (e) { /* no sound */ }
    }
  }
  if (J.seen.size > 400) { const keep = new Set(HX.cars.filter((c) => c.wreck).map((c) => c.id)); J.seen = keep; }
  for (const [id, h] of J.hitBy) if (HX.time - h.t > 6) J.hitBy.delete(id);
}
function banner(p, text){
  if (!p.hud || !p.hud.el) return;
  let el = J.banner.get(p);
  if (!el) { el = document.createElement('div'); el.className = 'jBanner'; p.hud.el.appendChild(el); J.banner.set(p, el); }
  el.textContent = text;
  el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
}

// ================================================================ the HUD: the combo meter, speed lines
function comboTick(){
  const R = HX.RUN, on = running() && G().phase === 'play' && !G().paused;
  const n = on && R && R.combo ? R.combo : 0, left = on && R ? R.comboT || 0 : 0;
  for (const p of G().players) {
    if (!isLocal(p) || !p.hud || !p.hud.el) continue;
    let el = J.combo.get(p);
    if (!el) {
      el = document.createElement('div'); el.className = 'jCombo';
      el.innerHTML = '<b></b><i><u></u></i>'; p.hud.el.appendChild(el); J.combo.set(p, el); el._n = 0;
    }
    const show = n >= 2 && left > 0;
    el.style.display = show ? 'block' : 'none';
    if (!show) { el._n = 0; continue; }
    if (el._n !== n) { el._n = n; el.firstChild.textContent = 'COMBO ×' + (1 + (n - 1) * 0.5).toFixed(1); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
    el.lastChild.firstChild.style.width = Math.round(clamp(left / 3, 0, 1) * 100) + '%';
  }
}
function linesTick(){
  for (const p of G().players) {
    if (!isLocal(p) || !p.hud || !p.hud.el) continue;
    let L = J.lines.get(p);
    if (!L) {
      const cv = document.createElement('canvas'); cv.className = 'jLines'; p.hud.el.insertBefore(cv, p.hud.el.firstChild);
      L = { cv, g: cv.getContext('2d'), w: 0, h: 0, on: false }; J.lines.set(p, L);
    }
    const c = p.car, sp = c ? Math.abs(c.speed || 0) : 0, nos = c && c.nitroT > 0;
    const k = G().phase === 'play' && !G().paused && c && !c.air ? clamp((sp - 30) / 16, 0, 1) * (nos ? 1 : 0.7) + (nos && sp > 12 ? 0.4 : 0) : 0;
    if (k <= 0.02) { if (L.on) { L.g.clearRect(0, 0, L.w, L.h); L.on = false; L.cv.style.display = 'none'; } continue; }
    const W = Math.max(2, Math.round(p.hud.el.clientWidth / 2)), H = Math.max(2, Math.round(p.hud.el.clientHeight / 2));
    if (W !== L.w || H !== L.h) { L.cv.width = L.w = W; L.cv.height = L.h = H; }
    if (!L.on) { L.on = true; L.cv.style.display = 'block'; }
    const g = L.g, cx = W / 2, cy = H * 0.46, R0 = Math.hypot(W, H) / 2;
    g.clearRect(0, 0, W, H);
    g.lineCap = 'round';
    const n = Math.round(10 + 26 * k);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r0 = R0 * (0.55 + Math.random() * 0.25), r1 = r0 + R0 * (0.18 + Math.random() * 0.3 * k);
      g.strokeStyle = nos ? 'rgba(190,225,255,' + (0.12 + 0.3 * k * Math.random()).toFixed(3) + ')' : 'rgba(255,255,255,' + (0.08 + 0.22 * k * Math.random()).toFixed(3) + ')';
      g.lineWidth = 1 + Math.random() * 2;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.8); g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1 * 0.8); g.stroke();
    }
  }
}
function whoosh(){
  try { HX.noise(0.35, { vol: 0.22, freq: 1600, type: 'bandpass', q: 1.2 }); HX.noise(0.25, { vol: 0.12, freq: 600, type: 'bandpass', q: 0.8, delay: 0.05 }); } catch (e) { /* no sound */ }
  J.stats.nearWhoosh++;
}

function reset(){
  J.fx.length = 0; J.req.clear(); J.hitBy.clear(); J.seen.clear(); J.cd = 0;
  for (const c of HX.cars) if (c.wreck) J.seen.add(c.id);          // (wrecks from before don't count)
  HX.timeScale = 1;
}

window.HeistJuice = {
  init(hx){
    HX = hx;
    if (!hx.endless) return;
    const st = document.createElement('style');
    st.textContent =
      '.jBanner{position:absolute;left:50%;top:34%;transform:translate(-50%,-50%) scale(1);font:900 64px/1 var(--display,system-ui),system-ui,sans-serif;letter-spacing:.04em;color:#ffe08a;' +
      'text-shadow:0 4px 0 #6b2a10,0 0 24px rgba(255,120,40,.7);pointer-events:none;opacity:0;z-index:8;white-space:nowrap}' +
      '.jBanner.go{animation:jBan 1.5s ease-out forwards}' +
      '@keyframes jBan{0%{opacity:0;transform:translate(-50%,-50%) scale(2.4)}12%{opacity:1;transform:translate(-50%,-50%) scale(.92)}20%{transform:translate(-50%,-50%) scale(1.04)}26%{transform:translate(-50%,-50%) scale(1)}75%{opacity:1}100%{opacity:0;transform:translate(-50%,-60%) scale(1)}}' +
      '.jCombo{position:absolute;left:50%;bottom:22px;transform:translateX(-50%);display:none;pointer-events:none;z-index:7;text-align:center;background:rgba(18,20,26,.7);border-radius:12px;padding:6px 14px 8px;box-shadow:0 0 0 2px #ffcf2e inset}' +
      '.jCombo b{display:block;font:900 22px/1 var(--display,system-ui),system-ui,sans-serif;color:#ffe08a;letter-spacing:.05em;text-shadow:0 2px 0 rgba(0,0,0,.5)}' +
      '.jCombo i{display:block;width:120px;height:6px;margin-top:6px;border-radius:3px;background:rgba(255,255,255,.15);overflow:hidden}.jCombo u{display:block;height:100%;background:#ffcf2e;text-decoration:none}' +
      '.jCombo.pop{animation:jPop .28s ease-out}@keyframes jPop{0%{transform:translateX(-50%) scale(1.35)}100%{transform:translateX(-50%) scale(1)}}' +
      '.jLines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none;z-index:1}' +
      'body.touch .jCombo{left:auto;right:14px;bottom:auto;top:150px;transform:none}body.touch .jCombo.pop{animation:none}' +
      'body.touch .jBanner{font-size:40px}';
    document.head.appendChild(st);
    HX.SLOW = { set(id, k){ J.req.set(id, k); }, get k(){ return HX.timeScale; } };
    HX.JUICE = { stats: J.stats, slow, banner, get fx(){ return J.fx.length; }, reset };
    HX.on('crash', onCrash);
    HX.on('nearmiss', (d) => { if (d && G().players.some((p) => isLocal(p) && p.car === d.car)) whoosh(); });
    HX.on('menu', reset);
    HX.on('start', reset);
  },
  frame(hx, dt){
    if (!HX || !HX.endless || !HX.SLOW) return;
    try {
      const rdt = Math.min(dt || 0, 0.1);
      J.cd -= rdt;
      if (G().phase === 'play') wrecksTick();
      slowTick(rdt);
      comboTick(); linesTick();
    } catch (e) { if (J.err++ < 20) console.error('HeistJuice', e); }
  },
  get state(){ return J; }
};
})();
