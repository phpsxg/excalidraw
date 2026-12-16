import { timingSafeEqual } from "node:crypto";

import {
  ACCESS_SESSION_TTL_SECONDS,
  consumeRateLimit,
  createAccessCookie,
  createAccessSession,
  getClientAddress,
  hasAccessSession,
} from "./_access.js";
import { redis } from "./_board-core.js";

const noStore = { "cache-control": "no-store" };

const jsonError = (code: string, message: string, status: number) =>
  Response.json({ error: { code, message } }, { status, headers: noStore });

const hasValidConfiguration = (accessCode: string, sessionSecret: string) =>
  (/^[0-9]{4}$/.test(accessCode) || accessCode.length >= 16) &&
  sessionSecret.length >= 32;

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

    const address = getClientAddress(request);
    const rate = consumeRateLimit(`access:${address}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });
    let retryAfter = rate.retryAfter;
    if (rate.allowed && /^[0-9]{4}$/.test(accessCode)) {
      try {
        // All instances and client addresses share the PIN attempt budget.
        const wait = await redis([
          "EVAL",
          "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],3600) end; if n>10 then return math.max(1,redis.call('TTL',KEYS[1])) end; return 0",
          1,
          "lesson2:access:pin-attempts",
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
