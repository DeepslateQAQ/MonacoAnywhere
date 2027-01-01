/*
 * Extension popup.
 *
 * A compact control surface: page-local status, backend choice, editor theme,
 * and entry points. It reads and writes centralized settings only; it never
 * starts an engine, requests host permission automatically, or writes
 * onboardingComplete. A Hydro backend choice is also stored for the current
 * deployment origin so the page gate and the popup cannot disagree.
 */

import { createBadge } from "material/components/badge";
import type { ButtonGroupComponent } from "material/components/button-group";
import {
  getSettings,
  subscribeSettings,
  updateSettings,
  type Settings,
  type SiteBackend
} from "../background/state.js";
import {
  DEFAULT_EDITOR_THEME_ID,
  isEditorThemeId
} from "../editor/editor-themes.js";
import { setLocale, t } from "../ui/i18n.js";
import { applyUiTheme } from "../ui/editor-accent.js";
import { createChoiceGroup, populateEditorThemes } from "../ui/preferences.js";
import { loadingIndicator, setStatus } from "../ui/primitives.js";

// Browser locale first, then getSettings() refines this below.
setLocale("auto");

interface SiteSnapshot {
  site: string;
  originKey: string | null;
  remote: string | null;
}

let currentSettings: Settings | null = null;
let activeTab: chrome.tabs.Tab | null = null;
let siteSnapshot: SiteSnapshot | null = null;
let registrationCount: number | null = null;
let pendingBackend: SiteBackend | null = null;
let backendGroup: ButtonGroupComponent | null = null;
let errorMessage: (() => string) | null = null;

const serviceBadge = createBadge({ variant: "large", color: "primary" });
const badgeSlot = requireElement("ma-popup-badge");
serviceBadge.element.append(...badgeSlot.childNodes);
badgeSlot.append(serviceBadge.element);

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing popup element #${id}`);
  }
  return element as T;
}

function buildModeLabel(): string {
  return t(
    __MA_BOOTSTRAP__ ? "build.mode.bootstrap" : "build.mode.production"
  );
}

function backendLabel(backend: SiteBackend | null | undefined): string {
  if (backend === "wasm") {
    return t("popup.backend.wasm");
  }
  if (backend === "native") {
    return t("popup.backend.native");
  }
  if (backend === "site") {
    return t("popup.backend.site");
  }
  return t("popup.backend.none");
}

function showError(
  key:
    | "popup.error.openSetup"
    | "popup.error.openOptions"
    | "popup.error.openFixture"
    | "popup.error.enableSite"
    | "popup.error.permissionDenied"
    | "popup.error.save"
    | "popup.error.init",
  error?: unknown
): void {
  const detail = String(error);
  errorMessage = () => key === "popup.error.permissionDenied" ? t(key) : t(key, { error: detail });
  renderError();
}

function renderError(): void {
  const node = requireElement("ma-popup-error");
  setStatus(node, { kind: errorMessage ? "error" : "info", text: errorMessage?.() ?? "" });
  node.hidden = errorMessage === null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSiteSnapshot(value: unknown): SiteSnapshot | null {
  if (!isRecord(value) || value.__ma !== 1) return null;
  if (typeof value.site !== "string" || value.site.length > 32) return null;
  const originKey =
    typeof value.originKey === "string" && value.originKey.length <= 2_048
      ? value.originKey
      : null;
  const remote =
    typeof value.remote === "string" && value.remote.length <= 32
      ? value.remote
      : null;
  return { site: value.site, originKey, remote };
}

async function querySite(tab: chrome.tabs.Tab | null): Promise<SiteSnapshot | null> {
  if (tab?.id === undefined || !tab.url || !/^https?:/u.test(tab.url)) {
    return null;
  }
  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      __ma: 1,
      type: "ma/site-status-query"
    });
    return readSiteSnapshot(response);
  } catch {
    return null;
  }
}

function hostnameFromOrigin(originKey: string | null): string | null {
  if (!originKey) return null;
  try {
    return new URL(originKey).hostname;
  } catch {
    return null;
  }
}

function siteHost(): string | null {
  if (activeTab?.url && /^https?:/u.test(activeTab.url)) {
    try {
      return new URL(activeTab.url).hostname;
    } catch {
      return null;
    }
  }
  return hostnameFromOrigin(siteSnapshot?.originKey ?? null);
}

