import assert from 'node:assert/strict';
import test from 'node:test';
import { isNewerVersion } from './appUpdates.js';

test('compares stable app versions numerically', () => {
  assert.equal(isNewerVersion('v1.10.0', '1.9.9'), true);
  assert.equal(isNewerVersion('1.2.0', '1.2.0'), false);
  assert.equal(isNewerVersion('1.1.9', '1.2.0'), false);
});

test('does not compare malformed or prerelease version strings', () => {
  assert.equal(isNewerVersion('latest', '1.0.0'), false);
  assert.equal(isNewerVersion('1.0.1-beta', '1.0.0'), false);
});
