// Tags every HTML element written in JSX with its source position, so the
// visual editor can map a clicked element back to the code.

/**
 * @param {string} code
 * @param {string} relPath path under the project, e.g. "src/App.tsx"
 * @param {typeof import("@babel/parser").parse} parse
 */
export function tagJsx(code, relPath, parse) {
  let ast;
  try {
    ast = parse(code, {
      sourceType: "module",
      plugins: ["jsx", "typescript"],
    });
  } catch {
    return code; // let the bundler report the syntax error
  }
  const inserts = [];
  const visit = (node) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node.type !== "string") {
      return;
    }
    if (
      node.type === "JSXOpeningElement" &&
      node.name.type === "JSXIdentifier" &&
      /^[a-z]/.test(node.name.name)
    ) {
      const { line, column } = node.loc.start;
      inserts.push({
        // Last attribute wins in JSX: after any author attribute or spread.
        at: node.end - (node.selfClosing ? 2 : 1),
        text: ` data-hpt-loc="${relPath}:${line}:${column}"`,
      });
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") {
        visit(value);
      }
    }
  };
  visit(ast.program);
  let out = code;
  for (const { at, text } of inserts.sort((a, b) => b.at - a.at)) {
    out = out.slice(0, at) + text + out.slice(at);
  }
  return out;
}
