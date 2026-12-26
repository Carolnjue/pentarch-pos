// The Sell screen — fastest path to a sale. Scan anywhere, search, quick keys, cart, pay.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cart, selKey, totals, initCart, addProduct, setQty, removeLine as rawRemove, clearCart, setCustomer, setWholesale, setNote, updateLine, restoreCart } from './cart.js';

/** Remove a line with an Undo toast. */
function removeLine(key) {
  const snap = cart.value;
  const l = snap.lines.find((x) => x.key === key);
  if (rawRemove(key) === false) return; // a module guard took over (e.g. item already sent to the kitchen)
  if (l) toast(t('{name} removed', { name: l.name }), { icon: 'trash', action: { label: t('Undo'), fn: () => restoreCart(snap) } });
}
import { catalog, levels, searchProducts, popularity, stockOf } from '../../db/catalog.js';
import { parseScaleBarcode, parseReceiptQr } from '../../lib/barcode.js';
import { money, kes } from '../../lib/money.js';
import { on } from '../../lib/bus.js';
import { beep } from '../../lib/sound.js';
import { cls, prettyPhone, dayKey } from '../../lib/util.js';
import { batchBalances } from '../../db/stock.js';
import { Icon, Btn, Kbd, Badge, Avatar } from '../../ui/kit.jsx';
import { toast, confirm, hasModal, modals, Dropdown, promptText } from '../../ui/overlay.jsx';
import { openCameraScanner } from '../../ui/camera.jsx';
import { pickProduct } from '../products/picker.jsx';
import { saveBusiness } from '../../auth/session.js';
import { navigate } from '../../router.js';
import { can } from '../../auth/permissions.js';
import { requirePerm } from '../../auth/override.jsx';
import { licenceState } from '../../auth/session.js';
import { holdCart, openDrawer } from '../../core/sales.js';
import { db } from '../../db/index.js';
import { audit, saveMany } from '../../db/repo.js';
import * as S from '../../state.js';
import { t, tn } from '../../i18n/index.js';
import { pickCustomer, editLine, editCartDiscount, recallHeld, pickVariant, askQty, pickModifiers, pickSerial, askHoldName, priceCheck } from './dialogs.jsx';
import { openTender } from './Tender.jsx';
import { StartCatalog } from '../products/StartCatalog.jsx';
import { openShiftDialog } from '../shifts/dialogs.jsx';
import { startTour, SELL_TOUR } from '../../ui/tour.jsx';
import { sellExtensions } from '../index.js';

const GRID_LIMIT = 240;
const VIEW_KEY = 'ppos.sell.view';
const MULT_RE = /^(\d{1,4}(?:\.\d{1,3})?)\s*[*x×]$/i;
const finePointer = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches && window.innerWidth > 720;

/** Quick keys = the owner's own ordered list (settings.quick_keys); falls back to products marked favourite. */
export function quickKeyIds(cat, st) {
  const ids = (st.quick_keys || []).filter((id) => { const p = cat.byId.get(id); return p && p.active !== false && !p.deleted; });
  if (ids.length || st.quick_keys?.length) return ids;
  return cat.products.filter((p) => p.favourite && p.active !== false && !p.parent_id).map((p) => p.id);
}

/** Quick-key pages: settings.quick_key_pages [{id, name, ids}]; a shop without pages has one page built from quick_keys. */
export function quickKeyPages(cat, st) {
  const ok = (id) => { const p = cat.byId.get(id); return p && p.active !== false && !p.deleted; };
  if (Array.isArray(st.quick_key_pages) && st.quick_key_pages.length) return st.quick_key_pages.map((pg) => ({ ...pg, ids: (pg.ids || []).filter(ok) }));
  return [{ id: 'main', name: '', ids: quickKeyIds(cat, st) }];
}

