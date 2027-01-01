import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium, expect, test, type BrowserContext } from "@playwright/test";

const EXTENSION_ID = "lbblbboeepnenbmfnjllkombmkhjelej";
const DIST = path.resolve("dist");
const executablePath =
  process.env.CHROMIUM_EXECUTABLE ?? path.resolve("node_modules/.cache/chromium");
const PAGE_URL = "https://hydro.ac/d/demo/p/2314/ide";
const OVERLAY = "iframe#monacoanywhere-editor-overlay";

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
    // Do not navigate until both extension worlds are registered for the site.
    await expect.poll(() => options.evaluate(async () => {
      const scripts = await chrome.scripting.getRegisteredContentScripts();
      const matching = scripts.filter((script) =>
        script.matches?.some((pattern) => pattern === "https://*.hydro.ac/*")
      );
      return {
        main: matching.some((script) => script.js?.includes("content-main.js")),
        isolated: matching.some((script) => script.js?.includes("content-isolated.js"))
      };
    })).toEqual({ main: true, isolated: true });
  } finally {
    await options.close();
  }
}

test("covers the site header while an editor dialog is open", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "ma-site-modal-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    viewport: { width: 1100, height: 800 },
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-first-run"
    ]
  });
  try {
    // A site whose editor slot sits inside a clipping, transformed container
    // and under a fixed header: the modal must still cover the viewport.
    let html = await readFile(path.join("tests", "fixtures", "hydro-ide.html"), "utf8");
    html = html.replace("__WS_PREFIX__", "ws://127.0.0.1:1/");
    html = html.replace(
      '<div id="pane">',
      '<div id="pane" style="transform: translateZ(0)">'
    );
    html = html.replace(
      "<body",
      '<header id="site-header" style="position: fixed; inset: 0 0 auto 0; height: 56px; background: #223322; color: #fff; z-index: 1000">SITE HEADER</header>\n<body'
    );
    await context.route(PAGE_URL, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: html })
    );
    await configureExtension(context);

    const openSite = async () => {
      const page = await context.newPage();
      await page.goto(PAGE_URL);
      await page.locator(OVERLAY).waitFor({ state: "attached", timeout: 20_000 });
      return { page, frame: page.frameLocator(OVERLAY) };
    };

    // The first tab saves a draft so the second tab gets the restore prompt.
    const first = await openSite();
    await first.frame
      .locator("#ma-editor .monaco-editor .view-lines")
      .click({ position: { x: 20, y: 12 } });
    await first.page.keyboard.press("Control+End");
    await first.page.keyboard.type("// saved draft");
    const indicator = first.frame.locator("#ma-editor-site-toolbar .ma-draft-state");
    await expect(indicator).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => indicator.getAttribute("data-state"), {
      timeout: 20_000
    }).toBe("saved");

    const second = await openSite();
    // Reaching the modal must not reparent the iframe (that would reload the
    // document); the frame's time origin pins that.
    const originBefore = await second.frame
      .locator("#ma-editor")
      .evaluate(() => performance.timeOrigin);
    const dialog = second.frame.getByRole("dialog", { name: "Restore local draft?" });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const originAfter = await second.frame
      .locator("#ma-editor")
      .evaluate(() => performance.timeOrigin);
    expect(originAfter).toBe(originBefore);

    const modal = await second.page.evaluate((selector) => {
      const frameEl = document.querySelector<HTMLIFrameElement>(selector);
      const wrapper = frameEl?.parentElement ?? null;
      const pane = document.getElementById("pane");
      const rect = wrapper?.getBoundingClientRect();
      const header = document.getElementById("site-header");
      const hit = document.elementFromPoint(window.innerWidth / 2, 20);
      return {
        parentIsPane: wrapper?.parentElement === pane,
        rect: rect
          ? [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]
          : null,
        headerVisibility: header ? getComputedStyle(header).visibility : null,
        paneOverflow: pane ? getComputedStyle(pane).overflow : null,
        hitIsIframe: hit === frameEl
      };
    }, OVERLAY);
    // No reparenting (that would reload the iframe); instead the overlay is
    // shifted onto the viewport, its clipping ancestors are unclipped, and the
    // site's fixed chrome is hidden for the dialog's lifetime.
    expect(modal.parentIsPane).toBe(true);
    expect(modal.rect).toEqual([0, 0, 1100, 800]);
    expect(modal.headerVisibility).toBe("hidden");
    expect(modal.paneOverflow).toBe("visible");
    expect(modal.hitIsIframe).toBe(true);

    await dialog.getByRole("button", { name: "Keep site text" }).click();
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    const restored = await second.page.evaluate((selector) => {
      const frameEl = document.querySelector<HTMLIFrameElement>(selector);
      const header = document.getElementById("site-header");
      const pane = document.getElementById("pane");
      const hit = document.elementFromPoint(window.innerWidth / 2, 20);
      return {
        headerVisibility: header ? getComputedStyle(header).visibility : null,
        paneOverflow: pane ? getComputedStyle(pane).overflow : null,
        hitIsIframe: hit === frameEl
      };
    }, OVERLAY);
    expect(restored.headerVisibility).toBe("visible");
    expect(restored.paneOverflow).toBe("hidden");
    expect(restored.hitIsIframe).toBe(false);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
