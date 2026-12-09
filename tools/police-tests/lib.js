const puppeteer = require('puppeteer-core');   // npm install in tools/ (see tools/package.json)
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function open(opts = {}){
  const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720'] });
  const page = await browser.newPage();
  await page.setViewport({ width: opts.w || 1280, height: opts.h || 720 });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ' ' + m.text()); });
  await page.goto('http://localhost:7070/?t=' + Date.now(), { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.HX && !document.getElementById('loading'), { timeout: 120000 });
  return { browser, page, errs };
}
async function enterGame(page, pick, skip){
  if (!skip) {
  await page.click('#soloBtn'); await sleep(500);
  if (pick !== undefined) await page.evaluate((k) => { const b = document.querySelectorAll('#pickScr button.ch'); if (b[k]) b[k].click(); }, pick);
  await page.click('#pickGo'); }
  for (let i = 0; i < 200; i++) {
    const st = await page.evaluate(() => window.HX.G.step);
    if (st !== 'intro') break;
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' })); });
    await sleep(150);
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter' })); });
    await sleep(150);
  }
}
module.exports = { open, enterGame, sleep };
