/*
 * Options page.
 *
 * All preferences go through the centralized settings module; this page keeps
 * no private settings shape. Theme and interface language persist and apply
 * immediately. Verification runs the same completion probe as setup.
 */

import { createButton, type ButtonComponent } from "material/components/button";
import type { ButtonGroupComponent } from "material/components/button-group";
import { createNavigationRail, type NavigationRailComponent } from "material/components/navigation-rail";
import { createScaffold, type ScaffoldComponent } from "material/components/scaffold";
import { createTextField, type TextFieldComponent, type TextFieldConfig } from "material/components/text-field";
import "material/styles/navigation-rail";
import "material/styles/scaffold";
import "material/styles/text-field";

import {
  DEFAULT_SETTINGS,
  MAX_DRAFT_SAVE_DELAY_MS,
  MAX_EDITOR_TAB_SIZE,
  MAX_HIDDEN_PAUSE_MS,
  MIN_DRAFT_SAVE_DELAY_MS,
  MIN_EDITOR_TAB_SIZE,
  MIN_HIDDEN_PAUSE_MS,
  getSettings,
  isEditorTabSize,
  markOnboardingComplete,
  subscribeSettings,
  updateSettings,
  type BackendChoice,
  type LocalePreference,
  type Settings
} from "../background/state.js";
import {
  validateFixtureBackend,
  type FixtureValidationFailure,
  type ValidationStage
} from "../onboarding/probe.js";
import { setLocale, t, type MessageKey } from "../ui/i18n.js";
import { applyUiTheme } from "../ui/editor-accent.js";
import {
  DEFAULT_EDITOR_THEME_ID,
  isEditorThemeId
} from "../editor/editor-themes.js";
import { createChoiceGroup, populateEditorThemes } from "../ui/preferences.js";
import { loadingIndicator, openDialog, setStatus } from "../ui/primitives.js";
import { Snackbar } from "../ui/snackbar.js";
import { renderEditorPreview } from "./preview.js";

// Localize static markup immediately; getSettings() refines this below.
setLocale("auto");

const snackbar = new Snackbar(document.body);

let currentSettings: Settings;
let controls: OptionsControls;
let interfaceLocale: LocalePreference = "auto";
let activePanel: PanelId = "services";

const desktop = matchMedia("(min-width: 840px)");

// Material's icon parameters take markup. Only bundled, static artwork goes here.
const PANEL_ICONS = {
  services: '<span class="ma-icon" aria-hidden="true">terminal</span>',
  editor: '<span class="ma-icon" aria-hidden="true">code</span>',
  appearance: '<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20c3.3 0 3.9-2.8 2.7-4.5-.6-.8-.3-1.5.7-1.5h2.1C21 16 22 13.4 22 11c0-5-4.8-9-10-9zm0 2c4.6 0 8 3.3 8 7 0 2-.8 3-2.5 3h-2.1c-2.6 0-4 2.4-2.4 4.6.6.8 0 1.4-1 1.4a8 8 0 1 1 0-16z"/><circle cx="7" cy="12" r="1.3"/><circle cx="10" cy="8" r="1.3"/><circle cx="15" cy="8" r="1.3"/><circle cx="17" cy="11.5" r="1.3"/></svg>',
  advanced: '<svg viewBox="0 0 24 24"><path d="M3 5h9V3h2v6h-2V7H3zm13 0h5v2h-5zM3 11h3v2H3zm5-2h2v2h11v2H10v2H8zM3 17h11v2H3zm13-2h2v2h3v2h-3v2h-2z"/></svg>',
  state: '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></g></svg>'
};
type PanelId = keyof typeof PANEL_ICONS;

function isPanelId(value: string | undefined): value is PanelId {
  return value !== undefined && Object.hasOwn(PANEL_ICONS, value);
}

function destinations() {
  return Object.keys(PANEL_ICONS).filter(isPanelId).map((id) => ({
    id,
    icon: PANEL_ICONS[id],
    label: t(`options.nav.${id}`),
    active: id === activePanel
  }));
}