export default function SellPage() {
  initCart();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [tab, setTab] = useState(null);
  const [flash, setFlash] = useState(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [heldN, setHeldN] = useState(0);
  const [mult, setMult] = useState(null);
  const [view, setViewState] = useState(() => localStorage.getItem(VIEW_KEY) || 'tiles');
  const [editQk, setEditQk] = useState(false);
  const setView = (v) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch {} };
  const searchRef = useRef();
  // give the search box focus back — but never take it from a window the cashier has just opened (F9, F7, a PIN…)
  const focusSearch = () => { if (!hasModal()) searchRef.current?.focus(); };
  const multRef = useRef(null); multRef.current = mult;
  const cat = catalog.value;
  const st = S.settings.value;
  const c = cart.value;
  const calc = totals.value;

  // quick keys (owner-arranged) open first when there are enough of them
  const qkPages = useMemo(() => quickKeyPages(cat, st), [cat.version, st.quick_keys, st.quick_key_pages]);
  const [qkPageI, setQkPage] = useState(0);
  const pageI = Math.min(qkPageI, qkPages.length - 1);
  const qkIds = qkPages[pageI].ids;
  const qkTotal = qkPages.reduce((n, pg) => n + pg.ids.length, 0);
  const favs = useMemo(() => qkIds.map((id) => cat.byId.get(id)).filter(Boolean), [qkIds, cat.version]);
  const pageName = (pg, i) => pg.name || (qkPages.length > 1 ? t('Page {n}', { n: i + 1 }) : t('Quick keys'));
  const curTab = tab ?? (qkTotal >= 8 ? 'fav' : 'all');
  // only show category tabs that have something to sell
  const catCount = useMemo(() => { const m = new Map(); for (const p of cat.products) if (!p.parent_id && p.active !== false) m.set(p.category_id, (m.get(p.category_id) || 0) + 1); return m; }, [cat.version]);
  const qtyPrefix = /^(\d+(?:\.\d+)?)\s*[*x×]\s*(.*)$/i.exec(q);
  const query = qtyPrefix ? qtyPrefix[2] : q;
  const results = useMemo(() => (query.trim() ? searchProducts(query, 40) : []), [query, cat.version]);
  useEffect(() => setHi(0), [q]);
  const refreshHeld = () => db().orders.where('status').equals('open').filter((o) => o.kind === 'held' && !o.deleted).count().then(setHeldN);
  useEffect(() => { refreshHeld(); return on('change', (e) => e === 'orders' && refreshHeld()); }, []);

  const grid = useMemo(() => {
    let list;
    if (curTab === 'fav') list = favs;
    else if (curTab === 'top') list = cat.products.filter((p) => !p.parent_id && p.active !== false).sort((a, b) => popularity(b.id) - popularity(a.id)).slice(0, 40);
    else list = cat.products.filter((p) => !p.parent_id && p.active !== false && (curTab === 'all' || p.category_id === curTab));
    if (curTab !== 'top' && curTab !== 'fav') list = list.slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name));
    return list;
  }, [curTab, cat.version, favs]);

  /* ---------- adding ---------- */
  async function addFlow(p, opts = {}) {
    if (!p) return;
    if (p.active === false) return toast.error(t('{name} is inactive', { name: p.name }));
    if (p.has_variants) { const v = await pickVariant(p); if (!v) return; p = v; }
    const m = multRef.current;
    let qty = opts.qty ?? (m ? m : qtyPrefix ? parseFloat(qtyPrefix[1]) : 1);
    if (m && opts.uom == null && opts.qty == null) { /* multiplier also skips the weight pad: 2.5* then tap = 2.5 kg */ }
    const weighed = p.type === 'weight' || ['kg', 'g', 'l', 'ml', 'm'].includes(p.unit);
    if (weighed && opts.qty == null && !qtyPrefix && !m && !opts.uom) { const w = await askQty(p); if (!w) return; qty = w; }
    let price = opts.price;
    if (price == null && p.allow_price_edit && !p.price) { const pr = await askQty(p, { title: t('Price for {name}', { name: p.name }), price: true }); if (!pr) return; price = pr; }
    let modifiers = [], note = '';
    if (p.modifiers_group_ids?.length) {
      const groups = (await db().modifier_groups.bulkGet(p.modifiers_group_ids)).filter(Boolean);
      if (groups.length) { const r = await pickModifiers(p, groups); if (!r) return; modifiers = r.modifiers; note = r.note; }
    }
    let serial = opts.serial || '';
    if (p.track_serials && !serial && S.modulesOn.value.serials !== false) { serial = await pickSerial(p); if (!serial) return; qty = 1; }
    // pharmacies, agrovets: never sell an expired batch; show the batch the sale will take (first expiry first out)
    let batchHint = null;
    if (p.track_batches && S.modulesOn.value.batches !== false) {
      const today = dayKey(Date.now());
      const bal = await batchBalances(p.id, S.branch.value?.id);
      const good = bal.filter((b) => !b.expiry || b.expiry >= today);
      const expired = bal.filter((b) => b.expiry && b.expiry < today);
      const goodQty = good.reduce((s, b) => s + b.qty, 0);
      const inCartB = cart.value.lines.filter((l) => l.product_id === p.id).reduce((s, l) => s + l.qty * (l.factor || 1), 0);
      if (expired.length && goodQty < inCartB + qty * (opts.uom?.factor || 1) - 1e-9) {
        if (st.sound_on_scan) beep('error');
        return toast.error(goodQty > 0
          ? t('Only {n} of {name} is within its expiry date. Expired batch {b} ({d}) cannot be sold.', { n: goodQty, name: p.name, b: expired[0].batch_no, d: expired[0].expiry })
          : t('All {name} in stock has expired (batch {b}, {d}). It cannot be sold — write it off in Stock → Adjustments → Expired.', { name: p.name, b: expired[0].batch_no, d: expired[0].expiry }));
      }
      if (good[0]) batchHint = { batch_no: good[0].batch_no, expiry: good[0].expiry };
    }
    if (p.track_stock && !st.allow_negative_stock) {
      const inCart = cart.value.lines.filter((l) => l.product_id === p.id).reduce((s, l) => s + l.qty * (l.factor || 1), 0);
      const need = inCart + qty * (opts.uom?.factor || 1);
      if (need > stockOf(p.id) + 1e-9) {
        const ok = await requirePerm('sell.negative_stock', t('Sell {name} with only {n} in stock', { name: p.name, n: stockOf(p.id) }));
        if (!ok) return;
      }
    }
    const key = addProduct(p, { qty, uom: opts.uom, price, modifiers, note, serial, priceOverride: false });
    if (batchHint) updateLine(key, { batch_hint: batchHint });
    for (const x of sellExtensions()) x.afterAdd?.(key, p);
    if (st.sound_on_scan) beep('scan');
    setFlash(p.id + ':' + Date.now());
    setQ(''); setMult(null);
    if (finePointer()) setTimeout(focusSearch, 0);
  }
  async function camera() {
    if (hasModal()) return;
    await openCameraScanner({ continuous: true, onCode: (code) => addRef.current.handleCode(code) });
    if (finePointer()) focusSearch();
  }
  async function askMult() {
    const v = await promptText({ title: t('Quantity for the next item'), label: t('Quantity'), type: 'number', value: mult ? String(mult) : '', ok: t('Set'), hint: t('Then scan or tap the product. Shortcut: type 3* in the search box.') });
    const n = parseFloat(v);
    if (v != null) setMult(n > 0 ? n : null);
    focusSearch();
  }
  async function savePages(pages) {
    const clean = pages.map((pg) => ({ id: pg.id, name: pg.name || '', ids: pg.ids }));
    const all = new Set(clean.flatMap((pg) => pg.ids));
    await saveBusiness({ settings: { quick_key_pages: clean, quick_keys: [...all] } }, 'settings.quick_keys');
    // keep the product's own "Quick key" switch (and the star in Products) telling the truth
    const flip = catalog.value.products.filter((p) => !p.parent_id && !!p.favourite !== all.has(p.id));
    if (flip.length) await saveMany('products', flip.map((p) => ({ ...p, favourite: all.has(p.id) })), { silent: false });
  }
  const saveQuickKeys = (ids) => savePages(qkPages.map((pg, i) => (i === pageI ? { ...pg, ids } : pg)));
  async function addQuickKey() {
    const p = await pickProduct({ title: t('Add a quick key'), filter: (x) => !x.parent_id && !qkIds.includes(x.id) });
    if (p) await saveQuickKeys([...qkIds, p.id]);
  }
  async function addQkPage() {
    const name = await promptText({ title: t('New quick-key page'), label: t('Page name'), placeholder: t('e.g. Drinks, Bread, Airtime'), ok: t('Add page'), required: true });
    if (!name?.trim()) return;
    const pages = qkPages.map((pg, i) => (i === 0 && !pg.name ? { ...pg, name: t('Main') } : pg));
    await savePages([...pages, { id: 'pg' + Date.now().toString(36), name: name.trim(), ids: [] }]);
    setQkPage(pages.length);
  }
  async function renameQkPage() {
    const name = await promptText({ title: t('Rename page'), label: t('Page name'), value: qkPages[pageI].name || '', ok: t('Save'), required: true });
    if (name?.trim()) await savePages(qkPages.map((pg, i) => (i === pageI ? { ...pg, name: name.trim() } : pg)));
  }
  async function deleteQkPage() {
    if (qkPages.length < 2) return;
    if (!(await confirm({ title: t('Delete page “{name}”?', { name: pageName(qkPages[pageI], pageI) }), message: t('The products stay in your catalogue; only the quick keys on this page go.'), danger: true, ok: t('Delete page') }))) return;
    await savePages(qkPages.filter((_, i) => i !== pageI)); setQkPage(Math.max(0, pageI - 1));
  }
  const moveQuickKey = (id, d) => { const ids = qkIds.slice(); const i = ids.indexOf(id); const j = i + d; if (i < 0 || j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; saveQuickKeys(ids); };
  const removeQuickKey = (id) => saveQuickKeys(qkIds.filter((x) => x !== id));
  async function handleCode(raw, { prefix } = {}) {
    let code = String(raw).trim();
    if (!code) return;
    // a burst split by a busy device: the digits typed just before the gap, put back when that makes a known code
    if (prefix && !catalog.value.byCode.has(code) && catalog.value.byCode.has(prefix + code)) code = prefix + code;
    const rq = parseReceiptQr(code);
    if (rq) { const s = await db().sales.where('no').equals(rq).first(); if (s) return navigate('/sales/' + s.id); }
    const hit = catalog.value.byCode.get(code) || catalog.value.byCode.get(code.toUpperCase());
    if (hit) return addFlow(hit.product, { uom: hit.uom || null, qty: hit.uom ? (multRef.current || 1) : undefined });
    const sc = parseScaleBarcode(code, st);
    if (sc) {
      const p = catalog.value.byPlu.get(sc.plu);
      if (p) return sc.kind === 'weight' ? addFlow(p, { qty: sc.qty }) : addFlow(p, { qty: Math.round((sc.price / (p.price || 1)) * 1000) / 1000 });
    }
    if (st.sound_on_scan) beep('error');
    toast.error(t('Barcode {code} not found', { code }), can('products.edit') ? { action: { label: t('Add product'), fn: () => navigate('/products/new?barcode=' + encodeURIComponent(code)) } } : {});
  }
  const pageRef = useRef({}); pageRef.current = { go: (n) => { if (n < qkPages.length) { setTab('fav'); setQkPage(n); } } };
  const addRef = useRef({ handleCode, addFlow });
  addRef.current = { handleCode, addFlow };

  /* ---------- actions ---------- */
  async function pay(method) {
    if (!cart.value.lines.length) return toast.warn(t('Add items first'));
    const lic = licenceState();
    if (!lic.canSell) { toast.error(t('Selling is paused until the subscription is renewed.')); return navigate('/settings/licence'); }
    if (st.require_shift && !S.shift.value) { const sh = await openShiftDialog(); if (!sh) return; }
    if (!can('sell.use')) return toast.error(t('Your role cannot sell'));
    for (const x of sellExtensions()) if (x.beforePay && !(await x.beforePay())) return;
    const done = await openTender({ method });
    if (done) { setCartOpen(false); setTimeout(focusSearch, 50); }
  }
  async function hold() {
    if (!cart.value.lines.length) return recallHeld();
    for (const x of sellExtensions()) if (x.onHold && (await x.onHold())) return;
    const name = await askHoldName(cart.value.customer?.name || cart.value.heldName);
    if (!name) return;
    await holdCart({ name, lines: cart.value.lines, customer: cart.value.customer, cartDiscount: calc.cart_discount, note: cart.value.note, wholesale: cart.value.wholesale });
    clearCart();
    toast(t('Sale held as “{name}”. Recall it with F7.', { name }), { icon: 'pause' });
  }
  async function chooseCustomer() {
    const cst = await pickCustomer();
    if (cst !== undefined) setCustomer(cst);
  }
  async function clear() {
    if (!cart.value.lines.length) return;
    if (cart.value.lines.some((l) => l.sent_qty > 0)) return toast.warn(t('Some items were already sent to the kitchen. Remove them one by one or cancel the order.'));
    if (await confirm({ title: t('Clear the cart?'), message: tn(cart.value.lines.length, 'The {n} item will be removed.', 'All {n} items will be removed.', { n: cart.value.lines.length }), danger: true, ok: t('Clear cart') })) {
      const snap = cart.value;
      if (cart.value.lines.length > 2 || calc.total > 500000) await audit('cart.clear', 'sales', null, { lines: cart.value.lines.length, total: calc.total });
      clearCart();
      toast(t('Cart cleared'), { icon: 'trash', action: { label: t('Undo'), fn: () => restoreCart(snap) } });
    }
  }
  async function drawer() {
    const by = await requirePerm('sell.drawer', t('Open cash drawer'));
    if (!by) return;
    const reason = await promptText({ title: t('Open drawer'), label: t('Reason'), options: [t('Give change'), t('Check float'), t('Cash drop')], value: t('Give change'), ok: t('Open drawer') });
    if (reason == null) return;
    await openDrawer(reason);
    toast(t('Drawer opened — logged'), { icon: 'drawer' });
  }

  /* ---------- keyboard & scanner ---------- */
  useEffect(() => {
    // Scans are handled one at a time, in the order they arrive (a fast cashier can scan while the previous item is
    // still being added). A scan that arrives while a window is closing is kept for 1.5 s and added when it has closed.
    let chain = Promise.resolve();
    const run = (code, prefix) => { chain = chain.then(() => addRef.current.handleCode(code, { prefix })).catch((e) => console.error(e)); };
    const held = [];
    const offModalsQ = modals.subscribe((m) => {
      if (m.length || !held.length) return;
      const now = Date.now();
      for (const x of held.splice(0)) if (now - x.at < 1500) run(x.code, x.prefix); else x.warn();
    });
    const offScan = on('scan', (code, meta) => {
      if (hasModal()) {
        setTimeout(() => {
          if (meta?.handled || meta?.target?.closest?.('.modal, .overlay')) return;
          if (!hasModal()) { run(code, meta?.prefix); return; } // the window closed in the meantime
          // a window is open (e.g. a manager PIN): keep the scan briefly; if the window stays open, say so instead of dropping it silently
          const item = { code, prefix: meta?.prefix, at: Date.now(), warn: () => { if (S.settings.value.sound_on_scan) beep('error'); toast.warn(t('Scan not added: finish the open window first.')); } };
          held.push(item);
          setTimeout(() => { const i = held.indexOf(item); if (i >= 0) { held.splice(i, 1); item.warn(); } }, 1500);
        }, 0);
        return;
      }
      const box = searchRef.current;
      if (box && meta?.target === box) {
        // the scan landed in the search box: use the whole field (robust if the device was busy and the burst got split)
        const v = box.value.trim();
        if (v.length > code.length && v.endsWith(code)) {
          const known = (x) => catalog.value.byCode.has(x) || catalog.value.byCode.has(x.toUpperCase());
          code = [v, v.slice(-13), v.slice(-12), v.slice(-8)].find(known) || code;
        }
        const pre = /^(\d{1,4}(?:\.\d{1,3})?)\s*[*x×]/i.exec(v);
        if (pre && !multRef.current) { multRef.current = parseFloat(pre[1]); }
        box.value = ''; setQ('');
      }
      run(code, meta?.prefix);
    });
    const offAdd = on('sell:add', (id) => addRef.current.addFlow(catalog.value.byId.get(id)));
    const h = (e) => {
      if (hasModal() || S.phase.value !== 'app') return;
      const inField = /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target !== searchRef.current;
      const k = e.key;
      const sel = selKey.value;
      if (k === 'F2') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
      else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'i') { e.preventDefault(); priceCheck(); }
      else if (e.altKey && /^[1-9]$/.test(k)) { e.preventDefault(); const n = +k - 1; pageRef.current.go(n); }
      else if (k === 'F3') { e.preventDefault(); camera(); }
      else if (k === 'F4') { e.preventDefault(); pay(); }
      else if (k === 'F5' && !e.ctrlKey) { e.preventDefault(); askMult(); }
      else if (k === 'F12') { e.preventDefault(); navigate('/sales'); }
      else if (k === 'F6') { e.preventDefault(); cart.value.lines.length && editCartDiscount(); }
      else if (k === 'F7') { e.preventDefault(); recallHeld(); }
      else if (k === 'F8') { e.preventDefault(); hold(); }
      else if (k === 'F9') { e.preventDefault(); chooseCustomer(); }
      else if (k === 'F10') { e.preventDefault(); drawer(); }
      else if (k === '*' && sel && !(e.target === searchRef.current && searchRef.current.value)) { e.preventDefault(); editLine(sel); }
      else if (inField) return;
      else if (k === 'Delete' && (e.ctrlKey || e.shiftKey)) { e.preventDefault(); clear(); }
      else if (k === 'Delete' && sel) { e.preventDefault(); removeLine(sel); }
      else if ((k === '+' || k === '=') && sel && !searchRef.current?.value) { e.preventDefault(); const l = cart.value.lines.find((x) => x.key === sel); l && setQty(sel, l.qty + 1); }
      else if (k === '-' && sel && !searchRef.current?.value) { e.preventDefault(); const l = cart.value.lines.find((x) => x.key === sel); l && setQty(sel, l.qty - 1); }
      else if ((k === 'ArrowUp' || k === 'ArrowDown') && !searchRef.current?.value) {
        const ls = cart.value.lines; if (!ls.length) return;
        e.preventDefault();
        const i = ls.findIndex((x) => x.key === sel);
        selKey.value = ls[Math.max(0, Math.min(ls.length - 1, (i < 0 ? ls.length : i) + (k === 'ArrowUp' ? -1 : 1)))].key;
      }
      else if (k === 'Enter' && !e._ppScan && e.target === searchRef.current && !searchRef.current.value && cart.value.lines.length) { e.preventDefault(); pay(); }

    };
    window.addEventListener('keydown', h);
    // first focus on the search box — never while a window is open (a sync can re-mount this page under an open dialog)
    setTimeout(() => { if (window.innerWidth > 720 && !hasModal()) searchRef.current?.focus(); }, 60);
    // Always-focused search on keyboard tills: whenever focus would fall to the page (a tile, a cart line, a closed dialog),
    // bring it back to the search box so the next keystroke or wedge scan lands there. Touch devices are left alone (no pop-up keyboard).
    const refocus = () => {
      if (!finePointer() || hasModal() || S.phase.value !== 'app') return;
      const a = document.activeElement;
      if (a && a !== document.body && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.closest?.('.menu, .modal, .overlay, [role=dialog]'))) return;
      searchRef.current?.focus();
    };
    const onFocusOut = () => setTimeout(refocus, 0);
    document.addEventListener('focusout', onFocusOut);
    const offModals = modals.subscribe((m) => { if (!m.length) setTimeout(refocus, 30); });
    const tourT = setTimeout(() => startTour('sell', SELL_TOUR), 700);
    return () => { clearTimeout(tourT); offScan(); offAdd(); offModalsQ(); window.removeEventListener('keydown', h); document.removeEventListener('focusout', onFocusOut); offModals(); };
  }, []);

  const onSearchKey = (e) => {
    if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); setHi((v) => Math.min(results.length - 1, v + 1)); }
    else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); setHi((v) => Math.max(0, v - 1)); }
    else if (e.key === 'Escape') { if (q) { e.preventDefault(); e.stopPropagation(); setQ(''); } else if (mult) { e.preventDefault(); setMult(null); } }
    else if (e.key === 'Backspace' && !q && mult) { e.preventDefault(); setMult(null); }
    else if (e.key === 'Enter' && e._ppScan) { e.preventDefault(); }
    else if (e.key === 'Enter' && q.trim()) {
      e.preventDefault();
      const exact = catalog.value.byCode.get(query.trim()) || catalog.value.byCode.get(query.trim().toUpperCase());
      if (exact || /^\d{8,14}$/.test(query.trim())) { setQ(''); return handleCode(query.trim()); }
      if (results[hi]) addFlow(results[hi]);
    }
  };

  const lv = levels.value;
  const cats = cat.categories.filter((k) => catCount.get(k.id));
  const tabs = [
    ...(qkTotal || can('products.edit') ? [{ id: 'fav', label: t('Quick keys'), n: qkTotal }] : []),
    { id: 'top', label: t('Top sellers') },
    { id: 'all', label: t('All products'), n: catCount.size ? [...catCount.values()].reduce((a, b) => a + b, 0) : 0 },
    ...cats.map((k) => ({ id: k.id, label: k.name, n: catCount.get(k.id), color: k.color }))
  ];
  const curLabel = tabs.find((x) => x.id === curTab)?.label || t('All products');
  const canEditQk = can('products.edit');
  const stockLabel = (p, stq) => {
    if (!p.track_stock || p.has_variants) return null;
    const lowAt = p.reorder_level || 0;
    if (stq <= 0) return <span class="st out">{t('Out of stock')}</span>;
    if (stq <= lowAt) return <span class="st low">{t('{n} left', { n: Math.round(stq * 100) / 100 })}</span>;
    return null;
  };
  const custBtn = (
    <button class={'cust-btn' + (c.customer ? ' has' : '')} onClick={chooseCustomer} aria-label={t('Customer')}>
      <Icon name={c.customer ? 'user' : 'user-plus'} size={18} />
      <span class="grow ellipsis">{c.customer ? c.customer.name : t('Add customer')}<small>{c.customer ? prettyPhone(c.customer.phone) + (c.customer.loyalty_points ? ' · ' + tn(c.customer.loyalty_points, '{n} point', '{n} points', { n: c.customer.loyalty_points }) : '') : t('Walk-in customer')}</small></span>
      {c.customer ? <span role="button" tabIndex={0} class="btn ghost icon xs" aria-label={t('Remove customer')} onClick={(e) => { e.stopPropagation(); setCustomer(null); }}><Icon name="x" size={14} /></span> : <Kbd>F9</Kbd>}
    </button>
  );
  const FKEYS = [
    ['F2', t('Search'), () => searchRef.current?.focus()], ['F3', t('Camera'), camera], ['F5', t('Quantity'), askMult],
    ['F4', t('Pay'), () => pay()], ['F6', t('Discount'), () => c.lines.length && editCartDiscount()], ['F7', t('Recall'), recallHeld],
    ['F8', t('Hold'), hold], ['F9', t('Customer'), chooseCustomer], ...(can('sell.drawer') ? [['F10', t('Drawer'), drawer]] : []), ['F12', t('Returns'), () => navigate('/sales')], ['Ctrl I', t('Price check'), priceCheck], ['F1', t('Help'), () => import('../../shell/Shortcuts.jsx').then((m) => m.openShortcuts())]
  ];
  return (
    <div class={cls('sell', cartOpen && 'cart-open', 'view-' + view)}>
      <nav class="rail" aria-label={t('Categories')}>
        {tabs.map((x) => (
          <button class={'rail-a' + (curTab === x.id ? ' on' : '')} onClick={() => { setTab(x.id); setEditQk(false); }} aria-current={curTab === x.id ? 'true' : undefined}>
            {x.color ? <i class="sw" style={{ background: x.color }} /> : <Icon name={x.id === 'fav' ? 'grid' : x.id === 'top' ? 'zap' : 'layers'} size={15} />}
            <span class="grow cat-label">{x.label}</span>{x.n ? <span class="n">{x.n}</span> : null}
          </button>
        ))}
      </nav>
      <section class="left" aria-label={t('Products')}>
        <div class="sell-bar">
          <div class={'search' + (mult ? ' has-mult' : '')}>
            <Icon name="search" size={20} />
            {mult && <button class="mult" onClick={() => setMult(null)} title={t('Clear quantity')} aria-label={t('Quantity {n}, clear', { n: mult })}><span class="mono">{mult}</span> ×</button>}
            <input ref={searchRef} class="input" type="search" value={q} onInput={(e) => { const v = e.target.value; const mm = MULT_RE.exec(v.trim()); if (mm) { setMult(parseFloat(mm[1])); setQ(''); e.target.value = ''; } else setQ(v); }} onKeyDown={onSearchKey} autocomplete="off" spellcheck={false}
              placeholder={t('Search or scan')} aria-label={t('Search products')} aria-autocomplete="list" data-scan="keep" />
            <div class="suf">
              {q && <button class="btn ghost icon xs" onClick={() => setQ('')} aria-label={t('Clear search')}><Icon name="x" size={16} /></button>}
              <button class="btn ghost icon sm" onClick={camera} title={t('Scan with camera (F3)')} aria-label={t('Scan with camera')}><Icon name="camera" size={19} /></button>
              <Kbd class="desk-only">F2</Kbd>
            </div>
            {q.trim() && (
              <div class="results-pop" role="listbox">
                {(qtyPrefix || mult) && <div class="small mute" style={{ padding: '6px 12px' }}>{t('Quantity')}: <b class="mono">{mult || qtyPrefix[1]}</b></div>}
                {results.map((p, i) => {
                  const stq = lv.get(p.id) || 0;
                  return (
                    <div class={'res' + (i === hi ? ' on' : '')} role="option" aria-selected={i === hi} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); addFlow(p); }}>
                      <div class="ellipsis"><div class="nm ellipsis">{p.name}</div><div class="sub mono">{[p.sku, p.barcode].filter(Boolean).join(' · ')}{cat.catById.get(p.category_id) ? <span class="cat"> · {cat.catById.get(p.category_id).name}</span> : null}</div></div>
                      {p.track_stock ? <span class={'stk mono' + (stq <= (p.reorder_level || 0) ? ' low' : '')}>{Math.round(stq * 100) / 100} {p.unit && p.unit !== 'pc' ? p.unit : ''}</span> : <span />}
                      <span class="pr">{kes(p.price)}</span>
                    </div>
                  );
                })}
                {results.length >= 40 && <div class="small mute" style={{ padding: '8px 12px' }}>{t('Showing the 40 best matches — type more (size, brand, SKU) to see the rest.')}</div>}
                {!results.length && <div class="empty" style={{ padding: '20px' }}><b>{t('No product matches “{q}”', { q: query })}</b>{can('products.edit') && <Btn size="sm" icon="plus" onClick={() => navigate('/products/new?name=' + encodeURIComponent(query))}>{t('Add new product')}</Btn>}</div>}
              </div>
            )}
          </div>
          <Dropdown align="left" width="260px" trigger={({ toggle }) => <button class="btn cat-pick" onClick={toggle} aria-label={t('Choose category')}><Icon name="layers" size={17} /><span class="ellipsis">{curLabel}</span><Icon name="chevron-down" size={15} /></button>}>
            <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
              {tabs.map((x) => <button class={curTab === x.id ? 'on' : ''} onClick={() => { setTab(x.id); setEditQk(false); }}>{x.color ? <i class="sw-dot" style={{ background: x.color }} /> : <Icon name={x.id === 'fav' ? 'grid' : x.id === 'top' ? 'zap' : 'layers'} size={15} />}<span class="grow">{x.label}</span>{x.n ? <span class="mute small mono">{x.n}</span> : null}</button>)}
            </div>
          </Dropdown>
          <div class="seg view-seg" role="group" aria-label={t('Product view')}>
            <button class={view === 'tiles' ? 'on' : ''} onClick={() => setView('tiles')} aria-pressed={view === 'tiles'} title={t('Tiles')}><Icon name="grid" size={16} /></button>
            <button class={view === 'list' ? 'on' : ''} onClick={() => setView('list')} aria-pressed={view === 'list'} title={t('List')}><Icon name="list" size={16} /></button>
          </div>
        </div>
        {curTab === 'fav' && (qkPages.length > 1 || editQk) && (
          <div class="qk-pages" role="tablist" aria-label={t('Quick-key pages')}>
            {qkPages.map((pg, i) => <button role="tab" aria-selected={i === pageI} class={i === pageI ? 'on' : ''} onClick={() => setQkPage(i)} title={i < 9 ? 'Alt+' + (i + 1) : undefined}>{pageName(pg, i)}<span class="n mono">{pg.ids.length}</span></button>)}
            {editQk && <button class="add" onClick={addQkPage}><Icon name="plus" size={14} />{t('Page')}</button>}
          </div>
        )}
        {curTab === 'fav' && canEditQk && (
          <div class="qk-bar">
            {editQk
              ? <><span class="grow small">{t('Arrange quick keys: use the arrows to reorder, × to remove.')}</span>
                  {qkPages.length > 1 || qkPages[0].name ? <Btn size="sm" variant="ghost" onClick={renameQkPage}>{t('Rename page')}</Btn> : null}
                  {qkPages.length > 1 && <Btn size="sm" variant="ghost" onClick={deleteQkPage}>{t('Delete page')}</Btn>}
                  <Btn size="sm" icon="plus" onClick={addQuickKey}>{t('Add product')}</Btn><Btn size="sm" variant="primary" onClick={() => setEditQk(false)}>{t('Done')}</Btn></>
              : <><span class="grow small mute">{qkTotal ? (qkPages.length > 1 ? tn(qkPages.length, '{n} page', '{n} pages') + ' · ' : '') + tn(qkTotal, '{n} quick key', '{n} quick keys') : t('No quick keys yet. Add the items you sell most so they are one tap away.')}</span><Btn size="sm" icon="edit" onClick={() => setEditQk(true)}>{t('Edit quick keys')}</Btn></>}
          </div>
        )}
        {view === 'list' && !editQk ? (
          <div class="plist" role="list">
            <div class="plist-h" aria-hidden="true"><span>{t('Product')}</span><span class="num">{t('Stock')}</span><span class="num">{t('Price')}</span></div>
            {grid.slice(0, GRID_LIMIT).map((p) => {
              const stq = lv.get(p.id) || 0;
              const fl = flash?.startsWith(p.id + ':');
              return (
                <button class={cls('prow', fl && 'flash')} key={p.id + (fl ? flash : '')} onClick={() => addFlow(p)} role="listitem">
                  <span class="ellipsis"><span class="nm">{p.name}</span><span class="sub mono">{[p.sku, p.barcode].filter(Boolean).join(' · ') || cat.catById.get(p.category_id)?.name}</span></span>
                  <span class={'num mono stk' + (p.track_stock && stq <= (p.reorder_level || 0) ? ' low' : '')}>{p.track_stock && !p.has_variants ? Math.round(stq * 100) / 100 : '—'}</span>
                  <span class="num mono pr">{kes(p.price)}{p.unit && p.unit !== 'pc' ? <small>/{p.unit}</small> : ''}</span>
                </button>
              );
            })}
            {grid.length > GRID_LIMIT && <div class="empty">{t('Showing {a} of {b}. Search to find the rest.', { a: GRID_LIMIT, b: grid.length })}</div>}
            {!grid.length && <div class="empty"><b>{t('No products here yet')}</b></div>}
          </div>
        ) : (
          <div class={'tiles' + (editQk ? ' editing' : '')} role="list">
            {grid.slice(0, GRID_LIMIT).map((p, idx) => {
              const k = cat.catById.get(p.category_id);
              const stq = lv.get(p.id) || 0;
              const fl = flash?.startsWith(p.id + ':') || (p.has_variants && flash && cat.byId.get(flash.split(':')[0])?.parent_id === p.id);
              const sub = p.has_variants ? t('Choose size / colour') : p.type === 'service' ? (p.service_duration_min ? t('{n} min', { n: p.service_duration_min }) : t('Service')) : (p.type === 'weight' || ['kg', 'g', 'l', 'ml', 'm'].includes(p.unit)) ? t('Sold by {u}', { u: p.unit }) : null;
              if (editQk) return (
                <div class="tile qk-edit" role="listitem" style={{ '--c': k?.color || 'var(--line-strong)' }}>
                  <span class="nm">{p.name}</span>
                  <span class="pr">{kes(p.price)}</span>
                  <span class="qk-ops">
                    <button class="btn xs icon" onClick={() => moveQuickKey(p.id, -1)} disabled={idx === 0} aria-label={t('Move earlier')}><Icon name="chevron-left" size={14} /></button>
                    <button class="btn xs icon" onClick={() => moveQuickKey(p.id, 1)} disabled={idx === grid.length - 1} aria-label={t('Move later')}><Icon name="chevron-right" size={14} /></button>
                    <button class="btn xs icon danger" onClick={() => removeQuickKey(p.id)} aria-label={t('Remove {name}', { name: p.name })}><Icon name="x" size={14} /></button>
                  </span>
                </div>
              );
              return (
                <button class={cls('tile', fl && 'flash', p.image && 'has-im')} key={p.id + (fl ? flash : '')} style={{ '--c': k?.color || 'var(--line-strong)' }} onClick={() => addFlow(p)} role="listitem">
                  {p.image && <img class="im" src={p.image} alt="" />}
                  <span class="nm">{p.name}</span>
                  {sub && <span class="tag">{sub}</span>}
                  <span class="ft">
                    <span class="pr">{kes(p.price)}</span>
                    {stockLabel(p, stq)}
                  </span>
                </button>
              );
            })}
            {editQk && <button class="tile add-tile" onClick={addQuickKey}><Icon name="plus" size={20} /><span>{t('Add product')}</span></button>}
            {grid.length > GRID_LIMIT && <div class="empty" style={{ gridColumn: '1/-1' }}>{t('Showing {a} of {b}. Search to find the rest.', { a: GRID_LIMIT, b: grid.length })}</div>}
            {!grid.length && !editQk && (cat.products.length
              ? <div class="empty" style={{ gridColumn: '1/-1' }}><b>{curTab === 'fav' ? t('No quick keys yet') : t('No products here yet')}</b>{curTab === 'fav' && canEditQk ? <Btn size="sm" icon="plus" onClick={() => { setEditQk(true); addQuickKey(); }}>{t('Add a quick key')}</Btn> : can('products.edit') && <a class="btn sm" href="#/products/new">{t('Add product')}</a>}</div>
              : <div style={{ gridColumn: '1/-1' }}><StartCatalog /></div>)}
          </div>
        )}
      </section>

      <aside class="cart" aria-label={t('Cart')}>
        <div class="cart-top">
          <button class="btn ghost icon mobile-only" onClick={() => setCartOpen(false)} aria-label={t('Back to products')}><Icon name="arrow-left" /></button>
          {custBtn}
          <Dropdown trigger={({ toggle }) => <button class="btn icon" onClick={toggle} aria-label={t('More actions')} title={t('More actions')}><Icon name="more" /></button>} width="270px">
            <a href="#/sales"><Icon name="undo" size={18} />{t('Return items / find a receipt')}<span class="spacer" /><Kbd>F12</Kbd></a>
            <button onClick={priceCheck}><Icon name="tag" size={18} />{t('Price check')}<span class="spacer" /><Kbd>Ctrl I</Kbd></button>
            {S.modulesOn.value.wholesale && <button onClick={() => setWholesale(!c.wholesale)}><Icon name="truck" size={18} />{c.wholesale ? t('Switch to retail prices') : t('Use wholesale prices')}</button>}
            <button onClick={async () => { const n = await promptText({ title: t('Receipt note'), label: t('Shown on the receipt'), value: c.note, multiline: true }); if (n != null) setNote(n); }}><Icon name="note" size={18} />{c.note ? t('Edit receipt note') : t('Add receipt note')}</button>
            {can('sell.drawer') && <button onClick={drawer}><Icon name="drawer" size={18} />{t('Open cash drawer')}<span class="spacer" /><Kbd>F10</Kbd></button>}
            <hr />
            <button onClick={clear} disabled={!c.lines.length}><Icon name="trash" size={18} />{t('Clear cart')}<span class="spacer" /><Kbd>Ctrl Del</Kbd></button>
          </Dropdown>
        </div>
        {sellExtensions().map((x) => x.CartBar && <x.CartBar />)}
        {(c.wholesale || c.heldName || c.note) && (
          <div class="row wrap gap-s cart-flags">
            {c.wholesale && <Badge tone="navy"><Icon name="truck" size={12} />{t('Wholesale prices')}</Badge>}
            {c.heldName && <Badge tone="warn"><Icon name="pause" size={12} />{c.heldName}</Badge>}
            {c.note && <Badge><Icon name="note" size={12} />{t('Note')}</Badge>}
          </div>
        )}
        <div class="lines" role="list">
          {!c.lines.length ? (
            <div class="cart-empty">
              <Icon name="barcode" size={34} />
              <h3>{t('Ready to sell')}</h3>
              <p>{t('Scan a barcode, search, or tap a product.')}</p>
              <div class="row wrap gap-s" style={{ justifyContent: 'center' }}>
                {heldN > 0 && <Btn size="sm" icon="play" onClick={recallHeld}>{tn(heldN, '{n} held sale', '{n} held sales', { n: heldN })}</Btn>}
                <a class="btn sm ghost" href="#/sales"><Icon name="undo" size={16} />{t('Return items / find a receipt')}</a>
              </div>
            </div>
          ) : calc.lines.map((l, i) => <CartLine l={l} n={i + 1} sel={selKey.value === l.key} />)}
        </div>
        <div class="totals">
          {(calc.discount > 0 || calc.tax_total > 0 || calc.rounding !== 0 || calc.service_charge > 0) && (
            <>
              <div class="tr"><span>{t('Subtotal')}</span><span class="mono">{kes(calc.subtotal)}</span></div>
              {calc.discount > 0 && <div class="tr"><button class="linkish" onClick={editCartDiscount}>{t('Discount')}</button><span class="mono down">-{kes(calc.discount)}</span></div>}
              {calc.service_charge > 0 && <div class="tr"><span>{t('Service charge')}</span><span class="mono">{kes(calc.service_charge)}</span></div>}
              {calc.tax_total > 0 && <div class="tr"><span>{t('VAT included')}</span><span class="mono">{kes(calc.tax_total)}</span></div>}
              {calc.rounding !== 0 && <div class="tr"><span>{t('Rounding')}</span><span class="mono">{kes(calc.rounding)}</span></div>}
            </>
          )}
          <div class="grand"><span class="l">{t('Total')}<small>{tn(Math.round(calc.items * 100) / 100, '{n} item', '{n} items')}</small></span><span class="v" key={calc.total}>{money(calc.total)}</span></div>
        </div>
        <div class="cart-actions">
          <Btn onClick={hold} title="F8"><Icon name="pause" size={17} /><span class="lab">{t('Hold')}</span></Btn>
          <Btn onClick={recallHeld} title="F7" class="has-count"><Icon name="play" size={17} /><span class="lab">{t('Recall')}</span>{heldN > 0 && <span class="count">{heldN}</span>}</Btn>
          <Btn onClick={() => c.lines.length && editCartDiscount()} title="F6" disabled={!c.lines.length}><Icon name="percent" size={17} /><span class="lab">{t('Discount')}</span></Btn>
          <Btn onClick={() => selKey.value && editLine(selKey.value)} title="*" disabled={!selKey.value}><Icon name="edit" size={17} /><span class="lab">{t('Edit line')}</span></Btn>
        </div>
        <div class="pay-row">
          <Btn variant="ok" class="pay-btn" onClick={() => pay()} disabled={!c.lines.length}>
            <span class="row gap-s">{t('Pay')}<Kbd>F4</Kbd></span><span class="amt">{money(calc.total)}</span>
          </Btn>
        </div>
      </aside>
      <footer class="fkeys" aria-label={t('Function keys')}>
        {FKEYS.map(([k, l, fn]) => <button onClick={fn} tabIndex={-1}><kbd>{k}</kbd><span>{l}</span></button>)}
      </footer>
      <div class="mini-cart-bar">
        <Btn variant="ok" onClick={() => setCartOpen(true)} aria-label={t('Open cart')}>
          <span class="row gap-s"><Icon name="cart" size={18} />{c.lines.length ? tn(c.lines.length, '{n} line', '{n} lines') : t('Cart')}</span><span class="mono" style={{ fontWeight: 700 }}>{money(calc.total)}</span>
        </Btn>
      </div>
    </div>
  );
}

