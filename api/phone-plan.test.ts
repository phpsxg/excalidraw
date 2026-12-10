import { describe, it, expect } from "vitest";

import { phoneLayout } from "./_phone-layout";

describe("phone reading layout", () => {
  it("wraps long CJK text inside 375px and converts edges to references", () => {
    const result = phoneLayout(
      [
        { id: "a", type: "heading", text: "标题".repeat(100) },
        { id: "b", type: "code", text: "x".repeat(500) },
        { id: "c", type: "arrow", from: "b", to: "a", text: "retry" },
      ],
      "cards",
      375,
    );
    expect(result.every((x) => x.x >= 0 && x.x + x.width <= 375)).toBe(true);
    expect(result[1].y).toBeGreaterThan(result[0].y + result[0].height);
    expect(result[2].text).toContain("b → a");
    expect(result[0].text!.split("\n").length).toBeGreaterThan(10);
  });
  it("uses explicit Jev plan and refuses a missing one", () => {
    expect(() => phoneLayout([], "jev", 375)).toThrow(/plan/);
    const items = [
      { id: "a", type: "text", text: "aside" },
      { id: "b", type: "heading", text: "title" },
    ];
    expect(phoneLayout(items, "jev", 375, { a: 0, b: 1 })[0].id).toBe("b");
  });
});