function panelFromHash(): PanelId | null {
  const hash = location.hash.replace(/^#/, "");
  return hash.length > 0 && isPanelId(hash) ? hash : null;
}

type FieldName = "clangdPath" | "editorFont" | "tabSize" | "draftSaveDelay"
  | "hiddenPause" | "queryDriver" | "extraIncludes";
type FieldId = "ma-clangd-path" | "ma-editor-font" | "ma-editor-tab-size" | "ma-draft-save-delay"
  | "ma-hidden-pause" | "ma-query-driver" | "ma-extra-includes";

interface OptionsControls {
  scaffold: ScaffoldComponent;
  rail: NavigationRailComponent;
  backend: ButtonGroupComponent;
  theme: ButtonGroupComponent;
  locale: ButtonGroupComponent;
  fields: Record<FieldId, { field: TextFieldComponent; label: MessageKey; help: MessageKey }>;
  validate: ButtonComponent;
  reset: ButtonComponent;
}

function createField(
  name: FieldName,
  config: TextFieldConfig,
  range?: [min: number, max: number, step: number]
) {
  const label = `options.${name}.label` as const;
  const help = `options.${name}.help` as const;
  const field = createTextField({
    variant: "filled",
    autocomplete: "off",
    label: t(label),
    supportingText: t(help),
    ...config,
    ...(range && { type: "number", inputMode: "numeric" })
  });
  field.input.spellcheck = false;
  if (name === "clangdPath" || name === "queryDriver" || name === "extraIncludes") {
    const key = `options.${name}.placeholder` as const;
    field.input.dataset.i18nPlaceholder = key;
    field.input.placeholder = t(key);
  }
  if (range) {
    const [min, max, step] = range;
    field.setAttribute("min", String(min)).setAttribute("max", String(max)).setAttribute("step", String(step));
  }
  return { field, label, help };
}

function createControls() {
  const rail = createNavigationRail({
    items: destinations(),
    expanded: true,
    showToggle: false,
    indicatorWidth: "full-width",
    ariaLabel: t("options.nav.label")
  });
  rail.element.id = "ma-options-nav-list";
  rail.element.dataset.i18nAriaLabel = "options.nav.label";
  requireElement("ma-rail-slot").replaceWith(rail.element);

  const list = requireElement("ma-options-list");
  const detail = requireElement("ma-options-detail");
  const scaffold = createScaffold({
    container: requireElement("ma-options-layout"),
    layout: "list-detail",
    panes: { list, detail },
    labels: { list: t("options.nav.label"), detail: t("options.panel.label") }
  });
  list.parentElement!.dataset.i18nAriaLabel = "options.nav.label";
  detail.parentElement!.dataset.i18nAriaLabel = "options.panel.label";

  const backend = createChoiceGroup(requireElement("ma-backend-group"), "options.backend.label", [
    ["", "options.backend.noneShort"], ["wasm", "options.backend.wasmShort"], ["native", "options.backend.nativeShort"]
  ]);
  const theme = createChoiceGroup(requireElement("ma-theme-group"), "options.theme.label", [
    ["system", "options.theme.system"], ["light", "options.theme.light"], ["dark", "options.theme.dark"]
  ]);
  const locale = createChoiceGroup(requireElement("ma-locale-group"), "options.locale.label", [
    ["auto", "options.locale.auto"], ["zh-CN", "options.locale.zh"], ["en", "options.locale.en"]
  ]);

  const fields = {
    "ma-clangd-path": createField("clangdPath", { leadingIcon: PANEL_ICONS.services }),
    "ma-editor-font": createField("editorFont", {
      placeholder: "monospace",
      leadingIcon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M2 5h14v3h-5v12H8V8H2zm12 6h9v2h-3v7h-2v-7h-4z"/></svg>'
    }),
    "ma-editor-tab-size": createField("tabSize", {
      leadingIcon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 3h18v2H3zm8 5h10v2H11zm0 6h10v2H11zm-8 5h18v2H3zM3 8l5 4-5 4z"/></svg>'
    }, [MIN_EDITOR_TAB_SIZE, MAX_EDITOR_TAB_SIZE, 1]),
    "ma-draft-save-delay": createField("draftSaveDelay", {
      leadingIcon: '<svg viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M3 3h14l4 4v14H3zm2 2v14h14V8l-3-3h-1v5H7V5zm4 0v3h4V5zm3 7a3 3 0 1 0 0 6 3 3 0 1 0 0-6z"/></svg>'
    }, [MIN_DRAFT_SAVE_DELAY_MS, MAX_DRAFT_SAVE_DELAY_MS, 100]),
    "ma-hidden-pause": createField("hiddenPause", {
      leadingIcon: '<span class="ma-icon" aria-hidden="true">pause</span>'
    }, [MIN_HIDDEN_PAUSE_MS, MAX_HIDDEN_PAUSE_MS, 1000]),
    "ma-query-driver": createField("queryDriver", { type: "multiline", rows: 3 }),
    "ma-extra-includes": createField("extraIncludes", { type: "multiline", rows: 3 })
  };
  for (const [id, { field }] of Object.entries(fields)) {
    field.input.id = id;
    field.field.querySelector("label")!.htmlFor = id;
    requireElement(`${id}-field`).replaceWith(field.element);
  }

  const validate = createButton({
    id: "ma-validate-backend", variant: "outlined", disabled: true, progress: true,
    text: t("options.validation.run"), icon: '<span class="ma-icon" aria-hidden="true">sync</span>'
  });
  requireElement("ma-validate-slot").replaceWith(validate.element);
  const reset = createButton({
    id: "ma-reset-sites", variant: "outlined", disabled: true,
    text: t("options.resetSites"), icon: '<span class="ma-icon" aria-hidden="true">restart_alt</span>'
  });
  reset.text.getElement()!.dataset.i18n = "options.resetSites";
  requireElement("ma-reset-slot").replaceWith(reset.element);
  return { scaffold, rail, backend, theme, locale, fields, validate, reset };
}

function renderPanelTitle(panel: PanelId): void {
  requireElement("ma-panel-title").textContent = t(`options.nav.${panel}`);
}

function showPanel(panel: PanelId, options: { navigate?: boolean } = {}): void {
  activePanel = panel;
  requireElement("ma-save").hidden = panel === "appearance" || panel === "state";
  requireElement("ma-options-form").querySelector(".ma-panel-scroll")!.scrollTop = 0;
  for (const section of document.querySelectorAll<HTMLElement>(
    ".ma-panel[data-panel]"
  )) {
    section.hidden = section.dataset.panel !== panel;
  }
  if (controls.rail.getActive() !== panel) controls.rail.setActive(panel);
  renderPanelTitle(panel);
  if (options.navigate !== false) controls.scaffold.show("detail");
  if (location.hash !== `#${panel}`) {
    history.replaceState(null, "", `#${panel}`);
  }
}

function wirePanelNavigation(): void {
  const { rail, scaffold } = controls;
  const toggle = requireElement("ma-toggle-rail");
  const updateRail = () => {
    if (desktop.matches && document.body.classList.contains("ma-compact-rail")) rail.collapse();
    else rail.expand();
    toggle.setAttribute("aria-expanded", String(rail.isExpanded()));
  };
  toggle.addEventListener("click", () => {
    document.body.classList.toggle("ma-compact-rail");
    updateRail();
  });
  desktop.addEventListener("change", updateRail);
  rail.on("select", ({ id }) => {
    if (!isPanelId(id)) return;
    showPanel(id);
    if (!desktop.matches) requireElement("ma-panel-title").focus();
  });
  document.querySelector('[data-pane-navigate="back"]')!.addEventListener("click", () => {
    scaffold.dismiss();
    rail.element.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  });
  for (const link of document.querySelectorAll<HTMLElement>("[data-section]")) {
    link.addEventListener("click", () => {
      const panel = link.dataset.section;
      if (isPanelId(panel)) {
        showPanel(panel);
        requireElement("ma-panel-title").focus();
      }
    });
  }
  window.addEventListener("hashchange", () => {
    const panel = panelFromHash();
    if (panel) showPanel(panel);
  });
}

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing options element #${id}`);
  }
  return element as T;
}

