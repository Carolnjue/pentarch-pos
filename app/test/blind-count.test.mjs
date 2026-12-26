// Blind cash count (1.4.2): a cashier never sees the expected cash before the shift is closed — not on the
// close dialog, not on the X report and not on the Cash & shifts page. Owners and managers still see it.
process.env.TZ = 'Africa/Nairobi';
import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftReportHtml } from '../src/print/templates.js';
import { isBlindCounter } from '../src/core/shifts.js';

const sum = {
  shift: { opened_at: Date.UTC(2026, 11, 26, 5), opening_float: 200000 },
  sales: 12, gross: 4830000, discount: 0, tax: 0, voids: 1, voidTotal: 23000, returns: 0, refundTotal: 0,
  byMethod: { cash: 3120000, mpesa: 1710000 }, debtPayments: {}, refunds: { cash: 0 }, cashMoves: {}, expensesCash: 0, expected: 3320000,
};
const ctx = { business: { name: 'Kilimani Mini Mart' }, branch: { name: 'Main' }, settings: { receipt_width: 80 } };

test('only cashiers count blind', () => {
  assert.equal(isBlindCounter({ role: 'cashier' }), true);
  assert.equal(isBlindCounter({ role: 'waiter' }), true);
  assert.equal(isBlindCounter({ role: 'manager' }), false);
  assert.equal(isBlindCounter({ role: 'owner' }), false);
});

test('a blind X report hides cash sales and expected cash but keeps the float and M-Pesa', () => {
  const h = shiftReportHtml(sum, ctx, { kind: 'X', userName: 'Amina Otieno', blind: true });
  assert.doesNotMatch(h, /Expected cash/);
  assert.doesNotMatch(h, /31,200/);
  assert.doesNotMatch(h, /33,200/);
  assert.match(h, /Opening float/);
  assert.match(h, /17,100/);
  assert.match(h, /blind/);
});

test('a manager’s X report still shows the expected cash', () => {
  const h = shiftReportHtml(sum, ctx, { kind: 'X', userName: 'Amina Otieno' });
  assert.match(h, /Expected cash/);
  assert.match(h, /33,200/);
});
