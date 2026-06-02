import { describe, it, expect, beforeEach } from "vitest";
import { checkRateLimit, getRateLimitReset } from "./rate-limiter";

// Each test uses a unique key prefix so store state doesn't bleed between tests.
let prefix = 0;
function key(suffix = "") {
  return `test-${prefix}-${suffix}`;
}

beforeEach(() => {
  prefix++;
});

describe("checkRateLimit", () => {
  it("allows requests up to the limit", () => {
    const k = key("allow");
    expect(checkRateLimit(k, 3, 60_000)).toBe(true);
    expect(checkRateLimit(k, 3, 60_000)).toBe(true);
    expect(checkRateLimit(k, 3, 60_000)).toBe(true);
  });

  it("blocks the request that exceeds the limit", () => {
    const k = key("block");
    checkRateLimit(k, 2, 60_000);
    checkRateLimit(k, 2, 60_000);
    expect(checkRateLimit(k, 2, 60_000)).toBe(false);
  });

  it("continues to block until the window resets", () => {
    const k = key("persist");
    checkRateLimit(k, 1, 60_000);
    expect(checkRateLimit(k, 1, 60_000)).toBe(false);
    expect(checkRateLimit(k, 1, 60_000)).toBe(false);
  });

  it("resets after the window expires", async () => {
    const k = key("reset");
    checkRateLimit(k, 1, 50); // 50 ms window
    expect(checkRateLimit(k, 1, 50)).toBe(false);
    await new Promise((r) => setTimeout(r, 60));
    expect(checkRateLimit(k, 1, 50)).toBe(true);
  });

  it("treats different keys independently", () => {
    const k1 = key("k1");
    const k2 = key("k2");
    checkRateLimit(k1, 1, 60_000);
    expect(checkRateLimit(k1, 1, 60_000)).toBe(false);
    expect(checkRateLimit(k2, 1, 60_000)).toBe(true); // k2 unaffected
  });

  it("limit=1 allows exactly one request", () => {
    const k = key("one");
    expect(checkRateLimit(k, 1, 60_000)).toBe(true);
    expect(checkRateLimit(k, 1, 60_000)).toBe(false);
  });
});

describe("getRateLimitReset", () => {
  it("returns 0 for an unknown key", () => {
    expect(getRateLimitReset("never-seen-key")).toBe(0);
  });

  it("returns a positive ms value after a hit", () => {
    const k = key("ttl");
    checkRateLimit(k, 5, 60_000);
    const ttl = getRateLimitReset(k);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});
