import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { Dirent } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TRIAL_RUN_BOUNDS,
  createPackageSnapshot,
  hashDirectory,
  trialFixtureSchema,
  trialRunReportHash,
  validateTrialRunReport,
  type TrialFixture,
  type TrialRunReport,
  type GeneratedPackageFile,
} from "@realityjunky/badger";
import { resolveHost } from "./hosts/index.js";
import type { HostDescriptor } from "./hosts/types.js";

export interface TrialRunOptions {
  /** A skills directory holding one `badger-*` package, or a workflow directory. */
  installed: string;
  fixture: string;
  out: string;
  host?: string;
  agentCommand?: string;
  args?: string[];
  timeoutSeconds?: number;
  keep?: boolean;
  /** Test seam: the environment scrubbed from output and forwarded to the Agent. */
  env?: NodeJS.ProcessEnv;
  /** Test seam: the parent directory for the private temp project. */
  tempRoot?: string;
}

export interface TrialRunResult {
  report: TrialRunReport;
  reportPath: string;
  transcriptPath: string;
  passed: boolean;
  tempProjectPath?: string;
}

interface InstalledWorkflow {
  packageDirectory: string;
  workflowId: string;
  packageHash: string;
  host: string;
  descriptor: HostDescriptor;
  registryRoot: string;
  inventory: GeneratedPackageFile[];
}

interface CapturedStream {
  chunks: Buffer[];
  kept: number;
  truncated: boolean;
}

const sha256 = (value: Uint8Array | string) =>
  createHash("sha256").update(value).digest("hex");

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

function containedPath(root: string, relative: string, label: string): string {
  if (
    typeof relative !== "string" ||
    relative.length === 0 ||
    relative.includes("\0") ||
    relative.includes("\\") ||
    path.posix.isAbsolute(relative) ||
    /^[A-Za-z]:/u.test(relative) ||
    relative.split("/").some((part) => part === "" || part === "..")
  )
    throw new Error(`${label} must stay inside the temp project: ${relative}`);
  const target = path.resolve(root, relative);
  if (!isWithin(root, target) || target === path.resolve(root))
    throw new Error(`${label} must stay inside the temp project: ${relative}`);
  return target;
}

function clipText(value: string): string {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.byteLength <= TRIAL_RUN_BOUNDS.textBytes) return value;
  return bytes
    .subarray(0, TRIAL_RUN_BOUNDS.textBytes)
    .toString("utf8")
    .replace(/\uFFFD$/u, "");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(file, "utf8")) as unknown;
}

