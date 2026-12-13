import {
  consumeRateLimit,
  getClientAddress,
  hasAccessSession,
} from "./_access.js";

export const sandboxErrorResponse = (
  code: string,
  message: string,
  status: number,
  details?: { stage?: string; retryAfter?: number },
) =>
  Response.json(
    {
      error: {
        code,
        message,
        ...(details?.stage ? { stage: details.stage } : {}),
      },
    },
    {
      status,
      headers: {
        "cache-control": "no-store",
        ...(details?.retryAfter
          ? { "retry-after": String(details.retryAfter) }
          : {}),
      },
    },
  );

export const sandboxRateLimitResponse = (
  request: Request,
  key: string,
  message: string,
  { limit, windowMs }: { limit: number; windowMs: number },
) => {
  const rate = consumeRateLimit(`${key}:${getClientAddress(request)}`, {
    limit,
    windowMs,
  });
  if (rate.allowed) {
    return null;
  }
  return Response.json(
    { error: { code: "RATE_LIMITED", message } },
    {
      status: 429,
      headers: {
        "cache-control": "no-store",
        "retry-after": String(rate.retryAfter),
      },
    },
  );
};

export const authorizeSandboxRequest = (
  request: Request,
): { response: Response } | { token: string } => {
  const sessionSecret = process.env.APP_SESSION_SECRET?.trim();
  if (!sessionSecret || sessionSecret.length < 32) {
    return {
      response: sandboxErrorResponse(
        "CONFIGURATION_ERROR",
        "Sandbox access is not configured on the server",
        500,
      ),
    } as const;
  }

  if (!hasAccessSession(request, sessionSecret)) {
    return {
      response: sandboxErrorResponse(
        "UNAUTHORIZED",
        "Unlock the sandbox before continuing",
        401,
      ),
    } as const;
  }

  const requestOrigin = request.headers.get("origin");
  const sameOrigin = requestOrigin
    ? requestOrigin === new URL(request.url).origin
    : request.method === "GET" &&
      request.headers.get("sec-fetch-site") === "same-origin";
  if (!sameOrigin) {
    return {
      response: sandboxErrorResponse(
        "INVALID_ORIGIN",
        "Request origin is not allowed",
        403,
      ),
    } as const;
  }

  const token = process.env.OPENLABS_TOKEN?.trim();
  if (!token) {
    return {
      response: sandboxErrorResponse(
        "CONFIGURATION_ERROR",
        "The OpenLabs token is not configured on the server",
        500,
      ),
    } as const;
  }

  return { token } as const;
};
