import {
  createOpenLabsClient,
  OpenLabsError,
  type SandboxPreview,
} from "./_openlabs.js";
import {
  consumeRateLimit,
  getClientAddress,
  releaseRateLimit,
} from "./_access.js";
import { authorizeSandboxRequest, sandboxErrorResponse } from "./_sandbox.js";

let prepareInFlight: Promise<SandboxPreview> | null = null;

const prepareSandbox = (token: string, beforeStart: () => void) => {
  if (!prepareInFlight) {
    prepareInFlight = createOpenLabsClient({ token })
      .prepareVSCode(beforeStart)
      .finally(() => {
        prepareInFlight = null;
      });
  }
  return prepareInFlight;
};

const isValidPreview = (
  value: unknown,
): value is { url: string; expiresAt: string } => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const preview = value as Record<string, unknown>;
  return (
    typeof preview.url === "string" &&
    preview.url.startsWith("https://") &&
    typeof preview.expiresAt === "string" &&
    preview.expiresAt.length > 0
  );
};

class SandboxRateLimitError extends Error {
  constructor(public readonly retryAfter: number) {
    super("Too many sandbox requests. Try later.");
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return Response.json(
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "Use POST to prepare the sandbox",
          },
        },
        {
          status: 405,
          headers: { allow: "POST", "cache-control": "no-store" },
        },
      );
    }

    const access = authorizeSandboxRequest(request);
    if ("response" in access) {
      return access.response;
    }

    try {
      const preview = await prepareSandbox(access.token, () => {
        const key = `sandbox-start:${getClientAddress(request)}`;
        const rate = consumeRateLimit(key, {
          limit: 3,
          windowMs: 10 * 60 * 1000,
        });
        if (!rate.allowed) {
          throw new SandboxRateLimitError(rate.retryAfter);
        }
        return () => releaseRateLimit(key, rate.resetAt);
      });
      if (!isValidPreview(preview)) {
        return sandboxErrorResponse(
          "UPSTREAM_ERROR",
          "OpenLabs returned an invalid preview",
          502,
        );
      }
      return Response.json(
        { url: preview.url, expiresAt: preview.expiresAt },
        { headers: { "cache-control": "no-store" } },
      );
    } catch (error) {
      if (error instanceof OpenLabsError) {
        return sandboxErrorResponse(error.code, error.message, error.status);
      }
      if (error instanceof SandboxRateLimitError) {
        return Response.json(
          {
            error: {
              code: "RATE_LIMITED",
              message: error.message,
            },
          },
          {
            status: 429,
            headers: {
              "cache-control": "no-store",
              "retry-after": String(error.retryAfter),
            },
          },
        );
      }
      return sandboxErrorResponse(
        "UPSTREAM_ERROR",
        "The OpenLabs sandbox could not be prepared",
        502,
      );
    }
  },
};