async function resolveInstalled(
  installedArgument: string,
  hostFilter: string | undefined,
): Promise<InstalledWorkflow> {
  const installed = path.resolve(installedArgument);
  const stat = await fs.lstat(installed).catch(() => null);
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("--installed must be a workflow or skills directory");
  let packageDirectory: string;
  const directEntry = await fs
    .lstat(path.join(installed, "SKILL.md"))
    .catch(() => null);
  if (directEntry?.isFile()) packageDirectory = installed;
  else {
    const entries = await fs.readdir(installed, { withFileTypes: true });
    const candidates = entries
      .filter(
        (entry) => entry.isDirectory() && entry.name.startsWith("badger-"),
      )
      .map((entry) => path.join(installed, entry.name))
      .sort();
    if (candidates.length === 0)
      throw new Error(
        "No installed badger-* workflow package was found in --installed",
      );
    if (candidates.length > 1)
      throw new Error(
        "Select one installed workflow package; --installed contains several",
      );
    packageDirectory = candidates[0]!;
  }
  const base = path.basename(packageDirectory);
  if (!base.startsWith("badger-"))
    throw new Error("Installed package directory must be named badger-<id>");
  const workflowId = base.slice("badger-".length);
  if (!/^[A-Za-z0-9_-]{1,200}$/u.test(workflowId))
    throw new Error("Installed workflow id is invalid");

  const ancestors: string[] = [];
  let current = path.dirname(packageDirectory);
  for (;;) {
    ancestors.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const root of ancestors) {
    const registryDirectory = path.join(root, ".badger", "hosts");
    let files: string[];
    try {
      files = (await fs.readdir(registryDirectory)).filter((file) =>
        file.endsWith(".json"),
      );
    } catch {
      continue;
    }
    const matches: InstalledWorkflow[] = [];
    for (const file of files.sort()) {
      let record: Record<string, any>;
      try {
        const raw = await readJson(path.join(registryDirectory, file));
        if (
          !raw ||
          typeof raw !== "object" ||
          (raw as Record<string, unknown>).format !==
            "badger-host-registry-v1" ||
          typeof (raw as Record<string, unknown>).host !== "string" ||
          typeof (raw as Record<string, unknown>).scope !== "string" ||
          !(raw as Record<string, unknown>).packages ||
          typeof (raw as Record<string, unknown>).packages !== "object"
        )
          continue;
        record = raw as Record<string, any>;
      } catch {
        continue;
      }
      if (record["host"] !== file.slice(0, -".json".length)) continue;
      if (hostFilter !== undefined && record["host"] !== hostFilter) continue;
      const entry = record["packages"][workflowId];
      if (!entry || typeof entry !== "object") continue;
      if (
        entry.workflowId !== workflowId ||
        typeof entry.packageHash !== "string" ||
        !/^[a-f0-9]{64}$/u.test(entry.packageHash) ||
        !Array.isArray(entry.inventory)
      )
        continue;
      let descriptor: HostDescriptor;
      try {
        descriptor = resolveHost(record["host"]);
      } catch {
        continue;
      }
      const scope = record["scope"];
      if (!descriptor.scopes.includes(scope)) continue;
      if (descriptor.id === "generic") {
        if (!isWithin(root, packageDirectory)) continue;
      } else {
        let skills: string;
        try {
          skills = descriptor.skillsDirectory(scope, {
            projectRoot: root,
            homeRoot: root,
          });
        } catch {
          continue;
        }
        if (
          path.join(path.resolve(root, skills), `badger-${workflowId}`) !==
          packageDirectory
        )
          continue;
      }
      matches.push({
        packageDirectory,
        workflowId,
        packageHash: entry.packageHash,
        host: record["host"],
        descriptor,
        registryRoot: root,
        inventory: entry.inventory,
      });
    }
    if (matches.length > 0) {
      if (matches.length > 1)
        throw new Error(
          "Several host install records own the selected workflow package; pass --host",
        );
      const match = matches[0]!;
      let snapshot;
      try {
        snapshot = await createPackageSnapshot(
          packageDirectory,
          match.inventory,
        );
      } catch {
        throw new Error(
          "Conflict: installed package files were modified or are unowned",
        );
      }
      if (snapshot.packageHash !== match.packageHash)
        throw new Error(
          "Conflict: installed package files were modified or are unowned",
        );
      const entry = await fs
        .lstat(path.join(packageDirectory, "SKILL.md"))
        .catch(() => null);
      if (!entry?.isFile())
        throw new Error("Installed package is missing its entry SKILL.md");
      return match;
    }
  }
  throw new Error(
    `No host install record owns the selected workflow package${
      hostFilter ? ` for host ${hostFilter}` : ""
    }`,
  );
}

/** Environment values that may not appear in the transcript or report. */
function secretsFrom(env: NodeJS.ProcessEnv, tempProject: string): string[] {
  const values = new Set<string>();
  for (const value of Object.values(env)) {
    if (typeof value !== "string" || value.length < 4) continue;
    if (tempProject.startsWith(value)) continue;
    if (["true", "false", "null"].includes(value)) continue;
    values.add(value);
  }
  return [...values].sort((left, right) => right.length - left.length);
}

