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

  // Production fallback: still throw if no Resend keys (caller must configure).
  throw new Error('Transactional email is not configured (DEV_EMAIL_MODE must be console or set up Resend)');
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