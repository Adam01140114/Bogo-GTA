/* Bogo GTA: the endless world (js/endless.js) - window.HeistEndless = { init, ready, frame, minimap }
 *
 * A world made up as you drive, the same every time for the same seed, with no edge. Everything comes from pure
 * functions of position (noise), so any piece can be built, thrown away and built again and match its neighbours:
 *  - districts: downtown towers, city blocks, suburbs, industrial estates, farmland and forest; rivers and lakes
 *  - roads on a 64 m lattice (nodes jittered outside the city): every street in town, some in the suburbs,
 *    winding country roads out in the country, avenues every 4th line and a highway every 16th (so it's all joined
 *    up), bridges where they cross water
 *  - streamed in 128 m chunks: the road graph (HX.roads: traffic, police, events drive on it) ~800 m round the
 *    players, the look (ground, roads, pavements, buildings, houses, trees, water) ~330 m round each camera, one
 *    chunk built a frame; colliders, parking spaces and pavement loops come and go with their chunk
 * Contracts it fills (the hand-made world's): HX.waterAt, HX.coverAt, HX.parkSpots, HX.spots.sidewalkLoops,
 * HX.signal (traffic lights at the city's crossings). On when HX.endless (index.html; ?classic gives the old world).
 */
(function () {
'use strict';
let HX = null, T = null;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const L = 64, CC = 2, CW = L * CC;            // lattice spacing, cells a chunk, chunk width (m)
const GRAPH_R = 6, VIS_R = 330;                // chunks of road graph round a player; metres of look round a camera
const E = { on: false, seed: 1, chunks: new Map(), lat: new Map(), nid: 1e6, eidx: new Map(), queue: [], built: 0, dropped: 0, ms: 0, stats: { graph: 0, look: 0 }, mats: null, sig: [], t: 0 };

// ---------------------------------------------------------------- noise (seeded)
function hash3(i, j, s){ let h = (i | 0) * 374761393 + (j | 0) * 668265263 + (s | 0) * 1442695041; h = (h ^ (h >>> 13)) * 1274126177; h = h ^ (h >>> 16); return (h >>> 0) / 4294967296; }
function vnoise(x, z, s){
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return lerp(lerp(hash3(i, j, s), hash3(i + 1, j, s), u), lerp(hash3(i, j + 1, s), hash3(i + 1, j + 1, s), u), v);
}
const fbm = (x, z, s) => vnoise(x, z, s) * 0.6 + vnoise(x * 2.03 + 5.1, z * 2.03 - 3.7, s + 1) * 0.28 + vnoise(x * 4.1 - 2.3, z * 4.1 + 8.9, s + 2) * 0.12;
const S = (k) => E.seed * 31 + k;

// ---------------------------------------------------------------- what's where
// how built-up a place is (0 country .. 1 downtown); the start is always in town
function urban(x, z){
  const d2 = (x * x + z * z) / (520 * 520);
  return fbm(x / 1300, z / 1300, S(1)) * 0.78 + fbm(x / 380, z / 380, S(2)) * 0.22 + 0.34 * Math.exp(-d2) - 0.04;
}
const DIST = ['downtown', 'city', 'suburb', 'industrial', 'farm', 'forest'];
// a lattice cell's district (cell i,j spans nodes i..i+1, j..j+1)
function cellDistrict(i, j){
  const x = (i + 0.5) * L, z = (j + 0.5) * L, u = urban(x, z);
  if (u > 0.68) return 'downtown';
  const ind = vnoise(x / 420, z / 420, S(3));
  if (u > 0.55) return ind > 0.7 ? 'industrial' : 'city';
  if (u > 0.45) return ind > 0.74 ? 'industrial' : 'suburb';
  return vnoise(x / 300, z / 300, S(4)) > 0.56 ? 'forest' : 'farm';
}
const townish = (d) => d === 'downtown' || d === 'city' || d === 'industrial';
// water: rivers winding across everything, lakes out in the country (never at the start)
function riverAt(x, z){
  const w = vnoise(x / 600, z / 600, S(6)) * 140;
  const n = fbm((x + w) / 900, (z - w) / 900, S(5));
  return Math.abs(n - 0.5) < 0.022 + vnoise(x / 200, z / 200, S(7)) * 0.012;
}
function lakeAt(x, z){ return urban(x, z) < 0.42 && fbm(x / 420, z / 420, S(8)) > 0.7; }
function wetAt(x, z){ if (x * x + z * z < 260 * 260) return false; return riverAt(x, z) || lakeAt(x, z) || seaAt(x, z); }

// ---------------------------------------------------------------- the big regions (WORLD.md): desert, snow, the coast
// Two fields far larger than any district - warmth (hot and dry: desert; cold: snow) and the sea - each with its own
// seed stream. The start (inside ~800 m) is always temperate dry land; regions fade in over a few hundred metres,
// so their edges follow the fields, never the chunks. Districts keep their names (js/wanted.js, traffic and the
// police read them): a region changes how a district looks and what grows there, not what it is.
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const away = (x, z) => sstep(800, 1500, Math.hypot(x, z));
const warmth = (x, z) => fbm(x / 2600, z / 2600, S(40)) * 0.82 + vnoise(x / 640, z / 640, S(41)) * 0.18;
const CLIM = { desert: [0.585, 0.635], snow: [0.415, 0.365], sea: 0.655, beach: 0.032 };
function biomeW(x, z){
  const a = away(x, z); if (a <= 0) return { desert: 0, snow: 0 };
  const w = warmth(x, z);
  return { desert: sstep(CLIM.desert[0], CLIM.desert[1], w) * a, snow: sstep(CLIM.snow[0], CLIM.snow[1], w) * a };
}
// the sea: one coastline, continuous across the world (never within ~800 m of the start)
const seaV = (x, z) => fbm(x / 3400, z / 3400, S(42)) + vnoise(x / 520, z / 520, S(43)) * 0.05 - (1 - away(x, z)) * 0.45;
function seaAt(x, z){ return seaV(x, z) > CLIM.sea; }
function beachW(x, z){ const v = seaV(x, z); return v > CLIM.sea ? 1 : sstep(CLIM.sea - CLIM.beach, CLIM.sea - CLIM.beach * 0.35, v); }
// ---------------------------------------------------------------- landmarks (js/landmarks.js builds them; WORLD.md)
// at most one in every LMR x LMR cells, in a cell picked by the seed, its type chosen by the place round it
const LMR = 12;
function landmarkOf(I, J){
  const C = E.lmc || (E.lmc = new Map()); if (E.lmcSeed !== E.seed) { C.clear(); E.lmcSeed = E.seed; }
  const key = I + ',' + J; if (C.has(key)) return C.get(key);
  let out = null;
  const i = I * LMR + 2 + Math.floor(hash3(I, J, S(50)) * 8), j = J * LMR + 2 + Math.floor(hash3(J, I, S(51)) * 8);
  const cx = (i + 0.5) * L, cz = (j + 0.5) * L, h = hash3(I * 7 + 1, J * 11 - 3, S(52)), h2 = hash3(I * 13 - 5, J * 5 + 2, S(53));
  if (Math.hypot(cx, cz) > 380 && h < 0.62 && !wetAt(cx, cz)) {
    const d = cellDistrict(i, j), b = biomeAt(cx, cz), B = cellRect(i, j), w = B.x1 - B.x0, dd = B.z1 - B.z0;
    const road = !!(edgeStyle(i, j, 0) || edgeStyle(i, j + 1, 0) || edgeStyle(i, j, 1) || edgeStyle(i + 1, j, 1));
    let seaNear = false; for (let q = 0; q < 8 && !seaNear; q++) seaNear = seaAt(cx + Math.cos(q * 0.785) * 110, cz + Math.sin(q * 0.785) * 110);
    let type = null;
    if (h2 < 0.05 && road) type = 'acorn';
    else if (b === 'beach' || seaNear) type = seaNear ? 'lighthouse' : null;
    else if (b === 'desert') type = h2 < 0.2 || !road ? 'ufo' : h2 < 0.62 ? 'diner' : 'gas';
    else if (b === 'snow') type = d === 'forest' || d === 'farm' ? (h2 < 0.5 ? 'cabin' : 'observatory') : 'observatory';
    else if (d === 'downtown' || d === 'city') type = w > 36 && dd > 36 ? 'stadium' : null;
    else if (d === 'suburb' || d === 'industrial') type = h2 < 0.5 || !road ? 'waterTower' : 'gas';
    else if (d === 'farm') type = h2 < 0.6 ? 'windmills' : 'waterTower';
    else if (d === 'forest') type = 'cabin';
    if (type && w > 24 && dd > 24) out = { type, id: type + '@' + I + ',' + J, i, j, x: cx, z: cz };
  }
  C.set(key, out); return out;
}
function landmarkAt(i, j){ const lm = landmarkOf(Math.floor(i / LMR), Math.floor(j / LMR)); return lm && lm.i === i && lm.j === j ? lm : null; }
// one word for a place: sea, beach, desert, snow or temperate
function biomeAt(x, z){
  if (seaAt(x, z)) return 'sea';
  if (beachW(x, z) > 0.5) return 'beach';
  const w = biomeW(x, z);
  return w.desert > 0.5 ? 'desert' : w.snow > 0.5 ? 'snow' : 'temperate';
}

// ---------------------------------------------------------------- the lattice
function nodeDistrict(i, j){
  // the most built-up of the four cells round it
  const ds = [cellDistrict(i - 1, j - 1), cellDistrict(i, j - 1), cellDistrict(i - 1, j), cellDistrict(i, j)];
  for (const d of DIST) if (ds.indexOf(d) >= 0) return d;
  return 'farm';
}
// where a crossing is: on the grid in town, nudged about outside it (the arterials stay straighter)
function latPos(i, j){
  const d = nodeDistrict(i, j);
  const amp = d === 'downtown' || d === 'city' ? 0 : d === 'industrial' ? 2 : d === 'suburb' ? 7 : 13;
  const art = i % 4 === 0 || j % 4 === 0 ? 0.35 : 1;
  return { x: i * L + (hash3(i, j, S(11)) - 0.5) * 2 * amp * art, z: j * L + (hash3(i, j, S(12)) - 0.5) * 2 * amp * art };
}
const HW = { half: 9, lane: 4.5, speed: 24, kind: 'highway', rank: 0, style: 'hw' };
const AV = { half: 8, lane: 4, speed: 16, kind: 'street', rank: 0, style: 'av', walks: true };
const ST = { half: 7, lane: 3.5, speed: 13, kind: 'street', rank: 1, style: 'st', walks: true };
const SB = { half: 6, lane: 3, speed: 12, kind: 'street', rank: 2, style: 'sb', walks: true };
const CO = { half: 5.5, lane: 2.75, speed: 18, kind: 'country', rank: 1, style: 'co' };
const CL = { half: 4.5, lane: 2.25, speed: 13, kind: 'country', rank: 2, style: 'cl' };
// the road from lattice node (i, j) east (dir 0) or south (dir 1), or null
function edgeStyle(i, j, dir){
  const line = dir === 0 ? j : i, along = dir === 0 ? i : j;
  const hw = line % 16 === 0, art = line % 4 === 0, col = line % 2 === 0;
  // the two cells either side
  const d1 = dir === 0 ? cellDistrict(i, j - 1) : cellDistrict(i - 1, j), d2 = cellDistrict(i, j);
  const dd = DIST.indexOf(d1) < DIST.indexOf(d2) ? d1 : d2;
  let st = null;
  if (hw) st = townish(dd) ? AV : HW;
  else if (art) st = townish(dd) || dd === 'suburb' ? AV : CO;
  else if (townish(dd)) st = ST;
  else if (dd === 'suburb') st = col || hash3(i * 3 + dir, j, S(13)) < 0.5 ? SB : null;
  else st = col && hash3(i * 3 + dir, j, S(14)) < 0.3 ? CL : null;
  if (!st) return null;
  // (a winding country road near the coast: none of its bends may reach the sea either)
  if (st.kind === 'country' && beachW(mx0(i, j, dir).x, mx0(i, j, dir).z) > 0) for (const p of edgePts(i, j, dir, st)) if (seaAt(p.x, p.z)) return null;
  // over water: only the bigger roads, on bridges
  const a = latPos(i, j), b = dir === 0 ? latPos(i + 1, j) : latPos(i, j + 1);
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
  // (never out into the sea, not even on a bridge)
  if (seaAt(a.x, a.z) || seaAt(b.x, b.z) || seaAt(mx, mz) || seaAt((a.x + mx) / 2, (a.z + mz) / 2) || seaAt((b.x + mx) / 2, (b.z + mz) / 2)) return null;
  if (wetAt(mx, mz) || wetAt(a.x, a.z) || wetAt(b.x, b.z)) { if (!art && !(col && hash3(i, j * 3 + dir, S(15)) < 0.4)) return null; return Object.assign({}, st, { bridge: true }); }
  return st;
}
function mx0(i, j, dir){ const a = latPos(i, j), b = dir === 0 ? latPos(i + 1, j) : latPos(i, j + 1); return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }; }
// the road's shape: straight in town, winding a little out of it
function edgePts(i, j, dir, st){
  const a = latPos(i, j), b = dir === 0 ? latPos(i + 1, j) : latPos(i, j + 1);
  if (st.kind !== 'country' || st.bridge) return [a, b];
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz), nx = -dz / len, nz = dx / len;
  const A = (hash3(i * 5 + dir, j, S(16)) - 0.5) * (st === CL ? 26 : 16), B = (hash3(i, j * 5 + dir, S(17)) - 0.5) * 8, n = 5, out = [a];
  for (let k = 1; k < n; k++) { const t = k / n, o = A * Math.sin(Math.PI * t) + B * Math.sin(TAU * t); out.push({ x: a.x + dx * t + nx * o, z: a.z + dz * t + nz * o }); }
  out.push(b);
  return out;
}
const isSignal = (i, j) => { const d = nodeDistrict(i, j); return (d === 'downtown' || d === 'city') && edgeStyle(i, j, 0) && edgeStyle(i, j, 1) && edgeStyle(i - 1, j, 0) && edgeStyle(i, j - 1, 1); };

