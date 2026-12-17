import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { installEmailCapture } from './email.js';

const tempDir = mkdtempSync(path.join(os.tmpdir(), 'fairsplit-features-'));
process.env.FAIRSPLIT_DB_PATH = path.join(tempDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-for-jwt';

const { default: app } = await import('../src/app.js');
const { closeDb, getDb } = await import('../src/db/index.js');
const { totpCode } = await import('../src/services/totp.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const mail = installEmailCapture();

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

async function createAccount(name, address) {
  // Tests share one IP, so reset request buckets instead of tripping limits
  // as the number of accounts and feature requests in this file grows.
  getDb().prepare("DELETE FROM rate_limits WHERE bucket LIKE 'auth:%' OR bucket LIKE 'api:%'").run();

  const password = 'Password123!';
  const registered = await request('/api/auth/register', {
    method: 'POST',
    body: { name, email: address, password },
  });
  assert.equal(registered.status, 201);
  const login = await request('/api/auth/login', {
    method: 'POST',
    body: { email: address, password },
  });
  assert.equal(login.status, 200);
  const workspaces = await request('/api/workspaces', { token: login.body.token });
  return {
    token: login.body.token,
    user: login.body.user,
    workspaceId: workspaces.body.workspaces[0].id,
    password,
  };
}

test('push subscriptions are scoped to the account and removable', async () => {
  const account = await createAccount('Push User', 'push-user@test.dev');
  const endpoint = 'https://push.example.test/subscriptions/device-1';
  const subscribed = await request('/api/push/subscriptions', {
    method: 'POST',
    token: account.token,
    body: {
      endpoint,
      keys: {
        p256dh: 'B'.repeat(64),
        auth: 'A'.repeat(22),
      },
    },
  });
  assert.equal(subscribed.status, 201);
  assert.equal(subscribed.body.subscribed, true);

  const stored = getDb().prepare(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
  ).get(account.user.id);
  assert.equal(stored.endpoint, endpoint);

  const removed = await request('/api/push/subscriptions', {
    method: 'DELETE',
    token: account.token,
    body: { endpoint },
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.deleted, 1);
});

test('expense edits replace the active split and append ledger history', async () => {
  const account = await createAccount('Expense Editor', 'expense-editor@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { name: 'Edit test group' },
  });
  assert.equal(group.status, 201);
  const memberId = group.body.group.my_member_id;

  const created = await request(`/api/groups/${group.body.group.id}/expenses`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Original lunch',
      amount: 1000,
      category: 'food',
      expense_date: '2026-12-01',
      payer_id: memberId,
      split_mode: 'equal',
      splits: [{ member_id: memberId }],
    },
  });
  assert.equal(created.status, 201);

  const edited = await request(`/api/expenses/${created.body.expense.id}`, {
    method: 'PATCH',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Updated lunch',
      amount: 1250,
      category: 'shopping',
      expense_date: '2026-12-02',
      note: 'Edited expense',
      payer_id: memberId,
      split_mode: 'amounts',
      splits: [{ member_id: memberId, value: 1250 }],
    },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.expense.title, 'Updated lunch');
  assert.equal(edited.body.expense.amount, 1250);
  assert.equal(edited.body.expense.category, 'shopping');
  assert.equal(edited.body.expense.note, 'Edited expense');

  const detail = await request(`/api/groups/${group.body.group.id}`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.equal(detail.status, 200);
  const expense = detail.body.expenses.find((item) => item.id === created.body.expense.id);
  assert.equal(expense.title, 'Updated lunch');
  assert.equal(expense.amount, 1250);

  const reversals = getDb().prepare(
    `SELECT COUNT(*) AS count FROM ledger_entries
     WHERE expense_id = ? AND entry_type = 'expense_edited'`,
  ).get(created.body.expense.id);
  assert.equal(reversals.count, 2);
});

test('expense history and comment mentions are visible, validated and notified', async () => {
  const owner = await createAccount('Comment Owner', 'comment-owner@test.dev');
  const member = await createAccount('Comment Member', 'comment-member@test.dev');
  const outsider = await createAccount('Comment Outsider', 'comment-outsider@test.dev');
  const createdGroup = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Expense comments test' },
  });
  assert.equal(createdGroup.status, 201);

  const joined = await request('/api/groups/join', {
    method: 'POST',
    token: member.token,
    workspaceId: member.workspaceId,
    body: { code: createdGroup.body.group.invite_code },
  });
  assert.equal(joined.status, 200);
  getDb().prepare(
    "UPDATE workspace_members SET role = 'viewer' WHERE workspace_id = ? AND user_id = ?",
  ).run(owner.workspaceId, member.user.id);
  getDb().prepare(
    "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'member')",
  ).run(owner.workspaceId, outsider.user.id);

  const createdExpense = await request(`/api/groups/${createdGroup.body.group.id}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Taxi fare',
      amount: 1800,
      expense_date: new Date().toISOString().slice(0, 10),
      payer_id: createdGroup.body.group.my_member_id,
      split_mode: 'equal',
      splits: [{ member_id: createdGroup.body.group.my_member_id }],
    },
  });
  assert.equal(createdExpense.status, 201);
  const commentsPath = `/api/expenses/${createdExpense.body.expense.id}/comments`;
  const historyPath = `/api/expenses/${createdExpense.body.expense.id}/history`;

  const emptyHistory = await request(historyPath, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(emptyHistory.status, 200);
  assert.deepEqual(emptyHistory.body.history, []);

  const edited = await request(`/api/expenses/${createdExpense.body.expense.id}`, {
    method: 'PATCH',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Updated taxi fare',
      amount: 2000,
      expense_date: new Date().toISOString().slice(0, 10),
      payer_id: createdGroup.body.group.my_member_id,
      split_mode: 'items',
      items: [
        {
          description: 'Taxi ride',
          amount: 2000,
          member_ids: [
            createdGroup.body.group.my_member_id,
            joined.body.group.my_member_id,
          ],
        },
      ],
    },
  });
  assert.equal(edited.status, 200);
  const history = await request(historyPath, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(history.body.history.length, 1);
  assert.equal(history.body.history[0].editor_name, owner.user.name);
  assert.equal(history.body.history[0].before.title, 'Taxi fare');
  assert.equal(history.body.history[0].after.title, 'Updated taxi fare');
  assert.equal(history.body.history[0].before.amount, 1800);
  assert.equal(history.body.history[0].after.amount, 2000);
  assert.equal(history.body.history[0].before.splits.length, 1);
  assert.equal(history.body.history[0].after.splits.length, 2);
  assert.equal(history.body.history[0].after.items.length, 1);
  assert.equal(history.body.history[0].after.items[0].description, 'Taxi ride');
  assert.equal(history.body.history[0].after.items[0].shares.length, 2);

  const posted = await request(commentsPath, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { body: 'Please upload the receipt when you can.', mentions: [member.user.id] },
  });
  assert.equal(posted.status, 201);
  assert.equal(posted.body.comment.author_name, owner.user.name);
  assert.equal(posted.body.comment.body, 'Please upload the receipt when you can.');
  assert.deepEqual(posted.body.comment.mentions, [{ user_id: member.user.id, name: member.user.name }]);
  const mentionNotification = getDb().prepare(
    `SELECT type, data FROM notifications
     WHERE user_id = ? AND type = 'expense_comment_mention'
     ORDER BY id DESC LIMIT 1`,
  ).get(member.user.id);
  assert.equal(mentionNotification.type, 'expense_comment_mention');
  assert.equal(JSON.parse(mentionNotification.data).expense_id, createdExpense.body.expense.id);

  const activityPath = `/api/groups/${createdGroup.body.group.id}/activity?limit=100`;
  const groupActivity = await request(activityPath, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(groupActivity.status, 200);
  const actions = groupActivity.body.activity.map((item) => item.action);
  assert.ok(actions.includes('group.created'));
  assert.ok(actions.includes('group.joined'));
  assert.ok(actions.includes('expense.created'));
  assert.ok(actions.includes('expense.edited'));
  assert.ok(groupActivity.body.activity.some((item) => (
    item.action === 'expense.comment_added'
    && item.comment_body === 'Please upload the receipt when you can.'
  )));

  const visibleToGroupMember = await request(commentsPath, {
    token: member.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(visibleToGroupMember.status, 200);
  assert.deepEqual(visibleToGroupMember.body.comments.map((comment) => comment.id), [posted.body.comment.id]);
  assert.deepEqual(visibleToGroupMember.body.comments[0].mentions, [{ user_id: member.user.id, name: member.user.name }]);

  const visibleHistory = await request(historyPath, {
    token: member.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(visibleHistory.status, 200);
  assert.equal(visibleHistory.body.history[0].after.title, 'Updated taxi fare');

  const viewerPost = await request(commentsPath, {
    method: 'POST',
    token: member.token,
    workspaceId: owner.workspaceId,
    body: { body: 'Read-only comment attempt' },
  });
  assert.equal(viewerPost.status, 403);

  const invalidMention = await request(commentsPath, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { body: 'Mention an outsider', mentions: [outsider.user.id] },
  });
  assert.equal(invalidMention.status, 400);

  const outsiderRead = await request(commentsPath, {
    token: outsider.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(outsiderRead.status, 404);
  const outsiderHistory = await request(historyPath, {
    token: outsider.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(outsiderHistory.status, 404);
  const outsiderActivity = await request(activityPath, {
    token: outsider.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(outsiderActivity.status, 404);
  const outsiderPost = await request(commentsPath, {
    method: 'POST',
    token: outsider.token,
    workspaceId: owner.workspaceId,
    body: { body: 'Not a group member' },
  });
  assert.equal(outsiderPost.status, 404);

  const blank = await request(commentsPath, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { body: '   ' },
  });
  assert.equal(blank.status, 400);
  const tooLong = await request(commentsPath, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { body: 'x'.repeat(1001) },
  });
  assert.equal(tooLong.status, 400);
});

test('TOTP setup, login challenge, recovery codes and disable', async () => {
  const account = await createAccount('Two Factor', 'twofactor@test.dev');

  const before = await request('/api/auth/2fa/status', { token: account.token });
  assert.equal(before.status, 200);
  assert.equal(before.body.enabled, false);

  const setup = await request('/api/auth/2fa/setup', { method: 'POST', token: account.token });
  assert.equal(setup.status, 200);
  assert.match(setup.body.secret, /^[A-Z2-7]{20,}$/);
  assert.match(setup.body.otpauth_url, /^otpauth:\/\/totp\//);

  const enabled = await request('/api/auth/2fa/enable', {
    method: 'POST',
    token: account.token,
    body: { code: totpCode(setup.body.secret) },
  });
  assert.equal(enabled.status, 201);
  assert.equal(enabled.body.recovery_codes.length, 8);
  const enabledStatus = await request('/api/auth/2fa/status', { token: account.token });
  assert.equal(enabledStatus.body.enabled, true);

  const challenge = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'twofactor@test.dev', password: account.password },
  });
  assert.equal(challenge.status, 401);
  assert.equal(challenge.body.error.code, 'totp_required');

  const wrong = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'twofactor@test.dev', password: account.password, totp: '000000' },
  });
  assert.equal(wrong.status, 400);

  const withTotp = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'twofactor@test.dev', password: account.password, totp: totpCode(setup.body.secret) },
  });
  assert.equal(withTotp.status, 200);

  const recovery = enabled.body.recovery_codes[0];
  const withRecovery = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'twofactor@test.dev', password: account.password, totp: recovery },
  });
  assert.equal(withRecovery.status, 200);

  const reused = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'twofactor@test.dev', password: account.password, totp: recovery },
  });
  assert.equal(reused.status, 400);

  const disabled = await request('/api/auth/2fa/disable', {
    method: 'POST',
    token: withTotp.body.token,
    body: { password: account.password, code: totpCode(setup.body.secret) },
  });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.enabled, false);
});

test('account export omits credentials and deletion preserves shared ledgers while anonymizing the member', async () => {
  const owner = await createAccount('Account Owner', 'account-owner@test.dev');
  const collaborator = await createAccount('Account Collaborator', 'account-collaborator@test.dev');
  const createdGroup = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Shared account deletion test' },
  });
  assert.equal(createdGroup.status, 201);
  const joined = await request('/api/groups/join', {
    method: 'POST',
    token: collaborator.token,
    workspaceId: collaborator.workspaceId,
    body: { code: createdGroup.body.group.invite_code },
  });
  assert.equal(joined.status, 200);
  const invitation = getDb().prepare(
    `INSERT INTO invitations (workspace_id, email, role, token, invited_by, expires_at)
     VALUES (?, ?, 'member', ?, ?, datetime('now', '+7 days'))`,
  ).run(owner.workspaceId, collaborator.user.email, 'pending-account-invite-token', owner.user.id);

  const expense = await request(`/api/groups/${createdGroup.body.group.id}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Shared dinner',
      amount: 1200,
      expense_date: new Date().toISOString().slice(0, 10),
      payer_id: createdGroup.body.group.my_member_id,
      split_mode: 'equal',
      splits: [{ member_id: createdGroup.body.group.my_member_id }, { member_id: joined.body.group.my_member_id }],
    },
  });
  assert.equal(expense.status, 201);

  const exported = await request('/api/auth/data-export', { token: owner.token });
  assert.equal(exported.status, 200);
  assert.equal(exported.body.user.email, 'account-owner@test.dev');
  assert.equal(exported.body.groups.length, 1);
  assert.equal(Object.hasOwn(exported.body.groups[0], 'invite_code'), false);
  assert.equal(exported.body.expenses[0].title, 'Shared dinner');
  assert.equal(Object.hasOwn(exported.body.user, 'password_hash'), false);
  assert.equal(Object.hasOwn(exported.body.user, 'totp_secret'), false);
  const collaboratorExport = await request('/api/auth/data-export', { token: collaborator.token });
  assert.equal(collaboratorExport.body.invitations[0].email, collaborator.user.email);
  assert.equal(Object.hasOwn(collaboratorExport.body.invitations[0], 'token'), false);

  const rejected = await request('/api/auth/delete-account', {
    method: 'POST',
    token: owner.token,
    body: { password: 'wrong-password', confirmation: 'DELETE' },
  });
  assert.equal(rejected.status, 400);

  const deleted = await request('/api/auth/delete-account', {
    method: 'POST',
    token: owner.token,
    body: { password: owner.password, confirmation: 'DELETE' },
  });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deleted, true);
  assert.equal(getDb().prepare('SELECT id FROM users WHERE id = ?').get(owner.user.id), undefined);
  assert.equal(getDb().prepare('SELECT id FROM invitations WHERE id = ?').get(Number(invitation.lastInsertRowid)), undefined);

  const workspace = getDb().prepare('SELECT owner_id FROM workspaces WHERE id = ?').get(owner.workspaceId);
  assert.equal(workspace.owner_id, collaborator.user.id);
  assert.equal(getDb().prepare('SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?').get(owner.workspaceId, collaborator.user.id).role, 'owner');
  const group = getDb().prepare('SELECT owner_id FROM groups WHERE id = ?').get(createdGroup.body.group.id);
  assert.equal(group.owner_id, collaborator.user.id);
  const anonymized = getDb().prepare('SELECT user_id, name, email FROM members WHERE group_id = ? AND user_id IS NULL ORDER BY id LIMIT 1')
    .get(createdGroup.body.group.id);
  assert.deepEqual({ ...anonymized }, { user_id: null, name: 'Deleted member', email: '' });
  const audit = getDb().prepare(
    "SELECT actor_user_id, metadata, ip_address FROM audit_log WHERE action = 'group.created' AND target_id = ?",
  ).get(createdGroup.body.group.id);
  assert.deepEqual({ ...audit }, { actor_user_id: null, metadata: '{}', ip_address: null });
  assert.equal(getDb().prepare('SELECT id FROM expenses WHERE id = ?').get(expense.body.expense.id).id, expense.body.expense.id);
  assert.equal((await request('/api/auth/me', { token: owner.token })).status, 401);
});

