import { signJwt, verifyJwt } from '../jwt.js';
import { config } from '../config.js';
import { getDb, plain } from '../db.js';
import { unauthorized } from '../utils/errors.js';

export async function signToken(user) {
  return signJwt({ sub: user.id, ver: user.token_version || 0 }, config.jwtSecret, 7 * 24 * 60 * 60);
}

export async function authRequired(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();

    const payload = await verifyJwt(token, config.jwtSecret);
    const row = plain(
      getDb().prepare('SELECT id, name, email, token_version FROM users WHERE id = ?').get(payload.sub),
    );
    if (!row || payload.ver !== row.token_version) {
      throw unauthorized('Your session is no longer valid');
    }

    req.user = { id: row.id, name: row.name, email: row.email };
    return next();
  } catch (error) {
    return next(error.status ? error : unauthorized('Invalid or expired session'));
  }
}
