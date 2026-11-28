import { describe, expect, it } from "vitest";

import {
  normalizeJudgeText,
  judgeSelfTest
} from "../extension/src/editor/selftest-verdict";
import { diffOutputLines } from "../extension/src/editor/output-diff";
import {
  normalizeSampleText,
  pairAtCoderSamples
} from "../extension/src/sites/atcoder-samples";
import type { SiteSelfTestResult } from "../extension/src/shared/site-protocol";

function run(overrides: Partial<SiteSelfTestResult> = {}): SiteSelfTestResult {
  return {
    stdout: "",
    stderr: "",
    exitCode: 0,
    time: "1 ms",
    memory: "3496 KiB",
    compileError: false,
    truncated: false,
    ...overrides
  };
}

describe("normalizeJudgeText", () => {
  it("unifies line endings and drops end-of-line whitespace", () => {
    expect(normalizeJudgeText("1 2\r\n3 4\r5 6")).toBe("1 2\n3 4\n5 6");
    expect(normalizeJudgeText("a  \nb\t\nc")).toBe("a\nb\nc");
  });

  it("drops trailing blank lines but keeps a leading blank line", () => {
    expect(normalizeJudgeText("answer\n\n\n")).toBe("answer");
    expect(normalizeJudgeText("\nanswer")).toBe("\nanswer");
  });

  it("keeps leading and internal whitespace", () => {
    expect(normalizeJudgeText("  indented\n    deeper")).toBe(
      "  indented\n    deeper"
    );
    expect(normalizeJudgeText("a  b")).toBe("a  b");
  });
});

describe("judgeSelfTest", () => {
  it("treats an empty expectation as run-only", () => {
    expect(judgeSelfTest("", run({ stdout: "anything\n" }))).toBe("finished");
    expect(judgeSelfTest("   \n\n", run({ stdout: "" }))).toBe("finished");
  });

  it("accepts output that matches after normalization", () => {
    expect(judgeSelfTest("3\n", run({ stdout: "3\r\n" }))).toBe("accepted");
    expect(judgeSelfTest("1 2\n3 4", run({ stdout: "1 2  \n3 4\n\n" }))).toBe(
      "accepted"
    );
  });

  it("reports wrong answers for differing output", () => {
    expect(judgeSelfTest("3\n", run({ stdout: "4\n" }))).toBe("wrong-answer");
    expect(judgeSelfTest("a b", run({ stdout: "a  b" }))).toBe("wrong-answer");
  });

  it("reports compile errors before anything else", () => {
    expect(
      judgeSelfTest("3\n", run({ compileError: true, exitCode: -1, stdout: "3\n" }))
    ).toBe("compile-error");
    expect(
      judgeSelfTest("3\n", run({
        compileError: true,
        truncated: true,
        time: "> 10000 ms"
      }))
    ).toBe("compile-error");
  });

  it("recognizes the time limit from the reported measurement", () => {
    expect(judgeSelfTest("3\n", run({ exitCode: 9, time: "> 10000 ms" }))).toBe(
      "time-limit-exceeded"
    );
    expect(
      judgeSelfTest("3\n", run({ exitCode: 9, time: "  > 2000 ms", stdout: "3\n" }))
    ).toBe("time-limit-exceeded");
  });

  it("reports runtime errors for a non-zero exit", () => {
    expect(judgeSelfTest("3\n", run({ exitCode: 768 }))).toBe("runtime-error");
    expect(judgeSelfTest("", run({ exitCode: 3 }))).toBe("runtime-error");
  });

  it("reports truncation only when the output cannot be compared", () => {
    expect(judgeSelfTest("3\n", run({ truncated: true, stdout: "3\n" }))).toBe(
      "truncated"
    );
    expect(judgeSelfTest("", run({ truncated: true }))).toBe("truncated");
  });
});

describe("normalizeSampleText", () => {
  it("normalizes line endings and trims surrounding blank lines only", () => {
    expect(normalizeSampleText("1 2\r\n")).toBe("1 2");
    expect(normalizeSampleText("\n\n  1 2  \n\n")).toBe("  1 2  ");
    expect(normalizeSampleText("a\n\nb\n")).toBe("a\n\nb");
  });
});

