import type { WorkflowInput } from "../../src/types.js";
import type { WorkflowRunReport } from "../../src/workflow-runtime/types.js";
import type {
  WorkflowProtocolCapability,
  WorkflowDurabilityCapability,
} from "../../src/types.js";
import type { WorkflowRuntimeCapability } from "../../src/workflow-runtime/wire.js";
import { baselineInput } from "./runtime-contract.js";

type Capability =
  | WorkflowProtocolCapability
  | WorkflowDurabilityCapability
  | WorkflowRuntimeCapability;
export const coverage = {
  reports: [
    "runtime-report-baseline",
    "Reports round trip without identity drift",
  ],
  findings: ["runtime-findings", "Malformed findings remain blocked"],
  trajectory: ["runtime-report", "Sequence and Run identity agree"],
  recovery: ["runtime-durability", "Interrupted commits recover exactly once"],
  "execution-compatibility": ["runtime-contract", "Drift blocks mutation"],
  "conditional-routing": [
    "runtime-branch-attempt",
    "Only the selected branch runs",
  ],
  "revisioned-attempts": [
    "runtime-branch-attempt",
    "A stale Attempt cannot advance",
  ],
  "decision-nodes": [
    "runtime-decision",
    "Machine inputs cannot authorize a person gate",
  ],
  "bounded-cycles": ["runtime-cycle", "Iterations consume a finite budget"],
  "bounded-returns": ["upstream-return", "Returns retire superseded Attempts"],
  "verified-phase-handoffs": [
    "phase-handoffs",
    "Admission creates local producers without authority",
  ],
  "versioned-artifacts": [
    "runtime-artifact",
    "Selected versions belong to current producers",
  ],
  "mutation-locks": ["runtime-lock", "One writer owns a Run"],
  "revision-fences": [
    "runtime-concurrent",
    "Competing actions cannot both advance",
  ],
  "transition-journal": [
    "runtime-durability",
    "A lost response cannot duplicate a transition",
  ],
  "verified-checkpoints": [
    "runtime-checkpoint",
    "Divergent checkpoint bytes block restore",
  ],
  "content-snapshots": [
    "runtime-snapshot",
    "Observed content stays bound to its digest",
  ],
  "verification-receipts": [
    "runtime-verification-receipt",
    "Verifier pins and scope match before use",
  ],
  "repair-policy": ["runtime-repair", "Repairs stay within the episode budget"],
  "transactional-finalization": [
    "runtime-finalization",
    "Explicit rollback restores the prior selection",
  ],
} as const satisfies Record<Capability, readonly [string, string]>;

export const seeds = Array.from({ length: 12 }, (_, index) => 501 + index);
export function generatedWorkflow(seed: number): WorkflowInput {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 65535)
    throw Error("Seed outside campaign bounds");
  const input = structuredClone(baselineInput);
  const suffix = seed.toString(36);
  input.name = "campaign-" + suffix;
  if (seed % 2) {
    const alternate = structuredClone(input.customNodes[0]);
    alternate.id = "alternate-" + suffix;
    alternate.outputSchemas = [];
    input.customNodes.splice(1, 0, alternate);
    input.routing = {
      fields: [{ id: "mode", values: ["direct", "extra"] }],
      transitions: [
        {
          from: "produce",
          to: alternate.id,
          condition: "success",
          when: { field: "mode", equals: "extra" },
        },
        {
          from: "produce",
          to: "review",
          condition: "success",
          when: { field: "mode", equals: "direct" },
        },
        { from: alternate.id, to: "review", condition: "success" },
      ],
    };
  }
  return input;
}
export function conflictingReports(original: WorkflowRunReport) {
  return [
    { ...original, lastSequence: -1 },
    {
      ...original,
      continuation: {
        ...original.continuation,
        runId: "other-" + original.continuation.runId,
      },
    },
    {
      ...original,
      projection: {
        ...original.projection,
        execution: {
          ...original.projection.execution,
          packageHash: "0".repeat(64),
        },
      },
    },
    { ...original, events: [...original.events, ...original.events] },
  ];
}
