import assert from 'node:assert/strict';
import { test } from 'node:test';
import { whatsappNumber } from '../server/whatsapp.js';

const number = (phone, code = '44') => whatsappNumber(phone, code)?.number ?? null;

test('phone numbers become WhatsApp numbers, however they were typed', () => {
  for (const typed of ['07700 900123', '07700900123', '(07700) 900-123', '+44 7700 900123', '+44 (0)7700 900123', '+44 07700 900123', '0044 7700 900123', ' 07700.900.123 ']) {
    assert.equal(number(typed), '447700900123', typed);
  }
  assert.equal(whatsappNumber('07700 900123', '44').label, '+44 7700 900123');
  assert.equal(number('+1 202 555 0143'), '12025550143');
  assert.equal(number('+39 06 1234 5678'), '390612345678', 'other countries can keep their 0');
  assert.equal(number('085 012 3456', '353'), '353850123456');
});

test('a doubtful number gives no WhatsApp link', () => {
  for (const typed of ['', undefined, '7700 900123', '07700 90012', '07700 9001234', '+44 7700 90012', '07700 900123 / 07700 900456', '07700 900123, 07700 900456', '07700 900123 ext 4', '07700 900123 (wife)', '+', '000', '+123', '07700+900123']) {
    assert.equal(number(typed), null, String(typed));
  }
});