function parseList(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[\n,]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    )
  ];
}

function showStatus(kind: "info" | "error", text: string): void {
  snackbar.clear();
  const node = requireElement("ma-options-status");
  const persistentText = kind === "error" ? text : "";
  setStatus(node, { kind, text: persistentText });
  node.hidden = persistentText.length === 0;
  if (kind === "info" && text.length > 0) {
    snackbar.show(text);
  }
}

function backendLabel(backend: BackendChoice | null): string {
  if (backend === "wasm") {
    return t("options.backend.wasm");
  }
  if (backend === "native") {
    return t("options.backend.native");
  }
  return t("options.backend.none");
}

function buildModeLabel(): string {
  return t(
    __MA_BOOTSTRAP__ ? "build.mode.bootstrap" : "build.mode.production"
  );
}

function renderHeader(): void {
  const build = t("options.eyebrow", { mode: buildModeLabel(), version: __MA_BUILD_VERSION__ });
  requireElement("ma-build-mode").textContent = build;
  requireElement("ma-rail-build").textContent = build;
  for (const item of controls.rail.element.querySelectorAll<HTMLElement>("[data-id]")) {
    item.title = item.getAttribute("aria-label") ?? "";
  }
}

function renderState(settings: Settings): void {
  requireElement("ma-oobe-state").textContent =
    settings.backend === null
      ? t("options.state.none")
      : t(settings.onboardingComplete ? "options.validation.verified" : "options.state.backend", {
          backend: backendLabel(settings.backend)
        });
  requireElement("ma-state-icon").textContent = settings.onboardingComplete ? "check" : "info";
  const count = Object.keys(settings.siteBackends).length;
  if (count) controls.reset.enable();
  else controls.reset.disable();
  requireElement("ma-site-overrides").textContent = t("options.state.siteOverrides", { count });
}

