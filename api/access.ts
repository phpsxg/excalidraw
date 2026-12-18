import { timingSafeEqual } from "node:crypto";

import {
  ACCESS_SESSION_TTL_SECONDS,
  consumeRateLimit,
  createAccessCookie,
  createAccessSession,
  getClientAddress,
  hasAccessSession,
  releaseRateLimit,
} from "./_access.js";
import { redis } from "./_board-core.js";

const noStore = { "cache-control": "no-store" };

const jsonError = (code: string, message: string, status: number) =>
  Response.json({ error: { code, message } }, { status, headers: noStore });

const hasValidConfiguration = (accessCode: string, sessionSecret: string) =>
  (/^[0-9]{4}$/.test(accessCode) || accessCode.length >= 16) &&
  sessionSecret.length >= 32;

// Check the budget and record a failed PIN in one operation across instances.
const trackPinFailure = `
local failures = tonumber(redis.call('GET', KEYS[1]) or '0')
if failures >= 10 then
  return math.max(1, redis.call('TTL', KEYS[1]))
end
if ARGV[1] == '1' then
  if redis.call('INCR', KEYS[1]) == 1 then
    redis.call('EXPIRE', KEYS[1], 3600)
  end
end
return 0
`;

export default {
  async fetch(request: Request): Promise<Response> {
    const accessCode = process.env.APP_ACCESS_CODE?.trim() ?? "";
    const sessionSecret = process.env.APP_SESSION_SECRET?.trim() ?? "";
    if (!hasValidConfiguration(accessCode, sessionSecret)) {
      return jsonError(
        "CONFIGURATION_ERROR",
        "Sandbox access is not configured on the server",
        500,
      );
    }

    if (request.method === "GET") {
      if (!hasAccessSession(request, sessionSecret)) {
        return jsonError("UNAUTHORIZED", "Enter the sandbox access code", 401);
      }
      return Response.json({ authorized: true }, { headers: noStore });
    }

    if (request.method !== "POST") {
      return jsonError("METHOD_NOT_ALLOWED", "Use GET or POST", 405);
    }

    if (request.headers.get("origin") !== new URL(request.url).origin) {
      return jsonError("INVALID_ORIGIN", "Request origin is not allowed", 403);
    }

    let submittedCode: unknown;
    try {
      const body = (await request.json()) as { accessCode?: unknown };
      submittedCode = body.accessCode;
    } catch {
      return jsonError("INVALID_REQUEST", "Enter the sandbox access code", 400);
    }

    const submitted =
      typeof submittedCode === "string"
        ? Buffer.from(submittedCode)
        : Buffer.alloc(0);
    const expected = Buffer.from(accessCode);
    const matches =
      submitted.length === expected.length &&
      timingSafeEqual(submitted, expected);

    const rateKey = `access:${getClientAddress(request)}`;
    const rate = consumeRateLimit(rateKey, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (rate.allowed && matches) {
      releaseRateLimit(rateKey, rate.resetAt);
    }
    let retryAfter = rate.retryAfter;
    if (rate.allowed && /^[0-9]{4}$/.test(accessCode)) {
      try {
        const wait = await redis([
          "EVAL",
          trackPinFailure,
          1,
          "lesson2:access:pin-failures",
          matches ? "0" : "1",
        ]);
        if (!Number.isInteger(wait) || wait < 0) {
          throw new Error("Invalid attempt counter");
        }
        retryAfter = wait;
      } catch {
        return jsonError(
          "ACCESS_UNAVAILABLE",
          "Access verification unavailable",
          503,
        );
      }
    }
    if (retryAfter > 0) {
      return new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMITED",
            message: "Too many attempts. Try later.",
          },
        }),
        {
          status: 429,
          headers: {
            ...noStore,
            "content-type": "application/json",
            "retry-after": String(retryAfter),
          },
        },
      );
    }

    if (!matches) {
      return jsonError(
        "UNAUTHORIZED",
        "The sandbox access code is incorrect",
        401,
      );
    }

    const session = createAccessSession(sessionSecret);
    return Response.json(
      { authorized: true, expiresIn: ACCESS_SESSION_TTL_SECONDS },
      { headers: { ...noStore, "set-cookie": createAccessCookie(session) } },
    );
  },
};