test('account deletion requires a valid TOTP code when two-factor authentication is enabled', async () => {
  const account = await createAccount('Protected Account', 'protected-delete@test.dev');
  const setup = await request('/api/auth/2fa/setup', { method: 'POST', token: account.token });
  const enabled = await request('/api/auth/2fa/enable', {
    method: 'POST',
    token: account.token,
    body: { code: totpCode(setup.body.secret) },
  });
  assert.equal(enabled.status, 201);

  const missingCode = await request('/api/auth/delete-account', {
    method: 'POST',
    token: account.token,
    body: { password: account.password, confirmation: 'DELETE' },
  });
  assert.equal(missingCode.status, 400);
  assert.ok(getDb().prepare('SELECT id FROM users WHERE id = ?').get(account.user.id));

  const deleted = await request('/api/auth/delete-account', {
    method: 'POST',
    token: account.token,
    body: { password: account.password, code: totpCode(setup.body.secret), confirmation: 'DELETE' },
  });
  assert.equal(deleted.status, 200);
  assert.equal(getDb().prepare('SELECT id FROM users WHERE id = ?').get(account.user.id), undefined);
  assert.equal(getDb().prepare('SELECT id FROM workspaces WHERE id = ?').get(account.workspaceId), undefined);
});

test('recurring schedules materialise once per due date and clamp month ends', async () => {
  const account = await createAccount('Recurring Owner', 'recurring@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { name: 'Household' },
  });
  assert.equal(group.status, 201);
  const groupId = group.body.group.id;
  const aliceId = group.body.group.my_member_id;

  const schedule = await request(`/api/groups/${groupId}/recurring`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Rent',
      amount: 300000,
      category: 'bills',
      payer_id: aliceId,
      member_ids: [aliceId],
      frequency: 'monthly',
      start_date: '2026-01-05',
      note: 'Monthly rent',
    },
  });
  assert.equal(schedule.status, 201);
  const scheduleId = schedule.body.recurring.id;

  const firstRun = await request('/api/workspace/recurring/run', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { today: '2026-03-05' },
  });
  assert.equal(firstRun.status, 200);
  assert.equal(firstRun.body.run.created, 3);

  const expenses = await request(`/api/groups/${groupId}/expenses`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.equal(expenses.body.expenses.length, 3);
  assert.deepEqual(
    expenses.body.expenses.map((expense) => expense.expense_date).sort(),
    ['2026-01-05', '2026-02-05', '2026-03-05'],
  );
  assert.ok(expenses.body.expenses.every((expense) => expense.recurring_id === scheduleId));

  const secondRun = await request('/api/workspace/recurring/run', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { today: '2026-03-05' },
  });
  assert.equal(secondRun.body.run.created, 0);

  const list = await request(`/api/groups/${groupId}/recurring`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.equal(list.body.recurring[0].next_run_date, '2026-04-05');

  const paused = await request(`/api/recurring/${scheduleId}`, {
    method: 'PATCH',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { active: false },
  });
  assert.equal(paused.status, 200);
  assert.equal(paused.body.recurring.active, 0);

  const deleted = await request(`/api/recurring/${scheduleId}`, {
    method: 'DELETE',
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.equal(deleted.status, 200);
});

test('creating a workspace keeps the requested name', async () => {
  const account = await createAccount('Workspace Owner', 'workspace-name@test.dev');
  const created = await request('/api/workspaces', {
    method: 'POST',
    token: account.token,
    body: { name: 'Northwind' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.workspace.name, 'Northwind');

  const list = await request('/api/workspaces', { token: account.token });
  assert.equal(list.body.workspaces.find((workspace) => workspace.id === created.body.workspace.id).name, 'Northwind');
});

test('monthly recurring returns to its anchored day after a short month', async () => {
  const account = await createAccount('Month End Owner', 'month-end@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { name: 'Month End' },
  });
  const groupId = group.body.group.id;
  const ownerId = group.body.group.my_member_id;

  const schedule = await request(`/api/groups/${groupId}/recurring`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Rent',
      amount: 1000,
      category: 'bills',
      payer_id: ownerId,
      member_ids: [ownerId],
      frequency: 'monthly',
      start_date: '2026-01-31',
      end_date: '2026-04-30',
    },
  });
  assert.equal(schedule.status, 201);

  const run = await request('/api/workspace/recurring/run', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { today: '2026-04-30' },
  });
  assert.equal(run.body.run.created, 4);

  const expenses = await request(`/api/groups/${groupId}/expenses`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.deepEqual(
    expenses.body.expenses.map((expense) => expense.expense_date).sort(),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'],
  );

  const secondRun = await request('/api/workspace/recurring/run', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { today: '2026-04-30' },
  });
  assert.equal(secondRun.body.run.created, 0);

  const list = await request(`/api/groups/${groupId}/recurring`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.equal(list.body.recurring[0].active, 0);
  assert.equal(list.body.recurring[0].next_run_date, '2026-05-31');
});

