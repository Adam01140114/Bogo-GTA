/* Squirrel Heist: the map (js/mapui.js) - window.HeistMap = { init, ready, frame, minimap }
 *
 * - A "Map" button on the pause screen (and M while playing) opens the whole world full screen: north up, the places'
 *   names, you, your partner, the job's next stop, the getaway car, the police. Drag (or WASD / arrows / the left
 *   stick) to look round, the wheel / pinch / + - (or the triggers) to zoom; click / tap / Enter / A to pin a place;
 *   Delete / X clears the pin; Esc / M / B goes back.
 * - With a pin, the radar draws the way there along the roads in blue (worked out again as you go) and points at the pin
 *   when it's off the radar; a blue beam stands over it in the world. Getting there clears it.
 * - The job's next stop gets a thinner gold route, like GTA's.
 * The pin is this page's own (online, each player has theirs). Optional: without this file there's no map and no routes.
 */
(function () {
'use strict';
let HX = null, THREE = null;
const M = { open: false, el: null, cv: null, ctx: null, x: 0, z: 0, zoom: 1, drag: null, pin: null, route: null, routeT: 0, routeFrom: null,
  goal: null, goalT: 0, goalRoute: null, beam: null, raf: 0, padPrev: [], cursor: false, wasPaused: false };
const PLACES = [
  ['Home', -90, 82], ['Acorn Bank', 90, -32], ['City Hall', 0, -30], ['Gulp & Go', -300, -42], ['The Rusty Acorn', -246, -30],
  ['Burrowdale Plaza', 120, -290], ['Oakridge Elementary', -72, -384], ['Golden Acorn Bridge', 450, 0], ['Millrace Bridge', 450, 620],
  ['Port Pinecone', 700, -420], ['Fish Market', 715, -85], ['Acorn Beach', 905, 380], ['Lighthouse', 1005, -660], ['Pier', 980, 200],
  ['Lake Whiskers', -818, 420], ['Old Acorn Mill', 205, 520], ['Whisker Woods Golf', 190, 360], ['Acorn Ridge Tunnel', -637, 0],
  ['Hazel Hollow', -420, 200], ['Oakridge', -150, -620], ['Pinewood', -300, 600], ['Harbourside', 715, 300]
];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// ---------------------------------------------------------------- the overlay
function build(){
  const css = document.createElement('style');
  css.textContent = `#mapScr{position:fixed;inset:0;z-index:30;background:#1b2a1f;display:none;touch-action:none}
#mapScr canvas{position:absolute;inset:0;width:100%;height:100%;cursor:grab}
#mapScr .bar{position:absolute;left:50%;top:14px;transform:translateX(-50%);display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
#mapScr .bar button{font-family:var(--display,system-ui);font-size:17px;padding:9px 14px;border-radius:12px;border:0;background:rgba(20,14,10,.82);color:#fff3dc;cursor:pointer}
#mapScr .bar button.on{background:#3a8fff;color:#fff}
#mapScr .hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);color:#fff3dc;background:rgba(20,14,10,.7);padding:6px 12px;border-radius:10px;font-size:14px;white-space:nowrap}
#mapScr .title{position:absolute;left:16px;top:14px;color:#fff3dc;font-family:var(--display,system-ui);font-size:26px;text-shadow:0 2px 0 rgba(0,0,0,.4)}`;
  document.head.appendChild(css);
  const el = document.createElement('div'); el.id = 'mapScr';
  el.innerHTML = '<canvas></canvas><div class="title">Map</div><div class="bar"><button data-k="you">Find me</button><button data-k="job">The job</button><button data-k="clear">Clear pin</button><button data-k="in">+</button><button data-k="out">−</button><button data-k="back">Back</button></div><div class="hint"></div>';
  document.body.appendChild(el);
  M.el = el; M.cv = el.querySelector('canvas'); M.ctx = M.cv.getContext('2d'); M.hint = el.querySelector('.hint');
  el.querySelector('.bar').addEventListener('click', (e) => { const k = e.target && e.target.dataset && e.target.dataset.k; if (k) button(k); });
  // drag to look round, click to pin; wheel to zoom; two fingers to pinch
  const pts = new Map();
  M.cv.addEventListener('pointerdown', (e) => { M.cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }); if (pts.size === 2) M.pinch = { d: dist2(pts), zoom: M.zoom }; M.cursor = false; });
  M.cv.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    if (pts.size === 2 && M.pinch) { p.x = e.clientX; p.y = e.clientY; M.zoom = clamp(M.pinch.zoom * dist2(pts) / M.pinch.d, 0.35, 8); draw(); return; }
    const k = scale(); M.x -= (e.clientX - p.x) / k; M.z -= (e.clientY - p.y) / k; p.x = e.clientX; p.y = e.clientY; draw();
  });
  const up = (e) => {
    const p = pts.get(e.pointerId); pts.delete(e.pointerId); if (pts.size < 2) M.pinch = null;
    if (p && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 6 && e.type === 'pointerup') { const w = toWorld(e.clientX, e.clientY); setPin(w.x, w.z); }
  };
  M.cv.addEventListener('pointerup', up); M.cv.addEventListener('pointercancel', up);
  M.cv.addEventListener('wheel', (e) => { e.preventDefault(); const before = toWorld(e.clientX, e.clientY); M.zoom = clamp(M.zoom * Math.exp(-e.deltaY * 0.0015), 0.35, 8); const after = toWorld(e.clientX, e.clientY); M.x += before.x - after.x; M.z += before.z - after.z; draw(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !(e.target && e.target.tagName === 'INPUT')) { if (M.open) close(); else if (HX.G.phase === 'play') openMap(); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (!M.open) return;
    const k = scale(), step = 60 / k;
    if (e.code === 'Escape') { close(); e.stopImmediatePropagation(); }
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA') M.x -= step; else if (e.code === 'ArrowRight' || e.code === 'KeyD') M.x += step;
    else if (e.code === 'ArrowUp' || e.code === 'KeyW') M.z -= step; else if (e.code === 'ArrowDown' || e.code === 'KeyS') M.z += step;
    else if (e.code === 'Equal' || e.code === 'NumpadAdd') M.zoom = clamp(M.zoom * 1.25, 0.35, 8); else if (e.code === 'Minus' || e.code === 'NumpadSubtract') M.zoom = clamp(M.zoom / 1.25, 0.35, 8);
    else if (e.code === 'Enter' || e.code === 'Space') { setPin(M.x, M.z); }
    else if (e.code === 'Delete' || e.code === 'Backspace') clearPin();
    else return;
    M.cursor = e.code !== 'Delete' && e.code !== 'Backspace'; e.preventDefault(); e.stopImmediatePropagation(); draw();
  }, true);
  window.addEventListener('resize', () => { if (M.open) { size(); draw(); } });
}
const dist2 = (pts) => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
function size(){ const r = devicePixelRatio || 1; M.cv.width = Math.round(innerWidth * r); M.cv.height = Math.round(innerHeight * r); }
// screen px per world metre
const scale = () => Math.min(innerWidth, innerHeight) / 700 * M.zoom;
function toWorld(sx, sy){ const k = scale(); return { x: M.x + (sx - innerWidth / 2) / k, z: M.z + (sy - innerHeight / 2) / k }; }
function toScreen(wx, wz){ const k = scale(); return [innerWidth / 2 + (wx - M.x) * k, innerHeight / 2 + (wz - M.z) * k]; }
function me(){ const G = HX.G; return (G.views && G.views[0] && G.views[0].p) || G.players.find((p) => !p.remote && !p.bot) || G.players[0]; }
function openMap(){
  if (M.open || !HX.G || HX.G.phase !== 'play') return;
  M.wasPaused = !!HX.G.paused;
  if (!HX.G.paused) { HX.G.paused = true; if (document.exitPointerLock) document.exitPointerLock(); }
  const p = me(); if (p) { const q = p.car ? p.car.pos : p.pos; M.x = q.x; M.z = q.z; }
  M.open = true; M.el.style.display = 'block'; size(); M.cursor = false; draw();
  M.hint.textContent = 'Drag to look round · scroll to zoom · click to pin a place · Esc to go back';
  const loop = () => { if (!M.open) return; padTick(); draw(); M.raf = requestAnimationFrame(loop); };
  M.raf = requestAnimationFrame(loop);
}
function close(){
  if (!M.open) return;
  M.open = false; M.el.style.display = 'none'; cancelAnimationFrame(M.raf);
  // back where we came from: the pause screen, or straight into the game when M opened it
  if (!M.wasPaused && HX.G) { HX.G.paused = false; const ps = document.getElementById('pauseScr'); if (ps) ps.hidden = true; }
}
function button(k){
  const G = HX.G;
  if (k === 'back') close();
  else if (k === 'clear') clearPin();
  else if (k === 'in') M.zoom = clamp(M.zoom * 1.4, 0.35, 8);
  else if (k === 'out') M.zoom = clamp(M.zoom / 1.4, 0.35, 8);
  else if (k === 'you') { const p = me(); if (p) { const q = p.car ? p.car.pos : p.pos; M.x = q.x; M.z = q.z; } }
  else if (k === 'job') { const at = goalPos(); if (at) { M.x = at.x; M.z = at.z; } }
  void G; draw();
}
function setPin(x, z){
  const W = HX.WORLD_HALF || 1100;
  M.pin = { x: clamp(x, -W + 5, W - 5), z: clamp(z, -W + 5, W - 5) }; M.route = null; M.routeT = 0;
  // snap to the nearest road for the route's end (the pin itself stays where you put it)
  if (HX.sfx && HX.sfx.wave) try { HX.tone(880, 0.07, { type: 'sine', vol: 0.05 }); HX.tone(1320, 0.09, { type: 'sine', vol: 0.05, delay: 0.07 }); } catch (e) {}
  draw();
}
function clearPin(){ M.pin = null; M.route = null; if (M.beam) M.beam.visible = false; draw(); }
function goalPos(){ const G = HX.G, S = HX.STEPS && HX.STEPS[G.step]; const at = S && S.at ? S.at() : null; return at ? { x: at.x, z: at.z } : null; }

