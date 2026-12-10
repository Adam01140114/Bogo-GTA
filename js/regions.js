/* Squirrel Heist: the regions of the big world (js/regions.js) - window.HeistWorldRegions = { build, frame }
 *
 * Called by js/worldlook.js inside its kit session, so everything merges into the same 150 m cells and one material:
 * Oakridge's streets of houses, Oakridge Elementary, Burrowdale Plaza and its parking deck, the Gulp & Go, the Rusty
 * Acorn diner, Hazel Hollow's fields, barns, silos and sheep, Lake Whiskers' jetty and cabins, Pinewood and the Old
 * Acorn Mill, the Whisker Woods golf course, the riverside park, Port Pinecone (cranes, container stacks, a cargo ship,
 * the fish market), the Harbourside yards, Acorn Beach with its pier, umbrellas and the lighthouse.
 * Each region is its own try/catch: one that fails is skipped, the rest still build.
 */
(function () {
'use strict';
let HX, K, A, W, R, rr, rpick, THREE;
// (every page builds the same world: the quality never changes the random draws or the colliders; on 'low', K.deco
//  skips drawing every other collider-less decoration: shrubs, sheep, beach umbrellas and palms)
const PI = Math.PI, HP = PI / 2, TAU = PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const S = { taken: [], beam: null, lh: null, stats: {} };
const PASTELS = [0xf2d6a2, 0xbfd9e8, 0xf0c4b4, 0xd4e4b4, 0xe8d4e8, 0xf4ecd4, 0xc8dcc8, 0xf4c890, 0xd8d0f0, 0xffe0b0];
const ROOFS = [0x6a4a3a, 0x4a5462, 0x7a3a2e, 0x5a6a4a, 0x8a6a4a, 0x3e4450];
const DOORS = [0x8a3a2a, 0x2a4a6a, 0x3a6a3a, 0xe8c25a, 0x6a3a6a, 0xf4f0e6];
function region(name, fn){ const t0 = performance.now(); try { fn(); } catch (e) { console.error('HeistWorldRegions: ' + name, e); } S.stats[name] = Math.round(performance.now() - t0); }
// a footprint, so things don't stand in each other (axis-aligned box round a rotated rect)
function free(x, z, hw, hd, rot, pad){
  const c = Math.abs(Math.cos(rot || 0)), s = Math.abs(Math.sin(rot || 0)), ex = hw * c + hd * s + (pad || 0), ez = hw * s + hd * c + (pad || 0);
  for (const t of S.taken) if (x - ex < t[1] && x + ex > t[0] && z - ez < t[3] && z + ez > t[2]) return false;
  return A.rectGap(x - ex, x + ex, z - ez, z + ez) > 0.8 && !A.blockedAt(x, z) && !A.waterAt(x, z);
}
function take(x, z, hw, hd, rot){ const c = Math.abs(Math.cos(rot || 0)), s = Math.abs(Math.sin(rot || 0)); S.taken.push([x - (hw * c + hd * s), x + (hw * c + hd * s), z - (hw * s + hd * c), z + (hw * s + hd * c)]); }
// a sign board on two posts facing yaw (local -z is the front: we face the board to +z of its frame)
function signBoard(x, z, yaw, key, w, h, y){
  if (!K.CS[key]) return;
  y = y || 1.2; w = w || 5; h = h || 1.05;
  K.pushF(x, 0, z, yaw);
  for (const sx of [-1, 1]) K.bb(sx * (w / 2 - 0.3) - 0.08, sx * (w / 2 - 0.3) + 0.08, 0, y + h + 0.1, -0.08, 0.08, 0x5a4a3a);
  K.bb(-w / 2 - 0.08, w / 2 + 0.08, y - 0.08, y + h + 0.08, -0.1, 0.06, 0x3a3028);
  K.qd(0, y + h / 2, 0.075, w, h, 0, 0xffffff, { uv: K.CS[key], glow: 0xfff0d0, gi: 0.35, th: 0.4 });
  K.qd(0, y + h / 2, -0.115, w, h, 2, 0xffffff, { uv: K.CS[key], glow: 0xfff0d0, gi: 0.35, th: 0.4 });
  K.popF();
  K.col(x - 0.4, x + 0.4, z - 0.4, z + 0.4, 2);
}

// ================================================================ Oakridge: houses along the suburb streets
function suburbs(){
  let n = 0;
  const step = HX.quality === 'low' ? 30 : 22;
  for (const rd of W.roads) {
    if (rd.kind !== 'street') continue;
    const mid = A.pointAt(rd, rd.len / 2);
    if (A.regionAt(mid.x, mid.z) !== 'Oakridge') continue;
    for (let s = 16; s < rd.len - 12; s += step) {
      if (rd.junc.some((q) => Math.abs(q.s - s) < q.j.half + 10)) continue;
      const p = A.pointAt(rd, s);
      for (const side of [1, -1]) {
        const w = rr(8.5, 11.5), d = rr(8, 10), back = rd.half + (rd.walks ? 2.6 : 0.8) + rr(5.5, 8) + d / 2;
        const nx = -p.dz * side, nz = p.dx * side;           // from the road to the house
        const x = p.x + nx * back, z = p.z + nz * back;
        const area = A.areaAt(x, z);
        if (!area || area.kind !== 'suburb') continue;
        const rot = Math.atan2(-nx, -nz);                    // local +z (the front) faces the road: (sin r, cos r) = -n
        if (!free(x, z, w / 2 + 1, d / 2 + 1, rot, 0.5)) continue;
        take(x, z, w / 2 + 1, d / 2 + 1, rot);
        K.house({ x, z, rot, w, d, floors: R() < 0.38 ? 2 : 1, wall: rpick(PASTELS), roof: rpick(ROOFS), door: rpick(DOORS), shutter: rpick([0x3a5a7a, 0x6a3a2a, 0x3a6a4a, 0x2a2a2a, 0xffffff]), trim: 0xfaf6ee });
        // the drive (to one side of the front) and the yard: a tree, shrubs, a mailbox by the kerb
        const fx = -nx, fz = -nz, rx = -fz, rz = fx, dside = R() < 0.5 ? 1 : -1;
        const d0 = d / 2, d1 = back - rd.half - 0.3;
        const dx0 = x + rx * dside * (w / 2 - 1.6), dz0 = z + rz * dside * (w / 2 - 1.6);
        K.quad4([dx0 + fx * d0 - rx * 1.4, 0.022, dz0 + fz * d0 - rz * 1.4], [dx0 + fx * d0 + rx * 1.4, 0.022, dz0 + fz * d0 + rz * 1.4],
          [dx0 + fx * d1 + rx * 1.4, 0.022, dz0 + fz * d1 + rz * 1.4], [dx0 + fx * d1 - rx * 1.4, 0.022, dz0 + fz * d1 - rz * 1.4], 0xb8b2a6, { ns: 1, uv: K.TX.concrete }, [0, 1, 0]);
        const tx = x + fx * (d0 + 3.2) - rx * dside * rr(1.5, 3), tz = z + fz * (d0 + 3.2) - rz * dside * rr(1.5, 3);
        if (R() < 0.75) K.tree(tx, tz, rr(0.8, 1.15), R() < 0.2 ? 'lolli' : 'round');
        for (let k = 0; k < 3; k++) { const sx = x + fx * (d0 + 0.8) + rx * rr(-w / 2, w / 2), sz = z + fz * (d0 + 0.8) + rz * rr(-w / 2, w / 2), ss = rr(0.7, 1.1); K.deco(() => K.shrub(sx, sz, ss)); }
        K.prop('mailbox', x + fx * (d1 - 0.6) - rx * dside * 2.2, z + fz * (d1 - 0.6) - rz * dside * 2.2, rot);
        n++;
      }
    }
  }
  S.stats.houses = n;
}
function school(){
  const x = -72, z = -384, rot = PI;                        // faces Maple Crescent (north)
  K.bldg({ x, z, rot, w: 48, d: 16, floors: 2, wall: 0xc4664a, tex: K.TX.brick, ts: 2.4, trim: 0xf2ead8, roof: 'flat', ground: 'plain', base: 0x8a8378 });
  take(x, z, 25, 9, rot);
  K.pushF(x, 0, z, rot); K.qd(0, 7.6, 8.12, 9.5, 1.95, 0, 0xffffff, { uv: K.CS.school, glow: 0xfff0d0, gi: 0.4, th: 0.4 }); K.popF();
  K.flag(x + 18, z - 14, 9, 0, 0);
  // the playing field and the bus
  K.tiles(4, -100, -46, -424, -398, 0.02, K.TX.grass, 0x7ec060, 9, { ns: 1 });
  for (const zz of [-423, -399]) K.bb(-100, -46, 0.02, 0.04, zz - 0.06, zz + 0.06, 0xffffff);
  K.bb(-73.1, -72.9, 0.02, 0.04, -423, -399, 0xffffff);
  for (const gx of [-99, -47]) { K.bb(gx - 0.05, gx + 0.05, 0, 2.2, -413.5, -413.4, 0xffffff); K.bb(gx - 0.05, gx + 0.05, 0, 2.2, -408.6, -408.5, 0xffffff); K.bb(gx - 0.05, gx + 0.05, 2.15, 2.25, -413.5, -408.5, 0xffffff); }
  K.truck(-120, -390, HP, 'school', 0xf2c21a);
  signBoard(-40, -342, PI, 'school', 5.6, 1.15);
}
function plaza(){
  // a row of shops along the back of the car park, facing south
  const shops = ['dept', 'grocer', 'cafe', 'toys', 'books', 'pharmacy', 'juice', 'bakery'];
  let i = 0;
  for (let x = 52; x <= 190; x += 21.5) {
    K.bldg({ x, z: -300, rot: 0, w: 20, d: 18, floors: 1, gh: 5.2, ground: 'shop', shop: shops[i++ % shops.length], wall: rpick(PASTELS), roof: 'flat' });
    take(x, -300, 10, 9, 0);
  }
  // the covered deck: a roof on pillars over the parking (helicopter cover)
  K.bb(200, 252, 3.6, 4.1, -300, -232, 0xa8a49a, { uv: K.TX.concrete });
  K.bb(200, 252, 4.1, 4.9, -300, -299.6, 0x8a867c); K.bb(200, 252, 4.1, 4.9, -232.4, -232, 0x8a867c);
  for (let x = 202; x <= 250; x += 8) for (const z of [-299, -284, -270, -255, -240, -233]) { K.bb(x - 0.3, x + 0.3, 0, 3.6, z - 0.3, z + 0.3, 0xb4b0a6); K.col(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 3.6); }
  for (let x = 204; x < 250; x += 9) K.bb(x - 0.8, x + 0.8, 3.5, 3.6, -268, -264, 0xfff4d8, { glow: 0xffe0a0, gi: 1.4, th: 0.02 });
  // stall lines for the lots
  for (const sp of HX.parkSpots || []) {
    if (sp.kind !== 'lot' && sp.kind !== 'deck') continue;
    const c = Math.cos(sp.h), s = Math.sin(sp.h);
    // the line along each side of the stall (local x = ±1.4, length along the car)
    for (const sx of [-1.4]) { const lx = sp.x + c * sx, lz = sp.z - s * sx; K.qdr(lx, 0.03, lz, 0.12, 5.2, sp.h, -HP, 0xf4f4ec, { ns: 1 }); }
  }
  // the pylon at the entrance
  K.bb(127, 128.4, 0, 8.6, -212, -210.6, 0x2a3a5a);
  K.pushF(127.7, 0, -211.3, PI); K.qd(0, 7.2, 0.72, 6, 1.24, 0, 0xffffff, { uv: K.CS.plaza, glow: 0xfff0d0, gi: 0.5, th: 0.4 }); K.popF();
  K.pushF(127.7, 0, -211.3, 0); K.qd(0, 7.2, 0.72, 6, 1.24, 0, 0xffffff, { uv: K.CS.plaza, glow: 0xfff0d0, gi: 0.5, th: 0.4 }); K.popF();
  K.col(127, 128.4, -212, -210.6, 8);
  for (let x = 30; x < 196; x += 24) K.lamp(x, -248.5, 0, 0);
}

// ================================================================ along Route 9: the Gulp & Go and the Rusty Acorn
function gas(){
  // the canopy (the helicopter can't see under it), pumps, the shop, the price sign
  const y = 5.2;
  K.bb(-318, -284, y, y + 0.7, -50, -30, 0xf4f0e6);
  K.bb(-318.1, -283.9, y + 0.15, y + 0.55, -50.1, -29.9, 0xd8402a, { glow: 0xff6040, gi: 0.5, th: 0.1 });
  for (let x = -314; x <= -288; x += 5) K.bb(x - 0.8, x + 0.8, y - 0.06, y, -41, -39, 0xffffff, { glow: 0xfff4d8, gi: 1.6, th: 0.02 });
  for (const x of [-312, -290]) for (const z of [-44, -36]) { K.bb(x - 0.35, x + 0.35, 0, y, z - 0.35, z + 0.35, 0xe8e4dc); K.col(x - 0.35, x + 0.35, z - 0.35, z + 0.35, y); }
  for (const x of [-306, -296]) {
    K.bb(x - 3.5, x + 3.5, 0, 0.18, -41.2, -38.8, 0xc8c2b6);
    for (const xx of [x - 1.8, x + 1.8]) { K.bb(xx - 0.5, xx + 0.5, 0.18, 1.9, -40.4, -39.6, 0xd8402a); K.bb(xx - 0.42, xx + 0.42, 1.0, 1.6, -40.45, -39.55, 0xf4f0e6, { glow: 0xffffff, gi: 0.4, th: 0.1 }); K.col(xx - 0.5, xx + 0.5, -40.4, -39.6, 1.9); }
  }
  K.bldg({ x: -298, z: -58, rot: 0, w: 22, d: 9, floors: 1, gh: 4.2, ground: 'shop', shop: 'minimart', wall: 0xf4f0e6, roof: 'flat' });
  take(-298, -58, 11, 4.5, 0);
  K.pushF(-298, 0, -58, 0); K.qd(0, 4.9, 4.62, 8, 1.6, 0, 0xffffff, { uv: K.CS.gulp, glow: 0xffd0c0, gi: 0.7, th: 0.4 }); K.popF();
  // the tall sign by the road
  K.bb(-272.4, -271.6, 0, 9, -17.4, -16.6, 0x8a8a8a);
  K.pushF(-272, 0, -17, -HP); K.qd(0, 8, 0.45, 5.4, 1.15, 0, 0xffffff, { uv: K.CS.gulp, glow: 0xffd0c0, gi: 0.7, th: 0.4 }); K.qd(0, 8, -0.45, 5.4, 1.15, 2, 0xffffff, { uv: K.CS.gulp, glow: 0xffd0c0, gi: 0.7, th: 0.4 }); K.popF();
  K.bb(-274.8, -269.2, 7.3, 8.7, -17.45, -16.55, 0x2a2a2a);
  K.col(-272.4, -271.6, -17.4, -16.6, 3);
  K.prop('bin', -284, -27, 0); K.prop('newsBox', -286, -62, 0);
}
function diner(){
  const x = -246, z = -28, w = 20, d = 8;
  K.pushF(x, 0, z, 0);
  K.bb(-w / 2, w / 2, 0, 0.6, -d / 2, d / 2, 0x6a6e74);
  K.bb(-w / 2, w / 2, 0.6, 3.6, -d / 2, d / 2, 0xd8dde2, { uv: K.TX.corr });
  K.bb(-w / 2 - 0.02, w / 2 + 0.02, 1.0, 1.3, -d / 2 - 0.02, d / 2 + 0.02, 0xc8402e);
  K.bb(-w / 2 + 0.6, w / 2 - 0.6, 1.5, 2.9, d / 2, d / 2 + 0.02, 0xfff0c8, { glow: 0xffe0a0, gi: 0.9, th: 0.35 });
  // the rounded ends and the barrel roof
  for (const sx of [-1, 1]) K.cyr(sx * w / 2, 2.1, 0, d / 2, 3.0, 0xd8dde2, null, 16, 0, 0, 0);
  K.cyr(0, 3.6, 0, d / 2, w, 0xc8ccd2, null, 12, 0, 0, HP);
  K.bb(-1.2, 1.2, 0.6, 2.8, d / 2, d / 2 + 0.06, 0x8a3a22);
  K.qd(0, 5.9, 0.1, 7.6, 1.6, 0, 0xffffff, { uv: K.CS.rusty, glow: 0xffd8a0, gi: 0.9, th: 0.4 });
  K.bb(-0.15, 0.15, 3.6, 5.1, -0.15, 0.15, 0x3a3a3a);
  K.popF();
  K.col(x - w / 2 - d / 2, x + w / 2 + d / 2, z - d / 2, z + d / 2, 4);
  take(x, z, w / 2 + d / 2, d / 2, 0);
  for (const bx of [-262, -230]) K.lamp(bx, -18, PI, 1);
}

// ================================================================ Hazel Hollow: fields, farmsteads, pastures
const CROPS = [
  { c: 0xe2c25a, c2: 0xd2ae48, css: '#c9b45a', name: 'wheat' }, { c: 0x7aaa48, c2: 0x6a983c, css: '#7a9c48', name: 'greens' },
  { c: 0x9a7a52, c2: 0x8a6a46, css: '#8f7552', name: 'plowed' }, { c: 0x5f9a3e, c2: 0xc8d870, css: '#86a850', name: 'corn' },
  { c: 0xb89adb, c2: 0xa488c8, css: '#a88ec4', name: 'lavender' }, { c: 0xe8d86a, c2: 0x7aa048, css: '#b8c25a', name: 'sunflowers' }];
function farms(){
  W.fields = W.fields || [];
  for (const id of ['farmN', 'farmS']) {
    const a = A.AREAS.find((q) => q.id === id); if (!a) continue;
    for (let x = a.x0 + 6; x < a.x1 - 40; x += 64) for (let z = a.z0 + 6; z < a.z1 - 30; z += 48) {
      const x1 = Math.min(x + 56, a.x1 - 6), z1 = Math.min(z + 40, a.z1 - 6);
      if (A.rectGap(x, x1, z, z1) < 3 || A.blockedAt((x + x1) / 2, (z + z1) / 2)) continue;
      let clash = false; for (const t of S.taken) if (x < t[1] && x1 > t[0] && z < t[3] && z1 > t[2]) clash = true;
      if (clash) continue;
      const cr = rpick(CROPS), alongX = R() < 0.5;
      // stripes of the crop
      const n = Math.round((alongX ? z1 - z : x1 - x) / 2.4);
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n, col = i & 1 ? cr.c : cr.c2;
        if (alongX) K.tiles(4, x, x1, z + (z1 - z) * t0, z + (z1 - z) * t1, 0.018, K.TX.dirt, col, 28, { ns: 1 });
        else K.tiles(4, x + (x1 - x) * t0, x + (x1 - x) * t1, z, z1, 0.018, K.TX.dirt, col, 28, { ns: 1 });
      }
      if (cr.name === 'wheat' && R() < 0.7) for (let k = 0; k < 6; k++) { const hx = rr(x + 3, x1 - 3), hz = rr(z + 3, z1 - 3); K.cyr(hx, 0.75, hz, 0.75, 1.3, 0xe8c870, null, 10, rr(0, PI), 0, HP); }
      W.fields.push({ x0: x, x1, z0: z, z1, css: cr.css });
    }
  }
  // farmsteads: a red barn, a silo, the farmhouse, a tractor-ish truck
  const steads = [[-380, -120], [-520, -360], [-300, 300], [-470, 380], [-560, 60]];
  for (const [x, z] of steads) {
    if (A.rectGap(x - 20, x + 20, z - 16, z + 16) < 1) continue;
    barn(x, z, R() < 0.5 ? 0 : HP);
    take(x, z, 20, 16, 0);
  }
  for (const id of ['pastureS', 'pastureN']) {
    const b = A.BLOCKS.find((q) => q.id === id); if (!b) continue;
    // a white rail fence round it (the block itself is the collider) and sheep
    const posts = (x0, z0, x1, z1) => { const L2 = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L2 / 3); for (let i = 0; i <= n; i++) { const t = i / n; K.bb(x0 + (x1 - x0) * t - 0.08, x0 + (x1 - x0) * t + 0.08, 0, 1.25, z0 + (z1 - z0) * t - 0.08, z0 + (z1 - z0) * t + 0.08, 0xf2efe4); } };
    for (const [x0, z0, x1, z1] of [[b.x0, b.z0, b.x1, b.z0], [b.x0, b.z1, b.x1, b.z1], [b.x0, b.z0, b.x0, b.z1], [b.x1, b.z0, b.x1, b.z1]]) {
      posts(x0, z0, x1, z1);
      for (const y of [0.55, 1.05]) K.bb(Math.min(x0, x1) - 0.04, Math.max(x0, x1) + 0.04, y, y + 0.1, Math.min(z0, z1) - 0.04, Math.max(z0, z1) + 0.04, 0xf2efe4);
    }
    K.tiles(4, b.x0, b.x1, b.z0, b.z1, 0.012, K.TX.grass, 0x86b458, 12, { ns: 1 });
    for (let k = 0; k < 16; k++) { const x = rr(b.x0 + 6, b.x1 - 6), z = rr(b.z0 + 6, b.z1 - 6), yaw = rr(0, TAU); K.deco(() => sheep(x, z, yaw)); }
  }
  signBoard(-236, 12, 0, 'farm', 5.4, 1.1);
}
function barn(x, z, rot){
  K.pushF(x, 0, z, rot);
  const RED = 0xb8402e;
  K.tiles(0, -7, 7, 0, 6, 9, K.TX.wood, RED, 2.5); K.tiles(2, -7, 7, 0, 6, -9, K.TX.wood, RED, 2.5);
  K.tiles(1, -9, 9, 0, 6, 7, K.TX.wood, RED, 2.5); K.tiles(3, -9, 9, 0, 6, -7, K.TX.wood, RED, 2.5);
  // the gambrel roof: two slopes each side
  K.quad4([-7.4, 6, -9.2], [-7.4, 6, 9.2], [-4, 9.2, 9.2], [-4, 9.2, -9.2], 0x4a4a52, { uv: K.TX.shingle }, [-1, 1, 0]);
  K.quad4([-4, 9.2, -9.2], [-4, 9.2, 9.2], [0, 10.6, 9.2], [0, 10.6, -9.2], 0x55555e, { uv: K.TX.shingle }, [-0.3, 1, 0]);
  K.quad4([7.4, 6, -9.2], [4, 9.2, -9.2], [4, 9.2, 9.2], [7.4, 6, 9.2], 0x4a4a52, { uv: K.TX.shingle }, [1, 1, 0]);
  K.quad4([4, 9.2, -9.2], [0, 10.6, -9.2], [0, 10.6, 9.2], [4, 9.2, 9.2], 0x55555e, { uv: K.TX.shingle }, [0.3, 1, 0]);
  for (const zz of [9, -9]) {
    const f = zz > 0 ? [0, 0, 1] : [0, 0, -1];
    K.quad4([-7, 6, zz], [7, 6, zz], [4, 9.2, zz], [-4, 9.2, zz], RED, { uv: K.TX.wood }, f);
    K.tri3([-4, 9.2, zz], [4, 9.2, zz], [0, 10.6, zz], RED, { uv: K.TX.wood }, f);
  }
  // big doors with a white X, the loft door
  K.bb(-2.6, 2.6, 0, 4.4, 9, 9.06, 0x8a2e22);
  K.bb(-2.6, 2.6, 4.3, 4.5, 9.03, 9.1, 0xf4f0e6); K.bb(-2.7, -2.5, 0, 4.5, 9.03, 9.1, 0xf4f0e6); K.bb(2.5, 2.7, 0, 4.5, 9.03, 9.1, 0xf4f0e6);
  K.box(0, 2.2, 9.08, 0.16, 5.9, 0.04, 0xf4f0e6, null, 0, 0, 0.86); K.box(0, 2.2, 9.08, 0.16, 5.9, 0.04, 0xf4f0e6, null, 0, 0, -0.86);
  K.bb(-1.1, 1.1, 6.6, 8.2, 9, 9.06, 0x8a2e22);
  // the silo
  K.cy(10.5, 0, -4, 2.6, 13, 0xc8ccd2, { uv: K.TX.corr }, 16);
  K.shp(K.T.hemi, 10.5, 13, -4, 2.7, 2.2, 2.7, 0x8a9aa8);
  K.popF();
  K.col(x - (rot ? 9 : 7), x + (rot ? 9 : 7), z - (rot ? 7 : 9), z + (rot ? 7 : 9), 6);
  const sx = x + Math.cos(rot) * 10.5 - Math.sin(rot) * -4 * 0, sz = z;
  void sx; void sz;
  for (let k = 0; k < 5; k++) K.cyr(x + rr(-14, 14), 0.75, z + rr(11, 16) * (R() < 0.5 ? 1 : -1), 0.75, 1.3, 0xe8c870, null, 10, rr(0, PI), 0, HP);
}
function sheep(x, z, yaw){
  K.pushF(x, 0, z, yaw);
  K.shp(K.T.blob, 0, 0.72, 0, 0.62, 0.48, 0.85, 0xf6f2ea, { wa: 0.01 });
  K.shp(K.T.ball, 0, 0.82, -0.78, 0.24, 0.26, 0.3, 0x3a3436);
  for (const sx of [-0.28, 0.28]) for (const sz of [-0.4, 0.4]) K.bb(sx - 0.06, sx + 0.06, 0, 0.42, sz - 0.06, sz + 0.06, 0x3a3436);
  K.popF();
}

