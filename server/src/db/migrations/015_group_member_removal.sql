ALTER TABLE members ADD COLUMN removed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_members_group_active
  ON members(group_id, removed_at, id);
