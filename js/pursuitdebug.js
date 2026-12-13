/* Bogo GTA: the pursuit debug overlay (js/pursuitdebug.js) - window.HeistPursuitDebug
 *
 * Development only, and off unless asked for: ?debug=pursuit in the address, F9, or HX.PDBG.toggle().
 * Nothing here runs at all while it is closed, so an ordinary game pays nothing for it.
 *
 * Shows what the chase is actually doing - the wanted level, who is out there, what each one is doing and
 * why, what the spawner refused and for what reason, who is stuck and how far up the recovery ladder they
 * got, and what it all costs per frame. The buttons set the level, change preset, add a unit, pause the AI,
 * run a stress test, and re-run a seed.
 */
(function () {
'use strict';
let HX = null, on = false, el = null, t = 0, paused = false;
// our own frame counter: the core does not keep one
let frames = 0, fpsT = 0, fps = 0;
const fmt = (n, d) => (Math.round(n * Math.pow(10, d || 0)) / Math.pow(10, d || 0)).toString();

const CSS = `
#pdbg{position:fixed;left:8px;bottom:8px;z-index:60;width:390px;max-height:86vh;overflow:auto;
  background:rgba(10,13,18,.93);color:#dfe7ef;font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;
  border:1px solid #2b3540;border-radius:8px;padding:9px 11px;pointer-events:auto;box-shadow:0 8px 30px rgba(0,0,0,.5)}
#pdbg h4{margin:0 0 6px;font:700 11px/1.3 ui-monospace,monospace;letter-spacing:.09em;text-transform:uppercase;color:#7fd1ff}
#pdbg .row{display:flex;justify-content:space-between;gap:8px}
#pdbg .row span:last-child{color:#fff;font-variant-numeric:tabular-nums}
#pdbg hr{border:0;border-top:1px solid #222c36;margin:7px 0}
#pdbg table{width:100%;border-collapse:collapse}
#pdbg td{padding:1px 3px;white-space:nowrap}
#pdbg td:first-child{color:#8aa0b4}
#pdbg .warn{color:#ffb454}#pdbg .bad{color:#ff6b57}#pdbg .good{color:#78d6a0}
#pdbg button{font:600 10px ui-monospace,monospace;background:#1b2530;color:#cfe0ee;border:1px solid #33404e;
  border-radius:4px;padding:3px 7px;margin:2px 3px 2px 0;cursor:pointer}
#pdbg button:hover{background:#263442}
#pdbg .hint{color:#5e7183}
`;

function build(){
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  el = document.createElement('div'); el.id = 'pdbg';
  document.body.appendChild(el);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.act, v = b.dataset.v;
    try { act(a, v); } catch (err) { console.error('pdbg', err); }
  });
}
function act(a, v){
  const P = window.HeistPursuit, R = HX.RUN;
  if (a === 'level' && R) R.debugAdd(Math.max(0, R.LV[Math.min(9, +v) - 1] - R.score + 5));
  if (a === 'preset') { P.applyPreset(v); P.resetTelemetry(); }
  const POL = window.HeistPolice;
  if (a === 'spawn' && POL && POL.debug) POL.debug.unit('chase');
  if (a === 'pause') { paused = !paused; if (POL) POL.aiPaused = paused; }
  if (a === 'reset') P.resetTelemetry();
  if (a === 'seed') { const s = prompt('world seed', '4242'); if (s) location.search = '?seed=' + encodeURIComponent(s) + '&debug=pursuit'; }
  if (a === 'close') toggle(false);
}

function units(){
  const out = [];
  for (const c of HX.cars) {
    if (!c.ai || !c.ai.pol) continue;
    const ai = c.ai, R = ai.rec || {};
    out.push({
      id: c.id,
      type: (c.v && c.v.vtype) || 'police',
      mode: ai.mode || '-',
      role: ai.role || '-',
      kind: ai.copDrv ? ai.copDrv.kind : '-',
      spd: Math.abs(c.speed || 0),
      stage: R.stage || 0,
      wreck: !!c.wreck,
    });
  }
  return out;
}