test('notification outbox delivers email and weekly digests queue once', async () => {
  const alice = await createAccount('Digest Alice', 'digest-alice@test.dev');
  const bob = await createAccount('Digest Bob', 'digest-bob@test.dev');

  const group = await request('/api/groups', {
    method: 'POST',
    token: alice.token,
    workspaceId: alice.workspaceId,
    body: { name: 'Digest Group' },
  });
  const groupId = group.body.group.id;
  const joined = await request('/api/groups/join', {
    method: 'POST',
    token: bob.token,
    body: { code: group.body.group.invite_code },
  });
  assert.equal(joined.status, 200);

  const detail = await request(`/api/groups/${groupId}`, {
    token: alice.token,
    workspaceId: alice.workspaceId,
  });
  const aliceId = detail.body.members.find((member) => member.user_id === alice.user.id).id;
  const bobId = detail.body.members.find((member) => member.user_id === bob.user.id).id;

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: alice.token,
    workspaceId: alice.workspaceId,
    body: {
      title: 'Digest dinner',
      amount: 10000,
      category: 'food',
      expense_date: '2026-03-01',
      payer_id: aliceId,
      split_mode: 'equal',
      splits: [{ member_id: aliceId }, { member_id: bobId }],
    },
  });
  assert.equal(expense.status, 201);

  const queued = await request('/api/workspace/outbox', {
    token: alice.token,
    workspaceId: alice.workspaceId,
  });
  assert.ok(queued.body.outbox.some((item) => item.subject.includes('Digest Group')));

  const delivery = await request('/api/workspace/outbox/process', {
    method: 'POST',
    token: alice.token,
    workspaceId: alice.workspaceId,
    body: { limit: 20 },
  });
  assert.equal(delivery.status, 200);
  assert.ok(delivery.body.delivery.sent >= 1);
  assert.ok(mail.sentEmails.some((message) => message.to === 'digest-bob@test.dev' && message.subject.includes('Digest Group')));

  const digest = await request('/api/workspace/digest/run', {
    method: 'POST',
    token: alice.token,
    workspaceId: alice.workspaceId,
    body: { force: true },
  });
  assert.equal(digest.status, 200);
  assert.equal(digest.body.digest.queued, 1);
  assert.equal(digest.body.delivery.sent, 1);
  assert.ok(mail.sentEmails.some((message) => message.to === 'digest-bob@test.dev' && message.subject.includes('weekly digest')));

  const again = await request('/api/workspace/digest/run', {
    method: 'POST',
    token: alice.token,
    workspaceId: alice.workspaceId,
    body: {},
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.digest.workspaces, 0);
});

