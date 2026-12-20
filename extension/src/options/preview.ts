import {
  DEFAULT_EDITOR_THEME_ID,
  defineMonacoThemes,
  type EditorThemeBase
} from "../editor/editor-themes.js";

const TOKENS = ["keyword", "string", "number", "delimiter"] as const;
type Token = (typeof TOKENS)[number];
type Palette = Record<"background" | "foreground" | "lineNumber" | "cursor" | Token, string>;

// Monaco supplies these four themes itself. Keep just the sample's colours
// from standalone/common/themes.js and common/core/editorColorRegistry.js.
const BUILTINS: Record<EditorThemeBase, Palette> = {
  vs: {
    background: "#fffffe", foreground: "#000000", lineNumber: "#237893", cursor: "#000000",
    keyword: "#0000ff", string: "#a31515", number: "#098658", delimiter: "#000000"
  },
  "vs-dark": {
    background: "#1e1e1e", foreground: "#d4d4d4", lineNumber: "#858585", cursor: "#aeafad",
    keyword: "#569cd6", string: "#ce9178", number: "#b5cea8", delimiter: "#dcdcdc"
  },
  "hc-black": {
    background: "#000000", foreground: "#ffffff", lineNumber: "#ffffff", cursor: "#ffffff",
    keyword: "#569cd6", string: "#ce9178", number: "#ffffff", delimiter: "#ffff00"
  },
  "hc-light": {
    background: "#ffffff", foreground: "#292929", lineNumber: "#292929", cursor: "#0f4a85",
    keyword: "#0000ff", string: "#a31515", number: "#098658", delimiter: "#000000"
  }
};

const palettes = new Map<string, Palette>(Object.entries(BUILTINS));

// Consume the catalogue's registrations directly without loading Monaco.
defineMonacoThemes({
  editor: {
    defineTheme(id, definition) {
      const { colors, rules } = definition as {
        colors: Record<"editor.background" | "editor.foreground" | "editorLineNumber.foreground" | "editorCursor.foreground", string>;
        rules: readonly { token: string; foreground: string }[];
      };
      const foreground = colors["editor.foreground"];
      function tokenColor(token: Token): string {
        const rule = rules.find((rule) => rule.token === token);
        return rule ? `#${rule.foreground}` : foreground;
      }
      palettes.set(id, {
        background: colors["editor.background"],
        foreground,
        lineNumber: colors["editorLineNumber.foreground"],
        cursor: colors["editorCursor.foreground"],
        keyword: tokenColor("keyword"),
        string: tokenColor("string"),
        number: tokenColor("number"),
        delimiter: tokenColor("delimiter")
      });
    }
  }
});

function insertSample(pre: HTMLPreElement): void {
  const doc = pre.ownerDocument;
  function token(kind: Token, text: string): HTMLSpanElement {
    const span = doc.createElement("span");
    span.style.color = `var(--ma-code-${kind})`;
    span.textContent = text;
    return span;
  }
  function line(...parts: (string | HTMLSpanElement)[]): HTMLSpanElement {
    const span = doc.createElement("span");
    span.className = "ma-code-line";
    span.append(...parts);
    return span;
  }
  const cursor = doc.createElement("span");
  cursor.className = "ma-preview-cursor";
  cursor.setAttribute("aria-hidden", "true");

  // Pre-tokenized like Monaco's C++ grammar. Identifiers inherit the foreground.
  pre.replaceChildren(
    line(token("keyword", "#include <"), token("string", "iostream"), token("keyword", ">")),
    line(),
    line(token("keyword", "int"), " main", token("delimiter", "() {")),
    line("\t", cursor, "std::cout ", token("delimiter", "<<"), " ", token("number", "42"),
      token("delimiter", " << "), token("string", "'\\n'"), token("delimiter", ";")),
    line("\t", token("keyword", "return"), " ", token("number", "0"), token("delimiter", ";")),
    line(token("delimiter", "}"))
  );
}

export function renderEditorPreview(
  container: HTMLElement,
  themeId: string,
  fontFamily: string,
  tabSize: number
): void {
  const pre = container.querySelector("pre")!;
  if (!pre.childElementCount) insertSample(pre);
  pre.style.fontFamily = fontFamily.trim() || "monospace";
  pre.style.tabSize = String(tabSize);

  const palette = palettes.get(themeId) ?? BUILTINS[DEFAULT_EDITOR_THEME_ID];
  const { style } = container;
  style.backgroundColor = palette.background;
  style.color = palette.foreground;
  style.setProperty("--ma-line-number", palette.lineNumber);
  style.setProperty("--ma-cursor", palette.cursor);
  for (const token of TOKENS) {
    style.setProperty(`--ma-code-${token}`, palette[token]);
  }
}
