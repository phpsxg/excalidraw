# AI Builder L1 — OpenLabs VS Code Embed Task Log

Date: 2026-12-02

## Goal

Extend Excalidraw with a one-click **OpenLabs VS Code** canvas element. The element must be movable and resizable, run a real `code-server` instance inside the learner's existing OpenLabs sandbox, reconnect after a page refresh, and keep the OpenLabs token out of the browser and repository.

## Approved architecture

- Store an ordinary Excalidraw `embeddable` with the stable marker `https://vscode.openlabs.local/`.
- Render only that marker with the app-level `renderEmbeddable` callback; return `null` for every ordinary embed so Excalidraw's default renderer is preserved.
- Let the browser call only same-origin `POST /api/sandbox`.
- Read `OPENLABS_TOKEN` only in the Vercel Function.
- Reuse one OpenLabs sandbox, install pinned `code-server` 4.146.0 idempotently, bind it to port 8080, and request a fresh preview URL for each mount/retry.
- Never serialize the expiring preview URL into scene data.

The detailed design and execution plan are in:

- `docs/superpowers/specs/2026-12-02-openlabs-vscode-embed-design.md`
- `docs/superpowers/plans/2026-12-02-openlabs-vscode-embed.md`

## Security and product constraints

- No token value is stored in source control, browser headers, scene data, UI errors, or logs.
- API callers cannot supply a command, port, package version, path, machine ID, or credential.
- Sandbox setup commands are fixed server-side.
- Preview URLs remain transient component state.
- YouTube, Figma, Google Drive, and generic embeds retain the existing renderer and allowlist behavior.
- The deployed whiteboard can consume the learner's single sandbox and daily quota; access to the deployment should therefore be treated as access to the sandbox session.

## Implementation summary

- `api/_openlabs.ts` — typed OpenLabs client, lifecycle polling, fixed idempotent setup, validation, safe errors, same-instance concurrent request deduplication, and a writable `/tmp/openlabs-workspace` with a private writable code-server home. Existing servers started in `/home` are migrated on the next provision request, and stale preview `folder=/home` parameters are replaced with the writable workspace path.
- `api/sandbox.ts` — POST-only Vercel Web Handler with server-only configuration and stable JSON responses.
- `packages/element/src/embeddable.ts` — stable marker and exact hostname allowlist entry.
- `excalidraw-app/components/OpenLabsVSCode/` — loading, ready, failure, retry, abort, and iframe-failure UI.
- `packages/excalidraw/components/App.tsx` — centered 960×600 ordinary embeddable insertion and selection/history capture.
- Desktop and mobile toolbars — localized OpenLabs VS Code action and icon.
- `excalidraw-app/App.tsx` — custom rendering only for the stable marker.
- `excalidraw-app/components/AppThemeToggle.tsx` — a visible light/dark toggle in the top-right UI; first load remains light and the existing theme hook persists the choice locally.
- New code-server homes default to `Default Dark Modern` with an orange editor caret, giving the Windows system pointer a dark editor surface for stronger contrast.
- `vercel.json` — 60-second function duration for sandbox preparation.

## Test-driven evidence

- API/client: 23 tests cover fixed origin/auth, error mapping, stopped/running sandbox lifecycle, 409 start conflict, bounded timeout, malformed data, fixed commands, deduplication, POST-only behavior, ignored request bodies, and response filtering.
- Marker/component: 25 tests cover exact allowlisting, ordinary embed regression, same-origin provisioning, retry, iframe failure, and abort on unmount.
- Toolbar/app integration: 4 tests cover one element per click, distinct repeated elements, centered placement, selection, view-mode gating, custom marker routing, default renderer fallback, and absence of client token headers.
- Baseline TypeScript check passed before implementation.
- Focused suites and TypeScript checks passed after each implementation task.

## Deployment state

- Vercel registration: completed by the user.
- GitHub synchronization: pending final verification.
- Vercel project import and production deployment: pending final verification and GitHub synchronization.
- `OPENLABS_TOKEN`: must be configured as a server-side Vercel environment variable by the user; it must never be pasted into chat.
- `APP_ACCESS_CODE`: required server-side access code (at least 16 characters); share it privately with intended reviewers.
- `APP_SESSION_SECRET`: required server-side signing secret (at least 32 characters); use a newly generated random value and keep it private.
- The access code creates an eight-hour, host-only, HttpOnly, Secure, SameSite=Strict cookie. Access-code attempts are limited to 5 per 15 minutes and sandbox requests to 3 per 10 minutes per Vercel function instance. The in-memory limits are best-effort across serverless instances; use a shared rate-limit store or Vercel Firewall for sustained public traffic.
- Set Vercel Deployment Protection to **Standard Protection** for the production domain after configuring the access gate. Keep preview deployments protected. The production page remains viewable, but only visitors with the access code can create the sandbox session.

