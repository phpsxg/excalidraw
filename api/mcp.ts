import { createHash, timingSafeEqual } from "node:crypto";

import { callTool, tools } from "./_board-core.js";
import { CodeToolError } from "./_code-tools.js";
import { OpenLabsError } from "./_openlabs.js";
const headers = { "cache-control": "no-store" };
const digest = (text: string) => createHash("sha256").update(text).digest();
export default {
  async fetch(request: Request): Promise<Response> {
    const key = process.env.MCP_KEY ?? "";
    const bearer = request.headers.get("authorization") ?? "";
    if (!key || !timingSafeEqual(digest(bearer), digest(`Bearer ${key}`))) {
      return Response.json(
        { error: "Unauthorized" },
        { status: 401, headers: { ...headers, "www-authenticate": "Bearer" } },
      );
    }
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) {
      return Response.json(
        { error: "Invalid origin" },
        { status: 403, headers },
      );
    }
    if (request.method !== "POST") {
      return new Response(null, {
        status: 405,
        headers: { ...headers, allow: "POST" },
      });
    }
    let message: any;
    try {
      const body = await request.text();
      if (body.length > 1000000) {
        throw new Error();
      }
      message = JSON.parse(body);
    } catch {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        { status: 400, headers },
      );
    }
    const error = (code: number, text: string) =>
      Response.json(
        {
          jsonrpc: "2.0",
          id: message?.id ?? null,
          error: { code, message: text },
        },
        { headers },
      );
    if (
      !message ||
      message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" ||
      (message.id !== undefined &&
        typeof message.id !== "number" &&
        typeof message.id !== "string")
    ) {
      return error(-32600, "Invalid Request");
    }
    if (message.id === undefined) {
      return new Response(null, { status: 202, headers });
    }
    let result: unknown;
    if (message.method === "initialize") {
      result = {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "openlabs-lesson2", version: "1.0.0" },
      };
    } else if (message.method === "ping") {
      result = {};
    } else if (message.method === "tools/list") {
      const { codeTools } = await import("./_code-tools.js");
      const { fontTools } = await import("./_font-tools.js");
      result = { tools: [...tools, ...codeTools, ...fontTools] };
    } else if (message.method === "tools/call") {
      if (typeof message.params?.name !== "string") {
        return error(-32602, "Invalid tool name");
      }
      try {
        result = {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                await callTool(
                  message.params.name,
                  message.params.arguments ?? {},
                  { client: "mcp" },
                ),
              ),
            },
          ],
        };
      } catch (failure) {
        result = {
          isError: true,
          content: [
            {
              type: "text",
              text:
                failure instanceof CodeToolError
                  ? JSON.stringify({
                      code: failure.code,
                      reason: failure.reason,
                      stage: "sandbox_exec",
                      httpStatus: failure.httpStatus,
                      message:
                        "沙箱执行未成功。不要根据耗时推测原因，也不要声称命令已经运行。",
                    })
                  : failure instanceof OpenLabsError
                  ? JSON.stringify({
                      code: failure.code,
                      stage: failure.stage,
                      retryAfter: failure.retryAfter,
                      message: failure.message,
                    })
                  : failure instanceof Error &&
                    failure.message === "Sandbox CPU busy or unavailable"
                  ? "CPU_BUSY: Sandbox CPU busy or unavailable; retry later."
                  : "Tool failed. Check arguments and server configuration.",
            },
          ],
        };
      }
    } else {
      return error(-32601, "Method not found");
    }
    return Response.json(
      { jsonrpc: "2.0", id: message.id, result },
      { headers },
    );
  },
};
