import { Router } from '../http/router.js';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { getDb, plain } from '../db.js';
import { signToken, authRequired } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { badRequest, conflict, forbidden, unauthorized, unavailable } from '../utils/errors.js';
import { email, password, str } from '../utils/validate.js';
import { transaction } from './helpers.js';
import { config } from '../config.js';
import { createPersonalWorkspace } from '../services/workspaces.js';
import { GoogleIdentityError, verifyGoogleIdentityToken } from '../../../shared/googleIdentity.js';
import { isValidUpiId } from '../../../shared/upi.js';
import { deleteAccountData, exportAccountData } from '../../../shared/accountData.js';
import { appUrl, escapeHtml, sendTransactionalEmail } from '../services/email.js';
import {
  generateBackupCodes,
  generateTotpSecret,
  hashBackupCode,
  otpauthUrl,
  verifyTotp,
} from '../services/totp.js';

function sendAccountLink({ email: to, name, token, purpose }, env = globalThis.__FAIRSPLIT_ENV__ || {}) {
  const verify = purpose === 'verify_email';
  const linkPath = verify ? '/verify-email' : '/reset-password';
  const url = appUrl(linkPath);
  url.searchParams.set('token', token);
  const action = verify ? 'Verify email address' : 'Reset password';
  return sendTransactionalEmail({
    to,
    subject: verify ? 'Verify your FairSplit email' : 'Reset your FairSplit password',
    text: `Hi ${name}, use this link to ${action.toLowerCase()}: ${url.toString()}`,
    html: `<p>Hi ${escapeHtml(name)},</p><p><a href="${escapeHtml(url.toString())}">${action}</a></p><p>If you did not request this, you can ignore this email.</p>`,
  });
}

const router = Router();

router.use(
  rateLimit({
    prefix: 'auth',
    max: 10,
    windowMs: 60_000,
    keyFor: (req) => `${req.ip || 'unknown'}:${req.path}`,
  }),
);

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function issueAccountToken(db, userId, purpose) {
  db.prepare(
    `DELETE FROM account_tokens
     WHERE expires_at <= datetime('now') OR consumed_at <= datetime('now', '-7 days')`,
  ).run();
  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  db.prepare('UPDATE account_tokens SET consumed_at = datetime(?) WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL')
    .run('now', userId, purpose);
  db.prepare(
    `INSERT INTO account_tokens (token_hash, user_id, purpose, expires_at)
     VALUES (?, ?, ?, datetime('now', ?))`,
  ).run(tokenHash, userId, purpose, purpose === 'verify_email' ? '+24 hours' : '+1 hour');
  return token;
}

router.post('/register', async (req, res) => {
  const name = str(req.body?.name, 'Name', { min: 2, max: 60 });
  const mail = email(req.body?.email);
  const secret = password(req.body?.password);
  const db = getDb();

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(mail)) {
    throw conflict('An account with this email already exists');
  }

  const passwordHash = bcrypt.hashSync(secret, 10);

  const created = transaction(() => {
    const result = config.autoVerifyEmails
      ? db
          .prepare("INSERT INTO users (name, email, password_hash, email_verified_at) VALUES (?, ?, ?, datetime('now'))")
          .run(name, mail, passwordHash)
      : db
          .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
          .run(name, mail, passwordHash);
    const id = Number(result.lastInsertRowid);
    createPersonalWorkspace(db, { id, name, email: mail });
    const user = plain(db.prepare('SELECT id, name, email, token_version FROM users WHERE id = ?').get(id));
    return { user, token: config.autoVerifyEmails ? null : issueAccountToken(db, id, 'verify_email') };
  });

  if (config.autoVerifyEmails) {
    return res.status(201).json({
      message: 'Account created successfully',
      token: await signToken(created.user),
      user: publicUser(created.user),
    });
  }

  await sendAccountLink({ ...created.user, token: created.token, purpose: 'verify_email' }, globalThis.__FAIRSPLIT_ENV__ || {});
  res.status(202).json({ message: 'Check your email for a verification link' });
});

