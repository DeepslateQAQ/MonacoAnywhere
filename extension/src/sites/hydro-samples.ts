/*
 * Sample extraction from a Hydro statement.
 *
 * Hydro accepts both ordinary sample headings and inputN/outputN code fences.
 * Rendered DOM and API statements share the pairing, normalization and limits
 * below; no Markdown renderer or live DOM insertion is needed for API content.
 */

import { ATCODER_CUSTOM_TEST_TEXT_LIMIT } from "../shared/site-protocol.js";

export interface HydroSample {
  readonly input: string;
  readonly output: string;
}

export interface HydroSampleBlock {
  readonly heading: string;
  readonly text: string;
}

const MAX_SAMPLE_COUNT = 20;
const MAX_SAMPLE_BYTES = ATCODER_CUSTOM_TEST_TEXT_LIMIT;
const TEXT_ENCODER = new TextEncoder();
const HEADING_WHITESPACE = /\s+/gu;
const LINE_BREAKS = /\r\n?/gu;

const INPUT_HEADING =
  /^(?:输入数据|输入样例|样例输入|输入用例|input(?:\s+(?:data|example))?|sample\s+input)\s*[:：]?\s*(\d+)?$/iu;
const OUTPUT_HEADING =
  /^(?:输出数据|输出样例|样例输出|输出用例|output(?:\s+(?:data|example))?|sample\s+output)\s*[:：]?\s*(\d+)?$/iu;

/** Strip a block's surrounding blank lines and unify line endings. */
export function normalizeHydroSampleText(text: string): string {
  return text
    .replace(LINE_BREAKS, "\n")
    .replace(/^\n+/u, "")
    .replace(/\n+$/u, "");
}

function headingOf(text: string): string {
  return text.replace(HEADING_WHITESPACE, " ").trim();
}

function sampleIndex(digits: string | undefined): number | null {
  if (digits === undefined) {
    return null;
  }
  const index = Number.parseInt(digits, 10);
  return Number.isSafeInteger(index) ? index : null;
}

/**
 * Pair headings into samples: numbered ones by their number (ordered), and
 * unnumbered ones by occurrence. Outputs never create a sample on their own,
 * and a missing output stays empty so the panel treats it as run-only.
 */
export function pairHydroSamples(
  blocks: readonly HydroSampleBlock[]
): HydroSample[] {
  const numberedInputs = new Map<number, string>();
  const numberedOutputs = new Map<number, string>();
  const plainInputs: string[] = [];
  const plainOutputs: string[] = [];

  for (const block of blocks) {
    const heading = headingOf(block.heading);
    const input = INPUT_HEADING.exec(heading);
    if (input) {
      const index = sampleIndex(input[1]);
      if (index === null) {
        plainInputs.push(normalizeHydroSampleText(block.text));
      } else if (!numberedInputs.has(index)) {
        numberedInputs.set(index, normalizeHydroSampleText(block.text));
      }
      continue;
    }
    const output = OUTPUT_HEADING.exec(heading);
    if (!output) {
      continue;
    }
    const index = sampleIndex(output[1]);
    if (index === null) {
      plainOutputs.push(normalizeHydroSampleText(block.text));
    } else if (!numberedOutputs.has(index)) {
      numberedOutputs.set(index, normalizeHydroSampleText(block.text));
    }
  }

  const samples: HydroSample[] = [];
  for (const index of [...numberedInputs.keys()].sort((a, b) => a - b)) {
    samples.push({
      input: numberedInputs.get(index) ?? "",
      output: numberedOutputs.get(index) ?? ""
    });
  }
  for (let position = 0; position < plainInputs.length; position += 1) {
    samples.push({
      input: plainInputs[position] ?? "",
      output: plainOutputs[position] ?? ""
    });
  }
  return samples;
}

