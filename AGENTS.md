# Guidelines

- For new DOM/browser API usage, use `app.ownerDocument` and `app.ownerWindow` instead of globals; without `app`, derive them from the mounted node's `ownerDocument` and its `defaultView`.
- When overriding properties of an existing type, prefer `Merge<Base, Overrides>` from `@excalidraw/common/utility-types` over `Omit<Base, keyof Overrides> & Overrides`.

# Crowdin (translations)

Crowdin is the source of truth for `packages/excalidraw/locales/*.json` (except `en.json`). The GitHub integration reads `en.json` from `master` (Crowdin branch `master`, hence `-b master` on every CLI command) and pushes translations to `l10n_master`; edits committed straight to locale files are overwritten on its next sync.

Workflow for changing translations:

1. Check out `l10n_master` and pull. Older locale files would be imported as extra translations and can override translators' newer fixes.
2. Edit the locale JSON files; keep `{{placeholders}}` and tags intact.
3. Upload each edited language: `crowdin upload translations -b master -l <lang> --import-eq-suggestions --preserve-hierarchy`.
   - `--preserve-hierarchy` is required: without it the CLI looks for `en.json` at the root of the Crowdin branch and fails ("Source file … does not exist"), even though `--dryrun` passes.
   - `-l` takes one language (repeated flags keep only the last); without it, every language is uploaded.
   - `--import-eq-suggestions` keeps translations identical to the English source (key names like `Ctrl`, `Tab`, product names); otherwise Crowdin skips them as untranslated.
   - Uploads land as unapproved suggestions. A string with an approved translation keeps exporting the approved one, so changing an approved translation also needs an approval (Crowdin editor, or the API: add the translation, then `POST /approvals`).
4. Sync back: `crowdin download -b master` in the same checkout. The output matches the integration's files byte for byte, so its next sync finds nothing to push.
5. Check `git diff`: the edited files should match your edits exactly (a mismatch means Crowdin still exports another translation). Commit and push to `l10n_master`; CI recomputes `percentages.json`.

# AI Builder L1 — OpenLabs VS Code

- Never expose `OPENLABS_TOKEN` in client code, scene data, logs, fixtures, screenshots, or error payloads. Read it only in the server-side sandbox handler.
- Persist only the stable OpenLabs VS Code marker. Keep expiring preview URLs in transient component state and request a new one after mount, refresh, or retry.
- Keep every sandbox command, port, path, and code-server version fixed server-side. Do not accept caller-provided setup input.
- Require a valid signed access session before provisioning; keep `APP_ACCESS_CODE` and `APP_SESSION_SECRET` server-side and never include them in client code or responses.
- Keep sandbox endpoints same-origin and rate-limited. Document when rate limits are per-instance and best-effort rather than globally persistent.
- Return `null` from the custom renderer for non-OpenLabs embeds so the existing renderer, sandbox policy, and allowlist behavior remain unchanged.
- Run the focused OpenLabs API, component, element, toolbar, and app tests before the repository-wide typecheck, update tests, and build.
