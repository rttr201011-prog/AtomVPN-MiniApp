import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from './store.js';

test('accounts and Telegram identity survive restart without storing plaintext passwords', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-test-'));
  try {
    const path = join(dir, 'accounts.sqlite');
    let store = openStore(path);
    const account = store.register({ email: 'User@Example.com', login: 'user', password: 'strong password 123' });
    const token = store.createSession(account.id);
    assert.equal(store.login('user@example.com', 'strong password 123').id, account.id);
    assert.equal(store.rename(account.id, 'new name').login, 'new name');
    assert.equal(store.login('user@example.com', 'wrong'), null);
    assert.equal(store.linkTelegram(account.id, 123456789).telegramId, '123456789');
    assert.equal(store.session(token).id, account.id);
    const code = store.issueLinkCode(store.register({ email: 'second@example.com', login: 'second', password: 'strong password 456' }).id);
    assert.throws(() => store.redeemLinkCode(code, 123456789), /already_linked/);
    assert.equal(store.redeemLinkCode(code, 222333444).telegramId, '222333444');
    assert.throws(() => store.redeemLinkCode(code, 222333444), /invalid_link_code/);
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

test('schema migration keeps existing account rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-upgrade-'));
  try {
    const path = join(dir, 'accounts.sqlite');
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE accounts (id TEXT PRIMARY KEY, telegram_id TEXT UNIQUE, email TEXT UNIQUE, login TEXT, password_hash TEXT, role TEXT NOT NULL DEFAULT 'user', plan TEXT NOT NULL DEFAULT 'Старт', next_payment_at TEXT, balance_rub INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO accounts (id,telegram_id,login) VALUES ('old-id','123456789','old');
      PRAGMA user_version=1`);
    db.close();
    const store = openStore(path);
    assert.equal(store.byTelegram(123456789).id, 'old-id');
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 3);
    store.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('linking transfers only an empty bot identity and retains its row', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-link-'));
  try {
    const store = openStore(join(dir, 'accounts.sqlite'));
    const bot = store.telegramAccount(123456789, 'Bot user');
    const site = store.register({ email: 'site@example.com', login: 'Site user', password: 'strong password 123' });
    const code = store.issueLinkCode(site.id);
    assert.equal(store.redeemLinkCode(code, 123456789).id, site.id);
    assert.equal(store.byTelegram(123456789).id, site.id);
    assert.equal(store.db.prepare('SELECT merged_into FROM accounts WHERE id=?').get(bot.id).merged_into, site.id);
    const paid = store.telegramAccount(987654321, 'Paid');
    store.db.prepare('UPDATE accounts SET plan=? WHERE id=?').run('Базовый', paid.id);
    const second = store.register({ email: 'another@example.com', login: 'Another', password: 'strong password 456' });
    assert.throws(() => store.linkTelegram(second.id, 987654321), /telegram_already_linked/);
    assert.equal(store.byTelegram(987654321).id, paid.id);
    store.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('site import preserves balances and never grants legacy browser admin role', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomvpn-site-import-'));
  try {
    const source = join(dir, 'site-export.json');
    const path = join(dir, 'accounts.sqlite');
    writeFileSync(source, JSON.stringify({ accounts: [
      { email: 'Old@Example.com', login: 'old', password: 'strong password 123', role: 'admin', tariff: 'basic', balanceRub: 275 },
      { email: 'short@example.com', login: 'short', password: '123456', role: 'user', balanceRub: 0 }
    ] }));
    const result = spawnSync(process.execPath, ['import-legacy.js', '--kind', 'site', '--source', source, '--db', path, '--apply'], { cwd: import.meta.dirname, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).imported, 2);
    const store = openStore(path);
    const account = store.login('old@example.com', 'strong password 123');
    assert.equal(account.balanceRub, 275);
    assert.equal(account.role, 'user');
    assert.equal(account.plan, 'Базовый');
    assert.equal(store.login('short@example.com', '123456'), null);
    store.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
