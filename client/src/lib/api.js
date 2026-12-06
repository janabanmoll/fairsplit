const DEPLOYED_API_URL = 'https://fairstack-api.anmolsikri20022.workers.dev';
const configuredBase = (import.meta.env.VITE_API_URL || '').trim();
const BASE = (
  configuredBase ||
  (import.meta.env.PROD && typeof window !== 'undefined'
    ? DEPLOYED_API_URL
    : '')
).replace(/\/$/, '');
const STORAGE_KEY = 'fairsplit_token';
const WORKSPACE_KEY = 'fairsplit_workspace';

let token = localStorage.getItem(STORAGE_KEY);
let workspaceId = localStorage.getItem(WORKSPACE_KEY);
const OFFLINE_QUEUE_KEY = 'fairsplit_offline_queue';

function readOfflineQueue() {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

function writeOfflineQueue(queue) {
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  window.dispatchEvent(new CustomEvent('fairsplit:offline-queue', { detail: { pending: queue.length } }));
}

function queueMutation(path, method, body) {
  const queue = readOfflineQueue();
  const idempotencyKey = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  queue.push({
    id: idempotencyKey,
    path,
    method,
    body,
    token,
    workspaceId,
    createdAt: Date.now(),
  });
  writeOfflineQueue(queue);
  return { queued: true, id: idempotencyKey };
}

export async function replayOfflineQueue() {
  if (!navigator.onLine) return 0;
  const queue = readOfflineQueue();
  if (!queue.length) return 0;

  let remaining = [];
  let replayed = 0;
  for (const item of queue) {
    try {
      const response = await fetch(`${BASE}/api${item.path}`, {
        method: item.method,
        headers: {
          ...(item.body ? { 'Content-Type': 'application/json' } : {}),
          ...(item.token ? { Authorization: `Bearer ${item.token}` } : {}),
          ...(item.workspaceId ? { 'X-Workspace-Id': String(item.workspaceId) } : {}),
          'Idempotency-Key': item.id,
        },
        body: item.body ? JSON.stringify(item.body) : undefined,
      });
      if (response.ok || (response.status >= 400 && response.status < 500)) {
        replayed += 1;
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  writeOfflineQueue(remaining);
  if (replayed > 0) window.dispatchEvent(new Event('fairsplit:offline-replayed'));
  return replayed;
}

export function getOfflineQueueCount() {
  return readOfflineQueue().length;
}

export function getToken() {
  return token;
}

export function setToken(value) {
  token = value || null;
  if (token) localStorage.setItem(STORAGE_KEY, token);
  else localStorage.removeItem(STORAGE_KEY);
}

export function getWorkspaceId() {
  return workspaceId ? Number(workspaceId) : null;
}

export function setWorkspaceId(value) {
  workspaceId = value ? Number(value) : null;
  if (workspaceId) localStorage.setItem(WORKSPACE_KEY, String(workspaceId));
  else localStorage.removeItem(WORKSPACE_KEY);
}

export async function api(path, { method = 'GET', body, signal, idempotencyKey } = {}) {
  if (method !== 'GET' && !navigator.onLine) {
    return queueMutation(path, method, body);
  }

  let response;
  try {
    response = await fetch(`${BASE}/api${path}`, {
      method,
      signal,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(workspaceId ? { 'X-Workspace-Id': String(workspaceId) } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Is the API running?');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Empty response — handled below.
  }

  if (!response.ok) {
    if (response.status === 401) {
      setToken(null);
      window.dispatchEvent(new Event('fairsplit:unauthorized'));
    }
    let message =
      data?.error?.message ||
      (response.status >= 500
        ? 'Cannot reach the API. Start it with `npm run dev` (or `npm run dev:api` if Vite is already running).'
        : `Request failed (${response.status})`);

    let retryAfter = null;
    if (response.status === 429) {
      const reset = Number(response.headers.get('X-RateLimit-Reset'));
      if (Number.isFinite(reset) && reset > 0) {
        retryAfter = Math.max(0, reset - Math.floor(Date.now() / 1000));
        message = `Too many requests. Try again in ${retryAfter} seconds.`;
      }
    }

    const error = new Error(message);
    error.status = response.status;
    error.code = data?.error?.code;
    error.retryAfter = retryAfter;
    throw error;
  }

  return data;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    window.dispatchEvent(new CustomEvent('fairsplit:connectivity', { detail: { online: true } }));
    replayOfflineQueue();
  });
  window.addEventListener('offline', () => {
    window.dispatchEvent(new CustomEvent('fairsplit:connectivity', { detail: { online: false } }));
  });
  if (navigator.onLine) replayOfflineQueue();
}
