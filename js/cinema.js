/**
 * SQUIRREL HEIST - CINEMA
 * =======================
 * Cutscenes and music. Owns:
 *  - a small cinematic engine: scenes are data (a list of beats). Each beat has a camera move
 *    (spline paths, tracking look-at targets, orbit, dolly, FOV), cuts or blends, fades, letterbox,
 *    subtitles with speaker names, title cards, location cards, sound/music cues, acting
 *    (glances, expressions, hops) and slow motion. Every line can be skipped (tap) and every scene
 *    (hold, or a tap in the short in-game scenes).
 *  - the mission's scenes: the opening, arriving at the bank, the vault reveal and the finale.
 *  - a procedural WebAudio score with moods that cross-fade (home, drive, heist, chase, victory)
 *    and a quiet city ambience bed.
 *
 * Writing a scene:
 *   Cinema.play({
 *     id: 'myScene', skip: 'scene' | 'beat', freeze: true, mood: 'heist',
 *     start(S){}, pose(S, dt){}, end(S, skipped){},
 *     beats: [
 *       { d: 2.5,                                            // seconds (lines get an automatic length)
 *         cam: { path: [pt, pt, pt], look: tgt | [tgtA, tgtB], fov: [40, 34], ease: 'io',
 *                follow: false, drift: 0.01, clamp: true },   // or orbit: { c, r, h, a0, a1 }
 *         blend: 0.6,                                        // glide from the previous shot (else a cut)
 *         fadeIn: 0.5, fadeOut: 0.4,
 *         say: { who: 0 | 1 | 'both', text: S => '...' },
 *         act: { 0: { look: 'p1' | 'cam' | tgt | null, expr: 'happy', hop: true, nod: true, tilt: 0.1 } },
 *         title: { kicker, title, sub }, place: { title, sub },
 *         slow: 0.35, on(S){}, at: [[seconds, S => {}]], if: S => bool, sting: 'reveal' }
 *     ]
 *   });
 *   A point/target is a THREE.Vector3, [x, y, z], or a function S => Vector3 (evaluated every frame
 *   for look targets, and for camera points when follow is set): S.head(i), S.carPt(f, r, y)...
 */
