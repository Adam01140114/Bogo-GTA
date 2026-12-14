/* Bogo GTA: pickups and ramps for the escape run (js/pickups.js) - window.HeistPickups = { init, ready, frame, minimap, netWrite, netRead }
 *
 * Power-ups wait on the roads round you, each under a tall coloured beam you can spot a few blocks off:
 *   repair  green, a cross     half the car's health back, and the crew patched up (on foot: you)
 *   nitro   blue, a bolt       6 s of rocket: a shove forward, a much higher top speed, blue flames
 *   shield  cyan, a shield     10 s when nothing hurts the car, and a ram hurts the other car four times as much
 *   cash    gold, $            a bag of points (more on the higher levels)
 * and trails of cash bundles along a lane (points for each, a bonus for the whole trail). The host puts them
 * mostly ahead of where you're going (more repairs the more the car is hurt, more shields on the higher levels),
 * takes them away once they're far behind, and decides who drove through what; the other page gets the list,
 * its car's timers and what it picked up.
 * Ramps: kickers down the middle of straight town streets, avenues and highways (between the lanes: traffic passes
 * either side), the same on every page for the same seed. Hit one fast and the car flies (js/chaos.js hops(): no
 * grip in the air, over cars, low walls, people and water, js/vehicles.js); a line of cash floats along the flight
 * of the nearest ones. Points for big air, for flying over the cops; a big jump goes into slow motion (solo and
 * split screen).
 * HX.PICKUPS: { list, ramps, stats, place(kind, x, z), give(c, kind), rampNear(x, z), debug }
 */
