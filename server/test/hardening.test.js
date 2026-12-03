import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installEmailCapture } from './email.js';

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'fairsplit-hardening-'));
process.env.FAIRSPLIT_DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-jwt';

const { default: app } = await import('../src/app.js');
const { closeDb } = await import('../src/db/index.js');
const { getDb } = await import('../src/db/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
let mail;

test.after(() => {
  server.close();
  closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

async function request(urlPath, { method = 'GET', body, token, workspaceId, key, headers = {} } = {}) {
  const response = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(workspaceId ? { 'x-workspace-id': String(workspaceId) } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
    headers: response.headers,
  };
}

async function register(name, email) {
  if (!mail) mail = installEmailCapture();
  const response = await request('/api/auth/register', {
    method: 'POST',
    body: { name, email, password: 'Password123!' },
  });
  assert.equal(response.status, 202, response.body?.error?.message);
  await mail.verifyRegisteredAccount(request, email);
  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { email, password: 'Password123!' },
  });
  assert.equal(login.status, 200, login.body?.error?.message);
  return login.body;
}

test('Idempotency-Key replays the first response without creating a duplicate', async () => {
  const owner = await register('Idem Owner', 'idem@hardening.dev');
  const created = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Idempotent Group' },
    key: 'group-key-1',
  });
  assert.equal(created.status, 201);
  const groupId = created.body.group.id;

  const payload = {
    title: 'Dinner',
    amount: 1001,
    expense_date: '2026-11-27',
    payer_id: created.body.group.my_member_id,
    split_mode: 'equal',
    splits: [{ member_id: created.body.group.my_member_id }],
  };
  const first = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    body: payload,
    key: 'expense-key-1',
  });
  assert.equal(first.status, 201, first.body?.error?.message);

  const replay = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    body: payload,
    key: 'expense-key-1',
  });
  assert.equal(replay.status, 201);
  assert.equal(replay.body.expense.id, first.body.expense.id);

  const list = await request(`/api/groups/${groupId}/expenses`, { token: owner.token });
  assert.equal(list.body.expenses.length, 1);

  // The same key cannot be reused for a different endpoint.
  const wrong = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    body: payload,
    key: 'group-key-1',
  });
  assert.equal(wrong.status, 409);

  // Tenant scoping also applies to stored idempotency keys.
  const other = await request('/api/workspaces', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Second Hardening Workspace' },
  });
  assert.equal(other.status, 201);
  const isolated = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: other.body.workspace.id,
    body: payload,
    key: 'expense-key-1',
  });
  assert.equal(isolated.status, 404);
});

test('Cursor pagination keeps existing array shapes and exposes next_cursor', async () => {
  const owner = await register('Page Owner', 'pages@hardening.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Pagination Group' },
  });
  assert.equal(group.status, 201);
  const groupId = group.body.group.id;
  const memberId = group.body.group.my_member_id;

  for (let index = 1; index <= 3; index += 1) {
    const created = await request(`/api/groups/${groupId}/expenses`, {
      method: 'POST',
      token: owner.token,
      body: {
        title: `Expense ${index}`,
        amount: 100 * index,
        expense_date: '2026-11-27',
        payer_id: memberId,
        split_mode: 'equal',
        splits: [{ member_id: memberId }],
      },
    });
    assert.equal(created.status, 201, created.body?.error?.message);
  }

  const firstPage = await request(`/api/groups/${groupId}/expenses?limit=2`, { token: owner.token });
  assert.equal(firstPage.body.expenses.length, 2);
  assert.equal(firstPage.body.pagination.has_more, true);
  assert.ok(firstPage.body.pagination.next_cursor);

  const secondPage = await request(
    `/api/groups/${groupId}/expenses?limit=2&cursor=${firstPage.body.pagination.next_cursor}`,
    { token: owner.token },
  );
  assert.equal(secondPage.body.expenses.length, 1);
  assert.equal(secondPage.body.pagination.has_more, false);
  assert.equal(secondPage.body.pagination.next_cursor, null);
  assert.notEqual(firstPage.body.expenses[0].id, secondPage.body.expenses[0].id);
});