function BatchHint({ h }) {
  const days = h.expiry ? Math.round((new Date(h.expiry + 'T00:00').getTime() - new Date(dayKey(Date.now()) + 'T00:00').getTime()) / 86400000) : null;
  return <span class="mono">{t('Batch')} {h.batch_no}{h.expiry ? ' · ' + t('exp') + ' ' + h.expiry : ''}{days != null && days <= 30 ? <span class="badge warn" style={{ marginLeft: '6px' }}>{days <= 0 ? t('expires today') : tn(days, 'expires in {n} day', 'expires in {n} days')}</span> : null}</span>;
}

function CartLine({ l, sel, n }) {
  const p = catalog.value.byId.get(l.product_id);
  const weighed = ['kg', 'g', 'l', 'ml', 'm'].includes(l.unit);
  const staff = l.staff_id && S.users.value.find((u) => u.id === l.staff_id);
  const qtyTxt = weighed ? l.qty.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : String(l.qty);
  return (
    <div class={'line' + (sel ? ' sel' : '')} role="listitem" onClick={() => (selKey.value = l.key)} onDblClick={() => editLine(l.key)}>
      <span class="q mono" aria-label={t('Quantity')}>{qtyTxt}<small>{l.unit && l.unit !== 'pc' ? l.unit : ''}</small></span>
      <span class="nm">{l.name}</span>
      <span class="amt">{kes(l.total)}</span>
      <div class="meta">
        <span class="mono">@ {kes(l.price)}</span>
        {l.promo_id && <span class="badge ok">{t('Promo')}</span>}
        {l.price_override && <span class="badge warn">{t('Price changed')}</span>}
        {l.discount_total > 0 && <span class="disc">-{kes(l.discount_total)}</span>}
        {l.serial && <span class="mono">SN {l.serial}</span>}
        {l.batch_no && <span class="mono">{t('Batch')} {l.batch_no}</span>}
        {!l.batch_no && l.batch_hint && <BatchHint h={l.batch_hint} />}
        {staff && !S.modulesOn.value.services && <span>· {staff.name.split(' ')[0]}</span>}
        {l.modifiers?.length > 0 && <span>+ {l.modifiers.map((m) => m.name).join(', ')}</span>}
        {l.note && <span>“{l.note}”</span>}
        {sellExtensions().map((x) => x.LineExtra && <x.LineExtra l={l} />)}
      </div>
      {sel && (
        <div class="ops" onClick={(e) => e.stopPropagation()}>
          <div class="qty">
            <button onClick={() => setQty(l.key, l.qty - (weighed ? 0.25 : 1))} aria-label={t('Less')}><Icon name="minus" size={15} /></button>
            <input value={l.qty} inputMode="decimal" aria-label={t('Quantity')} onFocus={(e) => e.target.select()} disabled={!!l.serial}
              onChange={(e) => { const v = parseFloat(e.target.value); if (!isNaN(v)) setQty(l.key, v); }} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }} />
            <button onClick={() => setQty(l.key, l.qty + (weighed ? 0.25 : 1))} aria-label={t('More')} disabled={!!l.serial}><Icon name="plus" size={15} /></button>
          </div>
          {p?.units_of_measure?.length > 0 && (
            <select class="input" style={{ width: 'auto', minHeight: '34px', height: '34px' }} value={l.uom || ''} aria-label={t('Unit')}
              onChange={(e) => { const u = p.units_of_measure.find((x) => x.name === e.target.value); updateLine(l.key, u ? { uom: u.name, unit: u.name, factor: u.factor, price: u.price, orig_price: u.price } : { uom: null, unit: p.unit, factor: 1, price: p.price, orig_price: p.price }); }}>
              <option value="">{p.unit || 'pc'}</option>{p.units_of_measure.map((u) => <option value={u.name}>{u.name}</option>)}
            </select>
          )}
          <span class="spacer" />
          <Btn size="sm" icon="edit" onClick={() => editLine(l.key)}>{t('Edit')}</Btn>
          <Btn size="sm" icon="trash" variant="danger" aria-label={t('Remove')} onClick={() => removeLine(l.key)} />
        </div>
      )}
    </div>
  );
}
