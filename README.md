# MonacoAnywhere

MonacoAnywhere is a Chromium desktop extension that replaces or augments
online-judge code editors with Monaco 0.57.0 and real C++ language services.
The project is licensed `AGPL-3.0-only`.

> **Current status: functional production build for the four planned OJ
> families.**
>
> The repository contains the WASM clangd engine, the Go native host, data
> packs, OJ adapters (Luogu, AtCoder, Codeforces, Hydro including its online
> IDE), manual generic-site rules, IndexedDB drafts, and shared LSP sessions.
> Verification is recorded below; gaps are listed explicitly instead of being
> presented as working features.

## What works in this build

- Monaco 0.57.0 loads in an extension page. `editor.html?fixture=1` is a real
  fixture with typing, undo, find, and C++ syntax highlighting.
- A production build includes the rebuilt Emscripten clangd engine, Debian
  GCC 15 toolchain pack, diagnostics, completion, hover, definition, references,
  safe workspace edits, and header navigation.
- Both backends are selectable: WASM clangd in a worker and a Go Native
  Messaging host that launches the system clangd and serves an authenticated
  loopback WebSocket.
- Luogu (CM6 submit/IDE), AtCoder (Ace/plain submit pages plus task pages
  whose statement embeds the signed-in submission form), Codeforces (Ace submit
  pages including `/problemset/submit/<id>/<letter>`), and Hydro (submit
  textarea and the online IDE reached with Alt+E) are taken over with element
  hiding, exact restore, and bidirectional text/language sync.
- AtCoder task pages get a self-test panel directly below the code editor: three
  numbered plain-text Monaco editors (sample input, expected output, read-only
  program output), icon buttons for Run, Clear and Collapse, and one chip per
  sample pair lifted from the task statement. The overlay reserves the panel's
  height in the page layout, so the content below the editor moves down instead
  of being covered; collapsing gives that space back to the code editor and
  leaves a floating button that reopens the panel. Sample chips scroll with
  gradient edges and arrows rather than a scrollbar. Runs go through the page's
  own Custom Test service with the signed-in session and the page's current
  language. The panel reports AC or WA after ignoring end-of-line whitespace and
  trailing blank lines, and every diagnostic — program output, compiler log,
  runtime stderr, truncation note, or a refused/mistimed request — lands in the
  program-output pane, so there is one place to look. A wrong answer
  marks the disagreeing lines on both sides using a line-level diff, so one
  inserted or missing line does not smear the rest of the file. The fast-forward
  button runs every sample in order, colours each sample chip with the verdict
  it earned, and stops at the first anomaly with that sample's input, expected
  output and program output on screen. The panel's editors are plain text only:
  no language session is attached to them.
- The same panel serves Hydro, on `hydro.ac` and on self-hosted deployments:
  detection is `data-app="Hydro"`. A run posts exactly what Hydro's own panel
  posts — `{ lang, code, input: [stdin], pretest: true }` to `postSubmitUrl` —
  and the judged record arrives on the site's own socket,
  `ws_prefix + pretestConnUrl` (`/record-conn?pretest=1&…`), matched by the
  record id the POST returns. That socket is the only channel that carries the
  result: the record page is an HTML render and the list projection drops
  `testCases`, so the panel subscribes before submitting and maps the final
  snapshot (status, `time`, `memory`, `compilerTexts`, and the run case whose
  message is `ExitCode: N` followed by the program output). Samples come from
  the rendered statement's headings or `inputN`/`outputN` code blocks. When the
  statement is absent (notably on submit pages), a same-origin problem-detail
  GET with `Accept: application/json` reads the public statement while preserving
  the domain prefix and query parameters, including the contest/homework `tid`.
  Legacy multilingual `pdoc.content` and current inline `statements` are supported;
  Markdown/HTML sample pairs are deduplicated and capped at 20 pairs / 512 KiB.
  Failed reads leave manual self-testing available; page teardown cancels the
  request so another problem cannot receive stale samples.
  Hydro's built-in pretest panel is closed through the site's own
  toolbar toggle while the overlay is mounted — so its Allotment layout reflows
  instead of leaving an empty band — and that toggle is hidden too. Both are
  restored on teardown. Submit pages expose none of those pretest keys (their
  template only sets `pdoc`), so the same channel is rebuilt there from the
  page's own route, domain prefix, homework id and `UserContext`, and the form's
  own `select[name="lang"]` supplies the language.
