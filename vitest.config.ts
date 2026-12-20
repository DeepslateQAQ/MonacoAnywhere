import { defineConfig } from "vitest/config";

// The extension imports the browser flavour of the LSP protocol
// (`vscode-languageserver-protocol/browser` -> `vscode-jsonrpc/browser`).
// Those subpaths are only exported under the `browser` condition, so tests
// resolve packages with it even though they run in Node.
const conditions = ["browser", "import", "module", "default"];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.build/**",
      "**/.direnv/**",
      "**/host/**"
    ]
  }
});
