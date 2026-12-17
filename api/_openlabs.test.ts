import { describe, expect, it, vi } from "vitest";

import { createOpenLabsClient, OpenLabsError } from "./_openlabs";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const startedResponses = () => [
  jsonResponse({ sandbox: { state: "started" } }),
  jsonResponse({ exitCode: 0, result: "installed" }),
  jsonResponse({ pid: 41, logPath: "/tmp/code-server.log" }),
  jsonResponse({ exitCode: 0 }),
  jsonResponse({
    url: "https://preview.example.test/session",
    expiresAt: "2026-12-02T12:00:00.000Z",
  }),
];

const createFetch = (responses: Response[]) =>
  vi.fn<typeof fetch>(async () => {
    const response = responses.shift();
    if (!response) {
      throw new Error("Unexpected fetch");
    }
    return response;
  });

describe("createOpenLabsClient", () => {
  it("persists workbench trust on the server without disabling trust", async () => {
    const fetchImpl = createFetch(startedResponses());
    await createOpenLabsClient({ token: "secret", fetchImpl }).prepareVSCode();
    const start = JSON.parse(String(fetchImpl.mock.calls[2][1]?.body)).command;
    expect(start).toContain("--enable-remote-storage");
    expect(start).toContain(
      "--user-data-dir '/tmp/openlabs-workspace/.home/.local/share/code-server'",
    );
    expect(start).toContain(
      "--extensions-dir '/tmp/openlabs-workspace/.home/.local/share/code-server/extensions'",
    );
    expect(start).not.toContain("--disable-workspace-trust");
  });
  it("preserves JSONC user settings while bootstrapping Python", async () => {
    const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import(
      "node:fs"
    );
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const directory = mkdtempSync(join(tmpdir(), "openlabs-settings-"));
    const path = join(directory, "settings.json");
    const original = '{// comment\n"editor.fontSize":18,\n}';
    writeFileSync(path, original);
    try {
      const fetchImpl = createFetch(startedResponses());
      await createOpenLabsClient({
        token: "secret",
        fetchImpl,
      }).prepareVSCode();
      const command = JSON.parse(
        String(fetchImpl.mock.calls[1][1]?.body),
      ).command;
      const source = command
        .match(
          /<<'OPENLABS_PYTHON_SETTINGS'\n([\s\S]*?)\nOPENLABS_PYTHON_SETTINGS/,
        )[1]
        .replace(
          "/tmp/openlabs-workspace/.home/.local/share/code-server/User/settings.json",
          path.replaceAll("\\", "/"),
        );
      execFileSync("python", ["-c", source]);
      expect(readFileSync(path, "utf8")).toBe(original);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("bootstraps a fixed system Python before preparing the editor", async () => {
    const fetchImpl = createFetch(startedResponses());
    await createOpenLabsClient({ token: "secret", fetchImpl }).prepareVSCode();
    const install = JSON.parse(
      String(fetchImpl.mock.calls[1][1]?.body),
    ).command;
    expect(install).toContain("[ ! -x /usr/bin/python3 ]");
    expect(install).toContain("python3 python3-venv tmux");
    expect(install).toContain("python.defaultInterpreterPath");
    expect(install.indexOf("apt-get install")).toBeLessThan(
      install.indexOf("/usr/bin/python3 -"),
    );
  });
  it("never starts a stopped sandbox during a preview refresh", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: { state: "stopped" } }),
    ]);
    await expect(
      createOpenLabsClient({ token: "secret", fetchImpl }).prepareVSCode(
        undefined,
        true,
      ),
    ).rejects.toMatchObject({ code: "SANDBOX_NOT_RUNNING" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("refreshes a preview without reinstalling or starting the editor", async () => {
    const fetchImpl = createFetch([
      startedResponses()[0],
      startedResponses()[4],
    ]);
    await createOpenLabsClient({ token: "secret", fetchImpl }).prepareVSCode(
      undefined,
      true,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(
      fetchImpl.mock.calls.some(([url]) => String(url).endsWith("/exec")),
    ).toBe(false);
  });
  it("preserves safe failed operation and upstream cooldown", async () => {
    const r = jsonResponse({}, 429);
    r.headers.set("retry-after", "120");
    await expect(
      createOpenLabsClient({
        token: "secret",
        fetchImpl: createFetch([r]),
      }).prepareVSCode(),
    ).rejects.toMatchObject({ stage: "status", retryAfter: 120 });
  });
  it("does not start a sandbox when its state is unrecognized", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: { state: "unavailable" } }),
    ]);
    await expect(
      createOpenLabsClient({ token: "secret", fetchImpl }).prepareVSCode(),
    ).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("recognizes explicit quota codes without exposing upstream text", async () => {
    const fetchImpl = createFetch([
      jsonResponse(
        { error: { code: "DAILY_QUOTA_EXCEEDED", message: "secret-upstream" } },
        429,
      ),
    ]);
    await expect(
      createOpenLabsClient({ token: "secret", fetchImpl }).getSandboxStatus(),
    ).rejects.toMatchObject({ code: "DAILY_QUOTA_EXCEEDED" });
  });
  it("reads the single sandbox status without provisioning", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: { state: "starting" } }),
    ]);

    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl,
      }).getSandboxStatus(),
    ).resolves.toEqual({ state: "starting", activeCount: 1 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][1]?.method).toBe("GET");
  });

  it("stops through the fixed OpenLabs stop endpoint and accepts an empty response", async () => {
    const fetchImpl = createFetch([new Response(null, { status: 204 })]);

    await createOpenLabsClient({
      token: "secret-token",
      fetchImpl,
    }).stopSandbox();

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://openlabs.live/api/builder-sandbox/v1/sandbox/stop",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("uses only the fixed API origin and server-side bearer token", async () => {
    const fetchImpl = createFetch(startedResponses());

    await createOpenLabsClient({
      token: "secret-token",
      fetchImpl,
    }).prepareVSCode();

    expect(fetchImpl).toHaveBeenCalledTimes(5);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(String(url)).toMatch(
        /^https:\/\/openlabs\.live\/api\/builder-sandbox\/v1\/sandbox/,
      );
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer secret-token",
      );
    }
    expect(JSON.parse(String(fetchImpl.mock.calls[4][1]?.body))).toEqual({
      port: 8080,
    });
  });

  it("overrides a stale code-server folder with the writable workspace", async () => {
    const responses = startedResponses();
    responses[4] = jsonResponse({
      url: "https://preview.example.test/session?folder=%2Fhome&token=preview",
      expiresAt: "2026-12-02T12:00:00.000Z",
    });

    const preview = await createOpenLabsClient({
      token: "secret-token",
      fetchImpl: createFetch(responses),
    }).prepareVSCode();

    const url = new URL(preview.url);
    expect(url.searchParams.get("folder")).toBe("/tmp/openlabs-workspace");
    expect(url.searchParams.get("token")).toBe("preview");
  });

  it("does not issue a preview while editor health checks fail", async () => {
    const responses = startedResponses();
    responses[3] = jsonResponse({ exitCode: 1 });
    const fetchImpl = createFetch(responses);
    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl,
      }).prepareVSCode(),
    ).rejects.toMatchObject({ code: "SETUP_FAILED" });
    expect(
      fetchImpl.mock.calls.some(([url]) => String(url).endsWith("/preview")),
    ).toBe(false);
  });

  it.each([
    [401, "UNAUTHORIZED"],
    [403, "ACCOUNT_NOT_ELIGIBLE"],
    [429, "DAILY_QUOTA_EXCEEDED"],
    [503, "SANDBOX_BUSY"],
    [500, "UPSTREAM_ERROR"],
  ] as const)("maps upstream status %s to %s", async (status, code) => {
    const fetchImpl = createFetch([
      jsonResponse({ private: "do not expose" }, status),
    ]);

    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl,
      }).prepareVSCode(),
    ).rejects.toMatchObject({ code });
  });

  it("starts a stopped sandbox, polls it, and runs only fixed setup commands", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: { state: "stopped" } }),
      jsonResponse({ sandbox: { state: "starting" } }),
      jsonResponse({ sandbox: { state: "started" } }),
      jsonResponse({ exitCode: 0, result: "installed" }),
      jsonResponse({ pid: 42 }),
      jsonResponse({ exitCode: 0 }),
      jsonResponse({
        url: "https://preview.example.test/session",
        expiresAt: "2026-12-02T12:00:00.000Z",
      }),
    ]);
    const sleep = vi.fn(async () => undefined);

    const beforeStart = vi.fn();
    await createOpenLabsClient({
      token: "secret-token",
      fetchImpl,
      sleep,
    }).prepareVSCode(beforeStart);

    expect(beforeStart).toHaveBeenCalledOnce();

    expect(
      fetchImpl.mock.calls
        .slice(0, 3)
        .map(([url, init]) => [url, init?.method]),
    ).toEqual([
      ["https://openlabs.live/api/builder-sandbox/v1/sandbox", "GET"],
      ["https://openlabs.live/api/builder-sandbox/v1/sandbox", "POST"],
      ["https://openlabs.live/api/builder-sandbox/v1/sandbox", "GET"],
    ]);
    expect(sleep).toHaveBeenCalledOnce();
    const install = JSON.parse(String(fetchImpl.mock.calls[3][1]?.body));
    const start = JSON.parse(String(fetchImpl.mock.calls[4][1]?.body));
    expect(install.command).toContain("code-server-4.146.0-linux-amd64");
    expect(start).toMatchObject({ background: true });
    expect(start.command).toContain("--bind-addr 0.0.0.0:8080 --auth none");
    expect(start.command).toContain("/tmp/openlabs-workspace");
    expect(start.command).toContain("mkdir -p '/tmp/openlabs-workspace'");
    expect(start.command).toContain('readlink "/proc/$listener_pid/cwd"');
    expect(start.command).toContain('kill "$listener_pid"');
    expect(start.command).toContain(
      "export HOME='/tmp/openlabs-workspace/.home'",
    );
    expect(start.command).toContain(
      '"workbench.colorTheme":"Default Dark Modern"',
    );
    expect(start.command).toContain('"editorCursor.foreground":"#FF5C00"');
    expect(start.command).toContain(".code-server-config-v3");
  });

  it("treats a start conflict as an in-progress sandbox", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: null }),
      jsonResponse({ message: "already starting" }, 409),
      jsonResponse({ sandbox: { state: "started" } }),
      ...startedResponses().slice(1),
    ]);

    const releaseStartLimit = vi.fn();
    const beforeStart = vi.fn(() => releaseStartLimit);
    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl,
        sleep: async () => undefined,
      }).prepareVSCode(beforeStart),
    ).resolves.toMatchObject({ url: expect.stringMatching(/^https:/) });
    expect(beforeStart).toHaveBeenCalledOnce();
    expect(releaseStartLimit).toHaveBeenCalledOnce();
  });

  it("waits for a starting sandbox without reserving another launch attempt", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: { state: "starting" } }),
      jsonResponse({ sandbox: { state: "started" } }),
      ...startedResponses().slice(1),
    ]);
    const beforeStart = vi.fn();

    await createOpenLabsClient({
      token: "secret-token",
      fetchImpl,
      sleep: async () => undefined,
    }).prepareVSCode(beforeStart);

    expect(beforeStart).not.toHaveBeenCalled();
    expect(
      fetchImpl.mock.calls
        .slice(0, 2)
        .map(([url, init]) => [url, init?.method]),
    ).toEqual([
      ["https://openlabs.live/api/builder-sandbox/v1/sandbox", "GET"],
      ["https://openlabs.live/api/builder-sandbox/v1/sandbox", "GET"],
    ]);
  });

  it("rejects malformed status payloads and bounded start timeouts", async () => {
    const malformed = createFetch([jsonResponse({ sandbox: { status: 12 } })]);
    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl: malformed,
      }).prepareVSCode(),
    ).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });

    const stopped = Array.from({ length: 22 }, () =>
      jsonResponse({ sandbox: { state: "starting" } }),
    );
    const timeoutFetch = createFetch(stopped);
    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl: timeoutFetch,
        sleep: async () => undefined,
      }).prepareVSCode(),
    ).rejects.toMatchObject({ code: "START_TIMEOUT" });
  });

  it("deduplicates concurrent preparation in one client", async () => {
    const fetchImpl = createFetch(startedResponses());
    const client = createOpenLabsClient({ token: "secret-token", fetchImpl });

    const [first, second] = await Promise.all([
      client.prepareVSCode(),
      client.prepareVSCode(),
    ]);

    expect(first).toEqual(second);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it("rejects malformed foreground and background exec responses", async () => {
    const malformedInstall = createFetch([
      jsonResponse({ sandbox: { state: "started" } }),
      jsonResponse({}),
    ]);
    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl: malformedInstall,
      }).prepareVSCode(),
    ).rejects.toMatchObject({ code: "SETUP_FAILED" });

    const malformedStart = createFetch([
      jsonResponse({ sandbox: { state: "started" } }),
      jsonResponse({ exitCode: 0 }),
      jsonResponse({}),
    ]);
    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl: malformedStart,
      }).prepareVSCode(),
    ).rejects.toMatchObject({ code: "SETUP_FAILED" });
  });

  it("uses safe errors that never echo upstream bodies", () => {
    const error = new OpenLabsError("UPSTREAM_ERROR", 502);
    expect(error.message).toBe("OpenLabs request failed");
    expect(error.message).not.toContain("secret");
  });
});
