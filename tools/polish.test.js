// Polish checks (HANDOFF §5.4): Bogo's tail during cutscenes, the teller over the counter, z-fighting in the
// house and the bank (tools/zprobe.js), the ceilings.   node tools/polish.test.js   (screenshots tools/.out/polish-*.png)
'use strict';
const fs = require('fs');
const path = require('path');
const H = require('./harness');
let fails = 0;
const check = (name, ok, info) => { if (!ok) fails++; console.log((ok ? '  ok   ' : '  FAIL ') + name, info === undefined ? '' : JSON.stringify(info)); };

(async () => {
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  // Bogo's tail: rotation and segment offsets sampled for ms; bounded = no pile-up
  const tailSample = async (ms) => {
    const out = { rx: 0, ry: 0, rz: 0, seg: 0, n: 0, first: null, last: null };
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const s = await ev(() => { const p = window.HX.G.players[0], m = p.m; if (!m || !m.tail) return null; return { rx: m.tail.rotation.x, ry: m.tail.rotation.y, rz: m.tail.rotation.z, seg: (m.segs || []).reduce((a, q) => Math.max(a, Math.abs(q.position.x)), 0) }; });
      if (s) { out.rx = Math.max(out.rx, Math.abs(s.rx)); out.ry = Math.max(out.ry, Math.abs(s.ry)); out.rz = Math.max(out.rz, Math.abs(s.rz)); out.seg = Math.max(out.seg, s.seg); out.n++; if (!out.first) out.first = s; out.last = s; }
      await H.sleep(100);
    }
    for (const k of ['rx', 'ry', 'rz', 'seg']) out[k] = Math.round(out[k] * 100) / 100;
    return out;
  };
  try {
    // 1. the opening on the couch (a cutscene): watch the tail for 8 s
    await page.click('#soloBtn'); await H.sleep(400); await page.click('#pickGo');
    await H.sleep(1500);
    const intro = await tailSample(8000);
    check('opening cutscene: Bogo\'s tail sways, it doesn\'t spin', intro.n > 20 && intro.rx < 1.2 && intro.ry < 1.2 && intro.rz < 1.2 && intro.seg < 1.0, intro);
    await H.shot(page, 'polish-01-intro');
    // skip the rest of the opening
    for (let i = 0; i < 300 && (await ev(() => window.HX.G.step)) === 'intro'; i++) { await page.keyboard.down('Enter'); await H.sleep(80); await page.keyboard.up('Enter'); await H.sleep(80); }

    // 2. the vault cutscene too
    const hasVault = await ev(() => !!(window.HX.Cinema && window.HX.Cinema.scenes && window.HX.Cinema.scenes.vault));
    if (hasVault) {
      await ev(() => { window.HX.Cinema.play(window.HX.Cinema.scenes.vault()); });
      const vault = await tailSample(6000);
      check('vault cutscene: the tail stays put too', vault.rx < 1.2 && vault.ry < 1.2 && vault.rz < 1.2 && vault.seg < 1.0, vault);
      await ev(() => { if (window.HX.Cinema.skip) window.HX.Cinema.skip(); });
      await H.sleep(1500);
    }

    // 3. the teller over the counter, seen from where you hold them up
    await ev(() => { const HX = window.HX, p = HX.G.players[0]; if (p.car) HX.unseatPlayer(p); p.pos.set(84.6, 0, -34); p.yaw = -Math.PI / 2; p.pitch = -0.05; });
    await H.sleep(1500);
    const tel = await ev(() => { const HX = window.HX, T = HX.THREE; const n = HX.npcs.find((q) => q.type === 'teller'); if (!n) return null; const b = new T.Box3().setFromObject(n.m.group);
      return { top: Math.round(b.max.y * 100) / 100, bottom: Math.round(b.min.y * 100) / 100, at: [Math.round(n.pos.x * 10) / 10, Math.round(n.pos.z * 10) / 10] }; });
    check('the teller\'s head is well above the counter top (1.0 m)', tel && tel.top > 1.6, tel);
    await H.shot(page, 'polish-02-teller');

    // 4. z-fighting: the house and the bank
    await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, 'zprobe.js'), 'utf8') });
    await ev(() => { const p = window.HX.G.players[0]; p.pos.set(-90, 0, 79); });
    await H.sleep(800);
    const zh = await ev(() => window.zprobe(-98, -82, 76, 88, [0.6, 1.6, 2.6], 3.1, 0.5));
    await ev(() => { const p = window.HX.G.players[0]; p.pos.set(85, 0, -27); });
    await H.sleep(800);
    const zb = await ev(() => window.zprobe(78, 102, -42, -22, [0.6, 1.6, 3, 5], 6.1, 0.6));
    const big = (list) => list.filter((s) => parseInt(s, 10) >= 4);
    console.log('  zprobe house:', zh.length ? '\n     ' + zh.slice(0, 10).join('\n     ') : 'nothing');
    console.log('  zprobe bank: ', zb.length ? '\n     ' + zb.slice(0, 10).join('\n     ') : 'nothing');
    check('house: no coplanar faces fighting (4+ hits)', big(zh).length === 0, big(zh).length);
    check('bank: no coplanar faces fighting (4+ hits)', big(zb).length === 0, big(zb).length);
    await ev(() => { const p = window.HX.G.players[0]; p.pos.set(-91, 0, 80); p.yaw = Math.PI; p.pitch = -0.35; });
    await H.sleep(1200);
    await H.shot(page, 'polish-03-house-floor');
  } catch (e) { fails++; console.log('ERROR', e.stack); }
  finally {
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    console.log('page errors:', errs.length ? errs.slice(0, 10) : 'none');
    if (errs.length) fails++;
    console.log(fails ? `${fails} FAILED` : 'ALL OK');
    process.exitCode = fails ? 1 : 0;
    await t.close();
  }
})();
