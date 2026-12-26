// Reports catalogue: grouped cards, a finder, and one-tap shortcuts for the questions owners ask most.
import { useState } from 'preact/hooks';
import { REPORTS, GROUPS } from './defs.jsx';
import { PageHeader, Icon, SearchBox, Empty, Btn, Seg } from '../../ui/kit.jsx';
import { rangeFor } from '../../ui/daterange.jsx';
import { toast } from '../../ui/overlay.jsx';
import { can } from '../../auth/permissions.js';
import { norm } from '../../lib/search.js';
import { t, tn } from '../../i18n/index.js';

const QUICK = [
  { href: '/reports/sales?preset=today', icon: 'receipt', label: 'Sales today', perm: 'reports.view' },
  { href: '/reports/pnl?preset=month', icon: 'bars', label: 'Profit this month', perm: 'reports.pnl' },
  { href: '/reports/low-stock', icon: 'alert', label: 'What to reorder', perm: 'reports.stock' },
  { href: '/reports/aging', icon: 'credit', label: 'Who owes me', perm: 'reports.view' },
  { href: '/reports/exceptions?preset=month', icon: 'shield', label: 'Voids & discounts this month', perm: 'reports.exceptions' }
];

// Month-end pack: the reports an owner or accountant needs to close a month, built together into one Excel workbook
const PACK = [['pnl', 'P&L'], ['sales', 'Sales'], ['payments', 'Payments'], ['vat', 'VAT'], ['expenses', 'Expenses'], ['stock', 'Stock'], ['aging', 'Debtors'], ['supplier-balances', 'Creditors'], ['purchases', 'Purchases'], ['exceptions', 'Voids'], ['etims-recon', 'eTIMS'], ['etims-z', 'Z reports']];
function MonthPack({ list }) {
  const [preset, setPreset] = useState('lastmonth');
  const [busy, setBusy] = useState('');
  const build = async () => {
    const r = rangeFor(preset);
    const items = [];
    try {
      for (let i = 0; i < list.length; i++) {
        const [def, short] = list[i];
        setBusy(t('Building {n} of {m}: {r}', { n: i + 1, m: list.length, r: t(def.title) }));
        const ctx = { id: def.id, range: !!def.range, from: r.from, to: r.to, branch: '', q: '', customer: '', user: '', action: '', days: '30', moveType: '' };
        const res = await def.run(ctx);
        if (!res.needs) items.push({ def, res, ctx, short });
      }
      const { exportPack } = await import('./format.js');
      const d = new Date(r.from);
      const month = d.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
      const n = await exportPack(items, { name: `month-end-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}.xlsx`, title: t('Month-end pack — {m}', { m: month }) });
      toast(t('Saved {f}', { f: n }), { icon: 'check' });
    } catch (e) { toast.error(e.message || String(e)); } finally { setBusy(''); }
  };
  return (
    <section class="card rpt-pack mb" data-testid="month-pack">
      <div class="grow"><b>{t('Month-end pack')}</b><div class="small mute">{busy || t('{n} reports in one Excel workbook for you or your accountant: profit and loss, VAT, payments, stock, debtors, creditors and more.', { n: list.length })}</div></div>
      <Seg value={preset} onValue={setPreset} options={[{ value: 'lastmonth', label: t('Last month') }, { value: 'month', label: t('This month') }]} />
      <Btn variant="primary" icon="download" disabled={!!busy} onClick={build}>{t('Download month-end pack')}</Btn>
    </section>
  );
}

export default function ReportsHome() {
  const [q, setQ] = useState('');
  const n = norm(q);
  const mine = REPORTS.filter((r) => can(r.perm) && (!r.show || r.show()) && (!n || norm(t(r.title) + ' ' + t(r.desc) + ' ' + r.title + ' ' + r.desc).includes(n)));
  const quick = QUICK.filter((x) => can(x.perm));
  const packList = PACK.map(([id, short]) => [REPORTS.find((r) => r.id === id), short]).filter(([r]) => r && can(r.perm) && (!r.show || r.show()));
  return (
    <div class="page rpt-home">
      <PageHeader title={t('Reports')} sub={t('Every number in your business, in plain words. Print or export any report.')} actions={<SearchBox value={q} onValue={setQ} placeholder={t('Find a report')} />} />
      {!q && quick.length > 0 && (
        <div class="rpt-quick mb">
          <span class="lbl">{t('Quick answers')}</span>
          {quick.map((x) => <a href={'#' + x.href} class="rq"><Icon name={x.icon} size={15} />{t(x.label)}</a>)}
        </div>
      )}
      {!q && packList.length >= 3 && <MonthPack list={packList} />}
      {GROUPS().map((g) => {
        const list = mine.filter((r) => r.group === g.id);
        if (!list.length) return null;
        return (
          <section class="rpt-group">
            <h2>{g.label}<small>{tn(list.length, '{n} report', '{n} reports')}</small></h2>
            <div class="rpt-list">
              {list.map((r) => (
                <a class="rpt-card" href={'#/reports/' + r.id} data-report={r.id}>
                  <span class="grow"><b>{t(r.title)}</b><small>{t(r.desc)}</small></span>
                  <Icon name="chevron-right" size={16} />
                </a>
              ))}
            </div>
          </section>
        );
      })}
      {!mine.length && <div class="card"><Empty icon="search" title={q ? t('No report matches “{q}”', { q }) : t('No reports for your role')} text={q ? t('Try another word, for example “stock”, “VAT” or “profit”.') : t('Ask the owner to give your role access in Settings → Staff & roles.')} /></div>}
    </div>
  );
}
