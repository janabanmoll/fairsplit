import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const spec = JSON.parse(readFileSync(path.join(root, 'openapi.json'), 'utf8'));

const methods = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const errors = [];

if (!/^3\./.test(String(spec.openapi || ''))) errors.push('openapi must be a 3.x version');
if (!spec.info?.title || !spec.info?.version) errors.push('info.title and info.version are required');
if (!spec.paths || typeof spec.paths !== 'object') errors.push('paths must be an object');

for (const [route, item] of Object.entries(spec.paths || {})) {
  if (!route.startsWith('/api/')) errors.push(`${route} must start with /api/`);
  const operations = Object.keys(item).filter((key) => methods.has(key));
  if (!operations.length) errors.push(`${route} has no HTTP operation`);
  for (const operation of operations) {
    if (!item[operation]?.responses || !Object.keys(item[operation].responses).length) {
      errors.push(`${operation.toUpperCase()} ${route} has no responses`);
    }
  }
}

const refs = new Set();
(function collect(value) {
  if (!value || typeof value !== 'object') return;
  if (typeof value.$ref === 'string') refs.add(value.$ref);
  for (const child of Object.values(value)) collect(child);
})(spec);

for (const ref of refs) {
  if (!ref.startsWith('#/')) {
    errors.push(`External $ref is not allowed: ${ref}`);
    continue;
  }
  const target = ref
    .slice(2)
    .split('/')
    .reduce((node, key) => node?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
  if (!target) errors.push(`Unresolved $ref: ${ref}`);
}

if (errors.length) {
  console.error(`OpenAPI check failed:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}

console.log(`OpenAPI OK: ${Object.keys(spec.paths).length} paths, ${refs.size} refs`);
