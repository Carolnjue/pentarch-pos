// KRA eTIMS (OSCU / VSCU) payload builders and receipt formatting — pure functions, no I/O.
// Field names, codes and formats follow KRA's published specifications (see docs/etims.md):
//   OSCU Specification Document v2.0 (KRA), VSCU Specification Document v2.0 (KRA),
//   Technical Specification of TIS for OSCU/VSCU v2.0 (April 2023).
// Money in the app is integer cents; eTIMS wants KES with 2 decimals (NUMBER 18,2).

export const ETIMS_SANDBOX_URL = 'https://etims-api-sbx.kra.go.ke/etims-api/'; // OSCU test server (spec §1.2)
export const ETIMS_PRODUCTION_URL = 'https://etims-api.kra.go.ke/etims-api/'; // only after KRA certification

/** OSCU paths (KRA cloud) and the matching VSCU paths (local VSCU JAR, default port 8088). */
export const OPS = {
  init: { oscu: 'selectInitOsdcInfo', vscu: 'initializer/selectInitInfo' },
  codes: { oscu: 'selectCodeList', vscu: 'code/selectCodes' },
  itemClasses: { oscu: 'selectItemClsList', vscu: 'itemClass/selectItemsClass' },
  saveItem: { oscu: 'saveItem', vscu: 'items/saveItems' },
  stockIO: { oscu: 'insertStockIO', vscu: 'stock/saveStockItems' },
  stockMaster: { oscu: 'saveStockMaster', vscu: 'stockMaster/saveStockMaster' },
  sale: { oscu: 'saveTrnsSalesOsdc', vscu: 'trnsSales/saveSales' },
  // purchases (OSCU §3.3.7, VSCU 'Purchase information') and imports (OSCU §3.3.5, VSCU 'imports')
  purchaseList: { oscu: 'selectTrnsPurchaseSalesList', vscu: 'trnsPurchase/selectTrnsPurchaseSales' },
  purchase: { oscu: 'insertTrnsPurchase', vscu: 'trnsPurchase/savePurchases' },
  importList: { oscu: 'selectImportItemList', vscu: 'imports/selectImportItems' },
  importUpdate: { oscu: 'updateImportItem', vscu: 'imports/updateImportItems' }
};

/** Import item status (spec 4.16) and stock in/out types used for purchases (spec 4.15). */
export const IMPORT_STATUS = { UNSENT: '1', WAITING: '2', APPROVED: '3', CANCELLED: '4' };
export const SAR = { IMPORT: '01', PURCHASE: '02', RETURN_IN: '03', ADJUST_IN: '06', SALE: '11', RETURN_OUT: '12', DISCARD: '15', ADJUST_OUT: '16' };

/** Tax type codes (spec 4.1). The app already stores the same letters on every line. */
export const TAX_TYPES = { A: 0, B: 16, C: 0, D: 0, E: 8 };

/** App payment method → eTIMS payment type (spec 4.11 / code class 07). */
export const PAYMENT_TYPE = { cash: '01', credit: '02', bank: '04', card: '05', mpesa: '06', voucher: '07', points: '07' };

/** App unit → eTIMS quantity unit (spec 4.7 / code class 10). */
export const QTY_UNIT = { pc: 'U', kg: 'KG', g: 'GRM', l: 'L', ml: 'U', m: 'M', box: 'BX', pkt: 'PA', bag: 'BG', pair: 'PR', set: 'SET', dozen: 'DZ', roll: 'RO', sheet: 'ST', tonne: 'TNE' };
export const qtyUnitCd = (unit) => QTY_UNIT[String(unit || 'pc').toLowerCase()] || 'U';

/** Result codes we treat specially (spec 4.18). */
export const RESULT = { OK: '000', NO_RESULT: '001', DEVICE_INSTALLED: '902', OVERLAPPED: '994' };
/** Errors that will not fix themselves by retrying — the owner must correct data or set-up. */
export const PERMANENT = new Set(['901', '903', '910', '911', '912', '921', '922', 'cls']);

const k = (cents) => Math.round(Number(cents) || 0) / 100;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n, w = 2) => String(n).padStart(w, '0');

/** yyyyMMddhhmmss in Kenya time (EAT, UTC+3, no daylight saving) — independent of the device's time zone setting. */
export function ymdhms(ms) {
  const d = new Date(Number(ms) + 3 * 3600e3);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}
export const ymd = (ms) => ymdhms(ms).slice(0, 8);

