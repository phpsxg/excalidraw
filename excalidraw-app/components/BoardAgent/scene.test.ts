import { expect, it } from "vitest";

import { boardSkeletons, preserveManual } from "./scene";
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
