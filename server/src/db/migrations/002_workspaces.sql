ALTER TABLE groups ADD COLUMN workspace_id INTEGER;

CREATE TABLE IF NOT EXISTS workspaces (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  slug       TEXT    NOT NULL UNIQUE,
  owner_id   INTEGER NOT NULL REFERENCES users(id),
  plan       TEXT    NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'business')),
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workspace_members (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT    NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  joined_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS invitations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email         TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member', 'viewer')),
  token         TEXT    NOT NULL UNIQUE,
  invited_by    INTEGER NOT NULL REFERENCES users(id),
  expires_at    TEXT    NOT NULL,
  accepted_at   TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

-- Move every existing account and its groups into a personal workspace.
INSERT INTO workspaces (name, slug, owner_id, plan, created_at)
SELECT name || '''s workspace', lower(replace(name, ' ', '-')) || '-' || id, id, 'free', datetime('now')
FROM users;

INSERT INTO workspace_members (workspace_id, user_id, role)
SELECT id, owner_id, 'owner' FROM workspaces;

UPDATE groups
SET workspace_id = (SELECT w.id FROM workspaces w WHERE w.owner_id = groups.owner_id)
WHERE workspace_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_groups_workspace ON groups(workspace_id);
CREATE INDEX IF NOT EXISTS idx_invitations_workspace ON invitations(workspace_id);
