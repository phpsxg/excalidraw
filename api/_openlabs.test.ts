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
  it("uses only the fixed API origin and server-side bearer token", async () => {
    const fetchImpl = createFetch(startedResponses());

    await createOpenLabsClient({
      token: "secret-token",
      fetchImpl,
    }).prepareVSCode();

    expect(fetchImpl).toHaveBeenCalledTimes(4);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(String(url)).toMatch(
        /^https:\/\/openlabs\.live\/api\/builder-sandbox\/v1\/sandbox/,
      );
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer secret-token",
      );
    }
    expect(JSON.parse(String(fetchImpl.mock.calls[3][1]?.body))).toEqual({
      port: 8080,
    });
  });

  it("overrides a stale code-server folder with the writable workspace", async () => {
    const responses = startedResponses();
    responses[3] = jsonResponse({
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
      jsonResponse({
        url: "https://preview.example.test/session",
        expiresAt: "2026-12-02T12:00:00.000Z",
      }),
    ]);
    const sleep = vi.fn(async () => undefined);

    await createOpenLabsClient({
      token: "secret-token",
      fetchImpl,
      sleep,
    }).prepareVSCode();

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
    expect(start.command).toContain(".code-server-config-v2");
  });

  it("treats a start conflict as an in-progress sandbox", async () => {
    const fetchImpl = createFetch([
      jsonResponse({ sandbox: null }),
      jsonResponse({ message: "already starting" }, 409),
      jsonResponse({ sandbox: { state: "started" } }),
      ...startedResponses().slice(1),
    ]);

    await expect(
      createOpenLabsClient({
        token: "secret-token",
        fetchImpl,
        sleep: async () => undefined,
      }).prepareVSCode(),
    ).resolves.toMatchObject({ url: expect.stringMatching(/^https:/) });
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
    expect(fetchImpl).toHaveBeenCalledTimes(4);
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

