import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'fairsplit-google-'));
process.env.FAIRSPLIT_DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-jwt';
process.env.AUTO_VERIFY_EMAILS = 'true';
process.env.GOOGLE_CLIENT_ID = 'fairsplit-test-client-id';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signingKey = { ...publicKey.export({ format: 'jwk' }), kid: 'fairsplit-test-key', alg: 'RS256', use: 'sig' };
const { default: app } = await import('../src/app.js');
const { closeDb, getDb } = await import('../src/db/index.js');
const { generateTotpSecret, totpCode } = await import('../src/services/totp.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const originalFetch = globalThis.fetch;

test.after(() => {
  globalThis.fetch = originalFetch;
  server.close();
  closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

function googleCredential(email, name = 'Google Test') {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: signingKey.kid, typ: 'JWT' });
  const payload = encode({
    iss: 'https://accounts.google.com',
    aud: process.env.GOOGLE_CLIENT_ID,
    sub: `google-${email}`,
    email,
    email_verified: true,
    name,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const input = `${header}.${payload}`;
  const signature = sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url');
  return `${input}.${signature}`;
}

async function request(urlPath, { method = 'GET', body, token } = {}) {
  const response = await originalFetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

function useGoogleSigningKeys() {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return new Response(JSON.stringify({ keys: [signingKey] }), {
        headers: { 'cache-control': 'public, max-age=3600', 'content-type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };
}

test('auto-verified registration returns a usable session', async () => {
  useGoogleSigningKeys();
  const response = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Auto Verified', email: 'auto-verified@test.dev', password: 'Password123!' },
  });

  assert.equal(response.status, 201);
  assert.equal(response.body.user.email, 'auto-verified@test.dev');
  assert.equal((await request('/api/auth/me', { token: response.body.token })).status, 200);

  const linked = await request('/api/auth/google', {
    method: 'POST',
    body: { credential: googleCredential('auto-verified@test.dev') },
  });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.user.id, response.body.user.id);
});

test('Google sign-in creates one account and still enforces TOTP', async () => {
  useGoogleSigningKeys();
  const credential = googleCredential('google-user@test.dev');
  const first = await request('/api/auth/google', { method: 'POST', body: { credential } });
  assert.equal(first.status, 200);
  assert.equal(first.body.user.email, 'google-user@test.dev');

  const repeated = await request('/api/auth/google', { method: 'POST', body: { credential } });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.user.id, first.body.user.id);

  const secret = generateTotpSecret();
  getDb()
    .prepare("UPDATE users SET totp_secret = ?, totp_enabled_at = datetime('now') WHERE id = ?")
    .run(secret, first.body.user.id);

  const challenge = await request('/api/auth/google', { method: 'POST', body: { credential } });
  assert.equal(challenge.status, 401);
  assert.equal(challenge.body.error.code, 'totp_required');

  const complete = await request('/api/auth/google', {
    method: 'POST',
    body: { credential, totp: totpCode(secret) },
  });
  assert.equal(complete.status, 200);
  assert.equal(complete.body.user.id, first.body.user.id);

  const invalid = await request('/api/auth/google', { method: 'POST', body: { credential: 'not.a.jwt' } });
  assert.equal(invalid.status, 401);
});
