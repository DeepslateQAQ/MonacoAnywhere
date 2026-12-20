import { describe, expect, it } from "vitest";

import type { Backend } from "../extension/src/lsp/backend.js";
import { createSession } from "../extension/src/lsp/session.js";
import {
  clangFormatPath,
  clangFormatStyle,
  normalizeFormatIndentWidth
} from "../extension/src/lsp/format-style.js";
import type { CompilerProfile } from "../extension/src/profiles/types.js";

const PROFILE: CompilerProfile = {
  id: "test:c++17",
  standard: "c++17",
  dialect: "gnu++",
  label: "test",
  optionId: "17",
  args: [],
  defines: {},
  macros: [],
  provenance: { source: "test fixture", verified: "official" }
};

class FakeBackend implements Backend {
  readonly writes: { uri: string; text: string }[] = [];
  private listener: ((message: unknown) => void) | null = null;

  send(message: object): void {
    const request = message as { id?: unknown; method?: unknown };
    if (request.method === "initialize") {
      this.reply({ jsonrpc: "2.0", id: request.id, result: { capabilities: {} } });
    } else if (request.method === "shutdown") {
      this.reply({ jsonrpc: "2.0", id: request.id, result: null });
    }
  }

  onMessage(callback: (message: unknown) => void): () => void {
    this.listener = callback;
    return () => {
      if (this.listener === callback) this.listener = null;
    };
  }

  onClose(): () => void {
    return () => undefined;
  }

  writeFile?: (uri: string, text: string) => Promise<boolean>;

  async dispose(): Promise<void> {
    // Nothing to release.
  }

  private reply(message: unknown): void {
    queueMicrotask(() => this.listener?.(message));
  }
}

function backendWithWrites(backend: FakeBackend): FakeBackend {
  backend.writeFile = async (uri, text) => {
    backend.writes.push({ uri, text });
    return true;
  };
  return backend;
}

describe("clangd format style", () => {
  it("pins the indent width in a clang-format document", () => {
    expect(clangFormatStyle(4)).toBe(
      "BasedOnStyle: LLVM\nIndentWidth: 4\nTabWidth: 4\nUseTab: Never\n"
    );
    expect(clangFormatStyle(2)).toContain("IndentWidth: 2");
  });

  it("refuses widths the editor cannot use", () => {
    expect(normalizeFormatIndentWidth(6)).toBe(6);
    expect(normalizeFormatIndentWidth(0)).toBe(4);
    expect(normalizeFormatIndentWidth(9)).toBe(4);
    expect(normalizeFormatIndentWidth("4")).toBe(4);
    expect(clangFormatStyle(99)).toContain("IndentWidth: 4");
  });

  it("places the file at the workspace root", () => {
    expect(clangFormatPath("/workspace/ma-3")).toBe(
      "/workspace/ma-3/.clang-format"
    );
    expect(clangFormatPath("/workspace/ma-3/")).toBe(
      "/workspace/ma-3/.clang-format"
    );
  });

  it("writes the style when the session starts and repins it on change", async () => {
    const backend = backendWithWrites(new FakeBackend());
    const session = await createSession({
      backend,
      monaco: {} as never,
      profile: PROFILE,
      generation: 3,
      formatIndentWidth: 6
    });
    expect(backend.writes).toHaveLength(1);
    expect(backend.writes[0]?.uri).toBe("file:///workspace/ma-3/.clang-format");
    expect(backend.writes[0]?.text).toContain("IndentWidth: 6");

    await session.setFormatIndentWidth(2);
    expect(backend.writes).toHaveLength(2);
    expect(backend.writes[1]?.text).toContain("IndentWidth: 2");

    // An unchanged width does not touch the file again.
    await session.setFormatIndentWidth(2);
    expect(backend.writes).toHaveLength(2);

    await session.dispose();
  });

  it("still starts when the backend cannot write files", async () => {
    const backend = new FakeBackend();
    const session = await createSession({
      backend,
      monaco: {} as never,
      profile: PROFILE,
      generation: 4,
      formatIndentWidth: 4
    });
    await expect(session.setFormatIndentWidth(2)).resolves.toBeUndefined();
    await session.dispose();
  });
});
