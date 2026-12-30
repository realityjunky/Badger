import { promises as fs } from "node:fs";
import path from "node:path";
import type { CreatorState } from "../../types.js";
import { atomicWrite } from "../../util.js";
import { readState, writeState } from "../../factory/state.js";
import {
  mapAuthoringPlanPaths,
  mapAuthoringRecordPaths,
  mapAuthoringSummaryPaths,
  toResolvedPaths,
  toStoredPaths,
} from "../../factory/project-paths.js";
import { authoringLaneIds } from "../protocol.js";
import { validateAuthoringPlan } from "../plan.js";
import type {
  AuthoringLaneId,
  AuthoringPlan,
  AuthoringRecord,
  AuthoringSessionLock,
  AuthoringSessionStatus,
  AuthoringStateSummary,
} from "../types.js";
import type { GeneratedPackage } from "../../factory/generate.js";
import {
  AUTHORING_GENERATOR_CONTRACT_VERSION,
  AUTHORING_INPUT_LIMIT_BYTES,
  MAX_RECORD_BYTES,
  MAX_TEXT_BYTES,
  isCompleteRecord,
  isRecord,
  readOptionalText,
  restoreOptionalText,
} from "./shared.js";
import {
  authoringInputHash,
  authoringSessionIdentity,
  normalizeAuthoringSummary,
  recordFile,
  recordsRoot,
  sessionPlanPath,
  sessionRoot,
} from "./paths.js";
import { recordSummary, validateAuthoringRecord } from "./validation.js";

export async function readAuthoringPlan(
  state: CreatorState,
): Promise<AuthoringPlan> {
  if (state.authoring) {
    const expectedRoot = sessionRoot(state);
    if (
      state.authoring.sessionPath !== expectedRoot ||
      (state.authoring.statePath !== undefined &&
        state.authoring.statePath !== sessionSummaryPath(state)) ||
      state.authoring.planPath !== path.join(expectedRoot, "plan.json") ||
      state.authoring.recordsPath !== path.join(expectedRoot, "records")
    )
      throw new Error("Authoring session paths are invalid");
  }
  const file = sessionPlanPath(state);
  const stats = await fs.lstat(file);
  if (!stats.isFile() || stats.size > AUTHORING_INPUT_LIMIT_BYTES)
    throw new Error("Authoring plan is not a bounded regular file");
  const value = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
  const findings = validateAuthoringPlan(value);
  if (findings.length)
    throw new Error(
      `Invalid authoring plan:\n${findings.map((finding) => finding.message).join("\n")}`,
    );
  return mapAuthoringPlanPaths(
    value as AuthoringPlan,
    toResolvedPaths(state.projectRoot),
  );
}

async function acquireSessionLock(root: string): Promise<() => Promise<void>> {
  await fs.mkdir(root, { recursive: true });
  const lock = path.join(root, ".lock");
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const handle = await fs.open(lock, "wx");
      await handle.writeFile(
        JSON.stringify({ pid: process.pid, at: new Date().toISOString() }) +
          "\n",
        "utf8",
      );
      await handle.close();
      return async () => {
        await fs.rm(lock, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      let stale = false;
      let invalid = false;
      try {
        const lockStats = await fs.lstat(lock);
        if (lockStats.isSymbolicLink()) {
          await fs.rm(lock, { force: true });
          continue;
        }
        if (!lockStats.isFile()) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          continue;
        }
        if (lockStats.size > MAX_TEXT_BYTES) {
          invalid = true;
        }
        if (invalid) {
          await fs.rm(lock, { force: true });
          continue;
        }
        const value = await fs.readFile(lock, "utf8");
        let pid: number | undefined;
        try {
          const parsed = JSON.parse(value) as { pid?: unknown };
          if (Number.isInteger(parsed.pid)) pid = parsed.pid as number;
        } catch {
          const parsed = Number(value.trim());
          if (Number.isInteger(parsed)) pid = parsed;
          else invalid = true;
        }
        if (pid === undefined) invalid = true;
        if (pid !== undefined) {
          try {
            process.kill(pid, 0);
          } catch (processError) {
            stale = (processError as NodeJS.ErrnoException).code === "ESRCH";
          }
        }
      } catch (readError) {
        if ((readError as NodeJS.ErrnoException).code !== "ENOENT")
          throw readError;
      }
      if (stale || invalid) {
        await fs.rm(lock, { force: true });
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error("Authoring session is busy; retry the same operation");
}

export async function inspectAuthoringSessionLock(
  state: CreatorState,
): Promise<AuthoringSessionLock> {
  const lockPath = path.join(sessionRoot(state), ".lock");
  let stats;
  try {
    stats = await fs.lstat(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { path: lockPath, status: "available" };
    }
    throw error;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    return { path: lockPath, status: "invalid" };
  }
  if (stats.size > MAX_TEXT_BYTES) {
    return { path: lockPath, status: "invalid" };
  }
  let value: unknown;
  try {
    value = JSON.parse(await fs.readFile(lockPath, "utf8"));
  } catch {
    return { path: lockPath, status: "invalid" };
  }
  if (!isRecord(value)) {
    return { path: lockPath, status: "invalid" };
  }
  const pid = value.pid;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) {
    return { path: lockPath, status: "invalid" };
  }
  const owner = {
    pid,
    ...(typeof value.at === "string" ? { at: value.at } : {}),
  };
  try {
    process.kill(owner.pid, 0);
    return { path: lockPath, status: "held", owner };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") {
      return { path: lockPath, status: "stale", owner };
    }
    return { path: lockPath, status: "held", owner };
  }
}

