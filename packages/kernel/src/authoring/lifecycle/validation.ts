import type { WorkflowProtocol } from "../../types.js";
import { sha256, stableValue } from "../../util.js";
import { authoringLaneClaimIds, authoringLaneIds } from "../protocol.js";
import {
  AUTHORING_REVIEW_LENSES,
  validateAuthoringReviewInput,
} from "../review.js";
import {
  blocksPackageReview,
  isPackageWritingOrReview,
  parseFindingDisposition,
  reviewTimingIssues,
  type PriorFindingDisposition,
} from "../findings.js";
import { AUTHORING_EVALUATION_CHECKS } from "../types.js";
import type {
  AuthoringArtifactInput,
  AuthoringClaimEvidence,
  AuthoringLaneAction,
  AuthoringLaneFinding,
  AuthoringLaneOutputStatus,
  AuthoringLane,
  AuthoringLaneId,
  AuthoringPlan,
  AuthoringRepairTarget,
  AuthoringRecord,
  AuthoringRecordInput,
  AuthoringRecordSummary,
  AuthoringReviewFinding,
  AuthoringReviewOutput,
  AuthoringReviewVoterEvidence,
  AuthoringStateSummary,
  AuthoringStatus,
} from "../types.js";
import {
  EVIDENCE_SOURCES,
  FINDING_SEVERITIES,
  HASH_PATTERN,
  LANE_OUTPUT_STATUSES,
  MAX_ARRAY_LENGTH,
  MAX_ARTIFACT_BYTES,
  MAX_PATH_BYTES,
  boundedText,
  isAuthoringLane,
  isCompleteRecord,
  isRecord,
  safeRelativePath,
  summaryWithinBounds,
} from "./shared.js";
import { authoringInputHash, expectedClaims, laneDefinition } from "./paths.js";
import { authoredContentFindings, startsWithFrontmatter } from "./content.js";

function canonicalRecord(record: AuthoringRecord): unknown {
  return {
    ...(record.schemaVersion === 2 && { schemaVersion: 2 }),
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    workflow: record.workflow,
    lane: record.lane,
    status: record.status,
    protocolHash: record.protocolHash,
    authoringPlanHash: record.authoringPlanHash,
    workflowProtocolHash: record.workflowProtocolHash,
    sourceEvidenceHash: record.sourceEvidenceHash,
    authoringInputHash: record.authoringInputHash,
    ...(record.semanticDossierHash
      ? { semanticDossierHash: record.semanticDossierHash }
      : {}),
    ...(record.action ? { action: record.action } : {}),
    claims: [...record.claims]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((claim) => ({
        id: claim.id,
        status: claim.status,
        evidence: [...claim.evidence],
        ...(claim.kind ? { kind: claim.kind } : {}),
        ...(claim.paths ? { paths: [...claim.paths] } : {}),
        ...(claim.summary ? { summary: claim.summary } : {}),
      })),
    artifacts: [...record.artifacts]
      .sort((left, right) => left.path.localeCompare(right.path))
      .map((artifact) => ({
        id: artifact.id,
        path: artifact.path,
        present: artifact.present,
        contentHash: artifact.contentHash ?? null,
        ...(artifact.kind ? { kind: artifact.kind } : {}),
      })),
    ...(record.findings
      ? {
          findings: record.findings.map((finding) => ({
            severity: finding.severity,
            ...(finding.disposition
              ? { disposition: finding.disposition }
              : {}),
            ...(finding.path ? { path: finding.path } : {}),
            ...(finding.claim ? { claim: finding.claim } : {}),
            problem: finding.problem,
            ...(finding.impact ? { impact: finding.impact } : {}),
            ...(finding.fix ? { fix: finding.fix } : {}),
            ...(finding.owner ? { owner: finding.owner } : {}),
            ...(finding.evidence ? { evidence: [...finding.evidence] } : {}),
            ...(finding.evaluationCheck
              ? { evaluationCheck: finding.evaluationCheck }
              : {}),
          })),
        }
      : {}),
    ...(record.dispatchMode ? { dispatchMode: record.dispatchMode } : {}),
    ...(record.model ? { model: record.model } : {}),
    review: record.review
      ? {
          decision: record.review.decision,
          reviewer: record.review.reviewer,
          summary: record.review.summary,
          blockingFindings: [...record.review.blockingFindings],
          warnings: [...record.review.warnings],
          ...(record.review.passed !== undefined
            ? { passed: record.review.passed }
            : {}),
          ...(record.review.evidenceSource
            ? { evidenceSource: record.review.evidenceSource }
            : {}),
          ...(record.review.voters !== undefined
            ? { voters: record.review.voters }
            : {}),
          ...(record.review.lenses
            ? { lenses: [...record.review.lenses] }
            : {}),
          ...(record.review.rounds !== undefined
            ? { rounds: record.review.rounds }
            : {}),
          ...(record.review.dryRounds !== undefined
            ? { dryRounds: record.review.dryRounds }
            : {}),
          ...(record.review.findings
            ? { findings: [...record.review.findings] }
            : {}),
          ...(record.review.reviewedAt
            ? { reviewedAt: record.review.reviewedAt }
            : {}),
          ...(record.review.mode ? { mode: record.review.mode } : {}),
          ...(record.review.inputHash
            ? { inputHash: record.review.inputHash }
            : {}),
          ...(record.review.voterEvidence
            ? { voterEvidence: [...record.review.voterEvidence] }
            : {}),
          contractFit: record.review.contractFit ?? null,
          usability: record.review.usability ?? null,
        }
      : null,
    summary: record.summary ?? null,
  };
}

export function recordMaterialHash(record: AuthoringRecord): string {
  return sha256(JSON.stringify(stableValue(canonicalRecord(record))));
}

