// Squirrel Heist: characters.js
// Faces and personality for every critter the core builds (the crew, cops, guards and the teller):
// blinking eyes, eyebrows and a mouth, breathing, ear twitches, tail personality, head turns and
// glances, squash and stretch, leaning, idle fidgets and reactions to the game's events.
// Published for the cutscenes: HX.expr(model, name, seconds) and HX.lookAt(model, worldPosOrNull).
// Everything here only moves transforms (the core's materials are shared and never touched).
(function(){
'use strict';
let HX = null, THREE = null;
const states = [];
let zTex = null, mapT = 0;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const rnd = (a, b) => a + Math.random() * (b - a);
const pickOf = (arr) => arr[(Math.random() * arr.length) | 0];
const sstep = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
// 0..1 envelope over a fidget: eases in and out
const env = (t, dur, fi, fo) => (t <= 0 || t >= dur) ? 0 : sstep(Math.min(t / fi, (dur - t) / fo, 1));

// who they are: blink rhythm, breathing, how fast they look around, their idle fidgets and resting smile
const P = {
  squirrel: { blink: [1.2, 3.4], bDur: 0.11, brF: 2.1, brA: 0.016, look: 10, idleAt: 2.0, fid: ['look', 'flick', 'tap', 'look', 'flick'], smile: 0.6, brow: 0x4a2410, mouthY: -0.125, mouthR: 0.05, energy: 1.5, lid: 1 },
  panda: { blink: [3, 6.5], bDur: 0.45, brF: 0.8, brA: 0.022, look: 2.6, idleAt: 4.5, fid: ['yawn', 'sway', 'look'], smile: 0.4, brow: 0x2a2a2e, browUp: 0.07, mouthY: -0.14, mouthR: 0.05, energy: 0.5, lid: 0.86 },
  shepherd: { blink: [2, 5], bDur: 0.14, brF: 1.4, brA: 0.017, look: 6, idleAt: 3, fid: ['tilt', 'sniff', 'wag', 'tilt'], smile: 0.55, brow: 0x1d1814, mouthY: -0.13, mouthR: 0.055, energy: 1, lid: 1 },
  jack: { blink: [1, 3], bDur: 0.09, brF: 2.6, brA: 0.014, look: 13, idleAt: 1.5, fid: ['hop', 'tilt', 'look', 'hop'], smile: 0.75, brow: 0x6a3a18, mouthY: -0.125, mouthR: 0.045, energy: 1.8, lid: 1 },
  bear: { blink: [2.5, 5.5], bDur: 0.28, brF: 0.75, brA: 0.03, look: 2.6, idleAt: 4, fid: ['sway', 'scratch', 'yawn'], smile: 0.35, brow: 0x2e1a0c, mouthY: -0.145, mouthR: 0.055, energy: 0.45, heavy: true, lid: 0.92 },
  cat: { blink: [2.5, 7], bDur: 0.34, brF: 1.1, brA: 0.016, look: 3.2, idleAt: 3, fid: ['aloof', 'earflick', 'swish', 'aloof'], smile: 0.2, brow: 0x7a3410, mouthY: -0.115, mouthR: 0.036, energy: 0.7, lid: 0.8 },
  duck: { blink: [2, 5], bDur: 0.12, brF: 1.5, brA: 0.016, look: 7, idleAt: 2.5, fid: ['groove', 'look', 'groove'], smile: 0.4, brow: 0x0c2414, browUp: 0.04, mouthY: null, energy: 1.1, lid: 1 }
};
// faces: brow lift, brow tilt (+: inner ends down, cross), smile (+ up, - frown), mouth open, eye open (>1: wide)
const EX = {
  neutral: { by: 0, bt: 0, sm: null, op: 0, eye: 1 },
  happy: { by: 0.014, bt: -0.15, sm: 1, op: 0.15, eye: 0.6 },
  surprised: { by: 0.035, bt: -0.08, sm: 0, op: 0.95, eye: 1.3 },
  angry: { by: -0.012, bt: 0.5, sm: -0.6, op: 0, eye: 0.78 },
  worried: { by: 0.016, bt: -0.5, sm: -0.55, op: 0.12, eye: 1.1 },
  sleepy: { by: -0.006, bt: -0.12, sm: 0.1, op: 0, eye: 0.1 },
  pain: { by: -0.01, bt: 0.6, sm: -0.85, op: 0.3, eye: 0.06 },
  smug: { by: 0.004, bt: 0.15, sm: 0.6, op: 0, eye: 0.55 },
  ko: { by: -0.004, bt: -0.2, sm: -0.3, op: 0.2, eye: 0.04 }
};
EX.sad = EX.worried; EX.scared = EX.worried; EX.shocked = EX.surprised; EX.mad = EX.angry; EX.wince = EX.pain; EX.joy = EX.happy;

// scratch objects (no allocations while running)
let V1, V2, V3a, Q1, M4, RC;
const SK = Array.from({ length: 40 }, (_, i) => 's' + i);   // keys for the tail segments

// Add an offset on top of whatever pose the core (or a cutscene) wrote this frame. If nobody wrote the
// value since we last did (a cutscene that poses only some parts, a frozen world, a page that calls
// animate twice), build on the same base again instead of on our own last result: a plain += there
// piles up frame after frame (that was the tail spinning round and round during the couch scene).
function addOn(st, key, obj, prop, v){
  let w = st.wr[key];
  if (!w) w = st.wr[key] = { out: NaN, base: 0 };
  const cur = obj[prop];
  const base = cur === w.out ? w.base : cur;
  w.base = base; w.out = base + v; obj[prop] = w.out;
}

// ---------------------------------------------------------------- building the face
function eyeParts(head){
  const out = [];
  for (const c of head.children) {
    if (!c.isMesh || !c.geometry || c.geometry.type !== 'SphereGeometry') continue;
    const r = c.geometry.parameters.radius, p = c.position;
    if (r > 0.095 || Math.abs(p.x) < 0.06 || Math.abs(p.x) > 0.2 || p.y < 0.02 || p.y > 0.14 || p.z > -0.15) continue;
    out.push(c);
  }
  return out;
}
// eyes: each side's sclera, iris and highlight go on a pivot at the eye's centre, so a blink squashes them together
function makeEyes(m){
  const parts = eyeParts(m.head), eyes = [];
  for (const s of [-1, 1]) {
    const side = parts.filter(c => Math.sign(c.position.x) === s);
    if (!side.length) continue;
    let main = side[0];
    for (const c of side) if (c.geometry.parameters.radius > main.geometry.parameters.radius) main = c;
    const pv = new THREE.Group(); pv.position.copy(main.position); m.head.add(pv);
    for (const c of side) { m.head.remove(c); c.position.sub(pv.position); pv.add(c); }
    eyes.push({ pv, s, r: main.geometry.parameters.radius, parts: side });
  }
  return eyes;
}
// where a ray from in front of the face (head space) meets the head, and the surface direction there
function surf(m, skip, lx, ly, outP, outN){
  m.group.updateMatrixWorld(true);
  const targets = [];
  m.head.traverse(o => { if (o.isMesh && !skip.has(o) && o.geometry && o.geometry.type !== 'BoxGeometry') targets.push(o); });
  const o = new THREE.Vector3(lx, ly, -1.5), e = new THREE.Vector3(lx, ly, 0.2);
  m.head.localToWorld(o); m.head.localToWorld(e);
  RC.set(o, e.sub(o).normalize());
  const hits = RC.intersectObjects(targets, false);
  if (!hits.length || !hits[0].face) return false;
  const h = hits[0];
  outP.copy(h.point); m.head.worldToLocal(outP);
  outN.copy(h.face.normal).transformDirection(h.object.matrixWorld);
  M4.copy(m.head.matrixWorld).invert(); outN.transformDirection(M4);
  if (outN.z > -0.2) outN.set(0, 0, -1);
  return true;
}
// an Object3D on the face, its z out of the surface and its y up
function facePivot(head, p, n){
  const pv = new THREE.Object3D();
  const z = n.clone().normalize(), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
  pv.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  pv.position.copy(p).addScaledVector(z, 0.004);
  head.add(pv);
  return pv;
}
// ears: cones, boxes or round blobs high on the sides of the head, gathered on a pivot at their base
function makeEars(m, kind){
  if (kind === 'duck') return [];
  const ears = [];
  for (const s of [-1, 1]) {
    const side = m.head.children.filter(c => c.isMesh && c.geometry && c.position.y > 0.15 && c.position.x * s > 0.1 &&
      (c.geometry.type === 'ConeGeometry' || c.geometry.type === 'BoxGeometry' || (c.geometry.type === 'SphereGeometry' && c.geometry.parameters.radius >= 0.06)));
    if (!side.length) continue;
    const main = side[0];
    const floppy = main.geometry.type === 'BoxGeometry';
    const pv = new THREE.Group();
    if (floppy) pv.position.set(0.17 * s, 0.25, main.position.z);
    else pv.position.set(main.position.x * 0.8, main.position.y - 0.1, main.position.z);
    m.head.add(pv);
    for (const c of side) { m.head.remove(c); c.position.sub(pv.position); pv.add(c); }
    ears.push({ pv, s, floppy, tw: 0, twv: 0, back: 0, next: rnd(1, 5) });
  }
  return ears;
}

function decorate(m, info){
  if (!m || !m.head || !m.body || m.__hc) return;
  const kind = (info && info.kind) || 'squirrel', K = P[kind] || P.squirrel, role = (info && info.role) || 'crew';
  const st = {
    m, kind, K, role, idx: (info && info.idx) || 0, t: rnd(0, 20), eyes: [], brows: [], ears: [], smile: null, open: null, bill: null,
    blinkT: rnd(0.5, 3), blinkP: -1, dbl: false,
    cur: { by: 0, bt: 0, sm: K.smile, op: 0, eye: 1 },
    expr: null, exprT: 0, talkT: 0, celebT: 0, flinch: 0, alertT: 0, alertPos: new THREE.Vector3(), lookFix: null, lookFixV: new THREE.Vector3(),
    tgt: new THREE.Vector3(), hasTgt: false, pickT: 0, glanceT: 0, glanceCd: rnd(2, 6), tgtKind: 0,
    hy: 0, hp: 0, tilt: 0, wroteHY: 0, extHY: 0,
    sq: 0, sqv: 0, air: false, airT: 0, lastSpd: 0, acc: 0, lastGY: m.group.rotation.y, turn: 0,
    idleT: 0, fid: null, fidT: 0, fidDur: 0, fidCd: rnd(1, 3), flick: 0, flickV: 0, shootT: 0,
    nod: 0, nodT: rnd(0, 3), peek: 0, far: false, camD: 0, p: null, n: null, zs: null, zPh: 0, earPerk: 0, headBase: m.head.position.clone(),
    wr: {},
    size: role === 'teller' ? 1.12 : 1   // the bank's teller is a big panda: easy to read over the counter
  };
  try {
    st.eyes = makeEyes(m);
    const skip = new Set();
    for (const e of st.eyes) for (const c of e.parts) skip.add(c);
    st.ears = makeEars(m, kind);
    for (const e of st.ears) e.pv.traverse(o => skip.add(o));
    const browMat = HX.M(K.brow), mouthMat = HX.M(0x3a1612), openMat = HX.M(0x6a1e26);
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    // eyebrows: a small bar over each eye, on the surface of the head
    const browGeo = new THREE.BoxGeometry(1, 1, 1);
    for (const e of st.eyes) {
      const ex = e.pv.position.x * 1.04, ey = e.pv.position.y + e.r * 1.45 + 0.012 + (K.browUp || 0);
      if (!surf(m, skip, ex, ey, p, n)) continue;
      const pv = facePivot(m.head, p, n);
      const b = new THREE.Mesh(browGeo, browMat); b.castShadow = false; b.receiveShadow = false;
      b.scale.set(e.r * 2.1, 0.024, 0.026); b.position.z = 0.006;
      pv.add(b);
      st.brows.push({ pv, b, s: e.s, y0: 0 });
    }
    // the mouth: a curved line (smile or frown) and an open mouth for talking and surprise
    if (K.mouthY !== null && surf(m, skip, 0, K.mouthY, p, n)) {
      const R = K.mouthR;
      const pv = facePivot(m.head, p, n);
      const sm = new THREE.Mesh(new THREE.TorusGeometry(R, 0.011, 4, 12, Math.PI), mouthMat);
      sm.rotation.z = Math.PI; sm.position.y = R * 0.45; sm.castShadow = false; sm.receiveShadow = false; pv.add(sm);
      const op = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), openMat);
      op.position.set(0, -R * 0.2, 0.002); op.castShadow = false; op.receiveShadow = false; op.visible = false; pv.add(op);
      st.smile = sm; st.open = op; st.R = R;
    }
    // DJ Duck talks with his bill: the lower half drops
    if (kind === 'duck') {
      for (const c of m.head.children) if (c.isMesh && c.geometry && c.geometry.type === 'SphereGeometry' && Math.abs(c.position.y + 0.12) < 0.01 && c.position.z < -0.2) { st.bill = c; st.billY = c.position.y; st.billZ = c.position.z; }
    }
    // sleeping guards: two Zs float up off their heads
    if (role === 'guard' && zTex) {
      st.zs = [0, 1].map(() => {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, depthWrite: false, opacity: 0 }));
        sp.scale.set(0.3, 0.3, 1); sp.visible = false; m.group.add(sp); return sp;
      });
    }
  } catch (e) { /* a face that doesn't fit: the critter still animates */ }
  m.__hc = st;
  states.push(st);
}

