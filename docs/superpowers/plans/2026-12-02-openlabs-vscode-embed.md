# OpenLabs VS Code Embed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a persistent, one-click VS Code embeddable to Excalidraw that securely provisions and reconnects to the student's OpenLabs sandbox through a Vercel Function.

**Architecture:** Store a stable VS Code marker in an ordinary Excalidraw embeddable element, render that marker with an app-level React component, and obtain the expiring iframe URL from a same-origin `POST /api/sandbox` function. The function alone reads `OPENLABS_TOKEN` and idempotently starts the sandbox, installs/starts pinned `code-server`, and returns a fresh preview URL.

**Tech Stack:** TypeScript, React 19, Excalidraw monorepo, Vitest, Testing Library, Vite, Vercel Node.js Web Handler, OpenLabs Builder Sandbox API.

**Spec:** `docs/superpowers/specs/2026-12-02-openlabs-vscode-embed-design.md`

## Global Constraints

- Keep the existing Excalidraw scene serialization format; do not add a new serialized element type.
- Persist only `https://vscode.openlabs.local/`; never persist an expiring preview URL.
- Keep `OPENLABS_TOKEN` server-side and out of client bundles, scene data, source control, error payloads, and logs.
- The browser may call only the same-origin `POST /api/sandbox` endpoint.
- The endpoint accepts no client-provided command, port, path, package version, or credential.
- Use one OpenLabs sandbox and port `8080`; install pinned `code-server` version `4.146.0`.
- Preserve all existing embeddable behavior.
- Do not add Supabase, login, collaboration changes, or product MCP integration.
- Follow repository instructions in `AGENTS.md` and `CLAUDE.md`.
- Run `yarn test:typecheck`, `yarn test:update`, and `yarn build` before completion.

## Review Focus

- A malformed or successful-looking upstream response without `url` must become `UPSTREAM_ERROR`, never an iframe with an undefined source; covered in Task 2 API tests.
- Two simultaneous browser requests must run the same fixed idempotent setup and must not create a second sandbox; covered in Task 1 command-selection tests and Task 2 request tests.
- A preview URL expiring or an iframe failing after initial success must leave the element intact and expose retry; covered in Task 3 component tests.
- Repeated toolbar clicks must create distinct elements while one click creates exactly one element at a visible viewport location; covered in Task 4 toolbar tests.
- Ordinary YouTube/Figma/generic embeds must continue through the default renderer and existing allowlist behavior; covered in Tasks 3 and 4 regression tests.

---

### Task 1: OpenLabs Sandbox Client and Safe Error Model

**Files:**

- Create: `api/_openlabs.ts`
- Test: `api/_openlabs.test.ts`

**Interfaces:**

- Consumes: `fetch`, `OPENLABS_TOKEN`, OpenLabs endpoints under `https://openlabs.live/api/builder-sandbox/v1`.
- Produces:

  - `type SandboxPreview = { url: string; expiresAt: string }`
  - `type ClientErrorCode = "CONFIGURATION_ERROR" | "UNAUTHORIZED" | "ACCOUNT_NOT_ELIGIBLE" | "DAILY_QUOTA_EXCEEDED" | "SANDBOX_BUSY" | "START_TIMEOUT" | "SETUP_FAILED" | "UPSTREAM_ERROR"`
  - `class OpenLabsError extends Error { code: ClientErrorCode; status: number }`
  - `createOpenLabsClient(options: { token: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> }): { prepareVSCode(): Promise<SandboxPreview> }`

- [ ] **Step 1: Write failing tests for fixed endpoint and authorization behavior**

Add tests asserting that the client calls only the fixed Builder Sandbox base URL, sends `Authorization: Bearer <token>` server-side, and never accepts a caller-provided command or port.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `yarn vitest run api/_openlabs.test.ts`  
Expected: FAIL because `api/_openlabs.ts` does not exist.

- [ ] **Step 3: Implement typed request and error helpers**

Implement internal `request(path: string, init?: RequestInit): Promise<unknown>`, strict JSON shape guards, and status mapping: 401 → `UNAUTHORIZED`, 403 → `ACCOUNT_NOT_ELIGIBLE`, 429 → `DAILY_QUOTA_EXCEEDED`, 503 → `SANDBOX_BUSY`, other non-2xx → `UPSTREAM_ERROR`. Do not include response bodies or the token in thrown messages.

