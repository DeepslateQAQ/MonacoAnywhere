/*
 * Line-level comparison for the self-test panel.
 *
 * A judge's feedback is "wrong answer"; what the user needs is *which* lines
 * disagree. Comparing line N to line N would misreport everything after the
 * first insertion or deletion, so this runs a longest-common-subsequence diff
 * and reports the lines that had no counterpart on either side.
 *
 * Both sides use the judge's own normalization, so a difference that the
 * verdict ignores (trailing spaces, final blank lines) never highlights.
 */

import { normalizeJudgeText } from "./selftest-verdict.js";

export interface OutputDiff {
  /** 1-based line numbers in the expected output with no counterpart. */
  readonly expected: readonly number[];
  /** 1-based line numbers in the actual output with no counterpart. */
  readonly actual: readonly number[];
}

/** Above this, highlighting costs more than it explains; show nothing. */
const MAX_DIFF_LINES = 1_000;

const EMPTY: OutputDiff = { expected: [], actual: [] };

function splitLines(text: string): string[] {
  const normalized = normalizeJudgeText(text);
  return normalized === "" ? [] : normalized.split("\n");
}

/**
 * Compare expected and actual output line by line.
 *
 * Lines present on both sides (in order) stay unmarked; lines only on one side
 * are reported, so a single inserted line does not mark the whole rest of the
 * file. An empty expected output means the user asked for a run without a
 * verdict, so there is nothing to compare; an empty *actual* output is a real
 * answer (the program printed nothing) and marks every expected line. Returns
 * nothing when the input is too large.
 */
export function diffOutputLines(expected: string, actual: string): OutputDiff {
  const expectedLines = splitLines(expected);
  const actualLines = splitLines(actual);
  if (expectedLines.length === 0) {
    return EMPTY;
  }
  if (expectedLines.length > MAX_DIFF_LINES || actualLines.length > MAX_DIFF_LINES) {
    return EMPTY;
  }

  const rows = expectedLines.length;
  const columns = actualLines.length;
  const width = columns + 1;
  // dp[i][j] = LCS length of expectedLines[i..] and actualLines[j..].
  const dp = new Uint16Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      dp[i * width + j] =
        (expectedLines[i] ?? "") === (actualLines[j] ?? "")
          ? (dp[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(
              dp[(i + 1) * width + j] ?? 0,
              dp[i * width + j + 1] ?? 0
            );
    }
  }

  const expectedMisses: number[] = [];
  const actualMisses: number[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if ((expectedLines[i] ?? "") === (actualLines[j] ?? "")) {
      i += 1;
      j += 1;
      continue;
    }
    if ((dp[(i + 1) * width + j] ?? 0) >= (dp[i * width + j + 1] ?? 0)) {
      expectedMisses.push(i + 1);
      i += 1;
    } else {
      actualMisses.push(j + 1);
      j += 1;
    }
  }
  while (i < rows) {
    expectedMisses.push(i + 1);
    i += 1;
  }
  while (j < columns) {
    actualMisses.push(j + 1);
    j += 1;
  }
  return { expected: expectedMisses, actual: actualMisses };
}
