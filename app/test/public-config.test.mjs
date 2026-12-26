// /public/config: anonymous callers (public site, welcome, demo) get no Pentarch price fields; a signed-in till gets
// them for its billing panel; tills that get no prices (older builds, anonymous) still show sensible billing figures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PRICE_KEY = /price|monthly|yearly|package|setup_only|counter_kit|extra_till|amount/i;
const priceKeys = (o, p = '') => Object.entries(o || {}).flatMap(([k, v]) => (k === 'agent_commission' ? [] : [...(PRICE_KEY.test(k) ? [p + k] : []), ...(v && typeof v === 'object' && !Array.isArray(v) ? priceKeys(v, p + k + '.') : [])]));

test('mock cloud: anonymous config has no price fields; a device token gets them', async () => {
  const port = 18000 + Math.floor(Math.random() * 1000);
  const p = spawn(process.execPath, [fileURLToPath(new URL('../dev/mock-cloud.mjs', import.meta.url)), '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((r, j) => { p.stdout.on('data', (d) => /mock cloud on/.test(String(d)) && r()); setTimeout(() => j(new Error('mock cloud did not start')), 8000); });
    const base = `http://127.0.0.1:${port}/wp-json/pentarch-pos/v1`;
    const anon = await (await fetch(base + '/public/config')).json();
    assert.deepEqual(priceKeys(anon), [], 'anonymous callers must not see prices');
    assert.ok(anon.trial_days > 0 && anon.whatsapp && anon.business_types);
    const bad = await (await fetch(base + '/public/config', { headers: { Authorization: 'Bearer ppd_' + '0'.repeat(64) } })).json();
    assert.equal(bad.prices, undefined, 'an unknown token is anonymous');
    const reg = await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ business_name: 'Test Duka', business_type: 'duka', owner_name: 'Asha', phone: '0712000111', email: `cfg${Date.now()}@example.co.ke`, password: 'Secret123', town: 'Thika', county: 'Kiambu', device_name: 'Till', source: 'app' }) })).json();
    assert.ok(reg.device_token, JSON.stringify(reg)); // the mock's tokens have no ppd_ prefix
    const signed = await (await fetch(base + '/public/config', { headers: { Authorization: 'Bearer ' + reg.device_token } })).json();
    assert.equal(signed.prices.software_monthly, 1200);
  } finally { p.kill(); }
});

test('older tills: no prices in the config still give billing figures (licence pay block, else published defaults)', async () => {
  const { pricesFrom } = await import('../src/auth/licence.js');
  const anon = { trial_days: 30, whatsapp: '254729455912' };
  const d = pricesFrom({}, anon);
  assert.ok(d.monthly > 0 && d.yearly > 0 && d.branch_monthly > 0 && d.trial_days === 30);
  assert.equal(pricesFrom({ amount_monthly: 1500, amount_yearly: 15000 }, anon).monthly, 1500, 'the signed-in /licence pay block is used');
  assert.equal(pricesFrom(undefined, null).monthly, d.monthly, 'no config at all');
});
