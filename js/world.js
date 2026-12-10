/* Squirrel Heist: the big world around the town (js/world.js)
 *
 * The town (js/city.js) is the middle of a ~2 km world:
 *  - the Acorn Ring: a fast rounded-square parkway round the town, the town's streets join it;
 *  - Route 9 west through the farms of Hazel Hollow, the Gulp & Go and the Rusty Acorn Diner, the tunnel under
 *    Acorn Ridge, on to Lake Whiskers and back east along Old Mill Road through Pinewood;
 *  - Oakridge, the suburbs to the north (curving streets, cul-de-sacs, a school, Burrowdale Plaza and its car park);
 *  - the Hazel River (water 8 m down between quay walls) and the Golden Acorn Bridge (a suspension bridge),
 *    the Millrace Bridge further south, the Nutline railway on its viaduct along the river;
 *  - across the river: Port Pinecone's docks (cranes, containers, a ship), and Acorn Beach with its pier and lighthouse;
 *  - mountains all round the edge (backdrop: nothing drivable is above y = 0).
 * Everything drivable is at y = 0; hills only rise inside fenced/walled boxes (colliders).
 * Contracts: HX.waterAt(x, z), HX.coverAt(x, z), HX.parkSpots [{ x, z, h }], HX.world (regions, bridges, roads...).
 * The roads go into HX.roads in init (before the map is drawn); the look is built in ready() through
 * HeistCity.kit (the town's atlas, materials and merging), chunked by 150 m cells and hidden past the fog.
 */
