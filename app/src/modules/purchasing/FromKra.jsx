// Purchases → From KRA eTIMS: supplier invoices issued to this PIN through eTIMS, and imported goods declared at customs.
// Confirming an invoice receives the goods (a normal delivery) and reports it to KRA as a purchase; an import line is
// approved into a product (stock in at landed cost) or rejected. Sandbox only until KRA certification (docs/etims.md).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { db } from '../../db/index.js';
import { PageHeader, Btn, Badge, Empty, Icon } from '../../ui/kit.jsx';
import { toast, confirm } from '../../ui/overlay.jsx';
import { kes } from '../../lib/money.js';
import { on } from '../../lib/bus.js';
import { navigate } from '../../router.js';
import { can } from '../../auth/permissions.js';
import { etimsActive, kraPurchases, fetchSupplierInvoices, acceptSupplierInvoice, matchKraLine, kraImports, fetchImports, decideImport, cfg } from '../../core/etims.js';
import { importUnitCost } from '../../lib/etims.js';
import { BuyTabs } from '../inventory/common.jsx';
import { t, tn } from '../../i18n/index.js';

const kraDate = (s) => (s && s.length >= 8 ? `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}` : '');
const STATE = { new: ['warn', 'To confirm'], accepted: ['ok', 'Received'], approved: ['ok', 'Approved'], rejected: ['bad', 'Rejected'] };

/** Product picker: type to search by name, SKU or barcode (a datalist keeps it light with thousands of products). */
function ProductPick({ products, value, onValue, label }) {
  const byLabel = useMemo(() => new Map(products.map((p) => [p._label, p.id])), [products]);
  const cur = products.find((p) => p.id === value);
  const [txt, setTxt] = useState(cur?._label || '');
  useEffect(() => { setTxt(cur?._label || ''); }, [value]);
  return (
    <input class="input" list="kra-products" aria-label={label} placeholder={t('Type to find the product')} value={txt}
      onInput={(e) => { const v = e.currentTarget.value; setTxt(v); const id = byLabel.get(v); onValue(id || null); }} />
  );
}

