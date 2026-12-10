/* Squirrel Heist: the look of the big world (js/worldlook.js) - window.HeistWorldLook = { build, frame }
 *
 * js/world.js lays the world out (roads, areas, blocks, water, bridges) and, in its ready(), hands this module the
 * layout and its helpers. Everything here is drawn through HeistCity.kit (the town's atlas, one shared material,
 * merged per 150 m cell), so the world matches the town and costs a handful of draw calls per cell:
 *  - the ground by area (meadow, fields, sand, lots, docks), water (the Hazel River 8 m down between stone quays,
 *    Acorn Bay, Lake Whiskers) with their walls, railings and bollards;
 *  - every road outside the town: asphalt, junction pads, lines, kerbs and sidewalks, lamps (breakable props);
 *  - the Golden Acorn Bridge (golden towers, main cables, hangers), the Millrace Bridge (red steel arches),
 *    the Nutline viaduct, Acorn Ridge with its tunnel, hills, forests and mountains;
 *  - the regions (js/regions.js): Oakridge's houses, Burrowdale Plaza, the school, Gulp & Go, the
 *    Rusty Acorn Diner, the farms, the lake, Pinewood, the golf course, Port Pinecone, the yards and Acorn Beach.
 * Only visuals and the colliders that go with them (railings and walls the world already blocks are not doubled).
 * Fault-tolerant: a part that throws is logged and skipped; without the kit nothing is drawn and the game runs.
 * Every page must build the same world (online, a phone and a computer share it): the random draws and the colliders never
 * depend on the quality. On 'low' only collider-less detail thins out (kerb faces, railing posts, K.deco: every other
 * forest tree, shrub, sheep, umbrella).
 */