(function () {
'use strict';
let HX = null, THREE = null, K = null;
const PI = Math.PI, HP = PI / 2, TAU = PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
// our own seeded random, so the world is the same on every page whatever the other modules draw
function seeded(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let R = seeded(90210);
const rr = (a, b) => a + R() * (b - a), rpick = (a) => a[Math.floor(R() * a.length)];
// smooth value noise (for hills and ground colour)
function hash2(i, j){ let h = i * 374761393 + j * 668265263; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, z){
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return lerp(lerp(hash2(i, j), hash2(i + 1, j), u), lerp(hash2(i, j + 1), hash2(i + 1, j + 1), u), v);
}
const fbm = (x, z) => vnoise(x, z) * 0.6 + vnoise(x * 2.1 + 7.3, z * 2.1 - 3.1) * 0.28 + vnoise(x * 4.3 - 1.7, z * 4.3 + 9.2) * 0.12;

const W = { built: false, chunks: new Map(), roads: [], anim: [], stats: {}, t: 0, warned: 0 };

// ================================================================ the layout
const CITY = 150;                                    // the town's square (js/city.js draws inside it)
const RIVER = { x0: 370, x1: 530, y: -8 };           // the Hazel River: water 8 m below the quays
const SEA = { x: 927, x1: 1060, y: -1.0 };           // Acorn Bay, east of the beach; the far shore from x1 (the world wraps there)
const LAKE = { x: -818, z: 420, rx: 92, rz: 62, y: -0.8 };
const BRIDGES = [
  { name: 'Golden Acorn Bridge', z: 0, rail: 11.6, x0: 350, x1: 550 },
  { name: 'Millrace Bridge', z: 620, rail: 6.6, x0: 356, x1: 544 },
  { name: 'Bay Causeway', z: 0, rail: 11.6, x0: 925, x1: 1062 }        // Golden Acorn Way on across the bay to the far shore
];
const PIER = { x0: 918, x1: 1042, z0: 195, z1: 205 };
// boxes you can't drive into (hills, woods, the edge): rect + collider; cut: a tunnel's corridor through it (z range);
// cutX: a pass through it (x range). The passes and Westgate's cut carry the roads over the world's seams (js/wrap.js).
const BLOCKS = [
  { id: 'ridge', x0: -675, x1: -600, z0: -435, z1: 255, cut: [-11, 11] },
  { id: 'pinesW', x0: -990, x1: -680, z0: -790, z1: -150 },
  { id: 'pinesN', x0: -680, x1: -465, z0: -790, z1: -450 },
  { id: 'hillsN', x0: -1005, x1: 360, z0: -1005, z1: -795, cutX: [138, 162] },
  { id: 'hillsNE', x0: 540, x1: 1005, z0: -1005, z1: -720 },
  // the southern hills, with Acorn Airport between them (js/aircraft.js)
  { id: 'hillsS', x0: -1005, x1: -680, z0: 645, z1: 1005 },
  { id: 'hillsS2', x0: 170, x1: 255, z0: 645, z1: 1005 },
  { id: 'hillsS3', x0: -680, x1: 170, z0: 985, z1: 1005, cutX: [138, 162] },
  { id: 'hillsSE1', x0: 255, x1: 370, z0: 705, z1: 1005 },
  { id: 'hillsSE2', x0: 530, x1: 905, z0: 705, z1: 1005 },
  { id: 'pastureS', x0: -540, x1: -435, z0: 105, z1: 255, fence: true },
  { id: 'pastureN', x0: -555, x1: -465, z0: -300, z1: -165, fence: true },
  { id: 'headland', x0: 975, x1: 1035, z0: -715, z1: -605 },
  { id: 'edgeW', x0: -1100, x1: -1005, z0: -1100, z1: 1100, cut: [-12, 12] },
  { id: 'edgeN', x0: -1100, x1: 1100, z0: -1100, z1: -1005, cutX: [138, 162] },
  { id: 'edgeS', x0: -1100, x1: 1100, z0: 1005, z1: 1100, cutX: [138, 162] }
];
// what the ground is, by area (first match wins; anything else is meadow)
const AREAS = [
  { id: 'mallLot', x0: 18, x1: 252, z0: -270, z1: -226, kind: 'lot' },
  { id: 'mall', x0: 40, x1: 252, z0: -318, z1: -270, kind: 'plaza' },
  { id: 'school', x0: -150, x1: -40, z0: -425, z1: -348, kind: 'school' },
  { id: 'gas', x0: -330, x1: -266, z0: -64, z1: -14, kind: 'lot' },
  { id: 'diner', x0: -266, x1: -226, z0: -60, z1: -14, kind: 'lot' },
  { id: 'farmN', x0: -600, x1: -232, z0: -440, z1: -40, kind: 'farm' },
  { id: 'farmS', x0: -600, x1: -232, z0: 30, z1: 420, kind: 'farm' },
  { id: 'golf', x0: 60, x1: 330, z0: 240, z1: 490, kind: 'golf' },
  { id: 'docks', x0: 530, x1: 862, z0: -600, z1: -40, kind: 'docks' },
  { id: 'speedway', x0: 568, x1: 862, z0: 40, z1: 560, kind: 'track' },      // Acorn Speedway (js/race.js)
  { id: 'airport', x0: -680, x1: 170, z0: 645, z1: 985, kind: 'airport' },   // Acorn Airport (js/aircraft.js)
  { id: 'beachLot', x0: 878, x1: 918, z0: 60, z1: 160, kind: 'lot' },          // on the sand by Shore Road (the speedway has the old one's ground)
  { id: 'farshore', x0: 1060, x1: 1100, z0: -720, z1: 1100, kind: 'meadow' },      // the bay's far shore (the world wraps past it)
  { id: 'sand', x0: 878, x1: 1060, z0: -560, z1: 705, kind: 'sand' },
  { id: 'quayW', x0: 351, x1: 370, z0: -800, z1: 700, kind: 'quay' },
  { id: 'park', x0: 219, x1: 351, z0: -800, z1: 640, kind: 'park' },
  { id: 'suburb', x0: -465, x1: 219, z0: -790, z1: -226, kind: 'suburb' }
];
// tunnels, the viaduct's shadow, canopies and the covered car park: a helicopter can't see in (coverAt)
const COVER = [
  { id: 'tunnel', x0: -680, x1: -596, z0: -11, z1: 11 },
  { id: 'viaduct', x0: 286.4, x1: 293.6, z0: -790, z1: 640 },
  { id: 'gasCanopy', x0: -318, x1: -284, z0: -50, z1: -30 },
  { id: 'deck', x0: 200, x1: 252, z0: -300, z1: -232 },
  { id: 'market', x0: 690, x1: 740, z0: -110, z1: -60 }
];
const VIADUCT = { x: 290, z0: -790, z1: 640, y: 9 };
// Acorn Speedway: a closed road course on the Harbourside yards (its own little road network: traffic never gets on it;
// the entry road from Quay Road stops just short of it). PIT: the race cars' garages and boxes inside the main straight.
const TRACK = { half: 9, ctrl: [[620, 80], [770, 80], [825, 100], [840, 160], [820, 230], [760, 255], [705, 240], [672, 275], [690, 330], [770, 350],
  [820, 380], [818, 440], [760, 470], [690, 500], [630, 490], [602, 430], [618, 370], [600, 300], [598, 200], [604, 120]],
  start: { x: 700, z: 80 }, grid: { x0: 708, z: 80 } };
const PIT = { x0: 648, x1: 782, z: 110, garageZ: 128 };
// Acorn Airport: a runway east-west, the apron, terminal, hangars and the tower to its north (js/aircraft.js draws and stocks it)
const AIRPORT = { runway: { x0: -600, x1: 100, z: 880, half: 22 }, apron: { x0: -470, x1: -110, z0: 700, z1: 800 }, taxi: { x: -150, z0: 800, z1: 858 },
  terminal: { x0: -360, x1: -230, z0: 678, z1: 700 }, hangars: [[-450, 712], [-410, 712]], tower: { x: -190, z: 686 },
  stands: [{ x: -330, z: 760, kind: 'plane', h: 0 }, { x: -270, z: 760, kind: 'plane', h: 0 }, { x: -200, z: 770, kind: 'heli', h: 0 }, { x: -150, z: 770, kind: 'heli', h: Math.PI / 2 }] };

// ---------------------------------------------------------------- curves
// Catmull-Rom (centripetal-ish, uniform) through control points, sampled about every 'step' metres
function spline(ctrl, step){
  const out = [];
  const P = (i) => ctrl[clamp(i, 0, ctrl.length - 1)];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(ctrl[ctrl.length - 1].slice());
  return out;
}
// a closed Catmull-Rom loop through ctrl (no kink where it closes), sampled about every 'step' metres
function loopSpline(ctrl, step){
  const out = [], n = ctrl.length, P = (i) => ctrl[((i % n) + n) % n];
  for (let i = 0; i < n; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), m = Math.max(1, Math.round(L / step));
    for (let k = 0; k < m; k++) {
      const t = k / m, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(out[0].slice());
  return out;
}
function ringPts(){
  // a rounded square: straights at ±210, corners of radius 70 (centres ±140)
  const S = 210, C = 140, r = 70, pts = [];
  const straight = (x0, z0, x1, z1) => { const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 10); for (let k = 0; k < n; k++) pts.push([x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n]); };
  const arc = (cx, cz, a0, a1) => { const n = 14; for (let k = 0; k < n; k++) { const a = a0 + (a1 - a0) * k / n; pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); } };
  straight(S, -C, S, C); arc(C, C, 0, HP); straight(C, S, -C, S); arc(-C, C, HP, PI); straight(-S, C, -S, -C); arc(-C, -C, PI, PI * 1.5); straight(-C, -S, C, -S); arc(C, -C, -HP, 0);
  pts.push(pts[0].slice());
  return pts;
}

// ---------------------------------------------------------------- the roads
// o: { half, lane, speed, kind (network kind), rank (0 drawn lowest), marks ('hw' | 'street' | 'country' | 'lane' | 'none'),
//      walks (sidewalks), lamps ('hw' | 'street' | 'park' | null), from (don't draw the first metres: the town draws them), surf }
const ROADDEFS = [];
function road(name, ctrl, o){ ROADDEFS.push(Object.assign({ name, ctrl }, o)); }
const HW = { half: 9, lane: 4.5, speed: 22, kind: 'highway', rank: 0, marks: 'hw', lamps: 'hw' };
const ST = { half: 7, lane: 3.5, speed: 13, kind: 'street', rank: 1, marks: 'street', walks: true, lamps: 'street' };
const CO = { half: 5.5, lane: 2.75, speed: 16, kind: 'country', rank: 1, marks: 'country', lamps: null };
function layout(){
  road('Acorn Ring', ringPts(), Object.assign({}, HW, { closed: true, raw: true }));
  // the town's streets run out to the ring (the town draws the first 21 m)
  for (const r of [-120, -60, 0, 60, 120]) {
    road('connector', [[r, -120], [r, -210]], Object.assign({}, ST, { walks: false, from: 21, raw: true, lamps: null }));
    road('connector', [[r, 120], [r, 210]], Object.assign({}, ST, { walks: false, from: 21, raw: true, lamps: null }));
    road('connector', [[-120, r], [-210, r]], Object.assign({}, ST, { walks: false, from: 21, raw: true, lamps: null }));
    road('connector', [[120, r], [210, r]], Object.assign({}, ST, { walks: false, from: 21, raw: true, lamps: null }));
  }
  road('Route 9', [[-210, 0], [-260, 0], [-330, -4], [-420, -30], [-500, -22], [-565, -2], [-600, 0], [-675, 0], [-705, -5], [-760, -30], [-840, -80], [-900, -100]], HW);
  road('Lakeside & Old Mill Rd', [[-900, -100], [-940, -40], [-955, 80], [-950, 220], [-958, 330], [-935, 465], [-870, 545], [-760, 565], [-665, 525], [-590, 470], [-500, 455], [-420, 478], [-320, 522], [-220, 540], [-120, 505], [-45, 432], [-8, 350], [0, 280], [0, 210]], CO);
  road('Dairy Lane', [[-350, -10], [-360, 100], [-330, 220], [-362, 340], [-335, 440], [-327, 520]], Object.assign({}, CO, { rank: 2, half: 4.5, lane: 2.25, speed: 12, marks: 'lane' }));
  road('Hazel Lane', [[-420, -30], [-440, -150], [-425, -300], [-438, -440], [-420, -560], [-432, -680], [-440, -760]], CO);
  // Oakridge
  road('Oak Avenue', [[0, -210], [0, -260], [6, -330], [-5, -440], [5, -560], [-3, -680], [0, -765]], ST);
  const XS = Object.assign({}, ST, { rank: 2, half: 6, lane: 3, speed: 11 });
  road('Maple Crescent', [[-425, -300], [-300, -322], [-150, -334], [6, -330], [150, -322], [262, -332], [345, -330]], XS);
  road('Willow Way', [[-438, -440], [-300, -452], [-150, -438], [-5, -440], [120, -452], [205, -446]], Object.assign({}, XS, { bulb: true }));
  road('Birch Bend', [[-420, -560], [-280, -572], [-120, -556], [5, -560], [150, -572], [262, -560], [345, -560]], XS);
  road('Chestnut Close', [[-432, -680], [-300, -692], [-150, -677], [-3, -680], [150, -690], [222, -685]], Object.assign({}, XS, { bulb: true }));
  road('Northern Loop', [[-440, -760], [-200, -772], [0, -765], [200, -772], [345, -760]], Object.assign({}, ST, { walks: false }));
  const CS = Object.assign({}, XS, { rank: 2, half: 5, lane: 2.5, speed: 8, bulb: true, lamps: 'park' });
  road('Acorn Court', [[-250, -327], [-252, -398]], CS);
  road('Hollow Court', [[100, -450], [102, -512]], CS);
  road('Fern Court', [[-300, -570], [-300, -632]], CS);
  road('Pine Court', [[80, -688], [82, -738]], CS);
  road('Clover Court', [[-140, -436], [-142, -498]], CS);
  road('Plaza Drive', [[120, -210], [120, -232]], Object.assign({}, ST, { walks: false, lamps: null, rank: 2 }));
  // the river side, the bridges and the far shore (one long road: River Drive, the Millrace Bridge, Shore Road, the lighthouse)
  road('River Drive & Shore Rd', [[345, -760], [348, -600], [342, -450], [347, -300], [343, -150], [345, 0], [347, 150], [342, 300], [346, 450], [345, 560], [352, 604], [372, 620], [542, 620], [600, 623], [680, 617], [770, 585], [840, 520], [870, 450], [868, 300], [872, 150], [868, 0], [872, -150], [868, -300], [872, -450], [870, -600], [900, -640], [928, -652]], Object.assign({}, ST, { half: 6.5, lane: 3.25, speed: 15, walks: false }));
  road('Golden Acorn Way', [[210, 0], [300, 0], [352, 0], [548, 0], [600, 0], [680, -8], [760, 8], [868, 0]], HW);
  road('Quay Road', [[556, 620], [556, 300], [556, 0], [556, -300], [556, -560], [575, -612], [640, -625], [760, -628], [870, -600]], Object.assign({}, ST, { walks: false, lamps: 'hw' }));
  road('Dock Street', [[556, -300], [700, -306], [868, -300]], Object.assign({}, ST, { rank: 2, walks: false, lamps: null }));
  road('Mill Lane', [[-45, 432], [60, 470], [160, 520], [250, 585], [310, 608], [349, 600]], Object.assign({}, CO, { rank: 2 }));
  road('Acorn Speedway', TRACK.ctrl.concat([TRACK.ctrl[0]]), { half: TRACK.half, lane: 4.5, speed: 40, kind: 'track', rank: 0, marks: 'track', lamps: null, closed: true, loopSpline: true });
  road('Speedway Way', [[556, 200], [580, 200]], Object.assign({}, ST, { walks: false, lamps: null, rank: 2 }));
  road('Airport Road', [[-120, 505], [-128, 580], [-140, 640], [-150, 700]], Object.assign({}, ST, { walks: false, lamps: 'hw', rank: 1 }));
  // the world wraps (js/wrap.js): these four roads meet their partners across the seams, straight on
  road('Bay Causeway', [[868, 0], [1000, 0], [1100, 0]], HW);                       // east over the bay … ↔ Westgate Pass
  road('Westgate Pass', [[-945, 0], [-1020, 0], [-1100, 0]], HW);                  // … west from Lake Whiskers through the mountains
  road('North Road', [[150, -771], [150, -900], [150, -1100]], CO);                // north from Oakridge through the hills … ↔ South Road
  road('South Road', [[160, 520], [156, 600], [150, 680], [150, 900], [150, 1100]], CO);   // … south from Mill Lane past the airport
}

// ---------------------------------------------------------------- road geometry: dense polylines, junctions, network
function polyLen(p){ let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; }
function cumul(p){ const c = [0]; for (let i = 1; i < p.length; i++) c.push(c[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); return c; }
// the nearest point on a polyline: { x, z, s (distance along), d }
function project(rd, x, z){
  const p = rd.pts, c = rd.cum; let best = null;
  for (let i = 1; i < p.length; i++) {
    const ax = p[i - 1][0], az = p[i - 1][1], dx = p[i][0] - ax, dz = p[i][1] - az, L2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1), px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
    if (!best || d < best.d) best = { x: px, z: pz, s: c[i - 1] + Math.sqrt(L2) * t, d, i };
  }
  return best;
}
function pointAt(rd, s){
  const p = rd.pts, c = rd.cum;
  s = clamp(s, 0, rd.len);
  let i = 1; while (i < p.length - 1 && c[i] < s) i++;
  const L = c[i] - c[i - 1] || 1, t = (s - c[i - 1]) / L;
  const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dz) || 1;
  return { x: p[i - 1][0] + dx * t, z: p[i - 1][1] + dz * t, dx: dx / l, dz: dz / l };
}
function segX(a, b, c, d){
  const r1x = b[0] - a[0], r1z = b[1] - a[1], r2x = d[0] - c[0], r2z = d[1] - c[1], den = r1x * r2z - r1z * r2x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * r2z - (c[1] - a[1]) * r2x) / den, u = ((c[0] - a[0]) * r1z - (c[1] - a[1]) * r1x) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [a[0] + r1x * t, a[1] + r1z * t];
}
// segment index for fast "what road is near here" lookups (16 m cells)
const SEG = new Map(), SEGC = 16;
function segIndex(){
  SEG.clear();
  for (const rd of W.roads) {
    const p = rd.pts;
    for (let i = 1; i < p.length; i++) {
      const x0 = Math.min(p[i - 1][0], p[i][0]) - rd.half - 2, x1 = Math.max(p[i - 1][0], p[i][0]) + rd.half + 2;
      const z0 = Math.min(p[i - 1][1], p[i][1]) - rd.half - 2, z1 = Math.max(p[i - 1][1], p[i][1]) + rd.half + 2;
      for (let a = Math.floor(x0 / SEGC); a <= Math.floor(x1 / SEGC); a++) for (let b = Math.floor(z0 / SEGC); b <= Math.floor(z1 / SEGC); b++) {
        const k = a * 4096 + b; let l = SEG.get(k); if (!l) SEG.set(k, l = []); l.push(rd, i);
      }
    }
  }
}
// how far (x, z) is from the edge of the nearest road (negative: on it); also the city's streets
function roadGap(x, z, max){
  x = wrapC(x); z = wrapC(z);
  let best = max === undefined ? 60 : max;
  if (Math.abs(x) < 215 && Math.abs(z) < 215) for (const r of [-120, -60, 0, 60, 120]) {
    if (Math.abs(z) < 141) best = Math.min(best, Math.abs(x - r) - 7);
    if (Math.abs(x) < 141) best = Math.min(best, Math.abs(z - r) - 7);
  }
  const R2 = Math.ceil((best + 12) / SEGC);
  const a0 = Math.floor(x / SEGC), b0 = Math.floor(z / SEGC);
  for (let a = a0 - R2; a <= a0 + R2; a++) for (let b = b0 - R2; b <= b0 + R2; b++) {
    const l = SEG.get(a * 4096 + b); if (!l) continue;
    for (let k = 0; k < l.length; k += 2) {
      const rd = l[k], i = l[k + 1], p = rd.pts;
      const ax = p[i - 1][0], az = p[i - 1][1], dx = p[i][0] - ax, dz = p[i][1] - az, L2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1), d = Math.hypot(x - ax - dx * t, z - az - dz * t) - rd.half;
      if (d < best) best = d;
    }
  }
  return best;
}
function rectGap(x0, x1, z0, z1){
  // the road gap of a rectangle (approximate: its middle, less half its diagonal)
  return roadGap((x0 + x1) / 2, (z0 + z1) / 2, 80) - Math.hypot(x1 - x0, z1 - z0) / 2;
}
function buildRoads(){
  for (const d of ROADDEFS) {
    const pts = d.raw ? d.ctrl.map((p) => p.slice()) : d.loopSpline ? loopSpline(d.ctrl.slice(0, -1), 4) : spline(d.ctrl, 4);
    // the raw ones (ring, connectors) are densified to ~5 m for drawing
    let dense = pts;
    if (d.raw) { dense = [pts[0]]; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)); for (let k = 1; k <= n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); } }
    const rd = Object.assign({}, d, { pts: dense, junc: [] });
    rd.cum = cumul(dense); rd.len = rd.cum[rd.cum.length - 1];
    W.roads.push(rd);
  }
  // junctions: road ends on another road (T), and crossings (X)
  const J = [];      // { x, z, roads: [{ rd, s, end }] }
  const addJ = (x, z, rd, s, end) => {
    let j = J.find((q) => Math.hypot(q.x - x, q.z - z) < 3);
    if (!j) { j = { x, z, roads: [] }; J.push(j); }
    if (!j.roads.some((q) => q.rd === rd && Math.abs(q.s - s) < 3)) j.roads.push({ rd, s, end });
    return j;
  };
  for (const a of W.roads) {
    if (a.closed) continue;
    for (const end of [0, 1]) {
      if (end === 0 && a.from !== undefined) continue;          // starts on the town's grid
      const p = a.pts[end ? a.pts.length - 1 : 0];
      let hit = null;
      for (const b of W.roads) { if (b === a) continue; const q = project(b, p[0], p[1]); if (q.d < 7 && (!hit || q.d < hit.q.d)) hit = { b, q }; }
      if (hit) {
        // snap the end onto the other road
        const q = hit.q; p[0] = q.x; p[1] = q.z;
        a.cum = cumul(a.pts); a.len = a.cum[a.cum.length - 1];
        const j = addJ(q.x, q.z, hit.b, q.s, q.s < 0.5 || q.s > hit.b.len - 0.5);
        addJ(q.x, q.z, a, end ? a.len : 0, true);
        void j;
      } else if (a.from === undefined) a['dead' + end] = true;
    }
  }
  for (let ia = 0; ia < W.roads.length; ia++) for (let ib = ia + 1; ib < W.roads.length; ib++) {
    const a = W.roads[ia], b = W.roads[ib];
    for (let i = 1; i < a.pts.length; i++) for (let k = 1; k < b.pts.length; k++) {
      const x = segX(a.pts[i - 1], a.pts[i], b.pts[k - 1], b.pts[k]); if (!x) continue;
      const sa = project(a, x[0], x[1]).s, sb = project(b, x[0], x[1]).s;
      addJ(x[0], x[1], a, sa, sa < 1 || sa > a.len - 1); addJ(x[0], x[1], b, sb, sb < 1 || sb > b.len - 1);
    }
  }
  // a junction where every road ends (a bend between two roads): a round pad covers it
  for (const j of J) {
    j.through = j.roads.filter((q) => !q.end).map((q) => q.rd);
    j.half = Math.max(...j.roads.map((q) => q.rd.half));
    for (const q of j.roads) q.rd.junc.push({ j, s: q.s, end: q.end });
  }
  W.junctions = J;
  // the network: nodes every ~15 m and at every junction
  for (const rd of W.roads) {
    const ss = [0, rd.len];
    for (const q of rd.junc) ss.push(q.s);
    if (rd.from !== undefined) { /* the town's grid node at the start: keep it exact */ }
    ss.sort((a, b) => a - b);
    const keep = []; for (const s of ss) if (!keep.length || s - keep[keep.length - 1] > 2) keep.push(s);
    const all = [];
    for (let k = 0; k < keep.length; k++) {
      all.push(keep[k]);
      if (k + 1 < keep.length) { const gap = keep[k + 1] - keep[k], n = Math.max(1, Math.round(gap / 15)); for (let m = 1; m < n; m++) all.push(keep[k] + gap * m / n); }
    }
    all.sort((a, b) => a - b);
    const pts = all.map((s) => { const p = pointAt(rd, s); return [Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100]; });
    // junction points exactly (shared with the other road)
    for (const q of rd.junc) { const i = all.indexOf(q.s); if (i >= 0) pts[i] = [q.j.x, q.j.z]; }
    if (rd.closed) pts[pts.length - 1] = pts[0].slice();
    try { rd.nodes = HX.roads.addPath(pts, { half: rd.half, lane: rd.lane, speed: rd.speed, kind: rd.kind }); } catch (e) { console.error('HeistWorld: addPath ' + rd.name, e); }
  }
  segIndex();
}