export async function withSessionLock<T>(
  root: string,
  operation: () => Promise<T>,
): Promise<T> {
  const release = await acquireSessionLock(root);
  try {
    return await operation();
  } finally {
    await release();
  }
}

export async function readStoredRecords(
  state: CreatorState,
  plan: AuthoringPlan,
  generatorContractVersion = state.authoring?.generatorContractVersion,
): Promise<{
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>;
  errors: string[];
}> {
  const records: Partial<Record<AuthoringLaneId, AuthoringRecord>> = {};
  const errors: string[] = [];
  for (const lane of authoringLaneIds()) {
    const file = recordFile(state, lane);
    try {
      const stats = await fs.lstat(file);
      if (!stats.isFile()) {
        errors.push(`cannot read authoring record ${lane}: not a regular file`);
        continue;
      }
      if (stats.size > MAX_RECORD_BYTES) {
        errors.push(`cannot read authoring record ${lane}: file is too large`);
        continue;
      }
      const value = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
      const findings = validateAuthoringRecord(
        value,
        plan,
        lane,
        generatorContractVersion,
      );
      if (findings.length) {
        errors.push(`invalid authoring record ${lane}: ${findings.join("; ")}`);
      } else {
        records[lane] = mapAuthoringRecordPaths(
          value as AuthoringRecord,
          toResolvedPaths(state.projectRoot),
        );
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        errors.push(`cannot read authoring record ${lane}: ${String(error)}`);
    }
  }
  return { records, errors };
}

export function sessionSummaryPath(state: CreatorState): string {
  return path.join(sessionRoot(state), "state.json");
}

export function creatorStatePath(state: CreatorState): string {
  return path.join(
    state.projectRoot,
    state.stateNamespace ?? ".badger",
    "states",
    `${state.name}.json`,
  );
}

function validAuthoringSummary(value: unknown): value is AuthoringStateSummary {
  if (!isRecord(value)) return false;
  return (
    value.schemaVersion === 1 &&
    typeof value.status === "string" &&
    typeof value.sessionPath === "string" &&
    typeof value.planPath === "string" &&
    typeof value.recordsPath === "string" &&
    Number.isInteger(value.revision) &&
    Number(value.revision) >= 0 &&
    typeof value.generatorContractVersion === "number" &&
    Number.isInteger(value.generatorContractVersion) &&
    value.generatorContractVersion >= 1 &&
    value.generatorContractVersion <= AUTHORING_GENERATOR_CONTRACT_VERSION &&
    typeof value.planHash === "string" &&
    typeof value.protocolHash === "string" &&
    typeof value.workflowProtocolHash === "string" &&
    typeof value.sourceEvidenceHash === "string" &&
    typeof value.authoringPlanHash === "string" &&
    typeof value.authoringInputHash === "string" &&
    typeof value.scaffoldHash === "string" &&
    (value.authoredMaterialHash === null ||
      typeof value.authoredMaterialHash === "string") &&
    (value.assembledPackageHash === null ||
      typeof value.assembledPackageHash === "string") &&
    isRecord(value.records)
  );
}

async function readSessionSummary(
  state: CreatorState,
): Promise<AuthoringStateSummary | undefined> {
  try {
    const stats = await fs.lstat(sessionSummaryPath(state));
    if (!stats.isFile() || stats.size > MAX_RECORD_BYTES)
      throw new Error("Authoring session summary is invalid");
    const value = JSON.parse(
      await fs.readFile(sessionSummaryPath(state), "utf8"),
    ) as unknown;
    if (!validAuthoringSummary(value))
      throw new Error("Authoring session summary is invalid");
    const summary = mapAuthoringSummaryPaths(
      value,
      toResolvedPaths(state.projectRoot),
    );
    const root = sessionRoot(state);
    const statePath =
      typeof summary.statePath === "string"
        ? summary.statePath
        : sessionSummaryPath(state);
    if (
      summary.sessionPath !== root ||
      statePath !== sessionSummaryPath(state) ||
      summary.planPath !== path.join(root, "plan.json") ||
      summary.recordsPath !== recordsRoot(state)
    )
      throw new Error("Authoring session summary paths are invalid");
    return normalizeAuthoringSummary({ ...summary, statePath });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function currentAuthoringSummary(
  state: CreatorState,
): Promise<AuthoringStateSummary | undefined> {
  try {
    const session = await readSessionSummary(state);
    if (session) return session;
    return state.authoring;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return state.authoring;
    throw error;
  }
}

export function reconcileRecordRevision(
  state: CreatorState,
  authoring: AuthoringStateSummary,
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>,
): AuthoringStateSummary {
  const revisions = Object.values(records)
    .map((record) => record?.revision ?? 0)
    .filter((revision) => Number.isInteger(revision));
  const highestRevision = Math.max(authoring.revision, ...revisions);
  const recordSummaries = Object.fromEntries(
    Object.entries(records).map(([lane, record]) => [
      lane,
      recordSummary(record!, recordFile(state, lane as AuthoringLaneId)),
    ]),
  );
  if (
    highestRevision === authoring.revision &&
    Object.keys(recordSummaries).length === 0
  )
    return authoring;
  return {
    ...authoring,
    revision: highestRevision,
    records: {
      ...authoring.records,
      ...recordSummaries,
    },
  };
}

export function summaryStatus(
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>,
): AuthoringSessionStatus {
  if (authoringLaneIds().every((lane) => isCompleteRecord(records[lane])))
    return "authored";
  return Object.keys(records).length ? "in-progress" : "pending";
}

export async function writeSessionSummary(state: CreatorState): Promise<void> {
  if (!state.authoring) return;
  const summary = mapAuthoringSummaryPaths(
    {
      ...state.authoring,
      statePath: sessionSummaryPath(state),
    } satisfies AuthoringStateSummary,
    toStoredPaths(state.projectRoot),
  );
  await atomicWrite(
    sessionSummaryPath(state),
    JSON.stringify(summary, null, 2) + "\n",
  );
}

export async function withAtomicSessionPersistence<T>(
  files: readonly string[],
  operation: () => Promise<T>,
): Promise<T> {
  const snapshots = new Map<string, string | undefined>();
  for (const file of [...new Set(files)]) {
    snapshots.set(file, await readOptionalText(file));
  }
  try {
    return await operation();
  } catch (error) {
    let rollbackError: unknown;
    for (const [file, content] of snapshots) {
      try {
        await restoreOptionalText(file, content);
      } catch (restoreError) {
        rollbackError ??= restoreError;
      }
    }
    if (rollbackError) {
      throw new Error(
        `Authoring session rollback failed after persistence error: ${String(rollbackError)}; original error: ${String(error)}`,
      );
    }
    throw error;
  }
}

export async function initializeAuthoringSession(options: {
  state: CreatorState;
  plan: AuthoringPlan;
  generated: GeneratedPackage;
}): Promise<CreatorState> {
  const planFindings = validateAuthoringPlan(options.plan);
  if (planFindings.length)
    throw new Error(
      `Invalid authoring plan:\n${planFindings.map((finding) => finding.message).join("\n")}`,
    );
  const state = options.state;
  if (state.name !== options.plan.name)
    throw new Error(
      "Authoring plan workflow name does not match Creator state",
    );
  const root = sessionRoot(state);
  const inputHash = authoringInputHash(options.plan);
  return withSessionLock(root, async () => {
    let persisted: CreatorState;
    try {
      persisted = await readState(
        state.projectRoot,
        state.name,
        state.stateNamespace,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      persisted = state;
    }
    const sessionPrevious = await readSessionSummary(persisted);
    const previous = sessionPrevious ?? persisted.authoring;
    const sameInput = previous?.authoringInputHash === inputHash;
    await fs.mkdir(recordsRoot(persisted), { recursive: true });
    const planFile = path.join(root, "plan.json");
    const retainedRecords = previous?.records ?? {};
    const retainedLanes = authoringLaneIds().filter(
      (lane) => retainedRecords[lane] !== undefined,
    );
    const invalidatedLanes = sameInput
      ? previous?.invalidatedLanes
      : retainedLanes.length
        ? retainedLanes
        : undefined;
    const generated: CreatorState["generated"] = {
      ...options.generated,
      authoringPlanPath:
        options.generated.authoringPlanPath ??
        path.join(
          options.generated.packageRoot,
          "reference",
          "authoring-plan.json",
        ),
    };
    persisted.generated = generated;
    persisted.authoring = {
      schemaVersion: 1,
      status: sameInput
        ? previous?.status === "assembled"
          ? "in-progress"
          : (previous?.status ?? "pending")
        : previous
          ? "stale"
          : "pending",
      workflow: options.plan.name,
      sessionPath: root,
      statePath: sessionSummaryPath(persisted),
      planPath: path.join(root, "plan.json"),
      recordsPath: recordsRoot(persisted),
      revision: (previous?.revision ?? 0) + 1,
      generatorContractVersion: AUTHORING_GENERATOR_CONTRACT_VERSION,
      planHash: options.plan.planHash,
      protocolHash: options.plan.protocolHash,
      workflowProtocolHash: options.plan.workflowProtocolHash,
      sourceEvidenceHash: options.plan.sourceEvidenceHash,
      authoringPlanHash: options.plan.authoringPlanHash,
      authoringInputHash: inputHash,
      ...(options.plan.semanticDossierHash
        ? { semanticDossierHash: options.plan.semanticDossierHash }
        : {}),
      scaffoldHash:
        options.generated.scaffoldHash ?? previous?.scaffoldHash ?? "",
      authoredMaterialHash: sameInput
        ? (previous?.authoredMaterialHash ?? null)
        : null,
      assembledPackageHash: null,
      review:
        sameInput && previous?.scaffoldHash === options.generated.scaffoldHash
          ? previous?.review
          : undefined,
      records: retainedRecords,
      ...(invalidatedLanes?.length ? { invalidatedLanes } : {}),
    };
    persisted.authoring.sessionId = authoringSessionIdentity(
      persisted.authoring,
    )!.sessionId;
    persisted.currentHash = null;
    persisted.eval = undefined;
    persisted.review = undefined;
    persisted.status = "generated";
    return withAtomicSessionPersistence(
      [planFile, sessionSummaryPath(persisted), creatorStatePath(persisted)],
      async () => {
        await atomicWrite(
          planFile,
          JSON.stringify(
            mapAuthoringPlanPaths(
              options.plan,
              toStoredPaths(persisted.projectRoot),
            ),
            null,
            2,
          ) + "\n",
        );
        await writeSessionSummary(persisted);
        await writeState(persisted);
        Object.assign(state, persisted);
        return persisted;
      },
    );
  });
}

export const createAuthoringSession = initializeAuthoringSession;

export async function readAuthoringSession(
  projectRoot: string,
  name: string,
): Promise<AuthoringStateSummary> {
  const state = await readState(projectRoot, name);
  const summary = await currentAuthoringSummary(state);
  if (!summary) throw new Error(`Authoring session is missing: ${name}`);
  try {
    const plan = await readAuthoringPlan(state);
    const stored = await readStoredRecords(
      state,
      plan,
      summary.generatorContractVersion,
    );
    return reconcileRecordRevision(state, summary, stored.records);
  } catch {
    return summary;
  }
}