- Hydro submit forms start with an editor area of at least 425 px, plus separate
  page space for the self-test panel. The bottom grip resizes the editor vertically
  (also with Up/Down keys; Shift uses larger steps), down to a 240 px base area.
  Collapsing the self-test panel moves the following form controls up without
  shrinking the code editor. Resizing never reloads the iframe, and teardown
  restores the native textarea's original sizing. Hydro's fixed-height IDE keeps
  its existing pane layout instead of growing the page.
- Hydro deployments are identified from `data-app="Hydro"`, not a fixed domain.
  The online IDE keeps its problem URL; detection also checks the
  `mode--scratchpad` body state. Its unnamed `<select class="select">` language
  control is read and mapped to the shared C++ profiles.
- On Hydro pages, an explicit WASM/local choice makes the document-start client
  gate skip the site LSP initializer entirely: no site providers, model
  listeners, language clients, or LSP WebSocket are created. An already-started
  site LSP or a return to the site service requires a page reload; the extension
  does not fake provider teardown.
- The site editor header is a single 34 px row with the C++ standard selector
  and one right-aligned status line spanning the remaining width; it stays
  vertically centered and truncates on narrow screens. Backend, site-service,
  and theme controls live in the popup: a status card, a connected backend
  button group (including site service on Hydro), a theme selector, and buttons
  for the standalone editor and settings.
- Settings has five sections in a collapsible sidebar. Below 840 px, pick a
  category to open it and use the back arrow to return. The URL keeps the
  selected section. Editor settings preview a C++ sample as you change the
  font, indentation and theme. Use **Save changes** in the header to apply
  your edits. Interface theme and language changes are saved immediately.
  Changing the default backend clears its verification. Run the completion
  check in **Language services** to verify it again, or open the setup wizard
  from the sidebar to install a toolchain pack.
- The default editor font is CSS `monospace`, so the editor uses the user's
  browser-configured monospace font. A custom CSS font stack can be entered in
  settings; the legacy built-in default is migrated to `monospace`.
- Indentation width is a setting (`Tab width`, 2–8 spaces, saved with the rest
  of the form) and defaults to 4 spaces, the usual competitive-programming
  habit. It applies to the main editor and to the self-test pane.
- The standalone editor opens a blank C++ workspace, exposes the same seven
  standard choices, and restarts local clangd when the standard changes.
  VS Code-like shortcuts include Ctrl/Cmd+Shift+P (command palette), F1,
  Ctrl/Cmd+Shift+O (symbols), Ctrl/Cmd+S (save draft), Ctrl/Cmd+F, and
  Ctrl/Cmd+G; common Monaco editing bindings remain available.
- Unexpected language-service transport closures are retried three times with
  exponential backoff while the model text stays intact. Exhausted retries show
  an explicit error instead of silently degrading.
- Selecting an editor theme also retints the extension's M3E primary,
  secondary, tertiary and container tokens from that theme's principal accent;
  the popup and editor chrome update immediately. Backend choices use the M3E
  connected button group, not the deprecated segmented-button CSS.
- Monaco enables `calt`/`liga` ligatures through `fontLigatures: true`, so a
  ligature-capable browser monospace font renders them normally.
- Monaco's own UI follows the persisted extension locale before its modules
  load: Simplified Chinese uses Monaco's bundled NLS table, other locales keep
  Monaco's inline English strings. Context menus, find, and command palette use
  explicit opaque theme colors.
- Settings confirmations and draft *errors*/conflicts use M3E Snackbar,
  including its inverse surface, motion, hover/focus timeout pause, and
  action/dismiss controls. Informational messages time out after four seconds;
  errors and actions remain until addressed or dismissed. Replacement cancels
  stale actions. A successful draft save is quiet: it only updates the
  status-bar symbol.
