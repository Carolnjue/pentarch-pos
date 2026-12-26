// Full simulated trading days on a real (trial, syncing) business: a Nairobi mini-mart, a pharmacy and a bar.
// Each day: owner sets up staff and customers → cashier opens the shift with a float → N sales by scanner with
// cash (exact and with change), M-Pesa, split and credit → an offline hour (sales keep going, then everything
// syncs to the cloud) → returns → voids that need the supervisor's PIN → X report → stock take → shift close with
// a cash count and the Z report. Receipts are checked at 58 and 80 mm. Every step is timed.
//   TYPES=minimart,pharmacy,bar N=300 node qa/scripts/trading-day.mjs     (needs preview :4173 and mock cloud :8787)
import { chromium, newPage, BASE, sleep, step, report, setFailPage, idb, scan, errors } from './lib.mjs';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
const API = (process.env.CLOUD || 'http://127.0.0.1:8787') + '/wp-json/pentarch-pos/v1';
const TYPES = (process.env.TYPES || 'minimart,pharmacy,bar').split(',');
const N = +(process.env.N || 300);
const LIVE = 'pentarch-pos';
const OWNER = '4321', CASHIER = '1357', SUPER = '2468';
const b = await chromium.launch();
let failed = 0;
const S = async (n, fn) => { if (!(await step(n, fn))) failed++; };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] || 0; };
const summary = [];
const mpesaCode = (i) => 'T' + String.fromCharCode(65 + (i % 26)) + (100000000 + i * 7919).toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(8, 'Q').slice(0, 8);

