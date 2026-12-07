export function setEnv(env) {
  globalThis.__FAIRSPLIT_ENV__ = env || {};
}

export const config = {
  get jwtSecret() {
    const secret = globalThis.__FAIRSPLIT_ENV__?.JWT_SECRET;
    if (!secret || secret.length < 32) {
      throw new Error('JWT_SECRET must be set to at least 32 characters');
    }
    return secret;
  },
  get allowedOrigins() {
    return (
      globalThis.__FAIRSPLIT_ENV__?.ALLOWED_ORIGINS ||
      'http://localhost:5173,http://127.0.0.1:5173,http://localhost:41730,https://localhost,capacitor://localhost'
    )
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  },
  get isProduction() {
    return globalThis.__FAIRSPLIT_ENV__?.NODE_ENV === 'production';
  },
  get autoVerifyEmails() {
    return globalThis.__FAIRSPLIT_ENV__?.AUTO_VERIFY_EMAILS === 'true';
  },
  get googleClientId() {
    return globalThis.__FAIRSPLIT_ENV__?.GOOGLE_CLIENT_ID || '';
  },
  get vapidPublicKey() {
    return globalThis.__FAIRSPLIT_ENV__?.VAPID_PUBLIC_KEY || '';
  },
  get vapidPrivateKey() {
    return globalThis.__FAIRSPLIT_ENV__?.VAPID_PRIVATE_KEY || '';
  },
  get vapidSubject() {
    return globalThis.__FAIRSPLIT_ENV__?.VAPID_SUBJECT || 'mailto:admin@fairsplit.app';
  },
};
