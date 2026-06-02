import { Hono } from "hono";
import { prisma } from "../db";
import { signToken, verifyPassword } from "../auth";
import { loginSchema } from "../validation";
import { rateLimiter, clientIp } from "../lib/rate-limiter";

export const authRouter = new Hono();

// 5 login attempts per IP per 15 minutes — brute-force protection.
const loginLimiter = rateLimiter(5, 15 * 60_000, (c) => `login:${clientIp(c)}`);

// POST /api/auth/login — returns a JWT on valid credentials
authRouter.post("/login", loginLimiter, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Validation failed", details: parsed.error.flatten() }, 400);
  }

  const { email, password } = parsed.data;
  const user = await prisma.user.findUnique({ where: { email } });
  // Always run verifyPassword to prevent timing-based account enumeration.
  const DUMMY_HASH = "$2b$10$invalidhashpaddingtoensureconstanttiming00000000000000000";
  const ok = user ? await verifyPassword(password, user.password) : await verifyPassword(password, DUMMY_HASH).then(() => false);
  if (!user || !ok) return c.json({ error: "Invalid credentials" }, 401);

  const token = signToken({ id: user.id, email: user.email, role: user.role });
  return c.json({ token, user: { id: user.id, email: user.email, role: user.role } });
});

// POST /api/auth/logout — stateless JWT; client discards the token
authRouter.post("/logout", (c) => c.json({ ok: true }));
