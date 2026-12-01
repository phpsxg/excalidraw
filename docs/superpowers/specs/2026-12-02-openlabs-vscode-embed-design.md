# AI Builder L1: Runnable VS Code in Excalidraw

Date: 2026-12-02  
Repository: `phpsxg/excalidraw`  
Feature branch: `ai-builder-l1`

## 1. Outcome

Add a **VS Code** button to the Excalidraw toolbar. One click places a movable and resizable VS Code element on the canvas. The element loads a real `code-server` instance running in the student's OpenLabs sandbox, supports file creation and terminal commands, survives page refresh, and reconnects with the sandbox files intact.

The completed submission consists of:

1. The GitHub repository and feature branch.
2. A Vercel deployment URL.
3. A task log describing the brief, implementation, review feedback, verification, and recorded rules.

## 2. Acceptance Criteria

The implementation is complete when all of the following pass:

1. Opening the deployed URL shows Excalidraw with a visible **VS Code** toolbar button.
2. Clicking the button places an interactive VS Code element on the board within 30 seconds under normal sandbox availability.
3. The element can be moved and resized like other Excalidraw elements.
4. In VS Code, creating `hello.py` with `print("hello")` and running `python3 hello.py` prints `hello`.
5. A long-running command such as `python3 -m http.server 9000` starts and stops with `Ctrl+C`.
6. After refreshing the page, the VS Code element remains on the board, reconnects, and shows the same sandbox files.
7. The OpenLabs token never appears in browser code, repository content, board data, client-visible error messages, or logs.

## 3. Scope

### Included

- Excalidraw toolbar integration.
- A persistent VS Code embeddable element.
- A custom embeddable renderer with loading, error, and retry states.
- A same-origin Vercel serverless endpoint.
- OpenLabs sandbox lifecycle management.
- Idempotent `code-server` installation and startup.
- Unit, component, API, build, and manual acceptance verification.
- A task log and operational notes.

### Excluded

- Product-level MCP integration.
- Multi-user collaboration changes.
- A new authentication system.
- Supabase or other databases.
- Sharing the temporary VS Code preview URL.
- Supporting multiple independent sandboxes per user.

## 4. Architecture

### 4.1 Persistent canvas element

The VS Code item uses Excalidraw's existing embeddable element schema. Its `link` stores a stable marker:

```text
https://vscode.openlabs.local/
```

The temporary OpenLabs preview URL is never written to the element. This preserves the current scene serialization format and allows normal local-storage persistence, movement, resizing, duplication, deletion, and restoration.

The marker host is added to Excalidraw's embeddable validation allowlist. Ordinary embeds keep their existing behavior.

### 4.2 Toolbar integration

A dedicated **VS Code** button is added to the desktop toolbar and the compact/mobile extra-tools menu. Selecting it immediately creates one embeddable element centered in the current viewport with an initial size of approximately `960 × 600`.

The implementation uses existing Excalidraw element creation and scene update paths. It does not add a new serialized element type.

### 4.3 Custom renderer

The application supplies Excalidraw's `renderEmbeddable` callback. For ordinary embeds it returns `null`, preserving the default iframe renderer. For the stable VS Code marker it renders an `OpenLabsVSCodeEmbed` component.

The component:

1. Calls `POST /api/sandbox` when mounted.
2. Shows a loading state while the sandbox is prepared.
3. Loads the returned preview URL in an iframe.
4. Shows a typed error message and retry action on failure.
5. Requests a new preview URL after a page refresh, explicit retry, or iframe load failure.

Preview URLs are held only in component memory.

### 4.4 Same-origin backend

The Vercel project serves both:

- `https://<project>.vercel.app/` - Excalidraw.
- `https://<project>.vercel.app/api/sandbox` - the serverless sandbox endpoint.

The browser never calls OpenLabs directly. The endpoint reads `OPENLABS_TOKEN` from Vercel's server-side environment and calls:

```text
https://openlabs.live/api/builder-sandbox/v1
```

### 4.5 Sandbox preparation

The endpoint performs this idempotent sequence:

1. Validate that `OPENLABS_TOKEN` is configured.
2. Read the current sandbox status and daily usage.
3. Start or resume the sandbox when required.
4. Poll until the sandbox reaches `started`, within a bounded timeout.
5. Check whether the pinned `code-server` binary is already installed.
6. Download and extract it only when missing.
7. Check whether `code-server` is already listening on port 8080.
8. Start it in the background only when not running.
9. Request and return a fresh one-hour preview URL for port 8080.

