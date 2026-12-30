import { promises as fs } from "node:fs";
import path from "node:path";
import type { CreatorState } from "../../types.js";
import {
  atomicWrite,
  hashDirectory,
  isWithin,
  listFiles,
  packageRelativePath,
  sha256,
  stableValue,
} from "../../util.js";
import { readState, writeState } from "../../factory/state.js";
import {
  mapUpgradeManifestPaths,
  toStoredPaths,
} from "../../factory/project-paths.js";
import { planHashMatches, readPlan } from "../../factory/proposal.js";
import {
  generatePackage,
  inventoryPackage,
  writePackageInventory,
} from "../../factory/generate.js";
import { authoringLaneIds, authoringProtocolProjection } from "../protocol.js";
import { deriveAuthoringPlan } from "../plan.js";
import { buildAuthoringReview } from "../review.js";
import type {
  AuthoringLaneId,
  AuthoringPlan,
  AuthoringRecord,
  AuthoringInvalidation,
  AuthoringInvalidationOptions,
  AuthoringSessionDecision,
  AuthoringSessionDecisionOptions,
  AuthoringSessionLock,
  AuthoringSessionRecordOptions,
  AuthoringStateSummary,
  AuthoringWriteGate,
  AuthoringWriteGateOptions,
} from "../types.js";
import {
  AuthoringAssemblyReviewError,
  readOptionalText,
  restoreOptionalText,
} from "./shared.js";
import { packageLeafPath, packageRoot, sessionRoot } from "./paths.js";
import {
  assertAuthoredContent,
  authoredHeading,
  authoredLeafPaths,
} from "./content.js";
import { recordsMaterialHash } from "./validation.js";
import {
  currentAuthoringSummary,
  initializeAuthoringSession,
  inspectAuthoringSessionLock,
  readAuthoringPlan,
  readAuthoringSession,
  readStoredRecords,
  reconcileRecordRevision,
  sessionSummaryPath,
  withSessionLock,
  writeSessionSummary,
} from "./session.js";
import {
  readArtifactContent,
  recordAuthoring,
  replaceSection,
  sectionBody,
} from "./records.js";
import {
  authoringLanesDocument,
  authoringReadiness,
  authoringSessionDecision,
  authoringWriteGate,
  compositionReport,
  invalidateAuthoringSession,
  sourceEvidenceDrift,
} from "./readiness.js";

async function assertAuthoringPlanCurrent(
  state: CreatorState,
  plan: AuthoringPlan,
): Promise<void> {
  const proposal = state.confirmedProposal;
  if (!proposal)
    throw new Error("Confirmed workflow proposal is missing for assembly");
  if (proposal.name !== plan.name)
    throw new Error(
      "Authoring plan workflow does not match the confirmed proposal",
    );
  if (proposal.planHash !== plan.planHash)
    throw new Error("Authoring plan is stale for the confirmed Factory plan");
  if (sha256(JSON.stringify(proposal.workflow)) !== plan.workflowProtocolHash)
    throw new Error(
      "Authoring plan is stale for the confirmed WorkflowProtocol",
    );
  const canonicalPlan = deriveAuthoringPlan({
    proposal,
    depth: plan.depth,
  });
  if (
    JSON.stringify(stableValue(canonicalPlan)) !==
    JSON.stringify(stableValue(plan))
  )
    throw new Error(
      "Authoring plan is not the canonical plan for this proposal",
    );
  const factoryPlan = await readPlan(state.planPath);
  if (!planHashMatches(factoryPlan, proposal.planHash))
    throw new Error("Factory plan input is stale for the confirmed proposal");
}

async function assertSourceEvidenceCurrent(
  state: CreatorState,
  plan: AuthoringPlan,
): Promise<void> {
  const findings = await sourceEvidenceDrift(state, plan);
  if (findings.length) throw new Error(findings.join("\n"));
}

async function readPackageInventoryProjection(
  root: string,
  authoredPaths: readonly string[],
  status: "scaffold" | "assembled",
): Promise<string> {
  const inventoryPath = path.join(root, "reference", "package-inventory.json");
  const value = JSON.parse(await fs.readFile(inventoryPath, "utf8")) as {
    schemaVersion: number;
    kind: string;
    status: string;
    files: Array<{ path: string; owner: string }>;
  };
  const authored = new Set(authoredPaths);
  return (
    JSON.stringify(
      {
        ...value,
        status,
        files: value.files.map((file) => ({
          ...file,
          owner:
            file.path.startsWith("source/") || file.path.startsWith("sources/")
              ? "source"
              : authored.has(file.path)
                ? "authored"
                : "auto",
        })),
      },
      null,
      2,
    ) + "\n"
  );
}

