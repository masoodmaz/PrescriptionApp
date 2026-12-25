// Works out which WhatsApp number a patient's phone number belongs to.
// When in doubt it returns null: a wrong guess would open a chat with a stranger.
import { readSetting } from './reading.js';

// Used for numbers saved without a country code. 44 is the UK.
const countryCode = () => (readSetting('PHONE_COUNTRY_CODE') ?? '44').replace(/\D/g, '');

export function whatsappNumber(phone, code = countryCode()) {
  const typed = (phone ?? '').trim();
  // Letters, slashes and commas mean an extension, a note or two numbers.
  if (!/^\+?[\d\s().-]+$/.test(typed)) return null;
  let number = typed.replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  if (number.startsWith('+')) number = number.slice(1);
  else if (number.startsWith('00')) number = number.slice(2);
  else if (number.startsWith('0')) number = code + number.slice(1);
  else return null;
  // UK numbers never have a 0 after 44, and have 10 digits after it.
  if (number.startsWith('440')) number = `44${number.slice(3)}`;
  if (number.startsWith('44') && number.length !== 12) return null;
  if (!/^[1-9]\d{7,14}$/.test(number)) return null;
  const label = number.startsWith('44') ? `+44 ${number.slice(2, 6)} ${number.slice(6)}` : `+${number}`;
  return { number, label };
}
