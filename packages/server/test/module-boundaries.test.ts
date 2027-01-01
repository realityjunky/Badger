import { afterEach, describe, expect, it } from "vitest";
import { isBuiltin } from "node:module";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const serverDirectory = path.resolve(testDirectory, "..");
const sourceDirectory = path.join(serverDirectory, "src");

type RuleName =
  | "http-import"
  | "database-isolation"
  | "identity-isolation"
  | "import-cycle"
  | "testing-import"
  | "module-resolution";

interface LayerDefinition {
  name: string;
  description?: string;
  files?: string[];
  directories?: string[];
  root?: boolean;
}

interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface AllowlistEntry {
  file: string;
  import: string;
  rule: string;
  reason: string;
}

interface Violation {
  file: string;
  import: string;
  rule: RuleName;
}

interface BoundaryReport {
  violations: Violation[];
  unclassified: string[];
  failures: string[];
}

interface AnalyzerInput {
  srcDirectory: string;
  layers: readonly LayerDefinition[];
  packageJson: PackageManifest;
  allowlist?: readonly AllowlistEntry[];
}

function listTypeScriptFiles(directory: string, prefix = ""): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(
        ...listTypeScriptFiles(path.join(directory, entry.name), relative),
      );
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(relative);
    }
  }
  return files.sort();
}