async function assertCurrentPackageMatchesScaffold(options: {
  currentRoot: string;
  scaffoldRoot: string;
  state: CreatorState;
  plan: AuthoringPlan;
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>;
}): Promise<void> {
  const currentStats = await fs.lstat(options.currentRoot);
  if (!currentStats.isDirectory() || currentStats.isSymbolicLink())
    throw new Error("Generated package root is not a regular directory");
  const projectRoot = await fs.realpath(options.state.projectRoot);
  const currentRoot = await fs.realpath(options.currentRoot);
  if (!isWithin(projectRoot, currentRoot))
    throw new Error("Generated package resolves outside the project root");
  const actualPaths = await listFiles(options.currentRoot);
  const expectedPaths = await listFiles(options.scaffoldRoot);
  const actualSet = new Set(
    actualPaths.map((value) => value.replaceAll("\\", "/")),
  );
  const expectedSet = new Set(
    expectedPaths.map((value) => value.replaceAll("\\", "/")),
  );
  const extra = [...actualSet].filter((value) => !expectedSet.has(value));
  const missing = [...expectedSet].filter((value) => !actualSet.has(value));
  if (extra.length)
    throw new Error(
      `Generated package contains unauthorized files: ${extra.sort().join(", ")}`,
    );
  if (missing.length)
    throw new Error(
      `Generated package is missing deterministic files: ${missing.sort().join(", ")}`,
    );

  const authored = new Set(authoredLeafPaths(options.plan));
  const assembled = options.state.authoring?.status === "assembled";
  for (const relativePath of [...expectedSet].sort()) {
    const heading = authored.has(relativePath)
      ? authoredHeading(relativePath)
      : undefined;
    if (authored.has(relativePath) && !heading) continue;
    const currentPath = path.join(options.currentRoot, relativePath);
    const scaffoldPath = path.join(options.scaffoldRoot, relativePath);
    let expected = await fs.readFile(scaffoldPath);
    if (assembled && relativePath === "reference/authoring-lanes.json")
      expected = Buffer.from(
        authoringLanesDocument(options.plan, options.state, options.records),
      );
    if (assembled && relativePath === "reference/composition-report.md")
      expected = Buffer.from(
        compositionReport(options.plan, options.state, options.records),
      );
    if (assembled && relativePath === "reference/package-inventory.json")
      expected = Buffer.from(
        await readPackageInventoryProjection(
          options.scaffoldRoot,
          [...authored],
          "assembled",
        ),
      );
    let current = await fs.readFile(currentPath);
    if (relativePath === "reference/source-evidence.json") {
      const normalizeSourceEvidence = (content: string): string => {
        const value = JSON.parse(content) as Record<string, unknown>;
        return (
          JSON.stringify({ ...value, preservedAt: "scaffold" }, null, 2) + "\n"
        );
      };
      current = Buffer.from(normalizeSourceEvidence(current.toString("utf8")));
      expected = Buffer.from(
        normalizeSourceEvidence(expected.toString("utf8")),
      );
    }
    const comparable = heading
      ? Buffer.from(
          replaceSection(
            current.toString("utf8"),
            heading,
            "__AUTHORED_SECTION_IGNORED__",
          ),
        )
      : current;
    const expectedComparable = heading
      ? Buffer.from(
          replaceSection(
            expected.toString("utf8"),
            heading,
            "__AUTHORED_SECTION_IGNORED__",
          ),
        )
      : expected;
    if (!comparable.equals(expectedComparable))
      throw new Error(`Generated Auto-zone file changed: ${relativePath}`);
  }
}