// ---------------------------------------------------------------- the road graph (HX.roads), streamed
const R = () => HX.roads;
function bump(){ if (R().net) R().net.ver++; }
function latNode(i, j){
  const k = i + ',' + j; let n = E.lat.get(k);
  if (!n) {
    const p = latPos(i, j);
    n = { id: E.nid++, x: p.x, z: p.z, links: [], li: i, lj: j, refs: 0, district: nodeDistrict(i, j) };
    if (isSignal(i, j)) { n.i = i; n.j = j; }               // (HX.signal: the traffic drivers stop at its lights)
    R().nodes.push(n); E.lat.set(k, n); bump();
  }
  return n;
}
function newNode(x, z){ const n = { id: E.nid++, x, z, links: [], refs: 1 }; R().nodes.push(n); bump(); return n; }
function link(a, b, st, name){
  const e = Object.assign({ a, b, len: Math.hypot(a.x - b.x, a.z - b.z), name }, st);
  R().edges.push(e); a.links.push({ n: b, e }); b.links.push({ n: a, e }); bump(); indexEdge(e, 1);
  return e;
}
function unlink(e){
  const ed = R().edges, i = ed.indexOf(e); if (i >= 0) { ed[i] = ed[ed.length - 1]; ed.pop(); }
  e.a.links = e.a.links.filter((l) => l.e !== e); e.b.links = e.b.links.filter((l) => l.e !== e); e.dead = true; indexEdge(e, -1); bump();
}
function dropNode(n){ const nd = R().nodes, i = nd.indexOf(n); if (i >= 0) { nd[i] = nd[nd.length - 1]; nd.pop(); } n.dead = true; if (n.li !== undefined) E.lat.delete(n.li + ',' + n.lj); bump(); }
// a 16 m grid of which roads are where (for "am I on a road?", the bridges over water)
const EC = 16;
function indexEdge(e, add){
  const x0 = Math.min(e.a.x, e.b.x) - e.half, x1 = Math.max(e.a.x, e.b.x) + e.half, z0 = Math.min(e.a.z, e.b.z) - e.half, z1 = Math.max(e.a.z, e.b.z) + e.half;
  for (let i = Math.floor(x0 / EC); i <= Math.floor(x1 / EC); i++) for (let j = Math.floor(z0 / EC); j <= Math.floor(z1 / EC); j++) {
    const k = i + ',' + j; let l = E.eidx.get(k);
    if (add > 0) { if (!l) E.eidx.set(k, l = []); l.push(e); }
    else if (l) { const q = l.indexOf(e); if (q >= 0) l.splice(q, 1); if (!l.length) E.eidx.delete(k); }
  }
}
function roadAt(x, z, pad){
  const l = E.eidx.get(Math.floor(x / EC) + ',' + Math.floor(z / EC)); if (!l) return null;
  for (const e of l) {
    const ax = e.a.x, az = e.a.z, dx = e.b.x - ax, dz = e.b.z - az, L2 = dx * dx + dz * dz || 1, t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
    if (Math.hypot(x - ax - dx * t, z - az - dz * t) < e.half + (pad || 0)) return e;
  }
  return null;
}
function graphLoad(ch){
  if (ch.graph) return;
  ch.graph = { edges: [], nodes: [], ends: [] };
  const i0 = ch.ci * CC, j0 = ch.cj * CC;
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) for (const dir of [0, 1]) {
    const st = edgeStyle(i, j, dir); if (!st) continue;
    const pts = edgePts(i, j, dir, st), a = latNode(i, j), b = dir === 0 ? latNode(i + 1, j) : latNode(i, j + 1);
    a.refs++; b.refs++; ch.graph.ends.push(a, b);
    let prev = a;
    for (let k = 1; k < pts.length; k++) {
      const n = k === pts.length - 1 ? b : newNode(pts[k].x, pts[k].z);
      if (n !== b) ch.graph.nodes.push(n);
      ch.graph.edges.push(link(prev, n, st, (st.style === 'hw' ? 'Highway ' : st.style === 'av' ? 'Avenue ' : '') + (dir === 0 ? 'E' + j : 'N' + i)));
      prev = n;
    }
  }
  E.stats.graph++;
}
function graphDrop(ch){
  if (!ch.graph) return;
  for (const e of ch.graph.edges) unlink(e);
  for (const n of ch.graph.nodes) dropNode(n);
  for (const n of ch.graph.ends) { n.refs--; if (n.refs <= 0 && !n.links.length) dropNode(n); }
  ch.graph = null; E.stats.graph--;
}

// ---------------------------------------------------------------- the look: merged geometry per chunk
// a builder: triangles with colours (and uvs for the walls' windows)
function GB(){ return { p: [], c: [], uv: [], n: 0 }; }
const COL = {};
function hex3(h){ let c = COL[h]; if (!c) { const k = new T.Color(h).convertSRGBToLinear(); c = COL[h] = [k.r, k.g, k.b]; } return c; }
function tri(g, a, b, c, col, uv){ g.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); for (let k = 0; k < 3; k++) g.c.push(col[0], col[1], col[2]); if (uv) g.uv.push(uv[0], uv[1], uv[2], uv[3], uv[4], uv[5]); else g.uv.push(0, 0, 0, 0, 0, 0); g.n += 3; }
function quad(g, a, b, c, d, hex, uv){ const col = typeof hex === 'number' ? hex3(hex) : hex; tri(g, a, b, c, col, uv ? [uv[0], uv[1], uv[2], uv[3], uv[4], uv[5]] : null); tri(g, a, c, d, col, uv ? [uv[0], uv[1], uv[4], uv[5], uv[6], uv[7]] : null); }
// a flat rectangle (axis-aligned) at height y
function flat(g, x0, z0, x1, z1, y, hex){ quad(g, [x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], hex); }
// a strip along a->b (width w, offset off to the right), at height y
function strip(g, ax, az, bx, bz, w, off, y, hex){
  const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, rx = -dz / l, rz = dx / l, o0 = off - w / 2, o1 = off + w / 2;
  quad(g, [ax + rx * o0, y, az + rz * o0], [ax + rx * o1, y, az + rz * o1], [bx + rx * o1, y, bz + rz * o1], [bx + rx * o0, y, bz + rz * o0], hex);
}
// an upright wall along a->b, offset off to the right, from y0 to y1 (both sides drawn)
function wall(g, ax, az, bx, bz, off, y0, y1, hex){
  const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, rx = -dz / l * off, rz = dx / l * off;
  quad(g, [ax + rx, y0, az + rz], [bx + rx, y0, bz + rz], [bx + rx, y1, bz + rz], [ax + rx, y1, az + rz], hex);
  quad(g, [ax + rx, y1, az + rz], [bx + rx, y1, bz + rz], [bx + rx, y0, bz + rz], [ax + rx, y0, az + rz], hex);
}
// a box (yaw about its middle), walls with window uvs (u: metres / 3.2 across, v: floors of 3.4 m) when win
function box(g, cx, cz, w, d, y0, y1, yaw, hex, roofHex, win){
  const cs = Math.cos(yaw), sn = Math.sin(yaw), hw = w / 2, hd = d / 2;
  const P = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [cx + x * cs + z * sn, cz - x * sn + z * cs]);
  const side = typeof hex === 'number' ? hex3(hex) : hex;
  for (let k = 0; k < 4; k++) {
    const a = P[k], b = P[(k + 1) % 4], len = k % 2 ? d : w, u1 = win ? Math.round(len / 3.2) : 0, v1 = win ? Math.max(1, Math.round((y1 - y0) / 3.4)) : 0;
    // (wound top-first so the face points out of the box: bottom-first winds all four sides inward, the walls'
    // front-side materials then cull them, and you see into every building from the street)
    quad(win || g, [a[0], y1, a[1]], [b[0], y1, b[1]], [b[0], y0, b[1]], [a[0], y0, a[1]], side, win ? [0, v1, u1, v1, u1, 0, 0, 0] : null);
  }
  quad(g, [P[0][0], y1, P[0][1]], [P[3][0], y1, P[3][1]], [P[2][0], y1, P[2][1]], [P[1][0], y1, P[1][1]], roofHex !== undefined ? roofHex : side);
}
// a gabled roof over a w x d footprint (ridge along w)
function gable(g, cx, cz, w, d, y0, rise, yaw, hex, endHex){
  const cs = Math.cos(yaw), sn = Math.sin(yaw), W = (x, z) => [cx + x * cs + z * sn, cz - x * sn + z * cs];
  const hw = w / 2 + 0.3, hd = d / 2 + 0.4;
  const a = W(-hw, -hd), b = W(hw, -hd), c = W(hw, hd), e = W(-hw, hd), r0 = W(-hw, 0), r1 = W(hw, 0), y1 = y0 + rise;
  quad(g, [a[0], y0, a[1]], [r0[0], y1, r0[1]], [r1[0], y1, r1[1]], [b[0], y0, b[1]], hex);
  quad(g, [e[0], y0, e[1]], [c[0], y0, c[1]], [r1[0], y1, r1[1]], [r0[0], y1, r0[1]], hex);
  tri(g, [a[0], y0, a[1]], [e[0], y0, e[1]], [r0[0], y1, r0[1]], hex3(endHex || hex));
  tri(g, [b[0], y0, b[1]], [r1[0], y1, r1[1]], [c[0], y0, c[1]], hex3(endHex || hex));
}
// trees: a breakable prop (js/vehicles.js 'tree' / 'pine': felled by a hard enough hit, they fall and lie in the
// way), its leaves tinted a little differently each; ptree puts one on the chunk's list (fillCell has no list of
// its own: E._pp, like the mailboxes)
const TINTS = [0xffffff, 0xeef8e6, 0xfaffee, 0xe2ecdc, 0xfff2dc, 0xe8f0ff, 0xf6ffe0];
// (by region: cacti in the desert, frosted pines in the snow, nothing on the beach)
const FROST = [0xeef4f8, 0xe2ecf2, 0xf6f9fb];
function ptree(x, z, s, pine, r){
  const b = biomeAt(x, z);
  if (b === 'beach' || b === 'sea') return;
  if (b === 'desert') { if (r < 0.45) (E._pp = E._pp || []).push(['cactus', x, z, r * TAU, { s: 0.8 + s * 0.35, tint: TINTS[Math.floor(r * 977) % TINTS.length] }]); return; }
  if (b === 'snow') { (E._pp = E._pp || []).push(['pine', x, z, r * TAU, { s, tint: FROST[Math.floor(r * 977) % FROST.length] }]); return; }
  ptree0(x, z, s, pine, r);
}
function ptree0(x, z, s, pine, r){ (E._pp = E._pp || []).push([pine ? 'pine' : 'tree', x, z, r * TAU, { s, tint: TINTS[Math.floor(r * 977) % TINTS.length] }]); }
// (the playground and anything else that wants open ground: no buildings, trees or props in these rectangles)
function cleared(x, z){ for (const c of E.clear || []) if (x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1) return true; return false; }
// a low-poly tree (trunk + two blobs of leaves): the scenery kind (deep forest)
function tree(g, x, z, s, hex, pine){
  const tr = 0x6a4a2e;
  box(g, x, z, 0.35 * s, 0.35 * s, 0, 2.2 * s, 0, tr);
  if (pine) { for (let k = 0; k < 3; k++) { const y = (1.6 + k * 1.5) * s, r = (2.1 - k * 0.55) * s; cone(g, x, z, r, y, y + 2.2 * s, hex); } }
  else { blob(g, x, z, 2.1 * s, 3.4 * s, hex); blob(g, x + 0.7 * s, z - 0.4 * s, 1.4 * s, 4.6 * s, shadeHex(hex, 1.12)); }
}
function cone(g, x, z, r, y0, y1, hex){
  const n = 6, col = hex3(hex), dk = hex3(shadeHex(hex, 0.8));
  for (let k = 0; k < n; k++) { const a0 = k / n * TAU, a1 = (k + 1) / n * TAU; tri(g, [x + Math.cos(a0) * r, y0, z + Math.sin(a0) * r], [x, y1, z], [x + Math.cos(a1) * r, y0, z + Math.sin(a1) * r], k % 2 ? col : dk); }
}
function blob(g, x, z, r, y, hex){
  // an octahedron-ish blob
  const col = hex3(hex), dk = hex3(shadeHex(hex, 0.82)), top = [x, y + r * 0.9, z], bot = [x, y - r * 0.7, z];
  const ring = []; for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; ring.push([x + Math.cos(a) * r, y, z + Math.sin(a) * r]); }
  for (let k = 0; k < 6; k++) { const p = ring[k], q = ring[(k + 1) % 6]; tri(g, p, top, q, k % 2 ? col : dk); tri(g, p, q, bot, dk); }
}
function shadeHex(h, k){ const r = Math.min(255, ((h >> 16) & 255) * k), g = Math.min(255, ((h >> 8) & 255) * k), b = Math.min(255, (h & 255) * k); return (r << 16) | (g << 8) | (b | 0); }
function meshOf(g, mat){
  if (!g.n) return null;
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(g.p, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(g.c, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(g.uv, 2));
  geo.computeVertexNormals(); geo.computeBoundingSphere();
  const m = new T.Mesh(geo, mat); m.matrixAutoUpdate = false; m.receiveShadow = true; m.castShadow = mat === E.mats.solid || mat === E.mats.walls;
  return m;
}
function materials(){
  // the walls' windows: a 64x64 tile (one window), lit at random at night
  const mk = (lit) => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
    x.fillStyle = lit ? '#000' : '#fff'; x.fillRect(0, 0, 64, 64);
    x.fillStyle = lit ? '#ffd890' : '#3a4a62'; x.fillRect(14, 14, 36, 34);
    if (!lit) { x.fillStyle = '#6f88aa'; x.fillRect(16, 16, 14, 10); x.fillStyle = '#d8d2c4'; x.fillRect(12, 48, 40, 4); }
    const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 4; if (!lit) t.encoding = T.sRGBEncoding; return t; };
  const walls = new T.MeshStandardMaterial({ vertexColors: true, map: mk(false), roughness: 0.82, metalness: 0.02, emissive: new T.Color(0xffd28a), emissiveMap: mk(true), emissiveIntensity: 0 });
  const solid = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0, flatShading: true });
  const ground = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0 });
  const water = new T.MeshStandardMaterial({ color: new T.Color(0x3c8fc4).convertSRGBToLinear(), roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.92 });
  const lamp = new T.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, toneMapped: false });
  const beam = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.2, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false, toneMapped: false });
  return { walls, solid, ground, water, lamp, beam };
}

