import { createOpenLabsClient, OpenLabsError } from "../_openlabs.js";
import {
  authorizeSandboxRequest,
  sandboxErrorResponse,
  sandboxRateLimitResponse,
} from "../_sandbox.js";

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return Response.json(
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "Use POST to stop the sandbox",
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
    const limited = sandboxRateLimitResponse(
      request,
      "sandbox-stop",
      "Too many sandbox stop requests. Try later.",
      { limit: 3, windowMs: 10 * 60 * 1000 },
    );
    if (limited) {
      return limited;
    }

    try {
      const client = createOpenLabsClient({ token: access.token });
      await client.stopSandbox();
      const status = await client.getSandboxStatus();
      return Response.json(status, {
        headers: { "cache-control": "no-store" },
      });
    } catch (error) {
      if (error instanceof OpenLabsError) {
        return sandboxErrorResponse(error.code, error.message, error.status);
      }
      return sandboxErrorResponse(
        "UPSTREAM_ERROR",
        "The OpenLabs sandbox could not be stopped",
        502,
      );
    }
  },
};