// ---------------------------------------------------------------- what's where (contracts)
function onBridge(x, z){ x = wrapC(x); z = wrapC(z); for (const b of BRIDGES) if (x > b.x0 && x < b.x1 && Math.abs(z - b.z) < b.rail) return true; return false; }
function waterAt(x, z){
  x = wrapC(x); z = wrapC(z);
  if (x > RIVER.x0 && x < RIVER.x1) return !onBridge(x, z);
  if (x > SEA.x && x < SEA.x1 && z > -720) {
    if (onBridge(x, z)) return false;
    if (x < PIER.x1 && z > PIER.z0 && z < PIER.z1) return false;
    if (x > 975 && x < 1035 && z > -715 && z < -605) return false;      // the lighthouse's rock
    return true;
  }
  const dx = (x - LAKE.x) / LAKE.rx, dz = (z - LAKE.z) / LAKE.rz;
  return dx * dx + dz * dz < 0.66;
}
function waterLevel(x, z){
  x = wrapC(x); z = wrapC(z);
  if (x > RIVER.x0 - 1 && x < RIVER.x1 + 1) return RIVER.y;
  if (x > SEA.x - 2) return SEA.y;
  return LAKE.y;
}
function coverAt(x, z){ x = wrapC(x); z = wrapC(z); for (const c of COVER) if (x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1) return true; return false; }
function areaAt(x, z){ x = wrapC(x); z = wrapC(z); for (const a of AREAS) if (x >= a.x0 && x < a.x1 && z >= a.z0 && z < a.z1) return a; return null; }
function blockedAt(x, z){ x = wrapC(x); z = wrapC(z); for (const b of BLOCKS) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && !(b.cut && z > b.cut[0] && z < b.cut[1]) && !(b.cutX && x > b.cutX[0] && x < b.cutX[1])) return b; return null; }
// the world wraps at ±1100 (js/wrap.js): a question about a point just over an edge is about the point it stands for
function wrapC(v){ return v > 1100 ? v - 2200 : v < -1100 ? v + 2200 : v; }
function regionAt(x, z){
  x = wrapC(x); z = wrapC(z);
  if (x > SEA.x1) return 'the Far Shore';
  if (x < -1000 && Math.abs(z) < 60) return 'Westgate Pass';
  if (Math.abs(x - 150) < 60 && (z < -990 || z > 990)) return z < 0 ? 'North Road' : 'South Road';
  if (Math.abs(x) < CITY && Math.abs(z) < CITY) return 'Acornville';
  if (Math.max(Math.abs(x), Math.abs(z)) < 225) return 'Acorn Ring';
  if (x > RIVER.x0 && x < RIVER.x1) return 'Hazel River';
  if (x > 878) return 'Acorn Beach';
  if (x > 568 && x < 862 && z > 40 && z < 560) return 'Acorn Speedway';
  if (x > RIVER.x1) return z < -40 ? 'Port Pinecone' : 'Harbourside';
  if (z < -226 && x > -465) return 'Oakridge';
  if (x > -680 && x < 170 && z > 645 && z < 985) return 'Acorn Airport';
  if (x < -600 && z > 300) return 'Lake Whiskers';
  if (x < -230) return 'Hazel Hollow';
  if (z > 226) return 'Pinewood';
  return 'Riverside';
}

