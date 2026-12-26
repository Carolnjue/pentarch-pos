// Upgrade test: a device that used an older build loads the current build in the same browser profile — the
// IndexedDB schema upgrades to the current VERSION (src/db/schema.js), every old record is still there, the new
// tables exist and a sale can be made. Works from any older build: Phase 1 (schema v1) or 1.2 (schema v2), e.g.
//   git archive e55c785 cloud/pentarch-pos-cloud/public/pos | tar -x -C /tmp/old-1.2
//   OLD_DIST=/tmp/old-1.2/cloud/pentarch-pos-cloud/public/pos node qa/scripts/upgrade-v1.mjs
// (NEW_DIST defaults to ./dist; mock cloud on :8787)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { chromium, step, setFailPage, sleep, OUT } from './lib.mjs';
import { VERSION, STORES } from '../../src/db/schema.js';
const NEW_V = VERSION * 10; // Dexie stores version × 10 as the IndexedDB version

const OLD = process.env.OLD_DIST, NEW = process.env.NEW_DIST || new URL('../../dist', import.meta.url).pathname;
const CLOUD = process.env.CLOUD || 'http://127.0.0.1:8787';
if (!OLD || !fs.existsSync(path.join(OLD, 'index.html'))) { console.log('set OLD_DIST to an older build (see the top of this file)'); process.exit(2); }
const PORT = 4180, BASE = `http://localhost:${PORT}/pos/`;
let root = OLD;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, BASE);
  if (u.pathname.startsWith('/wp-json/')) { // proxy to the cloud like `vite preview`
    const p = http.request(CLOUD + u.pathname + u.search, { method: req.method, headers: { ...req.headers, host: new URL(CLOUD).host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    return req.pipe(p);
  }
  let f = path.join(root, decodeURIComponent(u.pathname.replace(/^\/pos\/?/, '')));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html');
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(PORT, r));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ppos-upg-'));
const open = async () => {
  const ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 1366, height: 768 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('ppos.tour.sell', 'done'); } catch {} });
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on('dialog', (d) => d.accept());
  setFailPage(page);
  return { ctx, page };
};
const counts = (page, dbName, tables) => page.evaluate(([dbName, tables]) => new Promise((res, rej) => {
  const r = indexedDB.open(dbName);
  r.onsuccess = async () => {
    const d = r.result, out = { _version: d.version, _stores: [...d.objectStoreNames] };
    for (const t of tables) if (d.objectStoreNames.contains(t)) out[t] = await new Promise((ok) => { const q = d.transaction(t).objectStore(t).count(); q.onsuccess = () => ok(q.result); });
    d.close(); res(out);
  };
  r.onerror = rej;
}), [dbName, tables]);
const T = ['business', 'users', 'products', 'sales', 'stock_moves', 'customers', 'shifts', 'audit', 'outbox', 'meta'];
const fail = (m) => { throw new Error(m); };
let before = {}, beforeDemo = {};
const stamp = Date.now();

let { ctx, page } = await open();
await step('old build: start a trial business (live) and add the template products; open a demo', async () => {
  await page.goto(BASE);
  await page.waitForSelector('.welcome', { timeout: 20000 });
  await page.getByRole('button', { name: /Start 30-day free trial/ }).click();
  await page.getByLabel('Business name').fill('Upgrade Duka');
  await page.getByLabel('Type of business').selectOption('duka');
  await page.getByLabel('Your name').fill('Upgrade Owner');
  await page.getByLabel('Phone (M-Pesa)').fill('0712 333 444');
  await page.getByLabel(/^Email/).fill(`upgrade${stamp}@example.co.ke`);
  await page.getByLabel('Password', { exact: true }).fill('Secret123');
  await page.getByLabel('Your 4-digit till PIN').fill('4321');
  await page.getByLabel('Town').fill('Embu');
  await page.getByText('I agree to the Pentarch POS terms').click();
  await page.getByRole('button', { name: /Start free trial/ }).last().click();
  await page.waitForSelector('.wizard', { timeout: 20000 });
  await page.getByRole('button', { name: /Skip setup for now/ }).click(); await page.waitForSelector('.shell');
  await page.evaluate(() => { location.hash = '#/products'; });
  await page.getByRole('button', { name: /Add typical products/ }).first().click();
  await page.waitForSelector('.vt-row', { timeout: 20000 });
  await sleep(500);
  before = await counts(page, 'pentarch-pos', T);
  if (!(before._version < NEW_V)) fail(`the old build should have an older schema than ${NEW_V}, got ${before._version}`);
  if (!before.products) fail('no products');
  // a demo database too (v1)
  await page.goto(BASE + '?demo=1&type=duka');
  await page.waitForSelector('.shell', { timeout: 40000 });
  beforeDemo = await counts(page, 'pentarch-pos-demo', T);
  console.log(`   old build (IDB ${before._version}) live: ${before.products} products, ${before.users} users, outbox ${before.outbox}; demo: ${beforeDemo.sales} sales`);
  await page.screenshot({ path: OUT + 'upg-01-phase1.png' });
});
await ctx.close();