(function () {
'use strict';
let HX = null, THREE = null, K = null, A = null, W = null;
const PI = Math.PI, HP = PI / 2, TAU = PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const L = { meshes: [], water: [], beams: [], built: false, stats: {}, t: 0, errs: 0, low: false };
// our own seeded random: the same world on every page
let R = null;
const rr = (a, b) => a + R() * (b - a), rpick = (a) => a[Math.floor(R() * a.length)];
function part(name, fn){
  const t0 = performance.now();
  try { fn(); } catch (e) { console.error('HeistWorldLook: ' + name, e); L.errs++; }
  L.stats[name] = Math.round(performance.now() - t0);
}

// ================================================================ ground
const AREA_COL = { lot: 0x6c7076, plaza: 0xb4aea2, school: 0x86b45a, farm: 0x9cb05a, golf: 0x7cc062, docks: 0x9c978c, yard: 0xa49c8a,
  sand: 0xe6d29a, quay: 0xb3aa9a, park: 0x6aa84e, suburb: 0x74a452 };
const AREA_TEX = { lot: 'asphalt', plaza: 'paver', docks: 'concrete', yard: 'concrete', sand: 'sand', quay: 'paver' };
function groundCol(x, z){
  const a = A.areaAt(x, z), b = A.blockedAt(x, z);
  const n = A.fbm(x * 0.012, z * 0.012);
  let c;
  if (b && /hills|edge|headland/.test(b.id)) c = n > 0.5 ? 0x6e8a4a : 0x627c44;
  else if (b && /pines/.test(b.id)) c = 0x4a6e3a;
  else if (b && b.id === 'ridge') c = 0x7a8458;
  else if (a) c = AREA_COL[a.kind] || 0x7aa852;
  else c = n > 0.55 ? 0x86ac58 : n < 0.42 ? 0x6e9e4a : 0x7aa852;
  return { c: K.jit ? c : c, tex: a && AREA_TEX[a.kind] ? AREA_TEX[a.kind] : 'grass', a };
}
// one ground quad (y = 0), split round the water: the river strip, the sea, the lake (finer near its shore)
function groundRect(x0, x1, z0, z1){
  const RV = A.RIVER, SEA = A.SEA;
  // the river and the sea cut whole strips
  if (x1 > RV.x0 && x0 < RV.x1) { if (x0 < RV.x0) groundRect(x0, RV.x0, z0, z1); if (x1 > RV.x1) groundRect(RV.x1, x1, z0, z1); return; }
  if (x1 > SEA.x && x0 < SEA.x1 && z1 > -720) {
    if (x0 < SEA.x) groundRect(x0, SEA.x, z0, z1);
    if (x1 > SEA.x1) groundRect(SEA.x1, x1, z0, z1);
    if (z0 < -720) groundRect(Math.max(x0, SEA.x), Math.min(x1, SEA.x1), z0, -720);
    return;
  }
  const LK = A.LAKE, lx = (x0 + x1) / 2 - LK.x, lz = (z0 + z1) / 2 - LK.z;
  if (Math.abs(lx) < LK.rx + (x1 - x0) && Math.abs(lz) < LK.rz + (z1 - z0) && x1 - x0 > 6.1) {
    const n = Math.ceil((x1 - x0) / 6), m = Math.ceil((z1 - z0) / 6), sx = (x1 - x0) / n, sz = (z1 - z0) / m;
    for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) groundRect(x0 + i * sx, x0 + (i + 1) * sx, z0 + k * sz, z0 + (k + 1) * sz);
    return;
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  if (A.waterAt(cx, cz)) return;
  const g = groundCol(cx, cz);
  const ts = g.tex === 'grass' ? 10 : g.tex === 'sand' ? 8 : 6;
  K.tiles(4, x0, x1, z0, z1, 0, K.TX[g.tex] || K.TX.grass, g.c, Math.max(ts, Math.min(x1 - x0, 25)), { ns: 1 }, 0.06);
}
function ground(){
  const C = 50, H = 1100;
  for (let x = -H; x < H; x += C) for (let z = -H; z < H; z += C) {
    if (x >= -150 && x + C <= 150 && z >= -150 && z + C <= 150) continue;     // the town draws its own (city.js: grass to ±150)
    groundRect(x, x + C, z, z + C);
  }
}

// ================================================================ water
function waterMat(){
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0x3d86b4).convertSRGBToLinear(), roughness: 0.18, metalness: 0.15, transparent: true, opacity: 0.92 });
  m.userData.water = true;
  return m;
}
function waterPlane(x0, x1, z0, z1, y, mat){
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 1, 1); g.rotateX(-HP);
  const m = new THREE.Mesh(g, mat); m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.receiveShadow = true; m.name = 'world-water';
  HX.scene.add(m); L.water.push(m); return m;
}
function water(){
  const mat = waterMat(); L.waterMat = mat;
  const RV = A.RIVER, SEA = A.SEA, LK = A.LAKE;
  // the river, in pieces (each is culled by distance)
  for (let z = -1100; z < 1100; z += 200) waterPlane(RV.x0 - 1, RV.x1 + 1, z, z + 200, RV.y, mat);
  for (let z = -720; z < 1100; z += 300) waterPlane(SEA.x - 1, SEA.x1 + 1, z, z + 300, SEA.y, mat);
  // the lake: an ellipse a little bigger than its water line (the ground's 6 m steps cover the edge)
  const g = new THREE.CircleGeometry(1, 40); g.rotateX(-HP);
  const lm = new THREE.Mesh(g, mat); lm.scale.set(LK.rx * 0.9, 1, LK.rz * 0.9); lm.position.set(LK.x, LK.y, LK.z); lm.name = 'world-water';
  HX.scene.add(lm); L.water.push(lm);
  // the river bed and walls: stone quays from the water to the street on both banks
  for (let z = -1100; z < 1100; z += 25) {
    K.tiles(1, z, Math.min(z + 25, 1100), RV.y - 1, 0, RV.x0, K.TX.stone, 0xb8ab96, 3);     // the west wall faces the water (+x)
    K.tiles(3, z, Math.min(z + 25, 1100), RV.y - 1, 0, RV.x1, K.TX.stone, 0xb8ab96, 3);
  }
  K.bb(RV.x0 - 1.2, RV.x0, -0.05, 0.12, -1100, 1100, 0xd8d0c0, { uv: K.TX.paver });
  K.bb(RV.x1, RV.x1 + 1.2, -0.05, 0.12, -1100, 1100, 0xd8d0c0, { uv: K.TX.paver });
  // the town side railing (the collider is world.js's): posts and two rails, open at the bridges and the boat ramp
  const gapsW = [[-12.2, 12.2], [-268, -252], [612, 628]];
  const runs = (gaps) => { const out = []; let s = -1005; for (const g of gaps.slice().sort((p, q) => p[0] - q[0])) { if (g[0] > s) out.push([s, g[0]]); s = Math.max(s, g[1]); } out.push([s, 1005]); return out; };
  for (const [a, b] of runs(gapsW)) {
    const x = RV.x0 - 0.6;
    K.bb(x - 0.05, x + 0.05, 1.05, 1.15, a, b, 0x2e4a3c); K.bb(x - 0.04, x + 0.04, 0.6, 0.67, a, b, 0x2e4a3c);
    for (let z = a; z <= b; z += L.low ? 6 : 3) K.bb(x - 0.06, x + 0.06, 0, 1.15, z - 0.06, z + 0.06, 0x2e4a3c);
  }
  // the docks side: a kerb and bollards
  for (const [a, b] of runs([[-12.2, 12.2], [-150, -128], [612, 628]])) {
    K.bb(RV.x1 + 0.3, RV.x1 + 0.9, 0, 0.45, a, b, 0xc9c1b0, { uv: K.TX.concrete });
    for (let z = a + 4; z < b; z += 14) { K.cy(RV.x1 + 1.6, 0, z, 0.22, 0.7, 0x3a3f46, null, 8); K.cy(RV.x1 + 1.6, 0.7, z, 0.3, 0.12, 0x3a3f46, null, 8); }
  }
  // the boat ramp on the town side (z -268..-252)
  K.quad4([RV.x0 - 1, 0.02, -268], [RV.x0 + 16, RV.y + 0.4, -268], [RV.x0 + 16, RV.y + 0.4, -252], [RV.x0 - 1, 0.02, -252], 0xb4ad9e, { uv: K.TX.concrete }, [0, 1, 0]);
  // the bay: a sea wall north of the beach and the lighthouse rock
  K.tiles(1, -720, 1100, SEA.y - 1, 0.2, SEA.x, K.TX.stone, 0xc2b8a2, 3);
  // the far shore: a rocky bank facing back across the bay, rocks at its foot
  K.tiles(3, -720, 1100, SEA.y - 1, 0.2, SEA.x1, K.TX.stone, 0xa89c88, 3);
  for (let z = -700; z < 1090; z += 9) { const s = rr(0.8, 2.2); K.deco(() => K.shp(K.T.blob, SEA.x1 - rr(0.2, 1.6), SEA.y + 0.2, z + rr(-3, 3), s, s * 0.6, s * rr(0.8, 1.3), rpick([0x8a8478, 0x9a9488, 0x7a766c]), { ns: 1 }, rr(0, TAU))); }
  // a wooded coast on the far shore: pines and a few round trees in front of the mountains beyond the seam
  for (let z = -712; z < 1096; z += 6.5) {
    const x = rr(SEA.x1 + 4, 1098), zz = z + rr(-2.5, 2.5), sc = rr(1.1, 1.9), k = R() < 0.75 ? 'pine' : 'round';
    if (A.roadGap(x, zz, 8) < 4) continue;
    K.deco(() => K.tree(x, zz, sc, k, true));            // (solid: you can drive over there)
  }
  K.bb(975, 1035, -0.5, 1.4, -715, -605, 0x9a9182, { uv: K.TX.stone });
  // lake: a sandy shore ring
  for (let i = 0; i < 48; i++) {
    const a0 = i / 48 * TAU, a1 = (i + 1) / 48 * TAU, r0 = 0.78, r1 = 0.98;
    const P = (a, r) => [LK.x + Math.cos(a) * LK.rx * r, 0.015, LK.z + Math.sin(a) * LK.rz * r];
    K.quad4(P(a0, r0), P(a1, r0), P(a1, r1), P(a0, r1), 0xe2d2a0, { uv: K.TX.sand, ns: 1 }, [0, 1, 0]);
  }
}

