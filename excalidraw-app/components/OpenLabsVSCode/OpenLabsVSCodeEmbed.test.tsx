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
  it("ignores a preview response that arrives after a stopped event", async () => {
    let finish!: (value: Response) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<OpenLabsVSCodeEmbed element={element} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    act(() => window.dispatchEvent(new Event("openlabs-sandbox-stopped")));
    await act(async () =>
      finish(response({ url: "https://preview.example.test/stale" })),
    );
    expect(screen.queryByTitle("OpenLabs VS Code")).not.toBeInTheDocument();
    expect(screen.getByText(/sandbox stopped/i)).toBeInTheDocument();
  });
  it("waits before retrying a rate limited request", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(response({ authorized: true }))
        .mockResolvedValueOnce(
          response(
            { error: { code: "RATE_LIMITED", message: "Too many requests" } },
            429,
          ),
        ),
    );
    render(<OpenLabsVSCodeEmbed element={element} />);
    expect(
      await screen.findByRole("button", { name: /秒后重试/ }),
    ).toBeDisabled();
  });

  it("does not offer immediate retries when daily quota is explicitly exhausted", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(response({ authorized: true }))
        .mockResolvedValueOnce(
          response(
            {
              error: {
                code: "DAILY_QUOTA_EXCEEDED",
                message: "Quota exhausted",
              },
            },
            429,
          ),
        ),
    );
    render(<OpenLabsVSCodeEmbed element={element} />);
    await screen.findByText(/今日沙箱额度已用尽/);
    expect(
      screen.queryByRole("button", { name: /retry/i }),
    ).not.toBeInTheDocument();
  });
  it("loads a fresh preview using only the same-origin endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response({
        url: "https://preview.example.test/session",
        expiresAt: "2026-12-02T12:00:00.000Z",
      }),
    );
    fetchMock
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockResolvedValueOnce(
        response({
          url: "https://preview.example.test/session",
          expiresAt: "2026-12-02T12:00:00.000Z",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<OpenLabsVSCodeEmbed element={element} />);

    expect(screen.getByRole("status")).toHaveTextContent("VS Code");
    expect(screen.getByRole("status")).toHaveTextContent("正在准备编辑器");
    expect(
      screen.queryByRole("link", { name: "新窗口打开" }),
    ).not.toBeInTheDocument();
    const iframe = await screen.findByTitle("OpenLabs VS Code");
    expect(screen.getByRole("status")).toHaveTextContent("正在加载编辑器页面");
    expect(iframe).toHaveAttribute("aria-busy", "true");
    fireEvent.load(iframe);
    expect(iframe).toHaveAttribute("aria-busy", "false");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("VS Code")).toBeInTheDocument();
    const standalone = screen.getByRole("link", { name: "新窗口打开" });
    expect(standalone).toHaveAttribute(
      "href",
      "https://preview.example.test/session",
    );
    expect(standalone).toHaveAttribute("target", "_blank");
    expect(standalone).toHaveAttribute("rel", "noopener noreferrer");
    expect(iframe).toHaveAttribute(
      "src",
      "https://preview.example.test/session",
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "/api/access",
      expect.objectContaining({ method: "GET" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/sandbox",
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty("headers");
  });

  it("asks for an access code before requesting a sandbox", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ error: { code: "UNAUTHORIZED" } }, 401));
    vi.stubGlobal("fetch", fetchMock);

    render(<OpenLabsVSCodeEmbed element={element} />);

    expect(await screen.findByLabelText(/access code/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/access",
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("unlocks with the access code before provisioning", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ error: { code: "UNAUTHORIZED" } }, 401))
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockResolvedValueOnce(
        response({
          url: "https://preview.example.test/unlocked",
          expiresAt: "2026-12-02T12:00:00.000Z",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<OpenLabsVSCodeEmbed element={element} />);

    fireEvent.change(await screen.findByLabelText(/access code/i), {
      target: { value: "class-demo-secret" },
    });
    fireEvent.click(screen.getByRole("button", { name: /unlock vs code/i }));

    expect(await screen.findByTitle("OpenLabs VS Code")).toHaveAttribute(
      "src",
      "https://preview.example.test/unlocked",
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/access",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ accessCode: "class-demo-secret" }),
      }),
    );
  });

  it("keeps the element and exposes retry after an API failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockResolvedValueOnce(
        response(
          { error: { code: "SANDBOX_BUSY", message: "Sandbox is busy" } },
          503,
        ),
      )
      .mockResolvedValueOnce(response({ authorized: true }))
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
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("offers retry when the preview iframe expires or fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () =>
        response({
          url: "https://preview.example.test/session",
          expiresAt: "2026-12-02T12:00:00.000Z",
        }),
      ),
    );

    render(<OpenLabsVSCodeEmbed element={element} />);
    expect(
      screen.queryByRole("link", { name: "新窗口打开" }),
    ).not.toBeInTheDocument();
    const iframe = await screen.findByTitle("OpenLabs VS Code");
    const standalone = screen.getByRole("link", { name: "新窗口打开" });
    expect(standalone).toHaveAttribute(
      "href",
      "https://preview.example.test/session",
    );
    expect(standalone).toHaveAttribute("target", "_blank");
    expect(standalone).toHaveAttribute("rel", "noopener noreferrer");
    act(() => {
      iframe.dispatchEvent(new Event("error"));
    });

    expect(
      await screen.findByRole("button", { name: /retry/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await screen.findByTitle("OpenLabs VS Code");
    expect(vi.mocked(fetch).mock.calls[3][1]?.body).toBeUndefined();
  });

  it("removes the standalone link when the sandbox stops", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          response({ url: "https://preview.example.test/session" }),
        ),
    );
    render(<OpenLabsVSCodeEmbed element={element} />);
    await screen.findByRole("link", { name: "新窗口打开" });
    act(() => window.dispatchEvent(new Event("openlabs-sandbox-stopped")));
    expect(
      screen.queryByRole("link", { name: "新窗口打开" }),
    ).not.toBeInTheDocument();
  });

  it("refreshes the preview address from the ready editor without stopping the sandbox", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockResolvedValueOnce(
        response({ url: "https://preview.example.test/old" }),
      )
      .mockResolvedValueOnce(response({ authorized: true }))
      .mockResolvedValueOnce(
        response({ url: "https://preview.example.test/fresh" }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<OpenLabsVSCodeEmbed element={element} />);
    await screen.findByRole("link", { name: "新窗口打开" });
    fireEvent.click(screen.getByRole("button", { name: "重新连接刷新地址" }));
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "新窗口打开" })).toHaveAttribute(
        "href",
        "https://preview.example.test/fresh",
      ),
    );
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/access",
      "/api/sandbox",
      "/api/access",
      "/api/sandbox",
    ]);
    expect(fetchMock.mock.calls[3][1]).toMatchObject({
      body: JSON.stringify({ action: "refresh" }),
    });
    expect(screen.getByText(/控制台.*失败请求地址/)).toBeInTheDocument();
    const iframe = screen.getByTitle("OpenLabs VS Code");
    expect(iframe).toHaveAttribute(
      "sandbox",
      expect.stringContaining("allow-scripts"),
    );

    fireEvent.load(iframe);
    expect(screen.queryByText("正在加载编辑器页面…")).not.toBeInTheDocument();
    // An iframe load can be an error page; recovery remains available.
    expect(
      screen.getByRole("button", { name: "重新连接刷新地址" }),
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
