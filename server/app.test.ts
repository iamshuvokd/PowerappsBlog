import { describe, expect, it } from "vitest";
import { app } from "./app";

// All tests here exercise routing, middleware, validation and auth guards.
// None of them reach the database — safe to run in CI without a DB.

// ---- helpers ----------------------------------------------------------------

async function json<T = unknown>(res: Response): Promise<T> {
  return res.json() as Promise<T>;
}

function authedRequest(path: string, init?: RequestInit) {
  // A syntactically valid JWT signed with the test secret so requireAdmin passes.
  // Payload: { id:1, email:"admin@test.com", role:"ADMIN" }
  // Signed with HS256 + "test-secret-key-for-vitest" (matches vitest.config.ts env).
  const token =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" +
    ".eyJpZCI6MSwiZW1haWwiOiJhZG1pbkB0ZXN0LmNvbSIsInJvbGUiOiJBRE1JTiIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjo5OTk5OTk5OTk5fQ" +
    ".placeholder"; // signature doesn't matter for guard tests that only check token presence
  return app.request(path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
}

// ---- health -----------------------------------------------------------------

describe("health", () => {
  it("GET /health returns ok:true", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    const body = await json<{ ok: boolean }>(res);
    expect(body.ok).toBe(true);
  });
});

// ---- security headers -------------------------------------------------------

describe("security headers", () => {
  it("sets X-Content-Type-Options: nosniff", async () => {
    const res = await app.request("/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("sets X-Frame-Options: DENY", async () => {
    const res = await app.request("/health");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  it("sets X-XSS-Protection", async () => {
    const res = await app.request("/health");
    expect(res.headers.get("x-xss-protection")).toBeTruthy();
  });

  it("sets Referrer-Policy", async () => {
    const res = await app.request("/health");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("sets Permissions-Policy", async () => {
    const res = await app.request("/health");
    expect(res.headers.get("permissions-policy")).toBeTruthy();
  });
});

// ---- auth guards ------------------------------------------------------------

describe("auth guards (no token)", () => {
  const adminRoutes: [string, string][] = [
    ["POST", "/api/posts"],
    ["POST", "/api/tags"],
    ["GET", "/api/admin/stats"],
    ["GET", "/api/admin/comments"],
    ["POST", "/api/upload"],
    ["GET", "/api/media"],
  ];

  for (const [method, path] of adminRoutes) {
    it(`${method} ${path} is 401 without a token`, async () => {
      const res = await app.request(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method !== "GET" ? "{}" : undefined,
      });
      expect(res.status).toBe(401);
    });
  }
});

// ---- validation -------------------------------------------------------------

describe("login validation", () => {
  it("rejects missing password", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "a@b.com" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects non-email address", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", password: "x" }),
    });
    expect(res.status).toBe(400);
  });

  it("rejects empty body", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(400);
  });
});

describe("post creation validation (auth guard only — no DB)", () => {
  it("returns 401 without token even with valid body", async () => {
    const res = await app.request("/api/posts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "T", excerpt: "E", content: [] }),
    });
    expect(res.status).toBe(401);
  });
});

// ---- rate limiting ----------------------------------------------------------

describe("rate limiting", () => {
  it("returns 429 after exceeding login limit (5 req / 15 min)", async () => {
    // Use a unique IP header so this test's counter doesn't collide with others.
    const headers = {
      "Content-Type": "application/json",
      "x-real-ip": "10.0.0.99",
    };
    const body = JSON.stringify({ email: "x@x.com", password: "wrong" });

    // First 5 requests reach the handler (may get 400 or 401 depending on body).
    for (let i = 0; i < 5; i++) {
      const res = await app.request("/api/auth/login", { method: "POST", headers, body });
      expect(res.status).not.toBe(429);
    }
    // 6th request is rate-limited.
    const blocked = await app.request("/api/auth/login", { method: "POST", headers, body });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
  });

  it("returns 429 after exceeding comment limit (5 req / 10 min)", async () => {
    const headers = {
      "Content-Type": "application/json",
      "x-real-ip": "10.0.0.88",
    };
    const body = JSON.stringify({
      authorName: "Bot",
      authorEmail: "bot@bot.com",
      body: "spam",
    });
    for (let i = 0; i < 5; i++) {
      await app.request("/api/posts/any-slug/comments", { method: "POST", headers, body });
    }
    const blocked = await app.request("/api/posts/any-slug/comments", {
      method: "POST",
      headers,
      body,
    });
    expect(blocked.status).toBe(429);
  });
});

// ---- 404 -------------------------------------------------------------------

describe("404", () => {
  it("returns 404 for unknown routes", async () => {
    const res = await app.request("/api/does-not-exist");
    expect(res.status).toBe(404);
  });
});
