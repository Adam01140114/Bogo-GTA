/* Squirrel Heist: a world with no edge (js/wrap.js) - window.HeistWrap = { init, ready, frame, minimap }
 *
 * The world wraps round like a globe: drive east over the Bay Causeway past x = +1100 and you come out at x = -1100
 * on Westgate Pass, heading for Lake Whiskers; drive north up North Road through the mountains and you come out at
 * the south end of South Road by the airport (and the other way round). Fly, sail or walk: the same.
 *  - What you see across the seam: every piece of scenery within ~480 m of an edge is drawn a second time on the
 *    far side ("ghosts": the same geometry and materials, offset by the world's width), so the mountains, the
 *    sea, the roads and the lamps carry on without a join. Ghosts are hidden when nobody is near them.
 *  - What you bump into: the colliders near each edge are copied across too.
 *  - Crossing: a player (and their car, its passengers, and the AI cars and people round them: the police chasing
 *    you come along) moves by the world's width in one step; nothing's previous position is left behind, so
 *    nothing streaks, and the camera follows without a jump. Anything else that wanders over the edge with nobody
 *    near is wrapped on its own. HX.fire('wrap', { dx, dz, x, z, r }) tells the other modules (police search area).
 *  - js/world.js answers questions about the ground (water, roads, blocks, areas) with wrapped coordinates, so
 *    something just over the edge stands on the right ground.
 * Host-run for AI; each page wraps its own players. Optional: without this file the world simply ends at its edge.
 */