(function () {
'use strict';
let HX = null, T = null, V3 = null;
const TAU = Math.PI * 2, hyp = Math.hypot;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rand = (a, b) => a + Math.random() * (b - a);
const r1 = (v) => Math.round(v * 10) / 10;

const K = {
  repair: { col: 0x3fd46a, css: '#3fd46a', name: 'Repaired' },
  nitro: { col: 0x3d9bff, css: '#5aaaff', name: 'Nitro!', t: 6 },
  shield: { col: 0x7fe6ff, css: '#7fe6ff', name: 'Shield', t: 10 },
  cash: { col: 0xffc83a, css: '#ffc83a', name: 'Cash' },
  bill: { col: 0x5fbf5a, css: '#9be07a', name: 'Cash' }
};
const KINDS = ['repair', 'nitro', 'shield', 'cash', 'bill'];
const MAXP = 6, MAXT = 3, MAXA = 2;             // power-ups, cash trails, cash arcs over ramps out at once
const NEAR = 70, FAR = 300, GONE = 440;         // where new ones go (m from you), when old ones are taken away
// a ramp: a kicker in the middle of the road, the same both ways
const RW = 2.8, RS = 5.0, RT = 1.2, RH = 1.25, RHALF = RS + RT / 2;
const LAUNCH = 0.36, RAMP_G = 17, VY_MAX = 14;  // take-off: upward speed = forward speed x LAUNCH; the gravity in the air
const RAMP_VIS = 460, RAMP_MAX = 64;

const S = {
  list: [], byId: new Map(), id: 0, spawnT: 0.5, trail: 0, arcs: new Map(),
  ramps: [], rampByKey: new Map(), rampT: 0, rampMesh: null, rampGrid: new Map(), rampSig: '',
  vis: new Map(), bills: null, fx: new Map(), grants: [], gseq: 0, gseen: 0, pend: new Map(), trails: new Map(),
  slow: null, slowCd: 0, el: null, chips: new Map(), err: 0,
  run: { jumps: 0, powers: 0, cash: 0 },
  stats: { spawned: 0, taken: { repair: 0, nitro: 0, shield: 0, cash: 0, bill: 0 }, jumps: 0, bestAir: 0, over: 0, launches: 0, slowmo: 0, bashes: 0 }
};
const MAT = {}, GEO = {};
let vA = null, dummy = null;

const G = () => HX.G;
const running = () => !!(HX.endless && HX.RUN && HX.RUN.active && G().step === 'run');
const level = () => HX.RUN ? HX.RUN.level || 1 : 1;
const isLocal = (p) => p && !p.remote && !p.bot;
const localDriver = (c) => G().players.some((p) => isLocal(p) && p.car === c && p.seat === 0);
const playerCar = (c) => G().players.some((p) => p.car === c);

// ================================================================ looks
function canvasTex(w, h, draw){
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new T.CanvasTexture(cv); t.anisotropy = 4; t.encoding = T.sRGBEncoding; return t;
}
// the badge: a coloured disc with a white sign on it
function badge(kind){
  return canvasTex(128, 128, (g) => {
    const col = K[kind].css;
    g.beginPath(); g.arc(64, 64, 58, 0, TAU); g.fillStyle = 'rgba(20,24,30,.55)'; g.fill();
    g.beginPath(); g.arc(64, 64, 52, 0, TAU); g.fillStyle = col; g.fill();
    g.lineWidth = 6; g.strokeStyle = '#ffffff'; g.stroke();
    g.fillStyle = '#ffffff'; g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 3;
    g.beginPath();
    if (kind === 'repair') { g.rect(52, 30, 24, 68); g.rect(30, 52, 68, 24); }
    else if (kind === 'nitro') { g.moveTo(72, 24); g.lineTo(40, 70); g.lineTo(60, 70); g.lineTo(52, 104); g.lineTo(90, 52); g.lineTo(68, 52); g.closePath(); }
    else if (kind === 'shield') { g.moveTo(64, 26); g.lineTo(96, 38); g.quadraticCurveTo(96, 86, 64, 104); g.quadraticCurveTo(32, 86, 32, 38); g.closePath(); }
    if (kind === 'cash') { g.font = '900 78px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.strokeText('$', 64, 68); g.fillText('$', 64, 68); }
    else { g.fill(); g.stroke(); }
    if (kind === 'shield') { g.beginPath(); g.moveTo(64, 36); g.lineTo(64, 96); g.strokeStyle = K.shield.css; g.lineWidth = 5; g.stroke(); }
  });
}
function looks(){
  vA = new V3(); dummy = new T.Object3D();
  // the beam: a tall column of light, fading out upwards
  const fade = canvasTex(4, 128, (g) => { const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.6, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); g.fillStyle = gr; g.fillRect(0, 0, 4, 128); });
  GEO.beam = new T.CylinderGeometry(0.45, 0.85, 34, 14, 1, true); GEO.beam.translate(0, 17, 0);
  GEO.ring = new T.TorusGeometry(1.75, 0.13, 6, 32);
  const glow = canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
  MAT.glowTex = glow;
  for (const k of ['repair', 'nitro', 'shield', 'cash']) {
    const c = K[k].col;
    MAT['beam_' + k] = new T.MeshBasicMaterial({ color: c, map: fade, transparent: true, opacity: 0.5, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
    MAT['ring_' + k] = new T.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false });
    MAT['badge_' + k] = new T.SpriteMaterial({ map: badge(k), transparent: true, depthWrite: false, toneMapped: false });
    MAT['glow_' + k] = new T.SpriteMaterial({ map: glow, color: c, transparent: true, opacity: 0.35, blending: T.AdditiveBlending, depthWrite: false });
  }
  // cash bundles: green notes with a paper band (one instanced mesh)
  const note = canvasTex(128, 64, (g) => {
    g.fillStyle = '#4f9b45'; g.fillRect(0, 0, 128, 64); g.strokeStyle = '#2d6a2a'; g.lineWidth = 6; g.strokeRect(3, 3, 122, 58);
    g.fillStyle = '#8fd07c'; g.beginPath(); g.ellipse(64, 32, 22, 18, 0, 0, TAU); g.fill();
    g.fillStyle = '#2d6a2a'; g.font = '900 30px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('$', 64, 34);
    g.fillStyle = '#f4ecd2'; g.fillRect(16, 0, 12, 64); g.fillRect(100, 0, 12, 64);
  });
  GEO.bill = new T.BoxGeometry(1.25, 0.5, 0.66);
  MAT.bill = new T.MeshLambertMaterial({ map: note, emissive: 0x3c8a34, emissiveMap: note, emissiveIntensity: 0.35 });
  S.bills = new T.InstancedMesh(GEO.bill, MAT.bill, 96); S.bills.count = 0; S.bills.frustumCulled = false; HX.scene.add(S.bills);
  // the ramp: yellow and black chevrons up both slopes, dark sides
  const tex = canvasTex(256, 256, (g) => {
    g.fillStyle = '#ffcf2e'; g.fillRect(0, 0, 256, 192);
    g.fillStyle = '#1c1c1e';
    for (let k = -4; k < 8; k++) { g.beginPath(); const y = k * 48; g.moveTo(0, y); g.lineTo(128, y + 48); g.lineTo(256, y); g.lineTo(256, y + 24); g.lineTo(128, y + 72); g.lineTo(0, y + 24); g.closePath(); g.fill(); }
    g.fillStyle = '#3a3c40'; g.fillRect(0, 192, 256, 64); g.fillStyle = '#ffcf2e'; g.fillRect(0, 192, 256, 10);
  });
  tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
  MAT.ramp = new T.MeshLambertMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0 });
  GEO.ramp = rampGeo();
  S.rampMesh = new T.InstancedMesh(GEO.ramp, MAT.ramp, RAMP_MAX); S.rampMesh.count = 0; S.rampMesh.frustumCulled = false;
  S.rampMesh.castShadow = false; S.rampMesh.receiveShadow = true; HX.scene.add(S.rampMesh);
  // the shield bubble: a rim of light (bright at the edges, clear in the middle)
  MAT.shield = new T.ShaderMaterial({
    uniforms: { col: { value: new T.Color(K.shield.col) }, a: { value: 1 }, t: { value: 0 } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vY; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vY = position.y; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 col; uniform float a; uniform float t; varying vec3 vN; varying vec3 vV; varying float vY; void main(){ float f = 1.0 - abs(dot(vN, vV)); f = pow(f, 2.2); float band = 0.25 * smoothstep(0.92, 1.0, sin(vY * 9.0 - t * 5.0)); gl_FragColor = vec4(col, (0.05 + f * 0.8 + band) * a); }',
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide
  });
  GEO.bubble = new T.SphereGeometry(1, 24, 16);
  // nitro: blue-white flames out of the back
  // (bright at the nozzle, fading to nothing at the tip: additive, so black is clear)
  const flameTex = canvasTex(8, 64, (g) => { const gr = g.createLinearGradient(0, 0, 0, 64); gr.addColorStop(0, '#000000'); gr.addColorStop(0.55, '#606060'); gr.addColorStop(1, '#ffffff'); g.fillStyle = gr; g.fillRect(0, 0, 8, 64); });
  MAT.flame = new T.MeshBasicMaterial({ color: 0x3f8cff, map: flameTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false });
  MAT.flameCore = new T.MeshBasicMaterial({ color: 0xcfe8ff, map: flameTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, toneMapped: false });
  // (the cone's point backwards, its wide end at the exhaust)
  GEO.flame = new T.ConeGeometry(0.26, 1.7, 12, 1, true); GEO.flame.rotateX(Math.PI / 2); GEO.flame.translate(0, 0, 0.85);
  GEO.flameCore = new T.ConeGeometry(0.13, 0.95, 10, 1, true); GEO.flameCore.rotateX(Math.PI / 2); GEO.flameCore.translate(0, 0, 0.47);
}
// the kicker: up a slope, a short top, down a slope; x across, z along, y up
function rampGeo(){
  const w = RW / 2, z0 = -RHALF, z1 = -RT / 2, z2 = RT / 2, z3 = RHALF, H = RH;
  const p = [], uv = [];
  const quad = (a, b, c, d, ua, ub, uc, ud) => { p.push(...a, ...b, ...c, ...a, ...c, ...d); uv.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud); };
  const V = 0.25;      // (the chevrons use the texture's top three quarters: v 0.25..1)
  quad([-w, 0, z0], [w, 0, z0], [w, H, z1], [-w, H, z1], [0, V], [1, V], [1, 1], [0, 1]);
  quad([-w, H, z1], [w, H, z1], [w, H, z2], [-w, H, z2], [0, 0.95], [1, 0.95], [1, 1], [0, 1]);
  quad([w, 0, z3], [-w, 0, z3], [-w, H, z2], [w, H, z2], [0, V], [1, V], [1, 1], [0, 1]);
  // the sides (dark, a yellow edge along the top)
  for (const sx of [-w, w]) {
    const s = sx < 0 ? -1 : 1, A = [sx, 0, z0], B = [sx, H, z1], C = [sx, H, z2], D = [sx, 0, z3];
    const tri = (a, b, c, ua, ub, uc) => { if (s > 0) { p.push(...a, ...b, ...c); uv.push(...ua, ...ub, ...uc); } else { p.push(...a, ...c, ...b); uv.push(...ua, ...uc, ...ub); } };
    tri(A, C, B, [0.1, 0.05], [0.6, 0.22], [0.4, 0.22]);
    tri(A, D, C, [0.1, 0.05], [0.9, 0.05], [0.6, 0.22]);
  }
  // every triangle above is wound the wrong way round (its face points into the ramp), so with a front-side
  // material you saw into the ramp from outside: turn each one over (vertices 2 and 3 swap, uvs with them)
  for (let i = 0; i < p.length; i += 9) for (let k = 0; k < 3; k++) { const t = p[i + 3 + k]; p[i + 3 + k] = p[i + 6 + k]; p[i + 6 + k] = t; }
  for (let i = 0; i < uv.length; i += 6) for (let k = 0; k < 2; k++) { const t = uv[i + 2 + k]; uv[i + 2 + k] = uv[i + 4 + k]; uv[i + 4 + k] = t; }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// ================================================================ ramps: where they are (pure: the same on every page)
function hashStr(s, seed){ let h = 2166136261 ^ seed; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
function rampOf(e){
  if (e._ramp !== undefined) return e._ramp;
  e._ramp = null;
  if (e.dead || e.bridge || e.len < 40) return null;
  const st = e.style, p = st === 'hw' ? 0.24 : st === 'av' ? 0.15 : st === 'st' ? 0.08 : 0;
  if (!p) return null;
  let ax = Math.round(e.a.x * 10), az = Math.round(e.a.z * 10), bx = Math.round(e.b.x * 10), bz = Math.round(e.b.z * 10);
  if (ax > bx || (ax === bx && az > bz)) { const tx = ax, tz = az; ax = bx; az = bz; bx = tx; bz = tz; }
  const key = ax + ',' + az + ',' + bx + ',' + bz, seed = (HX.ENDLESS && HX.ENDLESS.seed) || 1;
  if (hashStr(key, seed) >= p) return null;
  const ux = (bx - ax) / 10 / e.len, uz = (bz - az) / 10 / e.len, t = 0.42 + hashStr(key + 'm', seed) * 0.16;
  const x = ax / 10 + (bx - ax) / 10 * t, z = az / 10 + (bz - az) / 10 * t;
  // dry under it and where it lands, either way
  if (HX.waterAt) for (const d of [0, 25, -25, 45, -45]) if (HX.waterAt(x + ux * d, z + uz * d)) return null;
  e._ramp = { key, x, z, ux, uz, e, y: 0 };
  return e._ramp;
}
function viewPts(){
  const out = [];
  for (const v of G().views || []) if (v.p && v.p.cam) out.push(v.p.cam.position);
  if (!out.length) for (const p of G().players) out.push((p.car || p).pos);
  return out;
}
// every second: the ramps near the cameras (instanced: at most RAMP_MAX), and a grid of them for the cars
function rampsTick(){
  const pts = viewPts(); if (!pts.length) return;
  const near = [];
  for (const e of HX.roads.edges) {
    if (e.dead || e.style === 'co' || e.style === 'cl' || e.style === 'sb' || e.len < 40) continue;
    const mx = (e.a.x + e.b.x) / 2, mz = (e.a.z + e.b.z) / 2;
    let d = Infinity; for (const q of pts) d = Math.min(d, Math.abs(mx - q.x) + Math.abs(mz - q.z));
    if (d > RAMP_VIS * 1.3) continue;
    const r = rampOf(e); if (!r) continue;
    r.d = d; near.push(r);
  }
  near.sort((a, b) => a.d - b.d);
  if (near.length > RAMP_MAX) near.length = RAMP_MAX;
  const sig = near.map((r) => r.key).sort().join('|');
  S.ramps = near; S.rampGrid.clear(); S.rampByKey.clear();
  for (const r of near) {
    S.rampByKey.set(r.key, r);
    const k = Math.floor(r.x / 32) + ',' + Math.floor(r.z / 32);
    let l = S.rampGrid.get(k); if (!l) S.rampGrid.set(k, l = []); l.push(r);
  }
  if (sig === S.rampSig) return;
  S.rampSig = sig;
  const m = S.rampMesh;
  near.forEach((r, i) => { dummy.position.set(r.x, 0.02, r.z); dummy.rotation.set(0, Math.atan2(r.ux, r.uz), 0); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); });
  m.count = near.length; m.instanceMatrix.needsUpdate = true;
}
function rampNear(x, z){
  const i0 = Math.floor(x / 32), j0 = Math.floor(z / 32);
  let best = null, bd = Infinity;
  for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
    const l = S.rampGrid.get(i + ',' + j); if (!l) continue;
    for (const r of l) { const d = hyp(r.x - x, r.z - z); if (d < bd) { bd = d; best = r; } }
  }
  return best && bd < RHALF + 3 ? best : null;
}
const rampH = (s) => { const a = Math.abs(s); return a <= RT / 2 ? RH : a >= RHALF ? 0 : RH * (RHALF - a) / RS; };

