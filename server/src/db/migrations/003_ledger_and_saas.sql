ALTER TABLE expenses ADD COLUMN reversed_at TEXT;
ALTER TABLE settlements ADD COLUMN reversed_at TEXT;
ALTER TABLE settlements ADD COLUMN created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS ledger_entries (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id      INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  group_id          INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  expense_id        INTEGER REFERENCES expenses(id),
  settlement_id     INTEGER REFERENCES settlements(id),
  member_id         INTEGER NOT NULL REFERENCES members(id),
  direction         TEXT    NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount            INTEGER NOT NULL CHECK (amount > 0),
  entry_type        TEXT    NOT NULL,
  category          TEXT    NOT NULL DEFAULT 'other',
  description       TEXT    NOT NULL DEFAULT '',
  occurred_at       TEXT    NOT NULL,
  reverses_entry_id INTEGER REFERENCES ledger_entries(id),
  created_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id   INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action         TEXT    NOT NULL,
  target_type    TEXT    NOT NULL,
  target_id      INTEGER,
  metadata       TEXT    NOT NULL DEFAULT '{}',
  ip_address     TEXT,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          TEXT    NOT NULL,
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL DEFAULT '',
  data          TEXT    NOT NULL DEFAULT '{}',
  read_at       TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  channel       TEXT    NOT NULL DEFAULT 'email',
  subject       TEXT    NOT NULL,
  body          TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'queued',
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Backfill immutable ledger entries from existing mutable records.
INSERT INTO ledger_entries (workspace_id, group_id, expense_id, member_id, direction, amount, entry_type, category, description, occurred_at)
SELECT g.workspace_id, e.group_id, e.id, e.payer_id, 'credit', e.amount, 'expense_paid', e.category, e.title, e.expense_date
FROM expenses e JOIN groups g ON g.id = e.group_id
WHERE e.reversed_at IS NULL;

INSERT INTO ledger_entries (workspace_id, group_id, expense_id, member_id, direction, amount, entry_type, category, description, occurred_at)
SELECT g.workspace_id, e.group_id, e.id, s.member_id, 'debit', s.amount, 'expense_share', e.category, e.title, e.expense_date
FROM expenses e
JOIN expense_splits s ON s.expense_id = e.id
JOIN groups g ON g.id = e.group_id
WHERE e.reversed_at IS NULL;

-- Settlement payer is credited, receiver is debited — same convention as the
-- live ledger service and balance engine.
INSERT INTO ledger_entries (workspace_id, group_id, settlement_id, member_id, direction, amount, entry_type, category, description, occurred_at)
SELECT g.workspace_id, t.group_id, t.id, t.from_id, 'credit', t.amount, 'settlement_paid', 'settlement', a.name || ' paid ' || b.name, date(t.created_at)
FROM settlements t
JOIN groups g ON g.id = t.group_id
JOIN members a ON a.id = t.from_id
JOIN members b ON b.id = t.to_id;

INSERT INTO ledger_entries (workspace_id, group_id, settlement_id, member_id, direction, amount, entry_type, category, description, occurred_at)
SELECT g.workspace_id, t.group_id, t.id, t.to_id, 'debit', t.amount, 'settlement_received', 'settlement', a.name || ' paid ' || b.name, date(t.created_at)
FROM settlements t
JOIN groups g ON g.id = t.group_id
JOIN members a ON a.id = t.from_id
JOIN members b ON b.id = t.to_id;

CREATE INDEX IF NOT EXISTS idx_ledger_group ON ledger_entries(group_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_workspace ON ledger_entries(workspace_id);
CREATE INDEX IF NOT EXISTS idx_audit_workspace ON audit_log(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at DESC);
