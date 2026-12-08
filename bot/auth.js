import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyInitData(raw, botToken, now = Date.now()) {
  if (!raw || typeof raw !== 'string' || raw.length > 8192 || !botToken) return null;
  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash) || [...params.keys()].some((key) => params.getAll(key).length !== 1)) return null;

  const date = Number(params.get('auth_date'));
  const seconds = Math.floor(now / 1000);
  if (!Number.isSafeInteger(date) || date > seconds + 60 || seconds - date > 86400) return null;

  const check = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return null;
    return { id: user.id, firstName: String(user.first_name || '').slice(0, 100) };
  } catch { return null; }
}

