import { readFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

import { chromium, expect, test, type BrowserContext, type FrameLocator } from "@playwright/test";
import { WebSocketServer } from "ws";

const EXTENSION_ID = "lbblbboeepnenbmfnjllkombmkhjelej";
const DIST = path.resolve("dist");
const executablePath =
  process.env.CHROMIUM_EXECUTABLE ?? path.resolve("node_modules/.cache/chromium");
const INITIAL_TEXT = "int main() { return 0; }";
const OVERLAY = "iframe#monacoanywhere-editor-overlay";
const PAGE_URL = "https://hydro.ac/d/demo/p/2314/ide";
const FINAL_RECORD = {
  _id: "rid-1",
  status: 1,
  time: 9,
  memory: 2048,
  compilerTexts: [],
  testCases: [{ status: 1, message: "ExitCode: 0\n3\n" }]
};

async function configureExtension(context: BrowserContext): Promise<void> {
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
    // Do not navigate until both real extension worlds are registered. Declared
    // matches may be written as a wildcard (`*.hydro.ac`) or a bare origin.
    const url = new URL(PAGE_URL);
    const patterns = [`${url.origin}/*`, `https://*.${url.hostname}/*`];
    await expect.poll(() => options.evaluate(async (candidates) => {
      const scripts = await chrome.scripting.getRegisteredContentScripts();
      const matching = scripts.filter((script) =>
        script.matches?.some((pattern) => candidates.includes(pattern))
      );
      return {
        main: matching.some((script) => script.js?.includes("content-main.js")),
        isolated: matching.some((script) => script.js?.includes("content-isolated.js"))
      };
    }, patterns)).toEqual({ main: true, isolated: true });
  } finally {
    await options.close();
  }
}

async function selfTestLine(frame: FrameLocator, name: string): Promise<string> {
  // Monaco paints spaces as NBSP in the text layer.
  return (
    (await frame
      .locator(`#ma-selftest-${name} .view-lines`)
      .first()
      .textContent()) ?? ""
  )
    .replace(/\u00a0/g, " ")
    .trim();
}