export function recordsMaterialHash(
  records: Partial<Record<AuthoringLaneId, AuthoringRecord>>,
): string {
  return sha256(
    JSON.stringify(
      stableValue(
        authoringLaneIds().map((lane) => {
          const record = records[lane];
          return record ? canonicalRecord(record) : { lane, missing: true };
        }),
      ),
    ),
  );
}

export function recordSummary(
  record: AuthoringRecord,
  file: string,
): AuthoringRecordSummary {
  return {
    path: file,
    ...(record.revision !== undefined ? { revision: record.revision } : {}),
    status: record.status,
    authoringInputHash: record.authoringInputHash,
    authoredMaterialHash: record.authoredMaterialHash,
    claims: record.claims.map((claim) => claim.id),
    artifacts: record.artifacts.map((artifact) => artifact.path),
    findingCount: record.findings?.length ?? 0,
  };
}

function validRecordStatuses(): readonly AuthoringStatus[] {
  return [
    "PENDING",
    "IN_PROGRESS",
    "COMPLETE",
    "DONE",
    "DONE_WITH_CONCERNS",
    "BLOCKED",
    "NEEDS_CONTEXT",
  ];
}

function validOutputStatus(value: unknown): value is AuthoringLaneOutputStatus {
  return LANE_OUTPUT_STATUSES.includes(value as AuthoringLaneOutputStatus);
}

function validateFindingList(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [`${label} must be an array`];
  const findings: string[] = [];
  if (value.length > MAX_ARRAY_LENGTH)
    findings.push(`${label} exceeds its maximum length`);
  for (const [index, item] of value.entries()) {
    if (!isRecord(item)) {
      findings.push(`${label}[${index}] must be an object`);
      continue;
    }
    if (!FINDING_SEVERITIES.includes(item.severity as never))
      findings.push(`${label}[${index}].severity is invalid`);
    if (!boundedText(item.problem))
      findings.push(`${label}[${index}].problem is invalid`);
    if (item.disposition !== undefined) {
      try {
        parseFindingDisposition(item.disposition);
      } catch (error) {
        findings.push(String(error));
      }
    }
    for (const field of ["path", "claim"] as const) {
      if (item[field] !== undefined && !safeRelativePath(item[field]))
        findings.push(`${label}[${index}].${field} is invalid`);
    }
    for (const field of ["impact", "fix", "owner"] as const) {
      if (item[field] !== undefined && !boundedText(item[field]))
        findings.push(`${label}[${index}].${field} is invalid`);
    }
    if (item.evidence !== undefined)
      findings.push(
        ...validateStringList(item.evidence, `${label}[${index}].evidence`),
      );
    if (
      item.evaluationCheck !== undefined &&
      (item.severity !== "minor" ||
        !AUTHORING_EVALUATION_CHECKS.includes(item.evaluationCheck as never) ||
        !boundedText(item.fix))
    ) {
      findings.push(
        `${label}[${index}] needs a named Evaluation check and expected evidence for a minor finding`,
      );
    }
  }
  return findings;
}

function validateStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) return [`${label} must be an array`];
  const findings: string[] = [];
  if (value.length > MAX_ARRAY_LENGTH)
    findings.push(`${label} exceeds its maximum length`);
  for (const [index, item] of value.entries())
    if (!boundedText(item)) findings.push(`${label}[${index}] is invalid`);
  return findings;
}

function validateReview(
  value: unknown,
  lane: AuthoringLaneId,
  complete: boolean,
  plan: AuthoringPlan,
  generatorContractVersion?: AuthoringStateSummary["generatorContractVersion"],
): string[] {
  const required = lane === "skill-review" && complete;
  if (value === undefined || value === null)
    return required ? ["authoring review is required"] : [];
  if (!isRecord(value)) return ["authoring review must be an object"];
  const findings: string[] = [];
  if (
    !["approved", "rejected", "needs_context"].includes(String(value.decision))
  )
    findings.push("authoring review decision is invalid");
  if (!boundedText(value.reviewer))
    findings.push("authoring review reviewer is required");
  if (!boundedText(value.summary))
    findings.push("authoring review summary is required");
  findings.push(
    ...validateStringList(
      value.blockingFindings,
      "authoring review blockingFindings",
    ),
    ...validateStringList(value.warnings, "authoring review warnings"),
    ...validateFindingList(value.findings, "authoring review findings"),
  );
  if (
    value.decision === "approved" &&
    Array.isArray(value.blockingFindings) &&
    value.blockingFindings.length > 0
  )
    findings.push("approved authoring review cannot contain blocking findings");
  if (value.passed !== undefined && typeof value.passed !== "boolean")
    findings.push("authoring review passed is invalid");
  if (
    value.evidenceSource !== undefined &&
    !EVIDENCE_SOURCES.includes(value.evidenceSource as never)
  )
    findings.push("authoring review evidenceSource is invalid");
  for (const field of ["voters", "rounds"] as const) {
    if (
      value[field] !== undefined &&
      (!Number.isInteger(value[field]) ||
        Number(value[field]) < 0 ||
        Number(value[field]) > MAX_ARRAY_LENGTH)
    )
      findings.push(`authoring review ${field} is invalid`);
  }
  if (value.lenses !== undefined)
    findings.push(
      ...validateStringList(value.lenses, "authoring review lenses"),
    );
  if (value.reviewedAt !== undefined && !boundedText(value.reviewedAt))
    findings.push("authoring review reviewedAt is invalid");
  if (
    value.passed === true &&
    Array.isArray(value.blockingFindings) &&
    value.blockingFindings.length > 0
  )
    findings.push("passed authoring review cannot contain blocking findings");
  for (const field of ["contractFit", "usability"] as const) {
    if (
      value[field] !== undefined &&
      !["pass", "fail", "needs_context"].includes(String(value[field]))
    )
      findings.push(`authoring review ${field} is invalid`);
  }
  if (
    Array.isArray(value.lenses) &&
    (value.lenses.length !== plan.verify.lenses.length ||
      value.lenses.some((lens, index) => lens !== plan.verify.lenses[index]))
  )
    findings.push("authoring review lenses do not match the AuthoringPlan");
  if (
    value.evidenceSource === "llm-single" &&
    value.voters !== undefined &&
    value.voters !== plan.verify.voters
  )
    findings.push("single-vote authoring review voter count is invalid");
  if (
    value.evidenceSource === "llm-multivote" &&
    value.voters !== undefined &&
    value.voters !== plan.verify.voters
  )
    findings.push("multi-vote authoring review voter count is invalid");
  if (
    value.rounds !== undefined &&
    (typeof value.rounds !== "number" ||
      value.rounds < 1 ||
      value.rounds > plan.verify.maxRounds)
  )
    findings.push("authoring review round count is invalid");
  if (value.passed === true && value.decision !== "approved")
    findings.push("passed authoring review must be approved");
  if (required && value.decision !== "approved")
    findings.push("skill-review must have an approved authoring review");
  if (complete && value.passed === false)
    findings.push("complete authoring record cannot have a failed review");
  if (required)
    findings.push(
      ...validateAuthoringReviewInput(
        value,
        plan,
        authoringInputHash(plan, generatorContractVersion),
      ),
    );
  return [...new Set(findings)];
}

