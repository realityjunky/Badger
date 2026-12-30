import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
const source = (file) => new URL("./src/i18n/" + file + ".ts", import.meta.url);
const modules = [
  "common",
  "activity",
  "admin",
  "authoring",
  "questionnaire",
  "runs",
  "skills",
  "workflows",
  "workingDossier",
  "inbox",
  "prompts",
  "effects",
  "documentation",
];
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
for (const file of [...modules, "messages"]) {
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
const en = new Map(),
  zh = new Map();
for (const module of modules) {
  for (const [key, text] of maps.get(module + "En")) {
    if (en.has(key)) throw Error("Duplicate en key " + key);
    en.set(key, text);
  }
  for (const [key, text] of maps.get(module + "Zh")) {
    if (zh.has(key)) throw Error("Duplicate zh key " + key);
    zh.set(key, text);
  }
}
for (const [name, map, composed] of [
  ["en", en, maps.get("en")],
  ["zh", zh, maps.get("zh")],
]) {
  if (
    map.size !== composed.size ||
    [...map].some(([key, text]) => composed.get(key) !== text)
  )
    throw Error(
      "messages.ts does not compose every " +
        name +
        " module entry exactly once",
    );
}
const params = (text) =>
  [...new Set(text.match(/\{[a-zA-Z][a-zA-Z0-9]*\}/gu))].sort().join(",");
const keys = [...new Set([...en.keys(), ...zh.keys()])].sort();
for (const key of keys) {
  if (
    !en.get(key) ||
    !zh.get(key) ||
    params(en.get(key)) !== params(zh.get(key))
  )
    throw Error("Translation mismatch " + key);
}
const imports = modules
  .map((module) => `import {${module}En,${module}Zh} from "./${module}.js";`)
  .join("\n");
const spreads = (suffix) =>
  modules.map((module) => `...${module}${suffix}`).join(",");
const output = await format(
  'import type {Language} from "../preferences/model.js";\n' +
    imports +
    "\nexport const catalogs={en:{" +
    spreads("En") +
    "},zh:{" +
    spreads("Zh") +
    "}} as const;\nexport type MessageId=keyof typeof catalogs.en;\n" +
    readFileSync(source("messages"), "utf8")
      .split("export function message(")
      .slice(1)
      .map((rest) => "export function message(" + rest)
      .join(""),
  { parser: "typescript", filepath: "catalog.ts" },
);
if (process.argv.includes("--check")) {
  if (output !== readFileSync(source("catalog"), "utf8"))
    throw Error("Regenerate the translation catalog");
} else writeFileSync(source("catalog"), output);
console.log(keys.length + " bilingual keys");
