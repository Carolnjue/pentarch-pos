// KRA eTIMS integration layer: device initialisation, item registration, sales + credit notes, stock in/out and
// stock master, with an offline retry queue. Payloads come from lib/etims.js (pure, unit-tested).
//
// Transports
//   OSCU (online SCU): the till → Pentarch Cloud (/etims/*) → KRA eTIMS API. The communication key (cmcKey) that KRA
//         issues at initialisation stays on the server, never on the device.
//   VSCU (virtual SCU JAR on the shop's network, default port 8088): the till → Pentarch Local Bridge (/vscu) → VSCU.
// Environment: SANDBOX only (KRA test server) until Pentarch POS passes KRA's TIS certification — see docs/etims.md.
//
// Queue: every completed sale/return gets `etims: {status:'queued'}` (sales.js). The worker sends queued documents in
// order, records KRA's signature on the document (`etims.status = 'signed'`, CU invoice number, receipt signature,
// internal data, QR) and retries failures with back-off. Permanent errors (bad data) stop and show in Settings.
import { db, getMeta, setMeta } from '../db/index.js';
import { patch, save, audit } from '../db/repo.js';
import { on, emit } from '../lib/bus.js';
import * as S from '../state.js';
import { Cloud, ApiError } from '../sync/api.js';
import { OPS, RESULT, PERMANENT, itemCode, itemPayload, salePayload, stockIOPayload, stockMasterPayload, signedFrom, nextRetry, invoiceNo } from '../lib/etims.js';

export const cfg = () => S.settings.value.etims || {};
export const etimsActive = () => !S.isDemo?.value && ['oscu', 'vscu'].includes(cfg().mode) && !!cfg().initialised_at;

