import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";

const EXTENSION_ID = "lbblbboeepnenbmfnjllkombmkhjelej";
const DIST = path.resolve("dist");
const executablePath =
  process.env.CHROMIUM_EXECUTABLE ?? path.resolve("node_modules/.cache/chromium");
const EDITOR_URL = `chrome-extension://${EXTENSION_ID}/editor.html?fixture=1`;

async function configureExtension(context: BrowserContext): Promise<void> {
  const options = await context.newPage();
  try {
    await options.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    await options.evaluate(async () => {
      await chrome.storage.local.set({
        "settings:v1": {
          backend: "wasm",
          siteBackends: {},
          theme: "dark",
          locale: "en",
          hiddenPauseMs: 30000,
          draftSaveDelayMs: 100,
          queryDriverAllowlist: [],
          extraIncludeDirs: [],
          editorFontFamily: "monospace",
          editorTheme: "vs-dark",
          editorTabSize: 4,
          onboardingComplete: true
        }
      });
    });
  } finally {
    await options.close();
  }
}

async function openEditor(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(EDITOR_URL);
  await page.locator(".monaco-editor").first().waitFor({ state: "visible", timeout: 30_000 });
  return page;
}

async function typeInto(page: Page, text: string): Promise<void> {
  await page.locator(".monaco-editor .view-lines").first().click({ position: { x: 30, y: 12 } });
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

test("previews a draft conflict full-bleed with a responsive diff", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "ma-conflict-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-first-run"
    ]
  });
  try {
    await configureExtension(context);

    // The first tab saves a draft and keeps its lease alive.
    const first = await openEditor(context);
    await typeInto(first, "\n// from the first tab");
    await expect
      .poll(
        () =>
          first.evaluate(
            () => document.querySelector(".ma-draft-state")?.getAttribute("data-state") ?? ""
          ),
        { timeout: 20_000 }
      )
      .toBe("saved");

    // The second tab adopts the stored draft's prompt, keeps its own text, then
    // edits: its save conflicts with the first tab's live lease.
    const second = await openEditor(context);
    const restore = second.getByRole("dialog", { name: "Restore local draft?" });
    await expect(restore).toBeVisible({ timeout: 20_000 });
    await restore.getByRole("button", { name: "Restore draft" }).click();
    await typeInto(second, "\n// from the second tab");

    const dialog = second.getByRole("dialog", { name: "Draft conflict across tabs" });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const diff = dialog.locator(".ma-draft-diff");
    await expect(diff).toBeVisible();
    // Material expands the dialog vertically. Wait for its own transition,
    // leaving the embedded editor's animations independent of this measurement.
    await dialog.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    // The dialog uses the editor viewport, controls left and diff right.
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox?.width ?? 0).toBeGreaterThan(1200);
    expect(dialogBox?.height ?? 0).toBeGreaterThan(700);
    const controls = await dialog.locator(".ma-conflict-controls").boundingBox();
    const diffBox = await diff.boundingBox();
    expect((controls?.x ?? 0) + (controls?.width ?? 0)).toBeLessThan(diffBox?.x ?? 0);
    // A wide pane gets two diff columns; a narrow one stays inline.
    await expect(diff.locator(".monaco-diff-editor")).toHaveCount(1);
    const paneWidths = () =>
      diff.evaluate((host) => {
        const original = host.querySelector(".original-in-monaco-diff-editor");
        const modified = host.querySelector(".modified-in-monaco-diff-editor");
        return {
          original: Math.round(original?.getBoundingClientRect().width ?? 0),
          modified: Math.round(modified?.getBoundingClientRect().width ?? 0)
        };
      });
    await expect.poll(async () => (await paneWidths()).original).toBeGreaterThan(300);
    expect((await paneWidths()).modified).toBeGreaterThan(300);
    await expect(diff.locator(".line-insert, .line-delete").first()).toBeAttached();
    await expect(diff).toHaveAttribute("aria-label", /\S/);

    // Shrinking below the breakpoint stacks the controls and switches to inline.
    await second.setViewportSize({ width: 680, height: 800 });
    await expect
      .poll(async () => {
        const box = await dialog.boundingBox();
        return Math.round(box?.width ?? 0);
      })
      .toBeLessThan(700);
    await expect.poll(async () => (await paneWidths()).original).toBeLessThan(60);
    const stackedControls = await dialog.locator(".ma-conflict-controls").boundingBox();
    const stackedDiff = await diff.boundingBox();
    expect((stackedControls?.y ?? 0) + (stackedControls?.height ?? 0)).toBeLessThan(
      stackedDiff?.y ?? 0
    );

    // The dialog still resolves through the explicit choice.
    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