export function validateAuthoringRecord(
  value: unknown,
  plan: AuthoringPlan,
  expectedLane?: AuthoringLaneId,
  generatorContractVersion?: AuthoringStateSummary["generatorContractVersion"],
): string[] {
  const record = isRecord(value) ? value : null;
  if (!record) return ["authoring record must be an object"];
  const laneValue = expectedLane ?? record.lane;
  if (!isAuthoringLane(laneValue))
    return [`unknown authoring lane: ${String(laneValue)}`];
  const lane = laneDefinition(plan, laneValue);
  const findings: string[] = [];
  if (record.lane !== laneValue)
    findings.push(`authoring record lane mismatch: ${String(record.lane)}`);
  if (record.schemaVersion !== 1 && record.schemaVersion !== 2)
    findings.push("Unknown authoring record schemaVersion");
  if (record.kind !== "authoring-record")
    findings.push("authoring record kind is invalid");
  if (record.workflow !== plan.name)
    findings.push("authoring record workflow does not match the plan");
  if (
    record.revision !== undefined &&
    (!Number.isInteger(record.revision) || Number(record.revision) < 1)
  )
    findings.push("authoring record revision is invalid");
  if (record.protocolHash !== plan.protocolHash)
    findings.push("authoring record protocolHash is stale");
  for (const [field, expected] of [
    ["authoringPlanHash", plan.authoringPlanHash],
    ["workflowProtocolHash", plan.workflowProtocolHash],
    ["sourceEvidenceHash", plan.sourceEvidenceHash],
    ["authoringInputHash", authoringInputHash(plan, generatorContractVersion)],
  ] as const) {
    if (record[field] !== expected)
      findings.push(`authoring record ${field} is stale`);
  }
  if (
    plan.semanticDossierHash &&
    record.semanticDossierHash !== plan.semanticDossierHash
  )
    findings.push(
      "Authoring lane output semanticDossierHash is stale or missing",
    );
  for (const field of [
    "protocolHash",
    "authoringPlanHash",
    "workflowProtocolHash",
    "sourceEvidenceHash",
    "authoringInputHash",
    "authoredMaterialHash",
  ]) {
    if (!HASH_PATTERN.test(String(record[field])))
      findings.push(`authoring record ${field} must be a SHA-256 hash`);
  }
  if (!boundedText(record.at)) findings.push("authoring record at is invalid");
  if (record.summary !== undefined && !summaryWithinBounds(record.summary))
    findings.push("authoring record summary is missing or too large");
  const status = record.status as AuthoringStatus;
  const complete = isCompleteRecord({
    lane: laneValue,
    status,
    findings: Array.isArray(record.findings)
      ? (record.findings.filter(isRecord) as unknown as AuthoringLaneFinding[])
      : [],
    action: record.action as AuthoringRecordInput["action"],
  });
  try {
    const submitted = [
      ...(Array.isArray(record.findings) ? record.findings : []),
      ...(isRecord(record.review) && Array.isArray(record.review.findings)
        ? record.review.findings
        : []),
    ];
    if (
      record.schemaVersion !== 2 ||
      !submitted.length ||
      record.action ||
      submitted.some((f) => !isRecord(f) || !f.disposition)
    )
      normalizeLaneAction(record.action, status, plan, laneValue);
  } catch (error) {
    findings.push(error instanceof Error ? error.message : String(error));
  }
  if (!validRecordStatuses().includes(status))
    findings.push(`invalid authoring status: ${String(record.status)}`);
  if (status === "PENDING" || status === "IN_PROGRESS")
    findings.push(`authoring status is not a lane output: ${status}`);

  findings.push(
    ...validateFindingList(record.findings, "authoring record findings"),
  );
  for (const field of ["dispatchMode", "model"] as const) {
    if (record[field] !== undefined && !boundedText(record[field]))
      findings.push(`authoring record ${field} is invalid`);
  }

  const claims = Array.isArray(record.claims) ? record.claims : [];
  if (!Array.isArray(record.claims))
    findings.push("authoring record claims must be an array");
  if (claims.length > MAX_ARRAY_LENGTH)
    findings.push("authoring record claims exceeds its maximum length");
  const requiredClaimIds = authoringLaneClaimIds(lane.id, {
    derivedClaims: lane.derivedClaims,
  });
  const claimIds = new Set<string>();
  for (const [index, claimValue] of claims.entries()) {
    if (!isRecord(claimValue)) {
      findings.push(`authoring claim at index ${index} must be an object`);
      continue;
    }
    const id = claimValue.id;
    if (!boundedText(id)) {
      findings.push(`authoring claim at index ${index} requires an id`);
    } else if (claimIds.has(id)) {
      findings.push(`duplicate authoring claim: ${id}`);
    } else {
      claimIds.add(id);
      if (!requiredClaimIds.includes(id))
        findings.push(`unknown authoring claim: ${id}`);
    }
    if (
      !["SUPPORTED", "UNSUPPORTED", "NEEDS_CONTEXT"].includes(
        String(claimValue.status),
      )
    )
      findings.push(
        `invalid authoring claim status: ${String(claimValue.status)}`,
      );
    if (
      !Array.isArray(claimValue.evidence) ||
      claimValue.evidence.length > MAX_ARRAY_LENGTH ||
      claimValue.evidence.some((item) => !boundedText(item))
    )
      findings.push(`invalid evidence for authoring claim: ${String(id)}`);
    if (claimValue.kind !== undefined && !boundedText(claimValue.kind))
      findings.push(`invalid kind for authoring claim: ${String(id)}`);
    if (claimValue.paths !== undefined) {
      findings.push(
        ...validateStringList(
          claimValue.paths,
          `paths for authoring claim ${String(id)}`,
        ),
      );
      for (const pathValue of claimValue.paths as unknown[])
        if (!safeRelativePath(pathValue))
          findings.push(`invalid path for authoring claim: ${String(id)}`);
    }
    if (claimValue.summary !== undefined && !boundedText(claimValue.summary))
      findings.push(`invalid summary for authoring claim: ${String(id)}`);
  }
  if (complete) {
    for (const id of requiredClaimIds) {
      const claim = claims.find((item) => isRecord(item) && item.id === id);
      if (!claim) findings.push(`missing authoring claim: ${id}`);
      else if (claim.status !== "SUPPORTED")
        findings.push(`complete authoring claim is not supported: ${id}`);
      else if (!Array.isArray(claim.evidence) || claim.evidence.length === 0)
        findings.push(`complete authoring claim has no evidence: ${id}`);
    }
  }

  const artifacts = Array.isArray(record.artifacts) ? record.artifacts : [];
  if (!Array.isArray(record.artifacts))
    findings.push("authoring record artifacts must be an array");
  if (artifacts.length > MAX_ARRAY_LENGTH)
    findings.push("authoring record artifacts exceeds its maximum length");
  const allowedLeaves = new Set(lane.contentLeaves);
  const artifactPaths = new Set<string>();
  for (const [index, artifactValue] of artifacts.entries()) {
    if (!isRecord(artifactValue)) {
      findings.push(`authoring artifact at index ${index} must be an object`);
      continue;
    }
    const artifactPath = artifactValue.path;
    if (!safeRelativePath(artifactPath)) {
      findings.push(`authoring artifact at index ${index} requires a path`);
      continue;
    }
    if (!allowedLeaves.has(artifactPath))
      findings.push(`unknown authoring artifact path: ${artifactPath}`);
    if (artifactPaths.has(artifactPath))
      findings.push(`duplicate authoring artifact path: ${artifactPath}`);
    artifactPaths.add(artifactPath);
    if (!boundedText(artifactValue.id))
      findings.push(`authoring artifact id is required: ${artifactPath}`);
    if (typeof artifactValue.present !== "boolean")
      findings.push(`authoring artifact presence is invalid: ${artifactPath}`);
    if (
      artifactValue.contentHash !== undefined &&
      !HASH_PATTERN.test(String(artifactValue.contentHash))
    )
      findings.push(`authoring artifact hash is invalid: ${artifactPath}`);
    if (
      artifactValue.contentPath !== undefined &&
      !boundedText(artifactValue.contentPath, MAX_PATH_BYTES)
    )
      findings.push(
        `authoring artifact content path is invalid: ${artifactPath}`,
      );
    if (artifactValue.kind !== undefined && !boundedText(artifactValue.kind))
      findings.push(`authoring artifact kind is invalid: ${artifactPath}`);
    if (
      complete &&
      allowedLeaves.has(artifactPath) &&
      artifactValue.present === true &&
      !HASH_PATTERN.test(String(artifactValue.contentHash))
    )
      findings.push(
        `complete authoring artifact has no content hash: ${artifactPath}`,
      );
  }
  if (complete) {
    for (const leaf of lane.contentLeaves)
      if (!artifactPaths.has(leaf))
        findings.push(`missing authoring artifact: ${leaf}`);
    for (const artifactValue of artifacts) {
      if (isRecord(artifactValue) && artifactValue.present !== true)
        findings.push(
          `complete authoring artifact is missing: ${String(artifactValue.path)}`,
        );
    }
  }
  if (
    ["BLOCKED", "NEEDS_CONTEXT", "DONE_WITH_CONCERNS"].includes(status) &&
    (typeof record.summary !== "string" || !record.summary.trim())
  )
    findings.push(`${status} authoring records require a summary`);
  findings.push(
    ...validateReview(
      record.review,
      lane.id,
      complete,
      plan,
      generatorContractVersion,
    ),
  );
  if (HASH_PATTERN.test(String(record.authoredMaterialHash))) {
    try {
      if (
        record.authoredMaterialHash !==
        recordMaterialHash(record as unknown as AuthoringRecord)
      )
        findings.push("authoring record authoredMaterialHash is inconsistent");
    } catch {
      findings.push("authoring record authoredMaterialHash cannot be verified");
    }
  }
  return findings;
}

