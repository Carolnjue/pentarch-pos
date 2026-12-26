// 1.4.2 rough edges found in the simulated trading days, each pinned by a browser check:
//  1. after a sale, F9 then typing a name lands in the customer search (focus was pulled back to the product search)
//  2. the receipt's activity log reads "Sale made", not "sale.create"
//  3. on a portrait tablet (768 px) the product search keeps at least 240 px and the top bar fits
//  4. "Receive with 1 difference" (not "1 differences") — singular copy for counts of one
import { chromium, newPage, BASE, sleep, step, report, setFailPage, idb, scan } from './lib.mjs';
const b = await chromium.launch();
let failed = 0;
const S = async (n, fn) => { if (!(await step(n, fn))) failed++; };
let { ctx, page } = await newPage(b, { width: 1366, height: 768 });
setFailPage(page);
await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
const P = (await idb(page, 'products')).filter((p) => p.barcode && p.unit === 'pc' && !p.has_variants && !p.track_serials);

await S('after a sale, F9 and typing a name goes into the customer search', async () => {
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles'); await sleep(500);
  await scan(page, P[0].barcode); await page.keyboard.press('F4'); await page.waitForSelector('.tender');
  await page.keyboard.press('Enter'); await page.waitForSelector('.done-hero');
  await page.keyboard.press('Enter'); await page.waitForSelector('.tender', { state: 'detached' });
  await page.keyboard.press('F9'); await page.waitForSelector('.modal');
  for (const ch of 'Wanjiku') { await page.keyboard.press(ch); await sleep(110); }
  const v = await page.locator('.modal input').first().inputValue();
  const search = await page.locator('.sell .search input').inputValue();
  if (v !== 'Wanjiku' || search) throw new Error(`customer search "${v}", product search "${search}"`);
  await page.keyboard.press('Escape');
});
await S('the receipt page activity log shows what happened in words', async () => {
  const s = (await idb(page, 'sales')).sort((a, z) => z.created_at - a.created_at)[0];
  await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h'); await sleep(500);
  const log = await page.locator('.card', { hasText: 'Activity log' }).innerText();
  if (/sale\.create|[a-z]+\.[a-z_]+/.test(log.replace(/\d+\.\d+/g, ''))) throw new Error('raw action code: ' + log.slice(0, 200));
  if (!/Sale made/.test(log)) throw new Error('no "Sale made": ' + log.slice(0, 200));
});
await ctx.close();

({ ctx, page } = await newPage(b, { width: 768, height: 1024 }));
setFailPage(page);
await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
await S('portrait tablet: the product search keeps at least 240 px and nothing scrolls sideways', async () => {
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles'); await sleep(600);
  const w = await page.locator('.sell .search').evaluate((e) => e.getBoundingClientRect().width);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.screenshot({ path: (process.env.OUTD || '/home/claude/out/pos/') + 're-tablet-sell.png' });
  if (w < 240 || wide > 1) throw new Error(`search ${w} px, page ${wide} px too wide`);
});
await ctx.close();

({ ctx, page } = await newPage(b, { width: 1366, height: 768 }));
setFailPage(page);
await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
await S('counts of one read in the singular ("Receive with 1 difference")', async () => {
  await page.goto(BASE + '#/inventory/transfers/new'); await sleep(800);
  const x = P.find((p) => p.track_stock !== false);
  await scan(page, x.barcode); await scan(page, x.barcode);
  await page.getByRole('button', { name: 'Send stock' }).click();
  const yes = page.getByRole('button', { name: 'Yes, send' }); await sleep(300); if (await yes.count()) await yes.click();
  await page.waitForSelector('text=Stock sent to', { timeout: 8000 });
  await page.getByRole('button', { name: 'View transfer' }).click(); await page.waitForSelector('text=On the way');
  await page.getByRole('button', { name: /Receive for/ }).click();
  await page.getByLabel('Received quantity of ' + x.name).fill('1');
  const btn = page.getByRole('button', { name: /^Receive with 1 difference$/ });
  if (!(await btn.count())) throw new Error('button text: ' + (await page.getByRole('button', { name: /Receive with/ }).innerText()));
});
await S('every settings switch has a name a screen reader can read', async () => {
  const bad = [];
  for (const r of ['business', 'tax', 'etims', 'receipt', 'printing', 'payments', 'selling', 'modules', 'language']) {
    await page.goto(BASE + '#/settings/' + r); await sleep(700);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('input[role=switch]')].filter((el) => {
      const by = el.getAttribute('aria-labelledby'); const named = (el.getAttribute('aria-label') || (by && document.getElementById(by)?.textContent) || el.closest('label')?.textContent || '').trim();
      return !named;
    }).length);
    if (unnamed) bad.push(`${r}: ${unnamed}`);
  }
  if (bad.length) throw new Error('switches with no name — ' + bad.join(', '));
  await page.goto(BASE + '#/settings/modules'); await sleep(500);
  if (!(await page.getByRole('switch', { name: 'Credit sales (debtors)' }).count())) throw new Error('the Credit sales switch is not found by its name');
});
await S('a cashier counts blind: no expected cash on the shifts page or the X report', async () => {
  await page.keyboard.press('Control+l'); await page.waitForSelector('.lock');
  await page.getByRole('option', { name: /Mercy/ }).click(); for (const d of '1111') await page.keyboard.press(d);
  await page.waitForSelector('.shell', { timeout: 10000 });
  await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h');
  if (await page.getByRole('button', { name: 'Open shift' }).count()) {
    await page.getByRole('button', { name: 'Open shift' }).first().click(); await page.waitForSelector('.modal');
    await page.getByRole('button', { name: 'KES 2,000' }).click();
    await page.locator('.modal').getByRole('button', { name: 'Open shift' }).click(); await sleep(500);
  }
  await page.waitForSelector('text=Blind count', { timeout: 5000 });
  if (await page.getByText('Expected cash in drawer').count()) throw new Error('expected cash is shown to the cashier');
  await page.screenshot({ path: '/home/claude/out/pos/re-blind-shift.png' });
  await page.getByRole('button', { name: 'X report' }).click(); await page.waitForSelector('iframe[title="Print preview"]'); await sleep(400);
  const x = await page.frameLocator('iframe[title="Print preview"]').locator('body').textContent();
  if (/Expected cash/.test(x)) throw new Error('the X report shows the cashier the expected cash');
  if (!/blind/.test(x)) throw new Error('the X report does not say the count is blind');
  await page.keyboard.press('Escape');
});
await ctx.close();
const errs = report('rough-edges');
await b.close();
console.log(failed ? `${failed} step(s) failed` : 'all steps passed');
process.exit(failed || errs.length ? 1 : 0);
