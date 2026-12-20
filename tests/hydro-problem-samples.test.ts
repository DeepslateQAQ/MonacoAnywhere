import { describe, expect, it, vi } from "vitest";

import { loadHydroProblemSamples } from "../extension/src/content/hydro-problem-samples";
import {
  extractHydroSamples,
  limitHydroSamples,
  pairHydroSamples,
  parseHydroStatementSamples
} from "../extension/src/sites/hydro-samples";

const LIVE_INPUT = "5 7\n1 4 1\n1 3 300\n3 1 10\n1 2 16\n2 3 100\n2 5 15\n5 3 20";
const LIVE_MARKDOWN = `## Problem\n\n\`\`\`input1\n${LIVE_INPUT}\n\`\`\`\n\n\`\`\`output1\n61\n\`\`\``;
const PAGE = "https://school.example/d/SZXQ/p/5313/submit?tid=homework-42";

function json(payload: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(payload), {
    ...init,
    headers
  });
}

function load(payload: unknown, url = PAGE) {
  return loadHydroProblemSamples({
    url: new URL(url),
    signal: new AbortController().signal,
    fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(json(payload))
  });
}

function fence(kind: string, text: string): string {
  return `\`\`\`${kind}\n${text}\n\`\`\``;
}

describe("Hydro problem statements", () => {
  it("reads the actual localized multiline Hydro fence shape without duplicate translations", async () => {
    const samples = await load({
      pdoc: { content: JSON.stringify({ en: LIVE_MARKDOWN, zh: LIVE_MARKDOWN.replace("Problem", "题目描述") }) }
    });
    expect(samples).toEqual([{ input: LIVE_INPUT, output: "61" }]);
  });

  it("pairs each translation independently, including missing outputs", async () => {
    expect(await load({
      pdoc: { content: JSON.stringify({
        zh: [fence("output2", "二"), fence("input2", "2"), fence("input1", "1")].join("\n"),
        en: [fence("output1", "one"), fence("input1", "1")].join("\n")
      }) }
    })).toEqual([
      { input: "1", output: "" },
      { input: "2", output: "二" },
      { input: "1", output: "one" }
    ]);
  });

  it("supports current inline statement entries even when legacy content is empty", async () => {
    expect(await load({
      pdoc: { content: "", reference: { domainId: "source", pid: 7 } },
      statements: [
        { name: "zh.md", lang: "zh", content: LIVE_MARKDOWN },
        { name: "en.md", lang: "en", content: LIVE_MARKDOWN }
      ]
    })).toEqual([{ input: LIVE_INPUT, output: "61" }]);
    expect(await load({
      pdoc: { content: JSON.stringify([{ name: "zh.md", lang: "zh", content: LIVE_MARKDOWN }]) }
    })).toEqual([{ input: LIVE_INPUT, output: "61" }]);
    expect(await load({
      pdoc: { content: "" },
      statements: [
        { name: "input.md", lang: "zh", content: fence("input1", "7") },
        { name: "output.md", lang: "zh", content: fence("output1", "49") }
      ]
    })).toEqual([{ input: "7", output: "49" }]);
  });

  it("reads headings with ordinary fences and preserves meaningful indentation", async () => {
    const markdown = [
      "## Sample Input 2", "", "~~~text", "  2 3  ", "~~~", "",
      "## Sample Output 2", "", "```", "5", "```", "",
      "Input 1", "-------", "", "```text", "1 2", "```", "",
      "Output 1", "--------", "", "```", "3", "```"
    ].join("\r\n");
    expect(await load({ pdoc: { content: markdown } })).toEqual([
      { input: "1 2", output: "3" },
      { input: "  2 3  ", output: "5" }
    ]);
  });

  it("keeps Markdown fences after raw HTML when the statement format is Markdown", () => {
    expect(parseHydroStatementSamples(`<div>intro</div>\n${LIVE_MARKDOWN}`, false))
      .toEqual([{ input: LIVE_INPUT, output: "61" }]);
  });

  it("ignores heading-like lines inside unrelated code and incomplete fences", () => {
    expect(parseHydroStatementSamples([
      "```cpp", "## Sample Input 1", "```", "",
      "## Input Format", "```", "not a sample", "```", "",
      "```input1", "incomplete"
    ].join("\n"))).toEqual([]);
    expect(parseHydroStatementSamples("# Description\nNo examples here.")).toEqual([]);
  });

  it("keeps existing numbered and unnumbered pairing with newline normalization", () => {
    expect(pairHydroSamples([
      { heading: "输出数据 2", text: "\r\nsecond\r\n" },
      { heading: "输入数据 2", text: "\r\n  2\r\n3  \r\n" },
      { heading: "Sample Input 1", text: "1" },
      { heading: "Sample Output 99", text: "orphan" },
      { heading: "Sample Input", text: "plain 1" },
      { heading: "Sample Input", text: "plain 2" },
      { heading: "Sample Output", text: "plain output" }
    ])).toEqual([
      { input: "1", output: "" },
      { input: "  2\n3  ", output: "second" },
      { input: "plain 1", output: "plain output" },
      { input: "plain 2", output: "" }
    ]);
  });

  it("deduplicates before applying the 20 sample and 512 KiB UTF-8 limits", async () => {
    const markdown = Array.from({ length: 22 }, (_, i) => fence(`input${i + 1}`, String(i))).join("\n");
    const samples = await load({ pdoc: { content: markdown } });
    expect(samples).toHaveLength(20);
    expect(samples[19]).toEqual({ input: "19", output: "" });
    const exact = { input: "界".repeat(174762), output: "ab" };
    expect(limitHydroSamples([[exact], [exact, { input: "x", output: "" }]])).toEqual([exact]);
    expect(limitHydroSamples([[{ input: exact.input, output: "abc" }]])).toEqual([]);
  });

  it("returns no samples only for an actual readable statement", async () => {
    expect(await load({ pdoc: { content: "# Description\nNo samples." } })).toEqual([]);
    for (const payload of [
      {}, { pdoc: {} }, { pdoc: { content: 7 } }, { pdoc: { content: "" } },
      { pdoc: { content: JSON.stringify({ zh: 42 }) } },
      { pdoc: { content: "" }, statements: [{ name: "zh.md", lang: "zh", file: "statement.md" }] },
      { pdoc: { content: LIVE_MARKDOWN }, statements: {} }
    ]) {
      await expect(load(payload)).rejects.toThrow(/Hydro/u);
    }
  });
});

