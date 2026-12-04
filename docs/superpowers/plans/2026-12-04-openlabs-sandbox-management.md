# OpenLabs Sandbox Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add one-account Sandbox status and manual stop controls while charging the launch limiter only for actual stopped-to-starting attempts.

**Architecture:** Extend the server-side OpenLabs client with state and stop operations, protect same-origin status/stop routes, and pass a lazy rate-limit callback into VS Code preparation. Add a small toolbar manager and a same-page event for reflecting stop in an open embed.

**Tech Stack:** TypeScript, React, Vercel Web Handler, OpenLabs Builder Sandbox API, Excalidraw.

**Spec:** `docs/superpowers/specs/2026-12-04-openlabs-sandbox-management-design.md`

## Global Constraints

- Manage one account-level sandbox and report only `0/1` or `1/1`.
- Keep the OpenLabs token server-side and omit raw upstream bodies from responses.
- Require the existing signed access session and exact same-origin validation on status and stop.
- Status reads and `starting` polls do not consume launch quota.
- Keep launch quota at 3 actual start attempts per 10 minutes per client IP.
- Limit status reads separately to 60 requests per 10 minutes per IP and stop requests to 3 per 10 minutes per IP.

## Review Focus

- A refresh while status is `starting` must poll only; it must not issue a second POST start request.
- A status query of a started sandbox must not consume launch quota.
- A concurrent start conflict must stay a safe `409` handling path without exposing upstream data.
- Stop must be callable without an embed and must notify any local open embed.
- An unauthorized or cross-origin status/stop request must not reach OpenLabs.

---

### Task 1: OpenLabs lifecycle client and deferred launch limiting

**Files:**

- Modify: `api/_openlabs.ts`
- Modify: `api/sandbox.ts`
- Modify: `api/_openlabs.test.ts`
- Modify: `api/sandbox.test.ts`

**Interfaces:**

- `getSandboxStatus(): Promise<{ state: string | null; activeCount: 0 | 1 }>`
- `stopSandbox(): Promise<void>`
- `prepareVSCode(beforeStart?: () => void): Promise<SandboxPreview>`
- A `409` start conflict refunds the reserved launch attempt.

- [ ] Refactor state parsing so status can be returned without provisioning.
- [ ] Add server-side `POST /sandbox/stop` and accept empty/204 stop responses.
- [ ] Wait on `starting`; invoke `beforeStart` only before a real start POST.
- [ ] Keep in-flight preparation deduplication.
- [ ] Refactor `/api/sandbox` so the 3/10-minute limiter is called from `beforeStart` and returns `Retry-After` on rejection.

### Task 2: Protected status and stop routes

**Files:**

- Create: `api/_sandbox.ts`
- Create: `api/sandbox/status.ts`
- Create: `api/sandbox/stop.ts`

**Interfaces:**

- `authorizeSandboxRequest(request): { token: string } | { response: Response }`
- `GET /api/sandbox/status` returns `{ state, activeCount }`.
- `POST /api/sandbox/stop` returns `{ state, activeCount }` after issuing stop.

- [ ] Extract shared session, origin, server-secret, and token validation.
- [ ] Implement GET-only status with `cache-control: no-store`.
- [ ] Implement POST-only stop with `cache-control: no-store`.
- [ ] Map errors to safe client codes and messages.

### Task 3: Toolbar Sandbox manager and stopped embed state

**Files:**

- Create: `excalidraw-app/components/OpenLabsSandboxManager.tsx`
- Create: `excalidraw-app/components/OpenLabsSandboxManager.scss`
- Modify: `excalidraw-app/App.tsx`
- Modify: `excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.tsx`
- Modify: `excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.scss`

- [ ] Add an accessible toolbar status button displaying `0/1` or `1/1`.
- [ ] Load status on mount and when the manager opens; provide manual refresh.
- [ ] Add a two-step stop confirmation and notify the user that open VS Code disconnects.
- [ ] Dispatch a same-origin-page event after stop; make embedded VS Code show stopped state and retry.
- [ ] Keep error text safe and provide an unlock prompt state when access is missing.

### Task 4: Repository verification and review

- [ ] Run focused OpenLabs API and component suites per `AGENTS.md`.
- [ ] Run typecheck and lint for changed TypeScript files.
- [ ] Inspect `git diff` to confirm pre-existing user changes remain intact.