- Persistent setup/backend notices and the generic picker use M3E cards,
  buttons, and text fields in isolated shadow roots. Picking temporarily hides
  the persistent notice so the two panels cannot overlap. Progress and
  validation errors remain inline rather than disappearing as toasts.
- Monaco offers its native VS Code themes, classic VS Code built-ins (Monokai,
  Solarized Dark/Light, Abyss, Kimbie Dark, Quiet Light, Tomorrow Night Blue,
  Red, Dark Modern, Light Modern), and the four Catppuccin variants using the
  official `catppuccin/vscode` theme definitions.
- Manually enabled origins use an explicit picker and persisted generic rules;
  the popup requests the optional host permission and registers the origin.
- The editor's tab width is written into the workspace's `.clang-format`
  (`BasedOnStyle: LLVM`, `IndentWidth`/`TabWidth` = the setting, `UseTab:
  Never`) on both backends, because clangd ignores an LSP formatting request's
  own `tabSize`. clangd re-reads that file on every Format Document, so a new
  width applies without restarting the language service. Verified against
  clangd 23 directly; the e2e harness carries no toolchain pack to format with.
- Drafts are stored in IndexedDB keyed by origin/account/problem/slot, with
  revision and writer-session checks, leases, cross-tab broadcasts, conflict UI
  (a full-bleed dialog: controls left, one Monaco diff right, two-column on
  wide panes and inline on narrow ones; while it is open the overlay covers the
  editor viewport, its clipping ancestors are temporarily unclipped and the
  site's fixed chrome is hidden — all restored from saved inline styles when it
  closes), and local-only recovery. Autosave waits out a configurable idle delay
  (options → Editor) and reports its state with one status-bar symbol: dirty,
  saving, saved, or failed.
- Onboarding, options, popup, and editor UI are shared M3E surfaces with
  Simplified Chinese/English messages, light/dark/system themes, reduced-motion
  handling, focus restoration, and keyboard-operable controls. Compiler-option,
  draft-conflict, and setup choices keep M3E's native centered radio-row layout.

## Known gaps

- Hydro's addon has no public client teardown API. Choices apply on the next
  page load when the site LSP already initialized; the overlay is withheld until
  then. Denying the addon pauses its whole bundle on that page, so site-side
  Python/Java language services are also absent until reload.
- AtCoder real submission is pending a logged-in account; the guest session
  cannot submit. The other three sites were submitted and accepted.
- Generic rules are saved with the current path pattern; broadening them for
  problem families is a manual rule edit until a rule editor ships.
- Firefox, Safari, and mobile are out of scope.

## Verification

Run locally:

```sh
pnpm typecheck
pnpm test
CHROMIUM_EXECUTABLE=/path/to/chromium pnpm test:e2e
```

The release candidate was exercised in Chromium 157 with the extension loaded
from `dist/`:

- The Monaco fixture and a Luogu CM6 submit page mount, hide the native editor,
  mirror typing back to the site, and restore the native editor on teardown.
- AtCoder submit and Codeforces `/problemset/submit/1/A` mount over their native
  editors; Codeforces language changes update the site select (`GNU G++23 14.2`)
  and the shared toolbar profile. The end-to-end suite also drives the AtCoder
  self-test panel against mocked custom-test endpoints, asserting sample fill,
  the AC/WA/run-only verdicts with their palette colors, and the recorded
  submission body.
- A private Hydro deployment is detected from `data-app="Hydro"`. Both the
  submit textarea and the Alt+E online IDE mount. The IDE's unnamed
  `select.select` yields `C++14`, the site language remains in sync, and WASM
  clangd reports ready.
- On a fresh Hydro IDE page with WASM selected, the document-start gate kept
  `window.__Hydro_lsp_loaded` undefined, no site LSP console messages or
  WebSocket were observed, and the overlay reported the site LSP as paused.
  Choosing “Use site service” produced an explicit reload-required notice;
  after reload the original site LSP started with no overlay. The options reset
  action cleared the per-site choice, and selecting WASM again restored the
  gated overlay.
- The generic picker selected a textarea and language select on an approved
  local origin, saved a rule, mounted the overlay, and mirrored editor text to
  the native textarea.