function remoteStatus(remote: string | null): { label: string; icon: string } {
  switch (remote) {
    case "active":
      return { label: t("popup.remote.active"), icon: "active" };
    case "suspended":
      return { label: t("popup.remote.suspended"), icon: "pause" };
    case "reload-required":
      return { label: t("popup.remote.reload"), icon: "restart_alt" };
    case "none":
      return { label: t("popup.remote.none"), icon: "info" };
    default:
      return { label: t("popup.remote.unsupported"), icon: "error" };
  }
}

function siteChoice(settings: Settings): SiteBackend | null {
  if (
    siteSnapshot?.site === "hydro" &&
    siteSnapshot.originKey !== null
  ) {
    return settings.siteBackends[siteSnapshot.originKey] ?? null;
  }
  return null;
}

const backendText = {
  wasm: "options.backend.wasmShort",
  native: "popup.backend.nativeShort",
  site: "popup.backend.siteShort"
} as const;

function createBackendGroup(hydro: boolean): ButtonGroupComponent {
  const choices: SiteBackend[] = hydro ? ["wasm", "native", "site"] : ["wasm", "native"];
  const group = createChoiceGroup(
    requireElement("ma-backend-slot"),
    requireElement("ma-backend-label"),
    choices.map((value) => [value, backendText[value]])
  );
  group.element.id = "ma-backend-segmented";
  group.element.setAttribute("role", "radiogroup");
  group.element.setAttribute("aria-describedby", "ma-popup-backend");
  for (const choice of choices) {
    const button = group.getButtonById(choice)!;
    button.element.dataset.backend = choice;
    button.element.setAttribute("role", "radio");
  }
  group.on("change", ({ value }) => {
    if (value === "wasm" || value === "native" || value === "site") {
      void saveBackend(value);
    }
  });
  if (hydro) {
    // Selecting the inherited default explicitly also pins it to this origin.
    group.on("click", ({ button }) => {
      const value = button.getValue();
      if (currentSettings?.backend === value && siteChoice(currentSettings) === null) {
        void saveBackend(currentSettings.backend);
      }
    });
  }
  group.element.addEventListener("click", (event) => {
    if (pendingBackend !== null) event.stopPropagation();
  }, true);
  return group;
}

function renderBackendSegments(settings: Settings): void {
  const hydro = siteSnapshot?.site === "hydro";
  const choice = pendingBackend ?? siteChoice(settings) ?? settings.backend;
  requireElement("ma-backend-label").textContent = t(
    hydro ? "popup.backend.chooseSite" : "popup.backend.choose"
  );
  // Material fixes the connected ends at creation and a required group cannot
  // deselect its last item. Rebuild only for a site change or a reset to null.
  let restoreFocus = false;
  if (
    !backendGroup ||
    Boolean(backendGroup.getButtonById("site")) !== hydro ||
    (choice === null && backendGroup.getValue() !== null)
  ) {
    restoreFocus = backendGroup?.element.contains(document.activeElement) ?? false;
    backendGroup?.destroy();
    backendGroup = createBackendGroup(hydro);
  }
  if (choice !== null) backendGroup.select(choice);
  for (const button of backendGroup.buttons) {
    const checked = button.isSelected();
    const tabStop = checked || (choice === null && button === backendGroup.buttons[0]);
    // Expose radio semantics instead of two competing toggle states. Native
    // disabled would move focus away after every arrow-key selection.
    button.element.removeAttribute("aria-pressed");
    button.element.setAttribute("aria-checked", String(checked));
    button.element.setAttribute("aria-disabled", String(pendingBackend !== null));
    button.element.tabIndex = tabStop ? 0 : -1;
    if (restoreFocus && tabStop) button.element.focus();
  }
}

function renderThemeSelect(settings: Settings): void {
  const select = requireElement<HTMLSelectElement>("ma-popup-theme");
  const selected = isEditorThemeId(settings.editorTheme)
    ? settings.editorTheme
    : DEFAULT_EDITOR_THEME_ID;
  select.value = selected;
  select.disabled = pendingBackend !== null;
}

