import assert from 'node:assert/strict';
import test from 'node:test';
import { createUpiPaymentUri, isValidUpiId } from '../../shared/upi.js';

test('validates UPI IDs without accepting whitespace or malformed addresses', () => {
  assert.equal(isValidUpiId('anmol.sikri@okaxis'), true);
  assert.equal(isValidUpiId('anmol sikri@okaxis'), false);
  assert.equal(isValidUpiId('anmol@'), false);
});

test('creates a prefilled INR UPI URI with an exact decimal amount', () => {
  const uri = createUpiPaymentUri({
    upiId: 'anmol.sikri@okaxis',
    payeeName: 'Anmol Sikri',
    amountMinorUnits: 12345,
    note: 'Shared dinner',
  });
  const parameters = new URL(uri).searchParams;

  assert.equal(uri.startsWith('upi://pay?'), true);
  assert.equal(parameters.get('pa'), 'anmol.sikri@okaxis');
  assert.equal(parameters.get('pn'), 'Anmol Sikri');
  assert.equal(parameters.get('am'), '123.45');
  assert.equal(parameters.get('cu'), 'INR');
  assert.equal(parameters.get('tn'), 'Shared dinner');
});
