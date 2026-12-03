import { getDb, plain } from '../db.js';
import { forbidden } from '../utils/errors.js';
import { resolveWorkspace } from '../services/workspaces.js';

export function workspaceContext(req, _res, next) {
  try {
    const workspace = resolveWorkspace(getDb(), req.user.id, req.headers['x-workspace-id']);
    if (!workspace) throw forbidden('Choose a workspace you belong to');
    req.workspace = workspace;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.workspace || !roles.includes(req.workspace.role)) {
      return next(forbidden(`This action requires ${roles.join(' or ')} access`));
    }
    return next();
  };
}