describe("diffOutputLines", () => {
  it("reports nothing for identical output after judge normalization", () => {
    expect(diffOutputLines("1 2\n3\n", "1 2  \n3\r\n\n")).toEqual({
      expected: [],
      actual: []
    });
  });

  it("marks the differing line on both sides", () => {
    expect(diffOutputLines("1 2\n3\n", "1 2\n4\n")).toEqual({
      expected: [2],
      actual: [2]
    });
  });

  it("absorbs an inserted line instead of marking everything after it", () => {
    expect(diffOutputLines("a\nb\nc\n", "a\nx\nb\nc\n")).toEqual({
      expected: [],
      actual: [2]
    });
  });

  it("absorbs a deleted line the same way", () => {
    expect(diffOutputLines("a\nb\nc\n", "a\nc\n")).toEqual({
      expected: [2],
      actual: []
    });
  });

  it("reports only the real difference in a longer shifted file", () => {
    const expected = ["n", ...Array.from({ length: 6 }, (_, i) => `${i} ${i * 2}`)];
    const actual = ["n", "extra", ...Array.from({ length: 6 }, (_, i) => `${i} ${i * 2}`)];
    expect(diffOutputLines(expected.join("\n"), actual.join("\n"))).toEqual({
      expected: [],
      actual: [2]
    });
  });

  it("has nothing to compare for a run-only expectation", () => {
    expect(diffOutputLines("", "1\n")).toEqual({ expected: [], actual: [] });
    expect(diffOutputLines("", "")).toEqual({ expected: [], actual: [] });
  });

  it("marks every expected line when the program printed nothing", () => {
    expect(diffOutputLines("1\n2\n3\n", "")).toEqual({
      expected: [1, 2, 3],
      actual: []
    });
    expect(diffOutputLines("1\n2\n", "\n\n")).toEqual({
      expected: [1, 2],
      actual: []
    });
  });

  it("skips highlighting for unreasonably large outputs", () => {
    const big = Array.from({ length: 1_200 }, (_, i) => String(i)).join("\n");
    const other = Array.from({ length: 1_200 }, (_, i) => String(i + 1)).join("\n");
    expect(diffOutputLines(big, other)).toEqual({ expected: [], actual: [] });
  });
});

describe("pairAtCoderSamples", () => {
  it("pairs numbered headings in number order", () => {
    expect(
      pairAtCoderSamples([
        { heading: "Sample Output 2", text: "30" },
        { heading: "Sample Input 2", text: "10 20" },
        { heading: "Sample Input 1", text: "1 2" },
        { heading: "Sample Output 1", text: "3" }
      ])
    ).toEqual([
      { input: "1 2", output: "3" },
      { input: "10 20", output: "30" }
    ]);
  });

  it("pairs unnumbered headings by occurrence order", () => {
    expect(
      pairAtCoderSamples([
        { heading: "Sample Input", text: "a" },
        { heading: "Sample Output", text: "b" },
        { heading: "Sample Input", text: "c" },
        { heading: "Sample Output", text: "d" }
      ])
    ).toEqual([
      { input: "a", output: "b" },
      { input: "c", output: "d" }
    ]);
  });

  it("keeps a sample whose output is missing as run-only", () => {
    expect(pairAtCoderSamples([{ heading: "Sample Input 1", text: "1 2" }])).toEqual([
      { input: "1 2", output: "" }
    ]);
    expect(
      pairAtCoderSamples([
        { heading: "Sample Input 1", text: "1 2" },
        { heading: "Sample Output 2", text: "30" }
      ])
    ).toEqual([{ input: "1 2", output: "" }]);
  });

  it("ignores output-only blocks", () => {
    expect(pairAtCoderSamples([{ heading: "Sample Output 1", text: "3" }])).toEqual(
      []
    );
  });

  it("understands Japanese and English headings", () => {
    expect(
      pairAtCoderSamples([
        { heading: "入力例 1", text: "1 2" },
        { heading: "出力例 1", text: "3" },
        { heading: "Sample Input 2", text: "4 5" },
        { heading: "Sample Output 2", text: "9" },
        { heading: "サンプル入力 3", text: "6" },
        { heading: "サンプル出力 3", text: "7" },
        { heading: "Input Example 4", text: "8" },
        { heading: "Output Example 4", text: "9" }
      ])
    ).toEqual([
      { input: "1 2", output: "3" },
      { input: "4 5", output: "9" },
      { input: "6", output: "7" },
      { input: "8", output: "9" }
    ]);
  });

  it("accepts a colon and inline spacing variants", () => {
    expect(
      pairAtCoderSamples([
        { heading: "Sample  Input : 1", text: "1 2" },
        { heading: "Sample Output：1", text: "3" }
      ])
    ).toEqual([{ input: "1 2", output: "3" }]);
  });

  it("ignores unrelated headings", () => {
    expect(
      pairAtCoderSamples([
        { heading: "Problem Statement", text: "text" },
        { heading: "Constraints", text: "1 <= N" }
      ])
    ).toEqual([]);
  });
});
