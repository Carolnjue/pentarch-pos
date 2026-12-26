// ESC/POS byte-level golden files: the receipt (58 mm and 80 mm, with a signed eTIMS block) and the printer test page.
// Regenerate after an intended layout change: UPDATE_GOLDEN=1 node --test test/escpos-golden.test.mjs
// Also exercises the network path end to end: Local Bridge → TCP "printer" on a random port receives exactly these bytes.
process.env.TZ = 'Africa/Nairobi';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { receiptEscpos, testEscpos } from '../src/print/escpos.js';
import { createBridge } from '../../tools/local-bridge/bridge.mjs';

const dir = fileURLToPath(new URL('./golden/', import.meta.url));
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join(' ').replace(/((?:[0-9a-f]{2} ){31}[0-9a-f]{2}) /g, '$1\n');
function golden(name, bytes) {
  const f = dir + name + '.hex', h = hex(bytes) + '\n';
  if (process.env.UPDATE_GOLDEN || !fs.existsSync(f)) fs.writeFileSync(f, h);
  assert.equal(h, fs.readFileSync(f, 'utf8'), `${name} differs from golden file test/golden/${name}.hex`);
}
const AT = Date.UTC(2026, 11, 26, 7, 5, 9);
const sale = {
  id: 's1', no: 'NRB1-000123', created_at: AT, status: 'completed', subtotal: 65500, discount: 3000, total: 65500, tax_total: 7241, rounding: 0, change: 4500, balance: 0,
  lines: [
    { name: 'Brookside Milk 500ml', qty: 2, unit: 'pc', price: 6500, total: 13000 },
    { name: 'Kabras Sugar 1kg — 3 kg pack (promotion)', qty: 3, unit: 'kg', price: 18500, total: 52500 },
    { name: 'Tecno Spark 30 128GB', qty: 1, unit: 'pc', price: 0, total: 0, serial: '356938035643809', warranty_months: 12 }
  ],
  payments: [{ method: 'cash', amount: 65500, tendered: 70000 }],
  etims: { status: 'signed', env: 'sandbox', sdc_id: 'KRACU0100000001', rcpt_no: 7, tot_rcpt_no: 7, intrl_data: 'EAHSAV6ECUUXSY6PCCJYAUP6MI', rcpt_sign: 'QUII27MATATSHFRB', sdc_date_time: '20261226100511', cu_invoice_no: 'KRACU0100000001/7', qr: '26122026#100511#KRACU0100000001#7#EAHSAV6ECUUXSY6PCCJYAUP6MI#QUII27MATATSHFRB' }
};
const ctx = (w) => ({
  business: { name: 'Mama Grace Duka', kra_pin: 'P051234567K', phone: '0722 418 903', address: 'Shop 4, Main Street', town: 'Kasarani', vat_registered: true },
  branch: { name: 'Kasarani main', receipt_footer: 'Asante! Karibu tena.' },
  settings: { receipt_width: w, receipt_show_cashier: true, receipt_show_qr: true, mpesa_type: 'till', mpesa_till: '5123456', etims: { mode: 'oscu', initialised_at: 1 } },
  cashier: 'Mercy Akinyi', customer: null
});

test('golden: 80 mm receipt (48 columns) with SCU block and drawer pulse', () => {
  const b = receiptEscpos(sale, ctx(80), { drawer: true });
  assert.deepEqual([...b.slice(0, 2)], [0x1b, 0x40]);
  golden('receipt-80mm', b);
});
test('golden: 58 mm receipt (32 columns)', () => {
  const b = receiptEscpos(sale, ctx(58));
  const text = Buffer.from(b).toString('latin1');
  for (const line of text.split('\n').filter((l) => !l.includes('#KRACU') && !l.includes('PPOS:R:'))) { const plain = line.replace(/[\x00-\x1f].{0,3}/g, ''); assert.ok(plain.length <= 32 + 8, 'line too long for 58 mm: ' + JSON.stringify(plain)); }
  // TIS spec §11: TRAINING above the items and the notice below the totals, at 2×4 — twice the 1×2 TOTAL line
  const big = '\x1d\x21\x13';
  assert.ok(text.indexOf(big + 'TRAINING') > 0 && text.indexOf(big + 'TRAINING') < text.indexOf('Brookside'), 'TRAINING above the items at 2x4');
  assert.ok(text.indexOf(big + 'THIS IS NOT AN\nOFFICIAL RECEIPT') > text.indexOf('TOTAL'), 'notice below the totals at 2x4');
  assert.ok(text.includes('7/7 TS'), 'training receipt label TS');
  assert.ok(text.includes('QUII-27MA-TATS-HFRB'));
  golden('receipt-58mm', b);
});
test('reprint: COPY above the items and the notice below the totals; label CS in production, TS in the sandbox', () => {
  const big = '\x1d\x21\x13';
  const prod = { ...ctx(80), copy: true, settings: { ...ctx(80).settings, etims: { mode: 'oscu', initialised_at: 1, env: 'production' } } };
  const text = Buffer.from(receiptEscpos({ ...sale, etims: { ...sale.etims, env: 'production' } }, prod)).toString('latin1');
  assert.ok(text.indexOf(big + 'COPY') > 0 && text.indexOf(big + 'COPY') < text.indexOf('Brookside'), 'COPY above the items');
  assert.ok(!text.includes('TRAINING'), 'production copy is not a training receipt');
  assert.ok(text.includes('7/7 CS') && text.indexOf(big + 'THIS IS NOT AN') > text.indexOf('TOTAL'));
  const sbx = Buffer.from(receiptEscpos(sale, { ...ctx(80), copy: true })).toString('latin1');
  assert.ok(sbx.includes(big + 'COPY') && sbx.includes(big + 'TRAINING') && sbx.includes('7/7 TS'));
  const orig = Buffer.from(receiptEscpos({ ...sale, etims: { ...sale.etims, env: 'production' } }, { ...prod, copy: false })).toString('latin1');
  assert.ok(!orig.includes('COPY') && !orig.includes('NOT AN') && orig.includes('7/7 NS'), 'the original is a normal receipt');
});
test('golden: printer test pages', () => {
  const at = new Date(Date.UTC(2026, 11, 26, 7, 0));
  golden('testpage-58mm', testEscpos({ st: { receipt_width: 58 }, at, connection: 'USB' }));
  golden('testpage-80mm', testEscpos({ st: { receipt_width: 80 }, at, connection: 'USB' }));
});
test('network path: Local Bridge forwards the exact bytes to a TCP 9100-style printer', async () => {
  const bytes = receiptEscpos(sale, ctx(80));
  const got = [];
  const printer = net.createServer((s) => s.on('data', (d) => got.push(d))).listen(0, '127.0.0.1');
  await new Promise((r) => printer.once('listening', r));
  const bridge = createBridge().listen(0, '127.0.0.1');
  await new Promise((r) => bridge.once('listening', r));
  const r = await fetch(`http://127.0.0.1:${bridge.address().port}/print?host=127.0.0.1&port=${printer.address().port}`, { method: 'POST', body: bytes });
  const j = await r.json();
  await new Promise((r2) => setTimeout(r2, 100));
  assert.equal(j.ok, true); assert.equal(j.bytes, bytes.length);
  assert.deepEqual(Buffer.concat(got), Buffer.from(bytes));
  const bad = await (await fetch(`http://127.0.0.1:${bridge.address().port}/print?host=8.8.8.8&port=9100`, { method: 'POST', body: bytes })).json();
  assert.equal(bad.ok, false, 'public addresses must be refused');
  bridge.close(); printer.close();
});
