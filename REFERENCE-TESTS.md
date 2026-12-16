# Owned original reference tests

These2 original test files belong to document-editor because their imported source modules match this repository’s exact captured blobs. Current implementation files and assertions are unchanged. Import and proven fixture/resource URL locators are ported to this repository; no cross-repository private source imports or compatibility path shims are added.

Mechanical source-test baseline `9895b6b819947e9e9a8a01bcad747d96214c7f97`; merge `fab353672bb0404c8794eb26033850d4c438b0dc`. Private phase44 preserves earlier paths, explicit copy boundaries and source-to-result commit/ref maps. The locator-normalized complete AST is unchanged, not just selected assertions.

Run `npm run test:reference`. This is Node unit/reference qualification of the retained domain modules, not browser/worker/kernel/renderer/storage/authentication/human-agent acceptance. Current app hosting/build and shared-operation integration gates remain separately open.

Captured baseline and current port: 6 pass, 0 fail, 0 cancelled, 0 skipped across 6 reported Node subtests. Top-level assertion-only files count as one reported Node subtest, not individual assertions.

## Native report and migration checks

Use Node 22, the WebOS Runtime repository with its app-builder dependencies
installed, and Python with Playwright Chromium. In Bash, set `RUNTIME` to the
Runtime checkout and run these commands from the Document Editor directory.

```bash
npm ci --ignore-scripts --no-audit --no-fund
node --test tests/*.test.mjs tests/reference/*.test.mjs
node "$RUNTIME/active-system/tools/app-builder/build.mjs" \
  <(printf '{"source":"%s/..","output":"%s/node_modules/.qa","apps":["document-editor"]}' "$PWD" "$PWD")
python -B tests/format_browser.py node_modules/.qa
```

The browser test intercepts requests and loads the compiled app, fonts and
PDF generator. An in-memory guest host provides only synthetic reports.
Desktop and touch-emulated phone runs exercise legacy Save As, replacement
cancellation, Word filename rejection, PDF output and damaged-file recovery.

## Conditional guest saves

Set `STORAGE` to a WebOS Storage checkout that provides revision-aware
temporary files. After building as above, run the browser regression.

```bash
python -B tests/revision_browser.py node_modules/.qa "$STORAGE/active-system/storage/browser"
```

The test imports the real temporary file and mirror modules into an offline
Chromium fixture. Synthetic reports exercise two normal saves, replacement
with identical and different bytes, rename back to the original name, missing
files, a swap between stat and write, stale launch metadata, retry, older
dirty buffers without revision metadata and recovery under a different name.
