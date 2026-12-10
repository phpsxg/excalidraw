import { useEffect, useRef, useState } from "react";
import {
  convertToExcalidrawElements,
  CaptureUpdateAction,
} from "@excalidraw/excalidraw";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import { boardSkeletons, preserveManual } from "./scene";
import "./style.scss";
import { useBoardFonts } from "./fonts";
import { serializePoll } from "./poll";
type Message = { role: "user" | "assistant"; content: string };
export function BoardAgent({
  api,
  ready,
}: {
  api: ExcalidrawImperativeAPI;
  ready: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const signature = useRef("");
  const revision = useRef(-1);
  useBoardFonts(root, api);
  const [password, setPassword] = useState("");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [strategy, setStrategy] = useState("cards");
  const [cards, setCards] = useState<Array<{ id: string; text?: string }>>([]);
  useEffect(() => {
    if (!ready) {
      return;
    }
    let stopped = false;
    const controller = new AbortController();
    const poll = serializePoll(async () => {
      try {
        const response = await fetch("/api/board?boardId=main", {
          signal: controller.signal,
        });
        if (!response.ok) {
          return;
        }
        const board = await response.json();
        if (stopped) {
          return;
        }
        const nextRevision = board.revision ?? board.board?.revision;
        if (
          typeof nextRevision === "number" &&
          nextRevision < revision.current
        ) {
          return;
        }
        const items = board.items || board.board?.items || [];
        const next = JSON.stringify(items);
        if (next === signature.current) {
          if (typeof nextRevision === "number") {
            revision.current = nextRevision;
          }
          return;
        }
        const generated = convertToExcalidrawElements(boardSkeletons(items), {
          regenerateIds: false,
        });
        const owned = generated.map((e) => ({
          ...e,
          id: e.id.startsWith("mcp_") ? e.id : `mcp_${e.id}`,
          containerId:
            "containerId" in e &&
            e.containerId &&
            !e.containerId.startsWith("mcp_")
              ? `mcp_${e.containerId}`
              : "containerId" in e
              ? e.containerId
              : undefined,
          boundElements: e.boundElements?.map((b) => ({
            ...b,
            id: b.id.startsWith("mcp_") ? b.id : `mcp_${b.id}`,
          })),
        }));
        api.updateScene({
          elements: [
            ...preserveManual(api.getSceneElementsIncludingDeleted()),
            ...(owned as ExcalidrawElement[]),
          ],
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        signature.current = next;
        if (typeof nextRevision === "number") {
          revision.current = nextRevision;
        }
        const fonts = root.current?.ownerDocument.fonts;
        void fonts?.ready.then(() => {
          if (!stopped) {
            api.refresh();
          }
        });
      } catch {
        /* Retry on next poll. */
      }
    });
    void poll();
    const view = root.current?.ownerDocument.defaultView;
    const timer = view?.setInterval(poll, 1800);
    return () => {
      stopped = true;
      controller.abort();
      view?.clearInterval(timer);
    };
  }, [api, ready]);
  async function send() {
    if (busy || !input.trim()) {
      return;
    }
    const history: Message[] = [
      ...messages,
      { role: "user", content: input.trim() },
    ];
    setMessages(history);
    setInput("");
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          boardId: "main",
          password,
          messages: history.slice(-40),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : "对话失败",
        );
      }
      setMessages([...history, { role: "assistant", content: data.content }]);
      setTools(data.calledTools || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "对话失败");
    } finally {
      setBusy(false);
    }
  }
  async function readPhone() {
    setError("");
    try {
      const response = await fetch(
        `/api/phone-plan?boardId=main&strategy=${strategy}`,
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : "阅读布局失败",
        );
      }
      setCards(data.items || data.cards || data.plan || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "阅读布局失败");
    }
  }
  return (
    <aside className="board-agent" ref={root} aria-label="白板 AI 助教">
      <details open>
        <summary>白板 AI 助教 · Lesson 2</summary>
        <label>
          对话密码
          <input
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <div className="board-messages" aria-live="polite">
          {messages.map((m, i) => (
            <p key={i}>
              <strong>{m.role === "user" ? "你" : "助教"}</strong>
              <br />
              {m.content}
            </p>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label>
            向助教提问
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={12000}
            />
          </label>
          <button disabled={busy || !input.trim() || !password}>
            {busy ? "思考中…" : "发送"}
          </button>
        </form>
        {tools.length > 0 && <small>已调用：{tools.join(" → ")}</small>}
        {error && <p role="alert">{error}</p>}
        <details>
          <summary>手机阅读</summary>
          <select
            aria-label="阅读策略"
            value={strategy}
            onChange={(e) => setStrategy(e.target.value)}
          >
            {["baseline", "cards", "flow", "priority", "jev"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <button onClick={() => void readPhone()}>生成阅读布局</button>
          {cards.map((c) => (
            <article key={c.id}>{c.text}</article>
          ))}
        </details>
      </details>
    </aside>
  );
}
