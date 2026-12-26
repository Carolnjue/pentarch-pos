// Cell formatting for screen, A4 print and CSV + the A4 report document and CSV export.
import { kes, money } from '../../lib/money.js';
import { esc, toCsv, download, dayKey } from '../../lib/util.js';
import { doc } from '../../print/print.js';
import * as S from '../../state.js';
import { t } from '../../i18n/index.js';

const q2 = (q) => (Number.isInteger(q) ? q.toLocaleString('en-KE') : (Math.round(q * 100) / 100).toLocaleString('en-KE'));
const dOnly = (ms) => new Date(ms).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });
const dTime = (ms) => new Date(ms).toLocaleString('en-KE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const pad = (n) => String(n).padStart(2, '0');
const isoLocal = (ms) => { const d = new Date(ms); return `${dayKey(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export const raw = (c, r) => (r.__foot ? r[c.key] : c.get ? c.get(r) : r[c.key]);
/** Display text (screen fallback & print). */
export function cellText(c, r) {
  if (c.text && r.__foot !== true) { const v = c.text(r); if (v !== undefined) return String(v ?? ''); }
  const v = raw(c, r);
  if (v == null || v === '') return '';
  switch (c.kind) {
    case 'money': return kes(v);
    case 'int': return typeof v === 'number' ? v.toLocaleString('en-KE') : String(v);
    case 'qty': return typeof v === 'number' ? q2(v) : String(v);
    case 'pct': return typeof v === 'number' ? v.toFixed(1) + '%' : String(v);
    case 'date': return typeof v === 'number' ? dOnly(v) : String(v);
    case 'datetime': return typeof v === 'number' && v ? dTime(v) : String(v || '');
    default: return String(v);
  }
}
/** CSV value: plain numbers (KES with 2 decimals), ISO dates. */
export function cellCsv(c, r) {
  const v = raw(c, r);
  if (v == null || v === '') return '';
  switch (c.kind) {
    case 'money': return (v / 100).toFixed(2);
    case 'int': case 'qty': return typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v);
    case 'pct': return typeof v === 'number' ? v.toFixed(1) : String(v);
    case 'date': return typeof v === 'number' ? dayKey(v) : String(v);
    case 'datetime': return typeof v === 'number' && v ? isoLocal(v) : '';
    default: return c.text ? String(c.text(r) ?? '') : String(v);
  }
}
export const kpiText = (k) => (k.kind === 'money' ? money(Math.round(k.value / 100) * 100) : k.kind === 'pct' ? k.value.toFixed(1) + '%' : k.kind === 'qty' ? q2(Math.abs(k.value) >= 100 ? Math.round(k.value) : k.value) : k.kind === 'int' ? Number(k.value).toLocaleString('en-KE') : String(k.value));

export function periodText(ctx) {
  if (!ctx.range) return t('As at {d}', { d: dTime(Date.now()) });
  const a = dOnly(ctx.from), b = dOnly(ctx.to - 1);
  return a === b ? a : a + ' – ' + b;
}

/** CSV of every table in the report (blank line between tables). */
export function exportCsv(def, res, ctx) {
  const parts = res.tables.filter((tb) => tb.rows.length).map((tb) => {
    const cols = tb.columns.map((c) => ({ label: c.label, get: (r) => cellCsv(c, r) }));
    const rows = tb.foot ? [...tb.rows, { ...tb.foot, __foot: true }] : tb.rows;
    return (res.tables.length > 1 ? tb.title + '\r\n' : '') + toCsv(rows, cols);
  });
  const name = `${def.id}-${ctx.range ? dayKey(ctx.from) + '_' + dayKey(ctx.to - 1) : dayKey(Date.now())}.csv`;
  download(name, '﻿' + parts.join('\r\n\r\n'), 'text/csv');
  return name;
}

/** Excel workbook: a Summary sheet (KPIs) and one sheet per table, numbers as numbers, totals as =SUM() and margins as formulas. */
export async function exportXlsx(def, res, ctx) {
  const X = await import('../../lib/xlsx.js');
  const b = S.business.value || {};
  const title = res.title ? t(def.title) + ' — ' + res.title : t(def.title);
  const sheets = reportSheets(X, def, res, ctx);
  const name = `${def.id}-${ctx.range ? dayKey(ctx.from) + '_' + dayKey(ctx.to - 1) : dayKey(Date.now())}.xlsx`;
  download(name, X.workbook(sheets, { title, company: b.name || '' }));
  return name;
}

/**
 * Month-end pack: several reports in one workbook — a Contents sheet, then each report's summary and tables
 * (sheet names start with the report's short name so the accountant can find them).
 * items: [{ def, res, ctx, short }]
 */
export async function exportPack(items, { name, title }) {
  const X = await import('../../lib/xlsx.js');
  const b = S.business.value || {};
  const contents = [[{ v: b.name || 'Pentarch POS', s: 'title' }], [{ v: title, s: 'text_b' }], [{ v: t('Exported {d} from Pentarch POS', { d: new Date().toLocaleString('en-KE') }), s: 'note' }], [],
    [{ v: t('Report'), s: 'head' }, { v: t('Period'), s: 'head' }, { v: t('In one sentence'), s: 'head' }]];
  const sheets = [];
  for (const it of items) {
    contents.push([{ v: t(it.def.title) }, { v: periodText(it.ctx) }, { v: it.res.sentence || '' }]);
    for (const sh of reportSheets(X, it.def, it.res, it.ctx)) sheets.push({ ...sh, name: it.short + ' · ' + sh.name });
  }
  download(name, X.workbook([{ name: t('Contents'), cols: [34, 26, 80], rows: contents }, ...sheets], { title, company: b.name || '' }));
  return name;
}

function reportSheets(X, def, res, ctx) {
  const b = S.business.value || {};
  const title = res.title ? t(def.title) + ' — ' + res.title : t(def.title);
  const numStyle = { money: 'money', int: 'int', qty: 'qty', pct: 'pct', datetime: 'date', date: 'date' };
  const cellOf = (c, r) => {
    const v = raw(c, r);
    if (v == null || v === '') return null;
    switch (c.kind) {
      case 'money': return { v: typeof v === 'number' ? v / 100 : v, s: 'money' };
      case 'int': case 'qty': return typeof v === 'number' ? { v, s: numStyle[c.kind] } : { v: String(v) };
      case 'pct': return typeof v === 'number' ? { v: v / 100, s: 'pct' } : { v: String(v) };
      case 'date': case 'datetime': return typeof v === 'number' && v ? { v: X.excelDate(v), s: 'date' } : { v: String(v || '') };
      default: return { v: c.text ? String(c.text(r) ?? '') : String(v) };
    }
  };
  const summary = [
    [{ v: b.name || 'Pentarch POS', s: 'title' }],
    [{ v: title, s: 'text_b' }],
    [{ v: periodText(ctx) }],
    [{ v: t('Exported {d} from Pentarch POS', { d: new Date().toLocaleString('en-KE') }), s: 'note' }],
    []
  ];
  if (res.sentence) summary.push([{ v: res.sentence }], []);
  if (res.kpis.length) {
    summary.push([{ v: t('Figure'), s: 'head' }, { v: t('Value'), s: 'head' }, { v: t('Note'), s: 'head' }]);
    for (const k of res.kpis) {
      const v = k.kind === 'money' ? { v: k.value / 100, s: 'money' } : k.kind === 'pct' ? { v: k.value / 100, s: 'pct' } : typeof k.value === 'number' ? { v: k.value, s: k.kind === 'qty' ? 'qty' : 'int' } : { v: String(k.value) };
      summary.push([{ v: k.label }, v, k.sub ? { v: k.sub, s: 'note' } : null]);
    }
  }
  const sheets = [{ name: t('Summary'), cols: [34, 18, 40], rows: summary }];
  for (const tb of res.tables.filter((x) => x.rows.length)) {
    let cols = tb.columns;
    // margins in the app are profit ÷ sales excluding VAT: bring that column into the sheet so the formula matches the screen
    if (cols.some((c) => c.key === 'margin') && !cols.some((c) => c.key === 'net') && tb.rows.some((r) => typeof r.net === 'number')) cols = [...cols, { key: 'net', label: t('Sales excl. VAT'), kind: 'money' }];
    const keyIdx = Object.fromEntries(cols.map((c, i) => [c.key, i]));
    const rows = [cols.map((c) => ({ v: c.label, s: 'head' }))];
    const first = 2, last = tb.rows.length + 1; // 1-based Excel rows of the data
    tb.rows.forEach((r, ri) => {
      const row = cols.map((c) => cellOf(c, r));
      // margin % = profit / net sales, as a live formula when both columns are in the sheet
      const mi = keyIdx.margin, pi = keyIdx.profit, ni = keyIdx.net;
      if (mi != null && pi != null && ni != null && cols[mi].kind === 'pct') {
        const n = ri + 2;
        row[mi] = { f: `IF(${X.colName(ni)}${n}=0,0,${X.colName(pi)}${n}/${X.colName(ni)}${n})`, v: row[mi]?.v, s: 'pct' };
      }
      rows.push(row);
    });
    if (tb.foot) {
      const n = last + 1;
      rows.push(cols.map((c, i) => {
        const fv = c.key === 'net' && tb.foot.net == null ? tb.rows.reduce((a, r) => a + (r.net || 0), 0) : tb.foot[c.key];
        const L = X.colName(i);
        if (['money', 'int', 'qty'].includes(c.kind) && typeof fv === 'number') {
          return { f: `SUBTOTAL(9,${L}${first}:${L}${last})`, v: c.kind === 'money' ? fv / 100 : fv, s: c.kind === 'money' ? 'money_b' : c.kind === 'qty' ? 'qty_b' : 'int_b' };
        }
        if (c.kind === 'pct' && c.key === 'margin' && keyIdx.profit != null && keyIdx.net != null) {
          const P = X.colName(keyIdx.profit), N = X.colName(keyIdx.net);
          return { f: `IF(${N}${n}=0,0,${P}${n}/${N}${n})`, v: typeof fv === 'number' ? fv / 100 : undefined, s: 'pct_b' };
        }
        if (c.kind === 'pct' && typeof fv === 'number') return { v: fv / 100, s: 'pct_b' };
        return { v: fv == null ? '' : cellText(c, { ...tb.foot, __foot: true }), s: 'text_b' };
      }));
    }
    const widths = cols.map((c, i) => Math.min(48, Math.max(10, String(c.label).length + 2, ...tb.rows.slice(0, 200).map((r) => String(cellText(c, r)).length + 2))));
    sheets.push({ name: tb.title || t(def.title), cols: widths, rows, freeze: 1 });
  }
  return sheets;
}

/** A4 print document. */
export function reportHtml(def, res, ctx) {
  const b = S.business.value || {};
  const br = ctx.branch ? (S.branches.value || []).find((x) => x.id === ctx.branch)?.name : (S.branches.value || []).length > 1 ? t('All branches') : '';
  const kpis = res.kpis.length ? `<div class="kpis">${res.kpis.map((k) => `<div class="k"><div class="kl">${esc(k.label)}</div><div class="kv">${esc(kpiText(k))}</div>${k.sub ? `<div class="ks">${esc(k.sub)}</div>` : ''}</div>`).join('')}</div>` : '';
  const tables = res.tables.filter((tb) => tb.rows.length).map((tb) => {
    const num = (c) => (c.num ? ' class="n"' : '');
    const head = `<tr>${tb.columns.map((c) => `<th${num(c)}>${esc(c.label)}</th>`).join('')}</tr>`;
    const body = tb.rows.map((r) => `<tr${r.cls ? ` class="${esc(r.cls)}"` : ''}>${tb.columns.map((c) => `<td${num(c)}>${esc(cellText(c, r))}</td>`).join('')}</tr>`).join('');
    const foot = tb.foot ? `<tfoot><tr>${tb.columns.map((c) => `<td${num(c)}>${esc(cellText(c, { ...tb.foot, __foot: true }))}</td>`).join('')}</tr></tfoot>` : '';
    return `<h3>${esc(tb.title)}</h3><table><thead>${head}</thead><tbody>${body}</tbody>${foot}</table>`;
  }).join('');
  const body = `<div class="hd"><div><div class="bn">${esc(b.name || '')}</div><div class="s">${esc([br, b.town].filter(Boolean).join(' · '))}${b.kra_pin ? ' · KRA PIN ' + esc(b.kra_pin) : ''}</div></div>
  <div class="r"><div class="ti">${esc(res.title ? t(def.title) + ' — ' + res.title : t(def.title))}</div><div class="s">${esc(periodText(ctx))}</div></div></div>
  ${res.sentence ? `<p class="sen">${esc(res.sentence)}</p>` : ''}${kpis}${tables}
  ${res.note ? `<p class="s">${esc(res.note)}</p>` : ''}
  <div class="ft">${esc(t('Printed {d} by {u}', { d: dTime(Date.now()), u: S.user.value?.name || '' }))} · Pentarch POS</div>`;
  const css = `body{font-size:11px} .hd{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #0A1530;padding-bottom:8px;margin-bottom:10px}
  .bn{font-size:17px;font-weight:800} .ti{font-size:15px;font-weight:800;text-align:right} .s{color:#555;font-size:10.5px} .sen{font-size:12px;margin:6px 0 10px}
  .kpis{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px} .k{border:1px solid #ccc;border-radius:6px;padding:6px 9px;min-width:110px} .kl{font-size:9.5px;color:#555;text-transform:uppercase;letter-spacing:.03em}
  .kv{font:700 14px 'JetBrains Mono',monospace} .ks{font-size:9.5px;color:#555} h3{font-size:12.5px;margin:12px 0 4px}
  table{border-collapse:collapse;width:100%} th{background:#EFEBE3;font-size:10px;text-transform:uppercase;letter-spacing:.02em;padding:4px 5px;border-bottom:1px solid #999}
  td{padding:3px 5px;border-bottom:1px solid #e3e0d8} .n{text-align:right;font-family:'JetBrains Mono',monospace;white-space:nowrap} tfoot td{font-weight:800;border-top:2px solid #000;border-bottom:0}
  tr.r-total td{font-weight:800;border-top:1px solid #000} tr.r-grand td{font-weight:800;font-size:13px;border-top:2px solid #000;background:#F7F5F0} tr.r-head td{font-weight:800;padding-top:8px}
  tr{page-break-inside:avoid} thead{display:table-header-group} .ft{margin-top:14px;color:#777;font-size:9.5px;border-top:1px solid #ccc;padding-top:4px}`;
  return doc(body, { paper: 'a4', title: t(def.title), css });
}
