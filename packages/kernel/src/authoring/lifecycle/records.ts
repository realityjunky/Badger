import { promises as fs } from "node:fs";
import path from "node:path";
import type { CreatorState } from "../../types.js";
import { atomicWrite, isWithin, sha256 } from "../../util.js";
import { readState, writeState } from "../../factory/state.js";
import {
  mapAuthoringRecordPaths,
  toStoredPaths,
} from "../../factory/project-paths.js";
import { authoringDependentLanes, authoringLaneIds } from "../protocol.js";
import { isPackageWritingOrReview, reviewTimingIssues } from "../findings.js";
import {
  localFindingHandoff,
  retainLocalFindingReport,
} from "../finding-history.js";
import type {
  AuthoringArtifactEvidence,
  AuthoringArtifactInput,
  AuthoringClaimEvidence,
  AuthoringLaneId,
  AuthoringRecord,
} from "../types.js";
import type { GeneratedPackage } from "../../factory/generate.js";
import {
  AUTHORING_GENERATOR_CONTRACT_VERSION,
  AUTHORING_OUTPUT_LIMIT_BYTES,
  AuthoringRevisionConflictError,
  GENERATOR_REGENERATION_REQUIRED,
  HASH_PATTERN,
  MAX_ARTIFACT_BYTES,
  boundedText,
  escapeRegExp,
  isAuthoringLane,
  isCompleteRecord,
  isRecord,
  readOptionalText,
  restoreOptionalText,
  safeRelativePath,
  summaryWithinBounds,
} from "./shared.js";
import {
  authoringFragmentPath,
  authoringInputHash,
  laneDefinition,
  recordFile,
  sessionRoot,
} from "./paths.js";
import {
  assertAuthoredContent,
  copiesCompleteSourceSkillBody,
  startsWithFrontmatter,
} from "./content.js";
import {
  normalizeLaneOutput,
  recordMaterialHash,
  recordSummary,
  recordsMaterialHash,
  validateAuthoringRecord,
} from "./validation.js";
import {
  creatorStatePath,
  currentAuthoringSummary,
  initializeAuthoringSession,
  readAuthoringPlan,
  readStoredRecords,
  reconcileRecordRevision,
  sessionSummaryPath,
  summaryStatus,
  withSessionLock,
  writeSessionSummary,
} from "./session.js";

function artifactInput(value: unknown): AuthoringArtifactInput | null {
  if (!isRecord(value)) return null;
  return value as unknown as AuthoringArtifactInput;
}

function claimInput(value: unknown): AuthoringClaimEvidence | null {
  if (!isRecord(value)) return null;
  return value as unknown as AuthoringClaimEvidence;
}