function normalizedFinding(
  value: unknown,
  label: string,
): AuthoringLaneFinding {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  const findings = validateFindingList([value], label);
  if (findings.length) throw new Error(findings.join("; "));
  return {
    severity: value.severity as AuthoringLaneFinding["severity"],
    ...(value.disposition !== undefined
      ? { disposition: parseFindingDisposition(value.disposition) }
      : {}),
    ...(value.path !== undefined ? { path: value.path as string } : {}),
    ...(value.claim !== undefined ? { claim: value.claim as string } : {}),
    problem: value.problem as string,
    ...(value.impact !== undefined ? { impact: value.impact as string } : {}),
    ...(value.fix !== undefined ? { fix: value.fix as string } : {}),
    ...(value.owner !== undefined ? { owner: value.owner as string } : {}),
    ...(value.evidence !== undefined
      ? { evidence: [...(value.evidence as string[])] }
      : {}),
    ...(value.evaluationCheck !== undefined
      ? {
          evaluationCheck:
            value.evaluationCheck as AuthoringLaneFinding["evaluationCheck"],
        }
      : {}),
  };
}

function normalizedFindings(
  value: unknown,
  label: string,
): AuthoringLaneFinding[] {
  if (value === undefined) return [];
  const findings = validateFindingList(value, label);
  if (findings.length) throw new Error(findings.join("; "));
  return (value as unknown[]).map((item, index) =>
    normalizedFinding(item, `${label}[${index}]`),
  );
}

