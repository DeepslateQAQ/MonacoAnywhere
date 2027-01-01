import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium, expect, test, type BrowserContext, type FrameLocator, type Page } from "@playwright/test";

const EXTENSION_ID = "lbblbboeepnenbmfnjllkombmkhjelej";
const DIST = path.resolve("dist");
const executablePath =
  process.env.CHROMIUM_EXECUTABLE ?? path.resolve("node_modules/.cache/chromium");
const INITIAL_TEXT = "int main() { return 0; }";
const OVERLAY = "iframe#monacoanywhere-editor-overlay";

interface AceElement extends HTMLElement {
  env: {
    editor: {
      getValue(): string;
      setValue(text: string, cursorPosition?: number): void;
    };
  };
}

interface SiteFixture {
  readonly name: string;
  readonly url: string;
  readonly file: string;
  readonly submissionTextarea?: string;
}

const SITES: readonly SiteFixture[] = [
  {
    name: "Codeforces submit",
    url: "https://codeforces.com/problemset/submit/1/A",
    file: "codeforces.html",
    submissionTextarea: "#sourceCodeTextarea"
  },
  {
    name: "AtCoder embedded task",
    url: "https://atcoder.jp/contests/abc483/tasks/abc483_a",
    file: "atcoder-task.html"
  }
];

async function installAceFixture(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (location.hostname !== "codeforces.com" && location.hostname !== "atcoder.jp") return;
    const install = (): void => {
      const element = document.querySelector<HTMLElement>("#editor");
      const source = document.querySelector<HTMLTextAreaElement>(
        'textarea[name="source"], textarea[name="sourceCode"]'
      );
      if (!element || !source) throw new Error("Ace fixture requires its native source controls");

      const style = document.createElement("style");
      style.textContent = "#editor { display: block; inline-size: 903px; block-size: 425px; }";
      document.head.append(style);

      type Delta = {
        action: "remove" | "insert";
        start: { row: number; column: number };
        end: { row: number; column: number };
        lines: string[];
      };
      const listeners = new Set<(delta: Delta) => void>();
      let value = source.value;
      element.textContent = value;
      const session = {
        on(event: string, listener: (delta: Delta) => void): void {
          if (event === "change") listeners.add(listener);
        },
        off(event: string, listener: (delta: Delta) => void): void {
          if (event === "change") listeners.delete(listener);
        }
      };
      const emit = (action: Delta["action"], text: string): void => {
        const lines = text.split("\n");
        const delta: Delta = {
          action,
          start: { row: 0, column: 0 },
          end: { row: lines.length - 1, column: lines[lines.length - 1]!.length },
          lines
        };
        for (const listener of [...listeners]) listener(delta);
      };
      const editor = {
        getValue: (): string => value,
        getSession: () => session,
        setValue(text: string, _cursorPosition?: number): void {
          // Ace replaces the document with two synchronous session changes.
          // Listeners must see the empty removal state before the insertion.
          if (value !== "") {
            const previous = value;
            value = "";
            element.textContent = value;
            emit("remove", previous);
          }
          if (text !== "") {
            value = text;
            element.textContent = value;
            emit("insert", text);
          }
        }
      };
      (element as HTMLElement & { env: { editor: typeof editor } }).env = { editor };

      document.documentElement.dataset.submitCount = "0";
      document.addEventListener("submit", (event) => {
        event.preventDefault();
        document.documentElement.dataset.submitCount = String(
          Number(document.documentElement.dataset.submitCount) + 1
        );
      }, true);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", install, { once: true });
    } else {
      install();
    }
  });
}

async function configureExtension(context: BrowserContext, siteUrl: string): Promise<void> {
  const options = await context.newPage();
  try {
    await options.goto(`chrome-extension://${EXTENSION_ID}/options.html`);
    await options.evaluate(async () => {
      await chrome.storage.local.set({
        "settings:v1": {
          backend: "wasm",
          siteBackends: {},
          theme: "system",
          locale: "auto",
          hiddenPauseMs: 30000,
          queryDriverAllowlist: [],
          extraIncludeDirs: [],
          editorFontFamily: "monospace",
          editorTheme: "vs-dark",
          onboardingComplete: true
        }
      });
    });
    // Do not navigate until both real extension worlds are registered.
    const match = `${new URL(siteUrl).origin}/*`;
    await expect.poll(() => options.evaluate(async (pattern) => {
      const scripts = await chrome.scripting.getRegisteredContentScripts();
      const matching = scripts.filter((script) => script.matches?.includes(pattern));
      return {
        main: matching.some((script) => script.js?.includes("content-main.js")),
        isolated: matching.some((script) => script.js?.includes("content-isolated.js"))
      };
    }, match)).toEqual({ main: true, isolated: true });
  } finally {
    await options.close();
  }
}

