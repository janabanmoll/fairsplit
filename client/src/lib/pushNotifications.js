import { api } from './api.js';

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((character) => character.charCodeAt(0)));
}

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getPushSubscription() {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

export async function getPushPublicKey() {
  const { publicKey } = await api('/push/vapid-public-key');
  return publicKey;
}

export async function enablePushNotifications() {
  if (!pushSupported()) throw new Error('Push notifications are not supported by this browser');
  const publicKey = await getPushPublicKey();
  if (!publicKey) {
    throw new Error('Push notifications are not configured on this server. The site administrator must add the VAPID keys to the Cloudflare Worker.');
  }
  if (Notification.permission === 'denied') throw new Error('Notification permission was blocked');

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted');

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
  await api('/push/subscriptions', { method: 'POST', body: subscription.toJSON() });
  return subscription;
}

export async function disablePushNotifications() {
  if (!pushSupported()) return false;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return true;
  await api('/push/subscriptions', { method: 'DELETE', body: { endpoint: subscription.endpoint } });
  await subscription.unsubscribe();
  return true;
}
