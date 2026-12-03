import {
  createOpenLabsClient,
  OpenLabsError,
  type ClientErrorCode,
  type SandboxPreview,
} from "./_openlabs.js";
import {
  consumeRateLimit,
  getClientAddress,
  hasAccessSession,
} from "./_access.js";

let prepareInFlight: Promise<SandboxPreview> | null = null;

const prepareSandbox = (token: string) => {
  if (!prepareInFlight) {
    prepareInFlight = createOpenLabsClient({ token })
      .prepareVSCode()
      .finally(() => {
        prepareInFlight = null;
      });
  }
  return prepareInFlight;
};

const jsonError = (
  code: ClientErrorCode | "INVALID_ORIGIN",
  message: string,
  status: number,
) =>
  Response.json(
    { error: { code, message } },
    {
      status,
      headers: { "cache-control": "no-store" },
    },
  );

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

    const sessionSecret = process.env.APP_SESSION_SECRET?.trim();
    if (!sessionSecret || sessionSecret.length < 32) {
      return jsonError(
        "CONFIGURATION_ERROR",
        "Sandbox access is not configured on the server",
        500,
      );
    }
    if (!hasAccessSession(request, sessionSecret)) {
      return jsonError(
        "UNAUTHORIZED",
        "Unlock the sandbox before continuing",
        401,
      );
    }
    if (request.headers.get("origin") !== new URL(request.url).origin) {
      return jsonError("INVALID_ORIGIN", "Request origin is not allowed", 403);
    }

    const rate = consumeRateLimit(`sandbox:${getClientAddress(request)}`, {
      limit: 3,
      windowMs: 10 * 60 * 1000,
    });
    if (!rate.allowed) {
      return Response.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many sandbox requests. Try later.",
          },
        },
        {
          status: 429,
          headers: {
            "cache-control": "no-store",
            "retry-after": String(rate.retryAfter),
          },
        },
      );
    }

    const token = process.env.OPENLABS_TOKEN?.trim();
    if (!token) {
      return jsonError(
        "CONFIGURATION_ERROR",
        "The OpenLabs token is not configured on the server",
        500,
      );
    }

    try {
      const preview = await prepareSandbox(token);
      if (!isValidPreview(preview)) {
        return jsonError(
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
        return jsonError(error.code, error.message, error.status);
      }
      return jsonError(
        "UPSTREAM_ERROR",
        "The OpenLabs sandbox could not be prepared",
        502,
      );
    }
  },
};
