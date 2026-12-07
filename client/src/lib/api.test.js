import assert from 'node:assert/strict';
import test from 'node:test';

class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, String(value));
  }

  removeItem(key) {
    this.values.delete(key);
  }

  clear() {
    this.values.clear();
  }
}

const originalStorage = globalThis.localStorage;
const originalWindow = globalThis.window;
const originalFetch = globalThis.fetch;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const storage = new MemoryStorage();
const events = [];
globalThis.localStorage = storage;
globalThis.window = {
  addEventListener() {},
  dispatchEvent(event) {
    events.push(event);
    return true;
  },
};
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true },
  configurable: true,
});
if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class extends Event {
    constructor(type, options = {}) {
      super(type);
      this.detail = options.detail;
    }
  };
}

const { api, discardFailedOfflineQueue, getOfflineQueueStatus, replayOfflineQueue, setToken, setWorkspaceId } =
  await import('./api.js?offline-test');

test.after(() => {
  globalThis.localStorage = originalStorage;
  globalThis.window = originalWindow;
  globalThis.fetch = originalFetch;
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else delete globalThis.navigator;
});

test('serves a cached group response when the device is offline', async () => {
  storage.clear();
  setToken('cache-owner');
  setWorkspaceId(12);
  globalThis.navigator.onLine = true;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return new Response(JSON.stringify({ groups: [{ id: 8, name: 'Offline trip' }] }), { status: 200 });
  };

  const online = await api('/groups');
  globalThis.navigator.onLine = false;
  const offline = await api('/groups');

  assert.deepEqual(offline, online);
  assert.equal(fetchCount, 1);
});

test('caches group detail sections needed to render offline', async () => {
  storage.clear();
  setToken('cache-owner');
  setWorkspaceId(12);
  globalThis.navigator.onLine = true;
  const responses = new Map([
    ['/groups/8/recurring', { recurring: [] }],
    ['/groups/8/budgets?month=2026-01', { budgets: [], month: '2026-01' }],
  ]);
  let fetchCount = 0;
  globalThis.fetch = async (url) => {
    fetchCount += 1;
    const requestUrl = new URL(url, 'https://test.local');
    const path = requestUrl.pathname.replace('/api', '') + requestUrl.search;
    return new Response(JSON.stringify(responses.get(path)), { status: 200 });
  };

  const recurring = await api('/groups/8/recurring');
  const budgets = await api('/groups/8/budgets?month=2026-01');
  globalThis.navigator.onLine = false;

  assert.deepEqual(await api('/groups/8/recurring'), recurring);
  assert.deepEqual(await api('/groups/8/budgets?month=2026-01'), budgets);
  assert.equal(fetchCount, 2);
});

test('queues supported transaction writes and preserves sync failures for review', async () => {
  storage.clear();
  setToken('queue-owner');
  setWorkspaceId(12);
  globalThis.navigator.onLine = false;
  const queued = await api('/groups/8/expenses', {
    method: 'POST',
    body: { title: 'Lunch', amount: 1200 },
  });
  assert.equal(queued.queued, true);
  assert.deepEqual(getOfflineQueueStatus(), { pending: 1, failed: 0, failures: [] });

  globalThis.navigator.onLine = true;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { message: 'A member is no longer active' },
  }), { status: 409 });
  await replayOfflineQueue();
  assert.deepEqual(getOfflineQueueStatus(), {
    pending: 0,
    failed: 1,
    failures: [{ method: 'POST', path: '/groups/8/expenses', error: 'A member is no longer active' }],
  });

  discardFailedOfflineQueue();
  assert.deepEqual(getOfflineQueueStatus(), { pending: 0, failed: 0, failures: [] });
});

test('queues settlement creation and reversal while offline', async () => {
  storage.clear();
  setToken('queue-owner');
  setWorkspaceId(12);
  globalThis.navigator.onLine = false;

  await api('/groups/8/settlements', {
    method: 'POST',
    body: { from_member_id: 3, to_member_id: 5, amount: 1200 },
  });
  await api('/settlements/4', { method: 'DELETE' });

  assert.deepEqual(getOfflineQueueStatus(), { pending: 2, failed: 0, failures: [] });
});

test('does not queue unrelated offline actions', async () => {
  storage.clear();
  globalThis.navigator.onLine = false;

  await assert.rejects(
    api('/auth/login', { method: 'POST', body: { email: 'person@example.test' } }),
    /needs an internet connection/,
  );
  assert.deepEqual(getOfflineQueueStatus(), { pending: 0, failed: 0, failures: [] });
});
