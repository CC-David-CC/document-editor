# Document Editor

This app bundles open-source Tiptap and stores editable `.codidoc` reports in
My files. A signed-in account uses a version-checked browser and server
mirror. Guest files last only in the current tab. Reports use Codi document
JSON. When opening a legacy Codi `.doc` report, **Save As** suggests a
`.codidoc` copy in the same folder. The original stays intact, and replacing
an existing copy requires confirmation. Use WordCraft for Word `.docx`
files. Convert binary Word `.doc` files to `.docx` before opening them in
WordCraft. Export PDF creates a separate file in My files. Preview PDF opens
the independent PDF Viewer. Images are embedded in the report. The PDF generator supports basic
report content and reports unsupported features or characters instead of
silently claiming a faithful export. It is not a Word-compatible layout engine.

## First minute

Start typing on the page or choose **Open from My files** (**Open** on a
phone). You can open a saved Codi report or import a UTF-8 `.txt` file. If
the file is still on your device, upload it in Files first. The filename
label shows whether the destination lasts only in this tab. Change the
filename and press **Save** or **Ctrl+S** (**Command+S** on Mac). A guest
who needs to keep a report can download it from Files before closing the tab.

Import turns each text line into a paragraph. Blank lines and literal markup
are preserved. The editor suggests a new `.codidoc` file in the same folder.
The original `.txt` stays untouched. Import accepts at most 1 MiB and 10,000
lines. An invalid encoding, binary control character or oversized file leaves
the current report available. Ordinary Word documents do not use the Codi
report format.

On a phone, Bold, Italic, Underline, Undo and Redo are always in the first
row. Tap **More** for headings, lists, links, tables, images and page breaks.
Scroll the tools vertically and tap **Less** to return to the quick controls.
Unavailable history and table operations dim. Close a PDF preview to return
to the same report and your edits. The title bar and accessible window name
follow the file you open or save. Older desktops may require selecting the
open report from the Document Editor icon.

## Files and formatting

Use **Choose save folder** (**Folder** on a phone) to select the destination.
A bare name keeps the current folder. A path such as `Documents/Tide report`
uses that folder in My files. Save adds `.codidoc` to names without an
extension. If a document fails to open, the current report and unsaved
changes stay available. Saving first writes to browser storage. Signed-in
reports then synchronize with the server. Replacing another report asks
for confirmation. A changed or removed report requires reopening or saving
a copy. PDF export captures the document and destination at the start and
reports if later edits were left out.

For guest reports, Save checks the original file identity and revision as well
as the contents. If Files moves, deletes or replaces the original, even with
identical bytes, your edits remain in the window. Enter a new report name
and choose **Save As**. An older restored draft that lacks the original file
identity also needs a separate name.

Use the Image button to choose a PNG, JPEG, or WebP already in My files.
The image's filename must match its file signature; mismatches are rejected
before changing the report. Images are also decoded before insertion, but the
signature check is not a complete integrity or malware scan. Previously saved
reports are not automatically repaired.
The My files image chooser rejects animated PNG and WebP rather than silently
flattening them to a still image. Pasted HTML is rejected as a whole with a
notice if it contains a remote, missing, unsupported, animated, or over-4-MiB
image, or invalid base64 or a mismatched PNG/JPEG signature. Upload a supported
image to My files and use Image instead.
Embedded PNG and JPEG may be pasted; ordinary text paste still works. Other
clipboard formats and images already in saved reports are not comprehensively
checked; PDF output is a static document.

Run `npm ci --ignore-scripts` from this repository before
building. The bundled pdfmake Roboto fonts are distributed under the Apache
License 2.0; see ROBOTO-LICENSE.txt and the dependency license notices.

If a local report conflicts with the server while saving, the editor directs you to resolve the copies in Files and keeps further edits marked unsaved.

If the report or insertion point changes while an image is being loaded, insertion is cancelled so it cannot appear in the wrong place; choose it again. An image with conflicting copies must first be resolved in Files. PDF export reports an immediate conflicting-copy result rather than claiming normal sync.

Opening another report checks for changes made while either discard
confirmation is open. If the report changes during a confirmation, the current
report stays open and the user can choose Open again. The picker also asks
before discarding edits made while it was open; only one open flow can run per
editor window.

Opening a different report resets the Undo and Redo history so edits from the
previous report cannot alter the newly opened one. Local desktop and
emulated-phone tests cover opening, editing, Undo, Redo and synced saving;
physical touch remains unverified.