const PAL = {
  grass: [0x7fae58, 0x86b55c, 0x78a752], park: [0x6fa54e], concrete: [0xb6b0a5, 0xbcb6aa, 0xb0aa9e], plaza: [0xa8a39a, 0xaea89e],
  farm: [0xd9c26a, 0x9cbc5a, 0xb59a62, 0xc7b05c, 0x8fb455], forest: [0x557d3c, 0x4f7637, 0x5a8441], industrial: [0x9c978d, 0xa29d92],
  asphalt: 0x45474f, asphalt2: 0x4a4c55, walk: 0xc9c4b8, kerb: 0xe2ddd2, yellow: 0xf2c94a, white: 0xeeeae0, deck: 0x8d8a85, rail: 0xd8d4ca, bank: 0x8a6a45
};
const TOWER = [0x9fb4c8, 0xc4c8cc, 0x8e9db0, 0xd6cdb8, 0x7f8ea0, 0xb8c2c8, 0xe0d8c8];
const MID = [0xe8a87c, 0xd9826e, 0xf0d58a, 0xa8c8b0, 0xc8a8d8, 0xf2efe6, 0xe8c0a0, 0x9cc0d8, 0xd8b89a];
const HOUSE = [0xf2e6d0, 0xe8d4b0, 0xc8d8e8, 0xf0c8b8, 0xd8e8c8, 0xfaf4e8, 0xe8c8a0, 0xb8c8d8];
const ROOF = [0x8a3a2e, 0x5a4a44, 0x3e4a5a, 0x7a5a3a, 0x9a4a36];
const pick = (a, r) => a[Math.floor(r * a.length) % a.length];
const SAND = [0xe2c48a, 0xdcbb7e, 0xe8cf98, 0xd6b47a], SNOWG = [0xf0f4f7, 0xe5ecf2, 0xeaf0f5], BEACHC = [0xf1e0b0, 0xedd9a2, 0xf4e6bc];
const ADOBE = [0xe0b48a, 0xd8a070, 0xeac8a0, 0xc88a60, 0xf0d8b8], TERRA = [0xc0603a, 0xb0502e, 0xd07a4a];
function mixHex(a, b, t){
  t = Math.round(clamp(t, 0, 1) * 8) / 8; if (t <= 0) return a; if (t >= 1) return b;     // (eighths: a bounded set of colours)
  const ch = (s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
// a ground colour, pulled toward the region's: fully in the country, less in town (dusty or snowy streets' edges)
function regionTint(col, x, z, d){
  const w = biomeW(x, z), bw = beachW(x, z), k = d === 'downtown' ? 0.22 : d === 'city' || d === 'industrial' ? 0.5 : 1;
  const r = hash3(Math.floor(x / 8), Math.floor(z / 8), S(44));
  if (w.desert > 0.02) col = mixHex(col, pick(SAND, r), w.desert * k);
  if (w.snow > 0.02) col = mixHex(col, pick(SNOWG, r), w.snow * k);
  if (bw > 0.02) col = mixHex(col, pick(BEACHC, r), bw);
  return col;
}

// the chunk's look: ground (and water), roads and pavements, buildings, trees; its colliders, parking, pavement loops
function lookBuild(ch){
  const t0 = performance.now();
  const g = GB(), sol = GB(), win = GB(), wat = GB(), boxes = [], spots = [], loops = [], lamps = [], props = [];
  const i0 = ch.ci * CC, j0 = ch.cj * CC;
  // ground, 8 m squares (water where it's wet: lower, with banks)
  const Q = 8;
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) {
    const d = cellDistrict(i, j), pal = d === 'downtown' ? PAL.plaza : d === 'city' ? PAL.concrete : d === 'industrial' ? PAL.industrial : d === 'suburb' ? PAL.grass : d === 'forest' ? PAL.forest : PAL.farm;
    const stripe = d === 'farm' ? (hash3(i, j, S(20)) < 0.5 ? 'x' : 'z') : null;
    for (let a = 0; a < L; a += Q) for (let b = 0; b < L; b += Q) {
      const x0 = i * L + a, z0 = j * L + b, x1 = x0 + Q, z1 = z0 + Q, cx = x0 + Q / 2, cz = z0 + Q / 2;
      if (wetAt(cx, cz)) {
        const sea = seaAt(cx, cz);
        flat(wat, x0, z0, x1, z1, -0.7, 0xffffff);
        flat(g, x0, z0, x1, z1, -2.2, sea ? 0xc8b48a : 0x6a5a40);
        // banks where the land is
        if (!wetAt(cx - Q, cz)) quad(g, [x0, -2.2, z0], [x0, -2.2, z1], [x0, 0, z1], [x0, 0, z0], PAL.bank);
        if (!wetAt(cx + Q, cz)) quad(g, [x1, 0, z0], [x1, 0, z1], [x1, -2.2, z1], [x1, -2.2, z0], PAL.bank);
        if (!wetAt(cx, cz - Q)) quad(g, [x0, 0, z0], [x1, 0, z0], [x1, -2.2, z0], [x0, -2.2, z0], PAL.bank);
        if (!wetAt(cx, cz + Q)) quad(g, [x0, -2.2, z1], [x1, -2.2, z1], [x1, 0, z1], [x0, 0, z1], PAL.bank);
        continue;
      }
      let col = pick(pal, hash3(Math.floor(x0 / Q), Math.floor(z0 / Q), S(21)));
      if (stripe) col = pick(PAL.farm, hash3(stripe === 'x' ? Math.floor(x0 / 16) : i, stripe === 'z' ? Math.floor(z0 / 16) : j, S(22)));
      flat(g, x0, z0, x1, z1, 0, regionTint(col, cx, cz, d));
    }
  }
  // roads (owned: the chunk's nodes' east and south roads)
  const own = [];
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) for (const dir of [0, 1]) { const st = edgeStyle(i, j, dir); if (st) own.push({ i, j, dir, st, pts: edgePts(i, j, dir, st) }); }
  for (const r of own) {
    const st = r.st, P = r.pts;
    for (let k = 0; k + 1 < P.length; k++) {
      const a = P[k], b = P[k + 1], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
      // (overlap a little at the bends; stop short of the crossings' patches)
      const sA = k === 0 ? Math.min(st.half + 2, len * 0.4) : -0.6, sB = k === P.length - 2 ? Math.min(st.half + 2, len * 0.4) : -0.6;
      const ax = a.x + ux * sA, az = a.z + uz * sA, bx = b.x - ux * sB, bz = b.z - uz * sB;
      if (st.bridge) {
        strip(sol, ax, az, bx, bz, st.half * 2 + 1.2, 0, -0.05, PAL.deck);
        for (const s of [-1, 1]) { wall(sol, ax, az, bx, bz, s * (st.half + 0.5), 0, 1.0, PAL.rail); wall(sol, ax, az, bx, bz, s * (st.half + 0.5) + s * 0.25, 0.9, 1.0, PAL.rail); }
        const L3 = Math.hypot(bx - ax, bz - az); for (let q = 4; q < L3; q += 14) { const px = ax + ux * q, pz = az + uz * q; box(sol, px, pz, st.half * 1.6, 1.2, -2.4, -0.06, Math.atan2(ux, uz), 0x7a7772); }
      }
      strip(g, ax, az, bx, bz, st.half * 2, 0, 0.02, k % 2 ? PAL.asphalt : PAL.asphalt2);
      // markings
      if (st.style === 'hw' || st.style === 'co') { for (const s of [-1, 1]) strip(g, ax, az, bx, bz, 0.18, s * (st.half - 0.5), 0.035, PAL.white); }
      if (st.kind === 'street') { for (const s of [-1, 1]) strip(g, ax, az, bx, bz, 0.14, s * 0.18, 0.035, PAL.yellow); }
      else { const L2 = Math.hypot(bx - ax, bz - az); for (let s = 1.5; s + 3 < L2; s += 7.5) strip(g, ax + ux * s, az + uz * s, ax + ux * (s + 3), az + uz * (s + 3), 0.16, 0, 0.035, st.style === 'hw' ? PAL.white : PAL.yellow); }
      // pavements, kerbs; parking along town streets; lamps
      if (st.walks && !st.bridge) for (const s of [-1, 1]) {
        strip(g, ax, az, bx, bz, 3.2, s * (st.half + 1.6), 0.06, PAL.walk);
        strip(g, ax, az, bx, bz, 0.25, s * (st.half + 0.12), 0.09, PAL.kerb);
        const L2 = Math.hypot(bx - ax, bz - az);
        if (st.style !== 'av' || true) for (let q = 6; q < L2 - 6; q += 6.5) {
          const lat = st.half - 1.25, x = ax + ux * q - uz * lat * s, z = az + uz * q + ux * lat * s;
          if (hash3(Math.floor(x), Math.floor(z), S(23)) < 0.85) spots.push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, h: s > 0 ? Math.atan2(-ux, -uz) : Math.atan2(ux, uz), kind: 'kerb', area: cellDistrict(Math.floor(x / L), Math.floor(z / L)) });
        }
        for (let q = 10; q < L2 - 4; q += 24) { const lat = st.half + 0.6, x = ax + ux * q - uz * lat * s, z = az + uz * q + ux * lat * s; lamps.push([x, z, Math.atan2(uz * s, -ux * s)]); }
        // street furniture to knock flying: a hydrant near each end, bins, benches, news boxes and meters in town
        const town = st.style !== 'sb', yawIn = Math.atan2(uz * s, -ux * s);
        for (let q = 5; q < L2 - 3; q += 7) {
          const h = hash3(Math.floor(ax + ux * q) * 3 + s, Math.floor(az + uz * q), S(24));
          const dt0 = cellDistrict(Math.floor((ax + ux * q) / L), Math.floor((az + uz * q) / L)), down = dt0 === 'downtown', ind = dt0 === 'industrial';
          const kind = q < 9 && h < 0.7 ? 'hydrant' : town ? (h < 0.1 ? 'bin' : h < 0.16 ? 'bench' : h < 0.21 ? 'newsBox' : h < 0.32 ? 'meter' : h < 0.35 ? 'boxes' : h < 0.385 ? 'dumpster' : h < 0.405 ? 'busStop' : h < 0.43 && down ? 'planter' : h < 0.445 && !ind ? 'stall' : h < 0.47 && ind ? 'crates' : null) : (h < 0.1 ? 'bin' : h < 0.13 ? 'boxes' : null);
          if (!kind) continue;
          const lat = kind === 'meter' || kind === 'hydrant' ? st.half + 0.5 : kind === 'dumpster' || kind === 'busStop' || kind === 'stall' ? st.half + 2.4 : st.half + 2.7, x = ax + ux * q - uz * lat * s, z = az + uz * q + ux * lat * s;
          props.push([kind, x, z, kind === 'bench' || kind === 'busStop' || kind === 'stall' ? yawIn : kind === 'dumpster' ? yawIn + Math.PI : yawIn + Math.PI]);
        }
      }
    }
  }
  // out of town: a billboard now and then along the fast roads (facing them), jersey barriers on a highway's shoulder
  for (const r0 of own) {
    const st = r0.st; if (st.bridge || (st.style !== 'hw' && st.style !== 'co')) continue;
    const P = r0.pts;
    for (let k = 0; k + 1 < P.length; k++) {
      const a = P[k], b = P[k + 1], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz); if (len < 30) continue;
      const ux = dx / len, uz = dz / len, hsh = hash3(Math.floor(a.x), Math.floor(a.z), S(26));
      const dd = cellDistrict(Math.floor((a.x + b.x) / 2 / L), Math.floor((a.z + b.z) / 2 / L)); if (dd === 'downtown' || dd === 'city' || dd === 'suburb') continue;
      const s = hsh < 0.5 ? 1 : -1;
      if (hsh < 0.3) { const q = len * 0.5, lat = st.half + 6, x = a.x + ux * q - uz * lat * s, z = a.z + uz * q + ux * lat * s; props.push(['billboard', x, z, Math.atan2(uz * s, -ux * s)]); }
      else if (st.style === 'hw' && hsh > 0.82) { for (let n = 0; n < 3; n++) { const q = len * 0.35 + n * 3.05, lat = st.half + 1.0, x = a.x + ux * q - uz * lat * s, z = a.z + uz * q + ux * lat * s; props.push(['jersey', x, z, Math.atan2(ux, uz) + Math.PI / 2]); } }
    }
  }
  // the crossings: a patch of asphalt (and zebra crossings in town)
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) {
    const ss = [edgeStyle(i, j, 0), edgeStyle(i, j, 1), edgeStyle(i - 1, j, 0), edgeStyle(i, j - 1, 1)].filter(Boolean);
    if (!ss.length) continue;
    const p = latPos(i, j), h = Math.max(...ss.map((s) => s.half)) + 2, grid = nodeDistrict(i, j) === 'downtown' || nodeDistrict(i, j) === 'city';
    if (grid) flat(g, p.x - h, p.z - h, p.x + h, p.z + h, 0.021, PAL.asphalt);
    else { const n = 12, rr = h * 1.05, col = hex3(PAL.asphalt); for (let k = 0; k < n; k++) { const a0 = k / n * TAU, a1 = (k + 1) / n * TAU; tri(g, [p.x, 0.021, p.z], [p.x + Math.cos(a1) * rr, 0.021, p.z + Math.sin(a1) * rr], [p.x + Math.cos(a0) * rr, 0.021, p.z + Math.sin(a0) * rr], col); } }
    if (ss.length >= 3 && ss.some((s) => s.walks)) {
      for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let k = -4; k <= 4; k++) {
        const cx = p.x + ax * (h - 1.6) + az * k * 1.5, cz = p.z + az * (h - 1.6) + ax * k * 1.5;
        flat(g, cx - (az ? 0.45 : 1.1), cz - (ax ? 0.45 : 1.1), cx + (az ? 0.45 : 1.1), cz + (ax ? 0.45 : 1.1), 0.036, PAL.white);
      }
    }
    if (isSignal(i, j)) for (const [sx, sz] of [[1, 1], [-1, -1]]) {
      const x = p.x + sx * (h + 0.4), z = p.z + sz * (h + 0.4);
      box(sol, x, z, 0.25, 0.25, 0, 4.6, 0, 0x2a2c30);
      box(sol, x - sx * 1.4, z, 2.8, 0.2, 4.4, 4.6, 0, 0x2a2c30); box(sol, x, z - sz * 1.4, 0.2, 2.8, 4.4, 4.6, 0, 0x2a2c30);
      E.sig.push({ ch, x: x - sx * 2.6, z, axis: 'x', i, j }, { ch, x, z: z - sz * 2.6, axis: 'z', i, j });
    }
  }
  // what's in each cell
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) fillCell(i, j, sol, win, boxes, loops);
  // street lamps (posts and heads; the light only at night)
  for (const [x, z, yaw] of lamps) { if (!roadAtPts(x, z, own)) props.push(['lamp', x, z, yaw]); }
  // stop signs where the suburban and country roads cross (not the signals)
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) {
    if (isSignal(i, j)) continue;
    const arms = [[edgeStyle(i, j, 0), 1, 0], [edgeStyle(i - 1, j, 0), -1, 0], [edgeStyle(i, j, 1), 0, 1], [edgeStyle(i, j - 1, 1), 0, -1]].filter((a) => a[0]);
    if (arms.length < 3) continue;
    const p = latPos(i, j), h = Math.max(...arms.map((a) => a[0].half));
    for (const [st, ax, az] of arms) {
      if (st.rank < 1 || hash3(i * 4 + ax, j * 4 + az, S(25)) > 0.7) continue;
      // on the right of the road coming in, before the crossing, facing it
      const d = h + 3.5, x = p.x + ax * d + az * (st.half + 0.8), z = p.z + az * d - ax * (st.half + 0.8);
      if (!roadAtPts(x, z, own)) props.push(['stopSign', x, z, Math.atan2(ax, az)]);
    }
  }
  // a road that ends at the coast ends at an overlook: a rail across its end and a lamp, the sea beyond
  for (let i = i0; i < i0 + CC; i++) for (let j = j0; j < j0 + CC; j++) {
    const arms = [[edgeStyle(i, j, 0), 1, 0], [edgeStyle(i - 1, j, 0), -1, 0], [edgeStyle(i, j, 1), 0, 1], [edgeStyle(i, j - 1, 1), 0, -1]].filter((a) => a[0]);
    if (arms.length !== 1) continue;
    const p = latPos(i, j), [st, ax, az] = arms[0];
    if (!(beachW(p.x, p.z) > 0.02) && !seaAt(p.x - ax * 60, p.z - az * 60)) continue;
    const d = st.half + 2.2, ex = p.x - ax * d, ez = p.z - az * d;
    for (const o of [-1, 1]) props.push(['rail', ex + az * o * 4.8, ez + ax * o * 4.8, ax ? Math.PI / 2 : 0, { len: 9.6 }]);
    props.push(['lamp', ex + az * (st.half + 1.5) + ax * 1.5, ez + ax * (st.half + 1.5) + az * 1.5, Math.atan2(-ax, -az)]);
    E.stats.overlooks = (E.stats.overlooks || 0) + 1;
  }
  // mailboxes at the kerb in front of the suburbs' houses
  for (const m of E._mail || []) props.push(m);
  for (const m of E._pp || []) props.push(m);
  E._mail = []; E._pp = [];
  // into the scene (a landmark's moving parts are meshes of their own: windmill blades, the lighthouse's beam)
  const meshes = [meshOf(g, E.mats.ground), meshOf(sol, E.mats.solid), meshOf(win, E.mats.walls), meshOf(wat, E.mats.water)].filter(Boolean);
  const lms = [];
  for (const { lm, parts } of E._lms || []) {
    const anim = [];
    if (parts && parts.spin) for (const s of parts.spin) { const m = meshOf(s.g, E.mats.solid); if (!m) continue; m.position.set(s.x, s.y, s.z); meshes.push(m); anim.push({ id: lm.id, kind: 'spin', speed: s.speed, mesh: m }); }
    if (parts && parts.beam) { const m = meshOf(parts.beam.g, E.mats.beam); if (m) { m.position.set(parts.beam.x, parts.beam.y, parts.beam.z); m.visible = false; meshes.push(m); anim.push({ id: lm.id, kind: 'beam', mesh: m }); } }
    lms.push({ lm, anim });
  }
  E._lms = [];
  for (const s of E._lmSpots || []) spots.push(s);
  E._lmSpots = [];
  for (const m of meshes) { m.name = 'endless-' + ch.ci + ',' + ch.cj; HX.scene.add(m); }
  for (const b of boxes) b.h = HX.addBox(b.x0, b.x1, b.z0, b.z1, b.y1, 0);
  const ph = [];
  if (HX.props && HX.props.add) for (const [kind, x, z, yaw, opts] of props) { if (roadAt(x, z, kind === 'tree' || kind === 'pine' || kind === 'shed' || kind === 'billboard' ? 1.2 : 0.3) || cleared(x, z) || wetAt(x, z)) continue;
    // (a long one - a fence, a rail - is made of segments: both its ends must be dry too, or it runs into a river)
    if (opts && opts.len > 2) { const hl = opts.len / 2, cs = Math.cos(yaw || 0), sn = Math.sin(yaw || 0); if (wetAt(x + cs * hl, z - sn * hl) || wetAt(x - cs * hl, z + sn * hl)) continue; } try { const h = HX.props.add(kind, x, z, yaw, opts); if (h) ph.push(h); } catch (e) { /* nothing */ } }
  for (const s of spots) { if (!roadAt(s.x, s.z, -1.5) || true) HX.parkSpots.push(s); }
  for (const lp of loops) E.spots.sidewalkLoops.push(lp);
  ch.look = { meshes, boxes, spots, loops, props: ph, lms: lms.map((x) => x.lm) };
  if (window.HeistLandmarks) for (const x of lms) window.HeistLandmarks.arrive(x.lm, x.anim, ch);
  E.stats.look++; E.built++; E.ms = E.ms * 0.9 + (performance.now() - t0) * 0.1;
}
// is (x, z) on one of these roads (the chunk's own, before the graph's index has them all)?
function roadAtPts(x, z, own){
  if (roadAt(x, z, 0.4)) return true;
  for (const r of own) for (let k = 0; k + 1 < r.pts.length; k++) {
    const a = r.pts[k], b = r.pts[k + 1], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / L2, 0, 1);
    if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < r.st.half + 0.4) return true;
  }
  return false;
}
// the block inside a lattice cell, inset from the roads round it (and their pavements)
function cellRect(i, j){
  const a = latPos(i, j), b = latPos(i + 1, j + 1);
  const inS = (s) => s ? s.half + (s.walks ? 3.4 : 1.5) : 2;
  return { x0: a.x + inS(edgeStyle(i, j, 1)), x1: b.x - inS(edgeStyle(i + 1, j, 1)), z0: a.z + inS(edgeStyle(i, j, 0)), z1: b.z - inS(edgeStyle(i, j + 1, 0)) };
}
function addCol(boxes, x0, x1, z0, z1, h){ boxes.push({ x0, x1, z0, z1, y1: h }); }
function fillCell(i, j, sol, win, boxes, loops){
  const d = cellDistrict(i, j), r = (k) => hash3(i * 7 + k, j * 13 - k, S(30));
  const cx = (i + 0.5) * L, cz = (j + 0.5) * L;
  if (wetAt(cx, cz)) return;
  if (E.clear && E.clear.length) for (const c of E.clear) if (i * L < c.x1 && (i + 1) * L > c.x0 && j * L < c.z1 && (j + 1) * L > c.z0) return;
  // a landmark's cell is all its own
  const lm = landmarkAt(i, j);
  if (lm && window.HeistLandmarks) {
    const B = cellRect(i, j), K = lmKit(sol, win, boxes);
    const face = edgeStyle(i, j, 0) ? 0 : edgeStyle(i, j + 1, 0) ? Math.PI : edgeStyle(i, j, 1) ? Math.PI / 2 : edgeStyle(i + 1, j, 1) ? -Math.PI / 2 : 0;
    let parts = null;
    try { parts = window.HeistLandmarks.build(lm, K, { i, j, x0: B.x0, x1: B.x1, z0: B.z0, z1: B.z1, cx: (B.x0 + B.x1) / 2, cz: (B.z0 + B.z1) / 2, r, face }); }
    catch (e) { console.warn('landmark ' + lm.id, e); }
    (E._lms = E._lms || []).push({ lm, parts });
    return;
  }
  // by the sea: a beach, never buildings (the coast's edge moves through the cell)
  // (in town the buildings go right down to the beach: a waterfront; out of it the sand starts further back)
  if (beachW(cx, cz) > (d === 'farm' || d === 'forest' ? 0.35 : 0.85) || seaAt(i * L, j * L) || seaAt((i + 1) * L, (j + 1) * L) || seaAt((i + 1) * L, j * L) || seaAt(i * L, (j + 1) * L)) { beachCell(i, j, sol, boxes, r); return; }
  const bio = biomeAt(cx, cz);
  if (d === 'forest' && bio === 'desert') { badlands(i, j, sol, boxes, r); return; }
  if (d === 'downtown' || d === 'city') {
    const B = cellRect(i, j), w = B.x1 - B.x0, dd = B.z1 - B.z0; if (w < 10 || dd < 10) return;
    // the pavement loop round the block (people walk it)
    loops.push([{ x: B.x0 - 1.6, z: B.z0 - 1.6 }, { x: B.x1 + 1.6, z: B.z0 - 1.6 }, { x: B.x1 + 1.6, z: B.z1 + 1.6 }, { x: B.x0 - 1.6, z: B.z1 + 1.6 }]);
    if (d === 'city' && r(1) < 0.1) { parkCell(B, sol, boxes); return; }
    // lots: 2 x 2 (downtown: sometimes one tower over the block)
    const tall = d === 'downtown';
    if (tall && r(2) < 0.35) { const h = 45 + r(3) * 70, col = pick(TOWER, r(4)); building(sol, win, boxes, B.x0 + 1, B.x1 - 1, B.z0 + 1, B.z1 - 1, h, col, true, r(5)); return; }
    const nx = w > 34 ? 2 : 1, nz = dd > 34 ? 2 : 1;
    for (let a = 0; a < nx; a++) for (let b = 0; b < nz; b++) {
      const x0 = B.x0 + w * a / nx + 0.6, x1 = B.x0 + w * (a + 1) / nx - 0.6, z0 = B.z0 + dd * b / nz + 0.6, z1 = B.z0 + dd * (b + 1) / nz - 0.6, k = a * 2 + b;
      const h = tall ? 22 + r(10 + k) * 55 : 7 + r(10 + k) * 17, col = tall ? pick(TOWER, r(20 + k)) : pick(MID, r(20 + k));
      // (a bit of variety: set back, a lower shop front)
      const inset = r(30 + k) < 0.3 ? 1.5 : 0;
      building(sol, win, boxes, x0 + inset, x1 - inset, z0 + inset, z1 - inset, h, col, tall, r(40 + k));
    }
    return;
  }
  if (d === 'industrial') {
    const B = cellRect(i, j), w = B.x1 - B.x0, dd = B.z1 - B.z0; if (w < 14 || dd < 14) return;
    const h = 7 + r(1) * 5, col = pick([0x9aa8b2, 0xb8a88a, 0x8a9a8a, 0xc0b8a8], r(2));
    const x0 = B.x0 + 3, x1 = B.x1 - (w > 40 ? 14 : 3), z0 = B.z0 + 3, z1 = B.z1 - 3;
    box(sol, (x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, 0, h, 0, col, shadeHex(col, 0.7)); addCol(boxes, x0, x1, z0, z1, h);
    for (let k = 0; k < 3; k++) box(sol, x0 + 4 + k * 7, z0 - 0.05, 4, 0.2, 0.2, 4.2, 0, 0x5a5e66);
    if (w > 40) for (let k = 0; k < 4; k++) { const y = (k % 2) * 2.6, cxx = B.x1 - 7, czz = B.z0 + 5 + Math.floor(k / 2) * 3.2; box(sol, cxx, czz, 12, 2.6, y, y + 2.6, 0, pick([0xc8402e, 0x2f6ab0, 0x3a8a4a, 0xe0b030], r(50 + k))); if (k < 2) addCol(boxes, cxx - 6, cxx + 6, czz - 1.3, czz + 1.3, 5.2); }
    const pp = E._pp = E._pp || [];
    if (r(60) < 0.6) { for (let a = B.z0 + 4; a + 10 <= B.z1 - 2; a += 10) pp.push(['chainlink', B.x0 + 0.4, a + 5, Math.PI / 2, { len: 10 }]); }
    if (r(61) < 0.6) { for (let a = B.x0 + 2; a + 10 <= B.x1 - 2; a += 10) pp.push(['chainlink', a + 5, B.z1 - 0.4, 0, { len: 10 }]); }
    // the yard strip along the west side: whatever is lying about
    const YARD = ['crates', 'crate', 'barrel', 'barrel', 'redBarrel', 'dumpster', 'boxes', 'jersey', 'crates'];
    for (let k = 0; k < 6; k++) { if (r(70 + k) < 0.35) continue; const kind = YARD[Math.floor(r(80 + k) * YARD.length)], zz = z0 + 3 + k * ((z1 - z0 - 6) / 6); pp.push([kind, x0 - 1.6, zz, kind === 'dumpster' || kind === 'jersey' ? Math.PI / 2 : r(90 + k) * TAU]); if (kind === 'redBarrel' || kind === 'barrel') pp.push([r(95 + k) < 0.4 ? 'redBarrel' : 'barrel', x0 - 1.3, zz + 0.75, 0]); }
    return;
  }
  if (d === 'suburb') {
    // houses along the streets round the cell, facing them; trees in the gardens
    const a = latPos(i, j), b = latPos(i + 1, j + 1), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    const sides = [[edgeStyle(i, j, 0), 0, -1], [edgeStyle(i, j + 1, 0), 0, 1], [edgeStyle(i, j, 1), -1, 0], [edgeStyle(i + 1, j, 1), 1, 0]];
    const B = cellRect(i, j);
    let n = 0;
    for (const [st, sx, sz] of sides) {
      if (!st) continue;
      for (let k = 0; k < 3; k++) {
        const t = (k + 0.5) / 3, hx = sx ? (sx < 0 ? B.x0 + 7 : B.x1 - 7) : lerp(B.x0 + 6, B.x1 - 6, t), hz = sz ? (sz < 0 ? B.z0 + 7 : B.z1 - 7) : lerp(B.z0 + 6, B.z1 - 6, t);
        if (Math.abs(hx - mx) < 7 && Math.abs(hz - mz) < 7) continue;
        if (r(60 + n) < 0.15) { ptree(hx, hz, 1 + r(70 + n) * 0.3, false, r(80 + n)); n++; continue; }
        house(sol, boxes, hx, hz, sx ? (sx < 0 ? Math.PI / 2 : -Math.PI / 2) : (sz < 0 ? 0 : Math.PI), r(90 + n));
        // the front garden: a picket fence along the pavement, a bush or two; out the back now and then a shed
        const pp = E._pp = E._pp || [], ex = sx ? (sx < 0 ? B.x0 + 0.6 : B.x1 - 0.6) : hx, ez = sz ? (sz < 0 ? B.z0 + 0.6 : B.z1 - 0.6) : hz;
        if (r(130 + n) < 0.55) pp.push(['fence', ex, ez, sx ? Math.PI / 2 : 0, { len: 8 }]);
        if (r(140 + n) < 0.7) { const o = (r(150 + n) - 0.5) * 7, d = 2.2 + r(160 + n) * 1.5; pp.push(['bush', sx ? ex - sx * d : ex + o, sz ? ez - sz * d : ez + o, r(170 + n) * TAU, { s: 0.8 + r(175 + n) * 0.5, tint: TINTS[Math.floor(r(180 + n) * 7)] }]); }
        if (r(190 + n) < 0.22) { const d = 14.5; pp.push(['shed', sx ? (sx < 0 ? B.x0 + d : B.x1 - d) : hx + 2, sz ? (sz < 0 ? B.z0 + d : B.z1 - d) : hz + 2, (sx ? (sx < 0 ? -Math.PI / 2 : Math.PI / 2) : (sz < 0 ? Math.PI : 0))]); }
        if (r(95 + n) < 0.75) { const mx2 = sx ? hx + sx * -1 * -1 * (sx < 0 ? -5.6 : 5.6) : hx + 2, mz2 = sz ? hz + (sz < 0 ? -5.6 : 5.6) : hz + 2; (E._mail = E._mail || []).push(['mailbox', sx ? (sx < 0 ? B.x0 - 1.2 : B.x1 + 1.2) : hx + 2.5, sz ? (sz < 0 ? B.z0 - 1.2 : B.z1 + 1.2) : hz + 2.5, sx ? (sx < 0 ? -Math.PI / 2 : Math.PI / 2) : (sz < 0 ? Math.PI : 0)]); void mx2; void mz2; }
        n++;
      }
    }
    for (let k = 0; k < 2; k++) { const tx = mx + (r(100 + k) - 0.5) * 10, tz = mz + (r(110 + k) - 0.5) * 10; ptree(tx, tz, 1.1, false, r(120 + k)); }
    return;
  }
  if (d === 'forest') {
    for (let k = 0; k < 22; k++) {
      const x = i * L + 4 + r(200 + k) * (L - 8), z = j * L + 4 + r(300 + k) * (L - 8);
      if (roadAt(x, z, 3) || wetAt(x, z) || nearOwnRoad(i, j, x, z, 3.5)) continue;
      const pine = r(400 + k) < 0.6, sc = 0.9 + r(500 + k) * 0.6;
      if (nearOwnRoad(i, j, x, z, 22)) { ptree(x, z, sc, pine, r(600 + k)); continue; }
      tree(sol, x, z, sc, bio === 'snow' ? pick([0xe4ecf1, 0x6f8f78, 0xd8e4ea], r(600 + k)) : pine ? pick([0x2f5a30, 0x3a6a38], r(600 + k)) : pick([0x4f8a3a, 0x5a9a40], r(600 + k)), pine || bio === 'snow');
      addCol(boxes, x - 0.35, x + 0.35, z - 0.35, z + 0.35, 4);
    }
    return;
  }
  // the desert's fields are scrub: boulders and cacti scattered across them, not crops
  if (bio === 'desert') {
    for (let k = 0; k < 7; k++) {
      const x = i * L + 4 + r(2200 + k) * (L - 8), z = j * L + 4 + r(2210 + k) * (L - 8);
      if (roadAt(x, z, 3) || nearOwnRoad(i, j, x, z, 4) || wetAt(x, z)) continue;
      if (k < 3) { const s = 0.6 + r(2220 + k) * 1.1; blob(sol, x, z, s, s * 0.6, pick(ROCK, r(2230 + k))); addCol(boxes, x - s * 0.7, x + s * 0.7, z - s * 0.7, z + s * 0.7, s * 1.2); }
      else (E._pp = E._pp || []).push(['cactus', x, z, r(2240 + k) * TAU, { s: 0.85 + r(2250 + k) * 0.5, tint: TINTS[Math.floor(r(2260 + k) * 7)] }]);
    }
  }
  // farm: now and then a farmhouse and barn and a silo; trees along the hedges
  if (r(1) < 0.3) {
    const x = (i + 0.3 + r(2) * 0.4) * L, z = (j + 0.3 + r(3) * 0.4) * L;
    if (!nearOwnRoad(i, j, x, z, 16) && !wetAt(x, z)) {
      box(sol, x, z, 12, 9, 0, 6, 0, 0xb8432e); gable(sol, x, z, 12, 9, 6, 3.5, 0, 0x5a3a2e, 0xb8432e); addCol(boxes, x - 6, x + 6, z - 4.5, z + 4.5, 6);
      box(sol, x, z - 4.55, 3, 0.1, 0, 4, 0, 0xf2efe6);
      if (r(4) < 0.6) { const sx = x + 9, sz = z; cyl(sol, sx, sz, 2.2, 0, 11, 0xc8ccd2); cone(sol, sx, sz, 2.4, 11, 13, 0x9aa0a8); addCol(boxes, sx - 2.2, sx + 2.2, sz - 2.2, sz + 2.2, 11); }
      // by the barn door: crates, drums (one in five of them red), a shed
      const pp = E._pp = E._pp || [];
      if (r(5) < 0.7) pp.push([r(6) < 0.5 ? 'crates' : 'crate', x - 3.5, z - 6.2, r(7) * 0.4]);
      if (r(8) < 0.6) for (let k = 0; k < 3; k++) pp.push([r(9 + k) < 0.2 ? 'redBarrel' : 'barrel', x + 2.4 + k * 0.7, z - 6 - (k % 2) * 0.6, 0]);
      if (r(12) < 0.4) pp.push(['shed', x - 9, z + 2, Math.PI / 2]);
    }
  }
  for (let k = 0; k < 5; k++) {
    const x = i * L + r(700 + k) * L, z = j * L + (k % 2 ? 2 : L - 2);
    if (roadAt(x, z, 3) || nearOwnRoad(i, j, x, z, 4) || wetAt(x, z)) continue;
    ptree(x, z, 1 + r(800 + k) * 0.4, false, r(900 + k));
  }
  // rail fences along the roads round the field, with gaps (gates)
  const B = cellRect(i, j), pp = E._pp = E._pp || [];
  for (const [st, side] of [[edgeStyle(i, j, 0), 'n'], [edgeStyle(i, j + 1, 0), 's'], [edgeStyle(i, j, 1), 'w'], [edgeStyle(i + 1, j, 1), 'e']]) {
    if (!st || r(1000 + side.charCodeAt(0)) > 0.5) continue;
    const alongX = side === 'n' || side === 's', a0 = alongX ? B.x0 + 3 : B.z0 + 3, a1 = alongX ? B.x1 - 3 : B.z1 - 3;
    for (let a = a0; a + 9.6 <= a1; a += 14.4) {
      const c = a + 4.8, x = alongX ? c : side === 'w' ? B.x0 + 0.3 : B.x1 - 0.3, z = alongX ? (side === 'n' ? B.z0 + 0.3 : B.z1 - 0.3) : c;
      if (!wetAt(x, z) && !roadAt(x, z, 1.2)) pp.push(['rail', x, z, alongX ? 0 : Math.PI / 2, { len: 9.6 }]);
    }
  }
}
// near one of the roads round this cell (computed, not from the graph: it may not be loaded yet)
function nearOwnRoad(i, j, x, z, pad){
  for (const [a, b, dir] of [[i, j, 0], [i, j + 1, 0], [i, j, 1], [i + 1, j, 1]]) {
    const st = edgeStyle(a, b, dir); if (!st) continue;
    const P = edgePts(a, b, dir, st);
    for (let k = 0; k + 1 < P.length; k++) {
      const p = P[k], q = P[k + 1], dx = q.x - p.x, dz = q.z - p.z, L2 = dx * dx + dz * dz || 1, t = clamp(((x - p.x) * dx + (z - p.z) * dz) / L2, 0, 1);
      if (Math.hypot(x - p.x - dx * t, z - p.z - dz * t) < st.half + pad) return true;
    }
  }
  return false;
}
// a beach: parasols and towels in clusters, a lifeguard tower facing the water, now and then a snack shack
const TOWEL = [0xd8342a, 0x2f7ad8, 0xf2c94a, 0x5ab04a, 0xe86aa8, 0xf4f1ea];
function beachCell(i, j, sol, boxes, r){
  const pp = E._pp = E._pp || [];
  for (let k = 0; k < 7; k++) {
    const x = i * L + 6 + r(1200 + k) * (L - 12), z = j * L + 6 + r(1300 + k) * (L - 12);
    if (wetAt(x, z) || roadAt(x, z, 4) || nearOwnRoad(i, j, x, z, 5) || beachW(x, z) < 0.4) continue;
    pp.push(['parasol', x, z, r(1400 + k) * TAU, { tint: pick([0xffffff, 0xfff0e0, 0xe8f4ff], r(1500 + k)) }]);
    const a = r(1600 + k) * TAU, tx = x + Math.cos(a) * 1.6, tz = z + Math.sin(a) * 1.6;
    box(sol, tx, tz, 0.9, 1.8, 0.02, 0.05, a, pick(TOWEL, r(1700 + k)));
  }
  // the lifeguard tower: on stilts, its hut and its flag (static: it's tall, and stands in the sand)
  if (r(1800) < 0.45) {
    const x = (i + 0.5) * L + (r(1801) - 0.5) * 20, z = (j + 0.5) * L + (r(1802) - 0.5) * 20;
    if (!wetAt(x, z) && !roadAt(x, z, 6) && !nearOwnRoad(i, j, x, z, 8)) {
      for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(sol, x + ox * 1.1, z + oz * 1.1, 0.2, 0.2, 0, 3, 0, 0xf4f1ea);
      box(sol, x, z, 2.8, 2.8, 3, 3.2, 0, 0xe8e4dc); box(sol, x, z, 2.4, 2.4, 3.2, 5.2, 0, 0xd8342a); box(sol, x, z, 3.0, 3.0, 5.2, 5.5, 0, 0xf4f1ea);
      box(sol, x + 1.3, z, 0.08, 0.08, 5.5, 7.5, 0, 0x8a8e96); box(sol, x + 1.75, z, 0.8, 0.04, 6.9, 7.4, 0, 0xd8342a);
      addCol(boxes, x - 1.3, x + 1.3, z - 1.3, z + 1.3, 5.5);
    }
  }
  // a snack shack: blue, a yellow awning, a crate and a bin by it
  if (r(1900) < 0.18) {
    const x = (i + 0.5) * L + (r(1901) - 0.5) * 24, z = (j + 0.5) * L + (r(1902) - 0.5) * 24;
    if (!wetAt(x, z) && !roadAt(x, z, 9) && !nearOwnRoad(i, j, x, z, 11) && beachW(x, z) < 0.9) {
      box(sol, x, z, 6, 4, 0, 3, 0, 0x7ac0d8, 0x2a6a8a); box(sol, x, z - 2.05, 4.6, 0.1, 1.1, 2.2, 0, 0x2a2c30); box(sol, x, z - 2.6, 6.4, 1.2, 2.9, 3.1, 0, 0xf2c94a);
      addCol(boxes, x - 3, x + 3, z - 2, z + 2, 3);
      pp.push(['crate', x + 3.8, z + 1, r(1903)], ['bin', x - 3.6, z - 2.6, 0]);
    }
  }
}
// the badlands: red rock buttes and mesas in layers, boulders, cacti - open ground between them to drive through
const ROCK = [0xb8643a, 0xc8784a, 0xa85a36, 0xd88a5a], ROCKD = [0x8a4a2e, 0x9a5634];
function badlands(i, j, sol, boxes, r){
  const n = 1 + Math.floor(r(2000) * 3);
  for (let k = 0; k < n; k++) {
    const x = i * L + 12 + r(2010 + k) * (L - 24), z = j * L + 12 + r(2020 + k) * (L - 24);
    const w = 7 + r(2030 + k) * 12, dd = 6 + r(2040 + k) * 11, h = 6 + r(2050 + k) * 16, yaw = r(2060 + k) * 0.6 - 0.3;
    const ext = Math.max(w, dd) / 2 + 4;
    if (roadAt(x, z, ext) || nearOwnRoad(i, j, x, z, ext + 2) || wetAt(x, z)) continue;
    // three layers, each a little narrower: the classic butte
    const c1 = pick(ROCK, r(2070 + k)), c2 = pick(ROCK, r(2080 + k)), cd = pick(ROCKD, r(2090 + k));
    box(sol, x, z, w, dd, 0, h * 0.45, yaw, cd, cd);
    box(sol, x, z, w * 0.86, dd * 0.86, h * 0.45, h * 0.8, yaw, c1, c1);
    box(sol, x, z, w * 0.72, dd * 0.72, h * 0.8, h, yaw, c2, shadeHex(c2, 1.08));
    const hx = (Math.abs(Math.cos(yaw)) * w + Math.abs(Math.sin(yaw)) * dd) / 2, hz = (Math.abs(Math.sin(yaw)) * w + Math.abs(Math.cos(yaw)) * dd) / 2;
    addCol(boxes, x - hx, x + hx, z - hz, z + hz, h);
  }
  // boulders (static) and cacti (props: they snap)
  for (let k = 0; k < 6; k++) {
    const x = i * L + 4 + r(2100 + k) * (L - 8), z = j * L + 4 + r(2110 + k) * (L - 8);
    if (roadAt(x, z, 3) || nearOwnRoad(i, j, x, z, 4) || wetAt(x, z)) continue;
    if (k < 3) { const s = 0.8 + r(2120 + k) * 1.4; blob(sol, x, z, s, s * 0.6, pick(ROCK, r(2130 + k))); addCol(boxes, x - s * 0.7, x + s * 0.7, z - s * 0.7, z + s * 0.7, s * 1.2); }
    else (E._pp = E._pp || []).push(['cactus', x, z, r(2140 + k) * TAU, { s: 0.9 + r(2150 + k) * 0.5, tint: TINTS[Math.floor(r(2160 + k) * 7)] }]);
  }
}
function lmKit(sol, win, boxes){
  return { sol, win, boxes, pp: (E._pp = E._pp || []), spots: (E._lmSpots = E._lmSpots || []), box, cyl, cone, gable, blob, flat, addCol, quad, tri, GB };
}
function cyl(g, x, z, r, y0, y1, hex){
  const n = 8, col = hex3(hex), dk = hex3(shadeHex(hex, 0.85));
  for (let k = 0; k < n; k++) { const a0 = k / n * TAU, a1 = (k + 1) / n * TAU, p = [x + Math.cos(a0) * r, z + Math.sin(a0) * r], q = [x + Math.cos(a1) * r, z + Math.sin(a1) * r]; quad(g, [p[0], y0, p[1]], [p[0], y1, p[1]], [q[0], y1, q[1]], [q[0], y0, q[1]], k % 2 ? col : dk); tri(g, [p[0], y1, p[1]], [x, y1, z], [q[0], y1, q[1]], col); }
}
function building(sol, win, boxes, x0, x1, z0, z1, h, col, tall, r){
  if (x1 - x0 < 4 || z1 - z0 < 4) return;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  // a plinth (the ground floor, a darker band) and the floors above with windows
  box(sol, cx, cz, w + 0.2, d + 0.2, 0, 3.2, 0, shadeHex(col, 0.72), shadeHex(col, 0.6));
  box(sol, cx, cz, w, d, 3.2, h, 0, col, shadeHex(col, 0.66), win);
  addCol(boxes, x0, x1, z0, z1, h);
  // on the roof: plant rooms, a water tower or an aerial
  if (r < 0.5) box(sol, cx + (r - 0.25) * w * 0.6, cz, Math.min(6, w * 0.3), Math.min(5, d * 0.3), h, h + 2.4, 0, 0x9a9ea6);
  else if (!tall && r < 0.75) { cyl(sol, cx, cz, 1.6, h, h + 3.6, 0x8a6a4a); cone(sol, cx, cz, 1.9, h + 3.6, h + 4.8, 0x5a4a3a); }
  else if (tall) { box(sol, cx, cz, w * 0.7, d * 0.7, h, h + 4, 0, shadeHex(col, 0.9), undefined, win); box(sol, cx, cz, 0.3, 0.3, h + 4, h + 12, 0, 0xd8d8d8); }
}
function house(sol, boxes, x, z, yaw, r){
  const b = biomeAt(x, z);
  const col = b === 'desert' ? pick(ADOBE, r) : pick(HOUSE, r), roof = b === 'desert' ? pick(TERRA, r * 7 % 1) : b === 'snow' ? 0xf2f6f9 : pick(ROOF, r * 7 % 1), w = 9 + r * 3, d = 7.5;
  box(sol, x, z, w, d, 0, 3.4, yaw, col);
  gable(sol, x, z, w, d, 3.4, 2.4, yaw, roof, col);
  const cs = Math.cos(yaw), sn = Math.sin(yaw), fx = -sn, fz = -cs;      // the front faces -z (yaw 0: the road to the north... it faces the street)
  // door and windows on the front
  const front = (o, y0, y1, w2, hex) => box(sol, x + fx * (d / 2 + 0.02) + cs * o, z + fz * (d / 2 + 0.02) - sn * o, w2, 0.06, y0, y1, yaw, hex);
  front(0, 0, 2.2, 1.1, 0x6a3a2a); front(-2.6, 1.1, 2.4, 1.6, 0x46607e); front(2.6, 1.1, 2.4, 1.6, 0x46607e);
  addCol(boxes, x - Math.max(Math.abs(cs * w), Math.abs(sn * d)) / 2 - 0.1, x + Math.max(Math.abs(cs * w), Math.abs(sn * d)) / 2 + 0.1,
    z - Math.max(Math.abs(sn * w), Math.abs(cs * d)) / 2 - 0.1, z + Math.max(Math.abs(sn * w), Math.abs(cs * d)) / 2 + 0.1, 5.5);
}
function parkCell(B, sol, boxes){
  const cx = (B.x0 + B.x1) / 2, cz = (B.z0 + B.z1) / 2;
  flat(sol, B.x0, B.z0, B.x1, B.z1, 0.05, 0x6fa54e);
  for (let k = 0; k < 6; k++) { const a = k / 6 * TAU, x = cx + Math.cos(a) * 12, z = cz + Math.sin(a) * 12; ptree(x, z, 1.2, false, k / 6 + 0.05); const bx = cx + Math.cos(a + 0.5) * 7, bz = cz + Math.sin(a + 0.5) * 7; (E._pp = E._pp || []).push(['bush', bx, bz, a, { s: 0.9 + (k % 3) * 0.15, tint: TINTS[k % TINTS.length] }]); }
  (E._pp = E._pp || []).push(['bench', cx + 5, cz, Math.PI / 2], ['bench', cx - 5, cz, -Math.PI / 2], ['planter', cx, cz + 5.5, 0], ['planter', cx, cz - 5.5, 0]);
  cyl(sol, cx, cz, 3, 0, 0.6, 0xc8c4b8); cyl(sol, cx, cz, 0.4, 0.6, 2.2, 0xc8c4b8);
}
function lookDrop(ch){
  const lk = ch.look; if (!lk) return;
  if (window.HeistLandmarks) for (const lm of lk.lms || []) window.HeistLandmarks.leave(lm);
  for (const m of lk.meshes) { HX.scene.remove(m); m.geometry.dispose(); }
  for (const b of lk.boxes) if (b.h) HX.removeBox(b.h);
  if (HX.props && HX.props.remove) for (const h of lk.props || []) HX.props.remove(h);
  const ps = HX.parkSpots; for (const s of lk.spots) { const i = ps.indexOf(s); if (i >= 0) { ps[i] = ps[ps.length - 1]; ps.pop(); } }
  const L2 = E.spots.sidewalkLoops; for (const l of lk.loops) { const i = L2.indexOf(l); if (i >= 0) L2.splice(i, 1); }
  E.sig = E.sig.filter((s) => s.ch !== ch);
  ch.look = null; E.stats.look--; E.dropped++;
}

// ---------------------------------------------------------------- streaming
const ck = (ci, cj) => ci + ',' + cj;
function chunk(ci, cj){ const k = ck(ci, cj); let c = E.chunks.get(k); if (!c) { c = { ci, cj, k, graph: null, look: null, seen: 0 }; E.chunks.set(k, c); } return c; }
function viewersXZ(){
  const out = [];
  for (const p of HX.G.players) { const q = p.car ? p.car.pos : p.pos; out.push({ x: q.x, z: q.z, cam: p.cam ? p.cam.position : null }); }
  return out;
}
function stream(force){
  const vs = viewersXZ(); if (!vs.length) return;
  // the road graph round each player
  const wantG = new Set();
  for (const v of vs) { const ci = Math.floor(v.x / CW), cj = Math.floor(v.z / CW); for (let a = -GRAPH_R; a <= GRAPH_R; a++) for (let b = -GRAPH_R; b <= GRAPH_R; b++) wantG.add(ck(ci + a, cj + b)); }
  let made = 0;
  for (const k of wantG) { const [a, b] = k.split(',').map(Number), c = chunk(a, b); if (!c.graph) { graphLoad(c); if (++made > (force ? 999 : 6)) break; } }
  // the look round each camera, nearest first, one a frame
  const need = [], VR = HX.quality === 'low' ? 240 : VIS_R;       // (phones: a shorter view, the fog's closer anyway)
  for (const v of vs) {
    const ci = Math.floor(v.x / CW), cj = Math.floor(v.z / CW), rr = Math.ceil(VR / CW) + 1;
    for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) {
      const c = chunk(ci + a, cj + b), mx = (c.ci + 0.5) * CW, mz = (c.cj + 0.5) * CW, d = Math.max(0, Math.hypot(mx - v.x, mz - v.z) - CW * 0.71);
      if (d < VR) { c.seen = E.t; if (!c.look) need.push({ c, d }); }
    }
  }
  need.sort((p, q) => p.d - q.d);
  const budget = force ? 999 : 1;
  for (let k = 0; k < Math.min(budget, need.length); k++) lookBuild(need[k].c);
  // throw away what's far
  for (const c of E.chunks.values()) {
    if (c.look && E.t - c.seen > 2) lookDrop(c);
    if (c.graph && !wantG.has(c.k) && !c.look) {
      // (a little slack: only well out of range)
      let far = true; for (const v of vs) { if (Math.abs(Math.floor(v.x / CW) - c.ci) <= GRAPH_R + 1 && Math.abs(Math.floor(v.z / CW) - c.cj) <= GRAPH_R + 1) far = false; }
      if (far) graphDrop(c);
    }
    if (!c.graph && !c.look) E.chunks.delete(c.k);
  }
}