async function materializeArtifact(
  state: CreatorState,
  lane: AuthoringLaneId,
  input: AuthoringArtifactInput,
): Promise<{ artifact: AuthoringArtifactEvidence; content?: string }> {
  if (!safeRelativePath(input.path))
    throw new Error("Authoring artifact path is required");
  if (!boundedText(input.id))
    throw new Error(`Authoring artifact id is required: ${input.path}`);
  if (typeof input.present !== "boolean")
    throw new Error(`Authoring artifact presence is invalid: ${input.path}`);
  if (input.kind !== undefined && !boundedText(input.kind))
    throw new Error(`Authoring artifact kind is invalid: ${input.path}`);
  let contentHash = input.contentHash;
  let contentPath: string | undefined;
  let content: string | undefined;
  if (input.content !== undefined) {
    if (typeof input.content !== "string")
      throw new Error(`Authoring artifact content is invalid: ${input.path}`);
    if (input.present !== true)
      throw new Error(
        `Authoring artifact content is not present: ${input.path}`,
      );
    if (Buffer.byteLength(input.content, "utf8") > MAX_ARTIFACT_BYTES)
      throw new Error(`Authoring artifact content is too large: ${input.path}`);
    if (!input.content.trim())
      throw new Error(`Authoring artifact content is empty: ${input.path}`);
    if (input.content.includes("AUTHORING PENDING"))
      throw new Error(
        `Authoring artifact contains a pending marker: ${input.path}`,
      );
    if (startsWithFrontmatter(input.content))
      throw new Error(
        `Authoring artifact cannot replace package frontmatter: ${input.path}`,
      );
    content = input.content;
    contentHash = sha256(input.content);
    contentPath = authoringFragmentPath(state, lane, input.path, contentHash);
  } else if (input.contentPath !== undefined) {
    const suppliedPath = path.resolve(state.projectRoot, input.contentPath);
    if (!isWithin(state.projectRoot, suppliedPath))
      throw new Error(
        `Authoring artifact content path escapes the project: ${input.path}`,
      );
    const realSuppliedPath = await fs.realpath(suppliedPath);
    const realProjectRoot = await fs.realpath(state.projectRoot);
    if (!isWithin(realProjectRoot, realSuppliedPath))
      throw new Error(
        `Authoring artifact content path escapes the project: ${input.path}`,
      );
    if (isWithin(path.join(realProjectRoot, ".badger"), realSuppliedPath))
      throw new Error(
        `Authoring artifact content path is protected: ${input.path}`,
      );
    const suppliedStats = await fs.lstat(suppliedPath);
    if (!suppliedStats.isFile())
      throw new Error(
        `Authoring artifact content path is not a file: ${input.path}`,
      );
    if (suppliedStats.size > MAX_ARTIFACT_BYTES)
      throw new Error(`Authoring artifact content is too large: ${input.path}`);
    const suppliedContent = await fs.readFile(suppliedPath, "utf8");
    if (input.present !== true)
      throw new Error(
        `Authoring artifact content is not present: ${input.path}`,
      );
    if (Buffer.byteLength(suppliedContent, "utf8") > MAX_ARTIFACT_BYTES)
      throw new Error(`Authoring artifact content is too large: ${input.path}`);
    if (!suppliedContent.trim())
      throw new Error(`Authoring artifact content is empty: ${input.path}`);
    if (suppliedContent.includes("AUTHORING PENDING"))
      throw new Error(
        `Authoring artifact contains a pending marker: ${input.path}`,
      );
    if (startsWithFrontmatter(suppliedContent))
      throw new Error(
        `Authoring artifact cannot replace package frontmatter: ${input.path}`,
      );
    contentHash = sha256(suppliedContent);
    contentPath = authoringFragmentPath(state, lane, input.path, contentHash);
    content = suppliedContent;
  }
  if (content !== undefined) {
    if (await copiesCompleteSourceSkillBody(state, content)) {
      throw new Error(
        `Authoring content copies a complete source Skill body: ${input.path}`,
      );
    }
    assertAuthoredContent(
      content,
      input.path,
      state.confirmedProposal?.workflow,
    );
  }
  if (input.contentHash !== undefined && input.contentHash !== contentHash)
    throw new Error(
      `Authoring artifact hash does not match content: ${input.path}`,
    );
  if (contentHash !== undefined && !HASH_PATTERN.test(contentHash))
    throw new Error(`Authoring artifact hash is invalid: ${input.path}`);
  return {
    artifact: {
      id: input.id,
      path: input.path,
      present: input.present,
      ...(contentHash ? { contentHash } : {}),
      ...(contentPath ? { contentPath } : {}),
      ...(input.kind ? { kind: input.kind } : {}),
    },
    ...(content !== undefined ? { content } : {}),
  };
}

