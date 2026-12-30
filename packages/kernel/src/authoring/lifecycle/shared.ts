import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite } from "../../util.js";
import { authoringLaneIds } from "../protocol.js";
import { concernsDeferredAfterAuthoring } from "../concerns.js";
import { blocksPackageReview } from "../findings.js";
import type {
  AuthoringLaneOutputStatus,
  AuthoringLaneId,
  AuthoringRecordInput,
  AuthoringReviewResult,
  AuthoringRevisionConflict,
  AuthoringStatus,
} from "../types.js";

export const AUTHORING_GENERATOR_CONTRACT_VERSION = 4 as const;

export const GENERATOR_REGENERATION_REQUIRED =
  "The Badger package generator changed; regenerate the scaffold to continue authoring";

export const AUTHORING_INPUT_LIMIT_BYTES = 16 * 1024 * 1024;

const MAX_SUMMARY_BYTES = 8 * 1024;

export const MAX_ARTIFACT_BYTES = 256 * 1024;

export const AUTHORING_OUTPUT_LIMIT_BYTES = 1024 * 1024;

export const MAX_RECORD_BYTES = 256 * 1024;

export const MAX_ARRAY_LENGTH = 128;

export const MAX_TEXT_BYTES = 8 * 1024;

export const MAX_PATH_BYTES = 512;

export const HASH_PATTERN = /^[a-f0-9]{64}$/u;

const COMPLETE_STATUSES: readonly AuthoringStatus[] = ["COMPLETE", "DONE"];

export const LANE_OUTPUT_STATUSES: readonly AuthoringLaneOutputStatus[] = [
  "DONE",
  "DONE_WITH_CONCERNS",
  "BLOCKED",
  "NEEDS_CONTEXT",
];

export const FINDING_SEVERITIES = ["critical", "important", "minor"] as const;

export const EVIDENCE_SOURCES = [
  "deterministic-check-only",
  "llm-single",
  "llm-multivote",
] as const;

export class AuthoringAssemblyReviewError extends Error {
  readonly findings: string[];

  constructor(review: AuthoringReviewResult) {
    super(
      `Cannot assemble failed authoring review:\n${review.blockingFindings.join("\n")}`,
    );
    this.findings = review.findings
      .filter(blocksPackageReview)
      .map(
        (finding) =>
          `${finding.path ?? "reference/skill-review.md"}: ${finding.problem}`,
      );
  }
}

export class AuthoringRevisionConflictError extends Error {
  readonly expectedRevision: number;
  readonly actualRevision: number;
  readonly conflict: AuthoringRevisionConflict;

  constructor(
    lane: AuthoringLaneId,
    expectedRevision: number,
    actualRevision: number,
  ) {
    super(
      `Authoring session revision conflict for ${lane}: expected ${expectedRevision}, actual ${actualRevision}`,
    );
    this.name = "AuthoringRevisionConflictError";
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
    this.conflict = {
      lane,
      expectedRevision,
      actualRevision,
      at: new Date().toISOString(),
    };
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isAuthoringLane(value: unknown): value is AuthoringLaneId {
  return (
    typeof value === "string" &&
    (authoringLaneIds() as readonly string[]).includes(value)
  );
}

export function isCompleteRecord(
  record?: Pick<
    AuthoringRecordInput,
    "lane" | "status" | "findings" | "action"
  >,
): boolean {
  return (
    record !== undefined &&
    (COMPLETE_STATUSES.includes(record.status) ||
      concernsDeferredAfterAuthoring(record, record.lane))
  );
}

export function boundedText(
  value: unknown,
  maximum = MAX_TEXT_BYTES,
): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    Buffer.byteLength(value, "utf8") <= maximum
  );
}

export function safeRelativePath(value: unknown): value is string {
  if (!boundedText(value, MAX_PATH_BYTES)) return false;
  const pathValue = value as string;
  if (path.isAbsolute(pathValue) || pathValue.includes("\0")) return false;
  const normalized = pathValue.replaceAll("\\", "/");
  return (
    normalized === path.posix.normalize(normalized) &&
    normalized !== "." &&
    normalized !== ".." &&
    !normalized.startsWith("../../") &&
    !normalized.includes("//")
  );
}

export function summaryWithinBounds(summary: unknown): summary is string {
  return (
    typeof summary === "string" &&
    Buffer.byteLength(summary, "utf8") <= MAX_SUMMARY_BYTES
  );
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export async function readOptionalText(
  file: string,
): Promise<string | undefined> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function restoreOptionalText(
  file: string,
  content: string | undefined,
): Promise<void> {
  if (content === undefined) await fs.rm(file, { force: true });
  else await atomicWrite(file, content);
}