async function visibleMonacoText(frame: FrameLocator): Promise<string> {
  return frame.locator("#ma-editor .monaco-editor .view-lines .view-line").evaluateAll((lines) =>
    lines.map((line) => (line.textContent ?? "").replace(/\u00a0/g, " ")).join("\n")
  );
}

async function nativeAceText(page: Page): Promise<string> {
  return page.locator("#editor").evaluate((element) => (element as AceElement).env.editor.getValue());
}

async function expectMirrored(
  page: Page,
  frame: FrameLocator,
  site: SiteFixture,
  text: string
): Promise<void> {
  await expect.poll(() => nativeAceText(page)).toBe(text);
  await expect.poll(() => visibleMonacoText(frame)).toBe(text);
  if (site.submissionTextarea) {
    await expect(page.locator(site.submissionTextarea)).toHaveValue(text);
  }
}

async function focusMonacoEnd(page: Page, frame: FrameLocator): Promise<void> {
  await frame.locator("#ma-editor .monaco-editor .view-lines").click({ position: { x: 16, y: 10 } });
  await page.keyboard.press("Control+End");
}

/** First rendered line of one self-test editor, with Monaco's NBSP restored. */
async function selfTestLine(frame: FrameLocator, cell: string): Promise<string> {
  const text = await frame.locator(`#ma-selftest-${cell} .view-line`).first().textContent();
  return (text ?? "").replace(/\u00a0/g, " ");
}

for (const site of SITES) {
  test(`keeps ${site.name} Ace takeover atomic during continuous keyboard input`, async () => {
    const profile = await mkdtemp(path.join(tmpdir(), "ma-site-ace-"));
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
      const html = await readFile(path.join("tests", "fixtures", site.file), "utf8");
      await context.route(site.url, (route) =>
        route.fulfill({ status: 200, contentType: "text/html", body: html })
      );
      await installAceFixture(context);
      await configureExtension(context, site.url);
      const page = await context.newPage();
      await page.goto(site.url);
      await page.bringToFront();
      const overlay = page.locator(OVERLAY);
      await expect(overlay).toHaveCount(1, { timeout: 20_000 });
      await expect(page.locator("[data-monaco-anywhere-overlay]")).toHaveCount(1);
      await expect(page.locator("#editor")).toHaveCSS("visibility", "hidden");
      const frame = page.frameLocator(OVERLAY);
      await expect(frame.locator("#ma-editor .monaco-editor")).toBeVisible({ timeout: 20_000 });
      await expectMirrored(page, frame, site, INITIAL_TEXT);
      const mountedFrame = await overlay.elementHandle();
      if (!mountedFrame) throw new Error("The takeover iframe disappeared before typing");

      let expected = INITIAL_TEXT;
      await focusMonacoEnd(page, frame);
      for (const burst of [
        " // first burst abcdefghijklmnopqrstuvwxyz",
        " 0123456789 second continuous burst",
        " final burst ABCDEFGHIJKLMNOPQRSTUVWXYZ"
      ]) {
        // Real keyboard events at full speed; no per-character synchronization.
        await page.keyboard.type(burst);
        expected += burst;
        await expectMirrored(page, frame, site, expected);
      }

      const externalText = "// replacement made through native Ace";
      await page.locator("#editor").evaluate((element, text) => {
        (element as AceElement).env.editor.setValue(text, -1);
      }, externalText);
      await expect.poll(() => visibleMonacoText(frame)).toBe(externalText);
      await expect.poll(() => nativeAceText(page)).toBe(externalText);
      await focusMonacoEnd(page, frame);
      const continuation = " and continued Monaco typing 0123456789";
      await page.keyboard.type(continuation);
      await expectMirrored(page, frame, site, externalText + continuation);

      await page.locator("#editor").evaluate((element) => {
        (element as AceElement).env.editor.setValue("", -1);
      });
      await expect.poll(() => visibleMonacoText(frame)).toBe("");
      await expect.poll(() => nativeAceText(page)).toBe("");
      await focusMonacoEnd(page, frame);
      expected = "// typed after native deletion abcdefghijklmnopqrstuvwxyz 0123456789";
      await page.keyboard.type(expected);
      await expectMirrored(page, frame, site, expected);

      // Keep the same iframe through several real 500 ms route polls and
      // 1.5 s context polls, including while AtCoder's source editor is hidden.
      for (let sample = 0; sample < 3; sample += 1) {
        await page.waitForTimeout(1_600);
        expect(await mountedFrame.evaluate((element) => element.isConnected)).toBe(true);
        await expect(overlay).toHaveCount(1);
        await expect(page.locator("[data-monaco-anywhere-overlay]")).toHaveCount(1);
        await expect(page.locator("#editor")).toHaveCSS("visibility", "hidden");
        await expectMirrored(page, frame, site, expected);
      }
      await expect(page.locator("html")).toHaveAttribute("data-submit-count", "0");
      expect(page.url()).toBe(site.url);
    } finally {
      await context.close();
      await rm(profile, { recursive: true, force: true });
    }
  });
}

