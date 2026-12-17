import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
  OPENLABS_SANDBOX_STOPPED_EVENT,
  OPENLABS_SANDBOX_MANAGER_TOGGLED_EVENT,
} from "./OpenLabsSandboxEvents";

import "./OpenLabsSandboxManager.scss";

type SandboxStatus = {
  state: string | null;
  activeCount: 0 | 1;
};

const readMessage = async (response: Response) => {
  try {
    const payload = (await response.json()) as {
      error?: { message?: unknown };
    };
    if (typeof payload.error?.message === "string") {
      return payload.error.message;
    }
  } catch {
    // Use the stable local fallback for non-JSON responses.
  }
  return "Sandbox request failed. Please try again.";
};

export const OpenLabsSandboxManager = ({
  onManualStop,
}: {
  onManualStop?: () => void;
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const stopLock = useRef(false);
  const awaitingManualStop = useRef(false);
  const generation = useRef(0);
  const previousActiveCount = useRef<number | null>(null);
  const refreshTask = useRef<Promise<SandboxStatus | null> | null>(null);
  const [position, setPosition] = useState({ top: 70, left: 16 });
  const [dark, setDark] = useState(false);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<SandboxStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");

  const finishManualStop = useCallback(() => {
    awaitingManualStop.current = false;
    setConfirmStop(false);
    setOpen(false);
    onManualStop?.();
  }, [onManualStop]);

  const refresh = useCallback((): Promise<SandboxStatus | null> => {
    if (refreshTask.current) {
      return refreshTask.current;
    }
    if (stopLock.current) {
      return Promise.resolve(null);
    }
    const epoch = generation.current;
    const task = (async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/sandbox/status", { method: "GET" });
        if (epoch !== generation.current) {
          return null;
        }
        if (response.status === 401) {
          setLocked(true);
          setStatus(null);
          return null;
        }
        if (!response.ok) {
          throw new Error(await readMessage(response));
        }
        const result = (await response.json()) as Partial<SandboxStatus>;
        if (result.activeCount !== 0 && result.activeCount !== 1) {
          throw new Error("Sandbox status response was invalid.");
        }
        if (epoch !== generation.current) {
          return null;
        }
        setLocked(false);
        const next = {
          state: typeof result.state === "string" ? result.state : null,
          activeCount: result.activeCount,
        } as SandboxStatus;
        setStatus(next);
        const wasActive = previousActiveCount.current === 1;
        previousActiveCount.current = next.activeCount;
        if (
          awaitingManualStop.current &&
          next.activeCount === 0 &&
          next.state !== "stopping"
        ) {
          finishManualStop();
        }
        if (wasActive && next.activeCount === 0 && next.state !== "stopping") {
          rootRef.current?.ownerDocument.defaultView?.dispatchEvent(
            new rootRef.current!.ownerDocument.defaultView!.Event(
              OPENLABS_SANDBOX_STOPPED_EVENT,
            ),
          );
        }
        return next;
      } catch (requestError) {
        if (epoch !== generation.current) {
          return null;
        }
        setStatus(null);
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Sandbox status could not be read.",
        );
      } finally {
        setLoading(false);
      }
      return null;
    })();
    refreshTask.current = task;
    void task.finally(() => {
      if (refreshTask.current === task) {
        refreshTask.current = null;
      }
    });
    return task;
  }, [finishManualStop]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const ownerWindow = rootRef.current?.ownerDocument.defaultView;
    if ((!open && status?.state !== "stopping") || !ownerWindow) {
      return;
    }
    const interval = ownerWindow.setInterval(
      () => void refresh(),
      status?.state === "stopping" && awaitingManualStop.current
        ? 5_000
        : 60_000,
    );
    return () => {
      ownerWindow.clearInterval(interval);
    };
  }, [open, refresh, status?.state]);

  useEffect(() => {
    const ownerWindow = rootRef.current?.ownerDocument.defaultView;
    if (!ownerWindow) {
      return;
    }
    ownerWindow.addEventListener("focus", refresh);
    const onChanged = (event: Event) => {
      if ((event as CustomEvent).detail?.prepared === true) {
        generation.current++;
        refreshTask.current = null;
        previousActiveCount.current = 1;
        setStatus({ state: "started", activeCount: 1 });
        setLoading(false);
        setError("");
        setLocked(false);
      } else {
        void refresh();
      }
    };
    ownerWindow.addEventListener(
      OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
      onChanged,
    );
    return () => {
      ownerWindow.removeEventListener("focus", refresh);
      ownerWindow.removeEventListener(
        OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
        onChanged,
      );
    };
  }, [refresh]);

  const stop = async () => {
    if (stopLock.current) {
      return;
    }
    stopLock.current = true;
    generation.current++;
    refreshTask.current = null;
    setStopping(true);
    setError("");
    try {
      const response = await fetch("/api/sandbox/stop", { method: "POST" });
      if (response.status === 429) {
        stopLock.current = false;
        const fresh = await refresh();
        setConfirmStop(false);
        if (fresh?.activeCount === 0) {
          finishManualStop();
          return;
        }
        const seconds = response.headers.get("retry-after");
        throw new Error(
          seconds
            ? `请求过于频繁，请 ${seconds} 秒后刷新状态。`
            : "请求过于频繁，请稍后刷新状态。",
        );
      }
      if (!response.ok) {
        throw new Error(await readMessage(response));
      }
      const result = (await response.json()) as Partial<SandboxStatus>;
      awaitingManualStop.current = result.state === "stopping";
      if (result.activeCount === 0 || result.activeCount === 1) {
        previousActiveCount.current = result.activeCount;
        setStatus({
          state: typeof result.state === "string" ? result.state : null,
          activeCount: result.activeCount,
        });
      }
      setConfirmStop(false);
      const ownerWindow = rootRef.current?.ownerDocument.defaultView;
      if (
        ownerWindow &&
        result.activeCount === 0 &&
        result.state !== "stopping"
      ) {
        ownerWindow.dispatchEvent(
          new ownerWindow.Event(OPENLABS_SANDBOX_STOPPED_EVENT),
        );
        finishManualStop();
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Sandbox could not be stopped.",
      );
    } finally {
      stopLock.current = false;
      setStopping(false);
    }
  };

  useEffect(() => {
    const doc = rootRef.current?.ownerDocument;
    const view = doc?.defaultView;
    if (!doc || !view) {
      return;
    }
    view.dispatchEvent(
      new view.CustomEvent(OPENLABS_SANDBOX_MANAGER_TOGGLED_EVENT, {
        detail: { open },
      }),
    );
    if (!open) {
      return;
    }
    const place = () => {
      const rect = rootRef.current!.getBoundingClientRect();
      setPosition({
        left: Math.max(8, Math.min(rect.right - 336, view.innerWidth - 344)),
        top: Math.max(8, Math.min(rect.bottom + 8, view.innerHeight - 330)),
      });
      setDark(Boolean(rootRef.current?.closest(".theme--dark")));
    };
    place();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        rootRef.current?.querySelector("button")?.focus();
      }
    };
    const outside = (e: PointerEvent) => {
      if (
        !panelRef.current?.contains(e.target as Node) &&
        !rootRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    doc.addEventListener("keydown", key);
    doc.addEventListener("pointerdown", outside);
    view.addEventListener("resize", place);
    return () => {
      doc.removeEventListener("keydown", key);
      doc.removeEventListener("pointerdown", outside);
      view.removeEventListener("resize", place);
      view.dispatchEvent(
        new view.CustomEvent(OPENLABS_SANDBOX_MANAGER_TOGGLED_EVENT, {
          detail: { open: false },
        }),
      );
    };
  }, [open]);

  const stateLabel = locked
    ? "Unlock VS Code to manage the sandbox"
    : !status
    ? loading
      ? "Checking…"
      : "Status unavailable"
    : status?.state === "started"
    ? "Running"
    : status?.state === "starting"
    ? "Starting"
    : status?.state === "stopping"
    ? "Stopping"
    : "Stopped";

  return (
    <div className="openlabs-sandbox-manager" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        className="openlabs-sandbox-manager__trigger"
        title="活跃沙箱数量 / 上限，与画布上的 VS Code 卡片数量无关"
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          setConfirmStop(false);
          if (nextOpen) {
            void refresh();
          }
        }}
        type="button"
      >
        <span
          role="status"
          aria-label={
            status?.activeCount
              ? "Sandbox running"
              : status?.activeCount === 0
              ? "Sandbox stopped"
              : loading
              ? "Checking sandbox status"
              : "Sandbox status unknown"
          }
          className={`openlabs-sandbox-manager__indicator${
            status?.activeCount
              ? " is-active"
              : status?.activeCount === 0
              ? " is-stopped"
              : ""
          }`}
        />
        Sandbox {status ? `${status.activeCount}/1` : "—"}
      </button>
      {open && rootRef.current
        ? createPortal(
            <section
              ref={panelRef}
              style={{ top: position.top, left: position.left }}
              aria-label="OpenLabs Sandbox manager"
              className={`openlabs-sandbox-manager__panel${
                dark ? " theme--dark" : ""
              }`}
              role="dialog"
            >
              <div className="openlabs-sandbox-manager__heading">
                <strong>OpenLabs Sandbox</strong>
                <span>{stateLabel}</span>
              </div>
              {locked ? (
                <p>
                  Open a VS Code element and unlock it to manage the sandbox.
                </p>
              ) : confirmStop ? (
                <div className="openlabs-sandbox-manager__confirmation">
                  <p>
                    Stopping disconnects every open VS Code session. Save your
                    files first; unsaved editor changes may be lost.
                  </p>
                  <div>
                    <button
                      disabled={stopping}
                      onClick={() => setConfirmStop(false)}
                      type="button"
                    >
                      Cancel
                    </button>
                    <button
                      className="is-danger"
                      disabled={stopping}
                      onClick={() => void stop()}
                      type="button"
                    >
                      {stopping ? "Stopping…" : "Confirm stop"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="openlabs-sandbox-manager__actions">
                  <button
                    disabled={loading}
                    onClick={() => void refresh()}
                    type="button"
                  >
                    {loading ? "Refreshing…" : "Refresh status"}
                  </button>
                  {status?.activeCount ? (
                    <button
                      className="is-danger"
                      onClick={() => setConfirmStop(true)}
                      type="button"
                    >
                      Stop Sandbox
                    </button>
                  ) : null}
                </div>
              )}
              {error ? (
                <p className="openlabs-sandbox-manager__error" role="alert">
                  {error}
                </p>
              ) : null}
            </section>,
            rootRef.current.ownerDocument.body,
          )
        : null}
    </div>
  );
};
