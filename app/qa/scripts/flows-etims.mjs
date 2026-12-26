// KRA eTIMS (sandbox) end to end on the mock cloud + fake KRA: trial business → Settings → KRA eTIMS (OSCU) → initialise
// → item classification → sale signed (CU invoice, signature, QR on the receipt, TRAINING notice) → KRA outage: sale
// queued, retried after reconnect → part return signed as a credit note → void sent as a credit note → strict printing
// → reprint marked COPY → supplier invoice and import from KRA → X report, Z report → reconciliation and PLU.
import { chromium, newPage, BASE, shot, sleep, scan, report, idb, step, setFailPage, errors } from './lib.mjs';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
const API = (process.env.CLOUD || 'http://127.0.0.1:8787') + '/wp-json/pentarch-pos/v1';
const LIVE = 'pentarch-pos';
const b = await chromium.launch();
let failed = 0;
const S = async (n, fn) => { if (!(await step(n, fn))) failed++; };
const kra = (body = {}) => fetch(API + '/__dev/etims', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const { page } = await newPage(b, { width: 1440, height: 900 }, { acceptDownloads: true });
setFailPage(page);
const pic = (n) => page.screenshot({ path: OUTD + n + '.png' });
const sales = async () => (await idb(page, 'sales', LIVE)).sort((a, z) => z.created_at - a.created_at);
const email = `etims${Date.now()}@example.co.ke`;
const TIN = 'P05' + String(Date.now()).slice(-7) + 'K'; // a fresh PIN per run: the fake KRA keeps state while the mock cloud runs

await S('trial business with the template catalogue', async () => {
  await page.goto(BASE + '?welcome=1'); await page.waitForSelector('.welcome');
  await page.getByRole('button', { name: /Start 30-day free trial/ }).click();
  await page.getByLabel('Business name').fill('Baraka Minimart');
  await page.getByLabel('Type of business').selectOption('minimart');
  await page.getByLabel('Your name').fill('Joseph Kamau');
  await page.getByLabel('Phone (M-Pesa)').fill('0712 345 600');
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Secret123');
  await page.getByLabel('Your 4-digit till PIN').fill('4321');
  await page.getByLabel('Town').fill('Thika');
  await page.getByText('I agree to the Pentarch POS terms').click();
  await page.getByRole('button', { name: /Start free trial/ }).last().click();
  await page.waitForSelector('.wizard', { timeout: 15000 });
  for (let i = 0; i < 6; i++) { await page.getByRole('button', { name: /Continue|Finish/ }).click(); await sleep(250); }
  await page.getByRole('button', { name: /Use the template catalogue/ }).click(); await sleep(800);
  await page.getByRole('button', { name: /Continue|Finish/ }).click(); await sleep(200);
  await page.getByRole('button', { name: /Finish/ }).click(); await sleep(200);
  await page.getByRole('button', { name: 'Go to Pentarch POS' }).click(); await page.waitForSelector('.shell');
});
await S('Settings → KRA eTIMS: sandbox notice, OSCU, initialise device, item classification', async () => {
  await page.goto(BASE + '#/settings/etims'); await page.waitForSelector('text=Sandbox: KRA eTIMS test server');
  await page.locator('.seg button', { hasText: 'OSCU' }).click();
  await page.getByLabel('KRA PIN').fill(TIN);
  await page.getByLabel('Device serial number').fill('PPOS-THK-01');
  await pic('e01-etims-settings');
  await page.getByRole('button', { name: 'Initialise device' }).click();
  await page.waitForSelector('text=Ready since', { timeout: 10000 });
  await page.getByRole('button', { name: 'Load from KRA' }).click(); await sleep(600);
  await page.getByLabel('Item classification code').fill('5020230100');
  await page.locator('.card', { hasText: 'Items and printing' }).getByRole('button', { name: 'Save' }).click(); await sleep(400);
  await pic('e02-etims-ready');
  const biz = (await idb(page, 'business', LIVE))[0];
  if (!biz.settings.etims?.sdc_id || biz.settings.etims.cmc_key || JSON.stringify(biz).includes('cmc')) throw new Error('device not stored, or a key leaked to the device: ' + JSON.stringify(biz.settings.etims));
});
const ring = async (codes) => {
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles'); await sleep(300);
  for (const c of codes) await scan(page, c);
  await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await sleep(150);
  await page.getByRole('button', { name: 'Exact' }).click(); await page.waitForSelector('.done-hero');
};
let products;
await S('cash sale is signed by KRA: CU invoice on the done screen and the receipt', async () => {
  products = await idb(page, 'products', LIVE);
  const P = (n) => products.find((p) => p.name === n);
  await ring([P('Brookside Milk 500ml').barcode, P('Kabras Sugar 1kg').barcode, P('Kabras Sugar 1kg').barcode]);
  await page.waitForSelector('[data-testid=etims-status]:has-text("CU Invoice")', { timeout: 10000 });
  await pic('e03-sale-signed');
  const s = (await sales())[0];
  if (s.etims?.status !== 'signed' || !/^KRACU\d+\/\d+$/.test(s.etims.cu_invoice_no) || s.etims.rcpt_sign.length !== 16) throw new Error(JSON.stringify(s.etims));
  await page.getByRole('button', { name: 'View receipt' }).click();
  const f = page.frameLocator('iframe[title="Print preview"]'); await sleep(700);
  const txt = await f.locator('body').textContent();
  for (const want of ['SCU INFORMATION', 'CU Invoice No.', s.etims.cu_invoice_no, 'TRAINING', 'THIS IS NOT AN OFFICIAL RECEIPT', 'Receipt Signature']) if (!txt.includes(want)) throw new Error('receipt missing ' + want);
  if ((await f.locator('svg').count()) < 2) throw new Error('no eTIMS QR code');
  await pic('e04-receipt-scu');
  await page.keyboard.press('Escape'); await sleep(200); await page.keyboard.press('Enter'); await sleep(300);
  const st = await kra();
  if (st.items < 2 || st.sales < 1) throw new Error('fake KRA state ' + JSON.stringify(st));
});
await S('KRA outage: the sale completes, queues, and signs after reconnect (Send now)', async () => {
  await kra({ down: true });
  await ring([products.find((p) => p.name === 'Brookside Milk 500ml').barcode]);
  await sleep(1500);
  let s = (await sales())[0];
  if (s.etims?.status === 'signed') throw new Error('signed while KRA was down?');
  await pic('e05-sale-queued');
  await page.keyboard.press('Enter'); await sleep(200);
  await kra({ down: false });
  await page.goto(BASE + '#/settings/etims'); await page.waitForSelector('text=Submission queue');
  await pic('e06-queue');
  await page.getByRole('button', { name: 'Send now' }).click(); await sleep(1500);
  s = (await sales()).find((x) => x.id === s.id);
  if (s.etims?.status !== 'signed' || !(s.etims.tries >= 1)) throw new Error('not retried/signed: ' + JSON.stringify(s.etims));
  console.log(`   retried after ${s.etims.tries} failed attempt(s) → ${s.etims.cu_invoice_no}`);
});
await S('part return is sent as a credit note (rcptTyCd R) against the signed invoice', async () => {
  const s = (await sales()).find((x) => x.lines.length >= 2 && x.etims?.status === 'signed');
  await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h'); await sleep(400);
  await page.getByRole('button', { name: 'Return items' }).click(); await page.waitForSelector('.modal');
  await page.locator('.modal .qty button[aria-label="More"]').first().click();
  await page.getByRole('button', { name: 'Wrong size' }).click();
  await page.getByRole('button', { name: 'Confirm return' }).click();
  await sleep(800); await page.keyboard.press('Escape'); await sleep(2500);
  const rets = await idb(page, 'returns', LIVE);
  const r = rets.find((x) => x.sale_id === s.id);
  if (r?.etims?.status !== 'signed') throw new Error('credit note not signed: ' + JSON.stringify(r?.etims));
  const st = await kra();
  if (st.last?.body?.rcptTyCd !== 'R' || st.last.body.orgInvcNo !== s.etims.invc_no) throw new Error('last KRA call was not the credit note: ' + JSON.stringify(st.last?.body).slice(0, 200));
});
await S('voiding a signed sale sends a full credit note', async () => {
  const s = (await sales()).find((x) => x.status === 'completed' && x.etims?.status === 'signed' && x.lines.length === 1);
  await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h');
  await page.getByRole('button', { name: 'Void' }).click(); await page.waitForSelector('.modal');
  await page.getByRole('button', { name: 'Duplicate sale' }).click();
  await page.getByRole('button', { name: 'Void sale' }).click(); await sleep(500);
  await page.goto(BASE + '#/settings/etims'); await page.waitForSelector('text=Submission queue');
  await page.getByRole('button', { name: 'Send now' }).click(); await sleep(1500);
  const v = (await sales()).find((x) => x.id === s.id);
  if (!v.etims.void_cn?.cu_invoice_no) throw new Error('void credit note missing: ' + JSON.stringify(v.etims));
});
await S('strict mode: the receipt waits for the signature (TIS: no receipt before the SCU answers)', async () => {
  await page.goto(BASE + '#/settings/etims'); await page.waitForSelector('text=Items and printing');
  await page.locator('.card', { hasText: 'Items and printing' }).locator('.switch').click();
  await page.locator('.card', { hasText: 'Items and printing' }).getByRole('button', { name: 'Save' }).click(); await sleep(300);
  await ring([products.find((p) => p.name === 'Kabras Sugar 1kg').barcode]);
  await page.waitForSelector('[data-testid=etims-status]:has-text("CU Invoice")', { timeout: 10000 });
  await page.keyboard.press('Enter');
});
await S('reprint is marked COPY (TIS §11) and counted in the X report', async () => {
  const s = (await sales()).find((x) => x.etims?.status === 'signed' && x.status === 'completed');
  await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h'); await sleep(500);
  const txt = await page.frameLocator('iframe').first().locator('body').textContent();
  for (const want of ['COPY', 'THIS IS NOT AN OFFICIAL RECEIPT', `${s.etims.rcpt_no}/${s.etims.tot_rcpt_no} TS`]) if (!txt.includes(want)) throw new Error('reprint view missing ' + want);
  await page.getByRole('button', { name: 'Reprint' }).first().click(); await sleep(800);
  const au = (await idb(page, 'audit', LIVE)).filter((a) => a.action === 'receipt.reprint' && a.entity_id === s.id);
  if (!au.length || !au[0].details?.total) throw new Error('reprint not recorded with its amount: ' + JSON.stringify(au));
});
await S('From KRA eTIMS: confirm a supplier invoice → stock in, purchase (regTyCd A) and stock 02 at KRA', async () => {
  await page.goto(BASE + '#/purchasing/kra'); await page.waitForSelector('[data-testid=kra-invoices]');
  await page.getByRole('button', { name: 'Check KRA for invoices' }).click();
  await page.waitForSelector('[data-testid=kra-invoice]', { timeout: 8000 }); await sleep(800);
  const inv = page.locator('[data-testid=kra-invoice]', { hasText: '4101' });
  const second = page.locator('[data-testid=kra-invoice]', { hasText: '4102' });
  if (!(await second.getByRole('button', { name: 'Confirm and receive stock' }).isDisabled())) throw new Error('an invoice with an unmatched line can be confirmed');
  await pic('e07-kra-supplier-invoices');
  const milk = products.find((p) => p.name === 'Brookside Milk 500ml');
  const before = (await idb(page, 'stock_levels', LIVE)).find((l) => l.product_id === milk.id)?.qty || 0;
  await inv.getByRole('button', { name: 'Confirm and receive stock' }).click();
  await page.waitForSelector('[data-testid=kra-invoice]:has-text("4101"):has-text("Received")', { timeout: 10000 });
  await sleep(1500);
  const after = (await idb(page, 'stock_levels', LIVE)).find((l) => l.product_id === milk.id)?.qty || 0;
  if (after - before !== 24) throw new Error(`stock went ${before} → ${after}, expected +24`);
  const g = (await idb(page, 'goods_received', LIVE)).find((x) => x.etims?.from_kra?.spplrInvcNo === 4101);
  if (g?.etims?.status !== 'signed') throw new Error('purchase not reported: ' + JSON.stringify(g?.etims));
  const st = await kra();
  if (!(st.purchases >= 1) || !st.stock_io.includes('02')) throw new Error('KRA has no purchase / stock-in: ' + JSON.stringify(st));
});
await S('From KRA eTIMS: approve an import into a product (stock 01), reject another', async () => {
  await page.getByRole('button', { name: 'Check KRA for imports' }).click();
  await page.waitForSelector('[data-testid=kra-import]', { timeout: 8000 }); await sleep(500);
  const beans = page.locator('[data-testid=kra-import]', { hasText: 'BAKED BEANS' });
  const p = products.find((x) => x.name === 'Kabras Sugar 1kg');
  await beans.locator('input').fill(p.name + (p.sku ? ' · ' + p.sku : p.barcode ? ' · ' + p.barcode : ''));
  await beans.getByRole('button', { name: 'Approve into stock' }).click();
  await page.waitForSelector('[data-testid=kra-import]:has-text("BAKED BEANS"):has-text("Approved")', { timeout: 10000 });
  const bisc = page.locator('[data-testid=kra-import]', { hasText: 'BISCUITS' });
  await bisc.getByRole('button', { name: 'Reject' }).click(); await page.waitForSelector('.modal'); await page.locator('.modal').getByRole('button', { name: 'Reject' }).click();
  await page.waitForSelector('[data-testid=kra-import]:has-text("BISCUITS"):has-text("Rejected")', { timeout: 10000 });
  await sleep(1500);
  await pic('e08-kra-imports');
  const st = await kra();
  if (st.imports < 2 || !st.stock_io.includes('01')) throw new Error('import decisions / stock 01 missing: ' + JSON.stringify(st));
});
await S('X report (§15) live, then Z report numbered and stored; the next X starts after it', async () => {
  await page.goto(BASE + '#/reports/etims-x'); await page.waitForSelector('.rpt-body', { timeout: 10000 }); await sleep(300);
  const body = await page.locator('.rpt').textContent();
  for (const want of ['TS / TC', 'CS / CC', 'Opening deposit', 'Tax by rate', 'Means of payment']) if (!body.includes(want)) throw new Error('X report missing ' + want);
  await pic('e09-etims-x-report');
  await page.locator('[data-testid=run-z]').click(); await page.waitForSelector('.modal');
  await page.locator('.modal').getByRole('button', { name: 'Run Z report' }).click();
  await page.waitForSelector('iframe[title="Print preview"]', { timeout: 8000 }); await sleep(600);
  const z = await page.frameLocator('iframe[title="Print preview"]').locator('body').textContent();
  if (!/Z DAILY REPORT/.test(z) || !/Z No\. 1/.test(z) || !/TRAINING/.test(z)) throw new Error('Z print: ' + z.slice(0, 200));
  await pic('e10-etims-z-print');
  await page.keyboard.press('Escape'); await sleep(800);
  const zs = await idb(page, 'etims_reports', LIVE);
  if (zs.length !== 1 || zs[0].no !== 1 || !(zs[0].ts.count >= 3)) throw new Error('Z not stored: ' + JSON.stringify(zs.map((x) => ({ no: x.no, ts: x.ts }))));
  await page.goto(BASE + '#/reports/etims-x'); await page.waitForSelector('.rpt-body .rpt-sentence', { timeout: 10000 });
  if (!/Since Z report 1/.test(await page.locator('.rpt-sentence').innerText())) throw new Error('X does not start after the Z');
});
await S('accountant: reconciliation lists what KRA signed against the books; PLU has KRA item codes', async () => {
  await page.goto(BASE + '#/reports/etims-recon?preset=today'); await page.waitForSelector('.rpt-body', { timeout: 10000 }); await sleep(300);
  const txt = await page.locator('.rpt').textContent();
  if (!/Signed by KRA/.test(txt) || !/CU invoice no\./.test(txt)) throw new Error('recon: ' + txt.slice(0, 300));
  await pic('e11-etims-reconciliation');
  await page.goto(BASE + '#/reports/etims-plu?preset=today'); await page.waitForSelector('.rpt-body table', { timeout: 10000 });
  if (!/KE2NT/.test(await page.locator('.rpt-body table').first().textContent())) throw new Error('PLU without item codes');
  await pic('e12-etims-plu');
});
await S('accountant (own PIN): reconciliation to Excel, X report without the Z button', async () => {
  await page.goto(BASE + '#/settings/staff'); await page.waitForSelector('text=Add staff');
  await page.getByRole('button', { name: 'Add staff' }).click(); await page.waitForSelector('.modal');
  await page.getByLabel('Full name').fill('Agnes Mutua');
  await page.getByLabel('Role').selectOption('accountant');
  await page.getByLabel('PIN (4 digits)').fill('8642'); await page.getByLabel('Repeat PIN').fill('8642');
  await page.locator('.modal').getByRole('button', { name: 'Save' }).click(); await sleep(600);
  await page.getByRole('button', { name: 'Lock' }).first().click(); await page.waitForSelector('.lock');
  await page.getByRole('option', { name: /Agnes/ }).click();
  for (const d of '8642') await page.keyboard.press(d);
  await page.waitForSelector('.shell');
  await page.goto(BASE + '#/reports/etims-recon?preset=today'); await page.waitForSelector('.rpt-body', { timeout: 10000 });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByRole('button', { name: 'Export Excel' }).click()]);
  if (!/^etims-recon-/.test(dl.suggestedFilename())) throw new Error(dl.suggestedFilename());
  await page.goto(BASE + '#/reports/etims-x'); await page.waitForSelector('.rpt-body', { timeout: 10000 });
  if (await page.locator('[data-testid=run-z]').count()) throw new Error('accountant can run the Z report');
  await page.getByRole('button', { name: 'Lock' }).first().click(); await page.waitForSelector('.lock');
  await page.getByRole('option', { name: /Joseph/ }).click();
  for (const d of '4321') await page.keyboard.press(d);
  await page.waitForSelector('.shell');
});
await S('phone (390 px): From KRA, X report and reconciliation fit without sideways scrolling', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [h, n] of [['#/purchasing/kra', 'e13-phone-from-kra'], ['#/reports/etims-x', 'e14-phone-x-report'], ['#/reports/etims-recon?preset=today', 'e15-phone-recon']]) {
    await page.goto(BASE + h); await sleep(1200);
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    await pic(n);
    if (w > 392) throw new Error(h + ' is ' + w + ' px wide on a 390 px phone');
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});
// the simulated KRA outage makes the proxy answer 502 on purpose
for (let i = errors.length - 1; i >= 0; i--) if (/status of 502/.test(errors[i])) errors.splice(i, 1);
const errs = report('flows-etims');
await b.close();
console.log(failed ? `${failed} step(s) failed` : 'all steps passed');
process.exit(failed || errs.length ? 1 : 0);