function collectBlocks(root: Element): HydroSampleBlock[] {
  const blocks: HydroSampleBlock[] = [];
  const classified = new Set<Element>();
  for (const pre of root.querySelectorAll("pre")) {
    const code = pre.querySelector("code");
    const language = (code?.getAttribute("class") ?? "")
      .split(/\s+/u)
      .map((name) => /^language-(input|output)(\d*)$/iu.exec(name))
      .find((match) => match !== null);
    if (!language) continue;
    classified.add(pre);
    blocks.push({
      heading: `Sample ${language[1]} ${language[2]}`,
      text: code?.textContent ?? ""
    });
  }
  for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const title = headingOf(heading.textContent ?? "");
    if (!INPUT_HEADING.test(title) && !OUTPUT_HEADING.test(title)) continue;
    // Never borrow a later sample's block when this heading has no content.
    let cursor: Element | null = heading.nextElementSibling;
    let pre: Element | null = null;
    while (cursor && !pre && !/^H[1-6]$/iu.test(cursor.tagName)) {
      pre = cursor.matches("pre") ? cursor : cursor.querySelector("pre");
      cursor = cursor.nextElementSibling;
    }
    if (pre && !classified.has(pre)) {
      blocks.push({ heading: title, text: pre.textContent ?? "" });
    }
  }
  return blocks;
}

/**
 * Read the sample-bearing subset of Markdown: fenced inputN/outputN blocks and
 * ordinary fences immediately following sample headings. Code inside a fence
 * is always literal, including any heading-like lines.
 */
function markdownBlocks(statement: string): HydroSampleBlock[] {
  const blocks: HydroSampleBlock[] = [];
  const lines = statement.replace(LINE_BREAKS, "\n").split("\n");
  let heading: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*([^ \t`]*)[^\n]*$/u.exec(line);
    if (fence) {
      const marker = fence[1] ?? "";
      const language = /^(input|output)(\d*)$/iu.exec(fence[2] ?? "");
      const title = language
        ? `Sample ${language[1]} ${language[2]}`
        : heading;
      const text: string[] = [];
      let closed = false;
      while (++index < lines.length) {
        const body = lines[index] ?? "";
        const closing = /^ {0,3}(`+|~+)[ \t]*$/u.exec(body)?.[1];
        if (closing && closing[0] === marker[0] && closing.length >= marker.length) {
          closed = true;
          break;
        }
        text.push(body);
      }
      if (closed && title) blocks.push({ heading: title, text: text.join("\n") });
      heading = null;
      continue;
    }
    const title = headingOf(
      line.replace(/^ {0,3}#{1,6}[ \t]+/u, "").replace(/[ \t]+#+[ \t]*$/u, "")
    );
    if (INPUT_HEADING.test(title) || OUTPUT_HEADING.test(title)) {
      heading = title;
    } else if (line.trim() && !/^ {0,3}(?:=+|-+)[ \t]*$/u.test(line)) {
      heading = null;
    }
  }
  return blocks;
}

/** Parse one translation; HTML is inspected only in a detached document. */
export function parseHydroStatementSamples(
  statement: string,
  html = false
): HydroSample[] {
  return pairHydroSamples(
    html
      ? collectBlocks(new DOMParser().parseFromString(statement, "text/html").body)
      : markdownBlocks(statement)
  );
}

/** Deduplicate complete pairs and reserve the same bounded panel payload. */
export function limitHydroSamples(
  groups: Iterable<readonly HydroSample[]>
): HydroSample[] {
  const samples: HydroSample[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const group of groups) {
    for (const sample of group) {
      const key = `${sample.input}\u0000${sample.output}`;
      if (seen.has(key)) continue;
      bytes +=
        TEXT_ENCODER.encode(sample.input).byteLength +
        TEXT_ENCODER.encode(sample.output).byteLength;
      if (samples.length >= MAX_SAMPLE_COUNT || bytes > MAX_SAMPLE_BYTES) {
        return samples;
      }
      seen.add(key);
      samples.push(sample);
    }
  }
  return samples;
}

/**
 * Read every sample pair from the rendered statement.
 *
 * Statements repeat themselves per language, so identical pairs are dropped and
 * the list stops at 20 samples or 512 KiB, matching what one pretest can carry.
 */
export function extractHydroSamples(doc: Document): HydroSample[] {
  const root =
    doc.querySelector("#problem-content") ??
    doc.querySelector(".problem-content") ??
    doc.querySelector(".typo") ??
    doc.body;
  if (!root) {
    return [];
  }
  return limitHydroSamples([pairHydroSamples(collectBlocks(root))]);
}
