import { createHash } from "node:crypto";

import { hasAccessSession } from "./_access.js";
import { redis } from "./_board-core.js";
import {
  executeFontTool,
  validateFontBytes,
  validateFontName,
} from "./_font-tools.js";

async function handler(request: Request) {
  const url = new URL(request.url);
  try {
    if (request.method === "PUT") {
      const token = url.searchParams.get("token") ?? "";
      if (!/^[a-f0-9]{64}$/.test(token)) {
        return new Response(null, { status: 401 });
      }
      if (Number(request.headers.get("content-length")) > 1024 * 1024) {
        return new Response(null, { status: 413 });
      }
      const reader = request.body?.getReader();
      if (!reader) {
        return new Response(null, { status: 400 });
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        size += value.byteLength;
        if (size > 1024 * 1024) {
          await reader.cancel();
          return new Response(null, { status: 413 });
        }
        chunks.push(value);
      }
      const bytes = Buffer.concat(chunks);
      try {
        validateFontBytes(bytes);
      } catch {
        return new Response(null, { status: 400 });
      }
      const key = `board:font-upload:${createHash("sha256")
        .update(token)
        .digest("hex")}`;
      const raw = await redis(["GETDEL", key]);
      if (!raw) {
        return new Response(null, { status: 401 });
      }
      const info = typeof raw === "string" ? JSON.parse(raw) : raw;
      const digest = createHash("sha256").update(bytes).digest("hex");
      const published = await redis([
        "EVAL",
        `
        local version = ARGV[1] .. '@' .. ARGV[2]
        if redis.call('HEXISTS', KEYS[2], version) == 1 then return 0 end
        local code = redis.call('HGET', KEYS[3], ARGV[1])
        if not code then code = 999 + redis.call('INCR', KEYS[4]); redis.call('HSET', KEYS[3], ARGV[1], code) end
        local info = cjson.encode({name=ARGV[1],version=ARGV[2],glyphs=ARGV[3],digest=ARGV[4],code=tonumber(code)})
        redis.call('HSET', KEYS[1], ARGV[1], info)
        redis.call('HSET', KEYS[2], version, ARGV[5])
        return code`,
        4,
        "board:fonts",
        "board:font-versions",
        "board:font-codes",
        "board:font-counter",
        info.name,
        info.version,
        info.glyphs,
        digest,
        bytes.toString("base64"),
      ]);
      return Response.json({ published: Boolean(published), code: published });
    }
    if (request.method !== "GET") {
      return new Response(null, { status: 405 });
    }
    if (!hasAccessSession(request)) {
      return new Response(null, { status: 401 });
    }
    const name = url.searchParams.get("name");
    const version = url.searchParams.get("version");
    if (name && version) {
      validateFontName(name);
      validateFontName(version);
      const bytes = await redis([
        "HGET",
        "board:font-versions",
        `${name}@${version}`,
      ]);
      if (!bytes) {
        return new Response(null, { status: 404 });
      }
      return new Response(Buffer.from(bytes, "base64"), {
        headers: {
          "Content-Type": "font/woff2",
          "Cache-Control": "private, max-age=31536000, immutable",
        },
      });
    }
    return Response.json(await executeFontTool("font_list", {}), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "Font service unavailable" },
      { status: 503 },
    );
  }
}
export default { fetch: handler };
