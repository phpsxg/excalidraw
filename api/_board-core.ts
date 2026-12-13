export type BoardItem = {
  id: string;
  type: "heading" | "text" | "list" | "note" | "box" | "code" | "arrow";
  text?: string;
  from?: string;
  to?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};
export type Board = {
  boardId: string;
  revision: number;
  items: BoardItem[];
  updatedAt: string;
};
export async function redis(command: any[]): Promise<any> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token || !url.startsWith("https://")) {
    throw new Error("Durable storage is not configured");
  }
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    throw new Error("Durable storage unavailable");
  }
  const data = await response.json();
  if (data.error) {
    throw new Error("Durable storage command failed");
  }
  return data.result;
}
const identifier = (value: unknown, label: string): string => {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return value;
};
const shanghaiDay = (date: Date) =>
  new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
export async function recordCall(
  name: string,
  args: Record<string, unknown>,
  success: boolean,
  durationMs: number,
  client = "internal",
  phase = "complete",
) {
  const now = new Date();
  const entry = JSON.stringify({
    tool: /^[a-z_]{1,60}$/.test(name) ? name : "unknown",
    boardId:
      typeof args.boardId === "string" && /^[\w-]{1,100}$/.test(args.boardId)
        ? args.boardId
        : undefined,
    success,
    client: ["internal", "mcp", "browser"].includes(client)
      ? client
      : "internal",
    phase,
    durationMs: Math.min(durationMs, 3600000),
    at: now.toISOString(),
  });
  await redis([
    "EVAL",
    "redis.call('LPUSH',KEYS[1],ARGV[1]); redis.call('LTRIM',KEYS[1],0,9999); redis.call('LPUSH',KEYS[2],ARGV[1]); redis.call('EXPIRE',KEYS[2],691200); return 1",
    2,
    "lesson2:runs",
    `lesson2:runs:day:${shanghaiDay(now)}`,
    entry,
  ]);
}
export function layoutItems(items: BoardItem[], layout: string): BoardItem[] {
  if (!["document", "grid", "flow"].includes(layout)) {
    throw new Error("Invalid layout");
  }
  let y = 40;
  let rowHeight = 0;
  return items.map((item, index) => {
    const width = layout === "document" ? 720 : 360;
    const font = item.type === "heading" ? 28 : 20;
    const columns = Math.floor((width - 40) / font);
    const wrapped = (item.text ?? "")
      .split("\n")
      .map((line) => {
        const chars = Array.from(line);
        const lines = [];
        for (let i = 0; i < chars.length; i += columns) {
          lines.push(chars.slice(i, i + columns).join(""));
        }
        return lines.join("\n");
      })
      .join("\n");
    const text = item.type === "code" ? item.text ?? "" : wrapped;
    const height = Math.max(
      90,
      text.split("\n").length * Math.ceil(font * 1.5) + 40,
    );
    if (layout === "grid" && index % 2 === 0 && index > 0) {
      y += rowHeight + 40;
      rowHeight = 0;
    }
    const result = {
      ...item,
      text,
      x: layout === "grid" ? 40 + (index % 2) * 400 : 40,
      y,
      width,
      height,
    };
    rowHeight = Math.max(rowHeight, height);
    if (layout !== "grid") {
      y += height + 40;
    }
    return result;
  });
}
const itemSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "type"],
  properties: {
    id: { type: "string" },
    type: { enum: ["heading", "text", "list", "note", "box", "code", "arrow"] },
    text: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    x: { type: "number" },
    y: { type: "number" },
    width: { type: "number" },
    height: { type: "number" },
  },
};
const schema = (
  properties: Record<string, unknown> = {},
  required: string[] = ["boardId"],
) => ({
  type: "object",
  additionalProperties: false,
  properties: {
    boardId: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,100}$" },
    ...properties,
  },
  required,
});
export const tools = [
  {
    name: "board_read",
    description: "Read a semantic board",
    inputSchema: schema(),
  },
  {
    name: "board_write",
    description: "Upsert items or replace a board",
    inputSchema: schema(
      {
        items: { type: "array", items: itemSchema, maxItems: 200 },
        mode: { enum: ["append", "replace"] },
      },
      ["boardId", "items"],
    ),
  },
  {
    name: "board_layout",
    description: "Wrap and arrange board items",
    inputSchema: schema({ layout: { enum: ["document", "grid", "flow"] } }, [
      "boardId",
      "layout",
    ]),
  },
  {
    name: "board_delete",
    description: "Delete board items",
    inputSchema: schema(
      { ids: { type: "array", items: { type: "string" }, maxItems: 200 } },
      ["boardId", "ids"],
    ),
  },
  { name: "board_clear", description: "Clear a board", inputSchema: schema() },
  {
    name: "runs_recent",
    description: "Read recent tool call metadata",
    inputSchema: schema(
      {
        limit: { type: "integer", minimum: 1, maximum: 10000 },
        day: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      },
      [],
    ),
  },
];
function validateItems(value: unknown): BoardItem[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new Error("Invalid items");
  }
  const ids = new Set();
  return value.map((item) => {
    identifier(item?.id, "item id");
    if (ids.has(item.id)) {
      throw new Error("Duplicate item id");
    }
    ids.add(item.id);
    if (!itemSchema.properties.type.enum.includes(item.type)) {
      throw new Error("Invalid item type");
    }
    if (
      item.text !== undefined &&
      (typeof item.text !== "string" || item.text.length > 10000)
    ) {
      throw new Error("Invalid text");
    }
    for (const field of ["from", "to"] as const) {
      if (item[field] !== undefined) {
        identifier(item[field], field);
      }
    }
    for (const field of ["x", "y", "width", "height"] as const) {
      if (
        item[field] !== undefined &&
        (!Number.isFinite(item[field]) ||
          Math.abs(item[field]) > 100000 ||
          ((field === "width" || field === "height") && item[field] < 40))
      ) {
        throw new Error("Invalid geometry");
      }
    }
    if (
      Object.keys(item).some(
        (key) => !Object.keys(itemSchema.properties).includes(key),
      )
    ) {
      throw new Error("Unknown item property");
    }
    return { ...item };
  });
}
async function boardTool(name: string, args: Record<string, unknown>) {
  if (name === "runs_recent") {
    const limit = args.limit ?? 20;
    if (
      !Number.isInteger(limit) ||
      Number(limit) < 1 ||
      Number(limit) > 10000
    ) {
      throw new Error("Invalid limit");
    }
    if (
      args.day !== undefined &&
      (typeof args.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(args.day))
    ) {
      throw new Error("Invalid day");
    }
    return (
      await redis([
        "LRANGE",
        args.day ? `lesson2:runs:day:${args.day}` : "lesson2:runs",
        0,
        Number(limit) - 1,
      ])
    )
      .map((v: string) => JSON.parse(v))
      .filter(
        (v: { at: string }) =>
          !args.day || shanghaiDay(new Date(v.at)) === args.day,
      )
      .slice(0, Number(limit));
  }
  const boardId = identifier(args.boardId, "boardId");
  const key = `lesson2:board:${boardId}`;
  for (let attempt = 0; attempt < 8; attempt++) {
    const raw = await redis(["GET", key]);
    const board: Board = raw
      ? JSON.parse(raw)
      : {
          boardId,
          revision: 0,
          items: [],
          updatedAt: new Date().toISOString(),
        };
    if (name === "board_read") {
      return board;
    }
    if (name === "board_write") {
      const incoming = validateItems(args.items);
      if (
        args.mode !== undefined &&
        !["replace", "append"].includes(String(args.mode))
      ) {
        throw new Error("Invalid mode");
      }
      const map = new Map(
        (args.mode === "replace" ? [] : board.items).map((item) => [
          item.id,
          item,
        ]),
      );
      incoming.forEach((item) => map.set(item.id, item));
      board.items = validateItems([...map.values()]);
    } else if (name === "board_clear") {
      board.items = [];
    } else if (name === "board_delete") {
      if (!Array.isArray(args.ids) || args.ids.length > 200) {
        throw new Error("Invalid ids");
      }
      args.ids.forEach((id) => identifier(id, "item id"));
      board.items = board.items.filter(
        (item) => !(args.ids as string[]).includes(item.id),
      );
    } else if (name === "board_layout") {
      board.items = layoutItems(board.items, String(args.layout));
    } else {
      throw new Error("Unknown tool");
    }
    const idSet = new Set(board.items.map((item) => item.id));
    board.items = board.items.filter(
      (item) =>
        item.type !== "arrow" || (idSet.has(item.from!) && idSet.has(item.to!)),
    );
    board.revision += 1;
    board.updatedAt = new Date().toISOString();
    const saved = await redis([
      "EVAL",
      "local old=redis.call('GET',KEYS[1]); if (old or '') ~= ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1",
      1,
      key,
      raw ?? "",
      JSON.stringify(board),
    ]);
    if (saved === 1) {
      return board;
    }
  }
  throw new Error("Board changed concurrently; retry");
}
export const readBoard = (boardId: unknown): Promise<Board> =>
  boardTool("board_read", { boardId });
export async function callTool(
  name: string,
  args: Record<string, unknown> = {},
  context: { client?: "internal" | "mcp" | "browser" } = {},
): Promise<any> {
  const start = Date.now();
  let success = false;
  try {
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw new Error("Invalid arguments");
    }
    if (name.startsWith("board_")) {
      identifier(args.boardId, "boardId");
    }
    await recordCall(name, args, false, 0, context.client, "started");
    let result;
    if (
      name.startsWith("code_") ||
      name === "editor_setup" ||
      name === "machine_status"
    ) {
      result = await (
        await import("./_code-tools.js")
      ).executeCodeTool(name, args);
    } else if (name.startsWith("font_")) {
      result = await (
        await import("./_font-tools.js")
      ).executeFontTool(name, args);
    } else {
      result = await boardTool(name, args);
    }
    success = true;
    return result;
  } finally {
    await recordCall(
      name,
      args ?? {},
      success,
      Date.now() - start,
      context.client,
    ).catch(() => {
      /* Storage failures never expose arguments. */
    });
  }
}
