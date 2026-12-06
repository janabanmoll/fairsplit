import * as webPush from 'web-push';
import { plain } from '../db/index.js';
import { config } from '../config.js';

export function getVapidPublicKey() {
  return config.vapidPublicKey;
}

function configureVapid() {
  const publicKey = getVapidPublicKey();
  const privateKey = config.vapidPrivateKey;
  const subject = config.vapidSubject;
  if (!publicKey || !privateKey) return false;
  webPush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

export async function sendPushNotification(db, { userId, title, body, data = {} }) {
  if (!configureVapid()) return { sent: 0, skipped: 1 };

  const subscriptions = db
    .prepare(
      `SELECT * FROM push_subscriptions
       WHERE user_id = ?
       ORDER BY id`,
    )
    .all(userId)
    .map(plain);

  let sent = 0;
  for (const subscription of subscriptions) {
    try {
      await webPush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify({
          title,
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          data,
        }),
      );
      sent += 1;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(subscription.id);
      }
    }
  }
  return { sent, skipped: subscriptions.length - sent };
}
