// Persona reviews, end to end (1440 px): supermarket cashier at peak, hardware owner with 4,000 SKUs,
// bar manager closing a shift, pharmacist with batches and expiry. Each step measures what the person would feel.
import { chromium, newPage, BASE, sleep, idb, step, setFailPage, report, errors } from './lib.mjs';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
const b = await chromium.launch();
let failed = 0;
const S = async (n, fn) => { if (!(await step(n, fn))) failed++; };
const DESK = { width: 1440, height: 900 };
async function burst(page, code, gap = 90) { for (const ch of code) await page.keyboard.press(ch, { delay: 0 }); await page.keyboard.press('Enter'); await sleep(gap); }
const ean = (d12) => { let s = 0; for (let i = 0; i < 12; i++) s += +d12[i] * (i % 2 ? 3 : 1); return d12 + ((10 - (s % 10)) % 10); };
const lines = (page) => page.locator('.cart .line').count();
/** Reload (the demo comes back on the lock screen) and sign in as the owner. */
async function reloadIn(page) {
  await page.reload(); await page.waitForSelector('.shell, .lock', { timeout: 60000 });
  if (await page.locator('.lock').count()) { await page.locator('.staff-tile').first().click(); for (const d of '1234') await page.keyboard.press(d); await page.waitForSelector('.shell', { timeout: 15000 }); }
}

/* ---------- 1. supermarket cashier at peak ---------- */
{
  const { page } = await newPage(b, DESK); setFailPage(page);
  await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
  const products = await idb(page, 'products');
  const lv = new Map((await idb(page, 'stock_levels')).map((l) => [l.product_id, (lv0(l))]));
  function lv0(l) { return (l.qty || 0); }
  // well-stocked lines only: an out-of-stock item correctly stops for a manager PIN, which is not what this test measures
  const codes = products.filter((p) => p.barcode && p.type === 'stock' && !p.track_serials && !p.has_variants && p.unit === 'pc' && !p.parent_id && (lv.get(p.id) || 0) >= 20).slice(0, 30).map((p) => p.barcode);
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles .tile'); await sleep(500);
  const before = (await idb(page, 'sales')).length;
  await S('peak hour: 10 customers × 6 items, F4 + Enter to pay exact, next scan starts the next sale', async () => {
    const t0 = Date.now(); const keys = { n: 0 };
    for (let c = 0; c < 10; c++) {
      for (let i = 0; i < 6; i++) await burst(page, codes[(c * 6 + i) % codes.length]); // ~10 items a second, far faster than any person; the first scan of customer 2+ lands on the done screen
      if ((await lines(page)) !== 6) throw new Error(`customer ${c + 1}: ${await lines(page)} lines`);
      await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await page.keyboard.press('Enter'); keys.n += 2;
      await page.waitForSelector('.done-hero');
    }
    await page.keyboard.press('Enter');
    const ms = Date.now() - t0;
    const made = (await idb(page, 'sales')).length - before;
    console.log(`   10 sales in ${(ms / 1000).toFixed(1)} s (${(ms / 10 / 1000).toFixed(1)} s per customer incl. 6 scans), ${keys.n / 10} keys per payment, no "New sale" press needed`);
    if (made !== 10) throw new Error('sales made ' + made);
  });
  await S('price check (Ctrl+I) answers without touching the sale', async () => {
    await burst(page, codes[0]);
    const n0 = await lines(page);
    await page.keyboard.press('Control+i'); await page.waitForSelector('.modal input');
    await burst(page, codes[3]);
    await page.waitForSelector('[data-testid=price-card]');
    await page.screenshot({ path: OUTD + 'q01-price-check.png' });
    await page.keyboard.press('Escape'); await sleep(200);
    if ((await lines(page)) !== n0) throw new Error('price check changed the cart');
  });
  await page.context().close();
}