// ---------------------------------------------------------------- traffic lights at the city's crossings
// a 30 s cycle per crossing (staggered): 13 s green one way, 2 s all red, 13 s the other, 2 s all red
function signal(i, j, axis){
  const t = (HX.time + hash3(i, j, S(40)) * 30) % 30;
  return axis === 'x' ? t < 13 : t >= 15 && t < 28;
}
let SIG = null;
function signalsTick(){
  const n = E.sig.length;
  if (!SIG || SIG.cap < n) {
    if (SIG) HX.scene.remove(SIG.mesh);
    const cap = Math.max(64, Math.pow(2, Math.ceil(Math.log2(n + 1))));
    const geo = new T.BoxGeometry(0.5, 0.5, 0.5);
    const mesh = new T.InstancedMesh(geo, new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), cap);
    mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    mesh.frustumCulled = false; mesh.name = 'endless-signals'; HX.scene.add(mesh);
    SIG = { mesh, cap, o: new T.Object3D(), g: new T.Color(0x30ff60), r: new T.Color(0xff3020) };
  }
  const m = SIG.mesh; m.count = n;
  for (let k = 0; k < n; k++) {
    const s = E.sig[k]; SIG.o.position.set(s.x, 4.2, s.z); SIG.o.updateMatrix(); m.setMatrixAt(k, SIG.o.matrix);
    m.setColorAt(k, signal(s.i, s.j, s.axis) ? SIG.g : SIG.r);
  }
  m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
}