// ---------------------------------------------------------------- per step
function camPos(){
  const c = HX.cine && HX.cine.camera;
  if (c) return c.position;
  const v = HX.views;
  if (v && v.length && v[0].p && v[0].p.cam) return v[0].p.cam.position;
  return null;
}
function moodOf(st){
  if (st.n && st.n.dead) return 'ko';
  if (st.p && st.p.down) return 'pain';
  const G = HX.G;
  if (st.role === 'guard') return isAsleep(st) ? 'sleepy' : 'angry';
  if (st.role === 'teller') return G.alarm ? 'worried' : 'neutral';
  if (st.role === 'cop') return 'angry';
  if (st.celebT > 0) return 'happy';
  if (st.p && st.p.hp < 35) return 'worried';
  if (st.kind === 'cat' && st.idleT > 2) return 'smug';
  return 'neutral';
}
function isAsleep(st){ return st.role === 'guard' && !HX.G.alarm && !(st.n && (st.n.hostile || st.n.dead)); }

function pickTarget(st, wx, wy, wz){
  st.hasTgt = false; st.tgtKind = 0;
  if (st.lookFix) {
    const f = st.lookFix;
    if (f.isObject3D) { f.getWorldPosition(st.tgt); } else st.tgt.set(f.x, f.y === undefined ? wy + 1.2 : f.y, f.z);
    st.hasTgt = true; st.tgtKind = 3; return;
  }
  if (st.alertT > 0) { st.tgt.copy(st.alertPos); st.hasTgt = true; st.tgtKind = 2; return; }
  if (isAsleep(st) || (st.n && st.n.dead) || (st.p && st.p.down)) return;
  const players = HX.players || [];
  if (st.role === 'crew') {
    if (st.glanceT > 0) {
      for (const q of players) if (q.m !== st.m) { st.tgt.set(q.pos.x, (q.pos.y || 0) + 1.2, q.pos.z); st.hasTgt = true; st.tgtKind = 1; }
    }
    return;
  }
  // NPCs keep an eye on the nearest member of the crew
  let best = 12 * 12;
  for (const q of players) {
    const dx = q.pos.x - wx, dz = q.pos.z - wz, d = dx * dx + dz * dz;
    if (d < best) { best = d; st.tgt.set(q.pos.x, (q.pos.y || 0) + 1.2, q.pos.z); st.hasTgt = true; st.tgtKind = 1; }
  }
}

