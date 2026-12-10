import { createHash } from "node:crypto";

import { hasAccessSession } from "./_access.js";
import { callTool, redis } from "./_board-core.js";
import { phoneLayout, type PhoneItem, type Strategy } from "./_phone-layout.js";

async function handler(request: Request) {
  if (!hasAccessSession(request)) {
    return Response.json({ error: "Access required" }, { status: 401 });
  }
  if (request.method !== "GET") {
    return new Response(null, { status: 405 });
  }
  try {
    const url = new URL(request.url);
    const boardId = url.searchParams.get("boardId");
    const strategy = (url.searchParams.get("strategy") ?? "cards") as Strategy;
    const board = (await callTool("board_read", { boardId })) as {
      items: PhoneItem[];
      version: number;
    };
    let plan: Record<string, number> | undefined;
    if (strategy === "jev") {
      if (!process.env.TYPESAFE_API_KEY) {
        return Response.json(
          { error: "Jev is not configured" },
          { status: 503 },
        );
      }
      const key = `phone:jev:${createHash("sha256")
        .update(JSON.stringify(board))
        .digest("hex")}`;
      const cached = await redis(["GET", key]);
      if (cached) {
        plan = typeof cached === "string" ? JSON.parse(cached) : cached;
      } else {
        const questions = Object.fromEntries(
          board.items.map((item) => [
            item.id,
            {
              type: "score",
              instructions: `How important is blocks.${item.id} for phone readers?`,
              criteria: ["Optional aside", "Supporting detail", "Essential"],
            },
          ]),
        );
        const response = await fetch("https://api.typesafe.ai/v1/systemone", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.TYPESAFE_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "jev-latest",
            state: {
              blocks: Object.fromEntries(
                board.items.map((item) => [item.id, item]),
              ),
            },
            questions,
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
          throw new Error("Jev request failed");
        }
        const data = await response.json();
        plan = Object.fromEntries(
          board.items.map((item) => {
            const score = data.answers?.[item.id]?.score;
            if (typeof score !== "number" || score < 0 || score > 2) {
              throw new Error("Invalid Jev answer");
            }
            return [item.id, score / 2];
          }),
        );
        await redis(["SET", key, JSON.stringify(plan), "EX", 86400]);
      }
    }
    return Response.json(
      { strategy, items: phoneLayout(board.items, strategy, 375, plan) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Phone layout unavailable" },
      { status: 503 },
    );
  }
}
export default { fetch: handler };