test("runs a Hydro self-test over the site's record socket", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as AddressInfo).port;
  const socketRequests: string[] = [];
  server.on("connection", (_socket, request) => {
    socketRequests.push(request.url ?? "");
  });

  const profile = await mkdtemp(path.join(tmpdir(), "ma-hydro-selftest-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-first-run",
      // The mocked record socket lives on loopback; Chrome otherwise refuses
      // the public-page -> local-network WebSocket in this harness only.
      "--disable-features=LocalNetworkAccessChecks"
    ]
  });
  const postedBodies: string[] = [];
  const broadcast = (): void => {
    for (const client of server.clients) {
      client.send(JSON.stringify({ rdoc: FINAL_RECORD }));
    }
  };
  let broadcaster: ReturnType<typeof setInterval> | undefined;
  try {
    const html = (
      await readFile(path.join("tests", "fixtures", "hydro-ide.html"), "utf8")
    ).replace("__WS_PREFIX__", `ws://127.0.0.1:${port}/`);
    await context.route(PAGE_URL, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: html })
    );
    // Hydro's pretest entry answers with the issued record id; the judged
    // record itself only arrives on the record socket.
    await context.route("**/d/demo/p/2314/submit", async (route) => {
      postedBodies.push(route.request().postData() ?? "");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ rid: "rid-1" })
      });
    });
    await configureExtension(context);

    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.bringToFront();
    const overlay = page.locator(OVERLAY);
    await expect(overlay).toHaveCount(1, { timeout: 20_000 });
    const frame = page.frameLocator(OVERLAY);
    await expect(frame.locator("#ma-selftest")).toBeVisible({ timeout: 20_000 });

    // The overlay covers exactly the slot the adapter located, even though the
    // panel below it is expanded.
    await expect
      .poll(async () => {
        const overlayHeight = Math.round((await overlay.boundingBox())?.height ?? 0);
        const slotHeight = await page.evaluate(() =>
          Math.round(document.querySelector('textarea[name="code"]')!.getBoundingClientRect().height)
        );
        return overlayHeight - slotHeight;
      })
      .toBe(0);

    // Hydro's own pretest panel would show a second self-test UI. It is closed
    // through Hydro's toggle — which is then hidden — so Allotment reflows
    // instead of leaving the pane's empty band behind.
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.getElementById("pretest-toggle")!).display
        )
      )
      .toBe("none");
    await expect
      .poll(() =>
        page.evaluate(() => document.getElementById("pretest-pane") === null)
      )
      .toBe(true);
    // The panel's own run button would feed that closed panel; it is hidden too.
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.getElementById("pretest-run")!).display
        )
      )
      .toBe("none");

    // The statement's own sample pair becomes a chip and fills the stdin editor.
    await expect(frame.locator("[data-sample-index]")).toHaveCount(1);
    await frame.locator('[data-sample-index="1"]').click();
    await expect(frame.locator("#ma-selftest-input .view-lines")).toHaveCount(1, {
      timeout: 20_000
    });
    await expect(frame.locator("#ma-selftest-expected .view-lines")).toHaveCount(1, {
      timeout: 20_000
    });
    await expect.poll(() => selfTestLine(frame, "input")).toBe("1 2");
    await expect.poll(() => selfTestLine(frame, "expected")).toBe("3");

    await frame.locator('[data-selftest-action="run"]').click();
    const status = frame.locator("#ma-selftest-status");
    // The transport subscribes before submitting; resend until it is listening.
    broadcaster = setInterval(broadcast, 20);
    await expect(status).toHaveAttribute("data-verdict", "accepted", { timeout: 20_000 });
    clearInterval(broadcaster);
    await expect.poll(() => selfTestLine(frame, "output")).toBe("3");
    await expect(status).toContainText("9 ms");
    await expect(status).toContainText("2048 KiB");

    expect(socketRequests.length).toBeGreaterThan(0);
    expect(socketRequests[0]).toContain("/record-conn?pretest=1");
    expect(postedBodies).toHaveLength(1);
    expect(JSON.parse(postedBodies[0] ?? "null")).toEqual({
      lang: "cc.cc17o2",
      code: INITIAL_TEXT,
      input: ["1 2"],
      pretest: true
    });
  } finally {
    clearInterval(broadcaster);
    await context.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(profile, { recursive: true, force: true });
  }
});