test('Token revocation invalidates old sessions and login issues a fresh one', async () => {
  const owner = await register('Revoke Owner', 'revoke@hardening.dev');
  assert.equal((await request('/api/auth/me', { token: owner.token })).status, 200);

  const revoked = await request('/api/auth/revoke-all', { method: 'POST', token: owner.token });
  assert.equal(revoked.status, 200);
  assert.equal(revoked.body.revoked, true);

  const oldToken = await request('/api/auth/me', { token: owner.token });
  assert.equal(oldToken.status, 401);
  assert.match(oldToken.body.error.message, /no longer valid/);

  const relogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'revoke@hardening.dev', password: 'Password123!' },
  });
  assert.equal(relogin.status, 200, relogin.body?.error?.message);
  assert.notEqual(relogin.body.token, owner.token);
  assert.equal((await request('/api/auth/me', { token: relogin.body.token })).status, 200);
});

test('password reset is one-use and revokes existing sessions', async () => {
  const owner = await register('Reset Owner', 'reset@hardening.dev');
  const requested = await request('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: 'reset@hardening.dev' },
  });
  assert.equal(requested.status, 202);
  const resetToken = mail.takeTokenEmail('reset@hardening.dev', 'reset_password');
  const reset = await request('/api/auth/reset-password', {
    method: 'POST',
    body: { token: resetToken, password: 'NewPassword123!' },
  });
  assert.equal(reset.status, 200);
  assert.equal((await request('/api/auth/me', { token: owner.token })).status, 401);
  assert.equal((await request('/api/auth/reset-password', {
    method: 'POST',
    body: { token: resetToken, password: 'AnotherPassword123!' },
  })).status, 400);
  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'reset@hardening.dev', password: 'NewPassword123!' },
  });
  assert.equal(login.status, 200);
});

test('Outbox delivers queued emails through the configured transport', async () => {
  const owner = await register('Outbox Owner', 'outbox@hardening.dev');
  const workspace = getDb()
    .prepare('SELECT id FROM workspaces WHERE owner_id = ?')
    .get(owner.user.id);
  const invited = await request('/api/workspace/invitations', {
    method: 'POST',
    token: owner.token,
    body: { email: 'invitee@hardening.dev', role: 'member' },
  });
  assert.equal(invited.status, 201, invited.body?.error?.message);

  const queued = await request('/api/workspace/outbox', { token: owner.token });
  assert.equal(queued.status, 200);
  assert.ok(queued.body.outbox.length >= 1);
  assert.equal(queued.body.outbox[0].status, 'queued');

  const processed = await request('/api/workspace/outbox/process', { method: 'POST', token: owner.token });
  assert.equal(processed.status, 200);
  assert.ok(processed.body.delivery.sent >= 1);
  assert.equal(processed.body.delivery.failed, 0);

  const delivered = await request('/api/workspace/outbox', { token: owner.token });
  assert.equal(delivered.body.outbox[0].status, 'sent');
  assert.ok(mail.sentEmails.some((message) => message.to === 'invitee@hardening.dev'));
});

test('Auth routes expose rate-limit headers and eventually throttle', async () => {
  const owner = await register('Rate Owner', 'rate@hardening.dev');
  let blocked = false;

  for (let index = 0; index < 12; index += 1) {
    const response = await request('/api/auth/me', { token: owner.token });
    assert.equal(response.headers.get('x-ratelimit-limit'), '10');
    if (response.status === 429) {
      blocked = true;
      assert.equal(response.body.error.code, 'rate_limited');
      break;
    }
    assert.equal(response.status, 200);
  }
  assert.equal(blocked, true, 'expected the auth route to throttle repeated requests');
});