/* ---------- transport ---------- */
async function vscuCall(path, body) {
  const c = cfg();
  const bridge = (c.bridge_url || 'http://127.0.0.1:9101').replace(/\/+$/, '');
  const res = await fetch(`${bridge}/vscu?target=${encodeURIComponent(c.vscu_url || 'http://127.0.0.1:8088')}&path=${encodeURIComponent(path)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(20000)
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(json?.message || `VSCU bridge HTTP ${res.status}`);
  return json;
}
/** Send one eTIMS operation. Returns KRA's JSON {resultCd, resultMsg, resultDt, data}. Throws on transport errors. */
export async function send(op, body) {
  const c = cfg();
  if (c.mode === 'vscu') return vscuCall(OPS[op].vscu, body);
  return Cloud.etims(OPS[op].oscu, body);
}

/** Device initialisation (spec 3.3.1.1). OSCU: the cloud stores the cmcKey; we keep the public device details. */
export async function initialise({ mode, tin, bhf_id, dvc_srl_no, vscu_url, bridge_url }) {
  let r;
  if (mode === 'vscu') {
    await saveCfg({ mode, vscu_url, bridge_url });
    r = await vscuCall(OPS.init.vscu, { tin, bhfId: bhf_id, dvcSrlNo: dvc_srl_no });
  } else {
    r = await Cloud.etimsInit({ tin, bhf_id, dvc_srl_no });
  }
  const ok = r.resultCd === RESULT.OK || r.resultCd === RESULT.DEVICE_INSTALLED;
  if (!ok) throw new Error(`${r.resultCd} ${r.resultMsg || ''}`.trim());
  const info = r.data?.info || {};
  const next = {
    mode, env: r.env || 'sandbox', tin, bhf_id, dvc_srl_no, vscu_url: vscu_url || '', bridge_url: bridge_url || '',
    sdc_id: info.sdcId || info.sdicId || r.device?.sdc_id || '', mrc_no: info.mrcNo || r.device?.mrc_no || '', dvc_id: info.dvcId || '',
    taxpayer_name: info.taxprNm || r.taxpayer?.name || '', branch_name: info.bhfNm || r.branch?.name || '',
    initialised_at: Date.now(), default_cls: cfg().default_cls || ''
  };
  await saveCfg(next);
  await audit('etims.init', 'business', S.business.value?.id, { mode, tin, bhf_id, env: next.env, sdc_id: next.sdc_id });
  return next;
}
async function saveCfg(p) {
  const { saveBusiness } = await import('../auth/session.js');
  await saveBusiness({ settings: { etims: { ...cfg(), ...p } } }, 'settings.etims');
}

/* ---------- items ---------- */
async function nextItemSeq() {
  // 7 digits = device number (1 digit) + 6-digit counter → codes never collide between tills of one branch
  const n = ((await getMeta('etims_item_seq')) || 0) + 1;
  await setMeta('etims_item_seq', n);
  return (Number(S.device.value?.no || 1) % 10) * 1e6 + n;
}
/** Make sure every product on the document is registered with eTIMS (saveItem), and return its itemCd map. */
async function ensureItems(productIds) {
  const c = cfg();
  const codes = new Map();
  for (const id of [...new Set(productIds)]) {
    let p = await db().products.get(id);
    if (!p) continue;
    if (!(p.etims_cls || c.default_cls)) throw Object.assign(new Error(`Choose a KRA item classification for ${p.name} (Settings → KRA eTIMS)`), { code: 'cls' });
    if (!p.etims?.item_cd) {
      p = await save('products', { ...p, etims: { ...(p.etims || {}), item_cd: itemCode(p, await nextItemSeq()) } }, { silent: true });
    }
    if (!p.etims.synced_at || p.etims.price !== p.price || p.etims.name !== p.name) {
      const r = await send('saveItem', itemPayload(p, c, user()));
      if (r.resultCd !== RESULT.OK && r.resultCd !== RESULT.OVERLAPPED) throw Object.assign(new Error(`saveItem ${p.name}: ${r.resultCd} ${r.resultMsg || ''}`), { code: r.resultCd });
      p = await save('products', { ...p, etims: { ...p.etims, synced_at: Date.now(), price: p.price, name: p.name } }, { silent: true });
    }
    codes.set(id, p.etims.item_cd);
  }
  return codes;
}
const user = () => ({ id: String(S.user.value?.id || 'POS').slice(-20), name: String(S.user.value?.name || 'Pentarch POS').slice(0, 60) });
const clsOf = async (ids) => { const m = new Map(); for (const p of await db().products.bulkGet([...new Set(ids)])) if (p) m.set(p.id, p.etims_cls || cfg().default_cls); return (id) => m.get(id) || cfg().default_cls; };

/* ---------- documents ---------- */
/**
 * Invoice numbers: device × 1,000,000 + receipt sequence, plus a per-device offset. The number is fixed on the first
 * attempt and reused on retries, so a retry after a lost response can never sign the same sale twice under two numbers.
 * "994 overlapped data" on a FIRST attempt means the number was used before (e.g. a re-installed till restarted its
 * receipt sequence): the offset moves on and the sale is sent again. On a retry it may mean KRA already has this sale,
 * so it stops for a person to check instead of guessing.
 */
async function invcNoFor(sale) {
  if (sale.etims?.invc_no) return sale.etims.invc_no;
  const off = (await getMeta('etims_invc_offset')) || 0;
  return invoiceNo(sale.no) + off;
}
async function submitSale(sale) {
  const c = cfg();
  const codes = await ensureItems(sale.lines.map((l) => l.product_id));
  const customer = sale.customer_id ? await db().customers.get(sale.customer_id) : null;
  const first = !sale.etims?.invc_no;
  const body = salePayload(sale, c, { codes, cls: await clsOf(sale.lines.map((l) => l.product_id)), customer, user: user() });
  body.invcNo = await invcNoFor(sale);
  sale = await patch('sales', sale.id, { etims: { ...(sale.etims || {}), invc_no: body.invcNo } }, { force: true, silent: true });
  const r = await send('sale', body);
  if (r.resultCd === RESULT.OVERLAPPED && first) {
    await setMeta('etims_invc_offset', ((await getMeta('etims_invc_offset')) || 0) + 100000);
    await patch('sales', sale.id, { etims: { ...sale.etims, invc_no: null } }, { force: true, silent: true });
    throw Object.assign(new Error('Invoice number already used at KRA; renumbering'), { code: 'renumber' });
  }
  if (r.resultCd === RESULT.OVERLAPPED) throw Object.assign(new Error('KRA already has an invoice with this number. Check in the eTIMS portal before retrying.'), { code: '994' });
  if (r.resultCd !== RESULT.OK) throw Object.assign(new Error(`${r.resultCd} ${r.resultMsg || ''}`.trim()), { code: r.resultCd });
  const e = { ...signedFrom(r, c, body.invcNo), signed_at: Date.now(), stock: 'queued', tries: sale.etims?.tries || 0 };
  const out = await patch('sales', sale.id, { etims: e }, { force: true, silent: true });
  emit('etims', { id: sale.id, status: 'signed' });
  return out;
}
/** A void after signing is reported to KRA as a full credit note against the signed invoice (TIS spec 6.16). */
async function submitVoid(sale) {
  const ret = { id: sale.id + '-void', no: sale.no + '-CN', created_at: sale.voided_at || Date.now(), sale_id: sale.id, lines: sale.lines.map((l, i) => ({ line_index: i, qty: l.qty, amount: l.total })), refund: sale.payments, etims: sale.etims.void_cn_no ? { credit_no: sale.etims.void_cn_no } : null };
  const n = await submitReturn(ret, { original: sale, store: false });
  const cur = await db().sales.get(sale.id);
  await patch('sales', sale.id, { etims: { ...cur.etims, void_cn: n } }, { force: true, silent: true });
}
async function submitReturn(ret, { original: given, store = true } = {}) {
  const c = cfg();
  const original = given || await db().sales.get(ret.sale_id);
  if (!original) throw Object.assign(new Error('Original sale not found'), { code: '910' });
  if (original.etims?.status !== 'signed') throw new Error('Waiting for the original sale to be signed');
  const ids = ret.lines.map((l) => original.lines[l.line_index]?.product_id).filter(Boolean);
  const codes = await ensureItems(ids);
  let n = ret.etims?.credit_no;
  const first = !n;
  if (!n) {
    const s = ((await getMeta('etims_cn_seq')) || 0) + 1; await setMeta('etims_cn_seq', s);
    n = (Number(S.device.value?.no || 1) % 100) * 1e6 + 500000 + ((await getMeta('etims_invc_offset')) || 0) + s;
    if (store) await patch('returns', ret.id, { etims: { ...(ret.etims || {}), credit_no: n } }, { force: true, silent: true });
    else await patch('sales', original.id, { etims: { ...original.etims, void_cn_no: n } }, { force: true, silent: true });
  }
  const customer = original.customer_id ? await db().customers.get(original.customer_id) : null;
  const body = salePayload(ret, c, { kind: 'return', original, creditNo: n, codes, cls: await clsOf(ids), customer, user: user() });
  const r = await send('sale', body);
  if (r.resultCd === RESULT.OVERLAPPED && first) {
    // number used before on this PIN/branch (re-installed till): move the offset and send again with a new number
    await setMeta('etims_invc_offset', ((await getMeta('etims_invc_offset')) || 0) + 100000);
    if (store) await patch('returns', ret.id, { etims: { ...(ret.etims || {}), credit_no: null } }, { force: true, silent: true });
    else { const cur = await db().sales.get(original.id); await patch('sales', original.id, { etims: { ...cur.etims, void_cn_no: null } }, { force: true, silent: true }); }
    return submitReturn(store ? await db().returns.get(ret.id) : { ...ret, etims: null }, { original: store ? undefined : await db().sales.get(original.id), store });
  }
  if (r.resultCd === RESULT.OVERLAPPED) throw Object.assign(new Error('KRA already has a credit note with this number. Check in the eTIMS portal before retrying.'), { code: '994' });
  if (r.resultCd !== RESULT.OK) throw Object.assign(new Error(`${r.resultCd} ${r.resultMsg || ''}`.trim()), { code: r.resultCd });
  const signed = { ...signedFrom(r, c, n), credit_no: n, signed_at: Date.now() };
  if (store) await patch('returns', ret.id, { etims: signed }, { force: true, silent: true });
  emit('etims', { id: ret.id, status: 'signed' });
  return signed;
}
/** Stock out for a signed sale (sarTyCd 11) and the remaining quantity per item (saveStockMaster). */
async function submitSaleStock(sale) {
  const c = cfg();
  const prods = new Map((await db().products.bulkGet([...new Set(sale.lines.map((l) => l.product_id))])).filter(Boolean).map((p) => [p.id, p]));
  const lines = sale.lines.filter((l) => prods.get(l.product_id)?.track_stock && prods.get(l.product_id)?.etims?.item_cd).map((l) => {
    const p = prods.get(l.product_id);
    return { item_cd: p.etims.item_cd, item_cls: p.etims_cls || c.default_cls, name: p.name, unit: p.unit, qty: l.qty * (l.factor || 1), cost: l.cost || p.cost || 0, tax: l.tax };
  });
  if (lines.length) {
    const r = await send('stockIO', stockIOPayload({ sarNo: sale.etims.invc_no, type: '11', at: sale.created_at, lines }, c, user()));
    if (r.resultCd !== RESULT.OK && r.resultCd !== RESULT.OVERLAPPED) throw Object.assign(new Error(`insertStockIO ${r.resultCd} ${r.resultMsg || ''}`), { code: r.resultCd });
    const { stockOf } = await import('../db/catalog.js');
    for (const l of lines) await send('stockMaster', stockMasterPayload(l.item_cd, Math.max(0, stockOf(sale.lines.find((x) => prods.get(x.product_id)?.etims?.item_cd === l.item_cd)?.product_id)), c, user()));
  }
  await patch('sales', sale.id, { etims: { ...sale.etims, stock: 'sent' } }, { force: true, silent: true });
}

/* ---------- queue worker ---------- */
let running = null;
const WINDOW = 45 * 86400e3; // documents older than 45 days that never signed need the owner's attention, not silent retries
export async function pending() {
  const since = Date.now() - WINDOW;
  const sales = await db().sales.where('created_at').above(since).filter((s) => !s.deleted && s.etims && s.etims.status !== 'signed' && s.status !== 'void').toArray();
  const rets = await db().returns.where('created_at').above(since).filter((r) => !r.deleted && r.etims && r.etims.status !== 'signed').toArray();
  const stock = await db().sales.where('created_at').above(since).filter((s) => s.etims?.status === 'signed' && s.etims.stock === 'queued' && s.status !== 'void').toArray();
  const voids = await db().sales.where('created_at').above(since).filter((s) => s.status === 'void' && s.etims?.status === 'signed' && !s.etims.void_cn).toArray();
  return { sales, returns: rets, stock, voids };
}
async function fail(entity, doc, err) {
  const tries = (doc.etims?.tries || 0) + 1;
  const code = err?.code || (err instanceof ApiError ? String(err.status) : 'net');
  const permanent = PERMANENT.has(String(code)) || code === '994';
  const cur = (await db().table(entity).get(doc.id)) || doc;
  await patch(entity, doc.id, { etims: { ...(cur.etims || {}), status: permanent ? 'error' : 'retry', tries, next_at: permanent ? null : code === 'renumber' ? 0 : nextRetry(tries), last_error: String(err?.message || err).slice(0, 200), last_code: code } }, { force: true, silent: true });
}
/** Process the queue once. force: ignore back-off (Retry button / strict printing). Returns {signed, failed, waiting}. */
export function processQueue({ force = false, onlyId = null } = {}) {
  if (running) return running;
  running = (async () => {
    const out = { signed: 0, failed: 0, waiting: 0 };
    if (!etimsActive()) return out;
    const now = Date.now();
    const due = (d) => force || !d.etims?.next_at || d.etims.next_at <= now;
    const q = await pending();
    const sales = q.sales.filter((s) => (!onlyId || s.id === onlyId) && s.etims.status !== 'error' && due(s)).sort((a, b) => a.created_at - b.created_at);
    for (const s of sales) {
      try { await submitSale(s); out.signed++; } catch (err) {
        let e = err;
        await fail('sales', s, e);
        let healed = false;
        for (let k = 0; e.code === 'renumber' && !healed && k < 9; k++) { try { await submitSale(await db().sales.get(s.id)); healed = true; } catch (e2) { e = e2; await fail('sales', s, e2); } }
        if (healed) { out.signed++; continue; }
        out.failed++; if (!e.code) break; /* offline: stop, keep order */
      }
    }
    if (!onlyId) {
      for (const r of q.returns.filter((x) => x.etims.status !== 'error' && due(x))) { try { await submitReturn(r); out.signed++; } catch (e) { await fail('returns', r, e); out.failed++; } }
      for (const s of q.voids) { try { await submitVoid(s); out.signed++; } catch (e) { console.warn('etims void', e); out.failed++; break; } }
      for (const s of (await pending()).stock) { try { await submitSaleStock(s); } catch (e) { console.warn('etims stock', e); break; } }
    }
    const left = await pending();
    out.waiting = left.sales.length + left.returns.length + left.voids.length;
    await setMeta('etims_last_run', { at: Date.now(), ...out });
    emit('etims', { status: 'run', ...out });
    return out;
  })().finally(() => { running = null; });
  return running;
}
/** Sign one sale now (strict printing): waits up to `timeout` ms, returns the updated sale (signed or still queued). */
export async function signNow(saleId, { timeout = 10000 } = {}) {
  await Promise.race([processQueue({ force: true, onlyId: saleId }), new Promise((r) => setTimeout(r, timeout))]);
  return db().sales.get(saleId);
}
/** Mark an errored document for another try after the owner fixed the data. */
export async function retryDoc(entity, id) {
  const d = await db().table(entity).get(id);
  if (d?.etims) await patch(entity, id, { etims: { ...d.etims, status: 'retry', next_at: 0 } }, { force: true, silent: true });
  return processQueue({ force: true });
}

let started = false;
export function startEtims() {
  if (started) return; started = true;
  const kick = () => etimsActive() && processQueue().catch((e) => console.warn('etims', e));
  on('sale', () => setTimeout(kick, 400));
  on('change', (e) => e === 'returns' && setTimeout(kick, 600)); // returns and voids also go to KRA (credit notes)
  window.addEventListener('online', kick);
  setInterval(kick, 60000);
  setTimeout(kick, 3000);
}
export { invoiceNo };