// ================================================================ ramps: up, and off (every page, every car: the page that moves a car
// flies it, the other just shows the same flight)
function rampCars(dt){
  for (const c of HX.cars) {
    if (c.air || c.carried || !c.v || (c.pos.y || 0) < -0.3) continue;
    if ((c.hopY || 0) > 0.3 || c.hopV > 0) { c.rampK = null; continue; }
    const r = rampNear(c.pos.x, c.pos.z);
    let on = false;
    if (r) {
      const dx = c.pos.x - r.x, dz = c.pos.z - r.z, s = dx * r.ux + dz * r.uz, q = Math.abs(dx * r.uz - dz * r.ux);
      if (q < RW / 2 + 0.2 && Math.abs(s) < RHALF) {
        on = true;
        // how fast along the ramp, and which way
        const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
        let vx = fx * (c.speed || 0), vz = fz * (c.speed || 0);
        if (!c.remote && c.ph) { vx = c.ph.vx; vz = c.ph.vz; }
        const va = vx * r.ux + vz * r.uz, up = Math.abs(s) > RT / 2 && Math.sign(va) === -Math.sign(s);
        const h = rampH(s), g = c.v.group;
        if (g.rotation.order !== 'YXZ') g.rotation.order = 'YXZ';
        if (up || c.rampK !== r.key || Math.abs(va) < 9) {
          // climbing (or crawling over it): the car rides the slope, nose up
          if (!up && c.rampK === r.key && Math.abs(va) < 9) { /* rolling down the far side, slowly */ }
          c.rampK = r.key; c.rampVa = va;
          c.pos.y = h; c.prev.y = h; g.position.y = h;
          const slope = Math.atan2(RH, RS) * (Math.abs(s) <= RT / 2 ? 0 : 1) * (up ? 1 : -1);
          g.rotation.x = slope * (c.speed < 0 ? -1 : 1);
        } else {
          // over the top at speed: off it goes
          launch(c, Math.abs(va), h);
        }
      }
    }
    if (!on && c.rampK) {
      // off the end of it at a crawl, or round the side: back on the road
      c.rampK = null;
      if (!(c.hopY > 0)) { c.pos.y = 0; c.prev.y = 0; c.v.group.position.y = 0; c.v.group.rotation.x = 0; }
    }
  }
}
function launch(c, va, h){
  const vy = clamp(va * LAUNCH, 4.5, VY_MAX);
  c.hopY = Math.max(0.35, h); c.hopV = vy; c.hopG = RAMP_G; c.hopRamp = true; c.hopAir = 0; c.rampK = null;
  c.jump = { over: new Set(), river: false, t0: HX.time };
  S.stats.launches++;
  const mine = localDriver(c);
  if (mine || nearView(c.pos.x, c.pos.z) < 60) {
    try { HX.noise(0.5, { vol: mine ? 0.32 : 0.15, freq: 700, type: 'bandpass', q: 0.7 }); HX.tone(140, 0.35, { type: 'sawtooth', vol: mine ? 0.08 : 0.04, slide: 260 }); } catch (e) { /* no sound */ }
  }
  // a big one: slow motion while it rises (not online: both pages share the clock)
  if (mine && !G().net && vy >= 10.5 && S.slowCd <= 0) { S.slow = { c, k: 1 }; S.slowCd = 7; S.stats.slowmo++; }
}
function nearView(x, z){ let b = Infinity; for (const q of viewPts()) b = Math.min(b, hyp(q.x - x, q.z - z)); return b; }
// in the air: over the cops? over water?
function airTick(){
  for (const p of G().players) {
    const c = p.car; if (!c || !c.jump || !c.hopRamp || p.seat !== 0) continue;
    if ((c.hopY || 0) > 1.6) for (const o of HX.cars) {
      if (o === c || c.jump.over.has(o.id) || !(o.siren || (o.ai && o.ai.pol)) || (o.pos.y || 0) > 1) continue;
      if (hyp(o.pos.x - c.pos.x, o.pos.z - c.pos.z) < 3.2) c.jump.over.add(o.id);
    }
    if (!c.jump.river && HX.waterAt && HX.waterAt(c.pos.x, c.pos.z)) c.jump.river = true;
  }
}
// slow motion: down to half speed while the car rises, back to normal past the top
function slowTick(rdt){
  const s = S.slow;
  S.slowCd = Math.max(0, S.slowCd - rdt);
  if (!s) return;
  const g = G(), stop = g.phase !== 'play' || g.paused || g.net || !s.c.hopRamp;
  const want = stop || s.c.hopV < 0 ? 1 : 0.5;
  s.k += (want - s.k) * Math.min(1, rdt * (want < s.k ? 10 : 6));
  if (want === 1 && s.k > 0.985) { s.k = 1; S.slow = null; }
  if (HX.SLOW) HX.SLOW.set('ramp', s.k); else HX.timeScale = s.k;        // (js/juice.js runs the game at the slowest asked)
}

