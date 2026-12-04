import { useCallback, useEffect, useRef, useState } from "react";

import {
  OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
  OPENLABS_SANDBOX_STOPPED_EVENT,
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

export const OpenLabsSandboxManager = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<SandboxStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/sandbox/status", { method: "GET" });
      if (response.status === 401) {
        setLocked(true);
        setStatus(null);
        return;
      }
      if (!response.ok) {
        throw new Error(await readMessage(response));
      }
      const result = (await response.json()) as Partial<SandboxStatus>;
      if (result.activeCount !== 0 && result.activeCount !== 1) {
        throw new Error("Sandbox status response was invalid.");
      }
      setLocked(false);
      setStatus({
        state: typeof result.state === "string" ? result.state : null,
        activeCount: result.activeCount,
      });
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Sandbox status could not be read.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const ownerWindow = rootRef.current?.ownerDocument.defaultView;
    if (!open || !ownerWindow) {
      return;
    }
    const interval = ownerWindow.setInterval(() => void refresh(), 60_000);
    return () => {
      ownerWindow.clearInterval(interval);
    };
  }, [open, refresh]);

  useEffect(() => {
    const ownerWindow = rootRef.current?.ownerDocument.defaultView;
    if (!ownerWindow) {
      return;
    }
    ownerWindow.addEventListener("focus", refresh);
    ownerWindow.addEventListener(
      OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
      refresh,
    );
    return () => {
      ownerWindow.removeEventListener("focus", refresh);
      ownerWindow.removeEventListener(
        OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
        refresh,
      );
    };
  }, [refresh]);

  const stop = async () => {
    setStopping(true);
    setError("");
    try {
      const response = await fetch("/api/sandbox/stop", { method: "POST" });
      if (!response.ok) {
        throw new Error(await readMessage(response));
      }
      const result = (await response.json()) as Partial<SandboxStatus>;
      if (result.activeCount === 0 || result.activeCount === 1) {
        setStatus({
          state: typeof result.state === "string" ? result.state : null,
          activeCount: result.activeCount,
        });
      }
      setConfirmStop(false);
      const ownerWindow = rootRef.current?.ownerDocument.defaultView;
      if (ownerWindow) {
        ownerWindow.dispatchEvent(
          new ownerWindow.Event(OPENLABS_SANDBOX_STOPPED_EVENT),
        );
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Sandbox could not be stopped.",
      );
    } finally {
      setStopping(false);
    }
  };

  const stateLabel = locked
    ? "Unlock VS Code to manage the sandbox"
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
          aria-hidden="true"
          className={`openlabs-sandbox-manager__indicator${
            status?.activeCount ? " is-active" : ""
          }`}
        />
        Sandbox {status ? `${status.activeCount}/1` : "—"}
      </button>
      {open ? (
        <section
          aria-label="OpenLabs Sandbox manager"
          className="openlabs-sandbox-manager__panel"
          role="dialog"
        >
          <div className="openlabs-sandbox-manager__heading">
            <strong>OpenLabs Sandbox</strong>
            <span>{stateLabel}</span>
          </div>
          {locked ? (
            <p>Open a VS Code element and unlock it to manage the sandbox.</p>
          ) : confirmStop ? (
            <div className="openlabs-sandbox-manager__confirmation">
              <p>
                Stopping disconnects every open VS Code session. Save your files
                first; unsaved editor changes may be lost.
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
        </section>
      ) : null}
    </div>
  );
};