If a document opened directly from Files cannot be read, a separate blank
report becomes editable and **Retry opening document** remains available. Retry
asks before discarding edits in the blank report; opening or saving a different
report clears the retry and restores that report on later reloads. The original
file remains the restore target until then. If the file is read but is invalid,
the editor instead opens a separate blank report without keeping it as the
restore target. The original is never used as the blank report's save path.
Local desktop and emulated-phone tests inject a read failure and cover retry,
the discard warning, saving a copy, server synchronization and reopening.

The window asks before closing while a document save or PDF export is in
progress, even if the report was clean when the operation began. Cancelling or
failing the operation restores the previous clean state unless newer edits were
made. A write already sent to storage can still finish after the window closes.

File-change checks are ordered so an older metadata response cannot clear a
newer warning. The editor checks again after opening, saving or exporting,
including when account-file changes arrived while the operation was busy.

PDF export uses bundled Roboto fonts for selected Latin, Greek, superscript,
subscript and math glyphs, including Ω, Δ, μ, π, √, ≈ and ≤. When a Latin
grapheme is missing from Roboto but supported by all four bundled Noto Sans
faces, export selects Noto Sans for that grapheme, preserving its formatting.
The fallback assets are loaded only when needed and add about 2 MiB in four font
files. The unmodified font files come from Debian `fonts-noto-core`
version `20201225-2` and are distributed under SIL OFL 1.1; see
`fonts/LICENSE.txt`, also included in the built app. Character-map ranges must be checked when fonts
change. Unsupported graphemes stop export before an existing PDF is replaced,
while the original report can still be saved. This is a Latin-focused fallback,
not general complex-script support; Greek combining sequences and scripts such
as Arabic, Hebrew, CJK and emoji remain unsupported unless already covered by
Roboto, and layout and shaping beyond the tested cases are unverified.

`tests/document-pdf-missing-glyph-review.test.mjs` checks ƀ in regular, bold,
italic and bold-italic text mixed with supported Greek/math symbols and a
decomposed Latin combining mark. Desktop and emulated-phone registered-account
tests verify PDF text extraction, visible text-layer geometry, save/sync and
fresh-session reopen, unsupported-character protection and preservation of an
existing PDF if fallback-font loading fails. It does not establish pixel-perfect
layout, native phone interaction, accessibility tagging, or all grapheme and
shaping behavior. Earlier versions silently exported ƀ as NUL; the prior guard
refused to export it rather than corrupt it.

Only one save-folder chooser can be active. Saving and PDF export wait for it
to finish. If the document destination changes while it is open, the new path
is preserved and the folder must be chosen again. A late choice after closing
the window is discarded.

If `/Untitled.codidoc` fails to open, the separate blank report defaults to
`/Untitled-recovery.codidoc`, so an ordinary Save targets a different file. Desktop
and emulated-phone account tests saved and synced that scratch report, confirmed
the original remained unchanged, and retried the original successfully.
Physical touch and additional failure causes remain unverified.

Use **Title**, **Heading**, and **Subheading** to organize a report into
three heading levels. The saved report retains the heading levels, and PDF output uses a distinct
font size for each level. The exported PDF is not a tagged accessibility PDF. Press the active heading control again, or
choose Paragraph, to return that paragraph to ordinary text.

PDF export preserves a numbered list's starting number, so a continued list
starting at 5 remains numbered 5, 6 and so on. Local registered-account desktop
and emulated-phone tests cover editing, PDF text, server sync and a fresh-session
reopen; physical touch remains unverified.

PDF images use their intrinsic display size at 96 CSS pixels per inch and are
scaled down proportionally when they exceed the printable area. Small images
are not enlarged to fill the page. Images that cannot be decoded cause export
to fail without replacing an existing PDF. Desktop and emulated-phone account
tests verify small and oversized image geometry, sync, and fresh-session reopen;
physical touch and image metadata/orientation edge cases remain unverified.
Images inside tables or lists are scaled to the available content width rather
than the whole page. Local registered-account desktop and emulated-phone tests
inserted a PNG from My files into a two-column table, checked the PDF image
width and adjacent selectable text, synced the report and PDF, and reopened the
report in a fresh browser session. A fast-selection race was traced to the
browser caret moving before the editor's selection state updated; Image now
captures focused text selections before opening the picker and rechecks after
loading. A controlled reproduction failed before the fix and passed after it;
repeated desktop and emulated-phone account workflows and selection-change,
changed-document and close/reopen checks passed locally. This uses text caret
positions; non-text selections are left to the editor. Complex nested tables,
physical touch and pixel-level layout were not verified.