// ================================================================ pickups: placing them (the host)
function viewers(){
  const out = [];
  for (const p of G().players) {
    if (p.down) continue;
    const o = p.car || p, sp = p.car ? Math.abs(p.car.speed || 0) : 0;
    const h = p.car ? p.car.h + (p.car.speed < 0 ? Math.PI : 0) : (p.yaw || 0);
    out.push({ x: o.pos.x, z: o.pos.z, fx: -Math.sin(h), fz: -Math.cos(h), moving: sp > 4 });
  }
  return out;
}
function spot(minLen, nearD, farD){
  const E = HX.roads.edges, V = viewers(); if (!E.length || !V.length) return null;
  for (let tries = 0; tries < 60; tries++) {
    const e = E[Math.floor(Math.random() * E.length)];
    if (!e || e.dead || e.bridge || e.len < minLen) continue;
    const mx = (e.a.x + e.b.x) / 2, mz = (e.a.z + e.b.z) / 2;
    let bd = Infinity, ahead = 0;
    for (const v of V) { const d = hyp(mx - v.x, mz - v.z); if (d < bd) { bd = d; ahead = v.moving ? ((mx - v.x) * v.fx + (mz - v.z) * v.fz) / Math.max(1, d) : 0.6; } }
    if (bd < nearD || bd > farD) continue;
    if (ahead < 0.2 && Math.random() < 0.85) continue;          // mostly ahead of where you're going
    let crowd = false;
    for (const it of S.list) if (hyp(it.x - mx, it.z - mz) < 45) { crowd = true; break; }
    if (crowd) continue;
    if (HX.waterAt && HX.waterAt(mx, mz)) continue;
    return e;
  }
  return null;
}
function lanePt(e, t, side){
  const ux = (e.b.x - e.a.x) / e.len, uz = (e.b.z - e.a.z) / e.len, off = (e.lane || 3) * side;
  return { x: e.a.x + ux * e.len * t - uz * off, z: e.a.z + uz * e.len * t + ux * off, ux: ux * side, uz: uz * side };
}
function chooseKind(){
  const lv = level();
  let dmg = 0;
  for (const p of G().players) if (p.car && !p.car.wreck && p.car.maxHp) dmg = Math.max(dmg, 1 - p.car.hp / p.car.maxHp);
  const w = { repair: 0.35 + dmg * 3.4, nitro: 0.8, shield: 0.45 + lv * 0.08, cash: 0.8 };
  for (const it of S.list) if (w[it.kind] !== undefined) w[it.kind] /= 1.8;      // (a mix: fewer of what's already out)
  let sum = 0; for (const k in w) sum += w[k];
  let r = Math.random() * sum;
  for (const k in w) { r -= w[k]; if (r <= 0) return k; }
  return 'cash';
}
function add(kind, x, y, z, o){
  const it = Object.assign({ id: ++S.id, kind, x, y: y || 0, z, age: 0 }, o || {});
  S.list.push(it); S.byId.set(it.id, it); S.stats.spawned++;
  show(it);
  return it;
}
function drop(it){
  const i = S.list.indexOf(it); if (i >= 0) S.list.splice(i, 1);
  S.byId.delete(it.id); hide(it);
  if (it.arc !== undefined) { const a = S.arcs.get(it.arc); if (a) { a.left--; if (a.left <= 0) S.arcs.delete(it.arc); } }
  if (it.trail && !S.list.some((q) => q.trail === it.trail)) S.trails.delete(it.trail);
}
function spawnTick(){
  const V = viewers(); if (!V.length || (HX.PICKUPS && HX.PICKUPS.noSpawn)) return;
  // far behind, or left too long: gone
  for (const it of S.list.slice()) {
    let d = Infinity; for (const v of V) d = Math.min(d, hyp(it.x - v.x, it.z - v.z));
    if (d > GONE || it.age > 150) drop(it);
  }
  const powers = S.list.filter((i) => i.kind !== 'bill').length;
  if (powers < MAXP) {
    const e = spot(24, NEAR, FAR);
    if (e) { const q = lanePt(e, rand(0.3, 0.7), Math.random() < 0.5 ? -1 : 1); add(chooseKind(), q.x, 0, q.z); }
  }
  const trails = new Set(S.list.filter((i) => i.trail).map((i) => i.trail)).size;
  if (trails < MAXT) {
    const e = spot(50, NEAR, FAR);
    if (e) {
      const side = Math.random() < 0.5 ? -1 : 1, id = ++S.trail, t0 = rand(0.15, 0.3), n = 6;
      S.trails.set(id, { n, by: new Map() });
      for (let k = 0; k < n; k++) { const q = lanePt(e, t0 + k * 6 / e.len, side); add('bill', q.x, 1.0, q.z, { trail: id }); }
    }
  }
  // cash along the flight off the nearest ramps you're heading for
  if (S.arcs.size < MAXA) for (const r of S.ramps) {
    if (S.arcs.has(r.key)) continue;
    let ok = null;
    for (const v of V) {
      const d = hyp(r.x - v.x, r.z - v.z); if (d < 60 || d > 230) continue;
      const ah = ((r.x - v.x) * v.fx + (r.z - v.z) * v.fz) / d; if (ah < 0.75 || !v.moving) continue;
      ok = v; break;
    }
    if (!ok) continue;
    // which way you'll go over it: away from you
    const sg = (r.x - ok.x) * r.ux + (r.z - ok.z) * r.uz > 0 ? 1 : -1, ux = r.ux * sg, uz = r.uz * sg;
    const vf = 28, vy = vf * LAUNCH, n = 5;
    S.arcs.set(r.key, { left: n });
    for (let k = 0; k < n; k++) {
      const x = RHALF * 0.2 + 7 + k * 6.5, t = x / vf, y = RH + vy * t - 0.5 * RAMP_G * t * t + 0.9;
      add('bill', r.x + ux * x, Math.max(1, y), r.z + uz * x, { arc: r.key, air: 1 });
    }
    break;
  }
}

