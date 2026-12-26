// eTIMS round 4: purchases and imports (payloads + fake KRA round trip), receipt labels, X/Z/PLU builders, reconciliation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { itemPayload, purchasePayload, importUpdatePayload, importUnitCost, kraPurchaseKey, kraImportKey, receiptLabel, stockIOPayload, SAR } from '../src/lib/etims.js';
import { buildDaily, buildPlu, reconcile } from '../src/lib/etimsDaily.js';
import { createFakeKra } from '../dev/fake-kra.mjs';

const cfg = { tin: 'P051234567K', bhf_id: '00', default_cls: '5020230100', env: 'sandbox' };
const AT = Date.UTC(2026, 11, 26, 7, 5, 9);
const milk = { id: 'p1', name: 'Brookside Milk 500ml', type: 'stock', unit: 'pc', price: 6500, tax: 'A', active: true, etims: { item_cd: 'KE2NTU1000001' } };
const sugar = { id: 'p2', name: 'Kabras Sugar 1kg', type: 'stock', unit: 'kg', price: 18500, tax: 'B', active: true, etims: { item_cd: 'KE2NTKG1000002' } };
const codes = new Map([['p1', milk.etims.item_cd], ['p2', sugar.etims.item_cd]]);
const taxOf = (id) => ({ p1: 'A', p2: 'B' })[id];
const grn = { id: 'g1', kind: 'receipt', no: 'GRN-0007', created_at: AT, supplier_invoice_no: 'INV 4471', total: 297000, paid: 0, pay_method: 'cash', note: '',
  lines: [{ product_id: 'p1', name: milk.name, unit: 'pc', qty: 24, cost: 5200 }, { product_id: 'p2', name: sugar.name, unit: 'kg', qty: 10, cost: 17220 }] };
const opts = { invcNo: 1000001, codes, cls: () => cfg.default_cls, taxOf, supplier: { name: 'Mama Wholesalers', kra_pin: 'P000111222A' }, user: { id: 'U1', name: 'Grace' } };

test('labels: NS/NC normal, CS/CC copy, TS/TC training (training wins)', () => {
  assert.equal(receiptLabel(), 'NS'); assert.equal(receiptLabel({ credit: true }), 'NC');
  assert.equal(receiptLabel({ copy: true }), 'CS'); assert.equal(receiptLabel({ copy: true, credit: true }), 'CC');
  assert.equal(receiptLabel({ training: true, copy: true }), 'TS'); assert.equal(receiptLabel({ training: true, credit: true }), 'TC');
});

test('purchase payload: P receipt, manual registration, VAT-inclusive totals per tax type, supplier on credit', () => {
  const b = purchasePayload(grn, cfg, opts);
  assert.equal(b.rcptTyCd, 'P'); assert.equal(b.regTyCd, 'M'); assert.equal(b.pchsTyCd, 'N'); assert.equal(b.pchsSttsCd, '02'); assert.equal(b.pmtTyCd, '02');
  assert.equal(b.spplrTin, 'P000111222A'); assert.equal(b.spplrInvcNo, 4471); assert.equal(b.pchsDt, '20261226'); assert.equal(b.cfmDt, '20261226100509');
  assert.equal(b.taxblAmtA, 1248); assert.equal(b.taxblAmtB, 1722); assert.equal(b.taxAmtB, 237.52); assert.equal(b.totAmt, 2970); assert.equal(b.totItemCnt, 2);
  const ret = purchasePayload({ ...grn, kind: 'return', lines: [{ ...grn.lines[1], qty: -2 }], total: -34440 }, cfg, { ...opts, invcNo: 1000002, orgInvcNo: 1000001 });
  assert.equal(ret.rcptTyCd, 'R'); assert.equal(ret.orgInvcNo, 1000001); assert.equal(ret.itemList[0].qty, 2); assert.equal(ret.totAmt, 344.4);
  const auto = purchasePayload(grn, cfg, { ...opts, fromKra: { spplrTin: 'P000111222A', spplrBhfId: '00', spplrNm: 'X', spplrInvcNo: 4101 } });
  assert.equal(auto.regTyCd, 'A'); assert.equal(auto.spplrInvcNo, 4101);
});

