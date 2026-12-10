import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { publishFonts } from "./publish.mjs";
test("publishes ready releases once, rerun is silent and makes no calls", async () => {
  const dir = await mkdtemp(join(tmpdir(), "font-publish-"));
  const base = pathToFileURL(dir + "/");
  try {
    await mkdir(join(dir, "releases"));
    await writeFile(
      join(dir, "progress.jsonl"),
      ["0.1", "0.2"]
        .map((version) =>
          JSON.stringify({ actor: "generator", state: "ready", version }),
        )
        .join("\n") + "\n",
    );
    for (const v of ["0.1", "0.2"])
      await writeFile(
        join(dir, "releases", `OpenLabsSketch-${v}.woff2`),
        "font",
      );
    let latest;
    let pending;
    let puts = 0;
    let calls = 0;
    const announcements = [];
    const json = (x) =>
      new Response(JSON.stringify({ result: { structuredContent: x } }));
    const fetchImpl = async (url, init) => {
      calls++;
      if (init.method === "PUT") {
        puts++;
        latest = { name: "OpenLabsSketch", version: pending, code: 17 };
        return new Response("{}");
      }
      const { name, arguments: args } = JSON.parse(init.body).params;
      if (name === "font_list") return json({ fonts: latest ? [latest] : [] });
      pending = args.version;
      return json({ uploadUrl: "https://upload.example/grant" });
    };
    const options = {
      base,
      endpoint: "https://mcp.example/api/mcp",
      key: "private",
      fetchImpl,
      announce: (x) => announcements.push(x),
    };
    await publishFonts(options);
    assert.equal(puts, 2);
    assert.equal(announcements.length, 2);
    const before = calls;
    await publishFonts(options);
    assert.equal(calls, before);
    assert.equal(announcements.length, 2);
    assert.equal(
      (await readFile(join(dir, "inbox.md"), "utf8")).trim().split("\n").length,
      2,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("confirms historical publication with stable family code without upload or downgrade", async () => {
  const dir = await mkdtemp(join(tmpdir(), "font-history-"));
  const base = pathToFileURL(dir + "/");
  try {
    await writeFile(
      join(dir, "progress.jsonl"),
      JSON.stringify({ actor: "generator", state: "ready", version: "0.1" }) +
        "\n",
    );
    let uploads = 0;
    let grants = 0;
    const fetchImpl = async (url, init) => {
      if (init.method === "PUT") {
        uploads++;
        throw new Error("must not downgrade");
      }
      const name = JSON.parse(init.body).params.name;
      if (name === "font_publish") grants++;
      return new Response(
        JSON.stringify({
          result: {
            structuredContent:
              name === "font_list"
                ? {
                    fonts: [
                      { name: "OpenLabsSketch", version: "0.2", code: 17 },
                    ],
                  }
                : { alreadyPublished: true },
          },
        }),
      );
    };
    await publishFonts({
      base,
      endpoint: "https://mcp.example",
      key: "private",
      fetchImpl,
      announce: () => {},
    });
    assert.equal(grants, 1);
    assert.equal(uploads, 0);
    assert.equal(
      JSON.parse((await readFile(join(dir, "inbox.md"), "utf8")).trim()).code,
      17,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
