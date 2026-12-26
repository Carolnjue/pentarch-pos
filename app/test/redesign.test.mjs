// Pure parts of the 2027 redesign: XLSX writer, ESC/POS builder, scale barcode for the till multiplier tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workbook, colName, excelDate } from '../src/lib/xlsx.js';
import { Escpos, ascii } from '../src/print/escpos.js';
import { parseScaleBarcode, makeScaleBarcode } from '../src/lib/barcode.js';

test('xlsx column names and dates', () => {
  assert.equal(colName(0), 'A'); assert.equal(colName(25), 'Z'); assert.equal(colName(26), 'AA'); assert.equal(colName(701), 'ZZ'); assert.equal(colName(702), 'AAA');
  const d = new Date(2026, 11, 26, 12, 0).getTime();
  assert.equal(Math.round(excelDate(d) * 2) / 2, 46382.5); // 26 Dec 2026 noon (Excel serial)
});

test('xlsx workbook is a valid zip with formulas, numbers and escaped text', async () => {
  const blob = workbook([{ name: 'Sales: Dec/26', cols: [20, 12], rows: [[{ v: 'Item', s: 'head' }, { v: 'KES', s: 'head' }], [{ v: 'Unga & <sugar>' }, { v: 165.5, s: 'money' }], [{ v: 'Total', s: 'text_b' }, { f: 'SUBTOTAL(9,B2:B2)', v: 165.5, s: 'money_b' }]] }]);
  const dir = mkdtempSync(join(tmpdir(), 'xlsx-')); const p = join(dir, 't.xlsx');
  writeFileSync(p, Buffer.from(await blob.arrayBuffer()));
  assert.equal(execFileSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip() or "ok")', p]).toString().trim(), 'ok');
  const sheet = execFileSync('unzip', ['-p', p, 'xl/worksheets/sheet1.xml']).toString();
  assert.match(sheet, /<c r="B3" s="6"><f>SUBTOTAL\(9,B2:B2\)<\/f><v>165.5<\/v><\/c>/);
  assert.match(sheet, /Unga &amp; &lt;sugar&gt;/);
  assert.match(sheet, /<c r="B2" s="2"><v>165.5<\/v><\/c>/);
  const wb = execFileSync('unzip', ['-p', p, 'xl/workbook.xml']).toString();
  assert.match(wb, /name="Sales  Dec 26"/); // illegal sheet-name characters replaced
});

test('ESC/POS builder: init, columns, QR, drawer, cut; ASCII folding', () => {
  assert.equal(ascii('Mama’s “duka” — 2 × 3…'), 'Mama\'s "duka" - 2 x 3...');
  const p = new Escpos(32).pair('Jogoo Maize Flour 2kg x 3', 'KES 495').qr('PPOS:R:NRB1-000001', 4).drawer().cut();
  const b = [...p.bytes()];
  assert.deepEqual(b.slice(0, 2), [0x1b, 0x40]);
  const text = Buffer.from(b.filter((x) => x >= 0x20 && x < 0x7f)).toString();
  assert.ok(text.includes('KES 495'));
  const rows = Buffer.from(b.slice(2, b.indexOf(0x1d))).toString().split('\n');
  assert.equal(rows[0], 'Jogoo Maize Flour 2kg x', 'long names wrap at a word');
  assert.equal(rows[1].length, 32, 'amount line padded to 32 columns: ' + JSON.stringify(rows[1]));
  assert.ok(rows[1].endsWith('KES 495') && rows[1].startsWith('3 '));
  assert.ok(b.join(',').includes([0x1b, 0x70, 0, 25, 250].join(',')), 'drawer pulse');
  assert.ok(b.join(',').includes([0x1d, 0x56, 0x42, 0].join(',')), 'partial cut');
  assert.ok(b.join(',').includes([0x1d, 0x28, 0x6b].join(',')), 'QR command');
});

test('scale barcode for 1.250 kg round-trips (till test fixture)', () => {
  const code = makeScaleBarcode('21', '08001', '01250');
  assert.deepEqual(parseScaleBarcode(code, {}), { kind: 'weight', plu: '08001', qty: 1.25 });
});