// ================================================================ Lake Whiskers, Pinewood, the mill, the golf course, the park
function lake(){
  const LK = A.LAKE;
  // a jetty out from the east shore and boats
  const jx = LK.x + LK.rx * 0.78, jz = LK.z + 10;
  K.bb(jx - 26, jx + 2, -0.2, 0.1, jz - 1.4, jz + 1.4, 0xa8845a, { uv: K.TX.planks });
  for (let x = jx - 26; x <= jx; x += 4) for (const sz of [-1.3, 1.3]) K.cy(x, -2, jz + sz, 0.14, 2.6, 0x6a4e34, null, 6);
  for (let k = 0; k < 4; k++) {
    const bx = LK.x + rr(-40, 40), bz = LK.z + rr(-25, 25), yaw = rr(0, TAU);
    K.pushF(bx, LK.y + 0.05, bz, yaw);
    K.bb(-0.75, 0.75, 0, 0.5, -2, 1.6, rpick([0xf4f0e6, 0xd8402a, 0x2a6ab0, 0xe8c25a]));
    K.shp(K.T.prism, 0, 0, -2.6, 1.5, 0.5, 1.2, 0xf4f0e6, null, 0, 0, 0);
    K.bb(-0.6, 0.6, 0.35, 0.45, -0.3, 0.1, 0xa8845a);
    K.popF();
  }
  // cabins and pines round the shore
  for (let k = 0; k < 7; k++) {
    const a = rr(0, TAU), r = rr(1.12, 1.35), x = LK.x + Math.cos(a) * LK.rx * r, z = LK.z + Math.sin(a) * LK.rz * r;
    const rot = Math.atan2(LK.x - x, LK.z - z);
    if (!free(x, z, 5, 4.5, rot, 1)) continue;
    take(x, z, 5, 4.5, rot);
    K.house({ x, z, rot, w: 8, d: 7, floors: 1, wall: rpick([0x8a5a3a, 0x9a6a44, 0x7a4e32]), roof: rpick([0x3a4a3a, 0x5a3a2a]), door: 0xe8c25a, shutter: 0x2a4a3a, trim: 0xe8dcc0 });
  }
  for (let k = 0; k < 120; k++) {
    const a = rr(0, TAU), r = rr(1.05, 1.9), x = LK.x + Math.cos(a) * LK.rx * r, z = LK.z + Math.sin(a) * LK.rz * r;
    if (A.roadGap(x, z, 10) < 3 || A.waterAt(x, z)) continue;
    let clash = false; for (const t of S.taken) if (x > t[0] - 2 && x < t[1] + 2 && z > t[2] - 2 && z < t[3] + 2) clash = true;
    if (!clash) K.tree(x, z, rr(1.1, 1.9), 'pine');
  }
  signBoard(-760, 548, 0.2, 'lake', 5.2, 1.1);
}
function pinewood(){
  // pines both sides of Old Mill Road and Mill Lane south of the town
  let n = 0;
  for (const rd of W.roads) {
    if (!/Old Mill|Mill Lane|Dairy Lane/.test(rd.name)) continue;
    for (let s = 10; s < rd.len - 10; s += 9) {
      const p = A.pointAt(rd, s);
      if (p.z < 226 && rd.name !== 'Dairy Lane') continue;
      for (const side of [1, -1]) {
        if (R() < 0.45) continue;
        const off = side * (rd.half + rr(4, 26)), x = p.x - p.dz * off, z = p.z + p.dx * off;
        if (A.roadGap(x, z, 6) < 2.5 || A.waterAt(x, z) || A.blockedAt(x, z)) continue;
        const ar = A.areaAt(x, z); if (ar && (ar.kind === 'golf' || ar.kind === 'farm')) continue;
        let clash = false; for (const t of S.taken) if (x > t[0] - 2 && x < t[1] + 2 && z > t[2] - 2 && z < t[3] + 2) clash = true;
        if (clash) continue;
        K.tree(x, z, rr(1.1, 2.0), R() < 0.8 ? 'pine' : 'round'); n++;
      }
    }
  }
  // the Old Acorn Mill by Mill Lane, with its wheel
  const mx = 205, mz = 520, rot = -0.6;
  if (free(mx, mz, 9, 7, rot, 1)) {
    take(mx, mz, 9, 7, rot);
    K.bldg({ x: mx, z: mz, rot, w: 14, d: 10, floors: 2, wall: 0xc8b49a, tex: K.TX.stone, ts: 2.2, roof: 'gable', roofCol: 0x6a4a3a, ground: 'plain' });
    K.pushF(mx, 0, mz, rot);
    K.qd(0, 7.4, 5.12, 6.5, 1.35, 0, 0xffffff, { uv: K.CS.mill });
    K.cyr(-7.8, 3.6, 0, 3.6, 1.2, 0x6a4e34, null, 16, 0, 0, HP);
    for (let i = 0; i < 8; i++) K.box(-8.5, 3.6, 0, 0.3, 7.4, 0.3, 0x8a6a4a, null, 0, i * PI / 8, 0);
    K.popF();
  }
  S.stats.pines = n;
}
function golf(){
  const a = A.AREAS.find((q) => q.id === 'golf'); if (!a) return;
  // fairways (striped), greens with flags, bunkers, a clubhouse
  const holes = [[90, 270, 200, 300], [220, 280, 310, 360], [100, 330, 240, 420], [260, 380, 320, 470], [130, 440, 210, 470]];
  for (const [x0, z0, x1, z1] of holes) {
    if (A.rectGap(x0, x1, z0, z1) < 2) continue;
    const n = 6; for (let i = 0; i < n; i++) K.tiles(4, x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n, z0, z1, 0.016, K.TX.grass, i & 1 ? 0x8ed070 : 0x9edc7c, 20, { ns: 1 });
    const gx = x1 - 8, gz = (z0 + z1) / 2;
    for (let k = 0; k < 16; k++) { const a0 = k / 16 * TAU, a1 = (k + 1) / 16 * TAU; K.tri3([gx, 0.024, gz], [gx + Math.cos(a1) * 7, 0.024, gz + Math.sin(a1) * 7], [gx + Math.cos(a0) * 7, 0.024, gz + Math.sin(a0) * 7], 0xa8e88a, { ns: 1 }, [0, 1, 0]); }
    K.cy(gx, 0, gz, 0.03, 2.4, 0xf4f4f0, null, 4); K.qdr(gx + 0.35, 2.15, gz, 0.7, 0.45, 0, 0, 0xd8402a, { wa: 0.04 });
    const bx = x0 + (x1 - x0) * 0.6, bz = z0 + 4;
    for (let k = 0; k < 12; k++) { const a0 = k / 12 * TAU, a1 = (k + 1) / 12 * TAU; K.tri3([bx, 0.026, bz], [bx + Math.cos(a1) * 6, 0.026, bz + Math.sin(a1) * 3.5], [bx + Math.cos(a0) * 6, 0.026, bz + Math.sin(a0) * 3.5], 0xecdcaa, { ns: 1, uv: K.TX.sand }, [0, 1, 0]); }
  }
  for (let k = 0; k < 40; k++) { const x = rr(a.x0 + 4, a.x1 - 4), z = rr(a.z0 + 4, a.z1 - 4); if (A.roadGap(x, z, 6) > 3) K.tree(x, z, rr(0.9, 1.4), R() < 0.3 ? 'pine' : 'round'); }
  if (free(80, 250, 10, 6, PI, 1)) { take(80, 250, 10, 6, PI); K.house({ x: 80, z: 252, rot: PI, w: 16, d: 10, floors: 2, wall: 0xf4f0e6, roof: 0x2f5a3a, door: 0x2f5a3a, shutter: 0x2f5a3a, trim: 0xffffff }); }
  signBoard(62, 236, 0, 'golf', 5.6, 1.15);
}
function park(){
  const a = A.AREAS.find((q) => q.id === 'park'); if (!a) return;
  let n = 0;
  for (let k = 0; k < 260; k++) {
    const x = rr(a.x0 + 3, a.x1 - 3), z = rr(a.z0 + 3, a.z1 - 3);
    if (Math.abs(x - 290) < 6 || A.roadGap(x, z, 6) < 3 || (Math.abs(x) < 215 && Math.abs(z) < 215)) continue;
    K.tree(x, z, rr(0.9, 1.5), R() < 0.25 ? 'pine' : R() < 0.15 ? 'lolli' : 'round'); n++;
    if (R() < 0.08) K.bench(x + 3, z, rr(0, TAU));
  }
  S.stats.parkTrees = n;
}