- The native smoke test verified token/origin/upgrade rejection (401/403/426),
  clangd initialization, diagnostics, completion, hover, workspace path guards,
  shutdown, and host exit.
- Real submissions from an explicit user request: Luogu P1001 record
  `R311370357` Accepted, Codeforces 1A submission `399395178` Accepted, and the
  private Hydro A101 record AC 10/10. An earlier Luogu record `R311370343` was
  a Compile Error caused by shell escaping in the test harness, not by the
  extension; it is disclosed here instead of being hidden. AtCoder could not be
  submitted from a guest session; its editor and language sync were verified
  only.
- The self-test panel was exercised against the live AtCoder custom test
  service on `/contests/abc380/tasks/abc380_a` with a signed-in session. The
  panel appeared directly below the editor, exposed all four statement samples,
  and filled `123233` / `Yes` from `#1`; collapsing its layout spacer shortened
  the document by exactly the 196 px it had reserved. With a real solution the
  run reported `AC · 1 ms · 3460 KiB` and printed `Yes`; changing the expected
  output to `No` reported `WA · 1 ms · 3420 KiB`; emptying it reported the
  run-only `Finished` verdict with the same output; and replacing the code with
  `int main(){ this is not cpp }` reported `CE` with the live GCC log in the
  output pane. Collapsing the panel measured the overlay at 425 px instead of
  621 px, left a 40×40 floating button at the editor's bottom-right corner, and
  restored 621 px when that button was pressed. Site sync kept working across
  those runs: AtCoder's own Ace
  value matched the editor text afterwards. The panel's three editors stay
  plain text; no language session is created for them.
- Light and dark preferences render; the shared controls keep keyboard focus,
  reduced-motion behavior, and focus restoration in unit tests.

