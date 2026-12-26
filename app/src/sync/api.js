// Cloud API client — SPEC §4. Base: <cloud_url or same origin>/wp-json/pentarch-pos/v1
import { getMeta } from '../db/index.js';
import { t } from '../i18n/index.js';

export const API_PATH = '/wp-json/pentarch-pos/v1';
let baseOverride = '';
export const setCloudBase = (url) => { baseOverride = (url || '').replace(/\/+$/, ''); };
export const apiBase = () => (baseOverride || '') + API_PATH;

/** What a person sees when the cloud gives no message of its own — plain words, never "HTTP 502" or raw HTML. */
export function plainMessage(status) {
  if (!status) return t('No connection to Pentarch Cloud. Your work is saved on this device and will sync when you are back online.');
  if (status === 401) return t('You have been signed out of Pentarch Cloud. Sign in again to keep syncing.');
  if (status === 403) return t('This account is not allowed to do that.');
  if (status === 404) return t('Pentarch Cloud could not find that. Update the app and try again.');
  if (status === 408 || status === 504) return t('Pentarch Cloud took too long to answer. Your work is saved on this device — try again in a moment.');
  if (status === 413) return t('That is too much to send at once. Try again with fewer items.');
  if (status === 429) return t('Too many tries. Wait a minute, then try again.');
  if (status >= 500) return t('Pentarch Cloud is having a problem right now. Your work is saved on this device — try again in a few minutes.');
  return t('Pentarch Cloud could not do that. Check the details and try again.');
}
export class ApiError extends Error {
  constructor(status, body) { super(body?.message || body?.error || plainMessage(status)); this.status = status; this.body = body; }
}

export async function api(method, path, body, { token, timeout = 20000 } = {}) {
  const tok = token === undefined ? await getMeta('device_token') : token;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    let res;
    try {
      res = await fetch(apiBase() + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok, 'X-PPC-Token': tok } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctl.signal,
        cache: 'no-store'
      });
    } catch (e) {
      // no network, DNS, CORS or a timeout: status 0, with words a cashier understands
      throw new ApiError(0, { message: e?.name === 'AbortError' ? plainMessage(408) : plainMessage(0), code: e?.name === 'AbortError' ? 'timeout' : 'offline' });
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; } // an HTML error page from the host is not shown to anyone
    if (!res.ok) throw new ApiError(res.status, json);
    return json;
  } finally { clearTimeout(timer); }
}

export const Cloud = {
  register: (b) => api('POST', '/auth/register', b, { token: null }),
  login: (b) => api('POST', '/auth/login', b, { token: null }),
  logout: () => api('POST', '/auth/logout', {}),
  licence: () => api('GET', '/licence'),
  me: () => api('GET', '/me'),
  push: (changes) => api('POST', '/sync/push', { changes }, { timeout: 45000 }),
  pull: (since, limit = 1000) => api('GET', `/sync/pull?since=${encodeURIComponent(since)}&limit=${limit}`, null, { timeout: 45000 }),
  stk: (b) => api('POST', '/mpesa/stk', b),
  stkStatus: (id) => api('GET', '/mpesa/stk/' + encodeURIComponent(id)),
  etimsInit: (b) => api('POST', '/etims/init', b, { timeout: 30000 }),
  etims: (op, body) => api('POST', '/etims/send', { op, body }, { timeout: 30000 }),
  etimsStatus: () => api('GET', '/etims/status'),
  // signed-in tills send their token so the billing panel gets Pentarch's prices; without one the answer has none
  config: () => api('GET', '/public/config', null),
  demoBooking: (b) => api('POST', '/public/demo-booking', b, { token: null })
};
