import { randomBytes, createHash } from "node:crypto";

import { redis } from "./_board-core.js";

export function validateFontName(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value)
  ) {
    throw new Error("Invalid font name or version");
  }
}
export function validateFontBytes(bytes: Buffer) {
  if (
    bytes.length < 64 ||
    bytes.length > 1024 * 1024 ||
    !["wOF2", "wOFF", "OTTO", "\x00\x01\x00\x00"].includes(
      bytes.subarray(0, 4).toString("latin1"),
    )
  ) {
    throw new Error("Invalid font binary");
  }
}
export const fontTools = [
  {
    name: "font_list",
    description: "List published live fonts",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "font_publish",
    description:
      "Request a single-use ten-minute binary upload URL. Upload with PUT; never pass font bytes as tool input.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        version: { type: "string" },
        glyphs: { type: "string" },
        note: { type: "string" },
      },
      required: ["name", "version", "glyphs"],
      additionalProperties: false,
    },
  },
];
export type PublishedFont = {
  name: string;
  version: string;
  code: number;
  glyphs: string;
  digest: string;
};
export async function executeFontTool(
  name: string,
  args: Record<string, unknown>,
) {
  if (name === "font_list") {
    const raw = await redis(["HVALS", "board:fonts"]);
    return {
      fonts: (raw ?? []).map((entry: string | PublishedFont) =>
        typeof entry === "string" ? JSON.parse(entry) : entry,
      ),
    };
  }
  if (name !== "font_publish") {
    throw new Error("Unknown font tool");
  }
  validateFontName(args.name);
  validateFontName(args.version);
  if (typeof args.glyphs !== "string" || args.glyphs.length > 1000) {
    throw new Error("Invalid glyph list");
  }
  const existing = await redis([
    "HEXISTS",
    "board:font-versions",
    `${args.name}@${args.version}`,
  ]);
  if (existing) {
    return { alreadyPublished: true, name: args.name, version: args.version };
  }
  const base = new URL(process.env.BOARD_MCP_URL ?? "");
  if (base.protocol !== "https:") {
    throw new Error("Configure HTTPS BOARD_MCP_URL");
  }
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await redis([
    "SET",
    `board:font-upload:${tokenHash}`,
    JSON.stringify({
      name: args.name,
      version: args.version,
      glyphs: args.glyphs,
    }),
    "EX",
    600,
  ]);
  return {
    uploadUrl: `${base.origin}/api/fonts?token=${token}`,
    expiresIn: 600,
  };
}
