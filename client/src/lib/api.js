const DEPLOYED_API_URL = 'https://fairstack-api.anmolsikri20022.workers.dev';
const configuredBase = (import.meta.env?.VITE_API_URL || '').trim();
const BASE = (
  configuredBase ||
  (import.meta.env?.PROD && typeof window !== 'undefined'
    ? DEPLOYED_API_URL
    : '')
).replace(/\/$/, '');
const STORAGE_KEY = 'fairsplit_token';
const WORKSPACE_KEY = 'fairsplit_workspace';

let token = localStorage.getItem(STORAGE_KEY);
let workspaceId = localStorage.getItem(WORKSPACE_KEY);
const OFFLINE_QUEUE_KEY = 'fairsplit_offline_queue';
const OFFLINE_CACHE_KEY = 'fairsplit_offline_api_cache';
const OFFLINE_CACHE_TTL = 24 * 60 * 60 * 1000;
const OFFLINE_CACHE_MAX_LENGTH = 1_500_000;
const OFFLINE_CACHEABLE_PATH = /^\/(?:auth\/me|workspace|workspaces|dashboard|groups(?:\/\d+(?:\/(?:expenses|balances|ledger|settlements|recurring|budgets))?)?)(?:\?.*)?$/;
const QUEUEABLE_MUTATIONS = [
  ['POST', /^\/groups\/\d+\/expenses$/],
  ['PATCH', /^\/expenses\/\d+$/],
  ['DELETE', /^\/expenses\/\d+$/],
  ['POST', /^\/groups\/\d+\/settlements$/],
  ['DELETE', /^\/settlements\/\d+$/],
];

function getOfflineCacheEntryKey(path) {
  return `${workspaceId || 'default'}:${path}`;
}

function readOfflineCacheStore() {
  try {
    const stored = JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{"entries":{}}');
    return stored && typeof stored.entries === 'object' && stored.entries ? stored : { entries: {} };
  } catch (error) {
    localStorage.removeItem(OFFLINE_CACHE_KEY);
    console.warn('Could not read FairSplit offline data cache:', error);
    return { entries: {} };
  }
}

function getCachedApiResponse(path) {
  if (!OFFLINE_CACHEABLE_PATH.test(path)) return null;
  const store = readOfflineCacheStore();
  const key = getOfflineCacheEntryKey(path);
  const entry = store.entries[key];
  if (!entry || !Number.isFinite(entry.cachedAt) || Date.now() - entry.cachedAt > OFFLINE_CACHE_TTL) {
    if (entry) {
      delete store.entries[key];
      localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(store));
    }
    return null;
  }
  return entry.data;
}

function cacheApiResponse(path, data) {
  if (!OFFLINE_CACHEABLE_PATH.test(path)) return;
  const store = readOfflineCacheStore();
  store.entries[getOfflineCacheEntryKey(path)] = { cachedAt: Date.now(), data };

  const entries = Object.entries(store.entries)
    .filter(([, entry]) => Number.isFinite(entry.cachedAt) && Date.now() - entry.cachedAt <= OFFLINE_CACHE_TTL)
    .sort((left, right) => left[1].cachedAt - right[1].cachedAt);
  const freshKeys = new Set(entries.map(([key]) => key));
  for (const key of Object.keys(store.entries)) {
    if (!freshKeys.has(key)) delete store.entries[key];
  }
  while (entries.length > 30) delete store.entries[entries.shift()[0]];

  let serialized = JSON.stringify(store);
  while (serialized.length > OFFLINE_CACHE_MAX_LENGTH && entries.length > 1) {
    delete store.entries[entries.shift()[0]];
    serialized = JSON.stringify(store);
  }
  if (serialized.length > OFFLINE_CACHE_MAX_LENGTH) {
    console.warn('A FairSplit response was too large to keep for offline use');
    return;
  }
  try {
    localStorage.setItem(OFFLINE_CACHE_KEY, serialized);
  } catch (error) {
    console.warn('Could not save FairSplit data for offline use:', error);
  }
}

