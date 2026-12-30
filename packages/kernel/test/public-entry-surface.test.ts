import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

describe("public entry surface", () => {
  it("keeps the named types of every kernel entry point", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const manifest = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    ) as {
      exports: Record<
        string,
        string | { types?: string; import?: string; default?: string }
      >;
    };
    const entries = Object.entries(manifest.exports).map(([key, target]) => {
      const path =
        typeof target === "string"
          ? target
          : (target.types ?? target.import ?? target.default);
      if (!path) throw new Error("No source for " + key);
      const source = path
        .replace(/^\.\/dist\//, "")
        .replace(/\.(d\.ts|js)$/, ".ts");
      return [key, join(root, source)] as const;
    });
    const program = ts.createProgram(
      entries.map(([, file]) => file),
      {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        skipLibCheck: true,
        strict: true,
        types: [],
      },
    );
    const checker = program.getTypeChecker();
    const actual: Record<string, string[]> = {};
    for (const [key, file] of entries) {
      const source = program.getSourceFile(file);
      const module = source && checker.getSymbolAtLocation(source);
      if (!module) throw new Error("Cannot inspect " + file);
      const names: string[] = [];
      for (const entry of checker.getExportsOfModule(module)) {
        const symbol =
          entry.flags & ts.SymbolFlags.Alias
            ? checker.getAliasedSymbol(entry)
            : entry;
        if (
          symbol.flags &
          (ts.SymbolFlags.TypeAlias |
            ts.SymbolFlags.Interface |
            ts.SymbolFlags.Enum)
        ) {
          names.push(entry.name);
        }
      }
      actual[key] = names.sort();
    }
    const recorded = JSON.parse(
      readFileSync(join(root, "test/fixtures/kernel-entry-types.json"), "utf8"),
    );
    expect(actual).toEqual(recorded);
  });
});
