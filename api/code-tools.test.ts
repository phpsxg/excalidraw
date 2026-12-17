import { afterEach, expect, it, vi } from "vitest";

import { executeCodeTool } from "./_code-tools";

it("reports only allowlisted remote failure reasons", async () => {
  process.env.OPENLABS_TOKEN = "test-only-token";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        exitCode: 0,
        result: JSON.stringify({ __openlabsFailure: "EDITOR_IPC_UNAVAILABLE" }),
      }),
    ),
  );
  await expect(
    executeCodeTool("code_open", { path: "fib.py" }),
  ).rejects.toMatchObject({
    code: "EXEC_SCRIPT_FAILED",
    reason: "EDITOR_IPC_UNAVAILABLE",
  });
});

it("reads the documented sandbox result field", async () => {
  process.env.OPENLABS_TOKEN = "test-only-token";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ exitCode: 0, result: JSON.stringify({ written: true }) }),
    ),
  );
  await expect(
    executeCodeTool("code_write", { path: "fib.py", content: "print(1)" }),
  ).resolves.toEqual({ written: true });
});
it("keeps HTTP failures distinct without leaking upstream bodies", async () => {
  process.env.OPENLABS_TOKEN = "test-only-token";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("private-upstream-text", { status: 429 })),
  );
  await expect(executeCodeTool("machine_status", {})).rejects.toMatchObject({
    code: "EXEC_HTTP",
    httpStatus: 429,
    message: "EXEC_HTTP",
  });
});

afterEach(() => vi.unstubAllGlobals());

it("samples cgroup CPU when cpu.max has no quota", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "openlabs-cpu-")).replaceAll(
    "\\",
    "/",
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init) => {
      const { command } = JSON.parse(init.body);
      const source = Buffer.from(
        command.match(/'([A-Za-z0-9+/=]+)'/)[1],
        "base64",
      )
        .toString()
        .replace("/tmp/openlabs-workspace", dir)
        .replace("/sys/fs/cgroup", dir)
        .replace("/proc/self/cgroup", `${dir}/membership`);
      const result = execFileSync(
        "python",
        ["-c", `import os; os.sched_getaffinity=lambda pid: {0,1}\n${source}`],
        { encoding: "utf8" },
      );
      return Response.json({ exitCode: 0, result });
    }),
  );
  try {
    writeFileSync(join(dir, "membership"), "0::/\n");
    writeFileSync(join(dir, "cpu.max"), "max 100000\n");
    writeFileSync(join(dir, "cpu.stat"), "usage_usec 1000\n");
    await expect(executeCodeTool("machine_status", {})).resolves.toEqual({
      available: true,
      cpuPercent: 0,
      busy: false,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("rejects traversal before contacting the sandbox", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  await expect(
    executeCodeTool("code_write", { path: "../escape", content: "x" }),
  ).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
it("fails closed when CPU metrics are unavailable", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ exitCode: 1, stdout: "" })),
      ),
  );
  await expect(
    executeCodeTool("code_run", { command: "echo hello" }),
  ).rejects.toThrow();
});
it("uses a fixed endpoint and base64-encodes file contents", async () => {
  process.env.OPENLABS_TOKEN = "test-only-token";
  const request = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ exitCode: 0, stdout: "{}" })),
    );
  vi.stubGlobal("fetch", request);
  await executeCodeTool("code_write", {
    path: "demo.py",
    content: "print('hello')",
  });
  expect(request.mock.calls[0][0]).toBe(
    "https://openlabs.live/api/builder-sandbox/v1/sandbox/exec",
  );
  expect(request.mock.calls[0][1].body).not.toContain("print('hello')");
});

it("executes the generated remote writer without interpolating shell content", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const directory = mkdtempSync(join(tmpdir(), "openlabs-code-test-"));
  process.env.OPENLABS_TOKEN = "test-only-token";
  const content = "quotes '\"; $(touch should-not-execute)\n你好";
  const request = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ exitCode: 0, stdout: "{}" })),
    );
  vi.stubGlobal("fetch", request);
  try {
    await executeCodeTool("code_write", { path: "nested/demo.txt", content });
    const command = JSON.parse(request.mock.calls[0][1].body).command;
    const encoded = command.match(/'([A-Za-z0-9+/=]+)'/)[1];
    const python = Buffer.from(encoded, "base64")
      .toString()
      .replaceAll("/tmp/openlabs-workspace", directory.replaceAll("\\", "/"));
    execFileSync("python", [
      "-c",
      (process.platform === "win32" ? "import os; os.O_NOFOLLOW=0\n" : "") +
        python,
    ]);
    expect(readFileSync(join(directory, "nested/demo.txt"), "utf8")).toBe(
      content,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("rejects a symlinked workspace parent inside the remote boundary", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, symlinkSync, rmSync, existsSync } =
    await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const directory = mkdtempSync(join(tmpdir(), "openlabs-symlink-test-"));
  const root = join(directory, "workspace");
  const outside = join(directory, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  symlinkSync(outside, join(root, "linked"), "junction");
  process.env.OPENLABS_TOKEN = "test-only-token";
  const request = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ exitCode: 0, stdout: "{}" })),
    );
  vi.stubGlobal("fetch", request);
  try {
    await executeCodeTool("code_write", {
      path: "linked/escape.txt",
      content: "escape",
    });
    const encoded = JSON.parse(request.mock.calls[0][1].body).command.match(
      /'([A-Za-z0-9+/=]+)'/,
    )[1];
    const python = Buffer.from(encoded, "base64")
      .toString()
      .replaceAll("/tmp/openlabs-workspace", root.replaceAll("\\", "/"));
    const rejected = execFileSync("python", ["-c", python], {
      encoding: "utf8",
    });
    // Windows junctions may be rejected by the resolved-path boundary instead.
    expect(["UNSAFE_SYMLINK", "INVALID_PATH"]).toContain(
      JSON.parse(rejected).__openlabsFailure,
    );
    expect(existsSync(join(outside, "escape.txt"))).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
