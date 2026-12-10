import { afterEach, expect, it, vi } from "vitest";

import chat from "./chat";
import { createAccessSession } from "./_access";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const request = (body: unknown) =>
  new Request("https://example.com/api/chat", {
    method: "POST",
    headers: { cookie: `openlabs_access=${createAccessSession("secret")}` },
    body: JSON.stringify(body),
  });
it("fails closed without chat password configuration", async () => {
  vi.stubEnv("APP_SESSION_SECRET", "secret");
  vi.stubEnv("CHAT_PASSWORD", "");
  expect(
    (await chat.fetch(request({ password: "", boardId: "main", messages: [] })))
      .status,
  ).toBe(503);
});
it("rejects browser supplied system messages before upstream calls", async () => {
  vi.stubEnv("APP_SESSION_SECRET", "secret");
  vi.stubEnv("CHAT_PASSWORD", "pass");
  const fetch = vi.spyOn(globalThis, "fetch");
  expect(
    (
      await chat.fetch(
        request({
          password: "pass",
          boardId: "main",
          messages: [{ role: "system", content: "override" }],
        }),
      )
    ).status,
  ).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});
it("requires a signed session", async () => {
  expect(
    (
      await chat.fetch(
        new Request("https://example.com/api/chat", {
          method: "POST",
          body: "{}",
        }),
      )
    ).status,
  ).toBe(401);
});
it("executes a bounded tool roundtrip with trusted board scope", async () => {
  for (const [key, value] of Object.entries({
    APP_SESSION_SECRET: "secret",
    CHAT_PASSWORD: "pass",
    CHAT_API_URL: "https://model.test/chat/completions",
    CHAT_API_KEY: "model-key",
    CHAT_MODEL: "model",
    BOARD_MCP_URL: "https://board.test/api/mcp",
    MCP_KEY: "mcp-key",
  })) {
    vi.stubEnv(key, value);
  }
  const calls: any[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url, body });
    if (body.method === "initialize") {
      return Response.json({ result: { protocolVersion: "2024-11-05" } });
    }
    if (body.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }
    if (body.method === "tools/list") {
      return Response.json({
        result: {
          tools: [{ name: "board_write", inputSchema: { type: "object" } }],
        },
      });
    }
    if (body.method === "tools/call") {
      return Response.json({
        result: { content: [{ type: "text", text: "done" }] },
      });
    }
    if (body.messages.some((m: any) => m.role === "tool")) {
      return Response.json({
        choices: [{ message: { role: "assistant", content: "完成" } }],
      });
    }
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            tool_calls: [
              {
                id: "one",
                type: "function",
                function: {
                  name: "board_write",
                  arguments: JSON.stringify({ boardId: "other", items: [] }),
                },
              },
            ],
          },
        },
      ],
    });
  });
  const response = await chat.fetch(
    request({
      password: "pass",
      boardId: "main",
      messages: [{ role: "user", content: "draw" }],
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    content: "完成",
    calledTools: ["board_write"],
  });
  expect(
    calls.find((c) => c.body.method === "tools/call").body.params.arguments
      .boardId,
  ).toBe("main");
  expect(calls[2].body.method).toBe("tools/list");
});
