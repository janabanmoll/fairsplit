import assert from 'node:assert/strict';
import test from 'node:test';
import { sendWithResend } from '../../shared/emailDelivery.js';

const emailMessage = {
  to: 'member@example.com',
  subject: 'Verify your FairSplit email',
  html: '<p>Verify your email</p>',
  text: 'Verify your email',
};

test('Resend receives the configured sender and transactional email content', async () => {
  let request;
  await sendWithResend(emailMessage, {
    apiKey: 're_test_key',
    from: 'FairSplit <no-reply@example.com>',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(null, { status: 200 });
    },
  });

  assert.equal(request.url, 'https://api.resend.com/emails');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer re_test_key');
  assert.deepEqual(JSON.parse(request.options.body), {
    from: 'FairSplit <no-reply@example.com>',
    ...emailMessage,
  });
});

test('Resend delivery fails explicitly when credentials are missing', async () => {
  let called = false;
  await assert.rejects(
    sendWithResend(emailMessage, {
      fetchImpl: async () => {
        called = true;
        return new Response(null, { status: 200 });
      },
    }),
    /RESEND_API_KEY and EMAIL_FROM/,
  );
  assert.equal(called, false);
});

test('Resend provider errors are surfaced to the caller', async () => {
  await assert.rejects(
    sendWithResend(emailMessage, {
      apiKey: 're_test_key',
      from: 'FairSplit <no-reply@example.com>',
      fetchImpl: async () => new Response(null, { status: 422 }),
    }),
    /Resend email delivery failed with HTTP 422/,
  );
});
