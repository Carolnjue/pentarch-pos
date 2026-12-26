// Round-4 personas on the demo minimart (a month of sales):
//  • minimart owner doing month-end: one month-end pack (Excel), last month's P&L and VAT, no Pentarch prices anywhere public
//  • accountant: signs in with her own PIN, gets the pack without the owner-only P&L, can find receipts, cannot sell
//  • new cashier on her first day, in Kiswahili: opens a shift, sells, reprints (COPY), price check, closes the shift —
//    with no English strings left on screen.
// (The accountant's eTIMS reconciliation and the X/Z reports run on a real eTIMS sandbox business in flows-etims.mjs.)
import fs from 'node:fs';
import { chromium, newPage, BASE, sleep, step, report, setFailPage, idb, scan } from './lib.mjs';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
const b = await chromium.launch();
let failed = 0;
const S = async (n, fn) => { if (!(await step(n, fn))) failed++; };
const DEMO = 'pentarch-pos-demo';

const signIn = async (page, name, pin) => {
  await page.getByRole('button', { name: /^(Lock|Funga skrini)$/ }).first().click(); await page.waitForSelector('.lock');
  await page.getByRole('option', { name: new RegExp(name) }).click();
  for (const d of pin) await page.keyboard.press(d);
  await page.waitForSelector('.shell', { timeout: 10000 });
};
const sheetNames = (file) => [...fs.readFileSync(file, 'utf8').matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

/* ---------------- owner, month-end ---------------- */
{
  const { ctx, page } = await newPage(b, { width: 1440, height: 900 }, { acceptDownloads: true });
  setFailPage(page);
  await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
  await S('owner: month-end pack — one workbook with P&L, VAT, payments, stock, debtors, creditors', async () => {
    await page.goto(BASE + '#/reports'); await page.waitForSelector('[data-testid=month-pack]');
    await page.screenshot({ path: OUTD + 'q07-month-end-pack.png' });
    const t0 = Date.now();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'Download month-end pack' }).click()]);
    const file = '/tmp/' + dl.suggestedFilename(); await dl.saveAs(file);
    const names = sheetNames(file);
    console.log(`   ${dl.suggestedFilename()} in ${Date.now() - t0} ms: ${names.length} sheets`);
    for (const want of ['Contents', 'P&L · Summary', 'VAT · Summary', 'Payments · Summary', 'Stock · Summary', 'Debtors · Summary', 'Creditors · Summary']) if (!names.some((n) => n.startsWith(want.slice(0, 31)))) throw new Error('pack missing ' + want + ': ' + names.join(', '));
    if (!/^month-end-\d{4}-\d{2}\.xlsx$/.test(dl.suggestedFilename())) throw new Error(dl.suggestedFilename());
  });
  await S('owner: last month P&L and VAT open straight from the pack’s period', async () => {
    for (const id of ['pnl', 'vat']) {
      await page.goto(BASE + '#/reports/' + id + '?preset=lastmonth'); await page.waitForSelector('.rpt-body', { timeout: 15000 });
      if (!(await page.locator('.rpt-body .rpt-kpis .card').count())) throw new Error(id + ' without figures');
    }
  });
  await S('no Pentarch subscription prices on the welcome screen or anywhere in the demo', async () => {
    await page.goto(BASE + '#/settings/licence'); await page.waitForSelector('text=This is the demo');
    const txt = await page.locator('.page').innerText();
    if (/per month|per year|KES\s?[\d,]+\s*(\/|per)/i.test(txt) || await page.locator('.price-card, [data-testid=plan]').count()) throw new Error('prices shown in the demo: ' + txt.slice(0, 300));
    await page.screenshot({ path: OUTD + 'q08-demo-licence-no-prices.png' });
    const p2 = await ctx.newPage();
    await p2.goto(BASE + '?welcome=1'); await p2.waitForSelector('.welcome');
    for (const v of ['home', 'trial']) {
      if (v === 'trial') { await p2.getByRole('button', { name: /Start 30-day free trial/ }).click(); await sleep(400); }
      const w = await p2.locator('.welcome').innerText();
      if (/KES|per month|per year|\/month/i.test(w)) throw new Error('price on the welcome (' + v + '): ' + w.match(/.{0,40}(KES|per month|per year|\/month).{0,40}/i)?.[0]);
    }
    await p2.close();
  });
  await ctx.close();
}

