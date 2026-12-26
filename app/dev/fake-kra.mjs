// Fake KRA eTIMS sandbox — for development and tests ONLY. It is not KRA and signs nothing real.
// Implements the request/response shapes of the OSCU Specification v2.0 (selectInitOsdcInfo, selectItemClsList, saveItem,
// insertStockIO, saveStockMaster, saveTrnsSalesOsdc) with the checks a real server performs on our payloads:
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
  const st = { devices: {}, items: {}, rcpt: {}, sales: {}, stockIO: [], stockMaster: {}, down: false, calls: [] };
  const key = (b) => `${b.tin}|${b.bhfId}`;
  const ALIAS = { 'initializer/selectInitInfo': 'selectInitOsdcInfo', 'itemClass/selectItemsClass': 'selectItemClsList', 'items/saveItems': 'saveItem', 'stock/saveStockItems': 'insertStockIO', 'stockMaster/saveStockMaster': 'saveStockMaster', 'trnsSales/saveSales': 'saveTrnsSalesOsdc', 'code/selectCodes': 'selectCodeList' };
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