// ================================================================ Port Pinecone, the yards, Acorn Beach
const CONT = [0xc8402e, 0x2a6ab0, 0x3a8a4a, 0xe8a23a, 0x7a3a8a, 0xd8d4c8, 0x2a8a8a, 0xb86a2a];
function docks(){
  const a = A.AREAS.find((q) => q.id === 'docks'); if (!a) return;
  const RV = A.RIVER;
  // gantry cranes along the quay, their booms out over the river
  for (let z = -560; z <= -80; z += 80) {
    if (A.roadGap(RV.x1 + 8, z, 10) < 1) continue;
    const x = RV.x1 + 6, ORA = rpick([0xe8742a, 0x2a6ab0]);
    for (const dz of [-6, 6]) for (const dx of [-5, 5]) { K.bb(x + dx - 0.5, x + dx + 0.5, 0, 26, z + dz - 0.5, z + dz + 0.5, ORA); K.col(x + dx - 0.5, x + dx + 0.5, z + dz - 0.5, z + dz + 0.5, 3); }
    K.bb(x - 5.6, x + 5.6, 24, 26.5, z - 6.5, z + 6.5, ORA);
    K.bb(x - 40, x + 12, 26.5, 28, z - 1.4, z + 1.4, ORA);
    K.bb(x - 2, x + 2, 22, 25.5, z - 2, z + 2, 0xf4f0e6);
    K.bb(x - 28, x - 26, 18, 26.5, z - 0.1, z + 0.1, 0x2a2a2a);
    K.halo(x - 39, 28.4, z, 0xff4030, 0.6);
  }
  // container stacks in blocks between the roads
  let n = 0;
  for (let x = 600; x < 840; x += 16) for (let z = a.z0 + 30; z < a.z1 - 20; z += 9) {
    if (A.rectGap(x - 4, x + 4, z - 2, z + 2) < 3) continue;
    if (x > 680 && x < 750 && z > -120 && z < -50) continue;      // the market
    if (R() < 0.25) continue;
    const h = 1 + Math.floor(R() * 3);
    for (let k = 0; k < h; k++) { K.container(x, k * 2.6, z, 0, rpick(CONT), R() < 0.3 ? rpick(['gopher', 'feathers', 'raccoon']) : null); n++; }
  }
  // warehouses along Dock Street
  for (const x of [610, 690, 770]) { if (!free(x, -330, 22, 12, 0, 1)) continue; take(x, -330, 22, 12, 0); K.warehouse({ x, z: -334, rot: 0, w: 40, d: 22, h: 9, wall: rpick([0x8aa0b0, 0xb0a08a, 0x9ab08a]) }); }
  // the fish market canopy (cover)
  K.bb(690, 740, 4.6, 5.0, -110, -60, 0x1f4a6a);
  for (let x = 692; x <= 738; x += 11.5) for (const z of [-108, -62]) { K.bb(x - 0.25, x + 0.25, 0, 4.6, z - 0.25, z + 0.25, 0xd8d4c8); K.col(x - 0.25, x + 0.25, z - 0.25, z + 0.25, 4.6); }
  for (let x = 696; x < 736; x += 7) for (const z of [-96, -74]) { K.bb(x - 2, x + 2, 0, 0.95, z - 1, z + 1, 0xf4f0e6); K.bb(x - 2.1, x + 2.1, 0.95, 1.05, z - 1.1, z + 1.1, 0x6aa8c8); }
  K.pushF(715, 0, -59.6, 0); K.qd(0, 5.6, 0, 8.5, 1.75, 0, 0xffffff, { uv: K.CS.market, glow: 0xfff0d0, gi: 0.5, th: 0.4 }); K.popF();
  // the cargo ship moored on the river
  ship(RV.x1 - 16, -400);
  signBoard(575, -40, PI, 'port', 5.6, 1.15);
  S.stats.containers = n;
}
function ship(x, z){
  const y = A.RIVER.y;
  K.pushF(x, y, z, 0);
  const L2 = 130, B = 22;
  K.bb(-B / 2, B / 2, -2, 6, -L2 / 2, L2 / 2, 0x2a3440);
  K.bb(-B / 2 - 0.02, B / 2 + 0.02, -2, 2.2, -L2 / 2, L2 / 2, 0xb8402e);
  K.bb(-B / 2 - 0.03, B / 2 + 0.03, 5.6, 6.2, -L2 / 2, L2 / 2, 0xf4f0e6);
  K.shp(K.T.prism, 0, -2, -L2 / 2 - 9, B, 8.2, 18, 0x2a3440, null, 0, 0, 0);
  K.bb(-B / 2 + 0.5, B / 2 - 0.5, 6, 6.2, -L2 / 2, L2 / 2, 0x8a5a3a);
  // the bridge house at the stern, the funnel, containers on deck
  K.bb(-9, 9, 6.2, 20, L2 / 2 - 22, L2 / 2 - 6, 0xf4f0e6);
  for (let yy = 9; yy < 20; yy += 3) K.bb(-9.05, 9.05, yy, yy + 1.1, L2 / 2 - 22.05, L2 / 2 - 21.9, 0x2a3a4a, { glow: 0xfff0c0, gi: 0.6, th: 0.5 });
  K.bb(-3, 3, 20, 27, L2 / 2 - 14, L2 / 2 - 9, 0xd8402a); K.bb(-3.05, 3.05, 25, 27, L2 / 2 - 14.05, L2 / 2 - 8.95, 0x2a2a2a);
  for (let zz = -L2 / 2 + 8; zz < L2 / 2 - 28; zz += 6.4) for (let xx = -8; xx <= 8; xx += 2.6) {
    const h = 1 + Math.floor(R() * 3);
    for (let k = 0; k < h; k++) K.bb(xx - 1.2, xx + 1.2, 6.2 + k * 2.6, 6.2 + (k + 1) * 2.6 - 0.05, zz - 3, zz + 3, rpick(CONT), { uv: K.TX.corr });
  }
  K.popF();
}
function yards(){
  const a = A.AREAS.find((q) => q.id === 'yard'); if (!a) return;
  for (let z = a.z0 + 40; z < a.z1 - 40; z += 70) for (let x = a.x0 + 40; x < a.x1 - 40; x += 90) {
    const w = rr(34, 48), d = rr(20, 28);
    if (!free(x, z, w / 2 + 6, d / 2 + 6, 0, 0)) continue;
    take(x, z, w / 2 + 6, d / 2 + 6, 0);
    K.warehouse({ x, z, rot: R() < 0.5 ? 0 : PI, w, d, h: rr(8, 12), wall: rpick([0x8aa0b0, 0xb0a08a, 0xc8b8a0, 0x9ab08a, 0xa8b4c0]) });
    for (let k = 0; k < 4; k++) { const px = x + rr(-w / 2, w / 2), pz = z + d / 2 + rr(3, 8); if (A.roadGap(px, pz, 6) > 2) { if (R() < 0.5) K.pallet(px, pz, rr(0, PI)); else K.drum(px, pz, rpick([0x2a6ab0, 0xc8402e, 0x3a8a4a])); } }
    if (R() < 0.6) K.truck(x + w / 2 + 6, z, PI, rpick(['gopher', 'feathers', 'beaver', 'raccoon']));
  }
}
function beach(){
  const P = A.PIER;
  // the pier: a plank deck on piles out into the bay (drivable at y = 0, the railings are world.js's colliders)
  K.bb(P.x0, P.x1, -0.6, 0.02, P.z0, P.z1, 0xa8845a, { uv: K.TX.planks });
  for (let x = P.x0 + 4; x < P.x1; x += 6) for (const z of [P.z0 + 0.4, P.z1 - 0.4]) K.cy(x, A.SEA.y - 3, z, 0.25, 3.4, 0x6a4e34, null, 6);
  for (const z of [P.z0 - 0.2, P.z1 + 0.2]) { K.bb(P.x0 + 12, P.x1, 1.0, 1.1, z - 0.06, z + 0.06, 0xf4f0e6); for (let x = P.x0 + 12; x <= P.x1; x += 2.5) K.bb(x - 0.05, x + 0.05, 0, 1.1, z - 0.05, z + 0.05, 0xf4f0e6); }
  // the ice cream kiosk at the pier's foot
  K.bb(P.x0 - 8, P.x0 - 2, 0, 2.6, P.z1 + 3, P.z1 + 7, 0xf8e8f0); K.bb(P.x0 - 8.3, P.x0 - 1.7, 2.6, 2.9, P.z1 + 2.7, P.z1 + 7.3, 0xe86a8a);
  K.col(P.x0 - 8, P.x0 - 2, P.z1 + 3, P.z1 + 7, 3);
  K.pushF(P.x0 - 5, 0, P.z1 + 3, PI); K.qd(0, 3.5, 0, 5.2, 1.1, 0, 0xffffff, { uv: K.CS.icecream, glow: 0xffe0f0, gi: 0.6, th: 0.4 }); K.popF();
  // the beach car park by Shore Road: its own asphalt (the ground is coloured in 50 m squares, too coarse for it)
  { const L = A.AREAS.find((q) => q.id === 'beachLot'); if (L) { K.tiles(4, L.x0, L.x1, L.z0, L.z1, 0.015, K.TX.asphalt, 0x6c7076, 6, { ns: 1 }); K.bb(L.x0 - 0.15, L.x0 + 0.15, 0, 0.14, L.z0, L.z1, 0xc8c4bc); K.bb(L.x1 - 0.15, L.x1 + 0.15, 0, 0.14, L.z0, L.z1, 0xc8c4bc); } }
  // umbrellas, towels and palms on the sand
  for (let k = 0; k < 70; k++) {
    const x = rr(882, 922), z = rr(-540, 690);
    if (A.roadGap(x, z, 6) < 3 || A.waterAt(x, z) || (z > P.z0 - 6 && z < P.z1 + 10 && x < P.x0)) continue;
    { const ar = A.areaAt(x, z); if (ar && ar.kind === 'lot') continue; }          // (not in the car park)
    if (R() < 0.55) {
      const c = rpick([0xd8402a, 0x2a6ab0, 0xe8c25a, 0x3a8a4a, 0xe86a8a]), ty = rr(0, PI), tc = rpick([0xf4f0e6, 0xe8c25a, 0x6aa8c8]);
      K.deco(() => { K.cy(x, 0, z, 0.05, 2.4, 0xf4f0e6, null, 4); K.shp(K.T.cone, x, 2.55, z, 1.4, 0.6, 1.4, c, { wa: 0.01 }); K.qdr(x + 1.6, 0.03, z, 0.9, 1.8, ty, -HP, tc, { ns: 1 }); });
    } else { const ps = rr(1.0, 1.3); K.deco(() => K.tree(x, z, ps, 'lolli', false)); }
  }
  // the lifeguard tower
  K.pushF(905, 0, 0, -HP);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) K.bb(sx * 1.1 - 0.08, sx * 1.1 + 0.08, 0, 3, sz * 1.1 - 0.08, sz * 1.1 + 0.08, 0xf4f0e6);
  K.bb(-1.4, 1.4, 3, 5.2, -1.4, 1.4, 0xd8402a); K.bb(-1.6, 1.6, 5.2, 5.4, -1.6, 1.6, 0xf4f0e6);
  K.popF();
  // the lighthouse on its rock
  const lx = 1005, lz = -660;
  for (let i = 0; i < 6; i++) K.cyr(lx, 1.4 + i * 4 + 2, lz, 3.2 - i * 0.3, 4, i & 1 ? 0xd8402a : 0xf4f0e6, null, 16, 0, 0, 0);
  K.cy(lx, 25.4, lz, 2.0, 2.6, 0xfff4d0, { glow: 0xfff0b0, gi: 2.0, th: 0.02 }, 12);
  K.shp(K.T.cone, lx, 29, lz, 2.3, 1.6, 2.3, 0x2a2a2a);
  K.cy(lx, 25.2, lz, 2.5, 0.25, 0x2a2a2a, null, 16);
  K.halo(lx, 26.6, lz, 0xfff0b0, 3);
  S.lh = { x: lx, y: 26.6, z: lz };
  signBoard(872, 182, -HP, 'beach', 5.6, 1.15);
}
// the lighthouse's beam: one translucent cone, turning (its own small mesh)
function beam(){
  if (!S.lh) return;
  const g = new THREE.ConeGeometry(4, 90, 16, 1, true); g.translate(0, -45, 0); g.rotateZ(HP);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xfff4c8, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide, fog: true }));
  m.position.set(S.lh.x, S.lh.y, S.lh.z); m.name = 'world-lighthouse-beam'; m.renderOrder = 2;
  HX.scene.add(m); S.beam = m;
}

