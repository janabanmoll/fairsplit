ALTER TABLE expenses
  ADD COLUMN tax_amount INTEGER NOT NULL DEFAULT 0 CHECK (tax_amount >= 0);

ALTER TABLE expenses
  ADD COLUMN tip_amount INTEGER NOT NULL DEFAULT 0 CHECK (tip_amount >= 0);

CREATE TABLE IF NOT EXISTS expense_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id  INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  description TEXT    NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  position    INTEGER NOT NULL CHECK (position >= 0),
  UNIQUE (expense_id, position)
);

CREATE TABLE IF NOT EXISTS expense_item_splits (
  item_id   INTEGER NOT NULL REFERENCES expense_items(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  amount    INTEGER NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (item_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_expense_items_expense_position
  ON expense_items(expense_id, position);
