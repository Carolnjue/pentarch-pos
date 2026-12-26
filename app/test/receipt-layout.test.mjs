// Receipt layout (1.4.2): on 58 mm the receipt number and date each get their own line (the number used to break in
// two next to the date); 80 mm keeps them side by side.
process.env.TZ = 'Africa/Nairobi';
import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptHtml } from '../src/print/templates.js';

const sale = { id: 's1', no: 'LLC1-000032', created_at: Date.UTC(2026, 11, 26, 18, 25), status: 'completed', subtotal: 188000, discount: 0, total: 188000, tax_total: 0, rounding: 0, change: 0, balance: 0,
  lines: [{ name: 'Hunter\u2019s Gold Cider 330ml', qty: 1, unit: 'pc', price: 30000, total: 30000, tax: 'B' }, { name: 'Caprice Red 750ml', qty: 1, unit: 'pc', price: 90000, total: 90000, tax: 'B' }],
  payments: [{ method: 'mpesa', amount: 188000, ref: 'TF1NOLWXQQ' }] };
const ctx = (w) => ({ business: { name: 'Lavington Lounge', phone: '0712 486 963' }, branch: { name: 'Nairobi branch' }, settings: { receipt_width: w, receipt_show_cashier: true }, cashier: 'Amina Otieno', customer: null });

test('58 mm: receipt number and date on separate lines; 80 mm: side by side', async () => {
  const h58 = await receiptHtml(sale, ctx(58));
  assert.match(h58, /<div class="s">Receipt: <b>LLC1-000032<\/b><\/div><div class="s">/);
  assert.doesNotMatch(h58, /<div class="row s"><span>Receipt:/);
  const h80 = await receiptHtml(sale, ctx(80));
  assert.match(h80, /<div class="row s"><span>Receipt: <b>LLC1-000032<\/b><\/span><span>/);
});