// ================================================================ pickups: driving through them (the host decides)
function collectTick(){
  const g = G();
  for (const p of g.players) {
    if (p.down) continue;
    const c = p.car, o = c || p;
    if (c && (c.wreck || c.air)) continue;
    const y = (o.pos.y || 0) + (c ? 0.8 : 1.0);
    for (const it of S.list.slice()) {
      const bill = it.kind === 'bill';
      if (!c && (it.kind === 'nitro' || it.kind === 'shield')) continue;      // (those need a car)
      const r = bill ? (c ? 2.7 : 1.3) : (c ? 3.4 : 1.6), dx = it.x - o.pos.x, dz = it.z - o.pos.z;
      if (Math.abs(dx) > r || Math.abs(dz) > r || dx * dx + dz * dz > r * r) continue;
      if (Math.abs((bill ? it.y : 1.0) - y) > (bill ? 2.3 : 2.6)) continue;
      take(it, p);
    }
  }
}
function take(it, p){
  const c = p.car, lv = level(), k = it.kind;
  S.stats.taken[k]++;
  if (k === 'cash' || k === 'bill') S.run.cash++; else S.run.powers++;
  if (k === 'repair' && c) c.hp = Math.min(c.maxHp, c.hp + c.maxHp * 0.55);
  else if (k === 'nitro') { c.nitroT = K.nitro.t; c.nitroNew = true; }
  else if (k === 'shield') c.shieldT = K.shield.t;
  else if (k === 'cash' && HX.RUN) HX.RUN.award(30 + 20 * lv, 'Cash');
  else if (k === 'bill' && HX.RUN) {
    const pts = (5 + 2 * lv) * (it.air ? 2 : 1);
    HX.RUN.award(pts, '', null, { plain: true, silent: true });
    const q = S.pend.get(p.idx) || { n: 0, pts: 0, t: 0 }; q.n++; q.pts += pts; q.t = 0.8; S.pend.set(p.idx, q);
    if (it.trail) {
      const tr = S.trails.get(it.trail);
      if (tr) { tr.by.set(p.idx, (tr.by.get(p.idx) || 0) + 1); if (tr.by.get(p.idx) === tr.n) { HX.RUN.award(25 + 10 * lv, 'Whole cash trail'); S.trails.delete(it.trail); } }
    }
  }
  grant(p, k, c ? c.id : -1);
  drop(it);
}
// what this page shows and does for a pickup: a chime, a toast, patching up the crew (each page keeps its own
// players' health)
function grant(p, kind, cid){
  const g = { seq: ++S.gseq, idx: p.idx, kind, cid };
  S.grants.push(g); if (S.grants.length > 24) S.grants.shift();
  applyGrant(g);
}
function applyGrant(g){
  const gg = G(), p = gg.players[g.idx]; if (!p) return;
  const k = g.kind;
  if (k === 'repair') {
    // the crew in that car (or the one on foot) patched up
    for (const q of gg.players) if ((q === p || (g.cid >= 0 && q.car && q.car.id === g.cid)) && (isLocal(q) || (q.bot && gg.host)) && !q.down) q.hp = Math.min(q.maxHp || 100, q.hp + 50);
  }
  // the chime and the toast: for whoever picked it up, and whoever rode along
  const me = isLocal(p) ? p : gg.players.find((q) => isLocal(q) && g.cid >= 0 && q.car && q.car.id === g.cid);
  if (!me) return;
  if (k !== 'bill') { try { HX.toastFor(me, K[k].name, k === 'nitro' ? 'Six seconds of rocket' : k === 'shield' ? 'Nothing can hurt the car for ten seconds' : k === 'repair' ? 'The car is patched up' : ''); } catch (e) { /* nothing */ } }
  try {
    if (k === 'bill') HX.tone(1180 + Math.random() * 240, 0.08, { type: 'triangle', vol: 0.07 });
    else if (k === 'cash') HX.sfx.cash();
    else if (k === 'repair') [523, 784, 1046].forEach((f, i) => HX.tone(f, 0.14, { type: 'triangle', vol: 0.1, delay: i * 0.07 }));
    else if (k === 'shield') { HX.tone(392, 0.5, { type: 'sine', vol: 0.12, slide: 784 }); HX.tone(784, 0.4, { type: 'triangle', vol: 0.06, delay: 0.1, slide: 1568 }); }
    else if (k === 'nitro') { HX.noise(0.7, { vol: 0.4, freq: 1400, type: 'bandpass', q: 0.6 }); HX.tone(220, 0.6, { type: 'sawtooth', vol: 0.08, slide: 880 }); }
  } catch (e) { /* no sound */ }
  // a sparkle round the car
  const o = me.car || me;
  try { HX.burst(vA.set(o.pos.x, (o.pos.y || 0) + 1.2, o.pos.z), k === 'bill' ? 5 : 22, [K[k].col, 0xffffff], k === 'bill' ? 3 : 6, 0.1, 0.6, -4, 0.7); } catch (e) { /* nothing */ }
}
// cash bundles add up quietly; one pop when you stop collecting
function pendTick(dt){
  for (const [idx, q] of S.pend) {
    q.t -= dt; if (q.t > 0) continue;
    S.pend.delete(idx);
    const p = G().players[idx];
    if (HX.RUN && HX.RUN.pop && p) HX.RUN.pop('+' + q.pts + ' Cash' + (q.n > 1 ? ' x' + q.n : ''));
  }
}

