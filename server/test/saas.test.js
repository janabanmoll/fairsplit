import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installEmailCapture } from './email.js';

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'fairsplit-saas-'));
process.env.FAIRSPLIT_DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-jwt';

const { default: app } = await import('../src/app.js');
const { closeDb } = await import('../src/db/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => {
  server.close();
  closeDb();
  rmSync(tempDir, { recursive: true, force: true });
});

async function request(urlPath, { method = 'GET', body, token, workspaceId } = {}) {
  const response = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(workspaceId ? { 'x-workspace-id': String(workspaceId) } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

test('workspaces include all features without plan or quota gates', async () => {
  const mail = installEmailCapture();
  const alice = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Alice Owner', email: 'alice@saas.dev', password: 'Password123!' },
  });
  assert.equal(alice.status, 202);
  await mail.verifyRegisteredAccount(request, 'alice@saas.dev');
  const aliceLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@saas.dev', password: 'Password123!' },
  });
  const tokenA = aliceLogin.body.token;

  const initial = await request('/api/workspace', { token: tokenA });
  assert.equal(initial.status, 200);
  assert.equal('plan' in initial.body.workspace, false);
  assert.equal('plan' in initial.body, false);
  assert.equal('usage' in initial.body, false);
  assert.equal(initial.body.workspace.role, 'owner');

  assert.equal((await request('/api/workspace/audit', { token: tokenA })).status, 200);
  assert.equal((await request('/api/workspace/invitations', { token: tokenA })).status, 200);

  for (let index = 1; index <= 4; index += 1) {
    const invitation = await request('/api/workspace/invitations', {
      method: 'POST',
      token: tokenA,
      body: { email: `invite${index}@saas.dev` },
    });
    assert.equal(invitation.status, 201);
  }

  let groupId;
  for (let index = 1; index <= 4; index += 1) {
    const created = await request('/api/groups', { method: 'POST', token: tokenA, body: { name: `Group ${index}` } });
    assert.equal(created.status, 201);
    if (!groupId) groupId = created.body.group.id;
  }
  for (let index = 1; index <= 5; index += 1) {
    const member = await request(`/api/groups/${groupId}/members`, {
      method: 'POST',
      token: tokenA,
      body: { name: `Guest ${index}` },
    });
    assert.equal(member.status, 201);
  }

  assert.equal((await request('/api/workspace/plan', { method: 'PATCH', token: tokenA, body: { plan: 'pro' } })).status, 404);
  assert.equal((await request('/api/billing/status', { token: tokenA })).status, 404);

  // Groups in one tenant cannot be read through another tenant header.
  const secondWorkspace = await request('/api/workspaces', {
    method: 'POST',
    token: tokenA,
    body: { name: 'Second Workspace' },
  });
  assert.equal(secondWorkspace.status, 201);
  const isolated = await request(`/api/groups/${groupId}`, {
    token: tokenA,
    workspaceId: secondWorkspace.body.workspace.id,
  });
  assert.equal(isolated.status, 404);

  // Bob joins by invite as a viewer and cannot mutate.
  const bob = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Bob Viewer', email: 'bob@saas.dev', password: 'Password123!' },
  });
  await mail.verifyRegisteredAccount(request, 'bob@saas.dev');
  const bobLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'bob@saas.dev', password: 'Password123!' },
  });
  const tokenB = bobLogin.body.token;
  const invited = await request('/api/workspace/invitations', {
    method: 'POST',
    token: tokenA,
    body: { email: 'bob@saas.dev', role: 'viewer' },
  });
  assert.equal(invited.status, 201);
  const accepted = await request(`/api/invitations/${invited.body.invitation.token}/accept`, { method: 'POST', token: tokenB });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.workspace.role, 'viewer');

  const workspaceId = accepted.body.workspace.id;
  const denied = await request('/api/groups', { method: 'POST', token: tokenB, workspaceId, body: { name: 'Nope' } });
  assert.equal(denied.status, 403);

  const roleChanged = await request(`/api/workspace/members/${bobLogin.body.user.id}`, {
    method: 'PATCH',
    token: tokenA,
    workspaceId,
    body: { role: 'admin' },
  });
  assert.equal(roleChanged.status, 200);
  const allowed = await request('/api/groups', { method: 'POST', token: tokenB, workspaceId, body: { name: 'Admin group' } });
  assert.equal(allowed.status, 201);

  // Join the expense group, then verify reversals preserve the ledger.
  const preJoinDetail = await request(`/api/groups/${groupId}`, { token: tokenA, workspaceId });
  const joined = await request('/api/groups/join', { method: 'POST', token: tokenB, body: { code: preJoinDetail.body.group.invite_code } });
  assert.equal(joined.status, 200);
  const detail = await request(`/api/groups/${groupId}`, { token: tokenA, workspaceId });
  const aliceMemberId = detail.body.members.find((member) => member.user_id === aliceLogin.body.user.id).id;
  const bobMemberId = detail.body.members.find((member) => member.user_id === bobLogin.body.user.id).id;

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: tokenA,
    workspaceId,
    body: {
      title: 'Dinner',
      amount: 120000,
      category: 'food',
      expense_date: '2026-11-20',
      payer_id: aliceMemberId,
      split_mode: 'equal',
      splits: [{ member_id: aliceMemberId }, { member_id: bobMemberId }],
    },
  });
  assert.equal(expense.status, 201);

  const ledgerBefore = await request(`/api/groups/${groupId}/ledger`, { token: tokenA, workspaceId });
  assert.equal(ledgerBefore.status, 200);
  assert.equal(ledgerBefore.body.ledger.length, 3);
  assert.equal(ledgerBefore.body.reversal_count, 0);

  const notifications = await request('/api/notifications', { token: tokenB });
  assert.ok(notifications.body.unread_count >= 1);

  const reversed = await request(`/api/expenses/${expense.body.expense.id}`, { method: 'DELETE', token: tokenA, workspaceId });
  assert.equal(reversed.status, 200);
  assert.equal(reversed.body.reversed, true);

  const ledgerAfter = await request(`/api/groups/${groupId}/ledger`, { token: tokenA, workspaceId });
  assert.equal(ledgerAfter.body.ledger.length, 6);
  assert.equal(ledgerAfter.body.reversal_count, 3);

  const balances = await request(`/api/groups/${groupId}/balances`, { token: tokenA, workspaceId });
  assert.ok(balances.body.balances.every((item) => item.balance === 0));

  for (let index = 0; index < 25; index += 1) {
    const additionalExpense = await request(`/api/groups/${groupId}/expenses`, {
      method: 'POST',
      token: tokenA,
      workspaceId,
      body: {
        title: `Monthly expense ${index + 1}`,
        amount: 100,
        category: 'food',
        expense_date: new Date().toISOString().slice(0, 10),
        payer_id: aliceMemberId,
        split_mode: 'equal',
        splits: [{ member_id: aliceMemberId }, { member_id: bobMemberId }],
      },
    });
    assert.equal(additionalExpense.status, 201);
  }

  const audit = await request('/api/workspace/audit', { token: tokenA, workspaceId });
  assert.equal(audit.status, 200);
  const actions = audit.body.events.map((event) => event.action);
  assert.ok(actions.includes('expense.created'));
  assert.ok(actions.includes('expense.reversed'));

  const outbox = await request('/api/workspace/outbox', { token: tokenA, workspaceId });
  assert.equal(outbox.status, 200);
  assert.ok(outbox.body.outbox.length >= 1);
});
