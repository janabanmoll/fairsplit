function rows(db, sql, ids) {
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(', ');
  return db.prepare(sql.replaceAll('{ids}', placeholders)).all(...ids).map((row) => ({ ...row }));
}

export function exportAccountData(db, userId) {
  const user = db.prepare(
    `SELECT id, name, email, email_verified_at, upi_id, created_at
     FROM users WHERE id = ?`,
  ).get(userId);
  const workspaces = db.prepare(
    `SELECT w.id, w.name, w.slug, w.created_at, wm.role, wm.joined_at
     FROM workspaces w
     JOIN workspace_members wm ON wm.workspace_id = w.id
     WHERE wm.user_id = ?
     ORDER BY w.id`,
  ).all(userId).map((row) => ({ ...row }));
  const groups = db.prepare(
    `SELECT DISTINCT g.id
     FROM groups g
     LEFT JOIN members m ON m.group_id = g.id AND m.user_id = ?
     WHERE m.id IS NOT NULL OR g.owner_id = ?
        OR EXISTS (SELECT 1 FROM expenses e WHERE e.group_id = g.id AND e.created_by = ?)
        OR EXISTS (SELECT 1 FROM settlements s WHERE s.group_id = g.id AND s.created_by = ?)`,
  ).all(userId, userId, userId, userId).map((row) => Number(row.id));
  const groupCollections = [
    ['groups', 'SELECT id, workspace_id, name, description, owner_id, currency, created_at FROM groups WHERE id IN ({ids}) ORDER BY id'],
    ['group_members', 'SELECT * FROM members WHERE group_id IN ({ids}) ORDER BY group_id, id'],
    ['expenses', 'SELECT * FROM expenses WHERE group_id IN ({ids}) ORDER BY group_id, id'],
    ['expense_splits', 'SELECT s.* FROM expense_splits s JOIN expenses e ON e.id = s.expense_id WHERE e.group_id IN ({ids}) ORDER BY e.group_id, s.expense_id, s.id'],
    ['expense_items', 'SELECT i.* FROM expense_items i JOIN expenses e ON e.id = i.expense_id WHERE e.group_id IN ({ids}) ORDER BY e.group_id, i.expense_id, i.position'],
    ['expense_item_splits', 'SELECT s.* FROM expense_item_splits s JOIN expense_items i ON i.id = s.item_id JOIN expenses e ON e.id = i.expense_id WHERE e.group_id IN ({ids}) ORDER BY e.group_id, i.expense_id, s.item_id, s.member_id'],
    ['expense_receipts', 'SELECT r.* FROM expense_receipts r JOIN expenses e ON e.id = r.expense_id WHERE e.group_id IN ({ids}) ORDER BY e.group_id, r.expense_id'],
    ['settlements', 'SELECT * FROM settlements WHERE group_id IN ({ids}) ORDER BY group_id, id'],
    ['ledger_entries', 'SELECT * FROM ledger_entries WHERE group_id IN ({ids}) ORDER BY group_id, id'],
    ['recurring_expenses', 'SELECT * FROM recurring_expenses WHERE group_id IN ({ids}) ORDER BY group_id, id'],
    ['group_budgets', 'SELECT * FROM group_budgets WHERE group_id IN ({ids}) ORDER BY group_id, id'],
    ['settlement_reminders', 'SELECT * FROM settlement_reminders WHERE group_id IN ({ids}) ORDER BY group_id, id'],
  ];
  const related = Object.fromEntries(groupCollections.map(([key, sql]) => [key, rows(db, sql, groups)]));
  const budgetIds = related.group_budgets.map((budget) => budget.id);
  related.budget_alerts = rows(
    db,
    'SELECT * FROM budget_alerts WHERE budget_id IN ({ids}) ORDER BY budget_id, month, threshold',
    budgetIds,
  );

  return {
    exported_at: new Date().toISOString(),
    format_version: 1,
    user: user ? { ...user } : null,
    workspace_memberships: workspaces,
    ...related,
    invitations: db.prepare(
      `SELECT id, workspace_id, email, role, invited_by, expires_at, accepted_at, created_at
       FROM invitations
       WHERE invited_by = ? OR lower(email) = lower(?)
       ORDER BY id`,
    ).all(userId, user.email).map((row) => ({ ...row })),
    audit_events: db.prepare(
      'SELECT id, workspace_id, action, target_type, target_id, metadata, ip_address, created_at FROM audit_log WHERE actor_user_id = ? ORDER BY id',
    ).all(userId).map((row) => ({ ...row })),
    notifications: db.prepare(
      'SELECT id, workspace_id, type, title, body, data, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY id',
    ).all(userId).map((row) => ({ ...row })),
    notification_outbox: db.prepare(
      `SELECT id, workspace_id, channel, subject, body, status, attempts, recipient_email,
              processed_at, last_error, created_at
       FROM notification_outbox WHERE user_id = ? ORDER BY id`,
    ).all(userId).map((row) => ({ ...row })),
  };
}

