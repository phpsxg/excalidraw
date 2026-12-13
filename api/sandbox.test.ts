import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenLabsError } from "./_openlabs";
import { createAccessSession } from "./_access";
import handler from "./sandbox";

const SESSION_SECRET = "0123456789abcdef0123456789abcdef";
let requestNumber = Date.now() % 100_000;
const authorizedRequest = (url: string, init: RequestInit = {}) =>
  new Request(url, {
    ...init,
    headers: {
      origin: new URL(url).origin,
      ...init.headers,
      cookie: `openlabs_access=${createAccessSession(SESSION_SECRET)}`,
      "x-real-ip": `203.0.113.${++requestNumber}`,
    },
  });

const mocks = vi.hoisted(() => ({
  prepareVSCode: vi.fn(),
  createOpenLabsClient: vi.fn(),
}));

vi.mock("./_openlabs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./_openlabs")>();
  return {
    ...actual,
    createOpenLabsClient: mocks.createOpenLabsClient,
  };
});

describe("POST /api/sandbox", () => {
  beforeEach(() => {
    vi.stubEnv("OPENLABS_TOKEN", "server-only-token");
    vi.stubEnv("APP_SESSION_SECRET", SESSION_SECRET);
    mocks.prepareVSCode.mockReset();
    mocks.createOpenLabsClient.mockReset();
    mocks.createOpenLabsClient.mockReturnValue({
      prepareVSCode: mocks.prepareVSCode,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects non-POST methods", async () => {
    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", { method: "GET" }),
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("rejects requests without an access session before provisioning", async () => {
    mocks.prepareVSCode.mockResolvedValue({
      url: "https://preview.example.test/session",
      expiresAt: "2026-12-02T12:00:00.000Z",
    });

    const response = await handler.fetch(
      new Request("https://example.test/api/sandbox", { method: "POST" }),
    );

    expect(response.status).toBe(401);
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("rejects an invalid or expired access session", async () => {
    const response = await handler.fetch(
      new Request("https://example.test/api/sandbox", {
        method: "POST",
        headers: {
          cookie: "openlabs_access=not-a-valid-session",
          "x-real-ip": `203.0.113.${++requestNumber}`,
        },
      }),
    );

    expect(response.status).toBe(401);
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("rejects a cross-origin request even with a valid access session", async () => {
    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", {
        method: "POST",
        headers: { origin: "https://attacker.test" },
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("fails closed when the session signing secret is too short", async () => {
    vi.stubEnv("APP_SESSION_SECRET", "weak-secret");

    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", { method: "POST" }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: "CONFIGURATION_ERROR" },
    });
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("reports missing server configuration without exposing credentials", async () => {
    vi.stubEnv("OPENLABS_TOKEN", "");

    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", { method: "POST" }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: "CONFIGURATION_ERROR" },
    });
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("returns only a validated preview URL and expiry", async () => {
    mocks.prepareVSCode.mockResolvedValue({
      url: "https://preview.example.test/session",
      expiresAt: "2026-12-02T12:00:00.000Z",
      internal: "must not leak",
    });

    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", {
        method: "POST",
        body: JSON.stringify({ command: "rm -rf /", port: 9999 }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      url: "https://preview.example.test/session",
      expiresAt: "2026-12-02T12:00:00.000Z",
    });
    expect(mocks.createOpenLabsClient).toHaveBeenCalledWith({
      token: "server-only-token",
    });
  });

  it("routes refresh to preview-only preparation", async () => {
    mocks.prepareVSCode.mockResolvedValue({
      url: "https://preview.example.test/session",
      expiresAt: "2026-12-13T12:00:00Z",
    });
    const result = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", {
        method: "POST",
        body: JSON.stringify({ action: "refresh" }),
      }),
    );
    expect(result.status).toBe(200);
    expect(mocks.prepareVSCode).toHaveBeenCalledWith(undefined, true);
  });
  it("returns safe failure stage and Retry-After", async () => {
    const error = new OpenLabsError("RATE_LIMITED", 429);
    error.stage = "preview";
    error.retryAfter = 120;
    mocks.prepareVSCode.mockRejectedValue(error);
    const result = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", { method: "POST" }),
    );
    expect(result.headers.get("retry-after")).toBe("120");
    expect(await result.json()).toMatchObject({
      error: { stage: "preview", code: "RATE_LIMITED" },
    });
  });

  it.each([
    ["UNAUTHORIZED", 401],
    ["ACCOUNT_NOT_ELIGIBLE", 403],
    ["DAILY_QUOTA_EXCEEDED", 429],
    ["SANDBOX_BUSY", 503],
    ["START_TIMEOUT", 504],
    ["SETUP_FAILED", 502],
    ["UPSTREAM_ERROR", 502],
  ] as const)("maps %s to a stable %s response", async (code, status) => {
    mocks.prepareVSCode.mockRejectedValue(new OpenLabsError(code, status));

    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", { method: "POST" }),
    );
    const body = await response.json();

    expect(response.status).toBe(status);
    expect(body).toEqual({
      error: { code, message: expect.any(String) },
    });
    expect(JSON.stringify(body)).not.toContain("server-only-token");
  });

  it("turns malformed successful client data into UPSTREAM_ERROR", async () => {
    mocks.prepareVSCode.mockResolvedValue({
      url: "",
      expiresAt: "2026-12-02T12:00:00.000Z",
    });

    const response = await handler.fetch(
      authorizedRequest("https://example.test/api/sandbox", { method: "POST" }),
    );

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: "UPSTREAM_ERROR" },
    });
  });

  it("does not derive client options from simultaneous request bodies", async () => {
    mocks.prepareVSCode.mockResolvedValue({
      url: "https://preview.example.test/session",
      expiresAt: "2026-12-02T12:00:00.000Z",
    });

    await Promise.all([
      handler.fetch(
        authorizedRequest("https://example.test/api/sandbox", {
          method: "POST",
          body: JSON.stringify({ sandboxId: "first", command: "first" }),
        }),
      ),
      handler.fetch(
        authorizedRequest("https://example.test/api/sandbox", {
          method: "POST",
          body: JSON.stringify({ sandboxId: "second", command: "second" }),
        }),
      ),
    ]);

    expect(mocks.createOpenLabsClient).toHaveBeenCalledTimes(1);
    expect(mocks.createOpenLabsClient).toHaveBeenCalledWith({
      token: "server-only-token",
    });
    expect(mocks.prepareVSCode).toHaveBeenCalledTimes(1);
  });

  it("rate limits repeated sandbox provisioning from one client", async () => {
    mocks.prepareVSCode.mockImplementation(async (beforeStart?: () => void) => {
      beforeStart?.();
      return {
        url: "https://preview.example.test/session",
        expiresAt: "2026-12-02T12:00:00.000Z",
      };
    });
    const responses: Response[] = [];
    for (let index = 0; index < 4; index++) {
      responses.push(
        await handler.fetch(
          new Request("https://example.test/api/sandbox", {
            method: "POST",
            headers: {
              cookie: `openlabs_access=${createAccessSession(SESSION_SECRET)}`,
              origin: "https://example.test",
              "x-real-ip": "203.0.113.99",
            },
          }),
        ),
      );
    }

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200, 429,
    ]);
  });
});