function render(){
  const P = window.HeistPursuit; if (!P || !el) return;
  const G = HX.G, T = P.TEL, lv = HX.RUN && HX.RUN.active ? HX.RUN.level : 0;
  const U = units(), live = U.filter((u) => !u.wreck);
  const me = G.players && G.players[0], car = me && me.car;
  const near = live.filter((u) => {
    const c = HX.cars.find((x) => x.id === u.id);
    return car && c && Math.hypot(c.pos.x - car.pos.x, c.pos.z - car.pos.z) < 120;
  }).length;
  const byType = {}, byRole = {}, byKind = {};
  for (const u of live) { byType[u.type] = (byType[u.type] || 0) + 1; byRole[u.role] = (byRole[u.role] || 0) + 1; byKind[u.kind] = (byKind[u.kind] || 0) + 1; }
  const stuck = live.filter((u) => u.stage > 0);
  const avgMs = T.aiSamples ? T.aiMs / T.aiSamples : 0;
  const bad = (v, lim) => v > lim ? 'bad' : v > lim * 0.7 ? 'warn' : 'good';
  const tally = (o) => Object.keys(o).sort().map((k) => k + ' ' + o[k]).join('  ') || '-';

  el.innerHTML =
    '<h4>Pursuit · ' + P.CFG.preset + (paused ? ' · AI PAUSED' : '') + '</h4>' +
    '<table>' +
    '<tr><td>wanted</td><td>' + (lv ? lv + '/10 (stars ' + G.stars + ')' : G.stars + ' stars') + '</td>' +
        '<td>wave</td><td>' + T.wave + ' ' + fmt(T.waveT, 1) + 's</td></tr>' +
    '<tr><td>units</td><td>' + live.length + ' (' + near + ' near)</td>' +
        '<td>wrecks</td><td>' + (U.length - live.length) + '</td></tr>' +
    '<tr><td>types</td><td colspan="3">' + tally(byType) + '</td></tr>' +
    '<tr><td>roles</td><td colspan="3">' + tally(byRole) + '</td></tr>' +
    '<tr><td>drivers</td><td colspan="3">' + tally(byKind) + '</td></tr>' +
    '</table><hr>' +
    '<table>' +
    '<tr><td>spawns</td><td>' + T.spawnOk + '/' + T.spawnTried + ' ok</td>' +
        '<td>recycled</td><td>' + T.recycled + '</td></tr>' +
    '<tr><td>rejected</td><td colspan="3" class="hint">' + tally(T.spawnRejected) + '</td></tr>' +
    '<tr><td>stuck now</td><td class="' + (stuck.length > 3 ? 'warn' : 'good') + '">' + stuck.length + '</td>' +
        '<td>recovered</td><td class="good">' + T.recovered + '/' + T.stuck + '</td></tr>' +
    '<tr><td>stages</td><td colspan="3" class="hint">' + tally(T.stages) + '</td></tr>' +
    '<tr><td>PIT</td><td>' + T.pitHit + '/' + T.pitTried + '</td><td>police hits</td><td>' + T.p2p + '</td></tr>' +
    '</table><hr>' +
    '<table>' +
    '<tr><td>ai/frame</td><td class="' + bad(avgMs, 4) + '">' + fmt(avgMs, 2) + ' ms</td>' +
        '<td>peak</td><td class="' + bad(T.aiPeak, 8) + '">' + fmt(T.aiPeak, 1) + ' ms</td></tr>' +
    '<tr><td>fps</td><td class="' + (fps && fps < 50 ? 'warn' : 'good') + '">' + fmt(fps, 0) + '</td>' +
        '<td>cars</td><td>' + HX.cars.length + '</td></tr>' +
    '</table><hr>' +
    '<div>' +
      'level ' + [1, 3, 5, 7, 9, 10].map((n) => '<button data-act="level" data-v="' + n + '">' + n + '</button>').join('') +
    '</div><div>' +
      ['relaxed', 'arcade', 'hard', 'chaos', 'stress'].map((n) => '<button data-act="preset" data-v="' + n + '">' + n + '</button>').join('') +
    '</div><div>' +
      '<button data-act="spawn">+unit</button>' +
      '<button data-act="pause">' + (paused ? 'resume ai' : 'pause ai') + '</button>' +
      '<button data-act="reset">reset stats</button>' +
      '<button data-act="seed">seed…</button>' +
      '<button data-act="close">close</button>' +
    '</div>' +
    '<div class="hint">F9 toggles · ?debug=pursuit opens on load</div>';

  // what each unit is up to, nearest first
  const rows = live.sort((a, b) => b.spd - a.spd).slice(0, 10)
    .map((u) => '<tr><td>#' + u.id + '</td><td>' + u.type + '</td><td>' + u.role + '</td><td>' + u.kind +
      '</td><td>' + fmt(u.spd, 0) + '</td><td class="' + (u.stage ? 'warn' : '') + '">' + (u.stage ? 'S' + u.stage : '') + '</td></tr>').join('');
  if (rows) el.innerHTML += '<hr><table>' + rows + '</table>';
}

function toggle(v){
  on = v === undefined ? !on : !!v;
  if (on && !el) build();
  if (el) el.style.display = on ? 'block' : 'none';
}

window.HeistPursuitDebug = {
  init(hx){
    HX = hx; hx.PDBG = this;
    try { if (/[?&]debug=pursuit/.test(location.search)) toggle(true); } catch (e) { /* nothing */ }
    window.addEventListener('keydown', (e) => { if (e.key === 'F9' && !e.repeat) { e.preventDefault(); toggle(); } });
  },
  frame(hx, dt){
    if (!on || !el) return;                       // closed: costs nothing
    frames++; fpsT += dt || 0;
    if (fpsT >= 0.5) { fps = frames / fpsT; frames = 0; fpsT = 0; }
    t += dt || 0;
    if (t < 0.25) return;                         // four times a second is plenty to read
    t = 0;
    try { render(); } catch (e) { /* never let the overlay stop the game */ }
  },
  toggle,
  get open(){ return on; },
};
})();
