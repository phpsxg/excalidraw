import { hasAccessSession } from "./_access.js";
import { readBoard } from "./_board-core.js";
export default {
  async fetch(request: Request) {
    const headers = { "cache-control": "no-store" };
    if (!hasAccessSession(request)) {
      return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    }
    if (request.method !== "GET") {
      return Response.json({ error: "Use GET" }, { status: 405, headers });
    }
    try {
      return Response.json(
        await readBoard(new URL(request.url).searchParams.get("boardId")),
        { headers },
      );
    } catch {
      return Response.json(
        { error: "Unable to read board; check boardId and server storage" },
        { status: 400, headers },
      );
    }
  },
};