test('removing a workspace member stops group notifications and email', async () => {
  const owner = await createAccount('Notify Owner', 'notify-owner@test.dev');
  const removed = await createAccount('Notify Removed', 'notify-removed@test.dev');

  const group = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Notify Group' },
  });
  assert.equal(group.status, 201);
  const groupId = group.body.group.id;
  const ownerMemberId = group.body.group.my_member_id;

  const added = await request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: removed.user.name, email: removed.user.email },
  });
  assert.equal(added.status, 201);

  const db = getDb();
  const countFor = (table) =>
    Number(
      db
        .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ? AND workspace_id = ?`)
        .get(removed.user.id, owner.workspaceId).count,
    );
  assert.ok(countFor('notifications') >= 1, 'group membership should notify the added user');

  const removal = await request(`/api/workspace/members/${removed.user.id}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(removal.status, 200);

  const notificationsBefore = countFor('notifications');
  const outboxBefore = countFor('notification_outbox');

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Post-removal dinner',
      amount: 500,
      category: 'food',
      expense_date: '2026-03-02',
      payer_id: ownerMemberId,
      split_mode: 'equal',
      splits: [{ member_id: ownerMemberId }],
    },
  });
  assert.equal(expense.status, 201);
  assert.equal(countFor('notifications'), notificationsBefore);
  assert.equal(countFor('notification_outbox'), outboxBefore);
});

