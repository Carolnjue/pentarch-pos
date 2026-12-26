// Direct thermal printing with ESC/POS over WebUSB or Web Serial (Chrome/Edge on Windows, ChromeOS, Android, Linux).
// No print dialog, no driver: the till talks straight to the printer and can pulse the cash drawer.
// Bluetooth printers that show up as a serial (SPP) port work through Web Serial. Anything else uses the browser print path.
import * as S from '../state.js';
import { kes, money } from '../lib/money.js';
import { receiptQr } from '../lib/barcode.js';
import { methodLabel } from './templates.js';
import { dash4, scuDateTime, receiptQrData, cuInvoiceNo, receiptLabel } from '../lib/etims.js';
import { t } from '../i18n/index.js';

const ESC = 0x1b, GS = 0x1d;
const enc = new TextEncoder();

/** Thermal printers default to code page 437: fold typographic characters to plain ASCII. */
export function ascii(s) {
  return String(s ?? '')
    .replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/…/g, '...').replace(/·/g, '-').replace(/ /g, ' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e\n]/g, '?');
}

/** Minimal ESC/POS builder. Every method returns this; bytes() gives a Uint8Array. */
export class Escpos {
  constructor(cols = 48) { this.cols = cols; this.buf = []; this.raw(ESC, 0x40); }
  raw(...b) { this.buf.push(...b); return this; }
  text(s) { this.buf.push(...enc.encode(ascii(s))); return this; }
  line(s = '') { return this.text(s).raw(0x0a); }
  align(a) { return this.raw(ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0); }
  bold(on = true) { return this.raw(ESC, 0x45, on ? 1 : 0); }
  size(w = 1, h = 1) { return this.raw(GS, 0x21, ((w - 1) << 4) | (h - 1)); }
  rule(ch = '-') { return this.line(ch.repeat(this.cols)); }
  /** Two columns: left text wraps, right text stays on the last line, right-aligned. */
  pair(l, r = '', cols = this.cols) {
    l = ascii(l); r = ascii(r);
    const room = Math.max(4, cols - r.length - 1);
    const words = l.split(' '); const rows = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > room && cur) { rows.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    rows.push(cur);
    rows.slice(0, -1).forEach((x) => this.line(x));
    const last = rows[rows.length - 1];
    return this.line(last + ' '.repeat(Math.max(1, cols - last.length - r.length)) + r);
  }
  qr(data, size = 6) {
    const d = enc.encode(data); const len = d.length + 3;
    this.raw(GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00); // model 2
    this.raw(GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, size); // module size
    this.raw(GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31); // error correction M
    this.raw(GS, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30, ...d);
    return this.raw(GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30);
  }
  drawer() { return this.raw(ESC, 0x70, 0, 25, 250); }
  cut() { return this.raw(0x0a, 0x0a, 0x0a, GS, 0x56, 0x42, 0x00); }
  bytes() { return new Uint8Array(this.buf); }
}

/* ---------- transports ---------- */
let conn = null; // { kind, write(bytes), close() }
export const escposSupported = () => ({ usb: typeof navigator !== 'undefined' && !!navigator.usb, serial: typeof navigator !== 'undefined' && !!navigator.serial });
export const printerMode = () => S.settings.value.printer_mode || 'browser';
export const printerConnected = () => !!conn;

async function openUsb(device) {
  await device.open();
  if (device.configuration === null) await device.selectConfiguration(1);
  for (const itf of device.configuration.interfaces) {
    for (const alt of itf.alternates) {
      const out = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (!out) continue;
      await device.claimInterface(itf.interfaceNumber);
      if (alt.alternateSetting) await device.selectAlternateInterface(itf.interfaceNumber, alt.alternateSetting);
      return {
        kind: 'usb', name: device.productName || 'USB printer',
        write: async (bytes) => { for (let i = 0; i < bytes.length; i += 4096) await device.transferOut(out.endpointNumber, bytes.slice(i, i + 4096)); },
        close: () => device.close()
      };
    }
  }
  throw new Error(t('This USB device has no printer output. Choose the receipt printer.'));
}
async function openSerial(port) {
  await port.open({ baudRate: Number(S.settings.value.printer_baud) || 9600 });
  const writer = port.writable.getWriter();
  const info = port.getInfo?.() || {};
  return { kind: 'serial', name: info.usbProductId ? 'Serial printer ' + info.usbProductId.toString(16) : 'Serial / Bluetooth printer', write: (bytes) => writer.write(bytes), close: async () => { writer.releaseLock(); await port.close(); } };
}

