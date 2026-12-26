// eTIMS payloads (lib/etims.js) checked against KRA's spec formats and the fake KRA sandbox (dev/fake-kra.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { itemCode, invoiceNo, itemPayload, salePayload, stockIOPayload, stockMasterPayload, ymdhms, dash4, scuDateTime, receiptQrData, signedFrom, cuInvoiceNo, nextRetry, qtyUnitCd } from '../src/lib/etims.js';
import { createFakeKra } from '../dev/fake-kra.mjs';

const cfg = { tin: 'P051234567K', bhf_id: '00', default_cls: '5020230100', sdc_id: 'KRACU0000000001', env: 'sandbox' };
const milk = { id: 'p1', name: 'Brookside Milk 500ml', type: 'stock', unit: 'pc', price: 6500, tax: 'A', barcode: '2000000000015', active: true, etims: { item_cd: 'KE2NTU1000001' } };
const sugar = { id: 'p2', name: 'Kabras Sugar 1kg', type: 'stock', unit: 'kg', price: 18500, tax: 'B', active: true, etims: { item_cd: 'KE2NTKG1000002' } };
const AT = Date.UTC(2026, 11, 26, 7, 5, 9); // 10:05:09 EAT
const sale = {
  id: 's1', no: 'NRB1-000123', created_at: AT, customer_id: null,
  lines: [
    { product_id: 'p1', name: milk.name, qty: 2, unit: 'pc', factor: 1, price: 6500, total: 13000, tax: 'A', tax_amount: 0 },
    { product_id: 'p2', name: sugar.name, qty: 3, unit: 'kg', factor: 1, price: 18500, total: 52500, tax: 'B', tax_amount: 7241 } // 3 kg with KES 30 discount
  ],
  payments: [{ method: 'mpesa', amount: 65500, ref: 'TK7AB3CD9E' }]
};
const codes = new Map([['p1', milk.etims.item_cd], ['p2', sugar.etims.item_cd]]);
const opts = { codes, cls: () => cfg.default_cls, user: { id: 'U1', name: 'Mercy' } };

test('formats: EAT timestamps, item codes, invoice numbers, units', () => {
  assert.equal(ymdhms(AT), '20261226100509');
  assert.equal(itemCode({ type: 'stock', unit: 'kg' }, 1000012), 'KE2NTKG1000012');
  assert.equal(itemCode({ type: 'service', unit: 'pc' }, 7), 'KE3NTU0000007');
  assert.equal(invoiceNo('NRB1-000123'), 1000123);
  assert.equal(invoiceNo('KSM2-004501'), 2004501);
  assert.equal(qtyUnitCd('l'), 'L'); assert.equal(qtyUnitCd('weird'), 'U');
  assert.equal(nextRetry(1, 0), 30000); assert.equal(nextRetry(20, 0), 1800000);
});

test('sale payload: KRA field names, VAT-inclusive taxable amounts per tax type, payment type', () => {
  const b = salePayload(sale, cfg, opts);
  assert.equal(b.rcptTyCd, 'S'); assert.equal(b.salesSttsCd, '02'); assert.equal(b.pmtTyCd, '06'); assert.equal(b.salesTyCd, 'N');
  assert.equal(b.invcNo, 1000123); assert.equal(b.trdInvcNo, 'NRB1-000123'); assert.equal(b.orgInvcNo, 0);
  assert.equal(b.cfmDt, '20261226100509'); assert.equal(b.salesDt, '20261226');
  assert.equal(b.totItemCnt, 2);
  assert.equal(b.taxblAmtA, 130); assert.equal(b.taxblAmtB, 525); assert.equal(b.taxAmtB, 72.41);
  assert.equal(b.totTaxblAmt, 655); assert.equal(b.totAmt, 655); assert.equal(b.totTaxAmt, 72.41);
  const s = b.itemList[1];
  assert.deepEqual([s.qty, s.prc, s.splyAmt, s.dcAmt, s.taxblAmt, s.taxTyCd, s.qtyUnitCd], [3, 185, 555, 30, 525, 'B', 'KG']);
  assert.ok(!('_taxable' in s));
});