root = NEW; // the server now ships the current build
({ ctx, page } = await open());
await step(`current build in the same profile: the update prompt installs it, the database upgrades to ${NEW_V}, data intact`, async () => {
  await page.goto(BASE);
  // the old service worker serves the old shell first, then offers the update (registerType: prompt)
  const btn = page.getByRole('button', { name: 'Update now' });
  const got = await btn.waitFor({ timeout: 30000 }).then(() => true).catch(() => false);
  console.log('   update prompt shown: ' + got);
  if (got) { await Promise.all([page.waitForEvent('load', { timeout: 30000 }).catch(() => {}), btn.click()]); }
  await page.waitForSelector('.lock, .shell, .welcome', { timeout: 30000 });
  // make sure we are on the new build (the new boot clears the old per-visit demo flag)
  for (let i = 0; i < 20 && (await page.evaluate(() => localStorage.getItem('ppos.mode'))) === 'demo'; i++) { await page.reload(); await sleep(500); }
  await page.waitForSelector('.lock', { timeout: 30000 });
  if (!/Upgrade Duka|Upgrade Owner/.test(await page.locator('.lock').innerText())) fail('the real business did not open (the old build left the demo as default)');
  const after = await counts(page, 'pentarch-pos', T);
  if (after._version !== NEW_V) fail(`database not upgraded to ${NEW_V}: ${after._version}`);
  const added = Object.keys(STORES).filter((t) => !before._stores.includes(t));
  const missing = Object.keys(STORES).filter((t) => !after._stores.includes(t));
  if (missing.length) fail('tables missing after the upgrade: ' + missing.join(', '));
  console.log(`   new tables: ${added.join(', ') || 'none'}`);
  for (const k of T) if (k !== 'meta' && k !== 'outbox' && k !== 'audit' && after[k] !== before[k]) fail(`${k}: ${before[k]} → ${after[k]}`);
  if (after.outbox < before.outbox - 0 && after.outbox !== 0) fail('outbox lost'); // it may have synced meanwhile
  console.log(`   upgraded live (IDB ${after._version}): ${after.products} products, ${after.users} users, audit ${before.audit}→${after.audit}, tables ${after._stores.length}`);
  // unlock with the PIN and sell one product
  await page.getByText('Upgrade Owner').first().click().catch(() => {});
  for (const d of '4321') await page.keyboard.press(d);
  await page.waitForSelector('.shell', { timeout: 15000 });
  await page.evaluate(() => { location.hash = '#/sell'; });
  await page.locator('.tiles > *').first().click({ timeout: 15000 });
  await sleep(400);
  const anyway = page.getByRole('button', { name: /anyway|Add anyway|Sell anyway/i });
  if (await anyway.count()) await anyway.first().click();
  await page.locator('.pay-btn').click();
  await page.getByRole('button', { name: 'Exact' }).click();
  await page.getByRole('button', { name: /New sale/ }).click({ timeout: 15000 });
  const s = await counts(page, 'pentarch-pos', ['sales']);
  if (s.sales !== before.sales + 1) fail('sale after upgrade not saved');
  await page.screenshot({ path: OUT + 'upg-02-phase2-sold.png' });
});
await step('the old demo database upgrades too (same demo type keeps its history)', async () => {
  await page.goto(BASE + '?demo=1&type=duka');
  await page.waitForSelector('.shell', { timeout: 40000 });
  const a = await counts(page, 'pentarch-pos-demo', ['sales', 'products']);
  if (a._version !== NEW_V) fail('demo DB version ' + a._version);
  if (a.sales !== beforeDemo.sales || a.products !== beforeDemo.products) fail(`demo data changed: sales ${beforeDemo.sales}→${a.sales}`);
  console.log(`   upgraded demo: ${a.sales} sales kept`);
});
await ctx.close();
server.close();
fs.rmSync(profile, { recursive: true, force: true });