test('balances include every settlement, not just the most recent 50', async () => {
  const owner = await createAccount('Ledger Owner', 'ledger-owner@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Many Payments' },
  });
  assert.equal(group.status, 201);
  const groupId = group.body.group.id;
  const ownerId = group.body.group.my_member_id;

  const friend = await request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Paying Friend' },
  });
  assert.equal(friend.status, 201);
  const friendId = friend.body.member.id;

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Shared cost',
      amount: 1000,
      category: 'other',
      expense_date: '2026-01-01',
      payer_id: ownerId,
      split_mode: 'equal',
      splits: [{ member_id: ownerId }, { member_id: friendId }],
    },
  });
  assert.equal(expense.status, 201);

  for (let index = 0; index < 51; index += 1) {
    // The global API limiter is keyed per IP before auth runs, and this file
    // already makes many requests. Clear the bucket so the fixture can post.
    if (index % 10 === 0) getDb().prepare('DELETE FROM rate_limits').run();
    const settlement = await request(`/api/groups/${groupId}/settlements`, {
      method: 'POST',
      token: owner.token,
      workspaceId: owner.workspaceId,
      body: { from_id: friendId, to_id: ownerId, amount: 10 },
    });
    assert.equal(settlement.status, 201);
  }

  const detail = await request(`/api/groups/${groupId}`, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.settlements.length, 51);
  assert.equal(detail.body.balances_list.find((member) => member.id === ownerId).balance, -10);
  assert.equal(detail.body.balances_list.find((member) => member.id === friendId).balance, 10);
});

test('monthly budgets report spending and alert once at 80 and 100 percent', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const account = await createAccount('Budget Owner', 'budget-owner@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { name: 'Budget Group' },
  });
  const groupId = group.body.group.id;
  const memberId = group.body.group.my_member_id;
  const today = new Date().toISOString().slice(0, 10);

  const saved = await request(`/api/groups/${groupId}/budgets`, {
    method: 'PUT',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { category: 'food', amount: 10000 },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.budget.amount, 10000);
  const secondBudget = await request(`/api/groups/${groupId}/budgets`, {
    method: 'PUT',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { category: 'travel', amount: 10000 },
  });
  assert.equal(secondBudget.status, 200);

  async function addExpense(amount, title, category = 'food') {
    return request(`/api/groups/${groupId}/expenses`, {
      method: 'POST',
      token: account.token,
      workspaceId: account.workspaceId,
      body: {
        title,
        amount,
        category,
        expense_date: today,
        payer_id: memberId,
        split_mode: 'equal',
        splits: [{ member_id: memberId }],
      },
    });
  }

  assert.equal((await addExpense(8000, 'Groceries one')).status, 201);
  const progress = await request(`/api/groups/${groupId}/budgets?month=${today.slice(0, 7)}`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  assert.equal(progress.body.budgets[0].spent, 8000);
  assert.equal(progress.body.budgets[0].percent, 80);

  assert.equal((await addExpense(3000, 'Groceries two')).status, 201);
  assert.equal((await addExpense(1000, 'Groceries three')).status, 201);
  assert.equal((await addExpense(11000, 'Flights', 'travel')).status, 201);
  const alerts = getDb()
    .prepare("SELECT type FROM notifications WHERE user_id = ? AND type LIKE 'budget_%' ORDER BY id")
    .all(account.user.id)
    .map((row) => row.type);
  assert.deepEqual(alerts, [
    'budget_near_limit',
    'budget_exceeded',
    'budget_near_limit',
    'budget_exceeded',
  ]);

  const invalid = await request(`/api/groups/${groupId}/budgets`, {
    method: 'PUT',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { category: 'unknown', amount: 10000 },
  });
  assert.equal(invalid.status, 400);
});