test('round trip with the fake KRA sandbox: init → items → sale → credit note → stock', () => {
  const kra = createFakeKra();
  const init = kra.call('selectInitOsdcInfo', { tin: cfg.tin, bhfId: '00', dvcSrlNo: 'PPOS-T1' });
  assert.equal(init.resultCd, '000');
  const c = { ...cfg, cmcKey: init.data.info.cmcKey, sdc_id: init.data.info.sdcId };
  const send = (op, body) => kra.call(op, { ...body, cmcKey: c.cmcKey });
  // selling an unregistered item is refused
  assert.equal(send('saveTrnsSalesOsdc', salePayload(sale, c, opts)).resultCd, '910');
  for (const p of [milk, sugar]) assert.equal(send('saveItem', itemPayload(p, c, { userId: 'U1', userName: 'Mercy' })).resultCd, '000');
  const r = send('saveTrnsSalesOsdc', salePayload(sale, c, opts));
  assert.equal(r.resultCd, '000', r.resultMsg);
  const e = signedFrom(r, c, 1000123);
  assert.equal(e.status, 'signed'); assert.equal(e.cu_invoice_no, `${c.sdc_id}/1`); assert.equal(e.rcpt_sign.length, 16); assert.equal(e.intrl_data.length, 26);
  assert.match(e.qr, /^\d{8}#\d{6}#KRACU\d+#1#[A-Z2-7]{26}#[A-Z2-7]{16}$/);
  // the same invoice twice is "overlapped data"
  assert.equal(send('saveTrnsSalesOsdc', salePayload(sale, c, opts)).resultCd, '994');
  // credit note for 1 kg of sugar against the signed invoice
  const ret = { id: 'r1', created_at: AT + 3600e3, sale_id: 's1', lines: [{ line_index: 1, qty: 1, amount: 17500 }], refund: [{ method: 'cash', amount: 17500 }] };
  const cn = salePayload(ret, c, { ...opts, kind: 'return', original: { ...sale, etims: e }, creditNo: 1500001 });
  assert.equal(cn.rcptTyCd, 'R'); assert.equal(cn.orgInvcNo, 1000123); assert.equal(cn.pmtTyCd, '01'); assert.equal(cn.rfdRsnCd, '06');
  assert.equal(send('saveTrnsSalesOsdc', cn).resultCd, '000');
  const io = stockIOPayload({ sarNo: 1000123, type: '11', at: AT, lines: [{ item_cd: sugar.etims.item_cd, item_cls: cfg.default_cls, name: sugar.name, unit: 'kg', qty: 3, cost: 15000, tax: 'B' }] }, c);
  assert.equal(io.sarTyCd, '11'); assert.equal(io.totItemCnt, 1);
  assert.equal(send('insertStockIO', io).resultCd, '000');
  assert.equal(send('saveStockMaster', stockMasterPayload(sugar.etims.item_cd, 37, c)).resultCd, '000');
  // wrong communication key is refused
  assert.equal(kra.call('saveItem', { ...itemPayload(milk, c), cmcKey: 'nope' }).resultCd, '900');
});

test('receipt fields: dashes every 4 characters, SCU date and time, QR string (TIS spec 6.23)', () => {
  assert.equal(dash4('EAHSAV6ECUUXSY6PCCJYAUP6MI'), 'EAHS-AV6E-CUUX-SY6P-CCJY-AUP6-MI');
  assert.equal(dash4('QUII27MATATSHFRB'), 'QUII-27MA-TATS-HFRB');
  assert.deepEqual(scuDateTime('20210502115145'), { date: '02/05/2021', time: '11:51:45' });
  const e = { sdc_date_time: '20210502115145', sdc_id: 'KRACU0100000001', rcpt_no: 7, intrl_data: 'EAHSAV6ECUUXSY6PCCJYAUP6MI', rcpt_sign: 'QUII27MATATSHFRB' };
  assert.equal(receiptQrData(e), '02052021#115145#KRACU0100000001#7#EAHSAV6ECUUXSY6PCCJYAUP6MI#QUII27MATATSHFRB');
  assert.equal(cuInvoiceNo(e), 'KRACU0100000001/7');
  // KRA's own sample response has trailing spaces in two keys
  const s = signedFrom({ resultCd: '000', data: { 'curRcptNo ': '1', 'totRcptNo ': '1', intrlData: 'X'.repeat(26), rcptSign: 'Y'.repeat(16), sdcDateTime: '20210502115145' } }, { sdc_id: 'KRACU1' }, 1);
  assert.equal(s.rcpt_no, 1); assert.equal(s.tot_rcpt_no, 1);
});
