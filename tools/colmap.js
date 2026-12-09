// prints an ASCII map of walk-blocking colliders: node tools/colmap.js x0 x1 z0 z1 [step]  (ALARM=1: after the alarm)
const H = require('./harness');
(async () => {
  const [x0, x1, z0, z1, st] = process.argv.slice(2).map(Number);
  const t = await H.start(); const { page } = t;
  try {
    await H.solo(page);
    if (process.env.ALARM) { await page.evaluate(() => { window.HX.fire('alarm'); }); await H.sleep(500); }
    const out = await page.evaluate((x0, x1, z0, z1, st) => {
      const HX = window.HX, rows = [];
      const bs = HX.boxes.filter((b) => !b.camOnly && (b.y0 || 0) < 1.2 && b.y1 > 0.3 && b.x1 > x0 && b.x0 < x1 && b.z1 > z0 && b.z0 < z1);
      for (let z = z0; z <= z1; z += st) {
        let row = (z.toFixed(1)).padStart(6) + ' ';
        for (let x = x0; x <= x1; x += st) row += bs.some((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) ? '#' : '.';
        rows.push(row);
      }
      return rows.join('\n') + '\n x: ' + x0 + ' .. ' + x1 + ' step ' + st;
    }, x0, x1, z0, z1, st || 0.5);
    console.log(out);
  } finally { await t.close(); }
})();