- [ ] **Step 4: Add failing lifecycle tests**

Cover an already-running sandbox, a stopped/missing sandbox, 409 while starting, start timeout, malformed status JSON, and two concurrent `prepareVSCode()` calls. Assert that both calls use `POST /sandbox` without machine IDs and use the same fixed setup commands.

- [ ] **Step 5: Implement the idempotent lifecycle**

Implement `prepareVSCode()` to:

1. `GET /sandbox`.
2. `POST /sandbox` when state is not `started`.
3. Poll `GET /sandbox` using the injected `sleep` until started or the bounded timeout.
4. `POST /sandbox/exec` with a fixed shell command that checks for and installs `code-server-4.146.0-linux-amd64` only when missing.
5. `POST /sandbox/exec` with a fixed command that checks port/process state and starts code-server with `--bind-addr 0.0.0.0:8080 --auth none ~` only when absent, using `background: true`.
6. `POST /sandbox/preview` with fixed body `{ "port": 8080 }`.
7. Validate and return `{ url, expiresAt }`.

Deduplicate concurrent preparation in one function instance with a module-scoped in-flight promise and clear it in `finally`.

- [ ] **Step 6: Run the focused tests**

Run: `yarn vitest run api/_openlabs.test.ts`  
Expected: PASS for lifecycle, concurrency, malformed data, status mapping, and secret-redaction tests.

- [ ] **Step 7: Commit**

Commit message: `feat: add OpenLabs sandbox client`

---

### Task 2: Vercel Sandbox Function

**Files:**

- Create: `api/sandbox.ts`
- Test: `api/sandbox.test.ts`
- Modify: `vercel.json`

**Interfaces:**

- Consumes: `createOpenLabsClient({ token })` and `OpenLabsError` from Task 1.
- Produces: a Vercel Web Handler default export with `fetch(request: Request): Promise<Response>` at `POST /api/sandbox`.

- [ ] **Step 1: Write failing handler tests**

Test that non-POST requests return 405 with `Allow: POST`; missing `OPENLABS_TOKEN` returns status 500 and `{ code: "CONFIGURATION_ERROR" }`; success returns only `url` and `expiresAt`; every `OpenLabsError` code maps to a stable client status and JSON body.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `yarn vitest run api/sandbox.test.ts`  
Expected: FAIL because the handler does not exist.

- [ ] **Step 3: Implement the Web Handler**

Export:

```ts
export default {
  async fetch(request: Request): Promise<Response> {
    // implementation
  },
};
```

Read `process.env.OPENLABS_TOKEN` only inside the handler. Return `Response.json()` bodies containing a stable `code` and safe user-facing `message`; never return upstream bodies, commands, headers, or stack traces.

- [ ] **Step 4: Add malformed-success and concurrency request tests**

Assert that a client result without a non-empty HTTPS `url` returns `UPSTREAM_ERROR`, and two simultaneous handler calls do not accept different sandbox identifiers or caller-controlled setup input.

- [ ] **Step 5: Configure the Vercel function**

Add `functions.api/sandbox.ts.maxDuration = 60` to `vercel.json` while preserving existing headers, redirects, rewrites, build command, and output directory.

- [ ] **Step 6: Run focused tests and configuration validation**

Run: `yarn vitest run api/_openlabs.test.ts api/sandbox.test.ts`  
Expected: PASS.  
Run: `node -e "JSON.parse(require('fs').readFileSync('vercel.json','utf8')); console.log('valid')"`  
Expected: `valid`.

- [ ] **Step 7: Commit**

Commit message: `feat: add sandbox provisioning endpoint`

---

### Task 3: Persistent Marker and VS Code Renderer

**Files:**

- Modify: `packages/element/src/embeddable.ts`
- Modify: `packages/element/src/index.ts`
- Create: `excalidraw-app/components/OpenLabsVSCode/constants.ts`
- Create: `excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.tsx`
- Create: `excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.scss`
- Test: `excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.test.tsx`
- Test: `packages/element/tests/embeddable.test.ts`

**Interfaces:**

