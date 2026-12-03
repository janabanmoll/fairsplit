import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

function ensureSecret(file, templateFile, key) {
  const existed = existsSync(file);
  let contents = readFileSync(existed ? file : templateFile, 'utf8');
  const pattern = new RegExp(`^${key}=(.*)$`, 'm');
  const current = contents.match(pattern)?.[1]?.trim() || '';
  if (current.length < 32) {
    const replacement = `${key}=${randomBytes(32).toString('hex')}`;
    contents = pattern.test(contents)
      ? contents.replace(pattern, replacement)
      : `${contents.trimEnd()}\n${replacement}\n`;
    writeFileSync(file, contents);
    console.log(`${existed ? 'Replaced missing/weak' : 'Created'} ${file} ${key}`);
  } else if (!existed) {
    writeFileSync(file, contents);
    console.log(`Created ${file}`);
  }
}

ensureSecret('.env', '.env.example', 'JWT_SECRET');
ensureSecret('worker/.dev.vars', 'worker/.dev.vars.example', 'JWT_SECRET');
ensureSecret('worker/.dev.vars', 'worker/.dev.vars.example', 'JOBS_TOKEN');
