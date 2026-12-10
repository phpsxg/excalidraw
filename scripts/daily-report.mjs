import { mkdir, writeFile } from "node:fs/promises";
const endpoint = process.env.MCP_URL;
const key = process.env.MCP_KEY;
if (!endpoint || !key || !endpoint.startsWith("https://"))
  throw new Error("Configure HTTPS MCP_URL and MCP_KEY");
const now = new Date();
const date = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(now);
const response = await fetch(endpoint, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    Authorization: `Bearer ${key}`,
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "runs_recent", arguments: { limit: 10000, day: date } },
  }),
});
if (!response.ok) throw new Error("Daily report MCP request failed");
const rpc = await response.json();
if (rpc.error || rpc.result?.isError)
  throw new Error("Daily report MCP tool failed");
const records =
  rpc.result?.structuredContent ??
  JSON.parse(rpc.result.content.find((x) => x.type === "text").text);
const rows = Array.isArray(records) ? records : records.runs;
if (!Array.isArray(rows)) throw new Error("Invalid metadata response");
const today = rows.filter(
  (row) =>
    row.phase === "complete" &&
    typeof row.at === "string" &&
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(row.at)) === date,
);
const groups = new Map();
for (const row of today) {
  // Explicit allowlist: never serialize raw records, arguments, output or secrets.
  const tool =
    typeof row.tool === "string" && /^[a-z_]{1,64}$/.test(row.tool)
      ? row.tool
      : "unknown";
  const stats = groups.get(tool) ?? { count: 0, success: 0, ms: 0 };
  stats.count++;
  stats.success += row.success === true ? 1 : 0;
  stats.ms +=
    typeof row.durationMs === "number" && Number.isFinite(row.durationMs)
      ? Math.max(0, row.durationMs)
      : 0;
  groups.set(tool, stats);
}
const lines = [
  `# OpenLabs daily report — ${date}`,
  "",
  `Generated ${now.toISOString()} (Asia/Shanghai reporting day).`,
  "",
  "Metadata only; at most the latest 10000 calls, so this is a bounded activity sample.",
  "",
  "| Tool | Calls | Successful | Total duration (ms) |",
  "| --- | ---: | ---: | ---: |",
  ...Array.from(
    groups,
    ([tool, s]) =>
      `| ${tool} | ${s.count} | ${s.success} | ${Math.round(s.ms)} |`,
  ),
  "",
];
await mkdir("reports", { recursive: true });
await writeFile(`reports/${date}.md`, lines.join("\n"));