function getOrCreateGoogleUser(identity) {
  const db = getDb();
  return transaction(() => {
    let user = plain(
      db
        .prepare(
          `SELECT id, name, email, token_version, email_verified_at, totp_enabled_at, totp_secret
           FROM users WHERE email = ?`,
        )
        .get(identity.email),
    );
    if (!user) {
      const name = identity.name.length >= 2 ? identity.name.slice(0, 60) : 'Google user';
      const passwordHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 10);
      const result = db
        .prepare(
          `INSERT INTO users (name, email, password_hash, email_verified_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT(email) DO NOTHING`,
        )
        .run(name, identity.email, passwordHash);
      if (result.changes) {
        createPersonalWorkspace(db, { id: Number(result.lastInsertRowid), name, email: identity.email });
      }
      user = plain(
        db
          .prepare(
            `SELECT id, name, email, token_version, email_verified_at, totp_enabled_at, totp_secret
             FROM users WHERE email = ?`,
          )
          .get(identity.email),
      );
    }

    if (!user) throw new Error('Google account could not be created');
    if (!user.email_verified_at) {
      db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ?").run(user.id);
      user.email_verified_at = new Date().toISOString();
    }
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      token_version: user.token_version,
      totp_enabled_at: user.totp_enabled_at,
      totp_secret: user.totp_secret,
    };
  });
}

router.post('/google', async (req, res) => {
  if (!config.googleClientId) throw unavailable('Google sign-in is not configured');
  const credential = str(req.body?.credential, 'Google credential', { max: 8192 });
  let identity;
  try {
    identity = await verifyGoogleIdentityToken(credential, config.googleClientId);
  } catch (error) {
    if (!(error instanceof GoogleIdentityError)) throw error;
    if (error.code === 'provider_unavailable') throw unavailable('Google sign-in is temporarily unavailable');
    throw unauthorized('Google sign-in could not be verified');
  }

  const user = getOrCreateGoogleUser(identity);
  if (user.totp_enabled_at) {
    const code = str(req.body?.totp, 'Authenticator code', { max: 32, optional: true });
    if (!code) {
      return res.status(401).json({
        error: { message: 'Enter your authenticator code', code: 'totp_required' },
      });
    }
    if (!verifyTotp(user.totp_secret, code) && !consumeBackupCode(getDb(), user.id, code)) {
      throw badRequest('That authenticator or recovery code is invalid');
    }
  }
  res.json({ token: await signToken(user), user: publicUser(user) });
});

router.post('/login', async (req, res) => {
  const mail = email(req.body?.email);
  const secret = str(req.body?.password, 'Password', { max: 128 });
  const db = getDb();
  const row = plain(
    db
      .prepare(
        `SELECT id, name, email, password_hash, token_version, email_verified_at,
                totp_enabled_at, totp_secret
         FROM users WHERE email = ?`,
      )
      .get(mail),
  );

  if (!row || !bcrypt.compareSync(secret, row.password_hash)) {
    throw badRequest('Incorrect email or password');
  }
  if (!row.email_verified_at) throw forbidden('Verify your email address before signing in');

  if (row.totp_enabled_at) {
    const code = str(req.body?.totp, 'Authenticator code', { max: 32, optional: true });
    if (!code) {
      return res.status(401).json({
        error: { message: 'Enter your authenticator code', code: 'totp_required' },
      });
    }
    const valid = verifyTotp(row.totp_secret, code) || consumeBackupCode(db, row.id, code);
    if (!valid) throw badRequest('That authenticator or recovery code is invalid');
  }

  const user = publicUser(row);
  const token = await signToken({ ...user, token_version: row.token_version });
  res.json({ token, user });
});

function consumeBackupCode(db, userId, code) {
  const hash = hashBackupCode(code);
  const row = plain(
    db.prepare('SELECT id FROM totp_backup_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').get(userId, hash),
  );
  if (!row) return false;
  const result = db
    .prepare("UPDATE totp_backup_codes SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL")
    .run(row.id);
  return Boolean(result.changes);
}

router.post('/verify-email', (req, res) => {
  const token = str(req.body?.token, 'Verification token', { min: 32, max: 128 });
  const hash = createHash('sha256').update(token).digest('hex');
  const db = getDb();
  const row = plain(db.prepare(
    `SELECT user_id FROM account_tokens
     WHERE token_hash = ? AND purpose = 'verify_email'
       AND consumed_at IS NULL AND expires_at > datetime('now')`,
  ).get(hash));
  if (!row) throw badRequest('This verification link is invalid or expired');
  transaction(() => {
    const consumed = db.prepare(
      `UPDATE account_tokens SET consumed_at = datetime(?)
       WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > datetime('now')`,
    ).run('now', hash);
    if (!consumed.changes) throw badRequest('This verification link is invalid or expired');
    db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, datetime(?)) WHERE id = ?')
      .run('now', row.user_id);
  });
  res.json({ success: true });
});