// ---------------------------------------------------------------- the module
window.HeistEndless = {
  init(hx){
    HX = hx; T = hx.THREE;
    if (!hx.endless) return;
    E.on = true;
    E.seed = hx.endlessSeed || (Math.floor(Math.random() * 1e6) + 1);
    E.mats = materials();
    if (HX.cutaway) HX.cutaway(E.mats.walls, E.mats.solid);       // (the top view sees your car through them: index.html)
    HX.parkSpots = HX.parkSpots || []; HX.parkSpots.length = 0;
    E.spots = { sidewalkLoops: [], benches: [], doors: [], cafeSeats: [] }; HX.spots = E.spots;
    HX.waterAt = (x, z) => wetAt(x, z) && !roadAt(x, z, 0.2);
    HX.coverAt = () => false;
    HX.ENDLESS = {
      E, get seed(){ return E.seed; }, setSeed(s){ reseed(s); }, urban, cellDistrict, wetAt, roadAt, latPos, edgeStyle, L, CW,
      biomeAt, biomeW, seaAt, beachW, CLIM, inspect, landmarkAt, landmarkOf, LMR,
      districtAt: (x, z) => cellDistrict(Math.floor(x / L), Math.floor(z / L)), stream: () => stream(true),
      keepClear(rect){ (E.clear = E.clear || []).push(rect); }, cleared,
      // a good place to start: a town street near (x, z), a point on its lane and the way along it
      startAt(x, z){
        stream(true);
        const r = HX.roads.nearestRoad(x || 0, z || 0); if (!r) return null;
        const e = r.e, ux = (e.b.x - e.a.x) / e.len, uz = (e.b.z - e.a.z) / e.len;
        return { x: r.x - uz * e.lane, z: r.z + ux * e.lane, h: Math.atan2(-ux, -uz), e };
      }
    };
  },
  ready(hx){
    if (!E.on) return;
    HX.signal = signal; HX.spots = E.spots;          // (after js/city.js's ready, which sets its own)
    // (the core's road graph starts with the old town's grid: not here)
    const R0 = HX.roads; R0.nodes.length = 0; R0.edges.length = 0; bump();
  },
  frame(hx, dt){
    if (!E.on) return;
    E.t += dt || 0;
    HX.signal = signal;
    if (HX.G && HX.G.players && HX.G.players.length) { try { stream(false); } catch (e) { if (!E.err) { E.err = 1; console.error('HeistEndless.stream', e); } } }
    try { signalsTick(); } catch (e) { /* nothing */ }
    if (E.mats) E.mats.walls.emissiveIntensity = clamp((HX.night || 0) * 1.4, 0, 1.4);
    try { horizonTick(dt || 0); } catch (e) { if (!E.herr) { E.herr = 1; console.error('HeistEndless.horizon', e); } }
  },
  minimap(hx, x, toPx, p, R0){
    if (!E.on) return;
    const q = p.car ? p.car.pos : p.pos, RR = R0 * 1.5;
    x.save(); x.lineCap = 'round';
    // the regions under the roads: the sea, beaches, desert, snow (48 m squares, remembered)
    const MM = E.mm || (E.mm = new Map()), G0 = 48, byCol = {};
    if (MM.size > 40000) MM.clear();
    for (let gx = Math.floor((q.x - RR) / G0); gx <= Math.floor((q.x + RR) / G0); gx++) for (let gz = Math.floor((q.z - RR) / G0); gz <= Math.floor((q.z + RR) / G0); gz++) {
      const k = gx * 100003 + gz; let c = MM.get(k);
      if (c === undefined) { const b = biomeAt((gx + 0.5) * G0, (gz + 0.5) * G0); c = b === 'sea' ? '#4a90c4' : b === 'beach' ? '#efdca8' : b === 'desert' ? '#dcbc84' : b === 'snow' ? '#eef3f7' : ''; MM.set(k, c); }
      if (!c) continue;
      (byCol[c] = byCol[c] || []).push(gx, gz);
    }
    // (each square through toPx corner by corner: the radar turns with the view, so they're turned squares)
    for (const c in byCol) {
      const L0 = byCol[c]; x.fillStyle = c; x.beginPath();
      for (let k = 0; k < L0.length; k += 2) {
        const X0 = L0[k] * G0 - 0.5, Z0 = L0[k + 1] * G0 - 0.5, X1 = X0 + G0 + 1, Z1 = Z0 + G0 + 1;
        const a = toPx(X0, Z0), b = toPx(X1, Z0), d = toPx(X1, Z1), e = toPx(X0, Z1);
        x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.lineTo(d[0], d[1]); x.lineTo(e[0], e[1]); x.closePath();
      }
      x.fill();
    }
    for (const pass of [0, 1]) for (const e of HX.roads.edges) {
      if (Math.abs(e.a.x - q.x) > RR + 70 || Math.abs(e.a.z - q.z) > RR + 70) continue;
      const [ax, ay] = toPx(e.a.x, e.a.z), [bx, by] = toPx(e.b.x, e.b.z), w = Math.max(2, e.half * 2 * 75 / R0);
      x.strokeStyle = pass ? (e.kind === 'highway' ? '#f2d27a' : e.kind === 'country' ? '#d8d2c0' : '#f4f1ea') : 'rgba(40,44,52,.55)'; x.lineWidth = pass ? w : w + 2;
      x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
    }
    x.restore();
  },
  get stats(){ return Object.assign({ chunks: E.chunks.size, nodes: HX.roads.nodes.length, edges: HX.roads.edges.length, built: E.built, dropped: E.dropped, ms: Math.round(E.ms * 10) / 10, seed: E.seed }, E.stats); }
};
// the world inspector (WORLD.md): what a seed makes, without building any of it - each region's share of the ground,
// how far the first of each is from the start, the roads within 2 km (none may run into the sea; dead ends counted)
// and the checks every world must pass. HX.ENDLESS.inspect(seed), tools/world.test.js runs it over 100 seeds.
function inspect(seed, R, step){
  const s0 = E.seed; E.seed = seed; R = R || 6000; step = step || 64;
  const out = { seed, share: {}, first: {}, roads: 0, deadEnds: 0, seaRoads: 0, bridges: 0, landmarks: {}, bad: [] };
  let n = 0;
  try {
    for (let x = -R; x <= R; x += step) for (let z = -R; z <= R; z += step) {
      const d = Math.hypot(x, z); if (d > R) continue;
      const b = biomeAt(x, z); n++; out.share[b] = (out.share[b] || 0) + 1;
      if (!(out.first[b] <= d)) out.first[b] = Math.round(d);
    }
    for (const k in out.share) out.share[k] = Math.round(out.share[k] / n * 1000) / 10;
    const N = Math.floor(2000 / L);
    for (let i = -N; i <= N; i++) for (let j = -N; j <= N; j++) {
      for (const dir of [0, 1]) {
        const st = edgeStyle(i, j, dir); if (!st) continue;
        out.roads++; if (st.bridge) out.bridges++;
        for (const p of edgePts(i, j, dir, st)) if (seaAt(p.x, p.z)) { out.seaRoads++; break; }
      }
      const deg = [edgeStyle(i, j, 0), edgeStyle(i, j, 1), edgeStyle(i - 1, j, 0), edgeStyle(i, j - 1, 1)].filter(Boolean).length;
      if (deg === 1) out.deadEnds++;
    }
    // landmarks within R: how many of each, none in the water or on a road, ids unique
    const NR = Math.ceil(R / (LMR * L)), ids = new Set();
    for (let I = -NR; I <= NR; I++) for (let J = -NR; J <= NR; J++) {
      const lm = landmarkOf(I, J); if (!lm || Math.hypot(lm.x, lm.z) > R) continue;
      out.landmarks[lm.type] = (out.landmarks[lm.type] || 0) + 1;
      if (ids.has(lm.id)) out.bad.push('duplicate landmark ' + lm.id); ids.add(lm.id);
      if (wetAt(lm.x, lm.z)) out.bad.push('landmark in the water ' + lm.id);
    }
    if (biomeAt(0, 0) !== 'temperate') out.bad.push('the start is not temperate');
    for (let a = 0; a < 24; a++) if (wetAt(Math.cos(a / 24 * TAU) * 700, Math.sin(a / 24 * TAU) * 700) && seaAt(Math.cos(a / 24 * TAU) * 700, Math.sin(a / 24 * TAU) * 700)) { out.bad.push('the sea within 700 m of the start'); break; }
    if (out.seaRoads) out.bad.push(out.seaRoads + ' roads into the sea');
  } finally { E.seed = s0; }
  return out;
}
// ---------------------------------------------------------------- the horizon: mountain ranges far off, by region
// Two rings of silhouettes round the camera (372 then 330 m, the far one drawn first; inside the sky's 400 m), shaped and coloured by the
// region ~1.6 km away in each direction - snowy peaks, red flat-topped mesas, green hills, nothing over the sea -
// and hazed toward the fog's colour so they sit in the distance. The ridge line comes from noise anchored to the
// world, so it doesn't swim as you drive; remade every 80 m (or every 2 s for the light), drawn behind the rest.
const HZ = { N: 144, rings: [[372, 0.7, 1.25], [330, 0.52, 1]], mesh: null, at: null, t: 0 };
const HZC = { snow: [0x6f7f96, 0xf4f8fb], desert: [0xa8603a, 0xd8945a], temperate: [0x4f6f58, 0x7a9a72] };
// (a few degrees above the horizon at 330-372 m: snowy peaks up to ~10, mesas ~5, hills ~2.5)
function horizonHeight(b, x, z, k){
  const n = vnoise(x / 260, z / 260, S(60)) * 0.7 + vnoise(x / 90, z / 90, S(61)) * 0.3;
  if (b === 'snow') return (22 + 46 * (1 - Math.abs(2 * n - 1))) * k;
  if (b === 'desert') return (12 + 20 * Math.round(n * 3) / 3) * k;
  if (b === 'temperate') return (5 + 12 * n) * k;
  return 0;
}
// a direction's height and colours: the regions there blended by their weights (no cliff where one meets another)
function horizonAt(x, z, k){
  const w = biomeW(x, z), sea = beachW(x, z), land = 1 - sea, t = Math.max(0, 1 - w.desert - w.snow);
  const h = land * (horizonHeight('temperate', x, z, k) * t + horizonHeight('desert', x, z, k) * w.desert + horizonHeight('snow', x, z, k) * w.snow);
  const mixC = (i) => { const out = [0, 0, 0]; for (const [b, ww] of [['temperate', t], ['desert', w.desert], ['snow', w.snow]]) { const c = new T.Color(HZC[b][i]).convertSRGBToLinear(); out[0] += c.r * ww; out[1] += c.g * ww; out[2] += c.b * ww; } const sum = t + w.desert + w.snow || 1; return [out[0] / sum, out[1] / sum, out[2] / sum]; };
  return { h, lo: mixC(0), hi: mixC(1), snow: w.snow };
}
function horizonTick(dt){
  const G0 = HX.G; if (!G0 || !G0.players || !G0.players.length) return;
  const cam = G0.players[0].cam; if (!cam) return;
  if (!HZ.mesh) {
    const n = HZ.N * HZ.rings.length * 6, geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new T.BufferAttribute(new Float32Array(n * 3), 3));
    const mat = new T.MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: false, side: T.DoubleSide });
    HZ.mesh = new T.Mesh(geo, mat); HZ.mesh.frustumCulled = false; HZ.mesh.renderOrder = -0.5; HZ.mesh.name = 'endless-horizon';
    HX.scene.add(HZ.mesh);
  }
  // (one view only: split screen's cameras are apart, and each would want its own ring)
  HZ.mesh.visible = !(G0.views && G0.views.length > 1);
  HZ.mesh.position.set(cam.position.x, 0, cam.position.z);
  HZ.t -= dt;
  if (HZ.at && Math.hypot(cam.position.x - HZ.at.x, cam.position.z - HZ.at.z) < 80 && HZ.t > 0) return;
  HZ.at = { x: cam.position.x, z: cam.position.z }; HZ.t = 2;
  const P = HZ.mesh.geometry.attributes.position, C = HZ.mesh.geometry.attributes.color, fog = HX.scene.fog ? HX.scene.fog.color : new T.Color(0xc8d8e8);
  const lin = (h) => { const c = new T.Color(h).convertSRGBToLinear(); return [c.r, c.g, c.b]; };
  let v = 0;
  for (const [R, haze, k] of HZ.rings) {
    const S0 = [];
    for (let a = 0; a <= HZ.N; a++) { const th = a / HZ.N * TAU; S0.push(horizonAt(HZ.at.x + Math.cos(th) * 1600, HZ.at.z + Math.sin(th) * 1600, k)); }
    const white = lin(0xf4f8fb);
    for (let a = 0; a < HZ.N; a++) {
      const t0 = a / HZ.N * TAU, t1 = (a + 1) / HZ.N * TAU, A0 = S0[a], A1 = S0[a + 1], h0 = A0.h, h1 = A1.h;
      const top = (A) => A.snow > 0.5 && A.h > 48 * k ? white : A.hi;
      const mix = (c) => [c[0] + (fog.r - c[0]) * haze, c[1] + (fog.g - c[1]) * haze, c[2] + (fog.b - c[2]) * haze];
      const p0 = [Math.cos(t0) * R, -6, Math.sin(t0) * R], p1 = [Math.cos(t1) * R, -6, Math.sin(t1) * R];
      const q0 = [p0[0], h0, p0[2]], q1 = [p1[0], h1, p1[2]];
      const cl = mix(A0.lo), c0 = mix(top(A0)), c1 = mix(top(A1));
      for (const [p, c] of [[p0, cl], [p1, cl], [q1, c1], [p0, cl], [q1, c1], [q0, c0]]) { P.setXYZ(v, p[0], p[1], p[2]); C.setXYZ(v, c[0], c[1], c[2]); v++; }
    }
  }
  P.needsUpdate = true; C.needsUpdate = true;
}
function reseed(s){
  for (const c of E.chunks.values()) { lookDrop(c); graphDrop(c); }
  E.chunks.clear(); E.lat.clear(); E.eidx.clear(); E.sig.length = 0;
  HX.roads.nodes.length = 0; HX.roads.edges.length = 0; bump();
  E.seed = s || (Math.floor(Math.random() * 1e6) + 1); HZ.at = null;
  // a new world for a new run: what broke in the last one is forgotten (js/destruct.js)
  if (HX.DESTR && HX.DESTR.resetRun) HX.DESTR.resetRun();
}
})();
