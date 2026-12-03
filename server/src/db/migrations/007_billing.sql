CREATE TABLE IF NOT EXISTS billing_subscriptions (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  provider_subscription_id TEXT UNIQUE,
  plan_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('creating', 'created', 'authenticated', 'pending', 'active', 'paused', 'halted', 'cancelled', 'completed', 'expired', 'failed')
  ),
  payment_id TEXT,
  cancel_at_cycle_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_cycle_end IN (0, 1)),
  current_start INTEGER,
  current_end INTEGER,
  last_event_created_at INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS billing_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  event_created_at INTEGER NOT NULL DEFAULT 0,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
