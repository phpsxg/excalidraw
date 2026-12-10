import { afterEach, beforeEach, expect, it, vi } from "vitest";

import fonts from "./fonts";
import { redis } from "./_board-core";
vi.mock("./_board-core", () => ({ redis: vi.fn() }));
const token = "a".repeat(64);
const binary = () => {
  const bytes = new Uint8Array(64);
  bytes.set([119, 79, 70, 50]);
  return bytes;
};
beforeEach(() => {
  vi.mocked(redis).mockReset();
});
afterEach(() => vi.unstubAllEnvs());
it("protects browser font reads", async () => {
  expect(
    (await fonts.fetch(new Request("https://test/api/fonts"))).status,
  ).toBe(401);
  expect(redis).not.toHaveBeenCalled();
});
it("publishes with a single-use grant and rejects replay or expiry", async () => {
  let grant = true;
  vi.mocked(redis).mockImplementation(async (command) => {
    if (command[0] === "GETDEL") {
      if (!grant) {
        return null;
      }
      grant = false;
      return JSON.stringify({ name: "test", version: "0.1", glyphs: "中文" });
    }
    return 1000;
  });
  const upload = () =>
    fonts.fetch(
      new Request(`https://test/api/fonts?token=${token}`, {
        method: "PUT",
        body: binary(),
      }),
    );
  expect(await (await upload()).json()).toEqual({
    published: true,
    code: 1000,
  });
  expect((await upload()).status).toBe(401);
});
it("keeps a published version idempotent", async () => {
  vi.mocked(redis).mockImplementation(async (command) =>
    command[0] === "GETDEL"
      ? JSON.stringify({ name: "test", version: "0.1", glyphs: "中" })
      : 0,
  );
  expect(
    await (
      await fonts.fetch(
        new Request(`https://test/api/fonts?token=${token}`, {
          method: "PUT",
          body: binary(),
        }),
      )
    ).json(),
  ).toEqual({ published: false, code: 0 });
});
it("rejects malformed bytes and oversized streamed bodies", async () => {
  expect(
    (
      await fonts.fetch(
        new Request(`https://test/api/fonts?token=${token}`, {
          method: "PUT",
          body: "bad",
        }),
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await fonts.fetch(
        new Request(`https://test/api/fonts?token=${token}`, {
          method: "PUT",
          body: new Uint8Array(1024 * 1024 + 1),
        }),
      )
    ).status,
  ).toBe(413);
  expect(redis).not.toHaveBeenCalled();
});