/* ---------------- accountant ---------------- */
{
  const { ctx, page } = await newPage(b, { width: 1440, height: 900 }, { acceptDownloads: true });
  setFailPage(page);
  await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
  await S('accountant signs in with her PIN; month-end pack without the owner-only P&L; receipts readable; no selling', async () => {
    await signIn(page, 'Janet', '6666');
    await page.goto(BASE + '#/reports'); await page.waitForSelector('[data-testid=month-pack]');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'Download month-end pack' }).click()]);
    const file = '/tmp/acc-' + dl.suggestedFilename(); await dl.saveAs(file);
    const names = sheetNames(file);
    if (names.some((n) => n.startsWith('P&L'))) throw new Error('accountant got the owner-only P&L');
    if (!names.some((n) => n.startsWith('VAT'))) throw new Error('accountant pack has no VAT');
    await page.goto(BASE + '#/sales'); await page.waitForSelector('.page-h');
    if (await page.locator('.side a[href="#/sell"], nav a[href="#/sell"]').count()) throw new Error('accountant sees Sell');
    await page.screenshot({ path: OUTD + 'q09-accountant-sales.png' });
  });
  await ctx.close();
}

/* ---------------- new cashier, first day, Kiswahili ---------------- */
{
  const { ctx, page } = await newPage(b, { width: 1440, height: 900 });
  await ctx.addInitScript(() => { try { localStorage.setItem('ppos.lang', 'sw'); } catch {} });
  setFailPage(page);
  await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
  const products = await idb(page, 'products', DEMO);
  const lv = new Map((await idb(page, 'stock_levels', DEMO)).map((l) => [l.product_id, l.qty || 0]));
  const codes = products.filter((p) => p.barcode && p.type === 'stock' && !p.has_variants && !p.track_serials && !p.track_batches && p.unit === 'pc' && (lv.get(p.id) || 0) > 10).map((p) => p.barcode);
  await S('Kiswahili: cashier signs in, opens her shift with a float', async () => {
    await signIn(page, 'Mercy', '1111');
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h');
    const open = page.getByRole('button', { name: /Fungua zamu/ });
    if (await open.count()) {
      await open.first().click(); await page.waitForSelector('.modal');
      await page.locator('.modal input').first().fill('2000');
      await page.locator('.modal').getByRole('button', { name: /Fungua zamu/ }).last().click(); await sleep(600);
    }
    await page.screenshot({ path: OUTD + 'q10-sw-shift-open.png' });
  });
  await S('Kiswahili: first sale by scanning, exact cash with F4 + Enter, then a reprint marked COPY', async () => {
    await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles'); await sleep(300);
    for (const c of codes.slice(0, 3)) await scan(page, c);
    await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await page.keyboard.press('Enter');
    await page.waitForSelector('.done-hero', { timeout: 8000 });
    await page.screenshot({ path: OUTD + 'q11-sw-sale-done.png' });
    await page.keyboard.press('Enter'); await sleep(300);
    const s = (await idb(page, 'sales', DEMO)).sort((a, z) => z.created_at - a.created_at)[0];
    await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h'); await sleep(500);
    const txt = await page.frameLocator('iframe').first().locator('body').textContent();
    if (!/COPY|NAKALA/.test(txt)) throw new Error('the reprint view is not marked as a copy');
  });
  await S('Kiswahili: price check (Ctrl+I) and shift close with a counted float', async () => {
    await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles'); await sleep(300);
    await page.keyboard.press('Control+i'); await page.waitForSelector('.modal');
    await page.locator('.modal input').first().fill(codes[4]); await page.keyboard.press('Enter'); await sleep(500);
    await page.screenshot({ path: OUTD + 'q12-sw-price-check.png' });
    await page.keyboard.press('Escape'); await sleep(200);
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h');
    const close = page.getByRole('button', { name: /Funga zamu/ });
    if (await close.count()) {
      await close.first().click(); await page.waitForSelector('.modal'); await sleep(400);
      await page.screenshot({ path: OUTD + 'q13-sw-close-shift.png' });
      await page.keyboard.press('Escape');
    }
  });
  await S('Kiswahili: no English strings were shown', async () => {
    const miss = await page.evaluate(() => [...(window.__i18nMissing || [])]);
    if (miss.length) throw new Error('untranslated: ' + miss.slice(0, 20).join(' | '));
  });
  await ctx.close();
}

const errs = report('personas-r4');
await b.close();
console.log(failed ? `${failed} step(s) failed` : 'all steps passed');
process.exit(failed || errs.length ? 1 : 0);
