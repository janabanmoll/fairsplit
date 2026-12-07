import assert from 'node:assert/strict';
import test from 'node:test';
import { isNativeApp } from './runtime.js';

test('does not treat a regular browser as a native app', () => {
  const previousWindow = globalThis.window;
  delete globalThis.window;

  try {
    assert.equal(isNativeApp(), false);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('detects the Windows app bridge', () => {
  const previousWindow = globalThis.window;
  globalThis.window = { fairsplitApp: { platform: 'windows' } };

  try {
    assert.equal(isNativeApp(), true);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('detects native app build targets', () => {
  assert.equal(isNativeApp('android'), true);
  assert.equal(isNativeApp('ios'), true);
  assert.equal(isNativeApp('windows'), true);
  assert.equal(isNativeApp('web'), false);
});