test("runs an AtCoder self-test through the custom test service", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "ma-site-selftest-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-first-run"
    ]
  });
  const url = "https://atcoder.jp/contests/abc483/tasks/abc483_a";
  const postedBodies: URLSearchParams[] = [];
  let id = 0;
  let pending = false;
  let compileError = false;
  let resultDelayMs = 0;
  try {
    const html = await readFile(path.join("tests", "fixtures", "atcoder-task.html"), "utf8");
    await context.route(url, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: html })
    );
    // Stand in for AtCoder's custom test service: one result slot per contest,
    // keyed by an incrementing run id, exactly as the live endpoint behaves.
    await context.route("**/contests/abc483/custom_test/**", async (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        id += 1;
        pending = true;
        postedBodies.push(new URLSearchParams(request.postData() ?? ""));
        await route.fulfill({ status: 200, contentType: "text/plain", body: "" });
        return;
      }
      const finished = pending;
      pending = false;
      const failed = finished && compileError;
      if (finished && resultDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, resultDelayMs));
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          Result: {
            Id: id,
            Status: 3,
            ExitCode: failed ? -1 : 0,
            Error: failed ? "bWFpbi5jcHA6MToxOiBlcnJvcg==" : "",
            TimeConsumption: "1 ms",
            MemoryConsumption: "3496 KiB"
          },
          Stdout: failed ? "" : finished ? "3\n" : "",
          Stderr: failed ? "main.cpp:1:13: error: invalid use of 'this' in non-member function" : ""
        })
      });
    });
    await installAceFixture(context);
    await configureExtension(context, url);

    const page = await context.newPage();
    await page.goto(url);
    await page.bringToFront();
    const overlay = page.locator(OVERLAY);
    await expect(overlay).toHaveCount(1, { timeout: 20_000 });
    const frame = page.frameLocator(OVERLAY);
    await expect(frame.locator("#ma-editor .monaco-editor")).toBeVisible({ timeout: 20_000 });
    await expect(frame.locator("#ma-selftest")).toBeVisible();

    // The overlay grows into page space that the spacer reserves below #editor.
    // The height arrives through a rAF height report, a page-side spacer, and a
    // geometry frame, so poll instead of sampling once.
    await expect
      .poll(async () => Math.round((await overlay.boundingBox())?.height ?? 0))
      .toBeGreaterThan(500);

    // Collapsing returns the reserved space to the code editor; the floating
    // button is the way back. The panel eases down instead of snapping, so the
    // sampled frames include heights between the two endpoints.
    const collapseFrames = await frame.locator("#ma-selftest").evaluate(
      async (panel: HTMLElement) => {
        const start = Math.round(panel.getBoundingClientRect().height);
        const button = panel.querySelector<HTMLButtonElement>(
          '[data-selftest-action="collapse"]'
        );
        button?.click();
        const samples: number[] = [];
        const began = performance.now();
        await new Promise<void>((resolve) => {
          const step = (): void => {
            samples.push(Math.round(panel.getBoundingClientRect().height));
            if (performance.now() - began < 320) {
              requestAnimationFrame(step);
            } else {
              resolve();
            }
          };
          requestAnimationFrame(step);
        });
        return { start, samples };
      }
    );
    expect(collapseFrames.start).toBeGreaterThan(0);
    expect(
      collapseFrames.samples.some(
        (height) => height > 0 && height < collapseFrames.start
      )
    ).toBe(true);
    expect(collapseFrames.samples.at(-1)).toBe(0);

    await expect(frame.locator("#ma-selftest")).toBeHidden();
    await expect
      .poll(async () => Math.round((await overlay.boundingBox())?.height ?? 0))
      .toBeLessThan(500);
    // Reopening eases the same way, and the page spacer follows frame by frame,
    // so the page-side height also passes through intermediate values.
    const pageFrames = page.evaluate((selector) => {
      const overlayElement = document.querySelector(selector);
      const samples: number[] = [];
      const began = performance.now();
      return new Promise<number[]>((resolve) => {
        const step = (): void => {
          if (overlayElement) {
            samples.push(
              Math.round(overlayElement.getBoundingClientRect().height)
            );
          }
          if (performance.now() - began < 600) {
            requestAnimationFrame(step);
          } else {
            resolve(samples);
          }
        };
        requestAnimationFrame(step);
      });
    }, OVERLAY);
    await frame.locator('[data-selftest-action="expand"]').click();
    const pageSamples = await pageFrames;
    expect(
      pageSamples.some((height) => height > 430 && height < 610)
    ).toBe(true);
    await expect(frame.locator("#ma-selftest")).toBeVisible();
    await expect
      .poll(async () => Math.round((await overlay.boundingBox())?.height ?? 0))
      .toBeGreaterThan(500);

    await expect(frame.locator("[data-sample-index]")).toHaveCount(2);
    // Two chips fit, so no fade or arrow is offered and nothing scrolls.
    await expect(frame.locator(".ma-selftest-samples-edge")).toHaveCount(2);
    await expect(frame.locator(".ma-selftest-samples")).not.toHaveAttribute(
      "data-overflow",
      /.+/
    );
    const firstSample = frame.locator('[data-sample-index="1"]');
    await expect(firstSample).toHaveText("#1");
    await firstSample.click();
    await expect.poll(() => selfTestLine(frame, "input")).toBe("1 2");
    await expect.poll(() => selfTestLine(frame, "expected")).toBe("3");
    expect(await nativeAceText(page)).toBe(INITIAL_TEXT);

    // The small editors carry line numbers, like a real submission view.
    await expect(frame.locator("#ma-selftest-input .line-numbers")).toBeVisible();

    await frame.locator('[data-selftest-action="run"]').click();
    const status = frame.locator("#ma-selftest-status");
    await expect(status).toHaveAttribute("data-verdict", "accepted", { timeout: 20_000 });
    // Verdict colors adapt to the active Material palette and contrast mode.
    const colors = await status.evaluate((node) => {
      const style = getComputedStyle(node);
      const role = (name: string) => {
        const hex = style.getPropertyValue(`--mtrl-sys-color-${name}`).trim();
        if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`Missing color for ${name}`);
        const rgb = hex.slice(1).match(/../g)!.map((channel) => parseInt(channel, 16));
        return `rgb(${rgb.join(", ")})`;
      };
      return { success: role("success"), error: role("error"), warning: role("warning") };
    });
    expect(new Set(Object.values(colors)).size).toBe(3);
    await expect(status).toHaveCSS("color", colors.success);
    await expect.poll(() => selfTestLine(frame, "output")).toBe("3");
    // Nothing to mark when the output matches.
    await expect(frame.locator(".ma-selftest-line-mismatch")).toHaveCount(0);

    expect(postedBodies).toHaveLength(1);
    const post = postedBodies[0];
    expect(post?.get("csrf_token")).toBe("fixture-token");
    expect(post?.get("data.LanguageId")).toBe("6017");
    expect(post?.get("sourceCode")).toBe(INITIAL_TEXT);
    expect(post?.get("input")).toBe("1 2");

    // A different expectation must be reported as a wrong answer.
    await frame.locator("#ma-selftest-expected .monaco-editor .view-lines").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("4");
    await frame.locator('[data-selftest-action="run"]').click();
    await expect(status).toHaveAttribute("data-verdict", "wrong-answer", { timeout: 20_000 });
    await expect(status).toHaveCSS("color", colors.error);
    // Both sides mark the line that disagrees, so the mistake is visible.
    await expect(
      frame.locator("#ma-selftest-expected .ma-selftest-line-mismatch")
    ).toHaveCount(1);
    await expect(
      frame.locator("#ma-selftest-output .ma-selftest-line-mismatch")
    ).toHaveCount(1);

    // Emptying the expectation turns the next run into a run-only test.
    await frame.locator("#ma-selftest-expected .monaco-editor .view-lines").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await frame.locator('[data-selftest-action="run"]').click();
    await expect(status).toHaveAttribute("data-verdict", "finished", { timeout: 20_000 });
    await expect.poll(() => selfTestLine(frame, "output")).toBe("3");
    expect(postedBodies).toHaveLength(3);

    // The compiler log belongs in the output pane; the strip stays empty.
    compileError = true;
    await frame
      .locator("#ma-editor .monaco-editor .view-lines")
      .click({ position: { x: 16, y: 10 } });
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("int main(){ this is not cpp }");
    await frame.locator('[data-selftest-action="run"]').click();
    await expect(status).toHaveAttribute("data-verdict", "compile-error", { timeout: 20_000 });
    await expect(status).toHaveCSS("color", colors.warning);
    await expect.poll(() => selfTestLine(frame, "output")).toContain("main.cpp:1:13: error");
    expect(postedBodies).toHaveLength(4);
    expect(postedBodies[3]?.get("sourceCode")).toBe("int main(){ this is not cpp }");

    // Batch testing walks every sample, paints each chip with its verdict, and
    // stops on the first anomaly with that sample loaded.
    compileError = false;
    // Hold the first verdict so the per-sample fill is observable.
    resultDelayMs = 800;
    await frame.locator('[data-selftest-action="batch"]').click();
    await expect.poll(() => selfTestLine(frame, "input")).toBe("1 2");
    await expect.poll(() => selfTestLine(frame, "expected")).toBe("3");
    resultDelayMs = 0;
    const chipOne = frame.locator('[data-sample-index="1"]');
    const chipTwo = frame.locator('[data-sample-index="2"]');
    await expect(chipOne).toHaveAttribute("data-verdict", "accepted", { timeout: 20_000 });
    await expect(chipTwo).toHaveAttribute("data-verdict", "wrong-answer", { timeout: 20_000 });
    await expect(chipOne).toHaveCSS("color", colors.success);
    await expect(chipTwo).toHaveCSS("color", colors.error);
    await expect(status).toHaveAttribute("data-verdict", "wrong-answer");
    await expect.poll(() => selfTestLine(frame, "input")).toBe("10 20");
    await expect.poll(() => selfTestLine(frame, "expected")).toBe("30");
    await expect.poll(() => selfTestLine(frame, "output")).toBe("3");
    await expect(
      frame.locator("#ma-selftest-expected .ma-selftest-line-mismatch")
    ).toHaveCount(1);
    await expect(frame.locator('[data-selftest-action="batch"]')).toBeEnabled();
    expect(postedBodies).toHaveLength(6);
    expect(postedBodies[4]?.get("input")).toBe("1 2");
    expect(postedBodies[5]?.get("input")).toBe("10 20");

    // Autosave runs behind a debounce and reports through one status symbol in
    // the status row that site mode actually shows.
    const draftIndicator = frame.locator("#ma-editor-site-toolbar .ma-draft-state");
    await expect(draftIndicator).toBeVisible({ timeout: 15_000 });
    await expect(draftIndicator).toHaveAttribute("data-state", "saved");
    // Site mode hides the standalone toolbar, so exactly one indicator shows.
    await expect(frame.locator(".ma-toolbar .ma-draft-state")).toBeHidden();

    // An empty program is refused locally: no request, and the reason lands in
    // the output pane instead of a misleading server error.
    const sentBeforeEmpty = postedBodies.length;
    await frame
      .locator("#ma-editor .monaco-editor .view-lines")
      .click({ position: { x: 16, y: 10 } });
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await frame.locator('[data-selftest-action="run"]').click();
    await expect(status).toHaveAttribute("data-verdict", "failed", { timeout: 10_000 });
    await expect
      .poll(() => selfTestLine(frame, "output"))
      .not.toBe("");
    expect(postedBodies).toHaveLength(sentBeforeEmpty);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
