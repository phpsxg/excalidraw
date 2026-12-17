import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import type {
  ExcalidrawEmbeddableElement,
  NonDeleted,
} from "@excalidraw/element/types";

import {
  OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
  OPENLABS_ACCESS_UNLOCKED_EVENT,
  OPENLABS_SANDBOX_STOPPED_EVENT,
} from "../OpenLabsSandboxEvents";

import "./OpenLabsVSCodeEmbed.scss";

type LoadState =
  | { status: "loading" }
  | { status: "locked"; message?: string }
  | { status: "stopped" }
  | { status: "ready"; url: string }
  | { status: "error"; message: string; quota?: boolean };

const DEFAULT_ERROR = "VS Code could not be loaded. Please retry.";
const PREVIEW_ERROR = "The VS Code preview expired or could not be reached.";

const readErrorMessage = async (response: Response) => {
  try {
    const value = (await response.json()) as {
      error?: { message?: unknown };
    };
    if (typeof value.error?.message === "string" && value.error.message) {
      return value.error.message;
    }
  } catch {
    // The endpoint may be unavailable or return a platform-generated response.
  }
  return DEFAULT_ERROR;
};

const EditorLoading = ({ message }: { message: string }) => (
  <div role="status" className="openlabs-vscode-embed__loading">
    <span className="openlabs-vscode-embed__code-mark" aria-hidden="true">
      {"</>"}
    </span>
    <strong>VS Code</strong>
    <span className="openlabs-vscode-embed__loading-detail">
      <span className="openlabs-vscode-embed__spinner" aria-hidden="true" />
      {message}
    </span>
  </div>
);

const PreviewFrame = ({
  elementId,
  url,
  onFailure,
}: {
  elementId: string;
  url: string;
  onFailure: () => void;
}) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [pageLoaded, setPageLoaded] = useState(false);

  useEffect(() => {
    const frame = frameRef.current;
    frame?.addEventListener("error", onFailure);
    return () => frame?.removeEventListener("error", onFailure);
  }, [onFailure]);

  return (
    <div className="openlabs-vscode-embed__preview">
      <iframe
        ref={frameRef}
        onLoad={() => setPageLoaded(true)}
        aria-busy={!pageLoaded}
        className="openlabs-vscode-embed__iframe"
        data-element-id={elementId}
        src={url}
        title="OpenLabs VS Code"
        allow="clipboard-read; clipboard-write"
        sandbox="allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
      />
      {!pageLoaded && <EditorLoading message="正在加载编辑器页面…" />}
    </div>
  );
};

