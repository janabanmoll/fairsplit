import { randomBytes } from 'node:crypto';
import { plain } from '../db/index.js';

function slugify(value) {
  return String(value || 'workspace')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'workspace';
}

function uniqueSlug(db, name) {
  const base = slugify(name);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const suffix = attempt === 0 ? '' : `-${randomBytes(3).toString('hex')}`;
    const candidate = `${base}${suffix}`.slice(0, 80);
    if (!db.prepare('SELECT id FROM workspaces WHERE slug = ?').get(candidate)) return candidate;
  }
  return `${base}-${randomBytes(6).toString('hex')}`.slice(0, 80);
}

/** Create a tenant. Registration and seeding use the personal default name. */
export function createPersonalWorkspace(db, user, workspaceName = null) {
  const name = workspaceName || `${user.name || 'My'}’s workspace`;
  const slug = uniqueSlug(db, name);
  const result = db
    .prepare('INSERT INTO workspaces (name, slug, owner_id) VALUES (?, ?, ?)')
    .run(name, slug, user.id);
  const workspaceId = Number(result.lastInsertRowid);
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(workspaceId, user.id, 'owner');
  return plain(db.prepare('SELECT id, name, slug, owner_id, created_at FROM workspaces WHERE id = ?').get(workspaceId));
}

export function listWorkspaces(db, userId) {
  return db
    .prepare(
      `SELECT w.id, w.name, w.slug, w.created_at, wm.role,
              (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = w.id) AS member_count
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
       ORDER BY wm.joined_at, w.id`,
    )
    .all(userId)
    .map(plain);
}

/** Resolve the tenant for a request: explicit header wins, otherwise first membership. */
export function resolveWorkspace(db, userId, requestedId) {
  const requested = Number(requestedId);
  if (Number.isInteger(requested) && requested > 0) {
    return plain(
      db
        .prepare(
          `SELECT w.id, w.name, w.slug, w.owner_id, w.created_at, wm.role, wm.joined_at
           FROM workspaces w
           JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
           WHERE w.id = ?`,
        )
        .get(userId, requested),
    );
  }

  return plain(
    db
      .prepare(
        `SELECT w.id, w.name, w.slug, w.owner_id, w.created_at, wm.role, wm.joined_at
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ?
         ORDER BY wm.joined_at, w.id LIMIT 1`,
      )
      .get(userId),
  );
}
