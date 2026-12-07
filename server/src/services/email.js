import { sendWithResend } from '../../../shared/emailDelivery.js';

let transportOverride = null;

export function setEmailTransport(transport) {
  transportOverride = transport;
}

export async function sendTransactionalEmail({ to, subject, html, text }) {
  const message = { to, subject, html, text };
  const transport = globalThis.__FAIRSPLIT_EMAIL_DELIVERY__ || transportOverride;
  if (transport) return transport(message);

  // Console delivery: log to Worker log; never throw in development.
  if (process.env.DEV_EMAIL_MODE === 'console') {
    console.info(`[development email] ${subject}\nTo: ${to}\n${text}`);
    return;
  }

  return sendWithResend(message, {
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
  });
}

export function appUrl(path) {
  const base = process.env.APP_URL;
  if (!base) throw new Error('APP_URL must be configured for transactional email links');
  const url = new URL(path, base);
  if (url.origin !== new URL(base).origin) throw new Error('Email link must remain on APP_URL origin');
  return url.toString();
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