function readOfflineQueue() {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

function writeOfflineQueue(queue) {
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fairsplit:offline-queue', {
      detail: {
        pending: queue.filter((item) => item.status !== 'failed').length,
        failed: queue.filter((item) => item.status === 'failed').length,
      },
    }));
  }
}

function queueMutation(path, method, body) {
  const queue = readOfflineQueue();
  if (queue.length >= 100) throw new Error('Your offline change queue is full. Reconnect and sync changes before adding more.');
  const idempotencyKey = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  queue.push({
    id: idempotencyKey,
    path,
    method,
    body,
    token,
    workspaceId,
    createdAt: Date.now(),
    status: 'pending',
  });
  writeOfflineQueue(queue);
  return { queued: true, id: idempotencyKey };
}

function canQueueMutation(method, path) {
  return QUEUEABLE_MUTATIONS.some(([allowedMethod, route]) => method === allowedMethod && route.test(path));
}

export async function replayOfflineQueue() {
  if (!navigator.onLine) return 0;
  const queue = readOfflineQueue();
  if (!queue.length) return 0;

  let remaining = [];
  let replayed = 0;
  const failures = [];
  for (const item of queue) {
    if (item.status === 'failed') {
      remaining.push(item);
      continue;
    }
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
      if (response.ok) {
        replayed += 1;
      } else if (response.status >= 400 && response.status < 500) {
        let data = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }
        const failedItem = {
          ...item,
          status: 'failed',
          error: data?.error?.message || `Request failed (${response.status})`,
        };
        remaining.push(failedItem);
        failures.push({ method: item.method, path: item.path, error: failedItem.error });
      } else {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }

  writeOfflineQueue(remaining);
  if (replayed > 0) window.dispatchEvent(new Event('fairsplit:offline-replayed'));
  if (failures.length > 0) {
    window.dispatchEvent(new CustomEvent('fairsplit:offline-replay-failed', { detail: { failures } }));
  }
  return replayed;
}

export function getOfflineQueueCount() {
  return readOfflineQueue().length;
}

export function getOfflineQueueStatus() {
  const queue = readOfflineQueue();
  const failed = queue.filter((item) => item.status === 'failed');
  return {
    pending: queue.length - failed.length,
    failed: failed.length,
    failures: failed.map(({ method, path, error }) => ({ method, path, error })),
  };
}

export async function retryOfflineQueue() {
  const queue = readOfflineQueue().map((item) => ({ ...item, status: 'pending', error: undefined }));
  writeOfflineQueue(queue);
  return replayOfflineQueue();
}

export function discardFailedOfflineQueue() {
  const queue = readOfflineQueue().filter((item) => item.status !== 'failed');
  writeOfflineQueue(queue);
}

export function getToken() {
  return token;
}

export function setToken(value) {
  const nextToken = value || null;
  if (token !== nextToken) localStorage.removeItem(OFFLINE_CACHE_KEY);
  token = nextToken;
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
  const requestMethod = method.toUpperCase();
  if (requestMethod !== 'GET' && !navigator.onLine) {
    if (canQueueMutation(requestMethod, path)) return queueMutation(path, requestMethod, body);
    throw new Error('This action needs an internet connection.');
  }
  if (requestMethod === 'GET' && !navigator.onLine) {
    const cached = getCachedApiResponse(path);
    if (cached !== null) return cached;
  }

  let response;
  try {
    response = await fetch(`${BASE}/api${path}`, {
      method: requestMethod,
      signal,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(workspaceId ? { 'X-Workspace-Id': String(workspaceId) } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    if (requestMethod !== 'GET' && canQueueMutation(requestMethod, path)) {
      return queueMutation(path, requestMethod, body);
    }
    if (requestMethod === 'GET') {
      const cached = getCachedApiResponse(path);
      if (cached !== null) return cached;
    }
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

  if (requestMethod === 'GET') cacheApiResponse(path, data);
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
