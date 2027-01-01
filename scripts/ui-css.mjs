import { generate, parse, walk } from "css-tree";

/** Confine Material's tokens, reset and components to the extension UI. */
export function scopeComponentCss(source) {
  const ast = parse(source);
  walk(ast, {
    visit: "Selector",
    enter({ children }) {
      const first = children.first;
      // Named themes target the scope root itself, even in a shadow tree.
      if (first?.type === "AttributeSelector" && first.name.name === "data-theme") {
        children.prependData({ type: "PseudoClassSelector", name: "scope", children: null });
      }
      children.forEach((node) => {
        if (node.type === "PseudoClassSelector" && node.name === "root") node.name = "scope";
      });
    }
  });
  const leading = [];
  const body = [];
  let hasBody = false;
  ast.children.forEach((node) => {
    const directive = node.type === "Atrule" &&
      ["import", "charset"].includes(node.name.toLowerCase());
    if (directive) {
      if (hasBody) throw new Error("UI CSS has an import after its style rules");
      leading.push(generate(node));
    } else {
      const layerOrder = node.type === "Atrule" &&
        node.name.toLowerCase() === "layer" && node.block === null;
      // Material starts each sheet with a retained /*! … */ license comment.
      // Like a layer order statement, it doesn't end the import preamble.
      if (node.type !== "Comment" && !layerOrder) hasBody = true;
      (hasBody ? body : leading).push(generate(node));
    }
  });
  return `${leading.join("\n")}\n@scope (.ma-ui) to (.monaco-editor, .monaco-diff-editor) {${body.join("\n")}}\n`;
}