test('only the creditor can send one settlement reminder per day', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const owner = await createAccount('Creditor', 'creditor@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Reminder Group' },
  });
  const groupId = group.body.group.id;
  const creditorId = group.body.group.my_member_id;
  const guest = await request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Debtor', email: 'debtor@test.dev' },
  });
  const debtorId = guest.body.member.id;
  const today = new Date().toISOString().slice(0, 10);
  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Shared meal',
      amount: 1000,
      category: 'food',
      expense_date: today,
      payer_id: creditorId,
      split_mode: 'equal',
      splits: [{ member_id: creditorId }, { member_id: debtorId }],
    },
  });
  assert.equal(expense.status, 201);

  const reminder = await request(`/api/groups/${groupId}/settlement-reminders`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { from_id: debtorId, to_id: creditorId },
  });
  assert.equal(reminder.status, 201);
  assert.equal(
    getDb().prepare("SELECT COUNT(*) AS count FROM notification_outbox WHERE recipient_email = 'debtor@test.dev'").get().count,
    1,
  );

  const repeated = await request(`/api/groups/${groupId}/settlement-reminders`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { from_id: debtorId, to_id: creditorId },
  });
  assert.equal(repeated.status, 409);

  const outsiderAttempt = await request(`/api/groups/${groupId}/settlement-reminders`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { from_id: creditorId, to_id: debtorId },
  });
  assert.equal(outsiderAttempt.status, 403);
});

test('receipt uploads are bounded, private to group members and removable', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const owner = await createAccount('Receipt Owner', 'receipt-owner@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Receipt Group' },
  });
  const groupId = group.body.group.id;
  const memberId = group.body.group.my_member_id;
  const today = new Date().toISOString().slice(0, 10);
  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Receipt test',
      amount: 2500,
      category: 'other',
      expense_date: today,
      payer_id: memberId,
      split_mode: 'equal',
      splits: [{ member_id: memberId }],
    },
  });
  const expenseId = expense.body.expense.expense_id || expense.body.expense.id;
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1), Buffer.from([0xff, 0xd9])]).toString('base64');

  const uploaded = await request(`/api/expenses/${expenseId}/receipt`, {
    method: 'PUT',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { image_base64: jpeg },
  });
  assert.equal(uploaded.status, 200);

  const stored = await request(`/api/expenses/${expenseId}/receipt`, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(stored.body.receipt.image_base64, jpeg);

  const outsider = await createAccount('Receipt Outsider', 'receipt-outsider@test.dev');
  const privateReceipt = await request(`/api/expenses/${expenseId}/receipt`, {
    token: outsider.token,
    workspaceId: outsider.workspaceId,
  });
  assert.equal(privateReceipt.status, 404);

  const tooLarge = await request(`/api/expenses/${expenseId}/receipt`, {
    method: 'PUT',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { image_base64: `/${'A'.repeat(1_228_804)}` },
  });
  assert.equal(tooLarge.status, 400);

  const removed = await request(`/api/expenses/${expenseId}/receipt`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(removed.status, 200);
  const empty = await request(`/api/expenses/${expenseId}/receipt`, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(empty.body.receipt, null);
});

test('itemized expenses persist line assignments and allocate tax and tip proportionally', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const account = await createAccount('Itemized Owner', 'itemized-owner@test.dev');
  const group = await request('/api/groups', {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { name: 'Itemized Group' },
  });
  const groupId = group.body.group.id;
  const ownerId = group.body.group.my_member_id;
  const guest = await request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: { name: 'Shared Item Guest' },
  });
  const guestId = guest.body.member.id;
  const today = new Date().toISOString().slice(0, 10);

  const created = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Dinner bill',
      amount: 1800,
      category: 'food',
      expense_date: today,
      payer_id: ownerId,
      split_mode: 'items',
      items: [
        { description: 'Shared meal', amount: 1000, member_ids: [ownerId, guestId] },
        { description: 'Drink', amount: 500, member_ids: [guestId] },
      ],
      tax_amount: 150,
      tip_amount: 150,
    },
  });

  assert.equal(created.status, 201);
  assert.deepEqual(created.body.expense.splits.map(({ member_id, amount }) => ({ member_id, amount })), [
    { member_id: ownerId, amount: 600 },
    { member_id: guestId, amount: 1200 },
  ]);
  assert.equal(created.body.expense.items.length, 2);

  const listed = await request(`/api/groups/${groupId}/expenses`, {
    token: account.token,
    workspaceId: account.workspaceId,
  });
  const stored = listed.body.expenses.find((expense) => expense.id === created.body.expense.id);
  assert.equal(stored.tax_amount, 150);
  assert.equal(stored.tip_amount, 150);
  assert.deepEqual(stored.items.map((item) => item.description), ['Shared meal', 'Drink']);
  assert.deepEqual(stored.splits.map(({ member_id, amount }) => ({ member_id, amount })), [
    { member_id: ownerId, amount: 600 },
    { member_id: guestId, amount: 1200 },
  ]);

  const mismatchedTotal = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Wrong total',
      amount: 1801,
      expense_date: today,
      payer_id: ownerId,
      split_mode: 'items',
      items: [{ description: 'Meal', amount: 1800, member_ids: [ownerId] }],
    },
  });
  assert.equal(mismatchedTotal.status, 400);

  const outsideMember = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Outside member',
      amount: 100,
      expense_date: today,
      payer_id: ownerId,
      split_mode: 'items',
      items: [{ description: 'Meal', amount: 100, member_ids: [999999] }],
    },
  });
  assert.equal(outsideMember.status, 400);

  const imported = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: account.token,
    workspaceId: account.workspaceId,
    body: {
      title: 'Imported expense with tax',
      amount: 1000,
      category: 'food',
      expense_date: today,
      payer_id: ownerId,
      split_mode: 'amounts',
      splits: [{ member_id: ownerId, value: 1000 }],
      tax_amount: 100,
      tip_amount: 50,
    },
  });
  assert.equal(imported.status, 201);
  assert.equal(imported.body.expense.tax_amount, 100);
  assert.equal(imported.body.expense.tip_amount, 50);
});

