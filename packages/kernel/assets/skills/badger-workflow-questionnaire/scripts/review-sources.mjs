// Read only Badger's source-check output and, optionally, the same manifest.
// Never open a path named by a source or reproduce its body or host location.
import { readFile } from "node:fs/promises";
import { json } from "node:stream/consumers";

function review(candidates, declarations) {
  if (!Array.isArray(candidates) || !candidates.length)
    throw new Error("Missing sources");

  const sources = [];
  const observations = [];
  const byPath = new Map();
  const byHash = new Map();
  const observed = new Set();
  const declared = new Map();
  for (const { name, scripts = {} } of declarations ?? []) {
    const key = name.trim();
    if (declared.has(key))
      observations.push({ kind: "repeated-declaration", name: key });
    declared.set(key, scripts);
  }

  for (const { name, status, sources: matches } of candidates) {
    if (
      typeof name !== "string" ||
      typeof status !== "string" ||
      !status ||
      !Array.isArray(matches)
    )
      throw new Error("Invalid candidate");
    observed.add(name);
    if (declarations && !declared.has(name))
      observations.push({ kind: "outside-manifest", name });
    if (status !== "available") {
      sources.push({ name, status });
      continue;
    }
    const [source] = matches;
    if (matches.length !== 1 || source.name !== name || !source.hash)
      throw new Error("Missing source identity");
    const { hash, inventory, scripts, ignored } = source;
    if (![inventory, scripts, ignored].every(Array.isArray))
      throw new Error("Missing source inventory");
    sources.push({
      name,
      status,
      hash,
      files: inventory.length,
      scripts: scripts.length,
      ignored: ignored.length,
    });

    const files = new Map(inventory.map((file) => [file.path, file.hash]));
    const labels = declared.get(name);
    const unused = new Set(Object.keys(labels ?? {}));
    for (const { path, sideEffects } of scripts) {
      unused.delete(path);
      const digest = files.get(path);
      if (!digest) throw new Error("Missing script identity");
      if (sideEffects === "undeclared")
        observations.push({ kind: "undeclared-effects", name, path });
      if (labels) {
        const expected = Object.hasOwn(labels, path)
          ? [...new Set([labels[path]].flat())].sort()
          : "undeclared";
        if (JSON.stringify(expected) !== JSON.stringify(sideEffects))
          observations.push({ kind: "manifest-effects-changed", name, path });
      }
      if (!byPath.has(path)) byPath.set(path, new Map());
      const versions = byPath.get(path);
      if (!versions.has(digest)) versions.set(digest, []);
      versions.get(digest).push(name);

      if (!byHash.has(digest)) byHash.set(digest, []);
      byHash.get(digest).push({ name, path, sideEffects });
    }
    for (const path of unused)
      observations.push({ kind: "unmatched-declaration", name, path });
    for (const path of files.keys()) {
      if (
        !path.startsWith("scripts/") &&
        /\.(?:[cm]?[jt]s|py|sh|ps1|bat|rb|pl)$/iu.test(path)
      )
        observations.push({
          kind: "possible-helper-outside-scripts",
          name,
          path,
        });
    }
  }
  for (const name of declared.keys())
    if (!observed.has(name))
      observations.push({ kind: "unreported-source", name });
  for (const [path, versions] of byPath)
    if (versions.size > 1)
      observations.push({
        kind: "different-script-bytes",
        path,
        groups: [...versions.values()],
      });
  for (const copies of byHash.values())
    if (
      new Set(copies.map(({ sideEffects }) => JSON.stringify(sideEffects)))
        .size > 1
    )
      observations.push({ kind: "different-effect-labels", copies });

  return { sources, observations };
}

try {
  if (process.argv.length > 3 || process.stdin.isTTY) throw new Error("Usage");
  const { candidates } = await json(process.stdin);
  const manifest = process.argv[2]
    ? JSON.parse(await readFile(process.argv[2], "utf8"))
    : undefined;
  if (process.argv[2] && !Array.isArray(manifest?.sources))
    throw new Error("Missing manifest sources");
  const report = review(candidates, manifest?.sources);
  console.log(JSON.stringify(report, null, 2));
  if (report.sources.some(({ status }) => status !== "available"))
    process.exitCode = 1;
} catch {
  // Parse errors may include fragments of confidential input.
  console.error(
    "Expected a nonempty badger source-check --json report on stdin and optionally its manifest file as the only argument.",
  );
  process.exitCode = 2;
}