(function(){
'use strict';

let HX = null, THREE = null;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const EASE = {
  linear: t => t,
  io: t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  sine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t
};
const safe = (fn, ...a) => { try { return fn(...a); } catch (e) { if (!safe.warned) { safe.warned = true; console.warn('HeistCinema', e); } return undefined; } };
const V = (x, y, z) => new THREE.Vector3(x || 0, y || 0, z || 0);

// ================================================================ the overlay (letterbox, fades, words)
const UI = {};
function buildUI(){
  if (UI.root) return;
  const css = `
#cine{position:fixed;inset:0;pointer-events:none;z-index:6;font-family:'Fredoka',system-ui,sans-serif;color:#fff6e0;--lb:0px}
#cine .lb{position:absolute;left:0;right:0;height:var(--lb);background:#050403}
#cine .lb.t{top:0}#cine .lb.b{bottom:0}
#cineFade{position:absolute;inset:0;background:#050403;opacity:0}
#cineSub{position:absolute;left:50%;bottom:calc(var(--lb) + 16px);transform:translateX(-50%);width:min(940px,92vw);text-align:center;opacity:0;transition:opacity .18s}
#cineSub.on{opacity:1}
#cineSub b{display:inline-block;font-family:'Lilita One',system-ui,sans-serif;font-weight:400;font-size:17px;letter-spacing:.08em;text-transform:uppercase;padding:2px 12px 1px;border-radius:999px;background:rgba(10,7,5,.62);margin-bottom:6px;color:var(--who,#ffd23f)}
#cineSub p{margin:0;font-size:clamp(19px,2.3vw,27px);font-weight:500;line-height:1.3;text-shadow:0 2px 0 rgba(0,0,0,.65),0 0 16px rgba(0,0,0,.7),0 0 3px rgba(0,0,0,.9)}
#cineSub p i{font-style:normal;opacity:0}
#cineHint{position:absolute;right:22px;bottom:calc(var(--lb) * .5);transform:translateY(50%);font-size:13px;font-weight:500;color:rgba(255,246,224,.55);display:flex;align-items:center;gap:8px;opacity:0;transition:opacity .4s}
#cineHint.on{opacity:1}
#cineHint kbd{font-family:'Lilita One',system-ui,sans-serif;font-size:12px;background:rgba(255,246,224,.14);color:#fff6e0;border-radius:5px;padding:1px 7px}
#cineHint svg{width:18px;height:18px;transform:rotate(-90deg)}
#cineHint circle{fill:none;stroke-width:3}
#cineTitle{position:absolute;inset:0;display:grid;place-items:center;text-align:center;opacity:0}
#cineTitle.on{opacity:1;transition:opacity .25s}
#cineTitle .k{font-weight:600;font-size:clamp(13px,1.5vw,17px);letter-spacing:.5em;color:rgba(255,246,224,.85);text-shadow:0 2px 6px rgba(0,0,0,.6);margin-bottom:6px;padding-left:.5em}
#cineTitle h1{margin:0;font-family:'Lilita One',system-ui,sans-serif;font-weight:400;font-size:clamp(46px,9vw,118px);line-height:.95;color:#ffd23f;letter-spacing:.02em;text-shadow:0 6px 0 #8a4318,0 10px 0 rgba(0,0,0,.25),0 18px 40px rgba(0,0,0,.55)}
#cineTitle h1 span{display:inline-block;opacity:0;transform:translateY(40px) scale(.4) rotate(-8deg)}
#cineTitle.on h1 span{animation:cinePop .55s cubic-bezier(.2,1.6,.4,1) forwards}
#cineTitle .rule{width:0;height:3px;margin:14px auto 10px;background:linear-gradient(90deg,transparent,#ffd23f,transparent);transition:width .9s .5s ease-out}
#cineTitle.on .rule{width:min(520px,60vw)}
#cineTitle .s{font-family:'Fredoka',system-ui,sans-serif;font-weight:500;font-size:clamp(15px,1.8vw,21px);color:#fff6e0;opacity:0;transition:opacity .6s .9s;text-shadow:0 2px 8px rgba(0,0,0,.7)}
#cineTitle.on .s{opacity:1}
@keyframes cinePop{to{opacity:1;transform:none}}
#cinePlace{position:absolute;left:5vw;bottom:calc(var(--lb) + 26px);border-left:3px solid #ffd23f;padding:2px 0 2px 14px;opacity:0;transform:translateX(-12px);transition:opacity .7s,transform .7s}
#cinePlace.on{opacity:1;transform:none}
#cinePlace b{display:block;font-family:'Lilita One',system-ui,sans-serif;font-weight:400;font-size:clamp(20px,2.4vw,28px);letter-spacing:.04em;text-shadow:0 2px 0 rgba(0,0,0,.5),0 0 14px rgba(0,0,0,.5)}
#cinePlace span{font-size:15px;font-weight:500;color:rgba(255,246,224,.85);text-shadow:0 1px 4px rgba(0,0,0,.8)}
#cineWait{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-family:'Lilita One',system-ui,sans-serif;font-size:24px;opacity:0;transition:opacity .4s}
#cineWait.on{opacity:.85}
`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const root = document.createElement('div'); root.id = 'cine'; root.hidden = true;
  root.innerHTML = '<div id="cineFade"></div><div class="lb t"></div><div class="lb b"></div>' +
    '<div id="cinePlace"><b></b><span></span></div>' +
    '<div id="cineTitle"><div><div class="k"></div><h1></h1><div class="rule"></div><div class="s"></div></div></div>' +
    '<div id="cineSub"><b></b><p></p></div>' +
    '<div id="cineHint"><span class="tx"></span><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" stroke="rgba(255,246,224,.18)"></circle><circle class="ring" cx="10" cy="10" r="8" stroke="#ffd23f" stroke-dasharray="50.3" stroke-dashoffset="50.3"></circle></svg></div>' +
    '<div id="cineWait">Waiting for your partner…</div>';
  document.body.appendChild(root);
  UI.root = root; UI.fade = root.querySelector('#cineFade');
  UI.sub = root.querySelector('#cineSub'); UI.who = UI.sub.querySelector('b'); UI.text = UI.sub.querySelector('p');
  UI.hint = root.querySelector('#cineHint'); UI.hintTx = UI.hint.querySelector('.tx'); UI.ring = UI.hint.querySelector('.ring');
  UI.title = root.querySelector('#cineTitle'); UI.place = root.querySelector('#cinePlace'); UI.wait = root.querySelector('#cineWait');
  UI.lb = 0; UI.lbT = 0; UI.fadeV = 0; UI.subKey = '';
}
const touchy = () => !!(HX && HX.isTouch);
function uiHint(mode){
  if (!UI.root) return;
  const k = touchy() ? 'Tap' : '<kbd>Space</kbd>';
  UI.hintTx.innerHTML = mode === 'scene' ? k + ' skip' : k + ' next &nbsp;·&nbsp; hold to skip';
}
function uiSay(who, name, color, text, shown){
  const key = who + '|' + text;
  if (UI.subKey !== key) {
    UI.subKey = key;
    UI.who.textContent = name; UI.sub.style.setProperty('--who', color || '#ffd23f');
    UI.text.innerHTML = '';
    UI.spans = [];
    // each letter in its own span: the line types itself without the layout moving
    for (const ch of text) { const s = document.createElement('i'); s.textContent = ch; UI.text.appendChild(s); UI.spans.push(s); }
    UI.shown = 0;
  }
  const n = Math.min(shown, UI.spans.length);
  for (let i = UI.shown; i < n; i++) UI.spans[i].style.opacity = 1;
  UI.shown = Math.max(UI.shown, n);
  UI.sub.classList.add('on');
}
function uiUnsay(){ if (UI.sub) { UI.sub.classList.remove('on'); UI.subKey = ''; } }
function uiTitle(t){
  if (!t) { UI.title.classList.remove('on'); UI.title.style.opacity = 0; return; }
  UI.title.querySelector('.k').textContent = t.kicker || '';
  const h = UI.title.querySelector('h1'); h.innerHTML = '';
  let k = 0;
  for (const ch of t.title) { const s = document.createElement('span'); s.textContent = ch === ' ' ? ' ' : ch; s.style.animationDelay = (k++ * 0.045) + 's'; h.appendChild(s); }
  UI.title.querySelector('.s').textContent = t.sub || '';
  UI.title.classList.remove('on'); void UI.title.offsetWidth; UI.title.classList.add('on');
}
function uiPlace(p){
  if (!p) { UI.place.classList.remove('on'); return; }
  UI.place.querySelector('b').textContent = p.title; UI.place.querySelector('span').textContent = p.sub || '';
  UI.place.classList.add('on');
}
// per frame: the letterbox slides in and out, the fade follows UI.fadeV
function uiFrame(dt){
  if (!UI.root) return;
  UI.lb = UI.lb + (UI.lbT - UI.lb) * (1 - Math.exp(-dt * 7));
  if (Math.abs(UI.lb - UI.lbT) < 0.002) UI.lb = UI.lbT;
  const px = Math.round(UI.lb * Math.max(44, window.innerHeight * 0.105));
  UI.root.style.setProperty('--lb', px + 'px');
  UI.fade.style.opacity = clamp(UI.fadeV, 0, 1).toFixed(3);
  const vis = UI.lb > 0.003 || UI.fadeV > 0.003 || !!E.cur || E.wait;
  if (UI.root.hidden === vis) UI.root.hidden = !vis;
}

// ================================================================ input (tap to advance, hold to skip)
const IN = { down: false, downT: 0, holdUsed: false, lastPress: 0, pads: {} };
function pressStart(){
  if (!E.cur) return;
  if (IN.down) return;
  IN.down = true; IN.downAt = performance.now(); IN.holdUsed = false;
  tap();
}
function pressEnd(){ IN.down = false; }
function tap(){
  const now = performance.now();
  if (now - IN.lastPress < 220) return;   // one press reaches us from several places
  IN.lastPress = now;
  if (E.cur) E.press();
}
function bindInput(){
  const isKey = (e) => e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'KeyE' || e.code === 'KeyF';
  window.addEventListener('keydown', (e) => { if (!E.cur || e.repeat || !isKey(e)) return; pressStart(); });
  window.addEventListener('keyup', (e) => { if (isKey(e)) pressEnd(); });
  window.addEventListener('pointerdown', (e) => {
    if (!E.cur) return;
    if (e.target && e.target.closest && e.target.closest('button,input,.screen')) return;
    pressStart();
  });
  window.addEventListener('pointerup', pressEnd);
  window.addEventListener('pointercancel', pressEnd);
  window.addEventListener('blur', pressEnd);
}
function pollPads(dt){
  let any = false;
  const list = (navigator.getGamepads && navigator.getGamepads()) || [];
  for (const gp of list) {
    if (!gp) continue;
    const on = !!((gp.buttons[0] && gp.buttons[0].pressed) || (gp.buttons[3] && gp.buttons[3].pressed));
    const was = !!IN.pads[gp.index];
    IN.pads[gp.index] = on;
    if (on) any = true;
    if (on && !was && E.cur) { IN.padDown = true; IN.downAt = performance.now(); IN.holdUsed = false; tap(); }
  }
  if (!any) IN.padDown = false;
}

// ================================================================ the engine
const E = {
  cur: null, cam: null, wait: false, linger: null,
  prevPos: null, prevQuat: null, prevFov: 50,
  tmpA: null, tmpB: null, tmpM: null, tmpQ: null,
  play, stop, press(){ if (this.cur) pressScene(this.cur); }
};

// the scene's view of the game, handed to every beat function
function makeS(scene){
  const G = HX.G;
  const S = {
    HX, G, scene, t: 0, data: {},
    P: G.players,
    name: (i) => { const p = G.players[i]; return p && HX.CHARS[p.ch] ? HX.CHARS[p.ch].name : (i ? 'Partner' : 'You'); },
    color: (i) => (HX.PALS && HX.PALS[i] && HX.PALS[i].css) || '#ffd23f',
    m: (i) => G.players[i] && G.players[i].m,
    // the middle of a character's head, in the world
    head: (i, dy) => {
      const p = G.players[i]; if (!p) return V(0, 1.4, 0);
      const out = V(); p.m.head.updateWorldMatrix(true, false); p.m.head.getWorldPosition(out); out.y += (dy || 0) + 0.12; return out;
    },
    // a point around the getaway car: f forward, r to the right, y up
    carPt: (f, r, y) => {
      const c = G.car; if (!c) return V(0, y, 0);
      const s = Math.sin(c.h), co = Math.cos(c.h);
      return V(c.pos.x - s * f + co * r, y, c.pos.z - co * f - s * r);
    },
    mid: (a, b, t) => a.clone().lerp(b, t === undefined ? 0.5 : t)
  };
  return S;
}

function R(spec, S){
  if (!spec) return null;
  if (typeof spec === 'function') { const v = spec(S); return v ? v.clone() : V(); }
  if (Array.isArray(spec)) return V(spec[0], spec[1], spec[2]);
  return spec.clone();
}

function play(scene, opts){
  if (!HX || !HX.G) return;
  if (E.cur) finish(true, true);
  E.linger = null; E.wait = false;
  buildUI();
  const S = makeS(scene);
  const cur = { scene, S, i: -1, bt: 0, typeT: 0, dur: 0, t: 0, t0: performance.now(), skipping: 0, opts: opts || {}, done: false };
  E.cur = cur;
  for (const a of ACT) actReset(a);
  E.prevPos.copy(E.cam.position); E.prevQuat.copy(E.cam.quaternion); E.prevFov = E.cam.fov;
  HX.cine = { camera: E.cam, lockInput: scene.lock !== false, hideHud: scene.hud !== true, freezeWorld: scene.freeze !== false };
  UI.lbT = scene.letterbox === false ? 0 : 1;
  uiHint(scene.skip || 'beat');
  UI.hint.classList.add('on');
  if (scene.mood) Music.mood(scene.mood);
  if (scene.start) safe(scene.start, S);
  enterBeat(cur, 0);
}

function enterBeat(cur, i){
  const beats = cur.scene.beats, S = cur.S;
  // skip beats whose condition fails
  while (i < beats.length && beats[i].if && !safe(beats[i].if, S)) i++;
  if (i >= beats.length) { complete(cur); return; }
  const b = beats[i];
  cur.i = i; cur.bt = 0; cur.typeT = 0; cur.firedAt = 0; S.beat = b;
  // where the last shot ended (for blends)
  E.prevPos.copy(E.cam.position); E.prevQuat.copy(E.cam.quaternion); E.prevFov = E.cam.fov;
  // the line and how long it stays up
  cur.text = '';
  if (b.say) {
    cur.text = typeof b.say.text === 'function' ? (safe(b.say.text, S) || '') : b.say.text;
    cur.who = typeof b.say.who === 'function' ? (safe(b.say.who, S) || 0) : b.say.who;
    const n = cur.text.length;
    cur.dur = b.d || clamp(1.0 + n / 42 + n * 0.028, 1.5, 4.6);
  } else cur.dur = b.d || 2;
  // camera points are fixed now unless the shot follows something
  if (b.cam) {
    const c = b.cam;
    c._pts = c.path ? c.path.map(p => R(p, S)) : null;
    c._curve = c._pts && c._pts.length > 2 ? new THREE.CatmullRomCurve3(c._pts, false, 'centripetal', 0.5) : null;
  }
  if (b.act) for (const k in b.act) actSet(+k, b.act[k], S, cur);
  if (b.say) {
    const who = cur.who;
    for (let k = 0; k < 2; k++) {
      if (who === k || who === 'both') { ACT[k].talkT = cur.dur * 0.7; if (!(b.act && b.act[k] && b.act[k].expr)) expr(k, 'talk', Math.min(cur.dur, 2.5)); }
    }
  }
  if (b.title) { uiTitle(b.title); }
  if (b.place !== undefined) uiPlace(b.place);
  if (b.slow) HX.timeScale = b.slow; else if (b.slow === 0 || b.slow === 1) HX.timeScale = 1;
  if (b.sting) Music.sting(b.sting);
  if (b.mood) Music.mood(b.mood, b.moodFade);
  if (b.on) safe(b.on, S);
  if (!b.say) uiUnsay();
}

function pressScene(cur){
  if (cur.skipping) return;
  const sc = cur.scene;
  if ((performance.now() - cur.t0) / 1000 < (sc.minT === undefined ? 0.5 : sc.minT)) return;   // (wall clock: a key still held from play)
  if ((sc.skip || 'beat') === 'scene') { skipScene(); return; }
  const b = sc.beats[cur.i];
  if (b && b.noskip) return;
  // a line still typing shows in full; otherwise on to the next beat
  if (b && b.say && cur.typeT * 45 < cur.text.length) { cur.typeT = cur.text.length / 45 + 0.01; return; }
  if (b && b.title && cur.bt < 1.2) return;   // let the title land
  nextBeat(cur);
}
function nextBeat(cur){
  const b = cur.scene.beats[cur.i];
  if (b && b.at) for (const [t, fn] of b.at) if (t > cur.bt) safe(fn, cur.S);   // cues skipped over still happen
  if (b && b.leave) safe(b.leave, cur.S);
  enterBeat(cur, cur.i + 1);
}
function skipScene(){
  const cur = E.cur; if (!cur || cur.skipping) return;
  cur.skipping = 0.001;
  Music.sfx('whoosh');
}
function complete(cur){ finish(false); }

// end the scene: hand the camera back to the game
function finish(skipped, abort){
  const cur = E.cur; if (!cur) return;
  E.cur = null;
  HX.timeScale = 1;
  if (Music.ready) Music.ducking(1, 0);
  uiUnsay(); uiTitle(null); uiPlace(null);
  UI.hint.classList.remove('on');
  UI.lbT = 0;
  for (let k = 0; k < ACT.length; k++) actRelease(k);
  if (cur.scene.end) safe(cur.scene.end, cur.S, skipped, abort);
  if (!E.linger && !E.wait) HX.cine = null;
  if (skipped && !abort) UI.fadeV = 1;   // and fades back in from black
}
function stop(){ finish(true, true); E.linger = null; E.wait = false; HX.cine = null; UI.fadeV = 0; UI.lbT = 0; if (UI.wait) UI.wait.classList.remove('on'); }

// ---------------------------------------------------------------- per frame
function engineFrame(dt){
  const cur = E.cur;
  if (!cur) return;
  const G = HX.G;
  if (G.paused && !G.net) return;   // the pause menu stops the film too
  cur.t += dt; cur.S.t = cur.t;
  // holding the button skips the whole scene
  if ((IN.down || IN.padDown) && !cur.skipping) {
    IN.downT = (performance.now() - (IN.downAt || 0)) / 1000;
    if (IN.downT > 0.75 && (performance.now() - cur.t0) > 600 && (cur.scene.skip || 'beat') !== 'scene' && !cur.scene.noSkip) skipScene();
  }
  if (UI.ring) UI.ring.setAttribute('stroke-dashoffset', (50.3 * (1 - clamp((IN.down || IN.padDown) && IN.downT > 0.15 ? (IN.downT - 0.15) / 0.6 : 0, 0, 1))).toFixed(1));
  // also take the game's own "advance" presses (touch buttons, controllers)
  if (G.players.some(p => p && p.in && p.in.adv && !p.remote && !p.bot)) tap();
  if (cur.skipping) {
    cur.skipping += dt;
    UI.fadeV = Math.max(UI.fadeV, clamp(cur.skipping / 0.3, 0, 1));
    if (cur.skipping > 0.32) { finish(true); return; }
  }
  const b = cur.scene.beats[cur.i]; if (!b) return;
  cur.bt += dt; cur.typeT += dt;
  // cues at set times within the beat
  if (b.at) for (const [t, fn] of b.at) if (t > cur.bt - dt && t <= cur.bt) safe(fn, cur.S);
  // the fade for this beat
  if (!cur.skipping) {
    let f = 0;
    if (b.fadeIn) f = Math.max(f, 1 - clamp(cur.bt / b.fadeIn, 0, 1));
    if (b.fadeOut) f = Math.max(f, clamp((cur.bt - (cur.dur - b.fadeOut)) / b.fadeOut, 0, 1));
    if (!b.fadeIn && !b.fadeOut && UI.fadeV > 0) f = Math.max(0, UI.fadeV - dt * 2.5);
    UI.fadeV = f;
  }
  // the line types itself out, with a little voice
  if (b.say) {
    const who = cur.who, sp = who === 'both' ? 0 : who;
    const nm = who === 'both' ? cur.S.name(0) + ' & ' + cur.S.name(1) : cur.S.name(who);
    const shown = Math.floor(cur.typeT * 45);
    if (shown > (cur.lastShown || 0) && shown <= cur.text.length) { voiceBlip(cur.S, sp, cur.text, cur.lastShown || 0, shown); if (who === 'both') voiceBlip(cur.S, 1, cur.text, cur.lastShown || 0, shown); }
    cur.lastShown = shown;
    uiSay(who, nm, who === 'both' ? '#ffd23f' : cur.S.color(sp), cur.text, shown);
  } else cur.lastShown = 0;
  if (cur.scene.pose) safe(cur.scene.pose, cur.S, dt);
  if (b.cam) shoot(b, cur, dt);
  actFrame(dt, cur);
  if (cur.bt >= cur.dur && !b.hold) nextBeat(cur);
}

// where the camera is this frame
function shoot(b, cur, dt){
  const c = b.cam, S = cur.S;
  const u = clamp(cur.bt / Math.max(0.01, cur.dur), 0, 1), e = (EASE[c.ease] || EASE.io)(u);
  const pos = E.tmpA, look = E.tmpB;
  if (c.orbit) {
    const o = c.orbit, ctr = R(o.c, S), a = lerp(o.a0, o.a1, e), r = Array.isArray(o.r) ? lerp(o.r[0], o.r[1], e) : o.r, h = Array.isArray(o.h) ? lerp(o.h[0], o.h[1], e) : o.h;
    pos.set(ctr.x + Math.sin(a) * r, ctr.y + h, ctr.z + Math.cos(a) * r);
  } else {
    let pts = c._pts;
    if (c.follow && c.path) { pts = c.path.map(p => R(p, S)); c._curve = pts.length > 2 ? new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5) : null; }
    if (c._curve) c._curve.getPoint(e, pos);
    else if (pts && pts.length > 1) pos.lerpVectors(pts[0], pts[1], e);
    else if (pts && pts.length) pos.copy(pts[0]);
  }
  // look: one target, or from one to another
  if (Array.isArray(c.look) && c.look.length === 2 && !(typeof c.look[0] === 'number')) {
    const ea = (EASE[c.lookEase] || EASE.io)(u);
    look.copy(R(c.look[0], S)).lerp(R(c.look[1], S), ea);
  } else look.copy(R(c.look, S) || V());
  // a breath of hand-held drift (never shake)
  const dr = c.drift === undefined ? 0.012 : c.drift, t = cur.t;
  if (dr) { pos.x += Math.sin(t * 0.83) * dr; pos.y += Math.sin(t * 1.21 + 1.3) * dr * 0.6; pos.z += Math.cos(t * 0.67) * dr; }
  // no camera inside a wall: pull it in towards what it looks at
  if (c.clamp !== false) clampCam(look, pos);
  if (pos.y < 0.2) pos.y = 0.2;
  const fov = Array.isArray(c.fov) ? lerp(c.fov[0], c.fov[1], e) : (c.fov || 50);
  E.cam.position.copy(pos); E.cam.up.set(0, 1, 0); E.cam.lookAt(look);
  if (c.roll) E.cam.rotateZ(c.roll);
  E.cam.fov = fov;
  // a glide from the previous shot
  const bl = b.blend || 0;
  if (bl && cur.bt < bl) {
    const k = EASE.io(clamp(cur.bt / bl, 0, 1));
    E.tmpQ.copy(E.cam.quaternion);
    E.cam.position.lerpVectors(E.prevPos, pos, k);
    E.cam.quaternion.copy(E.prevQuat).slerp(E.tmpQ, k);
    E.cam.fov = lerp(E.prevFov, fov, k);
  }
  E.cam.updateProjectionMatrix();
  E.cam.updateMatrixWorld(true);
}
const cdir = { v: null };
function clampCam(look, pos){
  if (!HX.rayWorld) return;
  const d = cdir.v || (cdir.v = V());
  d.subVectors(pos, look); const len = d.length(); if (len < 0.05) return;
  d.divideScalar(len);
  const t = safe(HX.rayWorld, look, d, len);
  if (typeof t === 'number' && t < len - 0.02) pos.copy(look).addScaledVector(d, Math.max(0.3, t - 0.22));
}

// ================================================================ acting (glances, expressions, hops)
const ACT = [{}, {}];
function actReset(a){ Object.assign(a, { look: null, yaw: 0, cy: 0, tilt: 0, ct: 0, hx: 0, chx: 0, nodT: -1, hopT: -1, bounce: 0, talkT: 0, used: false }); }
function expr(i, e, secs){
  const p = HX.G.players[i]; if (!p) return;
  if (typeof HX.expr === 'function') safe(HX.expr, p.m, e, secs || 2);
  const a = ACT[i]; a.used = true;
  // body language too (and all of it when the faces module isn't there)
  if (e === 'happy') { a.tilt = 0.12 * (i ? -1 : 1); a.hx = -0.06; }
  else if (e === 'surprised') { a.hx = -0.2; a.tilt = 0; a.hopT = 0; a.hopH = 0.08; }
  else if (e === 'worried') { a.hx = 0.14; a.tilt = -0.1 * (i ? -1 : 1); }
  else if (e === 'angry') { a.hx = 0.1; a.tilt = 0; }
  else if (e === 'neutral') { a.hx = 0; a.tilt = 0; }
}
function actSet(i, o, S, cur){
  const a = ACT[i]; if (!a || !o) return;
  a.used = true;
  if ('look' in o) {
    a.look = o.look === 'p0' ? (() => S.head(0)) : o.look === 'p1' ? (() => S.head(1)) : o.look === 'other' ? (() => S.head(1 - i)) : o.look === 'cam' ? (() => E.cam.position.clone()) : o.look;
    const p = HX.G.players[i];
    if (p && typeof HX.lookAt === 'function') safe(HX.lookAt, p.m, a.look ? R(a.look, S) : null);
  }
  if (o.expr) expr(i, o.expr, o.secs || cur.dur + 0.5);
  if (o.tilt !== undefined) a.tilt = o.tilt;
  if (o.hx !== undefined) a.hx = o.hx;
  if (o.nod) a.nodT = 0;
  if (o.hop) { a.hopT = 0; a.hopH = typeof o.hop === 'number' ? o.hop : 0.3; }
  if (o.bounce !== undefined) a.bounce = o.bounce;
}
const actTmp = { v: null };
function actFrame(dt, cur){
  const G = HX.G;
  for (let i = 0; i < G.players.length && i < 2; i++) {
    const a = ACT[i], p = G.players[i]; if (!a.used || !p) continue;
    const m = p.m;
    // turn the head towards what they look at (in the model's own frame, so it works in the car too)
    let yaw = 0;
    if (a.look) {
      const tp = R(a.look, cur.S);
      if (tp) {
        m.group.updateWorldMatrix(true, false);
        const l = actTmp.v || (actTmp.v = V());
        l.copy(tp); m.group.worldToLocal(l);
        yaw = clamp(Math.atan2(-l.x, -(l.z + 0.05)), -1.15, 1.15);
      }
    }
    const k = 1 - Math.exp(-dt * 7);
    a.cy += (yaw - a.cy) * k; a.ct += (a.tilt - a.ct) * k; a.chx += (a.hx - a.chx) * k;
    let nod = 0;
    if (a.nodT >= 0) { a.nodT += dt; nod = Math.sin(a.nodT * Math.PI * 4) * 0.16 * Math.max(0, 1 - a.nodT / 0.7); if (a.nodT > 0.7) a.nodT = -1; }
    if (a.talkT > 0) { a.talkT -= dt; nod += Math.sin(cur.t * 13 + i) * 0.035; }
    m.head.rotation.y = a.cy; m.head.rotation.z = a.ct; m.head.rotation.x = a.chx + nod;
    // hops and bounces
    let y = 0;
    if (a.hopT >= 0) { a.hopT += dt; const h = a.hopH || 0.3, T = 0.25 + h; y = Math.sin(Math.PI * clamp(a.hopT / T, 0, 1)) * h; if (a.hopT > T) a.hopT = -1; }
    if (a.bounce) y += Math.abs(Math.sin(cur.t * 6.5 + i * 1.7)) * a.bounce;
    a.y = y;
    if (cur.scene.ownBodies) continue;   // the scene's pose() places the body itself
    m.body.position.y = y;
  }
}
function actRelease(i){
  const a = ACT[i], p = HX.G && HX.G.players[i];
  if (!p || !a.used) return;
  p.m.head.rotation.set(0, 0, 0);
  p.m.body.position.y = 0;
  if (typeof HX.lookAt === 'function') safe(HX.lookAt, p.m, null);
  a.used = false;
}

// ================================================================ music and ambience
const NOTE = (m) => 440 * Math.pow(2, (m - 69) / 12);
const Music = {
  ctx: null, want: 'none', inst: [], heat: 0, ambLvl: 0, ambWant: 0, duckV: 1, nextAmb: 0, ready: false,
  ensure(){
    if (this.ready) return true;
    const A = HX && HX.AC; if (!A || !A.ctx || !A.master) return false;
    try {
      const c = this.ctx = A.ctx;
      this.out = c.createGain(); this.out.gain.value = 1; this.out.connect(A.master);
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.006; comp.release.value = 0.25;
      comp.connect(this.out);
      // the score sits under the game's sounds
      this.bus = c.createGain(); this.bus.gain.value = 0.5;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7200; lp.Q.value = 0.4;
      this.bus.connect(lp); lp.connect(comp);
      this.duck = c.createGain(); this.duck.gain.value = 1; this.duck.connect(this.bus);
      this.fx = c.createGain(); this.fx.gain.value = 0.55; this.fx.connect(comp);
      // a small room
      this.verb = c.createConvolver(); this.verb.buffer = this.impulse(2.2, 2.8);
      this.verbIn = c.createGain(); this.verbIn.gain.value = 1;
      const vg = c.createGain(); vg.gain.value = 0.3;
      this.verbIn.connect(this.verb); this.verb.connect(vg); vg.connect(comp);
      // the city: a low rumble bed
      if (A.noise) {
        const src = c.createBufferSource(); src.buffer = A.noise; src.loop = true;
        const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380; f.Q.value = 0.3;
        const f2 = c.createBiquadFilter(); f2.type = 'highpass'; f2.frequency.value = 60;
        this.amb = c.createGain(); this.amb.gain.value = 0;
        src.connect(f); f.connect(f2); f2.connect(this.amb); this.amb.connect(comp); src.start();
      }
      this.ready = true;
      const w = this.want; this.want = null; this.mood(w, 0.8);
      return true;
    } catch (e) { this.ready = false; return false; }
  },
  impulse(sec, decay){
    const c = this.ctx, n = Math.floor(c.sampleRate * sec), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay); }
    return b;
  },
  // cross-fade to another mood
  mood(name, fade){
    if (name === undefined || name === null) return;
    if (!this.ready) { this.want = name; return; }
    if (this.want === name) return;
    this.want = name;
    const c = this.ctx, now = c.currentTime, f = fade === undefined ? 2.2 : fade;
    for (const it of this.inst) if (!it.dying) {
      it.dying = now + f + 0.1;
      it.g.gain.cancelScheduledValues(now); it.g.gain.setValueAtTime(it.g.gain.value, now); it.g.gain.linearRampToValueAtTime(0.0001, now + f);
    }
    const def = MOODS[name];
    if (!def) return;
    const g = c.createGain(); g.gain.value = 0.0001; g.connect(this.duck);
    g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(def.vol || 1, now + Math.max(0.05, f * 0.8));
    this.inst.push({ name, def, g, step: 0, next: now + 0.08, dying: 0 });
  },
  ducking(level, secs){
    if (!this.ready) return;
    const t = this.ctx.currentTime, g = this.duck.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(level, t + 0.25);
    if (secs) g.linearRampToValueAtTime(1, t + secs);
  },
  tick(dt){
    if (!this.ensure()) return;
    if (document.hidden) return;
    const c = this.ctx, now = c.currentTime;
    if (c.state !== 'running') return;
    for (const it of this.inst) {
      if (it.dying && now > it.dying) { it.dead = true; safe(() => it.g.disconnect()); continue; }
      const sd = 60 / it.def.bpm / 4;
      if (it.next < now - 0.2) it.next = now + 0.05;   // fell behind (a stall): carry on from now
      while (it.next < now + 0.3) {
        const s = it.step % 16, bar = Math.floor(it.step / 16);
        const sw = (it.def.swing && s % 4 === 2) ? sd * it.def.swing : 0;
        safe(() => it.def.play(it.g, s, bar, it.next + sw, sd, this));
        it.step++; it.next += sd;
      }
    }
    this.inst = this.inst.filter(it => !it.dead);
    // the city around you
    this.ambLvl += (this.ambWant - this.ambLvl) * (1 - Math.exp(-dt * 1.5));
    if (this.amb) this.amb.gain.setTargetAtTime(this.ambLvl * 0.05, now, 0.1);
    if (this.ambLvl > 0.25 && now > this.nextAmb) {
      this.nextAmb = now + 3 + Math.random() * 6;
      const r = Math.random();
      if (r < 0.55 && this.want !== 'chase' && this.want !== 'heist') this.bird(now);
      else if (r < 0.8) this.whoosh(now, 0.012 * this.ambLvl, 1.8);
      else this.horn(now);
    }
  },
  // ---- instruments (all quiet, rounded, no harsh edges)
  env(g, t, a, v, dur){ g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); },
  osc(dest, type, f, t, dur, v, o){
    const c = this.ctx, os = c.createOscillator(), g = c.createGain();
    os.type = type; os.frequency.setValueAtTime(f, t);
    if (o && o.slide) os.frequency.exponentialRampToValueAtTime(o.slide, t + (o.slideT || dur));
    if (o && o.detune) os.detune.value = o.detune;
    let last = os;
    if (o && o.lp) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.setValueAtTime(o.lp, t); if (o.lpTo) fl.frequency.exponentialRampToValueAtTime(o.lpTo, t + (o.lpT || dur)); fl.Q.value = o.q || 0.7; os.connect(fl); last = fl; }
    if (o && o.vib) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = o.vib; lg.gain.value = f * 0.012; l.connect(lg); lg.connect(os.frequency); l.start(t); l.stop(t + dur + 0.1); }
    last.connect(g); this.env(g, t, (o && o.a) || 0.006, v, dur); g.connect(dest);
    if (o && o.verb) { const s = c.createGain(); s.gain.value = o.verb; g.connect(s); s.connect(this.verbIn); }
    os.start(t); os.stop(t + dur + 0.05);
  },
  noiseHit(dest, t, dur, v, type, freq, q, a){
    const A = HX.AC; if (!A.noise) return;
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = A.noise; f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7;
    s.connect(f); f.connect(g); this.env(g, t, a || 0.002, v, dur); g.connect(dest);
    s.start(t, Math.random() * 0.6); s.stop(t + dur + 0.05);
  },
  keys(d, notes, t, dur, v){ for (const n of notes) { const f = NOTE(n); this.osc(d, 'sine', f, t, dur, v, { a: 0.008, verb: 0.4 }); this.osc(d, 'triangle', f * 2, t, dur * 0.35, v * 0.18, { a: 0.004 }); } },
  bell(d, n, t, dur, v){ const f = NOTE(n); this.osc(d, 'sine', f, t, dur, v, { a: 0.004, verb: 0.6 }); this.osc(d, 'sine', f * 4, t, dur * 0.25, v * 0.12, { a: 0.002 }); },
  bass(d, n, t, dur, v){ const f = NOTE(n); this.osc(d, 'triangle', f, t, dur, v, { a: 0.01, lp: 900 }); this.osc(d, 'sine', f, t, dur, v * 0.7, { a: 0.01 }); },
  pluck(d, n, t, v, dur){ this.osc(d, 'triangle', NOTE(n), t, dur || 0.22, v, { a: 0.003, lp: 2600, lpTo: 500, lpT: 0.18, verb: 0.3 }); },
  pad(d, notes, t, dur, v){ for (const n of notes) { for (const dt of [-7, 7]) this.osc(d, 'sawtooth', NOTE(n), t, dur, v, { a: Math.min(1.2, dur * 0.35), lp: 900, q: 0.4, detune: dt, verb: 0.5 }); } },
  brass(d, notes, t, dur, v){ for (const n of notes) for (const dt of [-6, 6]) this.osc(d, 'sawtooth', NOTE(n), t, dur, v, { a: 0.035, lp: 500, lpTo: 2200, lpT: 0.08, q: 0.6, detune: dt, verb: 0.35 }); },
  kick(d, t, v){ this.osc(d, 'sine', 125, t, 0.3, v, { a: 0.002, slide: 44, slideT: 0.18 }); },
  snare(d, t, v){ this.noiseHit(d, t, 0.16, v, 'bandpass', 1900, 0.7); this.osc(d, 'triangle', 190, t, 0.07, v * 0.5, { a: 0.001 }); },
  hat(d, t, v, open){ this.noiseHit(d, t, open ? 0.2 : 0.035, v, 'highpass', 7600, 0.6); },
  brush(d, t, v){ this.noiseHit(d, t, 0.22, v, 'bandpass', 3200, 0.5, 0.04); },
  ride(d, t, v){ this.noiseHit(d, t, 0.32, v, 'highpass', 5200, 0.9, 0.002); this.osc(d, 'sine', 3520, t, 0.25, v * 0.2, { a: 0.002 }); },
  wood(d, t, v, hi){ this.osc(d, 'triangle', hi ? 1560 : 1170, t, 0.05, v, { a: 0.001 }); },
  // ---- ambience
  bird(t){ const v = 0.012 * this.ambLvl, base = 2600 + Math.random() * 1400; for (let k = 0; k < 2 + (Math.random() * 3 | 0); k++) this.osc(this.fx, 'sine', base, t + k * 0.11, 0.08, v, { slide: base * 1.35, a: 0.004 }); },
  horn(t){ const v = 0.008 * this.ambLvl, f = 330 + Math.random() * 90; this.osc(this.fx, 'sawtooth', f, t, 0.32, v, { lp: 900, a: 0.02 }); this.osc(this.fx, 'sawtooth', f * 1.26, t, 0.32, v, { lp: 900, a: 0.02 }); },
  whoosh(t, v, dur){ this.noiseHit(this.fx, t, dur, v, 'bandpass', 520, 0.5, dur * 0.45); },
  // ---- stings and sound for the scenes
  sting(name){
    if (!this.ensure()) return;
    const c = this.ctx, t = c.currentTime + 0.03, d = this.fx;
    safe(() => {
      if (name === 'title') {
        this.ducking(0.25, 4);
        [60, 62, 64, 65, 67, 69, 71].forEach((n, k) => this.pluck(d, n + 12, t + k * 0.055, 0.07, 0.25));
        const T = t + 0.44;
        this.brass(d, [60, 64, 67, 72], T, 1.4, 0.032);
        this.bass(d, 36, T, 1.2, 0.2); this.kick(d, T, 0.35);
        this.noiseHit(d, T, 1.6, 0.05, 'highpass', 5000, 0.5, 0.03);
        [84, 88, 91, 96].forEach((n, k) => this.bell(d, n, T + 0.12 + k * 0.07, 1.2, 0.035));
        this.osc(d, 'sine', 500, T + 0.95, 0.35, 0.03, { slide: 1300, a: 0.03, vib: 7 });   // a slide whistle wink
      } else if (name === 'arrive') {
        this.ducking(0.45, 3);
        this.osc(d, 'sine', 73, t, 0.7, 0.22, { slide: 58 }); this.osc(d, 'sine', 73, t + 0.36, 0.9, 0.26, { slide: 55 });
        this.brass(d, [38, 45, 50], t + 0.36, 0.9, 0.03);
        this.noiseHit(d, t + 0.36, 0.9, 0.03, 'lowpass', 400, 0.5);
      } else if (name === 'reveal') {
        this.ducking(0.2, 5);
        [60, 64, 67, 71, 74, 76, 79, 83, 86, 88].forEach((n, k) => this.bell(d, n, t + k * 0.045, 1.6, 0.03));
        const T = t + 0.5;
        this.pad(d, [48, 55, 64, 67, 71], T, 3.2, 0.012);
        [72, 76, 79].forEach(n => this.osc(d, 'sine', NOTE(n), T, 2.8, 0.025, { a: 0.5, vib: 5.5, verb: 0.7 }));
        this.noiseHit(d, T, 2.2, 0.025, 'highpass', 6500, 0.5, 0.6);
        this.bass(d, 36, T, 2.4, 0.16);
      } else if (name === 'victory') {
        this.ducking(0.15, 4);
        [0, 0.12, 0.24].forEach(o => this.brass(d, [67], t + o, 0.1, 0.035));
        this.brass(d, [60, 64, 67, 72], t + 0.38, 0.45, 0.03);
        this.brass(d, [65, 69, 72, 77], t + 0.88, 0.22, 0.03);
        this.brass(d, [67, 71, 74, 79], t + 1.12, 0.22, 0.03);
        this.brass(d, [72, 76, 79, 84], t + 1.38, 1.6, 0.03);
        this.bass(d, 36, t + 1.38, 1.4, 0.2); this.kick(d, t + 1.38, 0.35); this.kick(d, t + 0.38, 0.25);
        this.noiseHit(d, t + 1.38, 1.8, 0.05, 'highpass', 5000, 0.5, 0.03);
        [84, 88, 91, 96, 100].forEach((n, k) => this.bell(d, n, t + 1.5 + k * 0.06, 1, 0.03));
      } else if (name === 'scratch') {
        this.ducking(0.0001, 0);
        this.noiseHit(d, t, 0.18, 0.05, 'bandpass', 1400, 2, 0.01);
        this.osc(d, 'triangle', 900, t, 0.18, 0.04, { slide: 220 });
      } else if (name === 'resume') {
        this.ducking(1, 0);
      } else if (name === 'thump') {
        this.kick(d, t, 0.3); this.noiseHit(d, t, 0.25, 0.05, 'lowpass', 300, 0.5);
      } else if (name === 'tension') {
        this.ducking(0.3, 3.5);
        this.pad(d, [50, 53, 56], t, 1.6, 0.012);
        this.osc(d, 'sine', 73, t, 1.2, 0.15, { slide: 55 });
      }
    });
  },
  sfx(name){
    if (!this.ensure()) return;
    const t = this.ctx.currentTime + 0.01, d = this.fx;
    safe(() => {
      if (name === 'whoosh') this.noiseHit(d, t, 0.45, 0.05, 'bandpass', 900, 0.6, 0.2);
      else if (name === 'ratchet') { for (let k = 0; k < 14; k++) this.wood(d, t + k * 0.075 + (k % 2) * 0.01, 0.03 + (k % 3) * 0.006, k % 2); }
      else if (name === 'clunk') { this.osc(d, 'sine', 95, t, 0.4, 0.25, { slide: 55 }); this.noiseHit(d, t, 0.25, 0.08, 'lowpass', 500, 0.6); }
      else if (name === 'creak') { this.osc(d, 'sawtooth', 140, t, 1.4, 0.018, { slide: 95, lp: 600, a: 0.2 }); }
      else if (name === 'coins') { for (let k = 0; k < 10; k++) this.bell(d, 88 + ((k * 5) % 9), t + k * 0.06 + Math.random() * 0.02, 0.3, 0.02); }
      else if (name === 'click') { this.wood(d, t, 0.05, 1); this.wood(d, t + 0.09, 0.05, 0); }
      else if (name === 'boing') { this.osc(d, 'sine', 220, t, 0.35, 0.05, { slide: 520, vib: 9 }); }
      else if (name === 'cheer') { for (let k = 0; k < 6; k++) this.osc(d, 'triangle', 520 + k * 90, t + k * 0.05, 0.12, 0.025, { slide: 900 + k * 120 }); }
    });
  }
};
// the moods: play(dest, step 0..15, bar, time, secondsPerStep, M)
const MOODS = {
  // cozy and jazzy: a ii-V-I in F, brushes, walking bass, Rhodes
  home: { bpm: 84, swing: 0.6, vol: 0.95, play(d, s, bar, t, sd, M){
    const C = [
      { b: [43, 46, 50, 47], v: [58, 62, 65, 69] }, { b: [48, 46, 45, 42], v: [58, 64, 69, 74] },
      { b: [41, 45, 48, 39], v: [57, 60, 64, 67] }, { b: [38, 41, 45, 44], v: [60, 65, 69, 76] }
    ], ch = C[bar % 4], nx = C[(bar + 1) % 4];
    if (s % 4 === 0) M.bass(d, ch.b[s / 4], t, sd * 3.6, 0.13);
    if (s === 0) M.keys(d, ch.v, t, sd * 7, 0.03);
    if (s === 6) M.keys(d, ch.v, t, sd * 2.2, 0.022);
    if (s === 14 && bar % 2 === 1) M.keys(d, nx.v, t, sd * 3, 0.02);
    if (s === 0 || s === 4 || s === 6 || s === 8 || s === 12 || s === 14) M.ride(d, t, s % 4 === 2 ? 0.006 : 0.009);
    if (s === 4 || s === 12) M.brush(d, t, 0.022);
    const mel = [{ 2: 72, 6: 74, 10: 77 }, { 0: 76, 6: 74, 8: 72 }, { 2: 69, 4: 72, 10: 76, 14: 74 }, { 0: 72, 8: 69 }][bar % 4];
    if (bar % 8 >= 4 && mel[s]) M.bell(d, mel[s], t, sd * 6, 0.022);
  } },
  // groovy: A minor funk, syncopated bass, clean drums, clavinet stabs
  drive: { bpm: 100, vol: 0.9, play(d, s, bar, t, sd, M){
    const C = [{ r: 45, v: [60, 64, 67, 71] }, { r: 50, v: [60, 64, 66, 69] }, { r: 41, v: [57, 60, 64, 69] }, { r: 40, v: [56, 59, 62, 68] }], ch = C[bar % 4];
    const B = { 0: [0, 2], 3: [12, 1], 4: [0, 1], 7: [10, 1], 8: [0, 2], 10: [7, 1], 11: [12, 1], 14: [10, 1], 15: [7, 1] };
    if (B[s]) M.bass(d, ch.r - 12 + B[s][0], t, sd * B[s][1] * 0.9, 0.15);
    if (s === 0 || s === 7 || s === 10) M.kick(d, t, 0.2);
    if (s === 4 || s === 12) M.snare(d, t, 0.06);
    if (s % 2 === 0) M.hat(d, t, s === 14 ? 0.012 : 0.016, s === 14); else if (s % 4 === 3) M.hat(d, t, 0.006);
    if (s === 3 || s === 6 || s === 11) M.osc(d, 'triangle', NOTE(ch.v[1] + 12), t, 0.12, 0.018, { lp: 2400, lpTo: 600 }), M.osc(d, 'triangle', NOTE(ch.v[3]), t, 0.12, 0.018, { lp: 2400, lpTo: 600 });
    if (s === 0 && bar % 2 === 0) M.pad(d, ch.v, t, sd * 30, 0.006);
  } },
  // tense: D minor, pizzicato sneak, a ticking clock; louder after the alarm
  heist: { bpm: 108, vol: 0.9, play(d, s, bar, t, sd, M){
    const hot = !!(HX.G && HX.G.alarm);
    const C = [{ r: 38, v: [62, 65, 69] }, { r: 38, v: [62, 65, 69] }, { r: 34, v: [62, 65, 70] }, { r: 33, v: [61, 64, 67] }], ch = C[bar % 4];
    if (hot ? s % 2 === 0 : s % 4 === 0) M.bass(d, ch.r, t, sd * 1.5, hot ? 0.14 : 0.12);
    const pz = bar % 4 === 3 ? { 0: 61, 3: 64, 6: 67, 8: 69, 11: 67, 14: 64 } : bar % 2 ? { 0: 65, 3: 69, 6: 68, 8: 69, 11: 72, 14: 70 } : { 0: 62, 3: 65, 6: 64, 8: 62, 11: 61, 14: 62 };
    if (pz[s]) M.pluck(d, pz[s], t, hot ? 0.045 : 0.04);
    if (!hot && s % 4 === 0) M.wood(d, t, 0.018, s % 8 === 0);
    if (s === 0) M.pad(d, ch.v.map(n => n - 12), t, sd * 16, 0.006);
    if (hot) {
      if (s === 0 || s === 8 || s === 11) M.kick(d, t, 0.2);
      if (s === 4 || s === 12) M.snare(d, t, 0.045);
      M.hat(d, t, s % 4 === 2 ? 0.012 : 0.006);
      if (s % 2 === 1) M.osc(d, 'sawtooth', NOTE(ch.v[0]), t, sd * 0.8, 0.006, { lp: 1400, q: 0.5 });
    }
  } },
  // driving: E minor at 138, four on the floor, arpeggios, brass hits
  chase: { bpm: 138, vol: 0.85, play(d, s, bar, t, sd, M){
    const C = [{ r: 40, v: [64, 67, 71] }, { r: 36, v: [64, 67, 72] }, { r: 38, v: [62, 66, 69] }, { r: 35, v: [63, 66, 69] }], ch = C[bar % 4];
    if (s % 2 === 0) M.bass(d, ch.r + (s % 4 === 2 ? 12 : 0), t, sd * 1.5, 0.13);
    if (s % 4 === 0) M.kick(d, t, 0.22);
    if (s === 4 || s === 12) M.snare(d, t, 0.06);
    if (s % 2 === 1) M.hat(d, t, 0.013);
    M.pluck(d, ch.v[s % 3] + (((s >> 2) % 2) ? 12 : 0), t, 0.022, 0.15);
    if (s === 0) M.pad(d, ch.v, t, sd * 16, 0.006);
    if (s === 0 && bar % 4 === 0) M.brass(d, ch.v, t, 0.35, 0.018);
    if (s === 14 && bar % 4 === 3) M.brass(d, [71, 75, 78], t, 0.25, 0.016);
  } },
  // the win: warm C major with bells
  victory: { bpm: 112, vol: 0.9, play(d, s, bar, t, sd, M){
    const C = [{ r: 36, v: [60, 64, 67, 72], m: [76, 79, 84, 79] }, { r: 45, v: [60, 64, 69], m: [76, 72, 69, 72] }, { r: 41, v: [60, 65, 69], m: [77, 81, 84, 81] }, { r: 43, v: [59, 62, 67, 71], m: [79, 74, 71, 74] }], ch = C[bar % 4];
    if (s % 4 === 0) M.bass(d, ch.r - (ch.r > 40 ? 12 : 0), t, sd * 3.4, 0.13);
    if (s === 10) M.bass(d, ch.r - (ch.r > 40 ? 12 : 0) + 7, t, sd * 1.5, 0.1);
    if (s === 0) M.keys(d, ch.v, t, sd * 6, 0.026);
    if (s === 6 || s === 10) M.keys(d, ch.v, t, sd * 2, 0.018);
    if (s % 2 === 0) M.hat(d, t, 0.01);
    if (s === 0 || s === 8) M.kick(d, t, 0.14);
    if (s === 4 || s === 12) M.snare(d, t, 0.03);
    if (s % 4 === 0) M.bell(d, ch.m[s / 4], t, sd * 4, 0.018);
  } }
};
const VOICE = { squirrel: 640, panda: 300, shepherd: 380, jack: 560, bear: 240, cat: 520, duck: 430 };
function voiceBlip(S, i, text, from, to){
  if (!Music.ready) return;
  const p = HX.G.players[i]; if (!p) return;
  const base = VOICE[(HX.CHARS[p.ch] || {}).id] || 440;
  for (let k = from; k < to; k++) {
    const ch = text.charCodeAt(k);
    if (k % 3 || !/[a-z0-9]/i.test(text[k])) continue;
    const f = base * (1 + (((ch * 7) % 5) - 2) * 0.05);
    const t = Music.ctx.currentTime + 0.01;
    Music.osc(Music.fx, (HX.CHARS[p.ch] || {}).id === 'duck' ? 'sawtooth' : 'triangle', f, t, 0.07, 0.022, { slide: f * 0.88, lp: 1800, a: 0.006 });
  }
}

