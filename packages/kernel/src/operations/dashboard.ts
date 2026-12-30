import { z } from "zod";
import { envelope, hash, recordIdentity } from "./contract.js";

const lineage = z.looseObject({
  schemaRevision: z.literal(1),
  truncated: z.boolean(),
  records: z
    .array(
      z.looseObject({
        id: recordIdentity,
        kind: recordIdentity,
        freshness: z.enum(["current", "stale", "unknown"]),
        parents: z.array(recordIdentity).max(16),
      }),
    )
    .max(128),
});
const publishedRecord = z.looseObject({
  id: recordIdentity,
  workflowVersionId: recordIdentity,
  versionNumber: z.number().int().positive(),
  versionName: z.string(),
  semanticVersion: z.string().nullable().optional(),
  reviewId: recordIdentity,
  packageId: recordIdentity,
  packageHash: hash,
  publisherId: recordIdentity,
  publisherName: z.string(),
  publishedAt: recordIdentity,
  fileCount: z.number().int().nonnegative(),
});
const packageFileRecord = z.looseObject({
  path: z.string().min(1).max(4096),
  bytes: z.number().int().nonnegative(),
  owner: z.enum(["auto", "source", "authored"]),
  sha256: hash,
});
const runtimePinRecord = z.strictObject({
  runtimeBuildId: recordIdentity,
  runtimeContractVersion: z.literal(1),
  protocolSchemaVersion: z.union([z.literal(1), z.literal(2)]),
  packageSchemaVersion: z.literal(1),
  compatibilityPolicy: z.literal("pinned-v1"),
});
const publishedSnapshot = z
  .object({
    publication: publishedRecord.extend({
      runtimeCompatibility: runtimePinRecord.nullable().optional(),
    }),
    snapshot: z.looseObject({
      packageHash: hash,
      inventory: z.array(packageFileRecord).min(1),
      files: z
        .array(
          z.looseObject({
            path: z.string().min(1).max(4096),
            content: z.string(),
          }),
        )
        .min(1),
    }),
  })
  .refine(({ publication, snapshot }) => {
    if (
      publication.packageHash !== snapshot.packageHash ||
      snapshot.inventory.length !== publication.fileCount ||
      snapshot.files.length !== publication.fileCount
    )
      return false;
    const paths = new Set(snapshot.inventory.map((file) => file.path));
    return (
      paths.size === snapshot.inventory.length &&
      snapshot.files.every((file) => paths.delete(file.path))
    );
  });
const statusRecord = z.looseObject({
  id: recordIdentity,
  status: z.enum(["queued", "running", "failed", "succeeded", "cancelled"]),
});
export const jobResult = z.object({ job: statusRecord });
const readySection = z.looseObject({
  state: recordIdentity,
  blockers: z.array(z.string()),
});
const composite = readySection.extend({
  authoring: readySection,
  runtime: readySection,
  publication: readySection,
});
const releaseHashes = z.looseObject({ package: hash });
export const signOffPreview = z.object({
  preview: z.looseObject({
    confirmationHash: hash,
    boundHashes: releaseHashes,
    workflowVersionId: recordIdentity,
    gate: recordIdentity,
    runtimeCompatibility: runtimePinRecord.nullable().optional(),
  }),
});
export const signOff = z.object({
  confirmation: z.looseObject({
    id: recordIdentity,
    confirmationHash: hash,
    boundHashes: releaseHashes,
  }),
});
export const dashboardRecords = {
  publication: publishedRecord,
  publications: z.object({ publications: z.array(publishedRecord) }),
  publishedPackage: publishedSnapshot,
  jobResult,
  signOffPreview,
  signOff,
  run: z.looseObject({
    id: recordIdentity,
    workflowId: recordIdentity,
    localRunId: recordIdentity,
    publicationId: recordIdentity,
    packageHash: hash,
    lastSequence: z.number().int().nonnegative(),
    needsRecovery: z.boolean(),
    integrityFindings: z.array(
      z.looseObject({ code: recordIdentity, message: z.string() }),
    ),
    provenance: lineage.optional(),
    runtimeContract: z
      .looseObject({
        contractVersion: z.literal(1),
        capabilities: z.array(recordIdentity),
      })
      .optional(),
  }),
  gate: z.looseObject({
    id: recordIdentity,
    state: z.enum(["open", "answered", "superseded"]),
    revision: z.number().int().nonnegative(),
    pendingAction: z.looseObject({ id: recordIdentity }),
    canAnswer: z.boolean(),
    answer: z
      .looseObject({
        actorId: recordIdentity,
        answeredAt: z.string(),
        submission: envelope,
      })
      .nullable(),
  }),
  job: z.looseObject({
    id: recordIdentity,
    kind: recordIdentity,
    status: recordIdentity,
  }),
  review: z.looseObject({
    currentPackageHash: hash.nullable(),
    passingReportId: recordIdentity.nullable(),
    approvalId: recordIdentity.nullable(),
    canPublish: z.boolean(),
    readiness: composite.nullable(),
    reviews: z.array(
      z.looseObject({
        id: recordIdentity,
        packageHash: hash,
        reviewerName: z.string(),
        approvedAt: recordIdentity,
        invalidatedAt: z.string().nullable(),
      }),
    ),
    publications: z.array(publishedRecord),
    provenance: lineage.optional(),
  }),
  evaluations: z.looseObject({
    canEvaluate: z.boolean(),
    jobs: z.array(statusRecord),
    passingReportId: recordIdentity.nullable(),
    readiness: composite.nullable(),
    currentPackageHash: hash.nullable(),
    reports: z.array(
      z.looseObject({
        id: recordIdentity,
        packageHash: hash,
        report: z.looseObject({
          passed: z.boolean(),
          checks: z.array(
            z.looseObject({ id: recordIdentity, passed: z.boolean() }),
          ),
        }),
      }),
    ),
  }),
  package: z.looseObject({
    canGenerate: z.boolean(),
    currentStateHash: hash.nullable(),
    package: z
      .looseObject({
        id: recordIdentity,
        scaffoldHash: hash,
        assembledHash: hash.nullable(),
        files: z.array(packageFileRecord),
      })
      .nullable(),
    jobs: z.array(statusRecord),
  }),
};