function redactAbsolutePaths(text: string, tempProject: string): string {
  const root = path.resolve(tempProject);
  return text
    .replace(/(?<![\w:/])\/(?:[^\s"'<>()[\]{}|,;]+)/gu, (match) =>
      isWithin(root, match) ? match : "<path>",
    )
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'<>|]+/gu, (match) =>
      isWithin(root, match) ? match : "<path>",
    );
}

function sanitizer(input: {
  secrets: readonly string[];
  roots: readonly [string, string][];
  tempProject: string;
}) {
  const roots = [...input.roots]
    .filter(([from]) => from.length > 1)
    .sort((left, right) => right[0].length - left[0].length);
  return (value: string): string => {
    let result = value;
    for (const [from, to] of roots) result = result.split(from).join(to);
    for (const secret of input.secrets)
      result = result.split(secret).join("[redacted]");
    return redactAbsolutePaths(result, input.tempProject);
  };
}

function childEnvironment(
  env: NodeJS.ProcessEnv,
  tempProject: string,
): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const name of [
    "PATH",
    "Path",
    "PATHEXT",
    "SystemRoot",
    "SYSTEMROOT",
    "ComSpec",
    "COMSPEC",
    "WINDIR",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
  ])
    if (typeof env[name] === "string") result[name] = env[name];
  if (result["PATH"] === undefined && result["Path"] === undefined)
    result["PATH"] = path.dirname(process.execPath);
  result["HOME"] = tempProject;
  result["USERPROFILE"] = tempProject;
  result["TMPDIR"] = tempProject;
  result["TMP"] = tempProject;
  result["TEMP"] = tempProject;
  return result;
}

async function listFilesContained(
  root: string,
  relative = "",
  depth = 0,
): Promise<string[]> {
  if (depth > 32) throw new Error("Output directory nesting is too deep");
  const directory =
    relative === "" ? root : path.join(root, ...relative.split("/"));
  let entries: Dirent[];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const result: string[] = [];
  const sorted = [...entries].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  for (const entry of sorted) {
    const next = relative === "" ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory())
      result.push(...(await listFilesContained(root, next, depth + 1)));
    else if (entry.isFile()) result.push(next);
  }
  return result;
}

function stepToNodeMap(value: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!value || typeof value !== "object" || Array.isArray(value)) return map;
  for (const [node, step] of Object.entries(value))
    if (typeof step === "string") map.set(step, node);
  return map;
}

function uniquePush(target: string[], value: unknown, max: number) {
  if (typeof value !== "string" || value.length === 0) return;
  if (target.includes(value) || target.length >= max) return;
  target.push(value);
}

async function readProjections(
  tempProject: string,
): Promise<Record<string, any>[]> {
  const runsRoot = path.join(tempProject, ".badger", "runs");
  let names: string[];
  try {
    names = (await fs.readdir(runsRoot)).sort();
  } catch {
    return [];
  }
  const projections: Record<string, any>[] = [];
  for (const name of names.slice(0, 64)) {
    try {
      const value = await readJson(path.join(runsRoot, name, "state.json"));
      if (value && typeof value === "object" && !Array.isArray(value))
        projections.push(value as Record<string, any>);
    } catch {
      /* A projection is derived state; a missing one is not fatal. */
    }
  }
  return projections;
}