function animate(m, a, S){
  const st = m.__hc; if (!st) return;
  const dt = (S && S.dt) || 1 / 60, K = st.K;
  st.t += dt; const t = st.t;
  st.exprT -= dt; st.talkT -= dt; st.celebT -= dt; st.alertT -= dt; st.glanceT -= dt; st.glanceCd -= dt; st.shootT -= dt; st.fidCd -= dt;
  if (st.size !== 1) {
    const gs = m.group.scale, w = st.wr.gs || (st.wr.gs = { out: NaN, base: 1 });
    const base = gs.x === w.out ? w.base : gs.x;
    w.base = base; w.out = base * st.size; gs.setScalar(w.out);
  }
  if (st.far) return;   // too far away to see a face: the core's pose is plenty
  const head = m.head, body = m.body;
  const spd = (S && S.spd) || 0, air = !!(S && S.air), run = clamp(spd / 7, 0, 1);
  const dead = !!(st.n && st.n.dead), down = !!(st.p && st.p.down), sleep = isAsleep(st);
  const E = m.group.matrixWorld.elements, wx = E[12], wy = E[13], wz = E[14];

  // ---- squash and stretch: a stretch on take-off, a squash on landing
  if (air && !st.air) { st.sqv += 4.2 * (K.heavy ? 0.7 : 1); st.airT = 0; }
  if (air) st.airT += dt;
  if (!air && st.air) st.sqv -= 4 + Math.min(st.airT, 1.2) * (K.heavy ? 11 : 8);
  st.air = air;
  const kk = K.heavy ? 150 : 240, cc = K.heavy ? 10 : 13;
  st.sqv += (-kk * st.sq - cc * st.sqv) * dt; st.sq = clamp(st.sq + st.sqv * dt, -0.32, 0.3);
  // leaning: into speeding up, back when stopping, sideways into turns
  const acc = clamp((spd - st.lastSpd) / dt, -60, 60); st.lastSpd = spd;
  st.acc = damp(st.acc, acc, 8, dt);
  const gy = m.group.rotation.y, dy = wrap(gy - st.lastGY); st.lastGY = gy;
  st.turn = damp(st.turn, clamp(dy / dt, -9, 9), 7, dt);
  st.flinch = Math.max(0, st.flinch - dt * 2.6);

  // ---- idle time and fidgets
  if (spd < 0.4 && !air && !dead && !down) st.idleT += dt; else { st.idleT = 0; if (st.fid && st.fid !== 'flick') st.fid = null; }
  if (!st.fid && st.idleT > K.idleAt && st.fidCd <= 0 && !sleep && !dead && !down && st.role === 'crew' && st.shootT <= 0) {
    st.fid = pickOf(K.fid); st.fidT = 0;
    st.fidDur = { look: 2.2, flick: 0.9, tap: 1.6, yawn: 2.6, sway: 4, tilt: 2.2, sniff: 2, wag: 2.4, hop: 1.3, scratch: 1.8, aloof: 3.4, earflick: 0.8, swish: 3, groove: 4.3 }[st.fid] || 2;
    if (st.fid === 'flick') st.flickV += 9;
    if (st.fid === 'earflick' && st.ears.length) st.ears[(Math.random() * st.ears.length) | 0].twv += 26;
  }
  let fe = 0, fT = 0;
  if (st.fid) { st.fidT += dt; fT = st.fidT; fe = env(fT, st.fidDur, 0.3, 0.4); if (st.fidT >= st.fidDur) { st.fid = null; st.fidCd = rnd(2.5, 6) / K.energy; } }
  const fid = st.fid;
  // squirrel tail flicks come on their own too
  if (st.kind === 'squirrel' && Math.random() < dt * (0.12 + run * 0.1)) st.flickV += rnd(4, 9);
  st.flickV += (-90 * st.flick - 7 * st.flickV) * dt; st.flick += st.flickV * dt;

  // ---- the face's expression
  const name = st.exprT > 0 && st.expr ? st.expr : moodOf(st);
  const X = EX[name] || EX.neutral;
  let tsm = X.sm === null ? K.smile : X.sm, top = X.op, teye = X.eye, tby = X.by, tbt = X.bt;
  if (name === 'neutral' && st.role !== 'crew') tsm *= 0.4;
  if (fid === 'yawn') { const y = env(fT, st.fidDur, 0.6, 0.7); top = Math.max(top, y); teye = teye * (1 - y * 0.92); tby += y * 0.02; tbt -= y * 0.2; }
  if (fid === 'aloof') { teye = Math.min(teye, 1 - fe * 0.5); tsm = tsm * (1 - fe) + 0.3 * fe; }
  if (fid === 'wag' || fid === 'hop') tsm = Math.max(tsm, fe);
  if (fid === 'tilt') { tby += fe * 0.018; tbt -= fe * 0.25; }
  if (sleep && st.peek > 0) { teye = 0.55; st.peek -= dt; }
  const rate = st.kind === 'cat' || st.kind === 'panda' ? 7 : 13;
  const c = st.cur;
  c.by = damp(c.by, tby, rate, dt); c.bt = damp(c.bt, tbt, rate, dt); c.sm = damp(c.sm, tsm, rate, dt);
  c.op = damp(c.op, top, 16, dt); c.eye = damp(c.eye, teye, name === 'surprised' || name === 'pain' ? 24 : rate, dt);

  // blinking (both eyes together; now and then twice)
  let blink = 0;
  if (!dead) {
    if (st.blinkP < 0) {
      st.blinkT -= dt * (st.role === 'teller' && HX.G.alarm ? 2.5 : 1);
      if (st.blinkT <= 0) { st.blinkP = 0; st.dbl = Math.random() < 0.18; }
    } else {
      st.blinkP += dt / K.bDur;
      blink = Math.sin(Math.min(st.blinkP, 1) * Math.PI);
      if (st.blinkP >= 1) { if (st.dbl) { st.blinkP = 0; st.dbl = false; } else { st.blinkP = -1; st.blinkT = rnd(K.blink[0], K.blink[1]); } }
    }
  }
  const eo = c.eye, wide = eo > 1 ? 1 + (eo - 1) * 0.5 : 1;
  const lid = (name === 'neutral' || name === 'smug') ? K.lid : 1;
  const ey = Math.max(0.06, Math.min(eo, 1) * lid * (1 - blink * 0.94)) * wide;
  for (const e of st.eyes) e.pv.scale.set(wide, ey, wide);
  for (const b of st.brows) {
    b.b.position.y = c.by + (1 - ey / wide) * -0.008;
    b.b.position.x = -c.bt * 0.006 * b.s;
    b.b.rotation.z = -c.bt * 0.55 * b.s;
  }
  // the mouth (talking flaps it open and shut)
  let op = c.op;
  if (st.talkT > 0) op = Math.max(op, (0.5 + 0.5 * Math.sin(t * 17 + Math.sin(t * 5.3) * 2)) * 0.75 * Math.min(1, st.talkT * 4));
  if (st.smile) {
    const R = st.R, sm = clamp(c.sm, -1, 1);
    st.smile.scale.set(1 + Math.max(0, sm) * 0.15, Math.abs(sm) < 0.2 ? (sm < 0 ? -0.2 : 0.2) : sm, 1);
    st.smile.position.y = sm >= 0 ? R * 0.45 : -R * 0.35;
    st.smile.visible = op < 0.45;
    st.open.visible = op > 0.05;
    if (st.open.visible) st.open.scale.set(R * (0.55 + op * 0.35), R * (0.15 + op * 0.75), R * 0.25);
  }
  if (st.bill) { st.bill.position.y = st.billY - op * 0.05; st.bill.rotation.x = op * 0.35; }

  // ---- where the head looks
  st.pickT -= dt;
  if (st.pickT <= 0) {
    st.pickT = 0.2;
    if (st.role === 'crew' && st.glanceCd <= 0 && st.idleT > 1.2 && st.shootT <= 0) { st.glanceT = rnd(1.2, 2.6); st.glanceCd = rnd(4, 9) / K.energy; }
    pickTarget(st, wx, wy, wz);
  }
  let ty = 0, tp = 0, lookW = 0;
  if (st.hasTgt) {
    const dx = st.tgt.x - wx, dz = st.tgt.z - wz, hd = Math.hypot(dx, dz);
    if (hd > 0.3) {
      const facing = Math.atan2(E[8], E[10]);
      ty = clamp(wrap(Math.atan2(-dx, -dz) - facing), -1.15, 1.15);
      tp = clamp(Math.atan2(st.tgt.y - (wy + 1.25), hd), -0.45, 0.5);
      lookW = st.tgtKind === 3 ? 1 : st.tgtKind === 2 ? 0.9 : 0.75;
      // the crew keep their eyes front while running or shooting, unless something big happened
      if (st.role === 'crew' && st.tgtKind < 2 && (run > 0.2 || st.shootT > 0)) lookW = 0;
      if (st.role === 'crew' && st.tgtKind === 2 && run > 0.2) lookW *= 0.5;
    }
  }
  // fidget glances
  let fy = 0, fx = 0, fz = 0;
  if (fid === 'look') { fy = (fT < st.fidDur * 0.45 ? 0.75 : -0.75) * fe; fx = 0.05 * fe; }
  else if (fid === 'aloof') fy = -0.85 * fe * (st.idx === 1 ? -1 : 1);
  else if (fid === 'tilt') fz = 0.38 * fe * (Math.sin(st.t * 0.37) > 0 ? 1 : -1);
  else if (fid === 'sniff') fx = -0.3 * fe + Math.sin(fT * 22) * 0.03 * fe;
  else if (fid === 'yawn') fx = 0.35 * env(fT, st.fidDur, 0.6, 0.7);
  else if (fid === 'scratch') { fz = 0.2 * fe; fx = Math.sin(fT * 16) * 0.04 * fe; }
  const lr = K.look * (st.tgtKind === 2 ? 2.2 : 1);
  st.hy = damp(st.hy, ty * lookW + fy, lr, dt);
  const hx0 = head.rotation.x === (st.wr.hx && st.wr.hx.out) ? st.wr.hx.base : head.rotation.x;
  st.hp = damp(st.hp, (tp - hx0) * lookW, lr, dt);
  st.tilt = damp(st.tilt, fz + (name === 'worried' ? 0.08 * Math.sin(t * 1.3) : 0), 6, dt);
  // something else (the core's couch scene, a cutscene) may set the head's yaw: build on what it set
  const hy0 = head.rotation.y;
  const ext = Math.abs(hy0 - st.wroteHY) > 1e-6;
  if (ext) st.extHY = hy0; else st.extHY = damp(st.extHY, 0, 1.5, dt);
  // little life in the head even when still
  const mic = st.role === 'crew' || st.role === 'teller' ? Math.sin(t * 0.7 + st.idx) * 0.04 + Math.sin(t * 1.9) * 0.015 : Math.sin(t * 0.5) * 0.05;
  const hyNew = st.extHY + (ext ? mic * 0.5 : st.hy + mic * (1 - lookW * 0.7));
  head.rotation.y = hyNew; st.wroteHY = hyNew;
  head.rotation.z = st.tilt + (st.kind === 'bear' ? Math.sin(t * 0.8) * 0.04 : 0);

  // head nods: sleeping guards droop and jerk awake, DJ Duck nods to the beat
  let nod = 0;
  if (sleep) {
    st.nodT += dt;
    const cyc = 4.2;
    if (st.nodT > cyc) { st.nodT = 0; st.flinch = Math.max(st.flinch, 0.35); if (Math.random() < 0.35) st.peek = 0.6; }
    nod = -sstep(st.nodT / (cyc * 0.85)) * 0.5;
  }
  if (st.kind === 'duck' && !dead && !down) {
    const beat = t * (112 / 60);
    nod += -Math.pow(0.5 + 0.5 * Math.cos(beat * Math.PI * 2), 2) * (st.idleT > 0.5 ? 0.16 : 0.07) * (fid === 'groove' ? 1.6 : 1);
    head.position.z = st.headBase.z - Math.max(0, Math.sin(beat * Math.PI * 2)) * 0.03;
  }
  addOn(st, 'hx', head.rotation, 'x', st.hp + nod + fx - st.flinch * 0.28 + (dead ? 0.3 : 0));

  // ---- body: breathing, squash, lean, sway, hops
  const bf = K.brF * (sleep ? 0.45 : 1) * (1 + Math.min(st.lastSpd, 8) * 0.06);
  const br = Math.sin(t * bf) * K.brA * (sleep ? 1.9 : 1) * (dead ? 0 : 1);
  const sq = st.sq - st.flinch * 0.12;
  body.scale.set(1 - sq * 0.5 + br * 0.45, 1 + sq + br, 1 - sq * 0.5 + br * 0.45);
  let hop = 0, sway = 0;
  if (fid === 'hop') hop = Math.abs(Math.sin(fT * 10)) * 0.2 * fe;
  if (st.celebT > 0) hop = Math.max(hop, Math.abs(Math.sin(t * 8.5)) * 0.32 * Math.min(1, st.celebT));
  if (st.kind === 'jack' && !sleep && !dead && st.idleT > 0.3 && !fid) hop += Math.abs(Math.sin(t * 6.5)) * 0.03;
  if (fid === 'sway') sway = Math.sin(fT * 1.6) * 0.09 * fe;
  if (fid === 'groove') sway = Math.sin(t * (112 / 60) * Math.PI) * 0.1 * fe;
  if (st.kind === 'bear') sway += Math.sin(t * 0.9) * 0.025 * (1 - run);
  if (st.celebT > 0) sway += Math.sin(t * 5) * 0.12 * Math.min(1, st.celebT);
  if (st.role === 'teller' && HX.G.alarm && !dead) sway += Math.sin(t * 31) * 0.012;
  if (sleep) sway += Math.sin(t * 0.4) * 0.03;
  addOn(st, 'by', body.position, 'y', hop + (sleep ? -0.03 : 0));
  addOn(st, 'bx', body.rotation, 'x', clamp(-st.acc * 0.012, -0.16, 0.16) * (K.heavy ? 0.6 : 1) - st.flinch * 0.08);
  body.rotation.z = clamp(st.turn * 0.05, -0.16, 0.16) * Math.max(run, 0.15) + sway;
  if (m.feet && m.feet[1]) addOn(st, 'ft', m.feet[1].position, 'y', fid === 'tap' ? Math.max(0, Math.sin(fT * 13)) * 0.07 * fe : 0);

  // ---- ears: random twitches, back when angry or worried, up when surprised, flop when running
  let back = 0;
  if (name === 'angry' || name === 'worried' || name === 'pain') back = 0.4;
  if (name === 'surprised' || st.alertT > 0) back = -0.2;
  if (sleep) back = 0.25;
  back += run * 0.3;
  st.earPerk = Math.max(0, st.earPerk - dt);
  for (const e of st.ears) {
    e.next -= dt * (st.kind === 'cat' ? 1.6 : 1) * (sleep ? 0.4 : 1);
    if (e.next <= 0) { e.next = rnd(2, 7); e.twv += rnd(14, 24) * (Math.random() < 0.5 ? 1 : -0.6); }
    e.twv += (-260 * e.tw - 9 * e.twv) * dt; e.tw += e.twv * dt;
    e.back = damp(e.back, back, 6, dt);
    if (e.floppy) {
      e.pv.rotation.z = e.s * (Math.sin(a.phase * 2) * 0.28 * run - st.sq * 1.2 + e.tw * 0.5 + (hop > 0.02 ? -hop * 1.5 : 0));
      e.pv.rotation.x = e.back * 0.5;
    } else {
      e.pv.rotation.z = -e.s * e.tw * 0.6;
      e.pv.rotation.x = e.back + e.tw * 0.15;
    }
  }

  // ---- tails: personality on top of the core's wag
  const segs = m.segs || [];
  let ry = 0, rz = 0, rx = 0;
  if (st.kind === 'squirrel') {
    rz = st.flick * 0.12; rx = Math.sin(t * 1.3) * 0.06 - st.flick * 0.05;
    for (let i = 0; i < segs.length; i++) { const s = segs[i], tt = s.userData.t; addOn(st, SK[i], s.position, 'x', Math.sin(t * 3.1 - i * 0.5) * 0.05 * tt + st.flick * 0.04 * tt * tt); }
  } else if (st.kind === 'shepherd' || st.kind === 'jack') {
    const happy = name === 'happy' || fid === 'wag' || fid === 'hop' || st.celebT > 0 || (st.role === 'crew' && st.glanceT > 0);
    const amt = happy ? 1 : (st.kind === 'jack' && !sleep ? 0.35 : 0);
    const f = st.kind === 'jack' ? 19 : 15;
    st.wagA = damp(st.wagA || 0, amt, 5, dt);
    ry = Math.sin(t * f) * 0.45 * st.wagA;
    if (st.kind === 'shepherd') for (let i = 0; i < segs.length; i++) { const s = segs[i], tt = s.userData.t; addOn(st, SK[i], s.position, 'x', Math.sin(t * f - i * 0.6) * 0.09 * tt * st.wagA); }
    if (name === 'worried' || name === 'pain') rx = 0.5;   // tail down
  } else if (st.kind === 'cat') {
    ry = Math.sin(t * 0.85) * 0.3 * (fid === 'swish' ? 1.8 : 1);
    for (let i = 0; i < segs.length; i++) { const s = segs[i], tt = s.userData.t; addOn(st, SK[i], s.position, 'x', Math.sin(t * 1.7 - i * 0.4) * 0.12 * tt * tt); }
    if (name === 'angry' || name === 'surprised') rx = -0.25;   // bristling up
  } else if (st.kind === 'duck') {
    ry = Math.sin(t * (112 / 60) * Math.PI * 2) * 0.25;
  } else if (st.kind === 'bear' || st.kind === 'panda') {
    ry = Math.sin(t * 1.1) * 0.15;
  }
  if (st.celebT > 0) ry += Math.sin(t * 10) * 0.3 * Math.min(1, st.celebT);
  if (m.tail) { m.tail.rotation.y = ry; m.tail.rotation.z = rz; addOn(st, 'tx', m.tail.rotation, 'x', rx); }
}

