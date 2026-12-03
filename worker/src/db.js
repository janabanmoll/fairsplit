import { MIGRATIONS, SCHEMA_SQL } from './db-sql.js';

let database = null;

function normalize(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'bigint') return Number(value);
  return value;
}

class Statement {
  constructor(db, text) {
    this.db = db;
    this.text = text;
  }

  cursor(params = []) {
    return this.db.sql.exec(this.text, ...params.map(normalize));
  }

  get(...params) {
    return this.cursor(params).toArray()[0] || undefined;
  }

  all(...params) {
    return this.cursor(params).toArray();
  }

  run(...params) {
    const cursor = this.cursor(params);
    const info = this.db.sql.exec('SELECT last_insert_rowid() AS id, changes() AS changes').one();
    return {
      lastInsertRowid: Number(info?.id ?? 0),
      changes: Number(info?.changes ?? 0),
      rowsRead: cursor.rowsRead,
      rowsWritten: cursor.rowsWritten,
    };
  }
}

class SqlAdapter {
  constructor(sql, storage) {
    this.sql = sql;
    this.storage = storage;
  }

  prepare(text) {
    return new Statement(this, text);
  }

  exec(text) {
    this.sql.exec(text).toArray();
    return this;
  }

  transaction(fn) {
    return this.storage.transactionSync(() => fn(this));
  }

  /** Create the base schema and apply every numbered migration exactly once. */
  initialize() {
    this.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
    this.exec('PRAGMA foreign_keys = ON');
    this.exec(SCHEMA_SQL);

    const applied = new Set(this.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name));
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.name)) continue;
      this.transaction(() => {
        this.exec(migration.sql);
        this.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(migration.name);
      });
    }
    return this;
  }
}

export function setDatabase(sql, storage) {
  database = new SqlAdapter(sql, storage);
  return database;
}

export function initializeDatabase() {
  return getDb().initialize();
}

export function getDb() {
  if (!database) throw new Error('Durable Object database has not been initialized');
  return database;
}

export function plain(row) {
  return row ? { ...row } : null;
}
