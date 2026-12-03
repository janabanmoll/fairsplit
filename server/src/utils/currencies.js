import { CURRENCY_CODES, currencyScale } from '../../../shared/currencies.js';

export { CURRENCY_CODES, currencyScale };

export function formatMinorUnits(amount, currency) {
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
  }).format((Number(amount) || 0) / currencyScale(currency));
}
