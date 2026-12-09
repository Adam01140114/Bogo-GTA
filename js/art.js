// Squirrel Heist: light, sky, atmosphere and the time of day.
// window.HeistArt = { init, ready, frame }.  Publishes HX.night (0 day .. 1 night) and HX.timeOfDay (hours)
// every frame and offers HX.setTimeOfDay(hours, holdSeconds) to the other modules.
(function(){
'use strict';

let T = null;                 // THREE
let inited = false;
const A = {
  hour: 17.4, hold: Infinity, // the clock (hours) and how long it stays pinned (seconds)
  fill: null, blobs: null, blobMax: 160,
  keys: [], cur: null, tmp: null,
  sunDir: null, moonDir: null, lightDir: null,
  dummy: null, skyTime: 0
};
const START_HOUR = 16.3;      // a mission starts in warm late afternoon
const MENU_HOUR = 17.55;      // the menu shows golden hour
// A full day is about 12 real minutes; the pretty hours (dawn, golden hour, sunset) go a little slower.
const BASE_RATE = 23.6 / 720;
function rateAt(h){ return ((h >= 16 && h < 20) || (h >= 4.5 && h < 7.5)) ? BASE_RATE * 0.7 : BASE_RATE * 1.25; }

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- the look at each hour (sRGB hex; colours are converted to linear)
// top/mid/bot: sky gradient (bot is the horizon, the fog matches it), sun: sun light colour + intensity (scaled by the
// sun being up), hs/hg/hi: hemisphere sky/ground/intensity, fc/fi: fill light, exp: exposure, fn/ff: fog near/far,
// glow: halo round the sun, cl: cloud colour.
const KEYS = [
  { h: 0.0,  top: 0x0a1430, mid: 0x182b55, bot: 0x2c4470, sun: 0xffc890, si: 0.0, hs: 0x5f78c0, hg: 0x22263a, hi: 0.72, fc: 0xffb070, fi: 0.16, exp: 0.86, fn: 40, ff: 200, glow: 0.10, cl: 0x223258 },
  { h: 4.4,  top: 0x0a1430, mid: 0x182b55, bot: 0x2c4470, sun: 0xffc890, si: 0.0, hs: 0x5f78c0, hg: 0x22263a, hi: 0.72, fc: 0xffb070, fi: 0.16, exp: 0.86, fn: 40, ff: 200, glow: 0.10, cl: 0x223258 },
  { h: 5.5,  top: 0x22356c, mid: 0x76699a, bot: 0xd29486, sun: 0xff9a60, si: 0.5, hs: 0x8894cc, hg: 0x3e3440, hi: 0.88, fc: 0xa8b8ff, fi: 0.2, exp: 0.82, fn: 45, ff: 215, glow: 0.45, cl: 0xc89aa0 },
  { h: 6.6,  top: 0x4f7fc4, mid: 0xe7b9a0, bot: 0xffcf9e, sun: 0xffb070, si: 1.3, hs: 0xb4bfe8, hg: 0x6a5644, hi: 0.86, fc: 0x9fb4ff, fi: 0.24, exp: 0.76, fn: 60, ff: 240, glow: 0.5, cl: 0xffd6bc },
  { h: 8.5,  top: 0x4a8bd8, mid: 0x9fcaea, bot: 0xd9e5ec, sun: 0xfff0d8, si: 1.45, hs: 0xc6dcff, hg: 0x6e7a52, hi: 0.6, fc: 0xa9c2ff, fi: 0.16, exp: 0.72, fn: 70, ff: 260, glow: 0.22, cl: 0xffffff },
  { h: 12.5, top: 0x3d88dc, mid: 0x90c3ea, bot: 0xd6e4ec, sun: 0xfff4e4, si: 1.5, hs: 0xc8dcff, hg: 0x6e7a50, hi: 0.58, fc: 0xa9c2ff, fi: 0.15, exp: 0.7, fn: 72, ff: 265, glow: 0.18, cl: 0xffffff },
  { h: 15.6, top: 0x4688d4, mid: 0xa3c6e4, bot: 0xe6dfcf, sun: 0xffe2b8, si: 1.5, hs: 0xc4d2f0, hg: 0x766c4c, hi: 0.62, fc: 0xa0b6ff, fi: 0.18, exp: 0.72, fn: 68, ff: 255, glow: 0.28, cl: 0xfff6ea },
  { h: 17.4, top: 0x557fc0, mid: 0xe6b994, bot: 0xf6c690, sun: 0xffa95a, si: 1.6, hs: 0xa8b4e0, hg: 0x7a5a3e, hi: 0.86, fc: 0x8ea4ff, fi: 0.3, exp: 0.76, fn: 60, ff: 240, glow: 0.6, cl: 0xffdcb8 },
  { h: 18.5, top: 0x41599a, mid: 0xe08f74, bot: 0xf4a070, sun: 0xff8040, si: 1.15, hs: 0x9a9cd0, hg: 0x664838, hi: 0.95, fc: 0x8e9cff, fi: 0.3, exp: 0.8, fn: 55, ff: 230, glow: 0.8, cl: 0xffac84 },
  { h: 19.3, top: 0x202c64, mid: 0x645888, bot: 0xb87c84, sun: 0xff7050, si: 0.4, hs: 0x7c84c0, hg: 0x3a3040, hi: 0.92, fc: 0xffa070, fi: 0.2, exp: 0.84, fn: 48, ff: 215, glow: 0.4, cl: 0x8a6c8c },
  { h: 20.3, top: 0x0a1430, mid: 0x182b55, bot: 0x2c4470, sun: 0xffc890, si: 0.0, hs: 0x5f78c0, hg: 0x22263a, hi: 0.72, fc: 0xffb070, fi: 0.16, exp: 0.86, fn: 40, ff: 200, glow: 0.10, cl: 0x223258 },
  { h: 24.0, top: 0x0a1430, mid: 0x182b55, bot: 0x2c4470, sun: 0xffc890, si: 0.0, hs: 0x5f78c0, hg: 0x22263a, hi: 0.72, fc: 0xffb070, fi: 0.16, exp: 0.86, fn: 40, ff: 200, glow: 0.10, cl: 0x223258 }
];
const COLS = ['top', 'mid', 'bot', 'sun', 'hs', 'hg', 'fc', 'cl'];
const NUMS = ['si', 'hi', 'fi', 'exp', 'fn', 'ff', 'glow'];
const MOON_COL = 0xa8bcff, MOON_I = 0.5;

function makeState(){ const s = {}; for (const k of COLS) s[k] = new T.Color(); for (const k of NUMS) s[k] = 0; return s; }
function sample(h, out){
  h = ((h % 24) + 24) % 24;
  let i = 0; while (i < A.keys.length - 2 && A.keys[i + 1].h <= h) i++;
  const a = A.keys[i], b = A.keys[i + 1], t = smooth(0, 1, (h - a.h) / Math.max(1e-4, b.h - a.h));
  for (const k of COLS) out[k].copy(a[k]).lerp(b[k], t);
  for (const k of NUMS) out[k] = a[k] + (b[k] - a[k]) * t;
}

// ---------------------------------------------------------------- the sky shader: the same uniforms as the core's, plus clouds,
// a moon and tone mapping, so the sky and the fog meet at the horizon in the same colour.
const SKY_FRAG = [
  'uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunPow; uniform float glow; uniform float stars;',
  'uniform float uTime; uniform vec3 cloudCol; uniform float cloudAmt; uniform vec3 moonDir; uniform float moonAmt;',
  'varying vec3 vP;',
  'float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }',
  'void main(){',
  '  vec3 d = normalize(vP); float h = d.y;',
  '  vec3 c = mix(bot, mid, smoothstep(-0.02, 0.22, h)); c = mix(c, top, smoothstep(0.22, 0.8, h));',
  '  float s = max(dot(d, sunDir), 0.0);',
  '  c += sunCol * (pow(s, 6.0) * glow + pow(s, 2.0) * glow * 0.35 * (1.0 - smoothstep(0.0, 0.5, h)));',
  '  float disc = smoothstep(0.9985, 0.9993, s);',
  '  c = mix(c, sunCol * 1.6 + vec3(0.35), disc * (1.0 - moonAmt));',
  // the moon
  '  float m = max(dot(d, moonDir), 0.0);',
  '  c += vec3(0.55, 0.62, 0.8) * pow(m, 24.0) * 0.18 * moonAmt;',
  '  c = mix(c, vec3(0.92, 0.94, 1.0), smoothstep(0.99935, 0.9997, m) * moonAmt);',
  // stars (twinkling)
  '  if (stars > 0.01) { vec2 g = floor(vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 380.0); float n = hsh(g);',
  '    float tw = 0.6 + 0.4 * sin(uTime * 2.0 + n * 60.0);',
  '    c += vec3(0.9, 0.92, 1.0) * step(0.9975, n) * smoothstep(0.04, 0.35, h) * stars * tw; }',
  // soft stylized clouds on a high plane
  '  if (h > 0.0) { vec2 q = d.xz / (h + 0.12) * 1.6 + vec2(uTime * 0.012, uTime * 0.004);',
  '    float n = vn(q) * 0.55 + vn(q * 2.1 + 3.7) * 0.3 + vn(q * 4.3 + 9.1) * 0.15;',
  '    float k = smoothstep(0.52, 0.78, n) * smoothstep(0.02, 0.2, h) * cloudAmt;',
  '    vec3 cc = cloudCol + sunCol * pow(s, 4.0) * 0.25;',
  '    c = mix(c, cc, k * 0.85); }',
  '  c = mix(c, bot, 1.0 - smoothstep(-0.06, 0.03, h));',
  '  gl_FragColor = vec4(c, 1.0);',
  '  #include <tonemapping_fragment>',
  '  #include <encodings_fragment>',
  '}'
].join('\n');

// ---------------------------------------------------------------- soft contact shadows: one instanced mesh for everything
function blobTexture(){
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.32)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const t = new T.CanvasTexture(c); return t;
}
function makeBlobs(HX){
  const geo = new T.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const mat = new T.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, color: 0xffffff,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, fog: true });
  // the instance colour's red channel is the blob's strength; the colour itself is a cool dark
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>',
      '#ifdef USE_INSTANCING_COLOR\n diffuseColor.a *= vColor.r;\n#endif\n diffuseColor.rgb = vec3(0.035, 0.035, 0.06);');
  };
  const m = new T.InstancedMesh(geo, mat, A.blobMax);
  m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; m.renderOrder = 1;
  const c = new T.Color(0, 0, 0);
  for (let i = 0; i < A.blobMax; i++) { m.setColorAt(i, c); A.dummy.position.set(0, -50, 0); A.dummy.scale.set(0, 0, 0); A.dummy.updateMatrix(); m.setMatrixAt(i, A.dummy.matrix); }
  m.count = 0; m.name = 'contactShadows';
  HX.scene.add(m);
  A.blobs = m;
}
const blobCol = { r: 0, g: 0, b: 0, isColor: true };
let blobN = 0;
function putBlob(x, z, yaw, sx, sz, y, k){
  if (blobN >= A.blobMax || k <= 0.01) return;
  const d = A.dummy;
  d.position.set(x, y, z); d.rotation.set(0, yaw, 0); d.scale.set(sx, 1, sz); d.updateMatrix();
  A.blobs.setMatrixAt(blobN, d.matrix);
  A.tmpCol.setRGB(k, k, k); A.blobs.setColorAt(blobN, A.tmpCol);
  blobN++;
}
// a blob lies 1.5 cm over the floor under it (rugs, the bank's raised staff floor: HX.floorY from the interiors)
function blobY(HX, x, z){
  const f = typeof HX.floorY === 'function' ? HX.floorY(x, z) : null;
  return (typeof f === 'number' && isFinite(f) ? f : 0.05) + 0.015;
}
function updateBlobs(HX){
  if (!A.blobs) return;
  blobN = 0;
  const scene = HX.scene;
  const cars = HX.cars;
  for (let i = 0; i < cars.length; i++) {
    const g = cars[i].v && cars[i].v.group; if (!g || g.parent !== scene || !g.visible) continue;
    putBlob(g.position.x, g.position.z, g.rotation.y, 2.7, 5.2, g.position.y + 0.06, cars[i].wreck ? 0.75 : 0.62);
  }
  const ps = HX.players;
  for (let i = 0; ps && i < ps.length; i++) {
    const p = ps[i], g = p.m && p.m.group; if (!g || g.parent !== scene || !g.visible) continue;
    const h = Math.max(0, g.position.y), f = clamp(1 - h / 4, 0.25, 1), s = (g.scale.x || 1) * 1.25 * (1 + h * 0.12);
    putBlob(g.position.x, g.position.z, 0, s, s, blobY(HX, g.position.x, g.position.z), 0.6 * f);
  }
  const ns = HX.npcs;
  for (let i = 0; ns && i < ns.length; i++) {
    const n = ns[i], g = n.m && n.m.group; if (!g || g.parent !== scene || !g.visible) continue;
    const dead = !!n.dead, s = (g.scale.x || 1) * (dead ? 1.6 : 1.2);
    putBlob(g.position.x, g.position.z, g.rotation.y, s, dead ? s * 1.3 : s, blobY(HX, g.position.x, g.position.z), dead ? 0.45 : 0.55);
  }
  A.blobs.count = blobN;
  A.blobs.instanceMatrix.needsUpdate = true;
  if (A.blobs.instanceColor) A.blobs.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------- applying the time of day
function apply(HX, dt){
  const h = A.hour, S = A.cur;
  sample(h, S);
  // the sun crosses the sky from east (+x) to west (-x), leaning south (+z)
  const t = (h - 6.2) / 12.8 * Math.PI;
  const sy = Math.sin(t);
  A.sunDir.set(Math.cos(t), sy * 0.92, 0.42 + Math.max(0, sy) * 0.25).normalize();
  // the moon rides opposite, high enough to light the streets
  const mt = ((h + 12 - 6.2) / 12.8) * Math.PI;
  A.moonDir.set(Math.cos(mt) * 0.55, 0.62 + Math.max(0, Math.sin(mt)) * 0.3, -0.45).normalize();
  const sunUp = smooth(-0.06, 0.1, A.sunDir.y), moonUp = smooth(-0.03, -0.2, A.sunDir.y);
  const night = smooth(0.06, -0.16, A.sunDir.y);
  HX.night = night; HX.timeOfDay = h;

  // the one shadow-casting light: the sun by day, the moon by night (the switch happens when both are dim)
  const useSun = A.sunDir.y > -0.035;
  const src = useSun ? A.sunDir : A.moonDir;
  A.lightDir.set(src.x, Math.max(src.y, 0.5), src.z).normalize();
  // the shadow direction moves in small steps, not every frame (a slowly turning shadow map shimmers)
  if (!A.shadowDir) A.shadowDir = A.lightDir.clone();
  if (A.shadowDir.angleTo(A.lightDir) > 0.006) A.shadowDir.copy(A.lightDir);
  HX.SUN_OFF.copy(A.shadowDir).multiplyScalar(80);
  const sun = HX.sun;
  if (useSun) { sun.color.copy(S.sun); sun.intensity = S.si * sunUp; }
  else { sun.color.copy(A.moonCol); sun.intensity = MOON_I * moonUp; }

  const hemi = HX.hemi;
  hemi.color.copy(S.hs); hemi.groundColor.copy(S.hg); hemi.intensity = S.hi;
  if (A.fill) {
    // a soft fill from the side away from the key light
    A.fill.position.set(-A.lightDir.x * 50, 30, -A.lightDir.z * 50);
    A.fill.color.copy(S.fc); A.fill.intensity = S.fi;
  }
  HX.renderer.toneMappingExposure = S.exp;

  const fog = HX.scene.fog;
  if (fog) { fog.color.copy(S.bot); if (fog.isFog) { fog.near = S.fn; fog.far = S.ff; } }
  if (HX.scene.background && HX.scene.background.isColor) HX.scene.background.copy(S.bot);

  const U = HX.skyMat && HX.skyMat.uniforms;
  if (U) {
    U.top.value.copy(S.top); U.mid.value.copy(S.mid); U.bot.value.copy(S.bot);
    U.sunDir.value.copy(A.sunDir);
    U.sunCol.value.copy(S.sun).multiplyScalar(0.55 + 0.45 * sunUp);
    U.glow.value = S.glow * (0.25 + 0.75 * sunUp);
    U.stars.value = smooth(0.45, 0.95, night);
    if (U.uTime) U.uTime.value = A.skyTime;
    if (U.cloudCol) U.cloudCol.value.copy(S.cl);
    if (U.moonDir) U.moonDir.value.copy(A.moonDir);
    if (U.moonAmt) U.moonAmt.value = smooth(0.3, 0.9, night);
  }
}

function setTimeOfDay(hours, holdSeconds){
  if (typeof hours !== 'number' || !isFinite(hours)) return;
  A.hour = ((hours % 24) + 24) % 24;
  A.hold = typeof holdSeconds === 'number' && holdSeconds > 0 ? holdSeconds : 0;
}

window.HeistArt = {
  init(HX){
    T = HX.THREE;
    const r = HX.renderer;
    r.toneMapping = T.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.outputEncoding = T.sRGBEncoding;
    r.shadowMap.type = T.PCFSoftShadowMap;
    const sun = HX.sun;
    sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.045;
    if (sun.shadow.camera) { sun.shadow.camera.near = 5; sun.shadow.camera.far = 200; sun.shadow.camera.updateProjectionMatrix(); }

    A.dummy = new T.Object3D();
    A.tmpCol = new T.Color();
    A.sunDir = new T.Vector3(); A.moonDir = new T.Vector3(); A.lightDir = new T.Vector3();
    A.moonCol = new T.Color(MOON_COL).convertSRGBToLinear();
    A.keys = KEYS.map(k => { const o = { h: k.h }; for (const c of COLS) o[c] = new T.Color(k[c]).convertSRGBToLinear(); for (const n of NUMS) o[n] = k[n]; return o; });
    A.cur = makeState();

    // the sky: linear colours in, tone mapped like everything else
    const sm = HX.skyMat;
    if (sm && sm.uniforms) {
      sm.uniforms.uTime = { value: 0 };
      sm.uniforms.cloudCol = { value: new T.Color(1, 1, 1) };
      sm.uniforms.cloudAmt = { value: 0.75 };
      sm.uniforms.moonDir = { value: new T.Vector3(0, 1, 0) };
      sm.uniforms.moonAmt = { value: 0 };
      sm.fragmentShader = SKY_FRAG;
      sm.toneMapped = true; sm.fog = false;
      sm.needsUpdate = true;
    }

    // a soft fill light (no shadows)
    A.fill = new T.DirectionalLight(0xa9c2ff, 0.2);
    A.fill.castShadow = false;
    HX.scene.add(A.fill); HX.scene.add(A.fill.target);

    makeBlobs(HX);

    HX.setTimeOfDay = setTimeOfDay;
    HX.night = 0; HX.timeOfDay = MENU_HOUR;
    setTimeOfDay(MENU_HOUR, Infinity);
    HX.on('start', () => setTimeOfDay(START_HOUR, 0));
    HX.on('menu', () => setTimeOfDay(MENU_HOUR, Infinity));
    apply(HX, 0);
    inited = true;
  },
  ready(HX){
    if (!inited) return;
    // the city is built: make every mesh in it receive shadows nicely (nothing to do for now) and settle the look
    apply(HX, 0);
  },
  frame(HX, dt){
    if (!inited) return;
    dt = dt || 0;
    const G = HX.G;
    const paused = G && G.paused && !G.net;
    A.skyTime += dt;
    if (!paused) {
      if (A.hold > 0) A.hold -= dt;
      else {
        const ts = HX.timeScale === undefined ? 1 : HX.timeScale;
        A.hour += rateAt(A.hour) * dt * ts;
        if (A.hour >= 24) A.hour -= 24;
      }
    }
    apply(HX, dt);
    updateBlobs(HX);
  }
};
})();
