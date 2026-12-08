import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountFor, accountMessage, demoAccount } from './account-card.js';

test('missing account never invents a subscription or payment date', () => {
  const text = accountMessage(123456789);
  assert.match(text, /Аккаунт ID: не привязан/);
  assert.match(text, /Подписка: нет данных/);
  assert.match(text, /Следующая оплата: не указана/);
});

test('preview is explicitly labeled demo and formats a valid date', () => {
  const text = accountMessage(123456789, demoAccount, { demo: true });
  assert.match(text, /Демо карточка/);
  assert.match(text, /Подписка: Пробный/);
  assert.match(text, /Следующая оплата: 05\.01\.2027/);
  assert.doesNotMatch(accountMessage(123456789, { nextPaymentAt: '2027-02-30' }), /30\.02\.2027/);
});

test('account mapping uses the Telegram ID, not another user record', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'atomvpn-accounts-'));
  const file = join(directory, 'accounts.json');
  try {
    await writeFile(file, JSON.stringify({ 123456789: { accountId: 'ATOM-001', plan: 'Пробный', nextPaymentAt: '2027-01-05' } }));
    assert.equal((await accountFor(file, 123456789)).accountId, 'ATOM-001');
    assert.equal(await accountFor(file, 987654321), null);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

