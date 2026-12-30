// Verifies that each workspace's fast and certification Vitest configs cover
// every test file exactly once, and that the full run covers the same files.
// Run with `npm run test:tiers`.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const ignoredDirectories = new Set([
  ".badger",
  "dist",
  "node_modules",
  "playwright-report",
  "test-results",
]);
const tierConfigs = [
  ["test:fast", "vitest.fast.config.ts"],
  ["test:certification", "vitest.certification.config.ts"],
];

function collectTestFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        files.push(...collectTestFiles(join(directory, entry.name)));
      }
    } else if (entry.name.endsWith(".test.ts")) {
      files.push(join(directory, entry.name));
    }
  }
  return files;
}

function findVitest(packageDirectory) {
  let directory = packageDirectory;
  while (true) {
    const candidate = join(directory, "node_modules", "vitest", "vitest.mjs");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(directory);
    if (parent === directory) {
      throw new Error(`vitest is not installed above ${packageDirectory}`);
    }
    directory = parent;
  }
}

function listConfigFiles(vitest, packageDirectory, config) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [vitest, "list", "--filesOnly", "--config", config],
      { cwd: packageDirectory, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `vitest list --config ${config} exited with ${code} in ${packageDirectory}\n${stderr}`,
          ),
        );
        return;
      }
      resolve(
        stdout
          .split(/\r?\n/)
          .map((line) => line.trim().replaceAll("\\", "/"))
          .filter(Boolean),
      );
    });
  });
}

function difference(left, right) {
  return [...left].filter((item) => !right.has(item)).sort();
}

const rootManifest = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
);
const failures = [];
const totals = { all: 0, fast: 0, certification: 0 };

for (const workspace of rootManifest.workspaces ?? []) {
  const packageDirectory = join(root, workspace);
  const manifest = JSON.parse(
    readFileSync(join(packageDirectory, "package.json"), "utf8"),
  );
  for (const [script, config] of tierConfigs) {
    const command = manifest.scripts?.[script] ?? "";
    if (!command.includes(config)) {
      failures.push(`${workspace}: ${script} script does not use ${config}`);
    }
    if (!existsSync(join(packageDirectory, config))) {
      failures.push(`${workspace}: ${config} is missing`);
    }
  }

  const vitest = findVitest(packageDirectory);
  const [baseList, fastList, certificationList] = await Promise.all([
    listConfigFiles(vitest, packageDirectory, "vitest.config.ts"),
    listConfigFiles(vitest, packageDirectory, "vitest.fast.config.ts"),
    listConfigFiles(vitest, packageDirectory, "vitest.certification.config.ts"),
  ]);

  const all = new Set(
    collectTestFiles(packageDirectory).map((file) =>
      relative(packageDirectory, file).split(sep).join("/"),
    ),
  );
  const base = new Set(baseList);
  const fast = new Set(fastList);
  const certification = new Set(certificationList);

  const uncovered = difference(all, new Set([...fast, ...certification]));
  const overlap = [...fast].filter((file) => certification.has(file)).sort();
  const unknownFast = difference(fast, all);
  const unknownCertification = difference(certification, all);
  const notInFullRun = difference(all, base);
  const notATestFile = difference(base, all);

  if (uncovered.length > 0) {
    failures.push(
      `${workspace}: not in the fast or certification tier: ${uncovered.join(", ")}`,
    );
  }
  if (overlap.length > 0) {
    failures.push(
      `${workspace}: in both the fast and certification tiers: ${overlap.join(", ")}`,
    );
  }
  if (unknownFast.length > 0) {
    failures.push(
      `${workspace}: fast tier lists unknown files: ${unknownFast.join(", ")}`,
    );
  }
  if (unknownCertification.length > 0) {
    failures.push(
      `${workspace}: certification tier lists unknown files: ${unknownCertification.join(", ")}`,
    );
  }
  if (notInFullRun.length > 0) {
    failures.push(
      `${workspace}: not in the full test run: ${notInFullRun.join(", ")}`,
    );
  }
  if (notATestFile.length > 0) {
    failures.push(
      `${workspace}: full test run lists files outside the package: ${notATestFile.join(", ")}`,
    );
  }

  totals.all += all.size;
  totals.fast += fast.size;
  totals.certification += certification.size;
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Test tiers cover every test file: ${totals.all} files (${totals.fast} fast, ${totals.certification} certification).`,
  );
}
