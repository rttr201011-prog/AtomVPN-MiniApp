import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedAmountRub, paymentMetadata, telegramCustomerEmail } from './payment-rules.js';

test('payment metadata uses a stable numeric Telegram ID', () => {
  assert.deepEqual(paymentMetadata(5512345678, 500), { user_email: '5512345678@telegram.org' });
  assert.equal(telegramCustomerEmail(5512345678), telegramCustomerEmail(5512345678));
  assert.throws(() => telegramCustomerEmail('@username'), TypeError);
});

test('one transaction cannot exceed the provider limit', () => {
  assert.equal(checkedAmountRub(10000), 10000);
  for (const amount of [0, -1, 10001, 500.5, NaN, Infinity]) {
    assert.throws(() => checkedAmountRub(amount), RangeError);
  }
});