/** Item code (spec 4.19): country + product type + packaging unit + quantity unit + 7-digit sequence, e.g. KE2NTBA0000012. */
export function itemCode({ type, unit }, seq, { origin = 'KE', pkgUnit = 'NT' } = {}) {
  const ty = type === 'service' ? '3' : '2';
  return `${origin}${ty}${pkgUnit}${qtyUnitCd(unit)}${String(seq).padStart(7, '0').slice(-7)}`;
}

/** Sequential invoice number from the app's receipt number "NRB1-000123": device × 1,000,000 + sequence, unique per branch. */
export function invoiceNo(saleNo) {
  const m = /(\d+)-(\d+)$/.exec(String(saleNo || ''));
  if (!m) return Number(String(saleNo).replace(/\D/g, '').slice(-9)) || 0;
  const dev = Number(m[1].slice(-2)) || 1;
  return dev * 1e6 + (Number(m[2]) % 1e6);
}

export function itemPayload(p, cfg, { userId = 'POS', userName = 'Pentarch POS' } = {}) {
  return {
    tin: cfg.tin, bhfId: cfg.bhf_id,
    itemCd: p.etims?.item_cd, itemClsCd: p.etims_cls || cfg.default_cls, itemTyCd: p.type === 'service' ? '3' : '2',
    itemNm: String(p.name).slice(0, 200), itemStdNm: null, orgnNatCd: 'KE', pkgUnitCd: 'NT', qtyUnitCd: qtyUnitCd(p.unit),
    taxTyCd: p.tax || 'B', btchNo: null, bcd: p.barcode ? String(p.barcode).slice(0, 20) : null,
    dftPrc: k(p.price), grpPrcL1: p.wholesale_price ? k(p.wholesale_price) : null, grpPrcL2: null, grpPrcL3: null, grpPrcL4: null, grpPrcL5: null,
    addInfo: null, sftyQty: p.reorder_level || null, isrcAplcbYn: 'N', useYn: p.active === false ? 'N' : 'Y',
    regrId: userId, regrNm: userName, modrId: userId, modrNm: userName
  };
}

/** One eTIMS item line from a sale/return line. Amounts are VAT-inclusive, as in KRA's own sample (taxblAmt = supply − discount). */
function lineItem(l, i, codes, cls) {
  const qty = r2(Number(l.qty) * (l.factor || 1));
  const supply = Math.round(Number(l.price) * Number(l.qty)) + (l.modifiers || []).reduce((s, m) => s + (m.price || 0), 0) * Number(l.qty);
  const disc = Math.max(0, supply - (l.total ?? supply));
  const taxable = supply - disc;
  const rate = TAX_TYPES[l.tax || 'B'] ?? 16;
  const tax = l.tax_amount != null ? l.tax_amount : rate ? Math.round((taxable * rate) / (100 + rate)) : 0;
  return {
    itemSeq: i + 1, itemCd: codes.get(l.product_id) || null, itemClsCd: cls(l.product_id), itemNm: String(l.name).slice(0, 200), bcd: null,
    pkgUnitCd: 'NT', pkg: qty, qtyUnitCd: qtyUnitCd(l.factor > 1 ? 'pc' : l.unit), qty,
    prc: r2(k(supply) / (qty || 1)), splyAmt: k(supply), dcRt: supply ? r2((disc / supply) * 100) : 0, dcAmt: k(disc),
    isrccCd: null, isrccNm: null, isrcRt: null, isrcAmt: null,
    taxTyCd: l.tax || 'B', taxblAmt: k(taxable), taxAmt: k(tax), totAmt: k(taxable),
    _taxable: taxable, _tax: tax
  };
}

/**
 * Sale (rcptTyCd 'S') or credit note (rcptTyCd 'R', from a return) → TrnsSalesSaveWrReq.
 * opts: { codes: Map product_id → itemCd, cls(product_id) → itemClsCd, user: {id, name}, customer, original (sale for a credit note), refundReason }
 */