test("grows and resizes Hydro submit without losing API samples or editor state", async () => {
  const profile = await mkdtemp(path.join(tmpdir(), "ma-hydro-submit-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    viewport: { width: 1280, height: 1100 },
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-first-run"
    ]
  });
  const detailUrl = "https://hydro.ac/d/demo/p/2314?tid=homework-42";
  const submitUrl = "https://hydro.ac/d/demo/p/2314/submit?tid=homework-42";
  // The live deployment returns a JSON-stringified language map in pdoc.content.
  const statement = [
    "## Sample",
    "```input1",
    "5 7",
    "1 4 1",
    "1 3 300",
    "3 1 10",
    "1 2 16",
    "2 3 100",
    "2 5 15",
    "5 3 20",
    "```",
    "```output1",
    "61",
    "```"
  ].join("\n");
  try {
    const html = await readFile("tests/fixtures/hydro-submit.html", "utf8");
    await context.route(submitUrl, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: html })
    );
    await context.route(detailUrl, (route) => {
      if (route.request().headers().accept !== "application/json") {
        return route.fulfill({ status: 406, body: "JSON required" });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          pdoc: { content: JSON.stringify({ en: statement, zh: statement }) }
        })
      });
    });
    await configureExtension(context);
    const page = await context.newPage();
    await page.goto(submitUrl);
    await page.bringToFront();
    const overlay = page.locator(OVERLAY);
    const frame = page.frameLocator(OVERLAY);
    const grip = page.locator("[data-monaco-anywhere-resize]");
    await expect(frame.locator("#ma-editor .monaco-editor")).toBeVisible({ timeout: 20_000 });
    await expect(frame.locator("#ma-selftest")).toBeVisible();
    await expect(grip).toBeVisible();

    const layout = async () => {
      const outer = await page.evaluate((selector) => ({
        target: document.querySelector('textarea[name="code"]')!.getBoundingClientRect().height,
        overlay: document.querySelector(selector)!.getBoundingClientRect().height,
        following: document.querySelector("#upload-row")!.getBoundingClientRect().top + scrollY
      }), OVERLAY);
      const inner = await frame.locator("body").evaluate(() => ({
        editor: document.querySelector("#ma-editor")!.getBoundingClientRect().height,
        panel: document.querySelector("#ma-selftest")!.getBoundingClientRect().height,
        timeOrigin: performance.timeOrigin
      }));
      return { ...outer, ...inner };
    };
    await expect.poll(async () => {
      const size = await layout();
      return Math.round(size.overlay - size.target - size.panel);
    }).toBe(0);
    const expanded = await layout();
    expect(expanded.editor).toBeGreaterThan(300);
    expect(expanded.target).toBe(425);
    expect(expanded.following).toBeGreaterThan(
      (await overlay.boundingBox())!.y + expanded.overlay
    );

    // There is no statement DOM on this form; the chip comes from the JSON GET,
    // keeps the homework scope, and deduplicates identical translations.
    await expect(frame.locator("[data-sample-index]")).toHaveCount(1);
    await frame.locator('[data-sample-index="1"]').click();
    await expect.poll(async () =>
      (await frame.locator("#ma-selftest-input .view-line").first().textContent())?.replace(/\u00a0/g, " ")
    ).toBe("5 7");
    await expect.poll(() => selfTestLine(frame, "expected")).toBe("61");
    await expect(page.locator('textarea[name="code"]')).toHaveValue(INITIAL_TEXT);

    await frame.locator('[data-selftest-action="collapse"]').click();
    await expect(frame.locator("#ma-selftest")).toBeHidden();
    await expect.poll(async () => {
      const size = await layout();
      return Math.round(size.overlay - size.target);
    }).toBe(0);
    const collapsed = await layout();
    expect(collapsed.editor).toBeCloseTo(expanded.editor, 0);
    expect(expanded.following - collapsed.following).toBeCloseTo(expanded.panel, 0);
    await frame.locator('[data-selftest-action="expand"]').click();
    await expect.poll(async () => (await layout()).overlay).toBe(expanded.overlay);

    // Capture must retain the drag even when the pointer crosses into the iframe.
    const handle = (await grip.boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 60, { steps: 6 });
    await page.mouse.move(x, y + 120, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => (await layout()).target).toBe(expanded.target + 120);
    await expect.poll(async () => (await layout()).editor).toBe(expanded.editor + 120);
    const dragged = await layout();
    expect(dragged.following - expanded.following).toBeCloseTo(120, 0);
    expect(dragged.timeOrigin).toBe(expanded.timeOrigin);
    await expect.poll(() => selfTestLine(frame, "expected")).toBe("61");

    await grip.press("ArrowUp");
    await expect.poll(async () => (await layout()).target).toBe(expanded.target + 100);
    for (let step = 0; step < 6; step += 1) await grip.press("Shift+ArrowUp");
    await expect.poll(async () => (await layout()).target).toBe(240);
    await grip.press("ArrowDown");
    await expect.poll(async () => (await layout()).target).toBe(260);
    expect((await layout()).timeOrigin).toBe(expanded.timeOrigin);

    // Route teardown returns the native textarea and its exact sizing styles.
    await page.evaluate((url) => history.pushState(null, "", url), detailUrl);
    await expect(overlay).toHaveCount(0);
    await expect(grip).toHaveCount(0);
    await expect(page.locator("[data-monaco-anywhere-selftest-spacer]")).toHaveCount(0);
    expect(await page.locator('textarea[name="code"]').evaluate((element: HTMLTextAreaElement) => ({
      height: element.getBoundingClientRect().height,
      inlineHeight: element.style.getPropertyValue("height"),
      priority: element.style.getPropertyPriority("height"),
      minHeight: element.style.getPropertyValue("min-height"),
      maxHeight: element.style.getPropertyValue("max-height"),
      resize: getComputedStyle(element).resize,
      visibility: getComputedStyle(element).visibility
    }))).toEqual({
      height: 200,
      inlineHeight: "200px",
      priority: "important",
      minHeight: "",
      maxHeight: "",
      resize: "vertical",
      visibility: "visible"
    });
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
