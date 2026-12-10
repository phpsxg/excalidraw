import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

test("Vercel deploys only handlers within the Hobby function limit", async () => {
  const ignored = await readFile(
    new URL("../.vercelignore", import.meta.url),
    "utf8",
  ).catch(() => "");
  const paths = await readdir(new URL("../api/", import.meta.url), {
    recursive: true,
  });
  const endpoints = paths.filter(
    (path) =>
      path.endsWith(".ts") &&
      !path.endsWith(".d.ts") &&
      !path
        .split(/[\\/]/)
        .some((part) => part.startsWith("_") || part.startsWith(".")) &&
      !(ignored.includes("/api/**/*.test.ts") && path.endsWith(".test.ts")),
  );
  assert.ok(
    endpoints.length <= 12,
    `Detected ${endpoints.length} functions: ${endpoints.join(", ")}`,
  );
  for (const path of endpoints) {
    const source = await readFile(
      new URL(`../api/${path.replaceAll("\\", "/")}`, import.meta.url),
      "utf8",
    );
    assert.match(source, /export default/, `${path} must be an HTTP handler`);
  }
  assert.equal(endpoints.length, 9);
});