export function salePayload(doc, cfg, opts) {
  const isReturn = opts.kind === 'return';
  const src = isReturn ? doc.lines.map((rl) => { const o = opts.original.lines[rl.line_index] || {}; return { ...o, qty: rl.qty, total: rl.amount, tax_amount: undefined }; }) : doc.lines;
  const items = src.filter((l) => Number(l.qty) > 0).map((l, i) => lineItem(l, i, opts.codes, opts.cls));
  const by = { A: [0, 0], B: [0, 0], C: [0, 0], D: [0, 0], E: [0, 0] };
  for (const it of items) { const b = by[it.taxTyCd] || by.B; b[0] += it._taxable; b[1] += it._tax; }
  const totTaxable = items.reduce((s, it) => s + it._taxable, 0), totTax = items.reduce((s, it) => s + it._tax, 0);
  const pays = isReturn ? (doc.refund || []) : (doc.payments || []);
  const methods = [...new Set(pays.filter((p) => p.amount > 0).map((p) => p.method))];
  const pmtTyCd = methods.length > 1 && methods.includes('credit') ? '03' : PAYMENT_TYPE[methods[0]] || '01';
  const cust = opts.customer;
  const user = opts.user || { id: 'POS', name: 'Pentarch POS' };
  const at = doc.created_at;
  const out = {
    tin: cfg.tin, bhfId: cfg.bhf_id,
    trdInvcNo: String(isReturn ? (doc.no || 'R-' + String(doc.id).slice(-8)) : doc.no).slice(0, 50),
    invcNo: isReturn ? opts.creditNo : invoiceNo(doc.no),
    orgInvcNo: isReturn ? (opts.original.etims?.invc_no || invoiceNo(opts.original.no)) : 0,
    custTin: cust?.kra_pin || null, custNm: cust?.name ? String(cust.name).slice(0, 60) : null,
    salesTyCd: 'N', rcptTyCd: isReturn ? 'R' : 'S', pmtTyCd, salesSttsCd: '02',
    cfmDt: ymdhms(at), salesDt: ymd(at), stockRlsDt: ymdhms(at), cnclReqDt: null, cnclDt: null,
    rfdDt: isReturn ? ymdhms(at) : null, rfdRsnCd: isReturn ? (opts.refundReason || '06') : null,
    totItemCnt: items.length,
    taxblAmtA: k(by.A[0]), taxblAmtB: k(by.B[0]), taxblAmtC: k(by.C[0]), taxblAmtD: k(by.D[0]), taxblAmtE: k(by.E[0]),
    taxRtA: 0, taxRtB: 16, taxRtC: 0, taxRtD: 0, taxRtE: 8,
    taxAmtA: k(by.A[1]), taxAmtB: k(by.B[1]), taxAmtC: k(by.C[1]), taxAmtD: k(by.D[1]), taxAmtE: k(by.E[1]),
    totTaxblAmt: k(totTaxable), totTaxAmt: k(totTax), totAmt: k(totTaxable),
    prchrAcptcYn: 'N', remark: null, regrId: user.id, regrNm: user.name, modrId: user.id, modrNm: user.name,
    receipt: { custTin: cust?.kra_pin || null, custMblNo: cust?.phone || null, rcptPbctDt: ymdhms(at), trdeNm: null, adrs: null, topMsg: null, btmMsg: null, prchrAcptcYn: 'N' },
    itemList: items.map(({ _taxable, _tax, ...it }) => it)
  };
  return out;
}

/**
 * Purchase (rcptTyCd 'P') or credit note after purchase (rcptTyCd 'R', goods returned to the supplier) →
 * TrnsPurchaseSaveReq (OSCU §3.3.7.2). Costs in the app are what the shop paid, VAT included, so taxable amounts are
 * VAT-inclusive like KRA's sample. A purchase confirmed from a supplier's eTIMS invoice carries its spplrTin /
 * spplrInvcNo and is registered automatically (regTyCd 'A'); one typed in from a paper invoice is manual ('M').
 * opts: { invcNo, orgInvcNo, codes, cls, taxOf(product_id), supplier, user, fromKra: {spplrTin, spplrBhfId, spplrNm, spplrInvcNo} }
 */