function canEnableSite(tab: chrome.tabs.Tab | null): boolean {
  if (tab?.id === undefined || !tab.url || !/^https?:/u.test(tab.url)) {
    return false;
  }
  if (siteSnapshot !== null) {
    // If the content adapter answered, this origin is already covered even if
    // it is a private Hydro deployment that hostname heuristics cannot know.
    return false;
  }
  const url = new URL(tab.url);
  const dedicated =
    /(^|\.)luogu\.com\.cn$/u.test(url.hostname) ||
    /(^|\.)luogu\.org$/u.test(url.hostname) ||
    url.hostname === "atcoder.jp" ||
    url.hostname === "codeforces.com" ||
    /(^|\.)hydro\.ac$/u.test(url.hostname);
  return !dedicated;
}

function renderStatus(settings: Settings): void {
  const ready = settings.backend !== null && settings.onboardingComplete;
  const canEnable = canEnableSite(activeTab);
  const needsAction = !ready || canEnable;
  const hydro = siteSnapshot?.site === "hydro";
  const backend = siteChoice(settings) ?? settings.backend;
  const remote = siteSnapshot?.remote ?? null;
  // Regular adapters report "none" when they have no site-provided LSP.
  const service =
    backend === "site" || (remote !== null && (hydro || remote !== "none"))
      ? remoteStatus(remote)
      : null;

  const status = requireElement("ma-popup-status");
  status.dataset.state = !ready ? "setup" : canEnable ? "enable" : hydro ? "hydro" : "ready";
  requireElement("ma-popup-state").textContent = ready
    ? t("popup.state.ready")
    : t("popup.state.setup");
  const site = requireElement("ma-popup-site");
  site.textContent = siteHost() ?? t("popup.site.none");
  site.title = site.textContent;
  const backendName = backendLabel(backend);
  requireElement("ma-popup-backend").textContent = backendName;
  const setup = requireElement("ma-popup-oobe");
  setup.hidden = ready && (canEnable || service !== null);
  setup.textContent = ready
    ? t("popup.oobe.stored", { backend: backendName })
    : t("popup.oobe.incomplete");
  const services = requireElement("ma-popup-services");
  services.textContent = service?.label ?? (ready && canEnable ? t("popup.site.disabled") : "");
  services.hidden = services.textContent === "";

  badgeSlot.hidden = needsAction;
  badgeSlot.dataset.icon = service?.icon ?? "verified";
  serviceBadge.toggle(!needsAction).setColor(
    service?.icon === "error" ? "error" : service && service.icon !== "active" ? "tertiary" : "primary"
  );
  requireElement("ma-popup-service-icon").textContent =
    service && service.icon !== "active" ? service.icon : "";

  requireElement("ma-site-actions").hidden = !needsAction;
  requireElement("ma-open-setup").hidden = ready;
  const enable = requireElement("ma-enable-site");
  enable.hidden = !canEnable;
  enable.classList.toggle("mtrl-button--filled", ready);
  enable.classList.toggle("mtrl-button--tonal", !ready);
  const fixture = requireElement("ma-open-fixture");
  fixture.classList.toggle("mtrl-button--filled", !needsAction);
  fixture.classList.toggle("mtrl-button--tonal", needsAction);
  status.hidden = false;
}

function applyPreferences(settings: Settings): void {
  if (settings.locale !== currentSettings?.locale) setLocale(settings.locale);
  if (settings.theme !== currentSettings?.theme || settings.editorTheme !== currentSettings?.editorTheme) {
    applyUiTheme(document.body, settings.theme, settings.editorTheme);
  }
  currentSettings = settings;
}

function renderSettings(settings: Settings): void {
  applyPreferences(settings);
  renderError();
  renderStatus(settings);
  renderBackendSegments(settings);
  renderThemeSelect(settings);
  requireElement("ma-popup-controls").hidden = false;

  requireElement("ma-popup-build").textContent = t("popup.eyebrow", {
    mode: buildModeLabel(),
    version: __MA_BUILD_VERSION__
  });
  requireElement("ma-popup-registrations").textContent = registrationCount === null
    ? t("common.unavailable")
    : t("popup.registrations.count", { count: registrationCount });
  requireElement("ma-popup-footer").hidden = false;
}