// ---------------------------------------------------------------- the published API
function stateOf(x){
  if (!x) return null;
  if (x.__hc) return x.__hc;
  if (x.m && x.m.__hc) return x.m.__hc;
  return null;
}
function expr(model, name, seconds){
  const st = stateOf(model); if (!st) return false;
  name = String(name || 'neutral').toLowerCase();
  const dur = seconds === undefined || seconds === null ? 2.5 : Math.max(0, +seconds || 0);
  if (name === 'talk' || name === 'speak') { st.talkT = dur; return true; }
  if (name === 'celebrate') { st.celebT = dur; st.expr = 'happy'; st.exprT = dur; return true; }
  if (name === 'neutral') { st.expr = null; st.exprT = 0; st.talkT = 0; return true; }
  if (!EX[name]) return false;
  st.expr = name; st.exprT = dur;
  if (name === 'surprised') { st.sqv += 3; st.earPerk = 1; }
  return true;
}
function lookAt(model, pos){
  const st = stateOf(model); if (!st) return false;
  if (!pos) { st.lookFix = null; st.pickT = 0; return true; }
  if (pos.isObject3D) st.lookFix = pos;
  else { st.lookFixV.set(+pos.x || 0, pos.y === undefined ? NaN : +pos.y, +pos.z || 0); st.lookFix = st.lookFixV; if (isNaN(st.lookFixV.y)) st.lookFixV.y = undefined; }
  st.pickT = 0;
  return true;
}