- Consumes: the stable marker and same-origin `POST /api/sandbox`.
- Produces:

  - `OPENLABS_VSCODE_LINK = "https://vscode.openlabs.local/"`
  - `isOpenLabsVSCodeElement(element: NonDeleted<ExcalidrawEmbeddableElement>): boolean`
  - `OpenLabsVSCodeEmbed({ element }: { element: NonDeleted<ExcalidrawEmbeddableElement> }): JSX.Element`

- [ ] **Step 1: Add failing allowlist and marker tests**

Extend embeddable tests to assert that the exact marker is accepted, neighboring untrusted hosts are rejected, and existing YouTube/Figma cases are unchanged.

- [ ] **Step 2: Run the marker test and verify failure**

Run: `yarn vitest run packages/element/tests/embeddable.test.ts`  
Expected: FAIL because `vscode.openlabs.local` is not allowed.

- [ ] **Step 3: Add the marker to embeddable validation**

Export the marker constant from the element package and add only `vscode.openlabs.local` to the relevant allowlist. Keep the existing sandbox policy for all other domains unchanged.

- [ ] **Step 4: Write failing renderer state tests**

Mock `fetch` and test:

- loading text before the request completes;
- successful iframe rendering from a valid HTTPS `url`;
- iframe `src` is held in component state and never written to the element;
- typed error copy for configuration, eligibility, quota, capacity, timeout, and generic failures;
- retry issues a new request without adding or mutating an element;
- iframe load failure returns to a retryable state;
- remounting fetches a fresh URL.

- [ ] **Step 5: Implement the renderer**

Use an abortable `fetch("/api/sandbox", { method: "POST" })`. Ignore state updates after unmount. Render a status panel until ready, then an iframe sized to the element container. On failure, preserve the element and show a retry button.

- [ ] **Step 6: Run renderer and marker tests**

Run: `yarn vitest run packages/element/tests/embeddable.test.ts excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.test.tsx`  
Expected: PASS, including ordinary-embed regressions and retry/remount behavior.

- [ ] **Step 7: Commit**

Commit message: `feat: render persistent OpenLabs VS Code embeds`

---

### Task 4: Toolbar Button and Element Creation

**Files:**

- Modify: `packages/excalidraw/components/Toolbar.tsx`
- Modify: `packages/excalidraw/components/MobileToolbar.tsx`
- Modify: `packages/excalidraw/components/icons.tsx`
- Modify: `packages/excalidraw/components/App.tsx`
- Modify: `packages/excalidraw/locales/en.json`
- Test: `packages/excalidraw/tests/openlabsVscode.test.tsx`

**Interfaces:**

- Consumes: `OPENLABS_VSCODE_LINK`, existing `newEmbeddableElement`, viewport/scene state, and scene insertion paths.
- Produces: `App.insertOpenLabsVSCodeElement(): void` and toolbar buttons with `data-testid="toolbar-openlabs-vscode"`.

- [ ] **Step 1: Write failing toolbar tests**

Test that the desktop toolbar and compact/mobile extra-tools menu expose **VS Code**, one click adds exactly one `embeddable` with the stable marker, the element is approximately `960 × 600`, its center lies in the visible viewport, and repeated clicks create distinct IDs.

- [ ] **Step 2: Run the toolbar test and verify failure**

Run: `yarn vitest run packages/excalidraw/tests/openlabsVscode.test.tsx`  
Expected: FAIL because the button and insertion method do not exist.

- [ ] **Step 3: Implement the insertion method**

Add `insertOpenLabsVSCodeElement(): void` to the App class. Construct an ordinary embeddable with the stable marker, position it in the current viewport using current scroll and zoom, insert it through the normal scene mutation path, select it, and capture the update for undo/history and local persistence.

- [ ] **Step 4: Add the toolbar controls**

Add a VS Code icon and localized label. Wire both desktop and compact/mobile controls directly to `app.insertOpenLabsVSCodeElement()`. Respect view mode and existing tool-disabled behavior.

- [ ] **Step 5: Add persistence and regression assertions**

Extend the test to serialize/restore the scene and assert the element remains an ordinary embeddable carrying only the stable marker. Assert the existing embeddable tool still works.

- [ ] **Step 6: Run toolbar and related editor tests**

Run: `yarn vitest run packages/excalidraw/tests/openlabsVscode.test.tsx packages/excalidraw/tests/embeddable.test.tsx packages/excalidraw/tests/data/restore.test.ts`  
Expected: PASS.