let backendValidationBusy = false;
let backendValidationStage: ValidationStage | null = null;
let backendValidationError: FixtureValidationFailure | null = null;
let backendValidationResult: {
  backend: BackendChoice;
  count: number;
} | null = null;

function validationStageText(stage: ValidationStage): string {
  switch (stage) {
    case "starting":
      return t("onboarding.validation.stage.starting");
    case "initializing":
      return t("onboarding.validation.stage.initializing");
    case "opening":
      return t("onboarding.validation.stage.opening");
    case "completing":
      return t("onboarding.validation.stage.completing");
  }
}

function validationFailureText(outcome: FixtureValidationFailure): string {
  if (outcome.reason === "pack-missing") {
    return t("options.validation.packMissing", {
      pack: outcome.packId,
      version: outcome.packVersion
    });
  }
  if (outcome.reason === "zero-items") {
    return t("options.validation.noCompletions");
  }
  return t("options.validation.failed", { error: outcome.message });
}

function renderBackendValidation(): void {
  const node = requireElement("ma-backend-validation");
  const { validate } = controls;
  const saved = currentSettings.backend;
  const pending = !controls.backend.isSelected(saved ?? "");

  let text: string;
  let error = false;
  if (pending) {
    text = t("options.validation.unsaved");
  } else if (saved === null) {
    text = t("options.validation.chooseBackend");
  } else if (backendValidationBusy) {
    const stage = backendValidationStage
      ? validationStageText(backendValidationStage)
      : t("onboarding.validation.stage.starting");
    text = t("options.validation.running", { stage });
  } else if (backendValidationError !== null) {
    text = validationFailureText(backendValidationError);
    error = true;
  } else if (
    backendValidationResult !== null &&
    backendValidationResult.backend === saved &&
    currentSettings.onboardingComplete
  ) {
    text = t("options.validation.success", {
      count: backendValidationResult.count
    });
  } else if (currentSettings.onboardingComplete) {
    text = t("options.validation.verified", { backend: backendLabel(saved) });
  } else {
    text = t("options.validation.idle");
  }

  const verified = !pending && currentSettings.onboardingComplete && !error;
  requireElement("ma-validation-icon").textContent = backendValidationBusy ? "sync"
    : error ? "error" : verified ? "check" : "info";
  validate.setText(t(verified ? "options.validation.retry" : "options.validation.run"));
  node.textContent = text;
  node.classList.toggle("ma-error", error);
  if (saved === null || pending || backendValidationBusy) validate.disable();
  else validate.enable();
}

