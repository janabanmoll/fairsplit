export async function sendWithResend(message, { apiKey, from, fetchImpl = globalThis.fetch }) {
  if (!apiKey || !from) {
    throw new Error('Transactional email requires RESEND_API_KEY and EMAIL_FROM');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch is unavailable for transactional email delivery');
  }

  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...message, from }),
  });

  if (!response.ok) {
    throw new Error(`Resend email delivery failed with HTTP ${response.status}`);
  }
}