async function readRunState(
  tempProject: string,
  maxNodes: number,
): Promise<TrialRunReport["run"]> {
  const projections = await readProjections(tempProject);
  let state: Record<string, any> | null = null;
  try {
    const value = await readJson(
      path.join(tempProject, ".badger", "run-state.json"),
    );
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as Record<string, unknown>).runId === "string"
    )
      state = value as Record<string, any>;
  } catch {
    state = null;
  }
  const projection = state
    ? projections.find((entry) => entry["runId"] === state!["runId"])
    : projections.length === 1
      ? projections[0]
      : undefined;
  if (!state && !projection) return null;
  const runId =
    typeof state?.["runId"] === "string"
      ? state["runId"]
      : typeof projection?.["runId"] === "string"
        ? projection["runId"]
        : null;
  if (runId === null) return null;
  const status =
    typeof state?.["status"] === "string"
      ? state["status"]
      : typeof projection?.["status"] === "string"
        ? projection["status"]
        : "unknown";
  const trajectoryRef =
    typeof state?.["trajectoryRef"] === "string"
      ? state["trajectoryRef"]
      : ".badger/trajectory.jsonl";
  let trajectoryPath: string | null = null;
  try {
    trajectoryPath = containedPath(
      tempProject,
      trajectoryRef,
      "Run trajectory path",
    );
  } catch {
    trajectoryPath = path.join(tempProject, ".badger", "trajectory.jsonl");
  }
  const trajectory = await fs.readFile(trajectoryPath).catch(() => null);
  const stepToNode = stepToNodeMap(
    state?.["runtimeIdentity"]?.["nodeToStep"] ??
      projection?.["execution"]?.["nodeToStep"],
  );
  const nodeFor = (stepId: unknown) =>
    typeof stepId === "string" ? (stepToNode.get(stepId) ?? stepId) : null;
  const nodesVisited: string[] = [];
  if (trajectory) {
    for (const line of trajectory.toString("utf8").split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line) as Record<string, any>;
        uniquePush(
          nodesVisited,
          nodeFor(event?.["data"]?.["action"]?.["stepId"]),
          maxNodes,
        );
      } catch {
        /* Ignore a partially written trailing trajectory line. */
      }
    }
  }
  for (const node of projection?.["history"] ?? [])
    uniquePush(nodesVisited, node?.["node"], maxNodes);
  for (const visit of projection?.["visits"] ?? [])
    uniquePush(nodesVisited, nodeFor(visit?.["stepId"]), maxNodes);
  for (const visit of state?.["workflowRuntime"]?.["visits"] ?? [])
    uniquePush(nodesVisited, nodeFor(visit?.["stepId"]), maxNodes);
  uniquePush(nodesVisited, projection?.["currentNode"], maxNodes);
  uniquePush(nodesVisited, nodeFor(state?.["currentStep"]), maxNodes);
  for (const node of projection?.["completedNodes"] ?? [])
    uniquePush(nodesVisited, node, maxNodes);
  return {
    runId,
    status,
    nodesVisited,
    trajectorySha256: trajectory ? sha256(trajectory) : null,
  };
}

async function readArtifacts(
  tempProject: string,
  bounds: typeof TRIAL_RUN_BOUNDS.artifacts,
): Promise<TrialRunReport["artifacts"]> {
  const files = await listFilesContained(path.join(tempProject, "outputs"));
  const artifacts: TrialRunReport["artifacts"] = [];
  for (const relative of files.sort().slice(0, bounds)) {
    const target = path.join(tempProject, "outputs", ...relative.split("/"));
    const bytes = await fs.readFile(target);
    artifacts.push({
      path: `outputs/${relative}`,
      sha256: sha256(bytes),
      size: bytes.byteLength,
    });
  }
  return artifacts;
}

async function evaluateExpectation(
  tempProject: string,
  expectation: TrialFixture["expectations"][number],
  readText: (path: string) => Promise<string | null>,
): Promise<{ id: string; pass: boolean; observed: string }> {
  let target: string;
  try {
    target = containedPath(
      tempProject,
      expectation.path,
      `Fixture expectation ${expectation.id} path`,
    );
  } catch (error) {
    return {
      id: expectation.id,
      pass: false,
      observed: clipText(errorMessage(error)),
    };
  }
  const stat = await fs.lstat(target).catch(() => null);
  const file = stat?.isFile() === true;
  if (expectation.type === "file-exists")
    return {
      id: expectation.id,
      pass: file,
      observed: file ? "exists" : "missing",
    };
  if (!file) return { id: expectation.id, pass: false, observed: "missing" };
  if (expectation.type === "file-sha256") {
    const bytes = await fs.readFile(target);
    const observed = sha256(bytes);
    return {
      id: expectation.id,
      pass: observed === expectation.value,
      observed,
    };
  }
  const text = await readText(target);
  if (text === null)
    return {
      id: expectation.id,
      pass: false,
      observed: "file is too large to read",
    };
  const found = text.includes(expectation.value);
  return {
    id: expectation.id,
    pass: found,
    observed: found ? "found" : "not found",
  };
}