Toolchain data is public at
[`data-2026.11.1`](https://github.com/DeepslateQAQ/MonacoAnywhere/releases/tag/data-2026.11.1).
The Debian GCC 15 pack downloads with SHA-256
`d56d1729ca4dd0f7a46b8f5b34df5e1e642e78a4e892b2bab93828a17a54190e`.

## Requirements

- Chromium desktop 137 or newer. Chrome and Edge are the acceptance targets;
  Firefox, Safari, and mobile are out of scope.
- Node.js 22 or newer. The repository pins pnpm `12.9.0` in `package.json`.
- Nix with flakes is optional but is the reproducible development path.

The default Nix shell provides Node, pnpm, Go, clangd, LLVM, Emscripten, CMake,
Ninja, Python, and related build tools. A separate `.#browser` shell provides an
unbranded Chromium and exports `CHROMIUM_EXECUTABLE`:

```sh
direnv allow                         # activates the default devShell
nix develop .#browser                # separate shell with Chromium
printf '%s\n' "$CHROMIUM_EXECUTABLE"
```

Recent branded Chrome builds may ignore or remove the command-line
`--load-extension` switch. In that case load the unpacked directory manually via
`chrome://extensions`, or use the Chromium binary from `.#browser`. This project
does not depend on an automated browser launch.

## Quick start

```sh
pnpm install
node esbuild.config.mjs
```

Then:

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable Developer mode.
3. Choose **Load unpacked** and select this repository's `dist/` directory.
4. Confirm that the extension ID equals `extension-id.txt`.
5. Complete the setup wizard, choose WASM or the local backend, then open a
   supported problem page. The editor overlay and toolbar should appear.

`--bootstrap` still exists for UI-only development. It records bootstrap mode in
`dist/build-info.json` and omits the engine and catalogue; it is not a release
build.

For Microsoft Edge Add-ons, run `pnpm package:edge` with `zip` installed and
upload `release/MonacoAnywhere-<version>-edge.zip` to Partner Center. This
production package omits the manifest `key` and uses the store-assigned ID
for its resources. The local `dist/` and `extension-id.txt` stay unchanged.
For the native backend, use the ID shown by the installed Edge extension when
running `monacoanywhere-host install --extension-id <id>`.

Shared UI modules live in `extension/src/ui/`. Use `theme.css?inline` for shadow
roots; its processed font URLs stay on the extension origin. For asynchronous
dialogs outside a focused toolbar, pass `{ host: shadowRoot }` to `openDialog`.

## Production build gate

```sh
node esbuild.config.mjs
```

Production mode succeeds only when all of the following are present and valid:

```text
extension/manifest.json                         committed RSA public key
extension/wasm/dist/clangd.wasm                 non-trivial WASM, valid magic
extension/wasm/dist/clangd-runtime.mjs          real ESM runtime
extension/wasm/dist/clangd-runtime.data         resource headers
extension/src/data/catalogue.json               real pack bytes/sha256 + engine ID
```

`extension/wasm/dist/system-indexer` is copied if present. The catalogue must
use `schema: "monacoanywhere.catalogue/1"`, `engineAbi: "ma-clangd-wasm/1"`,
and its `engineBuildId` must equal the SHA-256 of `clangd.wasm`. Pack entries
must have positive sizes, real lowercase SHA-256 values, and HTTPS mirrors on
the allowlisted GitHub/gh-proxy hosts. Placeholder hashes, zero sizes, missing
artifacts, and invalid catalogue JSON fail the build.

Validation completes **before** `dist/` is removed. A failed production build
leaves any existing `dist/` untouched and exits non-zero.

## Build outputs

| Output | Purpose |
| --- | --- |
| `background.js` | MV3 service worker: sessions, offscreen/native routing, registration |
| `content-isolated.js` | ISOLATED router, overlay, drafts, picker, language sync |
| `content-main.js` | MAIN-world site bridge for the four adapters and generic rules |
| `editor.js`, `editor.css` | Monaco editor page with LSP providers and toolbar |
| `onboarding.js`, `options.js`, `popup.js`, `offscreen.js` | Setup, preferences, site approval, engine owner |
| `theme.css`, `fonts/` | Scoped M3E stylesheet and offline font assets |
| `licenses/` | Original component licenses/NOTICES and hashed provenance |
| `workers/editor.worker.js`, `workers/ts.worker.js` | Monaco workers |
| `workers/clangd.worker.js`, `wasm/` | Emscripten clangd worker and engine |
| `manifest.json` | Manifest with the package version injected |
| `icons/` | Extension icons |
| `build-info.json` | Mode, version, extension ID, engine availability |
| `data/catalogue.json` | Toolchain pack metadata and hashes |

`editor.js` sets `MonacoEnvironment.getWorker` to return workers from
`workers/`; the editor page never loads script from a remote URL. Worker and
asset paths are part of the extension package. Monaco CSS is emitted separately
as `editor.css` and linked by `editor.html`.

## Dynamic content-script policy

There are no static `content_scripts` entries. On install, startup, permission
changes, and `siteRegistrations:v1` changes the service worker synchronises
these registrations:

- Fixed built-ins: `https://*.luogu.com.cn/*`, `https://*.luogu.org/*`,
  `https://atcoder.jp/*`, `https://codeforces.com/*`, `https://*.hydro.ac/*`.
- Optional sites: only origins explicitly listed in `siteRegistrations:v1`
  (match patterns such as `https://host/*`, `*://host/*`, or the bare origin
  `https://host`) **and** granted by `chrome.permissions.getAll()`. The parser
  rejects wildcard hosts, `<all_urls>`, and `*://*/*`. A granted data-download
  origin is not registered unless it also appears in `siteRegistrations:v1`.
- Each origin produces `ma-main:<match>` (`content-main.js`, MAIN world) and
  `ma-iso:<match>` (`content-isolated.js`, ISOLATED world), with
  `runAt: "document_idle"` and `allFrames: false`.
- Removing a permission removes the corresponding registrations on the next
  sync. Broad registration is refused by an explicit guard.

The popup's **Enable on site** action and the generic editor picker are the only
writers of `siteRegistrations:v1`. The popup awaits the background
`ma/sync-sites` acknowledgement before reloading the tab. The extension
declares `activeTab` so that opening the action on a third-party origin exposes
that tab's URL to the popup; without it, a page with no host permission yet
reads as `No web page` and the Enable action can never appear.

## Target architecture

The target implementation keeps the host page untrusted:

```text
OJ page
├─ ISOLATED content script ── chrome.runtime.Port ──► service worker
└─ MAIN-world bridge ── window.postMessage (closed schema) ──┘
                                                    │
                                                    ▼
                                          offscreen document
                                          ├─ WASM clangd worker / session
                                          └─ native host WebSocket
```

Replacement editors use an extension-origin `editor.html` iframe. Sites that
already have Monaco are covered by the same overlay after an explicit per-site
backend choice. For Hydro, a narrow MAIN-world gate at document start holds the
legacy LSP module's initializer until the stored per-origin choice is known, so
the overlay and the site LSP cannot compete. No server-side change is involved.

## Security notes

- Manifest `key` is a committed RSA **public** key. The matching private key is
  never committed. The browser's extension ID is derived from the public-key
  SHA-256 and is written to `extension-id.txt`.
- A packaged `.crx` must be signed with the private key that pairs with that
  manifest key, otherwise the browser installs a second extension instead of
  upgrading. The PEM therefore lives outside the repository, in the ignored
  `release/` directory, and both the build and the native-host installer read
  the ID from `extension-id.txt`, so they cannot drift apart.
- The extension CSP permits local WASM evaluation, extension workers, loopback
  connections, and the named data-release hosts only. Workers are addressed
  through `chrome.runtime.getURL`; no `blob:` worker is required.
- The MAIN-world bridge accepts only same-window messages with a fixed enum,
  strict shape, and a 1 MiB serialised limit. It has no script-evaluation or
  chrome-API forwarding channel.
- Extension settings are changed only from extension-origin pages. Page content
  cannot write settings or request host permissions.
- The Hydro LSP gate recognizes only the declared `monaco-{cpp,c,python,java}@lsp`
  module URL and leaves unrelated `window.exports` assignments intact. It never
  sends page code anywhere, never patches WebSocket globally, and requires a
  reload when no safe module interception exists.
- The content script only reads or hides an editor after a dedicated adapter or
  user-created generic rule matches. Drafts are local-only in IndexedDB, keyed by
  origin/account/problem/editor slot, with revision, lease, and writer-session
  isolation.

## Repository layout (current slice)

```text
package.json, pnpm-workspace.yaml       workspace and exact dependency pins
tsconfig.base.json, tsconfig.json       strict TypeScript configuration
esbuild.config.mjs                      bootstrap/production builds and gates
extension/
  manifest.json                         MV3 manifest with stable public key
  editor.html … offscreen.html          extension pages
  icons/                                extension icons
  fonts/                                self-hosted fonts and provenance
  licenses/                             original upstream licenses and notices
  src/ui/                               scoped M3E primitives and i18n
  src/background/index.ts               service worker registration/session routing
  src/content/index.ts                  site router, overlay, drafts, picker
  src/content/lsp-decision.ts           early per-origin Hydro LSP decision
  src/content/*.ts                      generic rules, language sync, mount
  src/page-adapter/bridge.ts            MAIN-world site bridge and Hydro gate
  src/editor/index.ts                   Monaco, LSP providers, toolbar
  src/lsp/                              session, providers, transport, guard
  src/onboarding/index.ts               backend choice and real probe
  src/options/index.ts                  local preference editing
  src/popup/index.ts                    status, site enable, navigation
  src/offscreen/index.ts                WASM/native engine owner
  src/data/                             catalogue, toolchain packs, drafts
  src/sites/                            Luogu, AtCoder, Codeforces, Hydro adapters
  src/globals.d.ts                      build constants and settings shape
extension-id.txt                        generated from the committed key
LICENSE                                  AGPL-3.0-only full text
THIRD-PARTY-NOTICES.md                   dependency, engine, and data notices
host/                                    Go native-messaging host and installers
scripts/                                 pack build, licenses, release helpers
```

## License

The project is `AGPL-3.0-only`; see [`LICENSE`](LICENSE). Third-party
components, fonts, and future toolchain data retain their own licenses and
sources; see [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

This repository is a public release. Language-service readiness is limited to
the verified backends and sites above; the known gaps are listed explicitly.
