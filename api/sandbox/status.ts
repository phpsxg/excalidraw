import { createOpenLabsClient, OpenLabsError } from "../_openlabs.js";
import {
  authorizeSandboxRequest,
  sandboxErrorResponse,
  sandboxRateLimitResponse,
} from "../_sandbox.js";

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "GET") {
      return Response.json(
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "Use GET to read sandbox status",
          },
        },
        { status: 405, headers: { allow: "GET", "cache-control": "no-store" } },
      );
    }

    const access = authorizeSandboxRequest(request);
    if ("response" in access) {
      return access.response;
    }
    const limited = sandboxRateLimitResponse(
      request,
      "sandbox-status",
      "Too many sandbox status requests. Try later.",
      { limit: 60, windowMs: 10 * 60 * 1000 },
    );
    if (limited) {
      return limited;
    }

    try {
      const status = await createOpenLabsClient({
        token: access.token,
      }).getSandboxStatus();
      return Response.json(status, {
        headers: { "cache-control": "no-store" },
      });
    } catch (error) {
      if (error instanceof OpenLabsError) {
        return sandboxErrorResponse(error.code, error.message, error.status);
      }
      return sandboxErrorResponse(
        "UPSTREAM_ERROR",
        "The OpenLabs sandbox status could not be read",
        502,
      );
    }
  },
};