/** Every static and literal dynamic module reference in one source file. */
function importSpecifiers(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const specifiers = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        specifiers.add(node.moduleSpecifier.text);
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.add(node.moduleReference.expression.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const argument = node.arguments[0];
      if (argument && ts.isStringLiteralLike(argument)) {
        specifiers.add(argument.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...specifiers].sort();
}

function classify(
  file: string,
  layers: readonly LayerDefinition[],
): string | null {
  for (const layer of layers) {
    if (layer.files?.includes(file)) return layer.name;
  }
  for (const layer of layers) {
    if (layer.directories?.some((prefix) => file.startsWith(prefix))) {
      return layer.name;
    }
  }
  if (!file.includes("/")) {
    const rootLayer = layers.find((layer) => layer.root === true);
    if (rootLayer) return rootLayer.name;
  }
  return null;
}

function packageName(specifier: string): string {
  const segments = specifier.split("/");
  return specifier.startsWith("@")
    ? segments.slice(0, 2).join("/")
    : (segments[0] ?? specifier);
}

/** Resolves an import inside src/ to its source file, or null when it does not. */
function resolveRelative(
  importer: string,
  specifier: string,
  files: ReadonlySet<string>,
): string | null {
  const joined = path.posix.normalize(
    path.posix.join(path.posix.dirname(importer), specifier),
  );
  if (
    joined === "." ||
    joined === ".." ||
    joined.startsWith("../") ||
    joined.startsWith("/")
  ) {
    return null;
  }
  const candidates: string[] = [];
  if (joined.endsWith(".js")) {
    candidates.push(`${joined.slice(0, -".js".length)}.ts`);
  }
  candidates.push(joined, `${joined}.ts`, path.posix.join(joined, "index.ts"));
  for (const candidate of candidates) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

function stronglyConnectedComponents(
  graph: ReadonlyMap<string, ReadonlySet<string>>,
): string[][] {
  let nextIndex = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  const visit = (node: string): void => {
    index.set(node, nextIndex);
    low.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);
    for (const target of graph.get(node) ?? []) {
      if (!index.has(target)) {
        visit(target);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(target) ?? 0));
      } else if (onStack.has(target)) {
        low.set(node, Math.min(low.get(node) ?? 0, index.get(target) ?? 0));
      }
    }
    if (low.get(node) === index.get(node)) {
      const component: string[] = [];
      let member: string | undefined;
      do {
        member = stack.pop();
        if (member === undefined) break;
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      components.push(component);
    }
  };
  for (const node of graph.keys()) {
    if (!index.has(node)) visit(node);
  }
  return components;
}

function entryKey(entry: {
  file: string;
  import: string;
  rule: string;
}): string {
  return `${entry.rule}\u0000${entry.file}\u0000${entry.import}`;
}

function compareViolations(left: Violation, right: Violation): number {
  return (
    left.file.localeCompare(right.file) ||
    left.import.localeCompare(right.import) ||
    left.rule.localeCompare(right.rule)
  );
}

/**
 * Builds the server module graph and checks the six layering rules:
 *
 * 1. `http-import`: only http/ and the composition layer import http/.
 * 2. `database-isolation`: database/ imports only database/ and Node built-ins.
 * 3. `identity-isolation`: identity/ imports neither domain nor http modules.
 * 4. `import-cycle`: no module is part of an import cycle.
 * 5. `testing-import`: only testing/ and the composition layer import testing/.
 * 6. `module-resolution`: relative imports resolve inside src/ and package
 *    imports are declared in packages/server/package.json.
 *
 * Relative modules are named by their source path under src/ (`drafting/jobs.ts`);
 * package imports keep their specifier. Allowlist entries match violations by
 * file, import, and rule, and every entry must still match a violation.
 */
function analyzeBoundaries(input: AnalyzerInput): BoundaryReport {
  const files = listTypeScriptFiles(input.srcDirectory);
  const fileSet = new Set(files);
  const declared = new Set([
    ...Object.keys(input.packageJson.dependencies ?? {}),
    ...Object.keys(input.packageJson.devDependencies ?? {}),
  ]);
  const layerOf = new Map<string, string>();
  const unclassified: string[] = [];
  for (const file of files) {
    const layer = classify(file, input.layers);
    if (layer === null) unclassified.push(file);
    else layerOf.set(file, layer);
  }

  const violations = new Map<string, Violation>();
  const addViolation = (file: string, imported: string, rule: RuleName) => {
    const violation: Violation = { file, import: imported, rule };
    violations.set(entryKey(violation), violation);
  };
  const graph = new Map<string, Set<string>>();
  for (const file of files) graph.set(file, new Set());
  const edges = new Map<string, Set<string>>();

  for (const file of files) {
    const layer = layerOf.get(file);
    for (const specifier of importSpecifiers(
      path.join(input.srcDirectory, file),
    )) {
      if (isBuiltin(specifier)) continue;
      if (specifier.startsWith(".")) {
        const target = resolveRelative(file, specifier, fileSet);
        if (target === null) {
          addViolation(file, specifier, "module-resolution");
          continue;
        }
        graph.get(file)?.add(target);
        if (!edges.has(file)) edges.set(file, new Set());
        edges.get(file)?.add(target);
        if (layer === undefined) continue;
        const targetLayer = layerOf.get(target);
        if (
          targetLayer === "http" &&
          layer !== "http" &&
          layer !== "composition"
        ) {
          addViolation(file, target, "http-import");
        }
        if (layer === "database" && targetLayer !== "database") {
          addViolation(file, target, "database-isolation");
        }
        if (
          layer === "identity" &&
          (targetLayer === "domain" || targetLayer === "http")
        ) {
          addViolation(file, target, "identity-isolation");
        }
        if (
          targetLayer === "testing" &&
          layer !== "testing" &&
          layer !== "composition"
        ) {
          addViolation(file, target, "testing-import");
        }
        continue;
      }
      const name = packageName(specifier);
      if (!declared.has(name)) {
        addViolation(file, specifier, "module-resolution");
        continue;
      }
      if (layer === "database") {
        addViolation(file, specifier, "database-isolation");
      }
    }
  }

  const componentOf = new Map<string, number>();
  const componentSize: number[] = [];
  for (const component of stronglyConnectedComponents(graph)) {
    const id = componentSize.length;
    componentSize.push(component.length);
    for (const member of component) componentOf.set(member, id);
  }
  for (const [file, targets] of edges) {
    for (const target of targets) {
      const component = componentOf.get(file);
      const shares =
        component !== undefined && componentOf.get(target) === component;
      if (file === target || (shares && componentSize[component] > 1)) {
        addViolation(file, target, "import-cycle");
      }
    }
  }

  const failures: string[] = [];
  const allowlist = new Map<string, AllowlistEntry>();
  for (const entry of input.allowlist ?? []) {
    if (
      typeof entry?.file !== "string" ||
      entry.file === "" ||
      typeof entry.import !== "string" ||
      entry.import === "" ||
      typeof entry.rule !== "string" ||
      entry.rule === "" ||
      typeof entry.reason !== "string" ||
      entry.reason.trim() === ""
    ) {
      failures.push(
        `invalid allowlist entry: ${JSON.stringify(entry)} (file, import, rule, and reason are required)`,
      );
      continue;
    }
    const key = entryKey(entry);
    if (allowlist.has(key)) {
      failures.push(
        `duplicate allowlist entry: ${entry.file} imports ${entry.import} (rule: ${entry.rule})`,
      );
    }
    allowlist.set(key, entry);
  }

  const used = new Set<string>();
  const sorted = [...violations.values()].sort(compareViolations);
  for (const violation of sorted) {
    const key = entryKey(violation);
    if (allowlist.has(key)) {
      used.add(key);
      continue;
    }
    failures.push(
      `module boundary violation: ${violation.file} imports ${violation.import} (rule: ${violation.rule})`,
    );
  }
  for (const [key, entry] of allowlist) {
    if (used.has(key)) continue;
    failures.push(
      `stale allowlist entry: ${entry.file} imports ${entry.import} (rule: ${entry.rule}) — the violation is gone; remove the entry`,
    );
  }
  for (const file of unclassified) {
    failures.push(
      `unclassified module: ${file} (rule: layer-classification) — add it to src/layers.json`,
    );
  }
  return { violations: sorted, unclassified, failures };
}

function readServerLayers(): LayerDefinition[] {
  const parsed = JSON.parse(
    readFileSync(path.join(sourceDirectory, "layers.json"), "utf8"),
  ) as { layers?: LayerDefinition[] };
  if (!Array.isArray(parsed.layers)) {
    throw new Error("src/layers.json must define a layers array");
  }
  return parsed.layers;
}

function analyzeServer(allowlist?: readonly AllowlistEntry[]): BoundaryReport {
  return analyzeBoundaries({
    srcDirectory: sourceDirectory,
    layers: readServerLayers(),
    packageJson: JSON.parse(
      readFileSync(path.join(serverDirectory, "package.json"), "utf8"),
    ) as PackageManifest,
    allowlist,
  });
}

const fixtureLayers: LayerDefinition[] = [
  { name: "composition", files: ["index.ts"] },
  { name: "http", directories: ["http/"] },
  { name: "testing", directories: ["testing/"] },
  { name: "database", directories: ["database/"] },
  { name: "identity", directories: ["identity/"] },
  { name: "shared", files: ["errors.ts"] },
  { name: "domain", root: true },
];

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createFixture(files: Record<string, string>): string {
  const directory = mkdtempSync(path.join(tmpdir(), "badger-boundaries-"));
  temporaryDirectories.push(directory);
  writeFileSync(
    path.join(directory, "package.json"),
    JSON.stringify({ dependencies: { "declared-package": "1.0.0" } }),
  );
  for (const [file, content] of Object.entries(files)) {
    const absolute = path.join(directory, "src", file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
  return directory;
}

function analyzeFixture(
  directory: string,
  allowlist: readonly AllowlistEntry[] = [],
): BoundaryReport {
  return analyzeBoundaries({
    srcDirectory: path.join(directory, "src"),
    layers: fixtureLayers,
    packageJson: JSON.parse(
      readFileSync(path.join(directory, "package.json"), "utf8"),
    ) as PackageManifest,
    allowlist,
  });
}

describe("module boundary analysis", () => {
  it("fails a violating fixture with the file, the import, and the rule", () => {
    const directory = createFixture({
      "index.ts": 'import "./http/route.js";\nimport "./testing/harness.js";\n',
      "http/route.ts": 'import "../leaf.js";\n',
      "domain.ts": [
        'import "./http/route.js";',
        'import "./testing/harness.js";',
        'import "./database/db.js";',
        'import "./missing.js";',
        'import "declared-package";',
        'import "undeclared-package";',
        'import "node:fs";',
        'import "./other.js";',
      ].join("\n"),
      "other.ts": 'import "./domain.js";\n',
      "leaf.ts": "",
      "database/db.ts": 'import "declared-package";\nimport "node:fs";\n',
      "identity/id.ts": 'import "../domain.js";\n',
      "testing/harness.ts": 'import "../leaf.js";\n',
    });
    const report = analyzeFixture(directory);
    expect(report.failures).toEqual([
      "module boundary violation: database/db.ts imports declared-package (rule: database-isolation)",
      "module boundary violation: domain.ts imports ./missing.js (rule: module-resolution)",
      "module boundary violation: domain.ts imports http/route.ts (rule: http-import)",
      "module boundary violation: domain.ts imports other.ts (rule: import-cycle)",
      "module boundary violation: domain.ts imports testing/harness.ts (rule: testing-import)",
      "module boundary violation: domain.ts imports undeclared-package (rule: module-resolution)",
      "module boundary violation: identity/id.ts imports domain.ts (rule: identity-isolation)",
      "module boundary violation: other.ts imports domain.ts (rule: import-cycle)",
    ]);
  });

  it("passes a fixture that follows the layers", () => {
    const directory = createFixture({
      "index.ts": 'import "./http/route.js";\nimport "./domain.js";\n',
      "http/route.ts": 'import "../domain.js";\nimport "../errors.js";\n',
      "domain.ts": 'import "./errors.js";\nimport "declared-package";\n',
      "errors.ts": "export class RequestError extends Error {}\n",
    });
    expect(analyzeFixture(directory).failures).toEqual([]);
  });

  it("allows recorded violations, fails new ones, and rejects stale entries", () => {
    const directory = createFixture({
      "domain.ts": 'import "./http/route.js";\nimport "./missing.js";\n',
      "http/route.ts": "",
    });
    const recorded: AllowlistEntry = {
      file: "domain.ts",
      import: "http/route.ts",
      rule: "http-import",
      reason: "fixture",
    };
    expect(analyzeFixture(directory, [recorded]).failures).toEqual([
      "module boundary violation: domain.ts imports ./missing.js (rule: module-resolution)",
    ]);
    const missing: AllowlistEntry = {
      file: "domain.ts",
      import: "./missing.js",
      rule: "module-resolution",
      reason: "fixture",
    };
    expect(analyzeFixture(directory, [recorded, missing]).failures).toEqual([]);

    const clean = createFixture({ "domain.ts": 'import "node:fs";\n' });
    expect(analyzeFixture(clean, [recorded]).failures).toEqual([
      "stale allowlist entry: domain.ts imports http/route.ts (rule: http-import) — the violation is gone; remove the entry",
    ]);
  });

  it("requires every allowlist entry to carry a reason", () => {
    const directory = createFixture({ "domain.ts": 'import "node:fs";\n' });
    const report = analyzeFixture(directory, [
      {
        file: "domain.ts",
        import: "http/route.ts",
        rule: "http-import",
        reason: " ",
      },
    ]);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain("invalid allowlist entry");
    expect(report.failures[0]).toContain("reason");
  });

  it("fails a module outside every declared layer", () => {
    const directory = createFixture({
      "domain.ts": 'import "./extra/module.js";\n',
      "extra/module.ts": "",
    });
    expect(analyzeFixture(directory).failures).toEqual([
      "unclassified module: extra/module.ts (rule: layer-classification) — add it to src/layers.json",
    ]);
  });
});

describe("server source boundaries", () => {
  it("enforces the six module rules and matches the allowlist", () => {
    const allowlist = JSON.parse(
      readFileSync(path.join(sourceDirectory, "layer-allowlist.json"), "utf8"),
    ) as AllowlistEntry[];
    expect(analyzeServer(allowlist).failures).toEqual([]);
  });

  it("exports RequestError from src/errors.ts and keeps domain modules off http/errors.ts", () => {
    const errorsFile = path.join(sourceDirectory, "errors.ts");
    const errorsSource = ts.createSourceFile(
      errorsFile,
      readFileSync(errorsFile, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const exportsRequestError = errorsSource.statements.some(
      (statement) =>
        ts.isClassDeclaration(statement) &&
        statement.name?.text === "RequestError" &&
        (statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        ) ??
          false),
    );
    expect(exportsRequestError).toBe(true);

    const httpErrorsFile = path.join(sourceDirectory, "http", "errors.ts");
    const httpErrorsSource = ts.createSourceFile(
      httpErrorsFile,
      readFileSync(httpErrorsFile, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const reexported = new Set<string>();
    for (const statement of httpErrorsSource.statements) {
      if (
        !ts.isExportDeclaration(statement) ||
        !statement.moduleSpecifier ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== "../errors.js"
      ) {
        continue;
      }
      if (!statement.exportClause) {
        reexported.add("*");
      } else if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          reexported.add(element.name.text);
        }
      }
    }
    expect(
      reexported.has("*") ||
        (reexported.has("RequestError") && reexported.has("objectInput")),
    ).toBe(true);

    const layers = readServerLayers();
    const files = listTypeScriptFiles(sourceDirectory);
    const fileSet = new Set(files);
    const offenders = files.filter((file) => {
      const layer = classify(file, layers);
      if (layer === "http" || layer === "composition") return false;
      return importSpecifiers(path.join(sourceDirectory, file)).some(
        (specifier) =>
          specifier.startsWith(".") &&
          resolveRelative(file, specifier, fileSet) === "http/errors.ts",
      );
    });
    expect(offenders).toEqual([]);
  });
});