export function purchasePayload(doc, cfg, opts) {
  const isReturn = doc.kind === 'return';
  const user = opts.user || { id: 'POS', name: 'Pentarch POS' };
  const by = { A: [0, 0], B: [0, 0], C: [0, 0], D: [0, 0], E: [0, 0] };
  const items = doc.lines.filter((l) => Math.abs(Number(l.qty)) > 0).map((l, i) => {
    const qty = r2(Math.abs(Number(l.qty)));
    const supply = Math.round(Math.abs(Number(l.qty)) * (l.cost || 0));
    const tx = (opts.taxOf && opts.taxOf(l.product_id)) || 'B';
    const rate = TAX_TYPES[tx] ?? 16;
    const tax = rate ? Math.round((supply * rate) / (100 + rate)) : 0;
    (by[tx] || by.B)[0] += supply; (by[tx] || by.B)[1] += tax;
    return {
      itemSeq: i + 1, itemCd: opts.codes.get(l.product_id) || null, itemClsCd: opts.cls(l.product_id), itemNm: String(l.name).slice(0, 200), bcd: null,
      spplrItemClsCd: l.spplr_item_cls || null, spplrItemCd: l.spplr_item_cd || null, spplrItemNm: l.spplr_item_nm || null,
      pkgUnitCd: 'NT', pkg: qty, qtyUnitCd: qtyUnitCd(l.unit), qty, prc: k(l.cost || 0), splyAmt: k(supply), dcRt: 0, dcAmt: 0,
      taxblAmt: k(supply), taxTyCd: tx, taxAmt: k(tax), totAmt: k(supply), itemExprDt: l.expiry ? String(l.expiry).replace(/-/g, '') : null
    };
  });
  const tot = Object.values(by).reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
  const at = doc.created_at;
  const kra = opts.fromKra || null;
  const pmt = doc.paid >= Math.abs(doc.total) ? PAYMENT_TYPE[doc.pay_method] || '01' : doc.paid > 0 ? '03' : '02';
  return {
    tin: cfg.tin, bhfId: cfg.bhf_id, invcNo: opts.invcNo, orgInvcNo: isReturn ? opts.orgInvcNo || 0 : 0,
    spplrTin: kra?.spplrTin || opts.supplier?.kra_pin || null, spplrBhfId: kra?.spplrBhfId || null, spplrNm: kra?.spplrNm || opts.supplier?.name || null,
    spplrInvcNo: kra?.spplrInvcNo || (doc.supplier_invoice_no ? Number(String(doc.supplier_invoice_no).replace(/\D/g, '').slice(-9)) || null : null),
    regTyCd: kra ? 'A' : 'M', pchsTyCd: 'N', rcptTyCd: isReturn ? 'R' : 'P', pmtTyCd: pmt, pchsSttsCd: '02',
    cfmDt: ymdhms(at), pchsDt: ymd(at), wrhsDt: ymdhms(at), cnclReqDt: null, cnclDt: null, rfdDt: isReturn ? ymdhms(at) : null,
    totItemCnt: items.length,
    taxblAmtA: k(by.A[0]), taxblAmtB: k(by.B[0]), taxblAmtC: k(by.C[0]), taxblAmtD: k(by.D[0]), taxblAmtE: k(by.E[0]),
    taxRtA: 0, taxRtB: 16, taxRtC: 0, taxRtD: 0, taxRtE: 8,
    taxAmtA: k(by.A[1]), taxAmtB: k(by.B[1]), taxAmtC: k(by.C[1]), taxAmtD: k(by.D[1]), taxAmtE: k(by.E[1]),
    totTaxblAmt: k(tot[0]), totTaxAmt: k(tot[1]), totAmt: k(tot[0]),
    remark: doc.note ? String(doc.note).slice(0, 400) : null, regrId: user.id, regrNm: user.name, modrId: user.id, modrNm: user.name,
    itemList: items
  };
}
/** Approve (status 3) or reject (4) one item of a customs import declaration — ImportItemUpdateReq (OSCU §3.3.5.2). */
export const importUpdatePayload = (it, cfg, { itemCd, itemClsCd, status, remark = null, user = { id: 'POS', name: 'Pentarch POS' } }) => ({
  tin: cfg.tin, bhfId: cfg.bhf_id, taskCd: it.taskCd, dclDe: String(it.dclDe || '').trim(), itemSeq: it.itemSeq, hsCd: it.hsCd,
  itemClsCd, itemCd, imptItemSttsCd: status, remark, modrId: user.id, modrNm: user.name
});
/** Landed cost per unit of an import line in cents: foreign invoice amount × exchange rate ÷ quantity. */
export const importUnitCost = (it) => Math.round(((Number(it.invcFcurAmt) || 0) * (Number(it.invcFcurExcrt) || 1) * 100) / (Number(it.qty) || 1));
/** Key that identifies one supplier invoice or import line across fetches. */
export const kraPurchaseKey = (p) => `${p.spplrTin}|${p.spplrBhfId || '00'}|${p.spplrInvcNo}`;
export const kraImportKey = (it) => `${it.taskCd}|${it.dclDe}|${it.itemSeq}`;

