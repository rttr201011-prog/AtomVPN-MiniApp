export const MAX_TRANSACTION_RUB = 10000;

// The provider requires a stable customer identifier in metadata.user_email.
export function telegramCustomerEmail(telegramId) {
  const id = String(telegramId);
  if (!/^[1-9]\d{0,15}$/.test(id)) throw new TypeError('Invalid numeric Telegram ID');
  return id + '@telegram.org';
}

export function checkedAmountRub(amountRub) {
  if (!Number.isSafeInteger(amountRub) || amountRub < 1 || amountRub > MAX_TRANSACTION_RUB) {
    throw new RangeError('Payment must be an integer amount from 1 to 10000 RUB');
  }
  return amountRub;
}

export function paymentMetadata(telegramId, amountRub) {
  checkedAmountRub(amountRub);
  return { user_email: telegramCustomerEmail(telegramId) };
}