export const OpenLabsVSCodeEmbed = ({
  element,
}: {
  element: NonDeleted<ExcalidrawEmbeddableElement>;
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const prepareController = useRef<AbortController | null>(null);
  const refreshOnly = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [accessCode, setAccessCode] = useState("");
  const [retrySeconds, setRetrySeconds] = useState(0);
  useEffect(() => {
    const ownerWindow = hostRef.current?.ownerDocument.defaultView;
    if (retrySeconds <= 0 || !ownerWindow) {
      return;
    }
    const timer = ownerWindow.setTimeout(
      () => setRetrySeconds((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => ownerWindow.clearTimeout(timer);
  }, [retrySeconds]);

  useEffect(() => {
    const ownerWindow = hostRef.current?.ownerDocument.defaultView;
    if (!ownerWindow) {
      return;
    }
    const onStopped = () => {
      refreshOnly.current = false;
      prepareController.current?.abort();
      setState({ status: "stopped" });
    };
    ownerWindow.addEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, onStopped);
    return () =>
      ownerWindow.removeEventListener(
        OPENLABS_SANDBOX_STOPPED_EVENT,
        onStopped,
      );
  }, [element.id]);

  useEffect(() => {
    const controller = new AbortController();
    prepareController.current = controller;
    let mounted = true;

    const prepare = async () => {
      setState({ status: "loading" });
      try {
        const accessResponse = await fetch("/api/access", {
          method: "GET",
          signal: controller.signal,
        });
        if (accessResponse.status === 401) {
          if (mounted && !controller.signal.aborted) {
            setState({ status: "locked" });
          }
          return;
        }
        if (!accessResponse.ok) {
          throw new Error(await readErrorMessage(accessResponse));
        }
        if (controller.signal.aborted) {
          return;
        }

        const response = await fetch("/api/sandbox", {
          method: "POST",
          ...(refreshOnly.current
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: "refresh" }),
              }
            : {}),
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        if (!response.ok) {
          const payload = await response
            .clone()
            .json()
            .catch(() => null);
          if (!mounted || controller.signal.aborted) {
            return;
          }
          if (payload?.error?.code === "SANDBOX_NOT_RUNNING") {
            refreshOnly.current = false;
            setState({ status: "stopped" });
            return;
          }
          if (payload?.error?.code === "DAILY_QUOTA_EXCEEDED") {
            if (mounted) {
              setState({
                status: "error",
                quota: true,
                message:
                  "今日沙箱额度已用尽（每天累计运行 3 小时），北京时间每天 08:00 重置。停止或重建不会重置额度，画布卡片会保留。",
              });
            }
            return;
          }
          if (response.status === 429 && mounted) {
            const seconds = Number(response.headers.get("retry-after"));
            setRetrySeconds(
              Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60,
            );
          }
          const stages: Record<string, string> = {
            status: "查询沙箱状态",
            start: "启动沙箱",
            setup: "准备编辑器",
            preview: "获取编辑器地址",
          };
          const stage =
            typeof payload?.error?.stage === "string"
              ? stages[payload.error.stage]
              : undefined;
          if (stage) {
            throw new Error(
              `${stage}失败：${await readErrorMessage(response)}`,
            );
          }
          throw new Error(await readErrorMessage(response));
        }
        const preview = (await response.json()) as {
          url?: unknown;
          expiresAt?: unknown;
        };
        if (
          typeof preview.url !== "string" ||
          !preview.url.startsWith("https://")
        ) {
          throw new Error(DEFAULT_ERROR);
        }
        if (mounted && !controller.signal.aborted) {
          refreshOnly.current = true;
          setState({ status: "ready", url: preview.url });
          const ownerWindow = hostRef.current?.ownerDocument.defaultView;
          if (ownerWindow) {
            ownerWindow.dispatchEvent(
              new ownerWindow.CustomEvent(
                OPENLABS_SANDBOX_STATUS_CHANGED_EVENT,
                { detail: { prepared: true } },
              ),
            );
          }
        }
      } catch (error) {
        if (!mounted || controller.signal.aborted) {
          return;
        }
        setState({
          status: "error",
          message: error instanceof Error ? error.message : DEFAULT_ERROR,
        });
      }
    };

    prepare();
    return () => {
      mounted = false;
      controller.abort();
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    if (state.status !== "locked") {
      return;
    }
    const view = hostRef.current?.ownerDocument.defaultView;
    view?.addEventListener(OPENLABS_ACCESS_UNLOCKED_EVENT, retry);
    return () =>
      view?.removeEventListener(OPENLABS_ACCESS_UNLOCKED_EVENT, retry);
  }, [state.status, retry]);
  const unlock = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setState({ status: "loading" });
      try {
        const response = await fetch("/api/access", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ accessCode }),
        });
        if (!response.ok) {
          setState({
            status: "locked",
            message: await readErrorMessage(response),
          });
          return;
        }
        setAccessCode("");
        const view = hostRef.current?.ownerDocument.defaultView;
        view?.dispatchEvent(new view.Event(OPENLABS_ACCESS_UNLOCKED_EVENT));
        setAttempt((value) => value + 1);
      } catch (error) {
        setState({
          status: "locked",
          message: error instanceof Error ? error.message : DEFAULT_ERROR,
        });
      }
    },
    [accessCode],
  );
  const handlePreviewFailure = useCallback(() => {
    refreshOnly.current = false;
    setState({ status: "error", message: PREVIEW_ERROR });
  }, []);
  const repairEditor = useCallback(() => {
    refreshOnly.current = false;
    setAttempt((value) => value + 1);
  }, []);

  if (state.status === "ready") {
    return (
      <div
        className="openlabs-vscode-embed__frame-host"
        data-element-id={element.id}
        ref={hostRef}
      >
        <div className="openlabs-vscode-embed__toolbar">
          <strong className="openlabs-vscode-embed__title">VS Code</strong>
          <button type="button" onClick={retry}>
            重新连接刷新地址
          </button>
          <a href={state.url} target="_blank" rel="noopener noreferrer">
            新窗口打开
          </a>
        </div>
        <details className="openlabs-vscode-embed__recovery">
          <summary>无法加载编辑器？</summary>
          <p>
            可先重新连接刷新地址，或新窗口打开。若仍无法加载，请提供浏览器控制台中的失败请求地址和状态码，以便定位网络或代理问题。
          </p>
          <button type="button" onClick={repairEditor}>
            重新准备编辑器
          </button>
        </details>
        <PreviewFrame
          elementId={element.id}
          url={state.url}
          onFailure={handlePreviewFailure}
        />
      </div>
    );
  }

  if (state.status === "stopped") {
    return (
      <div
        className="openlabs-vscode-embed"
        data-element-id={element.id}
        ref={hostRef}
      >
        <div className="openlabs-vscode-embed__status">
          <span>
            Sandbox stopped. The VS Code card is retained; reconnect to
            continue.
          </span>
          <button type="button" onClick={retry}>
            Reconnect VS Code
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="openlabs-vscode-embed"
      data-element-id={element.id}
      ref={hostRef}
    >
      {state.status === "loading" ? (
        <EditorLoading message="正在准备编辑器…" />
      ) : state.status === "locked" ? (
        <form
          className="openlabs-vscode-embed__access"
          onSubmit={unlock}
          aria-label="Sandbox access"
        >
          <label htmlFor={`openlabs-access-${element.id}`}>
            Sandbox access code
          </label>
          <input
            autoComplete="current-password"
            id={`openlabs-access-${element.id}`}
            onChange={(event) => setAccessCode(event.target.value)}
            type="password"
            value={accessCode}
            required
          />
          {state.message ? <span role="alert">{state.message}</span> : null}
          <button type="submit">Unlock VS Code</button>
        </form>
      ) : (
        <div role="alert" className="openlabs-vscode-embed__status">
          <span>{state.message}</span>
          {!state.quota && (
            <button type="button" disabled={retrySeconds > 0} onClick={retry}>
              {retrySeconds > 0 ? `${retrySeconds} 秒后重试` : "Retry"}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
