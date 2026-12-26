// Receipt helpers: build print context, print, preview, WhatsApp text.
import { db } from '../../db/index.js';
import * as S from '../../state.js';
import { receiptHtml, invoiceHtml, methodLabel } from '../../print/templates.js';
import { printHtml } from '../../print/print.js';
import { previewPrint } from '../../ui/printpreview.jsx';
import { promptText, toast } from '../../ui/overlay.jsx';
import { money, kes } from '../../lib/money.js';
import { waLink, normPhone } from '../../lib/util.js';
import { audit, patch } from '../../db/repo.js';
import { t } from '../../i18n/index.js';

export async function receiptCtx(sale, extra = {}) {
  const [cashier, customer] = await Promise.all([db().users.get(sale.user_id), sale.customer_id ? db().customers.get(sale.customer_id) : null]);
  const branch = S.branches.value.find((b) => b.id === sale.branch_id) || S.branch.value;
  return { business: S.business.value, branch, settings: S.settings.value, cashier: cashier?.name || '', customer, ...extra };
}
/**
 * Print a receipt. TIS spec §11: only the first print of a sale is the NORMAL receipt; every later print (a reprint,
 * "Print again" on the done screen, or the 2nd+ of several copies) is marked COPY and counted in the X/Z reports.
 */
export async function printReceipt(sale, { copy = false, paper } = {}) {
  sale = (await db().sales.get(sale.id)) || sale; // latest copy: eTIMS signature may have arrived since
  if (!copy && sale.printed_at) copy = true;
  const st = S.settings.value;
  const n = copy ? 1 : Math.max(1, Number(st.print_copies) || 1);
  const ctx = await receiptCtx(sale, { copy });
  const ctxCopy = copy ? ctx : { ...ctx, copy: true };
  const done = async () => {
    if (!copy) await patch('sales', sale.id, { printed_at: Date.now() }, { force: true, silent: true }).catch(() => {});
    const copies = copy ? 1 : n - 1;
    if (copies > 0) await audit('receipt.reprint', 'sales', sale.id, { no: sale.no, total: sale.total, copies });
  };
  if (['usb', 'serial', 'network'].includes(st.printer_mode) && paper !== 'a4') {
    // direct ESC/POS: no dialog; pulse the drawer on cash sales when the owner switched that on
    try {
      const { receiptEscpos, sendEscpos } = await import('../../print/escpos.js');
      const drawer = !copy && st.drawer_on_cash && sale.payments?.some((p) => p.method === 'cash');
      for (let i = 0; i < n; i++) await sendEscpos(receiptEscpos(sale, i === 0 ? ctx : ctxCopy, { drawer: drawer && i === 0 }));
      await done();
      return;
    } catch (e) {
      toast.warn(t('Receipt printer did not answer ({e}). Using the print dialog instead.', { e: e.message || e }));
    }
  }
  await printHtml(await receiptHtml(sale, ctx, { paper }), { copies: 1 });
  for (let i = 1; i < n; i++) await printHtml(await receiptHtml(sale, ctxCopy, { paper }), { copies: 1 });
  await done();
}
export async function previewReceipt(sale, { copy = false, actions } = {}) {
  sale = (await db().sales.get(sale.id)) || sale;
  if (!copy && sale.printed_at) copy = true;
  const ctx = await receiptCtx(sale, { copy });
  const html = await receiptHtml(sale, ctx);
  if (copy) audit('receipt.reprint', 'sales', sale.id, { no: sale.no, total: sale.total, copies: 1 });
  return previewPrint(html, { title: t('Receipt {no}', { no: sale.no }), paper: S.settings.value.receipt_width || 80, actions });
}
export async function previewInvoice(sale) {
  const ctx = await receiptCtx(sale);
  return previewPrint(await invoiceHtml(sale, ctx, { title: sale.balance ? t('INVOICE') : t('TAX INVOICE') }), { title: t('Invoice {no}', { no: sale.no }), paper: 'a4' });
}

export function receiptText(sale, ctx) {
  const b = ctx.business;
  const lines = sale.lines.map((l) => `${l.qty} x ${l.name} — ${kes(l.total)}`).join('\n');
  const pays = sale.payments.map((p) => `${methodLabel(p.method)}${p.ref ? ' (' + p.ref + ')' : ''}: ${kes(p.tendered || p.amount)}`).join('\n');
  return `*${b.name}*\n${t('Receipt')} ${sale.no} · ${new Date(sale.created_at).toLocaleString('en-KE')}\n\n${lines}\n\n*${t('TOTAL')}: ${money(sale.total)}*\n${pays}${sale.change ? `\n${t('Change')}: ${kes(sale.change)}` : ''}${sale.balance ? `\n${t('Balance on account')}: ${kes(sale.balance)}` : ''}\n\n${S.settings.value.receipt_footer || ''}\n_${t('Sent from Pentarch POS')}_`;
}
export async function whatsappReceipt(sale) {
  const ctx = await receiptCtx(sale);
  let phone = ctx.customer?.phone || '';
  if (!phone) {
    phone = await promptText({ title: t('WhatsApp receipt'), label: t('Customer phone number'), placeholder: '07xx xxx xxx', type: 'tel', ok: t('Open WhatsApp') });
    if (phone == null) return;
  }
  if (!normPhone(phone)) { toast.error(t('Enter a valid Kenyan phone number')); return; }
  window.open(waLink(phone, receiptText(sale, ctx)), '_blank', 'noopener');
  audit('receipt.whatsapp', 'sales', sale.id, { no: sale.no });
}
/** SMS e-receipt: short text (an SMS has no formatting) through the phone's own messaging app. */
export function smsReceiptText(sale, ctx) {
  const b = ctx.business;
  return `${b.name}: ${t('Receipt')} ${sale.no}, ${money(sale.total)} ${t('paid')} ${sale.payments.map((p) => methodLabel(p.method) + (p.ref ? ' ' + p.ref : '')).join(', ')}. ${new Date(sale.created_at).toLocaleString('en-KE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}. ${t('Thank you!')}`;
}
export async function smsReceipt(sale) {
  const ctx = await receiptCtx(sale);
  let phone = ctx.customer?.phone || '';
  if (!phone) {
    phone = await promptText({ title: t('SMS receipt'), label: t('Customer phone number'), placeholder: '07xx xxx xxx', type: 'tel', ok: t('Open messages') });
    if (phone == null) return;
  }
  const n = normPhone(phone);
  if (!n) { toast.error(t('Enter a valid Kenyan phone number')); return; }
  window.open(`sms:+${n}?body=${encodeURIComponent(smsReceiptText(sale, ctx))}`, '_self');
  audit('receipt.sms', 'sales', sale.id, { no: sale.no });
}
