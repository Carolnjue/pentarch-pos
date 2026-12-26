// Phone (390×844) and laptop (1366×768) polish audit of the till, the back office and the agent portal:
//  • every tap target (buttons, links, inputs, tabs, chips, options) at least 34 px high and wide
//    (inline links inside running text are exempt, as WCAG 2.5.8 allows);
//  • no text cut off: no element that clips its own text (overflow hidden/clip or ellipsis, or a line clamp) while
//    the text is longer than the box;
//  • no sideways scrolling of the page.
// Agent portal screens after sign-in use canned API answers (page.route), so it runs without WordPress.
// AGENTS=http://localhost:4175/pos/agents/ (vite preview of agents/dist). STRICT=0 only reports. LANG_UI=sw: Kiswahili till.
import { chromium, BASE, sleep } from './lib.mjs';
const OUTD = process.env.OUTD || '/home/claude/out/pos/';
const AGENTS = process.env.AGENTS || 'http://localhost:4175/pos/agents/';
const VIEWS = { phone: { width: 390, height: 844 }, tablet: { width: 768, height: 1024 }, tabletL: { width: 1024, height: 768 }, laptop: { width: 1366, height: 768 } };
const TILL = ['#/home', '#/sell', '#/sales', '#/products', '#/inventory', '#/purchasing', '#/purchasing/receive', '#/customers', '#/shifts', '#/expenses', '#/reports', '#/reports/sales', '#/reports/vat', '#/settings', '#/settings/business', '#/settings/printing', '#/settings/staff', '#/settings/licence', '#/help'];
const AG_IN = ['#/', '#/leads', '#/leads/new', '#/commissions', '#/resources', '#/profile', '#/more'];

function audit() {
  const MIN = 34;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false; return !el.closest('[aria-hidden="true"], .sr-only, .skip') ; };
  const sig = (el) => (el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '') + (el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label').slice(0, 30)}]` : '')).slice(0, 90);
  const label = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.placeholder || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const small = [], cut = [];
  for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, [role=button], [role=option], [role=tab], [role=switch], .switch, .chip')) {
    if (!vis(el) || el.disabled && el.closest('.tiles')) continue;
    const s = getComputedStyle(el);
    if (el.tagName === 'A' && s.display === 'inline' && el.parentElement && /\S/.test((el.parentElement.textContent || '').replace(el.textContent, ''))) continue; // inline link in running text
    if (el.closest('.switch') && el !== el.closest('.switch')) continue;
    const r = el.getBoundingClientRect();
    if (r.right < 0 || r.left > innerWidth) continue; // off-screen (e.g. a closed drawer)
    if (r.width <= 2 && r.height <= 2) continue; // visually hidden control (label carries the target)
    if (r.height < MIN - 0.5 || r.width < MIN - 0.5) small.push({ sig: sig(el), text: label(el), w: Math.round(r.width), h: Math.round(r.height) });
  }
  for (const el of document.querySelectorAll('body *')) {
    if (!el.firstChild || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!vis(el) || ['SCRIPT', 'STYLE', 'OPTION', 'TEXTAREA', 'INPUT', 'SELECT'].includes(el.tagName)) continue;
    const s = getComputedStyle(el);
    const clipsX = ['hidden', 'clip'].includes(s.overflowX) || s.textOverflow === 'ellipsis';
    const clipsY = s.webkitLineClamp && s.webkitLineClamp !== 'none' || ['hidden', 'clip'].includes(s.overflowY) && s.whiteSpace !== 'nowrap';
    const over = (clipsX && el.scrollWidth > el.clientWidth + 1) || (clipsY && el.scrollHeight > el.clientHeight + 2);
    if (over) cut.push({ sig: sig(el), text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50), sw: el.scrollWidth, cw: el.clientWidth });
  }
  // placeholders that do not fit their box (the hint is cut off too)
  const cv = document.createElement('canvas').getContext('2d');
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if (!vis(el) || el.value) continue;
    const s = getComputedStyle(el); cv.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    // the input's own box (clientWidth on a search input leaves out Chrome's hidden decoration area, so use the border box)
    const room = el.getBoundingClientRect().width - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth) - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    if (cv.measureText(el.placeholder).width > room + 1) cut.push({ sig: sig(el) + '::placeholder', text: el.placeholder.slice(0, 50), sw: Math.round(cv.measureText(el.placeholder).width), cw: Math.round(room) });
  }
  const wide = document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth : 0;
  return { small, cut, wide };
}

