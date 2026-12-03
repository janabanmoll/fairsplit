import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

let database;

const here = path.dirname(fileURLToPath(import.meta.url));

/** Apply each numbered SQL file once, in order, and remember what ran. */
function applyMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name        TEXT PRIMARY KEY,
    applied_at  TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name));
  const directory = path.join(here, 'migrations');
  const files = readdirSync(directory).filter((file) => file.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(directory, file), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(file);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${error.message}`);
    }
  }
}

/** Lazily open the SQLite database, create the base tables and migrate it. */
export function getDb() {
  if (database) return database;

  mkdirSync(path.dirname(config.dbPath), { recursive: true });
  database = new DatabaseSync(config.dbPath);
  database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  database.exec(readFileSync(path.join(here, 'schema.sql'), 'utf8'));
  applyMigrations(database);
  return database;
}

export function closeDb() {
  database?.close();
  database = null;
}

/** Plain object copy of a sqlite row (rows are null-prototype objects). */
export function plain(row) {
  return row ? { ...row } : null;
}
