import { badRequest } from './errors.js';

export function str(value, label, { min = 1, max = 200, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return '';
    throw badRequest(`${label} is required`);
  }
  if (typeof value !== 'string') throw badRequest(`${label} must be text`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw badRequest(`${label} must be at least ${min} character${min === 1 ? '' : 's'}`);
  if (trimmed.length > max) throw badRequest(`${label} must be at most ${max} characters`);
  return trimmed;
}

export function integer(value, label, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(parsed)) throw badRequest(`${label} must be a whole number`);
  if (parsed < min || parsed > max) throw badRequest(`${label} must be between ${min} and ${max}`);
  return parsed;
}

export function email(value, { optional = false } = {}) {
  const trimmed = str(value, 'Email', { optional, max: 254 }).toLowerCase();
  if (!trimmed && optional) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) throw badRequest('Enter a valid email address');
  return trimmed;
}

export function password(value) {
  return str(value, 'Password', { min: 8, max: 128 });
}

export function isoDate(value, label = 'Date') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw badRequest(`${label} must be in YYYY-MM-DD format`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw badRequest(`${label} is not a real date`);
  }
  return value;
}

export function oneOf(value, allowed, label) {
  if (!allowed.includes(value)) throw badRequest(`${label} must be one of: ${allowed.join(', ')}`);
  return value;
}
