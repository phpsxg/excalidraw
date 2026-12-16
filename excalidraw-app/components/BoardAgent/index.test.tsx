import { render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { OPENLABS_ACCESS_UNLOCKED_EVENT } from "../OpenLabsSandboxEvents";

import { BoardAgent } from "./index";
vi.mock("@excalidraw/excalidraw", () => ({
  convertToExcalidrawElements: vi.fn(() => []),
  CaptureUpdateAction: { NEVER: "NEVER" },
}));
vi.mock("./fonts", () => ({ useBoardFonts: vi.fn() }));
const api = {} as any;
afterEach(() => {
  vi.restoreAllMocks();
});
const setup = (chatError?: string) =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url) === "/api/access") {
      return Response.json(
        init ? { authorized: true } : { error: "Access required" },
        { status: init ? 200 : 401 },
      );
    }
    if (String(url) === "/api/chat") {
      return Response.json(
        chatError ? { error: chatError } : { content: "你好", calledTools: [] },
        { status: chatError ? 401 : 200 },
      );
    }
    return Response.json({ items: [] });
  });
async function unlock() {
  await screen.findByLabelText("白板访问码");
  fireEvent.change(screen.getByLabelText("白板访问码"), {
    target: { value: "secret-code" },
  });
  fireEvent.click(screen.getByRole("button", { name: "解锁白板" }));
  await screen.findByLabelText("向助教提问");
}
async function send() {
  fireEvent.change(screen.getByLabelText("向助教提问"), {
    target: { value: "hello" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
}
it("copies the complete assistant answer", async () => {
  setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  render(<BoardAgent api={api} ready={false} />);
  await unlock();
  await send();
  fireEvent.click(await screen.findByRole("button", { name: "复制回答" }));
  await screen.findByText("已复制");
  expect(writeText).toHaveBeenCalledWith("你好");
});
it("locks until unlock, posts only accessCode and then chats", async () => {
  const fetch = setup();
  render(<BoardAgent api={api} ready={false} />);
  await screen.findByLabelText("白板访问码");
  expect(fetch.mock.calls.every(([u]) => u === "/api/access")).toBe(true);
  await unlock();
  await send();
  await screen.findByText("你好");
  expect(
    fetch.mock.calls.find(
      ([u, i]) => u === "/api/access" && i?.method === "POST",
    )?.[1]?.body,
  ).toBe(JSON.stringify({ accessCode: "secret-code" }));
  expect(
    JSON.parse(
      String(fetch.mock.calls.find(([u]) => u === "/api/chat")?.[1]?.body),
    ),
  ).toEqual({
    boardId: "main",
    messages: [{ role: "user", content: "hello" }],
  });
  expect(fetch.mock.calls.some(([u]) => String(u).includes("sandbox"))).toBe(
    false,
  );
});
it("locks an expired session and preserves unsent text", async () => {
  setup("Access required");
  render(<BoardAgent api={api} ready={false} />);
  await unlock();
  await send();
  await screen.findByLabelText("白板访问码");
  await unlock();
  expect(
    (screen.getByLabelText("向助教提问") as HTMLTextAreaElement).value,
  ).toBe("hello");
});

it("opens the tutor when VS Code unlocks the shared session", async () => {
  const fetch = setup();
  render(<BoardAgent api={api} ready={false} />);
  await screen.findByLabelText("白板访问码");
  fireEvent(window, new Event(OPENLABS_ACCESS_UNLOCKED_EVENT));
  await screen.findByLabelText("向助教提问");
  expect(fetch.mock.calls).toHaveLength(1);
});
