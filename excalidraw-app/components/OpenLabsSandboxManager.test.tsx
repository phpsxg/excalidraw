import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { afterEach, describe, expect, it, vi } from "vitest";

import { OPENLABS_SANDBOX_STOPPED_EVENT } from "./OpenLabsSandboxEvents";
import { OpenLabsSandboxManager } from "./OpenLabsSandboxManager";

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenLabsSandboxManager", () => {
  it("uses confirmed prepare results without another upstream status request", async () => {
    const fetchMock = vi.fn(async () =>
      response({ state: "stopped", activeCount: 0 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OpenLabsSandboxManager />);
    await screen.findByRole("button", { name: /sandbox 0\/1/i });
    act(() =>
      window.dispatchEvent(
        new CustomEvent("openlabs-sandbox-status-changed", {
          detail: { prepared: true },
        }),
      ),
    );
    await screen.findByRole("button", { name: /sandbox 1\/1/i });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
  it("does not broadcast a stop from an initial inactive snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response({ state: "stopped", activeCount: 0 })),
    );
    const stopped = vi.fn();
    window.addEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, stopped);
    const rendered = render(<OpenLabsSandboxManager />);
    await screen.findByRole("button", { name: /sandbox 0\/1/i });
    expect(stopped).not.toHaveBeenCalled();
    window.removeEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, stopped);
    rendered.unmount();
  });
  it("shows the current count and confirms before stopping all open sessions", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === "/api/sandbox/stop"
        ? response({ state: "stopped", activeCount: 0 })
        : response({ state: "started", activeCount: 1 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const stoppedEvent = vi.fn();
    window.addEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, stoppedEvent);

    const onManualStop = vi.fn();
    const rendered = render(
      <OpenLabsSandboxManager onManualStop={onManualStop} />,
    );

    expect(
      await screen.findByRole("button", { name: /sandbox 1\/1/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /sandbox 1\/1/i }));
    expect(await screen.findByText("Running")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /stop sandbox/i }));
    expect(
      screen.getByText(/unsaved editor changes may be lost/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /confirm stop/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /sandbox 0\/1/i }),
      ).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/sandbox/stop",
      expect.objectContaining({ method: "POST" }),
    );
    expect(stoppedEvent).toHaveBeenCalledOnce();
    expect(onManualStop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    window.removeEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, stoppedEvent);
    rendered.unmount();
  });
});

it("portals outside the toolbar and dismisses on Escape and outside press", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response({ state: "started", activeCount: 1 })),
  );
  const { container } = render(<OpenLabsSandboxManager />);
  const trigger = await screen.findByRole("button", { name: /sandbox 1\/1/i });
  await act(async () => {
    fireEvent.click(trigger);
  });
  expect(container.contains(screen.getByRole("dialog"))).toBe(false);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => {
    fireEvent.click(trigger);
  });
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("does not signal stopped for an asynchronous stopping result", async () => {
  let stopped = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) =>
      response(
        url === "/api/sandbox/stop"
          ? { state: "stopping", activeCount: 1 }
          : stopped
          ? { state: "stopped", activeCount: 0 }
          : { state: "started", activeCount: 1 },
      ),
    ),
  );
  const event = vi.fn();
  window.addEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, event);
  const onManualStop = vi.fn();
  render(<OpenLabsSandboxManager onManualStop={onManualStop} />);
  fireEvent.click(await screen.findByRole("button", { name: /sandbox 1\/1/i }));
  fireEvent.click(screen.getByRole("button", { name: /stop sandbox/i }));
  fireEvent.click(screen.getByRole("button", { name: /confirm stop/i }));
  await screen.findByText("Stopping");
  expect(event).not.toHaveBeenCalled();
  expect(onManualStop).not.toHaveBeenCalled();
  stopped = true;
  fireEvent.focus(window);
  await waitFor(() => expect(onManualStop).toHaveBeenCalledOnce());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  window.removeEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, event);
});

it("keeps the initial indicator neutral until a confirmed running response", async () => {
  let resolve!: (r: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    ),
  );
  render(<OpenLabsSandboxManager />);
  expect(screen.getByLabelText("Checking sandbox status")).toHaveClass(
    "openlabs-sandbox-manager__indicator",
  );
  expect(screen.queryByText("Stopped")).toBeNull();
  resolve(response({ state: "started", activeCount: 1 }));
  await screen.findByLabelText("Sandbox running");
});
it("reconciles a rate limited stop with fresh stopped status and sends only one stop", async () => {
  let statusCount = 0;
  const fetch = vi.fn(async (url) => {
    if (url === "/api/sandbox/stop") {
      return new Response("{}", {
        status: 429,
        headers: { "retry-after": "30" },
      });
    }
    statusCount++;
    return response({
      state: statusCount > 2 ? "stopped" : "started",
      activeCount: statusCount > 2 ? 0 : 1,
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(<OpenLabsSandboxManager />);
  fireEvent.click(await screen.findByRole("button", { name: /sandbox 1\/1/i }));
  await screen.findByText("Running");
  fireEvent.click(screen.getByRole("button", { name: /stop sandbox/i }));
  const confirm = screen.getByRole("button", { name: /confirm stop/i });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByRole("button", { name: /sandbox 0\/1/i });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  // Refresh discovered the already stopped server without issuing another stop.
  expect(
    fetch.mock.calls.filter(([u]) => u === "/api/sandbox/stop"),
  ).toHaveLength(1);
});

it("ignores a pre-stop status request that resolves after stop", async () => {
  let reads = 0;
  let release!: (r: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      if (url === "/api/sandbox/stop") {
        return response({ state: "stopped", activeCount: 0 });
      }
      if (++reads === 1) {
        return response({ state: "started", activeCount: 1 });
      }
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    }),
  );
  render(<OpenLabsSandboxManager />);
  fireEvent.click(await screen.findByRole("button", { name: /sandbox 1\/1/i }));
  fireEvent.click(screen.getByRole("button", { name: /stop sandbox/i }));
  fireEvent.click(screen.getByRole("button", { name: /confirm stop/i }));
  await screen.findByRole("button", { name: /sandbox 0\/1/i });
  await act(async () => {
    release(response({ state: "started", activeCount: 1 }));
  });
  expect(
    screen.getByRole("button", { name: /sandbox 0\/1/i }),
  ).toBeInTheDocument();
});
