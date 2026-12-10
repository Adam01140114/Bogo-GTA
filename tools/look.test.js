// A tour of the big world for screenshots and numbers: puts the getaway car at each place, facing a view, waits for
// the camera to settle, then saves tools/.out/look-<place>.png and prints draw calls, triangles and fps.
//   node tools/look.test.js [place ...]     (NIGHT=1: at night)
'use strict';
const H = require('./harness');
const PLACES = {
  ring:      [205, -60, Math.PI, 'the Acorn Ring, east side'],
  bridge:    [330, 3, -Math.PI / 2, 'driving onto the Golden Acorn Bridge'],
  deck:      [455, 3, -Math.PI / 2, 'mid-span on the Golden Acorn Bridge'],
  quay:      [357, -60, Math.PI * 0.85, 'River Drive, looking at the bridge'],
  millrace:  [330, 620, -Math.PI / 2, 'the Millrace Bridge'],
  route9:    [-380, -24, Math.PI / 2 + 0.2, 'Route 9 through Hazel Hollow'],
  gas:       [-262, -2, Math.PI / 2 + 0.4, 'the Gulp & Go and the Rusty Acorn Diner'],
  tunnel:    [-570, 4, Math.PI / 2, 'the Acorn Ridge tunnel'],
  lake:      [-930, 420, Math.PI * 0.75, 'Lake Whiskers'],
  pinewood:  [-200, 535, Math.PI / 2, 'Old Mill Road, Pinewood'],
  oakridge:  [0, -400, 0, 'Oak Avenue, Oakridge'],
  plaza:     [120, -222, 0.3, 'Burrowdale Plaza'],
  docks:     [556, -250, 0, 'Quay Road, Port Pinecone'],
  beach:     [868, 120, 0, 'Shore Road by Acorn Beach'],
  golf:      [-10, 330, Math.PI * 0.9, 'past the golf course'],
  speedway:  [575, 200, -Math.PI / 2, 'Speedway Way, into Acorn Speedway'],
  airport:   [-146, 690, Math.PI * 0.85, 'Airport Road, the apron and the runway'],
  meadow:    [-330, 300, Math.PI * 0.6, 'the fields off Old Mill Road']
};
(async () => {
  const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PLACES);
  const t = await H.start(); const { page } = t;
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  try {
    await H.solo(page);
    await ev(() => { const P = window.HeistPolice; if (P && P.debug) P.debug.clear(); });
    // (HOUR=13.5 picks any hour; NIGHT=1 is 22:00; otherwise the game's own clock)
    const hour = process.env.NIGHT ? 22 : process.env.HOUR ? +process.env.HOUR : null;
    if (hour !== null) await ev((h) => { if (window.HX.setTimeOfDay) window.HX.setTimeOfDay(h, Infinity); }, hour);
    console.log('world look:', JSON.stringify(await ev(() => window.HeistWorldLook && window.HeistWorldLook.stats)));
    for (const k of want) {
      const [x, z, h, label] = PLACES[k];
      await ev((x, z, h) => { const HX = window.HX, p = HX.G.players[0]; if (!p.car) { const c = HX.G.car; HX.seatPlayer(p, c, 0); } const c = p.car; c.pos.set(x, 0, z); c.h = h; c.speed = 0; c.ph = null; p.yaw = h; }, x, z, h);
      await H.sleep(2500);
      const pf = await H.perf(page), fps = await H.fps(page, 1500);
      console.log(`${k.padEnd(9)} calls ${String(pf.calls).padStart(4)}  tris ${String(pf.tris).padStart(7)}  fps ${fps}   ${label}`);
      await H.shot(page, 'look-' + k + (process.env.NIGHT ? '-night' : ''));
    }
  } finally {
    const errs = t.errors.filter((e) => !/favicon/.test(e));
    console.log('page errors:', errs.length ? errs.slice(0, 10) : 'none');
    await t.close();
  }
})();
