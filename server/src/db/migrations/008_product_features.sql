-- Recurring expense schedules. Each schedule stores an equal-split member list
-- so future runs stay deterministic even if the group changes later.
CREATE TABLE IF NOT EXISTS recurring_expenses (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  group_id      INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,
  amount        INTEGER NOT NULL CHECK (amount > 0),
  category      TEXT    NOT NULL DEFAULT 'other',
  payer_id      INTEGER NOT NULL REFERENCES members(id),
  member_ids    TEXT    NOT NULL DEFAULT '[]',
  frequency     TEXT    NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'yearly')),
  start_date    TEXT    NOT NULL,
  next_run_date TEXT    NOT NULL,
  end_date      TEXT,
  note          TEXT    NOT NULL DEFAULT '',
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  last_error    TEXT,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_recurring_group
  ON recurring_expenses(group_id, active, next_run_date);

CREATE INDEX IF NOT EXISTS idx_recurring_workspace
  ON recurring_expenses(workspace_id, active, next_run_date);

ALTER TABLE expenses ADD COLUMN recurring_id INTEGER REFERENCES recurring_expenses(id) ON DELETE SET NULL;

-- One generated expense per schedule per calendar date, even if the scheduler
-- runs more than once or two workers race.
CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_recurring_date
  ON expenses(recurring_id, expense_date)
  WHERE recurring_id IS NOT NULL;

-- Real outbox delivery metadata.
ALTER TABLE notification_outbox ADD COLUMN recipient_email TEXT;
ALTER TABLE notification_outbox ADD COLUMN processed_at TEXT;
ALTER TABLE notification_outbox ADD COLUMN last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_outbox_status
  ON notification_outbox(status, id);

-- Weekly digest tracking, scoped per workspace.
ALTER TABLE workspaces ADD COLUMN last_digest_at TEXT;

-- TOTP second factor and one-time recovery codes.
ALTER TABLE users ADD COLUMN totp_secret TEXT;
ALTER TABLE users ADD COLUMN totp_pending_secret TEXT;
ALTER TABLE users ADD COLUMN totp_enabled_at TEXT;

CREATE TABLE IF NOT EXISTS totp_backup_codes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash  TEXT    NOT NULL,
  used_at    TEXT,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_totp_backup_user
  ON totp_backup_codes(user_id, used_at);