for (const TYPE of TYPES) {
  const { ctx, page } = await newPage(b, { width: 1366, height: 768 });
  setFailPage(page);
  const pic = (n) => page.screenshot({ path: `${OUTD}td-${TYPE}-${n}.png` });
  const sales = async () => (await idb(page, 'sales', LIVE)).sort((a, z) => z.created_at - a.created_at);
  const signIn = async (name, pin) => {
    await page.keyboard.press('Control+l'); await page.waitForSelector('.lock');
    await page.getByRole('option', { name: new RegExp(name) }).click();
    for (const d of pin) await page.keyboard.press(d);
    await page.waitForSelector('.shell', { timeout: 10000 });
  };
  const pinIfAsked = async (pin) => { await sleep(250); if (await page.locator('.modal .pin-dots').count()) { for (const d of pin) await page.keyboard.press(d); await sleep(300); } };
  const times = { cash: [], change: [], mpesa: [], split: [], credit: [] };
  const phase = { scan: [], open: [], charge: [], credit: [], next: [] }; // where the time goes: scanning, opening Pay, completing, back to a new sale
  let products = [], codes = [], customers = [];
  const stamp = Date.now().toString(36);

  await S(`${TYPE}: trial business, template catalogue, staff (cashier + supervisor) and two credit customers`, async () => {
    await page.goto(BASE + '?welcome=1'); await page.waitForSelector('.welcome');
    await page.getByRole('button', { name: /Start 30-day free trial/ }).click();
    await page.getByLabel('Business name').fill({ minimart: 'Kilimani Mini Mart', pharmacy: 'Ngong Road Chemist', bar: 'Lavington Lounge' }[TYPE] + ' ' + stamp.slice(-3));
    await page.getByLabel('Type of business').selectOption(TYPE);
    await page.getByLabel('Your name').fill('Wairimu Kamau');
    await page.getByLabel('Phone (M-Pesa)').fill('0712 ' + String(Date.now()).slice(-6));
    await page.getByLabel(/^Email/).fill(`td.${TYPE}.${stamp}@example.co.ke`);
    await page.getByLabel('Password', { exact: true }).fill('Secret123');
    await page.getByLabel('Your 4-digit till PIN').fill(OWNER);
    await page.getByLabel('Town').fill('Nairobi');
    await page.getByText('I agree to the Pentarch POS terms').click();
    await page.getByRole('button', { name: /Start free trial/ }).last().click();
    await page.waitForSelector('.wizard', { timeout: 20000 });
    for (let i = 0; i < 14; i++) {
      if (await page.getByRole('button', { name: 'Go to Pentarch POS' }).count()) break;
      const tpl = page.getByRole('button', { name: /Use the template catalogue/ });
      if (await tpl.count()) { await tpl.click(); await sleep(900); }
      await page.getByRole('button', { name: /Continue|Finish/ }).first().click(); await sleep(300);
    }
    await page.getByRole('button', { name: 'Go to Pentarch POS' }).click(); await page.waitForSelector('.shell');
    for (const [name, role, pin] of [['Amina Otieno', 'cashier', CASHIER], ['Peter Mwangi', 'manager', SUPER]]) {
      await page.goto(BASE + '#/settings/staff'); await page.waitForSelector('text=Add staff');
      await page.getByRole('button', { name: 'Add staff' }).click(); await page.waitForSelector('.modal');
      await page.getByLabel('Full name').fill(name); await page.getByLabel('Role').selectOption(role);
      await page.getByLabel('PIN (4 digits)').fill(pin); await page.getByLabel('Repeat PIN').fill(pin);
      await page.locator('.modal').getByRole('button', { name: 'Save' }).click(); await sleep(500);
    }
    // A chemist that supplies clinics on account switches credit sales on (the pharmacy template leaves it off).
    if (TYPE === 'pharmacy') {
      await page.goto(BASE + '#/settings/modules'); await page.waitForSelector('text=Modules & business type');
      const sw = page.getByRole('switch', { name: 'Credit sales (debtors)' });
      if (!(await sw.isChecked())) await sw.check({ force: true });
      await page.getByRole('button', { name: 'Save' }).first().click(); await page.waitForSelector('text=Saved — the menu has been updated');
      await page.goto(BASE + '#/settings/payments').catch(() => {}); await sleep(300);
      const pc = page.getByRole('switch', { name: 'Credit (on account)' });
      if ((await pc.count()) && !(await pc.isChecked())) { await pc.check({ force: true }); await page.getByRole('button', { name: 'Save' }).first().click(); await sleep(400); }
    }
    for (const [name, phone] of [['Mama Njeri', '0722 314 562'], ['Otieno Hardware', '0711 908 245']]) {
      await page.goto(BASE + '#/customers'); await page.waitForSelector('.page-h');
      await page.getByRole('button', { name: 'Add customer' }).first().click(); await page.waitForSelector('.modal');
      await page.getByLabel('Full name').fill(name); await page.getByLabel('Phone (M-Pesa)').fill(phone);
      await page.locator('.modal').getByRole('button', { name: 'Save' }).click(); await sleep(500);
    }
    products = await idb(page, 'products', LIVE);
    customers = (await idb(page, 'customers', LIVE)).map((c) => c.name);
    const pick = products.filter((p) => p.barcode && !p.deleted && p.type === 'stock' && !p.has_variants && !p.track_serials && !p.allow_price_edit && !(p.modifiers_group_ids || []).length && ['pc', undefined, ''].includes(p.unit)).slice(0, 24);
    codes = pick.map((p) => p.barcode);
    console.log(`   ${products.length} products (${codes.length} picked for the day), staff and ${customers.length} customers`);
    if (codes.length < 8) throw new Error('not enough scannable products in the ' + TYPE + ' catalogue');
  });

  await S(`${TYPE}: morning delivery — 24 lines received into stock (batches and expiry where tracked)`, async () => {
    await page.goto(BASE + '#/purchasing/receive'); await page.waitForSelector('.le, .sum-card'); await sleep(300);
    await page.getByLabel('Supplier', { exact: true }).selectOption('none').catch(() => {});
    const pick = products.filter((p) => codes.includes(p.barcode));
    for (const p of pick) await scan(page, p.barcode);
    await sleep(300);
    for (const p of pick) {
      await page.getByLabel('Quantity of ' + p.name, { exact: true }).fill('400');
      if (p.track_batches) {
        const row = page.locator('.le-row', { hasText: p.name });
        await row.getByLabel('Expiry date').fill('2028-06-30'); await row.getByLabel('Batch / lot no.').fill('B' + p.barcode.slice(-5));
      }
    }
    await page.locator('.sum-card').getByRole('button', { name: 'Receive stock' }).click();
    const yes = page.getByRole('button', { name: 'Yes, receive' }); await sleep(300); if (await yes.count()) await yes.click();
    await page.waitForSelector('text=Stock received', { timeout: 10000 });
    const lv = new Map((await idb(page, 'stock_levels', LIVE)).map((l) => [l.product_id, l.qty || 0]));
    const low = pick.filter((p) => (lv.get(p.id) || 0) < 400);
    if (low.length) throw new Error('not received: ' + low.map((p) => p.name).join(', '));
  });

  await S(`${TYPE}: cashier signs in and opens the shift with a KES 2,000 float`, async () => {
    await signIn('Amina', CASHIER);
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h');
    await page.getByRole('button', { name: 'Open shift' }).first().click(); await page.waitForSelector('.modal');
    await page.getByRole('button', { name: 'KES 2,000' }).click();
    await page.locator('.modal').getByRole('button', { name: 'Open shift' }).click(); await sleep(400);
    if (!(await page.getByText(/Shift open/).count())) throw new Error('shift did not open');
  });

  const sell = async (i) => {
    const n = 1 + (i % 4);
    let kind = i % 20 === 7 ? 'credit' : i % 10 === 3 ? 'split' : i % 10 < 3 ? 'mpesa' : i % 10 === 9 ? 'change' : 'cash';
    let t0 = Date.now();
    if (kind === 'credit') {
      await page.keyboard.press('F9'); await page.waitForSelector('.modal');
      for (const ch of customers[i % customers.length].split(' ')[0]) { await page.keyboard.press(ch); await sleep(110); } await sleep(250); // a person typing, not a scanner burst
      await page.keyboard.press('Enter'); await page.waitForSelector('.modal', { state: 'detached', timeout: 4000 });
      t0 = Date.now(); // time the till, not the typing
    }
    const ts = Date.now();
    for (let k = 0; k < n; k++) await scan(page, codes[(i * 3 + k * 5) % codes.length]);
    await page.waitForFunction((n) => document.querySelectorAll('.cart .line').length >= n, n, { timeout: 5000 });
    const to = Date.now(); phase.scan.push((to - ts) / n);
    await page.keyboard.press('F4'); await page.waitForSelector('.tender');
    const tc = Date.now(); phase.open.push(tc - to);
    if (kind === 'cash') await page.keyboard.press('Enter');
    else if (kind === 'change') { // the customer hands over the next round note(s) above the total
      const due = Number((await page.locator('#tender-amt').getAttribute('placeholder') || await page.locator('#tender-amt').inputValue() || '0').replace(/[^0-9.]/g, '')) || 0;
      await page.locator('#tender-amt').fill(String(Math.ceil((due + 1) / 500) * 500)); await page.keyboard.press('Enter'); }
    else if (kind === 'mpesa') { await page.keyboard.press('Alt+2'); await sleep(80); await page.getByLabel('M-Pesa code').fill(mpesaCode(i)); await page.getByLabel('M-Pesa code').press('Enter'); }
    else if (kind === 'split') { await page.locator('#tender-amt').fill('50'); await page.keyboard.press('Enter'); await sleep(120); await page.keyboard.press('Alt+2'); await sleep(80); await page.getByLabel('M-Pesa code').fill(mpesaCode(i)); await page.getByLabel('M-Pesa code').press('Enter'); }
    else if (await page.getByRole('tab', { name: /Credit/ }).count()) {
      await page.getByRole('tab', { name: /Credit/ }).click(); await page.waitForSelector('.tender .callout');
      const tk = Date.now(); await page.locator('#tender-amt').press('Enter');
      await page.waitForSelector('.done-hero, .modal .pin-dots', { timeout: 10000 });
      if (!(await page.locator('.done-hero').count())) { for (const d of SUPER) await page.keyboard.press(d); }
      else phase.credit.push(Date.now() - tk);
    }
    else throw new Error('no Credit tab in the Pay dialog: credit sales should be switched on for this business');
    await page.waitForSelector('.done-hero', { timeout: 10000 });
    const td = Date.now(); if (kind === 'cash') phase.charge.push(td - tc);
    times[kind].push(td - t0);
    await page.keyboard.press('Enter'); await page.waitForSelector('.tender', { state: 'detached', timeout: 5000 }).catch(() => {});
    phase.next.push(Date.now() - td);
  };

  const offlineAt = Math.floor(N * 0.4), offlineN = Math.max(20, Math.floor(N * 0.15));
  await S(`${TYPE}: ${N} sales — cash, change, M-Pesa, split and credit (offline for ${offlineN} of them)`, async () => {
    await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles, .sell'); await sleep(400);
    const before = (await sales()).length;
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      if (i === offlineAt) { await ctx.setOffline(true); await sleep(300); }
      await sell(i);
      if (i === offlineAt + offlineN - 1) {
        await ctx.setOffline(false);
        const t1 = Date.now();
        await page.waitForFunction(() => document.querySelector('.sync-pill, [data-sync]')?.textContent?.match(/Synced|Imesawazishwa/) || true, null, { timeout: 2000 }).catch(() => {});
        let left = 1;
        for (let k = 0; k < 120 && left; k++) { await sleep(500); left = (await idb(page, 'outbox', LIVE)).length; }
        console.log(`   back online after ${offlineN} offline sales: outbox empty in ${Date.now() - t1} ms (${left} left)`);
        if (left) throw new Error(left + ' changes did not sync after the offline hour');
      }
      if (i === 60) await pic('sell');
    }
    const made = (await sales()).length - before;
    const all = Object.values(times).flat();
    const line = Object.entries(times).map(([k, v]) => `${k} ${v.length} (p50 ${pct(v, 0.5)} / p95 ${pct(v, 0.95)} ms)`).join(', ');
    console.log(`   ${made} sales in ${Math.round((Date.now() - t0) / 1000)} s — ${line}`);
    console.log(`   per step (p50 / p95 ms): scan an item ${pct(phase.scan, 0.5) | 0} / ${pct(phase.scan, 0.95) | 0}, open Pay ${pct(phase.open, 0.5)} / ${pct(phase.open, 0.95)}, complete cash ${pct(phase.charge, 0.5)} / ${pct(phase.charge, 0.95)}, complete credit ${pct(phase.credit, 0.5)} / ${pct(phase.credit, 0.95)}, back to a new sale ${pct(phase.next, 0.5)} / ${pct(phase.next, 0.95)}`);
    if (pct(phase.open, 0.95) > 600 || pct(phase.charge, 0.95) > 600 || pct(phase.credit, 0.95) > 600 || pct(phase.next, 0.95) > 600) throw new Error('a till step took longer than 0.6 s at p95');
    summary.push({ TYPE, made, p50: pct(all, 0.5), p95: pct(all, 0.95), max: Math.max(...all) });
    if (made !== N) throw new Error(`${made} of ${N} sales recorded`);
    if (pct(all, 0.95) > 2500) throw new Error('a sale (scan to done screen) took longer than 2.5 s at p95: ' + pct(all, 0.95));
  });

  await S(`${TYPE}: everything reached the cloud (sales count matches)`, async () => {
    let left = 1;
    for (let k = 0; k < 60 && left; k++) { await sleep(500); left = (await idb(page, 'outbox', LIVE)).length; }
    const st = await (await fetch(API + '/__dev/state')).json();
    const local = (await sales()).length, localRet = (await idb(page, 'returns', LIVE)).length;
    const biz = (await idb(page, 'business', LIVE))[0];
    const tenant = st.tenants.find((t) => t.business_name === biz.name);
    if (!tenant) throw new Error('business not registered in the cloud');
    const cloud = st.entities[tenant.id] || {};
    console.log(`   local ${local} sales; cloud ${cloud.sales || 0} sales, ${cloud.stock_moves || 0} stock moves, ${cloud.shifts || 0} shifts; outbox ${left}`);
    if (left) throw new Error(left + ' changes still waiting');
    if (cloud.sales !== local) throw new Error(`cloud has ${cloud.sales} sales, the till ${local}`);
  });

  await S(`${TYPE}: three returns and three voids — the cashier needs the supervisor's PIN`, async () => {
    const pool = (await sales()).filter((s) => s.status === 'completed' && !s.balance && s.lines.length >= 2);
    for (const s of pool.slice(0, 3)) {
      await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h'); await sleep(300);
      await page.getByRole('button', { name: 'Return items' }).click();
      await pinIfAsked(SUPER);
      await page.waitForSelector('.modal .qty');
      await page.locator('.modal .qty button[aria-label="More"]').first().click();
      await page.getByRole('button', { name: 'Wrong size' }).click().catch(async () => { await page.locator('.modal .chip').first().click(); });
      await page.getByRole('button', { name: 'Confirm return' }).click();
      await page.waitForSelector('iframe[title="Print preview"]', { timeout: 5000 }); await page.keyboard.press('Escape'); await sleep(200);
    }
    for (const s of pool.slice(3, 6)) {
      await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('.page-h'); await sleep(300);
      await page.getByRole('button', { name: 'Void' }).click(); await page.waitForSelector('.modal');
      await sleep(200); for (const d of SUPER) await page.keyboard.press(d);
      await page.waitForSelector('.modal h2:has-text("Void sale")', { timeout: 4000 });
      await page.getByRole('button', { name: 'Duplicate sale' }).click();
      await page.getByRole('button', { name: 'Void sale' }).click(); await sleep(400);
    }
    const all = await sales();
    const voided = all.filter((s) => s.status === 'void').length, rets = (await idb(page, 'returns', LIVE)).length;
    const au = (await idb(page, 'audit', LIVE)).filter((a) => a.action === 'sale.void');
    if (voided < 3 || rets < 3) throw new Error(`voids ${voided}, returns ${rets}`);
    if (!au.every((a) => a.details?.approved_by || a.details?.by || a.user_id)) throw new Error('void not attributed');
    await pic('voided');
  });

  await S(`${TYPE}: receipts fit 58 mm and 80 mm paper (nothing wider than the roll)`, async () => {
    const s = (await sales()).find((x) => x.status === 'completed' && x.lines.length >= 3);
    for (const w of [58, 80]) {
      await signIn('Wairimu', OWNER);
      await page.goto(BASE + '#/settings/printing'); await page.waitForSelector('text=Receipt paper width');
      await page.locator('.seg button', { hasText: w + ' mm' }).first().click(); await sleep(200);
      const save = page.getByRole('button', { name: /^Save/ }).first(); if (await save.count()) { await save.click(); await sleep(300); }
      await page.goto(BASE + '#/sales/' + s.id); await page.waitForSelector('iframe'); await sleep(700);
      const fr = page.frameLocator('iframe').first();
      const dims = await fr.locator('body').evaluate((bd) => ({ sw: bd.ownerDocument.documentElement.scrollWidth, cw: bd.ownerDocument.documentElement.clientWidth, over: [...bd.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').length }));
      await page.screenshot({ path: `${OUTD}td-${TYPE}-receipt-${w}mm.png` });
      if (dims.sw > dims.cw + 1 || dims.over) throw new Error(`${w} mm receipt overflows: ${JSON.stringify(dims)}`);
    }
    await signIn('Amina', CASHIER);
  });

  await S(`${TYPE}: X report mid-shift, stock take of one category, shift close with cash count and Z report`, async () => {
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h'); await sleep(300);
    await page.getByRole('button', { name: 'X report' }).click(); await page.waitForSelector('iframe[title="Print preview"]'); await sleep(400);
    const x = await page.frameLocator('iframe[title="Print preview"]').locator('body').textContent();
    if (!/X REPORT/.test(x)) throw new Error('X report: ' + x.slice(0, 120));
    if (/Expected cash/.test(x)) throw new Error('the cashier can see the expected cash on the X report (blind count broken)');
    await page.keyboard.press('Escape'); await sleep(200);
    if (await page.getByText('Expected cash in drawer').count()) throw new Error('the cashier can see the expected cash on the shifts page');
    // the supervisor's X report shows the expected cash; the cashier will count blind
    await signIn('Peter', SUPER);
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h'); await sleep(300);
    await page.getByRole('button', { name: 'X report' }).click(); await page.waitForSelector('iframe[title="Print preview"]'); await sleep(400);
    const xs = await page.frameLocator('iframe[title="Print preview"]').locator('.row', { hasText: 'Expected cash' }).first().textContent();
    const expected = Math.round(parseFloat(xs.replace('Expected cash', '').replace(/[^0-9.]/g, '')) || 0);
    if (!expected) throw new Error('supervisor X report has no expected cash: ' + xs);
    await page.keyboard.press('Escape'); await sleep(200);
    // stock take by the supervisor
    await page.goto(BASE + '#/inventory/counts?new=1'); await page.waitForSelector('.modal');
    await page.locator('.modal').getByRole('radio', { name: /Some categories/ }).click();
    const cats = await idb(page, 'categories', LIVE);
    const P = products.filter((p) => p.track_stock !== false && p.type === 'stock' && p.barcode && !p.track_serials);
    const cat = cats.find((c) => P.filter((p) => p.category_id === c.id).length >= 2);
    await page.locator('.modal .chip', { hasText: cat.name }).first().click();
    await page.locator('.modal').getByRole('button', { name: 'Start counting' }).click();
    await page.waitForSelector('.count-scan'); await sleep(300);
    const inCat = P.filter((p) => p.category_id === cat.id);
    for (let i = 0; i < 4; i++) await scan(page, inCat[0].barcode);
    await scan(page, inCat[1].barcode);
    await page.getByLabel('Counted quantity', { exact: true }).fill('11'); await sleep(900);
    await page.getByRole('button', { name: 'Check differences' }).click();
    await pinIfAsked(SUPER);
    await page.waitForSelector('text=Items with a difference', { timeout: 8000 });
    await page.getByRole('button', { name: 'Update stock' }).click(); await sleep(300);
    await pinIfAsked(SUPER);
    const yes = page.getByRole('button', { name: 'Yes, update stock' }); if (await yes.count()) await yes.click();
    await page.waitForSelector('text=Stock updated', { timeout: 8000 });
    await pic('stock-take');
    // shift close by the cashier
    await signIn('Amina', CASHIER);
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h'); await sleep(300);
    await page.getByRole('button', { name: 'Close shift' }).click(); await page.waitForSelector('.modal');
    // Count the drawer blind, as a real cashier would: KES 100 short of the supervisor's expected figure, in notes and coins.
    if (await page.locator('.modal').getByText('Expected cash').count()) throw new Error('the close dialog shows the cashier the expected cash');
    let left = expected - 100;
    const denoms = [1000, 500, 200, 100, 50, 40, 20, 10, 5, 1];
    for (const d of denoms) {
      const f = page.getByLabel(`Count of ${d.toLocaleString('en-GB')}`, { exact: true });
      if (!(await f.count()) || left < d) continue;
      const n = Math.floor(left / d); left -= n * d; await f.fill(String(n));
    }
    const notes = page.getByLabel('Notes'); if (await notes.count()) await notes.fill('KES 100 short: change given from the drawer for a wrong M-Pesa code. Counted with Peter.');
    await pic('close-shift');
    await page.getByRole('button', { name: /Close shift & print Z/ }).click();
    const anyway = page.getByRole('button', { name: 'Close shift anyway' }); await sleep(300); if (await anyway.count()) await anyway.click();
    await page.waitForSelector('iframe[title="Print preview"]', { timeout: 8000 }); await sleep(500);
    const z = await page.frameLocator('iframe[title="Print preview"]').locator('body').textContent();
    if (!/Z REPORT/.test(z)) throw new Error('Z report: ' + z.slice(0, 120));
    await pic('z-report');
    await page.keyboard.press('Escape');
    const sh = (await idb(page, 'shifts', LIVE)).find((s) => s.status === 'closed');
    if (!sh) throw new Error('shift not closed');
    const diff = (sh.counted_cash - sh.expected_cash) / 100;
    console.log(`   shift closed: expected ${sh.expected_cash / 100}, counted ${sh.counted_cash / 100}, difference ${diff}`);
    if (Math.abs(diff + 100) >= 1) throw new Error(`closing difference should be -100, got ${diff}`);
  });
  await ctx.close();
}
for (const s of summary) console.log(`   ${s.TYPE}: ${s.made} sales, p50 ${s.p50} ms, p95 ${s.p95} ms, slowest ${s.max} ms`);
const errs = report('trading-day');
await b.close();
console.log(failed ? `${failed} step(s) failed` : 'all steps passed');
process.exit(failed || errs.length ? 1 : 0);
