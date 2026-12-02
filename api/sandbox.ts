import {
  createOpenLabsClient,
  OpenLabsError,
  type ClientErrorCode,
  type SandboxPreview,
} from "./_openlabs.js";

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

const jsonError = (code: ClientErrorCode, message: string, status: number) =>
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