async function assertAssembledPackage(
  root: string,
  authoredPaths: readonly string[],
): Promise<void> {
  const paths = await listFiles(root);
  const pathSet = new Set(paths.map((value) => value.replaceAll("\\", "/")));
  for (const relativePath of authoringProtocolProjection()
    .deterministicBackbone) {
    if (!pathSet.has(relativePath))
      throw new Error(
        `Assembled package is missing deterministic file: ${relativePath}`,
      );
  }
  const lanesPath = path.join(root, "reference", "authoring-lanes.json");
  const lanes = JSON.parse(await fs.readFile(lanesPath, "utf8")) as {
    status?: unknown;
    deterministicBackbone?: unknown;
    controlPlane?: { scripts?: unknown };
  };
  if (lanes.status !== "assembled")
    throw new Error(
      "Assembled authoring-lanes metadata is not marked assembled",
    );
  if (
    JSON.stringify(lanes.deterministicBackbone) !==
    JSON.stringify(authoringProtocolProjection().deterministicBackbone)
  )
    throw new Error("Assembled deterministic backbone metadata is invalid");
  if (
    JSON.stringify(lanes.controlPlane?.scripts ?? []) !==
    JSON.stringify(authoringProtocolProjection().controlPlaneScripts)
  )
    throw new Error("Assembled Badger control-plane mapping is invalid");
  const inventory = JSON.parse(
    await fs.readFile(
      path.join(root, "reference", "package-inventory.json"),
      "utf8",
    ),
  ) as { status?: unknown; files?: Array<{ path?: unknown }> };
  if (inventory.status !== "assembled")
    throw new Error("Assembled package inventory is not marked assembled");
  const inventoryPaths = new Set(
    (inventory.files ?? [])
      .filter((file): file is { path: string } => typeof file.path === "string")
      .map((file) => file.path),
  );
  if (
    paths.some(
      (relativePath) => !inventoryPaths.has(relativePath.replaceAll("\\", "/")),
    ) ||
    [...inventoryPaths].some((relativePath) => !pathSet.has(relativePath))
  )
    throw new Error(
      "Assembled package inventory does not match the package tree",
    );
  for (const relativePath of authoredPaths) {
    const content = await fs.readFile(path.join(root, relativePath), "utf8");
    if (content.includes("AUTHORING PENDING"))
      throw new Error(
        `Assembled package contains a pending marker: ${relativePath}`,
      );
    const heading = authoredHeading(relativePath);
    assertAuthoredContent(
      heading ? sectionBody(content, heading) : content,
      relativePath,
    );
  }
}