router.post('/resend-verification', async (req, res) => {
  const mail = email(req.body?.email);
  const db = getDb();
  const row = plain(db.prepare('SELECT id, name, email, email_verified_at FROM users WHERE email = ?').get(mail));
  if (row && !row.email_verified_at) {
    const token = transaction(() => issueAccountToken(db, row.id, 'verify_email'));
    await sendAccountLink({ ...row, token, purpose: 'verify_email' }, globalThis.__FAIRSPLIT_ENV__ || {});
  }
  res.status(202).json({ message: 'If the account needs verification, an email will be sent' });
});

router.post('/forgot-password', async (req, res) => {
  const mail = email(req.body?.email);
  const db = getDb();
  const row = plain(db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(mail));
  if (row) {
    const token = transaction(() => issueAccountToken(db, row.id, 'reset_password'));
    await sendAccountLink({ ...row, token, purpose: 'reset_password' }, globalThis.__FAIRSPLIT_ENV__ || {});
  }
  res.status(202).json({ message: 'If an account exists, a password reset email will be sent' });
});

router.post('/reset-password', (req, res) => {
  const token = str(req.body?.token, 'Reset token', { min: 32, max: 128 });
  const secret = password(req.body?.password);
  const hash = createHash('sha256').update(token).digest('hex');
  const db = getDb();
  const row = plain(db.prepare(
    `SELECT user_id FROM account_tokens
     WHERE token_hash = ? AND purpose = 'reset_password'
       AND consumed_at IS NULL AND expires_at > datetime('now')`,
  ).get(hash));
  if (!row) throw badRequest('This password reset link is invalid or expired');
  const passwordHash = bcrypt.hashSync(secret, 12);
  transaction(() => {
    const used = db.prepare(
      `UPDATE account_tokens SET consumed_at = datetime(?)
       WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > datetime('now')`,
    ).run('now', hash);
    if (!used.changes) throw badRequest('This password reset link is invalid or expired');
    db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?')
      .run(passwordHash, row.user_id);
    db.prepare(
      `UPDATE account_tokens SET consumed_at = datetime(?)
       WHERE user_id = ? AND purpose = 'reset_password' AND consumed_at IS NULL`,
    ).run('now', row.user_id);
  });
  res.json({ success: true });
});

router.get('/2fa/status', authRequired, (req, res) => {
  const db = getDb();
  const row = plain(db.prepare('SELECT totp_enabled_at, totp_pending_secret FROM users WHERE id = ?').get(req.user.id));
  const remaining = Number(
    db.prepare('SELECT COUNT(*) AS count FROM totp_backup_codes WHERE user_id = ? AND used_at IS NULL').get(req.user.id).count,
  );
  res.json({
    enabled: Boolean(row?.totp_enabled_at),
    enabled_at: row?.totp_enabled_at || null,
    pending_setup: Boolean(row?.totp_pending_secret),
    recovery_codes_remaining: remaining,
  });
});

router.post('/2fa/setup', authRequired, (req, res) => {
  const db = getDb();
  const user = plain(db.prepare('SELECT id, email, totp_enabled_at FROM users WHERE id = ?').get(req.user.id));
  if (user.totp_enabled_at) throw conflict('Two-factor authentication is already enabled');

  const secret = generateTotpSecret();
  db.prepare('UPDATE users SET totp_pending_secret = ? WHERE id = ?').run(secret, user.id);
  res.json({ secret, otpauth_url: otpauthUrl({ secret, email: user.email }), issuer: 'FairSplit' });
});

router.post('/2fa/enable', authRequired, (req, res) => {
  const code = str(req.body?.code, 'Authenticator code', { min: 6, max: 10 });
  const db = getDb();
  const user = plain(
    db.prepare('SELECT id, totp_enabled_at, totp_pending_secret FROM users WHERE id = ?').get(req.user.id),
  );
  if (user.totp_enabled_at) throw conflict('Two-factor authentication is already enabled');
  if (!user.totp_pending_secret) throw badRequest('Start two-factor setup first');
  if (!verifyTotp(user.totp_pending_secret, code)) throw badRequest('That authenticator code is invalid');

  const recoveryCodes = generateBackupCodes();
  transaction(() => {
    db.prepare(
      `UPDATE users
       SET totp_secret = ?, totp_enabled_at = datetime('now'), totp_pending_secret = NULL
       WHERE id = ?`,
    ).run(user.totp_pending_secret, user.id);
    db.prepare('DELETE FROM totp_backup_codes WHERE user_id = ?').run(user.id);
    const insert = db.prepare('INSERT INTO totp_backup_codes (user_id, code_hash) VALUES (?, ?)');
    for (const recoveryCode of recoveryCodes) insert.run(user.id, hashBackupCode(recoveryCode));
  });

  res.status(201).json({ enabled: true, recovery_codes: recoveryCodes });
});

