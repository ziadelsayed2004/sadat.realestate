import type { RequestHandler, Response } from 'express';
import { ApiContractError, toApiErrorResponse } from '../contracts/error-boundary.js';
import { getRequestContext } from '../observability/context.js';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

export interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export function countRequest(buckets: Map<string, RateLimitBucket>, key: string, windowMs: number, now: number): RateLimitBucket {
  // A fixed window and monotonic clock keep buckets ordered by expiry. Limit
  // cleanup work per request, including for clients that never return.
  let expired = 0;
  for (const [bucketKey, bucket] of buckets) {
    if (expired === 64 || bucket.resetAt > now) break;
    buckets.delete(bucketKey);
    expired += 1;
  }

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (bucket) buckets.delete(key);
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket;
}

export function createAuthenticatedRateLimit(options: RateLimitOptions, userId: (response: Response) => string): RequestHandler {
  const buckets = new Map<string, RateLimitBucket>();
  return (_request, response, next) => {
    const now = performance.now();
    const bucket = countRequest(buckets, userId(response), options.windowMs, now);
    if (bucket.count > options.max) {
      response.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1_000)));
      const result = toApiErrorResponse(
        new ApiContractError('RATE_LIMITED', 'errors.rateLimited', 429),
        getRequestContext()?.requestId ?? 'unknown-request'
      );
      response.status(result.statusCode).json(result.body);
      return;
    }
    next();
  };
}