// ---------------------------------------------------------------- reactions
function wpos(st, out){ const e = st.m.group.matrixWorld.elements; return out.set(e[12], e[13], e[14]); }
function react(pos, radius, strength, by){
  if (!pos) return;
  const crewShot = !!(by && by.m && HX.players && HX.players.some(p => p.m === by.m));
  for (const st of states) {
    if (by && by.m === st.m) { st.shootT = 1.2; st.fid = null; continue; }
    if (crewShot && st.role === 'crew') continue;   // the partner's own shots don't scare
    const d = wpos(st, V1).distanceTo(pos);
    if (d > radius) continue;
    const k = strength * (1 - d / radius * 0.6);
    st.flinch = Math.max(st.flinch, clamp(k, 0, 1));
    st.sqv -= 3 * k;
    st.alertPos.set(pos.x, (pos.y || 0) + 0.8, pos.z); st.alertT = 1 + k;
    if (isAsleep(st)) { st.peek = 0.8; continue; }
    if (st.n && st.n.dead) continue;
    if (!(st.exprT > 0 && st.expr === 'pain')) { st.expr = st.role === 'teller' ? 'worried' : 'surprised'; st.exprT = 0.5 + k * 0.6; }
    for (const e of st.ears) e.twv += 18 * k;
  }
}

