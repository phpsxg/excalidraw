# OpenLabs Sandbox Management Design

Date: 2026-12-04 Repository: `phpsxg/excalidraw` Branch: `ai-builder-l1`

## Goal

Let the course user inspect the one account-level OpenLabs Sandbox, stop it on demand, and reconnect VS Code without counting refreshes or in-progress starts as new launch attempts.

## Findings

- The current Builder Sandbox integration returns one account-level `/sandbox` state; it does not enumerate multiple sandboxes.
- A safe unauthenticated `OPTIONS` probe confirmed `/sandbox/stop` allows `POST`. No stop request was sent during discovery.
- OpenLabs advertises idle stop. The app will keep that as a platform behavior and add explicit stop.
- The app currently rate-limits every `POST /api/sandbox` request. This wrongly counts reuse and refresh while a sandbox is starting.

## Design

1. Add a protected, same-origin status endpoint that reads `/sandbox` and reports `{ state, activeCount }`, where `activeCount` is `1` for `started` or `starting`, otherwise `0`. The supported scope is one sandbox per configured account token, so the UI shows `0/1` or `1/1`.
2. Add a protected, same-origin stop endpoint that calls OpenLabs `POST /sandbox/stop`. Keep `OPENLABS_TOKEN` exclusively on the server.
3. Keep `POST /api/sandbox` as the VS Code preparation route. Read upstream state before applying the existing 3-per-10-minute per-IP launch limiter. Reuse `started` sandboxes without consuming the launch limiter. Poll `starting` sandboxes without issuing another start request or consuming the launch limiter. Reserve one launch attempt immediately before issuing a start request for a stopped/missing sandbox; refund it if OpenLabs returns `409` because another request already started it.
4. Add a toolbar Sandbox manager with refresh, current `0/1` or `1/1` status, and a two-step stop confirmation. Stopping warns that connected VS Code sessions disconnect; files already saved in the sandbox remain there.
5. Broadcast a same-page stop event so any embedded VS Code instance displays a stopped state with a reconnect action.

## Security and limits

- Reuse the existing signed access cookie and exact same-origin check for status and stop.
- Never send the OpenLabs token or raw upstream response to the browser.
- Status reads do not use the launch limiter; status reads have a separate 60-per-10-minute per-IP guard. Stop has a separate 3-per-10-minute per-IP guard. All in-memory limits are per-instance and best-effort.
- A concurrent start conflict releases its reserved launch attempt when OpenLabs returns `409`.

## Acceptance

- Status reports the single account-level sandbox as `0/1` or `1/1`.
- Stop is available independently of whether a VS Code embed is on the canvas.
- A started sandbox is reused without consuming launch quota.
- Refreshing during `starting` only polls; it does not call OpenLabs `POST /sandbox` or consume launch quota.
- A stopped/missing sandbox launch consumes one launch attempt; the existing fourth actual attempt within ten minutes is rate-limited.
- Existing access validation and token isolation remain intact.
