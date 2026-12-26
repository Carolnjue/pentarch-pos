// Settings → KRA eTIMS (sandbox): connect the till to KRA through OSCU (Pentarch Cloud) or a VSCU on the shop's network,
// initialise the device, choose the default item classification, and watch / retry the submission queue.
import { useEffect, useState } from 'preact/hooks';
import { Btn, Input, Switch, Seg, Icon, Badge } from '../../../ui/kit.jsx';
import { toast } from '../../../ui/overlay.jsx';
import { Panel, Row } from './general.jsx';
import { on } from '../../../lib/bus.js';
import { getMeta } from '../../../db/index.js';
import { saveBusiness } from '../../../auth/session.js';
import * as S from '../../../state.js';
import { t, tn } from '../../../i18n/index.js';
import { initialise, processQueue, pending, retryDoc, send, cfg } from '../../../core/etims.js';
import { relTime } from '../../../lib/util.js';

export default function EtimsPanel() {
  const c = cfg();
  const b = S.business.value;
  const [f, setF] = useState({ mode: c.mode || 'off', tin: c.tin || b.kra_pin || '', bhf_id: c.bhf_id || '00', dvc_srl_no: c.dvc_srl_no || '', vscu_url: c.vscu_url || 'http://127.0.0.1:8088', bridge_url: c.bridge_url || 'http://127.0.0.1:9101', default_cls: c.default_cls || '', strict: !!c.strict });
  const set = (p) => setF({ ...f, ...p });
  const [busy, setBusy] = useState('');
  const [q, setQ] = useState(null);
  const [last, setLast] = useState(null);
  const [classes, setClasses] = useState([]);
  const refresh = async () => { setQ(await pending()); setLast(await getMeta('etims_last_run')); };
  useEffect(() => { refresh(); return on('etims', () => refresh()); }, []);
  const pinOk = /^[AP]\d{9}[A-Z]$/i.test(f.tin);

  const init = async () => {
    if (!pinOk) return toast.error(t('KRA PIN looks wrong — e.g. P051234567K'));
    if (!f.dvc_srl_no.trim()) return toast.error(t('Enter the device serial number KRA approved for this till'));
    setBusy('init');
    try {
      const r = await initialise({ mode: f.mode, tin: f.tin.toUpperCase(), bhf_id: f.bhf_id, dvc_srl_no: f.dvc_srl_no.trim(), vscu_url: f.vscu_url, bridge_url: f.bridge_url });
      toast(t('eTIMS device ready: CU {id}', { id: r.sdc_id || '—' }), { icon: 'check' });
    } catch (e) { toast.error(t('KRA did not accept the device: {e}', { e: e.message || e })); }
    setBusy('');
  };
  const saveOpts = async () => { await saveBusiness({ settings: { etims: { ...cfg(), default_cls: f.default_cls.trim(), strict: f.strict, ...(f.mode === 'off' ? { mode: 'off' } : {}) } } }, 'settings.etims'); toast(t('Saved')); };
  const loadClasses = async () => {
    setBusy('cls');
    try {
      const r = await send('itemClasses', { tin: c.tin, bhfId: c.bhf_id, lastReqDt: '20200101000000' });
      const list = (r.data?.itemClsList || []).filter((x) => x.useYn !== 'N' && x.itemClsLvl >= 3);
      setClasses(list.slice(0, 4000));
      toast(tn(list.length, '{n} classification loaded', '{n} classifications loaded'));
    } catch (e) { toast.error(e.message || String(e)); }
    setBusy('');
  };
  const runNow = async () => { setBusy('run'); const r = await processQueue({ force: true }); setBusy(''); toast(t('Signed {a}, waiting {b}, failed {c}', { a: r.signed, b: r.waiting, c: r.failed })); };
  const ready = !!c.initialised_at && ['oscu', 'vscu'].includes(c.mode);
  const errs = q ? [...q.sales.map((d) => ({ ...d, _e: 'sales' })), ...q.returns.map((d) => ({ ...d, _e: 'returns' })), ...(q.purchases || []).map((d) => ({ ...d, _e: 'goods_received' }))].filter((d) => d.etims.status === 'error') : [];
  const waiting = q ? q.sales.length + q.returns.length + (q.voids?.length || 0) + (q.purchases?.length || 0) : 0;

  return (
    <div class="col gap-l">
      <Panel title={t('KRA eTIMS')} sub={t('Sends every sale to KRA and prints the signed CU invoice number, receipt signature and QR code.')}
        extra={<Badge tone="warn">{t('Sandbox')}</Badge>}>
        <div class="callout warn mb"><Icon name="info" size={18} /><div class="small">
          <b>{t('Sandbox: KRA eTIMS test server')}</b><br />
          {t('Pentarch POS connects to KRA’s eTIMS sandbox until it passes KRA’s system certification. Signed receipts print “TRAINING — THIS IS NOT AN OFFICIAL RECEIPT”. Do not use sandbox receipts as tax invoices.')}
        </div></div>
        {S.isDemo.value && <div class="callout mb"><Icon name="info" size={18} /><span class="small">{t('The demo does not connect to KRA. Start a trial to connect a real KRA PIN to the sandbox.')}</span></div>}
        <Row title={t('Connection')} sub={f.mode === 'oscu' ? t('Online SCU: the till talks to KRA through Pentarch Cloud. Needs internet; sales queue while offline.') : f.mode === 'vscu' ? t('Virtual SCU on your network (KRA’s VSCU program), reached through the Pentarch Local Bridge.') : t('Not connected')}>
          <Seg value={f.mode} onValue={(v) => { set({ mode: v }); if (v === 'off' && c.mode && c.mode !== 'off') saveBusiness({ settings: { etims: { ...cfg(), mode: 'off' } } }, 'settings.etims'); }} options={[{ value: 'off', label: t('Off') }, { value: 'oscu', label: 'OSCU' }, { value: 'vscu', label: 'VSCU' }]} />
        </Row>
        {f.mode !== 'off' && <>
          <div class="form-grid mt">
            <Input label={t('KRA PIN')} value={f.tin} onValue={(v) => set({ tin: v.toUpperCase() })} inputClass="mono" placeholder="P051234567K" error={f.tin && !pinOk ? t('Format: letter, 9 digits, letter') : ''} />
            <Input label={t('Branch ID (bhfId)')} value={f.bhf_id} onValue={(v) => set({ bhf_id: v.replace(/\D/g, '').slice(0, 2) })} inputClass="mono" hint={t('00 for the head office')} />
            <Input label={t('Device serial number')} value={f.dvc_srl_no} onValue={(v) => set({ dvc_srl_no: v })} inputClass="mono" hint={t('As approved by KRA for this till')} />
            {f.mode === 'vscu' && <Input label={t('VSCU address')} value={f.vscu_url} onValue={(v) => set({ vscu_url: v })} inputClass="mono" hint="http://192.168.1.20:8088" />}
            {f.mode === 'vscu' && <Input label={t('Pentarch Local Bridge')} value={f.bridge_url} onValue={(v) => set({ bridge_url: v })} inputClass="mono" hint="http://127.0.0.1:9101" />}
          </div>
          <div class="row wrap gap-s mt">
            <Btn variant="primary" icon="link" onClick={init} disabled={busy === 'init' || S.isDemo.value}>{busy === 'init' ? t('Connecting to KRA…') : ready ? t('Initialise again') : t('Initialise device')}</Btn>
            {ready && <span class="small mute">{t('Ready since {when}', { when: relTime(c.initialised_at, t) })} · CU <b class="mono">{c.sdc_id || '—'}</b>{c.mrc_no ? <> · MRC <span class="mono">{c.mrc_no}</span></> : null}{c.taxpayer_name ? ' · ' + c.taxpayer_name : ''}</span>}
          </div>
        </>}
      </Panel>

      {f.mode !== 'off' && (
        <Panel title={t('Items and printing')} onSave={saveOpts}>
          <Row title={t('Default item classification')} sub={t('KRA classification code used for products that have none of their own.')}>
            <div class="row gap-s">
              <input class="input mono" style={{ width: '160px' }} list="etims-cls" value={f.default_cls} aria-label={t('Item classification code')} onInput={(e) => set({ default_cls: e.target.value.replace(/\D/g, '').slice(0, 10) })} />
              <datalist id="etims-cls">{classes.map((x) => <option value={x.itemClsCd}>{x.itemClsNm}</option>)}</datalist>
              <Btn size="sm" onClick={loadClasses} disabled={!ready || busy === 'cls'}>{t('Load from KRA')}</Btn>
            </div>
          </Row>
          <Row title={t('Print only after KRA signs')} sub={t('Required by KRA in production: the receipt waits for the signature. When off, sales queue and the signed receipt can be reprinted.')}><Switch checked={f.strict} onChange={(v) => set({ strict: v })} /></Row>
        </Panel>
      )}

      {ready && (
        <Panel title={t('Submission queue')} extra={<Btn size="sm" icon="refresh" onClick={runNow} disabled={busy === 'run'}>{t('Send now')}</Btn>}>
          <div class="row wrap gap-l">
            <div><div class="small mute">{t('Waiting')}</div><div class="big-num">{waiting}</div></div>
            <div><div class="small mute">{t('Need attention')}</div><div class="big-num" style={{ color: errs.length ? 'var(--coral-d)' : undefined }}>{errs.length}</div></div>
            <div><div class="small mute">{t('Last run')}</div><div class="small">{last?.at ? relTime(last.at, t) + ' · ' + t('signed {n}', { n: last.signed }) : '—'}</div></div>
          </div>
          {errs.length > 0 && <div class="card mt">{errs.slice(0, 20).map((d) => (
            <div class="list-item"><div class="grow"><b class="mono">{d.no || d.sale_no || d.id.slice(-8)}</b><div class="small" style={{ color: 'var(--coral-d)' }}>{d.etims.last_code} · {d.etims.last_error}</div></div>
              <Btn size="sm" onClick={async () => { await retryDoc(d._e, d.id); refresh(); }}>{t('Retry')}</Btn></div>
          ))}</div>}
          <div class="row wrap gap-s mt">
            <a class="btn sm" href="#/reports/etims-x"><Icon name="receipt" size={16} />{t('Daily report (X / Z)')}</a>
            <a class="btn sm" href="#/reports/etims-recon"><Icon name="check" size={16} />{t('Reconcile with KRA')}</a>
            <a class="btn sm" href="#/purchasing/kra"><Icon name="truck" size={16} />{t('Supplier invoices and imports')}</a>
          </div>
        </Panel>
      )}
    </div>
  );
}
