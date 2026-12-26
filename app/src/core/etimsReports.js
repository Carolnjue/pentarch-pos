// KRA eTIMS X / Z / PLU reports and the books-against-KRA reconciliation, built from this till's documents.
// The pure builders are in lib/etimsDaily.js; this file reads the database and stores Z reports (etims_reports, a
// synced ledger, so the owner sees every till's Z history from any device).
import { db } from '../db/index.js';
import { save } from '../db/repo.js';
import { buildDaily, buildPlu, reconcile } from '../lib/etimsDaily.js';
import { cfg } from './etims.js';
import * as S from '../state.js';

/* global __APP_VERSION__ */
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
const range = async (table, idx, from, to) => (await db()[table].where(idx).between(from, to, true, false).toArray()).filter((r) => !r.deleted);
const deviceId = () => S.device.value?.id || null;
// the PIN on the report is the business's, or the one eTIMS was initialised with
const biz = () => ({ ...(S.business.value || {}), kra_pin: S.business.value?.kra_pin || cfg().tin || '' });
export const tisName = () => `Pentarch POS ${APP_VERSION} · ${S.device.value?.name || 'Till'}`;

/** Z reports of this till (newest first), or of every till with all=true. */
export async function zReports({ all = false } = {}) {
  const rows = (await db().etims_reports.toArray()).filter((r) => !r.deleted && r.kind === 'Z' && (all || r.device_id === deviceId()));
  return rows.sort((a, b) => b.at - a.at);
}
/** Where the next X/Z starts: the end of this till's last Z, else when eTIMS was set up (§17). */
export async function periodStart() {
  const last = (await zReports())[0];
  return last ? last.to : cfg().initialised_at || 0;
}

async function gather(from, to) {
  const dev = deviceId();
  const sales = (await range('sales', 'created_at', from, to)).filter((s) => !dev || !s.device_id || s.device_id === dev);
  const allRets = await range('returns', 'created_at', from, to);
  const ids = new Set(sales.map((s) => s.id));
  const need = [...new Set(allRets.map((r) => r.sale_id))].filter((id) => !ids.has(id));
  const extra = (await db().sales.bulkGet(need)).filter(Boolean);
  const originals = new Map([...sales, ...extra].map((s) => [s.id, s]));
  const returns = allRets.filter((r) => { const o = originals.get(r.sale_id); return !dev || !o?.device_id || o.device_id === dev; });
  const reprints = (await range('audit', 'at', from, to)).filter((a) => a.action === 'receipt.reprint' && (!dev || !a.device_id || a.device_id === dev));
  const shifts = (await range('shifts', 'opened_at', from, to)).filter((s) => !dev || s.device_id === dev);
  const open = (await db().orders.where('status').equals('open').toArray()).filter((o) => !o.deleted).length;
  const products = new Map((await db().products.toArray()).map((p) => [p.id, p]));
  const categories = new Map((await db().categories.toArray()).map((c) => [c.id, c.name]));
  return { sales, returns, originals, reprints, shifts, incomplete: open, products, categories };
}

/** The X report: since the last Z of this till until now. Nothing is stored. */
export async function xReport(now = Date.now()) {
  const from = await periodStart();
  const g = await gather(from, now + 1);
  return buildDaily({ kind: 'X', from, to: now, at: now, business: biz(), tis: tisName(), cu: cfg().sdc_id, env: cfg().env, ...g });
}
/** Run the Z report: numbered per till, stored, and the next period starts after it. */
export async function runZ(now = Date.now()) {
  const prev = await zReports();
  const from = prev[0]?.to ?? (cfg().initialised_at || 0);
  const g = await gather(from, now + 1);
  const no = (prev[0]?.no || 0) + 1;
  const rep = buildDaily({ kind: 'Z', no, from, to: now, at: now, business: biz(), tis: tisName(), cu: cfg().sdc_id, env: cfg().env, ...g });
  return save('etims_reports', { ...rep, device_id: deviceId(), device_name: S.device.value?.name || '', branch_id: S.branch.value?.id || null, user_id: S.user.value?.id || null },
    { audit: { action: 'etims.z', details: { no, from, to: now, total: rep.ns.total + rep.ts.total } } });
}

export async function pluReport(from, to) {
  const g = await gather(from, to);
  const { stockOf } = await import('../db/catalog.js');
  return buildPlu({ sales: g.sales, returns: g.returns, originals: g.originals, products: g.products, stock: (id) => stockOf(id) });
}

/** All tills' documents in the period, checked against what KRA signed. */
export async function reconReport(from, to) {
  const sales = await range('sales', 'created_at', from, to);
  const returns = await range('returns', 'created_at', from, to);
  const purchases = (await range('goods_received', 'created_at', from, to));
  return reconcile({ sales, returns, purchases });
}
