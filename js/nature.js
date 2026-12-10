/* Squirrel Heist: the living countryside (js/nature.js) - window.HeistNature = { init, ready, frame }
 *
 * What makes the world outside the town feel alive, drawn only round whoever is looking:
 *  - grass: tufts of blades that sway in the wind (gusts roll across the fields), with wild flowers in the meadows,
 *    farms, parks and gardens; scattered in 10 m cells round each view, faded in at the edge so nothing pops, and
 *    never on roads, lots, sand, water, runways or inside anything solid;
 *  - water: the river, the lake and the bay ripple (their normals and colour move), the bay swells (on computers its
 *    surface is a real moving mesh), and foam laps the beach and the lake shore and froths along the quay walls;
 *  - birds: a few small flocks wheel over the countryside and the bay (gulls over the water), flapping.
 * Quality rule (see js/worldlook.js): nothing here touches the world's random draws or its colliders, so a phone and
 * a computer still build the same world; phones ('low') get a smaller, thinner grass ring and flat water.
 * Every piece is in try/catch: if this file is missing or breaks, the game runs exactly as before.
 */
(function () {
'use strict';
let HX = null, T = null, A = null, K = null;
const N = { built: false, errs: 0, low: false, grass: null, flowers: null, cells: new Map(), want: new Set(), shown: '', birds: null, flocks: [], water: [], t: 0, stats: {} };
const C = 10;                                     // grass cell size (m)
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
// a tiny seeded random per cell (never the world's own random)
function rng(seed){ let s = (seed >>> 0) || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0) / 4294967296); }
function hash(i, j){ return (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0; }
const lin = (hex) => new T.Color(hex).convertSRGBToLinear();

// ================================================================ grass and flowers
function tuftGeo(blades, hMin, hMax, spread, base, tip){
  const pos = [], col = [], nrm = [], cb = { r: base[0], g: base[1], b: base[2] }, ct = { r: tip[0], g: tip[1], b: tip[2] };
  const r = rng(4242 + blades);
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI, w = 0.08 + r() * 0.06, h = hMin + r() * (hMax - hMin);
    const bx = (r() - 0.5) * spread, bz = (r() - 0.5) * spread, ca = Math.cos(a), sa = Math.sin(a);
    const lx = (r() - 0.5) * 0.18, lz = (r() - 0.5) * 0.18;
    pos.push(bx - ca * w / 2, 0, bz - sa * w / 2, bx + ca * w / 2, 0, bz + sa * w / 2, bx + lx, h, bz + lz);
    const k = 0.85 + r() * 0.3;
    col.push(cb.r * k, cb.g * k, cb.b * k, cb.r * k, cb.g * k, cb.b * k, ct.r * k, ct.g * k, ct.b * k);
    for (let v = 0; v < 3; v++) nrm.push(0, 1, 0);           // lit like the ground it grows from
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(nrm, 3));
  return g;
}
function flowerGeo(){
  // a stem and a little star of petals on top (the instance colour tints the petals; the stem stays dark green)
  const pos = [], col = [], nrm = [];
  const stem = lin(0x3a6a2a), pet = new T.Color(1, 1, 1), mid = lin(0xf6d24a);
  pos.push(-0.02, 0, 0, 0.02, 0, 0, 0, 0.34, 0); col.push(stem.r, stem.g, stem.b, stem.r, stem.g, stem.b, stem.r, stem.g, stem.b);
  for (let k = 0; k < 5; k++) {
    const a0 = k / 5 * Math.PI * 2, a1 = a0 + 0.7;
    pos.push(0, 0.36, 0, Math.cos(a0) * 0.1, 0.35, Math.sin(a0) * 0.1, Math.cos(a1) * 0.1, 0.37, Math.sin(a1) * 0.1);
    col.push(mid.r, mid.g, mid.b, pet.r, pet.g, pet.b, pet.r, pet.g, pet.b);
  }
  for (let v = 0; v < pos.length / 3; v++) nrm.push(0, 1, 0);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(nrm, 3));
  return g;
}
// wind: each blade bends with its height; gusts roll across the field; it shrinks to nothing at the ring's edge
function windMat(fadeR){
  const m = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  m.userData.fade = { value: fadeR };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = K.uTime; sh.uniforms.uFade = m.userData.fade;
    // both faces of a blade take the light of its up-facing normal (a two-sided Lambert would light the back from below)
    sh.fragmentShader = sh.fragmentShader
      .replace(/\(\s*gl_FrontFacing\s*\)\s*\?\s*vLightFront\s*:\s*vLightBack/g, 'vLightFront')
      .replace(/\(\s*gl_FrontFacing\s*\)\s*\?\s*vIndirectFront\s*:\s*vIndirectBack/g, 'vIndirectFront');
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uFade;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '#ifdef USE_INSTANCING',
        'vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);',
        'float flip = sign(instanceMatrix[0][0]);',
        '#else',
        'vec3 ip = vec3(0.0); float flip = 1.0;',
        '#endif',
        'float hh = max(position.y, 0.0);',
        'float gust = 0.45 + 0.55 * smoothstep(-0.6, 1.0, sin(uTime * 0.55 + ip.x * 0.021 - ip.z * 0.013));',
        'float sw = (sin(uTime * 2.2 + ip.x * 0.13 + ip.z * 0.09) * 0.55 + sin(uTime * 3.7 + ip.x * 0.31) * 0.2 + 0.35) * gust;',
        'transformed.x += sw * hh * hh * 1.1 * flip;',
        'transformed.z += sw * hh * hh * 0.45;',
        'transformed.y -= sw * hh * hh * 0.25;',
        // (three.js doesn't give a Lambert material cameraPosition: the distance comes from the view matrix)
        'float dc = length((modelViewMatrix * vec4(ip, 1.0)).xyz);',
        'transformed *= 1.0 - smoothstep(uFade * 0.7, uFade, dc);'      // (smoothstep needs its edges in order)
      ].join('\n'));
  };
  return m;
}
const NO_GRASS = { lot: 1, plaza: 1, docks: 1, yard: 1, sand: 1, quay: 1 };
// may a tuft grow here?
function grassy(x, z){
  if (HX.wrap && HX.wrap.wrapX) { x = HX.wrap.wrapX(x); z = HX.wrap.wrapX(z); }
  if (Math.abs(x) < 152 && Math.abs(z) < 152) return 0;                       // the town draws its own lawns
  if (A.waterAt(x, z)) return 0;
  const a = A.areaAt(x, z);
  if (a && NO_GRASS[a.kind]) return 0;
  if (A.roadGap(x, z, 3) < 0.9) return 0;
  const AP = A.AIRPORT;
  if (AP) {
    const R = AP.runway; if (x > R.x0 - 4 && x < R.x1 + 4 && Math.abs(z - R.z) < R.half + 3) return 0;
    const P = AP.apron; if (x > P.x0 - 2 && x < P.x1 + 2 && z > P.z0 - 2 && z < P.z1 + 2) return 0;
    if (Math.abs(x - AP.taxi.x) < 11 && z > AP.taxi.z0 - 2 && z < AP.taxi.z1 + 2) return 0;
    const Tm = AP.terminal; if (x > Tm.x0 - 3 && x < Tm.x1 + 3 && z > Tm.z0 - 3 && z < Tm.z1 + 5) return 0;
  }
  const PT = A.PIT; if (PT && x > PT.x0 - 6 && x < PT.x1 + 6 && z > PT.z - 12 && z < PT.garageZ + 14) return 0;
  // hills, woods and fenced pastures are grass (their colliders are just the area's fence); elsewhere nothing grows
  // inside anything solid (a building, a wall, a prop)
  const bl = A.blockedAt(x, z);
  if (bl) return /pines/.test(bl.id) ? 0.45 : 1;                             // (the forest floor: thinner)
  if (HX.boxesNear) for (const b of HX.boxesNear(x, z, 0.6)) if (!b.off && x > b.x0 - 0.3 && x < b.x1 + 0.3 && z > b.z0 - 0.3 && z < b.z1 + 0.3 && (b.y1 === undefined || b.y1 > 0.15)) return 0;
  return 1;
}
// the grass's tint where it grows (close to the ground's own colours)
// (the ground's colours, js/worldlook.js AREA_COL and groundCol, a touch more saturated)
const TINT = { farm: [0xa8b85a, 0x96a84e], golf: [0x84c862, 0x74b858], park: [0x70b04e, 0x62a044], school: [0x8cbc5a, 0x7eac50], suburb: [0x7aac52, 0x6c9c48], track: [0x84b058, 0x76a24c], meadow: [0x88b058, 0x76a44c], airport: [0x88b058, 0x76a44c] };
const FLOWER = [0xffffff, 0xf6e04a, 0xf49ac2, 0xb88af0, 0xff6a5a, 0xffb04a];
function buildCell(i, j){
  const r = rng(hash(i, j) + 17), per = N.low ? 16 : 52, tufts = [], flowers = [];
  const m = new T.Matrix4(), q = new T.Quaternion(), s = new T.Vector3(), p = new T.Vector3(), col = new T.Color();
  for (let k = 0; k < per; k++) {
    const x = (i + r()) * C, z = (j + r()) * C, rot = r(), sc = 0.75 + r() * 0.6, flip = r() < 0.5 ? -1 : 1, fl = r(), tn = r();
    const g = grassy(x, z); if (!g || r() > g) continue;
    p.set(x, 0, z); s.set(sc * flip, sc * (0.8 + rot * 0.5), sc); m.compose(p, q, s);
    const a = A.areaAt(x, z), bl = A.blockedAt(x, z), n = A.fbm ? A.fbm(x * 0.012, z * 0.012) : 0.5;      // (both wrap their own coordinates)
    const pal = bl && /hills|edge|headland/.test(bl.id) ? [0x74904c, 0x667e44] : bl && /pines/.test(bl.id) ? [0x50743e, 0x466838] : a && TINT[a.kind] ? TINT[a.kind] : [0x8cb05a, 0x74a24c];
    col.set(n > 0.5 ? pal[0] : pal[1]).convertSRGBToLinear(); col.multiplyScalar(0.9 + tn * 0.25);
    tufts.push(m.elements.slice(), col.r, col.g, col.b);
    // wild flowers in the open grass (more on farms and in parks, none in the forest)
    const fc = a && (a.kind === 'park' || a.kind === 'farm' || a.kind === 'suburb') ? 0.16 : bl && /pines/.test(bl.id) ? 0 : 0.07;
    if (fl < fc) {
      const fx = x + (r() - 0.5) * 0.6, fz = z + (r() - 0.5) * 0.6, fs = 0.8 + r() * 0.5;
      p.set(fx, 0, fz); s.set(fs * flip, fs, fs); m.compose(p, q, s);
      col.set(FLOWER[Math.floor(r() * FLOWER.length)]).convertSRGBToLinear();
      flowers.push(m.elements.slice(), col.r, col.g, col.b);
    }
  }
  return { tufts, flowers, used: 0 };
}
function grassInit(){
  N.low = HX.quality === 'low';
  N.R = N.low ? 30 : 50;
  const cellsMax = Math.ceil(Math.PI * Math.pow(N.R / C + 1.5, 2)) * 2 + 8;       // (two views in split screen)
  const per = N.low ? 16 : 52;
  // (the blades carry light and shade, dark at the root, bright at the tip; each tuft's tint is the ground's own colour)
  const gGeo = tuftGeo(N.low ? 4 : 6, 0.32, 0.62, 0.42, [0.62, 0.66, 0.55], [1.18, 1.22, 0.98]);
  N.grass = new T.InstancedMesh(gGeo, windMat(N.R), cellsMax * per);
  N.flowers = new T.InstancedMesh(flowerGeo(), windMat(N.R), Math.ceil(cellsMax * per * 0.2));
  for (const im of [N.grass, N.flowers]) {
    // (the colour buffer is made at full size before the count drops to 0: setColorAt would size it by the count)
    im.instanceColor = new T.InstancedBufferAttribute(new Float32Array(im.instanceMatrix.count * 3).fill(1), 3);
    im.instanceColor.setUsage(T.DynamicDrawUsage);
    im.count = 0; im.frustumCulled = false; im.receiveShadow = !N.low; im.castShadow = false; im.name = 'nature-grass';
    im.instanceMatrix.setUsage(T.DynamicDrawUsage);
    HX.scene.add(im);
  }
}
function grassFrame(){
  const vp = K.viewers(), want = N.want; want.clear();
  const rc = Math.ceil(N.R / C);
  for (const v of vp) {
    const ci = Math.floor(v.x / C), cj = Math.floor(v.z / C);
    for (let di = -rc; di <= rc; di++) for (let dj = -rc; dj <= rc; dj++) {
      const cx = (ci + di + 0.5) * C - v.x, cz = (cj + dj + 0.5) * C - v.z;
      if (cx * cx + cz * cz > (N.R + C * 0.75) * (N.R + C * 0.75)) continue;
      want.add((ci + di) + ',' + (cj + dj));
    }
  }
  // build a few missing cells a frame (the nearest first is good enough: the ring fades in anyway)
  let built = 0, missing = false;
  for (const key of want) {
    if (N.cells.has(key)) continue;
    if (built >= (N.low ? 3 : 6)) { missing = true; break; }
    const [i, j] = key.split(',').map(Number);
    N.cells.set(key, buildCell(i, j)); built++;
  }
  // forget far cells now and then (keep a cache for driving back and forth)
  if (N.cells.size > 900) for (const key of N.cells.keys()) { if (!want.has(key)) N.cells.delete(key); if (N.cells.size < 600) break; }
  const sig = want.size + ':' + built + ':' + (vp[0] ? Math.floor(vp[0].x / C) + ',' + Math.floor(vp[0].z / C) : '') + (vp[1] ? ':' + Math.floor(vp[1].x / C) + ',' + Math.floor(vp[1].z / C) : '');
  if (sig === N.shown && !built) return;
  N.shown = missing ? '' : sig;
  // copy the wanted cells into the instance buffers
  let g = 0, f = 0;
  const gm = N.grass.instanceMatrix.array, gc = N.grass.instanceColor.array, fm = N.flowers.instanceMatrix.array, fcol = N.flowers.instanceColor.array;
  const gMax = N.grass.instanceMatrix.count, fMax = N.flowers.instanceMatrix.count;
  for (const key of want) {
    const c = N.cells.get(key); if (!c) continue;
    for (let k = 0; k < c.tufts.length && g < gMax; k += 4, g++) { gm.set(c.tufts[k], g * 16); gc[g * 3] = c.tufts[k + 1]; gc[g * 3 + 1] = c.tufts[k + 2]; gc[g * 3 + 2] = c.tufts[k + 3]; }
    for (let k = 0; k < c.flowers.length && f < fMax; k += 4, f++) { fm.set(c.flowers[k], f * 16); fcol[f * 3] = c.flowers[k + 1]; fcol[f * 3 + 1] = c.flowers[k + 2]; fcol[f * 3 + 2] = c.flowers[k + 3]; }
  }
  N.grass.count = g; N.flowers.count = f;
  N.grass.instanceMatrix.needsUpdate = true; N.grass.instanceColor.needsUpdate = true;
  N.flowers.instanceMatrix.needsUpdate = true; N.flowers.instanceColor.needsUpdate = true;
  N.stats.tufts = g; N.stats.flowers = f; N.stats.cells = want.size;
}