router.post('/2fa/disable', authRequired, (req, res) => {
  const secret = str(req.body?.password, 'Password', { max: 128 });
  const code = str(req.body?.code, 'Authenticator or recovery code', { min: 6, max: 32 });
  const db = getDb();
  const user = plain(
    db.prepare('SELECT id, password_hash, totp_secret, totp_enabled_at FROM users WHERE id = ?').get(req.user.id),
  );
  if (!user.totp_enabled_at) throw badRequest('Two-factor authentication is not enabled');
  if (!bcrypt.compareSync(secret, user.password_hash)) throw badRequest('Incorrect password');
  const valid = verifyTotp(user.totp_secret, code) || consumeBackupCode(db, user.id, code);
  if (!valid) throw badRequest('That authenticator or recovery code is invalid');

  transaction(() => {
    db.prepare(
      `UPDATE users
       SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled_at = NULL
       WHERE id = ?`,
    ).run(user.id);
    db.prepare('DELETE FROM totp_backup_codes WHERE user_id = ?').run(user.id);
  });

  res.json({ success: true, enabled: false });
});

router.post('/2fa/recovery-codes', authRequired, (req, res) => {
  const secret = str(req.body?.password, 'Password', { max: 128 });
  const code = str(req.body?.code, 'Authenticator or recovery code', { min: 6, max: 32 });
  const db = getDb();
  const user = plain(
    db.prepare('SELECT id, password_hash, totp_secret, totp_enabled_at FROM users WHERE id = ?').get(req.user.id),
  );
  if (!user.totp_enabled_at) throw badRequest('Two-factor authentication is not enabled');
  if (!bcrypt.compareSync(secret, user.password_hash)) throw badRequest('Incorrect password');
  const valid = verifyTotp(user.totp_secret, code) || consumeBackupCode(db, user.id, code);
  if (!valid) throw badRequest('That authenticator or recovery code is invalid');

  const recoveryCodes = generateBackupCodes();
  transaction(() => {
    db.prepare('DELETE FROM totp_backup_codes WHERE user_id = ?').run(user.id);
    const insert = db.prepare('INSERT INTO totp_backup_codes (user_id, code_hash) VALUES (?, ?)');
    for (const recoveryCode of recoveryCodes) insert.run(user.id, hashBackupCode(recoveryCode));
  });

  res.json({ enabled: true, recovery_codes: recoveryCodes });
});

router.get('/me', authRequired, (req, res) => {
  res.json({ user: req.user });
});

router.get('/data-export', authRequired, (req, res) => {
  res.json(exportAccountData(getDb(), req.user.id));
});

router.post('/delete-account', authRequired, (req, res) => {
  if (req.body?.confirmation !== 'DELETE') throw badRequest('Type DELETE to confirm account deletion');
  const secret = str(req.body?.password, 'Password', { max: 128 });
  const code = str(req.body?.code, 'Authenticator or recovery code', { min: 6, max: 32, optional: true });

  const db = getDb();
  const user = plain(
    db.prepare('SELECT password_hash, totp_enabled_at, totp_secret FROM users WHERE id = ?').get(req.user.id),
  );
  if (!user || !bcrypt.compareSync(secret, user.password_hash)) throw badRequest('Incorrect password');
  if (user.totp_enabled_at && (!code || (!verifyTotp(user.totp_secret, code) && !consumeBackupCode(db, req.user.id, code)))) {
    throw badRequest('That authenticator or recovery code is invalid');
  }

  transaction(() => deleteAccountData(db, req.user.id));
  res.json({ success: true, deleted: true });
});

router.get('/payment-details', authRequired, (req, res) => {
  const user = plain(getDb().prepare('SELECT upi_id FROM users WHERE id = ?').get(req.user.id));
  res.json({ upi_id: user.upi_id });
});

router.patch('/payment-details', authRequired, (req, res) => {
  const rawUpiId = req.body?.upi_id;
  if (typeof rawUpiId !== 'string') throw badRequest('UPI ID must be text');
  const upiId = rawUpiId.trim();
  if (upiId && !isValidUpiId(upiId)) throw badRequest('Enter a valid UPI ID, such as name@bank');

  getDb().prepare('UPDATE users SET upi_id = ? WHERE id = ?').run(upiId, req.user.id);
  res.json({ upi_id: upiId });
});

router.post('/revoke-all', authRequired, (req, res) => {
  getDb().prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(req.user.id);
  res.json({ success: true, revoked: true });
});

export default router;
