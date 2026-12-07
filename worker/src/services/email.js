import { sendWithResend } from '../../../shared/emailDelivery.js';

export function appUrl(path, env = globalThis.__FAIRSPLIT_ENV__ || {}) {
  if (!env.APP_URL) throw new Error('APP_URL must be configured for transactional email links');
  const url = new URL(path, env.APP_URL);
  if (url.origin !== new URL(env.APP_URL).origin) throw new Error('Email link must remain on APP_URL origin');
  return url;
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

export async function sendTransactionalEmail({ to, subject, html, text }, env = globalThis.__FAIRSPLIT_ENV__ || {}) {
  const message = { to, subject, html, text };
  // Console delivery only — log to Worker log; never throw in dev.
  if (env.DEV_EMAIL_MODE === 'console') {
    console.info(`[development email] ${subject}\nTo: ${to}\n${text}`);
    return;
  }
  return sendWithResend(message, {
    apiKey: env.RESEND_API_KEY,
    from: env.EMAIL_FROM,
  });
}