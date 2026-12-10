export type PhoneItem = {
  id: string;
  type: string;
  text?: string;
  from?: string;
  to?: string;
};
export const STRATEGIES = [
  "baseline",
  "cards",
  "flow",
  "priority",
  "jev",
] as const;
export type Strategy = typeof STRATEGIES[number];

export function phoneLayout(
  items: PhoneItem[],
  strategy: Strategy,
  width = 375,
  plan?: Record<string, number>,
) {
  if (
    !STRATEGIES.includes(strategy) ||
    !Number.isFinite(width) ||
    width < 240 ||
    width > 1200
  ) {
    throw new Error("Invalid phone layout");
  }
  if (strategy === "jev" && !plan) {
    throw new Error("Jev plan required");
  }
  const sorted = [...items];
  if (strategy === "priority" || strategy === "jev") {
    sorted.sort((a, b) =>
      strategy === "jev"
        ? (plan![b.id] ?? 0) - (plan![a.id] ?? 0)
        : Number(b.type === "heading") - Number(a.type === "heading"),
    );
  }
  if (strategy === "flow") {
    const rank = new Map<string, number>();
    items
      .filter((x) => x.type === "arrow")
      .forEach((x) => {
        if (x.from && !rank.has(x.from)) {
          rank.set(x.from, rank.size);
        }
        if (x.to && !rank.has(x.to)) {
          rank.set(x.to, rank.size);
        }
      });
    sorted.sort((a, b) => (rank.get(a.id) ?? 1000) - (rank.get(b.id) ?? 1000));
  }
  let y = 16;
  return sorted.map((item) => {
    const fontSize = item.type === "heading" ? 24 : 16;
    const content =
      item.type === "arrow"
        ? `${item.from} → ${item.to}${item.text ? `: ${item.text}` : ""}`
        : item.text ?? "";
    const maxUnits = (width - 64) / fontSize;
    const lines: string[] = [];
    for (const line of content.split("\n")) {
      let current = "";
      let units = 0;
      for (const ch of line) {
        const size = ch.codePointAt(0)! > 255 ? 1 : 0.65;
        if (units + size > maxUnits && current) {
          lines.push(current);
          current = "";
          units = 0;
        }
        current += ch;
        units += size;
      }
      lines.push(current);
    }
    const height = Math.max(56, lines.length * fontSize * 1.6 + 32);
    const result = {
      ...item,
      text: lines.join("\n"),
      x: 16,
      y,
      width: width - 32,
      height,
      fontSize,
    };
    y += height + (strategy === "baseline" ? 12 : 24);
    return result;
  });
}