// ================================================================ water: ripples, the bay's swell, foam
function waterInit(){
  const mats = new Set();
  HX.scene.traverse((o) => { if (o.isMesh && o.name === 'world-water' && o.material && o.material.userData.water) { mats.add(o.material); N.water.push(o); } });
  if (!mats.size) return;
  const RV = A.RIVER, SEA = A.SEA, LK = A.LAKE;
  // computers: the bay's planes become fine meshes that really swell
  if (!N.low) for (const o of N.water) {
    if (o.position.x < SEA.x) continue;
    const g = o.geometry; if (!g.parameters || g.parameters.width === undefined) continue;
    const w = g.parameters.width, h = g.parameters.height;
    const ng = new T.PlaneGeometry(w, h, Math.max(2, Math.round(w / 6)), Math.max(2, Math.round(h / 6))); ng.rotateX(-Math.PI / 2);
    o.geometry = ng; g.dispose();
  }
  const f = (n) => n.toFixed(2);
  const WAVES = [
    'float swell(vec2 p, float t){ return sin(p.x * 0.09 + t * 0.9) * 0.16 + sin(p.y * 0.07 - t * 0.7 + p.x * 0.03) * 0.12 + sin((p.x + p.y) * 0.21 + t * 1.6) * 0.04; }',
    'float ripple(vec2 p, float t){ return sin(p.x * 0.8 + t * 1.9) * 0.5 + sin(p.y * 0.95 - t * 1.6 + p.x * 0.4) * 0.45 + sin((p.x - p.y) * 1.7 + t * 2.6) * 0.22 + sin((p.x * 0.6 + p.y) * 3.1 - t * 3.4) * 0.1; }',
    'float seaK(vec2 p){ return smoothstep(' + f(SEA.x - 4) + ', ' + f(SEA.x + 10) + ', p.x); }'
  ].join('\n');
  for (const m of mats) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = K.uTime; sh.uniforms.uNight = K.uNight;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWp;\n' + WAVES)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;\ntransformed.y += swell(wp0.xz, uTime) * seaK(wp0.xz);\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uNight;\nvarying vec3 vWp;\n' + WAVES)
        .replace('#include <normal_fragment_begin>', [
          '#include <normal_fragment_begin>',
          'vec2 wq = vWp.xz; float sk = seaK(wq);',
          'float e = 0.25, amp = mix(0.045, 0.09, sk);',
          'float r0 = ripple(wq, uTime), rx = ripple(wq + vec2(e, 0.0), uTime), rz = ripple(wq + vec2(0.0, e), uTime);',
          'float sx = (swell(wq + vec2(1.0, 0.0), uTime) - swell(wq, uTime)) * sk, sz = (swell(wq + vec2(0.0, 1.0), uTime) - swell(wq, uTime)) * sk;',
          'vec3 nW = normalize(vec3(-(rx - r0) / e * amp - sx, 1.0, -(rz - r0) / e * amp - sz));',
          'normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);'
        ].join('\n'))
        .replace('#include <color_fragment>', [
          '#include <color_fragment>',
          'vec2 cq = vWp.xz; float crest = clamp(ripple(cq, uTime) * 0.5 + 0.5, 0.0, 1.0);',
          'diffuseColor.rgb *= 0.9 + crest * 0.18;',
          // foam: the beach (lapping in and out), the lake's shore, along the river's quay walls
          'float lap = sin(uTime * 0.8 + cq.y * 0.045) * 1.6 + sin(uTime * 1.3 + cq.y * 0.13) * 0.6;',
          'float brk = 0.55 + 0.45 * sin(cq.y * 0.9 + uTime * 1.1) * sin(cq.y * 0.37 - uTime * 0.7 + cq.x * 0.5);',
          'float foam = (1.0 - smoothstep(0.0, 3.2, cq.x - ' + f(SEA.x) + ' - lap)) * step(' + f(SEA.x - 3) + ', cq.x) * brk;',
          'foam = max(foam, (1.0 - smoothstep(0.0, 2.6, ' + f(SEA.x1 || 1100) + ' - cq.x + lap * 0.5)) * step(' + f(SEA.x + 40) + ', cq.x) * brk * 0.9);',
          'vec2 le = (cq - vec2(' + f(LK.x) + ', ' + f(LK.z) + ')) / vec2(' + f(LK.rx) + ', ' + f(LK.rz) + ');',
          'float ld = length(le); foam = max(foam, smoothstep(0.9, 0.99, ld + sin(uTime * 0.9 + atan(le.y, le.x) * 9.0) * 0.012) * step(ld, 1.2) * brk * 0.8);',
          'float qw = min(abs(cq.x - ' + f(RV.x0) + '), abs(cq.x - ' + f(RV.x1) + '));',
          'foam = max(foam, (1.0 - smoothstep(0.2, 1.6, qw)) * step(cq.x, ' + f(RV.x1 + 2) + ') * step(' + f(RV.x0 - 2) + ', cq.x) * (0.35 + 0.3 * sin(cq.y * 0.7 + uTime * 1.5)));',
          'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 1.0) * (1.0 - uNight * 0.6), clamp(foam, 0.0, 1.0) * 0.85);',
          'diffuseColor.a = mix(diffuseColor.a, 1.0, clamp(foam, 0.0, 1.0));'
        ].join('\n'));
    };
    m.needsUpdate = true;
  }
  N.stats.water = N.water.length;
}