// ---------------------------------------------------------------- colliders
function colliders(){
  const B = (x0, x1, z0, z1, h) => HX.addBox(x0, x1, z0, z1, h === undefined ? 2.4 : h);
  for (const b of BLOCKS) {
    if (b.cut) { B(b.x0, b.x1, b.z0, b.cut[0]); B(b.x0, b.x1, b.cut[1], b.z1); }
    else if (b.cutX) { B(b.x0, b.cutX[0], b.z0, b.z1); B(b.cutX[1], b.x1, b.z0, b.z1); }
    else B(b.x0, b.x1, b.z0, b.z1);
  }
  // the quays: a railing on the town side (open at the bridges and the boat ramp), bollards and a kerb on the docks side
  const gapsW = [[-12.2, 12.2], [-268, -252], [612, 628]];
  const run = (x0, x1, z0, z1, gaps, h) => {
    let s = z0;
    for (const g of gaps.slice().sort((a, b) => a[0] - b[0])) { if (g[0] > s) B(x0, x1, s, g[0], h); s = Math.max(s, g[1]); }
    if (z1 > s) B(x0, x1, s, z1, h);
  };
  run(RIVER.x0 - 0.9, RIVER.x0 - 0.3, -1005, 1005, gapsW, 1.2);
  run(RIVER.x1 + 0.3, RIVER.x1 + 0.9, -1005, 1005, [[-12.2, 12.2], [-150, -128], [612, 628]], 0.9);
  // the bridges' railings
  for (const b of BRIDGES) { B(b.x0, b.x1, b.z - b.rail - 0.6, b.z - b.rail, 1.2); B(b.x0, b.x1, b.z + b.rail, b.z + b.rail + 0.6, 1.2); }
  // the pier's railings
  B(PIER.x0 + 12, PIER.x1, PIER.z0 - 0.4, PIER.z0, 1.1); B(PIER.x0 + 12, PIER.x1, PIER.z1, PIER.z1 + 0.4, 1.1); B(PIER.x1, PIER.x1 + 0.4, PIER.z0 - 0.4, PIER.z1 + 0.4, 1.1);
  // the tunnel's walls (the ridge's box stops at them) and the viaduct's piers are added with the look
}