function capture(stream: CapturedStream, chunk: Buffer, cap: number) {
  if (chunk.byteLength === 0) return;
  const remaining = cap - stream.kept;
  if (remaining <= 0) {
    stream.truncated = true;
    return;
  }
  if (chunk.byteLength > remaining) {
    stream.chunks.push(Buffer.from(chunk.subarray(0, remaining)));
    stream.kept += remaining;
    stream.truncated = true;
    return;
  }
  stream.chunks.push(Buffer.from(chunk));
  stream.kept += chunk.byteLength;
}

function transcriptText(input: {
  workflowId: string;
  packageHash: string;
  exitCode: number | null;
  timedOut: boolean;
  stdout: CapturedStream;
  stderr: CapturedStream;
  stdoutText: string;
  stderrText: string;
}): string {
  return [
    "# Badger trial transcript",
    `# workflow: ${input.workflowId}`,
    `# packageHash: ${input.packageHash}`,
    `# exitCode: ${input.exitCode ?? "none"}`,
    `# timedOut: ${input.timedOut ? "yes" : "no"}`,
    `# stdout: ${input.stdout.kept} bytes${
      input.stdout.truncated
        ? ` (truncated at ${TRIAL_RUN_BOUNDS.transcriptStreamBytes} bytes)`
        : ""
    }`,
    `# stderr: ${input.stderr.kept} bytes${
      input.stderr.truncated
        ? ` (truncated at ${TRIAL_RUN_BOUNDS.transcriptStreamBytes} bytes)`
        : ""
    }`,
    "=== stdout ===",
    input.stdoutText,
    "=== stderr ===",
    input.stderrText,
    "",
  ].join("\n");
}

interface AgentResult {
  exitCode: number | null;
  timedOut: boolean;
  startedAt: string;
  endedAt: string;
  stdout: CapturedStream;
  stderr: CapturedStream;
}

async function runAgent(input: {
  execArgv: string[];
  prompt: string;
  stdinPrompt: boolean;
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutSeconds: number;
}): Promise<AgentResult> {
  const stdout: CapturedStream = { chunks: [], kept: 0, truncated: false };
  const stderr: CapturedStream = { chunks: [], kept: 0, truncated: false };
  const cap = TRIAL_RUN_BOUNDS.transcriptStreamBytes;
  const startedAt = new Date().toISOString();
  const timeoutMs = input.timeoutSeconds * 1000;
  let timedOut = false;
  const result = await new Promise<{
    code: number | null;
    timedOut: boolean;
    spawnError?: string;
  }>((resolve) => {
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;
    let timer: NodeJS.Timeout | undefined;
    const finish = (value: {
      code: number | null;
      timedOut: boolean;
      spawnError?: string;
    }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve(value);
    };
    const [command, ...args] = input.execArgv;
    let child;
    try {
      child = spawn(command!, args, {
        cwd: input.cwd,
        env: input.env,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      finish({ code: null, timedOut: false, spawnError: errorMessage(error) });
      return;
    }
    child.stdout?.on("data", (chunk: Buffer) => capture(stdout, chunk, cap));
    child.stderr?.on("data", (chunk: Buffer) => capture(stderr, chunk, cap));
    child.on("error", (error) =>
      finish({ code: null, timedOut, spawnError: errorMessage(error) }),
    );
    child.on("close", (code) => finish({ code: code ?? null, timedOut }));
    timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => {
        child.kill("SIGKILL");
      }, 1000);
      killTimer.unref?.();
    }, timeoutMs);
    timer.unref?.();
    if (input.stdinPrompt) {
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(input.prompt);
    } else child.stdin?.end();
  });
  if (result.spawnError)
    capture(
      stderr,
      Buffer.from(`Agent command failed to start: ${result.spawnError}\n`),
      cap,
    );
  return {
    exitCode: result.code,
    timedOut: result.timedOut,
    startedAt,
    endedAt: new Date().toISOString(),
    stdout,
    stderr,
  };
}

