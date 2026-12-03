import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installEmailCapture } from './email.js';

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'fairsplit-free-access-'));
process.env.FAIRSPLIT_DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-jwt';

const { default: app } = await import('../src/app.js');
const { closeDb } = await import('../src/db/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

async function request(url, { method = 'GET', body, token } = {}) {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response;
}

test.after(() => {
  server.close();
  closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

test('billing endpoints are no longer available', async () => {
  const mail = installEmailCapture();
  await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Free User', email: 'free@fairsplit.test', password: 'Password123!' },
  });
  await mail.verifyRegisteredAccount(request, 'free@fairsplit.test');
  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'free@fairsplit.test', password: 'Password123!' },
  });
  const token = (await login.json()).token;

  for (const [url, method] of [
    ['/api/billing/status', 'GET'],
    ['/api/billing/checkout', 'POST'],
    ['/api/billing/verify', 'POST'],
    ['/api/billing/cancel', 'POST'],
    ['/api/billing/webhook', 'POST'],
  ]) {
    const response = await request(url, { method, token });
    assert.equal(response.status, 404, `${method} ${url} should not be registered`);
  }
});