// the controller: left stick moves the view, triggers zoom, A pins the middle, X clears, B goes back
function padTick(){
  const gp = (navigator.getGamepads ? navigator.getGamepads() : [])[0]; if (!gp || !gp.connected) return;
  const ax = (k) => { const v = gp.axes[k] || 0; return Math.abs(v) < 0.18 ? 0 : v; }, bt = (k) => !!(gp.buttons[k] && gp.buttons[k].pressed), val = (k) => gp.buttons[k] ? gp.buttons[k].value : 0;
  const edge = (k) => bt(k) && !M.padPrev[k];
  const k = scale(), dx = ax(0), dy = ax(1);
  if (dx || dy) { M.x += dx * 9 / k; M.z += dy * 9 / k; M.cursor = true; }
  const zt = val(7) - val(6); if (Math.abs(zt) > 0.1) M.zoom = clamp(M.zoom * Math.exp(zt * 0.03), 0.35, 8);
  if (edge(0)) setPin(M.x, M.z);
  if (edge(2)) clearPin();
  if (edge(1) || edge(9)) close();
  for (let i = 0; i < gp.buttons.length; i++) M.padPrev[i] = bt(i);
}

// ---------------------------------------------------------------- drawing the big map
function draw(){
  if (!M.open) return;
  const c = M.ctx, r = devicePixelRatio || 1, k = scale(), W = HX.WORLD_HALF || 1100, G = HX.G;
  c.setTransform(r, 0, 0, r, 0, 0);
  c.fillStyle = '#2f5a2a'; c.fillRect(0, 0, innerWidth, innerHeight);
  const [ox, oy] = toScreen(-W, -W);
  c.imageSmoothingEnabled = true;
  if (HX.MAP) c.drawImage(HX.MAP, ox, oy, W * 2 * k, W * 2 * k);
  // the routes
  const line = (pts, col, w) => { if (!pts || pts.length < 2) return; c.beginPath(); pts.forEach((q, i) => { const [sx, sy] = toScreen(q.x, q.z); if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy); }); c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = w + 3; c.stroke(); c.strokeStyle = col; c.lineWidth = w; c.stroke(); };
  line(M.goalRoute, '#ffd23f', 4);
  line(M.route, '#3a8fff', 6);
  // names
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const [name, x, z] of PLACES) {
    const [sx, sy] = toScreen(x, z); if (sx < -80 || sy < -20 || sx > innerWidth + 80 || sy > innerHeight + 20) continue;
    c.font = '600 ' + Math.round(clamp(11 + M.zoom * 2, 12, 17)) + 'px system-ui, sans-serif';
    c.fillStyle = 'rgba(0,0,0,.55)'; c.fillText(name, sx + 1, sy + 1); c.fillStyle = '#fff8e6'; c.fillText(name, sx, sy);
  }
  if (HX.world && HX.world.extraPlaces) for (const [name, x, z] of HX.world.extraPlaces) { const [sx, sy] = toScreen(x, z); c.font = '600 14px system-ui'; c.fillStyle = '#fff8e6'; c.fillText(name, sx, sy); }
  // the police, the car, the job, the partner, you, the pin
  const dot = (x, z, col, rad, ring) => { const [sx, sy] = toScreen(x, z); c.beginPath(); c.arc(sx, sy, rad, 0, Math.PI * 2); c.fillStyle = col; c.fill(); if (ring) { c.lineWidth = 2; c.strokeStyle = ring; c.stroke(); } };
  for (const o of HX.cars) if (o.kind === 'police' && !o.wreck) dot(o.pos.x, o.pos.z, Math.floor(HX.time * 6) % 2 ? '#ff3030' : '#3060ff', 4);
  if (G.car) dot(G.car.pos.x, G.car.pos.z, '#ff8a7a', 5, '#000');
  const at = goalPos(); if (at) { dot(at.x, at.z, '#ffd23f', 8, '#000'); }
  const p = me();
  for (const q of G.players) if (q !== p) dot(q.pos.x, q.pos.z, (HX.PALS && HX.PALS[q.idx] && HX.PALS[q.idx].css) || '#fff', 6, '#000');
  if (p) {
    const q = p.car ? p.car.pos : p.pos, [sx, sy] = toScreen(q.x, q.z), yaw = p.car ? p.car.h : p.yaw;
    c.save(); c.translate(sx, sy); c.rotate(-yaw); c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -11); c.lineTo(8, 9); c.lineTo(0, 5); c.lineTo(-8, 9); c.closePath(); c.fill(); c.stroke(); c.restore();
  }
  if (M.pin) pinIcon(c, ...toScreen(M.pin.x, M.pin.z), 1);
  // the middle (for keys / a controller)
  if (M.cursor) { const cx = innerWidth / 2, cy = innerHeight / 2; c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.moveTo(cx - 12, cy); c.lineTo(cx + 12, cy); c.moveTo(cx, cy - 12); c.lineTo(cx, cy + 12); c.stroke(); }
}
function pinIcon(c, x, y, s){
  c.save(); c.translate(x, y); c.scale(s, s);
  c.fillStyle = '#3a8fff'; c.strokeStyle = '#fff'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(-9, -10, -9, -22, 0, -22); c.bezierCurveTo(9, -22, 9, -10, 0, 0); c.closePath(); c.fill(); c.stroke();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(0, -15, 3.5, 0, Math.PI * 2); c.fill();
  c.restore();
}

