/*
 * Sample extraction from an AtCoder task statement.
 *
 * AtCoder renders each sample as a heading (`Sample Input 1`, `入力例 2`, …)
 * immediately followed by a `<pre>`, inside a `#task-statement` container that
 * may repeat the statement once per language. This module reads that markup
 * with plain DOM queries and string handling so it can be unit-tested against
 * the fixture DOM and stay independent of the editor overlay.
 */

import { ATCODER_CUSTOM_TEST_TEXT_LIMIT } from "../shared/site-protocol.js";

export interface AtCoderSample {
  readonly input: string;
  readonly output: string;
}

export interface SampleBlock {
  readonly heading: string;
  readonly text: string;
}

const MAX_SAMPLE_COUNT = 20;
// `Node.TEXT_NODE`, kept as a literal so this module also runs against the
// fixture DOM in tests, where no global `Node` exists.
const TEXT_NODE = 3;

const HEADING_WHITESPACE = /\s+/gu;
const LINE_BREAKS = /\r\n?/gu;
const INPUT_HEADING =
  /^(?:sample\s+input|input\s+example|入力例|サンプル入力)\s*[:：]?\s*(\d+)?$/iu;
const OUTPUT_HEADING =
  /^(?:sample\s+output|output\s+example|出力例|サンプル出力)\s*[:：]?\s*(\d+)?$/iu;

const TEXT_ENCODER = new TextEncoder();

/**
 * Normalize one sample's text: unify line endings and drop the blank lines
 * that surround a `<pre>` block. Interior spacing and indentation are kept
 * because they can be significant for a sample.
 */
export function normalizeSampleText(text: string): string {
  return text
    .replace(LINE_BREAKS, "\n")
    .replace(/^\n+/u, "")
    .replace(/\n+$/u, "");
}

function headingOf(text: string): string {
  return text.replace(HEADING_WHITESPACE, " ").trim();
}

/**
 * Read a heading's own text.
 *
 * AtCoder appends a "Copy" control inside each sample `<h3>`, so its
 * `textContent` reads `Sample Input 1Copy`. Only the heading's direct text
 * nodes describe the sample, and that also keeps any future control from
 * breaking the match.
 */
function ownText(element: Element): string {
  let text = "";
  for (const node of element.childNodes) {
    if (node.nodeType === TEXT_NODE) {
      text += node.textContent ?? "";
    }
  }
  return headingOf(text);
}

function sampleIndex(digits: string | undefined): number | null {
  if (digits === undefined) {
    return null;
  }
  const index = Number.parseInt(digits, 10);
  return Number.isSafeInteger(index) ? index : null;
}

/**
 * Pair input and output blocks into samples.
 *
 * Numbered headings pair across the whole list by their number, sorted by that
 * number, so a statement that repeats itself in two languages still yields one
 * sample per index. Unnumbered headings pair by occurrence order. Outputs never
 * create a sample on their own, and a missing output stays empty (run-only).
 */
export function pairAtCoderSamples(
  blocks: readonly SampleBlock[]
): AtCoderSample[] {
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
        plainInputs.push(block.text);
      } else if (!numberedInputs.has(index)) {
        numberedInputs.set(index, block.text);
      }
      continue;
    }
    const output = OUTPUT_HEADING.exec(heading);
    if (!output) {
      continue;
    }
    const index = sampleIndex(output[1]);
    if (index === null) {
      plainOutputs.push(block.text);
    } else if (!numberedOutputs.has(index)) {
      numberedOutputs.set(index, block.text);
    }
  }

  const samples: AtCoderSample[] = [];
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

function collectBlocks(scope: Element): SampleBlock[] {
  const blocks: SampleBlock[] = [];
  for (const heading of scope.querySelectorAll("h3")) {
    const text = ownText(heading);
    if (!INPUT_HEADING.test(text) && !OUTPUT_HEADING.test(text)) {
      continue;
    }
    const pre = heading.parentElement?.querySelector("pre");
    if (!pre) {
      continue;
    }
    blocks.push({ heading: text, text: normalizeSampleText(pre.textContent ?? "") });
  }
  return blocks;
}

/**
 * Read every sample pair from the task statement, in statement order.
 *
 * Duplicate pairs (the same statement repeated for another language) are
 * dropped, and the list stops at 20 samples or 512 KiB of sample text, matching
 * what a custom-test submission can carry.
 */
export function extractAtCoderSamples(doc: Document): AtCoderSample[] {
  const root = doc.querySelector("#task-statement");
  if (!root) {
    return [];
  }
  const containers = root.querySelectorAll("span.lang");
  const scopes: readonly Element[] =
    containers.length > 0 ? Array.from(containers) : [root];

  const samples: AtCoderSample[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const scope of scopes) {
    for (const sample of pairAtCoderSamples(collectBlocks(scope))) {
      const key = `${sample.input}\u0000${sample.output}`;
      if (seen.has(key)) {
        continue;
      }
      bytes +=
        TEXT_ENCODER.encode(sample.input).byteLength +
        TEXT_ENCODER.encode(sample.output).byteLength;
      if (samples.length >= MAX_SAMPLE_COUNT || bytes > ATCODER_CUSTOM_TEST_TEXT_LIMIT) {
        return samples;
      }
      seen.add(key);
      samples.push(sample);
    }
  }
  return samples;
}