// ================================================================ roads
const RANK_Y = [0.034, 0.03, 0.026];
function roadSkip(rd, s){ return rd.from !== undefined && s < rd.from; }
function ribbon(rd, off0, off1, y, hex, tex, tl, o){
  // a strip beside the centre line from off0 to off1 (metres, right = +), the texture repeating every tl metres
  const P = rd.pts, C = rd.cum;
  for (let i = 1; i < P.length; i++) {
    if (roadSkip(rd, C[i])) continue;
    const a = P[i - 1], b = P[i];
    const dA = dirAt(P, i - 1), dB = dirAt(P, i);
    const p = (q, d, off) => [q[0] - d[1] * off, y, q[1] + d[0] * off];
    const u0 = C[i - 1] / tl, u1 = C[i] / tl;
    const uv = tex ? [0, u0 % 1, 1, u0 % 1, 1, u0 % 1 + (u1 - u0), 0, u0 % 1 + (u1 - u0)] : null;
    K.quad4(p(a, dA, off0), p(a, dA, off1), p(b, dB, off1), p(b, dB, off0), hex, Object.assign({ ns: 1 }, o, tex ? { uv: tex } : null), [0, 1, 0], uv && null);
  }
}
function dirAt(P, i){
  const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}
function nearJunction(rd, s, pad){ for (const q of rd.junc) if (Math.abs(q.s - s) < q.j.half + (pad || 0)) return true; return false; }
function lineAlong(rd, off, w, y, hex, dash, gap){
  // a painted line at offset off, dashed (dash, gap metres) or solid (dash 0); none across junctions
  const P = rd.pts, C = rd.cum, len = rd.len;
  const step = dash ? dash + gap : 6;
  for (let s = (rd.from || 0) + 1; s < len - 1; s += step) {
    const e = Math.min(len - 1, s + (dash || step));
    if (nearJunction(rd, s, 3) || nearJunction(rd, e, 3)) continue;
    const a = A.pointAt(rd, s), b = A.pointAt(rd, e);
    const pa = [a.x - a.dz * off, y, a.z + a.dx * off], pb = [b.x - b.dz * off, y, b.z + b.dx * off];
    const nx = -(b.z - a.z), nz = b.x - a.x, nl = Math.hypot(nx, nz) || 1, hx = nx / nl * w / 2, hz = nz / nl * w / 2;
    K.quad4([pa[0] - hx, y, pa[2] - hz], [pa[0] + hx, y, pa[2] + hz], [pb[0] + hx, y, pb[2] + hz], [pb[0] - hx, y, pb[2] - hz], hex, { ns: 1 }, [0, 1, 0]);
    void C; void P;
  }
}
function roads(){
  const H = 1100;
  for (const rd of W.roads) {
    const y = RANK_Y[rd.rank === undefined ? 1 : Math.min(2, rd.rank)] || 0.03;
    const asph = rd.surf || (rd.kind === 'country' ? 0x5a5c60 : 0x4a4e55);
    ribbon(rd, -rd.half, rd.half, y, asph, K.TX.asphalt, 8);
    // lines
    const mk = rd.marks || 'street', ly = y + 0.008;
    if (mk === 'hw') {
      lineAlong(rd, 0, 0.18, ly, 0xf2d04a, 0, 0);
      lineAlong(rd, -0.3, 0.12, ly, 0xf2d04a, 0, 0);
      lineAlong(rd, rd.lane, 0.14, ly, 0xf4f4f0, 3, 6); lineAlong(rd, -rd.lane, 0.14, ly, 0xf4f4f0, 3, 6);
      lineAlong(rd, rd.half - 0.5, 0.16, ly, 0xf4f4f0, 0, 0); lineAlong(rd, -rd.half + 0.5, 0.16, ly, 0xf4f4f0, 0, 0);
    } else if (mk === 'street') {
      lineAlong(rd, 0, 0.16, ly, 0xf2d04a, 3, 4);
      lineAlong(rd, rd.half - 0.4, 0.13, ly, 0xf4f4f0, 0, 0); lineAlong(rd, -rd.half + 0.4, 0.13, ly, 0xf4f4f0, 0, 0);
    } else if (mk === 'country') {
      lineAlong(rd, 0, 0.14, ly, 0xf4f4f0, 4, 6);
      lineAlong(rd, rd.half - 0.35, 0.12, ly, 0xf4f4f0, 0, 0); lineAlong(rd, -rd.half + 0.35, 0.12, ly, 0xf4f4f0, 0, 0);
    } else if (mk === 'lane') lineAlong(rd, 0, 0.12, ly, 0xe8e2d0, 2, 8);
    // kerbs and sidewalks (streets with walks), or a gravel verge
    if (rd.walks) { ribbon(rd, rd.half, rd.half + 2.6, 0.12, 0xc8c2b6, K.TX.paver, 2.5); ribbon(rd, -rd.half - 2.6, -rd.half, 0.12, 0xc8c2b6, K.TX.paver, 2.5); if (!L.low) kerbs(rd); }
    else if (rd.kind === 'country') { ribbon(rd, rd.half, rd.half + 0.9, 0.012, 0xb8a884, K.TX.dirt, 3); ribbon(rd, -rd.half - 0.9, -rd.half, 0.012, 0xb8a884, K.TX.dirt, 3); }
    void H;
  }
  // junction pads: cover the joins (a disc a little over the widest road there)
  for (const j of W.junctions) {
    const r = j.half + 1.2, n = 14, y = 0.038;
    if (Math.abs(j.x) < 150 && Math.abs(j.z) < 150) continue;
    for (let i = 0; i < n; i++) {
      const a0 = i / n * TAU, a1 = (i + 1) / n * TAU;
      K.tri3([j.x, y, j.z], [j.x + Math.cos(a1) * r, y, j.z + Math.sin(a1) * r], [j.x + Math.cos(a0) * r, y, j.z + Math.sin(a0) * r], 0x4a4e55, { ns: 1, uv: K.TX.asphalt }, [0, 1, 0]);
    }
  }
}
function kerbs(rd){
  // the kerb's face: a thin vertical strip at the road's edge, both sides
  for (const side of [1, -1]) {
    const P = rd.pts, C = rd.cum, off = side * rd.half;
    for (let i = 1; i < P.length; i++) {
      if (roadSkip(rd, C[i])) continue;
      const a = P[i - 1], b = P[i], dA = dirAt(P, i - 1), dB = dirAt(P, i);
      K.quad4([a[0] - dA[1] * off, 0.02, a[1] + dA[0] * off], [b[0] - dB[1] * off, 0.02, b[1] + dB[0] * off], [b[0] - dB[1] * off, 0.13, b[1] + dB[0] * off], [a[0] - dA[1] * off, 0.13, a[1] + dA[0] * off], 0xb8b2a6, { ns: 1 }, [-dA[1] * -side, 0, dA[0] * -side]);
    }
  }
}
function lamps(){
  for (const rd of W.roads) {
    if (!rd.lamps) continue;
    const style = rd.lamps === 'park' ? 1 : 0, gap = rd.lamps === 'hw' ? 42 : rd.lamps === 'park' ? 26 : 34;
    let side = 1, n = 0;
    for (let s = (rd.from || 0) + 12; s < rd.len - 6; s += gap) {
      if (nearJunction(rd, s, 6)) continue;
      const p = A.pointAt(rd, s);
      const sides = rd.lamps === 'hw' ? [1, -1] : [side];
      side = -side;
      for (const sd of sides) {
        const off = sd * (rd.half + (rd.walks ? 1.9 : 1.3));
        const x = p.x - p.dz * off, z = p.z + p.dx * off;
        if (A.onBridge(x, z) && rd.name !== 'Golden Acorn Way' && rd.name !== 'Bay Causeway') continue;
        if (A.waterAt(x, z) || A.roadGap(x, z, 3) < 0.6) continue;
        if (Math.abs(x) < 150 && Math.abs(z) < 150) continue;
        // the arm reaches over the road: face the centre line
        const yaw = Math.atan2(-(p.x - x), -(p.z - z));
        K.lamp(x, z, yaw, style); n++;
      }
    }
    L.stats.lamps = (L.stats.lamps || 0) + n;
  }
}

