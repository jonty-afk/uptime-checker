import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeChanges, nextDelay } from '../src/watch.js';

const r = (url, state, note = '') => ({ url, state, note });

test('describeChanges is empty on the first round', () => {
  assert.deepEqual(describeChanges(null, [r('a', 'UP')]), []);
});

test('describeChanges lists only addresses whose status changed', () => {
  const before = [r('a', 'UP'), r('b', 'DOWN', 'Connection refused'), r('c', 'UP')];
  const after = [r('a', 'DOWN', 'Timed out after 5000 ms'), r('b', 'UP'), r('c', 'UP')];
  assert.deepEqual(describeChanges(before, after), [
    'a changed from UP to DOWN (Timed out after 5000 ms)',
    'b changed from DOWN to UP',
  ]);
});

test('describeChanges counts SLOW as a change', () => {
  assert.deepEqual(describeChanges([r('a', 'UP')], [r('a', 'SLOW')]), ['a changed from UP to SLOW']);
});

test('nextDelay keeps rounds on the interval and never goes below zero', () => {
  assert.equal(nextDelay(60000, 1000, 3000), 58000);
  assert.equal(nextDelay(60000, 1000, 61000), 0);
  assert.equal(nextDelay(60000, 1000, 90000), 0);
});
