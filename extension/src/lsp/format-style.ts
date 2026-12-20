/*
 * clangd formatting style.
 *
 * clangd ignores the LSP `FormattingOptions` a formatting request carries, and
 * its `--fallback-style` flag accepts only a style *name*, not a width. The
 * only way to make Format Document honour the editor's indent width is a
 * `.clang-format` file in the workspace. clangd re-reads that file on every
 * formatting request (verified against clangd 23), so changing the setting is
 * a rewrite of that file, not a session restart.
 */

import { MAX_EDITOR_TAB_SIZE, MIN_EDITOR_TAB_SIZE } from "../background/state.js";

export const CLANG_FORMAT_FILE = ".clang-format";

/** clang-format's own default width, used when the setting is unusable. */
export const DEFAULT_FORMAT_INDENT_WIDTH = 4;

export function normalizeFormatIndentWidth(value: unknown): number {
  return Number.isInteger(value) &&
    (value as number) >= MIN_EDITOR_TAB_SIZE &&
    (value as number) <= MAX_EDITOR_TAB_SIZE
    ? (value as number)
    : DEFAULT_FORMAT_INDENT_WIDTH;
}

/** The style document handed to clangd for the workspace root. */
export function clangFormatStyle(indentWidth: number): string {
  const width = normalizeFormatIndentWidth(indentWidth);
  return [
    // Keep clangd's own baseline so formatting stays familiar, and only pin
    // the indentation the editor actually uses.
    "BasedOnStyle: LLVM",
    `IndentWidth: ${width}`,
    `TabWidth: ${width}`,
    "UseTab: Never",
    ""
  ].join("\n");
}

export function clangFormatPath(directory: string): string {
  return `${directory.replace(/\/+$/u, "")}/${CLANG_FORMAT_FILE}`;
}