async function initialise(): Promise<void> {
  populateEditorThemes(requireElement<HTMLSelectElement>("ma-popup-theme"));
  const settings = await getSettings();
  applyPreferences(settings);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab ?? null;
  siteSnapshot = await querySite(activeTab);
  const idNode = requireElement("ma-popup-id");
  idNode.textContent = `${chrome.runtime.id.slice(0, 8)}…`;
  idNode.title = chrome.runtime.id;

  try {
    const scripts = await chrome.scripting.getRegisteredContentScripts();
    registrationCount = scripts.filter((script) =>
      script.id.startsWith("ma-main:")
    ).length;
  } catch {
    registrationCount = null;
  }

  renderSettings(settings);
  const unsubscribe = subscribeSettings(renderSettings);
  window.addEventListener("pagehide", unsubscribe, { once: true });
}

async function saveBackend(choice: SiteBackend): Promise<void> {
  if (pendingBackend !== null || !currentSettings) return;
  pendingBackend = choice;
  renderBackendSegments(currentSettings);
  try {
    const patch: Partial<Settings> = {};
    if (
      siteSnapshot?.site === "hydro" &&
      siteSnapshot.originKey !== null
    ) {
      patch.siteBackends = { [siteSnapshot.originKey]: choice };
    }
    if (choice !== "site") {
      patch.backend = choice;
    }
    applyPreferences(await updateSettings(patch));
    siteSnapshot = await querySite(activeTab);
    errorMessage = null;
  } catch (error: unknown) {
    showError("popup.error.save", error);
  } finally {
    pendingBackend = null;
    renderSettings(currentSettings);
  }
}

async function enableCurrentSite(): Promise<void> {
  const button = requireElement<HTMLButtonElement>("ma-enable-site");
  if (activeTab?.id === undefined || !activeTab.url) return;
  button.disabled = true;
  try {
    const url = new URL(activeTab.url);
    const pattern = `${url.origin}/*`;
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      button.disabled = false;
      showError("popup.error.permissionDenied");
      return;
    }
    const stored = await chrome.storage.local.get("siteRegistrations:v1");
    const current: unknown = stored["siteRegistrations:v1"];
    const list: string[] = Array.isArray(current)
      ? current.filter((entry): entry is string => typeof entry === "string")
      : [];
    if (!list.includes(url.origin)) list.push(url.origin);
    await chrome.storage.local.set({ "siteRegistrations:v1": list });
    await chrome.runtime.sendMessage({ __ma: 1, type: "ma/sync-sites" });
    await chrome.tabs.reload(activeTab.id);
    window.close();
  } catch (error: unknown) {
    button.disabled = false;
    showError("popup.error.enableSite", error);
  }
}

function wireControls(): void {
  requireElement<HTMLSelectElement>("ma-popup-theme").addEventListener(
    "change",
    (event) => {
      const select = event.currentTarget as HTMLSelectElement;
      if (!isEditorThemeId(select.value)) return;
      const theme = select.value;
      void updateSettings({ editorTheme: theme })
        .then((next) => {
          errorMessage = null;
          renderSettings(next);
        })
        .catch((error: unknown) => {
          showError("popup.error.save", error);
          if (currentSettings) renderThemeSelect(currentSettings);
        });
    }
  );

  requireElement("ma-enable-site").addEventListener("click", () => {
    void enableCurrentSite();
  });

  requireElement("ma-open-setup").addEventListener("click", () => {
    void chrome.tabs
      .create({ url: chrome.runtime.getURL("onboarding.html") })
      .then(() => window.close())
      .catch((error: unknown) => showError("popup.error.openSetup", error));
  });

  requireElement("ma-open-options").addEventListener("click", () => {
    void chrome.runtime
      .openOptionsPage()
      .then(() => window.close())
      .catch((error: unknown) => showError("popup.error.openOptions", error));
  });

  requireElement("ma-open-fixture").addEventListener("click", () => {
    void chrome.tabs
      .create({ url: chrome.runtime.getURL("editor.html?standalone=1") })
      .then(() => window.close())
      .catch((error: unknown) => showError("popup.error.openFixture", error));
  });
}

window.addEventListener("pagehide", () => {
  backendGroup?.destroy();
  serviceBadge.destroy();
}, { once: true });

void (async () => {
  const loader = loadingIndicator({ label: t("popup.loading"), contained: true });
  loader.element.dataset.i18nAriaLabel = "popup.loading";
  requireElement("ma-popup-loading").append(loader.element);
  try {
    wireControls();
    await initialise();
  } catch (error: unknown) {
    showError("popup.error.init", error);
  } finally {
    loader.destroy();
  }
})();
