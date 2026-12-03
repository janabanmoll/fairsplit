import { getDb } from '../db/index.js';
import { consumeRateLimit } from '../services/rateLimit.js';
import { tooMany } from '../utils/errors.js';

export function rateLimit({ max = 120, windowMs = 60_000, prefix = 'api', keyFor, skip } = {}) {
  return (req, res, next) => {
    try {
      if (skip && skip(req)) return next();

      const identity = keyFor ? keyFor(req) : `${req.ip || 'unknown'}:${req.user?.id || 'anon'}`;
      const result = consumeRateLimit(getDb(), { key: `${prefix}:${identity}`, max, windowMs });

      res.set('X-RateLimit-Limit', String(max));
      res.set('X-RateLimit-Remaining', String(result.remaining));
      res.set('X-RateLimit-Reset', String(result.resetAt));

      if (!result.allowed) return next(tooMany());
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
