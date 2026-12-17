const OPENLABS_API_BASE =
  "https://openlabs.live/api/builder-sandbox/v1" as const;
const CODE_SERVER_VERSION = "4.146.0" as const;
const CODE_SERVER_DIR = `/tmp/code-server-${CODE_SERVER_VERSION}-linux-amd64`;
const WORKSPACE_DIR = "/tmp/openlabs-workspace";
const USER_HOME = `${WORKSPACE_DIR}/.home`;
const USER_DATA_DIR = `${USER_HOME}/.local/share/code-server`;
const USER_SETTINGS_DIR = `${USER_DATA_DIR}/User`;
const USER_SETTINGS = `${USER_SETTINGS_DIR}/settings.json`;
const STARTUP_CONFIG_MARKER = `${WORKSPACE_DIR}/.code-server-config-v3`;
const START_POLL_ATTEMPTS = 6;
const START_POLL_INTERVAL_MS = 1_500;

const INSTALL_COMMAND = [
  "set -eu",
  "if [ ! -x /usr/bin/python3 ] || ! command -v tmux >/dev/null 2>&1; then",
  "  sudo -n apt-get update -qq",
  "  sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y python3 python3-venv tmux",
  "fi",
  "/usr/bin/python3 - <<'OPENLABS_PYTHON_SETTINGS'",
  "import json, os, pathlib, sys",
  `p=pathlib.Path('${USER_SETTINGS}')`,
  "p.parent.mkdir(parents=True,exist_ok=True)",
  "try: settings=json.loads(p.read_text()) if p.exists() else {}",
  "except ValueError: settings=None",
  "if isinstance(settings,dict):",
  " settings.setdefault('workbench.colorTheme','Default Dark Modern')",
  " settings.setdefault('workbench.colorCustomizations',{'editorCursor.foreground':'#FF5C00'})",
  " current=settings.get('python.defaultInterpreterPath')",
  " if not isinstance(current,str) or not os.access(current,os.X_OK): settings['python.defaultInterpreterPath']=sys.executable",
  " p.write_text(json.dumps(settings))",
  "OPENLABS_PYTHON_SETTINGS",
  `if [ ! -x '${CODE_SERVER_DIR}/bin/code-server' ]; then`,
  `  archive='/tmp/code-server-${CODE_SERVER_VERSION}-linux-amd64.tar.gz'`,
  `  curl -fsSL 'https://github.com/coder/code-server/releases/download/v${CODE_SERVER_VERSION}/code-server-${CODE_SERVER_VERSION}-linux-amd64.tar.gz' -o "$archive"`,
  '  tar -xzf "$archive" -C /tmp',
  "fi",
].join("\n");

const START_COMMAND = [
  "set -eu",
  `mkdir -p '${WORKSPACE_DIR}'`,
  "if command -v ss >/dev/null 2>&1; then",
  "  listener_pid=$(ss -ltnp | awk '/:8080[[:space:]]/ { if (match($0, /pid=[0-9]+/)) { print substr($0, RSTART + 4, RLENGTH - 4); exit } }')",
  '  if [ -n "$listener_pid" ]; then',
  `    if [ "$(readlink "/proc/$listener_pid/cwd" 2>/dev/null || true)" = '${WORKSPACE_DIR}' ] && [ -f '${STARTUP_CONFIG_MARKER}' ]; then exit 0; fi`,
  '    kill "$listener_pid"',
  "    sleep 1",
  "  fi",
  "fi",
  `export HOME='${USER_HOME}'`,
  `mkdir -p '${USER_SETTINGS_DIR}'`,
  `if [ ! -f '${USER_SETTINGS}' ]; then`,
  `  printf '%s\\n' '{"workbench.colorTheme":"Default Dark Modern","workbench.colorCustomizations":{"editorCursor.foreground":"#FF5C00"}}' > '${USER_SETTINGS}'`,
  "fi",
  `touch '${STARTUP_CONFIG_MARKER}'`,
  `cd '${WORKSPACE_DIR}'`,
  `exec '${CODE_SERVER_DIR}/bin/code-server' --bind-addr 0.0.0.0:8080 --auth none --enable-remote-storage --user-data-dir '${USER_DATA_DIR}' --extensions-dir '${USER_DATA_DIR}/extensions' '${WORKSPACE_DIR}'`,
].join("\n");

export type SandboxPreview = {
  url: string;
  expiresAt: string;
};

export type SandboxStatus = {
  state: string | null;
  activeCount: 0 | 1;
};

export type ClientErrorCode =
  | "CONFIGURATION_ERROR"
  | "UNAUTHORIZED"
  | "ACCOUNT_NOT_ELIGIBLE"
  | "DAILY_QUOTA_EXCEEDED"
  | "RATE_LIMITED"
  | "SANDBOX_BUSY"
  | "SANDBOX_NOT_RUNNING"
  | "START_TIMEOUT"
  | "SETUP_FAILED"
  | "UPSTREAM_ERROR";

