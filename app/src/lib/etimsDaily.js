// KRA eTIMS daily X and Z reports and the PLU report — TIS for OSCU/VSCU Technical Specification v2.0, §15–18.
// Pure: the caller passes the documents of the period; nothing here reads the database. Money is integer cents.
//
// X = everything since the end of the last Z of this till, printed any time, changes nothing.
// Z = the same summary, numbered and stored as a business and accounting record (§16); the next X/Z starts after it.
// If no Z was run for a while, the next one covers the whole gap (§17).
//
// Labels (§4.3): signed on KRA's production server → NS / NC; on the sandbox → TS / TC (training); reprints → CS / CC.
import { TAX_TYPES } from './etims.js';

const z5 = () => ({ A: [0, 0], B: [0, 0], C: [0, 0], D: [0, 0], E: [0, 0] });
const lineTax = (code, gross, given) => (given != null ? given : (TAX_TYPES[code] ? Math.round((gross * TAX_TYPES[code]) / (100 + TAX_TYPES[code])) : 0));

/**
 * @param {object} p
 *  kind 'X'|'Z', no (Z number), from, to, at — period and print time (ms)
 *  business {name, kra_pin}, tis 'Pentarch POS 1.4.0 · Till 1', cu (CU ID), env 'sandbox'|'production'
 *  sales[] (this till, created in the period, any status), returns[] (credit notes of this till in the period),
 *  originals Map(sale_id → sale) for returns, reprints[] (audit rows {details:{total, copies, credit}}),
 *  shifts[] opened in the period (opening_float), incomplete (count of held sales and open tabs), categories Map(id → name),
 *  products Map(id → product) for groups
 */
export function buildDaily(p) {
  const training = p.env !== 'production';
  const sig = (d) => d.etims?.status === 'signed';
  const sales = p.sales.filter((s) => s.status !== 'void' || sig(s));
  const signed = sales.filter(sig), unsignedSales = p.sales.filter((s) => s.status !== 'void' && !sig(s));
  const rets = p.returns.filter((r) => !r.deleted);
  const signedRets = rets.filter(sig);
  // voids after signing are reported to KRA as full credit notes
  const voidCns = p.sales.filter((s) => s.status === 'void' && s.etims?.void_cn);
  const tax = z5(), taxNc = z5();
  const pay = new Map();
  const addPay = (m, k, v) => { const x = pay.get(m) || { method: m, ns: 0, nc: 0 }; x[k] += v; pay.set(m, x); };
  const groups = new Map();
  let items = 0, discounts = 0;
  for (const s of signed) {
    for (const l of s.lines) {
      const code = TAX_TYPES[l.tax] != null ? l.tax : 'B';
      tax[code][0] += l.total; tax[code][1] += lineTax(code, l.total, l.tax_amount);
      items += Number(l.qty) || 0;
      const cat = p.products?.get(l.product_id)?.category_id;
      const g = p.categories?.get(cat) || 'Other';
      groups.set(g, (groups.get(g) || 0) + l.total);
    }
    discounts += s.discount || 0;
    for (const x of s.payments || []) if (x.amount > 0) addPay(x.method, 'ns', x.amount);
    if (s.balance > 0) addPay('credit', 'ns', s.balance);
  }
  const ncDocs = [];
  for (const r of signedRets) {
    const o = p.originals?.get(r.sale_id);
    for (const l of r.lines) { const ol = o?.lines?.[l.line_index] || {}; const code = TAX_TYPES[ol.tax] != null ? ol.tax : 'B'; taxNc[code][0] += l.amount; taxNc[code][1] += lineTax(code, l.amount); }
    for (const f of r.refund || []) addPay(f.method, 'nc', f.amount);
    ncDocs.push(r.total);
  }
  for (const s of voidCns) {
    for (const l of s.lines) { const code = TAX_TYPES[l.tax] != null ? l.tax : 'B'; taxNc[code][0] += l.total; taxNc[code][1] += lineTax(code, l.total, l.tax_amount); }
    for (const x of s.payments || []) if (x.amount > 0) addPay(x.method, 'nc', x.amount);
    ncDocs.push(s.total);
  }
  const nsTotal = signed.reduce((a, s) => a + s.total, 0);
  const ncTotal = ncDocs.reduce((a, v) => a + v, 0);
  const copies = p.reprints.reduce((a, r) => ({ count: a.count + (r.details?.copies || 1), total: a.total + (r.details?.total || 0) * (r.details?.copies || 1) }), { count: 0, total: 0 });
  const voided = p.sales.filter((s) => s.status === 'void');
  return {
    kind: p.kind, no: p.no || null, from: p.from, to: p.to, at: p.at,
    trade_name: p.business?.name || '', pin: p.business?.kra_pin || '', tis: p.tis, cu: p.cu || '', env: p.env || 'sandbox', training,
    label: { sale: training ? 'TS' : 'NS', credit: training ? 'TC' : 'NC' },
    ns: { count: training ? 0 : signed.length, total: training ? 0 : nsTotal },
    nc: { count: training ? 0 : ncDocs.length, total: training ? 0 : ncTotal },
    ts: { count: training ? signed.length : 0, total: training ? nsTotal : 0 },
    tc: { count: training ? ncDocs.length : 0, total: training ? ncTotal : 0 },
    groups: [...groups].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total),
    tax: Object.keys(tax).map((code) => ({ code, rate: TAX_TYPES[code], sale_taxable: tax[code][0], sale_tax: tax[code][1], credit_taxable: taxNc[code][0], credit_tax: taxNc[code][1] })),
    opening_deposit: p.shifts.reduce((a, s) => a + (s.opening_float || 0), 0),
    items_sold: Math.round(items * 1000) / 1000,
    copies,
    proforma: { count: 0, total: 0 }, // the till issues no PS receipts (quotes print as quotations, not receipts)
    payments: [...pay.values()].sort((a, b) => b.ns - a.ns),
    discounts,
    reductions: [{ id: 'void', label: 'Voided sales', count: voided.length, amount: voided.reduce((a, s) => a + s.total, 0) }],
    incomplete: p.incomplete || 0,
    unsigned: { count: unsignedSales.length + rets.length - signedRets.length, total: unsignedSales.reduce((a, s) => a + s.total, 0) }
  };
}

