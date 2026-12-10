import { afterEach, beforeEach, expect, it, vi } from "vitest";

import phone from "./phone-plan";
import { callTool, redis } from "./_board-core";
import { createAccessSession } from "./_access";
vi.mock("./_board-core", () => ({ redis: vi.fn(), callTool: vi.fn() }));
const request = () =>
  new Request("https://test/api/phone-plan?boardId=test&strategy=jev", {
    headers: {
      cookie: `openlabs_access=${createAccessSession("session-secret")}`,
    },
  });
beforeEach(() => {
  vi.stubEnv("APP_SESSION_SECRET", "session-secret");
  vi.stubEnv("TYPESAFE_API_KEY", "secret");
  vi.mocked(callTool).mockReset();
  vi.mocked(redis).mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("requires browser session", async () => {
  expect(
    (await phone.fetch(new Request("https://test/api/phone-plan"))).status,
  ).toBe(401);
});
it("reuses durable Jev plans without a model call", async () => {
  vi.mocked(callTool).mockResolvedValue({
    boardId: "test",
    revision: 1,
    items: [{ id: "a", type: "heading", text: "标题" }],
  });
  vi.mocked(redis).mockResolvedValue(JSON.stringify({ a: 1 }));
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const response = await phone.fetch(request());
  expect(response.status).toBe(200);
  expect((await response.json()).strategy).toBe("jev");
  expect(fetchMock).not.toHaveBeenCalled();
});
it("fails closed if Jev returns malformed scores", async () => {
  vi.mocked(callTool).mockResolvedValue({
    items: [{ id: "a", type: "text", text: "test" }],
  });
  vi.mocked(redis).mockResolvedValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ answers: { a: { score: "bad" } } })),
  );
  expect((await phone.fetch(request())).status).toBe(503);
});
