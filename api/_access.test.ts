import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import handler from "./access";
import { createAccessSession, verifyAccessSession } from "./_access";

const sessionSecret = "0123456789abcdef0123456789abcdef";
const makeRequest = (input: {
  method: string;
  body?: unknown;
  cookie?: string;
  ip?: string;
  origin?: string;
}) =>
  new Request("https://example.test/api/access", {
    method: input.method,
    headers: {
      ...(input.body ? { "content-type": "application/json" } : {}),
      ...(input.cookie ? { cookie: input.cookie } : {}),
      ...(input.ip ? { "x-real-ip": input.ip } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
    },
    ...(input.body ? { body: JSON.stringify(input.body) } : {}),
  });

describe("access session", () => {
  beforeEach(() => {
    vi.stubEnv("APP_ACCESS_CODE", "course-demo-access-code");
    vi.stubEnv("APP_SESSION_SECRET", sessionSecret);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("issues an HttpOnly session after validating the access code", async () => {
    const response = await handler.fetch(
      makeRequest({
        method: "POST",
        body: { accessCode: "course-demo-access-code" },
        ip: "198.51.100.10",
        origin: "https://example.test",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ authorized: true });
    expect(response.headers.get("set-cookie")).toMatch(
      /openlabs_access=.*; Max-Age=28800; Path=\/api; HttpOnly; Secure; SameSite=Strict/i,
    );
  });

  it("rejects an invalid access code without issuing a session", async () => {
    const response = await handler.fetch(
      makeRequest({
        method: "POST",
        body: { accessCode: "incorrect" },
        ip: "198.51.100.11",
        origin: "https://example.test",
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("fails closed when either access secret is missing or too short", async () => {
    vi.stubEnv("APP_ACCESS_CODE", "short");
    const response = await handler.fetch(
      makeRequest({ method: "GET", ip: "198.51.100.14" }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: "CONFIGURATION_ERROR" },
    });
  });

  it("recognizes a valid session and rejects a modified or expired one", () => {
    const now = Date.now();
    const session = createAccessSession(sessionSecret, now);

    expect(verifyAccessSession(session, sessionSecret, now)).toBe(true);
    expect(verifyAccessSession(`${session}x`, sessionSecret, now)).toBe(false);
    expect(
      verifyAccessSession(session, sessionSecret, now + 8 * 60 * 60 * 1000),
    ).toBe(false);
  });

  it("reports session status without exposing the configured code", async () => {
    const session = createAccessSession(sessionSecret);
    const response = await handler.fetch(
      makeRequest({ method: "GET", cookie: `openlabs_access=${session}` }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ authorized: true });
  });

  it("rejects cross-origin code submissions", async () => {
    const response = await handler.fetch(
      makeRequest({
        method: "POST",
        body: { accessCode: "course-demo-access-code" },
        ip: "198.51.100.12",
        origin: "https://attacker.test",
      }),
    );

    expect(response.status).toBe(403);
  });

  it("rate limits repeated access-code attempts per client IP", async () => {
    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        handler.fetch(
          makeRequest({
            method: "POST",
            body: { accessCode: "wrong" },
            ip: "198.51.100.13",
            origin: "https://example.test",
          }),
        ),
      ),
    );

    expect(responses.at(-1)?.status).toBe(429);
  });
});
