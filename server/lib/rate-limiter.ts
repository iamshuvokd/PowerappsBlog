// In-memory sliding-window rate limiter — no external dependency.
// Keys are typically "<route>:<identifier>". The store survives request lifetime
// but resets on server restart, which is acceptable for this use case.

import type { Context, Next } from "hono";

type Window = { count: number; resetAt: number };

const store = new Map<string, Window>();

// Prune expired windows every 5 minutes so memory stays bounded.
setInterval(() => {
  const now = Date.now();
  for (const [key, win] of store) {
    if (win.resetAt <= now) store.delete(key);
  }
}, 5 * 60_000).unref();

/**
 * Returns true if the request is allowed, false if rate-limited.
 */
export function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const win = store.get(key);
  if (!win || win.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (win.count >= limit) return false;
  win.count++;
  return true;
}

/** Remaining ms until the window resets for a key (0 if not tracked). */
export function getRateLimitReset(key: string): number {
  const win = store.get(key);
  return win ? Math.max(0, win.resetAt - Date.now()) : 0;
}

/** Extract the best available client IP from request headers. */
export function clientIp(c: Context): string {
  return (
    c.req.header("x-real-ip") ??
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

/**
 * Hono middleware factory.
 * @param limit     Max requests allowed in the window
 * @param windowMs  Window size in ms
 * @param keyFn     Function to derive the rate-limit bucket from the context
 */
export function rateLimiter(
  limit: number,
  windowMs: number,
  keyFn: (c: Context) => string,
) {
  return async (c: Context, next: Next) => {
    const key = keyFn(c);
    if (!checkRateLimit(key, limit, windowMs)) {
      const retryAfter = Math.ceil(getRateLimitReset(key) / 1000);
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "Too many requests. Please try again later." }, 429);
    }
    await next();
  };
}
