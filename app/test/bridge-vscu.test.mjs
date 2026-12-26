// Pentarch Local Bridge → VSCU: the bridge forwards eTIMS calls to a VSCU on the LAN (here the fake KRA in VSCU mode,
// which accepts the VSCU paths of the VSCU Specification v2.0) and refuses targets outside the private network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridge } from '../../tools/local-bridge/bridge.mjs';
import { createFakeKra, fakeKraServer } from '../dev/fake-kra.mjs';
import { OPS, itemPayload, salePayload } from '../src/lib/etims.js';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
test('VSCU through the bridge: init, saveItems, saveSales; public targets refused', async () => {
  const kra = createFakeKra({ oscu: false });
  const vscu = fakeKraServer(kra); const vscuPort = await listen(vscu);
  const bridge = createBridge(); const bp = await listen(bridge);
  const call = (path, body, target = `http://127.0.0.1:${vscuPort}`) => fetch(`http://127.0.0.1:${bp}/vscu?target=${encodeURIComponent(target)}&path=${encodeURIComponent(path)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const cfg = { tin: 'P051234567K', bhf_id: '00', default_cls: '5020230100' };
  const init = await call(OPS.init.vscu, { tin: cfg.tin, bhfId: '00', dvcSrlNo: 'VSCU-1' });
  assert.equal(init.resultCd, '000');
  const p = { id: 'p1', name: 'Bamburi Cement 50kg', type: 'stock', unit: 'bag', price: 82000, tax: 'B', etims: { item_cd: 'KE2NTBG1000001' } };
  assert.equal((await call(OPS.saveItem.vscu, itemPayload(p, cfg))).resultCd, '000');
  const sale = { id: 's', no: 'NKR1-000001', created_at: Date.now(), lines: [{ product_id: 'p1', name: p.name, qty: 10, unit: 'bag', price: 82000, total: 820000, tax: 'B', tax_amount: 113103 }], payments: [{ method: 'credit', amount: 820000 }] };
  const r = await call(OPS.sale.vscu, salePayload(sale, cfg, { codes: new Map([['p1', p.etims.item_cd]]), cls: () => cfg.default_cls }));
  assert.equal(r.resultCd, '000', r.resultMsg); assert.equal(r.data.rcptSign.length, 16);
  const bad = await call(OPS.sale.vscu, {}, 'http://93.184.216.34:8088');
  assert.equal(bad.ok, false);
  bridge.close(); vscu.close(); bridge.closeAllConnections?.(); vscu.closeAllConnections?.();
});