export function deleteAccountData(db, userId) {
  const user = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
  const memberships = db.prepare(
    `SELECT w.id, w.owner_id
     FROM workspaces w
     JOIN workspace_members wm ON wm.workspace_id = w.id
     WHERE wm.user_id = ?
     ORDER BY w.id`,
  ).all(userId).map((row) => ({ ...row }));

  for (const workspace of memberships) {
    const successor = db.prepare(
      `SELECT user_id
       FROM workspace_members
       WHERE workspace_id = ? AND user_id <> ?
       ORDER BY CASE role WHEN 'admin' THEN 0 WHEN 'member' THEN 1 ELSE 2 END, id
       LIMIT 1`,
    ).get(workspace.id, userId);

    if (!successor) {
      db.prepare('DELETE FROM groups WHERE workspace_id = ?').run(workspace.id);
      db.prepare('DELETE FROM workspaces WHERE id = ?').run(workspace.id);
      continue;
    }

    if (workspace.owner_id === userId) {
      db.prepare('UPDATE workspaces SET owner_id = ? WHERE id = ?').run(successor.user_id, workspace.id);
      db.prepare("UPDATE workspace_members SET role = 'member' WHERE workspace_id = ? AND role = 'owner'").run(workspace.id);
      db.prepare("UPDATE workspace_members SET role = 'owner' WHERE workspace_id = ? AND user_id = ?").run(workspace.id, successor.user_id);
    }
    db.prepare('UPDATE groups SET owner_id = ? WHERE workspace_id = ? AND owner_id = ?')
      .run(successor.user_id, workspace.id, userId);
  }

  const ownedGroups = db.prepare('SELECT id, workspace_id FROM groups WHERE owner_id = ?').all(userId);
  for (const group of ownedGroups) {
    const successor = db.prepare(
      `SELECT wm.user_id
       FROM workspace_members wm
       WHERE wm.workspace_id = ? AND wm.user_id <> ?
       ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, wm.id
       LIMIT 1`,
    ).get(group.workspace_id, userId);
    if (successor) {
      db.prepare('UPDATE groups SET owner_id = ? WHERE id = ?').run(successor.user_id, group.id);
    } else {
      db.prepare('DELETE FROM groups WHERE id = ?').run(group.id);
    }
  }

  db.prepare(
    `UPDATE members
     SET user_id = NULL, name = 'Deleted member', email = ''
     WHERE user_id = ?`,
  ).run(userId);
  db.prepare('DELETE FROM invitations WHERE invited_by = ? OR lower(email) = lower(?)').run(userId, user.email);
  db.prepare('DELETE FROM notification_outbox WHERE user_id = ? OR lower(recipient_email) = lower(?)')
    .run(userId, user.email);
  db.prepare("UPDATE audit_log SET actor_user_id = NULL, metadata = '{}', ip_address = NULL WHERE actor_user_id = ?")
    .run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}