test('UPI details are validated and exposed only to the current debtor for INR suggestions', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const creditor = await createAccount('UPI Creditor', 'upi-creditor@test.dev');
  const debtor = await createAccount('UPI Debtor', 'upi-debtor@test.dev');
  const savedDetails = await request('/api/auth/payment-details', {
    method: 'PATCH',
    token: creditor.token,
    body: { upi_id: 'creditor.name@okaxis' },
  });
  assert.equal(savedDetails.status, 200);
  assert.equal(savedDetails.body.upi_id, 'creditor.name@okaxis');

  const invalidDetails = await request('/api/auth/payment-details', {
    method: 'PATCH',
    token: creditor.token,
    body: { upi_id: 'not-a-valid-upi-id' },
  });
  assert.equal(invalidDetails.status, 400);

  const groupResponse = await request('/api/groups', {
    method: 'POST',
    token: creditor.token,
    workspaceId: creditor.workspaceId,
    body: { name: 'UPI Settlement Group' },
  });
  const groupId = groupResponse.body.group.id;
  const creditorMemberId = groupResponse.body.group.my_member_id;
  const joined = await request('/api/groups/join', {
    method: 'POST',
    token: debtor.token,
    workspaceId: debtor.workspaceId,
    body: { code: groupResponse.body.group.invite_code },
  });
  const debtorMemberId = joined.body.group.my_member_id;
  const workspaceId = joined.body.workspace_id;
  const today = new Date().toISOString().slice(0, 10);

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: creditor.token,
    workspaceId: creditor.workspaceId,
    body: {
      title: 'Shared dinner',
      amount: 1000,
      expense_date: today,
      payer_id: creditorMemberId,
      split_mode: 'equal',
      splits: [{ member_id: debtorMemberId }],
    },
  });
  assert.equal(expense.status, 201);

  const debtorGroup = await request(`/api/groups/${groupId}`, {
    token: debtor.token,
    workspaceId,
  });
  assert.equal(debtorGroup.body.suggestions[0].from_id, debtorMemberId);
  assert.equal(debtorGroup.body.suggestions[0].to_upi_id, 'creditor.name@okaxis');

  const creditorGroup = await request(`/api/groups/${groupId}`, {
    token: creditor.token,
    workspaceId: creditor.workspaceId,
  });
  assert.equal(Object.hasOwn(creditorGroup.body.suggestions[0], 'to_upi_id'), false);

  const usdGroupResponse = await request('/api/groups', {
    method: 'POST',
    token: creditor.token,
    workspaceId: creditor.workspaceId,
    body: { name: 'USD Settlement Group', currency: 'USD' },
  });
  const usdGroupId = usdGroupResponse.body.group.id;
  const usdCreditorMemberId = usdGroupResponse.body.group.my_member_id;
  const usdJoined = await request('/api/groups/join', {
    method: 'POST',
    token: debtor.token,
    workspaceId: debtor.workspaceId,
    body: { code: usdGroupResponse.body.group.invite_code },
  });
  const usdDebtorMemberId = usdJoined.body.group.my_member_id;
  const usdExpense = await request(`/api/groups/${usdGroupId}/expenses`, {
    method: 'POST',
    token: creditor.token,
    workspaceId: creditor.workspaceId,
    body: {
      title: 'Shared meal',
      amount: 1000,
      expense_date: today,
      payer_id: usdCreditorMemberId,
      split_mode: 'equal',
      splits: [{ member_id: usdDebtorMemberId }],
    },
  });
  assert.equal(usdExpense.status, 201);
  const usdDebtorGroup = await request(`/api/groups/${usdGroupId}`, {
    token: debtor.token,
    workspaceId: usdJoined.body.workspace_id,
  });
  assert.equal(Object.hasOwn(usdDebtorGroup.body.suggestions[0], 'to_upi_id'), false);

  const currentDetails = await request('/api/auth/payment-details', { token: creditor.token });
  assert.equal(currentDetails.body.upi_id, 'creditor.name@okaxis');
  const clearedDetails = await request('/api/auth/payment-details', {
    method: 'PATCH',
    token: creditor.token,
    body: { upi_id: '  ' },
  });
  assert.equal(clearedDetails.body.upi_id, '');
});