const b = await chromium.launch();
const all = [];
async function run(name, view, page, url, prep) {
  await page.goto(url); if (prep) await prep(); await sleep(900); await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const r = await page.evaluate(audit);
  all.push({ name, view, url, ...r });
  const bad = r.small.length + r.cut.length + (r.wide ? 1 : 0);
  if (bad || process.env.SHOTS) await page.screenshot({ path: `${OUTD}pa-${process.env.LANG_UI === 'sw' ? 'sw-' : ''}${view}-${name.replace(/[^a-z0-9]+/gi, '_')}.png` });
}
const agentApi = async (route) => {
  const u = new URL(route.request().url()); const p = u.pathname.replace(/^.*\/pentarch-pos\/v1/, '');
  const agent = { id: 7, code: 'AG-K7Q2M', name: 'Peter Otieno', phone: '0733444555', email: 'peter@example.co.ke', town: 'Kisumu', county: 'Kisumu', status: 'active', lang: 'en' };
  const J = { '/agents/auth/login': { token: 'ppa_' + 'a'.repeat(64), agent, status: 'active' }, '/agents/me': { agent, stats: { leads_by_stage: { new: 3, demo_booked: 1, trial: 2, won: 1 }, commission: { earned: 2400000, pending: 120000, approved: 60000, paid: 2220000 } }, contact: { whatsapp: '254729455912', phone: '+254 729 455 912' } },
    '/agents/resources': { items: [{ title: 'Price list', url: '#', kind: 'pdf' }], prices: { software_monthly: 1200, software_yearly: 12000 }, trial_days: 30, commission: { software_rate: 20 } },
    '/public/config': { trial_days: 30, whatsapp: '254729455912', paybill: '247247', agent_commission: { software_rate: 20, commission_months: 12, bonus_complete_till: 3000 } },
    '/agents/commissions': { items: [], totals: { earned: 0, pending: 0, approved: 0, paid: 0 } }, '/agents/trials': { items: [] }, '/agents/leaderboard': { items: [], me: null, period: '2026-12' },
    '/agents/leads/pull': { changes: [], next_seq: 0, has_more: false }, '/agents/leads/push': { accepted: [], rejected: [] } };
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(J[p] ?? {}) });
};

for (const [view, vp] of Object.entries(VIEWS).filter(([v]) => !process.env.AUDIT_VIEWS || process.env.AUDIT_VIEWS.split(',').includes(v))) {
  const ctx = await b.newContext({ viewport: vp });
  await ctx.addInitScript((sw) => { try { localStorage.setItem('ppos.tour.sell', 'done'); localStorage.setItem('ppos.tour', 'done'); if (sw) localStorage.setItem('ppos.lang', 'sw'); } catch {} }, process.env.LANG_UI === 'sw');
  const page = await ctx.newPage();
  await run('welcome', view, page, BASE + '?welcome=1', () => page.waitForSelector('.welcome'));
  await page.goto(BASE + '?demo=1&type=minimart'); await page.waitForSelector('.shell', { timeout: 40000 });
  for (const h of TILL) await run(h.slice(2) || 'root', view, page, BASE + h, () => page.waitForSelector('.page, .sell, .shell', { timeout: 15000 }));
  await page.goto(BASE + '#/sell'); await page.waitForSelector('.tiles');
  await page.locator('.tiles .tile').first().click(); await sleep(200);
  await run('sell-cart', view, page, BASE + '#/sell');
  await page.keyboard.press('F4'); await page.waitForSelector('.tender'); await sleep(300);
  all.push({ name: 'tender', view, ...(await page.evaluate(audit)) });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Lock$/ }).first().click().catch(() => {});
  await sleep(500); all.push({ name: 'lock', view, ...(await page.evaluate(audit)) });
  await ctx.close();
  // agent portal
  const actx = await b.newContext({ viewport: vp });
  await actx.addInitScript(() => { try { localStorage.setItem('pa.tour', 'done'); localStorage.setItem('ppa.tour.done', '1'); } catch {} });
  await actx.route('**/wp-json/pentarch-pos/v1/**', agentApi);
  const ap = await actx.newPage();
  const ok = await ap.goto(AGENTS).then(() => true).catch(() => false);
  if (ok) {
    await run('agents-login', view, ap, AGENTS + '#/login', () => ap.waitForSelector('form, .auth', { timeout: 10000 }));
    await run('agents-signup', view, ap, AGENTS + '#/signup', () => ap.waitForSelector('form, .auth', { timeout: 10000 }));
    await ap.goto(AGENTS + '#/login'); await ap.waitForSelector('form');
    await ap.locator('input').first().fill('peter@example.co.ke'); await ap.locator('input[type=password]').fill('agentpass1');
    await ap.locator('form button[type=submit], form .btn--primary').first().click(); await sleep(1500);
    for (const k of ['Escape', 'Escape']) await ap.keyboard.press(k);
    for (const h of AG_IN) await run('agents' + (h.slice(1).replace(/\//g, '-') || '-home'), view, ap, AGENTS + h, async () => { await sleep(300); await ap.keyboard.press('Escape'); });
  } else console.log('agent portal not reachable at', AGENTS);
  await actx.close();
}
await b.close();

let total = 0;
const bySig = new Map();
for (const r of all) for (const k of ['small', 'cut']) for (const x of r[k] || []) { const key = k + ' ' + r.view + ' ' + x.sig; const e = bySig.get(key) || { n: 0, pages: new Set(), ex: x }; e.n++; e.pages.add(r.name); bySig.set(key, e); total++; }
for (const r of all) if (r.wide) { console.log(`WIDE ${r.view} ${r.name}: ${r.wide}px`); total++; }
for (const [k, e] of [...bySig].sort((a, z) => z[1].n - a[1].n)) console.log(`${k} ×${e.n} [${[...e.pages].slice(0, 4).join(', ')}] e.g. ${JSON.stringify(e.ex)}`);
console.log(`\npolish-audit: ${all.length} screens, ${total} findings`);
console.log(total ? `✘ polish audit${process.env.LANG_UI === 'sw' ? ' (Kiswahili)' : ''}: ${total} findings` : `✔ polish audit${process.env.LANG_UI === 'sw' ? ' (Kiswahili)' : ''}: ${all.length} screens at 390, 768, 1024 and 1366 px, tap targets ≥ 34 px, nothing cut off`);
process.exit(process.env.STRICT === '0' ? 0 : total ? 1 : 0);
