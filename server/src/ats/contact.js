'use strict';

// Used on both reads and writes so older consent replies never become contact details.
function validContact(key, value) {
  const s = String(value ?? '').trim();
  if (key === 'phone') {
    const digits = s.replace(/\D/g, '');
    return /^\+?[\d ().-]+$/.test(s) && digits.length >= 7 && digits.length <= 15;
  }
  if (key === 'location') {
    return s.length <= 180 && /\p{L}/u.test(s) &&
      !/[\r\n]|\b(?:consent|agree|expectations|arbitration|interview|messages|acknowledge|accept|certify)\b|^(?:yes|no|true|false)$/i.test(s);
  }
  return true;
}
module.exports = {validContact};