// ---------------------------------------------------------------- routes (every page works out its own)
function routeTo(from, to){
  const R = HX.roads; if (!R || !R.route) return null;
  const nodes = R.route(from.x, from.z, to.x, to.z) || [];
  const pts = [{ x: from.x, z: from.z }, ...nodes.map((n) => ({ x: n.x, z: n.z })), { x: to.x, z: to.z }];
  return pts;
}
function routesTick(dt){
  const p = me(); if (!p || !HX.G || HX.G.phase !== 'play') return;
  const q = p.car ? p.car.pos : p.pos;
  if (M.pin) {
    if (Math.hypot(M.pin.x - q.x, M.pin.z - q.z) < 18) { clearPin(); if (HX.toastFor) HX.toastFor(p, "You're there", 'Pin cleared'); return; }
    M.routeT -= dt;
    // again every couple of seconds, or straight away once you're off it
    const off = M.route && M.route.length > 1 ? Math.min(...M.route.slice(1, 4).map((n) => Math.hypot(n.x - q.x, n.z - q.z))) > 60 : true;
    if (M.routeT <= 0 || off) { M.route = routeTo(q, M.pin); M.routeT = 2.5; }
    if (M.route) M.route[0] = { x: q.x, z: q.z };
  }
  const at = goalPos();
  M.goalT -= dt;
  if (!at) M.goalRoute = null;
  else if (M.goalT <= 0) { M.goalT = 2.5; M.goalRoute = Math.hypot(at.x - q.x, at.z - q.z) > 40 ? routeTo(q, at) : null; }
  if (M.goalRoute) M.goalRoute[0] = { x: q.x, z: q.z };
}
// the blue beam over the pin in the world
function beamTick(){
  if (!M.pin) { if (M.beam) M.beam.visible = false; return; }
  if (!M.beam) {
    const g = new THREE.CylinderGeometry(1.6, 1.6, 120, 16, 1, true); g.translate(0, 60, 0);
    M.beam = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x3a8fff, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    M.beam.name = 'map-pin-beam'; M.beam.renderOrder = 4; HX.scene.add(M.beam);
  }
  M.beam.position.set(M.pin.x, 0, M.pin.z); M.beam.visible = true;
  M.beam.material.opacity = 0.2 + Math.sin(HX.time * 3) * 0.06;
}

