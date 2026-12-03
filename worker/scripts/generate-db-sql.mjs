import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const serverDb = path.join(projectRoot, 'server/src/db');
const out = path.join(projectRoot, 'worker/src/db-sql.js');

const schema = readFileSync(path.join(serverDb, 'schema.sql'), 'utf8');
const migrations = readdirSync(path.join(serverDb, 'migrations'))
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((name) => ({ name, sql: readFileSync(path.join(serverDb, 'migrations', name), 'utf8') }));

const lines = [
  '// Generated from server/src/db/schema.sql and server/src/db/migrations/*.sql.',
  '// Keep those files as the source of truth; regenerate this after changing SQL.',
  '',
  `export const SCHEMA_SQL = ${JSON.stringify(schema)};`,
  '',
  `export const MIGRATIONS = ${JSON.stringify(migrations, null, 2)};`,
  '',
];

writeFileSync(out, lines.join('\n'));
console.log(`wrote ${out} with ${migrations.length} migrations`);
