import { readFile, appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const defaultBase = new URL("./", import.meta.url);
async function readLines(url) {
  try {
    return (await readFile(url, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}
const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;
export async function publishFonts({
  base = defaultBase,
  endpoint = process.env.MCP_URL,
  key = process.env.MCP_KEY,
  fetchImpl = fetch,
  announce = console.log,
} = {}) {
  if (!endpoint?.startsWith("https://") || !key)
    throw new Error(
      "Live publishing unavailable: configure HTTPS MCP_URL and MCP_KEY",
    );
  const inboxUrl = new URL("inbox.md", base);
  const inbox = await readLines(inboxUrl);
  const events = await readLines(new URL("progress.jsonl", base));
  const versions = [
    ...new Set(
      events
        .filter(
          (e) =>
            e.actor === "generator" &&
            e.state === "ready" &&
            /^\d+\.\d+$/.test(e.version),
        )
        .map((e) => e.version),
    ),
  ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  async function call(name, args) {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(30000),
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    if (!response.ok) throw new Error("MCP publish request failed");
    const rpc = await response.json();
    if (rpc.error || rpc.result?.isError)
      throw new Error("MCP publish tool failed");
    return (
      rpc.result.structuredContent ??
      JSON.parse(rpc.result.content.find((x) => x.type === "text").text)
    );
  }
  for (const version of versions) {
    if (
      inbox.some(
        (e) =>
          e.version === version &&
          e.publicationId?.startsWith(`OpenLabsSketch:${version}:`),
      )
    )
      continue;
    const listed = await call("font_list", {});
    const current = (listed.fonts ?? []).find(
      (f) => f.name === "OpenLabsSketch",
    );
    let code = current?.version === version ? current.code : undefined;
    if (!code) {
      const grant = await call("font_publish", {
        name: "OpenLabsSketch",
        version,
        glyphs:
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
        note: "Original geometric smallcaps, expanded round skeleton strokes",
      });
      if (grant.alreadyPublished) {
        // A confirmed immutable historical version shares its family's stable code.
        code = grant.code ?? current?.code;
      } else {
        // Never PUT an old ready release over a newer live release, even if the server offered a grant.
        if (current && newer(current.version, version)) continue;
        if (
          typeof grant.uploadUrl !== "string" ||
          !grant.uploadUrl.startsWith("https://")
        )
          throw new Error("Invalid font upload grant");
        const bytes = await readFile(
          new URL(`releases/OpenLabsSketch-${version}.woff2`, base),
        );
        const upload = await fetchImpl(grant.uploadUrl, {
          method: "PUT",
          headers: { "content-type": "font/woff2" },
          body: bytes,
          signal: AbortSignal.timeout(30000),
        });
        if (!upload.ok) throw new Error("Font binary upload failed");
        const confirmed = (await call("font_list", {})).fonts.find(
          (f) => f.name === "OpenLabsSketch" && f.version === version,
        );
        code = confirmed?.code;
      }
    }
    if (!code) throw new Error("Publication not yet confirmed");
    const message = {
      at: new Date().toISOString(),
      publicationId: `OpenLabsSketch:${version}:${code}`,
      version,
      code,
    };
    await appendFile(inboxUrl, JSON.stringify(message) + "\n");
    inbox.push(message);
    await appendFile(
      new URL("progress.jsonl", base),
      JSON.stringify({ ...message, actor: "publisher", state: "published" }) +
        "\n",
    );
    announce(`Published OpenLabsSketch ${version}: ${code}`);
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await publishFonts();
