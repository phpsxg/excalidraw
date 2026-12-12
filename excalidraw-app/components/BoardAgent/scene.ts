import { pointFrom } from "@excalidraw/math";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import type { ExcalidrawElementSkeleton } from "@excalidraw/element/transform";
export type BoardItem = {
  id: string;
  type: string;
  text?: string;
  from?: string;
  to?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};
export const preserveManual = <T extends { id: string }>(
  elements: readonly T[],
) => elements.filter((e) => !e.id.startsWith("mcp_"));
export function boardSkeletons(
  input: BoardItem[],
): ExcalidrawElementSkeleton[] {
  const items = input.map((item, i) => ({
    ...item,
    x: item.x ?? 80,
    y: item.y ?? 80 + i * 180,
    width: item.width ?? 420,
    height: item.height ?? 120,
  }));
  // Semantic arrows do not occupy a node slot or enlarge the node gutter.
  const gutter =
    Math.max(
      0,
      ...items.filter((i) => i.type !== "arrow").map((i) => i.x + i.width),
    ) + 60;
  const labelX = gutter + items.length * 12 + 28;
  const labelRows: { y: number; height: number }[] = [];
  return items.flatMap((item, index): ExcalidrawElementSkeleton[] => {
    const base = {
      id: `mcp_${item.id}`,
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
      roughness: 0,
    };
    if (item.type === "arrow") {
      const from = items.find((x) => x.id === item.from);
      const to = items.find((x) => x.id === item.to);
      const x = from ? from.x + from.width : item.x;
      const y = from ? from.y + from.height / 2 : item.y;
      const endX = to ? to.x + to.width : item.x + item.width;
      const endY = to ? to.y + to.height / 2 : item.y + item.height;
      const route = gutter + index * 12;
      const result: ExcalidrawElementSkeleton[] = [
        {
          ...base,
          type: "arrow",
          x,
          y,
          points: [
            pointFrom(0, 0),
            pointFrom(route - x, 0),
            pointFrom(route - x, endY - y),
            pointFrom(endX - x, endY - y),
          ],
        },
      ];
      if (item.text) {
        const text = item.text
          .split("\n")
          .flatMap((line) => {
            const chars = Array.from(line);
            return Array.from(
              { length: Math.max(1, Math.ceil(chars.length / 18)) },
              (_, i) => chars.slice(i * 18, (i + 1) * 18).join(""),
            );
          })
          .join("\n");
        const height = text.split("\n").length * 24;
        const midpoint = (y + endY) / 2;
        let labelY = midpoint - height / 2;
        // Reserve full multiline bounds, including a gap, before placing the next label.
        for (const row of [...labelRows].sort((a, b) => a.y - b.y)) {
          if (
            labelY < row.y + row.height + 12 &&
            labelY + height + 12 > row.y
          ) {
            labelY = row.y + row.height + 12;
          }
        }
        labelRows.push({ y: labelY, height });
        result.push({
          id: `mcp_${item.id}_leader`,
          type: "line",
          x: route,
          y: midpoint,
          points: [
            pointFrom(0, 0),
            pointFrom(labelX - route - 8, labelY + height / 2 - midpoint),
          ],
          strokeColor: "#868e96",
          strokeStyle: "dotted",
          roughness: 0,
        });
        result.push({
          id: `mcp_${item.id}_label`,
          type: "text",
          x: labelX,
          y: labelY,
          width: 288,
          height,
          text,
          lineHeight: 1.5 as ExcalidrawTextElement["lineHeight"],
          fontSize: 16,
          fontFamily: 2,
        });
      }
      return result;
    }
    if (item.type === "box" || item.type === "note") {
      return [
        {
          ...base,
          type: "rectangle",
          backgroundColor: item.type === "note" ? "#fff3bf" : "transparent",
          fillStyle: "solid",
          label: { text: item.text || "", fontFamily: 2, fontSize: 20 },
        },
      ];
    }
    return [
      {
        ...base,
        type: "text",
        text: item.text || "",
        fontFamily: 2,
        fontSize: item.type === "heading" ? 28 : 20,
      },
    ];
  });
}