(function () {
'use strict';
let HX = null, T = null;
const W = { half: 1100, band: 480, ghosts: [], boxes: 0, errs: 0, crossings: 0, near: 320, last: new Map(), built: false };
const span = () => W.half * 2;
const out = (v) => v > W.half ? -1 : v < -W.half ? 1 : 0;           // which way to move it back in (-1, 0, +1)

// ---------------------------------------------------------------- ghosts of the scenery near the edges
function buildGhosts(){
  const skip = new Set();
  for (const c of HX.cars) if (c.v && c.v.group) skip.add(c.v.group);
  for (const p of HX.G.players) if (p.m && p.m.group) skip.add(p.m.group);
  for (const n of HX.npcs) if (n.m && n.m.group) skip.add(n.m.group);
  const S = span(), H = W.half, B = W.band, v = new T.Vector3(), list = [];
  HX.scene.updateMatrixWorld(true);
  const visit = (o) => {
    if (skip.has(o) || /^nature-|^map-|^ghost-/.test(o.name || '')) return;
    if ((o.isMesh || o.isPoints || o.isLine) && o.geometry && o.geometry.attributes && o.geometry.attributes.position) {
      const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
      const bs = g.boundingSphere; if (!bs || !isFinite(bs.radius)) return;
      v.copy(bs.center).applyMatrix4(o.matrixWorld);
      const r = bs.radius * Math.max(o.scale.x, o.scale.y, o.scale.z);
      // (the sky, the sun's helpers and anything world-sized are camera-relative or everywhere already)
      if (r > 700 || o.frustumCulled === false && !o.isInstancedMesh) return;
      const xs = [0], zs = [0];
      if (v.x + r > H - B) xs.push(-S); if (v.x - r < -H + B) xs.push(S);
      if (v.z + r > H - B) zs.push(-S); if (v.z - r < -H + B) zs.push(S);
      for (const dx of xs) for (const dz of zs) if (dx || dz) list.push({ o, dx, dz, cx: v.x + dx, cz: v.z + dz, r });
    }
    for (const ch of o.children) visit(ch);
  };
  for (const ch of HX.scene.children.slice()) visit(ch);
  for (const e of list) {
    const o = e.o; let gh;
    if (o.isInstancedMesh) { gh = new T.InstancedMesh(o.geometry, o.material, o.count); gh.instanceMatrix = o.instanceMatrix; if (o.instanceColor) gh.instanceColor = o.instanceColor; }
    else if (o.isPoints) gh = new T.Points(o.geometry, o.material);
    else if (o.isLine) gh = new T.Line(o.geometry, o.material);
    else gh = new T.Mesh(o.geometry, o.material);
    // the same place in the world, moved by the world's width (built from the original's world matrix)
    gh.matrixAutoUpdate = false;
    gh.matrix.copy(o.matrixWorld); gh.matrix.elements[12] += e.dx; gh.matrix.elements[14] += e.dz;
    gh.matrixWorldNeedsUpdate = true;
    gh.castShadow = o.castShadow; gh.receiveShadow = o.receiveShadow; gh.renderOrder = o.renderOrder; gh.frustumCulled = o.frustumCulled;
    gh.name = 'ghost-' + (o.name || 'scenery'); gh.visible = false;
    gh.userData.of = o;
    HX.scene.add(gh);
    e.g = gh; W.ghosts.push(e);
  }
  // colliders near the edges, copied across
  const n0 = HX.boxes.length;
  for (let i = 0; i < n0; i++) {
    const b = HX.boxes[i]; if (b.off || b.prop || b.ghost) continue;
    const xs = [0], zs = [0];
    if (b.x1 > H - 90) xs.push(-S); if (b.x0 < -H + 90) xs.push(S);
    if (b.z1 > H - 90) zs.push(-S); if (b.z0 < -H + 90) zs.push(S);
    for (const dx of xs) for (const dz of zs) if (dx || dz) {
      // (an edge band's box is cut to the stretch near the seam: the rest is far away)
      const x0 = Math.max(b.x0, dx < 0 ? H - 90 : dx > 0 ? -Infinity : -Infinity), x1 = Math.min(b.x1, dx > 0 ? -H + 90 : Infinity);
      const z0 = Math.max(b.z0, dz < 0 ? H - 90 : -Infinity), z1 = Math.min(b.z1, dz > 0 ? -H + 90 : Infinity);
      if (x0 >= x1 || z0 >= z1) continue;
      const nb = HX.addBox(x0 + dx, x1 + dx, z0 + dz, z1 + dz, b.y1, b.y0); nb.ghost = true; W.boxes++;
    }
  }
  W.built = true;
}
function ghostFrame(){
  const K = window.HeistCity && window.HeistCity.kit;
  const vp = K && K.viewers ? K.viewers() : HX.G.players.map((p) => p.pos), D = (K && K.viewDist ? K.viewDist() : 400) + 40;
  let shown = 0;
  for (const e of W.ghosts) {
    let vis = false;
    if (e.o.parent) for (const p of vp) { const dx = p.x - e.cx, dz = p.z - e.cz, r = D + e.r; if (dx * dx + dz * dz < r * r) { vis = true; break; } }
    // (an instanced original may change its count; and one its module hides on purpose stays hidden: those only
    //  hide by distance, and the original is near the far edge, so its own flag says nothing here)
    if (vis && e.o.isInstancedMesh) e.g.count = e.o.count;
    e.g.visible = vis; if (vis) shown++;
  }
  W.shown = shown;
}

// ---------------------------------------------------------------- crossing the seam
function shiftThing(o, dx, dz){
  o.pos.x += dx; o.pos.z += dz;
  if (o.prev) { o.prev.x += dx; o.prev.z += dz; }
  if (o.rpos) { o.rpos.x += dx; o.rpos.z += dz; }
  if (o.snaps) o.snaps = null;
  if (o.ai && o.ai.mode === 'cruise') { o.ai.prev = o.ai.next = o.ai.after = null; }      // (a driver finds the road it's on now)
  if (o.ph) { if (o.ph.lx !== undefined) { o.ph.lx += dx; o.ph.lz += dz; } o.ph.nav = null; }
  if (o.v && o.v.group) { o.v.group.position.x += dx; o.v.group.position.z += dz; }
  if (o.m && o.m.group && !o.car) { o.m.group.position.x += dx; o.m.group.position.z += dz; }
}
// move a crossing player (with their ride and its passengers) and the AI round them
function crossFor(p, q, dx, dz){
  const G = HX.G, from = { x: q.x, z: q.z };
  const moved = new Set();
  const mv = (o) => { if (!o || moved.has(o)) return; moved.add(o); shiftThing(o, dx, dz); };
  if (p.car) {
    mv(p.car);
    for (const i of p.car.seats) if (i !== null && i !== undefined && G.players[i]) mv(G.players[i]);
  }
  mv(p);
  // the AI round them comes along (nearer to them than to any other human); online, only the host moves AI
  if (G.host) {
    const humans = G.players.filter((h) => !h.bot && h !== p);
    const near = (pos) => { const d = Math.hypot(pos.x - from.x, pos.z - from.z); if (d > W.near) return false; for (const h of humans) { const hq = h.car ? h.car.pos : h.pos; if (Math.hypot(pos.x - hq.x, pos.z - hq.z) < d) return false; } return true; };
    // (the police and anyone's bot come along; traffic, parked cars and passers-by belong where they are)
    const seated = (c, bot) => c.seats.some((i) => i !== null && i !== undefined && G.players[i] && !!G.players[i].bot === bot);
    for (const c of HX.cars) { if (moved.has(c) || c.remote || seated(c, false) || !(c.kind === 'police' || seated(c, true))) continue; if (near(c.pos)) { mv(c); for (const i of c.seats) if (i !== null && i !== undefined && G.players[i]) mv(G.players[i]); } }
    for (const n of HX.npcs) if (!moved.has(n) && !n.remote && (n.type === 'cop' || n.hostile) && near(n.pos)) mv(n);
    for (const b of G.players) if (b.bot && !moved.has(b) && !b.car && near(b.pos)) mv(b);
  }
  W.crossings++;
  HX.fire('wrap', { dx, dz, x: from.x, z: from.z, r: W.near, by: p });
}
function wrapTick(){
  const G = HX.G; if (G.phase !== 'play') return;
  const S = span();
  // players: each page wraps its own (and the host its bots)
  for (const p of G.players) {
    if (p.remote) continue;
    if (p.bot && !G.host) continue;
    if (p.car && p.seat !== 0 && p.car.seats[0] !== null && p.car.seats[0] !== undefined) continue;   // the driver's page does it
    if (p.car && p.car.remote) continue;
    const q = p.car ? p.car.pos : p.pos, ox = out(q.x), oz = out(q.z);
    if (ox || oz) crossFor(p, q, ox * S, oz * S);
  }
  // the host: anything else over the edge with nobody near it wraps on its own
  if (G.host) {
    const humans = G.players.map((h) => h.car ? h.car.pos : h.pos);
    const alone = (pos) => humans.every((h) => Math.hypot(pos.x - h.x, pos.z - h.z) > W.near + 40);
    for (const c of HX.cars) { if (c.remote) continue; const ox = out(c.pos.x), oz = out(c.pos.z); if ((ox || oz) && alone(c.pos)) { shiftThing(c, ox * S, oz * S); for (const i of c.seats) if (i !== null && i !== undefined && G.players[i] && G.players[i].bot) shiftThing(G.players[i], ox * S, oz * S); } }
    for (const n of HX.npcs) { if (n.remote) continue; const ox = out(n.pos.x), oz = out(n.pos.z); if ((ox || oz) && alone(n.pos)) shiftThing(n, ox * S, oz * S); }
    // a guest who crossed: bring the AI round where they were along (seen as a jump of about the world's width)
    for (const p of G.players) {
      if (!p.remote) continue;
      const q = p.car ? p.car.pos : p.pos, l = W.last.get(p);
      if (l) { const jx = q.x - l.x, jz = q.z - l.z; if (Math.abs(Math.abs(jx) - S) < 200 || Math.abs(Math.abs(jz) - S) < 200) {
        const dx = Math.abs(Math.abs(jx) - S) < 200 ? Math.sign(jx) * S : 0, dz = Math.abs(Math.abs(jz) - S) < 200 ? Math.sign(jz) * S : 0;
        for (const c of HX.cars) if (!c.remote && !c.seats.some((i) => i !== null && i !== undefined && G.players[i] && !G.players[i].bot) && Math.hypot(c.pos.x - l.x, c.pos.z - l.z) < W.near) shiftThing(c, dx, dz);
        for (const n of HX.npcs) if (!n.remote && Math.hypot(n.pos.x - l.x, n.pos.z - l.z) < W.near) shiftThing(n, dx, dz);
        HX.fire('wrap', { dx, dz, x: l.x, z: l.z, r: W.near, by: p });
      } }
      W.last.set(p, { x: q.x, z: q.z });
    }
  }
}

window.HeistWrap = {
  init(hx){ HX = hx; T = hx.THREE; W.half = hx.WORLD_HALF || 1100; hx.wrap = { on: true, half: W.half, span: () => span(), out, stats: W, wrapX: (v) => v > W.half ? v - span() : v < -W.half ? v + span() : v }; },
  ready(){
    try { if (!HX.boxes || !HX.addBox) { HX.wrap.on = false; return; } buildGhosts(); console.log('HeistWrap: ' + W.ghosts.length + ' ghost meshes, ' + W.boxes + ' ghost colliders'); }
    catch (e) { console.error('HeistWrap.ready', e); HX.wrap.on = false; }
  },
  frame(hx, dt){
    if (!W.built || !HX.wrap.on) return;
    try { wrapTick(); } catch (e) { if (W.errs++ < 5) console.error('HeistWrap.tick', e); }
    try { ghostFrame(); } catch (e) { if (W.errs++ < 5) console.error('HeistWrap.ghosts', e); }
  },
  // the radar near an edge: the map's far side carries on past it
  minimap(hx, x, toPx, p){
    if (!W.built || !HX.MAP) return;
    const q = p.car ? p.car.pos : p.pos, H = W.half, S = span();
    if (Math.abs(q.x) < H - 200 && Math.abs(q.z) < H - 200) return;
    // (the core drew the map in its own rotated frame; we draw the copies the same way, through toPx)
    const [ax, az] = toPx(-H, -H), [bx, bz] = toPx(H, -H), [cx, cz] = toPx(-H, H);
    const ux = (bx - ax) / S, uz = (bz - az) / S, vx = (cx - ax) / S, vz = (cz - az) / S;
    const xs = [0], zs = [0];
    if (q.x > H - 200) xs.push(S); if (q.x < -H + 200) xs.push(-S);
    if (q.z > H - 200) zs.push(S); if (q.z < -H + 200) zs.push(-S);
    x.save(); x.beginPath(); x.arc(75, 75, 70, 0, Math.PI * 2); x.clip();
    for (const dx of xs) for (const dz of zs) {
      if (!dx && !dz) continue;
      x.save(); x.transform(ux, uz, vx, vz, ax + ux * dx + vx * dz, az + uz * dx + vz * dz);
      x.drawImage(HX.MAP, 0, 0, S, S); x.restore();
    }
    x.restore();
  },
  get stats(){ return W; }
};
})();
