// Error copy and plural rules (1.4.2): plain British English a cashier understands — never "HTTP 502", raw HTML,
// "Failed to fetch" or "1 items".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== 'i18n') walk(p); } else if (/\.(jsx?|mjs)$/.test(f)) files.push(p); } };
walk(SRC);
const keys = [];
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/(?<![\w.])t\(\s*'((?:\\'|[^'])*)'/g)) keys.push({ f: path.relative(SRC, f), k: m[1], kind: 't' });
  for (const m of s.matchAll(/(?<![\w.])tn\([^,]+,\s*'((?:\\'|[^'])*)'\s*,\s*'((?:\\'|[^'])*)'/g)) keys.push({ f: path.relative(SRC, f), k: m[1], kind: 'one' }, { f: path.relative(SRC, f), k: m[2], kind: 'many' });
}

test('plural nouns after a count go through tn(): no "1 items", "1 days", "Receive with 1 differences"', () => {
  // counts that are always 2 or more by design
  const ALWAYS_MANY = [/^Split \{n\} ways/, /^Your plan allows \{n\} branches/, /^\{n\} of \{m\} days left/, /\{n\} days ago/];
  const bad = keys.filter(({ k, kind }) => kind === 't' && /\{n\} (?:\w+ )?(?:items|products|days|sales|lines|labels|variants|differences|orders|debtors|visits|guests|branches|changes|rows|points|invoices|receipts|customers|suppliers|records)\b/.test(k) && !ALWAYS_MANY.some((r) => r.test(k)));
  assert.deepEqual(bad.map((x) => `${x.f}: ${x.k}`), []);
});

test('British spelling in every UI string', () => {
  const US = /\b(colou?r(?<!colour)|color|organiz|favorite|canceled|canceling|center\b|realiz|recogniz|authoriz|customiz|finaliz|initializ|analyz|apologiz|behavior|catalog\b|enroll\b|fulfill\b|labeled|modeled|traveled)/i;
  const bad = keys.filter(({ k }) => US.test(k));
  assert.deepEqual(bad.map((x) => `${x.f}: ${x.k}`), []);
});

test('no technical jargon in UI strings', () => {
  const J = /\b(HTTP|status code|undefined|null|stack trace|payload|endpoint|JSON|500 error|404)\b|^Error:|Exception\b/;
  const bad = keys.filter(({ k }) => J.test(k));
  assert.deepEqual(bad.map((x) => `${x.f}: ${x.k}`), []);
});

test('cloud errors reach people in plain words: offline, timeout, server problem, HTML error pages', async () => {
  const { api, plainMessage, ApiError } = await import('../src/sync/api.js');
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    let e = await api('GET', '/licence', null, { token: null }).catch((x) => x);
    assert.ok(e instanceof ApiError); assert.equal(e.status, 0); assert.equal(e.body.code, 'offline');
    assert.doesNotMatch(e.message, /fetch|TypeError/i); assert.match(e.message, /saved on this device/);
    globalThis.fetch = async (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    e = await api('GET', '/licence', null, { token: null, timeout: 30 }).catch((x) => x);
    assert.equal(e.status, 0); assert.equal(e.body.code, 'timeout'); assert.match(e.message, /took too long/);
    globalThis.fetch = async () => new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
    e = await api('GET', '/licence', null, { token: null }).catch((x) => x);
    assert.equal(e.status, 502); assert.doesNotMatch(e.message, /<|HTTP|Gateway/); assert.match(e.message, /having a problem right now/);
    globalThis.fetch = async () => new Response(JSON.stringify({ code: 'email_exists', message: 'This email is already registered. Sign in instead.' }), { status: 409 });
    e = await api('POST', '/auth/register', {}, { token: null }).catch((x) => x);
    assert.equal(e.message, 'This email is already registered. Sign in instead.', 'the cloud\'s own message wins');
  } finally { globalThis.fetch = real; }
  for (const s of [0, 401, 403, 404, 408, 413, 429, 500, 503, 418]) assert.doesNotMatch(plainMessage(s), /HTTP|\d{3}/);
});

test('activity log shows words, not codes: every action has a name and a Kiswahili translation', async () => {
  const { ACTIONS, actionLabel } = await import('../src/lib/actions.js');
  const sw = (await import('../src/i18n/sw.js')).default;
  assert.deepEqual(Object.values(ACTIONS).filter((v) => !(v in sw)), []);
  assert.equal(actionLabel('sale.void'), 'Sale voided');
  assert.equal(actionLabel('order.split_bill'), 'Order split bill', 'an unnamed action still reads as words');
  const src = fs.readFileSync(new URL('../src/modules/sell/SalesPage.jsx', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/modules/settings/panels/audit.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, />\{(a|r)\.action\}</, 'raw action codes rendered on screen');
});
