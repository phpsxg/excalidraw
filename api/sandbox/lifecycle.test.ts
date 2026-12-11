import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAccessSession } from "../_access";

import statusHandler from "./status";
import stopHandler from "./stop";

const SESSION_SECRET = "0123456789abcdef0123456789abcdef";

const authorizedRequest = (
  url: string,
  method: string,
  ip = "198.51.100.199",
  origin = new URL(url).origin,
) =>
  new Request(url, {
    method,
    headers: {
      origin,
      cookie: `openlabs_access=${createAccessSession(SESSION_SECRET)}`,
      "x-real-ip": ip,
    },
  });

const mocks = vi.hoisted(() => ({
  createOpenLabsClient: vi.fn(),
  getSandboxStatus: vi.fn(),
  stopSandbox: vi.fn(),
}));

vi.mock("../_openlabs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../_openlabs")>();
  return {
    ...actual,
    createOpenLabsClient: mocks.createOpenLabsClient,
  };
});

describe("OpenLabs sandbox lifecycle routes", () => {
  beforeEach(() => {
    vi.stubEnv("OPENLABS_TOKEN", "server-only-token");
    vi.stubEnv("APP_SESSION_SECRET", SESSION_SECRET);
    mocks.createOpenLabsClient.mockReset().mockReturnValue({
      getSandboxStatus: mocks.getSandboxStatus,
      stopSandbox: mocks.stopSandbox,
    });
    mocks.getSandboxStatus.mockReset().mockResolvedValue({
      state: "started",
      activeCount: 1,
    });
    mocks.stopSandbox.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns the one account sandbox status without starting it", async () => {
    const response = await statusHandler.fetch(
      authorizedRequest("https://example.test/api/sandbox/status", "GET"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "started", activeCount: 1 });
    expect(mocks.getSandboxStatus).toHaveBeenCalledOnce();
    expect(mocks.stopSandbox).not.toHaveBeenCalled();
  });

  it("does not call OpenLabs for an unauthorized status request", async () => {
    const response = await statusHandler.fetch(
      new Request("https://example.test/api/sandbox/status", {
        method: "GET",
        headers: { origin: "https://example.test" },
      }),
    );

    expect(response.status).toBe(401);
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("rate-limits status polling independently of launch attempts", async () => {
    const responses: Response[] = [];
    for (let index = 0; index < 61; index++) {
      responses.push(
        await statusHandler.fetch(
          authorizedRequest(
            "https://example.test/api/sandbox/status",
            "GET",
            "198.51.100.198",
          ),
        ),
      );
    }

    expect(
      responses.slice(0, 60).every((response) => response.status === 200),
    ).toBe(true);
    expect(responses[60].status).toBe(429);
    expect(responses[60].headers.get("retry-after")).toBeTruthy();
  });

  it("stops the sandbox then returns its current status", async () => {
    mocks.getSandboxStatus
      .mockResolvedValueOnce({ state: "started", activeCount: 1 })
      .mockResolvedValue({
        state: "stopped",
        activeCount: 0,
      });

    const response = await stopHandler.fetch(
      authorizedRequest("https://example.test/api/sandbox/stop", "POST"),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ state: "stopped", activeCount: 0 });
    expect(mocks.stopSandbox).toHaveBeenCalledOnce();
    expect(mocks.getSandboxStatus).toHaveBeenCalledTimes(2);
  });

  it.each([
    { state: "stopped", activeCount: 0 },
    { state: null, activeCount: 0 },
    { state: "stopping", activeCount: 1 },
  ])("does not stop an inactive or stopping sandbox: %j", async (status) => {
    mocks.getSandboxStatus.mockResolvedValue(status);
    for (let i = 0; i < 5; i++) {
      const response = await stopHandler.fetch(
        authorizedRequest(
          "https://example.test/api/sandbox/stop",
          "POST",
          `inactive-${String(status.state)}`,
        ),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(status);
    }
    expect(mocks.stopSandbox).not.toHaveBeenCalled();
  });
  it("returns stopped status even after the stop quota is exhausted", async () => {
    const req = () =>
      authorizedRequest(
        "https://example.test/api/sandbox/stop",
        "POST",
        "exhausted-then-stopped",
      );
    for (let i = 0; i < 3; i++) {
      expect((await stopHandler.fetch(req())).status).toBe(200);
    }
    expect((await stopHandler.fetch(req())).status).toBe(429);
    mocks.getSandboxStatus.mockResolvedValue({
      state: "stopped",
      activeCount: 0,
    });
    expect((await stopHandler.fetch(req())).status).toBe(200);
    expect(mocks.stopSandbox).toHaveBeenCalledTimes(3);
  });
  it("coalesces overlapping authorized stop operations", async () => {
    let finish!: () => void;
    mocks.stopSandbox.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = stopHandler.fetch(
      authorizedRequest(
        "https://example.test/api/sandbox/stop",
        "POST",
        "parallel-stop",
      ),
    );
    await vi.waitFor(() => expect(mocks.stopSandbox).toHaveBeenCalledOnce());
    const second = stopHandler.fetch(
      authorizedRequest(
        "https://example.test/api/sandbox/stop",
        "POST",
        "parallel-stop",
      ),
    );
    await Promise.resolve();
    finish();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(mocks.stopSandbox).toHaveBeenCalledOnce();
  });
  it("does not leak raw upstream failures", async () => {
    mocks.getSandboxStatus.mockRejectedValue(
      new Error("server-only-token private upstream response"),
    );
    const response = await stopHandler.fetch(
      authorizedRequest(
        "https://example.test/api/sandbox/stop",
        "POST",
        "safe-failure",
      ),
    );
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(
      /server-only-token|private upstream/,
    );
    expect(mocks.stopSandbox).not.toHaveBeenCalled();
  });

  it("rejects cross-origin stop requests before calling OpenLabs", async () => {
    const response = await stopHandler.fetch(
      authorizedRequest(
        "https://example.test/api/sandbox/stop",
        "POST",
        "198.51.100.197",
        "https://attacker.test",
      ),
    );

    expect(response.status).toBe(403);
    expect(mocks.createOpenLabsClient).not.toHaveBeenCalled();
  });

  it("rate-limits stop operations separately", async () => {
    const responses: Response[] = [];
    for (let index = 0; index < 4; index++) {
      responses.push(
        await stopHandler.fetch(
          authorizedRequest(
            "https://example.test/api/sandbox/stop",
            "POST",
            "198.51.100.196",
          ),
        ),
      );
    }

    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200, 429,
    ]);
    expect(mocks.stopSandbox).toHaveBeenCalledTimes(3);
  });
});
