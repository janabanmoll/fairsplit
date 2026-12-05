const UPI_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z0-9][A-Za-z0-9.-]{1,63}$/;

export function isValidUpiId(value) {
  return typeof value === 'string' && UPI_ID_PATTERN.test(value);
}

export function createUpiPaymentUri({ upiId, payeeName, amountMinorUnits, note }) {
  if (!isValidUpiId(upiId)) throw new TypeError('A valid UPI ID is required');
  if (!Number.isSafeInteger(amountMinorUnits) || amountMinorUnits <= 0) {
    throw new RangeError('UPI payment amount must be a positive integer in minor currency units');
  }

  const amount = `${Math.floor(amountMinorUnits / 100)}.${String(amountMinorUnits % 100).padStart(2, '0')}`;
  const parameters = new URLSearchParams({
    pa: upiId,
    pn: payeeName,
    am: amount,
    cu: 'INR',
    tn: note,
  });
  return `upi://pay?${parameters.toString()}`;
}
