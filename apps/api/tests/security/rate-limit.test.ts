import assert from 'node:assert/strict';
import test from 'node:test';
import { countRequest, type RateLimitBucket } from '../../src/modules/security/rate-limit.js';

test('fixed windows reclaim expired accounts in bounded batches without resetting active quotas', () => {
  const buckets = new Map<string, RateLimitBucket>();
  for (let index = 0; index < 66; index += 1) countRequest(buckets, `idle-${index}`, 1_000, 0);
  countRequest(buckets, 'active', 1_000, 1);

  assert.deepEqual(countRequest(buckets, 'idle-65', 1_000, 1_000), { count: 1, resetAt: 2_000 });
  assert.deepEqual([...buckets.keys()], ['idle-64', 'active', 'idle-65']);

  assert.deepEqual(countRequest(buckets, 'active', 1_000, 1_000), { count: 2, resetAt: 1_001 });
  assert.deepEqual([...buckets.keys()], ['active', 'idle-65']);
});