// ================================================================ birds
function birdGeo(){
  // a little body and two wings; the wing tips carry 'flap' = 1 (the shader beats them)
  const pos = [-0.08, 0, -0.3, 0.08, 0, -0.3, 0, 0, 0.35,  0, 0, -0.12, 0, 0, 0.18, -0.75, 0.02, 0.05,  0, 0, 0.18, 0, 0, -0.12, 0.75, 0.02, 0.05];
  const flap = [0, 0, 0, 0, 0, 1, 0, 0, 1];
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('flap', new T.Float32BufferAttribute(flap, 1));
  g.computeVertexNormals();
  return g;
}
function birdsInit(){
  const n = N.low ? 12 : 24;
  const m = new T.MeshLambertMaterial({ color: 0xffffff, side: T.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = K.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float flap;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat bph = instanceMatrix[3][0] * 1.7 + instanceMatrix[3][2] * 2.3;\n#else\nfloat bph = 0.0;\n#endif\ntransformed.y += flap * sin(uTime * 9.0 + bph) * 0.55;');
  };
  N.birds = new T.InstancedMesh(birdGeo(), m, n);
  N.birds.frustumCulled = false; N.birds.castShadow = false; N.birds.name = 'nature-birds';
  N.birds.setColorAt(0, new T.Color(1, 1, 1));
  HX.scene.add(N.birds);
  const r = rng(1234);
  const per = n / 4;
  for (let f = 0; f < 4; f++) {
    const fl = { cx: 0, cz: 0, ang: r() * 6.28, rad: 30 + r() * 30, y: 22 + r() * 18, spd: 0.12 + r() * 0.1, birds: [], set: false, retarget: 0 };
    for (let b = 0; b < per; b++) fl.birds.push({ ox: (r() - 0.5) * 9, oy: (r() - 0.5) * 3, oz: (r() - 0.5) * 9, ph: r() * 6.28 });
    N.flocks.push(fl);
  }
}
function birdsFrame(dt){
  const vp = K.viewers(); if (!vp.length) return;
  const m = new T.Matrix4(), q = new T.Quaternion(), s = new T.Vector3(1, 1, 1), p = new T.Vector3(), e = new T.Euler(), col = new T.Color();
  let i = 0;
  for (let f = 0; f < N.flocks.length; f++) {
    const fl = N.flocks[f], v = vp[f % vp.length];
    // each flock circles a point near a view, drifting off and picking a new one when it's left far behind
    fl.retarget -= dt;
    const far = Math.hypot(fl.cx - v.x, fl.cz - v.z) > 240;
    if (!fl.set || far || fl.retarget < 0) {
      const a = Math.random() * 6.28, d = 60 + Math.random() * 120;
      const nx = v.x + Math.cos(a) * d, nz = v.z + Math.sin(a) * d;
      if (!fl.set || far) { fl.cx = nx; fl.cz = nz; } else { fl.tx = nx; fl.tz = nz; }
      fl.set = true; fl.retarget = 25 + Math.random() * 30;
    }
    if (fl.tx !== undefined) { fl.cx += (fl.tx - fl.cx) * Math.min(1, dt * 0.05); fl.cz += (fl.tz - fl.cz) * Math.min(1, dt * 0.05); }
    fl.ang += fl.spd * dt;
    const bx = fl.cx + Math.cos(fl.ang) * fl.rad, bz = fl.cz + Math.sin(fl.ang) * fl.rad;
    const hd = Math.atan2(-Math.sin(fl.ang), Math.cos(fl.ang));      // heading along the circle
    const town = Math.abs(bx) < 150 && Math.abs(bz) < 150, sea = A.waterAt(bx, bz) && bx > A.SEA.x;
    // gulls are white over the water, the countryside's birds dark; over the town they fly higher
    col.set(sea ? 0xf4f4f0 : 0x3a3a40);
    for (const b of fl.birds) {
      if (i >= N.birds.count) break;
      const wob = Math.sin(N.t * 0.7 + b.ph) * 1.2;
      p.set(bx + b.ox + wob, fl.y + (town ? 22 : 0) + b.oy + Math.sin(N.t * 1.3 + b.ph) * 0.6, bz + b.oz);
      e.set(Math.sin(N.t + b.ph) * 0.12, hd + Math.PI / 2, Math.sin(N.t * 0.8 + b.ph) * 0.25);
      q.setFromEuler(e); s.setScalar(0.9 + (b.ph % 1) * 0.3); m.compose(p, q, s);
      N.birds.setMatrixAt(i, m); N.birds.setColorAt(i, col); i++;
    }
  }
  N.birds.instanceMatrix.needsUpdate = true; N.birds.instanceColor.needsUpdate = true;
}

window.HeistNature = {
  init(hx){ HX = hx; T = hx.THREE; },
  ready(hx){
    try {
      K = window.HeistCity && window.HeistCity.kit;
      A = window.HeistWorld && window.HeistWorld.api ? window.HeistWorld.api() : null;
      if (!K || !A || !K.uTime) { console.warn('HeistNature: no world or kit; skipped'); return; }
      N.low = HX.quality === 'low';
      const part = (name, fn) => { try { fn(); } catch (e) { N.errs++; console.error('HeistNature.' + name, e); } };
      part('grass', grassInit); part('water', waterInit); part('birds', birdsInit);
      N.built = true;
    } catch (e) { console.error('HeistNature.ready', e); }
  },
  frame(hx, dt){
    if (!N.built) return;
    N.t += dt;
    try { if (N.grass) grassFrame(); } catch (e) { if (N.errs++ < 5) console.error('HeistNature.grass', e); }
    try { if (N.birds) birdsFrame(dt); } catch (e) { if (N.errs++ < 5) console.error('HeistNature.birds', e); }
  },
  get stats(){ return N.stats; },
  debug: { windMat: (r) => windMat(r) }
};
})();
