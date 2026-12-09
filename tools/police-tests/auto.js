// in-page autopilot: holds W and steers with A/D along road routes to random far nodes (test only)
module.exports = (page, opts) => page.evaluate((opts) => {
  opts = opts || {};
  const key = (k, d) => window.dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { code: k, key: k }));
  const held = {};
  const set = (k, d) => { if (!!held[k] !== d) { held[k] = d; key(k, d); } };
  const A = window.__auto = { on: true, route: [], rev: 0, stuck: 0, dest: null, god: !!opts.god, box: opts.box || 125 };
  const pickDest = (c) => {
    const N = HX.roads.nodes.filter(n => n.links.length && Math.abs(n.x) <= A.box && Math.abs(n.z) <= A.box && Math.hypot(n.x - c.pos.x, n.z - c.pos.z) > 150);
    A.dest = N[Math.floor(Math.random() * N.length)];
    A.route = HX.roads.route(c.pos.x, c.pos.z, A.dest.x, A.dest.z).slice(); const s0 = HX.roads.nearestNode(c.pos.x, c.pos.z); if (A.route[0] !== s0) A.route.unshift(s0);
  };
  window.__autoT = setInterval(() => {
    const p = HX.G.players[0], c = p.car;
    if (A.god) { p.hp = p.maxHp; if (c) c.hp = Math.max(c.hp, 300); }
    if (!A.on || !c) { ['KeyW', 'KeyA', 'KeyD', 'KeyS'].forEach(k => set(k, false)); return; }
    if (!A.route.length) pickDest(c);
    while (A.route.length && Math.hypot(A.route[0].x - c.pos.x, A.route[0].z - c.pos.z) < 13) A.prev = A.route.shift();
    if (!A.route.length) { pickDest(c); return; }
    const w = A.route[0];
    // lane: right of travel
    const nx = A.route[1] || w;
    const pv = A.prev || c.pos, dl = Math.hypot(w.x - pv.x, w.z - pv.z) || 1, ux = (w.x - pv.x) / dl, uz = (w.z - pv.z) / dl;
    const tx = w.x - uz * 3.5, tz = w.z + ux * 3.5;
    const want = Math.atan2(-(tx - c.pos.x), -(tz - c.pos.z));
    let diff = want - c.h; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const st = -diff * 2.4;
    if (A.rev > 0) { A.rev--; set('KeyW', false); set('KeyS', true); set('KeyA', st > 0); set('KeyD', st < 0); return; }
    set('KeyD', st > 0.12); set('KeyA', st < -0.12);
    const sharp = Math.abs(diff) > 0.6;
    set('KeyW', !(sharp && c.speed > 13)); set('KeyS', sharp && c.speed > 15);
    A.stuck = Math.abs(c.speed) < 1.2 ? A.stuck + 1 : 0;
    if (A.stuck > 20) { A.stuck = 0; A.rev = 22; }
  }, 50);
}, opts);