// ---------------------------------------------------------------- parking
function parking(){
  const out = HX.parkSpots || (HX.parkSpots = []);
  const lot = (x0, x1, z0, z1, rows, h, area) => {
    // rows of stalls 2.7 m wide; rows: list of [z, facing] for x-running rows (h: heading of the parked car)
    for (const [z, hh] of rows) for (let x = x0 + 1.6; x <= x1 - 1.6; x += 2.8) out.push({ x: Math.round(x * 100) / 100, z, h: hh, kind: 'lot', area });
  };
  // Burrowdale Plaza: four double rows facing the shops (north)
  for (const z of [-262, -252.5, -245, -235.5]) { const facing = (z === -262 || z === -245) ? 0 : PI; for (let x = 30; x <= 192; x += 2.8) { if (x > 113 && x < 127) continue; out.push({ x: Math.round(x * 100) / 100, z, h: facing, kind: 'lot', area: 'Burrowdale Plaza' }); } }
  // the covered deck
  for (const z of [-292, -278, -262, -248]) for (let x = 206; x <= 246; x += 2.8) out.push({ x: Math.round(x * 100) / 100, z, h: z < -270 ? 0 : PI, kind: 'deck', area: 'Burrowdale Plaza' });
  lot(-262, -230, 0, 0, [[-50, HP]], 0, 'Rusty Acorn Diner');
  for (const z of [-56, -48]) for (let x = -264; x <= -232; x += 3) out.push({ x, z, h: 0, kind: 'lot', area: 'Rusty Acorn Diner' });
  for (const z of [-411, -402]) for (let x = -146; x <= -104; x += 2.8) out.push({ x: Math.round(x * 100) / 100, z, h: z < -405 ? 0 : PI, kind: 'lot', area: 'Oakridge Elementary' });
  for (const x of [883, 893, 903, 913]) for (let z = 66; z <= 154; z += 2.8) out.push({ x, z: Math.round(z * 100) / 100, h: x === 883 || x === 903 ? -HP : HP, kind: 'lot', area: 'Acorn Beach' });
  // the speedway's pit boxes, facing the straight (race cars)
  for (let x = PIT.x0 + 6; x <= PIT.x1 - 6; x += 12) out.push({ x, z: PIT.z, h: 0, kind: 'pit', area: 'Acorn Speedway' });
  // along the docks and the warehouses
  for (let z = -540; z <= -80; z += 7) out.push({ x: 566.5, z, h: 0, kind: 'kerb', area: 'Port Pinecone' });
  // kerbside on the suburb streets, the town connectors and River Drive (the right-hand kerb lane)
  for (const rd of W.roads) {
    if (!(rd.kind === 'street') || rd.half < 6) continue;
    const off = rd.half - 1.6, step = 7;
    for (let s = 20; s < rd.len - 20; s += step) {
      if (rd.junc.some((q) => Math.abs(q.s - s) < 18)) continue;
      if (R() < 0.45) continue;
      const p = pointAt(rd, s), side = R() < 0.5 ? 1 : -1;
      // right of travel (dx, dz) is (-dz, dx)
      const x = p.x - p.dz * off * side, z = p.z + p.dx * off * side;
      if (Math.abs(x) < 145 && Math.abs(z) < 145) continue;
      const h = side > 0 ? yawOf(p.dx, p.dz) : yawOf(-p.dx, -p.dz);
      out.push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, h: Math.round(h * 1000) / 1000, kind: 'kerb', area: regionAt(x, z) });
    }
  }
}

