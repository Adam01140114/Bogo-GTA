// Headless test harness: starts the game server on a spare port, opens Chrome (Mac or Windows), and gives
// helpers to start a solo game, hold keys, teleport and read state. Used by tools/*.test.js.
//   const H = require('./harness'); const t = await H.start(); ... await t.close();
// Env: CHROME=path to Chrome, GL=swiftshader to force software rendering, PORT=port, HEADFUL=1 to watch.
'use strict';
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = process.env.CHROME || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome');
const ROOT = path.join(__dirname, '..');

function waitHealth(port, ms = 15000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const poke = () => http.get({ host: '127.0.0.1', port, path: '/health' }, (r) => { r.resume(); r.statusCode === 200 ? resolve() : retry(); }).on('error', retry);
    const retry = () => (Date.now() - t0 > ms ? reject(new Error('server did not start')) : setTimeout(poke, 200));
    poke();
  });
}

// a port nobody is listening on (ask the OS for one)
function freePort() {
  return new Promise((resolve, reject) => { const srv = require('net').createServer(); srv.once('error', reject); srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); }); });
}
async function start(opts = {}) {
  const port = Number(process.env.PORT || opts.port || await freePort());
  const server = spawn(process.execPath, ['--max-http-header-size=65536', path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  await waitHealth(port);
  const soft = process.env.GL === 'swiftshader' || (process.platform !== 'darwin' && process.env.GL !== 'gpu');
  const args = [`--window-size=${opts.w || 1280},${opts.h || 720}`, '--autoplay-policy=no-user-gesture-required', '--mute-audio',
    ...(soft ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']),
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  const launch = () => puppeteer.launch({ executablePath: CHROME, headless: process.env.HEADFUL ? false : 'new', args, protocolTimeout: 600000 });
  const browser = await launch();
  const t = { port, server, browser, base: `http://127.0.0.1:${port}`, errors: [], pages: [], more: [] };
  // another browser on the same server (online play: one page each, like two computers)
  t.second = async (o = {}) => { const b = await launch(); t.more.push(b); return openPage(Object.assign({}, t, { browser: b, pages: t.pages }), o); };
  t.page = await openPage(t, opts);
  t.close = async () => { for (const b of [browser, ...t.more]) { try { await b.close(); } catch {} } try { server.kill(); } catch {} };
  return t;
}

async function openPage(t, opts = {}) {
  const page = await t.browser.newPage();
  if (opts.device) await page.emulate(puppeteer.KnownDevices[opts.device]);    // e.g. 'iPhone 13': touch, so the game picks quality 'low'
  else await page.setViewport({ width: opts.w || 1280, height: opts.h || 720 });
  if (opts.autopilot !== false) await page.evaluateOnNewDocument(require('fs').readFileSync(path.join(__dirname, 'autopilot.js'), 'utf8'));
  const label = 'p' + t.pages.length;
  page.on('pageerror', (e) => t.errors.push(`${label} PAGEERR ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') t.errors.push(`${label} ${m.type()} ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) t.errors.push(`${label} HTTP ${r.status()} ${r.url().replace(t.base, '')}`); });
  // (the game opens in the endless world; the older tests are about the hand-made one: ?classic unless asked)
  // (the tests were written for the chase camera: they get it unless they ask for the top view, opts.view 'top')
  const q0 = opts.query !== undefined ? opts.query : '?classic', q1 = /view=/.test(q0) || opts.view === 'top' ? q0 : q0 + (q0.indexOf('?') >= 0 ? '&' : '?') + 'view=chase';
  await page.goto(`${t.base}/${q1}`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.HX && window.HX.G && !document.getElementById('loading'), { timeout: 180000, polling: 500 });
  t.pages.push(page);
  return page;
}

// Solo game, intro skipped; resolves when the mission is past the intro.
async function solo(page, pick) {
  await page.click('#soloBtn'); await sleep(400);
  if (pick !== undefined) await page.evaluate((k) => { const b = document.querySelectorAll('#pickScr button.ch'); if (b[k]) b[k].click(); }, pick);
  await page.click('#pickGo');
  for (let i = 0; i < 400; i++) {
    const st = await page.evaluate(() => window.HX.G.step);
    if (st !== 'intro') return st;
    await page.keyboard.down('Enter'); await sleep(90); await page.keyboard.up('Enter'); await sleep(90);
  }
  throw new Error('intro never ended');
}

const hold = async (page, code, ms) => { await page.keyboard.down(code); await sleep(ms); await page.keyboard.up(code); };
const tap = (page, code) => hold(page, code, 120);

// game state snapshot for logs
const state = (page) => page.evaluate(() => {
  const HX = window.HX, G = HX.G, p = G.players[0];
  const c = p.car;
  const r = (v) => Math.round(v * 100) / 100;
  return { step: G.step, phase: G.phase, stars: G.stars, pos: [r(p.pos.x), r(p.pos.z)], inCar: !!c, seat: p.seat,
    car: c ? { id: c.id, kind: c.kind, pos: [r(c.pos.x), r(c.pos.z)], h: r(c.h), speed: r(c.speed), hp: c.hp && Math.round(c.hp) } : null };
});

const shot = async (page, name) => { const dir = path.join(__dirname, '.out'); require('fs').mkdirSync(dir, { recursive: true }); await page.screenshot({ path: path.join(dir, name + '.png') }); };
const perf = (page) => page.evaluate(() => { const i = window.HX.renderer.info.render; return { calls: i.calls, tris: i.triangles }; });
// frames per second measured over ms of real time (the page's own rAF)
const fps = (page, ms = 2000) => page.evaluate((ms) => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(Math.round(n * 1000 / (performance.now() - t0))); }; requestAnimationFrame(f); }), ms);

module.exports = { start, openPage, solo, hold, tap, state, sleep, shot, perf, fps };
