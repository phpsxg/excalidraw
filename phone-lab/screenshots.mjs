import { readFile, mkdir, writeFile } from "node:fs/promises";
import ts from "typescript";
import { chromium } from "playwright";
const source = await readFile(
  new URL("../api/_phone-layout.ts", import.meta.url),
  "utf8",
);
const js = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { phoneLayout } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`
);
const boards = JSON.parse(
  await readFile(new URL("./boards.json", import.meta.url), "utf8"),
);
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
        c
      ]),
  );
const output = new URL("./screenshots/", import.meta.url);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const page = await browser.newPage({
  viewport: { width: 375, height: 812 },
  deviceScaleFactor: 1,
});
const results = [];
for (const strategy of ["baseline", "cards", "flow", "priority"]) {
  for (const board of boards) {
    const items = phoneLayout(board.items, strategy, 375);
    await page.setContent(
      `<html lang="zh"><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#eef0f7;color:#202336;font-family:Arial,sans-serif}.card{position:absolute;padding:16px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6;background:white;border:1px solid #b8bdd1;border-radius:12px}pre{margin:0;font:inherit}</style><body style="height:${
        items.at(-1).y + items.at(-1).height + 16
      }px">${items
        .map(
          (i) =>
            `<article class="card" style="left:${i.x}px;top:${i.y}px;width:${
              i.width
            }px;min-height:${i.height}px;font-size:${
              i.fontSize
            }px"><pre>${escape(i.text)}</pre></article>`,
        )
        .join("")}</body></html>`,
    );
    await page.screenshot({
      path: new URL(`${strategy}-${board.id}.png`, output).pathname.replace(
        /^\/(\w:)/,
        "$1",
      ),
      fullPage: true,
    });
    const overflow = await page
      .locator(".card")
      .evaluateAll((nodes) => nodes.some((n) => n.scrollWidth > n.clientWidth));
    results.push({ strategy, board: board.id, horizontalOverflow: overflow });
  }
}
await browser.close();
await writeFile(
  new URL("./screenshot-results.json", import.meta.url),
  JSON.stringify(
    {
      at: new Date().toISOString(),
      width: 375,
      results,
      jev: "Not run: requires live TYPESAFE_API_KEY; no synthetic Jev judgments substituted.",
    },
    null,
    2,
  ) + "\n",
);
if (results.some((r) => r.horizontalOverflow)) process.exitCode = 1;