// ---------------------------------------------------------------- the map (land, water, fields; the core draws the roads on top)
function paintMap(HX, c){
  const F = (col, x0, x1, z0, z1) => { c.fillStyle = col; c.fillRect(x0, z0, x1 - x0, z1 - z0); };
  // mountains and hills
  F('#6f7a5a', -1100, 1100, -1100, -1005); F('#6f7a5a', -1100, -1005, -1100, 1100); F('#6f7a5a', -1100, 1100, 1005, 1100);
  F('#7aa852', SEA.x1, 1100, -720, 1100);
  for (const b of BLOCKS) if (/hills/.test(b.id)) F('#5d7a45', b.x0, b.x1, b.z0, b.z1);
  for (const b of BLOCKS) { if (b.cutX && /hills|edge/.test(b.id)) F('#7a9a5a', b.cutX[0] - 20, b.cutX[1] + 20, b.z0, b.z1); if (b.id === 'edgeW') F('#7a9a5a', b.x0, b.x1, b.cut[0] - 20, b.cut[1] + 20); }
  for (const b of BLOCKS) if (/pines/.test(b.id)) F('#3f6a38', b.x0, b.x1, b.z0, b.z1);
  F('#7a8a5a', -675, -600, -435, 255);
  for (const a of AREAS) {
    const col = { lot: '#7c7f84', plaza: '#a8a49a', school: '#9fbf7a', farm: '#8fa85a', golf: '#7ec06a', docks: '#9a968c', yard: '#a09a8a', track: '#6fa04e', airport: '#8fae66', sand: '#e8d8a0', quay: '#b0aa9e', park: '#62a04e', suburb: '#6f9a52' }[a.kind];
    if (col) F(col, a.x0, a.x1, a.z0, a.z1);
  }
  // fields: stripes of crops
  let fs = seeded(77);
  for (const f of W.fields || []) { c.fillStyle = f.css; c.fillRect(f.x0, f.z0, f.x1 - f.x0, f.z1 - f.z0); }
  void fs;
  // water
  c.fillStyle = '#3f7fa8'; c.fillRect(RIVER.x0, -1100, RIVER.x1 - RIVER.x0, 2200); c.fillRect(SEA.x, -720, SEA.x1 - SEA.x, 1820);
  c.beginPath(); c.ellipse(LAKE.x, LAKE.z, LAKE.rx * 0.81, LAKE.rz * 0.81, 0, 0, TAU); c.fill();
  c.fillStyle = '#c9b48a'; c.fillRect(975, -715, 60, 110);
  // the bridges and the pier (the road on them is the core's)
  c.fillStyle = '#c8823a'; for (const b of BRIDGES) c.fillRect(b.x0, b.z - b.rail - 0.6, b.x1 - b.x0, (b.rail + 0.6) * 2);
  c.fillStyle = '#b08a5a'; c.fillRect(PIER.x0, PIER.z0, PIER.x1 - PIER.x0, PIER.z1 - PIER.z0);
  // the airport: the runway, its taxiway and the apron
  { const A = AIRPORT; c.fillStyle = '#5a5e66'; c.fillRect(A.runway.x0, A.runway.z - A.runway.half, A.runway.x1 - A.runway.x0, A.runway.half * 2); c.fillRect(A.taxi.x - 8, A.taxi.z0, 16, A.taxi.z1 - A.taxi.z0); c.fillStyle = '#9a968c'; c.fillRect(A.apron.x0, A.apron.z0, A.apron.x1 - A.apron.x0, A.apron.z1 - A.apron.z0); c.fillStyle = '#f4f4f0'; for (let x = A.runway.x0 + 20; x < A.runway.x1 - 20; x += 40) c.fillRect(x, A.runway.z - 0.8, 20, 1.6); }
  // the railway
  c.fillStyle = '#8a8478'; c.fillRect(VIADUCT.x - 3.5, VIADUCT.z0, 7, VIADUCT.z1 - VIADUCT.z0);
  // names
  c.save(); c.fillStyle = 'rgba(255,255,255,0.55)'; c.font = 'bold 26px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (const [t, x, z] of [['OAKRIDGE', -150, -620], ['HAZEL HOLLOW', -420, 200], ['PORT PINECONE', 700, -420], ['ACORN BEACH', 905, 380], ['LAKE WHISKERS', -818, 420], ['PINEWOOD', -300, 800], ['HAZEL RIVER', 450, -820]]) c.fillText(t, x, z);
  c.restore();
}