/** PLU report (§18): item code, name, unit price, tax rate, quantity sold in the interval, remaining stock. */
export function buildPlu({ sales, returns, originals, products, stock }) {
  const m = new Map();
  const row = (pid) => { if (!m.has(pid)) { const pr = products.get(pid) || {}; m.set(pid, { id: pid, item_cd: pr.etims?.item_cd || '', name: pr.name || '?', price: pr.price || 0, tax: pr.tax || 'B', rate: TAX_TYPES[pr.tax || 'B'] ?? 16, qty: 0, amount: 0, remaining: stock(pid) }); } return m.get(pid); };
  for (const s of sales) if (s.status !== 'void') for (const l of s.lines) { const r = row(l.product_id); r.qty += (Number(l.qty) || 0) * (l.factor || 1); r.amount += l.total; }
  for (const rt of returns) { const o = originals.get(rt.sale_id); for (const l of rt.lines) { const ol = o?.lines?.[l.line_index]; if (!ol) continue; const r = row(ol.product_id); r.qty -= (Number(l.qty) || 0) * (ol.factor || 1); r.amount -= l.amount; } }
  return [...m.values()].map((r) => ({ ...r, qty: Math.round(r.qty * 1000) / 1000 })).sort((a, b) => b.amount - a.amount);
}

/** Books against KRA for a period: what the till recorded, what KRA signed, and every document that differs. */
export function reconcile({ sales, returns, purchases = [] }) {
  const docs = [];
  for (const s of sales) {
    if (s.status === 'void' && s.etims?.status !== 'signed') continue; // voided before KRA saw it: nothing to match
    const st = s.etims?.status || 'off';
    docs.push({ id: s.id, kind: 'sale', no: s.no, at: s.created_at, books: s.total, kra: st === 'signed' ? s.total : 0, cu: s.etims?.cu_invoice_no || '', status: st, note: s.etims?.last_error || (s.status === 'void' ? 'Voided' : '') });
    // a sale voided after signing is cancelled at KRA by a full credit note
    if (s.status === 'void') docs.push({ id: s.id, kind: 'credit', no: s.no + '-CN', at: s.voided_at || s.created_at, books: -s.total, kra: s.etims?.void_cn ? -s.total : 0, cu: s.etims?.void_cn?.cu_invoice_no || '', status: s.etims?.void_cn ? 'signed' : 'queued', note: 'Void' });
  }
  for (const r of returns) {
    const st = r.etims?.status || 'off';
    docs.push({ id: r.id, kind: 'credit', no: (r.sale_no || '') + '-R', at: r.created_at, books: -r.total, kra: st === 'signed' ? -r.total : 0, cu: r.etims?.cu_invoice_no || '', status: st, note: r.etims?.last_error || '' });
  }
  for (const g of purchases) {
    const st = g.etims?.status || 'off';
    docs.push({ id: g.id, kind: g.kind === 'return' ? 'purchase_return' : 'purchase', no: g.no, at: g.created_at, books: g.total, kra: st === 'signed' ? g.total : 0, cu: g.etims?.invc_no ? String(g.etims.invc_no) : '', status: st, note: g.etims?.last_error || '' });
  }
  docs.sort((a, b) => a.at - b.at);
  const salesDocs = docs.filter((d) => d.kind === 'sale' || d.kind === 'credit');
  const books = salesDocs.reduce((a, d) => a + d.books, 0);
  const kra = salesDocs.reduce((a, d) => a + d.kra, 0);
  const gaps = docs.filter((d) => d.status !== 'signed');
  return { docs, books, kra, diff: books - kra, gaps, purchases: docs.filter((d) => d.kind.startsWith('purchase')) };
}