const ERROR_MESSAGES: Record<ClientErrorCode, string> = {
  CONFIGURATION_ERROR: "OpenLabs token is not configured",
  UNAUTHORIZED: "OpenLabs rejected the configured token",
  ACCOUNT_NOT_ELIGIBLE: "This OpenLabs account cannot use a sandbox",
  DAILY_QUOTA_EXCEEDED:
    "今日沙箱运行额度已用尽（每天累计 3 小时），北京时间每天 08:00 重置。停止或重建沙箱不会重置额度。",
  RATE_LIMITED:
    "OpenLabs is limiting requests. Wait before reconnecting; daily quota exhaustion is not confirmed.",
  SANDBOX_BUSY: "The OpenLabs sandbox is busy",
  SANDBOX_NOT_RUNNING: "沙箱尚未运行，请重新连接以启动编辑器。",
  START_TIMEOUT: "The OpenLabs sandbox did not start in time",
  SETUP_FAILED: "VS Code setup in the OpenLabs sandbox failed",
  UPSTREAM_ERROR: "OpenLabs request failed",
};

export class OpenLabsError extends Error {
  public stage?: "status" | "start" | "stop" | "setup" | "preview";
  public retryAfter?: number;
  public readonly code: ClientErrorCode;
  public readonly status: number;