// ================================================================ hooks
window.HeistWorld = {
  init(hx){
    HX = hx; THREE = hx.THREE;
    try {
      layout();
      buildRoads();
      colliders();
      HX.parkSpots = HX.parkSpots || [];
      parking();
      HX.waterAt = waterAt; HX.coverAt = coverAt;
      HX.world = { roads: W.roads, junctions: W.junctions, bridges: BRIDGES, river: RIVER, sea: SEA, lake: LAKE, blocks: BLOCKS, areas: AREAS, cover: COVER,
        waterLevel, regionAt, roadGap, blockedAt, onBridge, stats: W.stats,
        track: Object.assign({}, TRACK, { road: W.roads.find((r) => r.kind === 'track') }), pit: PIT, airport: AIRPORT, extraPlaces: [['Acorn Speedway', 720, 60], ['Acorn Airport', -250, 840]] };
      const km = W.roads.reduce((s, r) => s + r.len - (r.from || 0), 0) / 1000;
      W.stats.roadKm = Math.round(km * 10) / 10;
      console.log('HeistWorld: ' + W.roads.length + ' roads, ' + W.stats.roadKm + ' km, ' + W.junctions.length + ' junctions, network ' + HX.roads.nodes.length + ' nodes / ' + HX.roads.edges.length + ' edges, ' + HX.parkSpots.length + ' parking spots');
    } catch (e) { console.error('HeistWorld.init', e); }
  },
  map(hx, c){ try { paintMap(hx, c); } catch (e) { console.error('HeistWorld.map', e); } },
  ready(hx){ try { if (window.HeistWorldLook) window.HeistWorldLook.build(hx, W, api()); } catch (e) { console.error('HeistWorld.ready', e); } },
  frame(hx, dt){ try { if (window.HeistWorldLook && W.built) window.HeistWorldLook.frame(hx, dt, W); } catch (e) { if (!W.ferr) { W.ferr = 1; console.error('HeistWorld.frame', e); } } },
  get stats(){ return W.stats; },
  api: () => api()                 // the layout helpers (areaAt, roadGap, waterAt, fbm…) for js/nature.js and friends
};
function api(){
  return { TRACK, PIT, AIRPORT, W, R: () => R(), rr, rpick, seeded, vnoise, fbm, sstep, lerp, clamp, yawOf, spline, project, pointAt, roadGap, rectGap, areaAt, blockedAt, waterAt, coverAt, onBridge, regionAt,
    CITY, RIVER, SEA, LAKE, BRIDGES, PIER, BLOCKS, AREAS, COVER, VIADUCT };
}
})();