// the mood follows the mission
function moodFor(step){
  const G = HX.G;
  switch (step) {
    case 'intro': case 'car': case 'stash': return 'home';
    case 'drive': case 'home': return 'drive';
    case 'enter': case 'holdup': case 'vault': case 'escape': return 'heist';
    case 'lose': return 'chase';
    case 'done': return 'victory';
  }
  return G && G.alarm ? 'heist' : 'home';
}

// ================================================================ helpers for the scenes
function findVaultRig(){
  // the core's own vault door (when the interiors module doesn't make one): a group near the vault wall
  if (E.vaultRig !== undefined) return E.vaultRig;
  let rig = null;
  safe(() => HX.scene.children.forEach(o => {
    if (!rig && o.type === 'Group' && Math.abs(o.position.x - 92) < 0.2 && Math.abs(o.position.z + 33.1) < 0.2) rig = o;
  }));
  let wheel = null;
  if (rig) rig.children.forEach(ch => { if (ch.geometry && ch.geometry.type === 'TorusGeometry') wheel = ch; });
  E.vaultRig = rig ? { rig, wheel } : null;
  return E.vaultRig;
}
function findTV(){
  if (E.tv !== undefined) return E.tv;
  let tv = null;
  safe(() => HX.scene.children.forEach(o => {
    if (!tv && o.isMesh && Math.abs(o.position.x + 91) < 0.3 && Math.abs(o.position.y - 1.3) < 0.3 && Math.abs(o.position.z - 76.6) < 0.3 && o.scale.x > 1.5) tv = o;
  }));
  E.tv = tv;
  return tv;
}
// the evening news on the TV: the bank's vault is full
const NEWS = { cv: null, tex: null, mesh: null, t: 0 };
function newsOn(){
  const tv = findTV();
  if (!tv) return;
  if (!NEWS.mesh) {
    NEWS.cv = document.createElement('canvas'); NEWS.cv.width = 512; NEWS.cv.height = 268;
    NEWS.tex = new THREE.CanvasTexture(NEWS.cv);
    if (THREE.sRGBEncoding && HX.renderer && HX.renderer.outputEncoding === THREE.sRGBEncoding) NEWS.tex.encoding = THREE.sRGBEncoding;
    NEWS.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: NEWS.tex, toneMapped: false }));
    NEWS.mesh.position.set(tv.position.x, tv.position.y, tv.position.z + tv.scale.z / 2 + 0.012);
    NEWS.mesh.scale.set(tv.scale.x * 0.94, tv.scale.y * 0.9, 1);
  }
  HX.scene.add(NEWS.mesh); NEWS.t = 0; newsDraw(0);
}
function newsOff(){ if (NEWS.mesh && NEWS.mesh.parent) NEWS.mesh.parent.remove(NEWS.mesh); }
function newsDraw(t){
  const x = NEWS.cv.getContext('2d'), W = 512, H = 268;
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1d3f78'); g.addColorStop(1, '#0d1f3f');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // a big gold acorn on a stack of coins
  x.save(); x.translate(380, 120);
  x.fillStyle = '#c8962a'; for (let k = 0; k < 5; k++) { x.beginPath(); x.ellipse(0, 56 - k * 9, 58, 14, 0, 0, Math.PI * 2); x.fill(); x.fillStyle = k % 2 ? '#c8962a' : '#e8b83a'; }
  x.fillStyle = '#ffd23f'; x.beginPath(); x.ellipse(0, -2, 34, 40, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#8a5a24'; x.beginPath(); x.ellipse(0, -30, 42, 18, 0, Math.PI, 0); x.fill(); x.fillRect(-4, -58, 8, 16);
  x.fillStyle = 'rgba(255,255,255,.5)'; x.beginPath(); x.ellipse(-12, 0, 7, 14, -0.3, 0, Math.PI * 2); x.fill();
  x.restore();
  x.fillStyle = '#e02a2a'; x.fillRect(18, 22, 150, 34);
  x.fillStyle = '#fff'; x.font = 'bold 24px system-ui,sans-serif'; x.fillText('BREAKING', 30, 48);
  x.fillStyle = '#ffd23f'; x.font = 'bold 40px system-ui,sans-serif'; x.fillText('ACORN BANK', 20, 104);
  x.fillStyle = '#fff'; x.font = 'bold 26px system-ui,sans-serif'; x.fillText('VAULT HITS', 22, 142); x.fillText('RECORD HIGH', 22, 174);
  x.fillStyle = '#ffd23f'; x.fillRect(0, H - 44, W, 44);
  x.fillStyle = '#10213f'; x.font = 'bold 22px system-ui,sans-serif';
  const tick = '1,000,000 ACORNS IN ONE VAULT  •  BANK MANAGER: "TOTALLY SAFE"  •  GUARDS ON LUNCH BREAK  •  ';
  const w = x.measureText(tick).width, off = (t * 70) % w;
  x.fillText(tick + tick, -off, H - 15);
  NEWS.tex.needsUpdate = true;
}

// ---- posing the crew on the couch (the opening)
function couchPose(S, dt, standK){
  const G = HX.G, H = HX.HOME;
  G.players.forEach((p, i) => {
    if (i > 1) return;
    const m = p.m, seat = H.couch[i], a = ACT[i];
    const k = EASE.io(clamp(standK || 0, 0, 1));
    m.group.position.set(seat.x + (i ? 0.15 : -0.15) * k, lerp(0.32, 0, k), seat.z - 0.75 * k);
    m.group.rotation.set(0, (i ? -0.25 : 0.25) * k, 0);
    const br = Math.sin(S.t * 2.1 + i * 1.7) * 0.012;
    m.body.position.y = br + (a.y || 0);
    m.body.rotation.x = 0;
    m.feet.forEach(ft => { ft.position.z = lerp(-0.32, -0.06, k); ft.position.y = lerp(0.1, 0.09, k); });
    // a lazy tail
    if (m.segs) m.segs.forEach((s, j) => { const b = s.userData.base, tt = s.userData.t || 0; if (b) s.position.set(b.x + Math.sin(S.t * 1.6 - j * 0.45) * 0.05 * tt, b.y, b.z); });
    // arms down in the lap (no blasters) until they stand up and grab them
    const armed = S.data.armed;
    if (m.gunRig) { m.gunRig.rotation.x = lerp(m.gunRig.rotation.x, armed ? 0 : -0.95, 1 - Math.exp(-dt * 6)); m.gunRig.rotation.z = 0; m.gunRig.position.z = -0.32; }
    if (S.data.gunVis) S.data.gunVis.forEach(gv => { if (gv.m === m) gv.g.visible = armed ? gv.v : false; });
    if (window.HeistChars && typeof window.HeistChars.animate === 'function' && p.anim) safe(() => window.HeistChars.animate(m, p.anim, { spd: 0, air: false, pitch: 0, dt }));
  });
}
function hideGuns(S){
  S.data.gunVis = [];
  for (const p of HX.G.players) {
    const all = [].concat(p.m.guns || [], (p.m.off && p.m.off.guns) || []);
    for (const g of all) S.data.gunVis.push({ m: p.m, g, v: g.visible });
  }
}
function restoreGuns(S){ if (S.data.gunVis) for (const gv of S.data.gunVis) gv.g.visible = gv.v; S.data.gunVis = null; }

// ================================================================ the scenes
const H = () => HX.HOME, B = () => HX.BANK;
const P3 = (x, y, z) => () => V(x, y, z);

// ---- the opening: broke on the couch, a plan, a title
function introScene(done){
  const hc = (i) => H().couch[i];
  const cx = () => (hc(0).x + hc(1).x) / 2, cz = () => hc(0).z;
  const two = (dy) => (S) => S.mid(S.head(0), S.head(1)).add(V(0, dy || 0, 0));
  const front = (i, dx, dy, dz) => () => V(hc(i).x + dx, 1.55 + dy, hc(i).z - dz);   // in front of a seat
  const hd = (i, dy) => (S) => S.head(i, dy);
  const door = () => V(-85, 1.6, H().z0);
  return {
    id: 'intro', skip: 'beat', freeze: true, mood: 'home', ownBodies: true, minT: 0.4,
    start(S){
      const G = HX.G;
      hideGuns(S);
      S.data.stand = 0; S.data.armed = false;
      if (typeof HX.setTimeOfDay === 'function') safe(HX.setTimeOfDay, 18.2, 48);
      newsOn();
      Music.ambWant = 1;
      UI.fadeV = 1;
      for (const p of G.players) p.m.group.rotation.set(0, 0, 0);
    },
    pose(S, dt){
      if (S.data.standing) S.data.stand = Math.min(1, S.data.stand + dt * 1.6);
      couchPose(S, dt, S.data.stand);
      if (NEWS.mesh && NEWS.mesh.parent) { NEWS.t += dt; if ((NEWS.f = (NEWS.f || 0) + 1) % 3 === 0) newsDraw(NEWS.t); }
    },
    end(S, skipped, abort){
      newsOff();
      restoreGuns(S);
      for (const p of HX.G.players) { if (p.m.gunRig) p.m.gunRig.rotation.set(0, 0, 0); p.m.body.position.y = 0; p.m.feet.forEach(ft => { ft.position.z = -0.06; ft.position.y = 0.09; }); }
      Music.ambWant = 1;
      if (abort) return;
      if (HX.G.step !== 'intro') return;
      if (HX.G.host === false) { if (skipped && HX.netSend) safe(() => HX.netSend({ t: 'act', k: 'skipIntro' })); E.wait = true; UI.wait.classList.add('on'); HX.cine = { camera: E.cam, lockInput: true, hideHud: true, freezeWorld: true }; return; }
      endOnce(done);
    },
    beats: [
      // 1. the city at golden hour, gliding down to the crew's street
      { d: 8.2, fadeIn: 1.4, place: { title: 'Maple Street, Nutville', sub: 'Friday, 6:12 pm. Rent is due.' },
        cam: { path: [[-8, 64, 30], [-42, 44, 44], [-70, 20, 56], [-83.5, 4.6, 62.5]], look: [() => V(-70, 0, 80), () => V(-85, 1.5, 76)], fov: [52, 46], ease: 'sine', drift: 0, clamp: false },
        on(){ Music.ambWant = 1; }, at: [[6.6, () => uiPlace(null)]] },
      // 2. inside: the two-shot from the TV
      { say: { who: 0, text: 'Okay. Good news, or bad news?' }, fadeIn: 0.35,
        cam: { path: [() => V(cx(), 1.72, H().couch[0].z - 3.5), () => V(cx(), 1.62, H().couch[0].z - 3.0)], look: two(-0.18), fov: 44 },
        act: { 0: { look: 'p1', expr: 'talk' }, 1: { look: 'p0', expr: 'neutral' } },
        place: null, on(){ Music.ambWant = 0.35; } },
      { say: { who: 1, text: "...There's good news?" },
        cam: { path: [front(1, -0.55, 0, 2.3), front(1, -0.5, -0.02, 2.15)], look: hd(1, -0.12), fov: 36 },
        act: { 1: { look: 'p0', expr: 'surprised', hx: -0.1 } } },
      { say: { who: 0, text: "No. Rent's due Friday." },
        cam: { path: [front(0, 0.55, 0, 2.3), front(0, 0.5, -0.02, 2.15)], look: hd(0, -0.12), fov: 36 },
        act: { 0: { look: 'p1', expr: 'worried', tilt: 0.14 } } },
      // over the shoulder
      { say: { who: 1, text: "And the acorn jar's been empty since Tuesday." },
        cam: { path: [() => V(hc(0).x - 1.05, 1.8, hc(0).z - 0.85), () => V(hc(0).x - 1.0, 1.78, hc(0).z - 0.98)], look: hd(1, -0.08), fov: 40 },
        act: { 1: { look: 'p0', expr: 'worried' }, 0: { look: 'p1' } } },
      { say: { who: 0, text: 'I ate the last one. It was stale. I regret nothing.' },
        cam: { path: [() => V(hc(1).x + 1.05, 1.8, hc(1).z - 0.85), () => V(hc(1).x + 1.0, 1.78, hc(1).z - 0.98)], look: hd(0, -0.08), fov: 40 },
        act: { 0: { look: 'p1', expr: 'happy', nod: true, hx: -0.12 } } },
      // the wide, and a terrible idea
      { say: { who: 1, text: 'We could always... get jobs?' },
        cam: { path: [() => V(hc(0).x - 3.4, 2.3, hc(0).z - 3.1), () => V(hc(0).x - 3.2, 2.2, hc(0).z - 2.9)], look: two(-0.35), fov: 42, drift: 0.006 },
        act: { 1: { look: 'p0', expr: 'worried', tilt: -0.12 }, 0: { look: 'p1', expr: 'neutral' } } },
      { d: 1.1, sting: 'scratch',
        cam: { path: [() => V(cx(), 1.45, cz() - 3.6)], look: two(-0.3), fov: 38, drift: 0 },
        act: { 0: { look: 'cam', expr: 'neutral', hx: 0 }, 1: { look: 'cam', expr: 'neutral', hx: 0 } } },
      { say: { who: 'both', text: 'Nah.' }, d: 1.5,
        cam: { path: [() => V(cx(), 1.45, cz() - 3.6), () => V(cx(), 1.43, cz() - 3.35)], look: two(-0.3), fov: 38, drift: 0 },
        act: { 0: { look: 'cam', expr: 'happy', nod: true }, 1: { look: 'cam', expr: 'happy', nod: true } },
        on(){ Music.sting('resume'); } },
      // the TV: the bank's vault is on the news
      { say: { who: 0, text: 'You know who has a whole vault full of acorns?' },
        cam: { path: [() => V(hc(0).x - 0.5, 2.05, cz() + 0.75), () => V(hc(0).x - 0.4, 2.0, cz() + 0.6)], look: [() => V(-91, 1.2, 76.6), () => V(-91.2, 1.25, 76.6)], fov: [44, 38], drift: 0.004 },
        act: { 0: { look: () => V(-91, 1.3, 76.6), expr: 'happy', hx: 0 }, 1: { look: () => V(-91, 1.3, 76.6), expr: 'neutral' } },
        sting: 'tension' },
      { say: { who: 1, text: '...The Acorn Bank?' },
        cam: { path: [front(1, -0.5, -0.03, 2.3), front(1, -0.45, -0.05, 1.95)], look: hd(1, -0.08), fov: [36, 32] },
        act: { 1: { look: 'p0', expr: 'surprised' } } },
      { say: { who: 0, text: 'The Acorn Bank.' },
        cam: { path: [front(0, 0.5, -0.03, 2.3), front(0, 0.45, -0.05, 1.95)], look: hd(0, -0.08), fov: [36, 32] },
        act: { 0: { look: 'p1', expr: 'happy', nod: true, tilt: 0.16 } } },
      { say: { who: 1, text: 'Okay. In and out. Nobody gets hurt.' },
        cam: { path: [() => V(cx() + 2.0, 1.45, cz() - 3.0), () => V(cx() + 1.7, 1.42, cz() - 2.8)], look: two(-0.25), fov: 42 },
        act: { 1: { look: 'p0', expr: 'happy', nod: true, tilt: 0 }, 0: { look: 'p1', expr: 'happy' } } },
      // the decision: up off the couch, blasters in paw (low angle)
      { say: { who: 0, text: "Grab your blaster. The car's in the driveway." },
        cam: { path: [() => V(cx() + 0.2, 0.55, cz() - 3.2), () => V(cx() + 0.1, 0.5, cz() - 2.9)], look: two(-0.1), fov: [46, 42], drift: 0.004 },
        act: { 0: { look: 'cam', expr: 'happy', hop: 0.3, tilt: 0 }, 1: { look: 'cam', expr: 'happy', tilt: 0 } },
        on(S){ S.data.standing = true; Music.sfx('whoosh'); },
        at: [[0.55, (S) => { S.data.armed = true; Music.sfx('click'); if (HX.sfx && HX.sfx.reload) safe(HX.sfx.reload); }], [0.6, () => { ACT[1].hopT = 0; ACT[1].hopH = 0.25; }]] },
      // the title, over the house at dusk
      { d: 4.2, noskip: false, sting: 'title', blend: 0, fadeOut: 0.9,
        title: { kicker: 'MISSION 1', title: 'THE ACORN BANK JOB', sub: 'Squirrel Heist' },
        cam: { path: [() => V(-79.5, 1.4, H().z0 - 14.5), () => V(-79, 3.2, H().z0 - 17.5)], look: () => V(-88.5, 3.4, H().z0 + 3), fov: [50, 46], ease: 'out', drift: 0, clamp: false },
        on(){ Music.ambWant = 1; } }
    ]
  };
}
// ---- the opening on your own (solo): Bogo talks it over with nobody
const SOLO_ENTER = [
  [0, 'Okay. Act natural. Natural.', 0, ''],
  [0, 'In and out. Easy. Probably.', 0, ''],
  [0, 'Masks on. ...I don\'t have a mask.', 0, ''],
  [0, 'Nobody panics. Especially me.', 0, '']
];
function soloIntroScene(done){
  const hc = (i) => H().couch[i];
  const front = (dx, dy, dz) => () => V(hc(0).x + dx, 1.55 + dy, hc(0).z - dz);
  const hd = (dy) => (S) => S.head(0, dy);
  const tv = () => V(-91, 1.3, 76.6);
  const base = introScene(done);
  return Object.assign({}, base, {
    id: 'intro',
    beats: [
      base.beats[0],
      { say: { who: 0, text: 'Okay, me. Good news, or bad news?' }, fadeIn: 0.35,
        cam: { path: [front(0.1, 0.12, 3.2), front(0.05, 0.08, 2.8)], look: hd(-0.15), fov: 42 },
        act: { 0: { look: 'cam', expr: 'talk' } }, place: null, on(){ Music.ambWant = 0.35; } },
      { say: { who: 0, text: "Bad news. Rent's due Friday." },
        cam: { path: [front(0.55, 0, 2.3), front(0.5, -0.02, 2.15)], look: hd(-0.12), fov: 36 },
        act: { 0: { look: tv, expr: 'worried', tilt: 0.14 } } },
      { say: { who: 0, text: "And the acorn jar's been empty since Tuesday." },
        cam: { path: [() => V(hc(0).x + 1.05, 1.8, hc(0).z - 0.85), () => V(hc(0).x + 1.0, 1.78, hc(0).z - 0.98)], look: hd(-0.08), fov: 40 },
        act: { 0: { look: 'cam', expr: 'worried' } } },
      { say: { who: 0, text: 'I ate the last one. It was stale. I regret nothing.' },
        cam: { path: [front(-0.5, 0, 2.3), front(-0.45, -0.02, 2.1)], look: hd(-0.1), fov: 38 },
        act: { 0: { look: 'cam', expr: 'happy', nod: true, hx: -0.12 } } },
      { say: { who: 0, text: 'I could always... get a job?' },
        cam: { path: [() => V(hc(0).x - 2.4, 2.1, hc(0).z - 2.6), () => V(hc(0).x - 2.2, 2.0, hc(0).z - 2.4)], look: hd(-0.3), fov: 42, drift: 0.006 },
        act: { 0: { look: 'cam', expr: 'worried', tilt: -0.12 } } },
      { d: 1.1, sting: 'scratch', cam: { path: [front(0, -0.1, 3.0)], look: hd(-0.2), fov: 38, drift: 0 }, act: { 0: { look: 'cam', expr: 'neutral', hx: 0 } } },
      { say: { who: 0, text: 'Nah.' }, d: 1.5,
        cam: { path: [front(0, -0.1, 3.0), front(0, -0.12, 2.75)], look: hd(-0.2), fov: 38, drift: 0 },
        act: { 0: { look: 'cam', expr: 'happy', nod: true } }, on(){ Music.sting('resume'); } },
      { say: { who: 0, text: 'You know who has a whole vault full of acorns?' },
        cam: { path: [() => V(hc(0).x - 0.5, 2.05, hc(0).z + 0.75), () => V(hc(0).x - 0.4, 2.0, hc(0).z + 0.6)], look: [() => V(-91, 1.2, 76.6), () => V(-91.2, 1.25, 76.6)], fov: [40, 36] },
        act: { 0: { look: tv, expr: 'happy', hx: 0 } }, sting: 'tension' },
      { say: { who: 0, text: 'The Acorn Bank.' },
        cam: { path: [front(0.5, -0.03, 2.3), front(0.45, -0.05, 1.95)], look: hd(-0.08), fov: [36, 32] },
        act: { 0: { look: 'cam', expr: 'happy', nod: true, tilt: 0.16 } } },
      { say: { who: 0, text: 'In and out. Nobody gets hurt. Not even me.' },
        cam: { path: [front(1.6, -0.1, 2.9), front(1.4, -0.12, 2.7)], look: hd(-0.25), fov: 42 },
        act: { 0: { look: 'cam', expr: 'happy', tilt: 0 } } },
      { say: { who: 0, text: "Blaster. Car. Driveway. Let's go." },
        cam: { path: [() => V(hc(0).x + 0.2, 0.55, hc(0).z - 3.2), () => V(hc(0).x + 0.1, 0.5, hc(0).z - 2.9)], look: hd(-0.1), fov: [46, 42], drift: 0.004 },
        act: { 0: { look: 'cam', expr: 'happy', hop: 0.3, tilt: 0 } },
        on(S){ S.data.standing = true; Music.sfx('whoosh'); },
        at: [[0.55, (S) => { S.data.armed = true; Music.sfx('click'); if (HX.sfx && HX.sfx.reload) safe(HX.sfx.reload); }]] },
      base.beats[base.beats.length - 1]
    ]
  });
}
let introDone = null;
function endOnce(done){
  if (!done || introDone === done) return;
  introDone = done;
  safe(done);
}

// ---- arriving at the bank (step 'enter')
function enterScene(){
  const door = () => V(B().door.x, 1.6, B().door.z);
  const lines = [
    [0, 'Okay. Act natural.', 1, "I'm always natural."],
    [1, 'Remember: in and out.', 0, 'And maybe a little bit of all around.'],
    [0, 'Masks on.', 1, "...We don't have masks."],
    [1, 'Nobody panics. Especially me.', 0, '']
  ];
  return {
    id: 'enter', skip: 'scene', freeze: true, minT: 0.7,
    start(S){
      const G = HX.G;
      // on your own: talking to yourself (a second line only if there's someone to say it)
      const L = G.players.length < 2 ? SOLO_ENTER[G.players[0].ch % SOLO_ENTER.length] : lines[(G.players[0].ch + G.players[1].ch * 3) % lines.length];
      S.data.L = L;
      S.data.inCar = G.players.filter(p => p.car === G.car).length;
    },
    beats: [
      // the bank across the street
      { d: 2.1, sting: 'arrive', fadeIn: 0.3,
        cam: { path: [() => V(B().lot.x - 14.5, 4.6, B().lot.z - 14), () => V(B().lot.x - 13.5, 4.0, B().lot.z - 11)], look: [() => V(B().lot.x + 3.5, 2.9, B().lot.z - 1.5), () => V(B().lot.x + 4, 2.7, B().lot.z)], fov: 50, ease: 'sine', clamp: false } },
      // low on the getaway car
      { d: 1.5, if: () => !!HX.G.car,
        cam: { path: [(S) => S.carPt(3.4, -1.9, 0.35), (S) => S.carPt(2.7, -1.5, 0.3)], look: (S) => S.carPt(0.2, 0, 0.95), fov: [44, 40], drift: 0.004 } },
      // the crew exchange a look
      { d: 1.3, if: (S) => S.data.inCar === 2,
        cam: { path: [(S) => S.carPt(2.6, 0, 1.55), (S) => S.carPt(2.35, 0, 1.5)], look: (S) => S.mid(S.head(0), S.head(1)), fov: 40, follow: true },
        act: { 0: { look: 'p1', expr: 'worried' }, 1: { look: 'p0', expr: 'neutral' } } },
      // a close-up one-liner
      { say: { who: (S) => S.data.L[0], text: (S) => S.data.L[1] }, d: 1.6,
        cam: { path: [(S) => closeUp(S, S.data.L[0], 1.95), (S) => closeUp(S, S.data.L[0], 1.75)], look: (S) => S.head(S.data.L[0], -0.08), fov: 34, follow: true },
        act: { 0: { look: 'other' }, 1: { look: 'other' } } },
      { say: { who: (S) => S.data.L[2], text: (S) => S.data.L[3] }, d: 1.5, if: (S) => !!S.data.L[3], on(S){ actSet(S.data.L[2], { expr: 'happy', nod: true }, S, E.cur); },
        cam: { path: [(S) => closeUp(S, S.data.L[2], 1.95), (S) => closeUp(S, S.data.L[2], 1.75)], look: (S) => S.head(S.data.L[2], -0.08), fov: 34, follow: true } },
      // the doors, from where they sit
      { d: 1.5, fadeOut: 0.3,
        cam: { path: [(S) => povPt(S, 1.9, 2.05), (S) => povPt(S, 1.2, 1.95)], look: [() => V(B().door.x, 1.7, B().door.z), () => V(B().door.x, 1.9, B().door.z)], fov: [46, 38], follow: true, clamp: false },
        act: { 0: { look: door, expr: 'neutral' }, 1: { look: door, expr: 'neutral' } } }
    ]
  };
}
// behind the crew's heads, looking at the bank's door (their point of view)
function povPt(S, back, up){
  const c = HX.G.car, d = HX.BANK.door;
  const o = c ? c.pos : HX.BANK.lot;
  const dx = d.x - o.x, dz = d.z - o.z, l = Math.hypot(dx, dz) || 1;
  return V(o.x - dx / l * back, up, o.z - dz / l * back);
}
// a spot in front of (or beside, in the car) a character's face
function closeUp(S, i, dist){
  const G = HX.G, p = G.players[i], h = S.head(i);
  if (!p) return h;
  if (p.car) {
    // through the windscreen, from the partner's side (the speaker turns towards the partner, so towards us)
    const side = p.seat === 0 ? 1 : -1;
    const c = p.car, s = Math.sin(c.h), co = Math.cos(c.h);
    const rx = co, rz = -s, fx = -s, fz = -co;
    return V(h.x + rx * side * 0.75 + fx * (dist + 0.5), h.y + 0.08, h.z + rz * side * 0.75 + fz * (dist + 0.5));
  }
  const yaw = p.m.group.rotation.y;
  return V(h.x - Math.sin(yaw) * dist + Math.cos(yaw) * 0.3, h.y + 0.05, h.z - Math.cos(yaw) * dist - Math.sin(yaw) * 0.3);
}

// ---- the vault opens (event 'vault')
function vaultScene(){
  const B_ = () => B();
  const doorC = () => V(91.75, 1.45, -32);
  return {
    id: 'vault', skip: 'scene', freeze: true, minT: 0.7,
    start(S){
      const G = HX.G;
      // the player who isn't the arrival scene's speaker gets the line
      S.data.who = G.players.length < 2 ? 0 : (G.players[0].ch + G.players[1].ch * 3) % 2 ? 0 : 1;
      // whoever is nearest the vault reacts
      let best = 0, bd = 1e9;
      G.players.forEach((p, i) => { const d = p.pos.distanceTo(B_().vault); if (d < bd && !p.car) { bd = d; best = i; } });
      S.data.near = best; S.data.nearOk = bd < 8;
      // the line goes to someone who can see the gold: behind the teller counter (x > 87.7), near the vault
      const atVault = (i) => { const p = G.players[i]; return p && !p.car && p.pos.x > 87.7 && p.pos.distanceTo(B_().vault) < 5; };
      if (!atVault(S.data.who) && atVault(best)) S.data.who = best;
      // everyone on foot in the bank turns to face the vault (their heads alone can't turn that far)
      G.players.forEach(p => {
        if (p.car || p.pos.distanceTo(B_().vault) >= 12) return;
        // the push-in shot flies down the vault's centre line (z -32): anyone standing on it steps aside
        if (p.pos.x > 85.5 && p.pos.x < 92.5 && Math.abs(p.pos.z + 32) < 1.1) {
          p.pos.z = -32 + (p.pos.z >= -32 ? 1.2 : -1.2);
          if (p.prev) p.prev.copy(p.pos);
        }
        p.yaw = Math.atan2(-(91.75 - p.pos.x), -(-32 - p.pos.z));
      });
      S.data.openT = 0;
      if (HX.vault && typeof HX.vault.animateOpen === 'function') { S.data.anim = 'mod'; if (typeof HX.vault.set === 'function') safe(() => HX.vault.set(false)); }
      else { const r = findVaultRig(); if (r) { S.data.anim = 'core'; r.rig.rotation.y = 0; } }
      S.data.opening = false;
    },
    pose(S, dt){
      if (S.data.anim === 'core' && E.vaultRig) {
        const r = E.vaultRig;
        if (r.wheel) r.wheel.rotation.z += dt * (S.data.opening ? 2 : 9);
        if (S.data.opening) { S.data.openT += dt; r.rig.rotation.y = 1.75 * EASE.io(clamp(S.data.openT / 2.2, 0, 1)); }
      }
    },
    end(S, skipped){
      if (S.data.anim === 'core' && E.vaultRig) E.vaultRig.rig.rotation.y = 1.75;
      if (S.data.anim === 'mod' && skipped && HX.vault && typeof HX.vault.set === 'function') { safe(() => HX.vault.set(true)); return; }
      if (S.data.anim === 'mod' && !S.data.opening && HX.vault && HX.vault.animateOpen) safe(() => HX.vault.animateOpen(0.3));
    },
    beats: [
      // the door: the wheel spins
      { d: 1.6, fadeIn: 0.2,
        cam: { path: [() => V(90.6, 1.95, -30.45), () => V(90.85, 1.75, -30.7)], look: doorC, fov: [40, 34] },
        on(){ Music.sfx('ratchet'); Music.sting('tension'); } },
      // a reaction
      { d: 1.3, if: (S) => S.data.nearOk,
        cam: { path: [(S) => faceCam(S, S.data.near, 2.1), (S) => faceCam(S, S.data.near, 1.9)], look: (S) => S.head(S.data.near, -0.1), fov: 36 },
        act: { 0: { look: doorC, expr: 'surprised' }, 1: { look: doorC, expr: 'surprised' } },
        on(S){ S.data.opening = true; Music.sfx('clunk'); Music.sfx('creak'); if (S.data.anim === 'mod') safe(() => HX.vault.animateOpen(1.8)); } },
      // a slow push through the door: the gold
      { d: 3.6, slow: 0.4, sting: 'reveal',
        cam: { path: [() => V(89.2, 1.8, -32.05), () => V(91.4, 1.6, -32.0), () => V(94.4, 1.45, -31.95)], look: [() => V(96, 1.0, -32), () => V(100.5, 0.9, -32)], fov: [46, 40], ease: 'io' },
        on(S){ if (!S.data.opening) { S.data.opening = true; Music.sfx('clunk'); if (S.data.anim === 'mod') safe(() => HX.vault.animateOpen(1.6)); } } },
      { d: 1.8, slow: 1, say: { who: (S) => S.data.who, text: "...I'm gonna need a bigger sack." }, fadeOut: 0.25,
        if: (S) => S.data.nearOk,
        cam: { path: [(S) => faceCam(S, S.data.who, 2.1, 97, -32), (S) => faceCam(S, S.data.who, 1.9, 97, -32)], look: (S) => S.head(S.data.who, -0.1), fov: 36 },
        act: { 0: { look: () => V(97, 0.8, -32), expr: 'happy' }, 1: { look: () => V(97, 0.8, -32), expr: 'happy' } } }
    ]
  };
}
// in front of a character, facing a point (the vault): a reaction close-up
// (a three-quarter angle from the side, so the camera stays on the lobby side of the vault wall at x 92)
// the camera sits in front of the face, along the way the character looks (at tx, tz), a little off-axis,
// and always on the lobby side of the vault wall (x 92)
function faceCam(S, i, dist, tx = 91.75, tz = -32){
  const p = HX.G.players[i], h = S.head(i);
  if (!p) return h;
  const dx = tx - h.x, dz = tz - h.z, l = Math.hypot(dx, dz) || 1, fx = dx / l, fz = dz / l;
  // the first angle (nearest the gaze) that's on the lobby side and has a clear line to the face (no pillar in the way)
  const hp = V(h.x, h.y, h.z);
  let first = null;
  for (const d of [dist, dist * 0.75]) for (const a of [0.45, -0.45, 0.8, -0.8, 1.15, -1.15, 1.5, -1.5]) {
    const c = Math.cos(a), sn = Math.sin(a), x = h.x + (fx * c - fz * sn) * d, z = h.z + (fx * sn + fz * c) * d;
    if (x >= 91.4) continue;
    const pos = V(x, h.y + 0.08, z);
    if (!first) first = pos;
    if (!HX.los || HX.los(hp, pos)) return pos;
  }
  return first || V(h.x - dist, h.y + 0.08, h.z);
}

// ---- the finale: cash in the safe, a little dance, the camera rises out of the house
function finaleScene(done){
  const safeP = () => V(HX.HOME.safe.x, 0.75, HX.HOME.safe.z + 0.7);
  return {
    id: 'finale', skip: 'beat', freeze: true, mood: 'victory', minT: 0.6,
    start(S){
      const G = HX.G, H_ = HX.HOME;
      // who's here to celebrate (anyone in the house)
      S.data.crew = G.players.filter(p => p.pos.x > H_.x0 - 1 && p.pos.x < H_.x1 + 1 && p.pos.z > H_.z0 - 1 && p.pos.z < H_.z1 + 1).map(p => p.idx);
      if (!S.data.crew.length) S.data.crew = [G.players.findIndex(p => !p.remote && !p.bot)].filter(i => i >= 0);
      S.data.ctr = V();
      for (const i of S.data.crew) S.data.ctr.add(G.players[i].pos);
      S.data.ctr.divideScalar(Math.max(1, S.data.crew.length));
      for (const p of G.players) if (p.sack) p.sack.visible = false;
    },
    pose(S){
      // face the camera while celebrating
      if (S.data.faceCam) for (const i of S.data.crew) {
        const p = HX.G.players[i]; if (!p || p.car) continue;
        const want = Math.atan2(-(E.cam.position.x - p.pos.x), -(E.cam.position.z - p.pos.z));
        p.m.group.rotation.y = HX.angLerp ? HX.angLerp(p.m.group.rotation.y, want, 0.1) : want;
      }
    },
    end(S, skipped, abort){
      if (abort) return;
      // stay on the house behind the end screen
      E.linger = { t: 0, ctr: S.data.ctr.clone(), crew: S.data.crew.slice() };
      HX.cine = { camera: E.cam, lockInput: true, hideHud: true, freezeWorld: true };
      UI.fadeV = 1;
      safe(done);
    },
    beats: [
      { d: 2.0, fadeIn: 0.25,
        cam: { path: [() => V(HX.HOME.safe.x + 1.25, 2.1, HX.HOME.safe.z - 1.6), () => V(HX.HOME.safe.x + 1.15, 1.9, HX.HOME.safe.z - 1.4)], look: safeP, fov: 48 },
        on(){ Music.sfx('coins'); if (HX.sfx && HX.sfx.cash) safe(HX.sfx.cash); },
        at: [[0.6, () => { Music.sfx('coins'); safe(() => HX.burst && HX.burst(V(HX.HOME.safe.x, 1.1, HX.HOME.safe.z + 0.6), 26, [0xffd23f, 0xffffff, 0x8fe07a], 3, 0.05, 0.6, -9, 0.5)); }], [1.5, () => Music.sfx('clunk')]] },
      { say: { who: 0, text: 'Rent: paid.' }, d: 1.6, sting: 'victory',
        cam: { path: [(S) => celebCam(S, 2.6, 0.15), (S) => celebCam(S, 2.3, 0.1)], look: (S) => S.data.ctr.clone().setY(1.2), fov: 44 },
        act: { 0: { look: 'cam', expr: 'happy', hop: 0.35 }, 1: { look: 'cam', expr: 'happy' } },
        on(S){ S.data.faceCam = true; Music.sfx('cheer'); } },
      { say: { who: 1, text: 'Acorn jar: FULL!' }, d: 1.6,
        cam: { path: [(S) => celebCam(S, 2.3, 0.1), (S) => celebCam(S, 2.1, 0.05)], look: (S) => S.data.ctr.clone().setY(1.2), fov: 44 },
        act: { 0: { bounce: 0.18 }, 1: { hop: 0.4, bounce: 0.18 } },
        on(){ Music.sfx('boing'); } },
      // up through the ceiling: the whole little house, the crew dancing in the bedroom
      { d: 3.4, fadeOut: 0.6,
        cam: { path: [(S) => celebCam(S, 2.1, 0.05), (S) => celebCam(S, 2.6, 3.5), () => V(-90.6, 14, 79.2)], look: [(S) => S.data.ctr.clone().setY(1.0), () => V(-90.6, 0.5, 83.5)], fov: [44, 50], ease: 'io', clamp: false },
        act: { 0: { look: null, bounce: 0.2 }, 1: { look: null, bounce: 0.2 } } }
    ]
  };
}
function celebCam(S, dist, up){
  const c = S.data.ctr;
  // from the middle of the bedroom towards the crew, turning until no wall is in the way (worked out once per beat size)
  const key = dist + ':' + up;
  S.data.celeb = S.data.celeb || {};
  if (!S.data.celeb[key]) {
    const tx = -94 - c.x, tz = 83.6 - c.z, l = Math.hypot(tx, tz) || 1, fx = tx / l, fz = tz / l;
    const eye = V(c.x, 1.2, c.z);
    let pick = null;
    for (const d of [dist, dist * 0.8, dist * 0.6]) {
      for (let k = 0; k < 16 && !pick; k++) {
        const a = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 0.39, ca = Math.cos(a), sa = Math.sin(a);
        const pos = V(c.x + (fx * ca - fz * sa) * d, 1.45 + up, c.z + (fx * sa + fz * ca) * d);
        if (!HX.los || HX.los(eye, pos)) pick = pos;
      }
      if (pick) break;
    }
    S.data.celeb[key] = pick || V(c.x + fx * dist, 1.45 + up, c.z + fz * dist);
  }
  return S.data.celeb[key].clone();
}

// after the finale: a slow drift over the house behind the end screen
function lingerFrame(dt){
  const L = E.linger, G = HX.G;
  if (!L) return;
  if (G.phase !== 'done') { E.linger = null; if (!E.cur) HX.cine = null; UI.fadeV = 0; return; }
  L.t += dt;
  UI.fadeV = Math.max(0, UI.fadeV - dt * 1.2);
  const a = 3.6 + L.t * 0.05;
  // inside the house's footprint, so its roof stays off: a dollhouse view
  const H_ = HX.HOME, cx = (H_.x0 + H_.x1) / 2, cz = (H_.z0 + H_.z1) / 2;
  E.cam.position.set(cx + Math.sin(a) * 4.5, 14, cz + Math.cos(a) * 3.5);
  E.cam.fov = 50; E.cam.lookAt(L.ctr.x, 0.5, L.ctr.z); E.cam.updateProjectionMatrix();
  for (const i of L.crew) {
    const p = G.players[i]; if (!p) continue;
    p.m.body.position.y = Math.abs(Math.sin(L.t * 6.5 + i * 1.7)) * 0.2;
    p.m.head.rotation.z = Math.sin(L.t * 3.2 + i) * 0.15;
  }
}

// ================================================================ the module
window.HeistCinema = {
  init(hx){
    HX = hx; THREE = hx.THREE;
    E.cam = new THREE.PerspectiveCamera(50, 1, 0.08, 900);
    E.prevPos = V(); E.prevQuat = new THREE.Quaternion(); E.tmpA = V(); E.tmpB = V(); E.tmpQ = new THREE.Quaternion();
    buildUI(); bindInput();
    hx.Cinema = {
      play, stop, music: Music, scenes: { intro: introScene, enter: enterScene, vault: vaultScene, finale: finaleScene },
      // for tests: where the film is, and jumping to a beat
      get state(){ const c = E.cur; return c ? { id: c.scene.id, beat: c.i, beats: c.scene.beats.length, t: c.t, bt: c.bt } : { id: null, wait: E.wait, linger: !!E.linger }; },
      jump(i){ if (E.cur) enterBeat(E.cur, i); },
      press: tap, skip: skipScene
    };
    hx.on('start', () => { Music.mood('home', 1.5); Music.ambWant = 1; });
    hx.on('step', (s) => {
      const G = HX.G;
      if (s !== 'intro' && s !== 'done') Music.mood(moodFor(s));
      if (s === 'enter' && G.phase === 'play' && G.players.length) play(enterScene());
    });
    hx.on('alarm', () => { if (HX.G.step !== 'lose') Music.mood('heist', 1); });
    hx.on('vault', () => { const G = HX.G; if (G.phase === 'play' && G.players.length) play(vaultScene()); });
    hx.on('done', () => Music.mood('victory', 1.2));
    hx.on('menu', () => { stop(); Music.mood('none', 1.2); Music.ambWant = 0; });
  },
  ready(){},
  intro(hx, done){
    introDone = null; E.wait = false; E.linger = null;
    if (UI.wait) UI.wait.classList.remove('on');
    Music.mood('home', 1.5);
    play(HX.G.players.length < 2 ? soloIntroScene(done) : introScene(done));
  },
  introTick(hx, dt, advance){
    if (advance) tap();
  },
  finale(hx, done){
    if (!HX.G.players.length) { done(); return; }
    play(finaleScene(done));
  },
  frame(hx, frameDt){
    if (!HX) return;
    const G = HX.G;
    // the film runs on the wall clock (the game's frame step is capped, which slows scenes on slow devices)
    const now = performance.now();
    const dt = E.lastNow ? clamp((now - E.lastNow) / 1000, 0, 0.25) : frameDt;
    E.lastNow = now;
    pollPads(dt);
    // the objective marker has no place in a film
    if (E.cur || E.linger || E.wait) {
      if (E.marker === undefined) { E.marker = null; safe(() => HX.scene.children.forEach(o => { if (!E.marker && o.type === 'Group' && o.renderOrder === 10) E.marker = o; })); }
      if (E.marker) E.marker.visible = false;
    }
    // scenes that lost their moment (back to the menu, a failed mission, the host moved on)
    if (E.cur) {
      const id = E.cur.scene.id;
      if (G.phase === 'menu' || !G.players.length) stop();
      else if (id === 'intro' && G.step !== 'intro') finish(false, true);
      else if ((id === 'enter' || id === 'vault') && G.phase !== 'play') finish(false, true);
    }
    if (E.wait && (G.step !== 'intro' || G.phase === 'menu')) { E.wait = false; UI.wait.classList.remove('on'); if (!E.cur) HX.cine = null; UI.fadeV = 1; }
    if (E.wait && G.step === 'intro') couchPose({ t: HX.time, data: { armed: true } }, dt, 1);
    engineFrame(dt);
    lingerFrame(dt);
    // fading back in after a scene
    if (!E.cur && !E.wait && !E.linger && UI.fadeV > 0) UI.fadeV = Math.max(0, UI.fadeV - dt * 2.2);
    uiFrame(dt);
    Music.tick(dt);
    // the ambience: quieter indoors
    if (!E.cur && G.phase === 'play' && G.players.length) {
      const p = G.players.find(q => !q.remote && !q.bot) || G.players[0];
      const inside = HX.insideBox && (HX.insideBox(HX.HOME, p.pos) || HX.insideBox(HX.BANK, p.pos));
      Music.ambWant = inside ? 0.35 : 1;
    } else if (G.phase === 'menu') Music.ambWant = 0;
  }
};
})();
