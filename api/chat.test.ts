import { afterEach, expect, it, vi } from "vitest";

import chat from "./chat";
import { createAccessSession } from "./_access";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
let requestId = 0;
const request = (body: unknown) =>
  new Request("https://example.com/api/chat", {
    method: "POST",
    headers: {
      cookie: `openlabs_access=${createAccessSession("secret")}`,
      "x-real-ip": `test-${++requestId}`,
    },
    body: JSON.stringify(body),
  });
const configure = () => {
  for (const [key, value] of Object.entries({
    APP_SESSION_SECRET: "secret",
    CHAT_PASSWORD: "pass",
    CHAT_API_URL: "https://model.test/chat/completions",
    CHAT_API_KEY: "PRIVATE_MODEL_KEY",
    CHAT_MODEL: "model",
    BOARD_MCP_URL: "https://board.test/api/mcp",
    MCP_KEY: "PRIVATE_MCP_KEY",
  })) {
    vi.stubEnv(key, value);
  }
};
const validRequest = () =>
  request({
    password: "pass",
    boardId: "main",
    messages: [{ role: "user", content: "PRIVATE_USER_CONTENT" }],
  });
it.each(["CHAT_API_KEY", "CHAT_MODEL", "BOARD_MCP_URL", "MCP_KEY"])(
  "names only the missing configuration field %s",
  async (field) => {
    configure();
    vi.stubEnv(field, "   ");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const data = await (await chat.fetch(validRequest())).json();
    expect(data.missingFields).toEqual([field]);
    expect(JSON.stringify(data)).not.toMatch(
      /PRIVATE_|model\.test|board\.test/,
    );
  },
);
it("names invalid URL fields without their values", async () => {
  configure();
  vi.stubEnv("CHAT_API_URL", "http://PRIVATE_URL");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const data = await (await chat.fetch(validRequest())).json();
  expect(data.invalidFields).toEqual(["CHAT_API_URL"]);
  expect(JSON.stringify(data)).not.toContain("PRIVATE_URL");
});
it("trims upstream settings while preserving exact password whitespace", async () => {
  configure();
  for (const field of [
    "CHAT_API_URL",
    "CHAT_API_KEY",
    "CHAT_MODEL",
    "BOARD_MCP_URL",
    "MCP_KEY",
  ]) {
    vi.stubEnv(field, `  ${process.env[field]}  `);
  }
  vi.stubEnv("CHAT_PASSWORD", "  pass  ");
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url, init) => {
      expect(String(url)).toBe(String(url).trim());
      const authorization = (init?.headers as Record<string, string>)
        .authorization;
      expect(authorization).toBe(
        String(url).includes("model.test")
          ? "Bearer PRIVATE_MODEL_KEY"
          : "Bearer PRIVATE_MCP_KEY",
      );
      if (String(url).includes("model.test")) {
        expect(JSON.parse(String(init?.body)).model).toBe("model");
        return Response.json({ choices: [{ message: { content: "ok" } }] });
      }
      return mcpResponse(init);
    });
  expect(
    (
      await chat.fetch(
        request({
          password: "pass",
          boardId: "main",
          messages: [{ role: "user", content: "test" }],
        }),
      )
    ).status,
  ).toBe(401);
  const response = await chat.fetch(
    request({
      password: "  pass  ",
      boardId: "main",
      messages: [{ role: "user", content: "test" }],
    }),
  );
  expect(response.status).toBe(200);
  expect(fetch).toHaveBeenCalled();
});
it.each([401, 403, 404, 503])(
  "safely diagnoses MCP HTTP %i",
  async (status) => {
    configure();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("PRIVATE_PROVIDER_TEXT", { status }),
    );
    const response = await chat.fetch(validRequest());
    const data = await response.json();
    expect(response.status).toBe(502);
    expect(data.code).toBe(`MCP_HTTP_${status}`);
    expect(data.upstreamStatus).toBe(status);
    expect(JSON.stringify([data, log.mock.calls])).not.toMatch(
      /PRIVATE_|board\.test|model\.test/,
    );
  },
);
it.each([400, 401, 402, 404, 422, 429, 503])(
  "safely diagnoses model HTTP %i",
  async (status) => {
    configure();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).includes("model.test")) {
        return new Response("PRIVATE_PROVIDER_TEXT", { status });
      }
      const body = JSON.parse(String(init?.body));
      if (body.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      return Response.json({
        result:
          body.method === "tools/list"
            ? { tools: [] }
            : { protocolVersion: "2025-03-26" },
      });
    });
    const response = await chat.fetch(validRequest());
    const data = await response.json();
    expect(response.status).toBe(502);
    expect(data.code).toBe(`MODEL_HTTP_${status}`);
    expect(JSON.stringify([data, log.mock.calls])).not.toMatch(
      /PRIVATE_|board\.test|model\.test/,
    );
  },
);
it("classifies network failures without leaking error messages", async () => {
  configure();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockRejectedValue(
    new Error("PRIVATE_MODEL_KEY https://private.example"),
  );
  const data = await (await chat.fetch(validRequest())).json();
  expect(data.code).toBe("MCP_NETWORK");
  expect(JSON.stringify([data, log.mock.calls])).not.toMatch(
    /PRIVATE_|private\.example/,
  );
});
it("rejects insecure upstream configuration before fetching", async () => {
  configure();
  vi.stubEnv("CHAT_API_URL", "http://model.test");
  const fetch = vi.spyOn(globalThis, "fetch");
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect((await (await chat.fetch(validRequest())).json()).code).toBe(
    "CHAT_NOT_CONFIGURED",
  );
  expect(fetch).not.toHaveBeenCalled();
});
const mcpResponse = (init?: RequestInit) => {
  const body = JSON.parse(String(init?.body));
  if (body.method === "notifications/initialized") {
    return new Response(null, { status: 202 });
  }
  return Response.json({
    result:
      body.method === "tools/list"
        ? { tools: [] }
        : { protocolVersion: "2025-03-26" },
  });
};
it.each(["network", "invalid"])("diagnoses model %s failure", async (kind) => {
  configure();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (!String(url).includes("model.test")) {
      return mcpResponse(init);
    }
    if (kind === "network") {
      throw new Error("PRIVATE_SECRET");
    }
    return new Response("PRIVATE_INVALID_BODY");
  });
  expect((await (await chat.fetch(validRequest())).json()).code).toBe(
    kind === "network" ? "MODEL_NETWORK" : "MODEL_INVALID_RESPONSE",
  );
});
it.each(["invalid-json", "protocol"])(
  "diagnoses MCP %s safely",
  async (kind) => {
    configure();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      kind === "invalid-json"
        ? new Response("PRIVATE_HTML")
        : Response.json({ error: { message: "PRIVATE_ERROR" } }),
    );
    expect((await (await chat.fetch(validRequest())).json()).code).toBe(
      kind === "protocol" ? "MCP_PROTOCOL" : "MCP_INVALID_RESPONSE",
    );
  },
);
it("accepts MCP SSE events and model SSE response framing", async () => {
  configure();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url).includes("model.test")) {
      return new Response(
        'data: {"choices":[{"message":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    const plain = mcpResponse(init);
    if (plain.status === 202) {
      return plain;
    }
    return new Response(`event: message\ndata: ${await plain.text()}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  });
  expect(await (await chat.fetch(validRequest())).json()).toEqual({
    content: "ok",
    calledTools: [],
  });
});
it("reports deadline aborts as CHAT_TIMEOUT", async () => {
  configure();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (_url, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("PRIVATE_ABORT")),
        ),
      ),
  );
  try {
    const result = chat.fetch(validRequest());
    await vi.advanceTimersByTimeAsync(90_001);
    const response = await result;
    expect(response.status).toBe(504);
    expect((await response.json()).code).toBe("CHAT_TIMEOUT");
  } finally {
    vi.useRealTimers();
  }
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
it("preserves the password error needed by the unlock UI", async () => {
  configure();
  const response = await chat.fetch(request({ password: "wrong" }));
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Invalid chat password" });
});
it("diagnoses excessive model tool requests", async () => {
  configure();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
    String(url).includes("model.test")
      ? Response.json({
          choices: [
            { message: { tool_calls: Array.from({ length: 13 }, () => ({})) } },
          ],
        })
      : mcpResponse(init),
  );
  expect((await (await chat.fetch(validRequest())).json()).code).toBe(
    "TOOL_LIMIT",
  );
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