function normalizedReviewFindings(
  value: unknown,
  label: string,
): AuthoringReviewFinding[] {
  if (value === undefined) return [];
  const findings = validateFindingList(value, label);
  if (findings.length) throw new Error(findings.join("; "));
  return (value as unknown[]).map((item, index) => {
    const finding = normalizedFinding(
      item,
      `${label}[${index}]`,
    ) as AuthoringReviewFinding;
    if (!isRecord(item)) return finding;
    if (
      item.lens !== undefined &&
      !AUTHORING_REVIEW_LENSES.includes(
        item.lens as (typeof AUTHORING_REVIEW_LENSES)[number],
      )
    ) {
      throw new Error(`${label}[${index}].lens is invalid`);
    }
    if (
      item.source !== undefined &&
      !["provider", "deterministic"].includes(String(item.source))
    ) {
      throw new Error(`${label}[${index}].source is invalid`);
    }
    if (item.voterIds !== undefined) {
      if (
        !Array.isArray(item.voterIds) ||
        item.voterIds.some((voterId) => !boundedText(voterId))
      ) {
        throw new Error(`${label}[${index}].voterIds is invalid`);
      }
    }
    return {
      ...finding,
      ...(item.lens
        ? { lens: item.lens as AuthoringReviewFinding["lens"] }
        : {}),
      ...(item.source
        ? { source: item.source as AuthoringReviewFinding["source"] }
        : {}),
      ...(item.voterIds ? { voterIds: [...(item.voterIds as string[])] } : {}),
    };
  });
}

function normalizedClaim(
  value: unknown,
  label: string,
): AuthoringClaimEvidence {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  if (!boundedText(value.id)) throw new Error(`${label}.id is invalid`);
  const evidence =
    value.evidence === undefined
      ? [
          ...(boundedText(value.summary) ? [value.summary as string] : []),
          ...(Array.isArray(value.paths) ? (value.paths as string[]) : []),
        ]
      : value.evidence;
  if (!Array.isArray(evidence) || evidence.some((item) => !boundedText(item)))
    throw new Error(`${label}.evidence is invalid`);
  if (evidence.length > MAX_ARRAY_LENGTH)
    throw new Error(`${label}.evidence exceeds its maximum length`);
  const status = value.status ?? "SUPPORTED";
  if (!["SUPPORTED", "UNSUPPORTED", "NEEDS_CONTEXT"].includes(String(status)))
    throw new Error(`${label}.status is invalid`);
  let paths: string[] | undefined;
  if (value.paths !== undefined) {
    if (
      !Array.isArray(value.paths) ||
      value.paths.some((item) => !safeRelativePath(item))
    )
      throw new Error(`${label}.paths is invalid`);
    paths = [...(value.paths as string[])];
  }
  if (value.kind !== undefined && !boundedText(value.kind))
    throw new Error(`${label}.kind is invalid`);
  if (value.summary !== undefined && !boundedText(value.summary))
    throw new Error(`${label}.summary is invalid`);
  return {
    id: value.id as string,
    status: status as AuthoringClaimEvidence["status"],
    evidence: [...(evidence as string[])],
    ...(value.kind !== undefined ? { kind: value.kind as string } : {}),
    ...(paths ? { paths } : {}),
    ...(value.summary !== undefined
      ? { summary: value.summary as string }
      : {}),
  };
}

function normalizedArtifact(
  value: unknown,
  lane: AuthoringLane,
  label: string,
): AuthoringArtifactInput {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  if (!safeRelativePath(value.path))
    throw new Error(`${label}.path is invalid`);
  if (!lane.contentLeaves.includes(value.path as string))
    throw new Error(`Unknown authoring artifact path: ${String(value.path)}`);
  const result: AuthoringArtifactInput = {
    id: (value.id ?? value.path) as string,
    path: value.path as string,
    present: value.present === undefined ? true : (value.present as boolean),
    ...(value.content !== undefined
      ? { content: value.content as string }
      : {}),
    ...(value.contentPath !== undefined
      ? { contentPath: value.contentPath as string }
      : {}),
    ...(value.contentHash !== undefined
      ? { contentHash: value.contentHash as string }
      : {}),
    ...(value.kind !== undefined ? { kind: value.kind as string } : {}),
  };
  if (!boundedText(result.id)) throw new Error(`${label}.id is invalid`);
  if (typeof result.present !== "boolean")
    throw new Error(`${label}.present is invalid`);
  if (result.content !== undefined && typeof result.content !== "string")
    throw new Error(`${label}.content is invalid`);
  if (result.content !== undefined) {
    const size = Buffer.byteLength(result.content, "utf8");
    if (size > MAX_ARTIFACT_BYTES)
      throw new Error(
        `${label}.content for ${result.path} is ${size} bytes and exceeds the ${MAX_ARTIFACT_BYTES}-byte limit`,
      );
  }
  if (
    result.content !== undefined &&
    (result.present !== true ||
      !result.content.trim() ||
      result.content.includes("AUTHORING PENDING") ||
      startsWithFrontmatter(result.content))
  )
    throw new Error(`${label}.content is invalid`);
  if (
    result.content !== undefined &&
    result.contentHash !== undefined &&
    sha256(result.content) !== result.contentHash
  )
    throw new Error(`${label}.contentHash does not match content`);
  if (result.contentPath !== undefined && result.present !== true)
    throw new Error(`${label}.contentPath requires present=true`);
  if (
    result.contentPath !== undefined &&
    !boundedText(result.contentPath, MAX_PATH_BYTES)
  )
    throw new Error(`${label}.contentPath is invalid`);
  if (
    result.contentHash !== undefined &&
    !HASH_PATTERN.test(result.contentHash)
  )
    throw new Error(`${label}.contentHash is invalid`);
  if (result.kind !== undefined && !boundedText(result.kind))
    throw new Error(`${label}.kind is invalid`);
  return result;
}

