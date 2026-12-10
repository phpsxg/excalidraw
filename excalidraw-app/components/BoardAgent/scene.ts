import { pointFrom } from "@excalidraw/math";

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
  const gutter = Math.max(0, ...items.map((i) => i.x + i.width)) + 60;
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
        result.push({
          id: `mcp_${item.id}_label`,
          type: "text",
          x: route + 8,
          y: (y + endY) / 2,
          text: item.text,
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