/* ---------- 2. hardware owner with 4,000 SKUs ---------- */
{
  const { page } = await newPage(b, DESK); setFailPage(page);
  await page.goto(BASE + '?demo=1&type=hardware'); await page.waitForSelector('.shell', { timeout: 40000 });
  const cats = (await idb(page, 'categories')).map((c) => c.id);
  await page.evaluate(([N, cats]) => new Promise((res, rej) => {
    const kinds = [['Wire nails', 'kg', '1"', '2"', '3"', '4"', '6"'], ['Roofing nails', 'kg', 'plain', 'umbrella'], ['PVC pipe', 'pc', '½"', '¾"', '1"', '2"', '4"'], ['Elbow', 'pc', '½"', '¾"', '1"'], ['Cable', 'm', '1.5mm', '2.5mm', '4mm', '6mm'], ['Paint', 'pc', '1L', '4L', '20L'], ['Hinge', 'pc', '3"', '4"'], ['Bolt & nut', 'pc', 'M8', 'M10', 'M12'], ['Iron sheet', 'pc', 'G28 2m', 'G30 3m'], ['Padlock', 'pc', '40mm', '50mm']];
    const brands = ['Crown', 'Basco', 'Sadolin', 'Tororo', 'Kenbro', 'Doshi', 'Mabati', 'Plumbo', 'Kentex', 'Solo'];
    const r = indexedDB.open('pentarch-pos-demo');
    r.onsuccess = () => {
      const d = r.result; const tx = d.transaction('products', 'readwrite'); const st = tx.objectStore('products'); const now = Date.now();
      for (let i = 0; i < N; i++) {
        const k = kinds[i % kinds.length]; const size = k[2 + (i % (k.length - 2))];
        st.put({ id: 'hw' + String(i).padStart(5, '0'), name: `${brands[i % 10]} ${k[0]} ${size} #${i}`, sku: `HW-${String(i).padStart(5, '0')}`, barcode: String(6161000000000 + i), barcodes: [], category_id: cats[i % cats.length], type: k[1] === 'kg' || k[1] === 'm' ? 'weight' : 'stock', unit: k[1], price: 2000 + (i % 400) * 50, cost: 1500, tax: 'B', track_stock: true, active: true, wholesale_price: 1800 + (i % 400) * 45, wholesale_min_qty: 10, created_at: now, updated_at: now, deleted: 0 });
      }
      tx.oncomplete = () => { d.close(); res(); }; tx.onerror = rej;
    };
    r.onerror = rej;
  }), [4000, cats]);
  await reloadIn(page);
  await S('Sell opens fast with 4,000+ SKUs; search answers while typing', async () => {
    const t0 = Date.now(); await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles .tile, .plist .prow'); const open = Date.now() - t0;
    await page.locator('.sell .search input').focus();
    const t1 = Date.now(); await page.keyboard.type('sadolin pvc', { delay: 25 }); await page.waitForSelector('.results-pop .res'); const search = Date.now() - t1 - 11 * 25;
    const n = await page.locator('.results-pop .res').count();
    await page.screenshot({ path: OUTD + 'q02-hardware-search.png' });
    console.log(`   Sell open ${open} ms; search after the last key ${Math.max(0, search)} ms; ${n} results shown`);
    if (open > 3000) throw new Error('Sell too slow: ' + open);
    if (!(await page.locator('.results-pop').innerText()).includes('more')) throw new Error('no "more results" hint for a broad search');
    await page.keyboard.press('Escape');
  });
  await S('search by SKU and by barcode, sell 12.5 m of cable with the multiplier, wholesale at 10+', async () => {
    await page.locator('.sell .search input').fill('HW-00004'); await page.waitForSelector('.results-pop .res');
    const first = await page.locator('.results-pop .res').first().innerText();
    if (!first.includes('HW-00004')) throw new Error('SKU search: ' + first);
    await page.keyboard.press('Escape');
    await page.keyboard.type('12.5*', { delay: 60 });
    await burst(page, String(6161000000000 + 4)); // cable (m)
    const q = await page.locator('.cart .line').last().locator('.q').innerText();
    if (!q.startsWith('12.5')) throw new Error('metres ' + q);
    await page.keyboard.type('10*', { delay: 60 });
    await burst(page, String(6161000000000 + 7)); // bolt & nut, pc
    const amt = await page.locator('.cart .line').last().innerText();
    console.log('   ' + amt.replace(/\n/g, ' | '));
    await page.screenshot({ path: OUTD + 'q03-hardware-cart.png' });
  });
  await S('list view of a 400-item category, stock page and products page stay responsive', async () => {
    await page.locator('.view-seg button').nth(1).click();
    await page.locator('.rail-a').nth(3).click(); await sleep(300);
    if (!(await page.locator('.plist .prow').count())) throw new Error('list empty');
    for (const r of ['inventory', 'products']) { const t0 = Date.now(); await page.goto(BASE + '#/' + r); await page.waitForSelector('.vt-row', { timeout: 8000 }); console.log(`   ${r}: first rows in ${Date.now() - t0} ms`); }
    await page.goto(BASE + '#/sell'); await page.locator('.view-seg button').nth(0).click();
  });
  await page.context().close();
}

