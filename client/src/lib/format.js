import { CURRENCY_CODES, currencyFractionDigits, currencyScale } from '../../../shared/currencies.js';

const currencyNames = typeof Intl.DisplayNames === 'function'
  ? new Intl.DisplayNames(['en'], { type: 'currency' })
  : null;

export const CURRENCIES = CURRENCY_CODES.map((code) => ({
  code,
  name: currencyNames?.of(code) || code,
  fractionDigits: currencyFractionDigits(code),
}));

export const CATEGORIES = [
  { id: 'food', label: 'Food & drinks', icon: '🍜', color: '#f59e0b' },
  { id: 'travel', label: 'Travel', icon: '✈️', color: '#38bdf8' },
  { id: 'stay', label: 'Accommodation', icon: '🏨', color: '#8b5cf6' },
  { id: 'shopping', label: 'Shopping', icon: '🛍️', color: '#ec4899' },
  { id: 'bills', label: 'Bills', icon: '🧾', color: '#14b8a6' },
  { id: 'entertainment', label: 'Fun & entertainment', icon: '🎬', color: '#f97316' },
  { id: 'health', label: 'Health', icon: '💊', color: '#22c55e' },
  { id: 'other', label: 'Other', icon: '📦', color: '#94a3b8' },
];

export function categoryMeta(id) {
  return CATEGORIES.find((category) => category.id === id) || CATEGORIES[CATEGORIES.length - 1];
}

export function money(minorUnits, { compact = false, currency = 'INR' } = {}) {
  const scale = currencyScale(currency);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: compact ? 0 : currencyFractionDigits(currency),
    minimumFractionDigits: 0,
    notation: compact ? 'compact' : 'standard',
  }).format((Number(minorUnits) || 0) / scale);
}

export function minorUnitsText(minorUnits, currency = 'INR') {
  const digits = currencyFractionDigits(currency);
  return ((Number(minorUnits) || 0) / currencyScale(currency))
    .toFixed(digits)
    .replace(digits ? /(\.\d*?[1-9])0+$|\.0+$/ : /$^/, '$1');
}

export function toMinorUnits(value, currency = 'INR') {
  return Math.round((Number(value) || 0) * currencyScale(currency));
}

export function dateLabel(iso) {
  if (!iso) return '';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function monthLabel(ym) {
  return new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' });
}

export function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const AVATAR_COLORS = ['#0f9d78', '#2563eb', '#d97706', '#9333ea', '#db2777', '#0891b2'];
export function avatarColor(name = '') {
  const hash = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function initials(name = '') {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');
}