interface AssemblyDirectorySwap {
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

async function swapAssemblyDirectory(
  source: string,
  destination: string,
): Promise<AssemblyDirectorySwap> {
  const sourceStats = await fs.lstat(source);
  if (!sourceStats.isDirectory() || sourceStats.isSymbolicLink())
    throw new Error("Assembly staging root is not a regular directory");
  const parent = path.dirname(destination);
  const backup = path.join(
    parent,
    `.${path.basename(destination)}.${path.basename(source)}.backup`,
  );
  let hasBackup = false;
  try {
    const destinationStats = await fs.lstat(destination);
    if (destinationStats.isSymbolicLink() || !destinationStats.isDirectory())
      throw new Error("Generated package root is not a regular directory");
    await fs.rm(backup, { recursive: true, force: true });
    await fs.rename(destination, backup);
    hasBackup = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  try {
    await fs.rename(source, destination);
  } catch (error) {
    if (hasBackup) await fs.rename(backup, destination).catch(() => undefined);
    throw error;
  }
  return {
    async commit() {
      if (hasBackup)
        await fs
          .rm(backup, { recursive: true, force: true })
          .catch(() => undefined);
    },
    async rollback() {
      await fs.rm(destination, { recursive: true, force: true });
      if (hasBackup) await fs.rename(backup, destination);
    },
  };
}

export async function assemblePackage(
  state: CreatorState,
  confirmed = false,
  options: { sourceRoots?: readonly string[] } = {},
): Promise<CreatorState> {
  if (!confirmed) {
    throw new Error("Authoring assembly requires explicit confirmation");
  }
  if (!state.generated)
    throw new Error("Generate the workflow scaffold before assembly");
  state.authoring ??= await currentAuthoringSummary(state);
  if (!state.authoring)
    throw new Error("Generate the workflow scaffold before assembly");
  const root = sessionRoot(state);
  return withSessionLock(root, async () => {
    let current: CreatorState;
    try {
      current = await readState(
        state.projectRoot,
        state.name,
        state.stateNamespace,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      current = state;
    }
    const sessionSummary = await currentAuthoringSummary(current);
    if (sessionSummary) current.authoring = sessionSummary;
    if (!current.generated || !current.authoring)
      throw new Error("Generate the workflow scaffold before assembly");
    const readinessDecision = await authoringSessionDecision({
      state: current,
      operation: "assemble",
    });
    const readiness = readinessDecision.readiness;
    if (!readinessDecision.allowed)
      throw new Error(
        `Cannot assemble blocked authoring session:\n${readinessDecision.blockers.join("\n")}`,
      );
    const plan = await readAuthoringPlan(current);
    const stored = await readStoredRecords(current, plan);
    if (stored.errors.length)
      throw new Error(
        `Cannot assemble invalid authoring records:\n${stored.errors.join("\n")}`,
      );
    current.authoring = reconcileRecordRevision(
      current,
      current.authoring,
      stored.records,
    );
    const packageDirectory = packageRoot(current);
    await assertAuthoringPlanCurrent(current, plan);
    await assertSourceEvidenceCurrent(current, plan);
    const factoryPlan = await readPlan(current.planPath);
    if (factoryPlan.sourceRoot)
      factoryPlan.sourceRoot = path.resolve(
        current.projectRoot,
        factoryPlan.sourceRoot,
      );
    const stagingRoot = await fs.mkdtemp(
      path.join(
        path.dirname(packageDirectory),
        `.${path.basename(packageDirectory)}.assembly-`,
      ),
    );
    let moved = false;
    try {
      const scaffold = await generatePackage({
        proposal: current.confirmedProposal!,
        implementationFiles: current.generated?.implementationFiles,
        plan: factoryPlan,
        destination: stagingRoot,
        projectRoot: current.projectRoot,
        sourceRoots: options.sourceRoots,
      });
      if (current.authoring.scaffoldHash !== scaffold.scaffoldHash)
        throw new Error(
          "Generated scaffold is stale for the authoring session",
        );
      await assertCurrentPackageMatchesScaffold({
        currentRoot: packageDirectory,
        scaffoldRoot: scaffold.packageRoot,
        state: current,
        plan,
        records: stored.records,
      });
      const assembledSourceEvidence = scaffold.sourceEvidence
        ? { ...scaffold.sourceEvidence, preservedAt: "assembled" as const }
        : undefined;
      if (assembledSourceEvidence) {
        await atomicWrite(
          path.join(scaffold.packageRoot, "reference", "source-evidence.json"),
          JSON.stringify(
            mapUpgradeManifestPaths(
              assembledSourceEvidence,
              toStoredPaths(current.projectRoot),
            ),
            null,
            2,
          ) + "\n",
        );
      }
      const authoredPaths = authoredLeafPaths(plan);
      const artifactTargets = new Set<string>();
      for (const laneId of authoringLaneIds()) {
        const record = stored.records[laneId]!;
        for (const artifact of record.artifacts) {
          const content = await readArtifactContent(current, artifact);
          const relativePath = packageRelativePath(artifact.path);
          if (artifactTargets.has(relativePath))
            throw new Error(
              `Duplicate authored package target: ${artifact.path}`,
            );
          artifactTargets.add(relativePath);
          const target = packageLeafPath(scaffold.packageRoot, artifact.path);
          const targetStats = await fs.lstat(target);
          if (!targetStats.isFile() || targetStats.isSymbolicLink())
            throw new Error(
              `Authored package target is not a regular file: ${artifact.path}`,
            );
          const heading = authoredHeading(artifact.path);
          await atomicWrite(
            target,
            heading
              ? replaceSection(
                  await fs.readFile(target, "utf8"),
                  heading,
                  content,
                )
              : content.endsWith("\n")
                ? content
                : `${content}\n`,
          );
        }
      }
      for (const authoredPath of authoredPaths)
        if (!artifactTargets.has(authoredPath))
          throw new Error(`Missing authored package target: ${authoredPath}`);
      await atomicWrite(
        path.join(scaffold.packageRoot, "reference", "authoring-lanes.json"),
        authoringLanesDocument(plan, current, stored.records),
      );
      await atomicWrite(
        path.join(scaffold.packageRoot, "reference", "composition-report.md"),
        compositionReport(plan, current, stored.records),
      );
      await writePackageInventory(
        scaffold.packageRoot,
        "assembled",
        authoredPaths,
      );
      await assertAssembledPackage(scaffold.packageRoot, authoredPaths);
      const assembledPackageHash = await hashDirectory(scaffold.packageRoot);
      const inventory = await inventoryPackage(
        scaffold.packageRoot,
        authoredPaths,
      );
      const authoredMaterialHash = recordsMaterialHash(stored.records);
      const authoringReview = await buildAuthoringReview({
        plan,
        records: stored.records,
        packageRoot: scaffold.packageRoot,
        packageHash: assembledPackageHash,
        authoringInputHash: current.authoring.authoringInputHash,
        authoredMaterialHash,
        assembled: true,
      });
      if (!authoringReview.passed) {
        throw new AuthoringAssemblyReviewError(authoringReview);
      }
      const authoring = current.authoring;
      const generated = current.generated;
      if (!authoring || !generated)
        throw new Error("Authoring session disappeared during assembly");
      const stateFile = path.join(
        current.projectRoot,
        current.stateNamespace ?? ".badger",
        "states",
        `${current.name}.json`,
      );
      const previousSession = await readOptionalText(
        sessionSummaryPath(current),
      );
      const previousState = await readOptionalText(stateFile);
      const nextAuthoring: AuthoringStateSummary = {
        ...authoring,
        statePath: sessionSummaryPath(current),
        conflict: undefined,
        status: "assembled",
        revision: authoring.revision + 1,
        authoredMaterialHash,
        assembledPackageHash,
        review: authoringReview,
        invalidatedLanes: undefined,
      };
      const nextGenerated = {
        ...generated,
        packageRoot: packageDirectory,
        protocolPath: path.join(
          packageDirectory,
          "reference",
          "workflow-protocol.json",
        ),
        evalPath: path.join(packageDirectory, "badger", "eval.yaml"),
        authoringPlanPath: path.join(
          packageDirectory,
          "reference",
          "authoring-plan.json",
        ),
        inventory,
        assembledPackageHash,
        ...(assembledSourceEvidence
          ? { sourceEvidence: assembledSourceEvidence }
          : {}),
      };
      const swap = await swapAssemblyDirectory(
        scaffold.packageRoot,
        packageDirectory,
      );
      try {
        current.authoring = nextAuthoring;
        current.generated = nextGenerated;
        current.currentHash = null;
        current.eval = undefined;
        current.review = undefined;
        current.status = "generated";
        await writeSessionSummary(current);
        await writeState(current);
        await swap.commit();
        moved = true;
        Object.assign(state, current);
        return current;
      } catch (error) {
        let rollbackError: unknown;
        try {
          await restoreOptionalText(stateFile, previousState);
        } catch (restoreError) {
          rollbackError = restoreError;
        }
        try {
          await restoreOptionalText(
            sessionSummaryPath(current),
            previousSession,
          );
        } catch (restoreError) {
          rollbackError ??= restoreError;
        }
        try {
          await swap.rollback();
        } catch (restoreError) {
          rollbackError ??= restoreError;
        }
        if (rollbackError)
          throw new Error(
            `Assembly rollback failed after persistence error: ${String(rollbackError)}; original error: ${String(error)}`,
          );
        throw error;
      }
    } finally {
      if (!moved) await fs.rm(stagingRoot, { recursive: true, force: true });
    }
  });
}

export interface AuthoringSessionGateway {
  initialize(
    options: Parameters<typeof initializeAuthoringSession>[0],
  ): ReturnType<typeof initializeAuthoringSession>;
  read(
    projectRoot: string,
    name: string,
  ): ReturnType<typeof readAuthoringSession>;
  readiness(state: CreatorState): ReturnType<typeof authoringReadiness>;
  decide(
    options: AuthoringSessionDecisionOptions,
  ): Promise<AuthoringSessionDecision>;
  decision(
    options: AuthoringSessionDecisionOptions,
  ): Promise<AuthoringSessionDecision>;
  writeGate(options: AuthoringWriteGateOptions): Promise<AuthoringWriteGate>;
  lock(state: CreatorState): Promise<AuthoringSessionLock>;
  invalidate(
    options: AuthoringInvalidationOptions,
  ): Promise<AuthoringInvalidation>;
  record(options: AuthoringSessionRecordOptions): Promise<AuthoringRecord>;
  assemble(
    state: CreatorState,
    confirmed?: boolean,
    options?: { sourceRoots?: readonly string[] },
  ): ReturnType<typeof assemblePackage>;
}

export function authoringSessionGateway(): AuthoringSessionGateway {
  return {
    initialize: initializeAuthoringSession,
    read: readAuthoringSession,
    readiness: authoringReadiness,
    decide: authoringSessionDecision,
    decision: authoringSessionDecision,
    writeGate: authoringWriteGate,
    lock: inspectAuthoringSessionLock,
    invalidate: invalidateAuthoringSession,
    record: async (options) => {
      const gate = await authoringWriteGate({
        state: options.state,
        operation: "record",
        lane: options.lane,
        expectedRevision: options.expectedRevision,
        confirmed: options.confirmed,
      });
      if (!gate.allowed) {
        throw new Error(
          `Cannot record authoring session:\n${gate.blockers.join("\n")}`,
        );
      }
      return recordAuthoring({
        state: options.state,
        lane: options.lane,
        record: options.record,
        expectedRevision: options.expectedRevision ?? gate.revision,
        confirmed: true,
      });
    },
    assemble: async (state, confirmed = false, options = {}) => {
      const gate = await authoringWriteGate({
        state,
        operation: "assemble",
        confirmed,
      });
      if (!gate.allowed) {
        throw new Error(
          `Cannot assemble authoring session:\n${gate.blockers.join("\n")}`,
        );
      }
      return assemblePackage(state, true, options);
    },
  };
}
