import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const freePort = () => new Promise(resolve => {
  const server = createServer();
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
});

test('HTTP registration and login use one persisted account', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-api-'));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], { cwd: import.meta.dirname, env: { ...process.env, BOT_TOKEN: '', DB_PATH: join(dir, 'accounts.sqlite'), PORT: String(port), PUBLIC_ORIGIN: origin }, stdio: 'ignore' });
  try {
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try { await fetch(origin + '/api/public'); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 50)); }
    }
    assert.ok(ready, 'server started');
    const register = await fetch(origin + '/api/register', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'user@example.com', login: 'user', password: 'strong password 123' }) });
    assert.equal(register.status, 200);
    const cookie = register.headers.get('set-cookie').split(';')[0];
    const id = (await register.json()).account.id;
    const me = await fetch(origin + '/api/me', { headers: { Cookie: cookie } });
    assert.equal((await me.json()).account.id, id);
    const badOrigin = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: 'https://other.example', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(badOrigin.status, 403);
    const login = await fetch(origin + '/api/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'user@example.com', password: 'strong password 123' }) });
    assert.equal((await login.json()).account.id, id);
  } finally { child.kill(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