The file bar identifies `.codidoc` as the report format and points to WordCraft for DOCX and PDF export for sharing. This clarification stays visible as the report is edited and saved.

The registered-account report workflow is covered by
`tests/document-report-workflow-review.test.mjs`: a heading, bold text, list,
embedded image, page break and table are saved to My files and synced to the
server; the two-page PDF is previewed, exported, checked for selectable report
text, and reopened. It passed in desktop and emulated-phone Chromium viewports.
This does not verify physical touch, local-computer upload, or PDF accessibility.

Report tables are checked before opening and PDF generation: their cells must
form a rectangular grid, with valid spans, no overlaps and no missing cells.
Tables are limited to 5,000 rows and 128 columns. Invalid or larger tables are
rejected with an error; their saved files are left unchanged. A registered-account
local test covered merged cells, a nested table and a long cell spanning PDF
pages, plus server sync and fresh-session reopen at desktop and emulated-phone
sizes. It also checked that an imported invalid span was rejected without
rewriting the original. PDF text extraction was checked, not every visual layout
or physical-phone interaction.

A single PNG, JPEG or WebP image file on the clipboard can be embedded directly
in a report; it uses the same size, animation and decoding checks as images
inserted from My files. If the report or selection changes while decoding,
insertion is cancelled. Clipboard payloads mixing image files with other content
are rejected with a message so nothing is silently dropped. Local registered-account
browser tests use a constructed clipboard event carrying a real PNG file and cover
both images and My files insertion, PDF output, sync, reopening and a delayed-decode
edit race at desktop and emulated-phone sizes. This does not verify the operating
system clipboard or physical phone paste; the test browser denied native clipboard
write permission.

Underline and strikethrough can be applied with the text controls and are
preserved when supported HTML is pasted, saved to a report, reopened and
exported to PDF. Combined underline, strikethrough and link formatting is
supported. Older Document Editor builds without these marks reject such a
report instead of silently discarding its formatting; use an updated build to
open it. Local registered-account desktop and emulated-phone tests cover
synthetic HTML paste, selected-text controls, saved document marks, PDF text,
link annotation and drawing paths, server sync and fresh-session reopen.
An older local build was also checked for rejection. Native OS clipboard,
physical touch and every PDF renderer's appearance remain unverified.

## Browser commands

The signed-in desktop's in-page command registry provides `inspect` for a
bounded plain-text view and revision-checked `append-paragraph` for this report.
Plain text omits formatting and images. Appending preserves the existing rich
content and uses the normal dirty and undo handling; the command refuses to
interrupt a focused editor. Save through the app's normal controls. This is not
a full rich-document editing API or a remote agent connection.

## Regression checks

Run the reference and import tests with Node.

```sh
node --test tests/reference/*.test.mjs tests/text-import.test.mjs
```

The packaged editor worked in Chromium with Intel UHD Graphics 620 and
SwiftShader software rendering at a 390-pixel emulated phone width and a
1366-pixel desktop width. These examples ran without a dedicated GPU. The
browser's reported WebGL adapter identifies the test environment. It does
not establish how every editor operation was rendered.

The browser test launches a loopback development server with disposable
account storage. It exercises guest and signed-in Files upload, text import,
formatting, undo and redo, invalid input, overwrite cancellation, destination
selection, save, preview, export, reopening, command revisions and download
checks. It signs in from a fresh browser profile to verify the account copy.
This is local evidence. Physical touch, production sessions and large or
complex report performance remain unverified.

Use Python Playwright with Chromium installed. Set `VIEWER` to the assembled
viewer directory containing the matching Desktop, Files, Document Editor
and PDF Viewer packages. Set `WEBOS` to the WebOS source root, `BACKEND` to
the development server's Python interpreter and `PROOF` to a private
directory outside the viewer and repositories. Supply the local source
roots for the backend modules through repeated `--backend-source` options.

```sh
for mode in gpu software
do
  python3 tests/desktop_reader.py --viewer "$VIEWER" \
    --backend-script "$WEBOS/scripts/run_development.py" \
    --backend-python "$BACKEND" \
    --backend-source "$WEBOS/platform/accounts/src" \
    --backend-source "$WEBOS/platform/storage/src" \
    --backend-source "$WEBOS/platform/runtime/src" \
    --backend-source "$WEBOS/scripts" \
    --output "$PROOF" --renderer "$mode" --widths 390 1366 || exit 1
done
```
