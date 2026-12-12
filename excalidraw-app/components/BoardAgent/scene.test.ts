import { expect, it } from "vitest";

import { boardSkeletons, preserveManual } from "./scene";

it("separates relation labels and keeps connector paths outside their text", () => {
  const shapes = boardSkeletons([
    { id: "model", type: "box", x: 400, y: 40, width: 360, height: 120 },
    { id: "tools", type: "box", x: 400, y: 220, width: 360, height: 120 },
    { id: "memory", type: "box", x: 400, y: 400, width: 360, height: 120 },
    ...["下发工具调用", "返回执行结果", "读取上下文\n检索历史", "写入记忆"].map(
      (text, i) => ({
        id: `edge${i}`,
        type: "arrow",
        text,
        from: i < 2 ? "model" : "tools",
        to: i < 2 ? "tools" : "memory",
      }),
    ),
  ]);
  const labels = shapes.filter((s) => s.type === "text");
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      expect(Math.abs(labels[i].y! - labels[j].y!)).toBeGreaterThanOrEqual(
        labels[i].y! < labels[j].y!
          ? (labels[i].height ?? 20) + 12
          : (labels[j].height ?? 20) + 12,
      );
    }
  }
  const routes = shapes.filter((s) => s.type === "arrow");
  for (const label of labels) {
    for (const route of routes) {
      if (route.type === "arrow") {
        expect(label.x!).toBeGreaterThan(
          Math.max(...route.points!.map((p) => route.x! + p[0])),
        );
      }
    }
  }
});
it("preserves manual elements and owns only prefixed IDs", () => {
  expect(preserveManual([{ id: "manual" }, { id: "mcp_old" }])).toEqual([
    { id: "manual" },
  ]);
  expect(
    boardSkeletons([
      {
        id: "a",
        type: "heading",
        text: "中文",
        x: 10,
        y: 20,
        width: 200,
        height: 80,
      },
    ])[0],
  ).toMatchObject({ id: "mcp_a", type: "text", text: "中文" });
});
