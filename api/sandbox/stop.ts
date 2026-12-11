import { createHash } from "node:crypto";

import { createOpenLabsClient, OpenLabsError } from "../_openlabs.js";
import {
  authorizeSandboxRequest,
  sandboxErrorResponse,
  sandboxRateLimitResponse,
} from "../_sandbox.js";

// Best-effort function-instance coalescing; authorization still runs per request.
const pendingStops = new Map<string, Promise<Response>>();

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
    const account = createHash("sha256").update(access.token).digest("hex");
    const pending = pendingStops.get(account);
    if (pending) {
      return (await pending).clone();
    }
    const operation = (async () => {
      try {
        const client = createOpenLabsClient({ token: access.token });
        const current = await client.getSandboxStatus();
        if (
          current.state === "stopped" ||
          current.state === "stopping" ||
          (current.state === null && current.activeCount === 0)
        ) {
          return Response.json(current, {
            headers: { "cache-control": "no-store" },
          });
        }
        if (current.state !== "started" && current.state !== "starting") {
          return sandboxErrorResponse(
            "UPSTREAM_ERROR",
            "The OpenLabs sandbox state could not be confirmed",
            502,
          );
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
    })();
    pendingStops.set(account, operation);
    try {
      return (await operation).clone();
    } finally {
      if (pendingStops.get(account) === operation) {
        pendingStops.delete(account);
      }
    }
  },
};