async function runBackendValidation(): Promise<void> {
  const backend = currentSettings.backend;
  if (backend === null || backendValidationBusy || !controls.backend.isSelected(backend)) {
    return;
  }
  backendValidationBusy = true;
  backendValidationStage = "starting";
  backendValidationError = null;
  backendValidationResult = null;
  controls.validate.setLoadingSync?.(true);
  renderBackendValidation();

  try {
    const outcome = await validateFixtureBackend(backend, {
      onStage(stage) {
        backendValidationStage = stage;
        renderBackendValidation();
      }
    });
    if (currentSettings.backend !== backend) return;
    if (!outcome.ok) {
      backendValidationError = outcome;
      return;
    }
    if (outcome.count <= 0) {
      backendValidationError = { ok: false, reason: "zero-items", message: "" };
      return;
    }
    const next = await markOnboardingComplete(backend);
    backendValidationResult = { backend, count: outcome.count };
    syncExternalChanges(next);
  } catch (error: unknown) {
    if (currentSettings.backend === backend) {
      backendValidationError = { ok: false, reason: "error", message: String(error) };
    }
  } finally {
    backendValidationBusy = false;
    backendValidationStage = null;
    controls.validate.setLoadingSync?.(false);
    renderBackendValidation();
  }
}

function applyUiPreferences(settings: Settings): void {
  if (interfaceLocale !== settings.locale) {
    interfaceLocale = settings.locale;
    setLocale(interfaceLocale);
    controls.rail.setItems(destinations());
    for (const { field, label, help } of Object.values(controls.fields)) {
      field.setLabel(t(label)).setSupportingText(t(help), field.isError());
    }
  }
  applyUiTheme(
    document.body,
    settings.theme,
    requireElement<HTMLSelectElement>("ma-editor-theme").value || settings.editorTheme
  );
  renderHeader();
  renderPanelTitle(activePanel);
  renderState(settings);
  renderBackendValidation();
}

function refreshPreview(): void {
  const size = requireElement<HTMLInputElement>("ma-editor-tab-size").valueAsNumber;
  renderEditorPreview(
    requireElement("ma-editor-preview"),
    requireElement<HTMLSelectElement>("ma-editor-theme").value,
    requireElement<HTMLInputElement>("ma-editor-font").value.trim() || DEFAULT_SETTINGS.editorFontFamily,
    isEditorTabSize(size) ? size : DEFAULT_SETTINGS.editorTabSize
  );
}

// Only replace fields that still match the last saved value on external updates.
// In particular, an immediate locale or appearance change must not clear drafts.
function fillForm(settings: Settings, previous?: Settings): void {
  const { backend, theme, locale, fields } = controls;
  if (!previous || backend.isSelected(previous.backend ?? "")) backend.select(settings.backend ?? "");
  if (!previous || theme.isSelected(previous.theme)) theme.select(settings.theme);
  if (!previous || locale.isSelected(previous.locale)) locale.select(settings.locale);
  const sync = (id: FieldId, next: string | number, before?: string | number) => {
    const { field } = fields[id];
    const value = field.getValue();
    if ((before === undefined || value === String(before)) && value !== String(next)) {
      field.setValue(String(next));
    }
  };
  sync("ma-hidden-pause", settings.hiddenPauseMs, previous?.hiddenPauseMs);
  sync("ma-clangd-path", settings.clangdPath ?? "", previous && (previous.clangdPath ?? ""));
  sync("ma-query-driver", settings.queryDriverAllowlist.join("\n"), previous?.queryDriverAllowlist.join("\n"));
  sync("ma-extra-includes", settings.extraIncludeDirs.join("\n"), previous?.extraIncludeDirs.join("\n"));
  sync("ma-editor-font", settings.editorFontFamily, previous?.editorFontFamily);
  sync("ma-editor-tab-size", settings.editorTabSize, previous?.editorTabSize);
  sync("ma-draft-save-delay", settings.draftSaveDelayMs, previous?.draftSaveDelayMs);
  const select = requireElement<HTMLSelectElement>("ma-editor-theme");
  if (!previous || select.value === previous.editorTheme) {
    select.value = isEditorThemeId(settings.editorTheme) ? settings.editorTheme : DEFAULT_EDITOR_THEME_ID;
  }
  refreshPreview();
}

