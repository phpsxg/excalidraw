import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ExcalidrawEmbeddableElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { OpenLabsVSCodeEmbed } from "./OpenLabsVSCodeEmbed";

const element = {
  id: "openlabs-vscode",
  type: "embeddable",
  link: "https://vscode.openlabs.local/",
} as NonDeleted<ExcalidrawEmbeddableElement>;

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenLabsVSCodeEmbed", () => {
  it("loads a fresh preview using only the same-origin endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response({
        url: "https://preview.example.test/session",
        expiresAt: "2026-12-02T12:00:00.000Z",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<OpenLabsVSCodeEmbed element={element} />);

    expect(screen.getByRole("status")).toHaveTextContent(/preparing/i);
    const iframe = await screen.findByTitle("OpenLabs VS Code");
    expect(iframe).toHaveAttribute(
      "src",
      "https://preview.example.test/session",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/sandbox",
      expect.objectContaining({
        method: "POST",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty("headers");
  });

  it("keeps the element and exposes retry after an API failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        response(
          { error: { code: "SANDBOX_BUSY", message: "Sandbox is busy" } },
          503,
        ),
      )
      .mockResolvedValueOnce(
        response({
          url: "https://preview.example.test/retry",
          expiresAt: "2026-12-02T12:00:00.000Z",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<OpenLabsVSCodeEmbed element={element} />);

    expect(await screen.findByText("Sandbox is busy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByTitle("OpenLabs VS Code")).toHaveAttribute(
      "src",
      "https://preview.example.test/retry",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("offers retry when the preview iframe expires or fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        response({
          url: "https://preview.example.test/session",
          expiresAt: "2026-12-02T12:00:00.000Z",
        }),
      ),
    );

    render(<OpenLabsVSCodeEmbed element={element} />);
    const iframe = await screen.findByTitle("OpenLabs VS Code");
    act(() => {
      iframe.dispatchEvent(new Event("error"));
    });

    expect(
      await screen.findByRole("button", { name: /retry/i }),
    ).toBeInTheDocument();
  });

  it("aborts provisioning when unmounted", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url, init) => {
        signal = init?.signal;
        return new Promise(() => undefined);
      }),
    );

    const rendered = render(<OpenLabsVSCodeEmbed element={element} />);
    await waitFor(() => expect(signal).toBeDefined());
    rendered.unmount();

    expect(signal?.aborted).toBe(true);
  });
});
