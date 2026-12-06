export function customerPhone(value) {
  let digits=String(value || '').replace(/\D/g,'');
  if(digits.startsWith('62'))digits='0'+digits.slice(2);
  return digits;
}
export const customerNameKey=value=>String(value || '').trim().replace(/\s+/g,' ').toLocaleLowerCase('id');

export function customerIdentifiersMatch(left, right) {
  const a = String(left ?? '').trim(), b = String(right ?? '').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  // Preserve identifiers containing text or other symbols. Phone normalization would discard them.
  const numeric = /^\+?[\d().\s-]+$/;
  if (!numeric.test(a) || !numeric.test(b)) return false;
  const first = a.replace(/\D/g, ''), second = b.replace(/\D/g, '');
  if (!first || !second) return false;
  if (first === second) return true;
  // Interpret 62 as a country code only when the notation says so.
  const international = (value, digits) => value.startsWith('+62') && digits !== '62';
  return (international(a, first) || international(b, second)) && customerPhone(a) === customerPhone(b);
}

export function matchesCustomerIdentity(name, phone, customer) {
  const key = customerNameKey(name);
  return Boolean(key && key === customerNameKey(customer.name) && customerIdentifiersMatch(phone, customer.phone));
}