async function persistPatch(
  patch: Partial<Settings>,
  successKey: MessageKey,
  revert?: () => void
): Promise<void> {
  try {
    const next = await updateSettings(patch);
    syncExternalChanges(next);
    showStatus("info", t(successKey));
  } catch (error: unknown) {
    revert?.();
    showStatus(
      "error",
      t("options.error.preferenceSave", { error: String(error) })
    );
  }
}

function wireImmediatePreferences(): void {
  controls.backend.on("change", () => renderBackendValidation());
  controls.theme.on("change", ({ value }) => {
    if (value !== "system" && value !== "light" && value !== "dark") return;
    void persistPatch({ theme: value }, "options.info.themeSaved", () => {
      controls.theme.select(currentSettings.theme);
    });
  });
  controls.locale.on("change", ({ value }) => {
    if (value !== "auto" && value !== "zh-CN" && value !== "en") return;
    void persistPatch({ locale: value }, "options.info.localeSaved", () => {
      controls.locale.select(currentSettings.locale);
    });
  });
}

function reportEditorError(id: FieldId, message: string): void {
  showPanel("editor");
  showStatus("error", message);
  const { field } = controls.fields[id];
  field.setError(true);
  field.input.setAttribute("aria-errormessage", "ma-options-status");
  field.input.focus();
}

async function savePreferences(): Promise<void> {
  showStatus("info", "");

  const backendValue = controls.backend.getValue();
  if (
    backendValue !== "" &&
    backendValue !== "wasm" &&
    backendValue !== "native"
  ) {
    showStatus("error", t("options.error.unsupportedBackend"));
    return;
  }
  const backend: BackendChoice | null =
    backendValue === "wasm" || backendValue === "native"
      ? backendValue
      : null;

  const hiddenPauseMs = requireElement<HTMLInputElement>("ma-hidden-pause").valueAsNumber;
  if (
    !Number.isInteger(hiddenPauseMs) ||
    hiddenPauseMs < MIN_HIDDEN_PAUSE_MS ||
    hiddenPauseMs > MAX_HIDDEN_PAUSE_MS
  ) {
    reportEditorError(
      "ma-hidden-pause",
      t("options.error.pauseRange", {
        min: MIN_HIDDEN_PAUSE_MS,
        max: MAX_HIDDEN_PAUSE_MS
      })
    );
    return;
  }

  const editorTabSize = requireElement<HTMLInputElement>("ma-editor-tab-size").valueAsNumber;
  if (!isEditorTabSize(editorTabSize)) {
    reportEditorError(
      "ma-editor-tab-size",
      t("options.error.tabSizeRange", {
        min: MIN_EDITOR_TAB_SIZE,
        max: MAX_EDITOR_TAB_SIZE
      })
    );
    return;
  }
  const draftSaveDelay = requireElement<HTMLInputElement>("ma-draft-save-delay").valueAsNumber;
  if (
    !Number.isInteger(draftSaveDelay) ||
    draftSaveDelay < MIN_DRAFT_SAVE_DELAY_MS ||
    draftSaveDelay > MAX_DRAFT_SAVE_DELAY_MS
  ) {
    reportEditorError(
      "ma-draft-save-delay",
      t("options.error.draftDelayRange", {
        min: MIN_DRAFT_SAVE_DELAY_MS,
        max: MAX_DRAFT_SAVE_DELAY_MS
      })
    );
    return;
  }

  const clangdPath = requireElement<HTMLInputElement>(
    "ma-clangd-path"
  ).value.trim();
  const patch: Partial<Settings> = {
    backend,
    hiddenPauseMs,
    // Passing undefined clears the optional field in the centralized merge.
    clangdPath: clangdPath.length === 0 ? undefined : clangdPath,
    queryDriverAllowlist: parseList(
      requireElement<HTMLTextAreaElement>("ma-query-driver").value
    ),
    extraIncludeDirs: parseList(
      requireElement<HTMLTextAreaElement>("ma-extra-includes").value
    ),
    editorFontFamily:
      requireElement<HTMLInputElement>("ma-editor-font").value.trim() ||
      DEFAULT_SETTINGS.editorFontFamily,
    editorTheme: (() => {
      const value = requireElement<HTMLSelectElement>("ma-editor-theme").value;
      return isEditorThemeId(value) ? value : DEFAULT_EDITOR_THEME_ID;
    })(),
    editorTabSize,
    draftSaveDelayMs: draftSaveDelay
  };

  try {
    const wasComplete = currentSettings.onboardingComplete;
    const next = await updateSettings(patch);
    syncExternalChanges(next);
    showStatus(
      "info",
      t(
        wasComplete && !next.onboardingComplete
          ? "options.info.backendChanged"
          : "options.info.saved"
      )
    );
  } catch (error: unknown) {
    showStatus("error", t("options.error.save", { error: String(error) }));
  }
}