// ================================================================ the power-ups' effects on cars (every page)
function carsTick(dt){
  for (const c of HX.cars) {
    if (c.nitroT > 0) c.nitroT = Math.max(0, c.nitroT - dt);
    if (c.shieldT > 0) c.shieldT = Math.max(0, c.shieldT - dt);
    // nitro's shove: on the page that moves the car
    if (c.nitroNew && !c.remote && c.ph) {
      c.nitroNew = false;
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h), along = c.ph.vx * fx + c.ph.vz * fz;
      if (along > -2) { c.ph.vx += fx * 7; c.ph.vz += fz * 7; }
    } else if (c.nitroNew && c.remote) c.nitroNew = false;
    if (c.wreck) { c.nitroT = 0; c.shieldT = 0; }
  }
}
function fxTick(dt){
  const t = HX.time;
  const want = new Set();
  for (const c of HX.cars) if ((c.nitroT > 0 || c.shieldT > 0) && !c.wreck && c.v) want.add(c);
  for (const [c, f] of S.fx) if (!want.has(c) || HX.cars.indexOf(c) < 0) { HX.scene.remove(f.g); f.bubble.material.dispose(); S.fx.delete(c); }
  for (const c of want) {
    let f = S.fx.get(c);
    if (!f) {
      const g = new T.Group(), bubble = new T.Mesh(GEO.bubble, MAT.shield.clone()), flames = [];
      bubble.renderOrder = 4; g.add(bubble);
      for (const s of [-1, 1]) { const a = new T.Mesh(GEO.flame, MAT.flame), b = new T.Mesh(GEO.flameCore, MAT.flameCore); a.renderOrder = b.renderOrder = 4; g.add(a); g.add(b); flames.push([a, b, s]); }
      HX.scene.add(g); f = { g, bubble, flames, flash: 0 }; S.fx.set(c, f);
    }
    const P = c.ph && c.ph.S, hl = P ? P.hl : 2.2, hw = P ? P.hw : 0.95;
    f.g.position.copy(c.v.group.position); f.g.rotation.copy(c.v.group.rotation);
    // the shield: a bubble round the car, blinking out in its last two seconds, flashing when it takes a hit
    const sh = c.shieldT > 0;
    f.bubble.visible = sh && !(c.shieldT < 2 && Math.floor(t * 8) % 2);
    if (sh) {
      f.flash = Math.max(0, f.flash - dt * 3);
      f.bubble.scale.set(hw + 1.0, 1.55, hl + 1.0); f.bubble.position.set(0, 0.9, 0);
      const u = f.bubble.material.uniforms; u.t.value = t; u.a.value = 0.75 + f.flash * 1.5 + Math.sin(t * 9) * 0.05;
    }
    // nitro: two flames out of the back, flickering
    const nos = c.nitroT > 0;
    for (const [a, b, s] of f.flames) {
      a.visible = b.visible = nos;
      if (!nos) continue;
      const k = 0.8 + Math.random() * 0.45 + Math.min(0.5, Math.abs(c.speed || 0) / 60);
      a.position.set(s * hw * 0.45, 0.45, hl - 0.1); b.position.copy(a.position);
      a.scale.set(1, 1, k); b.scale.set(1, 1, k * 0.9);
    }
    if (nos && Math.random() < 0.5 && HX.CHAOS && HX.CHAOS.fx && nearView(c.pos.x, c.pos.z) < 80) {
      const fx = -Math.sin(c.h), fz = -Math.cos(c.h);
      HX.CHAOS.fx.puff(c.pos.x - fx * (hl + 0.8), (c.pos.y || 0) + 0.5, c.pos.z - fz * (hl + 0.8), -fx * 2, 0.4, -fz * 2, 0.4, 1.6, 0.45, 0x9fcfff, 0.35, 0);
    }
  }
}

