// Squirrel Heist online: one page makes a room, another joins it; check the two stay in step
const puppeteer = require('puppeteer-core');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const launch = () => puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=480,300', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'], defaultViewport: { width: 480, height: 300 } });
  const browsers = [await launch(), await launch()];
  const errors = [];
  let bi = 0;
  const open = async (name) => {
    const pg = await browsers[bi++].newPage();
    pg.on('pageerror', e => errors.push(name + ': ' + e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(name + ' console: ' + m.text()); });
    await pg.goto('http://localhost:7070/', { waitUntil: 'load', timeout: 180000 }); await pg.waitForFunction(() => window.HX && window.HX.G, { timeout: 180000 }); await wait(1500);
    return pg;
  };
  const A = await open('host'), B = await open('guest');
  const ev = (pg, fn, ...a) => pg.evaluate(fn, ...a);
  const until = async (pg, fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await ev(pg, fn); if (v) return v; await wait(250); } return null; };
  const key = (pg, k, down) => ev(pg, (k, d) => window.dispatchEvent(new KeyboardEvent(d === false ? 'keyup' : 'keydown', { code: k })), k, down);
  const tap = async (pg, k) => { await key(pg, k, true); await key(pg, k, false); };
  const res = {};
  // make the room, join it
  await ev(A, () => document.getElementById('onlineBtn').click()); await wait(500);
  await ev(A, () => document.getElementById('netCreate').click());
  const code = await until(A, () => document.getElementById('netCodeShow').textContent, 30000);
  res.code = code;
  await ev(B, () => document.getElementById('onlineBtn').click()); await wait(500);
  await ev(B, (c) => { document.getElementById('netCode').value = c; document.getElementById('netJoin').click(); }, code);
  await until(B, () => document.querySelectorAll('#netChars .ch').length, 120000);
  res.joinState = await ev(B, () => [document.getElementById('netRoom').hidden, document.getElementById('netNote').textContent, document.querySelectorAll('#netChars .ch').length].join(' | '));
  if (!(await ev(B, () => document.querySelectorAll('#netChars .ch').length))) { console.log(JSON.stringify(res)); for (const b of browsers) await b.close(); return; }
  // guest picks Soto
  await ev(B, () => document.querySelectorAll('#netChars .ch')[3].click());
  await until(A, () => /Partner: Soto/.test(document.getElementById('netWho').textContent), 20000);
  res.lobbyHost = await ev(A, () => document.getElementById('netWho').textContent + ' | start enabled: ' + !document.getElementById('netGo').disabled);
  res.lobbyGuest = await ev(B, () => document.getElementById('netWho').textContent);
  await ev(A, () => document.getElementById('netGo').click());
  res.guestStarted = await until(B, () => __heist.G.phase === 'play' ? __heist.G.step + ' ' + __heist.G.players.map(p => p.ctrl).join('/') : 0, 32000);
  // the guest moves the scene along; the host's scene follows
  // the guest holds to skip the opening: it should end for the host too
  await wait(3000); await key(B, 'Space', true); await wait(3500); await key(B, 'Space', false);
  res.hostAfterGuestSkip = await until(A, () => __heist.G.step !== 'intro' ? __heist.G.step : 0, 30000);
  res.afterIntro = [await ev(A, () => __heist.G.step), await ev(B, () => __heist.G.step)];
  // the guest walks to the car and gets in first: it drives
  await ev(B, () => { const me = __heist.G.players[1]; me.pos.set(-86.8, 0, 70.5); });
  await wait(1200);
  await tap(B, 'KeyE');
  res.guestSeat = await until(A, () => { const c = __heist.G.car; return c.seats[0] === 1 ? 'host sees guest driving' : 0; }, 6000);
  await ev(A, () => { __heist.G.players[0].pos.set(-81.2, 0, 70.5); }); await wait(800);
  await tap(A, 'KeyE');
  res.step = await until(B, () => __heist.G.step === 'drive' ? 'guest sees drive' : 0, 30000);
  res.seatsGuest = await ev(B, () => __heist.G.car.seats.join(','));
  // the guest drives: the host's car follows
  const c0 = await ev(A, () => [__heist.G.car.pos.x, __heist.G.car.pos.z]);
  await key(B, 'KeyW', true); await wait(2500); await key(B, 'KeyW', false); await wait(1200);
  const cA = await ev(A, () => [__heist.G.car.pos.x, __heist.G.car.pos.z]), cB = await ev(B, () => [__heist.G.car.pos.x, __heist.G.car.pos.z]);
  res.carMoved = { host: +(Math.hypot(cA[0] - c0[0], cA[1] - c0[1])).toFixed(1), apart: +(Math.hypot(cA[0] - cB[0], cA[1] - cB[1])).toFixed(2) };
  // alarm on the host: the guest sees stars, guards and cops as they come
  await ev(A, () => { __heist.alarm(); __heist.G.policeT = 0; });
  res.guestAlarm = await until(B, () => __heist.G.alarm && __heist.G.stars === 3 ? 'stars ' + __heist.G.stars : 0, 30000);
  res.guestNpcs = await until(B, () => { const n = __heist.npcs.length, p = __heist.cars.filter(c => c.kind === 'police').length; return p ? n + ' people, ' + p + ' police cars' : 0; }, 30000);
  // the guest shoots a guard (straight at it): the host's guard takes the damage
  const hit = await ev(B, () => {
    const g = __heist.npcs.find(n => n.type === 'guard'); if (!g) return 'no guard';
    const G = __heist.G, me = G.players[1];
    return g.id;
  });
  res.guardId = hit;
  res.errors = errors;
  console.log(JSON.stringify(res, null, 1));
  for (const b of browsers) await b.close();
})().catch(e => { console.error(String(e).slice(0, 500)); process.exit(1); });