// ================================================================ the Golden Acorn Bridge (z 0, x 350..550) and the Millrace Bridge (z 620)
const GOLD = 0xd9a23a, GOLD_D = 0xb07c24;
function cable(pts, r, hex){
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz);
    // a cylinder along the segment: yaw then pitch from vertical
    const yaw = Math.atan2(dx, dz), pitch = Math.acos(clamp(dy / l, -1, 1));
    K.cyr((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, r, l, hex, null, 6, yaw, pitch, 0);
  }
}
function goldenBridge(){
  const B = A.BRIDGES[0], z = B.z, x0 = B.x0, x1 = B.x1, rail = B.rail;
  // the deck: a box girder under the road, sidewalks, railings
  K.bb(x0, x1, -1.9, -0.02, z - rail - 0.6, z + rail + 0.6, 0x9c8f7c, { uv: K.TX.concrete });
  K.bb(x0, x1, -2.6, -1.9, z - rail + 1.5, z + rail - 1.5, 0x7a6e5e);
  for (const sd of [-1, 1]) {
    K.bb(x0, x1, 0, 0.18, sd > 0 ? z + 9 : z - rail, sd > 0 ? z + rail : z - 9, 0xcfc6b4, { uv: K.TX.paver });
    const rz = z + sd * (rail + 0.3);
    K.bb(x0, x1, 1.02, 1.14, rz - 0.07, rz + 0.07, GOLD_D); K.bb(x0, x1, 0.55, 0.62, rz - 0.05, rz + 0.05, GOLD_D);
    for (let x = x0; x <= x1; x += 2.5) K.bb(x - 0.06, x + 0.06, 0.18, 1.14, rz - 0.06, rz + 0.06, GOLD_D);
  }
  // the towers: two legs each side of the deck, cross beams, an acorn on top
  const TX_ = [400, 500], TOP = 62, LEG = rail + 2.2;
  for (const tx of TX_) {
    K.bb(tx - 9, tx + 9, A.RIVER.y - 2, 0.6, z - LEG - 4, z + LEG + 4, 0xa89c88, { uv: K.TX.stone });     // the pier in the river
    for (const sd of [-1, 1]) {
      const zz = z + sd * LEG;
      K.bb(tx - 2, tx + 2, 0.6, TOP, zz - 1.6, zz + 1.6, GOLD);
      // the legs' recessed panels
      for (let y = 6; y < TOP - 4; y += 8) { K.bb(tx - 2.08, tx + 2.08, y, y + 0.5, zz - 1.66, zz + 1.66, GOLD_D); }
      K.bb(tx - 2.4, tx + 2.4, TOP, TOP + 1.2, zz - 2, zz + 2, GOLD_D);
      // the acorn: a nut and a cap
      K.shp(K.T.ball, tx, TOP + 3.1, zz, 1.7, 2.2, 1.7, 0xc98a3a);
      K.shp(K.T.hemi, tx, TOP + 4.1, zz, 2.1, 1.2, 2.1, 0x7a5230);
      K.cy(tx, TOP + 5.2, zz, 0.25, 0.9, 0x6b4a2e, null, 6);
      K.halo(tx, TOP + 6.6, zz, 0xff4030, 0.9);
    }
    for (const y of [16, 36, TOP - 3]) K.bb(tx - 1.5, tx + 1.5, y, y + 3, z - LEG, z + LEG, GOLD);
    // portal arches under the lowest beam (a lighter band)
    K.bb(tx - 1.6, tx + 1.6, 14.5, 16, z - LEG + 1.6, z + LEG - 1.6, 0xe8b84a, { glow: 0xffd070, gi: 0.6, th: 0.1 });
  }
  // the main cables: anchor -> tower top -> sag -> tower top -> anchor; the hangers
  // the main cables end in anchor blocks on the bridge's ends, between River Drive / Quay Road and the water
  const AX0 = 356, AX1 = 544;
  const yC = (x) => {
    if (x <= 400) { const t = (x - AX0) / (400 - AX0); return 4 + (TOP - 1 - 4) * t * t; }
    if (x >= 500) { const t = (AX1 - x) / (AX1 - 500); return 4 + (TOP - 1 - 4) * t * t; }
    const t = (x - 450) / 50; return 7 + (TOP - 1 - 7) * t * t;
  };
  for (const sd of [-1, 1]) {
    const zz = z + sd * LEG, pts = [];
    for (let x = AX0; x <= AX1 + 0.01; x += 6.25) pts.push([x, yC(x), zz]);
    cable(pts, 0.32, GOLD_D);
    for (let x = AX0 + 6.25; x < AX1 - 1; x += 6.25) { if (Math.abs(x - 400) < 3 || Math.abs(x - 500) < 3) continue; const top = yC(x); if (top > 1.5) K.bb(x - 0.05, x + 0.05, 0.4, top, zz - 0.05, zz + 0.05, GOLD_D); }
    for (const ax of [AX0 - 1, AX1 + 1]) { K.bb(ax - 2.4, ax + 2.4, 0, 5.2, zz - 1.4, zz + 1.4, 0xa89c88, { uv: K.TX.stone }); K.bb(ax - 2.6, ax + 2.6, 5.2, 5.6, zz - 1.6, zz + 1.6, GOLD_D); K.col(ax - 2.4, ax + 2.4, zz - 1.4, zz + 1.4, 5); }
  }
  // the name plate at both ends
  // lamps along the deck
  for (let x = x0 + 12; x < x1 - 6; x += 25) for (const sd of [-1, 1]) K.lamp(x, z + sd * (rail - 0.6), sd > 0 ? 0 : PI, 0);
}
function millraceBridge(){
  const B = A.BRIDGES[1], z = B.z, rail = B.rail, RED = 0xb8402e, RED_D = 0x8a2e22;
  K.bb(B.x0, B.x1, -1.6, -0.02, z - rail - 0.6, z + rail + 0.6, 0x8c8478, { uv: K.TX.concrete });
  for (const sd of [-1, 1]) {
    const rz = z + sd * (rail + 0.3);
    K.bb(B.x0, B.x1, 0.95, 1.05, rz - 0.06, rz + 0.06, RED_D);
    for (let x = B.x0; x <= B.x1; x += 3) K.bb(x - 0.05, x + 0.05, 0, 1.05, rz - 0.05, rz + 0.05, RED_D);
  }
  // two arches over the water, from quay to quay, with hangers
  const a0 = A.RIVER.x0, a1 = A.RIVER.x1, span = a1 - a0, H = 24;
  for (const sd of [-1, 1]) {
    const zz = z + sd * (rail + 1.2), pts = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24, x = a0 + span * t; pts.push([x, 0.5 + H * Math.sin(PI * t), zz]); }
    cable(pts, 0.7, RED);
    for (let i = 1; i < 24; i++) { const t = i / 24, x = a0 + span * t, y = 0.5 + H * Math.sin(PI * t); K.bb(x - 0.08, x + 0.08, 0.3, y, zz - 0.08, zz + 0.08, RED_D); }
  }
  for (let i = 2; i < 23; i += 3) { const t = i / 24, x = a0 + span * t, y = 0.5 + H * Math.sin(PI * t); K.bb(x - 0.3, x + 0.3, y - 0.3, y + 0.3, z - rail - 1.2, z + rail + 1.2, RED); }
  for (const x of [a0 + 2, a1 - 2]) K.bb(x - 4, x + 4, A.RIVER.y - 1, 0.5, z - rail - 3, z + rail + 3, 0xa89c88, { uv: K.TX.stone });
}
// the Bay Causeway: Golden Acorn Way on across the bay on a low concrete deck and piers, white railings
function causeway(){
  const B = A.BRIDGES.find((b) => b.name === 'Bay Causeway'); if (!B) return;
  const z = B.z, rail = B.rail;
  K.bb(B.x0, B.x1, -1.4, -0.02, z - rail - 0.6, z + rail + 0.6, 0xa49c90, { uv: K.TX.concrete });
  K.bb(B.x0, B.x1, -0.05, 0.12, z - rail - 0.7, z - rail - 0.4, 0xd8d4cc); K.bb(B.x0, B.x1, -0.05, 0.12, z + rail + 0.4, z + rail + 0.7, 0xd8d4cc);
  for (const sd of [-1, 1]) {
    const rz = z + sd * (rail + 0.3);
    K.bb(B.x0, B.x1, 0.95, 1.07, rz - 0.07, rz + 0.07, 0xf2f0ea); K.bb(B.x0, B.x1, 0.5, 0.56, rz - 0.05, rz + 0.05, 0xf2f0ea);
    for (let x = B.x0; x <= B.x1; x += 2.5) K.bb(x - 0.05, x + 0.05, 0, 1.07, rz - 0.05, rz + 0.05, 0xe4e2dc);
  }
  for (let x = B.x0 + 10; x < B.x1 - 4; x += 22) { K.bb(x - 1.1, x + 1.1, A.SEA.y - 4, -1.4, z - rail + 1, z + rail - 1, 0x9a9284, { uv: K.TX.stone }); K.bb(x - 1.6, x + 1.6, A.SEA.y - 0.2, A.SEA.y + 0.25, z - rail + 0.5, z + rail - 0.5, 0x8a8274); }
}
// the Nutline: a railway viaduct on stone piers along the park (x 290)
function viaduct(){
  const V = A.VIADUCT;
  for (let z = V.z0; z < V.z1; z += 22) {
    if (A.roadGap(V.x, z, 10) < 1.5) { /* over a road: a longer steel span, no pier */ }
    else { K.bb(V.x - 2.2, V.x + 2.2, 0, V.y - 1, z - 1.4, z + 1.4, 0xb4a48a, { uv: K.TX.stone }); K.col(V.x - 2.2, V.x + 2.2, z - 1.4, z + 1.4, 3); }
  }
  K.bb(V.x - 3.6, V.x + 3.6, V.y - 1, V.y, V.z0, V.z1, 0x9a8c76, { uv: K.TX.concrete });
  for (const sd of [-1, 1]) { K.bb(V.x + sd * 3.5 - 0.1, V.x + sd * 3.5 + 0.1, V.y, V.y + 1.0, V.z0, V.z1, 0x8a7c66); K.bb(V.x + sd * 0.72 - 0.06, V.x + sd * 0.72 + 0.06, V.y, V.y + 0.18, V.z0, V.z1, 0x6a6e74); }
  for (let z = V.z0; z < V.z1; z += 1.2) K.bb(V.x - 1.1, V.x + 1.1, V.y, V.y + 0.1, z, z + 0.25, 0x6a4e34);
}