test('fake KRA: supplier invoices, purchase, import approve/reject, stock 02/01', () => {
  const kra = createFakeKra();
  const init = kra.call('selectInitOsdcInfo', { tin: cfg.tin, bhfId: '00', dvcSrlNo: 'T1' });
  const c = { ...cfg, cmcKey: init.data.info.cmcKey };
  for (const p of [milk, sugar]) assert.equal(kra.call('saveItem', { ...itemPayload(p, cfg), cmcKey: c.cmcKey }).resultCd, '000');
  const list = kra.call('selectTrnsPurchaseSalesList', { tin: cfg.tin, bhfId: '00', cmcKey: c.cmcKey, lastReqDt: '20200101000000' });
  assert.equal(list.resultCd, '000'); assert.equal(list.data.saleList.length, 2);
  const inv = list.data.saleList[0];
  assert.match(kraPurchaseKey(inv), /^P000111222A\|00\|4101$/);
  const body = { ...purchasePayload(grn, cfg, { ...opts, fromKra: { spplrTin: inv.spplrTin, spplrBhfId: '00', spplrNm: inv.spplrNm, spplrInvcNo: inv.spplrInvcNo } }), cmcKey: c.cmcKey };
  assert.equal(kra.call('insertTrnsPurchase', body).resultCd, '000');
  assert.equal(kra.call('insertTrnsPurchase', body).resultCd, '994', 'same purchase number twice');
  assert.equal(kra.call('selectTrnsPurchaseSalesList', { tin: cfg.tin, bhfId: '00', cmcKey: c.cmcKey, lastReqDt: '20200101000000' }).data.saleList.length, 1, 'confirmed invoice leaves the list');
  const io = stockIOPayload({ sarNo: 1900001, type: SAR.PURCHASE, at: AT, lines: [{ item_cd: milk.etims.item_cd, item_cls: cfg.default_cls, name: milk.name, unit: 'pc', qty: 24, cost: 5200, tax: 'A' }] }, cfg);
  assert.equal(kra.call('insertStockIO', { ...io, cmcKey: c.cmcKey }).resultCd, '000');
  assert.equal(kra.state.stockIO.at(-1).sarTyCd, '02');
  const imps = kra.call('selectImportItemList', { tin: cfg.tin, bhfId: '00', cmcKey: c.cmcKey, lastReqDt: '20200101000000' }).data.itemList;
  assert.equal(imps.length, 2); assert.equal(kraImportKey(imps[0]), '2239078|20261218|1');
  assert.equal(importUnitCost(imps[0]), 12950, 'USD 1,200 × 129.5 ÷ 1,200 units = KES 129.50');
  assert.equal(kra.call('updateImportItem', { ...importUpdatePayload(imps[0], cfg, { itemCd: null, itemClsCd: null, status: '3' }), cmcKey: c.cmcKey }).resultCd, '910', 'approval needs a registered item');
  assert.equal(kra.call('updateImportItem', { ...importUpdatePayload(imps[0], cfg, { itemCd: milk.etims.item_cd, itemClsCd: cfg.default_cls, status: '3' }), cmcKey: c.cmcKey }).resultCd, '000');
  assert.equal(kra.call('updateImportItem', { ...importUpdatePayload(imps[1], cfg, { itemCd: null, itemClsCd: null, status: '4', remark: 'Not ours' }), cmcKey: c.cmcKey }).resultCd, '000');
  assert.equal(kra.call('selectImportItemList', { tin: cfg.tin, bhfId: '00', cmcKey: c.cmcKey, lastReqDt: '20200101000000' }).resultCd, '001');
});

