import { setEmailTransport } from '../src/services/email.js';

export function installEmailCapture() {
  const sentEmails = [];
  setEmailTransport(async (message) => {
    sentEmails.push(message);
  });

  function takeTokenEmail(address, purpose) {
    const phrase = 'Reset';
    const index = sentEmails.findLastIndex((message) => message.to === address && message.subject.includes(phrase));
    if (index < 0) throw new Error(`${purpose} email for ${address} was not captured`);
    const [message] = sentEmails.splice(index, 1);
    const token = message.text.match(/token=([a-f0-9]{64})/)?.[1];
    if (!token) throw new Error(`${purpose} email did not contain a valid link token`);
    return token;
  }

  return {
    sentEmails,
    takeEmails() {
      const messages = [...sentEmails];
      sentEmails.length = 0;
      return messages;
    },
    takeTokenEmail,
  };
}
