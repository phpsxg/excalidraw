import { afterEach, expect, it, vi } from "vitest";

import handler from "./mcp";
import boardHandler from "./board";
import { createAccessSession } from "./_access";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("browser board access requires the existing signed session", async () => {
  vi.stubEnv("APP_SESSION_SECRET", "secret".repeat(8));
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "secret");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init) =>
      Response.json({ result: JSON.parse(init.body)[0] === "GET" ? null : 1 }),
    ),
  );
  expect(
    (
      await boardHandler.fetch(
        new Request("https://test/api/board?boardId=test"),
      )
    ).status,
  ).toBe(401);
  const response = await boardHandler.fetch(
    new Request("https://test/api/board?boardId=test", {
      headers: {
        cookie: `openlabs_access=${createAccessSession("secret".repeat(8))}`,
      },
    }),
  );
  expect((await response.json()).boardId).toBe("test");
});
it("rejects a wrong key and foreign origins", async () => {
  vi.stubEnv("MCP_KEY", "test-key");
  const wrong = await handler.fetch(
    new Request("https://test/api/mcp", {
      method: "POST",
      headers: { authorization: "Bearer wrong-key" },
    }),
  );
  expect(wrong.status).toBe(401);
  const foreign = await handler.fetch(
    new Request("https://test/api/mcp", {
      method: "POST",
      headers: {
        authorization: "Bearer test-key",
        origin: "https://foreign.test",
      },
    }),
  );
  expect(foreign.status).toBe(403);
});
it("acknowledges initialized notifications", async () => {
  vi.stubEnv("MCP_KEY", "test-key");
  const response = await handler.fetch(
    new Request("https://test/api/mcp", {
      method: "POST",
      headers: { authorization: "Bearer test-key" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    }),
  );
  expect(response.status).toBe(202);
});
it("requires bearer auth", async () => {
  vi.stubEnv("MCP_KEY", "test-key");
  expect(
    (
      await handler.fetch(
        new Request("https://test/api/mcp", { method: "POST" }),
      )
    ).status,
  ).toBe(401);
});
it("initializes authenticated MCP clients", async () => {
  vi.stubEnv("MCP_KEY", "test-key");
  const response = await handler.fetch(
    new Request("https://test/api/mcp", {
      method: "POST",
      headers: { authorization: "Bearer test-key" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      }),
    }),
  );
  expect((await response.json()).result.capabilities.tools).toEqual({});
});