function normalizedReview(
  value: unknown,
  model: unknown,
): AuthoringReviewOutput | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error("Authoring review must be an object");
  if (typeof value.passed === "boolean") {
    if (!EVIDENCE_SOURCES.includes(value.evidenceSource as never))
      throw new Error("Authoring review evidenceSource is invalid");
    if (!boundedText(value.reviewedAt))
      throw new Error("Authoring review reviewedAt is invalid");
    if (!Array.isArray(value.findings))
      throw new Error("Authoring review findings must be an array");
    const findings = normalizedReviewFindings(
      value.findings,
      "authoring review findings",
    );
    const blockingFindings = findings
      .filter(blocksPackageReview)
      .map((finding) => finding.problem);
    const warnings = findings
      .filter((finding) => !blocksPackageReview(finding))
      .map((finding) => finding.problem);
    if (value.passed && blockingFindings.length)
      throw new Error(
        "Passed authoring review cannot contain blocking findings",
      );
    return {
      decision:
        value.decision === "needs_context"
          ? "needs_context"
          : value.decision === "rejected" || !value.passed
            ? "rejected"
            : "approved",
      reviewer: boundedText(value.reviewer)
        ? value.reviewer
        : boundedText(model)
          ? (model as string)
          : "authoring-provider",
      summary: boundedText(value.summary)
        ? value.summary
        : value.passed
          ? "Authoring review passed."
          : findings.map((finding) => finding.problem).join("; ") ||
            "Authoring review did not pass.",
      blockingFindings: Array.isArray(value.blockingFindings)
        ? value.blockingFindings.filter(
            (finding): finding is string => typeof finding === "string",
          )
        : blockingFindings,
      warnings: Array.isArray(value.warnings)
        ? value.warnings.filter(
            (warning): warning is string => typeof warning === "string",
          )
        : warnings,
      passed: value.passed,
      evidenceSource:
        value.evidenceSource as AuthoringReviewOutput["evidenceSource"],
      ...(value.voters !== undefined ? { voters: value.voters as number } : {}),
      ...(value.lenses !== undefined
        ? { lenses: value.lenses as string[] }
        : {}),
      ...(value.rounds !== undefined ? { rounds: value.rounds as number } : {}),
      ...(value.dryRounds !== undefined
        ? { dryRounds: value.dryRounds as number }
        : {}),
      ...(value.mode !== undefined
        ? { mode: value.mode as AuthoringReviewOutput["mode"] }
        : {}),
      ...(value.inputHash !== undefined
        ? { inputHash: value.inputHash as string }
        : {}),
      ...(value.decision !== undefined
        ? {
            decision: value.decision as AuthoringReviewOutput["decision"],
          }
        : {}),
      ...(Array.isArray(value.voterEvidence)
        ? {
            voterEvidence:
              value.voterEvidence as AuthoringReviewVoterEvidence[],
          }
        : {}),
      findings,
      reviewedAt: value.reviewedAt as string,
    };
  }
  return value as unknown as AuthoringReviewOutput;
}

function dossierField(pointer: string, dossier: unknown): boolean {
  if (!/^\/(?:[^/~]+\/)*[^/~]+$/u.test(pointer)) return false;
  return pointer
    .slice(1)
    .split("/")
    .every((key) => {
      if (
        !dossier ||
        typeof dossier !== "object" ||
        !Object.hasOwn(dossier, key)
      )
        return false;
      dossier = (dossier as Record<string, unknown>)[key];
      return true;
    });
}

function normalizeRepairTarget(
  value: unknown,
  plan: AuthoringPlan,
): AuthoringRepairTarget {
  if (isRecord(value)) {
    switch (value.stage) {
      case "plan":
      case "proposal":
        if (Object.keys(value).length === 1) return { stage: value.stage };
        break;
      case "sources":
        if (
          Object.keys(value).length === 3 &&
          boundedText(value.skillId, 200) &&
          typeof value.skillHash === "string" &&
          HASH_PATTERN.test(value.skillHash)
        )
          return {
            stage: "sources",
            skillId: value.skillId,
            skillHash: value.skillHash,
          };
        break;
      case "dossier":
        if (
          Object.keys(value).length === 2 &&
          boundedText(value.field) &&
          dossierField(value.field, plan.semanticDossier)
        )
          return { stage: "dossier", field: value.field };
        break;
    }
  }
  throw new Error(
    "Authoring repair target must name a supported stage and its bound input",
  );
}