## Final verification evidence

- `yarn fix` — passed after removing two unnecessary string escapes reported by ESLint.
- `vitest run api/_openlabs.test.ts api/sandbox.test.ts packages/element/tests/embeddable.test.ts excalidraw-app/components/OpenLabsVSCode/OpenLabsVSCodeEmbed.test.tsx packages/excalidraw/tests/openlabsVscode.test.tsx excalidraw-app/App.openlabsVscode.test.tsx` — 6 files and 52 tests passed.
- `yarn test:typecheck` — passed in 16.62 seconds.
- `yarn test:update --run` — 165 files passed; 2,997 tests passed, 47 skipped, and 1 existing todo; no snapshot changes were produced.
- `yarn build` — passed in 27.82 seconds and produced `excalidraw-app/build/index.html`.
- Secret scan for `plk_` token-shaped values — no matches outside ignored dependencies/build output.
- `OPENLABS_TOKEN` name scan — occurrences are limited to the server handler, tests, and security/deployment documentation; no credential value is present.
- Preview persistence scan — preview URLs occur only as synthetic `.test` values in tests and one specification example; production scene code stores only the stable marker.
- `git diff --check` — passed.

## Manual acceptance checklist

After production deployment and server-side token configuration:

- [ ] Open the production URL and click **OpenLabs VS Code** in the desktop toolbar or **More tools → OpenLabs VS Code** on compact layouts.
- [ ] Confirm exactly one 960×600 VS Code element appears and can be moved/resized.
- [ ] In the terminal, create `hello.py` and run it successfully.
- [ ] Start a long-running process and confirm `Ctrl+C` stops it.
- [ ] Refresh the whiteboard and confirm the element reconnects with `hello.py` still present.
- [ ] Confirm ordinary YouTube/Figma/generic embeds still render normally.
- [ ] Verify the top-right theme toggle switches the page between light and dark and remembers the choice after refresh.
- [ ] Confirm browser DevTools and saved scene data contain no `OPENLABS_TOKEN` or OpenLabs bearer credential.

## Review notes

- Review follow-up added function-instance request deduplication, strict exec response validation, a visible desktop toolbar button, and an undo/redo regression test.
- Enable deployment access protection before configuring the sandbox token. An unprotected deployment would allow visitors to open the shared sandbox terminal.
- No changes were made to Excalidraw's serialized element schema.
- No OAuth or account registration is used; access is gated by a shared access code.
- Live sandbox acceptance cannot be truthfully marked complete until the Vercel environment variable is configured and the production flow is exercised.

## Sandbox management extension — 2026-12-04

- Discovery confirmed the OpenLabs account token exposes one `/sandbox` status; an unauthenticated `OPTIONS` probe confirmed `POST /sandbox/stop` is an accepted method without invoking it.
- Added a protected same-origin status API and manual stop API, plus a top-right Sandbox manager showing `0/1` or `1/1`.
- Stop uses a two-step confirmation warning that active VS Code sessions disconnect and unsaved editor changes may be lost. An open embed switches to a stopped screen and offers reconnect.
- Moved the existing three-per-ten-minute launch limiter to the point immediately before a start request. Reusing `started` and polling `starting`/`stopping` do not use launch attempts; a `409` race refunds the reserved attempt. Status has a separate 60/10-minute guard and stop has a separate 3/10-minute guard.
- Added explicit Vercel function durations for status (15 seconds) and stop (60 seconds).
- Added the design and implementation records at `docs/superpowers/specs/2026-12-04-openlabs-sandbox-management-design.md` and `docs/superpowers/plans/2026-12-04-openlabs-sandbox-management.md`.
- Verification: focused tests pass (59 tests); TypeScript, ESLint with zero warnings, Prettier and the production build pass. The complete suite passed 3,023 tests; two loading-timeout cases passed when rerun alone.
