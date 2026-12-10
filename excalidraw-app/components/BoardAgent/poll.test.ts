import { expect, it } from "vitest";

import { serializePoll } from "./poll";
it("ignores overlapping runs and permits retry after failure", async () => {
  let release!: () => void;
  let count = 0;
  const poll = serializePoll(async () => {
    count++;
    if (count === 1) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    if (count === 2) {
      throw new Error("retry");
    }
  });
  const first = poll();
  await poll();
  expect(count).toBe(1);
  release();
  await first;
  await expect(poll()).rejects.toThrow("retry");
  await poll();
  expect(count).toBe(3);
});
