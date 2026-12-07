import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const envPath = path.join(root, '.env');

if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set to at least 32 characters');
}

export const config = {
  root,
  port: Number(process.env.PORT || 5000),
  jwtSecret,
  dbPath: path.resolve(
    root,
    process.env.FAIRSPLIT_DB_PATH || process.env.FAIRSTACK_DB_PATH || 'server/data/fairsplit.db',
  ),
  clientDist: path.join(root, 'client', 'dist'),
  allowedOrigins: (
    process.env.ALLOWED_ORIGINS ||
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:41730,https://localhost,capacitor://localhost'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  isProduction: process.env.NODE_ENV === 'production' || existsSync(path.join(root, 'client', 'dist', 'index.html')),
  autoVerifyEmails: process.env.AUTO_VERIFY_EMAILS === 'true',
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@fairsplit.app',
};