export async function runTrial(
  options: TrialRunOptions,
): Promise<TrialRunResult> {
  const env = options.env ?? process.env;
  const installed = await resolveInstalled(options.installed, options.host);
  const fixtureRoot = path.resolve(options.fixture);
  const fixtureStat = await fs.lstat(fixtureRoot).catch(() => null);
  if (!fixtureStat?.isDirectory() || fixtureStat.isSymbolicLink())
    throw new Error("--fixture must be a fixture directory");
  const fixture = trialFixtureSchema.parse(
    await readJson(path.join(fixtureRoot, "fixture.json")),
  );
  const inputsDirectory = path.join(fixtureRoot, "inputs");
  const inputsStat = await fs.lstat(inputsDirectory).catch(() => null);
  if (!inputsStat?.isDirectory() || inputsStat.isSymbolicLink())
    throw new Error("A fixture directory must contain an inputs/ directory");
  const fixtureHash = await hashDirectory(fixtureRoot);
  const timeoutSeconds =
    options.timeoutSeconds ??
    fixture.timeoutSeconds ??
    TRIAL_RUN_BOUNDS.defaultTimeoutSeconds;
  if (
    !Number.isInteger(timeoutSeconds) ||
    timeoutSeconds < 1 ||
    timeoutSeconds > TRIAL_RUN_BOUNDS.maxTimeoutSeconds
  )
    throw new Error("Set a positive whole timeout in seconds");

  let template: string[];
  let promptMode: "argv" | "stdin";
  if (options.agentCommand !== undefined) {
    if (!options.agentCommand.trim())
      throw new Error("Set an Agent executable with --agent-command");
    template = [options.agentCommand, ...(options.args ?? [])];
    promptMode = "argv";
  } else {
    const descriptor = resolveHost(options.host ?? installed.host);
    if (!descriptor.trial)
      throw new Error(
        `${descriptor.displayName} has no trial command; pass --agent-command`,
      );
    template = [...descriptor.trial.argv];
    promptMode = descriptor.trial.prompt;
  }
  if (
    promptMode === "argv" &&
    !template.some((entry) => entry.includes("{prompt}"))
  )
    template = [...template, "{prompt}"];
  if (
    promptMode === "stdin" &&
    template.some((entry) => entry.includes("{prompt}"))
  )
    throw new Error("A stdin trial template must not contain {prompt}");
  if (template.length > TRIAL_RUN_BOUNDS.argv)
    throw new Error("The Agent command has too many arguments");

  const tempProject = await fs.mkdtemp(
    path.join(options.tempRoot ?? os.tmpdir(), "badger-trial-"),
  );
  await fs.chmod(tempProject, 0o700);
  let keep = false;
  try {
    await fs.cp(inputsDirectory, path.join(tempProject, "inputs"), {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    await fs.mkdir(path.join(tempProject, "outputs"));
    const inputFiles = await listFilesContained(
      path.join(tempProject, "inputs"),
    );
    const prompt = [
      "# Badger trial run",
      "",
      `Workflow: ${installed.workflowId}`,
      `Package hash: ${installed.packageHash}`,
      `Installed entry Skill: ${path.join(installed.packageDirectory, "SKILL.md")}`,
      "",
      "Run the installed workflow for the fixture inputs.",
      `- Fixture inputs: inputs/${
        inputFiles.length > 0
          ? ` (${inputFiles.map((file) => `inputs/${file}`).join(", ")})`
          : " (empty)"
      }`,
      "- Write produced artifacts under outputs/.",
      "- Follow the installed entry Skill and its local package runtime.",
      `- Write only inside this temporary project directory: ${tempProject}`,
      "- Do not modify the installed package or any file outside this directory.",
      "",
    ].join("\n");
    const promptPath = path.join(tempProject, "prompt.md");
    await fs.writeFile(promptPath, prompt);
    const execArgv = template.map((entry) =>
      entry.replaceAll("{prompt}", promptPath),
    );
    const childEnv = childEnvironment(env, tempProject);
    const agent = await runAgent({
      execArgv,
      prompt,
      stdinPrompt: promptMode === "stdin",
      cwd: tempProject,
      env: childEnv,
      timeoutSeconds,
    });

    const outPath = path.resolve(options.out);
    const reportDirectory = path.dirname(outPath);
    const transcriptPath = path.join(reportDirectory, "transcript.log");
    const secrets = secretsFrom(env, tempProject);
    const sanitize = sanitizer({
      secrets,
      roots: [
        [installed.packageDirectory, "<installed>"],
        [fixtureRoot, "<fixture>"],
        [reportDirectory, "<report>"],
        [process.cwd(), "<cwd>"],
        [process.execPath, "<node>"],
      ],
      tempProject,
    });
    const stdoutText = sanitize(
      Buffer.concat(agent.stdout.chunks).toString("utf8"),
    );
    const stderrText = sanitize(
      Buffer.concat(agent.stderr.chunks).toString("utf8"),
    );
    const transcript = transcriptText({
      workflowId: installed.workflowId,
      packageHash: installed.packageHash,
      exitCode: agent.exitCode,
      timedOut: agent.timedOut,
      stdout: agent.stdout,
      stderr: agent.stderr,
      stdoutText,
      stderrText,
    });
    const transcriptBytes = Buffer.from(transcript, "utf8");
    const reportArgv = template.map((entry) =>
      entry === "{prompt}" ? entry : clipText(sanitize(entry)),
    );
    const run = await readRunState(tempProject, TRIAL_RUN_BOUNDS.nodesVisited);
    const artifacts = await readArtifacts(
      tempProject,
      TRIAL_RUN_BOUNDS.artifacts,
    );
    const expectations = [];
    for (const expectation of fixture.expectations.slice(
      0,
      TRIAL_RUN_BOUNDS.expectations,
    )) {
      const result = await evaluateExpectation(
        tempProject,
        expectation,
        async (target) => {
          const stat = await fs.stat(target);
          if (stat.size > 16 * 1024 * 1024) return null;
          return (await fs.readFile(target)).toString("utf8");
        },
      );
      expectations.push({
        id: clipText(sanitize(result.id)),
        pass: result.pass,
        observed: clipText(sanitize(result.observed)),
      });
    }
    const unsigned: Omit<TrialRunReport, "reportHash"> = {
      schema: 1,
      workflow: {
        name: clipText(sanitize(installed.workflowId)),
        packageHash: installed.packageHash,
      },
      host: clipText(sanitize(installed.host)),
      fixtureHash,
      agent: {
        argv: reportArgv,
        exitCode: agent.exitCode,
        timedOut: agent.timedOut,
        startedAt: agent.startedAt,
        endedAt: agent.endedAt,
      },
      run: run
        ? {
            runId: clipText(sanitize(run.runId)),
            status: clipText(sanitize(run.status)),
            nodesVisited: run.nodesVisited.map((node) =>
              clipText(sanitize(node)),
            ),
            trajectorySha256: run.trajectorySha256,
          }
        : null,
      artifacts: artifacts.map((artifact) => ({
        ...artifact,
        path: clipText(sanitize(artifact.path)),
      })),
      expectations,
      transcript: {
        path: "transcript.log",
        sha256: sha256(transcriptBytes),
        bytes: transcriptBytes.byteLength,
        truncated: agent.stdout.truncated || agent.stderr.truncated,
      },
    };
    const report = validateTrialRunReport({
      ...unsigned,
      reportHash: trialRunReportHash(unsigned),
    });
    await fs.mkdir(reportDirectory, { recursive: true });
    await fs.writeFile(transcriptPath, transcriptBytes);
    await fs.writeFile(outPath, JSON.stringify(report, null, 2) + "\n");
    const passed =
      agent.exitCode === 0 &&
      !agent.timedOut &&
      expectations.every((expectation) => expectation.pass);
    keep = options.keep === true;
    return {
      report,
      reportPath: outPath,
      transcriptPath,
      passed,
      ...(keep ? { tempProjectPath: tempProject } : {}),
    };
  } finally {
    if (!keep) await fs.rm(tempProject, { recursive: true, force: true });
  }
}
