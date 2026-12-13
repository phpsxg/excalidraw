import { afterEach, describe, expect, it, vi } from "vitest";

import { callTool, layoutItems, recordCall, redis, tools } from "./_board-core";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("semantic board", () => {
  it("preserves code whitespace and long lines through layout", () => {
    const source = `def fib():\n    print("${"x".repeat(100)}")\n`;
    expect(
      layoutItems([{ id: "code", type: "code", text: source }], "grid")[0].text,
    ).toBe(source);
  });
  it("retains Shanghai daily audit buckets independently of recent history", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "secret");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T17:00:00Z"));
    const commands: any[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        const command = JSON.parse(init.body);
        commands.push(command);
        return Response.json({ result: command[0] === "LRANGE" ? [] : 1 });
      }),
    );
    try {
      await recordCall("board_write", { boardId: "main" }, true, 1);
      const command = commands[0];
      expect(command[2]).toBe(2);
      expect(command[4]).toBe("lesson2:runs:day:2026-12-10");
      expect(command[1]).toContain("EXPIRE");
      expect(command[1]).not.toContain("LTRIM',KEYS[2]");
      await callTool("runs_recent", { day: "2026-12-10", limit: 10000 });
      expect(
        commands.some(
          (c) => c[0] === "LRANGE" && c[1] === "lesson2:runs:day:2026-12-10",
        ),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("refuses code side effects without persistent audit storage", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      callTool("code_write", { path: "test.txt", content: "private" }),
    ).rejects.toThrow(/configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("uses CAS retries and preserves a competing writer", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.test");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "secret");
    let stored: string | null = null;
    let competing = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        const command = JSON.parse(init.body);
        let result: unknown = 1;
        if (command[0] === "GET") {
          result = stored;
        } else if (
          command[0] === "EVAL" &&
          String(command[3]).startsWith("lesson2:board:")
        ) {
          if (competing) {
            competing = false;
            stored = JSON.stringify({
              boardId: "test",
              revision: 1,
              items: [{ id: "other", type: "text", text: "other" }],
              updatedAt: "now",
            });
            result = 0;
          } else {
            stored = command[5];
          }
        }
        return Response.json({ result });
      }),
    );
    const result = await callTool("board_write", {
      boardId: "test",
      items: [{ id: "mine", type: "text", text: "mine" }],
    });
    expect(result.items.map((item: { id: string }) => item.id)).toEqual([
      "other",
      "mine",
    ]);
    expect(result.revision).toBe(2);
  });
  it("requires explicit board identity", async () => {
    await expect(callTool("board_read", {})).rejects.toThrow(/boardId/);
  });
  it("fails closed without durable storage", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    await expect(redis(["GET", "test"])).rejects.toThrow(/configured/);
  });
  it("wraps CJK and prevents grid overlaps", () => {
    const items = layoutItems(
      Array.from({ length: 5 }, (_, i) => ({
        id: String(i),
        type: "text" as const,
        text: "中文".repeat(100),
      })),
      "grid",
    );
    expect(items[0].text).toContain("\n");
    expect(items[2].y).toBeGreaterThan(items[0].y! + items[0].height!);
  });
  it("publishes valid object schemas", () => {
    expect(tools.every((t) => t.inputSchema.type === "object")).toBe(true);
  });
});
