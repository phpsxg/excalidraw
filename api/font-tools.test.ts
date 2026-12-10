import { describe, it, expect, vi } from "vitest";

import { validateFontBytes, validateFontName } from "./_font-tools";
vi.mock("./_board-core", () => ({ redis: vi.fn() }));
describe("font uploads", () => {
  it("requires a bounded font binary with a recognized signature", () => {
    expect(() => validateFontBytes(Buffer.from("malicious"))).toThrow();
    expect(() => validateFontBytes(Buffer.from("wOF2"))).toThrow();
    const bytes = Buffer.alloc(128);
    bytes.write("wOF2");
    expect(() => validateFontBytes(bytes)).not.toThrow();
    expect(() => validateFontBytes(Buffer.alloc(1024 * 1024 + 1))).toThrow();
  });
  it("rejects unsafe names and versions", () => {
    expect(() => validateFontName("../bad")).toThrow();
    expect(() => validateFontName("Sprig-0.1")).not.toThrow();
  });
});