- [ ] **Step 7: Commit**

Commit message: `feat: add VS Code toolbar element`

---

### Task 5: App Integration

**Files:**

- Modify: `excalidraw-app/App.tsx`
- Test: `excalidraw-app/App.openlabsVscode.test.tsx`

**Interfaces:**

- Consumes: `isOpenLabsVSCodeElement`, `OpenLabsVSCodeEmbed`, and Excalidraw's `renderEmbeddable` prop.
- Produces: an application-level `renderEmbeddable` callback that returns the custom component only for the stable VS Code marker and `null` for every other embeddable.

- [ ] **Step 1: Write failing integration tests**

Render the application with a VS Code marker and a normal embeddable. Assert the marker uses `OpenLabsVSCodeEmbed`, while the normal element remains on the default renderer path. Assert no `OPENLABS_TOKEN` string or value appears in rendered markup or requested client headers.

- [ ] **Step 2: Run the integration test and verify failure**

Run: `yarn vitest run excalidraw-app/App.openlabsVscode.test.tsx`  
Expected: FAIL because the app does not provide `renderEmbeddable`.

- [ ] **Step 3: Implement the app renderer callback**

Add a memoized `renderEmbeddable` callback to `ExcalidrawWrapper` and pass it to `<Excalidraw>`. Return `<OpenLabsVSCodeEmbed element={element} />` only for the stable marker; return `null` otherwise.

- [ ] **Step 4: Run app and embed integration tests**

Run: `yarn vitest run excalidraw-app/App.openlabsVscode.test.tsx excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.test.tsx packages/excalidraw/tests/openlabsVscode.test.tsx`  
Expected: PASS.

- [ ] **Step 5: Commit**

Commit message: `feat: connect VS Code embed to Excalidraw app`

---

### Task 6: Task Log, Full Verification, and Deployment Readiness

**Files:**

- Create: `docs/ai-builder-l1-task-log.md`
- Modify: `AGENTS.md`
- Modify if required by verified build behavior: `vercel.json`

**Interfaces:**

- Consumes: all prior tasks and the approved spec.
- Produces: submission documentation, recorded project rules, and a branch that passes repository checks.

- [ ] **Step 1: Write the task log**

Record the original goal, constraints, acceptance criteria, the approved architecture, files changed, test evidence, review feedback, known Vercel registration blocker, and the final manual acceptance checklist. Do not include secrets or preview URLs.

- [ ] **Step 2: Record durable repository rules**

Add a focused AI Builder section to `AGENTS.md`: never expose `OPENLABS_TOKEN`; never persist preview URLs; keep sandbox commands fixed server-side; preserve default embeds; run focused tests before full checks.

- [ ] **Step 3: Run formatting and focused tests**

Run: `yarn fix`  
Expected: exit 0.  
Run: `yarn vitest run api/_openlabs.test.ts api/sandbox.test.ts packages/element/tests/embeddable.test.ts excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.test.tsx packages/excalidraw/tests/openlabsVscode.test.tsx excalidraw-app/App.openlabsVscode.test.tsx`  
Expected: all PASS.

- [ ] **Step 4: Run repository-required verification**

Run: `yarn test:typecheck`  
Expected: exit 0.  
Run: `yarn test:update --run` if the script accepts the extra flag; otherwise `yarn test:update`.  
Expected: exit 0 with no unintended snapshot changes.  
Run: `yarn build`  
Expected: exit 0 and `excalidraw-app/build` produced.

- [ ] **Step 5: Perform secret and persistence checks**

Run repository searches for `plk_`, `OPENLABS_TOKEN`, and preview-host patterns. Expected: no token values; `OPENLABS_TOKEN` appears only in server code and documentation; no generated preview URL is stored in fixtures or snapshots.

- [ ] **Step 6: Update the task log with actual evidence**

Replace planned verification statements with exact commands and observed outcomes. Keep the Vercel deployment and live sandbox acceptance explicitly marked as pending until the user's Vercel registration is approved and the server-side environment variable is configured.

- [ ] **Step 7: Commit**

Commit message: `docs: add AI Builder L1 task log`

- [ ] **Step 8: Final branch review**

Review the complete diff against the spec, verify no unrelated upstream files changed, and confirm the branch is ready to push/merge and deploy when Vercel access is available.