test('group members can be removed only at zero balance and historical records stay protected', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const owner = await createAccount('Removal Owner', 'removal-owner@test.dev');
  const friend = await createAccount('Removal Friend', 'removal-friend@test.dev');
  const createdGroup = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Removal Group' },
  });
  assert.equal(createdGroup.status, 201);
  const groupId = createdGroup.body.group.id;
  const ownerMemberId = createdGroup.body.group.my_member_id;

  const joined = await request('/api/groups/join', {
    method: 'POST',
    token: friend.token,
    body: { code: createdGroup.body.group.invite_code },
  });
  assert.equal(joined.status, 200);
  const friendMemberId = joined.body.group.my_member_id;
  const workspaceId = joined.body.workspace_id;

  const expense = await request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Shared dinner',
      amount: 600,
      expense_date: new Date().toISOString().slice(0, 10),
      payer_id: ownerMemberId,
      split_mode: 'equal',
      splits: [{ member_id: ownerMemberId }, { member_id: friendMemberId }],
    },
  });
  assert.equal(expense.status, 201);

  const notYetSettled = await request(`/api/groups/${groupId}/members/${friendMemberId}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(notYetSettled.status, 409);

  const schedule = await request(`/api/groups/${groupId}/recurring`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title: 'Shared rent',
      amount: 1000,
      payer_id: ownerMemberId,
      member_ids: [ownerMemberId, friendMemberId],
      frequency: 'monthly',
      start_date: '2099-01-01',
    },
  });
  assert.equal(schedule.status, 201);

  const settlement = await request(`/api/groups/${groupId}/settlements`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { from_id: friendMemberId, to_id: ownerMemberId, amount: 300 },
  });
  assert.equal(settlement.status, 201);

  const forbiddenRemoval = await request(`/api/groups/${groupId}/members/${friendMemberId}`, {
    method: 'DELETE',
    token: friend.token,
    workspaceId,
  });
  assert.equal(forbiddenRemoval.status, 403);

  const scheduledRemoval = await request(`/api/groups/${groupId}/members/${friendMemberId}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(scheduledRemoval.status, 409);

  const deletedSchedule = await request(`/api/recurring/${schedule.body.recurring.id}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(deletedSchedule.status, 200);

  const removed = await request(`/api/groups/${groupId}/members/${friendMemberId}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.balance, 0);
  assert.ok(getDb().prepare('SELECT removed_at FROM members WHERE id = ?').get(friendMemberId).removed_at);

  const detail = await request(`/api/groups/${groupId}`, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.deepEqual(detail.body.members.map((member) => member.id), [ownerMemberId]);
  assert.equal(detail.body.expenses[0].splits.find((split) => split.member_id === friendMemberId).member_name, 'Removal Friend');
  assert.equal(detail.body.settlements[0].from_id, friendMemberId);

  const reversedExpense = await request(`/api/expenses/${expense.body.expense.id}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(reversedExpense.status, 409);
  const reversedSettlement = await request(`/api/settlements/${settlement.body.settlement.id}`, {
    method: 'DELETE',
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(reversedSettlement.status, 409);
  assert.equal(getDb().prepare('SELECT reversed_at FROM expenses WHERE id = ?').get(expense.body.expense.id).reversed_at, null);
  assert.equal(getDb().prepare('SELECT reversed_at FROM settlements WHERE id = ?').get(settlement.body.settlement.id).reversed_at, null);

  const reactivated = await request(`/api/groups/${groupId}/members`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: friend.user.name, email: friend.user.email },
  });
  assert.equal(reactivated.status, 201);
  assert.equal(reactivated.body.member.id, friendMemberId);
  assert.equal(getDb().prepare('SELECT removed_at FROM members WHERE id = ?').get(friendMemberId).removed_at, null);
});

test('group analytics honors date filters, cumulative balances, and the signed-in member', async () => {
  getDb().prepare('DELETE FROM rate_limits').run();
  const owner = await createAccount('Analytics Owner', 'analytics-owner@test.dev');
  const friend = await createAccount('Analytics Friend', 'analytics-friend@test.dev');
  const createdGroup = await request('/api/groups', {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: { name: 'Analytics Group' },
  });
  assert.equal(createdGroup.status, 201);

  const groupId = createdGroup.body.group.id;
  const ownerMemberId = createdGroup.body.group.my_member_id;
  const joined = await request('/api/groups/join', {
    method: 'POST',
    token: friend.token,
    body: { code: createdGroup.body.group.invite_code },
  });
  assert.equal(joined.status, 200);
  const friendMemberId = joined.body.group.my_member_id;
  const workspaceId = joined.body.workspace_id;

  const dateDaysAgo = (days) => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
  };
  const createExpense = (title, amount, expenseDate) => request(`/api/groups/${groupId}/expenses`, {
    method: 'POST',
    token: owner.token,
    workspaceId: owner.workspaceId,
    body: {
      title,
      amount,
      category: 'food',
      expense_date: expenseDate,
      payer_id: ownerMemberId,
      split_mode: 'equal',
      splits: [{ member_id: ownerMemberId }, { member_id: friendMemberId }],
    },
  });

  assert.equal((await createExpense('Older expense', 10000, dateDaysAgo(40))).status, 201);
  assert.equal((await createExpense('Recent expense', 4000, dateDaysAgo(2))).status, 201);
  const settlement = await request(`/api/groups/${groupId}/settlements`, {
    method: 'POST',
    token: friend.token,
    workspaceId,
    body: { from_id: friendMemberId, to_id: ownerMemberId, amount: 1000 },
  });
  assert.equal(settlement.status, 201);

  const weekly = await request(`/api/groups/${groupId}/analytics?period=week&group_by=day`, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(weekly.status, 200);
  assert.equal(weekly.body.analytics.summary.total_expenses, 4000);
  assert.equal(weekly.body.analytics.summary.expense_count, 1);
  assert.equal(weekly.body.analytics.summary.total_settlements, 1000);
  assert.equal(weekly.body.analytics.summary.net_balance, 6000);
  assert.equal(weekly.body.analytics.my_member_id, ownerMemberId);

  const startDate = dateDaysAgo(7);
  const endDate = dateDaysAgo(1);
  const historicalWindow = await request(
    `/api/groups/${groupId}/analytics?start_date=${startDate}&end_date=${endDate}&group_by=day`,
    { token: owner.token, workspaceId: owner.workspaceId },
  );
  assert.equal(historicalWindow.status, 200);
  assert.equal(historicalWindow.body.analytics.summary.total_expenses, 4000);
  assert.equal(historicalWindow.body.analytics.summary.total_settlements, 0);
  assert.equal(historicalWindow.body.analytics.summary.net_balance, 6000);
  assert.equal(historicalWindow.body.analytics.balanceTrend.at(-1).balances[ownerMemberId], 7000);
  assert.equal(historicalWindow.body.analytics.memberComparison.find((member) => member.member_id === ownerMemberId).balance, 6000);

  const friendView = await request(`/api/groups/${groupId}/analytics?period=week`, {
    token: friend.token,
    workspaceId,
  });
  assert.equal(friendView.status, 200);
  assert.equal(friendView.body.analytics.my_member_id, friendMemberId);
  assert.equal(friendView.body.analytics.summary.net_balance, -6000);

  const invalidRange = await request(`/api/groups/${groupId}/analytics?start_date=${dateDaysAgo(1)}&end_date=${dateDaysAgo(2)}`, {
    token: owner.token,
    workspaceId: owner.workspaceId,
  });
  assert.equal(invalidRange.status, 400);
});
