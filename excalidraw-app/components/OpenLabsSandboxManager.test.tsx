import { fireEvent, render, screen, waitFor } from "@testing-library/react";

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
  it("shows the current count and confirms before stopping all open sessions", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url === "/api/sandbox/stop"
        ? response({ state: "stopped", activeCount: 0 })
        : response({ state: "started", activeCount: 1 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const stoppedEvent = vi.fn();
    window.addEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, stoppedEvent);

    const rendered = render(<OpenLabsSandboxManager />);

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

    window.removeEventListener(OPENLABS_SANDBOX_STOPPED_EVENT, stoppedEvent);
    rendered.unmount();
  });
});
