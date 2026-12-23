// Lists the interface text in src/: phrases passed to L("..."), and visible English that is not.
// Used by tests/test_i18n_phrases.py. Run: node scripts/ui-text.mjs  (prints JSON)
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript-parser");
const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, "..", "src");

// Attributes people read or hear. Anything else (className, id, key, type...) is code.
const TEXT_ATTRS = new Set(["title", "placeholder", "aria-label", "alt", "label", "aria-description"]);
// Calls whose string arguments are shown to the user.
const TEXT_CALLS = new Set(["pushToast", "onMessage", "askConfirm", "setError", "setFollowUpError"]);
// Object keys whose string values are shown to the user.
const TEXT_KEYS = new Set(["title", "body", "confirmLabel", "label", "subtitle", "description", "detail", "reason", "hint"]);
// Files with data, not interface text.
// projectDetector.ts holds language and tool names (Rust, Python, Node.js), which stay as they are.
// Names, sizes and examples that read the same in every language.
const SAME_IN_EVERY_LANGUAGE = new Set([
  "DriveSweep", "Ctrl+K", "Docker CLI", "Python", "Node.js / JS", "Rust / Cargo", "Java / Gradle",
  "node_modules, target, .venv, .next, dist", "10 KB", "100 KB", "1 MB", "10 MB", "AIza...",
  "C:\\Users\\Alex\\Scratch or project/tmp",
  "English (EN)", "Español (ES)", "Français (FR)", "Deutsch (DE)", "Português (PT)",
]);
const SKIP_FILES = new Set(["lib/i18n.ts", "vite-env.d.ts", "lib/projectDetector.ts"]);

const isEnglish = (s) => /[A-Za-z]{2,}/.test(s) && !/^[a-z0-9_.:/\\-]+$/.test(s.trim());

function walkDir(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walkDir(path.join(dir, e.name)) : /\.(tsx?|ts)$/.test(e.name) ? [path.join(dir, e.name)] : []
  );
}

const phrases = new Set();
const untranslated = [];

for (const file of walkDir(SRC)) {
  const rel = path.relative(SRC, file).split(path.sep).join("/");
  if (SKIP_FILES.has(rel)) continue;
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const report = (node, value) => {
    if (SAME_IN_EVERY_LANGUAGE.has(value.trim().replace(/\s+/g, " "))) return;
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
    untranslated.push({ file: rel, line: line + 1, text: value.trim().replace(/\s+/g, " ").slice(0, 160) });
  };
  const insideL = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && ["L", "t", "tk"].includes(p.expression.text)) return true;
      if (ts.isJsxAttribute(p) || ts.isJsxElement(p) || ts.isBlock(p)) return false;
    }
    return false;
  };
  const stringOf = (n) =>
    ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => "${}" + s.literal.text).join("") : null;

  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "L" && node.arguments[0]) {
      const a = node.arguments[0];
      if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) phrases.add(a.text);
    }
    if (ts.isJsxText(node) && /[A-Za-z]{2,}/.test(node.text)) report(node, node.text);
    if (ts.isJsxAttribute(node) && TEXT_ATTRS.has(node.name.getText()) && node.initializer) {
      const init = node.initializer;
      if (ts.isStringLiteral(init) && isEnglish(init.text)) report(node, init.text);
    }
    // String expressions inside JSX braces: {"Text"}, {cond ? "A" : "B"}, {`Text ${x}`}
    if (ts.isJsxExpression(node) && node.expression) {
      const check = (e) => {
        if (ts.isParenthesizedExpression(e)) return check(e.expression);
        if (ts.isConditionalExpression(e)) return check(e.whenTrue), check(e.whenFalse);
        if (ts.isBinaryExpression(e) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(e.operatorToken.kind)) return check(e.left), check(e.right);
        const s = stringOf(e);
        if (s !== null && isEnglish(s) && !insideL(e)) report(e, s);
      };
      const parent = node.parent;
      const attrName = ts.isJsxAttribute(parent) ? parent.name.getText() : null;
      if (!attrName || TEXT_ATTRS.has(attrName)) check(node.expression);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && TEXT_CALLS.has(node.expression.text)) {
      node.arguments.forEach((a, i) => {
        if (["pushToast", "onMessage"].includes(node.expression.text) && i === 0) return; // tone
        const check = (e) => {
          if (ts.isConditionalExpression(e)) return check(e.whenTrue), check(e.whenFalse);
          if (ts.isBinaryExpression(e)) return check(e.left), check(e.right);
          const s = stringOf(e);
          if (s !== null && isEnglish(s)) report(e, s);
        };
        check(a);
      });
    }
    // Choices written as pairs: ["growing", "Growing"]
    if (ts.isArrayLiteralExpression(node) && node.elements.length === 2 && node.elements.every(ts.isStringLiteral)) {
      const label = node.elements[1];
      if (/^[A-Z][a-z]/.test(label.text)) report(label, label.text);
    }
    if (ts.isPropertyAssignment(node) && TEXT_KEYS.has(node.name.getText()) && !insideL(node.initializer)) {
      const check = (e) => {
        if (ts.isConditionalExpression(e)) return check(e.whenTrue), check(e.whenFalse);
        const s = stringOf(e);
        if (s !== null && isEnglish(s)) report(e, s);
      };
      check(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

process.stdout.write(JSON.stringify({ phrases: [...phrases].sort(), untranslated }, null, 1));
