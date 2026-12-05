CREATE TABLE IF NOT EXISTS group_budgets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id   INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  category   TEXT    NOT NULL CHECK (category IN ('all', 'food', 'travel', 'stay', 'shopping', 'bills', 'entertainment', 'health', 'other')),
  amount     INTEGER NOT NULL CHECK (amount > 0),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, category)
);

CREATE TABLE IF NOT EXISTS budget_alerts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  budget_id  INTEGER NOT NULL REFERENCES group_budgets(id) ON DELETE CASCADE,
  month      TEXT    NOT NULL,
  threshold  INTEGER NOT NULL CHECK (threshold IN (80, 100)),
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (budget_id, month, threshold)
);

CREATE TABLE IF NOT EXISTS settlement_reminders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id   INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  debtor_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  creditor_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  sent_by    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  CHECK (debtor_id <> creditor_id)
);

CREATE INDEX IF NOT EXISTS idx_settlement_reminders_pair
  ON settlement_reminders(group_id, debtor_id, creditor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS expense_receipts (
  expense_id   INTEGER PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,
  image_base64 TEXT    NOT NULL,
  created_by   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
