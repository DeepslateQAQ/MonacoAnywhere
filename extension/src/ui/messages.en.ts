/*
 * English message table.
 *
 * Every UI-visible string lives here or in messages.zh-CN.ts. The build checks
 * that both tables expose exactly the same keys; tests cover the comparator.
 */
export const messages = {
  "common.appName": "MonacoAnywhere",
  "common.confirm": "Confirm",
  "common.dismiss": "Dismiss",
  "common.cancel": "Cancel",
  "common.back": "Back",
  "common.continue": "Continue",
  "common.openOptions": "Open options",
  "common.extensionId": "Extension ID",
  "common.unavailable": "unavailable",
  "common.yes": "Yes",
  "common.no": "No",

  "build.mode.bootstrap": "bootstrap",
  "build.mode.production": "production",

  "editor.pageTitle": "MonacoAnywhere editor",
  "editor.heading": "MonacoAnywhere {version} · {mode} playground",
  "editor.headingSuffix": "playground",
  "editor.ariaLabel": "MonacoAnywhere C++ editor with local draft recovery",
  "editor.status.initial":
    "Editor ready. Drafts stay on this device; C++ services use your selected backend.",
  "editor.standalone.ready": "Blank C++ workspace",
  "editor.status.bootstrap":
    "Language services aren't included in this bootstrap build. Editing and local drafts still work.",
  "editor.status.production":
    "C++ language services aren't running yet. Choose a backend in setup to enable them.",
  "editor.status.noCpp":
    "C++ syntax highlighting failed to load. Editing and local drafts still work.",
  "editor.status.badTheme":
    "Couldn't apply theme '{theme}': {error}. Using the default theme instead.",
  "editor.status.settingsError":
    "Couldn't read settings: {error}. Using defaults for now; check the selected backend in options.",
  "editor.status.lspNotConfigured":
    "Choose a backend in setup to enable C++ completion and diagnostics.",
  "editor.status.lspConnecting":
    "Starting C++ language service and preparing headers…",
  "editor.status.lspReady": "C++ services ready",
  "editor.status.lspReconnecting":
    "Language service disconnected. Reconnecting ({attempt}/{max})…",
  "editor.status.lspClosedFinal":
    "Language service stopped repeatedly: {reason}. Reopen the editor to retry.",
  "editor.status.lspError":
    "C++ language service stopped: {error}. Editing and local drafts still work.",
  "editor.status.lspPaused":
    "WASM language service paused while this tab is hidden. It will resume when you return.",
  "editor.status.lspUnavailable":
    "Couldn't read backend settings: {error}. Editing and local drafts still work.",
  "editor.status.dataMissing":
    "Toolchain data unavailable: {error}. Editing and local drafts still work.",
  "editor.draft.scopeAnon":
    "Anonymous draft — saved only on this device.",
  "editor.draft.saved": "Saved locally at {time}.",
  "editor.draft.state.dirty": "Unsaved changes",
  "editor.draft.state.saving": "Saving draft…",
  "editor.draft.state.saved": "Draft saved at {time}",
  "editor.draft.state.error": "Draft save failed",
  "editor.draft.unchanged":
    "Draft is already up to date.",
  "editor.draft.restored": "Local draft restored.",
  "editor.draft.discarded":
    "Kept default text. Your saved draft won't be replaced until you edit.",
  "editor.draft.saveError": "Couldn't save local draft: {error}",
  "editor.draft.loadError":
    "Couldn't read local draft storage: {error}. Autosave is paused—retry before closing this tab.",
  "editor.draft.restoreTitle": "Restore local draft?",
  "editor.draft.restoreBody":
    "A local draft was saved at {time}. Restoring replaces the current text; keeping the default text preserves your saved draft until you edit.",
  "editor.draft.restore": "Restore draft",
  "editor.draft.useFixture": "Keep default text",
  "editor.draft.conflictTitle": "Draft conflict across tabs",
  "editor.draft.conflictLegend":
    "Choose which version to keep (previews are read-only)",
  "editor.draft.conflictBody":
    "This tab last saved at {thisTime}; another tab saved at {otherTime}. Choose which version to keep.",
  "editor.draft.otherActive": "The other tab is still active.",
  "editor.draft.otherInactive":
    "The other tab is no longer active.",
  "editor.draft.thisPage": "Keep this tab",
  "editor.draft.otherPage": "Keep the other tab",
  "editor.draft.keepNewer": "Keep the newer version",
  "editor.draft.newerThis": "This tab is newer.",
  "editor.draft.newerOther": "The other tab is newer.",
  "editor.draft.previewThis": "This tab",
  "editor.draft.storedPreview": "Saved draft",
  "editor.draft.diffLegend":
    "Red lines exist only in this tab; green lines only in the other tab.",
  "editor.draft.diffAriaLabel": "Draft differences (read-only)",
  "editor.draft.previewOther": "Saved in another tab",
  "editor.draft.empty": "(empty)",
  "editor.draft.applyChoice": "Apply",
  "editor.draft.decideLater": "Decide later",
  "editor.draft.resolve": "Resolve conflict",
  "editor.draft.retrySave": "Retry save",
  "editor.draft.deferred":
    "Conflict unresolved. Autosave is paused until you choose a version.",
  "editor.draft.leaseLost":
    "Another tab took over autosave for this draft. Retry to save from this tab instead.",
  "editor.draft.remoteChanged":
    "Another tab updated this draft. You'll be asked before overwriting on your next save.",
  "editor.draft.conflictResolved": "Conflict resolved: {choice}.",
  "editor.draft.conflictStale":
    "The other tab changed again. Review the updated comparison.",

  "editor.site.heading": "MonacoAnywhere {version} · {mode} · site editor",
  "editor.site.ariaLabel":
    "MonacoAnywhere C++ site editor with local draft recovery",
  "editor.site.waiting": "Connecting to the page editor…",
  "editor.site.standardLabel": "C++ standard",
  "editor.site.standardPlaceholder": "Choose standard",
  "editor.site.languageMissing":
    "No language selected on this site. Language services are off; editing and sync still work.",
  "editor.site.languageUnknown":
    "Site language “{label}” doesn't match a supported C++ standard. Language services are off; editing and sync still work.",
  "editor.site.languageUnsupported":
    "Site language “{label}” uses C++26, which isn't supported yet. Language services are off; editing and sync still work.",
  "editor.site.languageFallbackVersion":
    "Site language “{label}” doesn't name a C++ version. Using C++23 language services by default; editing and sync still work.",
  "editor.site.languageFallbackUnsupported":
    "Site language “{label}” selects C++26, which isn't supported yet. Using C++23 language services; some C++26 features may be missing.",
  "editor.site.languageRequested":
    "Requested {standard} from the site…",
  "editor.site.choiceTitle": "Choose compiler option",
  "editor.site.choiceBody":
    "This site has multiple compiler options for {standard}. Pick the one you want to use.",
  "editor.site.choiceLegend": "Site compiler options",
  "editor.site.choiceConfirm": "Apply option",
  "editor.site.choiceSent":
    "Applying the selected compiler option…",
  "editor.site.choiceUnavailable":
    "No selectable compiler option was found for that standard.",
  "editor.site.choiceError":
    "Couldn't load site compiler options: {error}",
  "editor.site.remoteActiveStatus":
    "This page is using the site's built-in language service. To use MonacoAnywhere instead, choose WASM or Local clangd, save your code, and reload.",
  "editor.site.remoteReloadStatus":
    "Backend choice saved. Save your code and reload the page to apply it.",
  "editor.site.remoteUnsupportedStatus":
    "Couldn't safely pause this site's language service, so MonacoAnywhere language services are off here. Editing and sync still work.",
  "editor.site.remoteSiteStatus":
    "Using this site's built-in language service. Switch to WASM or Local clangd to use MonacoAnywhere instead.",
  "editor.site.scope":
    "Draft: {account} · {problem} (stored locally)",
  "editor.site.anonymous": "anonymous",
  "editor.site.restoreBody":
    "A local draft was saved at {time}. Restoring replaces the site editor's text; keeping the site text preserves your saved draft until you edit.",
  "editor.site.useSiteText": "Keep site text",
  "editor.site.discarded":
    "Kept site text. Your saved draft won't be replaced until you edit.",
  "editor.site.textTooLarge":
    "Code exceeds the site-sync size limit and wasn't sent to the site editor.",
  "editor.site.siteTextChanged":
    "The site editor changed while you had unsent edits. Your editor text was kept—check the site editor before submitting.",

  "selftest.ariaLabel": "AtCoder self-test",
  "selftest.input": "Sample input",
  "selftest.expected": "Expected output",
  "selftest.output": "Program output",
  "selftest.run": "Run",
  "selftest.running": "Running…",
  "selftest.clear": "Clear",
  "selftest.batch": "Test all samples",
  "selftest.batchRunning": "Testing {index}/{total}",
  "selftest.collapse": "Collapse self-test",
  "selftest.expand": "Show self-test",
  "selftest.fillSample": "Fill sample {index}",
  "selftest.scrollBack": "Earlier samples",
  "selftest.scrollForward": "Later samples",
  "selftest.verdict.accepted": "AC",
  "selftest.verdict.wrongAnswer": "WA",
  "selftest.verdict.compileError": "Compilation error (CE)",
  "selftest.verdict.runtimeError": "Runtime error (RE)",
  "selftest.verdict.timeLimitExceeded": "Time limit exceeded (TLE)",
  "selftest.verdict.finished": "Finished",
  "selftest.verdict.truncated": "Output truncated",
  "selftest.status.failed": "Self-test failed",
  "selftest.error.auth": "Sign in before running a self-test.",
  "selftest.error.rejected": "The site rejected the self-test: {detail}",
  "selftest.error.timeout": "Timed out waiting for the self-test result.",
  "selftest.error.network": "Self-test request failed: {detail}",
  "selftest.error.busy": "Another self-test is already running.",
  "selftest.error.noContest":
    "This page has no contest ID, so a self-test cannot run.",
  "selftest.error.noLanguage": "No AtCoder language selector was found.",
  "selftest.error.noToken":
    "Couldn't read the page's CSRF token. Reload and try again.",
  "selftest.error.noSource": "Write some code before running a self-test.",
  "selftest.error.tooLarge": "Code or input is too large for a self-test.",
  "selftest.error.unsupported":
    "This problem or language doesn't allow a self-test run.",

  "onboarding.pageTitle": "MonacoAnywhere setup",
  "onboarding.eyebrow": "MonacoAnywhere · {mode}",
  "onboarding.title": "Set up MonacoAnywhere",
  "onboarding.intro":
    "Choose a backend, prepare its resources, and run a quick completion test to finish setup.",
  "onboarding.steps.ariaLabel": "Setup steps",
  "onboarding.steps.backend": "Backend",
  "onboarding.steps.resources": "Resources",
  "onboarding.steps.validation": "Validation",
  "onboarding.steps.complete": "Finish",
  "onboarding.choose.title": "Choose a backend",
  "onboarding.choose.legend": "Language-service backend",
  "onboarding.backend.wasm.title": "WASM clangd",
  "onboarding.backend.wasm.description":
    "Runs inside the browser using the bundled WASM engine and a downloadable C++ toolchain pack.",
  "onboarding.backend.native.title": "Local clangd",
  "onboarding.backend.native.description":
    "Connects to clangd installed on your computer via a separate native host.",
  "onboarding.choose.hint":
    "Pick the backend you want to use. You can change it later in options.",
  "onboarding.resources.title": "Prepare resources",
  "onboarding.resources.note":
    "Matching packs already installed are reused automatically. Downloads are verified before installation.",
  "onboarding.resources.wasmBody":
    "Downloads the C++ toolchain pack, verifies its checksum and headers, and saves it locally.",
  "onboarding.resources.nativeBody":
    "Install the native host from host/dist using this extension ID, then run detection to verify the connection.",
  "onboarding.resources.install": "Download and install toolchain pack",
  "onboarding.resources.recheck": "Check installed pack",
  "onboarding.resources.detect": "Detect native host",
  "onboarding.resources.nativeCommand": "Host install command",
  "onboarding.resources.wasmNotChecked":
    "No matching toolchain pack found. Download and install it to continue.",
  "onboarding.resources.nativeNotChecked":
    "Native host not checked yet. Click Detect native host to test the connection.",
  "onboarding.resources.checkingInstalled":
    "Checking installed toolchain packs…",
  "onboarding.resources.installingPreparing":
    "Preparing download…",
  "onboarding.resources.installing":
    "Downloading {pack}: {received} / {total} ({percent}%) · mirror {mirror}/{mirrors}…",
  "onboarding.resources.verifying":
    "Verifying {pack} before installing…",
  "onboarding.resources.installed":
    "Toolchain pack {pack} {version} is already installed ({files} files, {bytes}, SHA-256 {sha}…).",
  "onboarding.resources.installSuccess":
    "Installed {pack} {version} ({bytes}, {files} files, SHA-256 {sha}…).",
  "onboarding.resources.installRequired":
    "Install the toolchain pack before continuing to validation.",
  "onboarding.resources.allMirrorsFailed":
    "Couldn't download from any mirror. Check your connection, retry, or switch backends.",
  "onboarding.resources.checksumMismatch":
    "Downloaded files failed SHA-256 verification on every mirror. Retry or switch backends.",
  "onboarding.resources.verificationFailed":
    "Toolchain pack verification failed: {error}",
  "onboarding.resources.storageFailed":
    "Couldn't save the toolchain pack locally: {error}",
  "onboarding.resources.catalogueFailed":
    "Couldn't load the bundled toolchain catalog: {error}",
  "onboarding.resources.installFailed":
    "Toolchain pack installation failed: {error}",
  "onboarding.resources.nativeChecking": "Connecting to native host…",
  "onboarding.resources.nativeMissing":
    "Native host not found: {error}. Install it and retry, or switch backends.",
  "onboarding.resources.nativeEmpty":
    "Native host didn't return a response. You can still continue to validation to test clangd directly.",
  "onboarding.resources.nativeFailed":
    "Native host detection failed: {error}",
  "onboarding.resources.nativeResponded":
    "Native host connected ({detail}). Continue to validation to test clangd.",
  "onboarding.resources.chooseBackend":
    "Choose a backend first.",
  "onboarding.validation.title": "Validation",
  "onboarding.validation.description":
    "Starts your selected backend, initializes clangd on a sample C++ file, and sends a {method} request to verify completions work.",
  "onboarding.validation.check": "Run validation",
  "onboarding.validation.changeBackend": "Change backend",
  "onboarding.validation.readyToCheck":
    "Not run yet. Starting clangd may take a few seconds.",
  "onboarding.validation.stage.starting": "starting backend",
  "onboarding.validation.stage.initializing": "initializing clangd",
  "onboarding.validation.stage.opening": "opening sample file",
  "onboarding.validation.stage.completing": "requesting completions",
  "onboarding.validation.progress": "Validating: {stage}…",
  "onboarding.validation.success":
    "Validation passed ({count} completion items returned).",
  "onboarding.validation.zeroItems":
    "clangd returned 0 completion items. Retry or change backend.",
  "onboarding.validation.packMissing":
    "Toolchain pack {pack} {version} isn't installed. Go back to Resources to install it first.",
  "onboarding.validation.preparationFailed":
    "Couldn't prepare validation: {error}",
  "onboarding.validation.backendFailed":
    "Couldn't start the {backend} backend: {error}",
  "onboarding.validation.failed": "Validation failed: {error}",
  "onboarding.validation.markFailed":
    "Validation returned {count} items, but setup status couldn't be saved: {error}",
  "onboarding.validation.completeNote":
    "Setup finishes once clangd returns at least one completion item.",
  "onboarding.guidance.wasm.title": "WASM backend",
  "onboarding.guidance.wasm.first":
    "Runs WASM clangd inside the extension with a verified toolchain pack that provides the standard library headers.",
  "onboarding.guidance.wasm.second":
    "Installed packs are reused automatically. Validation runs a quick completion test before finishing.",
  "onboarding.guidance.native.title": "Local backend",
  "onboarding.guidance.native.first":
    "Install the native host from host/dist using this extension ID, then detect it to verify the link.",
  "onboarding.guidance.native.second":
    "Validation then starts clangd through the native host to verify C++ completions.",
  "onboarding.validation.chooseBackend":
    "Choose a backend before running validation.",
  "onboarding.error.selectBackend":
    "Select a backend to continue.",
  "onboarding.info.saved":
    "Backend saved. Complete resource setup and validation to finish.",
  "onboarding.error.save": "Couldn't save backend choice: {error}",
  "onboarding.error.openOptions": "Couldn't open options: {error}",
  "onboarding.info.completeStored":
    "Setup was completed earlier. Run validation again to finish in this session.",
  "onboarding.complete.title": "Finish setup",
  "onboarding.complete.blocked":
    "Run validation successfully before finishing setup.",
  "onboarding.complete.stored":
    "Setup was validated earlier. Run validation again to enable Finish.",
  "onboarding.complete.requirementStatus":
    "Finish unlocks once validation returns at least one completion item.",
  "onboarding.complete.requirements":
    "Setup status is saved across restarts. Switching backends later requires validating again.",
  "onboarding.complete.success":
    "Validation passed with {count} completion items. Setup status saved.",
  "onboarding.complete.ready":
    "All set. Click Finish setup to open options.",
  "onboarding.complete.finish": "Finish setup",
  "onboarding.error.init": "Setup failed to initialize: {error}",

  "options.pageTitle": "MonacoAnywhere options",
  "options.eyebrow": "{mode}  {version}",
  "options.nav.label": "Settings sections",
  "options.back": "Back",
  "options.panel.label": "Settings",
  "options.nav.toggle": "Toggle sidebar",
  "options.build": "Build",
  "options.group.sites": "Site backends",
  "options.preview": "Preview",
  "options.backend.description": "Choose a backend for C++ completions and diagnostics.",
  "options.validation.retry": "Verify again",
  "options.theme.help": "Applies to settings and the extension popup.",
  "options.locale.help": "Follow browser uses your preferred browser language when available.",
  "options.appearance.immediate": "Theme and language changes save automatically",
  "options.appearance.editor": "Change the code color scheme in Editor.",
  "options.compiler.help": "These settings take effect the next time local clangd starts.",
  "options.nav.services": "Language services",
  "options.nav.editor": "Editor",
  "options.nav.appearance": "Appearance",
  "options.nav.advanced": "Compiler options",
  "options.nav.advanced.help": "Manage local compilers and include directories",
  "options.nav.state": "Sites and status",
  "options.group.local": "Local clangd",
  "options.group.editor": "Code appearance",
  "options.group.behavior": "Drafts and background activity",
  "options.group.compiler": "Local compiler",
  "options.group.about": "About MonacoAnywhere",
  "options.backend.label": "Default backend",
  "options.backend.none": "Not selected",
  "options.backend.noneShort": "None",
  "options.backend.wasm": "WASM clangd",
  "options.backend.wasmShort": "WASM",
  "options.backend.native": "Local clangd",
  "options.backend.nativeShort": "Local",
  "options.validation.idle":
    "Not validated yet. Starts the selected backend and requests one completion.",
  "options.validation.verified": "{backend} verified",
  "options.validation.running": "Validating: {stage}…",
  "options.validation.success":
    "Validation passed with {count} completion items.",
  "options.validation.chooseBackend": "Select and save a backend first.",
  "options.validation.unsaved": "Save the backend selection first.",
  "options.validation.noCompletions":
    "clangd returned no completion items. Retry, or open the setup wizard.",
  "options.validation.packMissing":
    "Toolchain pack {pack} {version} isn't installed. Install it in the setup wizard first.",
  "options.validation.failed": "Validation failed: {error}",
  "options.validation.run": "Validate",
  "options.backend.help": "WASM runs in your browser. Verify again after switching backends.",
  "options.theme.label": "Extension theme",
  "options.theme.system": "Follow system",
  "options.theme.light": "Light",
  "options.theme.dark": "Dark",
  "options.locale.label": "Interface language",
  "options.locale.auto": "Follow browser",
  "options.locale.zh": "简体中文",
  "options.locale.en": "English",
  "options.hiddenPause.label": "Pause when hidden (ms)",
  "options.hiddenPause.help": "Applies to active WASM sessions when a tab moves to the background.",
  "options.clangdPath.label": "Path to clangd",
  "options.clangdPath.placeholder": "/usr/bin/clangd",
  "options.clangdPath.help": "Only used by the local backend. Leave blank to use the default path.",
  "options.editorFont.label": "Editor font family",
  "options.editorFont.help": "Use a CSS font stack or leave blank for the browser’s monospace font.",
  "options.tabSize.label": "Tab width (spaces)",
  "options.tabSize.help": "2–8 spaces in the editor and self-test panel.",
  "options.draftSaveDelay.label": "Draft auto-save delay (ms)",
  "options.draftSaveDelay.help": "Time after typing stops. Enter 0 to save after every edit.",
  "options.error.tabSizeRange":
    "Tab width must be between {min} and {max} spaces.",
  "options.error.draftDelayRange":
    "The auto-save delay must be between {min} and {max} ms.",
  "options.editorTheme.label": "Editor theme",
  "options.queryDriver.label": "query-driver allowlist",
  "options.queryDriver.placeholder": "One glob per line, or comma-separated",
  "options.queryDriver.help": "Only add trusted compiler paths. Separate patterns with newlines or commas.",
  "options.extraIncludes.label": "Extra include directories",
  "options.extraIncludes.placeholder":
    "One path per line, or comma-separated",
  "options.extraIncludes.help": "Separate directories with newlines or commas.",
  "options.saveShort": "Save changes",
  "options.openSetup": "Setup wizard",
  "options.error.unsupportedBackend": "Unsupported backend.",
  "options.error.pauseRange":
    "Pause delay must be a whole number between {min} and {max} ms.",
  "options.info.saved":
    "Preferences saved.",
  "options.info.backendChanged": "Backend saved. Verify the new backend in Language services.",
  "options.info.themeSaved": "Theme updated.",
  "options.info.localeSaved": "Interface language updated.",
  "options.error.preferenceSave": "Couldn't save preference: {error}",
  "options.error.save": "Couldn't save preferences: {error}",
  "options.error.openSetup": "Couldn't open setup wizard: {error}",
  "options.error.init": "Options failed to initialize: {error}",
  "options.state.none": "No backend selected. Setup is incomplete.",
  "options.state.backend": "{backend} needs verification",
  "options.state.siteOverrides": "Custom backend choices for {count} sites",
  "options.state.overridesHelp": "Resetting restores each site’s own service after you reload the page.",
  "options.resetSites": "Reset site choices",
  "options.info.sitesReset": "Per-site backend choices cleared. Reload open tabs to apply.",
  "options.state.note": "Verify again after changing the default backend.",
  "options.loading": "Loading preferences…",

  "popup.pageTitle": "MonacoAnywhere",
  "popup.eyebrow": "{mode}  {version}",
  "popup.statusAria": "Status",
  "popup.state.ready": "Ready",
  "popup.state.setup": "Setup needed",
  "popup.site.label": "Current site",
  "popup.site.none": "No web page",
  "popup.site.disabled": "Not enabled on this site",
  "popup.backend.choose": "Default backend",
  "popup.backend.chooseSite": "Backend for this Hydro site",
  "popup.backend.none": "Not selected",
  "popup.backend.wasm": "WASM clangd",
  "popup.backend.native": "Local clangd",
  "popup.backend.nativeShort": "Local",
  "popup.backend.site": "Site language service",
  "popup.backend.siteShort": "Site",
  "popup.remote.active": "Site LSP running",
  "popup.remote.suspended": "Site LSP paused",
  "popup.remote.reload": "Reload required",
  "popup.remote.unsupported": "Site LSP unknown",
  "popup.remote.none": "No site service",
  "popup.theme.label": "Editor theme",
  "popup.registrations.count": "{count} sites enabled",
  "popup.oobe.incomplete": "Download the toolchain and verify your backend",
  "popup.oobe.stored": "{backend} verified",
  "popup.continueSetup": "Continue setup",
  "popup.openOptions": "Settings",
  "popup.openFixture": "Open standalone editor",
  "popup.enableSite": "Enable on this site",
  "popup.error.permissionDenied": "Site access was denied.",
  "popup.error.enableSite": "Couldn't enable MonacoAnywhere on this site: {error}",
  "popup.error.openSetup": "Couldn't open setup: {error}",
  "popup.error.save": "Couldn't save preference: {error}",
  "popup.error.openOptions": "Couldn't open options: {error}",
  "popup.error.openFixture": "Couldn't open standalone editor: {error}",
  "popup.error.init": "Popup failed to initialize: {error}",
  "popup.loading": "Loading…"
} as const;

export type MessageKey = keyof typeof messages;
