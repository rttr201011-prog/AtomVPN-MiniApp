import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyInitData } from './auth.js';

const token = '12345:test_token';
const now = Date.parse('2026-12-05T18:00:00Z');

function signed(fields) {
  const entries = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b, 'en'));
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(entries.map(([k, v]) => `${k}=${v}`).join('\n')).digest('hex');
  return new URLSearchParams([...entries, ['hash', hash]]).toString();
}

test('accepts a signed user and rejects tampering or expired data', () => {
  const raw = signed({ auth_date: String(now / 1000), user: JSON.stringify({ id: 123, first_name: 'Иван' }) });
  assert.deepEqual(verifyInitData(raw, token, now), { id: 123, firstName: 'Иван' });
  assert.equal(verifyInitData(raw.replace('123', '124'), token, now), null);
  assert.equal(verifyInitData(raw, token, now + 86401_000), null);
  assert.equal(verifyInitData(raw, 'wrong-token', now), null);
  assert.equal(verifyInitData(`${raw}&user=%7B%7D`, token, now), null);
});

