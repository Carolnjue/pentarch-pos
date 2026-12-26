// Local Bridge installers: files present, the same service name everywhere, Windows line endings, and the bridge
// accepting the sites Pentarch POS is really served from.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createBridge, DEFAULT_ORIGINS } from '../../tools/local-bridge/bridge.mjs';

const dir = new URL('../../tools/local-bridge/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, dir), 'utf8');

test('installer files: one service name, CRLF batch files, paths that exist', () => {
  for (const f of ['windows/install.bat', 'windows/install.ps1', 'windows/uninstall.bat', 'windows/uninstall.ps1', 'linux/install-linux.sh', 'linux/pentarch-bridge.service', 'README.md']) assert.ok(fs.existsSync(new URL(f, dir)), f);
  for (const f of ['windows/install.ps1', 'windows/uninstall.ps1']) assert.match(read(f), /\$TaskName = 'Pentarch Local Bridge'/);
  for (const f of ['windows/install.bat', 'windows/uninstall.bat']) { const s = read(f); assert.ok(s.split('\n').slice(0, -1).every((l) => l.endsWith('\r')), f + ' must use CRLF'); }
  assert.match(read('windows/install.bat'), /install\.ps1/); assert.match(read('windows/uninstall.bat'), /uninstall\.ps1/);
  assert.match(read('windows/install.ps1'), /Join-Path \(Split-Path -Parent \$Here\) 'bridge\.mjs'/);
  assert.match(read('linux/pentarch-bridge.service'), /\/opt\/pentarch\/local-bridge\/bridge\.mjs/);
  assert.match(read('linux/install-linux.sh'), /\/opt\/pentarch\/local-bridge\/bridge\.mjs/);
  assert.ok(!/[^\x00-\x7F]/.test(read('windows/install.ps1')), 'install.ps1 stays ASCII for Windows PowerShell 5');
});

test('the bridge answers the live Pentarch POS sites (CORS + private network access)', async () => {
  for (const o of ['https://pentarchsystemssolutions.co.ke', 'https://pos.pentarchsystemssolutions.co.ke']) assert.ok(DEFAULT_ORIGINS.split(',').includes(o), o);
  const srv = createBridge().listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/health`;
  const ok = await fetch(url, { method: 'OPTIONS', headers: { Origin: 'https://pentarchsystemssolutions.co.ke', 'Access-Control-Request-Private-Network': 'true' } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://pentarchsystemssolutions.co.ke');
  assert.equal(ok.headers.get('access-control-allow-private-network'), 'true');
  const bad = await fetch(url, { headers: { Origin: 'https://evil.example' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  srv.close();
});