  constructor(code: ClientErrorCode, status: number) {
    super(ERROR_MESSAGES[code]);
    this.name = "OpenLabsError";
    this.code = code;
    this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mapStatusError = (status: number) => {
  switch (status) {
    case 401:
      return new OpenLabsError("UNAUTHORIZED", 401);
    case 403:
      return new OpenLabsError("ACCOUNT_NOT_ELIGIBLE", 403);
    case 429:
      // Builder sandbox contract: upstream 429 means daily runtime quota.
      // Our own request-frequency limiter is handled separately in sandbox.ts.
      return new OpenLabsError("DAILY_QUOTA_EXCEEDED", 429);
    case 503:
      return new OpenLabsError("SANDBOX_BUSY", 503);
    default:
      return new OpenLabsError("UPSTREAM_ERROR", 502);
  }
};

const getSandboxState = (payload: unknown): string | null => {
  if (!isRecord(payload)) {
    throw new OpenLabsError("UPSTREAM_ERROR", 502);
  }
  const sandbox = payload.sandbox;
  if (sandbox === null) {
    return null;
  }
  if (isRecord(sandbox) && typeof sandbox.state === "string") {
    if (
      ["started", "starting", "stopping", "stopped"].includes(sandbox.state)
    ) {
      return sandbox.state;
    }
    throw new OpenLabsError("UPSTREAM_ERROR", 502);
  }
  if (typeof payload.state === "string") {
    if (
      ["started", "starting", "stopping", "stopped"].includes(payload.state)
    ) {
      return payload.state;
    }
    throw new OpenLabsError("UPSTREAM_ERROR", 502);
  }
  throw new OpenLabsError("UPSTREAM_ERROR", 502);
};

const assertForegroundExecSucceeded = (payload: unknown) => {
  if (!isRecord(payload) || payload.exitCode !== 0) {
    throw new OpenLabsError("SETUP_FAILED", 502);
  }
};

const assertBackgroundExecStarted = (payload: unknown) => {
  if (
    !isRecord(payload) ||
    typeof payload.pid !== "number" ||
    !Number.isFinite(payload.pid) ||
    payload.pid <= 0
  ) {
    throw new OpenLabsError("SETUP_FAILED", 502);
  }
};

export const createOpenLabsClient = ({
  token,
  fetchImpl = fetch,
  sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
}: {
  token: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}) => {
  if (!token.trim()) {
    throw new OpenLabsError("CONFIGURATION_ERROR", 500);
  }

  const request = async (
    path: "/sandbox" | "/sandbox/stop" | "/sandbox/exec" | "/sandbox/preview",
    init: RequestInit = {},
    allowedStatuses: readonly number[] = [],
  ): Promise<unknown> => {
    const stage = path.endsWith("/exec")
      ? "setup"
      : path.endsWith("/preview")
      ? "preview"
      : path.endsWith("/stop")
      ? "stop"
      : init.method === "POST"
      ? "start"
      : "status";
    const annotate = (error: OpenLabsError, response?: Response) => {
      error.stage = stage;
      const raw = response?.headers.get("retry-after");
      const seconds =
        raw && /^\d+$/.test(raw)
          ? Number(raw)
          : raw
          ? Math.ceil((Date.parse(raw) - Date.now()) / 1000)
          : 0;
      if (Number.isFinite(seconds) && seconds > 0) {
        error.retryAfter = Math.min(seconds, 86400);
      }
      return error;
    };
    let response: Response;
    try {
      response = await fetchImpl(`${OPENLABS_API_BASE}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
      });
    } catch {
      throw annotate(new OpenLabsError("UPSTREAM_ERROR", 502));
    }

    if (!response.ok && !allowedStatuses.includes(response.status)) {
      if (response.status === 429) {
        // Only an explicit machine code establishes quota exhaustion. Never expose upstream text.
        const payload = await response.json().catch(() => null);
        const code =
          isRecord(payload) && isRecord(payload.error)
            ? payload.error.code
            : null;
        if (code === "DAILY_QUOTA_EXCEEDED") {
          throw annotate(
            new OpenLabsError("DAILY_QUOTA_EXCEEDED", 429),
            response,
          );
        }
      }
      throw annotate(mapStatusError(response.status), response);
    }
    if (allowedStatuses.includes(response.status)) {
      return { allowedStatus: response.status };
    }
    try {
      const body = await response.text();
      return body ? JSON.parse(body) : null;
    } catch {
      throw new OpenLabsError("UPSTREAM_ERROR", 502);
    }
  };

  const execute = (command: string, timeout: number, background = false) =>
    request("/sandbox/exec", {
      method: "POST",
      body: JSON.stringify({
        command,
        timeout,
        ...(background ? { background: true } : {}),
      }),
    });

  const getSandboxStatus = async (): Promise<SandboxStatus> => {
    const state = getSandboxState(await request("/sandbox", { method: "GET" }));
    return {
      state,
      activeCount:
        state === "started" || state === "starting" || state === "stopping"
          ? 1
          : 0,
    };
  };

  const stopSandbox = async () => {
    await request("/sandbox/stop", { method: "POST" });
  };

  const prepare = async (
    beforeStart?: () => (() => void) | void,
    refreshOnly = false,
  ): Promise<SandboxPreview> => {
    let state = getSandboxState(await request("/sandbox", { method: "GET" }));
    if (refreshOnly && state !== "started") {
      const error = new OpenLabsError("SANDBOX_NOT_RUNNING", 503);
      error.stage = "status";
      throw error;
    }

    if (state === "starting" || state === "stopping") {
      for (let attempt = 0; attempt < START_POLL_ATTEMPTS; attempt++) {
        await sleep(START_POLL_INTERVAL_MS);
        state = getSandboxState(await request("/sandbox", { method: "GET" }));
        if (
          state === "started" ||
          (state !== "starting" && state !== "stopping")
        ) {
          break;
        }
      }
      if (state === "starting" || state === "stopping") {
        throw new OpenLabsError("START_TIMEOUT", 504);
      }
    }

    if (state !== "started") {
      const releaseStartLimit = beforeStart?.();
      const startResult = await request("/sandbox", { method: "POST" }, [409]);
      if (isRecord(startResult) && startResult.allowedStatus === 409) {
        releaseStartLimit?.();
      }
      for (let attempt = 0; attempt < START_POLL_ATTEMPTS; attempt++) {
        await sleep(START_POLL_INTERVAL_MS);
        state = getSandboxState(await request("/sandbox", { method: "GET" }));
        if (state === "started") {
          break;
        }
      }
      if (state !== "started") {
        throw new OpenLabsError("START_TIMEOUT", 504);
      }
    }

    if (!refreshOnly) {
      assertForegroundExecSucceeded(await execute(INSTALL_COMMAND, 45));
      assertBackgroundExecStarted(await execute(START_COMMAND, 10, true));
      const readiness = await execute(
        "for attempt in $(seq 1 12); do if curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then exit 0; fi; sleep 1; done; exit 1",
        27,
      );
      assertForegroundExecSucceeded(readiness);
    }

    const preview = await request("/sandbox/preview", {
      method: "POST",
      body: JSON.stringify({ port: 8080 }),
    });
    if (
      !isRecord(preview) ||
      typeof preview.url !== "string" ||
      !preview.url.startsWith("https://") ||
      typeof preview.expiresAt !== "string"
    ) {
      throw new OpenLabsError("UPSTREAM_ERROR", 502);
    }
    const previewUrl = new URL(preview.url);
    previewUrl.searchParams.set("folder", WORKSPACE_DIR);
    return { url: previewUrl.toString(), expiresAt: preview.expiresAt };
  };

  let inFlight: Promise<SandboxPreview> | null = null;

  return {
    getSandboxStatus,
    stopSandbox,
    prepareVSCode(
      beforeStart?: () => (() => void) | void,
      refreshOnly = false,
    ): Promise<SandboxPreview> {
      if (!inFlight) {
        inFlight = prepare(beforeStart, refreshOnly).finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
};