/** Stock in/out (insertStockIO). type: spec 4.15 code, e.g. '02' purchase, '06' adjustment in, '11' sale, '16' adjustment out. */
export function stockIOPayload({ sarNo, orgSarNo = 0, type, at, lines, customer }, cfg, user = { id: 'POS', name: 'Pentarch POS' }) {
  const items = lines.map((l, i) => {
    const supply = Math.round((l.cost || 0) * Math.abs(l.qty));
    const rate = TAX_TYPES[l.tax || 'B'] ?? 16;
    const tax = rate ? Math.round((supply * rate) / (100 + rate)) : 0;
    return { itemSeq: i + 1, itemCd: l.item_cd, itemClsCd: l.item_cls, itemNm: String(l.name).slice(0, 200), bcd: null, pkgUnitCd: 'NT', pkg: r2(Math.abs(l.qty)), qtyUnitCd: qtyUnitCd(l.unit), qty: r2(Math.abs(l.qty)), itemExprDt: l.expiry ? String(l.expiry).replace(/-/g, '') : null, prc: k(l.cost || 0), splyAmt: k(supply), totDcAmt: 0, taxblAmt: k(supply), taxTyCd: l.tax || 'B', taxAmt: k(tax), totAmt: k(supply) };
  });
  return {
    tin: cfg.tin, bhfId: cfg.bhf_id, sarNo, orgSarNo, regTyCd: 'A', custTin: customer?.kra_pin || null, custNm: customer?.name || null, custBhfId: null,
    sarTyCd: type, ocrnDt: ymd(at), totItemCnt: items.length,
    totTaxblAmt: r2(items.reduce((s, x) => s + x.taxblAmt, 0)), totTaxAmt: r2(items.reduce((s, x) => s + x.taxAmt, 0)), totAmt: r2(items.reduce((s, x) => s + x.totAmt, 0)),
    remark: null, regrId: user.id, regrNm: user.name, modrId: user.id, modrNm: user.name, itemList: items
  };
}
export const stockMasterPayload = (itemCd, remaining, cfg, user = { id: 'POS', name: 'Pentarch POS' }) => ({ tin: cfg.tin, bhfId: cfg.bhf_id, itemCd, rsdQty: r2(remaining), regrId: user.id, regrNm: user.name, modrId: user.id, modrNm: user.name });

/* ---------- receipt (TIS spec 6.23) ---------- */
/** "ABCDEFGH" → "ABCD-EFGH" (internal data and receipt signature, spec 6.23.6–6.23.7). */
export const dash4 = (s) => String(s || '').replace(/[^A-Za-z0-9]/g, '').replace(/(.{4})(?=.)/g, '$1-');
/** SCU date/time printed as "Date: dd/mm/yyyy Time: hh:mm:ss" from yyyyMMddhhmmss (spec 6.23.2). */
export function scuDateTime(s) {
  const v = String(s || '');
  if (v.length < 14) return { date: '', time: '' };
  return { date: `${v.slice(6, 8)}/${v.slice(4, 6)}/${v.slice(0, 4)}`, time: `${v.slice(8, 10)}:${v.slice(10, 12)}:${v.slice(12, 14)}` };
}
/** QR content (spec 6.23.8): invoice_date(ddmmyyyy)#time(hhmmss)#cu number#cu_receipt_number#internal_data#receipt_signature */
export function receiptQrData(e) {
  const v = String(e.sdc_date_time || '');
  return `${v.slice(6, 8)}${v.slice(4, 6)}${v.slice(0, 4)}#${v.slice(8, 14)}#${e.sdc_id}#${e.rcpt_no}#${e.intrl_data}#${e.rcpt_sign}`;
}
/** CU invoice number: CU ID and the sequential receipt number separated by "/" (spec 6.23.4). */
/** Receipt label (TIS spec §4.3): N normal, C copy, T training × S sale, C credit note. Training wins over copy. */
export const receiptLabel = ({ training = false, copy = false, credit = false } = {}) => (training ? 'T' : copy ? 'C' : 'N') + (credit ? 'C' : 'S');
export const cuInvoiceNo = (e) => (e?.sdc_id && e?.rcpt_no != null ? `${e.sdc_id}/${e.rcpt_no}` : '');

/** Map a saveTrnsSales response onto the sale's etims record. */
export function signedFrom(res, cfg, invcNo) {
  const d = res?.data || {};
  const get = (key) => d[key] ?? d[key + ' '] ?? null; // KRA's own sample has trailing spaces in some keys ("curRcptNo ")
  const e = { status: 'signed', env: cfg.env || 'sandbox', mode: cfg.mode, invc_no: invcNo, sdc_id: cfg.sdc_id, mrc_no: cfg.mrc_no || null, rcpt_no: Number(get('curRcptNo')), tot_rcpt_no: Number(get('totRcptNo')), intrl_data: get('intrlData'), rcpt_sign: get('rcptSign'), sdc_date_time: get('sdcDateTime'), result_dt: res?.resultDt || null };
  e.cu_invoice_no = cuInvoiceNo(e);
  e.qr = receiptQrData(e);
  return e;
}

/** Retry schedule: 30 s, 1, 2, 4, 8, 16 min, then every 30 min. */
export const nextRetry = (tries, now = Date.now()) => now + Math.min(30 * 60e3, 30e3 * Math.pow(2, Math.max(0, tries - 1)));
