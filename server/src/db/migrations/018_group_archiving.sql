ALTER TABLE groups ADD COLUMN archived_at TEXT;

CREATE INDEX idx_groups_archive
  ON groups(workspace_id, archived_at, created_at DESC);