// ---------------------------------------------------------------- the radar
function minimap(hx, x, toPx, p, R){
  const line = (pts, col, w) => {
    if (!pts || pts.length < 2) return;
    x.save(); x.lineCap = 'round'; x.lineJoin = 'round';
    x.beginPath(); pts.forEach((q, i) => { const [sx, sy] = toPx(q.x, q.z); if (i) x.lineTo(sx, sy); else x.moveTo(sx, sy); });
    x.strokeStyle = 'rgba(0,0,0,.4)'; x.lineWidth = w + 2; x.stroke(); x.strokeStyle = col; x.lineWidth = w; x.stroke(); x.restore();
  };
  line(M.goalRoute, '#ffd23f', 2.2);
  line(M.route, '#3a8fff', 3.4);
  if (M.pin) {
    let [px, py] = toPx(M.pin.x, M.pin.z); const dx = px - 75, dy = py - 75, d = Math.hypot(dx, dy);
    if (d > 64) { px = 75 + dx / d * 64; py = 75 + dy / d * 64; }
    pinIcon(x, px, py + 6, 0.62);
  }
}

window.HeistMap = {
  init(hx){ HX = hx; THREE = hx.THREE; try { build(); } catch (e) { console.error('HeistMap.init', e); } },
  ready(hx){
    try {
      // the pause screen's Map button
      const btns = document.querySelector('#pauseScr .btns'); if (btns && !document.getElementById('mapBtn')) {
        const b = document.createElement('button'); b.className = 'btn ghost'; b.id = 'mapBtn'; b.textContent = 'Map';
        b.onclick = () => { const ps = document.getElementById('pauseScr'); if (ps) ps.hidden = true; M.wasPaused = true; openMapFromPause(); };
        btns.insertBefore(b, btns.children[1] || null);
      }
      HX.map = { open: openMap, close, pin: (x, z) => setPin(x, z), clear: clearPin, get pinned(){ return M.pin; }, get route(){ return M.route; }, get isOpen(){ return M.open; } };
    } catch (e) { console.error('HeistMap.ready', e); }
  },
  frame(hx, dt){
    try {
      if (!HX.G || HX.G.phase === 'menu') { if (M.pin) clearPin(); if (M.open) close(); return; }
      routesTick(dt || 0); beamTick();
    } catch (e) { if (!M.ferr) { M.ferr = 1; console.error('HeistMap.frame', e); } }
  },
  minimap(hx, x, toPx, p, R){ try { minimap(hx, x, toPx, p, R); } catch (e) { if (!M.merr) { M.merr = 1; console.error('HeistMap.minimap', e); } } }
};
function openMapFromPause(){
  // opened from the pause screen: Back returns to it
  const G = HX.G; if (!G || G.phase !== 'play') return;
  const p = me(); if (p) { const q = p.car ? p.car.pos : p.pos; M.x = q.x; M.z = q.z; }
  M.open = true; M.el.style.display = 'block'; size(); draw();
  M.hint.textContent = 'Drag to look round · scroll to zoom · click to pin a place · Esc to go back';
  const loop = () => { if (!M.open) { const ps = document.getElementById('pauseScr'); if (ps && G.paused) ps.hidden = false; return; } padTick(); draw(); M.raf = requestAnimationFrame(loop); };
  M.raf = requestAnimationFrame(loop);
}
})();
