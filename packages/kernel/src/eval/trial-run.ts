import { z } from "zod";
import { canonicalHash } from "../util.js";

/** Bounds shared by trial run reports and the host trial runner. */
export const TRIAL_RUN_BOUNDS = {
  transcriptStreamBytes: 2 * 1024 * 1024,
  artifacts: 256,
  expectations: 256,
  textBytes: 64 * 1024,
  argv: 256,
  nodesVisited: 256,
  defaultTimeoutSeconds: 600,
  maxTimeoutSeconds: 24 * 60 * 60,
} as const;

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const digestText = () => digest;
const boundedText = () =>
  z
    .string()
    .refine(
      (value) => Buffer.byteLength(value, "utf8") <= TRIAL_RUN_BOUNDS.textBytes,
      { message: "Trial run text field exceeds 64 KiB" },
    );
const timestamp = () =>
  z
    .string()
    .max(64)
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/u)
    .refine((value) => Number.isFinite(Date.parse(value)), {
      message: "Trial run timestamp is invalid",
    });
const count = () => z.number().int().nonnegative();

const trialRun = z.strictObject({
  runId: boundedText(),
  status: boundedText(),
  nodesVisited: z.array(boundedText()).max(TRIAL_RUN_BOUNDS.nodesVisited),
  trajectorySha256: digest.nullable(),
});

const trialArtifact = z.strictObject({
  path: boundedText(),
  sha256: digest,
  size: count(),
});

const trialExpectationResult = z.strictObject({
  id: boundedText(),
  pass: z.boolean(),
  observed: boundedText(),
});

const trialTranscript = z.strictObject({
  path: boundedText(),
  sha256: digest,
  bytes: count(),
  /** True when either captured stream exceeded its 2 MiB bound. */
  truncated: z.boolean().optional(),
});

const trialAgent = z.strictObject({
  argv: z.array(boundedText()).max(TRIAL_RUN_BOUNDS.argv),
  exitCode: z.number().int().nullable(),
  timedOut: z.boolean(),
  startedAt: timestamp(),
  endedAt: timestamp(),
});

/** Schema 1 of a trial run report. */
export const trialRunReportSchema = z.strictObject({
  schema: z.literal(1),
  workflow: z.strictObject({
    name: boundedText(),
    packageHash: digest,
  }),
  host: boundedText(),
  fixtureHash: digest,
  agent: trialAgent,
  run: trialRun.nullable(),
  artifacts: z.array(trialArtifact).max(TRIAL_RUN_BOUNDS.artifacts),
  expectations: z
    .array(trialExpectationResult)
    .max(TRIAL_RUN_BOUNDS.expectations),
  transcript: trialTranscript,
  reportHash: digest,
});
export type TrialRunReport = z.infer<typeof trialRunReportSchema>;

export type TrialRunReportContent = Omit<TrialRunReport, "reportHash">;

/** sha256 of the canonical JSON of a report without its reportHash. */
export function trialRunReportHash(
  report: TrialRunReportContent | Record<string, unknown>,
): string {
  const content: Record<string, unknown> = { ...report };
  delete content.reportHash;
  return canonicalHash(content);
}

/** Parse and verify a trial run report, refusing a mismatched reportHash. */
export function validateTrialRunReport(value: unknown): TrialRunReport {
  const report = trialRunReportSchema.parse(value);
  if (trialRunReportHash(report) !== report.reportHash)
    throw new Error("Trial run report hash does not match its contents");
  return report;
}

const fixturePath = () => boundedText();
const fixtureExpectation = z.discriminatedUnion("type", [
  z.strictObject({
    id: boundedText(),
    type: z.literal("file-exists"),
    path: fixturePath(),
  }),
  z.strictObject({
    id: boundedText(),
    type: z.literal("text-contains"),
    path: fixturePath(),
    value: boundedText(),
  }),
  z.strictObject({
    id: boundedText(),
    type: z.literal("file-sha256"),
    path: fixturePath(),
    value: digestText(),
  }),
]);

/** Schema 1 of a synthetic trial fixture directory. */
export const trialFixtureSchema = z.strictObject({
  schema: z.literal(1),
  description: boundedText().optional(),
  expectations: z.array(fixtureExpectation).max(TRIAL_RUN_BOUNDS.expectations),
  timeoutSeconds: z
    .number()
    .int()
    .min(1)
    .max(TRIAL_RUN_BOUNDS.maxTimeoutSeconds)
    .optional(),
});
export type TrialFixture = z.infer<typeof trialFixtureSchema>;
export type TrialExpectation = z.infer<typeof fixtureExpectation>;