export async function recordAuthoring(options: {
  state: CreatorState;
  lane: AuthoringLaneId;
  record: unknown;
  expectedRevision?: number;
  confirmed?: boolean;
}): Promise<AuthoringRecord> {
  if (options.confirmed !== true) {
    throw new Error(
      "Authoring record persistence requires explicit confirmation",
    );
  }
  if (!isAuthoringLane(options.lane))
    throw new Error(`Unknown authoring lane: ${String(options.lane)}`);
  if (!options.state.generated)
    throw new Error(
      "Generate the workflow scaffold before recording authoring",
    );
  const plan = await readAuthoringPlan(options.state);
  if (!options.state.authoring) {
    await initializeAuthoringSession({
      state: options.state,
      plan,
      generated: options.state.generated as GeneratedPackage,
    });
  }
  const root = sessionRoot(options.state);
  return withSessionLock(root, async () => {
    let current: CreatorState;
    try {
      current = await readState(
        options.state.projectRoot,
        options.state.name,
        options.state.stateNamespace,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      current = options.state;
    }
    const sessionSummary = await currentAuthoringSummary(current);
    if (sessionSummary) current.authoring = sessionSummary;
    if (!current.generated || !current.authoring)
      throw new Error(
        "Generate the workflow scaffold before recording authoring",
      );
    if (
      current.authoring.generatorContractVersion !==
      AUTHORING_GENERATOR_CONTRACT_VERSION
    )
      throw new Error(GENERATOR_REGENERATION_REQUIRED);
    const currentPlan = await readAuthoringPlan(current);
    const input = normalizeLaneOutput(
      options.record,
      currentPlan,
      options.lane,
    );
    if (
      isPackageWritingOrReview(options.lane) &&
      (input.findings?.length ||
        input.review?.findings?.length ||
        input.review?.voterEvidence?.some((vote) => vote.findings.length))
    ) {
      const reports = await localFindingHandoff(current, options.lane);
      const history = reports.map((entry) => ({
        id: entry.id,
        disposition: entry.finding.disposition,
      }));
      const timing = reviewTimingIssues(input, history);
      if (timing.length) throw new Error(timing.join("\n"));
    }
    const expectedRevision = options.expectedRevision ?? input.expectedRevision;
    if (
      expectedRevision !== undefined &&
      (!Number.isInteger(expectedRevision) || expectedRevision < 0)
    )
      throw new Error("Authoring expected revision is invalid");
    const lane = laneDefinition(currentPlan, options.lane);
    const currentInputHash = authoringInputHash(currentPlan);
    if (current.authoring.authoringInputHash !== currentInputHash)
      throw new Error("Authoring session input evidence is stale");
    for (const [field, expected] of [
      ["protocolHash", currentPlan.protocolHash],
      ["authoringPlanHash", currentPlan.authoringPlanHash],
      ["workflowProtocolHash", currentPlan.workflowProtocolHash],
      ["sourceEvidenceHash", currentPlan.sourceEvidenceHash],
      ["authoringInputHash", current.authoring.authoringInputHash],
    ] as const) {
      if (input[field] !== undefined && input[field] !== expected)
        throw new Error(`Authoring record ${field} is stale`);
    }
    const stored = await readStoredRecords(current, currentPlan);
    current.authoring = reconcileRecordRevision(
      current,
      current.authoring,
      stored.records,
    );
    if (
      expectedRevision !== undefined &&
      expectedRevision !== current.authoring.revision
    ) {
      const conflict = new AuthoringRevisionConflictError(
        options.lane,
        expectedRevision,
        current.authoring.revision,
      );
      current.authoring = {
        ...current.authoring,
        statePath: sessionSummaryPath(current),
        conflict: conflict.conflict,
      };
      await writeSessionSummary(current);
      await writeState(current);
      Object.assign(options.state, current);
      throw conflict;
    }
    for (const dependency of lane.dependencies) {
      const dependencyRecord = stored.records[dependency];
      if (!dependencyRecord || !isCompleteRecord(dependencyRecord))
        throw new Error(
          `Authoring lane ${options.lane} is blocked by ${dependency}`,
        );
      if (
        dependencyRecord.authoringInputHash !==
        current.authoring.authoringInputHash
      )
        throw new Error(
          `Authoring lane ${options.lane} is blocked by stale ${dependency} evidence`,
        );
    }
    const claims = (input.claims ?? []).map(claimInput);
    if (claims.some((claim) => claim === null))
      throw new Error("Authoring claims must be objects");
    const artifacts = (input.artifacts ?? []).map(artifactInput);
    if (artifacts.some((artifact) => artifact === null))
      throw new Error("Authoring artifacts must be objects");
    const allowedLeaves = new Set(lane.contentLeaves);
    const artifactPaths = new Set<string>();
    for (const artifact of artifacts) {
      if (!artifact) continue;
      if (!allowedLeaves.has(artifact.path))
        throw new Error(`Unknown authoring artifact path: ${artifact.path}`);
      if (artifactPaths.has(artifact.path))
        throw new Error(`Duplicate authoring artifact path: ${artifact.path}`);
      artifactPaths.add(artifact.path);
    }
    const normalizedArtifacts: AuthoringArtifactEvidence[] = [];
    const pendingArtifacts: Array<{ path: string; content: string }> = [];
    for (const artifact of artifacts) {
      if (!artifact) continue;
      const materialized = await materializeArtifact(
        current,
        options.lane,
        artifact,
      );
      normalizedArtifacts.push(materialized.artifact);
      if (
        materialized.content !== undefined &&
        materialized.artifact.contentPath
      )
        pendingArtifacts.push({
          path: materialized.artifact.contentPath,
          content: materialized.content,
        });
    }
    const summary = input.summary;
    if (
      summary !== undefined &&
      (typeof summary !== "string" || !summaryWithinBounds(summary))
    )
      throw new Error("Authoring record summary is missing or too large");
    const prior = current.authoring;
    const record: AuthoringRecord = {
      schemaVersion: input.schemaVersion ?? 1,
      kind: "authoring-record",
      revision: prior.revision + 1,
      workflow: currentPlan.name,
      lane: options.lane,
      status: input.status,
      protocolHash: currentPlan.protocolHash,
      authoringPlanHash: currentPlan.authoringPlanHash,
      workflowProtocolHash: currentPlan.workflowProtocolHash,
      sourceEvidenceHash: currentPlan.sourceEvidenceHash,
      authoringInputHash: currentInputHash,
      ...(input.semanticDossierHash
        ? { semanticDossierHash: input.semanticDossierHash }
        : {}),
      authoredMaterialHash: "0".repeat(64),
      claims: claims as AuthoringClaimEvidence[],
      artifacts: normalizedArtifacts,
      ...(input.findings?.length ? { findings: input.findings } : {}),
      ...(input.dispatchMode ? { dispatchMode: input.dispatchMode } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.review ? { review: input.review } : {}),
      ...(input.action ? { action: input.action } : {}),
      ...(summary !== undefined ? { summary } : {}),
      at: new Date().toISOString(),
    };
    record.authoredMaterialHash = recordMaterialHash(record);
    const findings = validateAuthoringRecord(record, currentPlan, options.lane);
    if (findings.length)
      throw new Error(`Invalid authoring record:\n${findings.join("\n")}`);
    const transactionPaths = [
      ...pendingArtifacts.map((artifact) => artifact.path),
      recordFile(current, options.lane),
      sessionSummaryPath(current),
      creatorStatePath(current),
    ];
    const previousFiles = new Map<string, string | undefined>();
    for (const file of transactionPaths) {
      previousFiles.set(file, await readOptionalText(file));
    }
    try {
      for (const artifact of pendingArtifacts)
        await atomicWrite(artifact.path, artifact.content);
      await atomicWrite(
        recordFile(current, options.lane),
        JSON.stringify(
          mapAuthoringRecordPaths(record, toStoredPaths(current.projectRoot)),
          null,
          2,
        ) + "\n",
      );
      stored.records[options.lane] = record;
      const remainingInvalidated = prior.invalidatedLanes?.filter(
        (laneId) => laneId !== options.lane,
      );
      const invalidatedLanes = new Set(remainingInvalidated ?? []);
      for (const dependent of authoringDependentLanes(options.lane)) {
        if (stored.records[dependent] || prior.records[dependent])
          invalidatedLanes.add(dependent);
      }
      const orderedInvalidated = authoringLaneIds().filter((laneId) =>
        invalidatedLanes.has(laneId),
      );
      current.authoring = {
        ...prior,
        statePath: sessionSummaryPath(current),
        conflict: undefined,
        review: undefined,
        status: orderedInvalidated.length
          ? "stale"
          : summaryStatus(stored.records),
        revision: prior.revision + 1,
        authoredMaterialHash: recordsMaterialHash(stored.records),
        assembledPackageHash: null,
        records: {
          ...prior.records,
          [options.lane]: recordSummary(
            record,
            recordFile(current, options.lane),
          ),
        },
        ...(orderedInvalidated.length
          ? {
              invalidatedLanes: orderedInvalidated,
            }
          : { invalidatedLanes: undefined }),
      };
      current.generated = {
        ...current.generated,
        assembledPackageHash: undefined,
      };
      current.currentHash = null;
      current.eval = undefined;
      current.review = undefined;
      current.status = "generated";
      await writeSessionSummary(current);
      await writeState(current);
      await retainLocalFindingReport(current, record);
    } catch (error) {
      let rollbackError: unknown;
      for (const [file, content] of previousFiles) {
        try {
          await restoreOptionalText(file, content);
        } catch (restoreError) {
          rollbackError ??= restoreError;
        }
      }
      if (rollbackError) {
        throw new Error(
          `Authoring record rollback failed after persistence error: ${String(rollbackError)}; original error: ${String(error)}`,
        );
      }
      throw error;
    }
    Object.assign(options.state, current);
    return record;
  });
}

export async function recordAuthoringFile(options: {
  state: CreatorState;
  lane: AuthoringLaneId;
  file: string;
  expectedRevision?: number;
  confirmed?: boolean;
}): Promise<AuthoringRecord> {
  if (options.confirmed !== true) {
    throw new Error(
      "Authoring record persistence requires explicit confirmation",
    );
  }
  const file = path.resolve(options.file);
  if (isWithin(path.join(options.state.projectRoot, ".badger"), file))
    throw new Error("Authoring lane output cannot be read from .badger state");
  const stats = await fs.lstat(file);
  if (!stats.isFile()) throw new Error("Authoring lane output is not a file");
  if (stats.size > AUTHORING_OUTPUT_LIMIT_BYTES)
    throw new Error("Authoring lane output exceeds its size limit");
  let value: unknown;
  try {
    value = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    throw new Error(
      `Authoring lane output is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  return recordAuthoring({
    state: options.state,
    lane: options.lane,
    record: value,
    expectedRevision: options.expectedRevision,
    confirmed: options.confirmed,
  });
}

export function sectionBody(content: string, heading: string): string {
  const headingPattern = new RegExp(
    `^## ${escapeRegExp(heading)}[ \\t]*$`,
    "mu",
  );
  const match = headingPattern.exec(content);
  if (!match) return content.trim();
  const bodyStart = match.index + match[0].length;
  const nextHeading = /^##\s+/mu.exec(content.slice(bodyStart));
  const bodyEnd = nextHeading ? bodyStart + nextHeading.index : content.length;
  return content.slice(bodyStart, bodyEnd).trim();
}

export async function readArtifactContent(
  state: CreatorState,
  artifact: AuthoringArtifactEvidence,
): Promise<string> {
  if (!artifact.contentPath)
    throw new Error(`Authoring artifact content is missing: ${artifact.path}`);
  const target = path.resolve(state.projectRoot, artifact.contentPath);
  if (!isWithin(sessionRoot(state), target))
    throw new Error(
      `Authoring artifact content path escapes the session: ${artifact.path}`,
    );
  const realTarget = await fs.realpath(target);
  if (!isWithin(await fs.realpath(sessionRoot(state)), realTarget))
    throw new Error(
      `Authoring artifact content path escapes the session: ${artifact.path}`,
    );
  const stats = await fs.lstat(target);
  if (!stats.isFile())
    throw new Error(
      `Authoring artifact content is not a file: ${artifact.path}`,
    );
  if (stats.size > MAX_ARTIFACT_BYTES)
    throw new Error(
      `Authoring artifact content is too large: ${artifact.path}`,
    );
  const content = await fs.readFile(target, "utf8");
  if (sha256(content) !== artifact.contentHash)
    throw new Error(`Authoring artifact content is stale: ${artifact.path}`);
  if (Buffer.byteLength(content, "utf8") > MAX_ARTIFACT_BYTES)
    throw new Error(
      `Authoring artifact content is too large: ${artifact.path}`,
    );
  if (content.includes("AUTHORING PENDING"))
    throw new Error(
      `Authoring artifact contains a pending marker: ${artifact.path}`,
    );
  if (startsWithFrontmatter(content))
    throw new Error(
      `Authoring artifact cannot replace package frontmatter: ${artifact.path}`,
    );
  if (await copiesCompleteSourceSkillBody(state, content)) {
    throw new Error(
      `Authoring content copies a complete source Skill body: ${artifact.path}`,
    );
  }
  assertAuthoredContent(
    content,
    artifact.path,
    state.confirmedProposal?.workflow,
  );
  return content;
}

export function replaceSection(
  original: string,
  heading: string,
  authoredContent: string,
): string {
  const headingPattern = new RegExp(
    `^## ${escapeRegExp(heading)}[ \\t]*$`,
    "mu",
  );
  const match = headingPattern.exec(original);
  if (!match) throw new Error(`Generated package is missing ## ${heading}`);
  const bodyStart = match.index + match[0].length;
  const nextHeading = /^##\s+/mu.exec(original.slice(bodyStart));
  const bodyEnd = nextHeading ? bodyStart + nextHeading.index : original.length;
  const body = sectionBody(authoredContent, heading);
  if (!body) throw new Error(`Authored ${heading} content is empty`);
  return `${original.slice(0, bodyStart)}\n\n${body}\n\n${original.slice(bodyEnd).replace(/^\n+/u, "")}`;
}
