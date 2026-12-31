import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CURRENCIES, minorUnitsText, money, toMinorUnits } from '../../client/src/lib/format.js';

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'fairsplit-test-'));
process.env.FAIRSPLIT_DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-jwt';

const { default: app } = await import('../src/app.js');
const { closeDb, getDb } = await import('../src/db/index.js');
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

test('register → group → expense → settle → delete works end to end', async () => {
  assert.ok(CURRENCIES.length >= 160);
  assert.equal(toMinorUnits('12.34', 'INR'), 1234);
  assert.equal(toMinorUnits('12', 'JPY'), 12);
  assert.equal(toMinorUnits('12.345', 'KWD'), 12345);
  assert.equal(minorUnitsText(12345, 'KWD'), '12.345');
  assert.ok(money(123, { currency: 'JPY' }).includes('123'));

  assert.equal((await request('/api/health')).body.status, 'ok');

  const alice = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Alice Test', email: 'alice@test.dev', password: 'Password123!' },
  });
  assert.equal(alice.status, 201);
  assert.ok(alice.body.token);
  assert.equal((await request('/api/auth/me', { token: alice.body.token })).status, 200);
  assert.equal(getDb().prepare('SELECT email_verified_at FROM users WHERE id = ?').get(alice.body.user.id).email_verified_at, null);
  assert.equal((await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@test.dev', password: 'Password123!' },
  })).status, 200);
  assert.equal((await request('/api/auth/verify-email', {
    method: 'POST',
    body: { token: 'unused' },
    token: alice.body.token,
  })).status, 404);
  assert.equal((await request('/api/auth/resend-verification', {
    method: 'POST',
    body: { email: 'alice@test.dev' },
    token: alice.body.token,
  })).status, 404);
  const aliceLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'alice@test.dev', password: 'Password123!' },
  });
  const tokenA = aliceLogin.body.token;

  const duplicate = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Alice Again', email: 'alice@test.dev', password: 'Password123!' },
  });
  assert.equal(duplicate.status, 409);

  const bob = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Bob Test', email: 'bob@test.dev', password: 'Password123!' },
  });
  assert.equal(bob.status, 201);
  const bobLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'bob@test.dev', password: 'Password123!' },
  });
  const tokenB = bobLogin.body.token;

  assert.equal((await request('/api/groups')).status, 401);

  const created = await request('/api/groups', {
    method: 'POST',
    token: tokenA,
    body: { name: 'Weekend Trip', description: 'Test group' },
  });
  assert.equal(created.status, 201);
  const groupId = created.body.group.id;
  assert.equal(created.body.group.currency, 'INR');
  const code = created.body.group.invite_code;
  assert.equal(code.length, 6);

  const joined = await request('/api/groups/join', { method: 'POST', token: tokenB, body: { code } });
  assert.equal(joined.status, 200);

  const detail = await request(`/api/groups/${groupId}`, { token: tokenA });
  const ids = detail.body.members.map((member) => member.id);
  const aliceId = ids.find((id) => detail.body.members.find((m) => m.id === id).user_id === aliceLogin.body.user.id);
  const bobId = ids.find((id) => detail.body.members.find((m) => m.id === id).user_id === bobLogin.body.user.id);

  const added = await request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    token: tokenA,
    body: { name: 'Guest Person' },
  });
  assert.equal(added.status, 201);
  const guestId = added.body.member.id;

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: tokenA,
    body: {
      title: 'Dinner',
      amount: 120000,
      category: 'food',
      expense_date: '2026-11-20',
      payer_id: aliceId,
      split_mode: 'equal',
      splits: [{ member_id: aliceId }, { member_id: bobId }, { member_id: guestId }],
    },
  });
  assert.equal(expense.status, 201);
  assert.equal(expense.body.expense.splits.length, 3);

  const balances = await request(`/api/groups/${groupId}/balances`, { token: tokenA });
  const balanceOf = (id) => balances.body.balances.find((item) => item.id === id).balance;
  assert.equal(balanceOf(aliceId), 80000);
  assert.equal(balanceOf(bobId), -40000);
  assert.equal(balanceOf(guestId), -40000);

  const suggestions = await request(`/api/groups/${groupId}/suggestions`, { token: tokenA });
  assert.equal(suggestions.body.suggestions.length, 2);

  const overpayment = await request(`/api/groups/${groupId}/settlements`, {
    method: 'POST',
    token: tokenB,
    workspaceId: joined.body.workspace_id,
    body: { from_id: bobId, to_id: aliceId, amount: 40001, note: 'Too much' },
  });
  assert.equal(overpayment.status, 409);

  const partial = await request(`/api/groups/${groupId}/settlements`, {
    method: 'POST',
    token: tokenB,
    workspaceId: joined.body.workspace_id,
    body: { from_id: bobId, to_id: aliceId, amount: 20000, note: 'Partial payment' },
  });
  assert.equal(partial.status, 201);

  const partialBalances = await request(`/api/groups/${groupId}/balances`, { token: tokenA });
  assert.equal(partialBalances.body.balances.find((item) => item.id === bobId).balance, -20000);

  const remainingSuggestions = await request(`/api/groups/${groupId}/suggestions`, { token: tokenA });
  assert.ok(remainingSuggestions.body.suggestions.some((item) => item.from_id === bobId && item.to_id === aliceId && item.amount === 20000));

  const settled = await request(`/api/groups/${groupId}/settlements`, {
    method: 'POST',
    token: tokenB,
    workspaceId: joined.body.workspace_id,
    body: { from_id: bobId, to_id: aliceId, amount: 20000, note: 'UPI' },
  });
  assert.equal(settled.status, 201);

  const afterSettlement = await request(`/api/groups/${groupId}/balances`, { token: tokenA });
  const afterBalanceOf = (id) => afterSettlement.body.balances.find((item) => item.id === id).balance;
  assert.equal(afterBalanceOf(bobId), 0);
  assert.equal(afterBalanceOf(aliceId), 40000);

  const invalidSplit = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: tokenA,
    body: {
      title: 'Broken',
      amount: 1000,
      expense_date: '2026-11-20',
      payer_id: aliceId,
      split_mode: 'amounts',
      splits: [{ member_id: aliceId, value: 100 }, { member_id: bobId, value: 100 }],
    },
  });
  assert.equal(invalidSplit.status, 400);

  const removed = await request(`/api/expenses/${expense.body.expense.id}`, { method: 'DELETE', token: tokenA });
  assert.equal(removed.status, 200);

  const stranger = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Stranger', email: 'stranger@test.dev', password: 'Password123!' },
  });
  assert.equal(stranger.status, 201);
  const strangerLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'stranger@test.dev', password: 'Password123!' },
  });
  assert.equal((await request(`/api/groups/${groupId}`, { token: strangerLogin.body.token })).status, 404);

  const dashboard = await request('/api/dashboard', { token: tokenA });
  assert.equal(dashboard.status, 200);

  const invalidCurrency = await request('/api/groups', {
    method: 'POST',
    token: tokenA,
    body: { name: 'Invalid currency group', currency: 'ZZZ' },
  });
  assert.equal(invalidCurrency.status, 400);

  const yenGroup = await request('/api/groups', {
    method: 'POST',
    token: tokenA,
    body: { name: 'Tokyo Trip', currency: 'JPY' },
  });
  assert.equal(yenGroup.status, 201);
  assert.equal(yenGroup.body.group.currency, 'JPY');
  const yenMemberId = yenGroup.body.group.my_member_id;
  const yenExpense = await request(`/api/groups/${yenGroup.body.group.id}/expenses`, {
    method: 'POST',
    token: tokenA,
    body: {
      title: 'Train ticket',
      amount: 123,
      expense_date: '2026-11-20',
      payer_id: yenMemberId,
      split_mode: 'equal',
      splits: [{ member_id: yenMemberId }],
    },
  });
  assert.equal(yenExpense.status, 201);

  const currencyDashboard = await request('/api/dashboard', { token: tokenA });
  assert.equal(currencyDashboard.status, 200);
  assert.equal(currencyDashboard.body.summary.group_count, 2);
  assert.equal(currencyDashboard.body.summary.expense_count, 1);
  const yenTotals = currencyDashboard.body.summary.by_currency.find((item) => item.currency === 'JPY');
  assert.equal(yenTotals.total_spent, 123);
  assert.equal(yenTotals.net_balance, 0);
  const yenCategories = currencyDashboard.body.categories_by_currency.find((item) => item.currency === 'JPY');
  assert.equal(yenCategories.items[0].amount, 123);

  const memberArchiveAttempt = await request(`/api/groups/${groupId}/archive`, {
    method: 'POST',
    token: tokenB,
    workspaceId: joined.body.workspace_id,
  });
  assert.equal(memberArchiveAttempt.status, 403);

  const archived = await request(`/api/groups/${groupId}/archive`, { method: 'POST', token: tokenA });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.archived, true);

  const archivedDashboard = await request('/api/dashboard', { token: tokenA });
  assert.equal(archivedDashboard.body.summary.group_count, 1);
  const activeGroups = await request('/api/groups', { token: tokenA });
  assert.deepEqual(activeGroups.body.groups.map((group) => group.id), [yenGroup.body.group.id]);
  const archivedGroups = await request('/api/groups?archived=true', {
    token: tokenB,
    workspaceId: joined.body.workspace_id,
  });
  assert.ok(archivedGroups.body.groups.some((group) => group.id === groupId));

  const archivedDetail = await request(`/api/groups/${groupId}`, {
    token: tokenB,
    workspaceId: joined.body.workspace_id,
  });
  assert.ok(archivedDetail.body.group.archived_at);
  const blockedExpense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: tokenB,
    workspaceId: joined.body.workspace_id,
    body: { title: 'Archived expense', amount: 100, payer_id: bobId, expense_date: '2026-12-18', split_mode: 'equal', splits: [{ member_id: bobId }] },
  });
  assert.equal(blockedExpense.status, 409);

  const memberRestoreAttempt = await request(`/api/groups/${groupId}/restore`, {
    method: 'POST',
    token: tokenB,
    workspaceId: joined.body.workspace_id,
  });
  assert.equal(memberRestoreAttempt.status, 403);
  const restored = await request(`/api/groups/${groupId}/restore`, { method: 'POST', token: tokenA });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.restored, true);

  const restoredGroups = await request('/api/groups', { token: tokenA });
  assert.equal(restoredGroups.body.groups.length, 2);
  const restoredDashboard = await request('/api/dashboard', { token: tokenA });
  assert.equal(restoredDashboard.body.summary.group_count, 2);
});