const signed = (env) => ({ status: 'signed', env });
const day = Date.UTC(2026, 11, 26, 5);
const S1 = { id: 's1', no: 'A-1', created_at: day + 1, status: 'completed', total: 65500, discount: 3000, balance: 0, payments: [{ method: 'cash', amount: 65500 }], lines: [{ product_id: 'p1', qty: 2, total: 13000, tax: 'A' }, { product_id: 'p2', qty: 3, total: 52500, tax: 'B', tax_amount: 7241 }], etims: signed('production') };
const S2 = { id: 's2', no: 'A-2', created_at: day + 2, status: 'completed', total: 18500, discount: 0, balance: 18500, payments: [], lines: [{ product_id: 'p2', qty: 1, total: 18500, tax: 'B' }], etims: { status: 'queued' } };
const S3 = { id: 's3', no: 'A-3', created_at: day + 3, status: 'void', total: 6500, payments: [{ method: 'mpesa', amount: 6500 }], lines: [{ product_id: 'p1', qty: 1, total: 6500, tax: 'A' }], etims: { ...signed('production'), void_cn: { cu: 'x' } } };
const R1 = { id: 'r1', sale_id: 's1', sale_no: 'A-1', created_at: day + 4, total: 18500, lines: [{ line_index: 1, qty: 1, amount: 17500 }], refund: [{ method: 'cash', amount: 17500 }], etims: signed('production') };
const base = { kind: 'Z', no: 3, from: day, to: day + 9, at: day + 9, business: { name: 'Duka', kra_pin: 'P051234567K' }, tis: 'Pentarch POS test', env: 'production',
  sales: [S1, S2, S3], returns: [R1], originals: new Map([['s1', S1]]), reprints: [{ details: { total: 65500, copies: 1 } }, { details: { total: 18500, copies: 2 } }], shifts: [{ opening_float: 500000 }], incomplete: 2,
  products: new Map([['p1', { category_id: 'c1' }], ['p2', { category_id: 'c2' }]]), categories: new Map([['c1', 'Dairy'], ['c2', 'Dry goods']]) };

test('Z report (§16): NS/NC, tax per rate split sales/credit notes, copies, deposit, payments, reductions', () => {
  const z = buildDaily(base);
  assert.equal(z.ns.count, 2, 'signed sale and the signed sale later voided'); assert.equal(z.ns.total, 72000);
  assert.equal(z.nc.count, 2, 'return credit note + void credit note'); assert.equal(z.nc.total, 25000);
  const B = z.tax.find((x) => x.code === 'B'); assert.equal(B.sale_taxable, 52500); assert.equal(B.sale_tax, 7241); assert.equal(B.credit_taxable, 17500); assert.equal(B.credit_tax, 2414);
  const A = z.tax.find((x) => x.code === 'A'); assert.equal(A.sale_taxable, 19500); assert.equal(A.credit_taxable, 6500);
  assert.deepEqual(z.copies, { count: 3, total: 102500 });
  assert.equal(z.opening_deposit, 500000); assert.equal(z.items_sold, 6); assert.equal(z.discounts, 3000); assert.equal(z.incomplete, 2);
  assert.equal(z.reductions[0].count, 1); assert.equal(z.unsigned.count, 1); assert.equal(z.unsigned.total, 18500);
  assert.deepEqual(z.groups.map((g) => g.name), ['Dry goods', 'Dairy']);
  const cash = z.payments.find((p) => p.method === 'cash'); assert.equal(cash.ns, 65500); assert.equal(cash.nc, 17500);
  assert.equal(z.label.sale, 'NS');
  const x = buildDaily({ ...base, kind: 'X', env: 'sandbox' });
  assert.equal(x.ns.count, 0); assert.equal(x.ts.count, 2); assert.equal(x.tc.total, 25000); assert.equal(x.label.credit, 'TC');
});

test('PLU (§18) and reconciliation of books against KRA', () => {
  const plu = buildPlu({ sales: [S1, S2, S3], returns: [R1], originals: new Map([['s1', S1]]), products: new Map([['p1', milk], ['p2', sugar]]), stock: (id) => (id === 'p1' ? 40 : 7) });
  const s = plu.find((r) => r.id === 'p2');
  assert.equal(s.qty, 3); assert.equal(s.amount, 53500); assert.equal(s.item_cd, 'KE2NTKG1000002'); assert.equal(s.rate, 16); assert.equal(s.remaining, 7);
  assert.equal(plu.find((r) => r.id === 'p1').qty, 2, 'voided sale not counted');
  const r = reconcile({ sales: [S1, S2, S3], returns: [R1], purchases: [{ id: 'g1', no: 'GRN-1', kind: 'receipt', created_at: day, total: 297000, etims: { status: 'error', last_error: '910 x' } }] });
  assert.equal(r.books, 65500 + 18500 + 6500 - 6500 - 18500);
  assert.equal(r.kra, 65500 + 6500 - 6500 - 18500);
  assert.ok(r.docs.some((d) => d.no === 'A-3-CN' && d.kra === -6500), 'void shown as its credit note');
  assert.equal(r.diff, 18500, 'the unsigned credit sale');
  assert.deepEqual(r.gaps.map((g) => g.no), ['GRN-1', 'A-2']);
});
