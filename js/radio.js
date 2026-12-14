/* Bogo GTA: police radio chatter (js/radio.js) - window.HeistRadio
 *
 * The chase is loud when you can see it and silent when you cannot. The radio fills that in: short fictional
 * dispatch lines that answer what just happened, so the police read as people talking to each other rather
 * than cars following you.
 *
 * Rules it keeps to (section 23): lines are short, they never repeat while they are still in memory, there
 * is a floor between them so it never becomes a wall of text, and it says nothing at all when nothing has
 * happened. The squelch is synthesised with the game's own tones - no assets.
 */
(function () {
'use strict';
let HX = null, el = null;
const R = { line: null, t: 0, gap: 0, recent: [], last: '' };

const GAP = 2.6;          // seconds between any two lines
const HOLD = 3.4;         // how long one stays on screen
const MEMORY = 7;         // how many lines back counts as "recently said"

// Dispatch is fictional, and these are written to be heard once a run, not read like a script.
const LINES = {
  open: [
    'Dispatch, we have a runner on {street}.',
    'All units, vehicle failing to stop. In pursuit.',
    'Control, suspect vehicle westbound, requesting backup.',
    'We have eyes on. Stay with them.',
  ],
  level: [
    'Control, upgrading this one. Send what you have.',
    'Dispatch, this is getting away from us.',
    'All units be advised, pursuit is now priority one.',
    'They are not stopping. Escalating.',
  ],
  soon: [
    'Control, they are still going. Requesting the next level up.',
    'Dispatch, authorise escalation. This is not stopping.',
    'All units stand by, we are about to go bigger.',
  ],
  act: [
    'Control, they are still out there. Throw the book at them.',
    'Dispatch, new plan. Same suspect.',
    'Everyone who is left, on them. Everyone.',
  ],
  heavy: [
    'Control, requesting the heavy units.',
    'This one is beyond patrol cars, dispatch.',
    'Bring in the trucks. We are not catching this.',
  ],
  reinforce: [
    'Unit {n} joining the pursuit.',
    '{n} responding, two blocks out.',
    'Coming in from the north, I have them.',
    'On scene. Taking the inside line.',
  ],
  bike: [
    'Bike unit joining, I can get through this traffic.',
    'Two wheels on it, closing the gap.',
  ],
  pit: [
    'Going for the tap. Hold your lanes.',
    'Lining up on them now.',
    'Contact, contact. Did not take.',
  ],
  wreck: [
    'Unit down, I am out of it. Sorry, control.',
    'We are off the road. Someone else take over.',
    'Lost a car here, dispatch.',
    'That is me finished. Still upright, barely.',
  ],
  mistake: [
    'Who taught that man to drive?',
    'Control, we have two units in the same hedge.',
    'That was my wing mirror, Davies.',
    'Nobody tell the sergeant about that one.',
  ],
  heli: [
    'Air support is up. We have the eye.',
    'Helicopter on station, I have them visual.',
  ],
  block: [
    'Roadblock going in two streets ahead.',
    'Units, block the junction. Now.',
  ],
  ease: [
    'Lost visual. Anyone still with them?',
    'Control, we have dropped back. Regrouping.',
    'Where did they go? Checking the side streets.',
  ],
  resume: [
    'Got them again. Back on.',
    'Visual restored, resuming pursuit.',
  ],
};
const STREETS = ['the high street', 'Canal Road', 'the industrial estate', 'River Drive', 'the old bridge', 'Market Street'];

const pick = (a) => a[Math.floor(Math.random() * a.length)];
function choose(kind){
  const all = LINES[kind]; if (!all || !all.length) return null;
  const fresh = all.filter((l) => R.recent.indexOf(l) === -1);
  return pick(fresh.length ? fresh : all);
}
function fill(line){
  return line.replace('{street}', pick(STREETS)).replace('{n}', String(10 + Math.floor(Math.random() * 80)));
}

// a short squelch, then the line: two clicks of noise around a dead-flat tone
function squelch(){
  try {
    if (!HX.noise || !HX.tone) return;
    HX.noise(0.035, { vol: 0.11, freq: 1800, type: 'highpass' });
    HX.tone(640, 0.03, { type: 'square', vol: 0.025, delay: 0.04 });
    HX.noise(0.02, { vol: 0.06, freq: 2200, type: 'highpass', delay: 0.09 });
  } catch (e) { /* audio not started yet */ }
}

// a line of its own (js/wanted.js: encounters say what they are)
function sayLine(text){
  if (!el || !text) return;
  R.recent.push(text); while (R.recent.length > MEMORY) R.recent.shift();
  R.line = fill(text); R.t = HOLD; R.gap = GAP;
  squelch();
}
function say(kind, force){
  if (!el || R.gap > 0 && !force) return;
  const raw = choose(kind); if (!raw) return;
  R.recent.push(raw); while (R.recent.length > MEMORY) R.recent.shift();
  R.line = fill(raw); R.t = HOLD; R.gap = GAP;
  squelch();
}

function draw(){
  if (!el) return;
  const on = R.t > 0 && HX.G.phase === 'play' && !HX.G.paused;
  el.style.display = on ? 'block' : 'none';
  if (!on) return;
  const fade = Math.min(1, R.t / 0.6);
  el.style.opacity = fade.toFixed(2);
  if (el.textContent !== R.line) el.textContent = R.line;
}

window.HeistRadio = {
  init(hx){
    HX = hx; hx.RADIO = this;
    el = document.createElement('div');
    el.id = 'radio';
    el.style.cssText = 'position:fixed;left:50%;bottom:92px;transform:translateX(-50%);pointer-events:none;z-index:28;' +
      'max-width:min(520px,86vw);text-align:center;font:600 13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;' +
      'color:#bfe6ff;text-shadow:0 1px 0 #061018,0 0 10px rgba(0,0,0,.75);letter-spacing:.02em;display:none';
    document.body.appendChild(el);

    let lastLv = 0, lastUnits = 0, wasEasing = false;
    hx.on('start', () => { R.recent.length = 0; R.line = null; R.t = 0; R.gap = 1.2; lastLv = 0; lastUnits = 0;
      if (hx.G.step === 'run') setTimeout(() => say('open', true), 900); });
    hx.on('level', (lv) => { lastLv = lv; say(lv === 6 ? 'heavy' : 'level', true); });
    hx.on('pit', () => say('pit'));
    hx.on('heli', () => say('heli'));
    hx.on('roadblock', () => say('block'));

    // a wrecked police car, and the comedy of two of them finding each other
    hx.on('crash', (d) => {
      const a = d && d.a, b = d && d.b;
      if (!a || !b) return;
      const pol = (c) => c && c.ai && c.ai.pol;
      if (pol(a) && pol(b) && d.impact > 16) say('mistake');
    });
    this._tickUnits = () => {
      const live = HX.cars.filter((c) => c.ai && c.ai.pol && !c.wreck && c.ai.mode !== 'patrol' && c.ai.mode !== 'leave');
      const wrecked = HX.cars.filter((c) => c.ai && c.ai.pol && c.wreck).length;
      if (live.length > lastUnits && lastUnits > 0) {
        const added = live[live.length - 1];
        say(added && added.v && added.v.vtype === 'pbike' ? 'bike' : 'reinforce');
      }
      if (wrecked > (this._wrecked || 0)) { this._wrecked = wrecked; say('wreck'); }
      lastUnits = live.length;
      // the pacing wave letting go, and picking you back up
      const P = window.HeistPursuit;
      if (P) {
        const easing = P.easing();
        if (easing && !wasEasing) say('ease');
        if (!easing && wasEasing) say('resume');
        wasEasing = easing;
      }
    };
  },
  frame(hx, dt){
    if (!el) return;
    R.gap -= dt || 0; R.t -= dt || 0;
    this._slow = (this._slow || 0) + (dt || 0);
    if (this._slow > 0.5) { this._slow = 0; try { this._tickUnits(); } catch (e) { /* never stop the game */ } }
    draw();
  },
  say, sayLine, LINES,
};
})();