async function openSetup(): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL("onboarding.html") });
}

function syncExternalChanges(next: Settings): void {
  if (currentSettings.backend !== next.backend) {
    backendValidationError = null;
    backendValidationResult = null;
  }
  const previous = currentSettings;
  currentSettings = next;
  fillForm(next, previous);
  applyUiPreferences(next);
}

async function resetSites(): Promise<void> {
  const confirmed = await openDialog(t("options.resetSites"), t("options.state.overridesHelp"));
  if (!confirmed) return;
  const keys = Object.keys(currentSettings.siteBackends);
  if (keys.length === 0) return;
  controls.reset.disable();
  const clear = Object.fromEntries(keys.map((key) => [key, undefined])) as unknown as Settings["siteBackends"];
  await persistPatch({ siteBackends: clear }, "options.info.sitesReset", () => renderState(currentSettings));
}

async function initialise(): Promise<void> {
  populateEditorThemes(requireElement<HTMLSelectElement>("ma-editor-theme"));
  currentSettings = await getSettings();
  controls = createControls();
  fillForm(currentSettings);
  applyUiPreferences(currentSettings);
  requireElement("ma-extension-id").textContent = chrome.runtime.id;
  requireElement("ma-options-layout").hidden = false;

  wirePanelNavigation();
  const initialPanel = panelFromHash();
  showPanel(initialPanel ?? "services", { navigate: initialPanel !== null });

  const form = requireElement<HTMLFormElement>("ma-options-form");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const save = requireElement<HTMLButtonElement>("ma-save");
    if (save.disabled) return;
    save.disabled = true;
    void savePreferences().finally(() => {
      save.disabled = false;
    });
  });
  for (const { field } of Object.values(controls.fields)) {
    field.on("input", () => {
      if (!field.isError()) return;
      field.setError(false);
      field.input.removeAttribute("aria-errormessage");
      showStatus("info", "");
    });
  }

  wireImmediatePreferences();
  requireElement("ma-editor-font").addEventListener("input", refreshPreview);
  requireElement("ma-editor-tab-size").addEventListener("input", refreshPreview);
  requireElement<HTMLSelectElement>("ma-editor-theme").addEventListener(
    "change",
    (event) => {
      const value = (event.currentTarget as HTMLSelectElement).value;
      if (isEditorThemeId(value)) {
        refreshPreview();
        applyUiTheme(document.body, currentSettings.theme, value);
      }
    }
  );

  requireElement("ma-open-setup").addEventListener("click", () => {
    void openSetup().catch((error: unknown) => {
      showStatus(
        "error",
        t("options.error.openSetup", { error: String(error) })
      );
    });
  });

  controls.validate.on("click", () => void runBackendValidation());
  controls.reset.on("click", () => {
    void resetSites().catch((error: unknown) => {
      showStatus("error", t("options.error.preferenceSave", { error: String(error) }));
    });
  });

  const unsubscribe = subscribeSettings(syncExternalChanges);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    unsubscribe();
    snackbar.clear();
    const { fields, backend, theme, locale, validate, reset, rail, scaffold } = controls;
    for (const { field } of Object.values(fields)) field.destroy();
    for (const component of [backend, theme, locale, validate, reset, rail, scaffold]) component.destroy();
  });
}

const loadingSlot = requireElement("ma-options-loading");
const loading = loadingIndicator({ label: t("options.loading"), contained: true });
loadingSlot.append(loading.element);

void initialise()
  .catch((error: unknown) => {
    const layout = requireElement("ma-options-layout");
    layout.replaceChildren(requireElement("ma-options-status"));
    layout.hidden = false;
    showStatus("error", t("options.error.init", { error: String(error) }));
  })
  .finally(() => {
    loading.destroy();
    loadingSlot.hidden = true;
  });
