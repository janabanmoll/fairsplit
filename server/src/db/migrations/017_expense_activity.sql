CREATE TABLE expense_edit_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id  INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  edited_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  editor_name TEXT    NOT NULL,
  before_data TEXT    NOT NULL,
  after_data  TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_expense_edit_history_expense
  ON expense_edit_history(expense_id, id);

CREATE TABLE expense_comment_mentions (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id     INTEGER NOT NULL REFERENCES expense_comments(id) ON DELETE CASCADE,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  mentioned_name TEXT    NOT NULL,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (comment_id, user_id)
);

CREATE INDEX idx_expense_comment_mentions_comment
  ON expense_comment_mentions(comment_id, id);
