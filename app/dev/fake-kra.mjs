// Fake KRA eTIMS sandbox — for development and tests ONLY. It is not KRA and signs nothing real.
// Implements the request/response shapes of the OSCU Specification v2.0 (selectInitOsdcInfo, selectItemClsList, saveItem,
// insertStockIO, saveStockMaster, saveTrnsSalesOsdc, selectTrnsPurchaseSalesList, insertTrnsPurchase, selectImportItemList,
// updateImportItem) with the checks a real server performs on our payloads:
// required fields, PIN/branch format, communication key, items registered before they are sold, totals adding up.
// Used in-process by dev/mock-cloud.mjs and as an HTTP server (`node dev/fake-kra.mjs --port 8089`) for the PHP and
// Local Bridge tests (VSCU paths are accepted too).
import http from 'node:http';
import crypto from 'node:crypto';

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date(Date.now() + 3 * 3600e3)) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const rnd = (n) => Array.from(crypto.randomBytes(n), (b) => A[b % 32]).join('');
const ok = (data = null) => ({ resultCd: '000', resultMsg: 'It is succeeded', resultDt: stamp(), data });
const no = (cd, msg) => ({ resultCd: cd, resultMsg: msg, resultDt: stamp(), data: null });
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

export function createFakeKra({ oscu = true } = {}) {
  const st = { devices: {}, items: {}, rcpt: {}, sales: {}, purchases: {}, stockIO: [], stockMaster: {}, imports: {}, down: false, calls: [] };
  const key = (b) => `${b.tin}|${b.bhfId}`;
  const ALIAS = { 'initializer/selectInitInfo': 'selectInitOsdcInfo', 'itemClass/selectItemsClass': 'selectItemClsList', 'items/saveItems': 'saveItem', 'stock/saveStockItems': 'insertStockIO', 'stockMaster/saveStockMaster': 'saveStockMaster', 'trnsSales/saveSales': 'saveTrnsSalesOsdc', 'code/selectCodes': 'selectCodeList', 'trnsPurchase/selectTrnsPurchaseSales': 'selectTrnsPurchaseSalesList', 'trnsPurchase/savePurchases': 'insertTrnsPurchase', 'imports/selectImportItems': 'selectImportItemList', 'imports/updateImportItems': 'updateImportItem' };
  function call(op, b = {}, headers = {}) {
    op = ALIAS[op] || op;
    st.calls.push({ op, at: Date.now(), body: b });
    if (st.down) throw Object.assign(new Error('KRA sandbox unreachable (simulated)'), { code: 'ECONNREFUSED' });
    if (!/^[AP]\d{9}[A-Z]$/.test(b.tin || '') || !/^\d{2}$/.test(b.bhfId || '')) return no('910', 'Request parameter error: tin/bhfId');
    const dev = st.devices[key(b)];
    if (op === 'selectInitOsdcInfo') {
      if (!b.dvcSrlNo) return no('910', 'Request parameter error: dvcSrlNo');
      if (dev && dev.dvcSrlNo !== b.dvcSrlNo) return no('902', 'This device is installed');
      const d = dev || (st.devices[key(b)] = { dvcSrlNo: b.dvcSrlNo, sdcId: 'KRACU0' + String(Object.keys(st.devices).length + 1).padStart(9, '0'), mrcNo: 'WIS0' + String(Object.keys(st.devices).length + 1).padStart(7, '0'), dvcId: String(Date.now()).slice(-16), cmcKey: crypto.randomBytes(16).toString('hex') });
      return ok({ info: { tin: b.tin, taxprNm: 'SANDBOX TAXPAYER ' + b.tin, bsnsActv: 'Retail', bhfId: b.bhfId, bhfNm: b.bhfId === '00' ? 'Headquarter' : 'Branch ' + b.bhfId, bhfOpenDt: '20240101', prvncNm: 'NAIROBI CITY', dstrtNm: 'WESTLANDS', sctrNm: 'WESTLANDS', locDesc: 'Sandbox', hqYn: b.bhfId === '00' ? 'Y' : 'N', mgrNm: 'Sandbox', mgrTelNo: '0700000000', mgrEmail: 'sandbox@example.com', dvcId: d.dvcId, sdcId: d.sdcId, mrcNo: d.mrcNo, cmcKey: d.cmcKey } });
    }
    if (!dev) return no('901', 'It is not valid device');
    const cmc = b.cmcKey || headers.cmckey || headers.cmcKey;
    if (oscu && cmc !== dev.cmcKey) return no('900', 'There is no Header information');
    switch (op) {
      case 'selectItemClsList':
        return ok({ itemClsList: [{ itemClsCd: '5020230100', itemClsNm: 'Food and beverage products (sandbox list)', itemClsLvl: 4, taxTyCd: 'B', useYn: 'Y' }, { itemClsCd: '5059690800', itemClsNm: 'General merchandise (sandbox list)', itemClsLvl: 4, taxTyCd: 'B', useYn: 'Y' }, { itemClsCd: '8510150000', itemClsNm: 'Medical services (sandbox list)', itemClsLvl: 4, taxTyCd: 'A', useYn: 'Y' }] });
      case 'selectCodeList': return ok({ clsList: [] });
      case 'saveItem': {
        for (const f of ['itemCd', 'itemClsCd', 'itemTyCd', 'itemNm', 'orgnNatCd', 'pkgUnitCd', 'qtyUnitCd', 'taxTyCd', 'dftPrc', 'isrcAplcbYn', 'useYn', 'regrId', 'regrNm']) if (b[f] == null || b[f] === '') return no('910', 'Request parameter error: ' + f);
        if (!/^KE[123][A-Z]{2}[A-Z0-9]{1,3}\d{7}$/.test(b.itemCd)) return no('910', 'Request parameter error: itemCd format');
        if (!'ABCDE'.includes(b.taxTyCd)) return no('910', 'Request parameter error: taxTyCd');
        st.items[key(b) + '|' + b.itemCd] = b;
        return ok(null);
      }
      case 'insertStockIO': {
        for (const it of b.itemList || []) if (!st.items[key(b) + '|' + it.itemCd]) return no('910', 'Unknown itemCd ' + it.itemCd);
        st.stockIO.push(b);
        return ok(null);
      }
      case 'saveStockMaster':
        if (!st.items[key(b) + '|' + b.itemCd]) return no('910', 'Unknown itemCd ' + b.itemCd);
        st.stockMaster[key(b) + '|' + b.itemCd] = b.rsdQty; return ok(null);
      case 'saveTrnsSalesOsdc': {
        for (const f of ['trdInvcNo', 'invcNo', 'rcptTyCd', 'salesSttsCd', 'cfmDt', 'salesDt', 'totItemCnt', 'totTaxblAmt', 'totTaxAmt', 'totAmt', 'prchrAcptcYn', 'regrId', 'regrNm', 'receipt', 'itemList']) if (b[f] == null) return no('910', 'Request parameter error: ' + f);
        if (!/^\d{14}$/.test(b.cfmDt) || !/^\d{8}$/.test(b.salesDt)) return no('910', 'Request parameter error: date format');
        if (!['S', 'R'].includes(b.rcptTyCd)) return no('910', 'Request parameter error: rcptTyCd');
        if (b.rcptTyCd === 'R' && !(b.orgInvcNo > 0 && st.sales[key(b) + '|' + b.orgInvcNo])) return no('910', 'Request parameter error: orgInvcNo');
        if (b.itemList.length !== b.totItemCnt) return no('910', 'Request parameter error: totItemCnt');
        let tx = 0, tt = 0;
        for (const it of b.itemList) {
          if (!st.items[key(b) + '|' + it.itemCd]) return no('910', 'Unknown itemCd ' + it.itemCd);
          if (!near(it.splyAmt - it.dcAmt, it.taxblAmt)) return no('910', `Line ${it.itemSeq}: splyAmt − dcAmt ≠ taxblAmt`);
          tx += it.taxblAmt; tt += it.taxAmt;
        }
        const sumBy = ['A', 'B', 'C', 'D', 'E'].reduce((s, c) => s + Number(b['taxblAmt' + c] || 0), 0);
        if (!near(tx, b.totTaxblAmt) || !near(sumBy, b.totTaxblAmt) || !near(tt, b.totTaxAmt)) return no('910', 'Request parameter error: totals do not add up');
        const k = key(b) + '|' + b.invcNo;
        if (st.sales[k]) return no('994', 'There is an overlapped Data');
        const r = st.rcpt[key(b)] || (st.rcpt[key(b)] = { cur: 0, tot: 0 });
        r.cur++; r.tot++;
        const data = { curRcptNo: r.cur, totRcptNo: r.tot, intrlData: rnd(26), rcptSign: rnd(16), sdcDateTime: stamp() };
        st.sales[k] = { req: b, res: data };
        return ok(data);
      }
      case 'selectTrnsPurchaseSalesList': {
        // two invoices that a VAT-registered wholesaler issued to this PIN through eTIMS (fixed sandbox data)
        if (!/^\d{14}$/.test(b.lastReqDt || '')) return no('910', 'Request parameter error: lastReqDt');
        const mk = (n, items) => ({ spplrTin: 'P000111222A', spplrNm: 'SANDBOX WHOLESALERS LTD', spplrBhfId: '00', spplrInvcNo: n, rcptTyCd: 'S', pmtTyCd: '02', cfmDt: '20261220093000', salesDt: '20261220', stockRlsDt: '20261220093000',
          totItemCnt: items.length, totTaxblAmt: items.reduce((a, x) => a + x.taxblAmt, 0), totTaxAmt: items.reduce((a, x) => a + x.taxAmt, 0), totAmt: items.reduce((a, x) => a + x.totAmt, 0), remark: null, itemList: items });
        const li = (seq, nm, bcd, qty, prc, tx = 'B') => { const amt = Math.round(qty * prc * 100) / 100; const tax = tx === 'B' ? Math.round((amt * 16 / 116) * 100) / 100 : 0; return { itemSeq: seq, itemCd: 'KE2NTU000' + String(seq).padStart(4, '0'), itemClsCd: '5020230100', itemNm: nm, bcd, pkgUnitCd: 'NT', pkg: qty, qtyUnitCd: 'U', qty, prc, splyAmt: amt, dcRt: 0, dcAmt: 0, taxTyCd: tx, taxblAmt: amt, taxAmt: tax, totAmt: amt }; };
        const list = [mk(4101, [li(1, 'Brookside Milk 500ml', '6161100410019', 24, 52), li(2, 'Kabras Sugar 1kg', '6164001410022', 10, 150)]), mk(4102, [li(1, 'Sandbox Unknown Item 1L', null, 6, 90)])];
        const left = list.filter((p) => !st.purchases[key(b) + '|S|' + p.spplrTin + '|' + p.spplrInvcNo]);
        return left.length ? ok({ saleList: left }) : no('001', 'There is no search result');
      }
      case 'insertTrnsPurchase': {
        for (const f of ['invcNo', 'regTyCd', 'pchsTyCd', 'rcptTyCd', 'pmtTyCd', 'pchsSttsCd', 'cfmDt', 'pchsDt', 'totItemCnt', 'totTaxblAmt', 'totTaxAmt', 'totAmt', 'regrId', 'regrNm', 'itemList']) if (b[f] == null) return no('910', 'Request parameter error: ' + f);
        if (!['P', 'R'].includes(b.rcptTyCd) || !['A', 'M'].includes(b.regTyCd)) return no('910', 'Request parameter error: rcptTyCd/regTyCd');
        if (!/^\d{14}$/.test(b.cfmDt) || !/^\d{8}$/.test(b.pchsDt)) return no('910', 'Request parameter error: date format');
        if (b.regTyCd === 'A' && !(b.spplrTin && b.spplrInvcNo)) return no('910', 'Request parameter error: spplrTin/spplrInvcNo');
        if (b.itemList.length !== b.totItemCnt) return no('910', 'Request parameter error: totItemCnt');
        let tx = 0;
        for (const it of b.itemList) { if (!st.items[key(b) + '|' + it.itemCd]) return no('910', 'Unknown itemCd ' + it.itemCd); tx += it.taxblAmt; }
        const sumBy = ['A', 'B', 'C', 'D', 'E'].reduce((s, c) => s + Number(b['taxblAmt' + c] || 0), 0);
        if (!near(tx, b.totTaxblAmt) || !near(sumBy, b.totTaxblAmt)) return no('910', 'Request parameter error: totals do not add up');
        const k = key(b) + '|P|' + b.invcNo;
        if (st.purchases[k]) return no('994', 'There is an overlapped Data');
        st.purchases[k] = b;
        if (b.regTyCd === 'A') st.purchases[key(b) + '|S|' + b.spplrTin + '|' + b.spplrInvcNo] = b;
        return ok(null);
      }
      case 'selectImportItemList': {
        if (!/^\d{14}$/.test(b.lastReqDt || '')) return no('910', 'Request parameter error: lastReqDt');
        const list = [
          { taskCd: '2239078', dclDe: '20261218', itemSeq: 1, dclNo: 'C3460-2026-MSA', hsCd: '20055900000', itemNm: 'BAKED BEANS 420G', imptItemsttsCd: '2', orgnNatCd: 'ZA', exptNatCd: 'ZA', pkg: 50, pkgUnitCd: 'CT', qty: 1200, qtyUnitCd: 'U', totWt: 540, netWt: 504, spplrNm: 'SANDBOX FOODS SA', agntNm: 'SANDBOX CLEARING LTD', invcFcurAmt: 1200, invcFcurCd: 'USD', invcFcurExcrt: 129.5 },
          { taskCd: '2239078', dclDe: '20261218', itemSeq: 2, dclNo: 'C3460-2026-MSA', hsCd: '19053100000', itemNm: 'BISCUITS ASSORTED 200G', imptItemsttsCd: '2', orgnNatCd: 'ZA', exptNatCd: 'ZA', pkg: 20, pkgUnitCd: 'CT', qty: 480, qtyUnitCd: 'U', totWt: 110, netWt: 96, spplrNm: 'SANDBOX FOODS SA', agntNm: 'SANDBOX CLEARING LTD', invcFcurAmt: 380, invcFcurCd: 'USD', invcFcurExcrt: 129.5 }
        ].filter((it) => !st.imports[key(b) + '|' + it.taskCd + '|' + it.itemSeq]);
        return list.length ? ok({ itemList: list }) : no('001', 'There is no search result');
      }
      case 'updateImportItem': {
        for (const f of ['taskCd', 'dclDe', 'itemSeq', 'hsCd', 'imptItemSttsCd', 'modrId', 'modrNm']) if (b[f] == null || b[f] === '') return no('910', 'Request parameter error: ' + f);
        if (!['3', '4'].includes(b.imptItemSttsCd)) return no('910', 'Request parameter error: imptItemSttsCd');
        if (b.imptItemSttsCd === '3' && !(b.itemCd && st.items[key(b) + '|' + b.itemCd] && b.itemClsCd)) return no('910', 'Request parameter error: itemCd/itemClsCd');
        st.imports[key(b) + '|' + b.taskCd + '|' + b.itemSeq] = b;
        return ok(null);
      }
      default: return no('912', 'There is a request Method error.');
    }
  }
  return { call, state: st };
}

// --- HTTP mode (PHP proxy and Local Bridge tests) ---
export function fakeKraServer(kra) {
  return http.createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    const path = req.url.split('?')[0].replace(/^\/(etims-api\/)?/, '');
    let out;
    try { out = kra.call(path, s ? JSON.parse(s) : {}, req.headers); } catch (e) { res.writeHead(503); return res.end(String(e.message)); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out));
  });
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const port = +(args[args.indexOf('--port') + 1] || 8089) || 8089;
  const kra = createFakeKra({ oscu: !args.includes('--vscu') });
  http.createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    const path = req.url.split('?')[0].replace(/^\/(etims-api\/)?/, '');
    if (path === '__state') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ calls: kra.state.calls.map((c) => c.op), items: Object.keys(kra.state.items).length, sales: Object.keys(kra.state.sales).length })); }
    let out;
    try { out = kra.call(path, s ? JSON.parse(s) : {}, req.headers); } catch (e) { res.writeHead(503); return res.end(String(e.message)); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out));
  }).listen(port, '127.0.0.1', () => console.log(`fake KRA eTIMS sandbox on http://127.0.0.1:${port}/etims-api/`));
}
