/*
 * Self-test verdicts.
 *
 * AtCoder's custom test reports raw process facts (compiler log, exit code,
 * resource usage) and never compares output, so the comparison happens here.
 * Output comparison follows the tolerance competitive judges apply: trailing
 * spaces at the end of a line and blank lines at the end of the file do not
 * matter, everything else does.
 */

import type { SiteSelfTestResult } from "../shared/site-protocol.js";

export type SelfTestVerdict =
  | "accepted"
  | "wrong-answer"
  | "compile-error"
  | "runtime-error"
  | "time-limit-exceeded"
  | "finished"
  | "truncated";

/** Drop end-of-line whitespace and trailing blank lines; keep everything else. */
export function normalizeJudgeText(text: string): string {
  return text
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/u, ""))
    .join("\n")
    .replace(/\n+$/u, "");
}

/**
 * Classify one finished run.
 *
 * A compile error explains everything else, and AtCoder reports a time limit
 * as exit code 9 with a `> N ms` measurement, which outranks the generic
 * non-zero exit check. An empty expected output means the user only wanted the
 * program run, so nothing is compared.
 */
export function judgeSelfTest(
  expected: string,
  result: SiteSelfTestResult
): SelfTestVerdict {
  if (result.compileError) {
    return "compile-error";
  }
  if (result.time.trim().startsWith(">")) {
    return "time-limit-exceeded";
  }
  if (result.exitCode !== 0) {
    return "runtime-error";
  }
  if (result.truncated) {
    return "truncated";
  }
  const wanted = normalizeJudgeText(expected);
  if (wanted === "") {
    return "finished";
  }
  return normalizeJudgeText(result.stdout) === wanted ? "accepted" : "wrong-answer";
}
