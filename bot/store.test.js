import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openStore } from './store.js';

test('accounts and Telegram identity survive restart without storing plaintext passwords', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-test-'));
  try {
    const path = join(dir, 'accounts.sqlite');
    let store = openStore(path);
    const account = store.register({ email: 'User@Example.com', login: 'user', password: 'strong password 123' });
    const token = store.createSession(account.id);
    assert.equal(store.login('user@example.com', 'strong password 123').id, account.id);
    assert.equal(store.login('user@example.com', 'wrong'), null);
    assert.equal(store.linkTelegram(account.id, 123456789).telegramId, '123456789');
    assert.equal(store.session(token).id, account.id);
    store.close();
    store = openStore(path);
    assert.equal(store.byTelegram(123456789).id, account.id);
    assert.equal(store.login('user@example.com', 'strong password 123').id, account.id);
    assert.equal(store.session(token).id, account.id);
    assert.throws(() => store.linkTelegram(store.telegramAccount(987654321).id, 123456789), /already_linked/);
    assert.equal(store.db.prepare('SELECT password_hash FROM accounts WHERE id=?').get(account.id).password_hash.includes('strong password'), false);
    store.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('legacy import is dry-run by default, idempotent and preserves source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-import-'));
  try {
    const source = join(dir, 'accounts.json');
    const path = join(dir, 'accounts.sqlite');
    writeFileSync(source, JSON.stringify({ '123456789': { accountId: 'old-1', plan: 'Базовый', nextPaymentAt: '2027-01-05' } }));
    const run = (...extra) => spawnSync(process.execPath, ['import-legacy.js', '--kind', 'bot', '--source', source, '--db', path, ...extra], { cwd: import.meta.dirname, encoding: 'utf8' });
    assert.equal(JSON.parse(run().stdout).imported, 0);
    assert.equal(JSON.parse(run('--apply').stdout).imported, 1);
    assert.equal(JSON.parse(run('--apply').stdout).skipped, 1);
    assert.match(readFileSync(source, 'utf8'), /old-1/);
    const store = openStore(path);
    assert.equal(store.byTelegram(123456789).plan, 'Базовый');
    store.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