// ================================================================ the pickups' looks (every page)
function show(it){
  if (it.kind === 'bill' || S.vis.has(it.id)) return;
  const g = new T.Group();
  const beam = new T.Mesh(GEO.beam, MAT['beam_' + it.kind]); beam.renderOrder = 3;
  const ring = new T.Mesh(GEO.ring, MAT['ring_' + it.kind]); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.12; ring.renderOrder = 3;
  const glow = new T.Sprite(MAT['glow_' + it.kind]); glow.scale.setScalar(4.2); glow.position.y = 2.1; glow.renderOrder = 3;
  const b = new T.Sprite(MAT['badge_' + it.kind]); b.scale.setScalar(2.2); b.position.y = 2.1; b.renderOrder = 5;
  g.add(beam); g.add(ring); g.add(glow); g.add(b);
  g.position.set(it.x, it.y || 0, it.z);
  HX.scene.add(g);
  S.vis.set(it.id, { g, b, glow, ring, beam, ph: Math.random() * TAU });
}
function hide(it){ const v = S.vis.get(it.id); if (v) { HX.scene.remove(v.g); S.vis.delete(it.id); } }
function visTick(dt){
  const t = HX.time;
  for (const [, v] of S.vis) {
    const y = 2.1 + Math.sin(t * 2.6 + v.ph) * 0.25;
    v.b.position.y = y; v.glow.position.y = y;
    v.ring.rotation.z += dt * 1.8; const s = 1 + Math.sin(t * 4 + v.ph) * 0.06; v.ring.scale.set(s, s, s);
  }
  // the cash bundles
  const m = S.bills; let n = 0;
  for (const it of S.list) {
    if (it.kind !== 'bill' || n >= 96) continue;
    dummy.position.set(it.x, it.y + Math.sin(t * 3 + it.id) * 0.15, it.z);
    dummy.rotation.set(0.25, t * 2.2 + it.id * 0.7, 0); dummy.scale.setScalar(it.air ? 1.25 : 1);
    dummy.updateMatrix(); m.setMatrixAt(n++, dummy.matrix);
  }
  m.count = n; m.instanceMatrix.needsUpdate = true;
  // the ramps' stripes glow a little (more at night: you'd never see them otherwise)
  MAT.ramp.emissiveIntensity = 0.16 + clamp((HX.night || 0) * 0.35, 0, 0.35);
}

// ================================================================ the HUD: what's on, how long it has left
function chipsTick(){
  for (const p of G().players) {
    if (!isLocal(p) || !p.hud || !p.hud.el) continue;
    let el = S.chips.get(p);
    if (!el) { el = document.createElement('div'); el.className = 'pkChips'; p.hud.el.appendChild(el); S.chips.set(p, el); el._h = ''; }
    const c = p.car, on = running() && c && G().phase === 'play';
    let h = '';
    if (on) {
      for (const k of ['nitro', 'shield']) {
        const left = c[k + 'T'] || 0; if (left <= 0) continue;
        const pct = Math.round(left / K[k].t * 100);
        h += '<div class="pkChip" style="--c:' + K[k].css + '"><b>' + (k === 'nitro' ? 'NITRO' : 'SHIELD') + '</b><i><u style="width:' + pct + '%"></u></i></div>';
      }
    }
    if (h !== el._h) { el._h = h; el.innerHTML = h; el.style.display = h ? 'flex' : 'none'; }
  }
}

// ================================================================ online: the host sends the list, the timers and the pickups
function netWrite(hx, x){
  if (!running() && !S.list.length) return;
  const pc = [];
  for (const p of G().players) { const c = p.car; if (c && (c.nitroT > 0 || c.shieldT > 0) && !pc.some((q) => q[0] === c.id)) pc.push([c.id, r1(c.nitroT || 0), r1(c.shieldT || 0)]); }
  x.pk = { l: S.list.map((i) => [i.id, KINDS.indexOf(i.kind), r1(i.x), r1(i.y), r1(i.z), i.air ? 1 : 0]), c: pc, g: S.grants.filter((g) => g.seq > S.gseq - 12).map((g) => [g.seq, g.idx, KINDS.indexOf(g.kind), g.cid]) };
}
function netRead(hx, x){
  const d = x.pk; if (!d) { if (S.list.length && !G().host) clearAll(); return; }
  const seen = new Set();
  for (const [id, ki, px, py, pz, air] of d.l || []) {
    seen.add(id);
    let it = S.byId.get(id);
    if (!it) { it = { id, kind: KINDS[ki] || 'cash', x: px, y: py, z: pz, air: !!air, age: 0 }; S.list.push(it); S.byId.set(id, it); show(it); }
  }
  for (const it of S.list.slice()) if (!seen.has(it.id)) { const i = S.list.indexOf(it); S.list.splice(i, 1); S.byId.delete(it.id); hide(it); }
  for (const [cid, nt, st] of d.c || []) {
    const c = HX.cars.find((q) => q.id === cid); if (!c) continue;
    if (nt > (c.nitroT || 0) + 0.6) c.nitroNew = true;
    if (Math.abs(nt - (c.nitroT || 0)) > 0.4) c.nitroT = nt;
    if (Math.abs(st - (c.shieldT || 0)) > 0.4) c.shieldT = st;
  }
  for (const [seq, idx, ki, cid] of d.g || []) {
    if (seq <= S.gseen) continue;
    S.gseen = seq;
    const p = G().players[idx]; if (!p) continue;
    const g = { seq, idx, kind: KINDS[ki], cid }; applyGrant(g);
    const mine = isLocal(p) || G().players.some((q) => isLocal(q) && cid >= 0 && q.car && q.car.id === cid);
    if (mine && g.kind === 'bill') { const q = S.pend.get(idx) || { n: 0, pts: 0, t: 0 }; q.n++; q.pts += 5 + 2 * level(); q.t = 0.8; S.pend.set(idx, q); }
  }
}

function clearAll(){
  for (const it of S.list.slice()) hide(it);
  S.list.length = 0; S.byId.clear(); S.arcs.clear(); S.trails.clear(); S.pend.clear(); S.grants.length = 0; S.gseen = 0; S.spawnT = 0.5;
  if (S.bills) S.bills.count = 0;
  for (const c of HX.cars) { c.nitroT = 0; c.shieldT = 0; c.nitroNew = false; c.rampK = null; c.jump = null; }
  for (const [, f] of S.fx) { HX.scene.remove(f.g); f.bubble.material.dispose(); }
  S.fx.clear();
  if (S.slow) { S.slow = null; if (HX.SLOW) HX.SLOW.set('ramp', 1); else HX.timeScale = 1; }
}