export default function FromKra() {
  const [products, setProducts] = useState([]);
  const [invs, setInvs] = useState(null);
  const [imps, setImps] = useState(null);
  const [map, setMap] = useState({}); // key|itemSeq → product_id
  const [busy, setBusy] = useState('');
  const load = async () => {
    const ps = (await db().products.toArray()).filter((p) => !p.deleted && p.type !== 'service' && !p.has_variants);
    setProducts(ps.map((p) => ({ ...p, _label: p.name + (p.sku ? ' · ' + p.sku : p.barcode ? ' · ' + p.barcode : '') })).sort((a, b) => a.name.localeCompare(b.name)));
    setInvs(await kraPurchases()); setImps(await kraImports());
  };
  useEffect(() => { load(); return on('change', (e) => e === 'goods_received' && load()); }, []);
  // propose a product for each line once (barcode, item code, same name); the person can change it
  useEffect(() => {
    (async () => {
      const m = { ...map };
      for (const inv of invs || []) if (inv.state === 'new') for (const l of inv.itemList || []) { const k = inv.key + '|' + l.itemSeq; if (!(k in m)) m[k] = (await matchKraLine(l))?.id || null; }
      for (const it of imps || []) if (it.state === 'new' && !(it.key in m)) m[it.key] = (await matchKraLine({ itemNm: it.itemNm }))?.id || null;
      setMap(m);
    })();
  }, [invs, imps]);
  if (!etimsActive()) return (
    <div class="page"><PageHeader title={t('From KRA eTIMS')} /><BuyTabs active="/purchasing/kra" />
      <div class="card"><Empty icon="shield" title={t('KRA eTIMS is not connected')} text={t('Connect this till to KRA eTIMS in Settings → KRA eTIMS to see supplier invoices and imports sent to your KRA PIN.')}>{can('settings.edit') && <Btn variant="primary" onClick={() => navigate('/settings/etims')}>{t('Open KRA eTIMS settings')}</Btn>}</Empty></div></div>
  );
  const run = async (key, fn, okMsg) => { setBusy(key); try { await fn(); if (okMsg) toast(okMsg); await load(); } catch (e) { toast.error(e.message || String(e)); } finally { setBusy(''); } };
  const canDo = can('purchasing.receive');
  const sandbox = cfg().env !== 'production';
  return (
    <div class="page wide" style={{ maxWidth: '1200px' }}>
      <datalist id="kra-products">{products.map((p) => <option value={p._label} />)}</datalist>
      <PageHeader title={t('From KRA eTIMS')} sub={t('Supplier invoices and imports sent to your KRA PIN. Confirm them to receive the stock and report the purchase to KRA.')} />
      <BuyTabs active="/purchasing/kra" />
      {sandbox && <div class="callout mb"><Icon name="info" /><div>{t('Sandbox: these come from the KRA eTIMS test server, not your real purchases.')}</div></div>}

      <section class="card mb kra-sec" data-testid="kra-invoices">
        <div class="row wrap gap-s mb" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{t('Supplier invoices')}</h3>
          <Btn icon="refresh" disabled={!!busy} onClick={() => run('inv', async () => { const l = await fetchSupplierInvoices(); toast(tn(l.filter((x) => x.state === 'new').length, '{n} invoice from KRA', '{n} invoices from KRA', { n: l.filter((x) => x.state === 'new').length })); })}>{busy === 'inv' ? t('Checking KRA…') : t('Check KRA for invoices')}</Btn></div>
        {!invs?.length ? <p class="mute small">{t('No supplier invoices yet. Suppliers registered on eTIMS send their invoices to your PIN; check KRA to fetch them.')}</p> : invs.map((inv) => {
          const [tone, lab] = STATE[inv.state] || STATE.new;
          const missing = (inv.itemList || []).filter((l) => !map[inv.key + '|' + l.itemSeq]).length;
          return (
            <div class="kra-doc" data-testid="kra-invoice">
              <div class="row wrap gap-s" style={{ justifyContent: 'space-between' }}><div><b>{inv.spplrNm || inv.spplrTin}</b> <span class="mute small">PIN {inv.spplrTin} · {t('Invoice')} {inv.spplrInvcNo} · {kraDate(inv.salesDt)}</span></div>
                <div class="row gap-s"><b class="mono">{kes(Math.round((inv.totAmt || 0) * 100))}</b><Badge tone={tone}>{t(lab)}</Badge></div></div>
              <div class="kra-lines">
                {(inv.itemList || []).map((l) => (
                  <div class="kra-line">
                    <div class="grow"><b>{l.itemNm}</b><div class="small mute">{l.qty} × {kes(Math.round((l.prc || 0) * 100))} · {t('Tax')} {l.taxTyCd}{l.bcd ? ' · ' + l.bcd : ''}</div></div>
                    {inv.state === 'new' ? <ProductPick products={products} label={t('Product for {name}', { name: l.itemNm })} value={map[inv.key + '|' + l.itemSeq]} onValue={(id) => setMap({ ...map, [inv.key + '|' + l.itemSeq]: id })} /> : null}
                  </div>
                ))}
              </div>
              {inv.state === 'new' && canDo && <div class="row wrap gap-s mt">
                <Btn variant="primary" icon="check" disabled={!!busy || missing > 0} onClick={() => run(inv.key, () => acceptSupplierInvoice(inv, Object.fromEntries((inv.itemList || []).map((l) => [l.itemSeq, map[inv.key + '|' + l.itemSeq]]))), t('Received into stock and sent to KRA'))}>{t('Confirm and receive stock')}</Btn>
                {missing > 0 && <span class="small mute">{tn(missing, 'Choose a product for {n} line first. Add new products in Products.', 'Choose a product for {n} lines first. Add new products in Products.')}</span>}
              </div>}
              {inv.grn_id && <a class="small" href={'#/purchasing/grn/' + inv.grn_id}>{t('Open the delivery')}</a>}
            </div>
          );
        })}
      </section>

      <section class="card kra-sec" data-testid="kra-imports">
        <div class="row wrap gap-s mb" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{t('Imported goods (customs)')}</h3>
          <Btn icon="refresh" disabled={!!busy} onClick={() => run('imp', async () => { const l = await fetchImports(); toast(tn(l.filter((x) => x.state === 'new').length, '{n} import line from KRA', '{n} import lines from KRA', { n: l.filter((x) => x.state === 'new').length })); })}>{busy === 'imp' ? t('Checking KRA…') : t('Check KRA for imports')}</Btn></div>
        {!imps?.length ? <p class="mute small">{t('No imports yet. Goods you import are declared at customs and appear here for you to approve into stock.')}</p> : imps.map((it) => {
          const [tone, lab] = STATE[it.state] || STATE.new;
          return (
            <div class="kra-doc" data-testid="kra-import">
              <div class="row wrap gap-s" style={{ justifyContent: 'space-between' }}><div><b>{it.itemNm}</b> <span class="mute small">{t('Declaration')} {it.dclNo} · {kraDate(it.dclDe)} · HS {it.hsCd}</span></div><Badge tone={tone}>{t(lab)}</Badge></div>
              <div class="small mute">{it.qty} {it.qtyUnitCd} · {it.spplrNm} · {it.invcFcurCd} {it.invcFcurAmt} × {it.invcFcurExcrt} = {t('landed cost {c} each', { c: kes(importUnitCost(it)) })}</div>
              {it.state === 'new' && canDo && <div class="row wrap gap-s mt">
                <ProductPick products={products} label={t('Product for {name}', { name: it.itemNm })} value={map[it.key]} onValue={(id) => setMap({ ...map, [it.key]: id })} />
                <Btn variant="primary" icon="check" disabled={!!busy || !map[it.key]} onClick={() => run(it.key, () => decideImport(it, { product_id: map[it.key], approve: true }), t('Approved and received into stock'))}>{t('Approve into stock')}</Btn>
                <Btn icon="x" disabled={!!busy} onClick={async () => { if (await confirm({ title: t('Reject this import line?'), message: t('KRA is told it is not your stock. Nothing is added.'), ok: t('Reject') })) run(it.key, () => decideImport(it, { approve: false, remark: 'Not our goods' }), t('Rejected')); }}>{t('Reject')}</Btn>
              </div>}
            </div>
          );
        })}
      </section>
    </div>
  );
}
