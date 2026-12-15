const WINDOW_MS = 15 * 60 * 1000;
const PER_ADDRESS = 5;
/** Shared cap: unidentified clients (no trusted proxy) all count here. */
const GLOBAL = 60;
const UNKNOWN_ADDRESS = "unknown";

type Bucket = { count: number; expiresAt: number };

/**
 * Fixed-window limit for anonymous feedback (ADR 0013): 5 per address and 60
 * overall per 15 minutes, in process. Returns seconds to wait, or 0 when the
 * submission may proceed (and is counted). Address buckets are only created
 * by accepted submissions, so the global cap also bounds the map.
 */
export function createFeedbackRateLimiter(now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();
  return {
    take(address: string): number {
      const time = now();
      for (const [key, bucket] of buckets) {
        if (bucket.expiresAt <= time) buckets.delete(key);
      }
      const keys = ["global"];
      if (address !== UNKNOWN_ADDRESS) keys.push(`address:${address}`);
      const limits = [GLOBAL, PER_ADDRESS];
      let retryAfter = 0;
      for (const [index, key] of keys.entries()) {
        const bucket = buckets.get(key);
        if (bucket && bucket.count >= limits[index]!) {
          retryAfter = Math.max(
            retryAfter,
            Math.max(1, Math.ceil((bucket.expiresAt - time) / 1000)),
          );
        }
      }
      if (retryAfter) return retryAfter;
      for (const key of keys) {
        const bucket = buckets.get(key);
        if (bucket) bucket.count++;
        else buckets.set(key, { count: 1, expiresAt: time + WINDOW_MS });
      }
      return 0;
    },
  };
}

export const feedbackRateLimiter = createFeedbackRateLimiter();
