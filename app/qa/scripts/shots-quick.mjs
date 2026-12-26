import { chromium, newPage, BASE, sleep } from './lib.mjs';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
const type = process.env.TYPE || 'duka';
const b = await chromium.launch();
for (const [name, vp] of [['desk', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  const { page } = await newPage(b, vp);
  await page.goto(BASE + '?demo=1&type=' + type); await page.waitForSelector('.shell', { timeout: 30000 });
  for (const r of (process.env.ROUTES || 'sell').split(',')) {
    await page.goto(BASE + '#/' + r); await sleep(900);
    await page.screenshot({ path: `${OUTD}${process.env.PFX || 'v'}-${name}-${type}-${r.replace(/\//g, '_')}.png` });
    const sw = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    if (sw[0] > sw[1]) console.log('HSCROLL', name, r, sw);
  }
}
await b.close();