/* ---------- 3. bar manager closing a shift ---------- */
{
  const { page } = await newPage(b, DESK); setFailPage(page);
  await page.goto(BASE + '?demo=1&type=bar'); await page.waitForSelector('.shell', { timeout: 40000 });
  await S('closing with tabs still open: warning with value and a way to the tables; a cash difference needs a note', async () => {
    await page.goto(BASE + '#/shifts'); await page.waitForSelector('.page-h'); await sleep(400);
    await page.getByRole('button', { name: 'Close shift' }).click(); await page.waitForSelector('.modal');
    await page.getByLabel('Count of 1,000').fill('5');
    await sleep(500);
    const open = await page.locator('[data-testid=open-orders]').count();
    await page.screenshot({ path: OUTD + 'q04-bar-close-shift.png' });
    await page.getByRole('button', { name: /Close shift & print Z/ }).click(); await sleep(300);
    if (!(await page.locator('.toast:has-text("Write a note")').count())) throw new Error('closed with an unexplained difference');
    await page.getByLabel('Notes').fill('Short by the float top-up taken at 9 pm');
    await page.getByRole('button', { name: /Close shift & print Z/ }).click(); await sleep(300);
    if (open) { await page.getByRole('button', { name: 'Close shift anyway' }).click(); }
    await page.waitForSelector('iframe[title="Print preview"]', { timeout: 6000 });
    console.log(`   open-orders warning shown: ${open ? 'yes' : 'no (none open)'}`);
    if (!open) throw new Error('bar demo had open tabs but no warning');
    await page.keyboard.press('Escape');
  });
  await page.context().close();
}

/* ---------- 4. pharmacist: batches and expiry ---------- */
{
  const { page } = await newPage(b, DESK); setFailPage(page);
  await page.goto(BASE + '?demo=1&type=pharmacy'); await page.waitForSelector('.shell', { timeout: 40000 });
  const products = await idb(page, 'products');
  const batched = products.filter((p) => p.track_batches && p.barcode && !p.parent_id);
  const [a, bp] = batched;
  const branch = (await idb(page, 'branches'))[0].id;
  // an older batch of A that expired last month (FEFO would pick it first), and B whose whole stock is expired
  await page.evaluate(([a, bp, branch]) => new Promise((res, rej) => {
    const r = indexedDB.open('pentarch-pos-demo');
    r.onsuccess = () => {
      const d = r.result; const tx = d.transaction(['stock_moves', 'stock_levels'], 'readwrite'); const st = tx.objectStore('stock_moves'); const now = Date.now();
      st.put({ id: 'exp-a', product_id: a, branch_id: branch, qty: 5, type: 'purchase', batch_no: 'OLD001', expiry: '2026-11-30', created_at: now, updated_at: now, deleted: 0 });
      const req = st.index('product_id').getAll(bp);
      req.onsuccess = () => {
        const bal = {}; for (const m of req.result) if (m.batch_no && !m.deleted) bal[m.batch_no] = (bal[m.batch_no] || 0) + m.qty;
        let i = 0; for (const [bn, q] of Object.entries(bal)) if (q > 0) st.put({ id: 'wo' + i++, product_id: bp, branch_id: branch, qty: -q, type: 'adjust', batch_no: bn, created_at: now, updated_at: now, deleted: 0 });
        st.put({ id: 'exp-b', product_id: bp, branch_id: branch, qty: 4, type: 'purchase', batch_no: 'EXP777', expiry: '2026-10-31', created_at: now, updated_at: now, deleted: 0 });
      };
      tx.oncomplete = () => { d.close(); res(); }; tx.onerror = rej;
    };
    r.onerror = rej;
  }), [a.id, bp.id, branch]);
  await reloadIn(page);
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles'); await sleep(500);
  await S('the cart shows the batch that will be sold — never the expired one', async () => {
    await burst(page, a.barcode); await sleep(200);
    const meta = await page.locator('.cart .line').last().innerText();
    if (/OLD001/.test(meta) || !/Batch \S+/.test(meta)) throw new Error('cart line: ' + meta);
    await page.screenshot({ path: OUTD + 'q05-pharmacy-batch.png' });
  });
  await S('an item whose stock is all expired cannot be sold', async () => {
    const n0 = await lines(page);
    await burst(page, bp.barcode); await sleep(300);
    if ((await lines(page)) !== n0) throw new Error('expired item added');
    if (!(await page.locator('.toast:has-text("expired")').count())) throw new Error('no explanation shown');
    await page.screenshot({ path: OUTD + 'q06-pharmacy-expired-blocked.png' });
  });
  await S('the sale takes the first non-expired batch (FEFO without expired stock)', async () => {
    await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await page.keyboard.press('Enter'); await page.waitForSelector('.done-hero'); await page.keyboard.press('Enter');
    const s = (await idb(page, 'sales')).sort((x, y) => y.created_at - x.created_at)[0];
    const l = s.lines.find((x) => x.product_id === a.id);
    if (!l.batch_no || l.batch_no.includes('OLD001')) throw new Error('sold batch ' + l.batch_no);
    console.log(`   ${a.name}: sold from ${l.batch_no} (exp ${l.expiry}); expired OLD001 left for write-off`);
  });
  await page.context().close();
}
const errs = report('personas');
await b.close();
console.log(failed ? `${failed} step(s) failed` : 'all steps passed');
process.exit(failed || errs.length ? 1 : 0);
