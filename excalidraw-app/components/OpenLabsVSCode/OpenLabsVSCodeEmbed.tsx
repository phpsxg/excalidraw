import { useCallback, useEffect, useRef, useState } from "react";

import type {
  ExcalidrawEmbeddableElement,
  NonDeleted,
} from "@excalidraw/element/types";

import "./OpenLabsVSCodeEmbed.scss";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "error"; message: string };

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

  useEffect(() => {
    const frame = frameRef.current;
    frame?.addEventListener("error", onFailure);
    return () => frame?.removeEventListener("error", onFailure);
  }, [onFailure]);

  return (
    <iframe
      ref={frameRef}
      className="openlabs-vscode-embed__iframe"
      data-element-id={elementId}
      src={url}
      title="OpenLabs VS Code"
      allow="clipboard-read; clipboard-write"
      sandbox="allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
    />
  );
};

export const OpenLabsVSCodeEmbed = ({
  element,
}: {
  element: NonDeleted<ExcalidrawEmbeddableElement>;
}) => {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    let mounted = true;

    const prepare = async () => {
      setState({ status: "loading" });
      try {
        const response = await fetch("/api/sandbox", {
          method: "POST",
          signal: controller.signal,
        });
        if (!response.ok) {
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
        if (mounted) {
          setState({ status: "ready", url: preview.url });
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
  const handlePreviewFailure = useCallback(
    () => setState({ status: "error", message: PREVIEW_ERROR }),
    [],
  );

  if (state.status === "ready") {
    return (
      <PreviewFrame
        elementId={element.id}
        url={state.url}
        onFailure={handlePreviewFailure}
      />
    );
  }

  return (
    <div className="openlabs-vscode-embed" data-element-id={element.id}>
      {state.status === "loading" ? (
        <div role="status" className="openlabs-vscode-embed__status">
          <span className="openlabs-vscode-embed__spinner" aria-hidden="true" />
          <span>Preparing OpenLabs VS Code…</span>
        </div>
      ) : (
        <div role="alert" className="openlabs-vscode-embed__status">
          <span>{state.message}</span>
          <button type="button" onClick={retry}>
            Retry
          </button>
        </div>
      )}
    </div>
  );
};
