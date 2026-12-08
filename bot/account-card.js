import { readFile } from 'node:fs/promises';

const clean = (value, fallback) => typeof value === 'string'
  ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80) || fallback
  : fallback;

function paymentDate(value) {
  if (typeof value !== 'string') return 'не указана';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return 'не указана';
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(+year, +month - 1, +day));
  if (date.getUTCFullYear() !== +year || date.getUTCMonth() !== +month - 1 || date.getUTCDate() !== +day) return 'не указана';
  return `${day}.${month}.${year}`;
}

export async function accountFor(file, telegramId) {
  try {
    const accounts = JSON.parse(await readFile(file, 'utf8'));
    const record = accounts?.[String(telegramId)];
    return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function accountMessage(telegramId, record = null, { demo = false } = {}) {
  const accountId = clean(record?.accountId, 'не привязан');
  const plan = clean(record?.plan, 'нет данных');
  const payment = record?.nextPaymentAt === null && record?.plan === 'Бесплатный'
    ? 'не требуется' : paymentDate(record?.nextPaymentAt);
  const validity = record?.expiresAt ? `Подписка до: ${paymentDate(record.expiresAt)}\n` : `Следующая оплата: ${payment}\n`;
  const heading = demo ? 'Демо карточка аккаунта' : 'Мой аккаунт';

  return `${heading}\n\nАккаунт ID: ${accountId}\nTelegram ID: ${telegramId}\nПодписка: ${plan}\n${validity}\nОткрой мини-приложение, чтобы посмотреть тарифы и данные.`;
}

export const demoAccount = Object.freeze({
  accountId: 'ATOM-DEMO-001',
  plan: 'Пробный',
  nextPaymentAt: '2027-01-05'
});