// ================================================================ Acorn Ridge and its tunnel, hills, forests, mountains
function ridge(){
  const b = A.BLOCKS.find((q) => q.id === 'ridge'); if (!b) return;
  const xm = (b.x0 + b.x1) / 2, hw = (b.x1 - b.x0) / 2, cut = b.cut;
  const h = (x, z) => {
    const u = 1 - Math.abs(x - xm) / hw;                         // 0 at the edges, 1 on the crest
    const along = clamp(Math.min(z - b.z0, b.z1 - z) / 60, 0, 1); // tapering at the ends
    return 9 + (u * u * (3 - 2 * u)) * 34 * (0.7 + 0.6 * A.fbm(x * 0.02, z * 0.02)) * along + (1 - along) * 0;
  };
  // the top surface, 15 m cells
  const S = 15;
  for (let x = b.x0; x < b.x1 - 0.01; x += S) for (let z = b.z0; z < b.z1 - 0.01; z += S) {
    const xa = x, xb = Math.min(x + S, b.x1), za = z, zb = Math.min(z + S, b.z1);
    const col = A.fbm(x * 0.03, z * 0.03) > 0.5 ? 0x7a8a52 : 0x6c7c48;
    K.quad4([xa, h(xa, za), za], [xb, h(xb, za), za], [xb, h(xb, zb), zb], [xa, h(xa, zb), zb], col, { ns: 1, uv: K.TX.grass }, [0, 1, 0]);
  }
  // rock faces down to the ground along both long sides, with the tunnel's portals cut out
  for (const [x, f] of [[b.x0, 3], [b.x1, 1]]) {
    for (let z = b.z0; z < b.z1 - 0.01; z += S) {
      const za = z, zb = Math.min(z + S, b.z1);
      const pieces = cut && zb > cut[0] && za < cut[1] ? [[za, cut[0]], [cut[1], zb]] : [[za, zb]];
      for (const [p, q] of pieces) if (q - p > 0.01) K.quad4([x, 0, p], [x, 0, q], [x, h(x, q), q], [x, h(x, p), p], 0x8a7e6a, { uv: K.TX.stone }, [f === 1 ? 1 : -1, 0, 0]);
      // above the portal
      if (cut && zb > cut[0] && za < cut[1]) K.quad4([x, 6.6, cut[0]], [x, 6.6, cut[1]], [x, h(x, cut[1]), cut[1]], [x, h(x, cut[0]), cut[0]], 0x8a7e6a, { uv: K.TX.stone }, [f === 1 ? 1 : -1, 0, 0]);
    }
  }
  // the tunnel: walls, a ceiling, lights, portals with the name
  if (cut) {
    const z0 = cut[0], z1 = cut[1];
    K.tiles(0, b.x0, b.x1, 0, 6.6, z0, K.TX.concrete, 0xcfc8bc, 3);
    K.tiles(2, b.x0, b.x1, 0, 6.6, z1, K.TX.concrete, 0xcfc8bc, 3);
    K.bb(b.x0, b.x1, 6.6, 7.2, z0, z1, 0x8a847a);
    for (let x = b.x0 + 4; x < b.x1; x += 8) for (const zz of [z0 + 0.2, z1 - 0.2]) K.bb(x - 1.2, x + 1.2, 5.4, 5.7, zz - 0.12, zz + 0.12, 0xfff2cc, { glow: 0xffd890, gi: 1.4, th: 0.02 });
    for (const x of [b.x0, b.x1]) {
      const sx = x === b.x0 ? -1 : 1;
      K.bb(x + sx * 0.0 - 0.6, x + sx * 0.0 + 0.6, 0, 8.4, z0 - 1.6, z0, 0xb8ad98, { uv: K.TX.stone });
      K.bb(x - 0.6, x + 0.6, 0, 8.4, z1, z1 + 1.6, 0xb8ad98, { uv: K.TX.stone });
      K.bb(x - 0.7, x + 0.7, 6.6, 8.6, z0 - 1.6, z1 + 1.6, 0xb8ad98, { uv: K.TX.stone });
      if (K.CS.tunnel) { K.pushF(x + sx * 0.72, 0, 0, sx > 0 ? HP : -HP); K.qd(0, 7.6, 0.02, 11, 1.3, 0, 0xffffff, { uv: K.CS.tunnel, glow: 0xfff0d0, gi: 0.5, th: 0.4 }); K.popF(); }
    }
  }
}
function hills(){
  for (const b of A.BLOCKS) {
    if (!/hills|edge|headland/.test(b.id)) continue;
    const big = /edge/.test(b.id), area = (b.x1 - b.x0) * (b.z1 - b.z0);
    const n = Math.min(big ? 26 : 34, Math.max(2, Math.round(area / (big ? 26000 : 9000))));
    for (let i = 0; i < n; i++) {
      let x = rr(b.x0, b.x1), z = rr(b.z0, b.z1);
      // the edge's mountains stand back from the playable area (they're the horizon, not a wall beside you)
      if (big) { if (b.id === 'edgeW') x = rr(-1100, -1060); if (b.id === 'edgeN') z = rr(-1100, -1060); if (b.id === 'edgeS') z = rr(1060, 1100); }
      const s = big ? rr(60, 110) : rr(40, 80), hh = big ? rr(50, 120) : rr(18, 46);
      // (the passes over the world's seams stay open: a mountain on one is moved aside)
      if (b.cutX) { const cx = (b.cutX[0] + b.cutX[1]) / 2, m = s * 1.05 + 18; if (Math.abs(x - cx) < m) x = cx + (x < cx ? -m : m); }
      if (b.cut) { const cz = (b.cut[0] + b.cut[1]) / 2, m = s * 1.35 + 18; if (Math.abs(z - cz) < m) z = cz + (z < cz ? -m : m); }
      const col = big ? rpick([0x7a8c5e, 0x84946a, 0x72845a]) : rpick([0x6e8a4a, 0x76924e, 0x66804a]);
      K.shp(K.T.blob, x, hh * 0.25, z, s, hh, s * rr(0.8, 1.3), col, { ns: 1 }, rr(0, TAU));
      if (big && hh > 110) K.shp(K.T.blob, x, hh * 0.25 + hh * 0.72, z, s * 0.32, hh * 0.25, s * 0.32, 0xf2f2f2, null, rr(0, TAU));
    }
    // a belt of trees at the foot of the low hills
    if (!big) for (let i = 0; i < n * 3; i++) { const x = rr(b.x0, b.x1), z = rr(b.z0, b.z1); if (A.roadGap(x, z, 20) > 6) { const s = rr(1.0, 1.6), k = R() < 0.6 ? 'pine' : 'round'; K.deco(() => K.tree(x, z, s, k, false)); } }
  }
}
function forests(){
  for (const b of A.BLOCKS) {
    if (!/pines/.test(b.id)) continue;
    // dense along the edges you drive past, sparse inside (the fog hides the middle)
    const per = 2 * ((b.x1 - b.x0) + (b.z1 - b.z0));
    for (let s = 0; s < per; s += 7) {
      let x, z; const w = b.x1 - b.x0, d = b.z1 - b.z0;
      if (s < w) { x = b.x0 + s; z = b.z0 + rr(2, 24); } else if (s < w + d) { x = b.x1 - rr(2, 24); z = b.z0 + s - w; } else if (s < 2 * w + d) { x = b.x1 - (s - w - d); z = b.z1 - rr(2, 24); } else { x = b.x0 + rr(2, 24); z = b.z1 - (s - 2 * w - d); }
      if (A.roadGap(x, z, 12) < 3) continue;
      const sc = rr(1.2, 2.0); K.deco(() => K.tree(x, z, sc, 'pine', false));
    }
    const n = Math.round((b.x1 - b.x0) * (b.z1 - b.z0) / 2600);
    for (let i = 0; i < n; i++) { const x = rr(b.x0 + 25, b.x1 - 25), z = rr(b.z0 + 25, b.z1 - 25), sc = rr(1.3, 2.2); K.deco(() => K.tree(x, z, sc, 'pine', false)); }
  }
}