window.HeistPickups = {
  init(hx){
    HX = hx; T = hx.THREE; V3 = hx.V3 || T.Vector3;
    if (!hx.endless) return;
    looks();
    const st = document.createElement('style');
    st.textContent = '.pkChips{position:absolute;left:14px;bottom:104px;display:none;flex-direction:column;gap:5px;pointer-events:none;z-index:6}' +
      '.pkChip{display:flex;align-items:center;gap:8px;background:rgba(18,20,26,.72);border-radius:9px;padding:5px 10px;font:800 12px/1 system-ui,sans-serif;letter-spacing:.06em;color:var(--c);box-shadow:0 0 0 2px var(--c) inset}' +
      '.pkChip i{display:block;width:90px;height:7px;border-radius:4px;background:rgba(255,255,255,.15);overflow:hidden}.pkChip u{display:block;height:100%;background:var(--c);text-decoration:none}' +
      'body.touch .pkChips{bottom:auto;top:222px}';
    document.head.appendChild(st);
    HX.PICKUPS = {
      get list(){ return S.list; }, get ramps(){ return S.ramps; }, stats: S.stats, run: S.run, K, RH, RHALF, RW, noSpawn: false,      // (noSpawn: none placed, for staged tests)
      place: (kind, x, z, y) => add(kind, x, y === undefined ? (kind === 'bill' ? 1 : 0) : y, z),
      give(c, kind){ const p = G().players.find((q) => q.car === c) || G().players[0]; const it = add(kind, c.pos.x, kind === 'bill' ? 1 : 0, c.pos.z); take(it, p); },
      rampNear, rampOf, launch, clear: clearAll,
      get slow(){ return S.slow ? S.slow.k : 1; },
      debug: { S, spawnTick, rampsTick, chooseKind }
    };
    // landing: points for the air, the cops under you and the river
    HX.on('land', (d) => {
      const c = d && d.c; if (!c || !d.ramp) return;
      const j = c.jump; c.jump = null;
      if (!G().host || !running()) return;
      const p = G().players.find((q) => q.car === c && q.seat === 0); if (!p) return;
      S.stats.jumps++; S.run.jumps++; S.stats.bestAir = Math.max(S.stats.bestAir, d.air);
      if (d.air >= 0.7) HX.RUN.award(Math.round(15 + d.air * 55), d.air >= 1.6 ? 'Huge air!' : 'Big air');
      if (j && j.over.size) { S.stats.over += j.over.size; HX.RUN.award(60 * j.over.size, j.over.size > 1 ? 'Flew over ' + j.over.size + ' cops' : 'Flew over the cops'); }
      if (j && j.river && !(HX.waterAt && HX.waterAt(c.pos.x, c.pos.z))) HX.RUN.award(150, 'Jumped the river!');
    });
    // a shielded car hitting another hurts the other one all the more
    HX.on('crash', (d) => {
      if (!G().host || !d || d.impact < 7) return;
      for (const [a, b] of [[d.a, d.b], [d.b, d.a]]) {
        if (!a || !b || !(a.shieldT > 0) || (b.shieldT > 0) || !playerCar(a) || playerCar(b) || b.wreck) continue;
        S.stats.bashes++;
        HX.carHurt(b, d.impact * 4 + 30);
        const f = S.fx.get(a); if (f) f.flash = 1;
      }
    });
    HX.on('shielded', (d) => { const f = d && S.fx.get(d.c); if (f) f.flash = 1; if (d && localDriver(d.c)) { try { HX.tone(1400, 0.12, { type: 'sine', vol: 0.06, slide: 700 }); } catch (e) { /* nothing */ } } });
    HX.on('menu', clearAll);
    HX.on('start', () => { clearAll(); S.run.jumps = 0; S.run.powers = 0; S.run.cash = 0; });
  },
  frame(hx, dt){
    if (!HX || !HX.endless || !S.rampMesh) return;
    try {
      const g = G(), rdt = Math.min(dt || 0, 0.1);
      slowTick(rdt);
      S.rampT -= rdt; if (S.rampT <= 0) { S.rampT = 1; rampsTick(); }
      S.rampMesh.visible = g.phase !== 'menu';
      if (g.phase === 'menu') return;
      const sdt = rdt * (HX.timeScale === undefined ? 1 : HX.timeScale);
      if (!g.paused) { rampCars(sdt); airTick(); carsTick(sdt); }
      visTick(rdt); fxTick(rdt); chipsTick(); pendTick(rdt);
      if (g.phase !== 'play' || g.paused || !running()) return;
      if (!g.host) return;
      for (const it of S.list) it.age += sdt;
      S.spawnT -= sdt; if (S.spawnT <= 0) { S.spawnT = 0.4; spawnTick(); }
      collectTick();
    } catch (e) { if (S.err++ < 20) console.error('HeistPickups', e); }
  },
  minimap(hx, x, toPx){
    if (!HX || !HX.endless || !S.rampMesh) return;
    x.save();
    // ramps: short yellow bars along the road
    x.strokeStyle = '#ffcf2e'; x.lineWidth = 3; x.lineCap = 'round';
    for (const r of S.ramps) {
      const [px, py] = toPx(r.x, r.z); if (hyp(px - 75, py - 75) > 70) continue;
      const [qx, qy] = toPx(r.x + r.ux * 6, r.z + r.uz * 6), dx = qx - px, dy = qy - py, l = Math.hypot(dx, dy) || 1, k = 3.5 / l;
      x.beginPath(); x.moveTo(px - dx * k, py - dy * k); x.lineTo(px + dx * k, py + dy * k); x.stroke();
    }
    for (const it of S.list) {
      const [px, py] = toPx(it.x, it.z); if (hyp(px - 75, py - 75) > 70) continue;
      if (it.kind === 'bill') { x.fillStyle = '#ffe08a'; x.beginPath(); x.arc(px, py, 1.6, 0, TAU); x.fill(); continue; }
      x.fillStyle = K[it.kind].css; x.strokeStyle = '#ffffff'; x.lineWidth = 1.5;
      x.beginPath(); x.arc(px, py, 4, 0, TAU); x.fill(); x.stroke();
    }
    x.restore();
  },
  netWrite, netRead,
  get state(){ return S; }
};
})();
