// UI redesign 2027 — end-to-end pass at 1440 and 390: till (tiles, list, rail, quick keys, multiplier, wedge bursts,
// scan-anywhere, scale barcodes, camera dialog), tender (cash, split, voucher), receipts, reports + Excel formulas,
// presets (car wash, electronics/solar, pharmacy, restaurant, salon) and a no-horizontal-scroll sweep.
// Run: vite preview on :4173 + mock cloud on :8787.  OUTD=<dir> for screenshots (default /home/claude/out/pos/).
import { chromium, BASE, sleep, idb, step, setFailPage, errors, report } from './lib.mjs';
import { mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
mkdirSync(OUTD, { recursive: true });
const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
let failed = 0;
const S = async (name, fn) => { if (!(await step(name, fn))) failed++; };
const DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };

async function open(vp, type, extra = {}) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, acceptDownloads: true, permissions: ['camera'], ...extra });
  await ctx.addInitScript(() => { try { localStorage.setItem('ppos.tour.sell', 'done'); } catch {} });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  setFailPage(page);
  if (type) { await page.goto(BASE + '?demo=1&type=' + type); await page.waitForSelector('.shell', { timeout: 30000 }); }
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: OUTD + name + '.png' });
/** Keyboard-wedge burst: ~8 ms per character, then Enter. */
async function burst(page, code) { for (const ch of code) await page.keyboard.press(ch, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(160); }
const lines = (page) => page.locator('.cart .line').count();
const hscroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const ean = (d12) => { let s = 0; for (let i = 0; i < 12; i++) s += +d12[i] * (i % 2 ? 3 : 1); return d12 + ((10 - (s % 10)) % 10); };

/* ===================== 1440 desktop ===================== */
{
  const { page } = await open(DESK, null);
  await S('welcome screen (list of three actions, no card grid)', async () => {
    await page.goto(BASE + '?welcome=1'); await page.waitForSelector('.choice-list'); await sleep(300);
    if ((await page.locator('.choice').count()) !== 3) throw new Error('expected 3 actions');
    await shot(page, 'd01-welcome');
  });
  await page.goto(BASE + '?demo=1&type=duka'); await page.waitForSelector('.shell', { timeout: 30000 });
  const products = await idb(page, 'products');
  const P = (n) => products.find((p) => p.name === n);
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles .tile'); await sleep(500);

  await S('till opens with search focused, quiet tiles, rail and F-key bar', async () => {
    const focused = await page.evaluate(() => document.activeElement?.matches('.sell .search input'));
    if (!focused) throw new Error('search not focused');
    if (!(await page.locator('.rail .rail-a').count())) throw new Error('no category rail');
    if ((await page.locator('.fkeys button').count()) < 9) throw new Error('F-key bar missing');
    if (await page.locator('.tile .ci').count()) throw new Error('old icon bubbles still on tiles');
    await shot(page, 'd02-till-quick-keys');
  });
  await S('category rail filters, list mode shows stock + price columns', async () => {
    await page.locator('.rail-a', { hasText: 'Flour' }).first().click(); await sleep(200);
    await shot(page, 'd03-till-category');
    await page.locator('.view-seg button').nth(1).click(); await sleep(200);
    if (!(await page.locator('.plist .prow').count())) throw new Error('list empty');
    await shot(page, 'd04-till-list');
    await page.locator('.view-seg button').nth(0).click();
  });
  await S('wedge bursts add + merge; focus returns to search after a tile tap', async () => {
    const milk = P('Brookside Milk 500ml'), sugar = P('Kabras Sugar 1kg');
    await page.locator('.rail-a', { hasText: 'All products' }).click(); await sleep(150);
    await page.locator('.tile').first().click(); await sleep(150);
    const f = await page.evaluate(() => document.activeElement?.matches('.sell .search input'));
    if (!f) throw new Error('focus did not come back to search');
    await burst(page, milk.barcode); await burst(page, milk.barcode); await burst(page, sugar.barcode);
    if ((await lines(page)) < 2) throw new Error('lines ' + (await lines(page)));
    if (await page.locator('.tender').count()) throw new Error('Enter after scan opened the tender');
  });
  await S('burst while focus is on a cart line (not the search box) still rings up', async () => {
    await page.locator('.cart .line').first().click(); await sleep(100);
    const before = await lines(page);
    await burst(page, P('Kimbo 1kg').barcode);
    if ((await lines(page)) !== before + 1) throw new Error('scan lost');
  });
  await S('quantity multiplier: type 4* then scan', async () => {
    await page.keyboard.press('F2'); await page.keyboard.type('4*'); await sleep(100);
    if (!(await page.locator('.search .mult').count())) throw new Error('no multiplier pill');
    await shot(page, 'd05-multiplier');
    await burst(page, P('Jogoo Maize Flour 2kg').barcode);
    const q = await page.locator('.cart .line').last().locator('.q').innerText();
    if (q.trim() !== '4') throw new Error('qty ' + q);
  });
  await S('search popup with SKU/barcode, stock and price', async () => {
    await page.keyboard.press('F2'); await page.keyboard.type('brook'); await sleep(200);
    if (!(await page.locator('.results-pop .res').count())) throw new Error('no results');
    await shot(page, 'd06-search');
    await page.keyboard.press('Escape');
  });
  await S('unknown barcode shows "not found" with Add product', async () => {
    await burst(page, ean('616100000999'));
    await page.waitForSelector('.toast:has-text("not found")', { timeout: 3000 });
  });
  await S('quick keys: edit mode, add, reorder, remove, saved to settings', async () => {
    await page.locator('.rail-a', { hasText: 'Quick keys' }).click(); await sleep(150);
    const n0 = await page.locator('.tiles .tile:not(.add-tile)').count();
    await page.getByRole('button', { name: 'Edit quick keys' }).click(); await sleep(150);
    await page.locator('.tile .qk-ops button').nth(1).click(); await sleep(300); // move first later
    await page.getByRole('button', { name: 'Add product' }).first().click();
    await page.waitForSelector('.modal input'); await page.keyboard.type('omo'); await sleep(200); await page.keyboard.press('Enter'); await sleep(400);
    await shot(page, 'd07-quick-keys-edit');
    const n1 = await page.locator('.tiles .tile.qk-edit').count();
    if (n1 !== n0 + 1) throw new Error(`quick keys ${n0} → ${n1}`);
    await page.locator('.tile.qk-edit').last().locator('.qk-ops .danger').click(); await sleep(300);
    await page.getByRole('button', { name: 'Done' }).click();
    const biz = (await idb(page, 'business'))[0];
    if (!Array.isArray(biz.settings.quick_keys) || biz.settings.quick_keys.length !== n0) throw new Error('quick_keys not saved: ' + JSON.stringify(biz.settings.quick_keys));
  });
  await S('quick-key pages: add a page, put a product on it, switch with Alt+2, rename, delete', async () => {
    await page.locator('.rail-a', { hasText: 'Quick keys' }).click(); await sleep(150);
    await page.getByRole('button', { name: 'Edit quick keys' }).click(); await sleep(150);
    await page.locator('.qk-pages .add').click(); await page.waitForSelector('.modal input');
    await page.keyboard.type('Drinks', { delay: 70 }); await page.keyboard.press('Enter'); await sleep(400);
    if ((await page.locator('.qk-pages button[role=tab]').count()) !== 2) throw new Error('page not added');
    await page.getByRole('button', { name: 'Add product' }).first().click(); await page.waitForSelector('.modal input');
    await page.keyboard.type('coca', { delay: 70 }); await sleep(250); await page.keyboard.press('Enter'); await sleep(400);
    if ((await page.locator('.tiles .tile.qk-edit').count()) !== 1) throw new Error('product not on page 2');
    await page.getByRole('button', { name: 'Done' }).click(); await sleep(200);
    await shot(page, 'd07b-quick-key-pages');
    await page.keyboard.press('Alt+1'); await sleep(200);
    const p1 = await page.locator('.tiles .tile').count();
    await page.keyboard.press('Alt+2'); await sleep(200);
    const p2 = await page.locator('.tiles .tile').count();
    if (p2 !== 1 || p1 < 3) throw new Error(`pages show ${p1} / ${p2} tiles`);
    const biz = (await idb(page, 'business'))[0];
    if (biz.settings.quick_key_pages?.length !== 2 || biz.settings.quick_key_pages[1].name !== 'Drinks') throw new Error('pages not saved');
    await page.getByRole('button', { name: 'Edit quick keys' }).click(); await sleep(150);
    await page.getByRole('button', { name: 'Delete page' }).click(); await page.locator('.modal').getByRole('button', { name: 'Delete page' }).click(); await sleep(400);
    await page.getByRole('button', { name: 'Done' }).click();
    if (await page.locator('.qk-pages').count()) throw new Error('page tabs still shown with one page');
  });
  await S('camera scanner dialog opens (fake camera), closes cleanly', async () => {
    await page.keyboard.press('F3'); await page.waitForSelector('.cam-modal', { timeout: 4000 }); await sleep(1200);
    await shot(page, 'd08-camera');
    await page.keyboard.press('Escape'); await sleep(200);
    if (await page.locator('.cam-modal').count()) throw new Error('camera still open');
  });
  await S('cart shot + tender: split cash + M-Pesa', async () => {
    await page.keyboard.press('Escape');
    await shot(page, 'd09-cart');
    await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await sleep(300);
    await shot(page, 'd10-tender');
    await page.locator('#tender-amt').fill('100'); await page.keyboard.press('Enter'); await sleep(200);
    await page.keyboard.press('Alt+2'); await sleep(150);
    await page.getByLabel('M-Pesa code').fill('TK7AB3CD9E'); await page.getByLabel('M-Pesa code').press('Enter');
    await page.waitForSelector('.done-hero', { timeout: 5000 }); await sleep(300);
    await shot(page, 'd11-sale-done');
    if (!(await page.getByRole('button', { name: 'SMS receipt' }).count())) throw new Error('no SMS receipt button');
    await page.keyboard.press('Enter'); await sleep(300);
  });
  await S('scan anywhere: burst on Home opens Sell and adds the item', async () => {
    await page.goto(BASE + '#/home'); await page.waitForSelector('.page'); await sleep(400);
    await page.locator('body').click({ position: { x: 700, y: 140 } }).catch(() => {});
    await burst(page, P('Brookside Milk 500ml').barcode); await sleep(900);
    if (!(await page.evaluate(() => location.hash.includes('/sell')))) throw new Error('did not open Sell');
    if ((await lines(page)) !== 1) throw new Error('lines ' + (await lines(page)));
  });
  await S('function-key bar: F8 hold then F7 recall', async () => {
    await page.keyboard.press('F8'); await page.waitForSelector('.modal input'); await page.keyboard.type('Mama Wanjiku', { delay: 70 }); await page.keyboard.press('Enter'); await sleep(300);
    if (await lines(page)) throw new Error('cart not held');
    await page.keyboard.press('F7'); await page.waitForSelector('.modal'); await sleep(200);
    await shot(page, 'd12-recall');
    await page.locator('.modal').getByRole('button', { name: 'Recall' }).first().click(); await sleep(400);
    if ((await lines(page)) !== 1) throw new Error('not recalled');
    await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await page.locator('.quick-notes .btn').first().click();
    await page.waitForSelector('.done-hero'); await page.keyboard.press('Enter'); await sleep(300);
  });
  for (const [r, name] of [['home', 'd13-home'], ['reports', 'd14-reports'], ['reports/profit?preset=month', 'd15-report-profit'], ['inventory', 'd16-stock'], ['products', 'd17-products'], ['shifts', 'd18-shifts'], ['settings/printing', 'd19-settings-printing'], ['settings/payments', 'd20-settings-payments']]) {
    await S('page ' + r, async () => { await page.goto(BASE + '#/' + r); await page.waitForSelector('.page, .rpt'); await sleep(900); await shot(page, name); });
  }
  await S('Excel export: real numbers and =SUBTOTAL / margin formulas', async () => {
    await page.goto(BASE + '#/reports/profit?preset=month'); await sleep(1200);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.getByRole('button', { name: 'Export Excel' }).click()]);
    const p = OUTD + 'profit-report.xlsx'; await dl.saveAs(p);
    const list = execFileSync('unzip', ['-l', p]).toString();
    if (!/xl\/worksheets\/sheet2\.xml/.test(list)) throw new Error('no table sheet');
    const xml = execFileSync('unzip', ['-p', p, 'xl/worksheets/sheet2.xml']).toString();
    const sums = (xml.match(/<f>SUBTOTAL\(9,/g) || []).length, margins = (xml.match(/<f>IF\(/g) || []).length;
    console.log(`   ${dl.suggestedFilename()}: ${sums} SUBTOTAL totals, ${margins} margin formulas`);
    if (!sums || !margins) throw new Error('formulas missing');
    const py = execFileSync('python3', ['-c', `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip() or 'ok')`, p]).toString().trim();
    if (py !== 'ok') throw new Error('zip corrupt: ' + py);
  });
  await S('lock screen and PIN back in', async () => {
    await page.keyboard.press('Control+l'); await page.waitForSelector('.lock'); await sleep(300);
    await shot(page, 'd21-lock');
    await page.locator('.staff-tile').first().click(); for (const d of '1234') await page.keyboard.press(d); await page.waitForSelector('.shell', { timeout: 5000 });
  });
  await page.context().close();
}

/* ---- presets at 1440 ---- */
for (const [type, check] of [['butchery', 'scale'], ['car_wash', 'carwash'], ['electronics', 'solar'], ['pharmacy', 'batch'], ['restaurant', 'tables'], ['salon', 'services'], ['minimart', 'minimart']]) {
  const { page } = await open(DESK, type);
  await S(`preset ${type}`, async () => {
    const products = await idb(page, 'products');
    await page.goto(BASE + (type === 'restaurant' ? '#/tables' : '#/sell')); await sleep(900);
    if (check === 'scale') {
      const w = products.find((p) => p.plu && (p.type === 'weight' || p.unit === 'kg'));
      if (!w) throw new Error('no PLU product');
      const code = ean('21' + String(w.plu).padStart(5, '0') + '01250'); // 1.250 kg
      await page.locator('.sell .search input').focus(); await burst(page, code); await sleep(300);
      const q = await page.locator('.cart .line').last().locator('.q').innerText();
      if (!q.startsWith('1.25')) throw new Error('scale qty ' + q);
      console.log(`   ${w.name}: weight barcode ${code} → ${q.replace(/\n/g, ' ')}`);
    }
    if (check === 'carwash') {
      if (!products.some((p) => /Saloon full wash/.test(p.name))) throw new Error('car wash catalogue missing');
      await page.locator('.tile', { hasText: 'Saloon full wash' }).first().click(); await sleep(500);
      await shot(page, 'p-car-wash-staff');
      await page.keyboard.press('Escape'); await sleep(200);
    }
    if (check === 'solar') {
      const pan = products.find((p) => /Solar panel 100W/.test(p.name));
      if (!pan?.track_serials || pan.warranty_months !== 24) throw new Error('solar panel serial/warranty not set');
      await page.locator('.rail-a', { hasText: 'Solar' }).click(); await sleep(300);
    }
    if (check === 'minimart') {
      const carton = products.find((p) => p.units_of_measure?.some((u) => u.barcode));
      if (carton) { const u = carton.units_of_measure.find((x) => x.barcode); await page.locator('.sell .search input').focus(); await burst(page, u.barcode); await sleep(200); console.log(`   UoM barcode ${u.name} of ${carton.name} → line unit ${(await page.locator('.cart .line').last().locator('.q').innerText()).replace(/\n/g, ' ')}`); }
    }
    await shot(page, 'p-' + type);
  });
  await page.context().close();
}

/* ===================== 390 phone ===================== */
{
  const { page } = await open(PHONE, 'duka');
  const products = await idb(page, 'products');
  const P = (n) => products.find((p) => p.name === n);
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles .tile'); await sleep(500);
  await S('phone till: category picker, tiles, mini cart bar, no sideways scroll', async () => {
    await shot(page, 'm01-till');
    if (await hscroll(page)) throw new Error('horizontal scroll ' + (await hscroll(page)));
    await page.locator('.cat-pick').click(); await sleep(200); await shot(page, 'm02-category-menu');
    await page.locator('.menu button', { hasText: 'Dairy' }).first().click(); await sleep(200);
  });
  await S('phone: list view and Bluetooth-scanner burst', async () => {
    await page.locator('.view-seg button').nth(1).click(); await sleep(200);
    await shot(page, 'm03-list');
    await page.locator('.sell .search input').focus();
    await burst(page, P('Brookside Milk 500ml').barcode); await burst(page, P('Kabras Sugar 1kg').barcode);
    if ((await lines(page)) !== 2) throw new Error('lines ' + (await lines(page)));
    await page.locator('.view-seg button').nth(0).click();
  });
  await S('phone: cart sheet and tender', async () => {
    await page.locator('.mini-cart-bar .btn').click(); await sleep(400);
    await shot(page, 'm04-cart');
    await page.locator('.pay-btn').click(); await page.waitForSelector('.tender'); await sleep(300);
    await shot(page, 'm05-tender');
    if (await hscroll(page)) throw new Error('tender scrolls sideways');
    await page.locator('.quick-notes .btn').first().click(); await page.waitForSelector('.done-hero'); await sleep(300);
    await shot(page, 'm06-done');
    await page.keyboard.press('Enter'); await sleep(300);
  });
  const routes = ['home', 'sales', 'products', 'inventory', 'inventory/counts', 'purchasing', 'customers', 'shifts', 'expenses', 'reports', 'reports/sales?preset=week', 'reports/profit?preset=month', 'settings', 'settings/printing', 'settings/staff', 'help'];
  for (const r of routes) {
    await S('phone no sideways scroll: ' + r, async () => {
      await page.goto(BASE + '#/' + r); await sleep(800);
      const h = await hscroll(page);
      await shot(page, 'm-' + r.replace(/[/?=]/g, '_'));
      if (h > 0) throw new Error('scrollWidth exceeds viewport by ' + h + 'px');
    });
  }
  await page.context().close();
}
{
  const { page } = await open(PHONE, 'restaurant');
  await S('phone restaurant floor', async () => { await page.goto(BASE + '#/tables'); await sleep(900); await shot(page, 'm-restaurant'); if (await hscroll(page)) throw new Error('scroll'); });
  await page.context().close();
}
{
  const { page } = await open(PHONE, null);
  await S('phone welcome', async () => { await page.goto(BASE + '?welcome=1'); await page.waitForSelector('.choice-list'); await sleep(300); await shot(page, 'm-welcome'); if (await hscroll(page)) throw new Error('scroll'); });
  await page.context().close();
}
/* ---- camera decode with a real barcode in the fake video stream (CAM_Y4M=<file.y4m> showing EAN-13 2000000000015) ---- */
if (process.env.CAM_Y4M) {
  const cb = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + process.env.CAM_Y4M] });
  const ctx = await cb.newContext({ viewport: DESK, permissions: ['camera'] });
  await ctx.addInitScript(() => { try { localStorage.setItem('ppos.tour.sell', 'done'); } catch {} });
  const page = await ctx.newPage(); setFailPage(page);
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(BASE + '?demo=1&type=duka'); await page.waitForSelector('.shell', { timeout: 30000 });
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles .tile'); await sleep(400);
  await S('camera decodes an EAN-13 from the video and rings it up (continuous mode)', async () => {
    await page.keyboard.press('F3'); await page.waitForSelector('.cam-modal');
    await page.waitForSelector('.cam-status b', { timeout: 12000 });
    await shot(page, 'd22-camera-decoded');
    await page.getByRole('button', { name: 'Done' }).click(); await sleep(300);
    const names = await page.locator('.cart .line .nm').allInnerTexts();
    if (!names.includes('Brookside Milk 500ml')) throw new Error('cart: ' + names.join(', '));
  });
  await cb.close();
}
const errs = report('redesign');
await b.close();
console.log(failed ? `${failed} step(s) failed` : 'all steps passed');
process.exit(failed || errs.length ? 1 : 0);