function normalizeLaneAction(
  value: unknown,
  status: unknown,
  plan: AuthoringPlan,
  lane: AuthoringLaneId,
): AuthoringRecordInput["action"] {
  const required = Boolean(
    plan.semanticDossierHash &&
    plan.dag.wave1.includes(lane) &&
    (status === "NEEDS_CONTEXT" || status === "BLOCKED"),
  );
  if (value === undefined && !required) return undefined;
  if (
    !isRecord(value) ||
    !boundedText(value.prompt) ||
    !boundedText(value.requirement)
  )
    throw new Error(
      "Authoring lane action requires a bounded prompt and requirement",
    );
  const kind =
    status === "NEEDS_CONTEXT"
      ? "question"
      : status === "BLOCKED" || status === "DONE_WITH_CONCERNS"
        ? value.kind === "bug"
          ? "bug"
          : "repair"
        : undefined;
  if (!kind || value.kind !== kind)
    throw new Error("Authoring lane action does not match status");
  if (value.target !== undefined && kind !== "repair")
    throw new Error("Only a repair can target an upstream stage");
  if (
    value.area !== undefined &&
    (kind !== "bug" ||
      !["handoff", "generator", "runtime", "host"].includes(String(value.area)))
  )
    throw new Error("Only a Badger issue can specify a supported Badger area");
  if (kind === "question" && plan.semanticDossier) {
    const pointer = value.requirement as string;
    if (!pointer.startsWith("/") || pointer.includes("~"))
      throw new Error(
        "Authoring question action requires a dossier field pointer",
      );
    let field: unknown = plan.semanticDossier;
    for (const key of pointer.slice(1).split("/")) {
      if (!field || typeof field !== "object" || !Object.hasOwn(field, key))
        throw new Error(
          "Authoring question action identifies an unknown dossier field",
        );
      field = (field as Record<string, unknown>)[key];
    }
  }
  return {
    kind,
    prompt: value.prompt as string,
    requirement: value.requirement as string,
    ...(value.area === undefined
      ? {}
      : { area: value.area as AuthoringLaneAction["area"] }),
    ...(value.target === undefined
      ? {}
      : { target: normalizeRepairTarget(value.target, plan) }),
  };
}

export function normalizeLaneOutput(
  value: unknown,
  plan: AuthoringPlan,
  expectedLane: AuthoringLaneId,
): AuthoringRecordInput {
  if (!isRecord(value))
    throw new Error("Authoring lane output must be an object");
  if (
    value.schemaVersion !== undefined &&
    value.schemaVersion !== 1 &&
    value.schemaVersion !== 2
  )
    throw new Error("Unsupported authoring lane output schema version");
  if (value.lane !== undefined && value.lane !== expectedLane)
    throw new Error(
      `Authoring lane output lane mismatch: expected ${expectedLane}`,
    );
  const status = value.status;
  if (status === "PENDING" || status === "IN_PROGRESS")
    throw new Error(
      `Authoring lane output status is invalid: ${String(status)}`,
    );
  if (status !== "COMPLETE" && !validOutputStatus(status))
    throw new Error(
      `Authoring lane output status is invalid: ${String(status)}`,
    );
  const lane = laneDefinition(plan, expectedLane);
  const claimsValue = value.claims;
  if (claimsValue !== undefined && !Array.isArray(claimsValue))
    throw new Error("Authoring lane output claims must be an array");
  if (Array.isArray(claimsValue) && claimsValue.length > MAX_ARRAY_LENGTH)
    throw new Error("Authoring lane output claims exceeds its maximum length");
  const claims = (claimsValue ?? []).map((claim, index) =>
    normalizedClaim(claim, `Authoring lane output claims[${index}]`),
  );
  const artifactsValue = value.artifacts;
  if (artifactsValue !== undefined && !Array.isArray(artifactsValue))
    throw new Error("Authoring lane output artifacts must be an array");
  if (Array.isArray(artifactsValue) && artifactsValue.length > MAX_ARRAY_LENGTH)
    throw new Error(
      "Authoring lane output artifacts exceeds its maximum length",
    );
  const artifacts = (artifactsValue ?? []).map((artifact, index) =>
    normalizedArtifact(
      artifact,
      lane,
      `Authoring lane output artifacts[${index}]`,
    ),
  );
  const findings = normalizedFindings(
    value.findings,
    "Authoring lane output findings",
  );
  let summary = value.summary;
  if (summary !== undefined && !summaryWithinBounds(summary))
    throw new Error("Authoring lane output summary is missing or too large");
  if (
    (status === "BLOCKED" ||
      status === "NEEDS_CONTEXT" ||
      status === "DONE_WITH_CONCERNS") &&
    !summary &&
    findings.length
  )
    summary = findings.map((finding) => finding.problem).join("; ");
  if (
    (status === "BLOCKED" ||
      status === "NEEDS_CONTEXT" ||
      status === "DONE_WITH_CONCERNS") &&
    !summary
  )
    throw new Error(`${status} authoring lane output requires a summary`);
  if (summary !== undefined && !summaryWithinBounds(summary))
    throw new Error("Authoring lane output summary is missing or too large");
  if (value.dispatchMode !== undefined && !boundedText(value.dispatchMode))
    throw new Error("Authoring lane output dispatchMode is invalid");
  if (value.model !== undefined && !boundedText(value.model))
    throw new Error("Authoring lane output model is invalid");
  if (
    value.expectedRevision !== undefined &&
    (!Number.isInteger(value.expectedRevision) ||
      Number(value.expectedRevision) < 0)
  )
    throw new Error("Authoring lane output expectedRevision is invalid");
  const review = normalizedReview(value.review, value.model);
  const semanticDossierHash = value.semanticDossierHash;
  if (semanticDossierHash !== plan.semanticDossierHash)
    throw new Error(
      "Authoring lane output semanticDossierHash is stale or missing",
    );
  if (
    semanticDossierHash !== undefined &&
    !HASH_PATTERN.test(String(semanticDossierHash))
  )
    throw new Error("Authoring lane output semanticDossierHash is invalid");
  const reportedFindings = [...findings, ...(review?.findings ?? [])];
  const routed = value.schemaVersion === 2 && reportedFindings.length > 0;
  if (
    value.schemaVersion === 2 &&
    reportedFindings.some((finding) => !finding.disposition)
  )
    throw new Error("Version 2 findings each need their own disposition");
  const action =
    routed && !value.action
      ? undefined
      : normalizeLaneAction(value.action, status, plan, expectedLane);
  return {
    ...(value.schemaVersion === 2 && { schemaVersion: 2 }),
    lane: expectedLane,
    status: status as AuthoringStatus,
    claims,
    artifacts,
    findings,
    ...(value.dispatchMode !== undefined
      ? { dispatchMode: value.dispatchMode as string }
      : {}),
    ...(value.model !== undefined ? { model: value.model as string } : {}),
    ...(summary !== undefined ? { summary: summary as string } : {}),
    ...(value.expectedRevision !== undefined
      ? { expectedRevision: value.expectedRevision as number }
      : {}),
    ...(value.protocolHash !== undefined
      ? { protocolHash: value.protocolHash as string }
      : {}),
    ...(value.authoringPlanHash !== undefined
      ? { authoringPlanHash: value.authoringPlanHash as string }
      : {}),
    ...(value.workflowProtocolHash !== undefined
      ? { workflowProtocolHash: value.workflowProtocolHash as string }
      : {}),
    ...(value.sourceEvidenceHash !== undefined
      ? { sourceEvidenceHash: value.sourceEvidenceHash as string }
      : {}),
    ...(value.authoringInputHash !== undefined
      ? { authoringInputHash: value.authoringInputHash as string }
      : {}),
    ...(semanticDossierHash !== undefined
      ? { semanticDossierHash: semanticDossierHash as string }
      : {}),
    ...(action ? { action } : {}),
    ...(review ? { review } : {}),
  };
}

