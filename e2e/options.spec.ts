import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium, expect, test, type Page } from "@playwright/test";

const EXTENSION_ID = "lbblbboeepnenbmfnjllkombmkhjelej";
const DIST = path.resolve("dist");
const executablePath =
  process.env.CHROMIUM_EXECUTABLE ?? path.resolve("node_modules/.cache/chromium");

async function visiblePanels(page: Page): Promise<string[]> {
  return page
    .locator(".ma-panel[data-panel]")
    .evaluateAll((sections) =>
      sections
        .filter((section) => !(section as HTMLElement).hidden)
        .map((section) => (section as HTMLElement).dataset.panel ?? "")
    );
}

test("settings page uses a category list and a settings pane", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "ma-options-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    locale: "en-US",
    headless: true,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-first-run"
    ]
  });
  try {
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 1180, height: 800 });
    await page.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    const nav = page.getByRole("navigation", { name: "Settings sections" });
    const services = nav.getByRole("button", { name: "Language services" });
    const editor = nav.getByRole("button", { name: "Editor", exact: true });
    const appearance = nav.getByRole("button", { name: "Appearance" });
    const advanced = nav.getByRole("button", { name: "Compiler options" });
    const detail = page.locator("#ma-options-detail");
    const back = page.getByRole("button", { name: "Back", exact: true });
    const save = page.getByRole("button", { name: "Save changes" });
    await expect(nav.getByRole("button")).toHaveCount(5);
    await expect(services).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#ma-options-layout")).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-theme", "expressive");
    await expect(page.locator("body")).toHaveAttribute("data-theme-mode", "light");
    const lightSurface = await detail.evaluate((pane) => getComputedStyle(pane).backgroundColor);
    await expect(page.locator('#ma-theme-group button[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.locator('#ma-locale-group button[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.locator("#ma-backend-validation")).toContainText(/\S/);
    await expect(page.locator("#ma-validate-backend")).toBeDisabled();

    // Clipping a ligature to the icon box can hide a missing font or glyph.
    // Measure the actual text run, not the fixed-size containing element.
    for (const category of [services, editor]) {
      const widthInEm = await category.locator(".ma-icon").evaluate(async (icon) => {
        await document.fonts.ready;
        const range = document.createRange();
        range.selectNodeContents(icon);
        return range.getBoundingClientRect().width / parseFloat(getComputedStyle(icon).fontSize);
      });
      expect(widthInEm).toBeCloseTo(1, 1);
    }

    // Two panes at this width: the categories and one settings section.
    await expect(nav).toBeVisible();
    await expect(detail).toBeVisible();
    await expect(back).toBeHidden();
    await expect.poll(() => visiblePanels(page)).toEqual(["services"]);
    const firstTitle = await page.locator("#ma-panel-title").textContent();
    expect(firstTitle?.trim().length).toBeGreaterThan(0);

    const backend = page.getByRole("group", { name: "Default backend" });
    await backend.getByRole("button", { name: "None", pressed: true }).press("ArrowRight");
    await expect(backend.getByRole("button", { name: "WASM", pressed: true })).toBeVisible();
    await expect(page.locator("#ma-backend-validation")).toContainText("Save the backend selection first");
    await expect(page.locator("#ma-validate-backend")).toBeDisabled();
    await page.getByRole("textbox", { name: "Path to clangd" }).fill("/opt/bin/clangd");

    // The collapsed rail keeps its accessible names and arrow-key navigation.
    const toggle = page.getByRole("button", { name: "Toggle sidebar" });
    const expandedWidth = await nav.evaluate((el) => el.clientWidth);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.poll(() => nav.evaluate((el) => el.clientWidth)).toBeLessThan(expandedWidth / 2);
    await services.press("ArrowDown");
    await expect(editor).toBeFocused();
    await editor.press("Enter");
    await expect(editor).toHaveAttribute("aria-current", "page");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => nav.evaluate((el) => el.clientWidth)).toBe(expandedWidth);
    await expect.poll(() => visiblePanels(page)).toEqual(["editor"]);
    expect(await page.locator("#ma-panel-title").textContent()).not.toBe(firstTitle);
    expect(new URL(page.url()).hash).toBe("#editor");

    // Numeric settings are number inputs, not dropdowns, and persist on Save.
    const tabSize = page.getByRole("spinbutton", { name: "Tab width (spaces)" });
    await expect(tabSize).toHaveId("ma-editor-tab-size");
    await expect(tabSize).toHaveValue("4");
    await tabSize.fill("2");
    const draftDelay = page.getByRole("spinbutton", { name: "Draft auto-save delay (ms)" });
    await expect(draftDelay).toHaveId("ma-draft-save-delay");
    await expect(draftDelay).toHaveValue("1000");
    await draftDelay.fill("2500");
    await expect(page.locator("#ma-editor-preview pre")).toHaveCSS("tab-size", "2");
    const scheme = page.getByRole("combobox", { name: "Editor theme" });
    await expect(scheme).toHaveId("ma-editor-theme");
    await scheme.selectOption("vs");
    // Saving an immediate preference must not reset pending edits in another section.
    await appearance.click();
    const theme = page.getByRole("group", { name: "Extension theme" });
    await theme.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-theme-mode", "dark");
    await expect(detail).not.toHaveCSS("background-color", lightSurface);
    await expect(theme.getByRole("button", { name: "Dark", pressed: true })).toBeVisible();
    await page.getByRole("button", { name: "简体中文" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    const chineseNav = page.getByRole("navigation", { name: "设置类别" });
    await expect(page.getByRole("heading", { name: "界面与语言" })).toBeVisible();
    await expect(page.getByRole("button", { name: "深色", pressed: true })).toBeVisible();
    await page.locator('[data-section="editor"]').click();
    await expect(page.getByRole("spinbutton", { name: "Tab 宽度（空格）" })).toHaveValue("2");
    await chineseNav.getByRole("button", { name: "语言服务" }).click();
    await expect(page.getByRole("textbox", { name: "clangd 可执行文件路径" })).toHaveValue("/opt/bin/clangd");
    await expect(page.getByRole("button", { name: "WASM", pressed: true })).toBeVisible();
    await chineseNav.getByRole("button", { name: "界面与语言" }).click();
    await page.getByRole("button", { name: "English" }).click();
    await expect(nav).toBeVisible();
    await page.locator('[data-section="editor"]').click();
    await expect(scheme).toHaveValue("vs");
    await expect(tabSize).toHaveValue("2");
    await expect(draftDelay).toHaveValue("2500");
    // Dark palette rules must not mask the editor accent preview.
    const darkAccent = await save.evaluate((button) => getComputedStyle(button).backgroundColor);
    await scheme.selectOption("catppuccin-mocha");
    await expect(save).not.toHaveCSS("background-color", darkAccent);
    await scheme.selectOption("vs");
    await expect(save).toHaveCSS("background-color", darkAccent);
    await save.click();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const stored = await chrome.storage.local.get("settings:v1");
          const settings = stored["settings:v1"] as
            | { editorTabSize?: number; draftSaveDelayMs?: number; editorTheme?: string; backend?: string; clangdPath?: string }
            | undefined;
          return [settings?.editorTabSize, settings?.draftSaveDelayMs, settings?.editorTheme, settings?.backend, settings?.clangdPath];
        })
      )
      .toEqual([2, 2500, "vs", "wasm", "/opt/bin/clangd"]);
    // An out-of-range value is refused instead of silently stored.
    await tabSize.fill("9");
    await save.click();
    await expect(tabSize).toBeFocused();
    await expect(tabSize).toHaveAttribute("aria-invalid", "true");
    const status = page.locator("#ma-options-status");
    await expect(status).toBeVisible();
    await expect(status).toHaveAttribute("data-kind", "error");
    await expect(status).not.toHaveText("");
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const stored = await chrome.storage.local.get("settings:v1");
          const settings = stored["settings:v1"] as
            | { editorTabSize?: number }
            | undefined;
          return settings?.editorTabSize ?? null;
        })
      )
      .toBe(2);
    await tabSize.fill("4");
    await expect(status).toBeHidden();
    await services.click();
    await expect(page.getByRole("button", { name: "Validate" })).toBeEnabled();

    // A separate extension context can add an override while this form has drafts.
    await page.evaluate(async () => {
      const stored = await chrome.storage.local.get("settings:v1");
      await chrome.storage.local.set({
        "settings:v1": { ...(stored["settings:v1"] as object), siteBackends: { "https://example.org": "native" } }
      });
    });
    await nav.getByRole("button", { name: "Sites and status" }).click();
    const reset = page.getByRole("button", { name: "Reset site choices" });
    await reset.click();
    const dialog = page.getByRole("dialog", { name: "Reset site choices" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(reset).toBeFocused();
    await expect(page.locator("#ma-site-overrides")).toContainText("1 site");
    await reset.click();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).toBeHidden();
    await expect(reset).toBeDisabled();
    await expect(page.locator("#ma-site-overrides")).toContainText("0 sites");
    await editor.click();
    await expect(tabSize).toHaveValue("4");

    // Below 840px the same scaffold shows one pane and navigates on a pick.
    await page.setViewportSize({ width: 720, height: 820 });
    await page.goto("about:blank");
    await page.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    await expect(nav).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(back).toBeHidden();
    await expect(toggle).toBeHidden();
    await advanced.click();
    await expect(nav).toBeHidden();
    await expect(detail).toBeVisible();
    await expect(back).toBeVisible();
    await expect(page.locator("#ma-panel-title")).toBeFocused();
    await expect.poll(() => visiblePanels(page)).toEqual(["advanced"]);

    const driver = page.getByRole("textbox", { name: "query-driver allowlist" });
    await driver.fill("/usr/bin/g++");
    await back.click();
    await expect(nav).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(back).toBeHidden();
    await expect(advanced).toBeFocused();
    expect(new URL(page.url()).hash).toBe("#advanced");

    // The category already carries the selection after Back; tapping it must
    // still reopen its section on a single-pane scaffold.
    await page.setViewportSize({ width: 390, height: 780 });
    await advanced.click();
    await expect(nav).toBeHidden();
    await expect(detail).toBeVisible();
    await expect(driver).toHaveValue("/usr/bin/g++");
    await expect.poll(() => visiblePanels(page)).toEqual(["advanced"]);
    await back.click();
    await advanced.press("Enter");
    await expect(driver).toHaveValue("/usr/bin/g++");
    await page.setViewportSize({ width: 840, height: 780 });
    await expect(nav).toBeVisible();
    await expect(detail).toBeVisible();
    await expect(back).toBeHidden();
    await expect(driver).toHaveValue("/usr/bin/g++");

    // At the actual popup width the root padding must fit inside the viewport.
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 380, height: 590 });
    await popup.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
    const wasm = popup.getByRole("radio", { name: "WASM", checked: true });
    await expect(wasm).toBeVisible();
    await expect(popup.getByRole("button", { name: "Settings" })).toBeInViewport({ ratio: 1 });
    expect(await popup.evaluate(() => document.documentElement.scrollWidth)).toBe(380);
    await wasm.press("ArrowRight");
    await expect(popup.getByRole("radio", { name: "Local", checked: true })).toBeFocused();
    await services.click();
    await expect(backend.getByRole("button", { name: "Local", pressed: true })).toBeVisible();
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
