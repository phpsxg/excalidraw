import { createHmac, timingSafeEqual } from "node:crypto";

export const ACCESS_COOKIE_NAME = "openlabs_access";
export const ACCESS_SESSION_TTL_SECONDS = 8 * 60 * 60;

const RATE_LIMITS = new Map<string, { count: number; resetAt: number }>();
type RateLimitResult =
  | { allowed: true; retryAfter: 0; resetAt: number }
  | { allowed: false; retryAfter: number };

const signExpiry = (expiresAt: number, secret: string) =>
  createHmac("sha256", secret)
    .update(`openlabs-access:${expiresAt}`)
    .digest("base64url");

export const createAccessSession = (secret: string, now = Date.now()) => {
  const expiresAt = Math.floor(now / 1000) + ACCESS_SESSION_TTL_SECONDS;
  return `${expiresAt}.${signExpiry(expiresAt, secret)}`;
};

export const verifyAccessSession = (
  session: string,
  secret: string,
  now = Date.now(),
) => {
  const [expiryText, signature, ...extra] = session.split(".");
  const expiresAt = Number(expiryText);
  if (
    extra.length > 0 ||
    !Number.isSafeInteger(expiresAt) ||
    !signature ||
    expiresAt <= Math.floor(now / 1000)
  ) {
    return false;
  }

  const expected = Buffer.from(signExpiry(expiresAt, secret));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

export const hasAccessSession = (
  request: Request,
  secret = process.env.APP_SESSION_SECRET?.trim() ?? "",
) => {
  const cookieHeader = request.headers.get("cookie") ?? "";
  const session = cookieHeader
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${ACCESS_COOKIE_NAME}=`))
    ?.slice(ACCESS_COOKIE_NAME.length + 1);

  return Boolean(secret && session && verifyAccessSession(session, secret));
};

export const createAccessCookie = (session: string) =>
  `${ACCESS_COOKIE_NAME}=${session}; Max-Age=${ACCESS_SESSION_TTL_SECONDS}; Path=/api; HttpOnly; Secure; SameSite=Strict`;

export const getClientAddress = (request: Request) => {
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",").at(-1)?.trim() || "unknown";
  }
  return "unknown";
};

export const consumeRateLimit = (
  key: string,
  {
    limit,
    windowMs,
    now = Date.now(),
  }: { limit: number; windowMs: number; now?: number },
): RateLimitResult => {
  for (const [entryKey, entry] of RATE_LIMITS) {
    if (entry.resetAt <= now) {
      RATE_LIMITS.delete(entryKey);
    }
  }

  const entry = RATE_LIMITS.get(key);
  if (!entry || entry.resetAt <= now) {
    const resetAt = now + windowMs;
    RATE_LIMITS.set(key, { count: 1, resetAt });
    return { allowed: true, retryAfter: 0, resetAt };
  }
  if (entry.count >= limit) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  entry.count += 1;
  return { allowed: true, retryAfter: 0, resetAt: entry.resetAt };
};

export const releaseRateLimit = (key: string, resetAt: number) => {
  const entry = RATE_LIMITS.get(key);
  if (!entry || entry.resetAt !== resetAt || entry.resetAt <= Date.now()) {
    return;
  }
  if (entry.count <= 1) {
    RATE_LIMITS.delete(key);
    return;
  }
  entry.count -= 1;
};