function validateNormalizedLaneInput(
  input: AuthoringRecordInput,
  plan: AuthoringPlan,
  laneId: AuthoringLaneId,
): string[] {
  const lane = laneDefinition(plan, laneId);
  const findings: string[] = [];
  const claims = input.claims ?? [];
  const claimIds = new Set<string>();
  for (const claim of claims) {
    if (claimIds.has(claim.id))
      findings.push(`duplicate authoring claim: ${claim.id}`);
    claimIds.add(claim.id);
    if (!expectedClaims(lane).includes(claim.id))
      findings.push(`unknown authoring claim: ${claim.id}`);
  }
  if (isCompleteRecord(input)) {
    for (const claimId of expectedClaims(lane)) {
      const claim = claims.find((item) => item.id === claimId);
      if (!claim) findings.push(`missing authoring claim: ${claimId}`);
      else if (claim.status !== "SUPPORTED" || claim.evidence.length === 0)
        findings.push(`complete authoring claim is not supported: ${claimId}`);
    }
  }
  const artifacts = input.artifacts ?? [];
  const artifactPaths = new Set<string>();
  for (const artifact of artifacts) {
    if (artifactPaths.has(artifact.path))
      findings.push(`duplicate authoring artifact path: ${artifact.path}`);
    artifactPaths.add(artifact.path);
    if (!lane.contentLeaves.includes(artifact.path))
      findings.push(`unknown authoring artifact path: ${artifact.path}`);
    if (isCompleteRecord(input)) {
      if (artifact.present !== true)
        findings.push(
          `complete authoring artifact is missing: ${artifact.path}`,
        );
      if (
        lane.contentLeaves.includes(artifact.path) &&
        artifact.content === undefined &&
        artifact.contentPath === undefined
      )
        findings.push(
          `complete authoring artifact has no content: ${artifact.path}`,
        );
      if (
        artifact.content !== undefined &&
        artifact.contentHash !== undefined &&
        sha256(artifact.content) !== artifact.contentHash
      )
        findings.push(
          `authoring artifact hash does not match content: ${artifact.path}`,
        );
    }
  }
  if (isCompleteRecord(input)) {
    for (const leaf of lane.contentLeaves)
      if (!artifactPaths.has(leaf))
        findings.push(`missing authoring artifact: ${leaf}`);
  }
  findings.push(
    ...validateReview(input.review, laneId, isCompleteRecord(input), plan),
  );
  return findings;
}

export function validateAuthoringLaneOutput(
  value: unknown,
  plan: AuthoringPlan,
  expectedLane: AuthoringLaneId,
  workflow?: WorkflowProtocol,
  findingHistory: readonly PriorFindingDisposition[] = [],
): string[] {
  if (!isRecord(value) || typeof value.lane !== "string")
    return ["Authoring lane output lane is required"];
  if (value.status === "COMPLETE")
    return ["Authoring lane output status is invalid: COMPLETE"];
  try {
    const normalized = normalizeLaneOutput(value, plan, expectedLane);
    const findings = validateNormalizedLaneInput(
      normalized,
      plan,
      expectedLane,
    );
    if (isPackageWritingOrReview(expectedLane))
      findings.push(...reviewTimingIssues(normalized, findingHistory));
    for (const [field, expected] of [
      ["protocolHash", plan.protocolHash],
      ["authoringPlanHash", plan.authoringPlanHash],
      ["workflowProtocolHash", plan.workflowProtocolHash],
      ["sourceEvidenceHash", plan.sourceEvidenceHash],
      ["authoringInputHash", authoringInputHash(plan)],
    ] as const) {
      if (normalized[field] !== undefined && normalized[field] !== expected)
        findings.push(`Authoring lane output ${field} is stale`);
    }
    for (const { path: artifactPath, content } of normalized.artifacts ?? []) {
      if (content !== undefined)
        findings.push(
          ...authoredContentFindings(content, artifactPath, workflow),
        );
    }
    return findings;
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}