const HeistChars = {
  init(hx){
    HX = hx; THREE = hx.THREE || window.THREE;
    V1 = new THREE.Vector3(); V2 = new THREE.Vector3(); V3a = new THREE.Vector3(); Q1 = new THREE.Quaternion(); M4 = new THREE.Matrix4(); RC = new THREE.Raycaster();
    try {
      const cv = document.createElement('canvas'); cv.width = cv.height = 64;
      const x = cv.getContext('2d');
      x.font = 'bold 50px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.lineWidth = 6; x.strokeStyle = 'rgba(30,40,80,0.85)'; x.strokeText('Z', 32, 34);
      x.fillStyle = '#ffffff'; x.fillText('Z', 32, 34);
      zTex = new THREE.CanvasTexture(cv);
    } catch (e) { zTex = null; }
    HX.expr = expr; HX.lookAt = lookAt;
    HX.on('shot', (d) => { if (d) react(d.pos, 15, 0.6, d.by); });
    HX.on('boom', (d) => { if (d) react(d.pos, 32, 1, null); });
    HX.on('hurt', (d) => {
      const st = d && d.p && stateOf(d.p); if (!st) return;
      st.expr = 'pain'; st.exprT = 0.55; st.flinch = 1; st.sqv -= 5;
      for (const e of st.ears) e.twv += 20;
    });
    HX.on('alarm', () => {
      for (const st of states) {
        if (st.n && st.n.dead) continue;
        st.expr = 'surprised'; st.exprT = st.role === 'guard' ? 0.9 : 1.4; st.sqv += 5; st.flinch = Math.max(st.flinch, 0.5); st.peek = 0;
        for (const e of st.ears) e.twv += 22;
      }
    });
    HX.on('done', () => {
      for (const st of states) if (st.role === 'crew') { st.celebT = 4.5; st.expr = 'happy'; st.exprT = 4.5; }
    });
    HX.on('vault', () => {
      for (const st of states) if (st.role === 'crew') { st.expr = 'happy'; st.exprT = 2; st.wagA = 1; }
    });
    HX.on('start', () => { for (const st of states) { st.celebT = 0; st.expr = null; st.exprT = 0; } });
  },
  decorate(m, info){ decorate(m, info); },
  animate(m, a, s){ animate(m, a || { phase: 0 }, s); },
  frame(hx, dt){
    // who each model belongs to (a player or an NPC), now and then; forget models that are gone
    mapT -= dt;
    const cp = camPos();
    if (mapT <= 0) {
      mapT = 0.3;
      for (const p of HX.players || []) if (p.m && p.m.__hc) p.m.__hc.p = p;
      for (const n of HX.npcs || []) if (n.m && n.m.__hc) n.m.__hc.n = n;
      for (let i = states.length - 1; i >= 0; i--) {
        const st = states[i];
        if (!st.m.group.parent) { states.splice(i, 1); continue; }
        if (cp) { wpos(st, V2); st.camD = V2.distanceTo(cp); } else st.camD = 0;
        st.far = st.role !== 'crew' && st.camD > 65;
      }
    }
    // the sleeping guards' Zs
    for (const st of states) {
      if (!st.zs) continue;
      const show = isAsleep(st) && st.camD < 45 && st.m.group.visible;
      st.zPh += dt;
      for (let k = 0; k < st.zs.length; k++) {
        const sp = st.zs[k];
        if (!show) { sp.visible = false; continue; }
        const ph = ((st.zPh / 2.6) + k * 0.5) % 1;
        sp.visible = true;
        sp.position.set(0.22 + ph * 0.25 + Math.sin(ph * 9 + k) * 0.05, 1.72 + ph * 0.7, 0.05);
        const sc = 0.14 + ph * 0.22; sp.scale.set(sc, sc, 1);
        sp.material.opacity = Math.sin(ph * Math.PI) * 0.95;
        sp.material.rotation = Math.sin(ph * 6 + k) * 0.25;
      }
    }
  }
};
window.HeistChars = HeistChars;
})();
