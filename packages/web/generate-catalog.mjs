import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
const source = (file) => new URL("./src/i18n/" + file + ".ts", import.meta.url);
const maps = new Map();
function literal(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  )
    return literal(node.left) + literal(node.right);
  throw Error("Expected a static translation " + node.getText().slice(0, 60));
}
for (const file of ["prompts", "effects", "documentation", "messages"]) {
  const module = ts.createSourceFile(
    file + ".ts",
    readFileSync(source(file), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of module.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const name = declaration.name.getText();
      if (!/^(?:en|zh|.*En|.*Zh)$/.test(name)) continue;
      const entries = new Map();
      const add = (key, text) => {
        if (entries.has(key)) throw Error("Duplicate " + name + " key " + key);
        entries.set(key, text);
      };
      let node = declaration.initializer;
      while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
        node = node.expression;
      for (const field of node.properties) {
        if (ts.isSpreadAssignment(field)) {
          for (const [key, text] of maps.get(field.expression.getText()))
            add(key, text);
        } else add(field.name.text, literal(field.initializer));
      }
      maps.set(name, entries);
    }
  }
}
const english = maps.get("en"),
  chinese = maps.get("zh");
const params = (text) =>
  [...new Set(text.match(/\{[a-zA-Z][a-zA-Z0-9]*\}/gu))].sort().join(",");
const keys = [...new Set([...english.keys(), ...chinese.keys()])].sort();
for (const key of keys) {
  if (
    !english.get(key) ||
    !chinese.get(key) ||
    params(english.get(key)) !== params(chinese.get(key))
  )
    throw Error("Translation mismatch " + key);
}
const output = await format(
  'import type {Language} from "../preferences/model.js";\nexport const catalogs=' +
    JSON.stringify({
      en: Object.fromEntries(keys.map((key) => [key, english.get(key)])),
      zh: Object.fromEntries(keys.map((key) => [key, chinese.get(key)])),
    }) +
    " as const;\nexport type MessageId=keyof typeof catalogs.en;\n" +
    readFileSync(source("messages"), "utf8")
      .split("export function message(")
      .slice(1)
      .map((rest) => "export function message(" + rest)
      .join(""),
  { parser: "typescript" },
);
if (process.argv.includes("--check")) {
  if (output !== readFileSync(source("catalog"), "utf8"))
    throw Error("Regenerate the translation catalog");
} else writeFileSync(source("catalog"), output);
console.log(keys.length + " bilingual keys");
