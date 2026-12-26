#!/usr/bin/env node
// Pentarch Local Bridge — lets the Pentarch POS web app reach devices a browser cannot open by itself:
//   • network receipt printers (raw ESC/POS on TCP port 9100), and
//   • KRA's VSCU program on the shop's network (VSCU Specification v2.0, default port 8088).
// It listens on 127.0.0.1 only and forwards only to private-network addresses (LAN, localhost).
//
//   node bridge.mjs [--port 9101] [--origin https://pentarchsystemssolutions.co.ke]
//
// Endpoints
//   GET  /health                                   → {ok, name, version}
//   POST /print?host=192.168.1.50&port=9100        body: ESC/POS bytes → sent to the printer, socket closed
//   POST /vscu?target=http://192.168.1.20:8088&path=trnsSales/saveSales   body: JSON → forwarded, VSCU's JSON returned
// No dependencies (Node 18+).
import http from 'node:http';
import net from 'node:net';

const VERSION = '1.1.0';
// Where Pentarch POS is served from (the app lives at /pos/ on these sites), plus local development.
export const DEFAULT_ORIGINS = 'https://pos.pentarchsystemssolutions.co.ke,https://pentarchsystemssolutions.co.ke,https://www.pentarchsystemssolutions.co.ke,https://pentarchcommunications.com,https://www.pentarchcommunications.com,http://localhost:4173,http://localhost:5173';
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const PORT = Number(arg('--port', process.env.PPB_PORT || 9101));
const ORIGINS = String(arg('--origin', process.env.PPB_ORIGINS || DEFAULT_ORIGINS)).split(',').map((s) => s.trim()).filter(Boolean);

/** Private (RFC 1918), loopback or link-local IPv4 — the only places the bridge will talk to. */
export function isPrivateHost(h) {
  if (h === 'localhost') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(h));
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if ([m[1], m[2], m[3], m[4]].some((x) => Number(x) > 255)) return false;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function cors(req, res) {
  const o = req.headers.origin;
  if (o && (ORIGINS.includes(o) || ORIGINS.includes('*'))) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true'); // Chrome Private Network Access preflight
  }
}
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
async function readBody(req, max = 2e6) { const parts = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw new Error('body too large'); parts.push(c); } return Buffer.concat(parts); }

/** Send raw bytes to host:port and close. Resolves with the number of bytes written. */
export function rawPrint(host, port, bytes, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port }, () => sock.end(bytes, () => resolve(bytes.length)));
    sock.setTimeout(timeout, () => { sock.destroy(); reject(new Error(`printer ${host}:${port} did not answer`)); });
    sock.on('error', reject);
  });
}

export function createBridge() {
  return http.createServer(async (req, res) => {
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.headers.origin && !ORIGINS.includes(req.headers.origin) && !ORIGINS.includes('*')) return json(res, 403, { ok: false, message: 'origin not allowed' });
    const u = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && u.pathname === '/health') return json(res, 200, { ok: true, name: 'Pentarch Local Bridge', version: VERSION });
      if (req.method === 'POST' && u.pathname === '/print') {
        const host = u.searchParams.get('host') || '';
        const port = Number(u.searchParams.get('port') || 9100);
        if (!isPrivateHost(host)) return json(res, 400, { ok: false, message: 'printer must be on the local network' });
        if (!(port > 0 && port < 65536)) return json(res, 400, { ok: false, message: 'bad port' });
        const n = await rawPrint(host, port, await readBody(req));
        return json(res, 200, { ok: true, bytes: n });
      }
      if (req.method === 'POST' && u.pathname === '/vscu') {
        const target = new URL(u.searchParams.get('target') || 'http://127.0.0.1:8088');
        const path = String(u.searchParams.get('path') || '').replace(/^\/+/, '');
        if (!['http:'].includes(target.protocol) || !isPrivateHost(target.hostname)) return json(res, 400, { ok: false, message: 'VSCU must be on the local network' });
        if (!/^[a-zA-Z]+\/?[a-zA-Z]*$/.test(path)) return json(res, 400, { ok: false, message: 'bad VSCU path' });
        const body = await readBody(req);
        const r = await fetch(new URL(path, target.href.replace(/\/?$/, '/')), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(20000) });
        const text = await r.text();
        res.writeHead(r.ok ? 200 : 502, { 'Content-Type': 'application/json' });
        return res.end(text);
      }
      json(res, 404, { ok: false, message: 'not found' });
    } catch (e) { json(res, 502, { ok: false, message: String(e.message || e) }); }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createBridge().listen(PORT, '127.0.0.1', () => console.log(`Pentarch Local Bridge ${VERSION} on http://127.0.0.1:${PORT} (origins: ${ORIGINS.join(', ')})`));
}