window.HeistWorldRegions = {
  build(hx, k, api, w, rnd){
    HX = hx; K = k; A = api; W = w; THREE = hx.THREE; R = rnd.R; rr = rnd.rr; rpick = rnd.rpick;
    S.taken.length = 0;
    // the big places first (they claim their ground), then the streets of houses, then what fills in round them
    region('gas', gas); region('diner', diner); region('school', school); region('plaza', plaza);
    region('docks', docks); region('yards', yards); region('beach', beach);
    region('suburbs', suburbs); region('farms', farms); region('lake', lake); region('golf', golf); region('park', park); region('pinewood', pinewood);
    region('beam', beam);
    // the map: fields now exist (world.js paints W.fields)
    try { if (HX.drawCityMap) HX.drawCityMap(); } catch (e) { /* the map keeps its first draw */ }
    console.log('HeistWorldRegions: ' + JSON.stringify(S.stats));
  },
  frame(hx, dt, L){
    const m = S.beam; if (!m) return;
    const night = clamp(+HX.night || 0, 0, 1);
    m.visible = night > 0.15 && L.meshes.some((e) => e.mesh.visible && Math.abs(e.mesh.geometry.boundingSphere.center.x - 1005) < 160 && Math.abs(e.mesh.geometry.boundingSphere.center.z + 660) < 160);
    if (m.visible) { m.rotation.y += dt * 0.9; m.material.opacity = 0.16 * night; }
  },
  get stats(){ return S.stats; }
};
})();
