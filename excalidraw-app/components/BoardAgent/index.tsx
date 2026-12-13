import { useEffect, useRef, useState } from "react";
import {
  convertToExcalidrawElements,
  CaptureUpdateAction,
} from "@excalidraw/excalidraw";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import { OPENLABS_SANDBOX_MANAGER_TOGGLED_EVENT } from "../OpenLabsSandboxEvents";

import { boardSkeletons, preserveManual } from "./scene";
import "./style.scss";
import { useBoardFonts } from "./fonts";

import { serializePoll } from "./poll";
import { chatErrorMessage } from "./errors";
function FontSync({
  node,
  api,
}: {
  node: React.RefObject<HTMLElement | null>;
  api: ExcalidrawImperativeAPI;
}) {
  useBoardFonts(node, api);
  return null;
}
type Message = { role: "user" | "assistant"; content: string };
function CopyAnswer({ text }: { text: string }) {
  const [status, setStatus] = useState("");
  return (
    <div className="ba-copy">
      <button
        type="button"
        aria-label="复制回答"
        onClick={async (event) => {
          const view = event.currentTarget.ownerDocument.defaultView;
          try {
            if (!view?.navigator.clipboard?.writeText) {
              throw new Error();
            }
            await view.navigator.clipboard.writeText(text);
            setStatus("已复制");
          } catch {
            setStatus("复制失败，请选中文字复制");
          }
        }}
      >
        复制回答
      </button>
      <span role="status">{status}</span>
    </div>
  );
}
export function BoardAgent({
  api,
  ready,
}: {
  api: ExcalidrawImperativeAPI;
  ready: boolean;
}) {
  const [managerOpen, setManagerOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const view = root.current?.ownerDocument.defaultView;
    if (!view) {
      return;
    }
    const listener = (event: Event) =>
      setManagerOpen(
        Boolean((event as CustomEvent<{ open: boolean }>).detail?.open),
      );
    view.addEventListener(OPENLABS_SANDBOX_MANAGER_TOGGLED_EVENT, listener);
    return () =>
      view.removeEventListener(
        OPENLABS_SANDBOX_MANAGER_TOGGLED_EVENT,
        listener,
      );
  }, []);
  const signature = useRef("");
  const revision = useRef(-1);
  const [access, setAccess] = useState<"checking" | "locked" | "open">(
    "checking",
  );
  const [accessCode, setAccessCode] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [password, setPassword] = useState("");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tools, setTools] = useState<string[]>([]);
  const [strategy, setStrategy] = useState("cards");
  const [cards, setCards] = useState<Array<{ id: string; text?: string }>>([]);
  useEffect(() => {
    let active = true;
    void fetch("/api/access")
      .then((response) => {
        if (active) {
          setAccess(response.ok ? "open" : "locked");
          if (response.status !== 401 && !response.ok) {
            setError("暂时无法验证访问权限，请重试。");
          }
        }
      })
      .catch(() => {
        if (active) {
          setAccess("locked");
          setError("网络连接失败，请重试。");
        }
      });
    return () => {
      active = false;
    };
  }, []);
  async function unlock() {
    if (unlocking || !accessCode.trim()) {
      return;
    }
    setUnlocking(true);
    setError("");
    try {
      const response = await fetch("/api/access", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accessCode: accessCode.trim() }),
      });
      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? "访问码不正确，请重新输入。"
            : response.status === 429
            ? "尝试次数较多，请稍后再试。"
            : "暂时无法解锁，请稍后重试。",
        );
      }
      setAccessCode("");
      setAccess("open");
    } catch (e) {
      setError(e instanceof Error ? e.message : "解锁失败，请重试。");
    } finally {
      setUnlocking(false);
    }
  }
  useEffect(() => {
    if (!ready || access !== "open") {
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
          if (response.status === 401) {
            setAccess("locked");
            setError("访问已过期，请重新解锁白板。");
          }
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
  }, [api, ready, access]);
  async function send() {
    if (busy || access !== "open" || !password || !input.trim()) {
      return;
    }
    const history: Message[] = [
      ...messages,
      { role: "user", content: input.trim() },
    ];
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
        if (response.status === 401 && data.error !== "Invalid chat password") {
          setAccess("locked");
          throw new Error("访问已过期，请重新解锁白板。您的问题已保留。");
        }
        throw new Error(
          data.error === "Invalid chat password"
            ? "对话密码不正确，请重新输入。"
            : chatErrorMessage(data, response.status),
        );
      }
      setInput("");
      setMessages([...history, { role: "assistant", content: data.content }]);
      setTools(data.calledTools || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "对话失败");
    } finally {
      setBusy(false);
    }
  }
  async function readPhone() {
    if (access !== "open") {
      return;
    }
    setError("");
    try {
      const response = await fetch(
        `/api/phone-plan?boardId=main&strategy=${strategy}`,
      );
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          setAccess("locked");
        }
        throw new Error(
          response.status === 401
            ? "访问已过期，请重新解锁白板。"
            : "阅读布局暂时不可用，请重试。",
        );
      }
      setCards(data.items || data.cards || data.plan || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "阅读布局失败");
    }
  }
  return (
    <aside
      className={`board-agent${collapsed ? " board-agent--collapsed" : ""}${
        access === "open" && !collapsed ? " board-agent--open" : ""
      }`}
      ref={root}
      hidden={managerOpen}
      aria-label="白板 AI 助教"
    >
      {access === "open" && <FontSync node={root} api={api} />}
      <header className="ba-header">
        <span className="ba-mark" aria-hidden="true">
          ✦
        </span>
        <div>
          <h2>白板助教</h2>
        </div>
        <button
          type="button"
          className="ba-icon"
          aria-label={collapsed ? "展开助教" : "收起助教"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? "＋" : "−"}
        </button>
      </header>
      {!collapsed && (
        <div className="ba-body">
          {access === "checking" ? (
            <div className="ba-intro">
              <p>正在验证访问权限…</p>
            </div>
          ) : access === "locked" ? (
            <div className="ba-lock">
              <div className="ba-lock-icon" aria-hidden="true">
                ◇
              </div>
              <h3>解锁你的学习空间</h3>
              <p>输入白板访问码，开始与助教一起整理思路。</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void unlock();
                }}
              >
                <label>
                  白板访问码
                  <input
                    type="password"
                    autoComplete="off"
                    value={accessCode}
                    onChange={(e) => setAccessCode(e.target.value)}
                    placeholder="输入访问码"
                  />
                </label>
                <button
                  className="ba-primary"
                  disabled={unlocking || !accessCode.trim()}
                >
                  {unlocking ? "正在解锁…" : "解锁白板"}
                </button>
              </form>
              <small>
                使用与 VS Code 相同的白板访问码，仅用于验证访问权限。
              </small>
            </div>
          ) : (
            <>
              <div className="ba-content-scroll">
                <div className="ba-session">
                  <span>
                    <i /> 白板已解锁
                  </span>
                  <span>main</span>
                </div>
                <div className="ba-password">
                  <label>
                    对话密码
                    <input
                      type="password"
                      autoComplete="off"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="输入对话密码"
                    />
                  </label>
                  <small>
                    用于调用 AI 服务，与白板访问码不同；仅在本次页面中使用。
                  </small>
                </div>
                <div className="board-messages" aria-live="polite">
                  {messages.length === 0 ? (
                    <div className="ba-intro">
                      <span className="ba-spark" aria-hidden="true">
                        ✦
                      </span>
                      <h3>把想法，变成清晰的白板。</h3>
                      <p>提问、画流程，或让助教帮你整理知识。</p>
                      <div className="ba-suggestions">
                        {["整理当前白板", "画一个学习流程"].map((text) => (
                          <button
                            type="button"
                            key={text}
                            onClick={() => setInput(text)}
                          >
                            {text}
                            <span aria-hidden="true">↗</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    messages.map((m, i) => (
                      <div
                        className={`ba-message ba-message--${m.role}`}
                        key={i}
                      >
                        <span>{m.role === "user" ? "你" : "白板助教"}</span>
                        <p>{m.content}</p>
                        {m.role === "assistant" && (
                          <CopyAnswer text={m.content} />
                        )}
                      </div>
                    ))
                  )}
                  {busy && (
                    <div className="ba-thinking" role="status">
                      ✦ 助教正在思考…
                    </div>
                  )}
                </div>
                {tools.length > 0 && (
                  <div className="ba-tools" aria-label="已调用工具">
                    {tools.map((tool, i) => (
                      <span key={i}>✓ {tool}</span>
                    ))}
                  </div>
                )}
              </div>
              <form
                className="ba-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <textarea
                  aria-label="向助教提问"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={12000}
                  placeholder="描述你的问题或想画的内容…"
                  disabled={busy}
                />
                <div>
                  <span>与白板一起思考</span>
                  <button
                    className="ba-primary"
                    disabled={busy || !input.trim() || !password}
                  >
                    {busy ? "思考中…" : "发送"}
                    <span aria-hidden="true"> ↑</span>
                  </button>
                </div>
              </form>
              <details className="ba-phone">
                <summary>
                  手机阅读<span>适合小屏的知识卡片</span>
                </summary>
                <div className="ba-phone-controls">
                  <select
                    aria-label="阅读策略"
                    value={strategy}
                    onChange={(e) => setStrategy(e.target.value)}
                  >
                    {["baseline", "cards", "flow", "priority", "jev"].map(
                      (x) => (
                        <option key={x}>{x}</option>
                      ),
                    )}
                  </select>
                  <button type="button" onClick={() => void readPhone()}>
                    生成布局
                  </button>
                </div>
                {cards.map((c) => (
                  <article key={c.id}>{c.text}</article>
                ))}
              </details>
            </>
          )}
          {error && (
            <div className="ba-error" role="alert">
              {error}
            </div>
          )}
          <footer>让思路可见，让学习发生。</footer>
        </div>
      )}
    </aside>
  );
}