/** Ask the user to pick a printer (needs a click). kind: 'usb' | 'serial'. */
export async function pairPrinter(kind) {
  await disconnectPrinter();
  if (kind === 'usb') conn = await openUsb(await navigator.usb.requestDevice({ filters: [] }));
  else conn = await openSerial(await navigator.serial.requestPort({}));
  return conn.name;
}
/** Reconnect to a printer the browser already has permission for (no prompt). */
export async function reconnectPrinter() {
  if (conn) return true;
  const mode = printerMode();
  try {
    if (mode === 'usb' && navigator.usb) { const [d] = await navigator.usb.getDevices(); if (d) conn = await openUsb(d); }
    if (mode === 'serial' && navigator.serial) { const [p] = await navigator.serial.getPorts(); if (p) conn = await openSerial(p); }
  } catch (e) { console.warn('printer reconnect', e); conn = null; }
  return !!conn;
}
export async function disconnectPrinter() { try { await conn?.close(); } catch {} conn = null; }
/** Network printer (TCP 9100) through the Pentarch Local Bridge on this computer — browsers cannot open raw TCP sockets. */
export async function sendNetwork(bytes, st = S.settings.value) {
  const host = String(st.printer_host || '').trim();
  if (!host) throw new Error(t('Enter the printer’s IP address in Settings → Printing.'));
  const bridge = String(st.bridge_url || 'http://127.0.0.1:9101').replace(/\/+$/, '');
  let res;
  try {
    res = await fetch(`${bridge}/print?host=${encodeURIComponent(host)}&port=${Number(st.printer_port) || 9100}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
  } catch { throw new Error(t('Pentarch Local Bridge is not running on this computer.')); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) throw new Error(j.message || `HTTP ${res.status}`);
  return j.bytes;
}
export async function sendEscpos(bytes) {
  if (printerMode() === 'network') return sendNetwork(bytes);
  if (!(await reconnectPrinter())) throw new Error(t('Printer not connected. Settings → Printing → Connect printer.'));
  try { await conn.write(bytes); } catch (e) { conn = null; throw e; }
}

/* ---------- documents ---------- */
const colsFor = (w) => (Number(w) === 58 ? 32 : 48);
const qtyS = (q) => (Number.isInteger(q) ? String(q) : String(Math.round(q * 1000) / 1000));

/** Receipt as ESC/POS bytes (same content as the HTML receipt, laid out for 32/48 columns). */
export function receiptEscpos(sale, ctx, { drawer = false } = {}) {
  const st = ctx.settings; const b = ctx.business; const br = ctx.branch;
  const p = new Escpos(colsFor(st.receipt_width));
  p.align('center').bold().size(2, 2).line(b.name).size(1, 1).bold(false);
  [br?.name, br?.address || b.address, b.town].filter(Boolean).forEach((x) => p.line(x));
  if (b.phone) p.line(t('Tel') + ' ' + b.phone);
  if (b.kra_pin) p.line('KRA PIN ' + b.kra_pin);
  p.align('left').rule();
  p.align('center').bold().line(sale.status === 'void' ? 'VOID' : sale.balance > 0 ? t('CREDIT SALE INVOICE') : t('SALES RECEIPT')).bold(false).align('left');
  // sandbox = TRAINING receipt (TIS spec §11): label above the items and the notice below the totals, both at least
  // twice the size of the TOTAL line (1×2), so 2×4
  const training = ['oscu', 'vscu'].includes(st.etims?.mode) && !!st.etims?.initialised_at && st.etims?.env !== 'production';
  const words = [ctx.copy && 'COPY', training && 'TRAINING'].filter(Boolean); // spec §11
  for (const w of words) p.align('center').bold().size(2, 4).line(w).size(1, 1).bold(false).align('left');
  p.pair(t('Receipt') + ' ' + sale.no, new Date(sale.created_at).toLocaleString('en-KE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }));
  if (st.receipt_show_cashier && ctx.cashier) p.line(t('Served by') + ': ' + ctx.cashier);
  if (ctx.customer) p.line(t('Customer') + ': ' + ctx.customer.name);
  p.rule();
  for (const l of sale.lines) {
    p.bold().line(l.name).bold(false);
    p.pair('  ' + qtyS(l.qty) + (l.unit && l.unit !== 'pc' ? ' ' + l.unit : '') + ' x ' + kes(l.price), kes(l.total ?? Math.round(l.price * l.qty)));
    if (l.serial) p.line('  IMEI/SN ' + l.serial);
    if (l.warranty_months) p.line('  ' + t('Warranty') + ' ' + l.warranty_months + ' ' + t('months'));
    if (l.batch_no) p.line('  Batch ' + l.batch_no + (l.expiry ? ' Exp ' + l.expiry : ''));
  }
  p.rule();
  p.pair(t('Subtotal'), kes(sale.subtotal));
  if (sale.discount) p.pair(t('Discount'), '-' + kes(sale.discount));
  if (sale.service_charge) p.pair(t('Service charge'), kes(sale.service_charge));
  if (sale.rounding) p.pair(t('Rounding'), kes(sale.rounding));
  p.bold().size(1, 2).pair(t('TOTAL'), money(sale.total)).size(1, 1).bold(false);
  if (words.length) p.align('center').bold().size(2, 4).line('THIS IS NOT AN').line('OFFICIAL RECEIPT').size(1, 1).bold(false).align('left');
  if (b.vat_registered && sale.tax_total) p.pair(t('VAT included'), kes(sale.tax_total));
  p.rule();
  for (const x of sale.payments) p.pair(methodLabel(x.method) + (x.ref ? ' ' + x.ref : ''), kes(x.tendered || x.amount));
  if (sale.change) p.bold().pair(t('Change'), kes(sale.change)).bold(false);
  if (sale.balance) p.bold().pair(t('Balance on account'), kes(sale.balance)).bold(false);
  const mp = st.mpesa_type === 'paybill' && st.mpesa_paybill ? `M-Pesa Paybill ${st.mpesa_paybill}${st.mpesa_account ? ' Acc ' + st.mpesa_account : ''}` : st.mpesa_till ? `M-Pesa Till ${st.mpesa_till}` : '';
  if (mp) { p.rule(); p.align('center').bold().line(mp).bold(false).align('left'); }
  if (st.etims_enabled || st.etims?.initialised_at) {
    const e = sale.etims || {};
    p.rule();
    if (e.status === 'signed') {
      const { date, time } = scuDateTime(e.sdc_date_time);
      p.align('center').bold().line('SCU INFORMATION').bold(false).align('left');
      p.pair('Date: ' + date, 'Time: ' + time).pair('CU ID', e.sdc_id || '').pair('CU Invoice No.', e.cu_invoice_no || cuInvoiceNo(e)).pair(t('Receipt counter'), `${e.rcpt_no}/${e.tot_rcpt_no} ${receiptLabel({ training: e.env !== 'production', copy: !!ctx.copy })}`);
      p.line('Internal Data:').bold().line(dash4(e.intrl_data)).bold(false).line('Receipt Signature:').bold().line(dash4(e.rcpt_sign)).bold(false);
      p.align('center').qr(e.qr || receiptQrData(e), colsFor(st.receipt_width) === 32 ? 4 : 5).line();
      if (e.env !== 'production') p.line(t('KRA eTIMS sandbox'));
      p.align('left');
    } else if (st.etims?.initialised_at) {
      p.align('center').bold().line('SCU INFORMATION').bold(false).line(t('Waiting for KRA eTIMS')).align('left');
    } else {
      p.align('center').line('KRA eTIMS - ' + t('DEMO, not submitted to KRA')).align('left');
    }
  }
  const foot = br?.receipt_footer || st.receipt_footer;
  p.rule().align('center');
  if (foot) p.line(foot);
  if (st.receipt_show_qr) p.qr(receiptQr(sale.no), colsFor(st.receipt_width) === 32 ? 4 : 6).line();
  p.line('Powered by Pentarch POS');
  if (drawer) p.drawer();
  return p.cut().bytes();
}

export function testEscpos({ st = S.settings.value, at = new Date(), connection } = {}) {
  const p = new Escpos(colsFor(st.receipt_width));
  p.align('center').bold().size(2, 2).line('Pentarch POS').size(1, 1).bold(false).line(t('Printer test')).line(at.toISOString().slice(0, 16).replace('T', ' ')).align('left').rule();
  p.pair(t('Paper width'), (st.receipt_width || 80) + ' mm').pair(t('Columns'), String(p.cols)).pair('Connection', connection || conn?.name || (st.printer_mode === 'network' ? `${st.printer_host}:${st.printer_port || 9100}` : '-')).rule();
  p.line('0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ').pair('Unga 2kg x 3', 'KES 495.00').rule('=');
  return p.qr('PPOS:TEST', 5).line().cut().bytes();
}
export const kickDrawer = () => sendEscpos(new Escpos().drawer().bytes());