describe("Hydro rendered sample blocks", () => {
  it("reads language-inputN/outputN code classes before generated headings exist", () => {
    const pres = [
      ["language-output2", "\r\n4\r\n"],
      ["hljs language-input2", "  2 2  \r\n"],
      ["language-input1", "1\n"]
    ].map(([className, text]) => ({
      textContent: `Copy\n1\n${text}`,
      querySelector: () => ({ getAttribute: () => className, textContent: text })
    }));
    const root = { querySelectorAll: (selector: string) => selector === "pre" ? pres : [] };
    const doc = { querySelector: () => root } as unknown as Document;
    expect(extractHydroSamples(doc)).toEqual([
      { input: "1", output: "" },
      { input: "  2 2  ", output: "4" }
    ]);
  });
});

describe("Hydro problem detail requests", () => {
  it.each([
    [PAGE, "https://school.example/d/SZXQ/p/5313?tid=homework-42"],
    ["https://private.example/d/team/p/A/ide?tid=contest&lang=zh#editor", "https://private.example/d/team/p/A?tid=contest&lang=zh"],
    ["http://localhost:8080/p/7?tid=one", "http://localhost:8080/p/7?tid=one"]
  ])("keeps the exact problem/domain/contest scope for %s", async (page, detail) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ pdoc: { content: LIVE_MARKDOWN } }));
    const signal = new AbortController().signal;
    expect(await loadHydroProblemSamples({ url: new URL(page), signal, fetchImpl }))
      .toEqual([{ input: LIVE_INPUT, output: "61" }]);
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(detail, {
      method: "GET", mode: "same-origin", credentials: "same-origin", redirect: "error",
      headers: { Accept: "application/json" }, signal
    });
  });

  it.each([
    "https://example.com/d/team/homework/123",
    "https://example.com/p/7/submit/other",
    "https://example.com/contest/1/p/7",
    "file:///p/7/submit",
    "https://user:secret@example.com/p/7"
  ])("refuses unsupported routes before making a request: %s", async (url) => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(loadHydroProblemSamples({ url: new URL(url), signal: new AbortController().signal, fetchImpl }))
      .rejects.toThrow(/supported Hydro/u);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects login HTML, HTTP failures, invalid JSON and redirects", async () => {
    const responses = [
      new Response("<h1>Sign in</h1>", { headers: { "Content-Type": "text/html" } }),
      json({ error: "Forbidden" }, { status: 403 }),
      new Response("{", { headers: { "Content-Type": "application/json" } }),
      json({}, { status: 302, headers: { Location: "/login" } })
    ];
    const redirected = json({ pdoc: { content: LIVE_MARKDOWN } });
    Object.defineProperties(redirected, {
      redirected: { value: true }, url: { value: "https://other.example/p/5313" }
    });
    responses.push(redirected);
    for (const response of responses) {
      await expect(loadHydroProblemSamples({
        url: new URL(PAGE), signal: new AbortController().signal,
        fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(response)
      })).rejects.toThrow();
    }
    await expect(loadHydroProblemSamples({
      url: new URL(PAGE), signal: new AbortController().signal,
      fetchImpl: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Network unavailable"))
    })).rejects.toThrow("Network unavailable");
  });

  it("bounds streamed responses and statement text even without Content-Length", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(8 * 1024 * 1024 + 1)); }
    });
    await expect(loadHydroProblemSamples({
      url: new URL(PAGE), signal: new AbortController().signal,
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response(stream, { headers: { "Content-Type": "application/json" } }))
    })).rejects.toThrow(/too large/u);
    await expect(load({ pdoc: { content: "x".repeat(4 * 1024 * 1024 + 1) } })).rejects.toThrow(/statement is too large/u);
  });

  it("honors cancellation before requesting and while waiting for the response body", async () => {
    const before = new AbortController();
    before.abort();
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(loadHydroProblemSamples({ url: new URL(PAGE), signal: before.signal, fetchImpl }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(fetchImpl).not.toHaveBeenCalled();

    const during = new AbortController();
    const { promise: reading, resolve: begin } = Promise.withResolvers<void>();
    const cancelled = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull() { begin(); }, cancel: cancelled
    }, { highWaterMark: 0 });
    const pending = loadHydroProblemSamples({
      url: new URL(PAGE), signal: during.signal,
      fetchImpl: vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { headers: { "Content-Type": "application/json" } }))
    });
    await reading;
    during.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toHaveBeenCalledOnce();
  });
});