The implementation pins the assignment's tested `code-server` version unless the release is unavailable, in which case the failure is reported rather than silently changing versions.

## 5. API Contract

### Request

```http
POST /api/sandbox
Content-Type: application/json
```

No client credential or user-supplied command is accepted.

### Success

```json
{
  "url": "https://temporary-preview.example",
  "expiresAt": "2026-12-02T12:00:00.000Z"
}
```

### Errors

The endpoint maps upstream failures to stable client codes:

- `CONFIGURATION_ERROR`: server token is absent.
- `UNAUTHORIZED`: OpenLabs rejected the token.
- `ACCOUNT_NOT_ELIGIBLE`: the account is not enabled for the sandbox.
- `DAILY_QUOTA_EXCEEDED`: the three-hour daily allowance is exhausted.
- `SANDBOX_BUSY`: platform capacity is temporarily unavailable.
- `START_TIMEOUT`: the sandbox did not become ready in time.
- `SETUP_FAILED`: installation or startup failed.
- `UPSTREAM_ERROR`: any other OpenLabs failure.

Responses do not contain the token, authorization headers, raw upstream bodies, or shell command output that may contain sensitive values.

## 6. Security

- `OPENLABS_TOKEN` exists only in local server-side development configuration and Vercel environment variables.
- No `VITE_`, `NEXT_PUBLIC_`, or other client-exposed prefix is used.
- The endpoint accepts only `POST`.
- The endpoint runs fixed commands; the browser cannot supply shell text, ports, paths, or package versions.
- Error logging redacts authorization headers and avoids logging environment variables.
- The iframe receives only the temporary signed preview URL.
- The UI does not expose a copy/share action for the preview URL.
- `code-server --auth none` is used because the OpenLabs preview credential provides temporary access, as required by the assignment.
- The task log records that anyone with the deployed whiteboard can consume the student's single sandbox and daily quota.

## 7. Failure Handling

The VS Code element stays on the canvas during failures. Its renderer displays:

- A configuration message when the server token is absent.
- A sign-in/account eligibility message for 401/403 responses.
- The next reset guidance for quota exhaustion.
- A retryable capacity message for 503 responses.
- A retry action for network, setup, iframe, and timeout failures.

Retries create a new preview URL and reuse the same sandbox and files. They do not create additional canvas elements.

## 8. Testing

### Unit tests

- Stable marker recognition.
- Ordinary embeddable links remain unchanged.
- OpenLabs response parsing and error mapping.
- Redaction and safe client error responses.
- Idempotent setup command selection.

### Component tests

- The toolbar button creates one centered embeddable.
- The element stores the stable marker, not a preview URL.
- Loading, ready, failure, and retry states render correctly.
- Remounting requests a fresh preview URL.
- Other embeddables continue using the default renderer.

### API tests

Mock the OpenLabs API and cover:

- Already-running sandbox and code-server.
- Stopped sandbox requiring resume.
- First-time `code-server` installation.
- 401, 403, 429, 503, malformed responses, command failure, and timeout.
- Missing `OPENLABS_TOKEN`.
- Rejection of non-POST methods.

### Repository verification

Run the repository-required checks:

```text
yarn test:typecheck
yarn test:update
yarn build
```

Run focused tests first during development and the full required checks before completion.

### Manual acceptance

After deployment:

1. Click **VS Code** and time readiness.
2. Create and run `hello.py`.
3. Start and interrupt a long-running Python server.
4. Move and resize the element.
5. Refresh and confirm element restoration.
6. Reopen VS Code and confirm file persistence.
7. Inspect browser sources and network requests to confirm the token is absent.

## 9. Delivery and Deployment

Implementation is committed to `ai-builder-l1` and then merged or fast-forwarded to the repository's deployment branch after verification.

Vercel deployment remains blocked until the account registration review succeeds. Once available:

1. Import `phpsxg/excalidraw`.
2. Add `OPENLABS_TOKEN` as a server-side environment variable.
3. Redeploy.
4. Run the complete manual acceptance flow.
5. Record the repository URL, deployment URL, verification evidence, and any review corrections in the task log.

No alternative hosting provider is treated as satisfying the assignment's required `vercel.app` deliverable.