// ================================================================ build / frame
function build(hx, w, api){
  HX = hx; THREE = hx.THREE; W = w; A = api;
  K = window.HeistCity && window.HeistCity.kit;
  if (!K) { console.warn('HeistWorldLook: no HeistCity.kit, the world stays plain'); return; }
  L.low = HX.quality === 'low';
  R = A.seeded(424242);
  const t0 = performance.now();
  K.begin({ rng: A.seeded(1337), roadHit: (x0, x1, z0, z1) => A.rectGap(x0, x1, z0, z1) < 0 });
  part('ground', ground);
  part('roads', roads);
  part('lamps', lamps);
  part('water', water);
  part('bridges', () => { goldenBridge(); millraceBridge(); causeway(); });
  part('viaduct', viaduct);
  part('ridge', ridge);
  part('hills', hills);
  part('forests', forests);
  if (window.HeistWorldRegions) part('regions', () => window.HeistWorldRegions.build(HX, K, A, W, { rr, rpick, R }));
  const out = K.end();
  for (const e of out.meshes) { HX.scene.add(e.mesh); L.meshes.push(e); }
  L.light = out.light;
  L.stats.tris = out.stats.tris; L.stats.meshes = out.meshes.length; L.stats.ms = Math.round(performance.now() - t0);
  W.built = true; L.built = true;
  console.log('HeistWorldLook: ' + L.meshes.length + ' meshes, ' + L.stats.tris + ' triangles, ' + (L.stats.lamps || 0) + ' lamps in ' + L.stats.ms + ' ms' + (L.errs ? ' (' + L.errs + ' parts failed)' : ''));
}
function frame(hx, dt){
  if (!L.built) return;
  L.t += dt;
  // what's out in the fog isn't drawn
  const vp = K.viewers(), D = K.viewDist();
  for (const e of L.meshes) {
    const bs = e.mesh.geometry.boundingSphere; let vis = false;
    for (const p of vp) { const dx = p.x - bs.center.x, dz = p.z - bs.center.z, r = D + bs.radius; if (dx * dx + dz * dz < r * r) { vis = true; break; } }
    e.mesh.visible = vis;
  }
  for (const m of L.water) {
    const g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
    const c = m.position, rad = g.boundingSphere.radius * Math.max(m.scale.x, m.scale.z);
    m.visible = vp.some((p) => { const dx = p.x - c.x, dz = p.z - c.z, r = D + rad; return dx * dx + dz * dz < r * r; });
  }
  // the lamps' halos and pools (the city's frame shows them at night; we say whether anyone is out here)
  if (L.light) L.light.on = vp.some((p) => Math.abs(p.x) > 140 || Math.abs(p.z) > 140);
  if (window.HeistWorldRegions && window.HeistWorldRegions.frame) { try { window.HeistWorldRegions.frame(HX, dt, L); } catch (e) { if (!L.rerr) { L.rerr = 1; console.error('HeistWorldRegions.frame', e); } } }
}
window.HeistWorldLook = { build, frame, get stats(){ return L.stats; } };
})();
